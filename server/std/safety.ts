import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';

// Chuẩn hoá repo KHÔNG được sửa mã nguồn (mục 4.1 của docs/features/chuan-hoa-repo).
// Mọi thao tác ghi / tạo / chuyển đều phải qua assertWritable; vi phạm thì dừng cả lần áp dụng và hoàn tác.

export type StdErrorCode = 'OUTSIDE_REPO' | 'PERSONAL_FILE' | 'NOT_ALLOWED' | 'SYMLINK' | 'NOT_SOURCE';

export class StdError extends Error {
  constructor(
    readonly code: StdErrorCode,
    readonly rel: string,
  ) {
    super(
      {
        OUTSIDE_REPO: `Đường dẫn nằm ngoài repo: ${rel}`,
        PERSONAL_FILE: `Không đụng tới file cá nhân: ${rel}`,
        NOT_ALLOWED: `Không được ghi ngoài CLAUDE.md, .claude/, docs/, .gitignore, .mcp.json: ${rel}`,
        SYMLINK: `Không ghi qua symlink: ${rel}`,
        NOT_SOURCE: `Không chuyển được ${rel}: chỉ chuyển file / thư mục tài liệu đã nhận diện`,
      }[code],
    );
    this.name = 'StdError';
  }
}

/** Glob nhỏ đủ cho danh sách trắng: ** = mọi thứ (kể cả /), * = trong một cấp */
function globMatch(p: string, glob: string): boolean {
  const re = glob
    .split('**')
    .map((part) => part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]'))
    .join('.*');
  return new RegExp(`^${re}$`).test(p);
}

export const WRITE_ALLOW = ['CLAUDE.md', '.claude/**', 'docs/**', '.gitignore', '.mcp.json'];
export const NEVER = ['.claude/settings.local.json', 'CLAUDE.local.md', '.env*', '**/.env*'];

/** Chuẩn hoá đường dẫn tương đối kiểu posix; ném OUTSIDE_REPO nếu trỏ ra ngoài repo */
export function normalizeRel(rel: string): string {
  if (!rel || path.isAbsolute(rel) || path.posix.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) throw new StdError('OUTSIDE_REPO', rel);
  const p = path.posix.normalize(rel.replace(/\\/g, '/')).replace(/\/$/, '');
  if (p === '.' || p === '..' || p.startsWith('../')) throw new StdError('OUTSIDE_REPO', rel);
  return p;
}

/** Kiểm tra theo chuỗi (không đụng ổ đĩa): đúng danh sách trắng, không phải file cá nhân */
export function assertWritable(rel: string): string {
  const p = normalizeRel(rel);
  if (NEVER.some((g) => globMatch(p, g))) throw new StdError('PERSONAL_FILE', rel);
  // Phân biệt hoa thường: Docs/ hay claude.md không nằm trong danh sách trắng
  if (!WRITE_ALLOW.some((g) => globMatch(p, g) || (g.endsWith('/**') && p === g.slice(0, -3)))) {
    throw new StdError('NOT_ALLOWED', rel);
  }
  return p;
}

/** Nguồn được phép chuyển: file / thư mục tài liệu có tên sai (mục 3, luật 1, 6, 8) */
export const MOVABLE_SOURCES = ['claude.md', 'Claude.md', 'CLAUDE.MD', 'Docs', 'DOCS', 'doc', 'documentation', 'commands', 'claude-commands'];

export function assertMovable(from: string, to: string): { from: string; to: string } {
  const src = normalizeRel(from);
  if (NEVER.some((g) => globMatch(src, g))) throw new StdError('PERSONAL_FILE', from);
  if (!MOVABLE_SOURCES.includes(src) && !isWritableQuiet(src)) throw new StdError('NOT_SOURCE', from);
  return { from: src, to: assertWritable(to) };
}

function isWritableQuiet(rel: string): boolean {
  try {
    assertWritable(rel);
    return true;
  } catch {
    return false;
  }
}

/**
 * Kiểm tra trên đĩa trước khi ghi: thư mục cha thật sự nằm trong repo (không đi vòng qua symlink),
 * file đích nếu đã có thì không phải symlink.
 */
export async function assertOnDisk(root: string, rel: string): Promise<string> {
  const p = assertWritable(rel);
  const realRoot = await realpath(root);
  const full = path.join(realRoot, p);
  // Tìm thư mục cha gần nhất đang có để so realpath
  let dir = path.dirname(full);
  for (;;) {
    const real = await realpath(dir).catch(() => null);
    if (real) {
      if (real !== realRoot && !real.startsWith(`${realRoot}${path.sep}`)) throw new StdError('OUTSIDE_REPO', rel);
      break;
    }
    const up = path.dirname(dir);
    if (up === dir) throw new StdError('OUTSIDE_REPO', rel);
    dir = up;
  }
  const info = await lstat(full).catch(() => null);
  if (info?.isSymbolicLink()) throw new StdError('SYMLINK', rel);
  return full;
}
