import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { type DetectHit, detectStack, listFiles, SKIP_DIRS } from './detect.ts';
import { currentBranch, git, gitRoot } from './git.ts';
import { COMMANDS, DOC_FILES, gitignoreLines, renderClaudeMd, renderVibeFile, type Template } from './templates.ts';

// Quét một repo theo 13 luật (mục 3 của docs/features/chuan-hoa-repo) và chấm điểm.
// Mỗi mục kèm các thao tác (ops) sẽ làm khi áp dụng; xem trước và áp dụng dùng chung ops này.

export type ItemType = 'add' | 'move' | 'fix' | 'ok' | 'extra';

export type Op =
  | { op: 'create'; path: string; content: string }
  | { op: 'move'; from: string; to: string }
  | { op: 'append'; path: string; lines: string[] }
  | { op: 'gitignore'; path: string; lines: string[] }
  | { op: 'json-merge'; path: string; deny: string[] }
  | { op: 'split'; path: string; content: string; moves: { title: string; to: string; text: string }[] };

export interface ScanItem {
  id: string;
  type: ItemType;
  path: string;
  to?: string;
  reason: string;
  /** Cần người hiểu nội dung: không có checkbox, không sửa tự động */
  manual?: boolean;
  /** CLAUDE.md quá dài: tách sang docs */
  split?: boolean;
  defaultSelected: boolean;
  fileCount?: number;
  /** Mục Cần bạn do code tham chiếu thư mục (mục 4.2): file:dòng tìm thấy */
  codeRefs?: string[];
  /** Thao tác khi áp dụng (chỉ dùng ở server) */
  ops?: Op[];
}

export interface ScanResult {
  repo: string;
  name: string;
  branch: string | null;
  isGit: boolean;
  templateId: string;
  /** true = người dùng tự chọn mẫu (Đổi mẫu), false = nhận diện */
  templatePinned: boolean;
  detectReason: string;
  others: DetectHit[];
  score: number;
  items: ScanItem[];
  scannedAt: string;
  error?: string;
}

export const ADDED_MARK = '<!-- vibe:added -->';
export const MAX_CLAUDE_LINES = 300;

const SECTIONS: { key: string; title: string; re: RegExp }[] = [
  { key: 'stack', title: 'Stack', re: /stack|công nghệ|tech/i },
  { key: 'cmd', title: 'Lệnh', re: /^lệnh|commands?|scripts?|cách chạy|chạy|build|run/i },
  { key: 'rules', title: 'Quy tắc', re: /quy tắc|rules?|conventions?|quy ước|guidelines?/i },
  { key: 'done', title: 'Khi xong việc', re: /khi xong|xong việc|definition of done|\bdone\b|hoàn thành|checklist/i },
];

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

interface Heading {
  level: number;
  title: string;
  line: number;
}

/** Các tiêu đề markdown (bỏ qua trong khối ```) */
export function headings(text: string): Heading[] {
  const out: Heading[] = [];
  let fence = false;
  text.split('\n').forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) return;
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) out.push({ level: m[1].length, title: m[2], line: i });
  });
  return out;
}

/** Các khối ## trong file: tiêu đề, dòng bắt đầu / kết thúc (không gồm) */
export function sections(text: string): { title: string; start: number; end: number }[] {
  const lines = text.split('\n');
  const hs = headings(text).filter((h) => h.level === 2);
  return hs.map((h, i) => ({ title: h.title, start: h.line, end: i + 1 < hs.length ? hs[i + 1].line : lines.length }));
}

const countLines = (text: string) => (text.endsWith('\n') ? text.split('\n').length - 1 : text.split('\n').length);

/** Lấy nguyên khối "## <title>" từ CLAUDE.md sinh theo mẫu */
function sectionOf(text: string, re: RegExp): string[] {
  const lines = text.split('\n');
  const s = sections(text).find((x) => re.test(x.title));
  if (!s) return [];
  const block = lines.slice(s.start, s.end);
  while (block.length && !block.at(-1)!.trim()) block.pop();
  return block;
}

/** Lệnh viết trong `...` ở mục Lệnh của CLAUDE.md */
export function commandsIn(text: string): string[] {
  const s = sections(text).find((x) => SECTIONS[1].re.test(x.title));
  if (!s) return [];
  const block = text.split('\n').slice(s.start + 1, s.end).join('\n');
  const out = new Set<string>();
  for (const m of block.matchAll(/`([^`\n]+)`/g)) {
    const c = m[1].trim();
    if (c && c !== '—' && /^[\w./-]/.test(c)) out.add(c);
  }
  return [...out];
}

const runFile = promisify(execFile);

/** Lệnh có chạy được không: chỉ kiểm tra chương trình / script có tồn tại, không chạy lệnh của repo */
async function commandProblem(root: string, cmd: string, scripts: Record<string, string> | null): Promise<string | null> {
  const first = cmd.split(/\s*(?:&&|\|\||;)\s*/)[0];
  const words = first.split(/\s+/);
  const prog = words[0];
  if (/^(npm|pnpm|yarn|bun)$/.test(prog)) {
    const script = words[1] === 'run' ? words[2] : words[1] && !['install', 'i', 'ci', 'test', 'start', 'exec', 'x'].includes(words[1]) ? words[1] : words[1] === 'test' || words[1] === 'start' ? words[1] : null;
    if (script && scripts && !(script in scripts)) return `\`${cmd}\`: package.json không có script "${script}"`;
    if (script && !scripts) return `\`${cmd}\`: không có package.json`;
  }
  if (prog.startsWith('./') || prog.startsWith('../')) {
    return (await exists(path.join(root, prog))) ? null : `\`${cmd}\`: không có file ${prog}`;
  }
  if (prog === 'npx') return null;
  try {
    await runFile('/bin/sh', ['-c', 'command -v "$1"', 'sh', prog], { timeout: 10_000 });
    return null;
  } catch {
    return `\`${cmd}\`: máy không có lệnh ${prog}`;
  }
}

/** Công cụ hay bị bỏ: docs/02 còn nhắc tới mà package.json không còn */
const OLD_TOOLS: { word: RegExp; label: string; dep: string[]; unless?: string }[] = [
  { word: /\bwebpack\b/i, label: 'Webpack', dep: ['webpack'], unless: 'vite' },
  { word: /\bcreate-react-app\b|\breact-scripts\b|\bCRA\b/, label: 'Create React App', dep: ['react-scripts'] },
  { word: /\btslint\b/i, label: 'TSLint', dep: ['tslint'] },
  { word: /\benzyme\b/i, label: 'Enzyme', dep: ['enzyme'] },
  { word: /\bgulp\b/i, label: 'Gulp', dep: ['gulp'] },
  { word: /\bgrunt\b/i, label: 'Grunt', dep: ['grunt'] },
  { word: /\bkarma\b/i, label: 'Karma', dep: ['karma'] },
  { word: /\bprotractor\b/i, label: 'Protractor', dep: ['protractor'] },
  { word: /\bjest\b/i, label: 'Jest', dep: ['jest', 'ts-jest'], unless: 'vitest' },
];

/** Đếm route trong code backend (ước lượng, để so với docs/03) */
async function countRoutes(root: string, isGit: boolean): Promise<number | null> {
  if (!isGit) return null;
  const re =
    '(\\b(app|router|api|r|e|g)\\.(get|post|put|patch|delete)\\(|@(Get|Post|Put|Patch|Delete)(Mapping)?\\(|\\[Http(Get|Post|Put|Patch|Delete)|Route::(get|post|put|patch|delete)\\(|\\.(GET|POST|PUT|PATCH|DELETE)\\()';
  try {
    // literal: false để các pathspec loại trừ (:!docs) có tác dụng
    const out = await git(root, ['grep', '-c', '-I', '-E', re, '--', '.', ':!docs', ':!*test*', ':!*spec*', ':!*.md'], { readOnly: true, literal: false });
    return out.split('\n').reduce((n, l) => n + (Number(l.split(':').pop()) || 0), 0);
  } catch (err) {
    // git grep thoát 1 khi không có kết quả
    return (err as { code?: number }).code === 1 ? 0 : null;
  }
}

/** Code có tham chiếu thư mục tài liệu cũ không (mục 4.2) */
async function codeRefsTo(root: string, dir: string, isGit: boolean): Promise<string[]> {
  if (!isGit) return [];
  try {
    const out = await git(
      root,
      ['grep', '-n', '-I', '-F', '-e', `${dir}/`, '--', '.', `:!${dir}`, ':!docs', ':!.claude', ':!CLAUDE.md', ':!node_modules', ':!bin', ':!obj', ':!dist'],
      { readOnly: true, literal: false },
    );
    return out
      .split('\n')
      .filter(Boolean)
      .slice(0, 20)
      .map((l) => {
        const [file, line, ...rest] = l.split(':');
        return `${file}:${line}  ${rest.join(':').trim().slice(0, 120)}`;
      });
  } catch {
    return [];
  }
}

const DOC_EXT = /\.(txt|docx?|pdf|rtf|odt|pages|xlsx?|pptx?|key)$/i;
const KEEP_FILES = /^(requirements.*\.txt|robots\.txt|CMakeLists\.txt|LICENSE.*|COPYING.*|NOTICE.*|third[-_]party.*\.txt|constraints.*\.txt)$/i;
const OLD_DIR = /^(old|bak|backup|archive|tmp|temp)([-_ .].*)?$|[-_ .](old|bak|backup|archive)$/i;

interface ScanCtx {
  root: string;
  name: string;
  t: Template;
  isGit: boolean;
  entries: { name: string; dir: boolean }[];
  pkg: { scripts?: Record<string, string>; deps: Record<string, string> } | null;
}

async function readPkg(root: string): Promise<ScanCtx['pkg']> {
  try {
    const p = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
    return { scripts: p.scripts ?? {}, deps: { ...p.devDependencies, ...p.dependencies } };
  } catch {
    return null;
  }
}

const readText = (root: string, rel: string) => readFile(path.join(root, rel), 'utf8').catch(() => null);

async function listDir(root: string, rel: string): Promise<string[]> {
  return (await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => [])).filter((e) => e.isFile()).map((e) => e.name);
}

async function countFilesIn(root: string, rel: string): Promise<number> {
  let n = 0;
  const walk = async (p: string) => {
    for (const e of await readdir(path.join(root, p), { withFileTypes: true }).catch(() => [])) {
      if (e.isDirectory()) await walk(`${p}/${e.name}`);
      else n++;
      if (n > 999) return;
    }
  };
  await walk(rel);
  return n;
}

/** Quét: trả các mục theo 13 luật. pinned = mẫu người dùng chọn, không nhận diện lại */
export async function scanRepo(root: string, templates: Template[], pinned?: string | null): Promise<ScanResult> {
  const name = path.basename(root);
  const isGit = (await gitRoot(root)) !== null;
  const branch = isGit ? await currentBranch(root) : null;
  const files = await listFiles(root);
  const detected = await detectStack(root, templates, files);
  const t = templates.find((x) => x.id === pinned) ?? templates.find((x) => x.id === detected.best.templateId) ?? templates[0];
  const entries = (await readdir(root, { withFileTypes: true })).map((e) => ({ name: e.name, dir: e.isDirectory() }));
  const ctx: ScanCtx = { root, name, t, isGit, entries, pkg: await readPkg(root) };
  const items: ScanItem[] = [];
  const add = (it: Omit<ScanItem, 'defaultSelected'> & { defaultSelected?: boolean }) =>
    items.push({ ...it, defaultSelected: it.defaultSelected ?? (!it.manual && (it.type === 'add' || it.type === 'move' || it.type === 'fix')) });

  await claudeRules(ctx, add);
  await settingsRule(ctx, add);
  await commandsRule(ctx, add);
  await agentsRule(ctx, add);
  await docsRules(ctx, add);
  await gitignoreRule(ctx, add);
  extraRule(ctx, add);
  for (const it of items) {
    if (it.type === 'extra' && it.fileCount == null && ctx.entries.find((e) => e.name === it.path.replace(/\/$/, ''))?.dir) {
      it.fileCount = await countFilesIn(root, it.path.replace(/\/$/, ''));
    }
  }

  const counted = items.filter((i) => i.type !== 'extra');
  const ok = counted.filter((i) => i.type === 'ok').length;
  const score = counted.length ? Math.round((ok / counted.length) * 10) : 10;
  return {
    repo: root,
    name,
    branch,
    isGit,
    templateId: t.id,
    templatePinned: Boolean(pinned && t.id === pinned),
    detectReason: pinned && t.id === pinned && pinned !== detected.best.templateId ? 'Bạn chọn mẫu này' : detected.best.reason,
    others: detected.others,
    score,
    items,
    scannedAt: new Date().toISOString(),
  };
}

type Adder = (it: Omit<ScanItem, 'defaultSelected'> & { defaultSelected?: boolean }) => void;

// ---- Luật 1–4: CLAUDE.md ----

async function claudeRules(ctx: ScanCtx, add: Adder): Promise<void> {
  const { root, t, name, entries, pkg } = ctx;
  const exact = entries.find((e) => !e.dir && e.name === 'CLAUDE.md');
  const variant = exact ? null : entries.find((e) => !e.dir && e.name.toLowerCase() === 'claude.md');
  const rendered = await renderClaudeMd(t, name);
  if (!exact && !variant) {
    add({ id: 'claude', type: 'add', path: 'CLAUDE.md', reason: 'Repo chưa có CLAUDE.md, Claude không biết lệnh và quy tắc của repo.', ops: [{ op: 'create', path: 'CLAUDE.md', content: rendered }] });
    return;
  }
  const sourceName = exact ? 'CLAUDE.md' : variant!.name;
  const text = (await readText(root, sourceName)) ?? '';
  const problems: string[] = [];
  if (variant) {
    add({
      id: 'claude-case',
      type: 'move',
      path: variant.name,
      to: 'CLAUDE.md',
      reason: 'Sai hoa thường. Claude Code chỉ đọc đúng tên CLAUDE.md, trên Linux và CI sẽ không thấy.',
      ops: [{ op: 'move', from: variant.name, to: 'CLAUDE.md' }],
    });
  }

  // Luật 2: đủ mục
  const titles = headings(text).map((h) => h.title);
  const missing = SECTIONS.filter((s) => !titles.some((x) => s.re.test(x)));
  if (missing.length) {
    const lines: string[] = [];
    for (const s of missing) {
      let block = sectionOf(rendered, s.re);
      // Lệnh lấy từ mẫu; "npm run x" chỉ giữ khi package.json có script x
      if (s.key === 'cmd') {
        block = block.filter((l) => {
          const script = /`npm run ([\w:-]+)`/.exec(l)?.[1];
          return !script || Boolean(pkg?.scripts && script in pkg.scripts);
        });
      }
      if (!block.length) block = [`## ${s.title}`, '- (điền)'];
      lines.push(...(lines.length ? [''] : []), ...block);
    }
    add({
      id: 'claude-sections',
      type: 'fix',
      path: 'CLAUDE.md',
      reason: `Thiếu mục ${missing.map((s) => `"${s.title}"`).join(', ')}.${missing.some((s) => s.key === 'cmd') ? ' Claude không biết chạy test bằng gì.' : ''}`,
      ops: [{ op: 'append', path: 'CLAUDE.md', lines }],
    });
    problems.push('sections');
  }

  // Luật 3: quá dài → tách sang docs
  const total = countLines(text);
  if (total > MAX_CLAUDE_LINES) {
    const plan = splitPlan(text, t);
    if (plan.moves.length) {
      add({
        id: 'claude-split',
        type: 'fix',
        path: 'CLAUDE.md',
        split: true,
        reason: `Dài ${total} dòng, Claude đọc tốn token mỗi phiên. Nên tách ${plan.moves.map((m) => `"${m.title}"`).join(', ')} sang docs/.`,
        ops: [{ op: 'split', path: 'CLAUDE.md', content: plan.content, moves: plan.moves }],
      });
    } else {
      add({ id: 'claude-split', type: 'fix', path: 'CLAUDE.md', manual: true, reason: `Dài ${total} dòng nhưng không có mục dài để tách tự động. Nên rút gọn tay.` });
    }
    problems.push('long');
  }

  // Luật 4: lệnh chạy được
  const cmds = commandsIn(text);
  const bad: string[] = [];
  for (const c of cmds) {
    const p = await commandProblem(root, c, pkg?.scripts ?? null);
    if (p) bad.push(p);
  }
  if (bad.length) {
    add({ id: 'claude-cmds', type: 'fix', path: 'CLAUDE.md', manual: true, reason: `Lệnh không chạy được: ${bad.join('; ')}.` });
    problems.push('cmds');
  }

  if (!problems.length && exact) {
    add({ id: 'claude', type: 'ok', path: 'CLAUDE.md', reason: `${total} dòng, đủ mục${cmds.length ? `, ${cmds.length} lệnh đều có` : ''}.` });
  }
}

/** Kế hoạch tách CLAUDE.md: chuyển nguyên văn các mục ## dài (trừ 4 mục chính) sang docs */
export function splitPlan(text: string, t: Template): { content: string; moves: { title: string; to: string; text: string }[] } {
  const lines = text.split('\n');
  // Bốn mục chính phải ở lại CLAUDE.md; "Quy ước đặt tên" hay "Kiến trúc" thì được tách
  const core = [/^stack\b/i, /^(lệnh|commands?|scripts?)\b/i, /^(quy tắc|rules)\b/i, /^(khi xong việc|definition of done)/i];
  const secs = sections(text).filter((s) => s.end - s.start > 30 && !core.some((re) => re.test(s.title)));
  const docFor = (title: string) => {
    if (/quy ước|convention|đặt tên|naming|style|coding|lint|format/i.test(title)) return DOC_FILES['02'];
    if (/api|endpoint/i.test(title) && t.docs.includes('03')) return DOC_FILES['03'];
    if (/data|dữ liệu|database|db|bảng|model|schema/i.test(title) && t.docs.includes('05')) return DOC_FILES['05'];
    if (/ui|giao diện|màu|component/i.test(title) && t.docs.includes('04')) return DOC_FILES['04'];
    return DOC_FILES['01'];
  };
  const moves = secs.map((s) => ({
    title: s.title.replace(/\s*\(\d+ dòng\)\s*$/, ''),
    to: `docs/${docFor(s.title)}`,
    text: lines.slice(s.start, s.end).join('\n').replace(/\n+$/, ''),
  }));
  const out: string[] = [];
  let i = 0;
  for (const s of secs) {
    out.push(...lines.slice(i, s.start));
    const m = moves[secs.indexOf(s)];
    out.push(`## ${m.title}`, `Xem @${m.to}`, '');
    i = s.end;
  }
  out.push(...lines.slice(i));
  return { content: out.join('\n'), moves };
}

// ---- Luật 5: .claude/settings.json ----

const DENY_ENV = ['Read(./.env)', 'Read(./.env.*)'];
const DENY_PUSH = ['Bash(git push *)'];

async function settingsRule(ctx: ScanCtx, add: Adder): Promise<void> {
  const rel = '.claude/settings.json';
  const text = await readText(ctx.root, rel);
  if (text === null) {
    const content = (await renderVibeFile(ctx.t, rel, ctx.name)) ?? `${JSON.stringify({ permissions: { deny: [...DENY_ENV, ...DENY_PUSH] } }, null, 2)}\n`;
    add({ id: 'settings', type: 'add', path: rel, reason: 'Chưa giới hạn quyền: Claude có thể đọc .env và tự push.', ops: [{ op: 'create', path: rel, content }] });
    return;
  }
  let deny: string[];
  try {
    const data = JSON.parse(text) as { permissions?: { deny?: unknown } };
    deny = Array.isArray(data.permissions?.deny) ? (data.permissions.deny as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  } catch {
    add({ id: 'settings', type: 'fix', path: rel, manual: true, reason: 'File không phải JSON hợp lệ, cần sửa tay.' });
    return;
  }
  const hasEnv = deny.some((d) => /^Read\(\.?\/?\.env/.test(d));
  const hasPush = deny.some((d) => /^Bash\(git push/.test(d));
  if (hasEnv && hasPush) {
    add({ id: 'settings', type: 'ok', path: rel, reason: 'Đã cấm đọc .env, cấm push.' });
    return;
  }
  const need = [...(hasEnv ? [] : DENY_ENV), ...(hasPush ? [] : DENY_PUSH)];
  add({
    id: 'settings',
    type: 'fix',
    path: rel,
    reason: `Chưa ${[!hasEnv && 'cấm đọc .env', !hasPush && 'cấm tự push'].filter(Boolean).join(', ')}.`,
    ops: [{ op: 'json-merge', path: rel, deny: need }],
  });
}

// ---- Luật 6: .claude/commands/ ----

async function commandsRule(ctx: ScanCtx, add: Adder): Promise<void> {
  const { root, entries, t, name } = ctx;
  const have = new Set((await listDir(root, '.claude/commands')).map((f) => f.replace(/\.md$/, '')));
  const missing = COMMANDS.filter((c) => !have.has(c));
  if (!missing.length) {
    add({ id: 'commands', type: 'ok', path: '.claude/commands/', reason: `${COMMANDS.length}/${COMMANDS.length} lệnh.` });
    return;
  }
  // Nằm sai chỗ: commands/ hoặc claude-commands/ ở gốc, chỉ chứa .md
  if (!have.size) {
    for (const dirName of ['claude-commands', 'commands']) {
      if (!entries.some((e) => e.dir && e.name === dirName)) continue;
      const inside = await readdir(path.join(root, dirName), { withFileTypes: true }).catch(() => []);
      if (!inside.length || !inside.every((e) => e.isFile() && e.name.endsWith('.md'))) continue;
      add({
        id: 'commands-move',
        type: 'move',
        path: `${dirName}/`,
        to: '.claude/commands/',
        fileCount: inside.length,
        reason: 'Claude Code chỉ đọc slash command trong .claude/commands/.',
        ops: [{ op: 'move', from: dirName, to: '.claude/commands' }],
      });
      return;
    }
  }
  const ops: Op[] = [];
  for (const c of missing) {
    const rel = `.claude/commands/${c}.md`;
    const content = await renderVibeFile(t, rel, name);
    if (content) ops.push({ op: 'create', path: rel, content });
  }
  if (missing.length === COMMANDS.length) {
    add({ id: 'commands', type: 'add', path: `.claude/commands/ (${missing.length} file)`, fileCount: missing.length, reason: missing.join(', '), ops });
  } else {
    for (const op of ops) {
      const c = path.basename((op as { path: string }).path, '.md');
      add({ id: `command-${c}`, type: 'add', path: (op as { path: string }).path, reason: `Chưa có lệnh /${c}.`, ops: [op] });
    }
  }
}

// ---- Luật 7: .claude/agents/ ----

const AGENT_REASON: Record<string, string> = {
  'fe-dev': 'Chưa có subagent frontend.',
  'be-dev': 'Chưa có subagent backend.',
  reviewer: 'Chưa có subagent soát code.',
  tester: 'Chưa có subagent viết test.',
};

async function agentsRule(ctx: ScanCtx, add: Adder): Promise<void> {
  const { root, t, name } = ctx;
  const have = new Set((await listDir(root, '.claude/agents')).map((f) => f.replace(/\.md$/, '')));
  const missing = t.agents.filter((a) => !have.has(a));
  if (!missing.length) {
    add({ id: 'agents', type: 'ok', path: '.claude/agents/', reason: t.agents.join(', ') });
    return;
  }
  const ops: Op[] = [];
  for (const a of missing) {
    const rel = `.claude/agents/${a}.md`;
    const content = await renderVibeFile(t, rel, name);
    if (content) ops.push({ op: 'create', path: rel, content });
  }
  if (missing.length === t.agents.length && !have.size) {
    add({ id: 'agents', type: 'add', path: `.claude/agents/ (${missing.length} file)`, fileCount: missing.length, reason: missing.join(', '), ops });
  } else {
    for (const op of ops) {
      const a = path.basename((op as { path: string }).path, '.md');
      add({ id: `agent-${a}`, type: 'add', path: (op as { path: string }).path, reason: AGENT_REASON[a] ?? `Chưa có subagent ${a}.`, ops: [op] });
    }
  }
}

// ---- Luật 8–11, 13: docs/ ----

async function docsRules(ctx: ScanCtx, add: Adder): Promise<void> {
  const { root, entries, t, name, isGit, pkg } = ctx;
  const realDocs = entries.find((e) => e.dir && e.name === 'docs');
  const wrong = realDocs ? null : entries.find((e) => e.dir && ['Docs', 'DOCS', 'doc', 'documentation'].includes(e.name));
  /** Thư mục đang chứa tài liệu (có thể là tên sai) */
  let docsDir = 'docs';
  /** Chuyển thư mục bị chặn vì code tham chiếu: các file docs không tạo tự động được */
  let blocked = false;
  if (wrong) {
    docsDir = wrong.name;
    const refs = await codeRefsTo(root, wrong.name, isGit);
    const n = await countFilesIn(root, wrong.name);
    if (refs.length) {
      blocked = true;
      add({
        id: 'docs-move',
        type: 'move',
        path: `${wrong.name}/`,
        to: 'docs/',
        manual: true,
        fileCount: n,
        codeRefs: refs,
        reason: `Code đang tham chiếu ${wrong.name}/ (${refs.length} chỗ). Chuyển thư mục sẽ làm code đọc sai đường dẫn.`,
      });
    } else {
      add({
        id: 'docs-move',
        type: 'move',
        path: `${wrong.name}/`,
        to: 'docs/',
        fileCount: n,
        reason: `${wrong.name === 'Docs' || wrong.name === 'DOCS' ? 'Sai hoa thường' : 'Sai tên thư mục'}. Trên Linux và CI, @docs/... trong CLAUDE.md không tìm thấy.`,
        ops: [{ op: 'move', from: wrong.name, to: 'docs' }],
      });
    }
  }

  const routes = t.cat === 'be' ? await countRoutes(root, isGit) : null;
  for (const code of t.docs) {
    const file = DOC_FILES[code];
    if (!file) continue;
    const rel = `docs/${file}`;
    const text = await readText(root, `${docsDir}/${file}`);
    if (text === null) {
      if (blocked) {
        add({ id: `doc-${code}`, type: 'add', path: rel, manual: true, reason: `Chưa có. Chờ chuyển ${docsDir}/ → docs/ trước.` });
        continue;
      }
      const content = (await renderVibeFile(t, rel, name)) ?? `# ${file.replace(/^\d+_|\.md$/g, '').replace(/_/g, ' ')}\n`;
      add({ id: `doc-${code}`, type: 'add', path: rel, reason: DOC_REASON[code] ?? 'Chưa có.', ops: [{ op: 'create', path: rel, content }] });
      continue;
    }
    const issues: string[] = [];
    const todos = (text.match(/\bTODO\b/g) ?? []).length;
    if (todos) issues.push(`Còn ${todos} chỗ TODO`);
    // Khung mẫu chưa điền: có heading nên đủ dòng, nhưng chưa có nội dung thật
    const blanks = text.split('(điền)').length - 1;
    if (blanks) issues.push(`Còn ${blanks} chỗ (điền) chưa viết`);
    const nonEmpty = text.split('\n').filter((l) => l.trim()).length;
    if (nonEmpty < 5) issues.push('Gần như rỗng');
    if (code === '02' && pkg) {
      for (const tool of OLD_TOOLS) {
        // Có "unless" thì chỉ báo khi repo đã dùng công cụ thay thế (vd. nhắc Webpack khi đã dùng Vite)
        if (tool.word.test(text) && !tool.dep.some((d) => d in pkg.deps) && (!tool.unless || tool.unless in pkg.deps)) {
          issues.push(`Còn nhắc ${tool.label}, repo không còn dùng${tool.unless && tool.unless in pkg.deps ? ` (đã dùng ${tool.unless === 'vite' ? 'Vite' : 'Vitest'})` : ''}`);
        }
      }
    }
    let okNote = '';
    if (code === '03' && routes !== null) {
      const listed = (text.match(/\b(GET|POST|PUT|PATCH|DELETE)\s+\//g) ?? []).length;
      if (listed && listed !== routes) issues.push(`Ghi ${listed} endpoint, code có khoảng ${routes}`);
      else if (listed) okNote = `Khớp ${listed}/${routes} endpoint trong code.`;
    }
    if (issues.length) add({ id: `doc-${code}`, type: 'fix', path: rel, manual: true, reason: `${issues.join('. ')}.` });
    else add({ id: `doc-${code}`, type: 'ok', path: rel, reason: okNote || `${nonEmpty} dòng nội dung.` });
  }

  for (const [id, rel, why] of [
    ['tpl-tasks', 'docs/tasks/_TEMPLATE.md', '/task cần file mẫu này.'],
    ['tpl-features', 'docs/features/_TEMPLATE.md', '/document cần file mẫu này.'],
  ] as const) {
    const has = await exists(path.join(root, docsDir, rel.slice(5)));
    if (has) add({ id, type: 'ok', path: rel, reason: '' });
    else if (blocked) add({ id, type: 'add', path: rel, manual: true, reason: `Chưa có. Chờ chuyển ${docsDir}/ → docs/ trước.` });
    else {
      const content = (await renderVibeFile(t, rel, name)) ?? '';
      add({ id, type: 'add', path: rel, reason: why, ops: [{ op: 'create', path: rel, content }] });
    }
  }
}

const DOC_REASON: Record<string, string> = {
  '00': 'Chưa có mô tả sản phẩm: mục tiêu, người dùng, phạm vi.',
  '01': 'Chưa có kiến trúc. Tạo khung, nên nhờ Claude viết từ code sau đó.',
  '02': 'Chưa có quy ước code, reviewer không có gì để đối chiếu.',
  '03': 'Chưa có hợp đồng API.',
  '04': 'Chưa có hướng dẫn UI, Claude tự chọn màu và component.',
  '05': 'Chưa có mô hình dữ liệu.',
  '09': 'Chưa có chỗ ghi câu hỏi mở và giả định tạm.',
};

// ---- Luật 12: .gitignore ----

async function gitignoreRule(ctx: ScanCtx, add: Adder): Promise<void> {
  const all = await gitignoreLines();
  const wanted = all.filter((l) => l && !l.startsWith('#'));
  const text = await readText(ctx.root, '.gitignore');
  if (text === null) {
    add({ id: 'gitignore', type: 'add', path: '.gitignore', reason: 'Chưa có .gitignore cho file cá nhân của Claude Code.', ops: [{ op: 'create', path: '.gitignore', content: `${all.join('\n')}\n` }] });
    return;
  }
  const have = new Set(text.split('\n').map((l) => l.trim().replace(/^\//, '')));
  const missing = wanted.filter((l) => !have.has(l));
  if (!missing.length) {
    add({ id: 'gitignore', type: 'ok', path: '.gitignore', reason: 'Đã bỏ qua file cá nhân của Claude Code.' });
    return;
  }
  const comment = all.find((l) => l.startsWith('#'));
  add({
    id: 'gitignore',
    type: 'fix',
    path: '.gitignore',
    reason: missing.length === 1 ? `Thiếu ${missing[0]}.` : `Thiếu ${missing.length} dòng cho file cá nhân.`,
    ops: [{ op: 'gitignore', path: '.gitignore', lines: [...(comment && missing.length === wanted.length ? [comment] : []), ...missing] }],
  });
}

// ---- Không thuộc mẫu ----

function extraRule(ctx: ScanCtx, add: Adder): void {
  for (const e of ctx.entries) {
    if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
    if (e.dir && OLD_DIR.test(e.name)) {
      add({ id: `extra-${e.name}`, type: 'extra', path: `${e.name}/`, reason: 'Tài liệu / bản cũ. Có thể chuyển phần còn dùng vào docs/.' });
    } else if (!e.dir && DOC_EXT.test(e.name) && !KEEP_FILES.test(e.name)) {
      add({
        id: `extra-${e.name}`,
        type: 'extra',
        path: e.name,
        reason: /\.txt$/i.test(e.name) ? 'Ghi chú cũ. Có thể chuyển nội dung vào docs/09_OPEN_QUESTIONS.md.' : 'Tài liệu ngoài docs/. Giữ nguyên, Claude không đọc được file này.',
      });
    }
  }
}

/** Bỏ ops trước khi gửi cho trình duyệt */
export function publicResult(r: ScanResult): ScanResult {
  return { ...r, items: r.items.map(({ ops: _ops, ...rest }) => rest) };
}
