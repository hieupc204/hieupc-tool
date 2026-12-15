import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

// Unit test Đồng bộ dữ liệu Claude CLI (CDS-01, CDS-02). Chạy: npm test
// Hai "máy" là hai thư mục ~/.claude giả (CLAUDE_CONFIG_DIR) trong thư mục tạm; không chạy claude thật.

const tmp = mkdtempSync(path.join(os.tmpdir(), 'web-tool-cds-'));
writeFileSync(path.join(tmp, 'gitconfig'), '');
process.env.GIT_CONFIG_GLOBAL = path.join(tmp, 'gitconfig');
const realTmp = execFileSync('realpath', [tmp], { encoding: 'utf8' }).trim();
after(() => rmSync(tmp, { recursive: true, force: true }));

const paths = await import('./paths.ts');
const merge = await import('./merge.ts');
const { collect } = await import('./collect.ts');
const pkgMod = await import('./pkg.ts');
const imp = await import('./importPkg.ts');
paths.cdConfig.dataDir = path.join(realTmp, 'data');
const express = (await import('express')).default;
const router = await import('./router.ts');

const ORIGIN = 'git@github.com:me/web-tool.git';

function makeRepo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['remote', 'add', 'origin', ORIGIN], { cwd: dir });
  return dir;
}

function write(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const line = (o: object) => JSON.stringify(o);
const read = (file: string) => readFileSync(file, 'utf8');

/** Dựng ~/.claude giả của máy A cho repo `root` */
function seedMachineA(claude: string, root: string) {
  const enc = paths.encodeProject(root);
  const proj = path.join(claude, 'projects', enc);
  write(
    path.join(proj, 's1.jsonl'),
    `${[
      line({ type: 'user', cwd: root, timestamp: '2026-12-01T10:00:00Z', message: `mở ${root}/src/a.ts` }),
      line({ type: 'assistant', cwd: root, timestamp: '2026-12-01T10:01:00Z', message: `không đụng ${root}-2/x và ${root}.worktrees/feat-x` }),
    ].join('\n')}\n`,
  );
  write(path.join(proj, 's1', 'subagents', 'agent-1.jsonl'), `${line({ cwd: root, timestamp: '2026-12-01T10:00:30Z' })}\n`);
  write(path.join(proj, 's1', 'tool-results', 'r1.txt'), `kết quả trong ${root}\n`);
  write(path.join(proj, 'memory', 'MEMORY.md'), '- [Quy ước](rule.md) — một dòng\n');
  write(path.join(proj, 'memory', 'rule.md'), `Repo ở ${root}; memory ở ~/.claude/projects/${enc}/memory\n`);
  // Chạy claude trong thư mục con của repo: thư mục phiên riêng, vẫn thuộc repo
  write(path.join(claude, 'projects', paths.encodeProject(`${root}/app`), 's2.jsonl'), `${line({ type: 'user', cwd: `${root}/app`, timestamp: '2026-12-01T09:00:00Z' })}\n`);
  // Repo anh em <repo>-tools: tên thư mục mã hoá bắt đầu giống hệt, cwd thì ngoài repo
  write(path.join(claude, 'projects', paths.encodeProject(`${root}-tools`), 't1.jsonl'), `${line({ cwd: `${root}-tools` })}\n`);
  // Worktree Agent và repo tên gần giống: không được gom
  write(path.join(claude, 'projects', paths.encodeProject(`${root}.worktrees/feat-x`), 'w1.jsonl'), `${line({ cwd: `${root}.worktrees/feat-x` })}\n`);
  write(path.join(claude, 'projects', paths.encodeProject(`${root}-2`), 'o1.jsonl'), `${line({ cwd: `${root}-2` })}\n`);
  write(path.join(claude, 'file-history', 's1', 'abc@v1'), `nội dung file thật nhắc ${root}\n`);
  write(path.join(claude, 'tasks', 's1', '1.json'), line({ subject: 'việc 1' }));
  write(path.join(claude, 'plans', 'ke-hoach-of-s1.md'), `# Kế hoạch ${root}\n`);
  write(path.join(claude, 'plans', 'khac-of-zzz.md'), '# Không thuộc repo\n');
  write(
    path.join(claude, '.claude.json'),
    JSON.stringify({
      numStartups: 5,
      projects: {
        [root]: { allowedTools: ['Bash(ls)'], mcpServers: { docs: { command: 'docs-mcp' } }, hasTrustDialogAccepted: true, lastCost: 1.5 },
        '/khac': { allowedTools: ['X'] },
      },
    }),
  );
  write(
    path.join(claude, 'history.jsonl'),
    `${[
      line({ display: 'sửa lỗi', timestamp: 1, project: root }),
      line({ display: 'trong thư mục con', timestamp: 2, project: `${root}/src` }),
      line({ display: 'repo khác', timestamp: 3, project: `${root}-2` }),
    ].join('\n')}\n`,
  );
  write(path.join(root, 'CLAUDE.local.md'), `Ghi chú riêng, repo ở ${root}\n`);
  write(
    path.join(root, '.claude', 'settings.local.json'),
    JSON.stringify({ permissions: { allow: ['Bash(npm test)'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: `${root}/.claude/harness/stop-gate.sh` }] }] } }),
  );
}

const claudeA = path.join(realTmp, 'claudeA');
const claudeB = path.join(realTmp, 'claudeB');
const rootA = makeRepo(path.join(realTmp, 'mayA', 'web-tool'));
const rootB = makeRepo(path.join(realTmp, 'mayB', 'code', 'web-tool'));
const sync = path.join(realTmp, 'iCloud');
mkdirSync(sync);

const useMachine = (dir: string) => (process.env.CLAUDE_CONFIG_DIR = dir);

before(() => {
  seedMachineA(claudeA, rootA);
  write(path.join(claudeB, '.claude.json'), JSON.stringify({ projects: { '/khac-b': { allowedTools: ['Y'] } } }));
  write(path.join(claudeB, 'history.jsonl'), `${line({ display: 'máy B', timestamp: 9, project: '/khac-b' })}\n`);
});

async function exportA(): Promise<string> {
  useMachine(claudeA);
  const { file } = await pkgMod.exportRepo({ root: rootA, repoName: 'web-tool', syncDir: sync, host: 'mayA', claudeVersion: '2.1.0' });
  return file;
}

async function open(file: string) {
  const list = await pkgMod.listPackages(sync, 'github.com/me/web-tool', 'mayB', rootB);
  const entry = list.find((p) => p.file === file);
  assert.ok(entry, 'thấy gói trong thư mục đồng bộ');
  return pkgMod.openPackage(sync, file, entry);
}

async function importToB(file: string) {
  useMachine(claudeB);
  const pkg = await open(file);
  try {
    const plan = await imp.planImport(pkg, rootB, 'mayB');
    return { plan, ...(await imp.applyImport(plan, { root: rootB, file, host: 'mayA' })) };
  } finally {
    await pkg.close();
  }
}

describe('CDS-01 Gom và xuất dữ liệu', () => {
  test('CDS-01 mã hoá đường dẫn như Claude Code', () => {
    assert.equal(paths.encodeProject('/Volumes/HIEUPC-DATA/Project/web-tool'), '-Volumes-HIEUPC-DATA-Project-web-tool');
    assert.equal(paths.encodeProject('/a/b_c.d e'), '-a-b-c-d-e');
  });

  test('CDS-01 đổi đường dẫn đúng ranh giới: không đụng repo tên gần giống, worktree', () => {
    const t = paths.rewritePaths('"cwd":"/a/web-tool" /a/web-tool/src /a/web-tool-2 /a/web-tool.worktrees/x /x/a/web-tool p/-a-web-tool/m -a-web-tool-2', '/a/web-tool', '/b/web-tool');
    assert.equal(t, '"cwd":"/b/web-tool" /b/web-tool/src /a/web-tool-2 /a/web-tool.worktrees/x /x/a/web-tool p/-b-web-tool/m -a-web-tool-2');
  });

  test('CDS-01 chuẩn hoá link origin', () => {
    assert.equal(merge.normalizeRemote('git@github.com:Me/Web-Tool.git'), 'github.com/me/web-tool');
    assert.equal(merge.normalizeRemote('https://user@github.com/me/web-tool'), 'github.com/me/web-tool');
    assert.equal(merge.normalizeRemote('ssh://git@host:22/me/r.git'), 'host/me/r');
  });

  test('CDS-01 gom đúng repo chính, bỏ worktree và repo tên gần giống', async () => {
    useMachine(claudeA);
    const inv = await collect(rootA);
    const rels = inv.entries.map((e) => e.rel);
    assert.deepEqual(inv.sessionIds.sort(), ['s1', 's2']);
    assert.deepEqual(
      inv.projectDirs.map((d) => [d.sub, d.sessions]),
      [
        ['', 1],
        ['app', 1],
      ],
    );
    assert.ok(rels.includes('subproject/app/s2.jsonl'));
    assert.ok(rels.includes('project/s1/subagents/agent-1.jsonl'));
    assert.ok(rels.includes('file-history/s1/abc@v1'));
    assert.ok(rels.includes('plans/ke-hoach-of-s1.md'));
    assert.ok(!rels.some((r) => r.includes('khac-of-zzz') || r.includes('w1.jsonl') || r.includes('o1.jsonl') || r.includes('t1.jsonl')));
    assert.deepEqual(inv.counts, { sessions: 2, subagents: 1, memory: 2, other: 1, history: 2, fileHistory: 1, tasks: 1, plans: 1, repoFiles: 2, settings: true });
    // Không mang cờ tin thư mục và thống kê
    assert.deepEqual(inv.claudeEntry, { allowedTools: ['Bash(ls)'], mcpServers: { docs: { command: 'docs-mcp' } } });
  });

  test('CDS-01 xuất gói + manifest cạnh bên, checksum đúng, chỉ giữ 3 gói mỗi máy', async () => {
    const files: string[] = [];
    for (let i = 0; i < 4; i++) {
      files.push(await exportA());
      await new Promise((r) => setTimeout(r, 5));
    }
    const list = await pkgMod.listPackages(sync, 'github.com/me/web-tool', 'mayA', rootA);
    assert.equal(list.length, 3);
    assert.equal(list[0].file, files[3]);
    assert.ok(list.every((p) => p.ready && p.mine && p.host === 'mayA'));
    assert.ok(!existsSync(path.join(sync, files[0])));
    assert.ok(!readdirSync(sync).some((n) => n.endsWith('.part')));
    const side = JSON.parse(read(path.join(sync, files[3].replace(/\.tar\.gz$/, '.manifest.json'))));
    assert.equal(side.packageSha256, await paths.sha256File(path.join(sync, files[3])));
    assert.equal(side.manifest.root, rootA);
    assert.ok(side.manifest.files.some((f: { path: string }) => f.path === 'history.jsonl'));
  });
});

describe('CDS-02 Nhập vào máy khác', () => {
  let file = '';
  before(async () => {
    file = await exportA();
  });

  test('CDS-02 nhập lần đầu: phiên vào đúng thư mục mới, đường dẫn đã đổi, cài đặt gộp an toàn', async () => {
    const { result, plan } = await importToB(file);
    assert.equal(result.totals.new, plan.ops.length);
    const proj = path.join(claudeB, 'projects', paths.encodeProject(rootB));
    const s1 = read(path.join(proj, 's1.jsonl'));
    assert.ok(s1.includes(`"cwd":"${rootB}"`));
    assert.ok(!s1.includes(`"cwd":"${rootA}"`));
    // Repo tên gần giống / worktree trong nội dung giữ nguyên
    assert.ok(s1.includes(`${rootA}-2/x`) && s1.includes(`${rootA}.worktrees/feat-x`));
    assert.ok(read(path.join(proj, 'memory', 'rule.md')).includes(`projects/${paths.encodeProject(rootB)}/memory`));
    // Phiên chạy ở thư mục con vào đúng thư mục phiên của thư mục con trên máy mới
    const s2 = read(path.join(claudeB, 'projects', paths.encodeProject(`${rootB}/app`), 's2.jsonl'));
    assert.ok(s2.includes(`"cwd":"${rootB}/app"`));
    // Bản lưu file thật không đổi
    assert.equal(read(path.join(claudeB, 'file-history', 's1', 'abc@v1')), `nội dung file thật nhắc ${rootA}\n`);

    const cj = JSON.parse(read(path.join(claudeB, '.claude.json')));
    assert.deepEqual(cj.projects[rootB], { allowedTools: ['Bash(ls)'], mcpServers: { docs: { command: 'docs-mcp' } } });
    assert.deepEqual(cj.projects['/khac-b'], { allowedTools: ['Y'] });

    const hist = read(path.join(claudeB, 'history.jsonl')).trim().split('\n');
    assert.equal(hist.length, 3);
    assert.ok(hist[2].includes(`"project":"${rootB}/src"`));

    const settings = JSON.parse(read(path.join(rootB, '.claude', 'settings.local.json')));
    assert.deepEqual(settings, { permissions: { allow: ['Bash(npm test)'] } });
    assert.match(read(path.join(rootB, 'CLAUDE.local.md')), new RegExp(rootB.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(read(path.join(rootB, '.git', 'info', 'exclude')), /\/CLAUDE\.local\.md/);
  });

  test('CDS-02 nhập lại cùng gói: không thêm gì, lịch sử bỏ trùng', async () => {
    useMachine(claudeB);
    const pkg = await open(file);
    try {
      const plan = await imp.planImport(pkg, rootB, 'mayB');
      const p = imp.previewOf(plan);
      assert.equal(p.items.length, 0);
      assert.deepEqual(p.history, { add: 0, dup: 2 });
      assert.equal(plan.settings, null);
    } finally {
      await pkg.close();
    }
  });

  test('CDS-02 luật phiên trùng mã: dài hơn thì lấy, rẽ nhánh thì bản mới hơn thắng', () => {
    const a = `${line({ timestamp: '2026-12-01T10:00:00Z' })}\n`;
    const ab = `${a}${line({ timestamp: '2026-12-01T11:00:00Z' })}\n`;
    const ac = `${a}${line({ timestamp: '2026-12-01T12:00:00Z' })}\n`;
    assert.deepEqual(merge.decideJsonl(a, ab), { kind: 'update' });
    assert.deepEqual(merge.decideJsonl(ab, a), { kind: 'keep' });
    assert.deepEqual(merge.decideJsonl(ab, ac), { kind: 'conflict', incomingWins: true });
    assert.deepEqual(merge.decideJsonl(ac, ab), { kind: 'conflict', incomingWins: false });
  });

  test('CDS-02 máy B đã đi tiếp: phiên rẽ nhánh lưu .conflict, memory khác lưu .imported', async () => {
    const proj = path.join(claudeB, 'projects', paths.encodeProject(rootB));
    // Máy B ghi tiếp phiên s1 bằng một dòng mới hơn mọi dòng của máy A
    const bLine = line({ type: 'user', cwd: rootB, timestamp: '2026-12-02T09:00:00Z' });
    write(path.join(proj, 's1.jsonl'), `${read(path.join(proj, 's1.jsonl'))}${bLine}\n`);
    write(path.join(proj, 'memory', 'rule.md'), 'Máy B sửa memory\n');
    // Máy A cũng đi tiếp (dòng cũ hơn của B) rồi xuất lại
    useMachine(claudeA);
    const projA = path.join(claudeA, 'projects', paths.encodeProject(rootA));
    write(path.join(projA, 's1.jsonl'), `${read(path.join(projA, 's1.jsonl'))}${line({ type: 'user', cwd: rootA, timestamp: '2026-12-01T20:00:00Z' })}\n`);
    const again = await exportA();

    const { result } = await importToB(again);
    assert.equal(result.totals.conflict, 1);
    assert.equal(result.totals.imported, 1);
    assert.ok(read(path.join(proj, 's1.jsonl')).includes(bLine), 'bản máy B (mới hơn) giữ chỗ chính');
    assert.ok(existsSync(path.join(proj, 's1.jsonl.conflict-mayA')));
    assert.equal(read(path.join(proj, 'memory', 'rule.md')), 'Máy B sửa memory\n');
    assert.ok(existsSync(path.join(proj, 'memory', 'rule.imported.md')));
  });

  test('CDS-02 hoàn tác: gỡ file đã tạo, trả lại mục cài đặt và lịch sử; file claude đã ghi tiếp thì giữ', async () => {
    const rootC = makeRepo(path.join(realTmp, 'mayB', 'repo-c'));
    useMachine(claudeB);
    const pkg = await open(file);
    let journal;
    try {
      const plan = await imp.planImport(pkg, rootC, 'mayB');
      ({ journal } = await imp.applyImport(plan, { root: rootC, file, host: 'mayA' }));
    } finally {
      await pkg.close();
    }
    const proj = path.join(claudeB, 'projects', paths.encodeProject(rootC));
    // claude chạy tiếp ở máy B sau khi nhập
    write(path.join(proj, 'memory', 'MEMORY.md'), '- đã ghi thêm sau khi nhập\n');
    const res = await imp.revert(journal);
    assert.deepEqual(res.skipped, [path.join(proj, 'memory', 'MEMORY.md')]);
    assert.ok(!existsSync(path.join(proj, 's1.jsonl')));
    assert.ok(existsSync(path.join(proj, 'memory', 'MEMORY.md')));
    const cj = JSON.parse(read(path.join(claudeB, '.claude.json')));
    assert.equal(cj.projects[rootC], undefined);
    assert.ok(!read(path.join(claudeB, 'history.jsonl')).includes(rootC));
    assert.ok(read(path.join(claudeB, 'history.jsonl')).includes(rootB), 'lịch sử của lần nhập khác giữ nguyên');
  });

  test('CDS-02 hỏng giữa chừng: tự hoàn tác, không để lại file nào', async () => {
    const rootD = makeRepo(path.join(realTmp, 'mayB', 'repo-d'));
    useMachine(claudeB);
    const before = read(path.join(claudeB, '.claude.json'));
    const pkg = await open(file);
    try {
      const plan = await imp.planImport(pkg, rootD, 'mayB');
      // Chặn một file đích bằng thư mục có sẵn file con: đổi tên đè lên sẽ hỏng
      const proj = path.join(claudeB, 'projects', paths.encodeProject(rootD));
      write(path.join(proj, 'memory', 'rule.md', 'chan'), 'x');
      await assert.rejects(imp.applyImport(plan, { root: rootD, file, host: 'mayA' }));
      assert.ok(!existsSync(path.join(proj, 's1.jsonl')));
      assert.equal(read(path.join(claudeB, '.claude.json')), before);
      assert.ok(!existsSync(path.join(rootD, 'CLAUDE.local.md')));
    } finally {
      await pkg.close();
    }
  });

  test('CDS-02 gói không tin cậy: sai checksum, symlink, tên thoát ra ngoài đều bị từ chối', async () => {
    assert.equal(pkgMod.safeName('../etc/passwd'), null);
    assert.equal(pkgMod.safeName('/abs'), null);
    assert.equal(pkgMod.safeName('project/a/../../b'), null);
    assert.equal(pkgMod.safeName('./project/s1.jsonl'), 'project/s1.jsonl');

    // Sai checksum (gói đang đồng bộ dở)
    const sidePath = path.join(sync, file.replace(/\.tar\.gz$/, '.manifest.json'));
    const side = JSON.parse(read(sidePath));
    writeFileSync(sidePath, JSON.stringify({ ...side, packageSha256: 'x'.repeat(64) }));
    await assert.rejects(open(file), /checksum/);
    writeFileSync(sidePath, JSON.stringify(side));

    // Gói có symlink trỏ ra ngoài
    const evilDir = mkdtempSync(path.join(realTmp, 'evil-'));
    write(path.join(evilDir, 'manifest.json'), JSON.stringify(side.manifest));
    mkdirSync(path.join(evilDir, 'project'));
    symlinkSync('/etc/hosts', path.join(evilDir, 'project', 's1.jsonl'));
    const evil = 'web-tool__evil__20261201-000000-000.tar.gz';
    execFileSync('tar', ['-czf', path.join(sync, evil), '-C', evilDir, 'manifest.json', 'project'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
    const bytes = readFileSync(path.join(sync, evil)).length;
    writeFileSync(
      path.join(sync, evil.replace(/\.tar\.gz$/, '.manifest.json')),
      JSON.stringify({ manifest: { ...side.manifest, host: 'evil', createdAt: 1 }, packageBytes: bytes, packageSha256: await paths.sha256File(path.join(sync, evil)) }),
    );
    await assert.rejects(open(evil), /symlink/);
    assert.throws(() => pkgMod.packagePath(sync, '../x.tar.gz'), /không hợp lệ/);
    // Thư mục con trong gói không được thoát ra ngoài repo
    assert.deepEqual(imp.splitProject('subproject/a%2Fb/s.jsonl'), { sub: 'a/b', rest: 's.jsonl' });
    assert.throws(() => imp.splitProject('subproject/..%2F..%2Fetc/x'), /không hợp lệ/);
    assert.throws(() => imp.splitProject('subproject/%2Fetc/x'), /không hợp lệ/);
  });
});

describe('CDS-02 API /api/claude-data', () => {
  let base = '';
  let server: import('node:http').Server;
  let running: string[] = [];

  before(async () => {
    router.cdIO.running = async () => running;
    router.cdIO.host = () => 'mayB';
    router.cdIO.claudeVersion = async () => '2.1.0';
    router.cdIO.savedRepos = async () => [{ path: rootB, name: 'web-tool' }];
    const app = express();
    app.use(express.json());
    app.use('/api/claude-data', router.createClaudeDataRouter());
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/claude-data`;
  });
  after(() => new Promise<void>((r) => server.close(() => r())));

  const call = async (p: string, method = 'GET', body?: unknown) => {
    const res = await fetch(`${base}${p}`, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: (await res.json()) as Record<string, any> };
  };

  test('CDS-02 thư mục đồng bộ không được nằm trong repo hay ~/.claude', async () => {
    useMachine(claudeB);
    assert.equal((await call('/settings', 'PUT', { syncDir: path.join(rootB, '.claude') })).status, 400);
    assert.equal((await call('/settings', 'PUT', { syncDir: claudeB })).status, 400);
    assert.equal((await call('/settings', 'PUT', { syncDir: sync })).data.syncDir, sync);
  });

  test('CDS-02 đang có claude chạy trong repo thì xem trước báo chặn, nhập trả 409', async () => {
    useMachine(claudeB);
    const { data } = await call(`/packages?repo=${encodeURIComponent(rootB)}`);
    const pkg = data.packages.find((p: { host: string }) => p.host === 'mayA');
    running = ['pty-1'];
    const pv = await call('/preview', 'POST', { repo: rootB, file: pkg.file });
    assert.equal(pv.status, 202);
    const job = await router.waitJob(pv.data.job.id);
    assert.equal(job.error, null);
    assert.match(String((job.result as { blocked: string }).blocked), /phiên claude/);
    const im = await call('/import', 'POST', { repo: rootB, file: pkg.file });
    assert.equal(im.status, 409);
    running = [];
    const ok = await call('/import', 'POST', { repo: rootB, file: pkg.file });
    assert.equal(ok.status, 202);
    const done = await router.waitJob(ok.data.job.id);
    assert.equal(done.error, null);
    const settings = await call('/settings');
    assert.equal(settings.data.imports[rootB].host, 'mayA');
    const undo = await call('/undo', 'POST', { repo: rootB });
    assert.equal((await router.waitJob(undo.data.job.id)).error, null);
    assert.equal((await call('/settings')).data.imports[rootB], undefined);
  });

  test('CDS-02 repo chưa lưu thì 404', async () => {
    assert.equal((await call(`/summary?repo=${encodeURIComponent('/khong/co')}`)).status, 404);
  });
});

describe('CDS-04 Google Drive qua rclone', async () => {
  const drive = await import('./drive.ts');
  const FOLDER = 'FOLDER123abcXYZ';
  const driveRoot = path.join(realTmp, 'drive');
  let installed = true;
  let base = '';
  let server: import('node:http').Server;

  /** rclone giả: mỗi ID thư mục Drive là một thư mục trong driveRoot */
  const fakeRclone = async (args: string[]): Promise<string> => {
    if (!installed) throw Object.assign(new Error('spawn rclone ENOENT'), { code: 'ENOENT' });
    const [cmd, ...rest] = args;
    if (cmd === 'version') return 'rclone v1.68.0\n- os/version: darwin\n';
    if (cmd === 'listremotes') return 'gdrive: drive\nkhac: s3\n';
    const id = rest[rest.indexOf('--drive-root-folder-id') + 1];
    const dir = path.join(driveRoot, id);
    if (!existsSync(dir)) throw Object.assign(new Error('rclone lỗi'), { stderr: 'ERROR : error reading source root directory: directory not found\n' });
    const remoteName = (p: string) => p.replace(/^gdrive:/, '');
    if (cmd === 'lsjson') return JSON.stringify(readdirSync(dir).map((n) => ({ Name: n, Size: readFileSync(path.join(dir, n)).length })));
    if (cmd === 'copyto') {
      const [src, dst] = rest;
      if (src.startsWith('gdrive:')) writeFileSync(dst, readFileSync(path.join(dir, remoteName(src))));
      else writeFileSync(path.join(dir, remoteName(dst)), readFileSync(src));
      return '';
    }
    if (cmd === 'deletefile') {
      rmSync(path.join(dir, remoteName(rest[0])), { force: true });
      return '';
    }
    throw new Error(`lệnh rclone lạ: ${cmd}`);
  };

  before(async () => {
    mkdirSync(path.join(driveRoot, FOLDER), { recursive: true });
    drive.driveIO.run = fakeRclone;
    router.cdIO.running = async () => [];
    router.cdIO.claudeVersion = async () => '2.1.0';
    const app = express();
    app.use(express.json());
    app.use('/api/claude-data', router.createClaudeDataRouter());
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/claude-data`;
  });
  after(() => new Promise<void>((r) => server.close(() => r())));

  const call = async (p: string, method = 'GET', body?: unknown) => {
    const res = await fetch(`${base}${p}`, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: (await res.json()) as Record<string, any> };
  };
  const asMachine = (host: string, root: string, claude: string) => {
    router.cdIO.host = () => host;
    router.cdIO.savedRepos = async () => [{ path: root, name: 'web-tool' }];
    useMachine(claude);
  };
  const job = async (r: { data: Record<string, any> }) => {
    const j = await router.waitJob(r.data.job.id);
    assert.equal(j.error, null);
    return j.result as Record<string, any>;
  };

  test('CDS-04 lấy ID thư mục từ link Drive', () => {
    assert.equal(drive.parseDriveFolder('https://drive.google.com/drive/folders/1AbC_def-GHIjkl?usp=sharing'), '1AbC_def-GHIjkl');
    assert.equal(drive.parseDriveFolder('https://drive.google.com/drive/u/0/folders/1AbC_def-GHIjkl'), '1AbC_def-GHIjkl');
    assert.equal(drive.parseDriveFolder('https://drive.google.com/open?id=1AbC_def-GHIjkl'), '1AbC_def-GHIjkl');
    assert.equal(drive.parseDriveFolder('1AbC_def-GHIjkl'), '1AbC_def-GHIjkl');
    assert.equal(drive.parseDriveFolder('https://example.com/a'), null);
  });

  test('CDS-04 chưa cài rclone / link sai / không vào được thư mục thì báo rõ, không lưu', async () => {
    asMachine('mayA', rootA, claudeA);
    installed = false;
    const r1 = await call('/settings', 'PUT', { driveUrl: `https://drive.google.com/drive/folders/${FOLDER}` });
    assert.equal(r1.status, 400);
    assert.match(r1.data.error, /brew install rclone/);
    assert.equal((await call('/settings')).data.rclone.installed, false);
    installed = true;
    assert.equal((await call('/settings', 'PUT', { driveUrl: 'https://example.com/x' })).status, 400);
    const r3 = await call('/settings', 'PUT', { driveUrl: 'https://drive.google.com/drive/folders/khongCoQuyen123' });
    assert.equal(r3.status, 502);
    assert.match(r3.data.error, /directory not found/);
  });

  test('CDS-04 máy A xuất lên Drive, máy B thấy gói, xem trước và nhập', async () => {
    asMachine('mayA', rootA, claudeA);
    const set = await call('/settings', 'PUT', { driveUrl: `https://drive.google.com/drive/folders/${FOLDER}?usp=sharing` });
    assert.equal(set.status, 200);
    assert.deepEqual(set.data.drive, { url: `https://drive.google.com/drive/folders/${FOLDER}?usp=sharing`, folderId: FOLDER, remote: 'gdrive' });
    assert.equal(set.data.syncDir, null);

    const ex = await job(await call('/export', 'POST', { repo: rootA }));
    assert.equal(ex.drive, true);
    const onDrive = readdirSync(path.join(driveRoot, FOLDER));
    assert.ok(onDrive.includes(ex.file) && onDrive.includes(ex.file.replace(/\.tar\.gz$/, '.manifest.json')));
    // Bản tạm của gói trên máy đã xoá sau khi tải lên
    assert.ok(!existsSync(path.join(realTmp, 'data', 'claude-data-cache', FOLDER, ex.file)));

    const rootE = makeRepo(path.join(realTmp, 'mayB', 'drive-e'));
    asMachine('mayB', rootE, claudeB);
    const { data } = await call(`/packages?repo=${encodeURIComponent(rootE)}`);
    const pkg = data.packages.find((p: { file: string }) => p.file === ex.file);
    assert.ok(pkg?.ready, 'gói trên Drive hiện đủ ở máy B');
    const pv = await job(await call('/preview', 'POST', { repo: rootE, file: pkg.file }));
    assert.ok(pv.totals.new > 0);
    const im = await job(await call('/import', 'POST', { repo: rootE, file: pkg.file }));
    assert.ok(im.written > 0);
    assert.ok(existsSync(path.join(claudeB, 'projects', paths.encodeProject(rootE), 's1.jsonl')));
    assert.ok(!existsSync(path.join(realTmp, 'data', 'claude-data-cache', FOLDER, ex.file)), 'nhập xong xoá bản tải về');
  });

  test('CDS-04 trên Drive mỗi máy chỉ giữ 3 gói', async () => {
    asMachine('mayA', rootA, claudeA);
    for (let i = 0; i < 3; i++) await job(await call('/export', 'POST', { repo: rootA }));
    const tars = readdirSync(path.join(driveRoot, FOLDER)).filter((n) => n.includes('__mayA__') && n.endsWith('.tar.gz'));
    const sides = readdirSync(path.join(driveRoot, FOLDER)).filter((n) => n.includes('__mayA__') && n.endsWith('.manifest.json'));
    assert.equal(tars.length, 3);
    assert.equal(sides.length, 3);
  });
});

describe('CDS-05 Chuyển bằng file (không cần đăng nhập)', () => {
  let base = '';
  let server: import('node:http').Server;

  before(async () => {
    router.cdIO.running = async () => [];
    router.cdIO.claudeVersion = async () => '2.1.0';
    const app = express();
    app.use(express.json());
    app.use('/api/claude-data', router.createClaudeDataRouter());
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/claude-data`;
  });
  after(() => new Promise<void>((r) => server.close(() => r())));

  const asMachine = (host: string, root: string, claude: string) => {
    router.cdIO.host = () => host;
    router.cdIO.savedRepos = async () => [{ path: root, name: 'web-tool' }];
    useMachine(claude);
  };
  const post = async (p: string, body: unknown) => {
    const res = await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, data: (await res.json()) as Record<string, any> };
  };
  const upload = async (root: string, bytes: Uint8Array<ArrayBuffer>) => {
    const res = await fetch(`${base}/upload?repo=${encodeURIComponent(root)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
    return { status: res.status, data: (await res.json()) as Record<string, any> };
  };
  const done = async (r: { data: Record<string, any> }) => {
    const j = await router.waitJob(r.data.job.id);
    assert.equal(j.error, null);
    return j.result as Record<string, any>;
  };

  test('CDS-05 máy A tải gói xuống, máy B tải file lên, xem trước rồi nhập', async () => {
    asMachine('mayA', rootA, claudeA);
    const ex = await done(await post('/export-file', { repo: rootA }));
    assert.equal(ex.download, true);
    const dl = await fetch(`${base}/download/${ex.file}`);
    assert.equal(dl.status, 200);
    assert.match(dl.headers.get('content-disposition') ?? '', /attachment/);
    const bytes = new Uint8Array(await dl.arrayBuffer());
    assert.equal(bytes.length, ex.packageBytes);

    const rootF = makeRepo(path.join(realTmp, 'mayB', 'file-f'));
    asMachine('mayB', rootF, claudeB);
    const up = await upload(rootF, bytes);
    assert.equal(up.status, 200);
    assert.equal(up.data.package.host, 'mayA');
    assert.equal(up.data.package.file, ex.file);

    const pv = await done(await post('/preview', { repo: rootF, file: up.data.package.file, source: 'file' }));
    assert.ok(pv.totals.new > 0);
    const im = await done(await post('/import', { repo: rootF, file: up.data.package.file, source: 'file' }));
    assert.ok(im.written > 0);
    assert.ok(existsSync(path.join(claudeB, 'projects', paths.encodeProject(rootF), 's1.jsonl')));
    // Nhập xong dọn hộp thư
    assert.ok(!existsSync(path.join(realTmp, 'data', 'claude-data-cache', 'inbox', ex.file)));
  });

  test('CDS-05 file rác, gói của repo khác, tên tải xuống lạ đều bị từ chối', async () => {
    const rootF = makeRepo(path.join(realTmp, 'mayB', 'file-g'));
    asMachine('mayB', rootF, claudeB);
    const junk = await upload(rootF, new TextEncoder().encode('không phải gói'));
    assert.equal(junk.status, 400);
    assert.match(junk.data.error, /không phải gói/);

    asMachine('mayA', rootA, claudeA);
    const ex = await done(await post('/export-file', { repo: rootA }));
    const bytes = new Uint8Array(await (await fetch(`${base}/download/${ex.file}`)).arrayBuffer());
    const other = path.join(realTmp, 'mayB', 'repo-khac');
    mkdirSync(other, { recursive: true });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: other });
    execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:me/repo-khac.git'], { cwd: other });
    asMachine('mayB', other, claudeB);
    const wrong = await upload(other, bytes);
    assert.equal(wrong.status, 400);
    assert.match(wrong.data.error, /repo khác/);

    assert.equal((await fetch(`${base}/download/..%2F..%2Fetc%2Fpasswd`)).status, 400);
  });
  test('CDS-06 chuyền tay A → B → A: memory chỉ một máy sửa thì lấy bản mới, cả hai cùng sửa mới lưu .imported', async () => {
    const memOf = (claude: string, root: string, name: string) => path.join(claude, 'projects', paths.encodeProject(root), 'memory', name);
    const send = async (fromHost: string, fromRoot: string, fromClaude: string, toHost: string, toRoot: string, toClaude: string) => {
      asMachine(fromHost, fromRoot, fromClaude);
      const ex = await done(await post('/export-file', { repo: fromRoot }));
      const bytes = new Uint8Array(await (await fetch(`${base}/download/${ex.file}`)).arrayBuffer());
      asMachine(toHost, toRoot, toClaude);
      const up = await upload(toRoot, bytes);
      assert.equal(up.status, 200, JSON.stringify(up.data));
      const pv = await done(await post('/preview', { repo: toRoot, file: up.data.package.file, source: 'file' }));
      await done(await post('/import', { repo: toRoot, file: up.data.package.file, source: 'file' }));
      return pv as { items: { path: string; kind: string }[] };
    };
    const kindOf = (pv: { items: { path: string; kind: string }[] }, name: string) => pv.items.find((i) => i.path.endsWith(`memory/${name}`))?.kind ?? 'same';

    const rootH = makeRepo(path.join(realTmp, 'mayB', 'handoff'));
    // Ngày 1: A → B
    await send('mayA', rootA, claudeA, 'mayB', rootH, claudeB);
    // Ngày 2: B sửa memory, B → A: A chưa sửa nên lấy bản của B, không sinh .imported
    write(memOf(claudeB, rootH, 'rule.md'), 'Ngày 2 máy B ghi thêm\n');
    let pv = await send('mayB', rootH, claudeB, 'mayA', rootA, claudeA);
    assert.equal(kindOf(pv, 'rule.md'), 'update');
    assert.equal(read(memOf(claudeA, rootA, 'rule.md')), 'Ngày 2 máy B ghi thêm\n');
    assert.ok(!existsSync(memOf(claudeA, rootA, 'rule.imported.md')));

    // Ngày 3: chỉ A sửa rồi nhận lại gói cũ của B (B chưa đổi) → giữ bản A
    write(memOf(claudeA, rootA, 'rule.md'), 'Ngày 3 máy A sửa\n');
    pv = await send('mayB', rootH, claudeB, 'mayA', rootA, claudeA);
    assert.equal(kindOf(pv, 'rule.md'), 'keep');
    assert.equal(read(memOf(claudeA, rootA, 'rule.md')), 'Ngày 3 máy A sửa\n');

    // Cả hai cùng sửa → không ghi đè, lưu .imported
    write(memOf(claudeB, rootH, 'rule.md'), 'Máy B sửa song song\n');
    pv = await send('mayB', rootH, claudeB, 'mayA', rootA, claudeA);
    assert.equal(kindOf(pv, 'rule.md'), 'imported');
    assert.equal(read(memOf(claudeA, rootA, 'rule.md')), 'Ngày 3 máy A sửa\n');
    assert.equal(read(memOf(claudeA, rootA, 'rule.imported.md')), 'Máy B sửa song song\n');
  });
  test('CDS-07 kèm cài đặt chung: gộp settings.json (bỏ hook), thêm skill / command / MCP, CLAUDE.md khác để ở sync-imported, hoàn tác gỡ hết', async () => {
    const cjA = path.join(claudeA, '.claude.json');
    const cjB = path.join(claudeB, '.claude.json');
    write(path.join(claudeA, 'CLAUDE.md'), 'Lời dặn chung máy A\n');
    write(
      path.join(claudeA, 'settings.json'),
      JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, model: 'opus', env: { CHUNG: '1' }, hooks: { Stop: [] }, statusLine: { type: 'command', command: '/a/sl.sh' } }),
    );
    write(path.join(claudeA, 'skills', 'ky-nang', 'SKILL.md'), '---\nname: ky-nang\n---\n');
    write(path.join(claudeA, 'skills', 'ky-nang', 'node_modules', 'x.js'), 'bỏ qua');
    write(path.join(claudeA, 'commands', 'lenh.md'), 'Lệnh riêng\n');
    write(cjA, JSON.stringify({ ...JSON.parse(read(cjA)), mcpServers: { m1: { command: 'm1' } } }));
    write(path.join(claudeB, 'CLAUDE.md'), 'Lời dặn chung máy B\n');
    write(path.join(claudeB, 'settings.json'), JSON.stringify({ permissions: { allow: ['Read'] }, model: 'sonnet' }));

    asMachine('mayA', rootA, claudeA);
    const sum = (await (await fetch(`${base}/summary?repo=${encodeURIComponent(rootA)}`)).json()) as Record<string, any>;
    assert.equal(sum.global.files, 4);
    assert.equal(sum.global.mcp, 1);
    const ex = await done(await post('/export-file', { repo: rootA, global: true }));
    const bytes = new Uint8Array(await (await fetch(`${base}/download/${ex.file}`)).arrayBuffer());

    // Hai máy giả dùng chung data/: bỏ mốc đồng bộ máy A vừa ghi, máy B thật thì có data/ riêng
    rmSync(path.join(realTmp, 'data', 'claude-data-base.json'), { force: true });
    const rootG = makeRepo(path.join(realTmp, 'mayB', 'global-g'));
    asMachine('mayB', rootG, claudeB);
    const up = await upload(rootG, bytes);
    assert.equal(up.data.package.counts.global, 5);
    const pv = await done(await post('/preview', { repo: rootG, file: up.data.package.file, source: 'file' }));
    assert.deepEqual(pv.global.mcp, ['m1']);
    assert.deepEqual([...pv.global.settings].sort(), ['Bash(ls)', 'env CHUNG']);
    await done(await post('/import', { repo: rootG, file: up.data.package.file, source: 'file' }));

    const st = JSON.parse(read(path.join(claudeB, 'settings.json')));
    assert.deepEqual(st.permissions.allow, ['Read', 'Bash(ls)']);
    assert.equal(st.model, 'sonnet');
    assert.equal(st.env.CHUNG, '1');
    assert.equal(st.hooks, undefined);
    assert.equal(st.statusLine, undefined);
    assert.ok(existsSync(path.join(claudeB, 'skills', 'ky-nang', 'SKILL.md')));
    assert.ok(!existsSync(path.join(claudeB, 'skills', 'ky-nang', 'node_modules')));
    assert.equal(read(path.join(claudeB, 'commands', 'lenh.md')), 'Lệnh riêng\n');
    assert.equal(read(path.join(claudeB, 'CLAUDE.md')), 'Lời dặn chung máy B\n');
    assert.equal(read(path.join(claudeB, 'sync-imported', 'mayA', 'CLAUDE.md')), 'Lời dặn chung máy A\n');
    assert.deepEqual(JSON.parse(read(cjB)).mcpServers, { m1: { command: 'm1' } });

    await done(await post('/undo', { repo: rootG }));
    assert.deepEqual(JSON.parse(read(cjB)).mcpServers, {});
    assert.ok(!existsSync(path.join(claudeB, 'commands', 'lenh.md')));
    assert.deepEqual(JSON.parse(read(path.join(claudeB, 'settings.json'))).permissions.allow, ['Read']);
  });

  test('CDS-07 tóm tắt báo code chưa commit / nhánh chưa push', async () => {
    const rootK = makeRepo(path.join(realTmp, 'mayB', 'git-k'));
    asMachine('mayB', rootK, claudeB);
    write(path.join(rootK, 'moi.txt'), 'chưa commit');
    const sum = (await (await fetch(`${base}/summary?repo=${encodeURIComponent(rootK)}`)).json()) as Record<string, any>;
    assert.equal(sum.git.dirty, 1);
    assert.equal(sum.git.upstream, null);
    assert.equal(sum.git.branch, 'main');
  });
});
