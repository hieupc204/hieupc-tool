import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { addWorktree, gitErrorMessage } from '../git.ts';
import {
  isSessionAlive,
  killSessionById,
  sessionAgent,
  sessionTail,
  spawnDetachedSession,
  writeToSession,
} from '../terminal.ts';
import { type ModelChoice, modelInfo, resolveModel } from '../../shared/models.ts';
import {
  type AgentRecord,
  type AgentView,
  blockersOf,
  branchFor,
  DEFAULT_MAX_AGENTS,
  isTrustPrompt,
  pickRunnable,
  shellQuote,
  viewStatus,
} from './queue.ts';
import { listTasks, TASKS_DIR } from './tasks.ts';

// Quản lý Agent chạy song song (AGT-01): mỗi Agent là một phiên `claude` thật trong pty riêng,
// chạy trong git worktree + nhánh riêng. Bản ghi lưu ở data/parallel.json để tải lại trang
// (hay khởi động lại server) vẫn còn; pty thì mất khi server tắt, Agent chuyển sang "đã dừng".

const execFileAsync = promisify(execFile);

export class ParallelError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Phần chạm vào pty, test thay bằng bản giả để không chạy claude thật */
export const runtime = {
  spawn: spawnDetachedSession,
  alive: isSessionAlive,
  kill: killSessionById,
};

let dataFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data/parallel.json');
/** Test dùng file dữ liệu riêng */
export function setDataFile(file: string): void {
  dataFile = file;
  loaded = null;
}

let loaded: Promise<AgentRecord[]> | null = null;
let records: AgentRecord[] = [];

function load(): Promise<AgentRecord[]> {
  loaded ??= readFile(dataFile, 'utf8')
    .then((raw) => {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as AgentRecord[]) : [];
    })
    .catch(() => [] as AgentRecord[])
    .then((list) => {
      // pty không sống qua lần khởi động lại server
      records = list.map((r) =>
        r.phase === 'live' && (!r.ptyId || !runtime.alive(r.ptyId))
          ? { ...r, phase: 'stopped', ptyId: null, endedAt: r.endedAt ?? Date.now(), note: 'Server đã khởi động lại, phiên claude đã tắt' }
          : r,
      );
      return records;
    });
  return loaded;
}

async function save(): Promise<void> {
  await mkdir(path.dirname(dataFile), { recursive: true });
  const tmp = `${dataFile}.tmp`;
  await writeFile(tmp, `${JSON.stringify(records, null, 2)}\n`);
  await rename(tmp, dataFile);
}

function patch(id: string, change: Partial<AgentRecord>): AgentRecord {
  const index = records.findIndex((r) => r.id === id);
  if (index < 0) throw new ParallelError(404, 'Không thấy Agent này');
  records[index] = { ...records[index], ...change };
  return records[index];
}

// Thao tác git trên cùng một repo chạy lần lượt (worktree add / gộp đồng thời sẽ tranh khoá của git)
const locks = new Map<string, Promise<unknown>>();
function withRepoLock<T>(repo: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(repo) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(repo, next);
  return next;
}

async function git(cwd: string, args: string[], timeout = 60_000): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd, timeout, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

/** Số Agent chạy cùng lúc: .webtool/harness.json (limits.maxAgents) nếu repo có, không thì 4 */
export async function maxAgentsFor(repo: string): Promise<number> {
  try {
    const raw = JSON.parse(await readFile(path.join(repo, '.webtool', 'harness.json'), 'utf8'));
    const n = Number(raw?.limits?.maxAgents);
    if (Number.isInteger(n) && n >= 1 && n <= 16) return n;
  } catch {
    // Chưa có file quy trình thì dùng mặc định
  }
  return DEFAULT_MAX_AGENTS;
}

async function currentBranch(repo: string): Promise<string> {
  const branch = (await git(repo, ['symbolic-ref', '--short', '--quiet', 'HEAD']).catch(() => '')).trim();
  if (!branch) throw new ParallelError(409, 'Repo đang không đứng trên nhánh nào (detached HEAD), chưa giao task được');
  return branch;
}

// ---- Giao task ----

export interface GiveItem {
  taskId: string;
  model: ModelChoice;
}

/** Giao task cho Agent: vào hàng chờ, rồi chạy ngay những task đủ điều kiện */
export async function giveTasks(repo: string, items: GiveItem[]): Promise<AgentRecord[]> {
  await load();
  const tasks = await listTasks(repo);
  const baseBranch = await currentBranch(repo);
  const created: AgentRecord[] = [];
  for (const item of items) {
    const task = tasks.find((t) => t.id === item.taskId);
    if (!task) throw new ParallelError(404, `Không thấy docs/tasks/${item.taskId}.md`);
    const dup = records.find((r) => r.repo === repo && r.taskId === task.id && r.phase !== 'merged');
    if (dup) throw new ParallelError(409, `${task.id} đã được giao (${dup.phase === 'queued' ? 'đang trong hàng chờ' : 'Agent còn đó'})`);
    const now = Date.now();
    const rec: AgentRecord = {
      id: randomUUID(),
      repo,
      taskId: task.id,
      title: task.title,
      model: resolveModel(item.model, task.size),
      dependsOn: task.dependsOn,
      plannedFiles: task.files,
      baseBranch,
      branch: branchFor(task.id, task.title),
      worktree: null,
      phase: 'queued',
      ptyId: null,
      createdAt: now + created.length,
      startedAt: null,
      endedAt: null,
      note: null,
    };
    records.push(rec);
    created.push(rec);
  }
  await save();
  await schedule(repo);
  return created.map((c) => records.find((r) => r.id === c.id)!);
}

/** Chạy lại luật lấy từ hàng chờ của repo (sau khi giao, gộp, gỡ, dừng) */
export async function schedule(repo: string): Promise<void> {
  await load();
  const runnable = pickRunnable(records, repo, await maxAgentsFor(repo));
  for (const rec of runnable) {
    // Đánh dấu live trước để lượt schedule chạy chồng không lấy trùng
    patch(rec.id, { phase: 'live', startedAt: Date.now(), note: 'Đang tạo worktree' });
    try {
      await withRepoLock(repo, () => startAgent(rec.id));
    } catch (err) {
      patch(rec.id, { phase: 'error', ptyId: null, endedAt: Date.now(), note: errorText(err) });
    }
  }
  if (runnable.length > 0) await save();
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function startAgent(id: string): Promise<void> {
  const rec = records.find((r) => r.id === id)!;
  let worktree = rec.worktree;
  if (!worktree || !(await exists(worktree))) {
    try {
      worktree = (await addWorktree(rec.repo, rec.branch)).path;
    } catch (err) {
      throw new Error(`Không tạo được worktree: ${errorText(err)}`);
    }
  }
  // Task chưa commit ở repo gốc thì worktree không có: chép sang để Agent đọc được
  const taskFile = path.join(TASKS_DIR, `${rec.taskId}.md`);
  if (!(await exists(path.join(worktree, taskFile))) && (await exists(path.join(rec.repo, taskFile)))) {
    await mkdir(path.join(worktree, TASKS_DIR), { recursive: true });
    await copyFile(path.join(rec.repo, taskFile), path.join(worktree, taskFile));
  }
  const ptyId = runtime.spawn({
    cwd: worktree,
    banner: bannerOf(rec, worktree),
    command: `claude --model ${modelInfo(rec.model).cli} ${shellQuote(await promptFor(worktree, rec.taskId))}`,
  });
  patch(id, { worktree, ptyId, phase: 'live', note: null, endedAt: null });
}

const bannerOf = (rec: AgentRecord, worktree: string) =>
  `claude --model ${modelInfo(rec.model).label} · ${rec.taskId} · worktree ${worktree} · branch ${rec.branch}`;

/** Repo có lệnh /task thì dùng, không thì nhắc Agent đọc file task */
async function promptFor(worktree: string, taskId: string): Promise<string> {
  const hasTaskCommand =
    (await exists(path.join(worktree, '.claude', 'commands', 'task.md'))) ||
    (await exists(path.join(worktree, '.claude', 'skills', 'task', 'SKILL.md')));
  if (hasTaskCommand) return `/task ${taskId}`;
  return `Làm task trong ${TASKS_DIR}/${taskId}.md. Làm đúng tiêu chí nghiệm thu, chạy test, rồi commit trên nhánh hiện tại khi xong.`;
}

// ---- Điều khiển một Agent ----

async function find(id: string): Promise<AgentRecord> {
  await load();
  const rec = records.find((r) => r.id === id);
  if (!rec) throw new ParallelError(404, 'Không thấy Agent này');
  return rec;
}

/** Dừng: tắt pty, worktree và nhánh giữ nguyên */
export async function stopAgent(id: string): Promise<AgentRecord> {
  const rec = await find(id);
  if (rec.phase === 'queued') {
    patch(id, { phase: 'stopped', endedAt: Date.now(), note: 'Đã bỏ khỏi hàng chờ' });
  } else if (rec.phase === 'live') {
    if (rec.ptyId) runtime.kill(rec.ptyId);
    patch(id, { phase: 'stopped', ptyId: null, endedAt: Date.now(), note: 'Bạn đã dừng Agent' });
  } else {
    throw new ParallelError(409, 'Agent không chạy');
  }
  await save();
  await schedule(rec.repo);
  return records.find((r) => r.id === id)!;
}

/** Chạy lại Agent đã dừng / lỗi: mở pty mới trong worktree cũ, tiếp tục hội thoại cũ nếu có */
export async function resumeAgent(id: string): Promise<AgentRecord> {
  const rec = await find(id);
  if (rec.phase !== 'stopped' && rec.phase !== 'error') throw new ParallelError(409, 'Agent đang chạy hoặc đã gộp');
  if (!rec.worktree || !(await exists(rec.worktree))) {
    // Chưa từng tạo được worktree: đưa lại vào hàng chờ
    patch(id, { phase: 'queued', note: null, endedAt: null });
    await save();
    await schedule(rec.repo);
    return records.find((r) => r.id === id)!;
  }
  const live = records.filter((r) => r.repo === rec.repo && r.phase === 'live').length;
  if (live >= (await maxAgentsFor(rec.repo))) throw new ParallelError(409, 'Đã đủ số Agent chạy cùng lúc, dừng bớt một Agent trước');
  const ptyId = runtime.spawn({
    cwd: rec.worktree,
    banner: bannerOf(rec, rec.worktree),
    // Chưa có hội thoại cũ trong worktree thì --continue thoát lỗi: giao lại task từ đầu
    command: `claude --continue --model ${modelInfo(rec.model).cli} || claude --model ${modelInfo(rec.model).cli} ${shellQuote(await promptFor(rec.worktree, rec.taskId))}`,
  });
  patch(id, { phase: 'live', ptyId, startedAt: rec.startedAt ?? Date.now(), endedAt: null, note: null });
  await save();
  return records.find((r) => r.id === id)!;
}

/** Gõ vào terminal của Agent (trả lời câu hỏi từ panel / bảng tổng quan) */
export async function sendToAgent(id: string, data: string): Promise<void> {
  const rec = await find(id);
  if (rec.phase !== 'live' || !rec.ptyId || !writeToSession(rec.ptyId, data)) {
    throw new ParallelError(409, 'Agent không còn chạy');
  }
}

/** File chưa theo dõi trong worktree mà không bị .gitignore (việc Agent quên commit) */
async function untrackedFiles(rec: AgentRecord): Promise<string[]> {
  const out = await git(rec.worktree!, ['ls-files', '--others', '--exclude-standard']);
  const taskFile = `${TASKS_DIR}/${rec.taskId}.md`.split(path.sep).join('/');
  return out.split('\n').filter((f) => f && f !== taskFile);
}

async function trackedDirty(worktree: string): Promise<boolean> {
  return (await git(worktree, ['status', '--porcelain', '--untracked-files=no'])).trim().length > 0;
}

/** Gỡ worktree sau khi đã kiểm tra không còn việc dở; file bị .gitignore (node_modules, build) bỏ đi */
async function dropWorktree(rec: AgentRecord): Promise<void> {
  if (!rec.worktree || !(await exists(rec.worktree))) return;
  await git(rec.repo, ['worktree', 'remove', '--force', rec.worktree]);
}

async function ensureNothingPending(rec: AgentRecord, action: string): Promise<void> {
  if (!rec.worktree || !(await exists(rec.worktree))) return;
  if (await trackedDirty(rec.worktree)) {
    throw new ParallelError(409, `Worktree còn thay đổi chưa commit, chưa ${action} được. Nhờ Agent commit trước.`);
  }
  const extra = await untrackedFiles(rec);
  if (extra.length > 0) {
    throw new ParallelError(409, `Worktree còn file mới chưa commit (${extra.slice(0, 3).join(', ')}${extra.length > 3 ? '…' : ''}), chưa ${action} được.`);
  }
}

/**
 * Gộp nhánh Agent vào nhánh gốc: rebase lên nhánh gốc trong worktree → fast-forward nhánh gốc
 * → tắt pty, gỡ worktree (giữ nhánh). Xung đột thì huỷ rebase, giữ nguyên mọi thứ, báo 409.
 */
export async function mergeAgent(id: string): Promise<AgentRecord> {
  const rec = await find(id);
  if (rec.phase === 'queued' || rec.phase === 'merged') throw new ParallelError(409, 'Agent chưa chạy hoặc đã gộp');
  if (!rec.worktree || !(await exists(rec.worktree))) throw new ParallelError(409, 'Không còn worktree của Agent');
  await withRepoLock(rec.repo, async () => {
    await ensureNothingPending(rec, 'gộp');
    const ahead = Number((await git(rec.repo, ['rev-list', '--count', `${rec.baseBranch}..${rec.branch}`])).trim());
    if (!ahead) throw new ParallelError(409, `Nhánh ${rec.branch} chưa có commit nào để gộp`);
    try {
      await git(rec.worktree!, ['rebase', rec.baseBranch], 120_000);
    } catch (err) {
      await git(rec.worktree!, ['rebase', '--abort']).catch(() => {});
      throw new ParallelError(409, `Xung đột khi rebase lên ${rec.baseBranch}, đã huỷ rebase. Nhờ Agent tự xử lý xung đột rồi gộp lại. (${gitErrorMessage(err)})`);
    }
    const onBase = (await git(rec.repo, ['symbolic-ref', '--short', '--quiet', 'HEAD']).catch(() => '')).trim() === rec.baseBranch;
    try {
      // Nhánh gốc đang mở ở repo chính thì merge --ff-only; không thì đẩy ref bằng fetch (chỉ nhận fast-forward)
      if (onBase) await git(rec.repo, ['merge', '--ff-only', rec.branch]);
      else await git(rec.repo, ['fetch', '.', `${rec.branch}:${rec.baseBranch}`]);
    } catch (err) {
      throw new ParallelError(409, `Không gộp fast-forward được vào ${rec.baseBranch}: ${gitErrorMessage(err)}`);
    }
    if (rec.ptyId) runtime.kill(rec.ptyId);
    await dropWorktree(rec).catch(() => {});
    patch(id, { phase: 'merged', ptyId: null, worktree: null, endedAt: Date.now(), note: `Đã gộp vào ${rec.baseBranch}` });
  });
  await save();
  await schedule(rec.repo);
  return records.find((r) => r.id === id)!;
}

/** Gỡ Agent khỏi danh sách: chỉ khi không chạy; còn việc chưa commit thì từ chối. Nhánh giữ lại. */
export async function removeAgent(id: string): Promise<void> {
  const rec = await find(id);
  if (rec.phase === 'live') throw new ParallelError(409, 'Agent đang chạy, dừng trước rồi mới gỡ');
  await withRepoLock(rec.repo, async () => {
    await ensureNothingPending(rec, 'gỡ');
    await dropWorktree(rec);
  });
  records = records.filter((r) => r.id !== id);
  await save();
  await schedule(rec.repo);
}

// ---- Xem ----

const touchedCache = new Map<string, { at: number; files: string[] }>();
const TOUCHED_TTL = 3000;

/** File đổi trên nhánh Agent so với nhánh gốc + thay đổi chưa commit trong worktree */
async function filesTouched(rec: AgentRecord): Promise<string[]> {
  if (!rec.worktree || rec.phase === 'merged' || rec.phase === 'queued') return [];
  const hit = touchedCache.get(rec.id);
  if (hit && Date.now() - hit.at < TOUCHED_TTL) return hit.files;
  const files = new Set<string>();
  try {
    const committed = await git(rec.worktree, ['diff', '--name-only', `${rec.baseBranch}...HEAD`], 10_000);
    for (const f of committed.split('\n')) if (f) files.add(f);
    const status = await git(rec.worktree, ['status', '--porcelain', '--untracked-files=all'], 10_000);
    for (const line of status.split('\n')) {
      const name = line.slice(3).split(' -> ').pop();
      if (name) files.add(name);
    }
  } catch {
    // Worktree đã mất hoặc git lỗi: coi như chưa sửa gì
  }
  files.delete(`${TASKS_DIR}/${rec.taskId}.md`.split(path.sep).join('/'));
  const list = [...files].sort();
  touchedCache.set(rec.id, { at: Date.now(), files: list });
  return list;
}

async function toView(rec: AgentRecord, now: number): Promise<AgentView> {
  // pty tự thoát (gõ exit, claude lỗi…) mà chưa ai bấm dừng
  if (rec.phase === 'live' && rec.ptyId && !runtime.alive(rec.ptyId)) {
    rec = patch(rec.id, { phase: 'stopped', ptyId: null, endedAt: now, note: 'Terminal của Agent đã đóng' });
    void save();
  }
  const live = rec.ptyId ? sessionAgent(rec.ptyId) : null;
  const tail = rec.ptyId ? sessionTail(rec.ptyId, 8) : [];
  const screenPrompt = rec.phase === 'live' && !live && isTrustPrompt(tail) ? 'trust' : null;
  const status = screenPrompt ? 'wait' : viewStatus(rec, live);
  const waitingFor = rec.phase === 'queued' ? blockersOf(rec, records) : [];
  const todos = live?.todos ?? [];
  const doneTodos = todos.filter((t) => t.status === 'completed').length;
  let stageNote = rec.note ?? '';
  if (rec.phase === 'queued') stageNote = waitingFor.length ? `chờ ${waitingFor.join(', ')}` : 'chờ chỗ trống';
  else if (screenPrompt === 'trust') stageNote = 'Claude Code hỏi có tin repo này không (lần đầu chạy ở repo này)';
  else if (status === 'wait') stageNote = live?.waitingFor ?? 'Chờ bạn trả lời';
  else if (status === 'run' && live?.currentTool) stageNote = live.currentTool.summary || live.currentTool.name;
  else if (status === 'run' && !live) stageNote = 'Đang khởi động claude';
  else if (status === 'done') stageNote = 'Xong lượt, chờ bạn xem lại';
  return {
    ...rec,
    status,
    stageNote,
    step: todos.length ? Math.min(doneTodos + (status === 'run' ? 1 : 0), todos.length) : 0,
    totalSteps: todos.length,
    elapsedMs: rec.startedAt ? (rec.endedAt ?? now) - rec.startedAt : 0,
    filesTouched: await filesTouched(rec),
    tail,
    live,
    waitingFor,
    screenPrompt,
  };
}

/** Danh sách Agent của một repo (bỏ trống = mọi repo), Agent đã gộp xếp cuối */
export async function listAgents(repo?: string): Promise<AgentView[]> {
  await load();
  const now = Date.now();
  const mine = records.filter((r) => !repo || r.repo === repo);
  const views = await Promise.all(mine.map((r) => toView(r, now)));
  const rank = (v: AgentView) => (v.phase === 'merged' ? 2 : v.phase === 'queued' ? 1 : 0);
  return views.sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt);
}

export async function listTasksWithState(repo: string) {
  await load();
  const tasks = await listTasks(repo);
  return tasks.map((t) => {
    const rec = records.find((r) => r.repo === repo && r.taskId === t.id && r.phase !== 'merged');
    const merged = records.some((r) => r.repo === repo && r.taskId === t.id && r.phase === 'merged');
    return { ...t, agentId: rec?.id ?? null, phase: rec?.phase ?? (merged ? 'merged' : null) };
  });
}
