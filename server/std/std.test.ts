import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

// Unit test Chuẩn hoá repo (STD-01 … 05). Chạy: npm test
// Thư mục mẫu và repo thử đều tạo trong thư mục tạm, không đụng ~/.web-tool hay repo thật.

const tmp = mkdtempSync(path.join(os.tmpdir(), 'web-tool-std-'));
process.env.WEB_TOOL_TEMPLATES_DIR = path.join(tmp, 'templates');
// Không để cấu hình git toàn máy (excludesfile, hook…) ảnh hưởng kết quả; danh tính commit cố định
writeFileSync(path.join(tmp, 'gitconfig'), '');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' });

const { assertMovable, assertOnDisk, assertWritable, StdError } = await import('./safety.ts');
const { loadTemplates, render, renderClaudeMd, templatesDir } = await import('./templates.ts');
const { detectStack } = await import('./detect.ts');
const { scanRepo } = await import('./scan.ts');
const { applyItems, DirtyError, BRANCH } = await import('./apply.ts');
const { repoOverview } = await import('./overview.ts');

after(() => rmSync(tmp, { recursive: true, force: true }));

const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' });

/** Tạo repo thử với các file cho sẵn */
function makeRepo(name: string, files: Record<string, string>, git = true): string {
  const root = path.join(tmp, 'repos', name);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  mkdirSync(root, { recursive: true });
  if (git) {
    sh(root, 'init', '-q', '-b', 'main');
    sh(root, 'add', '-A');
    sh(root, 'commit', '-q', '-m', 'init', '--allow-empty');
  }
  return root;
}

describe('STD-05 assertWritable: không bao giờ ghi ra ngoài danh sách trắng', () => {
  for (const bad of ['src/App.tsx', 'package.json', '../x', '.env', '.env.local', 'docs/.env', '/etc/passwd', 'Docs/a.md', 'claude.md', '.claude/settings.local.json', 'CLAUDE.local.md', 'docs/../src/a.ts']) {
    test(`chặn ${bad}`, () => assert.throws(() => assertWritable(bad), StdError));
  }
  for (const ok of ['CLAUDE.md', '.claude/settings.json', '.claude/commands/plan.md', 'docs/01_ARCHITECTURE.md', 'docs/tasks/_TEMPLATE.md', '.gitignore', '.mcp.json']) {
    test(`cho phép ${ok}`, () => assert.equal(assertWritable(ok), ok));
  }
  test('chuyển chỗ: chỉ nguồn là tài liệu đã nhận diện', () => {
    assert.deepEqual(assertMovable('Docs', 'docs'), { from: 'Docs', to: 'docs' });
    assert.deepEqual(assertMovable('claude-commands', '.claude/commands'), { from: 'claude-commands', to: '.claude/commands' });
    assert.throws(() => assertMovable('src', 'docs/src'), StdError);
    assert.throws(() => assertMovable('Docs', 'src/docs'), StdError);
    assert.throws(() => assertMovable('.env', 'docs/env'), StdError);
  });
  test('không ghi xuyên qua symlink trỏ ra ngoài repo', async () => {
    const root = makeRepo('symlink', { 'a.txt': 'x' }, false);
    const outside = path.join(tmp, 'outside');
    mkdirSync(outside, { recursive: true });
    symlinkSync(outside, path.join(root, 'docs'));
    await assert.rejects(assertOnDisk(root, 'docs/x.md'), StdError);
  });
});

describe('STD-01 thư viện mẫu', () => {
  before(async () => {
    await loadTemplates();
  });
  test('chép đủ 15 mẫu + _common ra thư mục mẫu', async () => {
    const list = await loadTemplates();
    assert.equal(list.length, 15);
    assert.ok(existsSync(path.join(templatesDir(), '_common', 'settings.json.tpl')));
  });
  test('mẫu hỏng JSON bị bỏ qua, không làm sập', async () => {
    mkdirSync(path.join(templatesDir(), 'broken'), { recursive: true });
    writeFileSync(path.join(templatesDir(), 'broken', 'template.json'), '{ not json');
    const list = await loadTemplates();
    assert.equal(list.length, 15);
    rmSync(path.join(templatesDir(), 'broken'), { recursive: true });
  });
  test('render CLAUDE.md của dotnet và react', async () => {
    const list = await loadTemplates();
    const dotnet = await renderClaudeMd(list.find((t) => t.id === 'dotnet')!, 'shop-api');
    assert.match(dotnet, /^# shop-api\n/);
    assert.match(dotnet, /`dotnet test`/);
    assert.doesNotMatch(dotnet, /\{\{/);
    const react = await renderClaudeMd(list.find((t) => t.id === 'react')!, 'shop-web');
    assert.match(react, /^# shop-web\n/);
    assert.match(react, /npx vitest run/);
  });
  test('thay {{cmd.*}}, {{agentDev}} và khối {{#rules}}', async () => {
    const t = (await loadTemplates()).find((x) => x.id === 'go')!;
    const out = render('{{agentDev}} {{cmd.test}}\n{{#rules}}- {{.}}\n{{/rules}}', t, { repoName: 'x' });
    assert.ok(out.startsWith('be-dev go test ./...'));
    assert.equal(out.split('\n- ').length - 1, t.rules.length);
  });
});

describe('STD-02 nhận diện stack', () => {
  const cases: [string, Record<string, string>, string][] = [
    ['react', { 'package.json': JSON.stringify({ dependencies: { react: '19' }, devDependencies: { vite: '6' } }) }, 'react'],
    ['next', { 'package.json': JSON.stringify({ dependencies: { next: '15', react: '19' } }) }, 'next'],
    ['dotnet', { 'src/App.Api/App.Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>', 'App.sln': '' }, 'dotnet'],
    ['spring', { 'pom.xml': '<artifactId>spring-boot-starter-web</artifactId>' }, 'spring'],
    ['go', { 'go.mod': 'module x' }, 'go'],
    ['fastapi', { 'pyproject.toml': 'dependencies = ["fastapi"]' }, 'fastapi'],
    ['plain', { 'run.sh': 'echo hi' }, 'min'],
  ];
  for (const [name, files, want] of cases) {
    test(`${name} → ${want}`, async () => {
      const root = makeRepo(`detect-${name}`, files, false);
      const r = await detectStack(root, await loadTemplates());
      assert.equal(r.best.templateId, want);
    });
  }
  test('monorepo FE + BE trả 2 gợi ý', async () => {
    const root = makeRepo(
      'detect-mono',
      {
        'web/package.json': JSON.stringify({ dependencies: { react: '19' }, devDependencies: { vite: '6' } }),
        'api/go.mod': 'module api',
      },
      false,
    );
    const r = await detectStack(root, await loadTemplates());
    const ids = [r.best.templateId, ...r.others.map((o) => o.templateId)].sort();
    assert.deepEqual(ids, ['go', 'react']);
  });
});

const reactPkg = JSON.stringify({ scripts: { dev: 'vite', build: 'vite build', lint: 'eslint .' }, dependencies: { react: '19' }, devDependencies: { vite: '6' } });

describe('STD-03 quét và chấm điểm', () => {
  test('repo trống lớp vibe: toàn mục Thiếu, điểm 0', async () => {
    const root = makeRepo('scan-empty', { 'package.json': reactPkg, 'src/main.tsx': '' });
    const r = await scanRepo(root, await loadTemplates());
    assert.equal(r.templateId, 'react');
    assert.equal(r.score, 0);
    assert.ok(r.items.some((i) => i.type === 'add' && i.path === 'CLAUDE.md'));
    assert.ok(r.items.every((i) => i.type === 'add'), JSON.stringify(r.items.map((i) => [i.type, i.path])));
  });

  test('đúng loại move / fix / extra, điểm = ok / (tổng − extra) × 10', async () => {
    const root = makeRepo('scan-mixed', {
      'package.json': reactPkg,
      'CLAUDE.md': '# x\n\n## Stack\n- React\n\n## Quy tắc\n- a\n\nĐọc @Docs/01_ARCHITECTURE.md\n',
      'Docs/01_ARCHITECTURE.md': '# A\n\n## Tổng quan\nmột\nhai\nba\n',
      'claude-commands/plan.md': 'plan',
      '.gitignore': 'node_modules/\n',
      'notes.txt': 'cũ',
    });
    const r = await scanRepo(root, await loadTemplates());
    const by = (id: string) => r.items.find((i) => i.id === id);
    assert.equal(by('docs-move')?.type, 'move');
    assert.equal(by('docs-move')?.to, 'docs/');
    assert.equal(by('commands-move')?.type, 'move');
    assert.equal(by('claude-sections')?.type, 'fix');
    assert.match(by('claude-sections')!.reason, /Lệnh/);
    assert.equal(by('gitignore')?.type, 'fix');
    assert.equal(by('extra-notes.txt')?.type, 'extra');
    assert.equal(by('doc-01')?.type, 'ok');
    const counted = r.items.filter((i) => i.type !== 'extra');
    assert.equal(r.score, Math.round((counted.filter((i) => i.type === 'ok').length / counted.length) * 10));
  });

  test('mục 4.2: thư mục docs bị code tham chiếu thành Cần bạn', async () => {
    const root = makeRepo('scan-ref', {
      'package.json': reactPkg,
      'Docs/help.md': '# help',
      'src/help.ts': "export const HELP = 'Docs/help.md';\n",
    });
    const r = await scanRepo(root, await loadTemplates());
    const mv = r.items.find((i) => i.id === 'docs-move')!;
    assert.equal(mv.manual, true);
    assert.equal(mv.defaultSelected, false);
    assert.ok(mv.codeRefs?.some((x) => x.startsWith('src/help.ts:1')));
  });

  test('CLAUDE.md quá 300 dòng: tách sang docs', async () => {
    const long = Array.from({ length: 200 }, (_, i) => `- kiến trúc ${i}`).join('\n');
    const conv = Array.from({ length: 150 }, (_, i) => `- quy ước ${i}`).join('\n');
    const root = makeRepo('scan-long', {
      'package.json': reactPkg,
      'CLAUDE.md': `# x\n\n## Stack\n- a\n\n## Lệnh\n- \`npm run dev\`\n\n## Kiến trúc\n${long}\n\n## Quy ước đặt tên\n${conv}\n\n## Quy tắc\n- a\n\n## Khi xong việc\n- test\n`,
    });
    const r = await scanRepo(root, await loadTemplates());
    const split = r.items.find((i) => i.id === 'claude-split')!;
    assert.equal(split.split, true);
    const op = split.ops![0] as { op: 'split'; content: string; moves: { to: string }[] };
    assert.deepEqual(op.moves.map((m) => m.to).sort(), ['docs/01_ARCHITECTURE.md', 'docs/02_CODING_CONVENTIONS.md']);
    assert.ok(op.content.split('\n').length < 40);
  });
});

describe('STD-05 áp dụng an toàn', () => {
  test('tạo nhánh, 1 commit, không push, điểm tăng, sửa đường dẫn trong CLAUDE.md', async () => {
    const root = makeRepo('apply-ok', {
      'package.json': reactPkg,
      'CLAUDE.md': '# x\n\n## Stack\n- React\n\nĐọc @Docs/01_ARCHITECTURE.md\n',
      'Docs/01_ARCHITECTURE.md': '# A\n\n## Tổng quan\nmột\nhai\nba\n',
      '.gitignore': 'node_modules/\n',
    });
    const templates = await loadTemplates();
    const before = await scanRepo(root, templates);
    const report = await applyItems(root, before.items.filter((i) => i.defaultSelected), { branch: true, commit: true });
    assert.equal(report.ok, true, report.error ?? "");
    assert.equal(sh(root, 'branch', '--show-current').trim(), BRANCH);
    assert.equal(sh(root, 'rev-list', '--count', 'main..HEAD').trim(), '1');
    assert.equal(sh(root, 'status', '--porcelain').trim(), '');
    assert.equal(sh(root, 'log', '-1', '--format=%s').trim(), 'chore: chuẩn hoá cấu trúc vibe code');
    const claude = readFileSync(path.join(root, 'CLAUDE.md'), 'utf8');
    assert.match(claude, /@docs\/01_ARCHITECTURE\.md/);
    assert.match(claude, /<!-- vibe:added -->/);
    assert.ok(claude.startsWith('# x\n\n## Stack\n- React\n'), 'nội dung cũ giữ nguyên');
    assert.match(readFileSync(path.join(root, '.gitignore'), 'utf8'), /^node_modules\/\n[\s\S]*CLAUDE\.local\.md/);
    const after = await scanRepo(root, templates);
    assert.ok(after.score > before.score, `${before.score} → ${after.score}`);
    // Không có remote, không push: chỉ kiểm tra không cấu hình upstream
    assert.equal(sh(root, 'remote').trim(), '');
  });

  test('không bao giờ ghi đè: trùng tên thì ghi *.vibe-new.md', async () => {
    const root = makeRepo('apply-side', { 'package.json': reactPkg });
    const templates = await loadTemplates();
    const r = await scanRepo(root, templates);
    const item = r.items.find((i) => i.path === 'docs/00_PRODUCT_OVERVIEW.md')!;
    // File xuất hiện sau khi quét (agent vừa tạo)
    mkdirSync(path.join(root, 'docs'), { recursive: true });
    writeFileSync(path.join(root, 'docs/00_PRODUCT_OVERVIEW.md'), 'của tôi\n');
    sh(root, 'add', '-A');
    sh(root, 'commit', '-q', '-m', 'docs');
    const report = await applyItems(root, [item], { branch: true, commit: true });
    assert.equal(report.ok, true, report.error ?? "");
    assert.deepEqual(report.sideFiles, ['docs/00_PRODUCT_OVERVIEW.vibe-new.md']);
    assert.equal(readFileSync(path.join(root, 'docs/00_PRODUCT_OVERVIEW.md'), 'utf8'), 'của tôi\n');
  });

  test('file mới bị .gitignore bỏ qua: không ép commit, báo lại', async () => {
    const root = makeRepo('apply-ignored', { 'package.json': reactPkg, '.gitignore': '.claude/\n' });
    const r = await scanRepo(root, await loadTemplates());
    const report = await applyItems(root, r.items.filter((i) => i.defaultSelected), { branch: true, commit: true });
    assert.equal(report.ok, true, report.error ?? "");
    assert.ok(report.ignoredFiles?.includes('.claude/settings.json'));
    assert.ok(existsSync(path.join(root, '.claude/settings.json')));
    assert.equal(sh(root, 'ls-files', '.claude').trim(), '');
    assert.notEqual(sh(root, 'ls-files', 'CLAUDE.md').trim(), '');
  });

  test('báo file vừa tạo cần điền theo repo: CLAUDE.md và docs còn (điền), không kèm _TEMPLATE', async () => {
    const root = makeRepo('apply-fillable', { 'package.json': reactPkg });
    const r = await scanRepo(root, await loadTemplates());
    const report = await applyItems(root, r.items.filter((i) => i.defaultSelected), { branch: true, commit: true });
    assert.equal(report.ok, true, report.error ?? '');
    const fill = report.fillable ?? [];
    assert.equal(fill[0], 'CLAUDE.md');
    assert.ok(fill.includes('docs/04_UI_GUIDE.md'));
    assert.ok(!fill.some((f) => f.includes('_TEMPLATE') || f.startsWith('.claude/')));
    assert.ok(report.files?.some((f) => f.path === 'docs/04_UI_GUIDE.md' && f.kind === 'add'));
  });

  test('lỗi giữa chừng: repo về nguyên trạng, xoá nhánh vừa tạo', async () => {
    const root = makeRepo('apply-fail', { 'package.json': reactPkg, 'docs/keep.md': 'x\n' });
    const head = sh(root, 'rev-parse', 'HEAD').trim();
    const items = [
      { id: 'a', type: 'add' as const, path: 'CLAUDE.md', reason: '', defaultSelected: true, ops: [{ op: 'create' as const, path: 'CLAUDE.md', content: '# x\n' }] },
      // docs/bad.md là thư mục: chèn thêm sẽ hỏng ở bước sau
      { id: 'b', type: 'fix' as const, path: 'docs/bad.md', reason: '', defaultSelected: true, ops: [{ op: 'append' as const, path: 'docs/bad.md', lines: ['x'] }] },
    ];
    mkdirSync(path.join(root, 'docs/bad.md'));
    writeFileSync(path.join(root, 'docs/bad.md/.keep'), '');
    sh(root, 'add', '-A');
    sh(root, 'commit', '-q', '-m', 'bad');
    const head2 = sh(root, 'rev-parse', 'HEAD').trim();
    assert.notEqual(head, head2);
    const report = await applyItems(root, items, { branch: true, commit: true });
    assert.equal(report.ok, false);
    assert.equal(sh(root, 'branch', '--show-current').trim(), 'main');
    assert.equal(sh(root, 'rev-parse', 'HEAD').trim(), head2);
    assert.equal(sh(root, 'branch', '--list', `${BRANCH}*`).trim(), '');
    assert.equal(existsSync(path.join(root, 'CLAUDE.md')), false);
    assert.equal(sh(root, 'status', '--porcelain').trim(), '');
  });

  test('ghi ngoài danh sách trắng: dừng trước khi đụng vào repo', async () => {
    const root = makeRepo('apply-deny', { 'package.json': reactPkg });
    const items = [{ id: 'x', type: 'add' as const, path: 'src/App.tsx', reason: '', defaultSelected: true, ops: [{ op: 'create' as const, path: 'src/App.tsx', content: 'hack' }] }];
    await assert.rejects(applyItems(root, items, { branch: true, commit: true }), StdError);
    assert.equal(sh(root, 'branch', '--show-current').trim(), 'main');
    assert.equal(existsSync(path.join(root, 'src/App.tsx')), false);
  });

  test('repo có thay đổi chưa commit: báo DirtyError (hàng loạt bỏ qua repo này)', async () => {
    const root = makeRepo('apply-dirty', { 'package.json': reactPkg });
    writeFileSync(path.join(root, 'wip.ts'), 'x');
    const r = await scanRepo(root, await loadTemplates());
    await assert.rejects(applyItems(root, r.items.filter((i) => i.defaultSelected), { branch: true, commit: true }), DirtyError);
    assert.equal(sh(root, 'branch', '--show-current').trim(), 'main');
  });

  test('stash rồi tiếp tục: thay đổi cũ nằm trong stash', async () => {
    const root = makeRepo('apply-stash', { 'package.json': reactPkg });
    writeFileSync(path.join(root, 'wip.ts'), 'x');
    const r = await scanRepo(root, await loadTemplates());
    const report = await applyItems(root, r.items.filter((i) => i.defaultSelected), { branch: true, commit: true, stash: true });
    assert.equal(report.ok, true, report.error ?? "");
    assert.equal(report.stashed, true);
    assert.match(sh(root, 'stash', 'list'), /chuẩn hoá repo/);
  });

  test('repo không phải git: ghi thẳng, không nhánh, không commit', async () => {
    const root = makeRepo('apply-nogit', { 'package.json': reactPkg }, false);
    const r = await scanRepo(root, await loadTemplates());
    assert.equal(r.isGit, false);
    const report = await applyItems(root, r.items.filter((i) => i.defaultSelected), { branch: true, commit: true });
    assert.equal(report.ok, true, report.error ?? "");
    assert.equal(report.branch, null);
    assert.ok(existsSync(path.join(root, 'CLAUDE.md')));
    assert.ok(existsSync(path.join(root, '.claude/settings.json')));
  });
});

describe('Tổng quan repo', () => {
  test('lớp vibe: đánh dấu thiếu / còn (điền); mã nguồn: có, repo không có, ngoài mẫu', async () => {
    const root = makeRepo('overview', {
      'package.json': reactPkg,
      'CLAUDE.md': '# x\n\n## Stack\n- React\n',
      'docs/00_PRODUCT_OVERVIEW.md': '# P\n\n## Mục tiêu\n\n(điền)\n',
      'src/features/login/index.ts': '',
      'src/main.tsx': '',
      'server/index.ts': '',
      'vite.config.ts': '',
    });
    const templates = await loadTemplates();
    const r = await scanRepo(root, templates);
    const t = templates.find((x) => x.id === r.templateId)!;
    assert.equal(t.id, 'react');
    const o = await repoOverview(root, t, r);
    const v = (name: string) => o.vibe.find((x) => x.name === name);
    assert.equal(v('CLAUDE.md')?.file, 'CLAUDE.md');
    assert.equal(v('settings.json')?.status, 'missing');
    assert.equal(v('00_PRODUCT_OVERVIEW.md')?.status, 'blank');
    assert.equal(v('01_ARCHITECTURE.md')?.status, 'missing');
    const s = (name: string) => o.src.find((x) => x.name === name);
    assert.equal(s('src/')?.status, 'ok');
    assert.equal(s('features/')?.status, 'ok');
    assert.equal(s('<feature>/')?.status, 'ok');
    assert.match(s('<feature>/')!.note, /login/);
    assert.equal(s('pages/')?.status, 'absent');
    assert.equal(s('main.tsx')?.status, 'extra');
    assert.equal(s('main.tsx')?.file, 'src/main.tsx');
    assert.equal(s('server/')?.status, 'extra');
    assert.equal(s('vite.config.ts')?.status, 'ok');
    // Lớp vibe và thư mục bỏ qua không lặp lại ở phần mã nguồn
    assert.ok(!o.src.some((x) => x.name === 'CLAUDE.md' || x.name === 'docs/' || x.name === '.git/'));
  });
});
