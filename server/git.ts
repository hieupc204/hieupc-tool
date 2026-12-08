import { execFile } from 'node:child_process';
import { access, realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// Luôn gọi git bằng execFile (không qua shell) nên tên nhánh không thể chèn lệnh
async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd, timeout: 20_000 });
  return stdout;
}

/** Lấy thông báo lỗi của git để hiện cho người dùng. */
export function gitErrorMessage(err: unknown): string {
  const stderr = (err as { stderr?: string }).stderr?.trim();
  return stderr || (err instanceof Error ? err.message : String(err));
}

export interface Worktree {
  path: string;
  /** null khi worktree không nằm trên nhánh nào (detached HEAD) */
  branch: string | null;
}

export interface GitInfo {
  isGit: boolean;
  /** Nhánh đang đứng của thư mục chính; null = detached hoặc không phải git */
  branch: string | null;
  /** Các worktree phụ của repo. Chỉ liệt kê khi thư mục này là worktree chính. */
  worktrees: Worktree[];
}

const sameDir = async (a: string, b: string) => {
  try {
    return (await realpath(a)) === (await realpath(b));
  } catch {
    return false;
  }
};

export async function getGitInfo(repoPath: string): Promise<GitInfo> {
  let output: string;
  try {
    output = await git(repoPath, ['worktree', 'list', '--porcelain']);
  } catch {
    return { isGit: false, branch: null, worktrees: [] };
  }

  const entries = output
    .split('\n\n')
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const lines = block.split('\n');
      const value = (key: string) => lines.find((l) => l.startsWith(`${key} `))?.slice(key.length + 1);
      return {
        path: value('worktree') ?? '',
        branch: value('branch')?.replace(/^refs\/heads\//, '') ?? null,
        bare: lines.includes('bare'),
      };
    })
    .filter((entry) => entry.path && !entry.bare);

  // Mục đầu tiên là worktree chính
  const isMain = entries.length > 0 && (await sameDir(entries[0].path, repoPath));
  return {
    isGit: true,
    branch: isMain ? entries[0].branch : null,
    worktrees: isMain ? entries.slice(1).map(({ path: p, branch }) => ({ path: p, branch })) : [],
  };
}

/**
 * Tạo worktree cho nhánh `branch` (tạo nhánh mới từ HEAD nếu chưa có), đặt ở thư mục
 * anh em `<tên-repo>.worktrees/<nhánh>` để không lẫn vào trong repo.
 */
export async function addWorktree(repoPath: string, branch: string): Promise<Worktree> {
  if (branch.startsWith('-')) throw new Error('Tên nhánh không hợp lệ');
  try {
    await git(repoPath, ['check-ref-format', '--branch', branch]);
  } catch {
    throw new Error(`Tên nhánh không hợp lệ: ${branch}`);
  }

  const slug = branch.replace(/[^\w.-]+/g, '-');
  const dir = path.join(path.dirname(repoPath), `${path.basename(repoPath)}.worktrees`, slug);
  const dirExists = await access(dir).then(
    () => true,
    () => false,
  );
  if (dirExists) throw new Error(`Thư mục ${dir} đã tồn tại`);

  const branchExists = await git(repoPath, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).then(
    () => true,
    () => false,
  );
  try {
    await git(repoPath, branchExists ? ['worktree', 'add', dir, branch] : ['worktree', 'add', '-b', branch, dir]);
  } catch (err) {
    throw new Error(gitErrorMessage(err));
  }
  return { path: dir, branch };
}

/**
 * Xoá thư mục worktree, giữ lại nhánh. Không dùng --force: git sẽ từ chối nếu trong đó
 * còn thay đổi chưa commit, để không mất việc đang làm dở.
 */
export async function removeWorktree(repoPath: string, worktreePath: string): Promise<void> {
  const { worktrees } = await getGitInfo(repoPath);
  if (!worktrees.some((w) => w.path === worktreePath)) {
    throw new Error('Thư mục này không phải worktree của repo');
  }
  try {
    await git(repoPath, ['worktree', 'remove', worktreePath]);
  } catch (err) {
    throw new Error(gitErrorMessage(err));
  }
}

export interface Branch {
  name: string;
  /** Nhánh trên remote (origin/x) mà máy chưa có bản local */
  remote: boolean;
  /** Đang được mở ở một worktree khác nên không chuyển sang được */
  worktree: string | null;
  /** Thời điểm commit cuối, giây */
  date: number;
}

/** Nhánh local và nhánh remote chưa có bản local, mới dùng gần đây xếp trước */
export async function listBranches(root: string): Promise<{ current: string | null; branches: Branch[] }> {
  const [refs, head] = await Promise.all([
    git(root, [
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(refname)%00%(committerdate:unix)%00%(worktreepath)%00%(symref)',
      'refs/heads',
      'refs/remotes',
    ]),
    git(root, ['symbolic-ref', '--short', '--quiet', 'HEAD']).catch(() => ''),
  ]);
  const current = head.trim() || null;
  const local = new Set<string>();
  const branches: Branch[] = [];
  const remotes: Branch[] = [];
  for (const line of refs.split('\n')) {
    if (!line) continue;
    const [ref, date, worktree, symref] = line.split('\0');
    // origin/HEAD chỉ là con trỏ tới nhánh mặc định
    if (symref) continue;
    if (ref.startsWith('refs/heads/')) {
      const name = ref.slice('refs/heads/'.length);
      local.add(name);
      const other = worktree && path.resolve(worktree) !== path.resolve(root) ? worktree : null;
      branches.push({ name, remote: false, worktree: other, date: Number(date) });
    } else {
      remotes.push({ name: ref.slice('refs/remotes/'.length), remote: true, worktree: null, date: Number(date) });
    }
  }
  // Remote đã có bản local cùng tên thì thôi không hiện
  for (const r of remotes) if (!local.has(r.name.slice(r.name.indexOf('/') + 1))) branches.push(r);
  return { current, branches };
}

/**
 * Chuyển nhánh bằng git switch. Không dùng --force/--discard-changes: thay đổi chưa commit
 * mà đụng nhau thì git từ chối, người dùng tự quyết (commit, stash…).
 */
export async function switchBranch(root: string, name: string, mode: 'local' | 'remote' | 'create'): Promise<void> {
  if (!name || name.startsWith('-')) throw new Error('Tên nhánh không hợp lệ');
  if (mode !== 'remote') {
    try {
      await git(root, ['check-ref-format', '--branch', name]);
    } catch {
      throw new Error(`Tên nhánh không hợp lệ: ${name}`);
    }
  }
  const args =
    mode === 'create' ? ['switch', '-c', name] : mode === 'remote' ? ['switch', '--track', name] : ['switch', name];
  try {
    await git(root, args);
  } catch (err) {
    throw new Error(gitErrorMessage(err));
  }
}

export type SyncAction = 'push' | 'pull' | 'fetch';

/** Push chờ lâu hơn: hook pre-push của repo có thể build, chạy test… */
export const PUSH_TIMEOUT = 10 * 60_000;

/**
 * Đồng bộ nhánh đang đứng với origin. Nhánh chưa có upstream thì push kèm -u origin <nhánh>.
 * Pull chỉ fast-forward để không tự tạo merge commit. Không bao giờ --force.
 */
export async function syncBranch(root: string, action: SyncAction): Promise<string> {
  const run = async (args: string[], timeout = 120_000) => {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd: root,
      timeout,
      maxBuffer: 16 * 1024 * 1024,
      // Không cho git/ssh hỏi mật khẩu: không có ai trả lời, lệnh sẽ treo tới hết giờ
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GCM_INTERACTIVE: 'never',
        GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes',
      },
    });
    return `${stdout}${stderr}`.trim();
  };
  try {
    if (action === 'fetch') return await run(['fetch', '--prune']);
    if (action === 'pull') return await run(['pull', '--ff-only']);
    const hasUpstream = await run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']).then(
      () => true,
      () => false,
    );
    if (hasUpstream) return await run(['push'], PUSH_TIMEOUT);
    const branch = (await run(['symbolic-ref', '--short', '--quiet', 'HEAD']).catch(() => '')).trim();
    if (!branch) throw new Error('Không đứng trên nhánh nào nên không đẩy được');
    return await run(['push', '-u', 'origin', branch], PUSH_TIMEOUT);
  } catch (err) {
    throw new Error(gitErrorMessage(err));
  }
}
