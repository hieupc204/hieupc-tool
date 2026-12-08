import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

// Unit test yêu cầu nhiều việc ở terminal (AGT-10). Chạy: npm test
// claude -p, pty và danh sách repo được thay bằng bản giả.

const tmp = mkdtempSync(path.join(os.tmpdir(), 'web-tool-split-'));
writeFileSync(path.join(tmp, 'gitconfig'), '');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' });

const { quickSplit, groupByFiles, planAgents, suggestAgents } = await import('../../shared/splitRequest.ts');
const manager = await import('./manager.ts');
const split = await import('./split.ts');
const { claudeRunner } = await import('./claudeRun.ts');

manager.setDataFile(path.join(tmp, 'parallel.json'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const items = (...files: string[][]) => files.map((f, i) => ({ title: `Việc ${i + 1}`, files: f }));

describe('AGT-10 tách và gom việc', () => {
  test('tách theo dấu phẩy / "và" / gạch đầu dòng; một việc thì không tách', () => {
    assert.deepEqual(
      quickSplit('thêm cột người cập nhật vào bảng URL, sửa lỗi phân trang mất bộ lọc, viết test cho popup CTA, cập nhật docs chức năng section'),
      ['Thêm cột người cập nhật vào bảng URL', 'Sửa lỗi phân trang mất bộ lọc', 'Viết test cho popup CTA', 'Cập nhật docs chức năng section'],
    );
    assert.equal(quickSplit('- sửa nút lưu bị lệch\n- thêm test cho form đăng nhập').length, 2);
    assert.deepEqual(quickSplit('sửa lỗi nút lưu trên trang cài đặt bị lệch'), []);
    assert.deepEqual(quickSplit('đổi màu nút đỏ, xanh, vàng cho trang chủ'), [], 'liệt kê đối tượng không phải nhiều việc');
    assert.deepEqual(quickSplit('/task URL-002, làm luôn URL-003 nhé'), [], 'lệnh slash không tách');
  });

  test('việc trùng file luôn chung một nhóm', () => {
    const g = groupByFiles(items(['src/UrlTable.tsx'], ['src/UrlTable.tsx'], ['src/PopupForm.tsx'], ['src/SectionLibrary.tsx']));
    assert.deepEqual(g.groups, [[0, 1], [2], [3]]);
    assert.deepEqual(g.sharedFiles, ['UrlTable.tsx']);
    assert.equal(suggestAgents(g.groups.length, 4), 3);
    assert.equal(suggestAgents(5, 4), 4);
  });

  test('N không vượt số nhóm; giảm N thì dồn nhóm nhỏ vào Agent ít việc nhất, trùng file không bị tách', () => {
    const list = items(['a.ts'], ['a.ts'], ['b.ts'], ['c.ts']);
    assert.equal(planAgents(list, 9).agents.length, 3);
    const two = planAgents(list, 2);
    assert.deepEqual(two.agents, [[0, 1], [2, 3]]);
    for (const a of planAgents(list, 1).agents) assert.ok(a.includes(0) === a.includes(1));
  });
});

describe('AGT-10 thẻ chọn cách chạy', () => {
  const sent: (object | null)[] = [];
  const typed: string[] = [];
  split.splitIO.send = (_id, card) => {
    sent.push(card ? structuredClone(card) : null);
    return true;
  };
  split.splitIO.write = (_id, data) => {
    typed.push(data);
    return true;
  };

  function makeRepo(): string {
    const root = mkdtempSync(path.join(tmp, 'repo-'));
    mkdirSync(path.join(root, 'src'));
    for (const f of ['UrlTable.tsx', 'PopupForm.tsx']) writeFileSync(path.join(root, 'src', f), 'x\n');
    execFileSync('git', ['init', '-q', '-b', 'develop'], { cwd: root });
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: root });
    return root;
  }
  const waitFor = async (fn: () => boolean) => {
    for (let i = 0; i < 100 && !fn(); i++) await new Promise((r) => setTimeout(r, 20));
  };

  test('mọi việc trùng file thì không hỏi: tự gửi lại prompt, lần sau cho đi qua', async () => {
    const repo = makeRepo();
    split.splitRepoLookup.find = async () => null;
    claudeRunner.run = async () => JSON.stringify([
      { title: 'Thêm cột', files: ['src/UrlTable.tsx'] },
      { title: 'Sửa phân trang', files: ['src/UrlTable.tsx'] },
    ]);
    const prompt = 'thêm cột người cập nhật vào bảng URL, sửa lỗi phân trang mất bộ lọc';
    sent.length = 0;
    typed.length = 0;
    const reason = await split.intercept('s1', prompt, repo);
    assert.match(reason ?? '', /2 việc/);
    await waitFor(() => typed.length >= 1);
    assert.equal(sent.at(-1), null, 'thẻ đóng');
    // Claude Code đã trả prompt về ô nhập khi bị chặn: chỉ cần Enter
    assert.deepEqual(typed, ['\r']);
    assert.equal(await split.intercept('s1', prompt, repo), null, 'prompt gửi lại được đi qua');
  });

  test('chọn 2: tạo task REQ-xx trong docs/tasks và giao cho Agent', async () => {
    const repo = makeRepo();
    claudeRunner.run = async () => JSON.stringify([
      { title: 'Thêm cột', files: ['src/UrlTable.tsx'] },
      { title: 'Sửa phân trang', files: ['src/UrlTable.tsx'] },
      { title: 'Viết test popup', files: ['src/PopupForm.tsx'] },
    ]);
    manager.runtime.spawn = () => 'pty-x';
    manager.runtime.alive = () => true;
    split.splitRepoLookup.find = async () => repo;
    sent.length = 0;
    await split.intercept('s2', 'thêm cột người cập nhật, sửa lỗi phân trang mất bộ lọc, viết test cho popup CTA', repo);
    await waitFor(() => (sent.at(-1) as { status?: string } | null)?.status === 'ready');
    const ready = sent.at(-1) as { plan: { agents: number[][] }; n: number };
    assert.deepEqual(ready.plan.agents, [[0, 1], [2]]);
    const card = await split.chooseSplit('s2', 2);
    assert.equal(card?.status, 'done', card?.message ?? '');
    assert.equal(typed.at(-1), '\x15', 'xoá prompt còn trong ô nhập');
    assert.ok(existsSync(path.join(repo, 'docs/tasks/REQ-01.md')));
    assert.ok(existsSync(path.join(repo, 'docs/tasks/REQ-02.md')));
    const agents = await manager.listAgents(repo);
    assert.deepEqual(agents.map((a) => a.taskId).sort(), ['REQ-01', 'REQ-02']);
  });
});
