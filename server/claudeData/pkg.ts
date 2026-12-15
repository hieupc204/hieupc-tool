import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { KEEP_PACKAGES, type Manifest, PKG_FORMAT, PKG_VERSION, type PackageEntry, type PkgFile, type Sidecar } from '../../shared/claudeData.ts';
import { collect, collectGlobal, repoKeyOf } from './collect.ts';
import { sha256, sha256File, slug, writeAtomic } from './paths.ts';

// Gói dữ liệu Claude CLI trong thư mục đồng bộ (CDS-01): <repo>__<máy>__<thời điểm>.tar.gz + .manifest.json cạnh bên.

const execFileAsync = promisify(execFile);
/** macOS: không để tar chèn file ._* (thuộc tính mở rộng) vào gói */
const TAR_ENV = { ...process.env, COPYFILE_DISABLE: '1' };
const TAR_TIMEOUT = 10 * 60_000;

export class CdError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const SIDE = '.manifest.json';
const PKG = '.tar.gz';

function stamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, '0')}`;
}

export interface ExportOptions {
  root: string;
  repoName: string;
  syncDir: string;
  host: string;
  claudeVersion: string | null;
  /** Kèm cài đặt chung của Claude (CLAUDE.md chung, settings.json, skills, agents, commands, MCP cấp người dùng) */
  includeGlobal?: boolean;
  onStep?: (step: string) => void;
}

/** Xuất dữ liệu của repo thành một gói trong thư mục đồng bộ; gói cũ của cùng (repo, máy) chỉ giữ KEEP_PACKAGES bản */
export async function exportRepo(opts: ExportOptions): Promise<{ file: string; manifest: Manifest; packageBytes: number; pruned: string[] }> {
  const step = opts.onStep ?? (() => {});
  step('Đang gom dữ liệu…');
  const inv = await collect(opts.root);
  if (opts.includeGlobal) {
    const g = await collectGlobal();
    inv.entries.push(...g.entries);
    inv.counts.global = g.entries.length + (g.mcp ? 1 : 0);
    inv.globalMcp = g.mcp;
  }
  if (!inv.entries.length && !inv.history.length && !inv.claudeEntry) throw new CdError(404, 'Repo này chưa có dữ liệu Claude Code nào để xuất');
  const repoKey = await repoKeyOf(opts.root);
  const staging = await mkdtemp(path.join(os.tmpdir(), 'wt-cds-'));
  try {
    const files: PkgFile[] = [];
    let done = 0;
    for (const e of inv.entries) {
      const dest = path.join(staging, e.rel);
      await mkdir(path.dirname(dest), { recursive: true });
      // File có thể vừa bị xoá (claude dọn tool-results): bỏ qua
      if (!(await copyFile(e.abs, dest).then(() => true, () => false))) continue;
      const st = await stat(dest);
      files.push({ path: e.rel, size: st.size, sha256: await sha256File(dest) });
      if (++done % 50 === 0) step(`Đang chép ${done}/${inv.entries.length} file…`);
    }
    const extra: [string, string][] = [];
    if (inv.claudeEntry) extra.push(['claude-json.json', `${JSON.stringify(inv.claudeEntry, null, 2)}\n`]);
    if (inv.history.length) extra.push(['history.jsonl', `${inv.history.join('\n')}\n`]);
    if (inv.globalMcp) extra.push(['global/mcp.json', `${JSON.stringify(inv.globalMcp, null, 2)}\n`]);
    for (const [name, text] of extra) {
      await mkdir(path.dirname(path.join(staging, name)), { recursive: true });
      await writeFile(path.join(staging, name), text);
      files.push({ path: name, size: Buffer.byteLength(text), sha256: sha256(text) });
    }

    const createdAt = Date.now();
    const manifest: Manifest = {
      format: PKG_FORMAT,
      version: PKG_VERSION,
      repoKey,
      repoName: opts.repoName,
      root: opts.root,
      host: opts.host,
      claudeVersion: opts.claudeVersion,
      home: os.homedir(),
      createdAt,
      counts: inv.counts,
      bytes: files.reduce((n, f) => n + f.size, 0),
      files,
    };
    await writeFile(path.join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

    step('Đang nén…');
    const base = packageBase(opts.repoName, opts.host, createdAt);
    const out = path.join(opts.syncDir, `${base}${PKG}`);
    const part = `${out}.part`;
    const top = (await readdir(staging)).filter((n) => n !== 'manifest.json').sort();
    try {
      await execFileAsync('tar', ['-czf', part, '-C', staging, 'manifest.json', ...top], { env: TAR_ENV, timeout: TAR_TIMEOUT });
      // Đổi tên sau cùng: app đồng bộ không đẩy lên một gói ghi dở
      await rename(part, out);
    } catch (err) {
      await rm(part, { force: true });
      throw err;
    }
    const packageBytes = (await stat(out)).size;
    const side: Sidecar = { manifest, packageBytes, packageSha256: await sha256File(out) };
    await writeAtomic(path.join(opts.syncDir, `${base}${SIDE}`), `${JSON.stringify(side)}\n`);

    const pruned = await prune(opts.syncDir, repoKey, opts.host);
    return { file: path.basename(out), manifest, packageBytes, pruned };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function readSidecars(syncDir: string): Promise<{ file: string; side: Sidecar }[]> {
  const names = await readdir(syncDir).catch(() => [] as string[]);
  const out: { file: string; side: Sidecar }[] = [];
  for (const name of names) {
    if (!name.endsWith(SIDE)) continue;
    try {
      const side = JSON.parse(await readFile(path.join(syncDir, name), 'utf8')) as Sidecar;
      if (side?.manifest?.format !== PKG_FORMAT || typeof side.packageSha256 !== 'string') continue;
      out.push({ file: `${name.slice(0, -SIDE.length)}${PKG}`, side });
    } catch {
      // Đang đồng bộ dở / hỏng: bỏ qua
    }
  }
  return out;
}

/** Xoá gói cũ của (repo, máy) quá KEEP_PACKAGES bản; trả về tên các file đã xoá (gói và .manifest.json) */
async function prune(syncDir: string, repoKey: string, host: string): Promise<string[]> {
  const mine = (await readSidecars(syncDir))
    .filter((s) => s.side.manifest.repoKey === repoKey && s.side.manifest.host === host)
    .sort((a, b) => b.side.manifest.createdAt - a.side.manifest.createdAt);
  const removed: string[] = [];
  for (const old of mine.slice(KEEP_PACKAGES)) {
    const side = `${old.file.slice(0, -PKG.length)}${SIDE}`;
    await rm(path.join(syncDir, old.file), { force: true });
    await rm(path.join(syncDir, side), { force: true });
    removed.push(old.file, side);
  }
  return removed;
}

/**
 * Các gói của repo này trong thư mục đồng bộ, mới nhất trước.
 * sizeOf: cỡ file gói hiện có (mặc định đọc trên máy; Google Drive thì lấy cỡ trên Drive), -1 = chưa có.
 */
export async function listPackages(
  syncDir: string,
  repoKey: string,
  host: string,
  root: string,
  sizeOf: (file: string) => Promise<number> = (file) =>
    stat(path.join(syncDir, file)).then(
      (s) => s.size,
      () => -1,
    ),
): Promise<PackageEntry[]> {
  const list: PackageEntry[] = [];
  for (const { file, side } of await readSidecars(syncDir)) {
    const m = side.manifest;
    if (m.repoKey !== repoKey) continue;
    const size = await sizeOf(file);
    list.push({
      file,
      host: m.host,
      repoName: m.repoName,
      root: m.root,
      createdAt: m.createdAt,
      claudeVersion: m.claudeVersion,
      counts: m.counts,
      bytes: m.bytes,
      packageBytes: side.packageBytes,
      ready: size === side.packageBytes,
      mine: m.host === host && m.root === root,
    });
  }
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

/** Tên file gói hợp lệ: chỉ tên, không có thư mục */
export function packagePath(syncDir: string, file: string): string {
  if (!file.endsWith(PKG) || file.includes('/') || file.includes('\\') || file.startsWith('.')) throw new CdError(400, 'Tên gói không hợp lệ');
  return path.join(syncDir, file);
}

/** Tên trong tar an toàn: tương đối, không có "..", không có ký tự lạ */
/** Tên gói (chưa có đuôi): <repo>__<máy>__<thời điểm> */
export const packageBase = (repoName: string, host: string, createdAt: number) => `${slug(repoName)}__${slug(host)}__${stamp(createdAt)}`;

/**
 * Nhận một file gói người dùng tải lên (chuyển tay qua Drive, USB…): đọc manifest bên trong,
 * đặt lại tên chuẩn trong thư mục `dir`, ghi .manifest.json cạnh bên để đi chung đường xem trước / nhập.
 */
export async function adoptPackage(dir: string, uploaded: string, repoKey: string): Promise<Sidecar & { file: string }> {
  let manifest: Manifest;
  try {
    const { stdout } = await execFileAsync('tar', ['-xzOf', uploaded, 'manifest.json'], { env: TAR_ENV, timeout: TAR_TIMEOUT, maxBuffer: 64 * 1024 * 1024 });
    manifest = JSON.parse(stdout) as Manifest;
  } catch {
    throw new CdError(400, 'File không phải gói Đồng bộ Claude (cần file .tar.gz do web-tool xuất)');
  }
  if (manifest?.format !== PKG_FORMAT || !Array.isArray(manifest.files)) throw new CdError(400, 'File không phải gói Đồng bộ Claude');
  if (manifest.version > PKG_VERSION) throw new CdError(400, `Gói làm bằng bản web-tool mới hơn (định dạng ${manifest.version}), hãy cập nhật web-tool`);
  if (manifest.repoKey !== repoKey) throw new CdError(400, `Gói này của repo khác (${manifest.repoName}, ${manifest.repoKey}), không phải repo đang mở`);
  const base = packageBase(manifest.repoName, manifest.host, manifest.createdAt);
  const file = `${base}${PKG}`;
  await rename(uploaded, path.join(dir, file));
  const abs = path.join(dir, file);
  const side: Sidecar = { manifest, packageBytes: (await stat(abs)).size, packageSha256: await sha256File(abs) };
  await writeAtomic(path.join(dir, `${base}${SIDE}`), `${JSON.stringify(side)}\n`);
  return { ...side, file };
}

export function safeName(raw: string): string | null {
  const name = raw.replace(/^\.\/+/, '').replace(/\/+$/, '');
  if (!name || name === '.') return '';
  if (name.startsWith('/') || name.includes('\\') || name.includes('\0')) return null;
  if (name.split('/').some((seg) => seg === '..' || seg === '')) return null;
  return name;
}

export interface OpenedPackage {
  dir: string;
  manifest: Manifest;
  entry: PackageEntry;
  close: () => Promise<void>;
}

/**
 * Mở gói để nhập: gói nằm trong thư mục mây nên coi là không tin cậy.
 * Kiểm checksum cả gói, chặn symlink / đường dẫn thoát ra ngoài, giải nén vào thư mục tạm, kiểm checksum từng file.
 */
export async function openPackage(syncDir: string, file: string, entry: PackageEntry, onStep?: (s: string) => void): Promise<OpenedPackage> {
  const step = onStep ?? (() => {});
  const pkg = packagePath(syncDir, file);
  const sideFile = path.join(syncDir, `${file.slice(0, -PKG.length)}${SIDE}`);
  let side: Sidecar;
  try {
    side = JSON.parse(await readFile(sideFile, 'utf8')) as Sidecar;
  } catch {
    throw new CdError(404, 'Không đọc được thông tin gói (file .manifest.json)');
  }
  if (side.manifest.version > PKG_VERSION) throw new CdError(400, `Gói làm bằng bản web-tool mới hơn (định dạng ${side.manifest.version}), hãy cập nhật web-tool`);

  step('Đang kiểm tra gói…');
  const size = await stat(pkg).then(
    (s) => s.size,
    () => -1,
  );
  if (size < 0) throw new CdError(404, 'Không thấy file gói, có thể chưa đồng bộ về máy này');
  if (size !== side.packageBytes || (await sha256File(pkg)) !== side.packageSha256) {
    throw new CdError(409, 'Gói chưa đồng bộ xong hoặc đã hỏng (sai checksum). Chờ thư mục đồng bộ tải xong rồi thử lại.');
  }

  const expected = new Map(side.manifest.files.map((f) => [f.path, f]));
  const { stdout: verbose } = await execFileAsync('tar', ['-tvzf', pkg], { env: TAR_ENV, timeout: TAR_TIMEOUT, maxBuffer: 256 * 1024 * 1024 });
  for (const line of verbose.split('\n')) {
    if (line && line[0] !== '-' && line[0] !== 'd') throw new CdError(400, 'Gói có symlink hoặc file đặc biệt, không nhập');
  }
  const { stdout } = await execFileAsync('tar', ['-tzf', pkg], { env: TAR_ENV, timeout: TAR_TIMEOUT, maxBuffer: 256 * 1024 * 1024 });
  for (const raw of stdout.split('\n')) {
    if (!raw) continue;
    const name = safeName(raw);
    if (name === null) throw new CdError(400, `Gói có đường dẫn không an toàn: ${raw}`);
    if (!name || raw.endsWith('/') || name === 'manifest.json') continue;
    // Thư mục (bsdtar không luôn có "/" cuối): chỉ cho tên là tiền tố của file có trong manifest
    if (!expected.has(name) && ![...expected.keys()].some((p) => p.startsWith(`${name}/`))) {
      throw new CdError(400, `Gói có file lạ không nằm trong manifest: ${name}`);
    }
  }

  step('Đang giải nén…');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wt-cds-in-'));
  const close = () => rm(dir, { recursive: true, force: true });
  try {
    await execFileAsync('tar', ['-xzf', pkg, '-C', dir], { env: TAR_ENV, timeout: TAR_TIMEOUT });
    const inner = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8')) as Manifest;
    if (inner.createdAt !== side.manifest.createdAt || inner.root !== side.manifest.root) throw new CdError(400, 'manifest trong gói không khớp file .manifest.json');
    step('Đang kiểm checksum từng file…');
    for (const f of side.manifest.files) {
      const abs = path.join(dir, f.path);
      if ((await sha256File(abs).catch(() => '')) !== f.sha256) throw new CdError(400, `File hỏng trong gói: ${f.path}`);
    }
    return { dir, manifest: side.manifest, entry, close };
  } catch (err) {
    await close();
    throw err;
  }
}
