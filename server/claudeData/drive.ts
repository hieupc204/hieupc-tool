import { execFile } from 'node:child_process';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DriveTarget, RcloneStatus } from '../../shared/claudeData.ts';
import { cdConfig } from './paths.ts';
import { CdError } from './pkg.ts';

// Thư mục đồng bộ là một thư mục Google Drive (dán link), đi qua rclone (CDS-04).
// Gói được để tạm trong data/claude-data-cache/<id thư mục>/ để phần xuất / kiểm / nhập vẫn chạy trên thư mục trên máy.

const execFileAsync = promisify(execFile);
const RCLONE_TIMEOUT = 30 * 60_000;

/** Chỗ gọi rclone, test thay bằng bản giả */
export const driveIO = {
  run: async (args: string[], timeout = RCLONE_TIMEOUT): Promise<string> => {
    const { stdout } = await execFileAsync('rclone', args, { timeout, maxBuffer: 64 * 1024 * 1024 });
    return stdout;
  },
};

/** Lấy ID thư mục từ link Drive (…/folders/<id>, …?id=<id>) hoặc chính ID */
export function parseDriveFolder(input: string): string | null {
  const s = input.trim();
  const m = /\/folders\/([A-Za-z0-9_-]{10,})/.exec(s) ?? /[?&]id=([A-Za-z0-9_-]{10,})/.exec(s);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(s) ? s : null;
}

/** Câu lỗi gọn từ lỗi của rclone */
function rcloneError(err: unknown, doing: string): CdError {
  const e = err as NodeJS.ErrnoException & { stderr?: string };
  if (e?.code === 'ENOENT') return new CdError(400, 'Chưa cài rclone. Cài bằng: brew install rclone, rồi chạy rclone config để đăng nhập Google Drive.');
  const lines = String(e?.stderr ?? e?.message ?? err)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const last = lines.filter((l) => /error|failed|denied|not found|notfound|couldn't/i.test(l)).pop() ?? lines.pop() ?? '';
  return new CdError(502, `${doing} không được (rclone): ${last.slice(0, 300)}`);
}

async function run(args: string[], doing: string, timeout?: number): Promise<string> {
  try {
    return await driveIO.run(args, timeout);
  } catch (err) {
    throw rcloneError(err, doing);
  }
}

export async function rcloneStatus(): Promise<RcloneStatus> {
  let version: string;
  try {
    version = (await driveIO.run(['version'], 10_000)).split('\n')[0].trim();
  } catch {
    return { installed: false, version: null, remotes: [] };
  }
  let remotes: string[] = [];
  try {
    remotes = (await driveIO.run(['listremotes', '--long'], 10_000))
      .split('\n')
      .map((l) => /^(.+?):\s+(\S+)/.exec(l.trim()))
      .filter((m): m is RegExpExecArray => !!m && m[2] === 'drive')
      .map((m) => m[1]);
  } catch {
    remotes = [];
  }
  return { installed: true, version, remotes };
}

const where = (t: DriveTarget) => ['--drive-root-folder-id', t.folderId];
const remotePath = (t: DriveTarget, name = '') => `${t.remote}:${name}`;

export const cacheDirOf = (t: DriveTarget) => path.join(cdConfig.dataDir, 'claude-data-cache', t.folderId);

/** File trong thư mục Drive: tên → dung lượng */
export async function remoteFiles(t: DriveTarget): Promise<Map<string, number>> {
  const out = await run(['lsjson', remotePath(t), ...where(t), '--files-only', '--no-modtime', '--no-mimetype'], 'Đọc thư mục Google Drive', 120_000);
  const list = JSON.parse(out || '[]') as { Name?: string; Size?: number }[];
  return new Map(list.filter((f) => typeof f.Name === 'string').map((f) => [f.Name as string, typeof f.Size === 'number' ? f.Size : -1]));
}

export const pull = (t: DriveTarget, name: string, dir: string) =>
  run(['copyto', remotePath(t, name), path.join(dir, name), ...where(t)], `Tải ${name} từ Google Drive`).then(() => {});

export const push = (t: DriveTarget, file: string) =>
  run(['copyto', file, remotePath(t, path.basename(file)), ...where(t)], `Tải ${path.basename(file)} lên Google Drive`).then(() => {});

export const removeRemote = (t: DriveTarget, name: string) => run(['deletefile', remotePath(t, name), ...where(t)], `Xoá ${name} trên Google Drive`).then(() => {});

/** Kiểm quyền đọc thư mục (khi lưu cài đặt) */
export async function checkAccess(t: DriveTarget): Promise<void> {
  await remoteFiles(t);
}

const SIDE = '.manifest.json';
const PKG = '.tar.gz';

/**
 * Làm cho thư mục tạm khớp thư mục Drive: tải các file .manifest.json chưa có / khác cỡ,
 * xoá bản tạm của gói đã không còn trên Drive. Trả về cỡ từng file trên Drive.
 */
export async function syncSidecars(t: DriveTarget): Promise<{ dir: string; sizes: Map<string, number> }> {
  const dir = cacheDirOf(t);
  await mkdir(dir, { recursive: true });
  const sizes = await remoteFiles(t);
  for (const [name, size] of sizes) {
    if (!name.endsWith(SIDE)) continue;
    const local = await stat(path.join(dir, name)).then(
      (s) => s.size,
      () => -1,
    );
    if (local !== size) await pull(t, name, dir);
  }
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    if ((name.endsWith(SIDE) || name.endsWith(PKG)) && !sizes.has(name)) await rm(path.join(dir, name), { force: true });
  }
  return { dir, sizes };
}

/** Có sẵn gói trong thư mục tạm (đúng cỡ) thì thôi, không thì tải về */
export async function ensurePackage(t: DriveTarget, file: string, bytes: number): Promise<void> {
  const dir = cacheDirOf(t);
  const local = await stat(path.join(dir, file)).then(
    (s) => s.size,
    () => -1,
  );
  if (local !== bytes) await pull(t, file, dir);
}

export const sidecarName = (file: string) => `${file.slice(0, -PKG.length)}${SIDE}`;
