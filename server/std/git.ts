import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Gọi git không qua shell. readOnly: không giành khoá index với agent đang chạy git trong cùng repo */
export async function git(cwd: string, args: string[], opts: { readOnly?: boolean; maxBuffer?: number; literal?: boolean } = {}): Promise<string> {
  const { stdout } = await run('git', args, {
    cwd,
    timeout: 30_000,
    maxBuffer: opts.maxBuffer ?? 8 * 1024 * 1024,
    env: {
      ...process.env,
      // Tên file có * [ ] được hiểu nguyên văn; check-ignore không hỗ trợ nên tắt riêng cho lệnh đó
      ...(opts.literal !== false && { GIT_LITERAL_PATHSPECS: '1' }),
      GIT_TERMINAL_PROMPT: '0',
      ...(opts.readOnly && { GIT_OPTIONAL_LOCKS: '0' }),
    },
  });
  return stdout;
}

export async function gitOk(cwd: string, args: string[]): Promise<string | null> {
  try {
    return await git(cwd, args, { readOnly: true });
  } catch {
    return null;
  }
}

/** Gốc repo git chứa thư mục này; null = không phải git */
export async function gitRoot(dir: string): Promise<string | null> {
  return (await gitOk(dir, ['rev-parse', '--show-toplevel']))?.trim() || null;
}

export async function currentBranch(dir: string): Promise<string | null> {
  return (await gitOk(dir, ['symbolic-ref', '--short', '--quiet', 'HEAD']))?.trim() || null;
}

export async function headCommit(dir: string): Promise<string | null> {
  return (await gitOk(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']))?.trim() || null;
}

/** Danh sách thay đổi chưa commit (kể cả file mới); '' = sạch */
export async function porcelain(dir: string): Promise<string> {
  return (await gitOk(dir, ['status', '--porcelain', '-uall'])) ?? '';
}
