import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Request, type Response, Router } from 'express';
import { readRepos } from '../repos.ts';
import { applyItems, DirtyError, previewItem } from './apply.ts';
import { repoOverview } from './overview.ts';
import { detectStack, SKIP_DIRS } from './detect.ts';
import { headCommit, porcelain } from './git.ts';
import { StdError } from './safety.ts';
import { publicResult, type ScanResult, scanRepo } from './scan.ts';
import {
  COMMANDS,
  DOC_FILES,
  duplicateTemplate,
  getTemplate,
  loadTemplates,
  renderClaudeMd,
  saveNewTemplate,
  type Template,
  templatesDir,
} from './templates.ts';

// API Chuẩn hoá repo (mục 6). Chỉ làm việc trên repo đã lưu trong data/repos.json.

const DATA_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data/std.json');

interface Stored {
  /** Mẫu người dùng chọn cho repo (Đổi mẫu) */
  pins: Record<string, string>;
  /** Kết quả quét gần nhất (không có ops) để sidebar hiện ngay khi mở trang */
  results: Record<string, ScanResult>;
}

let stored: Stored | null = null;
let loading: Promise<Stored> | null = null;

/** Đọc data/std.json một lần; các lời gọi đồng thời dùng chung một object */
function load(): Promise<Stored> {
  loading ??= readFile(DATA_FILE, 'utf8')
    .then((text) => {
      const raw = JSON.parse(text) as Partial<Stored>;
      return { pins: raw.pins ?? {}, results: raw.results ?? {} };
    })
    .catch(() => ({ pins: {}, results: {} }))
    .then((s) => (stored = s));
  return loading;
}

let saving: Promise<void> = Promise.resolve();
function save(): Promise<void> {
  saving = saving.then(async () => {
    if (!stored) return;
    await mkdir(path.dirname(DATA_FILE), { recursive: true });
    await writeFile(`${DATA_FILE}.tmp`, `${JSON.stringify(stored)}\n`);
    await rename(`${DATA_FILE}.tmp`, DATA_FILE);
  });
  return saving.catch(() => {});
}

/** Kết quả quét đầy đủ (có ops) theo repo, kèm khoá để biết khi nào phải quét lại */
const cache = new Map<string, { key: string; at: number; result: ScanResult }>();
const NON_GIT_TTL = 60_000;

/** Khoá cache: HEAD + trạng thái working tree + mẫu đang ghim + phiên bản thư viện mẫu */
async function cacheKey(repo: string, pin: string | undefined): Promise<string> {
  const head = await headCommit(repo);
  const status = await porcelain(repo);
  const tplStamp = await stat(templatesDir()).then(
    (s) => s.mtimeMs,
    () => 0,
  );
  return createHash('sha1').update(`${head}\n${status}\n${pin ?? ''}\n${tplStamp}`).digest('hex');
}

async function savedRepos(): Promise<{ path: string; name: string }[]> {
  return (await readRepos()).map((r) => ({ path: r.path, name: r.name }));
}

async function assertSaved(repo: unknown): Promise<string> {
  if (typeof repo !== 'string' || !repo) throw new HttpError(400, 'Thiếu repo');
  if (!(await savedRepos()).some((r) => r.path === repo)) throw new HttpError(404, 'Repo không có trong danh sách đã lưu');
  return repo;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Quét (hoặc lấy cache nếu repo không đổi) */
async function scanCached(repo: string, force = false): Promise<ScanResult> {
  const s = await load();
  const pin = s.pins[repo];
  const key = await cacheKey(repo, pin);
  const hit = cache.get(repo);
  const isGit = (await headCommit(repo)) !== null;
  if (!force && hit && hit.key === key && (isGit || Date.now() - hit.at < NON_GIT_TTL)) return hit.result;
  const templates = await loadTemplates();
  let result: ScanResult;
  try {
    result = await scanRepo(repo, templates, pin);
  } catch (err) {
    result = {
      repo,
      name: path.basename(repo),
      branch: null,
      isGit,
      templateId: pin ?? 'min',
      templatePinned: Boolean(pin),
      detectReason: '',
      others: [],
      score: 0,
      items: [],
      scannedAt: new Date().toISOString(),
      error: (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'Thư mục không còn nữa' : err instanceof Error ? err.message : String(err),
    };
  }
  cache.set(repo, { key, at: Date.now(), result });
  s.results[repo] = publicResult(result);
  void save();
  return result;
}

/** Chạy tuần tự theo nhóm nhỏ để không giành CPU với terminal */
async function mapLimit<T, R>(list: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(list.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, list.length) }, async () => {
      while (i < list.length) {
        const k = i++;
        out[k] = await fn(list[k]);
      }
    }),
  );
  return out;
}

const send = (res: Response, fn: () => Promise<unknown>) =>
  fn()
    .then((data) => res.json(data))
    .catch((err) => {
      if (err instanceof HttpError) res.status(err.status).json({ error: err.message });
      else if (err instanceof StdError) res.status(400).json({ error: err.message, code: err.code });
      else if (err instanceof DirtyError) res.status(409).json({ error: err.message, dirty: err.files });
      else res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    });

/** Số repo đang dùng từng mẫu */
async function usage(): Promise<Record<string, number>> {
  const s = await load();
  const repos = new Set((await savedRepos()).map((r) => r.path));
  const out: Record<string, number> = {};
  for (const [repo, r] of Object.entries(s.results)) if (repos.has(repo)) out[r.templateId] = (out[r.templateId] ?? 0) + 1;
  return out;
}

/** Cây lớp vibe của một mẫu (cột giữa của Thư viện) */
function vibeTree(t: Template) {
  return [
    { depth: 0, path: 'CLAUDE.md', note: 'Claude đọc đầu mỗi phiên' },
    { depth: 0, path: '.claude/', note: '' },
    { depth: 1, path: 'settings.json', note: 'Quyền dùng chung' },
    { depth: 1, path: 'commands/', note: COMMANDS.join(', ') },
    { depth: 1, path: 'agents/', note: t.agents.join(', ') },
    { depth: 0, path: 'docs/', note: '' },
    ...t.docs.filter((c) => DOC_FILES[c]).map((c) => ({ depth: 1, path: DOC_FILES[c], note: '' })),
    { depth: 1, path: 'features/ · tasks/ · adr/', note: '' },
  ];
}

export function createStdRouter(): Router {
  const router = Router();

  // Danh sách repo đã lưu + điểm. Repo không đổi (cùng HEAD, cùng trạng thái) thì dùng kết quả cũ
  router.get('/std/repos', (_req, res) =>
    send(res, async () => {
      const repos = await savedRepos();
      const results = await mapLimit(repos, 3, (r) => scanCached(r.path));
      return { repos: results.map(publicResult), needFix: results.filter((r) => !r.error && r.score < 10).length };
    }),
  );

  router.post('/std/scan', (req, res) =>
    send(res, async () => {
      const wanted: unknown = req.body?.repos;
      const all = (await savedRepos()).map((r) => r.path);
      const list = Array.isArray(wanted) ? all.filter((p) => wanted.includes(p)) : all;
      return { repos: (await mapLimit(list, 3, (p) => scanCached(p, true))).map(publicResult) };
    }),
  );

  router.get('/std/preview', (req, res) =>
    send(res, async () => {
      const repo = await assertSaved(req.query.repo);
      const result = await scanCached(repo);
      const item = result.items.find((i) => i.id === req.query.item);
      if (!item) throw new HttpError(404, 'Không có mục này (repo vừa đổi, hãy quét lại)');
      return previewItem(repo, result, item);
    }),
  );

  // Tổng quan repo: cây lớp vibe + mã nguồn thật, so với mẫu đang dùng
  router.get('/std/overview', (req, res) =>
    send(res, async () => {
      const repo = await assertSaved(req.query.repo);
      const result = await scanCached(repo);
      const t = (await loadTemplates()).find((x) => x.id === result.templateId);
      if (!t) throw new HttpError(404, `Không có mẫu ${result.templateId}`);
      return repoOverview(repo, t, result);
    }),
  );

  router.post('/std/apply', (req, res) =>
    send(res, async () => {
      const repo = await assertSaved(req.body?.repo);
      const ids: unknown = req.body?.itemIds;
      if (!Array.isArray(ids) || !ids.length) throw new HttpError(400, 'Chưa chọn mục nào');
      const before = await scanCached(repo, true);
      const items = before.items.filter((i) => ids.includes(i.id));
      const report = await applyItems(repo, items, {
        branch: req.body?.branch !== false,
        commit: req.body?.commit !== false,
        stash: req.body?.stash === true,
      });
      const after = await scanCached(repo, true);
      if (report.ok) report.steps.push({ label: 'Quét lại', ok: true });
      return { report, before: before.score, result: publicResult(after) };
    }),
  );

  // Hàng loạt: tuần tự từng repo, chỉ mục an toàn (bỏ qua mục Cần bạn), repo lỗi không chặn repo khác. Tiến độ qua SSE
  router.post('/std/apply-bulk', async (req: Request, res: Response) => {
    const wanted: unknown = req.body?.repos;
    const all = (await savedRepos()).map((r) => r.path);
    const list = Array.isArray(wanted) ? all.filter((p) => wanted.includes(p)) : [];
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const emit = (data: unknown) => res.write(`data: ${JSON.stringify(data)}\n\n`);
    let done = 0;
    let failed = 0;
    for (const repo of list) {
      emit({ type: 'start', repo });
      try {
        const before = await scanCached(repo, true);
        const items = before.items.filter((i) => i.defaultSelected && !i.manual);
        if (!items.length) {
          emit({ type: 'done', repo, score: before.score, skipped: true, message: 'Không có mục an toàn nào để làm' });
          continue;
        }
        const report = await applyItems(repo, items, { branch: true, commit: true });
        const after = await scanCached(repo, true);
        if (report.ok) {
          done++;
          emit({ type: 'done', repo, score: after.score, before: before.score, branch: report.branch, steps: report.steps });
        } else {
          failed++;
          emit({ type: 'error', repo, message: report.error, score: after.score });
        }
      } catch (err) {
        failed++;
        emit({
          type: 'error',
          repo,
          message: err instanceof DirtyError ? 'Có thay đổi chưa commit, bỏ qua repo này' : err instanceof Error ? err.message : String(err),
        });
      }
    }
    emit({ type: 'end', done, failed });
    res.end();
  });

  // Đổi mẫu so sánh cho repo (null = về nhận diện tự động)
  router.put('/std/template', (req, res) =>
    send(res, async () => {
      const repo = await assertSaved(req.body?.repo);
      const id: unknown = req.body?.templateId;
      const s = await load();
      if (id === null || id === '') delete s.pins[repo];
      else {
        if (typeof id !== 'string' || !(await getTemplate(id))) throw new HttpError(400, 'Không có mẫu này');
        s.pins[repo] = id;
      }
      await save();
      return { result: publicResult(await scanCached(repo, true)) };
    }),
  );

  router.get('/templates', (_req, res) =>
    send(res, async () => {
      const used = await usage();
      return { templates: (await loadTemplates()).map((t) => ({ ...t, used: used[t.id] ?? 0 })), dir: templatesDir() };
    }),
  );

  router.get('/templates/:id', (req, res) =>
    send(res, async () => {
      const t = await getTemplate(req.params.id);
      if (!t) throw new HttpError(404, 'Không có mẫu này');
      return { template: { ...t, used: (await usage())[t.id] ?? 0 }, claudeMd: await renderClaudeMd(t, '<tên-repo>'), vibe: vibeTree(t), dir: path.join(templatesDir(), t.id) };
    }),
  );

  router.post('/templates/:id/duplicate', (req, res) => send(res, async () => ({ template: await duplicateTemplate(req.params.id) })));

  // Chụp cấu trúc một repo đã chuẩn thành mẫu riêng
  router.post('/templates/from-repo', (req, res) =>
    send(res, async () => {
      const repo = await assertSaved(req.body?.repo);
      const templates = await loadTemplates();
      const pins = (await load()).pins;
      const detectedId = (await detectStack(repo, templates)).best.templateId;
      const base = templates.find((t) => t.id === (pins[repo] ?? detectedId)) ?? templates[0];
      const name = path.basename(repo);
      const files: Record<string, string> = {};
      const claude = await readFile(path.join(repo, 'CLAUDE.md'), 'utf8').catch(() => null);
      if (claude) files['CLAUDE.md.tpl'] = claude.split(name).join('{{repoName}}');
      const settings = await readFile(path.join(repo, '.claude/settings.json'), 'utf8').catch(() => null);
      if (settings) files['settings.json.tpl'] = settings;
      for (const dir of ['commands', 'agents']) {
        for (const f of await readdir(path.join(repo, '.claude', dir)).catch(() => [])) {
          if (f.endsWith('.md')) files[`${dir}/${f}`] = (await readFile(path.join(repo, '.claude', dir, f), 'utf8')).split(name).join('{{repoName}}');
        }
      }
      const src: Template['src'] = [];
      for (const e of await readdir(repo, { withFileTypes: true })) {
        if (e.name.startsWith('.') || SKIP_DIRS.has(e.name) || e.name === 'docs' || e.name === 'CLAUDE.md') continue;
        src.push({ depth: 0, path: e.isDirectory() ? `${e.name}/` : e.name, note: '' });
        if (e.isDirectory() && src.length < 40) {
          for (const c of (await readdir(path.join(repo, e.name), { withFileTypes: true })).filter((x) => x.isDirectory() && !SKIP_DIRS.has(x.name) && !x.name.startsWith('.')).slice(0, 8)) {
            src.push({ depth: 1, path: `${c.name}/`, note: '' });
          }
        }
      }
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom';
      const t: Template = { ...base, id: `repo-${slug}`, name: `Mẫu từ ${name}`, ab: name.slice(0, 2).toUpperCase(), src: src.slice(0, 40), detect: base.detect, custom: true };
      return { template: await saveNewTemplate(t, files) };
    }),
  );

  // Mở thư mục mẫu trong Finder / trình quản lý file
  router.post('/templates/:id/reveal', (req, res) =>
    send(res, async () => {
      const t = await getTemplate(req.params.id);
      if (!t) throw new HttpError(404, 'Không có mẫu này');
      const dir = path.join(templatesDir(), t.id);
      const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
      await new Promise<void>((resolve) => execFile(cmd, [dir], () => resolve()));
      return { ok: true, dir };
    }),
  );

  return router;
}
