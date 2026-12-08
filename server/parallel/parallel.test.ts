import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';

// Unit test Agent chạy song song (AGT-01, AGT-04). Chạy: npm test
// Repo thử tạo trong thư mục tạm; pty được thay bằng bản giả nên không chạy claude thật.

const tmp = mkdtempSync(path.join(os.tmpdir(), 'web-tool-parallel-'));
writeFileSync(path.join(tmp, 'gitconfig'), '');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' });

const { parseTask } = await import('./tasks.ts');
const { blockersOf, branchFor, fileOverlaps, isTrustPrompt, pickRunnable, viewStatus } = await import('./queue.ts');
const manager = await import('./manager.ts');

after(() => rmSync(tmp, { recursive: true, force: true }));

const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });

// pty giả: ghi lại lệnh đã gõ, sống cho tới khi bị tắt
const alive = new Set<string>();
const spawned: { id: string; cwd: string; command?: string }[] = [];
manager.runtime.spawn = (opts) => {
  const id = `pty-${spawned.length + 1}`;
  alive.add(id);
  spawned.push({ id, cwd: opts.cwd, command: opts.command });
  return id;
};
manager.runtime.alive = (id) => alive.has(id);
manager.runtime.kill = (id) => void alive.delete(id);

let repoCount = 0;
function makeRepo(tasks: Record<string, string>): string {
  const root = path.join(tmp, `repo${++repoCount}`);
  mkdirSync(path.join(root, 'docs', 'tasks'), { recursive: true });
  writeFileSync(path.join(root, 'README.md'), 'x\n');
  for (const [id, text] of Object.entries(tasks)) writeFileSync(path.join(root, 'docs', 'tasks', `${id}.md`), text);
  sh(root, 'init', '-q', '-b', 'develop');
  sh(root, 'add', '-A');
  sh(root, 'commit', '-q', '-m', 'init');
  return root;
}

beforeEach(() => manager.setDataFile(path.join(tmp, `data-${Date.now()}-${Math.random()}.json`)));

const rec = (over: Record<string, unknown>) =>
  ({
    id: 'x',
    repo: '/r',
    taskId: 'T-1',
    title: 't',
    model: 'sonnet',
    dependsOn: [],
    plannedFiles: [],
    baseBranch: 'develop',
    branch: 'feat/T-1',
    worktree: null,
    phase: 'queued',
    ptyId: null,
    createdAt: 0,
    startedAt: null,
    endedAt: null,
    note: null,
    ...over,
  }) as Parameters<typeof viewStatus>[0];

describe('AGT-01 đọc file task', () => {
  test('lấy mã, tên, phụ thuộc, file dự kiến, cỡ', () => {
    const t = parseTask(
      '# URL-002: Lọc URL theo trạng thái\n\n**Phụ thuộc:** URL-001, POP-004\n**Cỡ:** M\n\n## File dự kiến\n- `src/UrlTable.tsx`\n- `src/useUrlFilter.ts`\n',
      'URL-002',
    );
    assert.equal(t.id, 'URL-002');
    assert.equal(t.title, 'Lọc URL theo trạng thái');
    assert.deepEqual(t.dependsOn, ['URL-001', 'POP-004']);
    assert.deepEqual(t.files, ['src/UrlTable.tsx', 'src/useUrlFilter.ts']);
    assert.equal(t.size, 'M');
  });
  test('tiêu đề không có dấu hai chấm, phụ thuộc "-"', () => {
    const t = parseTask('# STD-02 Nhận diện stack\n**Phụ thuộc:** -\n', 'STD-02');
    assert.equal(t.title, 'Nhận diện stack');
    assert.deepEqual(t.dependsOn, []);
  });
  test('nhận ra màn hỏi tin repo của Claude Code (lần đầu chạy trong worktree)', () => {
    assert.equal(isTrustPrompt([' ❯ No, exit', '   Yes, I trust this folder and its repository', ' Enter to confirm · Esc to cancel']), true);
    assert.equal(isTrustPrompt(['Edit(src/a.ts)', '✓ 12 passed']), false);
  });
  test('tên nhánh không dấu', () => {
    assert.equal(branchFor('URL-002', 'Lọc URL theo trạng thái'), 'feat/URL-002-loc-url-theo-trang-thai');
    assert.equal(branchFor('A-1', 'Đổi đường dẫn'), 'feat/A-1-doi-duong-dan');
  });
});

describe('AGT-04 hàng chờ', () => {
  test('task phụ thuộc chỉ chạy khi task nền đã gộp', () => {
    const a = rec({ id: 'a', taskId: 'A-1', phase: 'live' });
    const b = rec({ id: 'b', taskId: 'B-1', dependsOn: ['A-1'], createdAt: 1 });
    assert.deepEqual(pickRunnable([a, b], '/r', 4), []);
    assert.deepEqual(blockersOf(b, [a, b]), ['A-1']);
    assert.deepEqual(
      pickRunnable([{ ...a, phase: 'merged' }, b], '/r', 4).map((r) => r.id),
      ['b'],
    );
  });
  test('phụ thuộc chưa từng giao thì không chặn', () => {
    const b = rec({ id: 'b', dependsOn: ['Z-9'] });
    assert.deepEqual(pickRunnable([b], '/r', 4).map((r) => r.id), ['b']);
  });
  test('không vượt số Agent chạy cùng lúc, giữ thứ tự giao', () => {
    const live = rec({ id: 'l', taskId: 'L-1', phase: 'live' });
    const q = [1, 2, 3].map((n) => rec({ id: `q${n}`, taskId: `Q-${n}`, createdAt: n }));
    assert.deepEqual(pickRunnable([live, ...q], '/r', 3).map((r) => r.id), ['q1', 'q2']);
  });
  test('cảnh báo khi 2 Agent chưa gộp cùng sửa một file', () => {
    const pairs = fileOverlaps([
      { id: 'a', phase: 'live', filesTouched: ['src/UrlTable.tsx', 'a.ts'] },
      { id: 'b', phase: 'live', filesTouched: ['src/UrlTable.tsx'] },
      { id: 'c', phase: 'merged', filesTouched: ['src/UrlTable.tsx'] },
    ]);
    assert.deepEqual(pairs, [['a', 'b', ['src/UrlTable.tsx']]]);
  });
});

describe('AGT-01 quản lý Agent với repo git thật', () => {
  test('tạo 2 Agent cùng lúc, mỗi Agent một worktree khác nhau', async () => {
    const repo = makeRepo({ 'A-1': '# A-1: Việc một\n', 'B-1': '# B-1: Việc hai\n' });
    const [a, b] = await manager.giveTasks(repo, [
      { taskId: 'A-1', model: 'haiku' },
      { taskId: 'B-1', model: 'auto' },
    ]);
    assert.equal(a.phase, 'live');
    assert.equal(b.phase, 'live');
    assert.ok(a.worktree && b.worktree && a.worktree !== b.worktree);
    assert.ok(existsSync(a.worktree) && existsSync(b.worktree));
    assert.equal(sh(a.worktree, 'branch', '--show-current').trim(), 'feat/A-1-viec-mot');
    const cmd = spawned.find((s) => s.cwd === a.worktree)?.command ?? '';
    assert.match(cmd, /^claude --model haiku /);
    // AGT-07: lời dặn quy trình đi kèm, lời giao task đứng cuối
    assert.match(cmd, /--append-system-prompt '[^']*Không push/);
    assert.match(cmd, /'Làm task trong docs\/tasks\/A-1\.md[^']*'$/);
  });

  test('dừng Agent thì pty đóng, worktree còn nguyên; giao trùng bị từ chối', async () => {
    const repo = makeRepo({ 'A-1': '# A-1: Một\n' });
    const [a] = await manager.giveTasks(repo, [{ taskId: 'A-1', model: 'sonnet' }]);
    await assert.rejects(manager.giveTasks(repo, [{ taskId: 'A-1', model: 'sonnet' }]), /đã được giao/);
    const stopped = await manager.stopAgent(a.id);
    assert.equal(stopped.phase, 'stopped');
    assert.equal(alive.has(a.ptyId!), false);
    assert.ok(existsSync(a.worktree!));
  });

  test('task phụ thuộc vào hàng chờ, chạy sau khi task nền gộp (fast-forward)', async () => {
    const repo = makeRepo({ 'A-1': '# A-1: Nền\n', 'B-1': '# B-1: Sau\n**Phụ thuộc:** A-1\n' });
    const [a, b] = await manager.giveTasks(repo, [
      { taskId: 'A-1', model: 'sonnet' },
      { taskId: 'B-1', model: 'sonnet' },
    ]);
    assert.equal(a.phase, 'live');
    assert.equal(b.phase, 'queued');
    const list = await manager.listAgents(repo);
    assert.deepEqual(list.find((v) => v.id === b.id)?.waitingFor, ['A-1']);

    await assert.rejects(manager.mergeAgent(a.id), /chưa có commit/);
    writeFileSync(path.join(a.worktree!, 'feature.txt'), 'ok\n');
    await assert.rejects(manager.mergeAgent(a.id), /file mới chưa commit/);
    sh(a.worktree!, 'add', 'feature.txt');
    sh(a.worktree!, 'commit', '-q', '-m', 'feat');

    const merged = await manager.mergeAgent(a.id);
    assert.equal(merged.phase, 'merged');
    assert.equal(existsSync(a.worktree!), false);
    assert.ok(existsSync(path.join(repo, 'feature.txt')), 'develop đã có commit của Agent');
    const after = (await manager.listAgents(repo)).find((v) => v.id === b.id);
    assert.equal(after?.phase, 'live');
  });

  test('trạng thái Agent khôi phục được khi đọc lại dữ liệu (tải lại trang / khởi động lại server)', async () => {
    const file = path.join(tmp, 'persist.json');
    manager.setDataFile(file);
    const repo = makeRepo({ 'A-1': '# A-1: Một\n' });
    const [a] = await manager.giveTasks(repo, [{ taskId: 'A-1', model: 'sonnet' }]);
    manager.setDataFile(file);
    assert.equal((await manager.listAgents(repo))[0].phase, 'live');
    alive.delete(a.ptyId!);
    manager.setDataFile(file);
    const [restored] = await manager.listAgents(repo);
    assert.equal(restored.phase, 'stopped');
    assert.equal(restored.worktree, a.worktree);
  });
});
