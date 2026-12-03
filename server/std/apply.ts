import { appendFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { currentBranch, git, gitOk, gitRoot, headCommit, porcelain } from './git.ts';
import { assertMovable, assertOnDisk, assertWritable, StdError } from './safety.ts';
import { ADDED_MARK, type Op, type ScanItem, type ScanResult } from './scan.ts';

// Áp dụng an toàn (mục 4): sạch working tree → nhánh chore/vibe-structure → move → add → fix → 1 commit → quét lại.
// Không xoá, không ghi đè: trùng tên thì ghi *.vibe-new.*; chỉ chèn thêm vào cuối file. Lỗi giữa chừng thì hoàn tác hết.

export const BRANCH = 'chore/vibe-structure';
export const COMMIT_MESSAGE = 'chore: chuẩn hoá cấu trúc vibe code';
const MAIN_BRANCHES = ['main', 'master'];

export class DirtyError extends Error {
  constructor(readonly files: string[]) {
    super('Repo đang có thay đổi chưa commit');
    this.name = 'DirtyError';
  }
}

export interface ApplyOptions {
  /** Tạo nhánh mới từ nhánh hiện tại (trên main/master luôn tạo) */
  branch: boolean;
  /** Gộp thành 1 commit (không push) */
  commit: boolean;
  /** Working tree bẩn: stash rồi làm tiếp */
  stash?: boolean;
}

export interface ApplyStep {
  label: string;
  ok: boolean;
}

export interface AppliedFile {
  path: string;
  kind: 'add' | 'mod' | 'move';
  /** Chỗ cũ (kind = move) */
  from?: string;
}

/** Gộp nhật ký thành danh sách file, mỗi đường dẫn một lần */
function filesOf(journal: Journal): AppliedFile[] {
  const out = new Map<string, AppliedFile>();
  for (const m of journal.moved) out.set(m.to, { path: m.to, kind: 'move', from: m.from });
  for (const c of journal.created) out.set(c, { path: c, kind: 'add' });
  for (const m of journal.modified) if (!out.has(m.rel)) out.set(m.rel, { path: m.rel, kind: 'mod' });
  return [...out.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** Đánh dấu chỗ trống trong khung docs của mẫu */
export const PLACEHOLDER = '(điền)';

/** File mới tạo nào cần điền theo repo: CLAUDE.md (lệnh, cấu trúc, quy tắc chung chung) và file còn chỗ (điền). Bỏ file mẫu _TEMPLATE và file *.vibe-new */
async function fillableOf(root: string, created: string[], sideFiles: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const rel of created) {
    if (sideFiles.includes(rel) || /(^|\/)_TEMPLATE\.md$/.test(rel) || !rel.endsWith('.md')) continue;
    if (rel === 'CLAUDE.md') {
      out.push(rel);
      continue;
    }
    const text = await readFile(path.join(root, rel), 'utf8').catch(() => '');
    if (text.includes(PLACEHOLDER)) out.push(rel);
  }
  return out.sort((a, b) => (a === 'CLAUDE.md' ? -1 : b === 'CLAUDE.md' ? 1 : a.localeCompare(b)));
}

export interface ApplyReport {
  ok: boolean;
  steps: ApplyStep[];
  branch: string | null;
  /** File ghi sang *.vibe-new.* vì đã có file trùng tên */
  sideFiles: string[];
  stashed: boolean;
  /** File đã tạo nhưng bị .gitignore bỏ qua nên không nằm trong commit */
  ignoredFiles?: string[];
  /** Những gì đã đổi trên đĩa, để hiện cây file sau khi áp dụng */
  files?: AppliedFile[];
  /** File vừa tạo từ khung mẫu, cần đọc code repo để điền nội dung thật (CLAUDE.md, docs còn "(điền)") */
  fillable?: string[];
  error?: string;
  /** Bước bị lỗi (để báo) */
  failedAt?: string;
}

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

/** Tên trùng: a.md → a.vibe-new.md (thêm số nếu cũng trùng) */
async function freeName(root: string, rel: string): Promise<string> {
  if (!(await exists(path.join(root, rel)))) return rel;
  const ext = path.posix.extname(rel);
  const base = rel.slice(0, rel.length - ext.length);
  for (let n = 1; ; n++) {
    const candidate = `${base}.vibe-new${n > 1 ? `-${n}` : ''}${ext}`;
    if (!(await exists(path.join(root, candidate)))) return candidate;
  }
}

/** Kiểm tra mọi đường dẫn trước khi đụng vào repo: một chỗ vi phạm là dừng cả lần áp dụng */
export function validateOps(ops: Op[]): void {
  for (const op of ops) {
    if (op.op === 'move') assertMovable(op.from, op.to);
    else assertWritable(op.path);
    if (op.op === 'split') for (const m of op.moves) assertWritable(m.to);
  }
}

/** Thứ tự ghi: move → add (create) → fix */
const RANK: Record<Op['op'], number> = { move: 0, create: 1, append: 2, gitignore: 2, 'json-merge': 2, split: 2 };

export function opsOf(items: ScanItem[]): Op[] {
  return items.flatMap((i) => i.ops ?? []).sort((a, b) => RANK[a.op] - RANK[b.op]);
}

/** Sửa đường dẫn cũ trong CLAUDE.md và docs/**.md sau khi chuyển chỗ */
async function fixRefs(root: string, from: string, to: string, touched: Set<string>, journal: Journal): Promise<void> {
  const targets = ['CLAUDE.md'];
  const walk = async (rel: string) => {
    for (const e of await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => [])) {
      const p = `${rel}/${e.name}`;
      if (e.isDirectory()) await walk(p);
      else if (e.name.endsWith('.md')) targets.push(p);
    }
  };
  await walk('docs');
  const re = new RegExp(`(^|[\\s@(\`"'\\[])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=/|$|[\\s)\`"'\\]])`, 'gm');
  for (const rel of targets) {
    const full = path.join(root, rel);
    const text = await readFile(full, 'utf8').catch(() => null);
    if (text === null || !re.test(text)) continue;
    re.lastIndex = 0;
    const next = text.replace(re, (_m, pre: string) => `${pre}${to}`);
    if (next === text) continue;
    await assertOnDisk(root, rel);
    journal.modified.push({ rel, before: text });
    await writeFile(full, next);
    touched.add(rel);
  }
}

interface Journal {
  created: string[];
  modified: { rel: string; before: string }[];
  moved: { from: string; to: string }[];
}

/** Nội dung chèn thêm vào cuối file markdown */
export function appendBlock(old: string, lines: string[]): string {
  const sep = old === '' ? '' : old.endsWith('\n\n') ? '' : old.endsWith('\n') ? '\n' : '\n\n';
  return `${sep}${ADDED_MARK}\n${lines.join('\n')}\n`;
}

/** Ghi các ops vào repo. Ghi nhận mọi thứ vào journal để hoàn tác */
async function runOps(root: string, ops: Op[], isGit: boolean, journal: Journal, sideFiles: string[], touched: Set<string>): Promise<void> {
  for (const op of ops) {
    if (op.op === 'move') {
      const { from, to } = assertMovable(op.from, op.to);
      await assertOnDisk(root, to);
      const caseOnly = from.toLowerCase() === to.toLowerCase();
      if (!caseOnly && (await exists(path.join(root, to)))) throw new Error(`Không chuyển được ${from} → ${to}: đích đã có`);
      await mkdir(path.dirname(path.join(root, to)), { recursive: true });
      // Đổi qua tên tạm để macOS (không phân biệt hoa thường) nhận cả trường hợp chỉ khác hoa thường
      const tmp = `${from}_vibe_tmp`;
      const tracked = isGit && (await gitOk(root, ['ls-files', '--error-unmatch', '--', from])) !== null;
      if (tracked) {
        await git(root, ['mv', '--', from, tmp]);
        await git(root, ['mv', '--', tmp, to]);
      } else {
        await rename(path.join(root, from), path.join(root, tmp));
        await rename(path.join(root, tmp), path.join(root, to));
      }
      journal.moved.push({ from, to });
      touched.add(from);
      touched.add(to);
      await fixRefs(root, from, to, touched, journal);
    } else if (op.op === 'create') {
      const target = await freeName(root, assertWritable(op.path));
      if (target !== op.path) sideFiles.push(target);
      const full = await assertOnDisk(root, target);
      await mkdir(path.dirname(full), { recursive: true });
      // wx: hỏng nếu file đã có, không bao giờ ghi đè
      await writeFile(full, op.content, { flag: 'wx' });
      journal.created.push(target);
      touched.add(target);
    } else if (op.op === 'append' || op.op === 'gitignore') {
      const full = await assertOnDisk(root, op.path);
      const old = await readFile(full, 'utf8').catch(() => null);
      if (old === null) {
        await mkdir(path.dirname(full), { recursive: true });
        await writeFile(full, `${op.op === 'append' ? `${ADDED_MARK}\n` : ''}${op.lines.join('\n')}\n`, { flag: 'wx' });
        journal.created.push(op.path);
      } else {
        journal.modified.push({ rel: op.path, before: old });
        if (op.op === 'gitignore') {
          const have = new Set(old.split('\n').map((l) => l.trim()));
          const lines = op.lines.filter((l) => !have.has(l.trim()));
          if (lines.length) await appendFile(full, `${old.endsWith('\n') || old === '' ? '' : '\n'}${old ? '\n' : ''}${lines.join('\n')}\n`);
        } else {
          await appendFile(full, appendBlock(old, op.lines));
        }
      }
      touched.add(op.path);
    } else if (op.op === 'json-merge') {
      const full = await assertOnDisk(root, op.path);
      const old = await readFile(full, 'utf8');
      const data = JSON.parse(old) as { permissions?: { deny?: string[] } & Record<string, unknown> } & Record<string, unknown>;
      data.permissions ??= {};
      const deny = Array.isArray(data.permissions.deny) ? data.permissions.deny : [];
      data.permissions.deny = [...deny, ...op.deny.filter((d) => !deny.includes(d))];
      journal.modified.push({ rel: op.path, before: old });
      await writeFile(full, `${JSON.stringify(data, null, 2)}\n`);
      touched.add(op.path);
    } else if (op.op === 'split') {
      const full = await assertOnDisk(root, op.path);
      const old = await readFile(full, 'utf8');
      // Chép nguyên văn sang docs trước, rồi mới rút gọn CLAUDE.md
      for (const m of op.moves) {
        const target = await assertOnDisk(root, m.to);
        const before = await readFile(target, 'utf8').catch(() => null);
        const block = `<!-- vibe:added: chuyển nguyên văn từ CLAUDE.md -->\n${m.text}\n`;
        if (before === null) {
          await mkdir(path.dirname(target), { recursive: true });
          await writeFile(target, block, { flag: 'wx' });
          journal.created.push(m.to);
        } else {
          journal.modified.push({ rel: m.to, before });
          await appendFile(target, `${before.endsWith('\n') ? '\n' : '\n\n'}${block}`);
        }
        touched.add(m.to);
      }
      journal.modified.push({ rel: op.path, before: old });
      await writeFile(full, op.content);
      touched.add(op.path);
    }
  }
}

/** Hoàn tác ghi trên đĩa (repo không phải git, hoặc phần chưa git theo dõi) */
async function undoJournal(root: string, journal: Journal): Promise<void> {
  for (const m of [...journal.modified].reverse()) await writeFile(path.join(root, m.rel), m.before).catch(() => {});
  for (const c of journal.created) await rm(path.join(root, c), { force: true }).catch(() => {});
  for (const mv of [...journal.moved].reverse()) {
    if (await exists(path.join(root, mv.to))) {
      const tmp = `${mv.to}_vibe_undo`;
      await rename(path.join(root, mv.to), path.join(root, tmp)).catch(() => {});
      await rename(path.join(root, tmp), path.join(root, mv.from)).catch(() => {});
    }
  }
}

async function freeBranch(root: string): Promise<string> {
  for (let n = 1; ; n++) {
    const name = n === 1 ? BRANCH : `${BRANCH}-${n}`;
    if ((await gitOk(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`])) === null) return name;
  }
}

export async function applyItems(root: string, items: ScanItem[], options: ApplyOptions): Promise<ApplyReport> {
  const steps: ApplyStep[] = [];
  const sideFiles: string[] = [];
  const ignoredFiles: string[] = [];
  const chosen = items.filter((i) => !i.manual && (i.type === 'add' || i.type === 'move' || i.type === 'fix') && i.ops?.length);
  const ops = opsOf(chosen);
  if (!ops.length) return { ok: false, steps, branch: null, sideFiles, stashed: false, error: 'Không có thay đổi nào để áp dụng' };
  // Vi phạm danh sách trắng thì dừng ngay, chưa đụng gì tới repo
  validateOps(ops);

  const isGit = (await gitRoot(root)) !== null;
  let stashed = false;
  let origBranch: string | null = null;
  let newBranch: string | null = null;
  let start: string | null = null;
  const journal: Journal = { created: [], modified: [], moved: [] };
  const touched = new Set<string>();
  let stage = 'Chuẩn bị';

  try {
    if (isGit) {
      const dirty = await porcelain(root);
      if (dirty.trim()) {
        if (!options.stash) throw new DirtyError(dirty.split('\n').filter(Boolean).slice(0, 20));
        stage = 'Stash thay đổi đang dở';
        await git(root, ['stash', 'push', '-u', '-m', 'web-tool: trước khi chuẩn hoá repo']);
        stashed = true;
        steps.push({ label: 'Stash thay đổi chưa commit', ok: true });
      }
      start = await headCommit(root);
      origBranch = await currentBranch(root);
      const mustBranch = options.branch || (options.commit && (origBranch === null || MAIN_BRANCHES.includes(origBranch)));
      if (mustBranch) {
        stage = 'Tạo nhánh';
        newBranch = await freeBranch(root);
        await git(root, ['switch', '-c', newBranch]);
        steps.push({ label: `Tạo nhánh ${newBranch}`, ok: true });
      }
    }

    const moves = chosen.filter((i) => i.type === 'move');
    const adds = chosen.filter((i) => i.type === 'add');
    const fixes = chosen.filter((i) => i.type === 'fix');
    stage = 'Chuyển chỗ';
    await runOps(root, ops.filter((o) => o.op === 'move'), isGit, journal, sideFiles, touched);
    if (moves.length) steps.push({ label: `Chuyển chỗ ${moves.length} mục${isGit ? ' bằng git mv' : ''}`, ok: true });
    stage = 'Tạo file';
    await runOps(root, ops.filter((o) => o.op === 'create'), isGit, journal, sideFiles, touched);
    if (adds.length) {
      const n = ops.filter((o) => o.op === 'create').length;
      steps.push({ label: `Tạo ${n} file từ mẫu${sideFiles.length ? ` (${sideFiles.length} file trùng tên ghi thành *.vibe-new)` : ''}`, ok: true });
    }
    stage = 'Chèn thêm';
    await runOps(root, ops.filter((o) => o.op !== 'move' && o.op !== 'create'), isGit, journal, sideFiles, touched);
    if (fixes.length) steps.push({ label: `Chèn thêm vào ${fixes.length} file`, ok: true });

    if (isGit && options.commit) {
      stage = 'Commit';
      // Trước đó working tree sạch (hoặc đã stash), nên index chỉ có thay đổi của lần này
      const present: string[] = [];
      for (const p of touched) if (await exists(path.join(root, p))) present.push(p);
      // File mới bị .gitignore (của repo hoặc toàn máy) bỏ qua: không ép thêm, để lại trên đĩa và báo
      const ignored = present.length
        ? ((await git(root, ['check-ignore', '--', ...present], { readOnly: true, literal: false }).catch(() => '')) || '').split('\n').filter(Boolean)
        : [];
      const toAdd = present.filter((p) => !ignored.includes(p));
      if (toAdd.length) await git(root, ['add', '-A', '--', ...toAdd]);
      if ((await gitOk(root, ['diff', '--cached', '--quiet'])) === null) {
        await git(root, ['commit', '-q', '-m', COMMIT_MESSAGE]);
        steps.push({ label: `Commit "${COMMIT_MESSAGE}"`, ok: true });
      }
      if (ignored.length) {
        ignoredFiles.push(...ignored);
        steps.push({ label: `${ignored.length} file bị .gitignore bỏ qua nên chưa commit: ${ignored.join(', ')}`, ok: false });
      }
    }
    const fillable = await fillableOf(root, journal.created, sideFiles);
    return { ok: true, steps, branch: newBranch ?? origBranch, sideFiles, stashed, ignoredFiles, files: filesOf(journal), fillable };
  } catch (err) {
    if (err instanceof DirtyError) throw err;
    // Hoàn tác: repo về nguyên trạng, xoá nhánh vừa tạo, trả lại phần đã stash
    if (isGit && start) {
      await gitOk(root, ['reset', '--hard', '-q', start]);
      for (const c of journal.created) await rm(path.join(root, c), { force: true }).catch(() => {});
      // Thư mục chuyển mà git chưa theo dõi thì phải tự trả về
      for (const mv of [...journal.moved].reverse()) {
        if ((await exists(path.join(root, mv.to))) && !(await exists(path.join(root, mv.from)))) {
          await rename(path.join(root, mv.to), path.join(root, `${mv.from}_vibe_undo`)).catch(() => {});
          await rename(path.join(root, `${mv.from}_vibe_undo`), path.join(root, mv.from)).catch(() => {});
        }
      }
    } else {
      await undoJournal(root, journal);
      if (isGit) await gitOk(root, ['reset', '-q']);
    }
    if (newBranch && origBranch) {
      await gitOk(root, ['switch', origBranch]);
      await gitOk(root, ['branch', '-D', newBranch]);
    }
    if (stashed) await gitOk(root, ['stash', 'pop']);
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      steps: [...steps, { label: `${stage}: ${message}`, ok: false }],
      branch: origBranch,
      sideFiles: [],
      stashed: false,
      error: err instanceof StdError ? message : `Lỗi ở bước "${stage}": ${message}. Repo đã được trả về như cũ.`,
      failedAt: stage,
    };
  }
}

// ---- Xem trước (mục 2.3) ----

export type Preview =
  | { kind: 'create'; path: string; content: string; writeAs?: string; files?: { path: string; content: string }[] }
  | { kind: 'move'; from: string; to: string; commands: string[]; refs: { file: string; line: number; old: string; new: string }[]; fileCount?: number }
  | { kind: 'append'; path: string; old: string[]; oldTotal: number; add: string[]; note: string }
  | { kind: 'split'; path: string; old: string[]; add: string[]; moves: { title: string; to: string; lines: number }[]; after: number; before: number }
  | { kind: 'manual'; path: string; reason: string; codeRefs?: string[] }
  | { kind: 'info'; path: string; type: 'ok' | 'extra'; reason: string };

const tail = (text: string, n: number) => {
  const lines = text.replace(/\n$/, '').split('\n');
  return { lines: lines.length > n ? ['…', ...lines.slice(-n)] : lines, total: lines.length };
};

export async function previewItem(root: string, result: ScanResult, item: ScanItem): Promise<Preview> {
  if (item.type === 'ok' || item.type === 'extra') return { kind: 'info', path: item.path, type: item.type, reason: item.reason };
  if (item.manual || !item.ops?.length) return { kind: 'manual', path: item.path, reason: item.reason, codeRefs: item.codeRefs };
  const op = item.ops[0];
  if (op.op === 'create') {
    const files = item.ops.filter((o): o is Extract<Op, { op: 'create' }> => o.op === 'create').map((o) => ({ path: o.path, content: o.content }));
    const writeAs = await freeName(root, op.path);
    return files.length > 1 ? { kind: 'create', path: item.path, content: files[0].content, files } : { kind: 'create', path: op.path, content: op.content, ...(writeAs !== op.path && { writeAs }) };
  }
  if (op.op === 'move') {
    const refs: { file: string; line: number; old: string; new: string }[] = [];
    const re = new RegExp(`(^|[\\s@(\`"'\\[])${op.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=/|$|[\\s)\`"'\\]])`);
    const files = ['CLAUDE.md'];
    const docsDir = op.from.toLowerCase() === 'docs' ? op.from : 'docs';
    for (const e of await readdir(path.join(root, docsDir)).catch(() => [])) if (e.endsWith('.md')) files.push(`${docsDir}/${e}`);
    for (const f of files) {
      const text = await readFile(path.join(root, f), 'utf8').catch(() => '');
      text.split('\n').forEach((l, i) => {
        if (re.test(l) && refs.length < 12) refs.push({ file: f, line: i + 1, old: l, new: l.replace(new RegExp(re.source, 'g'), (_m, pre: string) => `${pre}${op.to}`) });
      });
    }
    const tmp = `${op.from}_tmp`;
    return {
      kind: 'move',
      from: op.from,
      to: op.to,
      commands: result.isGit ? [`git mv ${op.from} ${tmp}`, `git mv ${tmp} ${op.to}`] : [`mv ${op.from} ${tmp}`, `mv ${tmp} ${op.to}`],
      refs,
      fileCount: item.fileCount,
    };
  }
  if (op.op === 'append' || op.op === 'gitignore') {
    const old = (await readFile(path.join(root, op.path), 'utf8').catch(() => '')) ?? '';
    const { lines, total } = tail(old, 10);
    const add = op.op === 'append' ? [ADDED_MARK, ...op.lines] : op.lines;
    return { kind: 'append', path: op.path, old: old ? lines : [], oldTotal: old ? total : 0, add, note: 'Chỉ thêm vào cuối file, nội dung cũ giữ nguyên.' };
  }
  if (op.op === 'json-merge') {
    const old = await readFile(path.join(root, op.path), 'utf8');
    const { lines, total } = tail(old, 14);
    return { kind: 'append', path: op.path, old: lines, oldTotal: total, add: op.deny.map((d) => `"permissions.deny": + "${d}"`), note: 'Gộp vào permissions.deny, không xoá quyền nào đang có.' };
  }
  // split
  const old = await readFile(path.join(root, op.path), 'utf8');
  const outline = old.split('\n').filter((l) => /^#{1,2}\s/.test(l));
  const before = old.split('\n').length;
  const after = op.content.split('\n').length;
  return {
    kind: 'split',
    path: op.path,
    old: outline.slice(0, 14),
    add: op.moves.flatMap((m) => [`## ${m.title}`, `Xem @${m.to}`]),
    moves: op.moves.map((m) => ({ title: m.title, to: m.to, lines: m.text.split('\n').length })),
    before,
    after,
  };
}
