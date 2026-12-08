import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { AgentState, HookEvent } from '../agentState.ts';
import { addWorktree, gitErrorMessage } from '../git.ts';
import { agentSettingsPath, readHarness } from '../harness/config.ts';
import {
  isSessionAlive,
  killSessionById,
  onAgentChange,
  sessionAgent,
  sessionTail,
  sessionTranscript,
  spawnDetachedSession,
  writeToSession,
} from '../terminal.ts';
import { type ModelChoice, type ModelId, modelInfo, resolveModel } from '../../shared/models.ts';
import {
  afterTask,
  APPROVE_PLAN,
  buildFlow,
  conflictPrompt,
  feedbackPrompt,
  type Flow,
  gateOf,
  hasStep,
  instructions,
  STAGE_NOTE,
  testFailPrompt,
} from './flow.ts';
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
import { transcriptTokens } from './transcript.ts';

// Quản lý Agent chạy song song (AGT-01) và đưa Agent qua các bước quy trình (AGT-07).
// Mỗi Agent là một phiên `claude` thật trong pty riêng, chạy trong git worktree + nhánh riêng.
// Bản ghi lưu ở data/parallel.json để tải lại trang (hay khởi động lại server) vẫn còn;
// pty thì mất khi server tắt, Agent chuyển sang "đã dừng".

const execFileAsync = promisify(execFile);

export class ParallelError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Loại lỗi khi gộp, để quy trình biết nhờ Agent sửa gì */
    public kind: 'conflict' | 'test' | 'other' = 'other',
  ) {
    super(message);
  }
}

/** Phần chạm vào pty, test thay bằng bản giả để không chạy claude thật */
export const runtime = {
  spawn: spawnDetachedSession,
  alive: isSessionAlive,
  kill: killSessionById,
  write: writeToSession,
  agentOf: sessionAgent,
  transcriptOf: sessionTranscript,
};

/** Đồng bộ ngược ra ngoài (Jira…): gắn từ module khác để tránh vòng import */
export const syncHooks: { onEvent: ((rec: AgentRecord, event: 'start' | 'review' | 'merged') => void) | null } = { onEvent: null };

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

let saving: Promise<void> = Promise.resolve();
function save(): Promise<void> {
  // Ghi lần lượt: hai lần ghi chồng nhau sẽ tranh file .tmp
  saving = saving.catch(() => {}).then(async () => {
    await mkdir(path.dirname(dataFile), { recursive: true });
    const tmp = `${dataFile}.tmp`;
    await writeFile(tmp, `${JSON.stringify(records, null, 2)}\n`);
    await rename(tmp, dataFile);
  });
  return saving;
}

function patch(id: string, change: Partial<AgentRecord>): AgentRecord {
  const index = records.findIndex((r) => r.id === id);
  if (index < 0) throw new ParallelError(404, 'Không thấy Agent này');
  records[index] = { ...records[index], ...change };
  return records[index];
}

const byId = (id: string) => records.find((r) => r.id === id);
const byPty = (ptyId: string) => records.find((r) => r.phase === 'live' && r.ptyId === ptyId);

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

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Số Agent chạy cùng lúc theo quy trình của repo */
export async function maxAgentsFor(repo: string): Promise<number> {
  try {
    return (await readHarness(repo)).harness.limits.maxAgents;
  } catch {
    return DEFAULT_MAX_AGENTS;
  }
}

async function currentBranch(repo: string): Promise<string> {
  const branch = (await git(repo, ['symbolic-ref', '--short', '--quiet', 'HEAD']).catch(() => '')).trim();
  if (!branch) throw new ParallelError(409, 'Repo đang không đứng trên nhánh nào (detached HEAD), chưa giao task được');
  return branch;
}

/** Chạy lệnh kiểm tra (test, lint) trong thư mục, gom output */
export async function runCommands(
  cwd: string,
  commands: { name: string; command: string }[],
  timeout = 15 * 60_000,
): Promise<{ ok: boolean; results: { name: string; command: string; ok: boolean; output: string }[] }> {
  const results = [];
  for (const c of commands.filter((x) => x.command)) {
    try {
      const { stdout, stderr } = await execFileAsync('sh', ['-c', c.command], { cwd, timeout, maxBuffer: 32 * 1024 * 1024 });
      results.push({ ...c, ok: true, output: `${stdout}${stderr}`.slice(-8000) });
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      results.push({ ...c, ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}${e.stdout || e.stderr ? '' : (e.message ?? '')}`.slice(-8000) });
    }
  }
  return { ok: results.every((r) => r.ok), results };
}

const checkList = (flow: Flow) => [
  { name: 'Test', command: flow.commands.test },
  { name: 'Lint', command: flow.commands.lint },
];

// ---- Giao task ----

export interface GiveItem {
  taskId: string;
  model: ModelChoice;
  jiraKey?: string | null;
}

/** Giao task cho Agent: vào hàng chờ, rồi chạy ngay những task đủ điều kiện */
export async function giveTasks(repo: string, items: GiveItem[]): Promise<AgentRecord[]> {
  await load();
  const tasks = await listTasks(repo);
  const baseBranch = await currentBranch(repo);
  const { harness, saved } = await readHarness(repo);
  const flow = buildFlow(harness, saved);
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
      model: resolveModel(item.model === 'auto' && harness.defaultModel !== 'auto' ? harness.defaultModel : item.model, task.size),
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
      flow,
      stage: null,
      waitFor: null,
      halt: null,
      fixes: 0,
      conflictTries: 0,
      gate: null,
      activeMs: 0,
      tokenParts: {},
      checks: null,
      jiraKey: item.jiraKey ?? task.jiraKey ?? null,
    };
    records.push(rec);
    created.push(rec);
  }
  await save();
  await schedule(repo);
  return created.map((c) => byId(c.id)!);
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
      syncHooks.onEvent?.(byId(rec.id)!, 'start');
    } catch (err) {
      patch(rec.id, { phase: 'error', ptyId: null, endedAt: Date.now(), note: errorText(err) });
    }
  }
  if (runnable.length > 0) await save();
}

/** Lệnh khởi động claude cho Agent: model, settings quy trình, lời dặn, lời giao task */
async function launchCommand(rec: AgentRecord, worktree: string, resume: boolean): Promise<string> {
  const model = `--model ${modelInfo(rec.model).cli}`;
  const settings = await agentSettingsPath(rec.repo);
  const extra = [
    settings ? `--settings ${shellQuote(settings)}` : '',
    rec.flow ? `--append-system-prompt ${shellQuote(instructions(rec.flow, rec.baseBranch))}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const fresh = `claude ${model} ${extra} ${shellQuote(await promptFor(worktree, rec.taskId))}`.replace(/\s+/g, ' ');
  // Chưa có hội thoại cũ trong worktree thì --continue thoát lỗi: giao lại task từ đầu
  return resume ? `claude --continue ${model} ${extra} || ${fresh}`.replace(/ {2,}/g, ' ') : fresh;
}

async function startAgent(id: string): Promise<void> {
  const rec = byId(id)!;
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
  const ptyId = runtime.spawn({ cwd: worktree, banner: bannerOf(rec, worktree), command: await launchCommand(rec, worktree, false) });
  patch(id, { worktree, ptyId, phase: 'live', note: null, endedAt: null, stage: rec.flow ? 'task' : null, stageSince: Date.now() });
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

// ---- Quy trình (AGT-07) ----

/** Gõ một câu vào claude của Agent (Enter tách riêng trong terminal.ts) */
function say(rec: AgentRecord, text: string): boolean {
  return Boolean(rec.ptyId) && runtime.write(rec.ptyId!, `${text.replace(/\r?\n/g, ' ')}\r`);
}

/** Trạng thái claude trước đó của từng pty, để biết lúc vừa xong lượt */
const lastStatus = new Map<string, AgentState['status'] | null>();

/** Trạng thái claude trong pty vừa đổi (terminal.ts báo; test gọi thẳng) */
export async function notifyAgentState(ptyId: string, state: AgentState | null, event: HookEvent): Promise<void> {
  await load();
  const rec = byPty(ptyId);
  if (!rec) return;
  const prev = lastStatus.get(ptyId) ?? null;
  lastStatus.set(ptyId, state?.status ?? null);
  await onClaude(rec, prev, state, event);
}
onAgentChange((ptyId, state, event) => void notifyAgentState(ptyId, state, event).catch(() => {}));

async function onClaude(rec: AgentRecord, prev: AgentState['status'] | null, state: AgentState | null, event: HookEvent): Promise<void> {
  if (!rec.flow || !state) return;
  // Claude đã chạy: qua bước nhận task
  if (rec.stage === 'task') {
    patch(rec.id, { stage: afterTask(rec.flow), stageSince: Date.now() });
    await save();
  }
  const turnDone = state.status === 'done' && prev !== 'done' && event.hook_event_name !== 'SessionEnd';
  if (turnDone) await onTurnDone(byId(rec.id)!);
}

/** Agent vừa xong một lượt: đi tiếp theo bước hiện tại */
async function onTurnDone(rec: AgentRecord): Promise<void> {
  const flow = rec.flow!;
  if (rec.waitFor || rec.halt) return;
  if (rec.stage === 'plan' && gateOf(flow, 'plan') === 'you') {
    patch(rec.id, { waitFor: 'plan' });
  } else if (rec.stage === 'code' || rec.stage === 'test' || rec.stage === 'plan') {
    if (!hasStep(flow, 'test')) {
      await advance(rec, 'test');
      return;
    }
    const fresh = rec.gate && rec.gate.at >= (rec.stageSince ?? 0) ? rec.gate : null;
    if (flow.hookGate) {
      // Hook Stop đã chạy test trước khi cho Agent dừng; kết quả có thể tới trước hoặc sau sự kiện này
      if (fresh?.result === 'pass') await advance(rec, 'test');
      else if (fresh?.result === 'final') haltTests(rec);
      else patch(rec.id, { stage: 'test' });
    } else {
      patch(rec.id, { stage: 'test' });
      await save();
      await selfTest(byId(rec.id)!);
      return;
    }
  } else if (rec.stage === 'merge' && (rec.conflictTries ?? 0) > 0) {
    // Agent vừa xử lý xung đột / test đỏ khi gộp: thử gộp lại
    await autoMerge(rec);
    return;
  }
  await save();
}

function haltTests(rec: AgentRecord): void {
  patch(rec.id, { halt: `Test vẫn đỏ sau ${rec.flow!.retries} lần Agent tự sửa`, stage: 'test' });
}

/** Repo chưa lưu quy trình (không có hook Stop): Web Tool tự chạy test sau lượt và nhờ Agent sửa */
async function selfTest(rec: AgentRecord): Promise<void> {
  const flow = rec.flow!;
  if (!flow.commands.test && !flow.commands.lint) {
    await advance(rec, 'test');
    return;
  }
  const { ok, results } = await runCommands(rec.worktree!, checkList(flow));
  const output = results.map((r) => `$ ${r.command}\n${r.output}`).join('\n');
  const cur = byId(rec.id);
  if (!cur || cur.phase !== 'live') return;
  if (ok) {
    patch(rec.id, { gate: { result: 'pass', attempt: 0, output, at: Date.now() } });
    await advance(byId(rec.id)!, 'test');
    return;
  }
  const attempt = (cur.fixes ?? 0) + 1;
  if (attempt > flow.retries) {
    patch(rec.id, { gate: { result: 'final', attempt, output, at: Date.now() }, fixes: 0 });
    haltTests(byId(rec.id)!);
  } else {
    patch(rec.id, { gate: { result: 'fail', attempt, output, at: Date.now() }, fixes: attempt, stage: 'code', stageSince: Date.now() });
    say(cur, testFailPrompt(attempt, flow.retries, output));
  }
  await save();
}

/** Hook Stop (script quy trình) báo kết quả test */
export async function onGateReport(ptyId: string, result: string, attempt: number, output: string): Promise<boolean> {
  await load();
  const rec = byPty(ptyId);
  if (!rec?.flow) return false;
  const r = result === 'pass' || result === 'final' ? result : 'fail';
  patch(rec.id, { gate: { result: r, attempt, output: output.slice(-8000), at: Date.now() } });
  if (r === 'fail') patch(rec.id, { stage: 'test' });
  if (r === 'final') haltTests(byId(rec.id)!);
  // Sự kiện xong lượt đã tới trước kết quả test
  if (r === 'pass' && rec.stage === 'test' && runtime.agentOf(ptyId)?.status === 'done') await advance(byId(rec.id)!, 'test');
  await save();
  return true;
}

/** Qua khỏi bước `from` (test hoặc xem lại): sang bước sau đang bật và xử lý cổng của nó */
async function advance(rec: AgentRecord, from: 'test' | 'review'): Promise<void> {
  const flow = rec.flow!;
  const after: ('review' | 'merge')[] = from === 'test' ? ['review', 'merge'] : ['merge'];
  let next = after.find((s) => hasStep(flow, s)) ?? null;
  patch(rec.id, { fixes: 0, stageSince: Date.now() });
  if (next === 'review' && gateOf(flow, 'review') === 'you') {
    patch(rec.id, { stage: 'review', waitFor: 'review' });
    syncHooks.onEvent?.(byId(rec.id)!, 'review');
    await save();
    return;
  }
  if (next === 'review') next = hasStep(flow, 'merge') ? 'merge' : null;
  if (next === 'merge') {
    const byHand = gateOf(flow, 'merge') === 'you';
    patch(rec.id, { stage: 'merge', waitFor: byHand ? 'merge' : null });
    await save();
    if (!byHand) await autoMerge(byId(rec.id)!);
    return;
  }
  patch(rec.id, { stage: 'done' });
  await save();
}

/** Bước gộp do máy làm: xung đột hay test lần cuối đỏ thì nhờ Agent xử lý một lần, không được thì chờ bạn */
async function autoMerge(rec: AgentRecord): Promise<void> {
  try {
    await mergeAgent(rec.id);
  } catch (err) {
    const cur = byId(rec.id);
    if (!cur || cur.phase !== 'live') return;
    const e = err as ParallelError;
    const tries = cur.conflictTries ?? 0;
    if ((e.kind === 'conflict' || e.kind === 'test') && tries < 1) {
      patch(rec.id, { conflictTries: tries + 1, stageSince: Date.now(), note: e.message });
      say(cur, e.kind === 'conflict' ? conflictPrompt(cur.baseBranch) : testFailPrompt(1, 1, e.message));
    } else {
      patch(rec.id, { waitFor: 'conflict', note: e.message });
    }
    await save();
  }
}

/** Bạn bấm duyệt ở cổng đang chờ */
export async function approveAgent(id: string): Promise<AgentRecord> {
  const rec = await find(id);
  if (rec.phase !== 'live' || !rec.waitFor) throw new ParallelError(409, 'Agent không chờ duyệt');
  const flow = rec.flow!;
  if (rec.waitFor === 'plan') {
    if (!say(rec, APPROVE_PLAN)) throw new ParallelError(409, 'Agent không còn chạy');
    patch(id, { waitFor: null, stage: 'code', stageSince: Date.now() });
  } else if (rec.waitFor === 'review') {
    patch(id, { waitFor: null });
    await advance(byId(id)!, 'review');
  } else {
    // Gộp do bạn duyệt, hoặc thử lại sau xung đột
    patch(id, { waitFor: null });
    await mergeAgent(id).catch(async (err) => {
      patch(id, { waitFor: rec.waitFor, note: errorText(err) });
      await save();
      throw err;
    });
  }
  await save();
  return byId(id)!;
}

/** Bạn nhờ sửa tiếp (bình luận kế hoạch / thay đổi): gửi cho Agent, quay về bước viết code */
export async function feedbackAgent(id: string, text: string): Promise<AgentRecord> {
  const rec = await find(id);
  if (rec.phase !== 'live') throw new ParallelError(409, 'Agent không còn chạy');
  if (!say(rec, feedbackPrompt(text))) throw new ParallelError(409, 'Agent không còn chạy');
  const stage = rec.waitFor === 'plan' ? 'plan' : rec.flow ? 'code' : rec.stage;
  patch(id, { waitFor: null, halt: null, stage, stageSince: Date.now(), fixes: 0, conflictTries: 0 });
  await save();
  return byId(id)!;
}

/** Đang chờ duyệt kế hoạch thì không cho Agent sửa file (hook PreToolUse của Web Tool hỏi đồng bộ) */
export function planGuard(ptyId: string, toolName: string | undefined): string | null {
  const rec = byPty(ptyId);
  if (!rec?.flow || rec.stage !== 'plan' || gateOf(rec.flow, 'plan') !== 'you') return null;
  if (!['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(toolName ?? '')) return null;
  return 'Web Tool: kế hoạch chưa được người dùng duyệt. Viết kế hoạch (file sẽ sửa, hướng làm, câu hỏi còn mở) rồi dừng chờ duyệt, chưa sửa file.';
}

// ---- Giới hạn thời gian / token (mục 8.4) ----

const TICK_MS = 10_000;
let lastTick = Date.now();
setInterval(() => void tickLimits().catch(() => {}), TICK_MS).unref();

async function tickLimits(): Promise<void> {
  await load();
  const now = Date.now();
  const delta = now - lastTick;
  lastTick = now;
  let changed = false;
  for (const rec of records.filter((r) => r.phase === 'live' && r.ptyId)) {
    const live = runtime.agentOf(rec.ptyId!);
    const status = viewStatus(rec, live);
    const parts = { ...(rec.tokenParts ?? {}) };
    const transcript = runtime.transcriptOf(rec.ptyId!);
    if (transcript) parts[transcript] = await transcriptTokens(transcript);
    const tokens = Object.values(parts).reduce((a, b) => a + b, 0);
    const activeMs = (rec.activeMs ?? 0) + (status === 'run' ? delta : 0);
    patch(rec.id, { tokenParts: parts, activeMs });
    changed = true;
    const flow = rec.flow;
    if (!flow) continue;
    const over =
      activeMs > flow.timeoutMin * 60_000
        ? `Quá thời gian tối đa (${flow.timeoutMin} phút)`
        : tokens > flow.maxTokensK * 1000
          ? `Quá số token tối đa (${flow.maxTokensK}k)`
          : null;
    if (over) {
      runtime.kill(rec.ptyId!);
      patch(rec.id, { phase: 'error', ptyId: null, endedAt: now, note: `${over}, Agent đã dừng` });
      void schedule(rec.repo);
    }
  }
  if (changed) await save();
}

// ---- Điều khiển một Agent ----

async function find(id: string): Promise<AgentRecord> {
  await load();
  const rec = byId(id);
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
  return byId(id)!;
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
    return byId(id)!;
  }
  const live = records.filter((r) => r.repo === rec.repo && r.phase === 'live').length;
  if (live >= (await maxAgentsFor(rec.repo))) throw new ParallelError(409, 'Đã đủ số Agent chạy cùng lúc, dừng bớt một Agent trước');
  const ptyId = runtime.spawn({ cwd: rec.worktree, banner: bannerOf(rec, rec.worktree), command: await launchCommand(rec, rec.worktree, true) });
  // Chạy lại: tính lại thời gian, bỏ lỗi cũ; bước quy trình giữ nguyên (đang chờ duyệt thì vẫn chờ)
  patch(id, {
    phase: 'live',
    ptyId,
    startedAt: rec.startedAt ?? Date.now(),
    endedAt: null,
    note: null,
    halt: null,
    activeMs: 0,
    stage: rec.flow ? (rec.stage === 'test' ? 'code' : (rec.stage ?? 'task')) : null,
    stageSince: Date.now(),
  });
  await save();
  return byId(id)!;
}

/** Gõ vào terminal của Agent (trả lời câu hỏi từ panel / bảng tổng quan) */
export async function sendToAgent(id: string, data: string): Promise<void> {
  const rec = await find(id);
  if (rec.phase !== 'live' || !rec.ptyId || !runtime.write(rec.ptyId, data)) {
    throw new ParallelError(409, 'Agent không còn chạy');
  }
}

/** Đổi model: lưu lại; Agent đang chạy thì gõ /model, áp dụng từ lượt tiếp theo */
export async function setAgentModel(id: string, model: ModelId): Promise<AgentRecord> {
  const rec = await find(id);
  if (rec.phase === 'merged') throw new ParallelError(409, 'Agent đã gộp');
  patch(id, { model });
  if (rec.phase === 'live' && rec.ptyId) runtime.write(rec.ptyId, `/model ${modelInfo(model).cli}\r`);
  await save();
  return byId(id)!;
}

/** Chạy test / lint trong worktree của Agent cho bảng Review diff */
export async function checkAgent(id: string): Promise<NonNullable<AgentRecord['checks']>> {
  const rec = await find(id);
  if (!rec.worktree || !(await exists(rec.worktree))) throw new ParallelError(409, 'Không còn worktree của Agent');
  const { harness } = await readHarness(rec.repo);
  const flow = rec.flow ?? buildFlow(harness, false);
  const run = await runCommands(rec.worktree, checkList(flow));
  const checks = { at: Date.now(), ok: run.ok, results: run.results };
  patch(id, { checks });
  await save();
  return checks;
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
    throw new ParallelError(409, `Worktree còn thay đổi chưa commit, chưa ${action} được. Nhờ Agent commit trước.`, 'conflict');
  }
  const extra = await untrackedFiles(rec);
  if (extra.length > 0) {
    throw new ParallelError(409, `Worktree còn file mới chưa commit (${extra.slice(0, 3).join(', ')}${extra.length > 3 ? '…' : ''}), chưa ${action} được.`, 'conflict');
  }
}

/**
 * Gộp nhánh Agent vào nhánh gốc: rebase lên nhánh gốc trong worktree → test lần cuối (nếu quy trình
 * có bước test) → fast-forward nhánh gốc → tắt pty, gỡ worktree (giữ nhánh). Xung đột thì huỷ rebase,
 * giữ nguyên mọi thứ, báo 409.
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
      throw new ParallelError(
        409,
        `Xung đột khi rebase lên ${rec.baseBranch}, đã huỷ rebase. Nhờ Agent tự xử lý xung đột rồi gộp lại. (${gitErrorMessage(err)})`,
        'conflict',
      );
    }
    if (rec.flow && hasStep(rec.flow, 'test') && (rec.flow.commands.test || rec.flow.commands.lint)) {
      const run = await runCommands(rec.worktree!, checkList(rec.flow));
      patch(id, { checks: { at: Date.now(), ok: run.ok, results: run.results } });
      if (!run.ok) {
        const out = run.results.filter((r) => !r.ok).map((r) => `$ ${r.command}\n${r.output}`).join('\n');
        throw new ParallelError(409, `Test lần cuối sau khi rebase còn đỏ, chưa gộp.\n${out.split('\n').slice(-20).join('\n')}`, 'test');
      }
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
    patch(id, {
      phase: 'merged',
      ptyId: null,
      worktree: null,
      endedAt: Date.now(),
      note: `Đã gộp vào ${rec.baseBranch}`,
      stage: rec.flow ? 'done' : null,
      waitFor: null,
    });
  });
  syncHooks.onEvent?.(byId(id)!, 'merged');
  await save();
  await schedule(rec.repo);
  return byId(id)!;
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

const WAIT_NOTE = {
  plan: 'Chờ bạn duyệt kế hoạch',
  review: 'Chờ bạn xem lại thay đổi',
  merge: 'Chờ bạn bấm Gộp',
  conflict: 'Gộp chưa được, chờ bạn xem',
} as const;

async function toView(rec: AgentRecord, now: number): Promise<AgentView> {
  // pty tự thoát (gõ exit, claude lỗi…) mà chưa ai bấm dừng
  if (rec.phase === 'live' && rec.ptyId && !runtime.alive(rec.ptyId)) {
    rec = patch(rec.id, { phase: 'stopped', ptyId: null, endedAt: now, note: 'Terminal của Agent đã đóng' });
    void save();
  }
  const live = rec.ptyId ? runtime.agentOf(rec.ptyId) : null;
  const tail = rec.ptyId ? sessionTail(rec.ptyId, 8) : [];
  const screenPrompt = rec.phase === 'live' && !live && isTrustPrompt(tail) ? 'trust' : null;
  const status = screenPrompt ? 'wait' : viewStatus(rec, live);
  const waitingFor = rec.phase === 'queued' ? blockersOf(rec, records) : [];
  const todos = live?.todos ?? [];
  const doneTodos = todos.filter((t) => t.status === 'completed').length;
  let stageNote = rec.note ?? '';
  if (rec.phase === 'queued') stageNote = waitingFor.length ? `chờ ${waitingFor.join(', ')}` : 'chờ chỗ trống';
  else if (screenPrompt === 'trust') stageNote = 'Claude Code hỏi có tin repo này không (lần đầu chạy ở repo này)';
  else if (rec.phase === 'live' && rec.halt) stageNote = rec.halt;
  else if (rec.phase === 'live' && rec.waitFor) stageNote = rec.waitFor === 'conflict' && rec.note ? rec.note : WAIT_NOTE[rec.waitFor];
  else if (status === 'wait') stageNote = live?.waitingFor ?? 'Chờ bạn trả lời';
  else if (rec.phase === 'live' && rec.stage === 'test' && rec.gate?.result === 'fail' && rec.gate.at >= (rec.stageSince ?? 0))
    stageNote = `Test còn đỏ, Agent tự sửa lần ${rec.gate.attempt}/${rec.flow?.retries ?? 0}`;
  else if (status === 'run' && live?.currentTool) stageNote = live.currentTool.summary || live.currentTool.name;
  else if (status === 'run' && !live) stageNote = 'Đang khởi động claude';
  else if (status === 'run' && rec.stage && rec.stage !== 'done') stageNote = STAGE_NOTE[rec.stage];
  else if (status === 'done') stageNote = rec.flow ? 'Đã qua hết các bước' : 'Xong lượt, chờ bạn xem lại';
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
    tokens: Object.values(rec.tokenParts ?? {}).reduce((a, b) => a + b, 0),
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

export async function getAgent(id: string): Promise<AgentRecord> {
  return find(id);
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

/** Agent đang dùng pty này (để Review diff / Xem trước biết tab đang xem thuộc Agent nào) */
export async function agentForPty(ptyId: string): Promise<AgentRecord | null> {
  await load();
  return byPty(ptyId) ?? null;
}
