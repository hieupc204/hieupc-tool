import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { SKIP_DIRS } from './detect.ts';
import type { ScanResult } from './scan.ts';
import { COMMANDS, DOC_FILES, type Template } from './templates.ts';

// Tổng quan một repo: cây lớp vibe + mã nguồn của repo thật, đặt cạnh cấu trúc chuẩn của mẫu.
// Chỉ đọc, không ghi gì vào repo.

export type OverviewStatus =
  /** Có và đạt */
  | 'ok'
  /** Mẫu cần nhưng repo chưa có */
  | 'missing'
  /** Có nhưng chưa đạt (thiếu phần, sai nội dung) */
  | 'warn'
  /** Docs còn chỗ (điền) */
  | 'blank'
  /** Nằm sai chỗ, cần chuyển */
  | 'move'
  /** Mẫu gợi ý, repo không có (mã nguồn: không bắt buộc) */
  | 'absent'
  /** Repo có, mẫu không nói tới */
  | 'extra'
  /** Dòng ghi chú, không phải đường dẫn */
  | 'text';

export interface OverviewRow {
  depth: number;
  /** Tên hiện trên cây (có thể gồm vài cấp, vd. components/ui/) */
  name: string;
  /** Đường dẫn tương đối trong repo, để mở file; không có với dòng mẫu/thư mục */
  file?: string;
  dir: boolean;
  status: OverviewStatus;
  note: string;
}

export interface RepoOverview {
  templateId: string;
  templateName: string;
  vibe: OverviewRow[];
  src: OverviewRow[];
}

const PLACEHOLDER = '(điền)';
/** Dòng mẫu kiểu <feature>/, <module>/: chỉ một thư mục con bất kỳ */
const isPattern = (p: string) => /^<[^>]+>\/?$/.test(p);
/** Dòng mẫu không phải đường dẫn, vd. "(giữ nguyên code hiện có)" */
const isText = (p: string) => /\s/.test(p);
const MAX_EXTRA = 40;

async function kindOf(full: string): Promise<'dir' | 'file' | null> {
  try {
    return (await stat(full)).isDirectory() ? 'dir' : 'file';
  } catch {
    return null;
  }
}

async function list(full: string): Promise<{ name: string; dir: boolean }[]> {
  try {
    const entries = await readdir(full, { withFileTypes: true });
    return entries.map((e) => ({ name: e.name, dir: e.isDirectory() })).sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
  } catch {
    return [];
  }
}

const countLines = (text: string) => text.split('\n').filter((l) => l.trim()).length;

async function vibeRows(root: string, t: Template, r: ScanResult): Promise<OverviewRow[]> {
  const rows: OverviewRow[] = [];
  /** Lý do của mục quét theo đường dẫn (mục chưa đạt / thiếu) */
  const issue = (p: string) => r.items.find((i) => i.path === p && (i.type === 'fix' || i.type === 'add'));

  for (const m of r.items.filter((i) => i.type === 'move')) {
    rows.push({ depth: 0, name: `${m.path} → ${m.to ?? ''}`, dir: m.path.endsWith('/') || !path.extname(m.path), status: 'move', note: m.reason ?? 'Nằm sai chỗ' });
  }

  const file = async (depth: number, rel: string, name: string, okNote: string) => {
    const text = await readFile(path.join(root, rel), 'utf8').catch(() => null);
    const it = issue(rel);
    if (text === null) {
      rows.push({ depth, name, dir: false, status: 'missing', note: it?.reason ?? 'Chưa có' });
      return;
    }
    const blanks = text.split(PLACEHOLDER).length - 1;
    if (blanks) rows.push({ depth, name, file: rel, dir: false, status: 'blank', note: `Còn ${blanks} chỗ ${PLACEHOLDER} chưa viết` });
    else if (it) rows.push({ depth, name, file: rel, dir: false, status: 'warn', note: it.reason ?? 'Chưa đạt' });
    else rows.push({ depth, name, file: rel, dir: false, status: 'ok', note: okNote || `${countLines(text)} dòng` });
  };

  /** Thư mục chứa một nhóm file .md có tên định sẵn (commands, agents) */
  const group = async (rel: string, name: string, want: string[]) => {
    const has = (await list(path.join(root, rel))).filter((e) => !e.dir && e.name.endsWith('.md')).map((e) => e.name.slice(0, -3));
    const missing = want.filter((w) => !has.includes(w));
    const exists = (await kindOf(path.join(root, rel))) === 'dir';
    const note = !exists ? `Chưa có (cần ${want.join(', ')})` : `${has.join(', ') || 'trống'}${missing.length ? ` · thiếu ${missing.join(', ')}` : ''}`;
    rows.push({ depth: 1, name, dir: true, status: !exists ? 'missing' : missing.length ? 'warn' : 'ok', note });
  };

  await file(0, 'CLAUDE.md', 'CLAUDE.md', '');
  if (rows.at(-1)?.status === 'ok') rows.at(-1)!.note = `${rows.at(-1)!.note} · Claude đọc đầu mỗi phiên`;
  const claudeDir = (await kindOf(path.join(root, '.claude'))) === 'dir';
  rows.push({ depth: 0, name: '.claude/', dir: true, status: claudeDir ? 'ok' : 'missing', note: claudeDir ? '' : 'Chưa có' });
  await file(1, '.claude/settings.json', 'settings.json', 'Quyền dùng chung');
  await group('.claude/commands', 'commands/', COMMANDS);
  await group('.claude/agents', 'agents/', t.agents);

  const docsDir = (await kindOf(path.join(root, 'docs'))) === 'dir';
  rows.push({ depth: 0, name: 'docs/', dir: true, status: docsDir ? 'ok' : 'missing', note: docsDir ? '' : 'Chưa có' });
  for (const code of t.docs) if (DOC_FILES[code]) await file(1, `docs/${DOC_FILES[code]}`, DOC_FILES[code], '');
  for (const sub of ['features', 'tasks', 'adr']) {
    const entries = await list(path.join(root, 'docs', sub));
    const exists = (await kindOf(path.join(root, 'docs', sub))) === 'dir';
    const real = entries.filter((e) => e.name !== '_TEMPLATE.md' && !e.name.startsWith('.'));
    rows.push({
      depth: 1,
      name: `${sub}/`,
      dir: true,
      status: exists ? 'ok' : sub === 'adr' ? 'absent' : 'missing',
      note: !exists ? 'Chưa có' : real.length ? `${real.length} mục: ${real.slice(0, 4).map((e) => e.name).join(', ')}${real.length > 4 ? '…' : ''}` : 'Chưa có mục nào',
    });
  }
  return rows;
}

/** Thư mục/file repo có mà mẫu không nói tới (bỏ lớp vibe, thư mục build, file ẩn) */
async function extras(root: string, rel: string, covered: Set<string>, depth: number): Promise<OverviewRow[]> {
  const vibe = new Set(rel ? [] : ['CLAUDE.md', 'docs']);
  const out: OverviewRow[] = [];
  for (const e of await list(path.join(root, rel))) {
    if (covered.has(e.name) || vibe.has(e.name) || SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
    const p = rel ? `${rel}/${e.name}` : e.name;
    const n = e.dir ? (await list(path.join(root, p))).filter((c) => !c.name.startsWith('.')).length : 0;
    out.push({ depth, name: e.dir ? `${e.name}/` : e.name, file: e.dir ? undefined : p, dir: e.dir, status: 'extra', note: e.dir ? `${n} mục` : '' });
    if (out.length >= MAX_EXTRA) break;
  }
  return out;
}

interface SrcTree {
  path: string;
  note: string;
  depth: number;
  children: SrcTree[];
}

/** Dòng mẫu (phẳng, có depth) → cây */
function srcTree(t: Template): SrcTree[] {
  const root: SrcTree = { path: '', note: '', depth: -1, children: [] };
  const stack = [root];
  for (const n of t.src) {
    while (stack.length > 1 && stack.at(-1)!.depth >= n.depth) stack.pop();
    const node: SrcTree = { path: n.path, note: n.note, depth: n.depth, children: [] };
    stack.at(-1)!.children.push(node);
    stack.push(node);
  }
  return root.children;
}

/** Cây mẫu nằm trong thư mục rel của repo; sau phần của mẫu là phần repo có thêm */
async function srcRows(root: string, nodes: SrcTree[], rel: string, depth: number): Promise<OverviewRow[]> {
  const rows: OverviewRow[] = [];
  const join = (p: string) => (rel ? `${rel}/${p}` : p).replace(/\/$/, '');
  for (const n of nodes) {
    if (isText(n.path)) {
      rows.push({ depth, name: n.path, dir: false, status: 'text', note: n.note });
      continue;
    }
    if (isPattern(n.path)) {
      const subs = (await list(path.join(root, rel))).filter((e) => e.dir && !e.name.startsWith('.'));
      rows.push({
        depth,
        name: n.path,
        dir: true,
        status: subs.length ? 'ok' : 'absent',
        note: `${n.note}${subs.length ? ` · có ${subs.length}: ${subs.slice(0, 4).map((e) => e.name).join(', ')}${subs.length > 4 ? '…' : ''}` : ''}`,
      });
      continue;
    }
    const full = join(n.path);
    const kind = await kindOf(path.join(root, full));
    const dir = n.path.endsWith('/');
    rows.push({ depth, name: n.path, file: kind === 'file' ? full : undefined, dir, status: kind ? 'ok' : 'absent', note: n.note });
    if (dir && kind === 'dir' && n.children.length) rows.push(...(await srcRows(root, n.children, full, depth + 1)));
  }
  // Mẫu có mô tả bên trong thư mục này (hoặc là gốc repo) thì liệt kê thêm phần repo có mà mẫu không nói tới
  if (!nodes.some((n) => isPattern(n.path))) {
    const covered = new Set(nodes.map((n) => n.path.split('/')[0]));
    rows.push(...(await extras(root, rel, covered, depth)));
  }
  return rows;
}

/** Tổng quan repo theo mẫu đang dùng */
export async function repoOverview(root: string, t: Template, r: ScanResult): Promise<RepoOverview> {
  return {
    templateId: t.id,
    templateName: t.name,
    vibe: await vibeRows(root, t, r),
    src: await srcRows(root, srcTree(t), '', 0),
  };
}
