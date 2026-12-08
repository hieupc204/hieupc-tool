import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

// Unit test màn Review diff (AGT-11). Chạy: npm test
// Phiên terminal, pty và transcript của claude được thay bằng bản giả.

const tmp = mkdtempSync(path.join(os.tmpdir(), 'web-tool-review-'));
writeFileSync(path.join(tmp, 'gitconfig'), '');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' });

const manager = await import('./manager.ts');
const board = await import('./reviewBoard.ts');
const { askIO } = await import('./ask.ts');

manager.setDataFile(path.join(tmp, 'parallel.json'));
board.setReviewDataFile(path.join(tmp, 'review.json'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });

/** Repo tạm có 1 commit, rồi sửa chưa commit một file */
function makeRepo(testScript: string): string {
  const root = mkdtempSync(path.join(tmp, 'repo-'));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: testScript } }));
  writeFileSync(path.join(root, 'a.js'), 'const a = 1;\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'init');
  writeFileSync(path.join(root, 'a.js'), 'const a = 2;\nconst b = 3;\n');
  return root;
}

describe('AGT-11 Review diff', () => {
  test('test đỏ: theo lần kiểm tra mới nhất, cổng test của quy trình mới hơn thì theo cổng', () => {
    const red = { at: 10, ok: false, results: [{ name: 'Test', command: 'npm test', ok: false, output: '' }] };
    const green = { at: 10, ok: true, results: [{ name: 'Test', command: 'npm test', ok: true, output: '' }] };
    const lintRed = { at: 10, ok: false, results: [{ name: 'Lint', command: 'x', ok: false, output: '' }] };
    assert.equal(board.testRed(null, null), false);
    assert.equal(board.testRed(red, null), true);
    assert.equal(board.testRed(lintRed, null), false, 'chỉ khoá khi test đỏ');
    assert.equal(board.testRed(green, { result: 'fail', attempt: 1, output: '', at: 20 }), true);
    assert.equal(board.testRed(red, { result: 'pass', attempt: 1, output: '', at: 20 }), false);
    assert.equal(board.testRed(red, { result: 'pass', attempt: 1, output: '', at: 5 }), true);
  });

  test('bình luận Nháp → Claude đang sửa → Đã sửa (kèm câu trả lời), gửi một lần cho phiên', async () => {
    const root = makeRepo('exit 0');
    const transcript = path.join(tmp, 'transcript.jsonl');
    const typed: string[] = [];
    board.reviewIO.cwdOf = async () => root;
    askIO.write = (_id, data) => {
      typed.push(data);
      return true;
    };
    board.reviewIO.transcriptOf = () => transcript;
    const t = { session: 's1' };

    const state = await board.reviewState(t);
    assert.deepEqual(state.files.map((f) => f.path), ['a.js']);
    assert.match(await board.reviewFile(t, 'a.js', null), /\+const b = 3;/);
    await assert.rejects(board.addComment(t, '../x', 1, 'x'), /Sai đường dẫn/);

    await board.addComment(t, 'a.js', 2, 'Đổi tên b thành total');
    await board.addComment(t, 'a.js', 1, 'Giữ a = 1');
    assert.equal(await board.sendComments(t), 2);
    await new Promise((r) => setTimeout(r, 200));
    const prompt = typed.join('');
    assert.match(prompt, /2 bình luận/);
    assert.match(prompt, /a\.js:2: Đổi tên b thành total/);
    assert.ok(typed.at(-1) === '\r');
    assert.deepEqual((await board.reviewState(t)).comments.map((c) => c.status), ['fixing', 'fixing']);
    await assert.rejects(board.approveReview(t, 'x'), /đang sửa/);

    writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'Đã đổi b thành total.' }] } })}\n`);
    await board.onFixTurnDone('s1');
    const after = await board.reviewState(t);
    assert.deepEqual(after.comments.map((c) => c.status), ['fixed', 'fixed']);
    assert.equal(after.comments[0].reply, 'Đã đổi b thành total.');
    assert.ok(after.checks, 'chạy lại kiểm tra sau khi sửa');
  });

  test('Duyệt & commit bị khoá khi test đỏ; test xanh thì commit một lần', async () => {
    const t = { session: 's2' };
    const red = makeRepo('exit 1');
    board.reviewIO.cwdOf = async () => red;
    const checks = await board.runChecks(t);
    assert.equal(checks.ok, false);
    assert.equal((await board.reviewState(t)).testRed, true);
    await assert.rejects(board.approveReview(t, 'Sửa a'), /Test còn đỏ/);
    assert.equal(git(red, 'rev-list', '--count', 'HEAD').trim(), '1', 'không commit khi đỏ');

    const green = makeRepo('exit 0');
    board.reviewIO.cwdOf = async () => green;
    await board.runChecks(t);
    await assert.rejects(board.approveReview(t, '  '), /nội dung commit/);
    const res = await board.approveReview(t, 'Sửa a');
    assert.deepEqual(res, { committed: true, approved: false });
    assert.equal(git(green, 'log', '-1', '--format=%s').trim(), 'Sửa a');
    assert.equal(git(green, 'status', '--porcelain').trim(), '');
  });
});
