import { mkdir, readdir, readFile, rename, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { askClaude } from '../parallel/ask.ts';
import { ParallelError } from '../parallel/manager.ts';
import { lastAssistantText } from '../parallel/transcript.ts';
import { repoRoot } from '../review.ts';
import { onAgentChange, sessionTranscript } from '../terminal.ts';
import { type Annotation, DEVICE_NAMES, DEVICE_WIDTHS, type DeviceWidth, TAGS } from '../../shared/annotations.ts';

// Khoanh vùng góp ý trên màn Xem trước (AGT-13). Góp ý lưu theo repo + route trong `.claude/annotations/`
// (thư mục tự bỏ qua khỏi git), ảnh chụp từng vùng nằm cùng chỗ. Gửi cả loạt thành một tin vào phiên đích;
// lượt claude của phiên đó xong thì góp ý thành "Đã sửa" kèm câu trả lời theo từng số #.

const DIR = path.join('.claude', 'annotations');
const FILE = 'annotations.json';
/** Chỗ lưu cũ (trước khi đổi tên), gặp thì chuyển sang chỗ mới */
const OLD_ROOT = '.webtool';
const OLD_DIR = path.join(OLD_ROOT, 'annotations');
/** Góp ý đã sửa quá mốc này thì ẩn khỏi danh sách */
const HIDE_FIXED_MS = 24 * 3600 * 1000;
const MAX_SHOT_BYTES = 8 * 1024 * 1024;

interface Store {
  seq: number;
  routes: Record<string, Annotation[]>;
}

/** Test thay để không cần phiên terminal thật */
export const annotationIO = {
  ask: askClaude,
  transcriptOf: sessionTranscript,
  now: () => Date.now(),
  /** Chờ transcript ghi xong câu trả lời cuối (hook Stop có thể đến trước) */
  wait: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
};

/** Thư mục gốc của repo (hoặc worktree) chứa root; chỉ ghi vào repo git */
async function baseOf(root: unknown): Promise<string> {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new ParallelError(400, 'Thiếu thư mục repo');
  const top = await repoRoot(root);
  if (!top) throw new ParallelError(400, 'Thư mục không phải repo git');
  return top;
}

function cleanRoute(route: unknown): string {
  if (typeof route !== 'string' || !route.startsWith('/')) throw new ParallelError(400, 'Đường dẫn trang không hợp lệ');
  return route.slice(0, 300);
}

/** Còn góp ý ở `.webtool/annotations/` mà chỗ mới chưa có: chuyển cả thư mục, sửa đường dẫn ảnh */
async function migrate(base: string): Promise<void> {
  const from = path.join(base, OLD_DIR);
  const to = path.join(base, DIR);
  try {
    await readFile(path.join(from, FILE));
  } catch {
    return;
  }
  try {
    await readFile(path.join(to, FILE));
    return;
  } catch {
    // Chỗ mới chưa có: chuyển sang
  }
  await mkdir(path.dirname(to), { recursive: true });
  await rename(from, to);
  const oldPrefix = `${OLD_DIR.split(path.sep).join('/')}/`;
  const newPrefix = `${DIR.split(path.sep).join('/')}/`;
  const file = path.join(to, FILE);
  const text = await readFile(file, 'utf8');
  await writeFile(file, text.split(`"${oldPrefix}`).join(`"${newPrefix}`));
  try {
    if ((await readdir(path.join(base, OLD_ROOT))).length === 0) await rmdir(path.join(base, OLD_ROOT));
  } catch {
    // Thư mục cũ còn file khác: giữ nguyên
  }
}

async function load(base: string): Promise<Store> {
  try {
    await migrate(base);
  } catch {
    // Không chuyển được thì đọc ở chỗ mới như bình thường
  }
  try {
    const raw = JSON.parse(await readFile(path.join(base, DIR, FILE), 'utf8')) as Partial<Store>;
    return { seq: Number(raw.seq) || 0, routes: raw.routes && typeof raw.routes === 'object' ? raw.routes : {} };
  } catch {
    return { seq: 0, routes: {} };
  }
}

async function save(base: string, store: Store): Promise<void> {
  const dir = path.join(base, DIR);
  await mkdir(dir, { recursive: true });
  // Ảnh chụp và góp ý là dữ liệu chạy của máy này: cả thư mục không vào git
  await writeFile(path.join(dir, '.gitignore'), '# Góp ý khoanh vùng: file riêng của máy, không commit\n*\n', { flag: 'w' });
  const file = path.join(dir, FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(store, null, 2)}\n`);
  await rename(tmp, file);
}

/** Ghi lần lượt theo repo: hai thao tác cùng lúc không đè mất của nhau */
const chains = new Map<string, Promise<unknown>>();
function serial<T>(base: string, fn: () => Promise<T>): Promise<T> {
  const run = (chains.get(base) ?? Promise.resolve()).then(fn, fn);
  chains.set(
    base,
    run.catch(() => {}),
  );
  return run;
}

const renumber = (list: Annotation[]) => list.forEach((a, i) => (a.n = i + 1));

/** Góp ý của route để hiện: bỏ góp ý đã sửa quá 1 ngày */
function visible(list: Annotation[], now: number): Annotation[] {
  return list.filter((a) => !(a.st === 'f' && a.fixedAt && now - a.fixedAt > HIDE_FIXED_MS));
}

export async function listAnnotations(root: unknown, route: unknown): Promise<Annotation[]> {
  const base = await baseOf(root);
  const store = await load(base);
  return visible(store.routes[cleanRoute(route)] ?? [], annotationIO.now());
}

const num = (v: unknown, max: number) => {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new ParallelError(400, 'Toạ độ vùng không hợp lệ');
  return Math.max(0, Math.min(max, Math.round(n)));
};

/** Kiểm tra đầu vào của một góp ý (export để test) */
export function cleanInput(input: unknown): Pick<Annotation, 'w' | 'x' | 'y' | 'wd' | 'ht' | 'text' | 'tags' | 'els' | 'dom'> {
  const a = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const w = Number(a.w) as DeviceWidth;
  if (!DEVICE_WIDTHS.includes(w)) throw new ParallelError(400, 'Thiết bị không hợp lệ');
  const tags = Array.isArray(a.tags) ? a.tags.filter((t): t is string => typeof t === 'string' && TAGS.includes(t)) : [];
  const typed = typeof a.text === 'string' ? a.text.trim().slice(0, 2000) : '';
  // Ô trống nhưng có nhãn: lấy nhãn làm nội dung
  const text = typed || tags.join(', ');
  if (!text) throw new ParallelError(400, 'Ghi một câu ngắn để Claude hiểu cần sửa gì');
  const wd = num(a.wd, 20000);
  const ht = num(a.ht, 200000);
  if (wd < 12 || ht < 12) throw new ParallelError(400, 'Vùng khoanh quá nhỏ');
  const els = Array.isArray(a.els) ? a.els.filter((e): e is string => typeof e === 'string').map((e) => e.slice(0, 200)).slice(0, 8) : [];
  const dom = Array.isArray(a.dom) ? a.dom.filter((e): e is string => typeof e === 'string').map((e) => e.slice(0, 160)).slice(0, 6) : [];
  return { w, x: num(a.x, 20000), y: num(a.y, 200000), wd, ht, text, tags, els, ...(dom.length ? { dom } : {}) };
}

/** Ảnh PNG dạng data URL → file trong `.claude/annotations/<ngày>/ann-<id>.png`; trả về đường dẫn tương đối */
async function writeShot(base: string, name: string, dataUrl: unknown): Promise<string | undefined> {
  if (typeof dataUrl !== 'string') return undefined;
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return undefined;
  const bytes = Buffer.from(m[1], 'base64');
  if (!bytes.length || bytes.length > MAX_SHOT_BYTES) return undefined;
  const day = new Date(annotationIO.now()).toISOString().slice(0, 10);
  const rel = path.join(DIR, day, `${name}.png`);
  await mkdir(path.join(base, DIR, day), { recursive: true });
  await writeFile(path.join(base, rel), bytes);
  return rel;
}

/** Tạo góp ý mới (không có id) hoặc sửa góp ý nháp; ảnh chụp kèm theo thì ghi lại */
export async function saveAnnotation(root: unknown, route: unknown, input: unknown, shot?: unknown): Promise<Annotation[]> {
  const base = await baseOf(root);
  const r = cleanRoute(route);
  const fields = cleanInput(input);
  const id = Number((input as { id?: unknown })?.id) || 0;
  return serial(base, async () => {
    const store = await load(base);
    const list = (store.routes[r] ??= []);
    if (id) {
      const a = list.find((x) => x.id === id);
      if (!a) throw new ParallelError(404, 'Không thấy góp ý');
      if (a.st !== 'd') throw new ParallelError(409, 'Góp ý đã gửi, không sửa được');
      // Sửa góp ý chỉ đổi nội dung và nhãn, khung giữ nguyên
      a.text = fields.text;
      a.tags = fields.tags;
    } else {
      const a: Annotation = { id: ++store.seq, n: 0, route: r, ...fields, st: 'd', createdAt: annotationIO.now() };
      a.shot = await writeShot(base, `ann-${a.id}`, shot);
      list.push(a);
    }
    renumber(list);
    await save(base, store);
    return visible(list, annotationIO.now());
  });
}

export async function deleteAnnotation(root: unknown, route: unknown, id: unknown): Promise<Annotation[]> {
  const base = await baseOf(root);
  const r = cleanRoute(route);
  return serial(base, async () => {
    const store = await load(base);
    const list = store.routes[r] ?? [];
    const i = list.findIndex((x) => x.id === Number(id));
    if (i < 0) throw new ParallelError(404, 'Không thấy góp ý');
    if (list[i].st === 's') throw new ParallelError(409, 'Claude đang sửa góp ý này');
    list.splice(i, 1);
    renumber(list);
    await save(base, store);
    return visible(list, annotationIO.now());
  });
}

/** Xoá mọi góp ý đã sửa của route (dọn sau khi đã vừa ý) */
export async function clearFixed(root: unknown, route: unknown): Promise<Annotation[]> {
  const base = await baseOf(root);
  const r = cleanRoute(route);
  return serial(base, async () => {
    const store = await load(base);
    const list = (store.routes[r] ?? []).filter((a) => a.st !== 'f');
    store.routes[r] = list;
    renumber(list);
    await save(base, store);
    return visible(list, annotationIO.now());
  });
}

/**
 * Góp ý đã sửa mà chưa ổn: ghi thêm một câu, góp ý quay về nháp (gửi cùng loạt sau).
 * Câu trả lời lần trước giữ trong thread để Claude biết đã làm gì; ảnh chụp mới (nếu có) thay ảnh cũ.
 */
export async function followUpAnnotation(root: unknown, route: unknown, id: unknown, text: unknown, shot?: unknown): Promise<Annotation[]> {
  const base = await baseOf(root);
  const r = cleanRoute(route);
  const more = typeof text === 'string' ? text.trim().slice(0, 2000) : '';
  if (!more) throw new ParallelError(400, 'Ghi một câu ngắn: chỗ nào còn chưa ổn');
  return serial(base, async () => {
    const store = await load(base);
    const list = store.routes[r] ?? [];
    const a = list.find((x) => x.id === Number(id));
    if (!a) throw new ParallelError(404, 'Không thấy góp ý');
    if (a.st !== 'f') throw new ParallelError(409, 'Chỉ góp ý thêm khi Claude đã sửa xong');
    const thread = a.thread ?? [];
    if (a.reply) thread.push({ who: 'claude', text: a.reply });
    thread.push({ who: 'me', text: more });
    a.thread = thread;
    a.st = 'd';
    a.shot = (await writeShot(base, `ann-${a.id}-${thread.length}`, shot)) ?? a.shot;
    for (const k of ['reply', 'session', 'target', 'sentAt', 'sentN', 'fixedAt'] as const) delete a[k];
    await save(base, store);
    return visible(list, annotationIO.now());
  });
}

const UI_DOC = /(design[-_ ]?system|(^|[/_-])ds([/_.-]|$)|(^|[/_-])ui([/_.-]|$)|frontend|front-end|style|convention|component|giao[-_]?dien)/i;
const UI_STRONG = /(design|(^|[/_-])(ui|ds)([/_.-]|$)|frontend|front-end|style|component|giao[-_]?dien|form|css)/i;
const BACKEND_DOC = /(api|controller|validation|sonar|sql|database|migration|backend|server)/i;
const SKIP_DIR = new Set(['node_modules', '.git', 'dist', 'build', 'bin', 'obj', 'vendor', 'tasks', 'features', 'urd', 'fcp']);

/** Tài liệu giao diện / design system / quy ước của repo (docs/**, file .md ở gốc), tối đa 6 file (export để test) */
export async function uiDocsOf(base: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (rel: string, depth: number) => {
    let entries: import('node:fs').Dirent[];
    try {
      entries = await readdir(path.join(base, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (depth < 3 && !SKIP_DIR.has(e.name) && !e.name.startsWith('.')) await walk(p, depth + 1);
      } else if (/\.md$/i.test(e.name) && UI_DOC.test(p)) found.push(p);
    }
  };
  await walk('docs', 0);
  try {
    for (const name of await readdir(base)) if (/\.md$/i.test(name) && UI_DOC.test(name)) found.push(name);
  } catch {
    // Không đọc được gốc repo: bỏ qua
  }
  // Tài liệu giao diện trước, quy ước chung sau; tài liệu thuần backend bỏ
  const rank = (p: string) => (UI_STRONG.test(p) ? 0 : 1);
  return found
    .filter((p) => UI_STRONG.test(p) || !BACKEND_DOC.test(p))
    .sort((a, b) => rank(a) - rank(b) || a.split('/').length - b.split('/').length || a.localeCompare(b))
    .slice(0, 6);
}

/** Các dòng của một góp ý trong tin gửi Claude: số #, vùng, component, ảnh, nội dung, các lượt trước */
function itemLines(a: Annotation, viewport: { w: number }): string[] {
  const other = a.w !== viewport.w ? ` · ${DEVICE_NAMES[a.w]} ${a.w}px` : '';
  const lines = [`#${a.n}${a.tags.length ? ` [${a.tags.join(', ')}]` : ''} Vùng x=${a.x} y=${a.y} ${a.wd}×${a.ht}px${other}`];
  if (a.els.length) lines.push(`   Component: ${a.els.join(', ')}`);
  if (a.dom?.length) lines.push(`   Phần tử trong vùng: ${a.dom.join(' · ')}`);
  lines.push(`   Ảnh: ${a.shot ?? '(không chụp được, tự tìm theo vị trí)'}`);
  lines.push(`   Góp ý: ${a.text.replace(/\s+/g, ' ')}`);
  for (const t of a.thread ?? []) {
    lines.push(t.who === 'claude' ? `   Lần trước Claude đã sửa: ${t.text.replace(/\s+/g, ' ')}` : `   Chưa ổn, góp ý thêm: ${t.text.replace(/\s+/g, ' ')}`);
  }
  lines.push('');
  return lines;
}

/** Ghép các góp ý nháp thành một tin cho Claude (export để test) */
export function annotationsPrompt(list: Annotation[], route: string, viewport: { w: number; h: number }, docs: string[] = []): string {
  const device = DEVICE_NAMES[viewport.w as DeviceWidth] ?? 'Màn hình';
  const lines = [
    `Sửa giao diện theo ${list.length} góp ý khoanh vùng trên ${route} (${device} ${viewport.w}×${viewport.h}).`,
    'Làm như khi mình nhờ sửa trực tiếp trong terminal: đúng quy ước và design system của repo này.',
    docs.length
      ? `- Trước khi sửa, đọc quy ước giao diện của repo: ${docs.join(', ')} (cùng CLAUDE.md, memory).`
      : '- Trước khi sửa, tìm và đọc quy ước giao diện / design system của repo (docs, CLAUDE.md, memory).',
    '- Dùng đúng component, class, plugin chuẩn của repo cho loại control đó (vd. dropdown thì dùng select chuẩn của repo, như các màn khác đang dùng); không tự viết style riêng hay đè style của design system.',
    '- Góp ý viết ngắn, có thể mơ hồ: hiểu theo cách khớp với các màn tương tự đã có trong repo. Vẫn không chắc người dùng muốn gì thì hỏi lại, đừng đoán rồi sửa.',
    '',
  ];
  for (const a of list) lines.push(...itemLines(a, viewport));
  lines.push('Sau khi sửa, trả lời theo từng số # (ngắn, kèm file:dòng đã sửa).');
  return lines.join('\n');
}

/** Tin Kiểm tra UI: nhờ Claude so trang đang làm với bản Trước (bản thiết kế hoặc nhánh gốc). Có chỗ đánh dấu thì sửa đúng các chỗ đó */
export function comparePrompt(o: {
  before: string;
  page: string;
  route: string;
  viewport: { w: number; h: number };
  shot?: string;
  docs: string[];
  marks: Annotation[];
  /** Chỗ khác người dùng tự khoanh trên hai bản (dòng K1, K2…) */
  diffs?: string[];
}): string {
  const device = DEVICE_NAMES[o.viewport.w as DeviceWidth] ?? 'Màn hình';
  const { w, h } = o.viewport;
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(o.before);
  const label = local ? 'bản trước (nhánh gốc)' : 'bản thiết kế';
  const lines = [
    o.marks.length
      ? `Sửa ${o.marks.length} chỗ khác giữa bản đang làm và ${label} trên ${o.route} (${device} ${w}×${h}).`
      : `So giao diện trang ${o.route} đang làm với ${label}, rồi sửa cho khớp (${device} ${w}×${h}).`,
    `- ${local ? 'Bản trước (nhánh gốc)' : 'Bản thiết kế'}: ${o.before}`,
    `- Bản đang làm: http://${o.page} (dev server trên máy)${o.shot ? `, ảnh chụp hiện tại: ${o.shot}` : ''}`,
    `- Mở ${label} bằng công cụ trình duyệt nếu có (Playwright / Chrome, cỡ ${w}×${h}, chụp ảnh để nhìn); không có thì tải HTML bằng WebFetch / curl và đọc bố cục, chữ, màu, khoảng cách, component.${local ? '' : ' Phần sau dấu # trong link là màn cần xem.'}`,
    o.docs.length
      ? `- Trước khi sửa, đọc quy ước giao diện của repo: ${o.docs.join(', ')} (cùng CLAUDE.md, memory).`
      : '- Trước khi sửa, tìm và đọc quy ước giao diện / design system của repo (docs, CLAUDE.md, memory).',
    `- Dựng lại bằng component, class, token chuẩn của repo: không chép HTML / CSS của ${label}, không tự viết style riêng.`,
    `- Chỉ sửa trang này. Chỗ ${label} mâu thuẫn với design system của repo, hoặc cần dữ liệu / API chưa có, thì liệt kê ra và hỏi lại, đừng đoán.`,
    '',
  ];
  const diffs = o.diffs ?? [];
  if (diffs.length) {
    lines.push(
      `Chỗ khác người dùng đã khoanh trên hai bản (toạ độ theo trang, cùng cỡ màn; "—" là bên đó không khoanh), kèm ghi chú khác gì:`,
      ...diffs,
      '',
    );
  }
  if (o.marks.length) {
    lines.push(`Các chỗ người dùng đánh dấu trên bản đang làm (toạ độ theo trang ở cỡ trên; ${label} cùng cỡ, xem chỗ tương ứng):`, '');
    for (const a of o.marks) lines.push(...itemLines(a, o.viewport));
    lines.push(
      diffs.length
        ? 'Sửa các góp ý # và các chỗ K. Trả lời theo từng số # rồi từng số K (ngắn, kèm file:dòng đã sửa).'
        : 'Chỉ sửa các chỗ đã đánh dấu. Sau khi sửa, trả lời theo từng số # (ngắn, kèm file:dòng đã sửa); chỗ khác thấy thêm thì ghi riêng ở cuối, chưa sửa.',
    );
  } else if (diffs.length) {
    lines.push('Mở hai bản xem từng chỗ K, sửa bản đang làm cho giống bản kia theo ghi chú. Trả lời theo từng số K (ngắn, kèm file:dòng đã sửa); chỗ khác thấy thêm thì ghi riêng ở cuối, chưa sửa.');
  } else {
    lines.push('Trả lời: liệt kê các chỗ khác theo số # (bố cục, chữ, màu, khoảng cách, thành phần thiếu / thừa), chỗ nào đã sửa kèm file:dòng, chỗ nào chưa sửa và vì sao.');
  }
  return lines.join('\n');
}

/** Phiên đang sửa → repo + route có góp ý đang chờ */
const fixing = new Map<string, { base: string; route: string }[]>();

export async function sendAnnotations(
  root: unknown,
  route: unknown,
  opts: { session?: unknown; target?: unknown; viewport?: unknown },
): Promise<{ sent: number; started: boolean; list: Annotation[] }> {
  const base = await baseOf(root);
  const r = cleanRoute(route);
  const session = typeof opts.session === 'string' ? opts.session : '';
  if (!session) throw new ParallelError(409, 'Chưa có phiên Claude để gửi (mở một tab terminal ở repo này)');
  const target = typeof opts.target === 'string' && opts.target.trim() ? opts.target.trim().slice(0, 60) : 'Phiên chính';
  const vp = (opts.viewport ?? {}) as { w?: unknown; h?: unknown };
  const viewport = { w: Number(vp.w) || 1280, h: Number(vp.h) || 800 };
  return serial(base, async () => {
    const store = await load(base);
    const list = store.routes[r] ?? [];
    const drafts = list.filter((a) => a.st === 'd');
    if (!drafts.length) throw new ParallelError(400, 'Chưa có góp ý nháp');
    const how = await annotationIO.ask(session, annotationsPrompt(drafts, r, viewport, await uiDocsOf(base)));
    const now = annotationIO.now();
    for (const a of drafts) Object.assign(a, { st: 's', session, target, sentAt: now, sentN: a.n });
    await save(base, store);
    const keys = fixing.get(session) ?? [];
    if (!keys.some((k) => k.base === base && k.route === r)) keys.push({ base, route: r });
    fixing.set(session, keys);
    return { sent: drafts.length, started: how === 'started', list: visible(list, now) };
  });
}

/**
 * Kiểm tra UI: gửi một tin nhờ Claude so trang đang làm với bản Trước, kèm ảnh chụp trang và các chỗ khác người dùng
 * đã đánh dấu (góp ý nháp của trang). Chỗ đánh dấu thành Đang sửa, hook Stop đổi thành Đã sửa như góp ý thường.
 */
export async function askCompare(
  root: unknown,
  opts: { session?: unknown; target?: unknown; before?: unknown; page?: unknown; route?: unknown; viewport?: unknown; shot?: unknown; diffs?: unknown },
): Promise<{ sent: number; started: boolean; list: Annotation[] }> {
  const base = await baseOf(root);
  const r = cleanRoute(opts.route);
  const session = typeof opts.session === 'string' ? opts.session : '';
  if (!session) throw new ParallelError(409, 'Chưa có phiên Claude để gửi (mở một tab terminal ở repo này)');
  const target = typeof opts.target === 'string' && opts.target.trim() ? opts.target.trim().slice(0, 60) : 'Phiên chính';
  const before = typeof opts.before === 'string' ? opts.before.trim() : '';
  if (!/^https?:\/\/[^\s]+$/i.test(before) || before.length > 2000) throw new ParallelError(400, 'Địa chỉ bản Trước không hợp lệ');
  const page = typeof opts.page === 'string' ? opts.page.trim().slice(0, 300) : '';
  if (!/^(localhost|127\.0\.0\.1):\d+/.test(page)) throw new ParallelError(400, 'Thiếu địa chỉ bản đang làm');
  const vp = (opts.viewport ?? {}) as { w?: unknown; h?: unknown };
  const viewport = { w: Number(vp.w) || 1280, h: Number(vp.h) || 800 };
  const diffs = Array.isArray(opts.diffs)
    ? opts.diffs
        .filter((d): d is string => typeof d === 'string' && /^K\d+ /.test(d))
        .map((d) => d.replace(/\s+/g, ' ').slice(0, 400))
        .slice(0, 80)
    : [];
  return serial(base, async () => {
    const store = await load(base);
    const list = store.routes[r] ?? [];
    const marks = list.filter((a) => a.st === 'd');
    const shot = await writeShot(base, `cmp-${annotationIO.now()}`, opts.shot);
    const how = await annotationIO.ask(session, comparePrompt({ before, page, route: r, viewport, shot, docs: await uiDocsOf(base), marks, diffs }));
    const now = annotationIO.now();
    if (marks.length) {
      for (const a of marks) Object.assign(a, { st: 's', session, target, sentAt: now, sentN: a.n });
      await save(base, store);
      const keys = fixing.get(session) ?? [];
      if (!keys.some((k) => k.base === base && k.route === r)) keys.push({ base, route: r });
      fixing.set(session, keys);
    }
    return { sent: marks.length, started: how === 'started', list: visible(list, now) };
  });
}

/** Góp ý đang sửa mà không thấy Claude trả lời (phiên đóng, gửi nhầm chỗ): đưa về nháp để gửi lại */
export async function resetAnnotation(root: unknown, route: unknown, id: unknown): Promise<Annotation[]> {
  const base = await baseOf(root);
  const r = cleanRoute(route);
  return serial(base, async () => {
    const store = await load(base);
    const list = store.routes[r] ?? [];
    const a = list.find((x) => x.id === Number(id));
    if (!a) throw new ParallelError(404, 'Không thấy góp ý');
    if (a.st === 's') {
      a.st = 'd';
      for (const k of ['session', 'target', 'sentAt', 'sentN'] as const) delete a[k];
      await save(base, store);
    }
    return visible(list, annotationIO.now());
  });
}

/** Câu trả lời theo từng số #: "#1 …", "**#2** …", "- #3: …" (export để test) */
export function splitReplies(text: string): Map<number, string> {
  const out = new Map<number, string>();
  const re = /(?:^|\n)[ \t>*-]*\**#(\d+)\**[ \t]*[:.)\]–-]?[ \t]*/g;
  const hits = [...text.matchAll(re)];
  hits.forEach((h, i) => {
    const start = h.index! + h[0].length;
    const end = i + 1 < hits.length ? hits[i + 1].index! : text.length;
    const body = text.slice(start, end).replace(/\s+/g, ' ').trim();
    if (body && !out.has(Number(h[1]))) out.set(Number(h[1]), body.slice(0, 240));
  });
  return out;
}

/** Lượt claude của phiên xong: góp ý đang sửa thành Đã sửa, kèm câu trả lời */
export async function onAnnotationTurnDone(sessionId: string, finalMessage?: string): Promise<number> {
  const keys = fixing.get(sessionId);
  if (!keys?.length) return 0;
  fixing.delete(sessionId);
  let reply = (finalMessage ?? '').trim();
  if (!reply) {
    // Hook Stop có thể đến trước khi transcript ghi câu trả lời cuối: chờ rồi đọc lại tới khi thấy số # hoặc hết lượt chờ
    for (let i = 0; i < 4; i++) {
      await annotationIO.wait(i === 0 ? 800 : 1200);
      reply = (await lastAssistantText(annotationIO.transcriptOf(sessionId)).catch(() => '')).trim();
      if (splitReplies(reply).size) break;
    }
  }
  const byNum = splitReplies(reply);
  const general = reply.replace(/\s+/g, ' ').slice(0, 240) || 'Claude đã xong lượt sửa.';
  let done = 0;
  for (const { base, route } of keys) {
    await serial(base, async () => {
      const store = await load(base);
      const now = annotationIO.now();
      for (const a of store.routes[route] ?? []) {
        if (a.st !== 's' || a.session !== sessionId) continue;
        Object.assign(a, { st: 'f', fixedAt: now, reply: byNum.get(a.sentN ?? a.n) ?? general });
        done++;
      }
      await save(base, store);
    });
  }
  return done;
}

onAgentChange((sessionId, state, event) => {
  if (event.hook_event_name === 'Stop' && state?.status === 'done') {
    const final = typeof event.last_assistant_message === 'string' ? event.last_assistant_message : undefined;
    void onAnnotationTurnDone(sessionId, final).catch(() => {});
  }
});
