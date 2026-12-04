import { execFile } from 'node:child_process';
import { access, rm } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gitErrorMessage } from './git.ts';

const execFileAsync = promisify(execFile);

/** Clone repo lớn có thể lâu: cho tối đa 10 phút */
const CLONE_TIMEOUT = 10 * 60_000;

/** Lỗi do đầu vào hoặc xung đột, kèm mã HTTP để router trả đúng */
export class CloneError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Chấp nhận link git dán vào: https://, http://, ssh://, git://, file://, dạng scp `git@host:owner/repo.git`.
 * Bỏ dấu nháy, khoảng trắng; link trang GitHub/GitLab (`/tree/...`, `/-/tree/...`) cắt về gốc repo.
 */
export function normalizeGitUrl(input: string): string {
  const url = input
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')
    .trim();
  if (!url || url.startsWith('-') || /\s/.test(url)) throw new CloneError('Link git không hợp lệ', 400);

  if (/^(https?|ssh|git|file):\/\//i.test(url)) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new CloneError('Link git không hợp lệ', 400);
    }
    if (/^https?:$/.test(parsed.protocol)) {
      // Link xem cây thư mục / file trên web: chỉ giữ phần owner/repo
      // GitLab: mọi trang con nằm sau "/-/"; GitHub: sau owner/repo
      const cut = parsed.pathname
        .replace(/\/-\/.*$/, '')
        .replace(/^(\/[^/]+\/[^/]+)\/(tree|blob|commits?|branches|pulls?|issues)(\/.*)?$/, '$1');
      parsed.pathname = cut.replace(/\/+$/, '');
      parsed.search = '';
      parsed.hash = '';
    }
    if ((parsed.protocol !== 'file:' && !parsed.hostname) || parsed.pathname.replace(/\//g, '') === '') {
      throw new CloneError('Link git thiếu tên repo', 400);
    }
    return parsed.toString();
  }

  // Dạng scp: user@host:path
  if (/^[\w.-]+@[\w.-]+:[^/].*/.test(url)) return url;

  throw new CloneError('Chỉ nhận link https://, ssh://, git:// hoặc dạng git@host:owner/repo', 400);
}

/** Tên thư mục mặc định: phần cuối của link, bỏ đuôi .git */
export function repoNameFromUrl(url: string): string {
  const tail =
    url
      .replace(/[?#].*$/, '')
      .replace(/\/+$/, '')
      .split(/[/:]/)
      .pop() ?? '';
  return tail.replace(/\.git$/i, '');
}

/** Tên thư mục đích: không chứa dấu /, không phải . hay .., không bắt đầu bằng - */
export function validateDirName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..' || /[/\\\0]/.test(trimmed) || trimmed.startsWith('-')) {
    throw new CloneError(`Tên thư mục không hợp lệ: ${trimmed || '(trống)'}`, 400);
  }
  return trimmed;
}

const exists = (target: string) =>
  access(target).then(
    () => true,
    () => false,
  );

/**
 * Clone `url` vào `parentDir/<name>`. Không hỏi mật khẩu (không có ai trả lời):
 * repo riêng cần SSH key / credential helper đã cài sẵn trên máy.
 * Hỏng giữa chừng thì xoá thư mục đang clone dở.
 */
export async function cloneRepo(rawUrl: string, parentDir: string, rawName?: string): Promise<string> {
  const url = normalizeGitUrl(rawUrl);
  const name = validateDirName(rawName?.trim() ? rawName : repoNameFromUrl(url));
  const target = path.join(parentDir, name);
  if (await exists(target)) throw new CloneError(`Thư mục ${target} đã tồn tại`, 409);

  try {
    await execFileAsync('git', ['clone', '--', url, target], {
      cwd: parentDir,
      timeout: CLONE_TIMEOUT,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        // Không để ssh hỏi passphrase / xác nhận host rồi treo tới hết timeout
        GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes',
      },
    });
  } catch (err) {
    await rm(target, { recursive: true, force: true }).catch(() => {});
    const killed = (err as { killed?: boolean }).killed;
    throw new CloneError(killed ? 'Clone quá 10 phút, đã dừng' : `Clone không được: ${gitErrorMessage(err)}`, 400);
  }
  return target;
}
