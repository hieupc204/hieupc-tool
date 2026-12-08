import { execFile } from 'node:child_process';
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { Router } from 'express';
import { gitErrorMessage, listBranches, switchBranch, syncBranch } from './git.ts';
import { getSessionCwd, isDirectory } from './terminal.ts';

// Xem lại thay đổi chưa commit của repo mà terminal đang đứng. Chỉ đọc, không sửa gì trong repo.

const execFileAsync = promisify(execFile);

const MAX_FILES = 500;
const MAX_DIFF_BYTES = 2 * 1024 * 1024;
/** File mới lớn hơn mức này thì không đếm số dòng */
const MAX_COUNT_BYTES = 1024 * 1024;
/** Đường dẫn mà git hiểu là "không có file" ở cả hai hệ điều hành */
const NO_FILE = '/dev/null';

async function git(cwd: string, args: string[], maxBuffer = 16 * 1024 * 1024): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    timeout: 20_000,
    maxBuffer,
    env: {
      ...process.env,
      // Không giành khoá index với agent đang chạy git trong cùng repo
      GIT_OPTIONAL_LOCKS: '0',
      // Tên file có * hay [ ] vẫn được hiểu đúng nguyên văn
      GIT_LITERAL_PATHSPECS: '1',
    },
  });
  return stdout;
}

export interface ChangedFile {
  path: string;
  /** Tên cũ, khi file được đổi tên */
  oldPath?: string;
  /** Chữ cái trạng thái của git: M sửa, A thêm, D xoá, R đổi tên, U xung đột… `?` = file mới chưa git add */
  status: string;
  /** null = file nhị phân hoặc không đếm được */
  additions: number | null;
  deletions: number | null;
  /** Đổi mỗi khi nội dung file trên đĩa đổi */
  version: string;
}

export async function repoRoot(dir: string): Promise<string | null> {
  try {
    return (await git(dir, ['rev-parse', '--show-toplevel'])).replace(/\n$/, '') || null;
  } catch {
    return null;
  }
}

/** Mốc để so sánh: commit hiện tại, hoặc cây rỗng nếu repo chưa có commit nào */
async function baseOf(root: string): Promise<string> {
  try {
    return (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])).trim();
  } catch {
    return (await git(root, ['hash-object', '-t', 'tree', NO_FILE])).trim();
  }
}

async function branchOf(root: string): Promise<string | null> {
  try {
    return (await git(root, ['symbolic-ref', '--short', '--quiet', 'HEAD'])).trim() || null;
  } catch {
    return null;
  }
}

/** Số commit đi trước / sau nhánh upstream (origin); null khi nhánh chưa có upstream */
async function aheadBehindOf(root: string): Promise<{ ahead: number; behind: number } | null> {
  try {
    const out = (await git(root, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'])).trim();
    const [ahead, behind] = out.split(/\s+/).map(Number);
    return Number.isFinite(ahead) && Number.isFinite(behind) ? { ahead, behind } : null;
  } catch {
    return null;
  }
}

async function versionOf(root: string, file: string): Promise<string> {
  const info = await lstat(path.join(root, file)).catch(() => null);
  return info ? `${info.mtimeMs}:${info.size}` : 'deleted';
}

async function countNewLines(root: string, file: string): Promise<number | null> {
  const full = path.join(root, file);
  const info = await lstat(full).catch(() => null);
  if (!info?.isFile() || info.size > MAX_COUNT_BYTES) return null;
  const content = await readFile(full).catch(() => null);
  if (!content || content.subarray(0, 8000).includes(0)) return null;
  const text = content.toString('utf8');
  if (!text) return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

const DIFF_FLAGS = ['--no-ext-diff', '--no-textconv', '--no-color', '--find-renames'];

/** baseRef: mốc so sánh (mặc định HEAD = thay đổi chưa commit; Agent dùng điểm tách khỏi nhánh gốc) */
export async function listChanges(root: string, baseRef?: string) {
  const base = baseRef ?? (await baseOf(root));
  const [branch, nameStatus, numstat, untracked, upstream] = await Promise.all([
    branchOf(root),
    git(root, ['diff', ...DIFF_FLAGS, '--name-status', '-z', base]),
    git(root, ['diff', ...DIFF_FLAGS, '--numstat', '-z', base]),
    git(root, ['ls-files', '--others', '--exclude-standard', '-z']),
    aheadBehindOf(root),
  ]);

  // numstat -z: "thêm\txoá\ttên\0", riêng đổi tên là "thêm\txoá\t\0tên cũ\0tên mới\0"
  const counts = new Map<string, [number | null, number | null]>();
  const num = numstat.split('\0');
  for (let i = 0; i < num.length; i++) {
    if (!num[i]) continue;
    const [add, del, ...rest] = num[i].split('\t');
    let name = rest.join('\t');
    if (!name) {
      name = num[i + 2];
      i += 2;
    }
    const toCount = (n: string) => (n === '-' ? null : Number(n));
    counts.set(name, [toCount(add), toCount(del)]);
  }

  // name-status -z: "M\0tên\0", riêng đổi tên/sao chép là "R100\0tên cũ\0tên mới\0"
  const found = new Map<string, Pick<ChangedFile, 'path' | 'oldPath' | 'status'>>();
  const names = nameStatus.split('\0');
  for (let i = 0; i + 1 < names.length; ) {
    const status = names[i][0];
    const renamed = status === 'R' || status === 'C';
    const file = renamed ? names[i + 2] : names[i + 1];
    // File đang xung đột được git liệt kê hai lần (U rồi M): giữ lần đầu
    if (!found.has(file)) found.set(file, { path: file, status, ...(renamed && { oldPath: names[i + 1] }) });
    i += renamed ? 3 : 2;
  }
  for (const file of untracked.split('\0')) {
    if (file && !found.has(file)) found.set(file, { path: file, status: '?' });
  }

  const all = [...found.values()].sort((a, b) => a.path.localeCompare(b.path));
  const files: ChangedFile[] = await Promise.all(
    all.slice(0, MAX_FILES).map(async (entry) => {
      const [additions, deletions] =
        entry.status === '?' ? [await countNewLines(root, entry.path), 0] : (counts.get(entry.path) ?? [null, null]);
      return { ...entry, additions, deletions, version: await versionOf(root, entry.path) };
    }),
  );
  return { root, branch, base, files, total: all.length, upstream };
}

/** context: số dòng không đổi hiện quanh mỗi đoạn thay đổi (mặc định của git là 3; số lớn = cả file) */
export async function fileDiff(root: string, file: string, oldPath: string | null, context = 3, baseRef?: string): Promise<string> {
  const flags = [...DIFF_FLAGS, `-U${context}`];
  const untracked = await git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', file]);
  if (untracked.split('\0').includes(file)) {
    // Thư mục là một repo git khác nằm bên trong: git không liệt kê nội dung bên trong
    if (file.endsWith('/')) return '';
    try {
      return await git(root, ['diff', ...flags, '--no-index', '--', NO_FILE, file], MAX_DIFF_BYTES);
    } catch (err) {
      // --no-index thoát với mã 1 khi có khác biệt, đó là kết quả bình thường
      const { code, stdout } = err as { code?: unknown; stdout?: string };
      if (code === 1 && typeof stdout === 'string') return stdout;
      throw err;
    }
  }
  const base = baseRef ?? (await baseOf(root));
  return git(root, ['diff', ...flags, base, '--', ...(oldPath ? [oldPath] : []), file], MAX_DIFF_BYTES);
}

/** Đường dẫn tương đối nằm trong repo; không cho trỏ ra ngoài bằng .. hay đường dẫn tuyệt đối */
export function isInside(root: string, file: string): boolean {
  const relative = path.relative(root, path.resolve(root, file));
  return Boolean(relative) && !path.isAbsolute(file) && relative.split(path.sep)[0] !== '..';
}

const asString = (value: unknown) => (typeof value === 'string' && value ? value : null);

const MAX_TREE_ENTRIES = 2000;
const MAX_VIEW_BYTES = 1024 * 1024;

export interface TreeEntry {
  name: string;
  /** Đường dẫn tương đối so với gốc repo, dùng dấu / */
  path: string;
  isDir: boolean;
  /** Bị .gitignore bỏ qua (node_modules, dist…) */
  ignored: boolean;
}

/** Những tên trong danh sách bị .gitignore bỏ qua */
async function ignoredOf(root: string, paths: string[]): Promise<Set<string>> {
  if (!paths.length) return new Set();
  const run = () =>
    new Promise<string>((resolve, reject) => {
      const child = execFile(
        'git',
        ['check-ignore', '-z', '--stdin'],
        { cwd: root, timeout: 20_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } },
        (err, stdout) => {
          // Mã 1 = không có file nào bị bỏ qua, vẫn là kết quả bình thường
          if (err && (err as { code?: unknown }).code !== 1) reject(err);
          else resolve(stdout);
        },
      );
      child.stdin?.end(paths.join('\0') + '\0');
    });
  try {
    return new Set((await run()).split('\0').filter(Boolean));
  } catch {
    return new Set();
  }
}

async function listDir(root: string, dir: string) {
  const entries = await readdir(path.join(root, dir), { withFileTypes: true });
  const items = await Promise.all(
    entries
      .filter((e) => e.name !== '.git')
      .map(async (e) => {
        const rel = dir ? `${dir}/${e.name}` : e.name;
        // Symlink trỏ tới thư mục thì vẫn mở ra được như thư mục
        const isDir = e.isDirectory() || (e.isSymbolicLink() && (await isDirectory(path.join(root, rel))));
        return { name: e.name, path: rel, isDir };
      }),
  );
  items.sort((a, b) =>
    a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  );
  const shown = items.slice(0, MAX_TREE_ENTRIES);
  const ignored = await ignoredOf(
    root,
    shown.map((i) => (i.isDir ? `${i.path}/` : i.path)),
  );
  const result: TreeEntry[] = shown.map((i) => ({
    ...i,
    ignored: ignored.has(i.path) || ignored.has(`${i.path}/`),
  }));
  return { entries: result, total: items.length };
}

/** Gốc repo hợp lệ: đúng là thư mục gốc của một repo git */
async function isRepoRoot(root: string): Promise<boolean> {
  if (!(await isDirectory(root))) return false;
  const top = await repoRoot(root);
  return top !== null && path.resolve(top) === path.resolve(root);
}

export function createReviewRouter(): Router {
  const router = Router();

  // Thư mục lấy theo chỗ shell đang đứng (?sessionId), không có thì theo ?path
  router.get('/', async (req, res) => {
    const sessionId = asString(req.query.sessionId);
    const dir = (sessionId && (await getSessionCwd(sessionId))) || asString(req.query.path);
    if (!dir || !(await isDirectory(dir))) {
      res.json({ root: null });
      return;
    }
    const root = await repoRoot(dir);
    if (!root) {
      res.json({ root: null, dir });
      return;
    }
    try {
      res.json({ ...(await listChanges(root)), dir });
    } catch (err) {
      res.status(500).json({ error: gitErrorMessage(err) });
    }
  });

  router.get('/file', async (req, res) => {
    const root = asString(req.query.root);
    const file = asString(req.query.file);
    const oldPath = asString(req.query.oldPath);
    if (!root || !file || !isInside(root, file) || (oldPath && !isInside(root, oldPath))) {
      res.status(400).json({ error: 'Thiếu hoặc sai đường dẫn file' });
      return;
    }
    if (!(await isDirectory(root)) || (await repoRoot(root)) === null) {
      res.status(400).json({ error: 'Không phải repo git' });
      return;
    }
    try {
      const context = Math.min(Math.max(Math.trunc(Number(req.query.context)) || 3, 0), 1_000_000);
      res.json({ diff: await fileDiff(root, file, oldPath, context) });
    } catch (err) {
      const tooLarge = (err as { code?: unknown }).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
      res.status(tooLarge ? 413 : 500).json({
        error: tooLarge ? 'Thay đổi quá lớn (trên 2MB) nên không hiển thị ở đây' : gitErrorMessage(err),
      });
    }
  });

  router.get('/branches', async (req, res) => {
    const root = asString(req.query.root);
    if (!root || !(await isRepoRoot(root))) {
      res.status(400).json({ error: 'Không phải repo git' });
      return;
    }
    try {
      res.json(await listBranches(root));
    } catch (err) {
      res.status(500).json({ error: gitErrorMessage(err) });
    }
  });

  // Chuyển sang nhánh khác (hoặc tạo nhánh mới từ commit hiện tại)
  router.post('/switch', async (req, res) => {
    const { root, branch, mode } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof root !== 'string' || typeof branch !== 'string' || !(await isRepoRoot(root))) {
      res.status(400).json({ error: 'Thiếu repo hoặc tên nhánh' });
      return;
    }
    const how = mode === 'remote' || mode === 'create' ? mode : 'local';
    try {
      await switchBranch(root, branch.trim(), how);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Đẩy / kéo / lấy mới nhánh đang đứng với origin (người dùng bấm tay ở thanh trạng thái)
  router.post('/sync', async (req, res) => {
    const { root, action } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof root !== 'string' || !(await isRepoRoot(root))) {
      res.status(400).json({ error: 'Không phải repo git' });
      return;
    }
    if (action !== 'push' && action !== 'pull' && action !== 'fetch') {
      res.status(400).json({ error: 'Thao tác không hợp lệ' });
      return;
    }
    try {
      res.json({ ok: true, output: await syncBranch(root, action) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Liệt kê một thư mục trong repo (?dir rỗng = gốc repo), dùng cho cây thư mục
  router.get('/tree', async (req, res) => {
    const root = asString(req.query.root);
    const dir = asString(req.query.dir) ?? '';
    if (!root || (dir && !isInside(root, dir))) {
      res.status(400).json({ error: 'Thiếu hoặc sai đường dẫn thư mục' });
      return;
    }
    if (!(await isRepoRoot(root))) {
      res.status(400).json({ error: 'Không phải repo git' });
      return;
    }
    try {
      res.json(await listDir(root, dir));
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      res.status(code === 'ENOENT' || code === 'ENOTDIR' ? 404 : 500).json({
        error: code === 'ENOENT' || code === 'ENOTDIR' ? 'Thư mục không còn nữa' : 'Không đọc được thư mục',
      });
    }
  });

  // Nội dung một file trong repo, để xem nhanh (chỉ đọc)
  router.get('/content', async (req, res) => {
    const root = asString(req.query.root);
    const file = asString(req.query.file);
    if (!root || !file || !isInside(root, file)) {
      res.status(400).json({ error: 'Thiếu hoặc sai đường dẫn file' });
      return;
    }
    if (!(await isRepoRoot(root))) {
      res.status(400).json({ error: 'Không phải repo git' });
      return;
    }
    // Bản ở commit gốc của diff (HEAD), để tô màu phần bị xoá trong popup diff
    if (req.query.rev === 'base') {
      const oldPath = asString(req.query.oldPath);
      const target = oldPath && isInside(root, oldPath) ? oldPath : file;
      try {
        const text = await git(root, ['show', `${await baseOf(root)}:${target}`], MAX_VIEW_BYTES);
        if (text.slice(0, 8000).includes('\0')) res.json({ kind: 'note', text: 'File nhị phân, không hiện được nội dung' });
        else res.json({ kind: 'text', text });
      } catch {
        res.json({ kind: 'note', text: 'Không có bản cũ của file này' });
      }
      return;
    }
    const full = path.join(root, file);
    const info = await lstat(full).catch(() => null);
    if (!info) {
      res.status(404).json({ error: 'File không còn nữa' });
      return;
    }
    if (info.isSymbolicLink()) {
      res.json({ kind: 'note', text: 'Đây là symlink, không hiện nội dung' });
      return;
    }
    if (!info.isFile()) {
      res.status(400).json({ error: 'Không phải file' });
      return;
    }
    if (info.size > MAX_VIEW_BYTES) {
      res.json({ kind: 'note', text: 'File lớn hơn 1MB, không hiện ở đây' });
      return;
    }
    const content = await readFile(full).catch(() => null);
    if (!content) {
      res.status(500).json({ error: 'Không đọc được file' });
      return;
    }
    if (content.subarray(0, 8000).includes(0)) {
      res.json({ kind: 'note', text: 'File nhị phân, không hiện được nội dung' });
      return;
    }
    res.json({ kind: 'text', text: content.toString('utf8') });
  });

  return router;
}
