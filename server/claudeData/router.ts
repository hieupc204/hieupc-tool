import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { type Request, type Response, Router } from 'express';
import type { DriveTarget, ImportPreview, JobKind, JobView, LastImport, LocalSummary, Manifest, PackageEntry } from '../../shared/claudeData.ts';
import { readRepos } from '../repos.ts';
import { claudeSessionsIn } from '../terminal.ts';
import { collect, collectGlobal, gitState, repoKeyOf } from './collect.ts';
import { checkAccess, ensurePackage, parseDriveFolder, push, rcloneStatus, removeRemote, sidecarName, syncSidecars } from './drive.ts';
import { applyImport, dropBackup, isMergeable, planImport, previewOf, readJournal, revert } from './importPkg.ts';
import { forgetBase, readBase, recordBase } from './base.ts';
import { cdConfig, claudeDir, hostName } from './paths.ts';
import { adoptPackage, CdError, exportRepo, listPackages, openPackage } from './pkg.ts';

// API Đồng bộ dữ liệu Claude CLI (CDS): /api/claude-data. Xuất / xem trước / nhập chạy thành job, giao diện hỏi lại tiến độ.

const execFileAsync = promisify(execFile);

/** Chỗ nối ra ngoài, test thay bằng bản giả */
export const cdIO = {
  running: claudeSessionsIn,
  host: hostName,
  claudeVersion: async (): Promise<string | null> => {
    try {
      const { stdout } = await execFileAsync('claude', ['--version'], { timeout: 8000 });
      return stdout.trim().split(/\s+/)[0] || null;
    } catch {
      return null;
    }
  },
  savedRepos: async () => (await readRepos()).map((r) => ({ path: r.path, name: r.name })),
};

interface Stored {
  syncDir: string | null;
  /** Thư mục Google Drive (qua rclone); có thì dùng thay syncDir */
  drive: DriveTarget | null;
  /** Lần nhập gần nhất theo repo (để Hoàn tác) */
  imports: Record<string, LastImport>;
}

const dataFile = () => path.join(cdConfig.dataDir, 'claude-data.json');

async function load(): Promise<Stored> {
  try {
    const raw = JSON.parse(await readFile(dataFile(), 'utf8')) as Partial<Stored>;
    const d = raw.drive;
    const drive = d && typeof d.folderId === 'string' && typeof d.remote === 'string' ? { url: String(d.url ?? ''), folderId: d.folderId, remote: d.remote } : null;
    return { syncDir: typeof raw.syncDir === 'string' ? raw.syncDir : null, drive, imports: raw.imports ?? {} };
  } catch {
    return { syncDir: null, drive: null, imports: {} };
  }
}

let saving: Promise<void> = Promise.resolve();
function save(s: Stored): Promise<void> {
  saving = saving.then(async () => {
    await mkdir(path.dirname(dataFile()), { recursive: true });
    await writeFile(`${dataFile()}.tmp`, `${JSON.stringify(s, null, 2)}\n`);
    await rename(`${dataFile()}.tmp`, dataFile());
  });
  return saving;
}

// ---- Job ----

const jobs = new Map<string, JobView>();
const JOB_TTL = 30 * 60_000;

function runJob(kind: JobKind, repo: string, work: (step: (s: string) => void) => Promise<unknown>): JobView {
  const busy = [...jobs.values()].find((j) => j.repo === repo && !j.done);
  if (busy) throw new CdError(409, 'Repo này đang có một việc đồng bộ chạy dở, chờ xong rồi thử lại');
  for (const [id, j] of jobs) if (j.done && Date.now() - j.startedAt > JOB_TTL) jobs.delete(id);
  const job: JobView = { id: randomUUID(), kind, repo, startedAt: Date.now(), step: 'Đang bắt đầu…', done: false, error: null, result: null };
  jobs.set(job.id, job);
  work((s) => (job.step = s))
    .then((result) => {
      job.result = result;
    })
    .catch((err: unknown) => {
      job.error = err instanceof Error ? err.message : String(err);
    })
    .finally(() => {
      job.done = true;
    });
  return job;
}

/** Chờ job xong (test dùng) */
export async function waitJob(id: string): Promise<JobView> {
  for (;;) {
    const job = jobs.get(id);
    if (!job) throw new Error('Không thấy job');
    if (job.done) return job;
    await new Promise((r) => setTimeout(r, 10));
  }
}

// ---- Kiểm tra đầu vào ----

async function savedRepo(raw: unknown): Promise<{ path: string; name: string }> {
  if (typeof raw !== 'string' || !raw) throw new CdError(400, 'Thiếu repo');
  const repo = (await cdIO.savedRepos()).find((r) => r.path === raw);
  if (!repo) throw new CdError(404, 'Repo chưa lưu trong web-tool. Thêm repo vào danh sách trước.');
  return repo;
}

/** Chỗ đọc / ghi gói. Google Drive: thư mục tạm trên máy, các .manifest.json đã khớp với Drive */
interface Where {
  dir: string;
  /** Gói người dùng tải lên bằng tay (Nhập từ file) */
  inbox?: boolean;
  drive: DriveTarget | null;
  /** Cỡ từng file trên Drive */
  sizes: Map<string, number> | null;
}

async function whereOf(stored: Stored): Promise<Where> {
  if (stored.drive) {
    const { dir, sizes } = await syncSidecars(stored.drive);
    return { dir, drive: stored.drive, sizes };
  }
  const dir = stored.syncDir;
  if (!dir) throw new CdError(400, 'Chưa chọn thư mục đồng bộ');
  if (!(await stat(dir).then((s) => s.isDirectory(), () => false))) throw new CdError(404, `Không thấy thư mục đồng bộ ${dir}`);
  return { dir, drive: null, sizes: null };
}

// ---- Chuyển bằng file: không cần đăng nhập gì, người dùng tự mang file qua Drive / USB ----

const downloadsDir = () => path.join(cdConfig.dataDir, 'claude-data-cache', 'downloads');
const inboxDir = () => path.join(cdConfig.dataDir, 'claude-data-cache', 'inbox');
const FILE_TTL = 24 * 60 * 60_000;
const MAX_UPLOAD = 4 * 1024 ** 3;

/** Xoá file tạm quá một ngày trong thư mục tải xuống / hộp thư */
async function sweep(dir: string): Promise<void> {
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const abs = path.join(dir, name);
    const st = await stat(abs).catch(() => null);
    if (st && Date.now() - st.mtimeMs > FILE_TTL) await rm(abs, { force: true, recursive: true });
  }
}

async function fileWhere(): Promise<Where> {
  await mkdir(inboxDir(), { recursive: true });
  return { dir: inboxDir(), drive: null, sizes: null, inbox: true };
}

/** Mốc đồng bộ lúc xuất: sha các file memory / CLAUDE.local.md trong gói (đúng nội dung trên máy này) */
const mergeableShas = (manifest: Manifest) => Object.fromEntries(manifest.files.filter((f) => isMergeable(f.path)).map((f) => [f.path, f.sha256]));

const packagesOf = async (w: Where, root: string) =>
  listPackages(w.dir, await repoKeyOf(root), cdIO.host(), root, w.sizes ? async (f) => w.sizes?.get(f) ?? -1 : undefined);

async function driveTarget(rawUrl: unknown, rawRemote: unknown): Promise<DriveTarget> {
  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  const folderId = parseDriveFolder(url);
  if (!folderId) throw new CdError(400, 'Link không phải thư mục Google Drive (dạng https://drive.google.com/drive/folders/<id>)');
  const st = await rcloneStatus();
  if (!st.installed) throw new CdError(400, 'Chưa cài rclone. Cài bằng: brew install rclone, rồi chạy rclone config để đăng nhập Google Drive.');
  if (!st.remotes.length) throw new CdError(400, 'rclone chưa có remote Google Drive. Chạy rclone config, tạo một remote kiểu "drive" rồi thử lại.');
  const remote = typeof rawRemote === 'string' && st.remotes.includes(rawRemote) ? rawRemote : st.remotes[0];
  const t = { url, folderId, remote };
  await checkAccess(t);
  return t;
}

async function checkSyncDir(dir: unknown): Promise<string> {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new CdError(400, 'Thư mục đồng bộ phải là đường dẫn tuyệt đối');
  const norm = path.resolve(dir);
  if (!(await stat(norm).then((s) => s.isDirectory(), () => false))) throw new CdError(400, `Không thấy thư mục ${norm}`);
  const inside = (parent: string) => norm === parent || norm.startsWith(`${parent}/`);
  if (inside(claudeDir())) throw new CdError(400, 'Không đặt thư mục đồng bộ bên trong thư mục cấu hình Claude');
  if ((await cdIO.savedRepos()).some((r) => inside(r.path))) throw new CdError(400, 'Không đặt thư mục đồng bộ bên trong một repo (dễ lỡ commit dữ liệu phiên)');
  return norm;
}

async function blockedBy(root: string): Promise<string | null> {
  const ids = await cdIO.running(root);
  return ids.length ? `Đang có ${ids.length} phiên claude chạy trong repo này. Thoát claude (/exit) rồi nhập, để không bị ghi chồng.` : null;
}

async function findPackage(w: Where, root: string, file: unknown): Promise<PackageEntry> {
  if (typeof file !== 'string') throw new CdError(400, 'Thiếu tên gói');
  const list = await packagesOf(w, root);
  const pkg = list.find((p) => p.file === file);
  if (!pkg) throw new CdError(404, 'Không thấy gói này cho repo');
  if (!pkg.ready) throw new CdError(409, 'Gói chưa đồng bộ xong về máy này');
  return pkg;
}

/** Google Drive: tải gói về thư mục tạm trước khi mở */
async function fetchPackage(w: Where, entry: PackageEntry, step: (s: string) => void): Promise<void> {
  if (!w.drive) return;
  step(`Đang tải gói từ Google Drive (${(entry.packageBytes / 1024 / 1024).toFixed(1)} MB)…`);
  await ensurePackage(w.drive, entry.file, entry.packageBytes);
}

function fail(res: Response, err: unknown) {
  if (err instanceof CdError) res.status(err.status).json({ error: err.message });
  else res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
}

const handle = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response) => {
  fn(req, res).catch((err: unknown) => fail(res, err));
};

export function createClaudeDataRouter(): Router {
  const router = Router();

  router.get(
    '/settings',
    handle(async (_req, res) => {
      const s = await load();
      res.json({ syncDir: s.syncDir, drive: s.drive, host: cdIO.host(), imports: s.imports, rclone: await rcloneStatus() });
    }),
  );

  router.put(
    '/settings',
    handle(async (req, res) => {
      const s = await load();
      if (req.body?.driveUrl !== undefined) {
        s.drive = await driveTarget(req.body.driveUrl, req.body.remote);
        s.syncDir = null;
      } else {
        s.syncDir = await checkSyncDir(req.body?.syncDir);
        s.drive = null;
      }
      await save(s);
      res.json({ syncDir: s.syncDir, drive: s.drive, host: cdIO.host(), imports: s.imports, rclone: await rcloneStatus() });
    }),
  );

  router.get(
    '/summary',
    handle(async (req, res) => {
      const repo = await savedRepo(req.query.repo);
      const [inv, g] = await Promise.all([collect(repo.path), collectGlobal()]);
      const summary: LocalSummary = {
        root: repo.path,
        repoKey: await repoKeyOf(repo.path),
        repoName: repo.name,
        host: cdIO.host(),
        projectDirs: inv.projectDirs,
        counts: inv.counts,
        bytes: inv.bytes,
        running: (await cdIO.running(repo.path)).length,
        global: { files: g.entries.length, bytes: g.bytes, mcp: g.mcp ? Object.keys(g.mcp).length : 0 },
        git: await gitState(repo.path),
      };
      res.json(summary);
    }),
  );

  router.get(
    '/packages',
    handle(async (req, res) => {
      const repo = await savedRepo(req.query.repo);
      const s = await load();
      if (!s.syncDir && !s.drive) {
        res.json({ packages: [] });
        return;
      }
      res.json({ packages: await packagesOf(await whereOf(s), repo.path) });
    }),
  );

  router.post(
    '/export',
    handle(async (req, res) => {
      const repo = await savedRepo(req.body?.repo);
      const w = await whereOf(await load());
      const job = runJob('export', repo.path, async (step) => {
        const { file, manifest, packageBytes, pruned } = await exportRepo({
          root: repo.path,
          repoName: repo.name,
          syncDir: w.dir,
          host: cdIO.host(),
          claudeVersion: await cdIO.claudeVersion(),
          includeGlobal: req.body?.global === true,
          onStep: step,
        });
        await recordBase(repo.path, mergeableShas(manifest));
        if (w.drive) {
          step(`Đang tải gói lên Google Drive (${(packageBytes / 1024 / 1024).toFixed(1)} MB)…`);
          // Gói trước, .manifest.json sau: máy khác thấy manifest là gói đã lên đủ
          await push(w.drive, path.join(w.dir, file));
          await push(w.drive, path.join(w.dir, sidecarName(file)));
          for (const name of pruned) await removeRemote(w.drive, name).catch(() => {});
          await rm(path.join(w.dir, file), { force: true });
        }
        return { file, counts: manifest.counts, bytes: manifest.bytes, packageBytes, drive: !!w.drive };
      });
      res.status(202).json({ job });
    }),
  );

  /** Đóng gói để trình duyệt tải về (chuyển tay, không cần nơi đồng bộ) */
  router.post(
    '/export-file',
    handle(async (req, res) => {
      const repo = await savedRepo(req.body?.repo);
      const dir = downloadsDir();
      await mkdir(dir, { recursive: true });
      await sweep(dir);
      const job = runJob('export', repo.path, async (step) => {
        const { file, manifest, packageBytes } = await exportRepo({
          root: repo.path,
          repoName: repo.name,
          syncDir: dir,
          host: cdIO.host(),
          claudeVersion: await cdIO.claudeVersion(),
          includeGlobal: req.body?.global === true,
          onStep: step,
        });
        await recordBase(repo.path, mergeableShas(manifest));
        return { file, counts: manifest.counts, bytes: manifest.bytes, packageBytes, download: true };
      });
      res.status(202).json({ job });
    }),
  );

  router.get(
    '/download/:file',
    handle(async (req, res) => {
      const file = String(req.params.file);
      if (!/^[A-Za-z0-9._-]+__[A-Za-z0-9._-]+__[0-9-]+\.tar\.gz$/.test(file)) throw new CdError(400, 'Tên gói không hợp lệ');
      const abs = path.join(downloadsDir(), file);
      if (!(await stat(abs).then((st) => st.isFile(), () => false))) throw new CdError(404, 'Gói không còn, hãy bấm Tải gói xuống lại');
      res.download(abs, file);
    }),
  );

  /** Nhận file gói (body là nội dung file) → kiểm đúng repo → để vào hộp thư, trả về thông tin gói để xem trước */
  router.post(
    '/upload',
    handle(async (req, res) => {
      const repo = await savedRepo(req.query.repo);
      const size = Number(req.headers['content-length'] ?? NaN);
      if (Number.isFinite(size) && size > MAX_UPLOAD) throw new CdError(400, 'File quá lớn (tối đa 4 GB)');
      const w = await fileWhere();
      await sweep(w.dir);
      const tmp = path.join(w.dir, `upload-${randomUUID()}.part`);
      try {
        await pipeline(req, createWriteStream(tmp));
        const adopted = await adoptPackage(w.dir, tmp, await repoKeyOf(repo.path));
        const entry = (await packagesOf(w, repo.path)).find((p) => p.file === adopted.file);
        if (!entry) throw new CdError(500, 'Không đọc lại được gói vừa nhận');
        res.json({ package: entry });
      } finally {
        await rm(tmp, { force: true });
      }
    }),
  );

  router.post(
    '/preview',
    handle(async (req, res) => {
      const repo = await savedRepo(req.body?.repo);
      const w = req.body?.source === 'file' ? await fileWhere() : await whereOf(await load());
      const entry = await findPackage(w, repo.path, req.body?.file);
      const job = runJob('preview', repo.path, async (step) => {
        await fetchPackage(w, entry, step);
        const pkg = await openPackage(w.dir, entry.file, entry, step);
        try {
          step('Đang so với dữ liệu máy này…');
          const plan = await planImport(pkg, repo.path, cdIO.host(), await readBase(repo.path));
          const warnings: string[] = [];
          if (pkg.manifest.claudeVersion && pkg.manifest.claudeVersion !== (await cdIO.claudeVersion())) {
            warnings.push(`Gói làm từ Claude Code ${pkg.manifest.claudeVersion}, máy này khác phiên bản. Định dạng phiên có thể khác chút ít.`);
          }
          if (plan.settingsMissing) warnings.push('Máy này chưa có ~/.claude.json (chưa chạy claude lần nào): bỏ qua phần cài đặt. Chạy claude một lần rồi nhập lại.');
          if (pkg.manifest.root !== repo.path) warnings.push(`Đường dẫn sẽ đổi ${pkg.manifest.root} → ${repo.path}`);
          const preview: ImportPreview = {
            pkg: entry,
            from: pkg.manifest.root,
            to: repo.path,
            ...previewOf(plan),
            blocked: await blockedBy(repo.path),
            warnings,
          };
          return preview;
        } finally {
          await pkg.close();
        }
      });
      res.status(202).json({ job });
    }),
  );

  router.post(
    '/import',
    handle(async (req, res) => {
      const repo = await savedRepo(req.body?.repo);
      const w = req.body?.source === 'file' ? await fileWhere() : await whereOf(await load());
      const entry = await findPackage(w, repo.path, req.body?.file);
      const blocked = await blockedBy(repo.path);
      if (blocked) throw new CdError(409, blocked);
      const job = runJob('import', repo.path, async (step) => {
        await fetchPackage(w, entry, step);
        const pkg = await openPackage(w.dir, entry.file, entry, step);
        try {
          step('Đang so với dữ liệu máy này…');
          const plan = await planImport(pkg, repo.path, cdIO.host(), await readBase(repo.path));
          // Kiểm lại ngay trước khi ghi: claude có thể vừa được mở trong lúc giải nén
          const late = await blockedBy(repo.path);
          if (late) throw new CdError(409, late);
          const { journal, result } = await applyImport(plan, { root: repo.path, file: entry.file, host: entry.host }, step);
          await recordBase(repo.path, plan.baseAfter);
          const s = await load();
          const prev = s.imports[repo.path];
          s.imports[repo.path] = { id: journal.id, at: journal.at, file: entry.file, host: entry.host, written: result.written };
          await save(s);
          // Chỉ giữ bản sao lưu của lần nhập gần nhất
          if (prev && prev.id !== journal.id) await dropBackup(prev.id);
          // Google Drive: bản tải về chỉ để nhập, nhập xong xoá cho nhẹ máy
          if (w.drive || w.inbox) await rm(path.join(w.dir, entry.file), { force: true });
          if (w.inbox) await rm(path.join(w.dir, sidecarName(entry.file)), { force: true });
          return result;
        } finally {
          await pkg.close();
        }
      });
      res.status(202).json({ job });
    }),
  );

  router.post(
    '/undo',
    handle(async (req, res) => {
      const repo = await savedRepo(req.body?.repo);
      const s = await load();
      const last = s.imports[repo.path];
      if (!last) throw new CdError(404, 'Repo này chưa có lần nhập nào để hoàn tác');
      const blocked = await blockedBy(repo.path);
      if (blocked) throw new CdError(409, blocked.replace('rồi nhập', 'rồi hoàn tác'));
      const journal = await readJournal(last.id);
      if (!journal) throw new CdError(404, 'Không thấy bản sao lưu của lần nhập này');
      const job = runJob('undo', repo.path, async (step) => {
        step('Đang hoàn tác…');
        const result = await revert(journal);
        const cur = await load();
        delete cur.imports[repo.path];
        await save(cur);
        await forgetBase(repo.path);
        await dropBackup(journal.id);
        return result;
      });
      res.status(202).json({ job });
    }),
  );

  router.get(
    '/jobs/:id',
    handle(async (req, res) => {
      const job = jobs.get(String(req.params.id));
      if (!job) throw new CdError(404, 'Không thấy việc này (server đã khởi động lại?)');
      res.json({ job });
    }),
  );

  /** Việc đang chạy của repo: mở lại màn giữa chừng vẫn thấy tiến độ */
  router.get(
    '/jobs',
    handle(async (req, res) => {
      const repo = typeof req.query.repo === 'string' ? req.query.repo : '';
      const job = [...jobs.values()].filter((j) => j.repo === repo).sort((a, b) => b.startedAt - a.startedAt)[0] ?? null;
      res.json({ job });
    }),
  );

  return router;
}
