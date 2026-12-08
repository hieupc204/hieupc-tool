import { execFile } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { estimate, planAgents, quickSplit, type SplitItem, suggestAgents } from '../../shared/splitRequest.ts';
import type { TaskDraft } from '../../shared/taskDraft.ts';
import { readRepos } from '../repos.ts';
import { sendToSession, writeToSession } from '../terminal.ts';
import { claudeRunner, extractJson } from './claudeRun.ts';
import { agentForPty, giveTasks, maxAgentsFor, ParallelError } from './manager.ts';
import { saveDrafts } from './prd.ts';
import { TASKS_DIR } from './tasks.ts';

// Yêu cầu nhiều việc ở phiên chính (AGT-10, mục 7). Hook UserPromptSubmit gọi `intercept`: tách nhanh bằng luật,
// có ≥ 2 việc thì chặn prompt và hiện thẻ trong terminal; một lượt claude -p ngắn đoán file để gom việc trùng file.
// Hoá ra chỉ 1 việc / mọi việc chung file thì tự gửi lại prompt, chạy như bình thường.

const execFileAsync = promisify(execFile);

export interface SplitCard {
  sessionId: string;
  prompt: string;
  /** Repo đã lưu trong Web Tool chứa thư mục của phiên; null = không tạo Agent được */
  repo: string | null;
  items: SplitItem[];
  /** analyzing = Claude đang đoán file · ready = chờ bạn chọn · working = đang tạo Agent · done · error */
  status: 'analyzing' | 'ready' | 'working' | 'done' | 'error';
  n: number;
  maxAgents: number;
  plan: ReturnType<typeof planAgents>;
  estimate: ReturnType<typeof estimate>;
  /** Kết quả sau khi chọn 2, hoặc lỗi */
  message: string | null;
}

const cards = new Map<string, SplitCard>();
/** Prompt được phép đi qua một lần (bạn chọn chạy bình thường, Web Tool gửi lại) */
const allowOnce = new Map<string, string>();

/** Test thay để không gõ vào pty thật */
export const splitIO = {
  send: (sessionId: string, card: SplitCard | null) => sendToSession(sessionId, card ? { type: 'split', card } : { type: 'split', card: null }, 'split'),
  write: writeToSession,
};

/** Tìm repo đã lưu chứa thư mục (test thay) */
export const splitRepoLookup = { find: (cwd: string) => repoFor(cwd) };

/** Prompt Web Tool tự gửi (bình luận review…): không tách thành nhiều việc */
export function allowPrompt(sessionId: string, prompt: string): void {
  allowOnce.set(sessionId, norm(prompt));
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

async function repoFor(cwd: string): Promise<string | null> {
  const repos = await readRepos();
  // Repo sâu nhất chứa thư mục làm việc
  const hits = repos.filter((r) => cwd === r.path || cwd.startsWith(`${r.path}${path.sep}`)).sort((a, b) => b.path.length - a.path.length);
  return hits[0]?.path ?? null;
}

function refresh(card: SplitCard): SplitCard {
  card.n = Math.max(1, Math.min(card.n, card.plan.groups || card.items.length));
  card.plan = planAgents(card.items, card.n);
  card.estimate = estimate(card.plan, card.items.length);
  return card;
}

/**
 * Gọi từ hook UserPromptSubmit (phải trả lời ngay). Trả về lý do chặn nếu đã hiện thẻ, null = cho chạy bình thường.
 */
export async function intercept(sessionId: string, prompt: string, cwd: string): Promise<string | null> {
  if (allowOnce.get(sessionId) === norm(prompt)) {
    allowOnce.delete(sessionId);
    return null;
  }
  if (await agentForPty(sessionId)) return null; // Agent song song: không tách tiếp
  const parts = quickSplit(prompt);
  if (parts.length < 2) return null;
  const repo = cwd ? await splitRepoLookup.find(cwd) : null;
  const maxAgents = repo ? await maxAgentsFor(repo) : 4;
  const items = parts.map((title) => ({ title, files: [] }));
  const card = refresh({
    sessionId,
    prompt,
    repo,
    items,
    status: 'analyzing',
    n: suggestAgents(parts.length, maxAgents),
    maxAgents,
    plan: planAgents(items, parts.length),
    estimate: estimate(planAgents(items, parts.length), parts.length),
    message: null,
  });
  cards.set(sessionId, card);
  splitIO.send(sessionId, card);
  void analyze(card, cwd);
  return `Web Tool: yêu cầu này có ${parts.length} việc. Chọn cách chạy trong thẻ ngay dưới (phím 1 hoặc 2).`;
}

/** Danh sách file của repo cho Claude đoán (ngắn gọn) */
async function fileList(cwd: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['ls-files'], { cwd, timeout: 5000, maxBuffer: 8 * 1024 * 1024 });
    return stdout.split('\n').filter(Boolean).slice(0, 600).join('\n');
  } catch {
    const names = await readdir(cwd).catch(() => []);
    return names.slice(0, 100).join('\n');
  }
}

async function analyze(card: SplitCard, cwd: string): Promise<void> {
  try {
    const prompt = [
      'Tách yêu cầu của lập trình viên dưới đây thành các việc độc lập, mỗi việc kèm file dự kiến sửa (đường dẫn trong danh sách file).',
      'Giữ thứ tự như trong yêu cầu, tên việc ngắn tiếng Việt. Không chắc file nào thì để mảng rỗng.',
      'Chỉ trả về JSON dạng [{"title":"…","files":["src/…"]}], không giải thích.',
      `Yêu cầu: ${card.prompt}`,
      `Danh sách file của repo:\n${await fileList(cwd)}`,
    ].join('\n\n');
    const raw = extractJson(await claudeRunner.run({ cwd, prompt, model: 'haiku', timeoutMs: 90_000 }));
    if (!Array.isArray(raw)) throw new Error('Claude không trả danh sách việc');
    const items: SplitItem[] = raw
      .filter((x) => x && typeof x.title === 'string' && x.title.trim())
      .slice(0, 12)
      .map((x) => ({
        title: String(x.title).trim().slice(0, 200),
        files: Array.isArray(x.files) ? x.files.filter((f: unknown): f is string => typeof f === 'string').slice(0, 20) : [],
      }));
    if (cards.get(card.sessionId) !== card) return; // Bạn đã chọn trong lúc chờ
    if (items.length >= 2) card.items = items;
  } catch {
    // Đoán file hỏng: giữ việc tách bằng luật, chưa biết file
  }
  if (cards.get(card.sessionId) !== card || card.status !== 'analyzing') return;
  const groups = planAgents(card.items, card.items.length).groups;
  // Một việc, hoặc mọi việc chung file: chạy như bình thường, không hỏi
  if (card.items.length < 2 || groups < 2) {
    runNormal(card);
    return;
  }
  card.n = suggestAgents(groups, card.maxAgents);
  card.status = 'ready';
  splitIO.send(card.sessionId, refresh(card));
}

function close(card: SplitCard): void {
  cards.delete(card.sessionId);
  splitIO.send(card.sessionId, null);
}

/**
 * Lựa chọn 1: hook chặn thì Claude Code trả nguyên prompt về ô nhập, chỉ cần Enter lại; lần này cho đi qua.
 * (Bạn sửa ô nhập trước khi chọn thì prompt khác đi và được xét lại như yêu cầu mới.)
 */
function runNormal(card: SplitCard): void {
  close(card);
  allowOnce.set(card.sessionId, norm(card.prompt));
  splitIO.write(card.sessionId, '\r');
}

/** Lựa chọn 2: việc đã giao cho Agent, xoá prompt Claude Code trả về ô nhập (Ctrl+U, prompt một dòng) */
function clearInput(card: SplitCard): void {
  if (!card.prompt.includes('\n')) splitIO.write(card.sessionId, '\x15');
}

/** Mã REQ-xx tiếp theo trong docs/tasks */
async function nextReq(repo: string, count: number): Promise<string[]> {
  const names = await readdir(path.join(repo, TASKS_DIR)).catch(() => [] as string[]);
  let max = 0;
  for (const n of names) {
    const m = /^REQ-(\d+)\.md$/i.exec(n);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return Array.from({ length: count }, (_, i) => `REQ-${String(max + i + 1).padStart(2, '0')}`);
}

/** Lựa chọn 2: mỗi Agent một task REQ-xx trong docs/tasks, giao vào hàng chờ */
async function runParallel(card: SplitCard): Promise<void> {
  if (!card.repo) throw new ParallelError(409, 'Thư mục này chưa thuộc repo đã lưu trong Web Tool, chưa tạo Agent được');
  const ids = await nextReq(card.repo, card.plan.agents.length);
  const drafts: TaskDraft[] = card.plan.agents.map((itemIdx, i) => {
    const items = itemIdx.map((k) => card.items[k]);
    return {
      id: ids[i],
      title: items.map((x) => x.title).join('; ').slice(0, 180),
      group: '',
      source: { kind: 'prompt', ref: 'yêu cầu ở terminal' },
      size: items.length >= 3 ? 'L' : items.length === 2 ? 'M' : 'S',
      description: `Tách từ yêu cầu ở phiên chính:\n> ${card.prompt.replace(/\n/g, '\n> ')}\n\nPhần việc của Agent này:\n${items.map((x) => `- ${x.title}`).join('\n')}`,
      acceptance: items.map((x) => x.title),
      files: [...new Set(items.flatMap((x) => x.files))],
      dependsOn: [],
      openQuestion: null,
      quote: '',
      estimateDays: null,
    };
  });
  await saveDrafts(card.repo, drafts);
  const given = await giveTasks(
    card.repo,
    ids.map((taskId) => ({ taskId, model: 'auto' })),
  );
  const now = given.filter((g) => g.phase === 'live').length;
  card.status = 'done';
  card.message = `Đã tạo ${ids.join(', ')} · ${now} chạy ngay${given.length - now ? `, ${given.length - now} chờ chỗ trống` : ''}. Agent hiện ở panel phải.`;
}

export async function chooseSplit(sessionId: string, choice: 1 | 2, n?: number): Promise<SplitCard | null> {
  const card = cards.get(sessionId);
  if (!card) throw new ParallelError(404, 'Thẻ chọn cách chạy đã đóng');
  if (card.status === 'working') throw new ParallelError(409, 'Đang tạo Agent');
  if (choice === 1) {
    runNormal(card);
    return null;
  }
  if (typeof n === 'number') {
    card.n = n;
    refresh(card);
  }
  card.status = 'working';
  splitIO.send(sessionId, card);
  try {
    await runParallel(card);
    clearInput(card);
  } catch (err) {
    card.status = 'error';
    card.message = err instanceof Error ? err.message : String(err);
  }
  splitIO.send(sessionId, card);
  return card;
}

/** Đổi số Agent bằng −/+ (chưa chọn) */
export function setSplitAgents(sessionId: string, n: number): SplitCard {
  const card = cards.get(sessionId);
  if (!card) throw new ParallelError(404, 'Thẻ chọn cách chạy đã đóng');
  card.n = n;
  splitIO.send(sessionId, refresh(card));
  return card;
}

export function dismissSplit(sessionId: string): void {
  const card = cards.get(sessionId);
  if (card) close(card);
}
