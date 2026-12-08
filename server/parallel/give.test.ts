import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

// Unit test Giao task từ PRD / Jira (AGT-05, AGT-06). Chạy: npm test
// claude -p và Jira được thay bằng bản giả.

const tmp = mkdtempSync(path.join(os.tmpdir(), 'web-tool-give-'));
writeFileSync(path.join(tmp, 'gitconfig'), '');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' });

const { validateDrafts, draftMarkdown } = await import('../../shared/taskDraft.ts');
const { parseTask } = await import('./tasks.ts');
const manager = await import('./manager.ts');
const prd = await import('./prd.ts');
const jira = await import('./jira.ts');
const { claudeRunner, extractJson } = await import('./claudeRun.ts');

manager.setDataFile(path.join(tmp, 'parallel.json'));
jira.setJiraFile(path.join(tmp, 'data', 'jira.json'));
after(() => rmSync(tmp, { recursive: true, force: true }));

function makeRepo(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmp, 'repo-'));
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    writeFileSync(path.join(root, f), text);
  }
  execFileSync('git', ['init', '-q', '-b', 'develop'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['commit', '-q', '-m', 'init', '--allow-empty'], { cwd: root });
  return root;
}

const sample = {
  frs: [{ id: 'FR01', title: 'Quản lý URL' }],
  tasks: [
    { id: 'URL-001', title: 'Danh sách URL', fr: 'FR01', size: 'M', acceptance: ['Có bảng'], files: ['src/UrlTable.tsx'], dependsOn: [] },
    {
      id: 'url-002',
      title: 'Tạo / sửa URL',
      fr: 'FR01',
      size: 'S',
      dependsOn: ['URL-001'],
      openQuestion: { id: 'Q-01', text: 'Regex slug?', assumption: 'Dùng ^[a-z0-9-]+$' },
    },
  ],
};

describe('AGT-05 task nháp', () => {
  test('JSON sai schema thì báo lỗi, không trả danh sách dở', () => {
    assert.throws(() => validateDrafts({ tasks: [] }), /rỗng/);
    assert.throws(() => validateDrafts({ tasks: [{ id: 'xx', title: 'a' }] }), /không đúng dạng/);
    assert.throws(() => validateDrafts({ tasks: [{ id: 'A-1', title: '' }] }), /title trống/);
    assert.throws(() => validateDrafts({ tasks: [{ id: 'A-1', title: 'a', size: 'XL' }] }), /size/);
    assert.throws(() => validateDrafts({ tasks: [{ id: 'A-1', title: 'a' }, { id: 'a-1', title: 'b' }] }), /trùng/);
    const ok = validateDrafts(sample);
    assert.equal(ok.tasks[1].id, 'URL-002');
    assert.equal(ok.groups[0].title, 'Quản lý URL');
  });

  test('lấy JSON từ câu trả lời có khối ```json', () => {
    assert.deepEqual(extractJson('Đây:\n```json\n{"a":1}\n```\nxong'), { a: 1 });
    assert.throws(() => extractJson('không có gì'), /không trả JSON/);
  });

  test('markdown của task đọc lại đúng mã, phụ thuộc, cỡ, file, Jira', () => {
    const [, t] = validateDrafts(sample).tasks;
    const md = draftMarkdown({ ...t, files: ['src/a.ts'], jiraKey: 'CMS-12' });
    const back = parseTask(md, 'URL-002');
    assert.equal(back.id, 'URL-002');
    assert.equal(back.title, 'Tạo / sửa URL');
    assert.deepEqual(back.dependsOn, ['URL-001']);
    assert.equal(back.size, 'S');
    assert.deepEqual(back.files, ['src/a.ts']);
    assert.equal(back.jiraKey, 'CMS-12');
    assert.match(md, /Giả định tạm: Dùng/);
  });

  test('phân task: không ghi file nào; đánh dấu task đã có; lưu không ghi đè', async () => {
    const repo = makeRepo({ 'docs/PRD.md': '# PRD\nFR01 quản lý URL', 'docs/tasks/URL-001.md': '# URL-001: Danh sách URL\n' });
    let prompt = '';
    claudeRunner.run = async (o) => {
      prompt = o.prompt;
      o.onText?.('{"frs":[{"id":"FR01"}],"tasks":[');
      return `\`\`\`json\n${JSON.stringify(sample)}\n\`\`\``;
    };
    assert.deepEqual(await prd.listDocs(repo), ['docs/PRD.md']);
    const id = await prd.startSplit(repo, { path: 'docs/PRD.md' }, { mode: 'feature', openQuestions: true, e2e: false });
    let job = prd.getJob(id);
    for (let i = 0; i < 50 && !job.endedAt; i++) {
      await new Promise((r) => setTimeout(r, 20));
      job = prd.getJob(id);
    }
    assert.equal(job.error, null);
    assert.ok(job.steps.every((s) => s.state === 'done'));
    assert.match(prompt, /FR01 quản lý URL/);
    assert.match(prompt, /URL-001 \(Danh sách URL\)/);
    assert.equal(job.result!.matches['URL-001']?.state, 'exists');
    assert.equal(job.result!.matches['URL-002'], undefined);
    assert.equal(existsSync(path.join(repo, 'docs/tasks/URL-002.md')), false, 'chưa bấm lưu thì chưa ghi');

    const saved = await prd.saveDrafts(repo, job.result!.tasks);
    assert.deepEqual(saved, { saved: ['URL-002'], skipped: ['URL-001'] });
    assert.equal(readFileSync(path.join(repo, 'docs/tasks/URL-001.md'), 'utf8'), '# URL-001: Danh sách URL\n');
  });

  test('JSON Claude trả về sai thì job báo lỗi, không có kết quả', async () => {
    const repo = makeRepo({ 'docs/PRD.md': 'x' });
    claudeRunner.run = async () => '{"tasks":[{"id":"bad","title":"x"}]}';
    const id = await prd.startSplit(repo, { path: 'docs/PRD.md' }, { mode: 'fr', openQuestions: false, e2e: false });
    let job = prd.getJob(id);
    for (let i = 0; i < 50 && !job.endedAt; i++) {
      await new Promise((r) => setTimeout(r, 20));
      job = prd.getJob(id);
    }
    assert.match(job.error ?? '', /không đúng dạng/);
    assert.equal(job.result, null);
    assert.ok(job.steps.some((s) => s.state === 'err'));
  });

  test('không đọc tài liệu ngoài repo', async () => {
    const repo = makeRepo({ 'docs/a.md': 'x' });
    await assert.rejects(prd.startSplit(repo, { path: '../x.md' }, { mode: 'fr', openQuestions: false, e2e: false }), /không hợp lệ/);
    await assert.rejects(prd.startSplit(repo, { path: '/etc/hosts' }, { mode: 'fr', openQuestions: false, e2e: false }), /không hợp lệ/);
  });
});

describe('AGT-06 Jira', () => {
  test('link / mã issue / JQL đổi thành JQL', () => {
    assert.match(jira.toJql('https://x.atlassian.net/browse/CMS-12'), /key = CMS-12 OR parent = CMS-12/);
    assert.match(jira.toJql('CMS-12'), /parent = CMS-12/);
    assert.equal(jira.toJql('project = CMS AND sprint in openSprints()'), 'project = CMS AND sprint in openSprints()');
    assert.throws(() => jira.toJql('https://x.atlassian.net/jira/dashboards'), /Không đọc được/);
  });

  test('tách tiêu chí nghiệm thu từ mô tả', () => {
    const r = jira.splitAcceptance('Làm form\n\nAcceptance criteria:\n- Slug a-z\n- Báo trùng\n\nGhi chú khác');
    assert.deepEqual(r.acceptance, ['Slug a-z', 'Báo trùng']);
    assert.match(r.description, /Làm form/);
    assert.deepEqual(jira.splitAcceptance('Chỉ có mô tả').acceptance, []);
  });

  test('token lưu ở data của máy (quyền 600), không trả về giao diện, không vào repo', async () => {
    await jira.saveJiraConfig({ baseUrl: 'https://x.atlassian.net/jira', email: 'a@b', token: 'SECRET' });
    const file = path.join(tmp, 'data', 'jira.json');
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const pub = await jira.publicJiraConfig();
    assert.deepEqual(pub, { baseUrl: 'https://x.atlassian.net', email: 'a@b', hasToken: true, sync: true });
    assert.ok(!JSON.stringify(pub).includes('SECRET'));
    await assert.rejects(jira.saveJiraConfig({ baseUrl: 'http://x', token: 't' }), /https/);
  });

  test('issue thiếu tiêu chí được gắn nhãn; đồng bộ ngược khi Agent bắt đầu', async () => {
    const calls: string[] = [];
    jira.jiraHttp.fetch = async (url, init) => {
      calls.push(`${init.method} ${url.replace('https://x.atlassian.net', '')}`);
      if (url.includes('/search/jql')) {
        return Response.json({
          issues: [
            { key: 'CMS-1', fields: { summary: 'Có AC', description: 'x\nAcceptance criteria:\n- a', status: { name: 'To Do' } } },
            { key: 'CMS-2', fields: { summary: 'Thiếu AC', description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'chỉ mô tả' }] }] } } },
          ],
        });
      }
      if (url.endsWith('/transitions') && init.method === 'GET') return Response.json({ transitions: [{ id: '21', name: 'Start', to: { name: 'In Progress' } }] });
      return new Response(null, { status: 204 });
    };
    const r = await jira.fetchIssues('CMS-1');
    assert.equal(r.tasks[0].missingAC, false);
    assert.equal(r.tasks[1].missingAC, true);
    assert.equal(r.tasks[1].description, 'chỉ mô tả');
    assert.equal(r.tasks[1].jiraKey, 'CMS-2');
    calls.length = 0;
    await jira.syncAgent({ jiraKey: 'CMS-2' } as never, 'start');
    assert.deepEqual(calls, ['GET /rest/api/3/issue/CMS-2/transitions', 'POST /rest/api/3/issue/CMS-2/transitions']);
  });
});
