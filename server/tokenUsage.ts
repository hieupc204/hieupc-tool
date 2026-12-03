import { execFile } from 'node:child_process';
import { mkdir, open, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Router } from 'express';
import { estimateCost } from '../shared/pricing.ts';
import { loadPrices } from './pricing.ts';
import { readRepos } from './repos.ts';

// Thống kê token: Claude Code ghi mỗi phiên vào ~/.claude/projects/<thư-mục>/<phiên>.jsonl, mỗi câu trả lời
// có usage (token vào/ra/cache), giờ, thư mục, model. Claude Code tự xoá các file này sau 30 ngày, nên
// web-tool đọc dần phần mới ghi thêm và giữ lại bản gọn của từng câu trả lời trong data/token-usage/.

const execFileAsync = promisify(execFile);
const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/token-usage');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const SCAN_INTERVAL_MS = 60_000;

/** Một câu trả lời của Claude (đã gộp trùng) */
interface UsageRecord {
  /** Giờ (ms) */
  t: number;
  /** Thư mục gốc của repo (worktree tính vào repo chính) */
  repo: string;
  /** Model; thêm " fast" khi chạy fast mode */
  model: string;
  session: string;
  in: number;
  out: number;
  /** Ghi cache 5 phút / 1 giờ, đọc cache */
  cw5: number;
  cw1: number;
  cr: number;
}

const projectsDir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');

/** key (message.id:requestId) → bản ghi */
const records = new Map<string, UsageRecord>();
/** Đã đọc tới đâu trong từng file transcript */
let offsets: Record<string, number> = {};
let scannedAt = 0;
let loaded: Promise<void> | null = null;
let scanning: Promise<void> | null = null;
const dirtyMonths = new Set<string>();

const monthOf = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const dayOf = (t: number) => {
  const d = new Date(t);
  return `${monthOf(t)}-${String(d.getDate()).padStart(2, '0')}`;
};
const monthFile = (month: string) => path.join(DATA_DIR, `${month}.jsonl`);

async function loadStore(): Promise<void> {
  try {
    offsets = JSON.parse(await readFile(STATE_FILE, 'utf8')).offsets ?? {};
  } catch {
    offsets = {};
  }
  let files: string[] = [];
  try {
    files = (await readdir(DATA_DIR)).filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f));
  } catch {
    return;
  }
  for (const file of files) {
    const text = await readFile(path.join(DATA_DIR, file), 'utf8');
    for (const line of text.split('\n')) {
      if (!line) continue;
      try {
        const { k, ...rec } = JSON.parse(line) as UsageRecord & { k: string };
        records.set(k, rec);
      } catch {
        // Dòng hỏng: bỏ qua
      }
    }
  }
}

async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp`;
  await writeFile(tmp, text);
  await rename(tmp, file);
}

async function saveStore(): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  for (const month of dirtyMonths) {
    const lines: string[] = [];
    for (const [k, rec] of records) if (monthOf(rec.t) === month) lines.push(JSON.stringify({ k, ...rec }));
    await writeAtomic(monthFile(month), lines.length ? `${lines.join('\n')}\n` : '');
  }
  dirtyMonths.clear();
  await writeAtomic(STATE_FILE, `${JSON.stringify({ offsets })}\n`);
}

// ---- Thư mục → repo ----

const repoCache = new Map<string, Promise<string>>();

/** Thư mục Claude chạy → thư mục gốc của repo; worktree (của web-tool hay của Claude) tính vào repo chính */
export function repoOf(cwd: string): Promise<string> {
  let cached = repoCache.get(cwd);
  if (!cached) {
    cached = resolveRepo(cwd);
    repoCache.set(cwd, cached);
  }
  return cached;
}

async function resolveRepo(cwd: string): Promise<string> {
  // Worktree của web-tool: <repo>.worktrees/<nhánh>; của Claude Code: <repo>/.claude/worktrees/<tên>
  const base =
    /^(.*)\.worktrees\/[^/]+/.exec(cwd)?.[1] ?? /^(.*?)\/\.claude\/worktrees\//.exec(cwd)?.[1] ?? cwd;
  const git = async (args: string[]) => (await execFileAsync('git', args, { cwd: base, timeout: 5000 })).stdout.trim();
  try {
    const common = await git(['rev-parse', '--path-format=absolute', '--git-common-dir']);
    if (path.basename(common) === '.git') return path.dirname(common);
    return await git(['rev-parse', '--show-toplevel']);
  } catch {
    // Không phải git, hoặc thư mục đã bị xoá: tính theo chính thư mục đó
    return base;
  }
}

// ---- Đọc transcript ----

async function listTranscripts(dir: string, depth = 0): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.endsWith('.jsonl')) out.push(full);
    // Transcript của subagent nằm trong thư mục con của phiên
    else if (entry.isDirectory() && depth < 3) out.push(...(await listTranscripts(full, depth + 1)));
  }
  return out;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

async function ingestLine(line: string): Promise<void> {
  if (!line.includes('"usage"')) return;
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(line);
  } catch {
    return;
  }
  const msg = d.message as Record<string, unknown> | undefined;
  const usage = msg?.usage as Record<string, unknown> | undefined;
  if (d.type !== 'assistant' || !msg || !usage || typeof msg.id !== 'string') return;
  const model = typeof msg.model === 'string' ? msg.model : 'unknown';
  if (model === '<synthetic>') return;
  const t = Date.parse(String(d.timestamp ?? ''));
  if (!Number.isFinite(t)) return;
  const cache = (usage.cache_creation ?? {}) as Record<string, unknown>;
  const cwTotal = num(usage.cache_creation_input_tokens);
  const cw1 = num(cache.ephemeral_1h_input_tokens);
  const rec: UsageRecord = {
    t,
    repo: typeof d.cwd === 'string' ? await repoOf(d.cwd) : '(không rõ)',
    model: usage.speed === 'fast' ? `${model} fast` : model,
    session: String(d.sessionId ?? ''),
    in: num(usage.input_tokens),
    out: num(usage.output_tokens),
    cw1,
    cw5: Math.max(0, cwTotal - cw1),
    cr: num(usage.cache_read_input_tokens),
  };
  // Một câu trả lời được ghi thành nhiều dòng khi stream: gộp theo id, giữ bản có nhiều token đầu ra nhất
  const key = `${msg.id}:${String(d.requestId ?? '')}`;
  const prev = records.get(key);
  if (prev && prev.out >= rec.out) return;
  records.set(key, rec);
  dirtyMonths.add(monthOf(rec.t));
  if (prev && monthOf(prev.t) !== monthOf(rec.t)) dirtyMonths.add(monthOf(prev.t));
}

async function scanFile(file: string): Promise<void> {
  const size = (await stat(file)).size;
  let offset = offsets[file] ?? 0;
  if (size < offset) offset = 0; // File bị ghi lại từ đầu
  if (size === offset) return;
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(size - offset);
    await handle.read(buffer, 0, buffer.length, offset);
    // Chỉ xử lý tới dòng trọn vẹn cuối cùng; phần dở đọc lại lần sau
    const end = buffer.lastIndexOf(0x0a);
    if (end < 0) return;
    for (const line of buffer.subarray(0, end).toString('utf8').split('\n')) await ingestLine(line);
    offsets[file] = offset + end + 1;
  } finally {
    await handle.close();
  }
}

async function scan(): Promise<void> {
  await (loaded ??= loadStore());
  const files = await listTranscripts(projectsDir());
  for (const file of files) {
    try {
      await scanFile(file);
    } catch {
      // File đang bị xoá / không đọc được: lần sau thử lại
    }
  }
  // File Claude đã xoá: bỏ khỏi danh sách theo dõi (số liệu vẫn giữ)
  const alive = new Set(files);
  for (const file of Object.keys(offsets)) if (!alive.has(file)) delete offsets[file];
  await saveStore();
  scannedAt = Date.now();
}

/** Quét một lần, các lần gọi chồng nhau dùng chung */
function scanOnce(): Promise<void> {
  scanning ??= scan().finally(() => {
    scanning = null;
  });
  return scanning;
}

export function startTokenUsageScanner(): void {
  void scanOnce().catch((err) => console.error('[token-usage]', err));
  setInterval(() => void scanOnce().catch(() => {}), SCAN_INTERVAL_MS).unref();
}

// ---- Báo cáo token ----

/** 8 màu repo cố định, gán theo tổng token toàn thời gian: repo dùng nhiều nhất nhận màu 1. Repo ngoài top 8 màu xám. */
export const REPO_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
export const OTHER_COLOR = '#6b6778';

/** Màu của các repo (thêm cả repo chưa có token, xếp sau) */
export async function repoColors(extra: string[] = []): Promise<Record<string, string>> {
  const totals = await repoTokenTotals();
  const ranked = [...new Set([...totals.keys(), ...extra])].sort((a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0));
  const out: Record<string, string> = {};
  ranked.forEach((repo, i) => {
    out[repo] = REPO_COLORS[i] ?? OTHER_COLOR;
  });
  return out;
}

/** Model đã thấy trong log (để báo "Thiếu giá model X") */
export async function seenModels(): Promise<string[]> {
  await (loaded ??= loadStore());
  return [...new Set([...records.values()].map((r) => r.model))].sort();
}

/** 1 dòng = 1 ngày × 1 repo. Chi phí null = có model chưa có giá. s = chỉ số phiên trong danh sách sessions. */
interface DayRow {
  d: string;
  r: string;
  in: number;
  out: number;
  cw: number;
  cr: number;
  usd: number | null;
  s: number[];
}

async function dailyByRepo() {
  await loadPrices();
  const rows = new Map<string, DayRow & { set: Set<number> }>();
  const sessionIndex = new Map<string, number>();
  const missing = new Set<string>();
  for (const rec of records.values()) {
    const d = dayOf(rec.t);
    const key = `${d}\0${rec.repo}`;
    let row = rows.get(key);
    if (!row) {
      row = { d, r: rec.repo, in: 0, out: 0, cw: 0, cr: 0, usd: 0, s: [], set: new Set() };
      rows.set(key, row);
    }
    row.in += rec.in;
    row.out += rec.out;
    row.cw += rec.cw5 + rec.cw1;
    row.cr += rec.cr;
    const usd = estimateCost(rec.model, rec);
    if (usd == null) missing.add(rec.model);
    row.usd = row.usd == null || usd == null ? null : row.usd + usd;
    if (rec.session) {
      let i = sessionIndex.get(rec.session);
      if (i == null) {
        i = sessionIndex.size;
        sessionIndex.set(rec.session, i);
      }
      row.set.add(i);
    }
  }
  const days = [...rows.values()]
    .map(({ set, ...row }) => ({ ...row, s: [...set] }))
    .sort((a, b) => a.d.localeCompare(b.d));
  return { days, sessions: sessionIndex.size, missing: [...missing].sort() };
}

export function createUsageRouter(): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    try {
      // refresh=1: quét ngay; không thì quét nếu lần trước đã cũ
      if (req.query.refresh === '1' || Date.now() - scannedAt > 15_000) await scanOnce();
      const { days, sessions, missing } = await dailyByRepo();
      const saved = await readRepos().catch(() => []);
      const repos = [...new Set(days.map((x) => x.r))];
      const colors = await repoColors(repos);
      const today = dayOf(Date.now());
      res.json({
        days,
        sessions,
        missingPrices: missing,
        today,
        todayTokens: days.filter((x) => x.d === today).reduce((n, x) => n + x.in + x.out + x.cw + x.cr, 0),
        repos: repos.map((r) => {
          const match = saved
            .filter((x) => x.path === r || r.startsWith(`${x.path}/`))
            .sort((a, b) => b.path.length - a.path.length)[0];
          return { path: r, name: match?.name ?? (path.basename(r) || r), saved: Boolean(match), color: colors[r] };
        }),
        source: projectsDir(),
        scannedAt,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });
  return router;
}

/** Tổng token toàn thời gian của từng repo (để gán màu repo cố định: repo dùng nhiều nhất nhận màu 1) */
export async function repoTokenTotals(): Promise<Map<string, number>> {
  await (loaded ??= loadStore());
  const totals = new Map<string, number>();
  for (const rec of records.values()) {
    totals.set(rec.repo, (totals.get(rec.repo) ?? 0) + rec.in + rec.out + rec.cw5 + rec.cw1 + rec.cr);
  }
  return totals;
}
