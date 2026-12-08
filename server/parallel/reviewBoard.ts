import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildFlow } from './flow.ts';
import { readHarness } from '../harness/config.ts';
import { fileDiff, isInside, listChanges, repoRoot } from '../review.ts';
import { getSessionCwd, isDirectory, onAgentChange, sessionTranscript, writeToSession } from '../terminal.ts';
import { claudeRunner, extractJson } from './claudeRun.ts';
import { agentForPty, approveAgent, checkAgent, feedbackAgent, getAgent, ParallelError, runCommands } from './manager.ts';
import type { AgentRecord } from './queue.ts';
import { allowPrompt } from './split.ts';
import { lastAssistantText } from './transcript.ts';

// Bảng Review diff (AGT-11, mục 10): diff của nhánh Agent so với nhánh gốc (hoặc thay đổi chưa commit của phiên chính),
// bình luận theo dòng gửi cho Claude (Nháp → Claude đang sửa → Đã sửa), kiểm tra, tóm tắt, Duyệt & commit.

const execFileAsync = promisify(execFile);

export type Target = { agent: string } | { session: string };

export interface ReviewComment {
  id: string;
  file: string;
  line: number;
  text: string;
  status: 'draft' | 'fixing' | 'fixed';
  /** Câu trả lời của Claude sau khi sửa */
  reply: string | null;
  at: number;
}

export type Checks = NonNullable<AgentRecord['checks']>;

interface Board {
  comments: ReviewComment[];
  /** Kiểm tra của phiên chính (Agent lưu ở bản ghi Agent) */
  checks: Checks | null;
  summary: { headline: string; bullets: string[]; diffHash: string; at: number } | null;
  /** Phiên terminal đang sửa theo bình luận */
  fixingIn: string | null;
}

let dataFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data/review.json');
export function setReviewDataFile(file: string): void {
  dataFile = file;
  boards = null;
}

let boards: Promise<Record<string, Board>> | null = null;
const load = () =>
  (boards ??= readFile(dataFile, 'utf8')
    .then((t) => JSON.parse(t) as Record<string, Board>)
    .catch(() => ({}) as Record<string, Board>));

let saving = Promise.resolve();
function save(): Promise<void> {
  saving = saving.then(async () => {
    const all = await load();
    await mkdir(path.dirname(dataFile), { recursive: true });
    const tmp = `${dataFile}.tmp`;
    await writeFile(tmp, JSON.stringify(all, null, 2));
    await rename(tmp, dataFile);
  });
  return saving;
}

async function boardOf(key: string): Promise<Board> {
  const all = await load();
  return (all[key] ??= { comments: [], checks: null, summary: null, fixingIn: null });
}

async function git(cwd: string, args: string[], timeout = 30_000): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd, timeout, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
  return stdout;
}

interface Resolved {
  key: string;
  root: string;
  branch: string;
  /** Mốc so sánh (sha), undefined = HEAD */
  base: string | undefined;
  baseLabel: string;
  agent: AgentRecord | null;
  /** pty nhận bình luận */
  sessionId: string | null;
}

/** Test thay để không cần phiên terminal thật */
export const reviewIO = {
  cwdOf: (sessionId: string) => getSessionCwd(sessionId),
  write: writeToSession,
  transcriptOf: sessionTranscript,
};

async function resolve(target: Target): Promise<Resolved> {
  let agent: AgentRecord | null = null;
  let sessionId: string | null = null;
  if ('agent' in target) agent = await getAgent(target.agent);
  else {
    sessionId = target.session;
    agent = await agentForPty(sessionId);
  }
  if (agent) {
    if (!agent.worktree || !(await isDirectory(agent.worktree))) throw new ParallelError(409, 'Agent không còn thư mục làm việc (đã gộp hoặc gỡ)');
    const root = agent.worktree;
    const base = (await git(root, ['merge-base', agent.baseBranch, 'HEAD']).catch(() => '')).trim() || undefined;
    return { key: `${agent.repo}\0${agent.branch}`, root, branch: agent.branch, base, baseLabel: agent.baseBranch, agent, sessionId: agent.ptyId };
  }
  const cwd = sessionId ? await reviewIO.cwdOf(sessionId) : null;
  const root = cwd ? await repoRoot(cwd) : null;
  if (!root) throw new ParallelError(404, 'Tab này không đứng trong repo git');
  const branch = (await git(root, ['symbolic-ref', '--short', '--quiet', 'HEAD']).catch(() => '')).trim() || 'HEAD';
  return { key: `${root}\0${branch}`, root, branch, base: undefined, baseLabel: 'chưa commit', agent: null, sessionId };
}

const checksOf = (r: Resolved, board: Board): Checks | null => (r.agent ? (r.agent.checks ?? null) : board.checks);

/** Test đang đỏ: lần kiểm tra gần nhất (Web Tool chạy, hoặc cổng test của quy trình) báo hỏng */
export function testRed(checks: Checks | null, gate: AgentRecord['gate'] | undefined): boolean {
  const fromChecks = checks ? checks.results.some((c) => c.name === 'Test' && !c.ok) : false;
  if (gate && (!checks || gate.at > checks.at)) return gate.result !== 'pass';
  return fromChecks;
}

const view = <T extends object>(r: Resolved, board: Board, extra: T) => {
  const checks = checksOf(r, board);
  return {
    root: r.root,
    branch: r.branch,
    baseLabel: r.baseLabel,
    agent: r.agent ? { id: r.agent.id, taskId: r.agent.taskId, title: r.agent.title, waitFor: r.agent.waitFor ?? null, phase: r.agent.phase } : null,
    canSend: Boolean(r.sessionId),
    comments: board.comments,
    checks,
    gate: r.agent?.gate ?? null,
    testRed: testRed(checks, r.agent?.gate),
    summary: board.summary,
    ...extra,
  };
};

export async function reviewState(target: Target) {
  const r = await resolve(target);
  const board = await boardOf(r.key);
  const changes = await listChanges(r.root, r.base);
  return view(r, board, { files: changes.files, total: changes.total });
}

export async function reviewFile(target: Target, file: string, oldPath: string | null, context?: number) {
  const r = await resolve(target);
  if (!isInside(r.root, file) || (oldPath && !isInside(r.root, oldPath))) throw new ParallelError(400, 'Sai đường dẫn file');
  return fileDiff(r.root, file, oldPath, context ?? 3, r.base);
}

export async function addComment(target: Target, file: string, line: number, text: string): Promise<ReviewComment> {
  const r = await resolve(target);
  if (!isInside(r.root, file)) throw new ParallelError(400, 'Sai đường dẫn file');
  const clean = text.trim().slice(0, 4000);
  if (!clean) throw new ParallelError(400, 'Bình luận trống');
  const board = await boardOf(r.key);
  const c: ReviewComment = { id: randomUUID().slice(0, 8), file, line, text: clean, status: 'draft', reply: null, at: Date.now() };
  board.comments.push(c);
  await save();
  return c;
}

export async function removeComment(target: Target, id: string): Promise<void> {
  const r = await resolve(target);
  const board = await boardOf(r.key);
  const c = board.comments.find((x) => x.id === id);
  if (!c) throw new ParallelError(404, 'Không thấy bình luận');
  if (c.status === 'fixing') throw new ParallelError(409, 'Claude đang sửa theo bình luận này');
  board.comments = board.comments.filter((x) => x.id !== id);
  await save();
}

/** Ghép các bình luận nháp thành một yêu cầu cho Claude */
export function commentsPrompt(comments: Pick<ReviewComment, 'file' | 'line' | 'text'>[]): string {
  return [
    `Review diff có ${comments.length} bình luận, sửa theo từng bình luận rồi chạy lại test liên quan:`,
    ...comments.map((c, i) => `${i + 1}) ${c.file}:${c.line}: ${c.text.replace(/\s+/g, ' ')}`),
    'Xong thì trả lời ngắn từng bình luận đã sửa thế nào.',
  ].join(' ');
}

/** Ánh xạ phiên đang sửa → khoá bảng, để biết lượt nào trả lời cho bình luận nào */
const fixing = new Map<string, string>();

export async function sendComments(target: Target): Promise<number> {
  const r = await resolve(target);
  const board = await boardOf(r.key);
  const drafts = board.comments.filter((c) => c.status === 'draft');
  if (!drafts.length) throw new ParallelError(400, 'Chưa có bình luận nháp');
  if (!r.sessionId) throw new ParallelError(409, 'Agent không còn chạy, chưa gửi được');
  const text = commentsPrompt(drafts);
  if (r.agent && r.agent.phase === 'live') {
    // Agent theo quy trình: quay về bước viết code, sửa xong đi lại cổng test
    await feedbackAgent(r.agent.id, text);
  } else {
    allowPrompt(r.sessionId, text);
    if (!reviewIO.write(r.sessionId, `\x1b[200~${text}\x1b[201~`)) throw new ParallelError(409, 'Phiên terminal đã đóng');
    setTimeout(() => reviewIO.write(r.sessionId!, '\r'), 120);
  }
  for (const c of drafts) c.status = 'fixing';
  board.fixingIn = r.sessionId;
  fixing.set(r.sessionId, r.key);
  await save();
  return drafts.length;
}

/** Lượt Claude trong phiên vừa xong: bình luận đang sửa thành Đã sửa, kèm câu trả lời; chạy lại kiểm tra */
export async function onFixTurnDone(sessionId: string): Promise<void> {
  const key = fixing.get(sessionId) ?? Object.entries(await load()).find(([, b]) => b.fixingIn === sessionId)?.[0];
  if (!key) return;
  fixing.delete(sessionId);
  const board = await boardOf(key);
  const reply = (await lastAssistantText(reviewIO.transcriptOf(sessionId)).catch(() => '')).slice(0, 2000);
  for (const c of board.comments) {
    if (c.status === 'fixing') {
      c.status = 'fixed';
      c.reply = reply || 'Claude đã xong lượt sửa.';
    }
  }
  board.fixingIn = null;
  await save();
  const agent = await agentForPty(sessionId);
  // Agent theo quy trình tự đi qua cổng test; còn lại thì Web Tool chạy lại kiểm tra
  if (agent && !agent.flow) await checkAgent(agent.id).catch(() => {});
  else if (!agent) await runChecks({ session: sessionId }).catch(() => {});
}

onAgentChange((sessionId, state, event) => {
  if (event.hook_event_name === 'Stop' && state?.status === 'done') void onFixTurnDone(sessionId).catch(() => {});
});

export async function runChecks(target: Target): Promise<Checks> {
  const r = await resolve(target);
  if (r.agent) return checkAgent(r.agent.id);
  const { harness } = await readHarness(r.root);
  const flow = buildFlow(harness, false);
  const run = await runCommands(r.root, [
    { name: 'Test', command: flow.commands.test },
    { name: 'Lint', command: flow.commands.lint },
  ]);
  const board = await boardOf(r.key);
  board.checks = { at: Date.now(), ok: run.ok, results: run.results };
  await save();
  return board.checks;
}

/** Toàn bộ diff (cắt ngắn) để Claude tóm tắt */
async function wholeDiff(r: Resolved): Promise<string> {
  const base = r.base ?? 'HEAD';
  const stat = await git(r.root, ['diff', '--stat', base]).catch(() => '');
  const body = await git(r.root, ['diff', '--no-color', '--no-ext-diff', base]).catch(() => '');
  const untracked = await git(r.root, ['ls-files', '--others', '--exclude-standard']).catch(() => '');
  return `${stat}\nFile mới chưa theo dõi:\n${untracked}\n${body}`.slice(0, 60_000);
}

export async function summarize(target: Target) {
  const r = await resolve(target);
  const board = await boardOf(r.key);
  const diff = await wholeDiff(r);
  const diffHash = createHash('sha1').update(diff).digest('hex');
  if (board.summary?.diffHash === diffHash) return board.summary;
  const prompt = [
    'Tóm tắt thay đổi code dưới đây cho người review, tiếng Việt, ngắn gọn.',
    'Chỉ trả JSON {"headline":"1 câu nói thay đổi làm gì","bullets":["tối đa 5 ý, mỗi ý 1 dòng"]}.',
    r.agent ? `Task: ${r.agent.taskId} ${r.agent.title}` : '',
    diff,
  ].join('\n\n');
  const raw = extractJson(await claudeRunner.run({ cwd: r.root, prompt, model: 'haiku', timeoutMs: 120_000 })) as { headline?: unknown; bullets?: unknown } | null;
  if (!raw || typeof raw.headline !== 'string') throw new ParallelError(502, 'Claude không trả tóm tắt');
  board.summary = {
    headline: raw.headline.slice(0, 400),
    bullets: Array.isArray(raw.bullets) ? raw.bullets.filter((b): b is string => typeof b === 'string').slice(0, 6).map((b) => b.slice(0, 300)) : [],
    diffHash,
    at: Date.now(),
  };
  await save();
  return board.summary;
}

/**
 * Duyệt & commit: commit mọi thay đổi còn dở (một commit), rồi cho Agent qua cổng review nếu đang chờ.
 * Khoá khi test đỏ. Commit hỏng thì bỏ git add để thư mục về như cũ.
 */
export async function approveReview(target: Target, message: string): Promise<{ committed: boolean; approved: boolean }> {
  const r = await resolve(target);
  const board = await boardOf(r.key);
  if (testRed(checksOf(r, board), r.agent?.gate)) throw new ParallelError(409, 'Test còn đỏ, chưa duyệt được');
  if (board.comments.some((c) => c.status === 'fixing')) throw new ParallelError(409, 'Claude còn đang sửa theo bình luận');
  const dirty = (await git(r.root, ['status', '--porcelain'])).trim();
  let committed = false;
  if (dirty) {
    const msg = message.trim() || (r.agent ? `${r.agent.taskId}: ${r.agent.title}` : '');
    if (!msg) throw new ParallelError(400, 'Cần nội dung commit');
    await git(r.root, ['add', '-A']);
    try {
      await git(r.root, ['commit', '-q', '-m', msg], 120_000);
      committed = true;
    } catch (err) {
      await git(r.root, ['reset', '-q']).catch(() => {});
      const e = err as { stderr?: string; message?: string };
      throw new ParallelError(500, `Commit không được: ${(e.stderr || e.message || '').trim().slice(0, 400)}`);
    }
  }
  let approved = false;
  if (r.agent?.waitFor === 'review') {
    await approveAgent(r.agent.id);
    approved = true;
  }
  if (!committed && !approved) throw new ParallelError(409, 'Không có gì để commit');
  // Bình luận đã xử lý xong thì dọn khỏi bảng
  board.comments = board.comments.filter((c) => c.status === 'draft');
  await save();
  return { committed, approved };
}
