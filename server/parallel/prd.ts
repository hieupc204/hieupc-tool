import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { type DraftGroup, draftMarkdown, type TaskDraft, validateDrafts } from '../../shared/taskDraft.ts';
import { claudeRunner, extractJson } from './claudeRun.ts';
import { listTasksWithState, ParallelError } from './manager.ts';
import { TASKS_DIR } from './tasks.ts';

// Giao task từ PRD (AGT-05, mục 6.1): đọc tài liệu → claude -p tách task trả JSON → kiểm schema →
// đối chiếu docs/tasks và Agent. Chạy nền thành "job", giao diện hỏi lại tiến độ. Không ghi gì vào repo
// cho tới khi người dùng bấm Lưu / Giao (saveDrafts).

const execFileAsync = promisify(execFile);
const DOC_EXT = ['.md', '.markdown', '.txt', '.docx', '.pdf'];

export type StepState = 'todo' | 'run' | 'done' | 'err';
export interface JobStep {
  id: 'read' | 'fr' | 'split' | 'deps' | 'match';
  label: string;
  state: StepState;
  meta: string;
}

export interface SplitOptions {
  /** feature = theo chức năng, mỗi task ≤ 1–2 ngày · fr = mỗi FR một task */
  mode: 'feature' | 'fr';
  openQuestions: boolean;
  e2e: boolean;
}

export interface DraftMatch {
  /** exists = đã có file trong docs/tasks · running = đang có Agent làm · merged = đã gộp */
  state: 'exists' | 'running' | 'merged';
  taskId: string;
}

export interface SplitResult {
  groups: DraftGroup[];
  tasks: TaskDraft[];
  matches: Record<string, DraftMatch>;
}

interface Job {
  id: string;
  repo: string;
  steps: JobStep[];
  doc: { name: string; pages: number | null; size: number };
  result: SplitResult | null;
  error: string | null;
  startedAt: number;
  endedAt: number | null;
  abort: AbortController;
}

const jobs = new Map<string, Job>();

/** File tài liệu trong docs/ của repo (cho ô "chọn trong repo") */
export async function listDocs(repo: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string, depth: number) {
    let entries;
    try {
      entries = await readdir(path.join(repo, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const rel = path.join(dir, e.name);
      if (e.isDirectory() && depth < 3 && rel !== TASKS_DIR) await walk(rel, depth + 1);
      else if (e.isFile() && DOC_EXT.includes(path.extname(e.name).toLowerCase())) out.push(rel.split(path.sep).join('/'));
    }
  }
  await walk('docs', 0);
  return out.sort().slice(0, 300);
}

/** Đường dẫn tương đối phải nằm trong repo (kể cả sau khi theo symlink) */
async function insideRepo(repo: string, rel: string): Promise<string> {
  if (typeof rel !== 'string' || !rel || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) {
    throw new ParallelError(400, 'Đường dẫn tài liệu không hợp lệ');
  }
  const abs = path.join(repo, rel);
  let real: string;
  try {
    real = await realpath(abs);
  } catch {
    throw new ParallelError(404, `Không thấy ${rel}`);
  }
  const root = await realpath(repo);
  if (real !== root && !real.startsWith(`${root}${path.sep}`)) throw new ParallelError(403, 'Tài liệu nằm ngoài repo');
  return real;
}

const decode = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');

/** Chuyển tài liệu sang chữ. null = không đọc được ở đây, để Claude tự đọc file (PDF khi máy không có pdftotext) */
export async function extractText(file: string): Promise<{ text: string | null; pages: number | null }> {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.docx') {
    const { stdout } = await execFileAsync('unzip', ['-p', file, 'word/document.xml'], { timeout: 30_000, maxBuffer: 64 * 1024 * 1024 });
    const text = decode(
      stdout
        .replace(/<w:tab\/>/g, '\t')
        .replace(/<w:br[^>]*\/>/g, '\n')
        .replace(/<\/w:p>/g, '\n')
        .replace(/<\/w:tc>/g, ' | ')
        .replace(/<[^>]+>/g, ''),
    )
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    let pages: number | null = null;
    try {
      const app = (await execFileAsync('unzip', ['-p', file, 'docProps/app.xml'], { timeout: 10_000 })).stdout;
      pages = Number(/<Pages>(\d+)<\/Pages>/.exec(app)?.[1]) || null;
    } catch {
      // Không có thông tin số trang
    }
    return { text, pages };
  }
  if (ext === '.pdf') {
    try {
      const { stdout } = await execFileAsync('pdftotext', ['-layout', file, '-'], { timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
      return { text: stdout, pages: stdout.split('\f').length - (stdout.endsWith('\f') ? 1 : 0) || null };
    } catch {
      return { text: null, pages: null };
    }
  }
  return { text: await readFile(file, 'utf8'), pages: null };
}

const STEP_LABELS: [JobStep['id'], string][] = [
  ['read', 'Đọc tài liệu'],
  ['fr', 'Tìm chức năng'],
  ['split', 'Tách task'],
  ['deps', 'Phụ thuộc & câu hỏi mở'],
  ['match', 'Đối chiếu docs/tasks & Agent'],
];

/** Lời nhờ Claude tách task, kèm schema JSON */
export function splitPrompt(doc: { name: string; text: string | null; file: string }, o: SplitOptions, existing: { id: string; title: string }[], openQuestions: string): string {
  const parts = [
    'Bạn là tech lead. Đọc tài liệu yêu cầu sản phẩm (PRD) dưới đây và tách thành các task cho lập trình viên (mỗi task do một AI Agent làm trên một nhánh riêng).',
    o.mode === 'feature'
      ? 'Cách chia: theo chức năng, mỗi task làm xong trong 1–2 ngày; màn hình lớn thì tách thành nhiều task.'
      : 'Cách chia: mỗi nhóm chức năng (FR) đúng một task lớn.',
    'Mã task dạng <TIỀN TỐ>-<3 số> theo chủ đề (vd. URL-001, SEC-002). Task đã có trong repo thì giữ đúng mã cũ.',
    'Ghi phụ thuộc giữa task (dependsOn) khi task này cần task kia xong trước. Ước lượng cỡ: S (< nửa ngày), M (~1 ngày), L (2 ngày trở lên).',
    'Ghi file dự kiến sửa nếu đoán được từ cấu trúc repo (đường dẫn tương đối). Tiêu chí nghiệm thu là câu kiểm được.',
    o.openQuestions
      ? 'Chỗ PRD chưa rõ thì gắn openQuestion { id: "Q-01", text, assumption } với giả định tạm hợp lý để Agent vẫn làm được.'
      : 'Không cần gắn câu hỏi mở (openQuestion = null).',
    o.e2e ? 'Thêm cho mỗi nhóm chức năng một task test E2E riêng, phụ thuộc các task của nhóm.' : '',
    'Chỉ trả về MỘT khối JSON, không giải thích, theo đúng dạng:',
    '{"frs":[{"id":"FR01","title":"Quản lý URL"}],"tasks":[{"id":"URL-001","title":"…","fr":"FR01","size":"M","estimateDays":1,"source":"FR01 · 3.1.2 · tr.10","description":"…","acceptance":["…"],"files":["src/…"],"dependsOn":[],"openQuestion":null,"quote":"đoạn PRD gốc liên quan, ngắn"}]}',
    'Viết tiếng Việt. Ghi "frs" trước "tasks".',
  ];
  if (existing.length) parts.push(`Task đã có trong docs/tasks: ${existing.map((t) => `${t.id} (${t.title})`).join('; ')}`);
  if (openQuestions) parts.push(`Câu hỏi mở đã ghi trong repo:\n${openQuestions.slice(0, 20_000)}`);
  if (doc.text !== null) parts.push(`--- TÀI LIỆU: ${doc.name} ---\n${doc.text.slice(0, 400_000)}\n--- HẾT TÀI LIỆU ---`);
  else parts.push(`Tài liệu là file ${doc.file}: dùng công cụ Read để đọc toàn bộ file này trước.`);
  return parts.filter(Boolean).join('\n\n');
}

/** Đối chiếu task nháp với docs/tasks và Agent: theo mã, hoặc tên trùng */
export async function matchExisting(repo: string, tasks: TaskDraft[]): Promise<Record<string, DraftMatch>> {
  const list = await listTasksWithState(repo);
  const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9đ]+/g, ' ').trim();
  const out: Record<string, DraftMatch> = {};
  for (const t of tasks) {
    const hit = list.find((x) => x.id === t.id) ?? list.find((x) => norm(x.title) === norm(t.title));
    if (!hit) continue;
    const state = hit.phase === 'merged' ? 'merged' : hit.agentId ? 'running' : 'exists';
    out[t.id] = { state, taskId: hit.id };
  }
  return out;
}

async function readOpenQuestions(repo: string): Promise<string> {
  const docs = await listDocs(repo);
  const file = docs.find((d) => /open_questions/i.test(path.basename(d)) && /\.(md|markdown|txt)$/i.test(d));
  return file ? readFile(path.join(repo, file), 'utf8').catch(() => '') : '';
}

/** Bắt đầu tách task. source: file trong repo, hoặc file tải lên (base64) */
export async function startSplit(
  repo: string,
  source: { path?: string; upload?: { name: string; base64: string } },
  options: SplitOptions,
): Promise<string> {
  let file: string;
  let tmpDir: string | null = null;
  if (source.upload) {
    const name = path.basename(source.upload.name || 'prd.md').replace(/[^\w.\-() ]+/g, '_');
    if (!DOC_EXT.includes(path.extname(name).toLowerCase())) throw new ParallelError(400, 'Chỉ nhận .docx, .pdf, .md, .txt');
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'web-tool-prd-'));
    file = path.join(tmpDir, name);
    await writeFile(file, Buffer.from(source.upload.base64, 'base64'));
  } else {
    file = await insideRepo(repo, source.path ?? '');
    if (!DOC_EXT.includes(path.extname(file).toLowerCase())) throw new ParallelError(400, 'Chỉ nhận .docx, .pdf, .md, .txt');
  }
  const size = (await stat(file)).size;
  const job: Job = {
    id: randomUUID(),
    repo,
    steps: STEP_LABELS.map(([id, label]) => ({ id, label, state: 'todo', meta: '' })),
    doc: { name: path.basename(file), pages: null, size },
    result: null,
    error: null,
    startedAt: Date.now(),
    endedAt: null,
    abort: new AbortController(),
  };
  jobs.set(job.id, job);
  // Giữ tối đa 20 job gần nhất
  for (const id of [...jobs.keys()].slice(0, Math.max(0, jobs.size - 20))) jobs.delete(id);
  void runJob(job, file, options).finally(() => {
    if (tmpDir) void rm(tmpDir, { recursive: true, force: true });
  });
  return job.id;
}

const step = (job: Job, id: JobStep['id'], state: StepState, meta?: string) => {
  const s = job.steps.find((x) => x.id === id)!;
  s.state = state;
  if (meta !== undefined) s.meta = meta;
};

async function runJob(job: Job, file: string, options: SplitOptions): Promise<void> {
  try {
    step(job, 'read', 'run');
    const { text, pages } = await extractText(file);
    job.doc.pages = pages;
    const tables = text ? (text.match(/\|.*\|/g) ?? []).length : 0;
    step(job, 'read', 'done', text === null ? 'Claude tự đọc file' : [pages ? `${pages} trang` : text.length < 1000 ? `${text.length} ký tự` : `${Math.round(text.length / 1000)}k ký tự`, tables ? 'có bảng' : ''].filter(Boolean).join(' · '));
    const existing = (await listTasksWithState(job.repo)).map((t) => ({ id: t.id, title: t.title }));
    const oq = options.openQuestions ? await readOpenQuestions(job.repo) : '';
    step(job, 'fr', 'run');
    const prompt = splitPrompt({ name: job.doc.name, text, file }, options, existing, oq);
    const answer = await claudeRunner.run({
      cwd: job.repo,
      prompt,
      signal: job.abort.signal,
      onText: (t) => {
        // Tiến độ đoán theo phần JSON đã viết ra: hết "frs" là xong bước tìm chức năng…
        const frs = (t.match(/"id"\s*:\s*"FR/g) ?? []).length;
        if (t.includes('"tasks"')) {
          step(job, 'fr', 'done', `${frs} FR`);
          const n = (t.match(/"title"/g) ?? []).length - frs;
          step(job, 'split', 'run', `${Math.max(0, n)} task`);
        } else if (frs) step(job, 'fr', 'run', `${frs} FR`);
      },
    });
    step(job, 'fr', 'done');
    step(job, 'split', 'done');
    step(job, 'deps', 'run');
    const { groups, tasks } = validateDrafts(extractJson(answer), 'prd');
    const sizes = (['S', 'M', 'L'] as const).filter((s) => tasks.some((t) => t.size === s)).join('/');
    step(job, 'fr', 'done', `${groups.length} FR`);
    step(job, 'split', 'done', `${tasks.length} task · ${sizes}`);
    const questions = new Set(tasks.map((t) => t.openQuestion?.id).filter(Boolean)).size;
    const deps = tasks.filter((t) => t.dependsOn.length).length;
    step(job, 'deps', 'done', `${deps} có phụ thuộc · ${questions} câu hỏi`);
    step(job, 'match', 'run');
    const matches = await matchExisting(job.repo, tasks);
    const vals = Object.values(matches);
    step(
      job,
      'match',
      'done',
      `${vals.filter((m) => m.state === 'exists' || m.state === 'merged').length} đã có · ${vals.filter((m) => m.state === 'running').length} đang chạy`,
    );
    job.result = { groups, tasks, matches };
  } catch (err) {
    const running = job.steps.find((s) => s.state === 'run');
    if (running) step(job, running.id, 'err');
    job.error = err instanceof Error ? err.message : String(err);
  } finally {
    job.endedAt = Date.now();
  }
}

export function getJob(id: string) {
  const job = jobs.get(id);
  if (!job) throw new ParallelError(404, 'Không thấy lượt phân task này');
  const { abort: _a, ...view } = job;
  return view;
}

export function cancelJob(id: string): void {
  jobs.get(id)?.abort.abort();
}

/**
 * Lưu task nháp vào docs/tasks/<ID>.md. Task đã có file thì bỏ qua (không ghi đè).
 * Trả về mã đã ghi và mã bỏ qua.
 */
export async function saveDrafts(repo: string, drafts: TaskDraft[]): Promise<{ saved: string[]; skipped: string[] }> {
  const { tasks } = validateDrafts({ tasks: drafts }, 'manual');
  // Giữ lại các trường validateDrafts không biết (nguồn, Jira…)
  const byId = new Map(drafts.map((d) => [String(d.id).toUpperCase(), d]));
  await mkdir(path.join(repo, TASKS_DIR), { recursive: true });
  const saved: string[] = [];
  const skipped: string[] = [];
  for (const t of tasks) {
    const orig = byId.get(t.id);
    const full: TaskDraft = {
      ...t,
      source: orig?.source && typeof orig.source.ref === 'string' ? { kind: orig.source.kind, ref: orig.source.ref.slice(0, 200) } : t.source,
      jiraKey: typeof orig?.jiraKey === 'string' && /^[A-Z][A-Z0-9]+-\d+$/.test(orig.jiraKey) ? orig.jiraKey : null,
    };
    const file = path.join(repo, TASKS_DIR, `${t.id}.md`);
    try {
      await writeFile(file, draftMarkdown(full), { flag: 'wx' });
      saved.push(t.id);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') skipped.push(t.id);
      else throw err;
    }
  }
  return { saved, skipped };
}
