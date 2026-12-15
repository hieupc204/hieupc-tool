import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Đồng bộ dữ liệu Claude CLI (CDS): chỗ để dữ liệu, mã hoá đường dẫn, đổi đường dẫn cũ → mới. Phần lớn là hàm thuần.

/** Thư mục cấu hình Claude Code (tôn trọng CLAUDE_CONFIG_DIR như sessionLog.ts) */
export const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');

/** ~/.claude.json; đặt CLAUDE_CONFIG_DIR thì nằm trong thư mục đó */
export const claudeJsonFile = () =>
  process.env.CLAUDE_CONFIG_DIR ? path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(os.homedir(), '.claude.json');

export const projectsDir = () => path.join(claudeDir(), 'projects');

/** Chỗ lưu của web-tool (cài đặt, bản sao lưu khi nhập). Test đổi sang thư mục tạm */
export const cdConfig = {
  dataDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data'),
};

/** Tên thư mục phiên Claude Code đặt cho một đường dẫn: mọi ký tự không phải chữ / số thành "-" */
export const encodeProject = (dir: string) => dir.replace(/[^a-zA-Z0-9]/g, '-');

let cachedHost: string | null = null;

/**
 * Tên máy ghi vào gói. macOS lấy tên máy trong Cài đặt (ComputerName): os.hostname() đổi theo mạng
 * (vd. MacBookPro.lan ở Wi-Fi này, tên khác ở mạng kia) làm sai việc nhận gói của máy này và giữ 3 gói mỗi máy.
 */
export function hostName(): string {
  if (cachedHost) return cachedHost;
  let name = '';
  if (process.platform === 'darwin') {
    try {
      name = execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 3000 }).trim();
    } catch {
      name = '';
    }
  }
  cachedHost = name || os.hostname().replace(/\.(local|lan|home)$/i, '') || 'may';
  return cachedHost;
}

/** Chuỗi an toàn làm tên file */
export const slug = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'x';

const PATH_CHAR = /[A-Za-z0-9._~-]/;
const ENC_CHAR = /[A-Za-z0-9-]/;

/** Thay from → to ở những chỗ mà ký tự đứng trước / sau không nối dài thành tên khác */
function replaceBounded(text: string, from: string, to: string, badPrev: (c: string) => boolean, badNext: (c: string) => boolean): string {
  if (!from || from === to) return text;
  let out = '';
  let pos = 0;
  for (;;) {
    const at = text.indexOf(from, pos);
    if (at < 0) break;
    const prev = at > 0 ? text[at - 1] : '';
    const next = text[at + from.length] ?? '';
    if ((prev && badPrev(prev)) || (next && badNext(next))) {
      out += text.slice(pos, at + 1);
      pos = at + 1;
      continue;
    }
    out += text.slice(pos, at) + to;
    pos = at + from.length;
  }
  return out + text.slice(pos);
}

/**
 * Đổi đường dẫn repo cũ → mới trong một đoạn chữ (dòng JSON, markdown…).
 * Chỉ khớp đúng đường dẫn: `/a/web-tool/x` đổi, `/a/web-tool-2`, `/a/web-tool.worktrees` không đổi.
 * Đổi luôn tên thư mục phiên đã mã hoá (…/projects/-a-web-tool/…).
 */
export function rewritePaths(text: string, oldRoot: string, newRoot: string): string {
  if (oldRoot === newRoot) return text;
  let out = replaceBounded(
    text,
    oldRoot,
    newRoot,
    (c) => c === '/' || PATH_CHAR.test(c),
    (c) => PATH_CHAR.test(c),
  );
  out = replaceBounded(
    out,
    encodeProject(oldRoot),
    encodeProject(newRoot),
    (c) => ENC_CHAR.test(c),
    (c) => ENC_CHAR.test(c),
  );
  return out;
}

/** File chữ thì đổi đường dẫn khi nhập; file khác chép nguyên */
export const isTextFile = (name: string) => /\.(jsonl|json|md|txt|log)$/i.test(name);

/** Mọi file (không theo symlink) trong thư mục, đường dẫn tương đối dùng "/" */
export async function walkFiles(dir: string): Promise<{ rel: string; abs: string; size: number }[]> {
  const out: { rel: string; abs: string; size: number }[] = [];
  const visit = async (abs: string, rel: string) => {
    let entries;
    try {
      entries = await readdir(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const childAbs = path.join(abs, e.name);
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await visit(childAbs, childRel);
      else if (e.isFile()) {
        const st = await lstat(childAbs).catch(() => null);
        if (st?.isFile()) out.push({ rel: childRel, abs: childAbs, size: st.size });
      }
    }
  };
  await visit(dir, '');
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

/** Ghi qua file tạm rồi đổi tên: không bao giờ để lại file ghi dở */
export async function writeAtomic(file: string, data: string | Buffer): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.cds-${process.pid}-${Date.now()}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

/** Mốc thời gian của dòng cuối có `timestamp` trong file .jsonl; 0 = không có */
export function lastTimestamp(text: string): number {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const t = (JSON.parse(line) as { timestamp?: unknown }).timestamp;
      const ms = typeof t === 'number' ? t : typeof t === 'string' ? Date.parse(t) : NaN;
      if (Number.isFinite(ms)) return ms;
    } catch {
      // Dòng hỏng: xem dòng trước
    }
  }
  return 0;
}
