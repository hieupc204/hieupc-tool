import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';
import type { AgentState, HookEvent } from '../agentState.ts';

// Unit test quy trình Agent (AGT-07). Chạy: npm test
// Repo thử trong thư mục tạm; pty thay bằng bản giả, script hook chạy thật bằng sh.

const tmp = mkdtempSync(path.join(os.tmpdir(), 'web-tool-harness-'));
writeFileSync(path.join(tmp, 'gitconfig'), '');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' });

const shared = await import('../../shared/harness.ts');
const config = await import('./config.ts');
const flowMod = await import('../parallel/flow.ts');
const manager = await import('../parallel/manager.ts');

after(() => rmSync(tmp, { recursive: true, force: true }));

const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });

let repoCount = 0;
function makeRepo(files: Record<string, string> = {}): string {
  const root = path.join(tmp, `repo${++repoCount}`);
  mkdirSync(path.join(root, 'docs', 'tasks'), { recursive: true });
  writeFileSync(path.join(root, 'README.md'), 'x\n');
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  sh(root, 'init', '-q', '-b', 'develop');
  sh(root, 'add', '-A');
  sh(root, 'commit', '-q', '-m', 'init');
  return root;
}

describe('AGT-07 cấu hình quy trình', () => {
  test('kiểu chọn nhanh: An toàn dừng 2 lần, Tự động hết không dừng', () => {
    const safe = shared.defaultHarness();
    assert.equal(shared.matchPreset(safe), 'safe');
    assert.equal(shared.walkthrough(safe).filter((s) => s.stops).length, 2);
    const auto = shared.applyPreset(safe, 'auto');
    assert.equal(shared.walkthrough(auto).filter((s) => s.stops).length, 0);
    assert.equal(shared.matchPreset({ ...auto, rules: auto.rules.map((r) => ({ ...r, enabled: false })) }), '');
  });

  test('normalize: giá trị sai lấy mặc định, giới hạn bị kẹp, bước bắt buộc không tắt được', () => {
    const h = shared.normalizeHarness({
      stages: [
        { id: 'code', gate: 'you', enabled: false },
        { id: 'review', gate: 'hook', enabled: false },
      ],
      limits: { maxAgents: 99, timeoutMin: 'x', autoFixRetries: -3 },
      defaultModel: 'gpt',
    });
    assert.equal(shared.stageOf(h, 'code')!.enabled, true);
    assert.equal(shared.stageOf(h, 'code')!.gate, 'auto');
    assert.equal(shared.stageOf(h, 'review')!.enabled, false);
    assert.equal(shared.stageOf(h, 'review')!.gate, 'you');
    assert.deepEqual(h.limits, { maxAgents: 16, maxTokensK: 300, timeoutMin: 30, autoFixRetries: 0 });
    assert.equal(h.defaultModel, 'auto');
  });

  test('lưu: ghi script + settings.local, giữ hook khác của repo, lưu lại không nhân đôi, không vào git', async () => {
    const repo = makeRepo({
      '.claude/settings.json': JSON.stringify({ model: 'opus' }),
    });
    writeFileSync(
      path.join(repo, config.LOCAL_SETTINGS),
      JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } }),
    );
    const h = shared.defaultHarness({ test: 'true', lint: '' });
    await config.saveHarness(repo, h);
    await config.saveHarness(repo, h);
    assert.equal(readFileSync(path.join(repo, '.claude', 'settings.json'), 'utf8'), JSON.stringify({ model: 'opus' }));
    const settings = JSON.parse(readFileSync(path.join(repo, config.LOCAL_SETTINGS), 'utf8'));
    const stopCommands = settings.hooks.Stop.flatMap((g: { hooks: { command: string }[] }) => g.hooks.map((x) => x.command));
    assert.deepEqual(stopCommands, ['echo mine', '"$CLAUDE_PROJECT_DIR"/.claude/harness/stop-gate.sh']);
    const script = path.join(repo, '.claude', 'harness', 'stop-gate.sh');
    assert.ok(statSync(script).mode & 0o100);
    const agent = JSON.parse(readFileSync(path.join(repo, config.AGENT_SETTINGS), 'utf8'));
    assert.equal(agent.hooks.Stop[0].hooks[0].command, `'${script}'`);
    // Không file nào của quy trình hiện trong git status
    assert.equal(sh(repo, 'status', '--porcelain', '--untracked-files=all'), '');
    // Tắt luật thì bỏ hook khỏi settings, hook của người dùng còn nguyên
    await config.saveHarness(repo, { ...h, rules: h.rules.map((r) => ({ ...r, enabled: false })) });
    const after2 = JSON.parse(readFileSync(path.join(repo, config.LOCAL_SETTINGS), 'utf8'));
    assert.deepEqual(Object.keys(after2.hooks), ['Stop']);
    assert.equal(after2.hooks.Stop.length, 1);
    assert.equal(await config.agentSettingsPath(repo), path.join(repo, config.AGENT_SETTINGS));
  });

  test('chỗ lưu cũ .webtool/: vẫn đọc được, lưu lại thì chuyển sang .claude/harness và dọn hook cũ', async () => {
    const old = shared.defaultHarness({ test: 'true', lint: '' });
    old.limits.maxAgents = 7;
    const repo = makeRepo({
      '.webtool/harness.json': JSON.stringify(old),
      '.webtool/harness/stop-gate.sh': '#!/bin/sh\n',
      '.webtool/.gitignore': 'usage.log\n',
      '.claude/settings.json': JSON.stringify({
        hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }, { type: 'command', command: '"$CLAUDE_PROJECT_DIR"/.webtool/harness/stop-gate.sh' }] }] },
      }),
    });
    const { harness, saved } = await config.readHarness(repo);
    assert.equal(saved, true);
    assert.equal(harness.limits.maxAgents, 7);
    await config.saveHarness(repo, harness);
    assert.equal(existsSync(path.join(repo, '.webtool')), false);
    const settings = JSON.parse(readFileSync(path.join(repo, '.claude', 'settings.json'), 'utf8'));
    assert.deepEqual(settings.hooks.Stop[0].hooks, [{ type: 'command', command: 'echo mine' }]);
    assert.equal((await config.readHarness(repo)).harness.limits.maxAgents, 7);
  });

  test('settings hỏng thì báo lỗi, không ghi gì', async () => {
    const repo = makeRepo({ '.claude/settings.local.json': '{ hỏng' });
    await assert.rejects(config.saveHarness(repo, shared.defaultHarness()), /không phải JSON hợp lệ/);
    assert.equal(readFileSync(path.join(repo, '.claude', 'settings.local.json'), 'utf8'), '{ hỏng');
    assert.equal(existsSync(path.join(repo, config.HARNESS_FILE)), false);
  });
});

describe('AGT-07 script hook', () => {
  const run = (repo: string, file: string, input: object) =>
    spawnSync('sh', [path.join(repo, '.claude', 'harness', file)], {
      input: JSON.stringify(input),
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: repo, TMPDIR: tmp, WEB_TOOL_AGENT_TOKEN: '' },
    });

  test('chặn sửa .env và file ngoài thư mục làm việc', async () => {
    const repo = makeRepo();
    await config.saveHarness(repo, shared.defaultHarness());
    assert.equal(run(repo, 'protect-files.sh', { tool_input: { file_path: `${repo}/.env.local` } }).status, 2);
    assert.equal(run(repo, 'protect-files.sh', { tool_input: { file_path: '/etc/hosts' } }).status, 2);
    assert.equal(run(repo, 'protect-files.sh', { tool_input: { file_path: `${repo}/src/a.ts` } }).status, 0);
  });

  test('chặn rm -rf, push --force, gọi mạng lạ', async () => {
    const repo = makeRepo();
    await config.saveHarness(repo, shared.defaultHarness());
    const bash = (command: string) => run(repo, 'guard-bash.sh', { tool_input: { command } }).status;
    assert.equal(bash('rm -rf build'), 2);
    assert.equal(bash('git push --force origin x'), 2);
    assert.equal(bash('curl https://evil.example.com/x'), 2);
    assert.equal(bash('curl http://localhost:3000/api'), 0);
    assert.equal(bash('npm test'), 0);
    assert.equal(bash('rm build/a.txt'), 0);
  });

  test('cổng test: đỏ thì chặn dừng tối đa N lần, rồi cho dừng báo lỗi; xanh thì cho qua', async () => {
    const repo = makeRepo();
    const h = shared.defaultHarness({ test: 'test -f ok.txt', lint: '' });
    h.limits.autoFixRetries = 2;
    await config.saveHarness(repo, h);
    const gate = () => run(repo, 'stop-gate.sh', { session_id: `s${repoCount}` });
    const first = gate();
    assert.equal(first.status, 2);
    assert.match(first.stderr, /lần tự sửa 1\/2/);
    assert.equal(gate().status, 2);
    assert.equal(gate().status, 0, 'hết lượt tự sửa thì cho dừng, Web Tool báo lỗi');
    writeFileSync(path.join(repo, 'ok.txt'), '');
    assert.equal(gate().status, 0);
  });
});

describe('AGT-07 luật bước', () => {
  test('bỏ qua bước lập kế hoạch tự đi tiếp khi kế hoạch không cần duyệt', () => {
    const safe = flowMod.buildFlow(shared.defaultHarness(), false);
    assert.equal(flowMod.afterTask(safe), 'plan');
    assert.match(flowMod.instructions(safe, 'develop'), /DỪNG và chờ/);
    const fast = flowMod.buildFlow(shared.applyPreset(shared.defaultHarness(), 'fast'), true);
    assert.equal(flowMod.afterTask(fast), 'code');
    assert.equal(fast.hookGate, true);
    assert.doesNotMatch(flowMod.instructions(fast, 'develop'), /DỪNG và chờ/);
  });
});

// ---- Đưa một Agent qua các bước với pty giả ----

const alive = new Set<string>();
const typed = new Map<string, string[]>();
const states = new Map<string, AgentState>();
let ptyCount = 0;
manager.runtime.spawn = () => {
  const id = `hpty-${++ptyCount}`;
  alive.add(id);
  typed.set(id, []);
  return id;
};
manager.runtime.alive = (id) => alive.has(id);
manager.runtime.kill = (id) => void alive.delete(id);
manager.runtime.write = (id, data) => {
  if (!alive.has(id)) return false;
  typed.get(id)!.push(data);
  return true;
};
manager.runtime.agentOf = (id) => states.get(id) ?? null;
manager.runtime.transcriptOf = () => null;

async function claude(ptyId: string, status: AgentState['status']): Promise<void> {
  const state = { status, todos: [], currentTool: null, waitingFor: null } as unknown as AgentState;
  states.set(ptyId, state);
  const event = { hook_event_name: status === 'done' ? 'Stop' : 'UserPromptSubmit' } as HookEvent;
  await manager.notifyAgentState(ptyId, state, event);
}

/** Agent làm một lượt: chạy rồi xong */
async function turn(ptyId: string): Promise<void> {
  await claude(ptyId, 'thinking');
  await claude(ptyId, 'done');
}

const agentOf = async (id: string) => (await manager.listAgents()).find((a) => a.id === id)!;

describe('AGT-07 Agent đi qua quy trình', () => {
  beforeEach(() => manager.setDataFile(path.join(tmp, `data-${Date.now()}-${Math.random()}.json`)));

  test('An toàn: chặn sửa file tới khi duyệt kế hoạch, chờ xem lại, duyệt thì tự gộp', async () => {
    const repo = makeRepo({ 'docs/tasks/H-1.md': '# H-1: Việc một\n' });
    const [rec] = await manager.giveTasks(repo, [{ taskId: 'H-1', model: 'haiku' }]);
    const pty = rec.ptyId!;
    assert.equal(rec.stage, 'task');

    await claude(pty, 'thinking');
    assert.ok(manager.planGuard(pty, 'Edit'), 'chưa duyệt kế hoạch thì chặn Edit');
    assert.equal(manager.planGuard(pty, 'Read'), null);
    await claude(pty, 'done');
    let view = await agentOf(rec.id);
    assert.equal(view.status, 'wait');
    assert.equal(view.waitFor, 'plan');

    await manager.approveAgent(rec.id);
    assert.match(typed.get(pty)!.at(-1)!, /Kế hoạch đã được duyệt/);
    assert.equal(manager.planGuard(pty, 'Edit'), null);

    // Agent viết code và commit trong worktree; repo chưa có lệnh test nên bước test qua luôn
    writeFileSync(path.join(rec.worktree!, 'hello.txt'), 'hi\n');
    sh(rec.worktree!, 'add', 'hello.txt');
    sh(rec.worktree!, 'commit', '-q', '-m', 'hello');
    await turn(pty);
    view = await agentOf(rec.id);
    assert.equal(view.waitFor, 'review');
    assert.equal(view.status, 'wait');

    await manager.approveAgent(rec.id);
    view = await agentOf(rec.id);
    assert.equal(view.phase, 'merged');
    assert.equal(readFileSync(path.join(repo, 'hello.txt'), 'utf8'), 'hi\n');
  });

  test('Web Tool tự chạy test: đỏ thì nhờ Agent sửa, quá số lần thì báo lỗi; góp ý thì chạy tiếp', async () => {
    const repo = makeRepo({ 'docs/tasks/H-2.md': '# H-2: Việc hai\n' });
    const h = shared.applyPreset(shared.defaultHarness({ test: 'test -f ok.txt', lint: '' }), 'fast');
    h.rules = h.rules.map((r) => (r.id === 'tests-green' ? { ...r, enabled: false } : r));
    h.limits.autoFixRetries = 1;
    mkdirSync(path.join(repo, '.claude', 'harness'), { recursive: true });
    writeFileSync(path.join(repo, config.HARNESS_FILE), JSON.stringify(h));
    const [rec] = await manager.giveTasks(repo, [{ taskId: 'H-2', model: 'haiku' }]);
    const pty = rec.ptyId!;

    await turn(pty);
    let view = await agentOf(rec.id);
    assert.equal(view.gate?.result, 'fail');
    assert.match(typed.get(pty)!.at(-1)!, /lần tự sửa 1\/1/);
    assert.equal(view.status, 'run');

    await turn(pty);
    view = await agentOf(rec.id);
    assert.equal(view.status, 'err');
    assert.match(view.stageNote, /Test vẫn đỏ/);

    await manager.feedbackAgent(rec.id, 'thêm file ok.txt');
    assert.match(typed.get(pty)!.at(-1)!, /Người dùng nhờ sửa tiếp: thêm file ok\.txt/);
    writeFileSync(path.join(rec.worktree!, 'ok.txt'), '');
    sh(rec.worktree!, 'add', 'ok.txt');
    sh(rec.worktree!, 'commit', '-q', '-m', 'ok');
    await turn(pty);
    view = await agentOf(rec.id);
    assert.equal(view.gate?.result, 'pass');
    assert.equal(view.waitFor, 'review');
  });

  test('đổi model giữa chừng: gõ /model vào Agent và lưu lại', async () => {
    const repo = makeRepo({ 'docs/tasks/H-3.md': '# H-3: Việc ba\n' });
    const [rec] = await manager.giveTasks(repo, [{ taskId: 'H-3', model: 'haiku' }]);
    const updated = await manager.setAgentModel(rec.id, 'opus');
    assert.equal(updated.model, 'opus');
    assert.equal(typed.get(rec.ptyId!)!.at(-1), '/model opus\r');
  });
});
