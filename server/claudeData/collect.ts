import { execFile } from 'node:child_process';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { emptyCounts, type GitState, type PkgCounts, type ProjectDirInfo } from '../../shared/claudeData.ts';
import { historyOfRepo, normalizeRemote, pickProjectEntry } from './merge.ts';
import { claudeDir, claudeJsonFile, encodeProject, projectsDir, walkFiles } from './paths.ts';

// Gom mọi dữ liệu Claude Code CLI thuộc repo chính (CDS-01). Worktree `<repo>.worktrees/*` có thư mục phiên riêng nên không lẫn vào.

const execFileAsync = promisify(execFile);

export interface Entry {
  /** Đường dẫn trong gói */
  rel: string;
  abs: string;
  size: number;
}

export interface Inventory {
  root: string;
  /** Các thư mục phiên Claude CLI thuộc repo (gốc trước, rồi thư mục con) */
  projectDirs: ProjectDirInfo[];
  sessionIds: string[];
  entries: Entry[];
  /** Phần mang theo của projects[root] trong ~/.claude.json */
  claudeEntry: Record<string, unknown> | null;
  history: string[];
  counts: PkgCounts;
  bytes: number;
  /** mcpServers cấp người dùng, chỉ có khi xuất kèm cài đặt chung */
  globalMcp?: Record<string, unknown> | null;
}

/** Các file của repo người dùng được mang theo (đều là file riêng của máy, không vào git) */
export const REPO_FILES = ['CLAUDE.local.md', '.claude/settings.local.json'];

const CWD_RE = /"cwd":("(?:[^"\\]|\\.)*")/g;
const HEAD_BYTES = 256 * 1024;

/** Các giá trị cwd ở phần đầu một file .jsonl */
async function cwdsIn(file: string): Promise<string[]> {
  const fh = await open(file, 'r').catch(() => null);
  if (!fh) return [];
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0);
    const out: string[] = [];
    for (const m of buf.subarray(0, bytesRead).toString('utf8').matchAll(CWD_RE)) {
      try {
        out.push(JSON.parse(m[1]) as string);
      } catch {
        // Bị cắt ngang ở cuối đoạn đọc
      }
    }
    return out;
  } finally {
    await fh.close();
  }
}

/**
 * Thư mục chạy claude của một thư mục phiên: cwd trong phiên mà mã hoá ra đúng tên thư mục.
 * Tên thư mục mã hoá mất thông tin (/a/b-c và /a/b/c trùng tên) nên phải đọc cwd thật.
 */
async function launchPath(dir: string, name: string): Promise<string | null> {
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.jsonl')).slice(0, 20);
  for (const f of files) {
    const hit = (await cwdsIn(path.join(dir, f))).find((c) => encodeProject(c) === name);
    if (hit) return hit;
  }
  return null;
}

/**
 * Tự đối chiếu repo với các thư mục phiên trong ~/.claude/projects: thư mục của chính repo
 * và của các lần chạy claude trong thư mục con. Worktree `<repo>.worktrees/*`, repo tên gần giống thì không.
 */
export async function projectDirsOf(root: string): Promise<ProjectDirInfo[]> {
  const enc = encodeProject(root);
  const names = (await readdir(projectsDir(), { withFileTypes: true }).catch(() => []))
    .filter((d) => d.isDirectory() && (d.name === enc || d.name.startsWith(`${enc}-`)))
    .map((d) => d.name);
  const out: ProjectDirInfo[] = [];
  for (const name of names) {
    const dir = path.join(projectsDir(), name);
    const launched = await launchPath(dir, name);
    let sub: string;
    if (launched === root || (!launched && name === enc)) sub = '';
    else if (launched?.startsWith(`${root}/`)) sub = path.relative(root, launched);
    else continue;
    const sessions = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.jsonl')).length;
    out.push({ dir, name, path: sub ? path.join(root, sub) : root, sub, sessions });
  }
  return out.sort((a, b) => a.sub.localeCompare(b.sub));
}

/** Thư mục trong gói của một thư mục phiên: gốc repo là project/, thư mục con là subproject/<đường dẫn con đã mã hoá>/ */
export const pkgDirOf = (sub: string) => (sub ? `subproject/${encodeURIComponent(sub)}` : 'project');

export async function collect(root: string): Promise<Inventory> {
  const counts = emptyCounts();
  const entries: Entry[] = [];
  const projectDirs = await projectDirsOf(root);
  const sessionIds: string[] = [];

  for (const pd of projectDirs) {
    const prefix = pkgDirOf(pd.sub);
    for (const f of await walkFiles(pd.dir)) {
      entries.push({ rel: `${prefix}/${f.rel}`, abs: f.abs, size: f.size });
      if (!f.rel.includes('/') && f.rel.endsWith('.jsonl')) {
        sessionIds.push(f.rel.slice(0, -'.jsonl'.length));
        counts.sessions++;
      } else if (/(^|\/)subagents\/[^/]+\.jsonl$/.test(f.rel)) counts.subagents++;
      else if (f.rel.startsWith('memory/')) counts.memory++;
      else counts.other++;
    }
  }

  // Dữ liệu theo mã phiên nằm ngoài thư mục phiên
  const base = claudeDir();
  for (const id of sessionIds) {
    for (const [area, key] of [
      ['file-history', 'fileHistory'],
      ['tasks', 'tasks'],
    ] as const) {
      for (const f of await walkFiles(path.join(base, area, id))) {
        entries.push({ rel: `${area}/${id}/${f.rel}`, abs: f.abs, size: f.size });
        counts[key]++;
      }
    }
  }
  if (sessionIds.length) {
    const plans = await readdir(path.join(base, 'plans')).catch(() => [] as string[]);
    for (const name of plans) {
      if (!name.endsWith('.md') || !sessionIds.some((id) => name.includes(id))) continue;
      const abs = path.join(base, 'plans', name);
      const st = await stat(abs).catch(() => null);
      if (!st?.isFile()) continue;
      entries.push({ rel: `plans/${name}`, abs, size: st.size });
      counts.plans++;
    }
  }

  for (const rel of REPO_FILES) {
    const abs = path.join(root, rel);
    const st = await stat(abs).catch(() => null);
    if (!st?.isFile()) continue;
    entries.push({ rel: `repo/${rel}`, abs, size: st.size });
    counts.repoFiles++;
  }

  let claudeEntry: Record<string, unknown> | null = null;
  try {
    const json = JSON.parse(await readFile(claudeJsonFile(), 'utf8')) as { projects?: Record<string, unknown> };
    claudeEntry = pickProjectEntry(json.projects?.[root]);
  } catch {
    claudeEntry = null;
  }
  counts.settings = claudeEntry !== null;

  const history = historyOfRepo(await readFile(path.join(base, 'history.jsonl'), 'utf8').catch(() => ''), root);
  counts.history = history.length;

  const bytes = entries.reduce((n, e) => n + e.size, 0);
  return { root, projectDirs, sessionIds, entries, claudeEntry, history, counts, bytes };
}

/** Khoá nhận ra repo ở máy khác: link origin, không có thì tên thư mục */
export async function repoKeyOf(root: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['remote', 'get-url', 'origin'], { cwd: root, timeout: 5000 });
    const key = normalizeRemote(stdout);
    if (key) return key;
  } catch {
    // Không có origin / không phải repo git
  }
  return `dir:${path.basename(root).toLowerCase()}`;
}

// ---- Cài đặt chung của Claude (CDS-07): dùng cho mọi repo, mang theo khi người dùng chọn ----

/** Thư mục và file trong ~/.claude được mang theo ở phần cài đặt chung */
export const GLOBAL_DIRS = ['skills', 'agents', 'commands', 'output-styles'];
export const GLOBAL_FILES = ['CLAUDE.md', 'settings.json'];
const GLOBAL_SKIP_NAMES = new Set(['.git', 'node_modules', '.DS_Store']);
const GLOBAL_MAX_FILE = 10 * 1024 * 1024;

export interface GlobalInventory {
  entries: Entry[];
  /** mcpServers cấp người dùng trong ~/.claude.json */
  mcp: Record<string, unknown> | null;
  bytes: number;
}

export async function collectGlobal(): Promise<GlobalInventory> {
  const base = claudeDir();
  const entries: Entry[] = [];
  for (const name of GLOBAL_FILES) {
    const abs = path.join(base, name);
    const st = await stat(abs).catch(() => null);
    if (st?.isFile()) entries.push({ rel: `global/${name}`, abs, size: st.size });
  }
  for (const dir of GLOBAL_DIRS) {
    for (const f of await walkFiles(path.join(base, dir))) {
      if (f.rel.split('/').some((seg) => GLOBAL_SKIP_NAMES.has(seg)) || f.size > GLOBAL_MAX_FILE) continue;
      entries.push({ rel: `global/${dir}/${f.rel}`, abs: f.abs, size: f.size });
    }
  }
  let mcp: Record<string, unknown> | null = null;
  try {
    const json = JSON.parse(await readFile(claudeJsonFile(), 'utf8')) as { mcpServers?: unknown };
    if (json.mcpServers && typeof json.mcpServers === 'object' && Object.keys(json.mcpServers).length) mcp = json.mcpServers as Record<string, unknown>;
  } catch {
    mcp = null;
  }
  return { entries, mcp, bytes: entries.reduce((n, e) => n + e.size, 0) };
}

// ---- Trạng thái git: code không nằm trong gói ----

const git = async (root: string, args: string[]) => (await execFileAsync('git', args, { cwd: root, timeout: 10_000, maxBuffer: 16 * 1024 * 1024 })).stdout;

/** Nhánh, số file chưa commit, số commit chưa push; không phải repo git thì null */
export async function gitState(root: string): Promise<GitState | null> {
  let branch: string | null;
  try {
    // branch --show-current chạy được cả khi repo chưa có commit; HEAD tách rời thì trả rỗng
    branch = (await git(root, ['branch', '--show-current'])).trim() || null;
  } catch {
    return null;
  }
  const status = await git(root, ['status', '--porcelain']).catch(() => '');
  const dirty = status.split('\n').filter((l) => l.trim()).length;
  let upstream: string | null = null;
  let ahead: number | null = null;
  try {
    upstream = (await git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])).trim() || null;
    if (upstream) ahead = Number((await git(root, ['rev-list', '--count', '@{u}..HEAD'])).trim()) || 0;
  } catch {
    upstream = null;
  }
  return { branch, dirty, upstream, ahead };
}
