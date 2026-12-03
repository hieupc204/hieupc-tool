import { cp, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Thư viện cấu trúc (Chuẩn hoá repo, mục 5 của docs/features/chuan-hoa-repo). Mẫu là dữ liệu nằm ở
// ~/.web-tool/templates/<id>/ (template.json + vibe/); lần chạy đầu web-tool chép 15 mẫu gốc trong
// server/std/templates/ ra đó. Người dùng sửa / nhân bản mẫu ngay trong thư mục này.

export type TemplateCat = 'fe' | 'be' | 'mb' | 'ot';

export interface TemplateDetect {
  /** Tên file (glob đơn giản: *, ?) cần có trong repo */
  files?: string[];
  /** Gói phải có trong package.json (dependencies / devDependencies) */
  deps?: string[];
  /** Tên file → chuỗi phải có trong file đó */
  contains?: Record<string, string>;
  /** Mẫu dự phòng khi không khớp mẫu nào */
  fallback?: boolean;
}

export interface SrcNode {
  depth: number;
  path: string;
  note: string;
}

export interface Template {
  id: string;
  name: string;
  cat: TemplateCat;
  lang: string;
  ver: string;
  /** Chữ viết tắt trên badge */
  ab: string;
  color: string;
  detect: TemplateDetect;
  detectLabel: string;
  cmd: { dev: string; build: string; test: string; lint: string };
  rules: string[];
  /** Thư mục / file không cho Claude sửa */
  protect: string[];
  /** Mã docs cần có: 00, 01, 02, 03, 04, 05, 09 */
  docs: string[];
  /** Tên subagent: <fe|be>-dev, reviewer, tester */
  agents: string[];
  /** Cấu trúc mã nguồn chuẩn, chỉ để hiển thị và so sánh */
  src: SrcNode[];
  /** Mẫu do người dùng tạo / nhân bản */
  custom?: boolean;
}

export const DOC_FILES: Record<string, string> = {
  '00': '00_PRODUCT_OVERVIEW.md',
  '01': '01_ARCHITECTURE.md',
  '02': '02_CODING_CONVENTIONS.md',
  '03': '03_API_CONTRACT.md',
  '04': '04_UI_GUIDE.md',
  '05': '05_DATA_MODEL.md',
  '09': '09_OPEN_QUESTIONS.md',
};

export const COMMANDS = ['plan', 'task', 'review', 'test', 'document'];

const BUILTIN_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates');

/** Thư mục mẫu của người dùng; đổi được bằng WEB_TOOL_TEMPLATES_DIR (dùng cho test) */
export function templatesDir(): string {
  return process.env.WEB_TOOL_TEMPLATES_DIR || path.join(os.homedir(), '.web-tool', 'templates');
}

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

let seeded: Promise<void> | null = null;

/** Lần đầu: chép các mẫu gốc ra thư mục người dùng. Mẫu gốc mới (bản web-tool sau) cũng được chép thêm, mẫu đã có thì giữ nguyên */
export function seedTemplates(): Promise<void> {
  seeded ??= (async () => {
    const dir = templatesDir();
    await mkdir(dir, { recursive: true });
    for (const entry of await readdir(BUILTIN_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const to = path.join(dir, entry.name);
      if (!(await exists(to))) await cp(path.join(BUILTIN_DIR, entry.name), to, { recursive: true });
    }
  })().catch((err) => {
    seeded = null;
    throw err;
  });
  return seeded;
}

const CATS: TemplateCat[] = ['fe', 'be', 'mb', 'ot'];

/** Kiểm tra template.json; thiếu trường bắt buộc thì ném lỗi (mẫu đó bị bỏ qua) */
export function parseTemplate(raw: unknown, dirName: string): Template {
  if (!raw || typeof raw !== 'object') throw new Error('không phải object');
  const t = raw as Partial<Template>;
  if (typeof t.id !== 'string' || !t.id) throw new Error('thiếu id');
  if (t.id !== dirName) throw new Error(`id "${t.id}" khác tên thư mục "${dirName}"`);
  if (typeof t.name !== 'string' || !t.name) throw new Error('thiếu name');
  const cmd = t.cmd ?? ({} as Template['cmd']);
  const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const cat = CATS.includes(t.cat as TemplateCat) ? (t.cat as TemplateCat) : 'ot';
  return {
    id: t.id,
    name: t.name,
    cat,
    lang: str(t.lang, 'Bất kỳ'),
    ver: str(t.ver),
    ab: str(t.ab, t.name.slice(0, 2)),
    color: str(t.color, '#9a96a6'),
    detect: t.detect && typeof t.detect === 'object' ? t.detect : { fallback: true },
    detectLabel: str(t.detectLabel, '—'),
    cmd: { dev: str(cmd.dev, '—'), build: str(cmd.build, '—'), test: str(cmd.test, '—'), lint: str(cmd.lint, '—') },
    rules: list(t.rules),
    protect: list(t.protect),
    docs: list(t.docs).length ? list(t.docs) : ['00', '01', '02', '09'],
    agents: list(t.agents).length ? list(t.agents) : [cat === 'be' ? 'be-dev' : 'fe-dev', 'reviewer', 'tester'],
    src: Array.isArray(t.src)
      ? t.src
          .filter((s): s is SrcNode => !!s && typeof s === 'object' && typeof (s as SrcNode).path === 'string')
          .map((s) => ({ depth: Number(s.depth) || 0, path: s.path, note: str(s.note) }))
      : [],
    ...(t.custom && { custom: true }),
  };
}

/** Đọc mọi mẫu; mẫu hỏng JSON thì ghi log và bỏ qua */
export async function loadTemplates(): Promise<Template[]> {
  await seedTemplates();
  const dir = templatesDir();
  const out: Template[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
    const file = path.join(dir, entry.name, 'template.json');
    try {
      out.push(parseTemplate(JSON.parse(await readFile(file, 'utf8')), entry.name));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue;
      console.warn(`[std] Bỏ qua mẫu ${entry.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const order = (t: Template) => CATS.indexOf(t.cat) * 1000 + (t.id === 'min' ? 999 : 0);
  return out.sort((a, b) => order(a) - order(b));
}

export async function getTemplate(id: string): Promise<Template | null> {
  return (await loadTemplates()).find((t) => t.id === id) ?? null;
}

/** Nội dung một file trong vibe/ của mẫu; không có thì lấy ở _common/ */
async function vibeFile(t: Template, rel: string): Promise<string | null> {
  const dir = templatesDir();
  for (const p of [path.join(dir, t.id, 'vibe', rel), path.join(dir, '_common', rel)]) {
    try {
      return await readFile(p, 'utf8');
    } catch {
      // thử chỗ tiếp theo
    }
  }
  return null;
}

export interface RenderVars {
  repoName: string;
}

/** Thay {{repoName}}, {{cmd.*}}, {{agentDev}}, {{tpl.*}}, khối {{#rules}}…{{.}}…{{/rules}} */
export function render(text: string, t: Template, vars: RenderVars): string {
  const agentDev = t.agents.find((a) => a.endsWith('-dev')) ?? 'dev';
  const withRules = text.replace(/\{\{#rules\}\}([\s\S]*?)\{\{\/rules\}\}/g, (_m, body: string) =>
    t.rules.map((r) => body.replace(/\{\{\.\}\}/g, r)).join(''),
  );
  return withRules.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, key: string) => {
    if (key === 'repoName') return vars.repoName;
    if (key === 'agentDev') return agentDev;
    if (key.startsWith('cmd.')) return t.cmd[key.slice(4) as keyof Template['cmd']] ?? m;
    if (key.startsWith('tpl.')) {
      const v = t[key.slice(4) as keyof Template];
      return typeof v === 'string' ? v : m;
    }
    return m;
  });
}

/** CLAUDE.md sinh từ mẫu; mẫu không có CLAUDE.md.tpl thì dựng từ template.json */
export async function renderClaudeMd(t: Template, repoName: string): Promise<string> {
  const tpl = await vibeFile(t, 'CLAUDE.md.tpl');
  if (tpl) return ensureNewline(render(tpl, t, { repoName }));
  const top = t.src.filter((s) => s.depth === 0).slice(0, 5);
  const cmd = (label: string, v: string) => (v && v !== '—' ? [`- ${label}: \`${v}\``] : []);
  const lines = [
    `# ${repoName}`,
    '',
    '## Stack',
    `- ${t.name}${t.ver ? ` (${t.ver})` : ''}, ${t.lang}`,
    '',
    '## Lệnh',
    ...cmd('Chạy dev', t.cmd.dev),
    ...cmd('Build', t.cmd.build),
    ...cmd('Test', t.cmd.test),
    ...cmd('Lint', t.cmd.lint),
    '',
    '## Cấu trúc',
    ...top.map((s) => `- \`${s.path}\`${s.note ? ` ${s.note}` : ''}`),
    '',
    '## Quy tắc',
    '- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code',
    ...t.rules.map((r) => `- ${r}`),
    `- Không commit .env${t.protect.filter((p) => p !== '.env').length ? `, không sửa ${t.protect.filter((p) => p !== '.env').join(', ')}` : ''}`,
    '',
    '## Khi xong việc',
    '- Chạy test và lint, sửa hết lỗi rồi mới báo xong',
  ];
  return `${lines.join('\n')}\n`;
}

const ensureNewline = (s: string) => (s.endsWith('\n') ? s : `${s}\n`);

/** Nội dung file vibe theo đường dẫn trong repo (CLAUDE.md, .claude/..., docs/...) */
export async function renderVibeFile(t: Template, rel: string, repoName: string): Promise<string | null> {
  if (rel === 'CLAUDE.md') return renderClaudeMd(t, repoName);
  if (rel === '.claude/settings.json') {
    const tpl = await vibeFile(t, 'settings.json.tpl');
    return tpl ? settingsJson(render(tpl, t, { repoName })) : null;
  }
  const command = /^\.claude\/commands\/([\w-]+)\.md$/.exec(rel);
  if (command) {
    const tpl = await vibeFile(t, `commands/${command[1]}.md`);
    return tpl ? ensureNewline(render(tpl, t, { repoName })) : null;
  }
  const agent = /^\.claude\/agents\/([\w-]+)\.md$/.exec(rel);
  if (agent) {
    const name = agent[1];
    const tpl = name.endsWith('-dev') ? await vibeFile(t, 'agents/dev.md.tpl') : await vibeFile(t, `agents/${name}.md`);
    return tpl ? ensureNewline(render(tpl, t, { repoName })) : null;
  }
  if (rel.startsWith('docs/')) {
    const tpl = await vibeFile(t, rel);
    return tpl ? ensureNewline(render(tpl, t, { repoName })) : null;
  }
  return null;
}

/** Bỏ các quyền có lệnh "—" (mẫu không có lệnh đó) để settings.json không chứa Bash(—) */
function settingsJson(text: string): string {
  try {
    const data = JSON.parse(text) as { permissions?: { allow?: string[]; deny?: string[] } };
    if (data.permissions?.allow) data.permissions.allow = data.permissions.allow.filter((p) => !/\(\s*—\s*\)/.test(p));
    return `${JSON.stringify(data, null, 2)}\n`;
  } catch {
    return ensureNewline(text);
  }
}

/** Dòng gộp vào .gitignore cho file cá nhân của Claude Code */
export async function gitignoreLines(): Promise<string[]> {
  const text = (await readFile(path.join(templatesDir(), '_common', 'gitignore.append'), 'utf8').catch(() => '')) || '';
  const lines = text.split('\n').map((l) => l.trimEnd());
  return lines.length && lines.some((l) => l && !l.startsWith('#'))
    ? lines.filter((l, i) => l || i < lines.length - 1)
    : ['# Claude Code (file cá nhân)', 'CLAUDE.local.md', '.claude/settings.local.json'];
}

/** Nhân bản mẫu thành <id>-copy (thêm số nếu trùng) để tuỳ chỉnh */
export async function duplicateTemplate(id: string): Promise<Template> {
  const t = await getTemplate(id);
  if (!t) throw new Error('Không có mẫu này');
  const dir = templatesDir();
  let n = 1;
  let newId = `${id}-copy`;
  while (await exists(path.join(dir, newId))) newId = `${id}-copy${++n}`;
  await cp(path.join(dir, id), path.join(dir, newId), { recursive: true });
  const copy: Template = { ...t, id: newId, name: `${t.name} (bản sao)`, custom: true };
  await writeFile(path.join(dir, newId, 'template.json'), `${JSON.stringify(copy, null, 2)}\n`);
  return copy;
}

/** Lưu một mẫu mới do người dùng tạo (từ repo) */
export async function saveNewTemplate(t: Template, files: Record<string, string>): Promise<Template> {
  const dir = templatesDir();
  let newId = t.id;
  let n = 1;
  while (await exists(path.join(dir, newId))) newId = `${t.id}-${++n}`;
  const out = { ...t, id: newId, custom: true };
  await mkdir(path.join(dir, newId, 'vibe'), { recursive: true });
  await writeFile(path.join(dir, newId, 'template.json'), `${JSON.stringify(out, null, 2)}\n`);
  for (const [rel, text] of Object.entries(files)) {
    const to = path.join(dir, newId, 'vibe', rel);
    await mkdir(path.dirname(to), { recursive: true });
    await writeFile(to, text);
  }
  return out;
}
