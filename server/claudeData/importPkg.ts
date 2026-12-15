import { randomUUID } from 'node:crypto';
import { appendFile, copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ImportArea, ImportItem, ImportKind, ImportPreview, ImportResult, Manifest, UndoResult } from '../../shared/claudeData.ts';
import { excludeLocal } from '../harness/config.ts';
import { decideJsonl, historyToAdd, mergeLocalSettings, mergeProjectEntry } from './merge.ts';
import { CdError, type OpenedPackage } from './pkg.ts';
import { cdConfig, claudeDir, claudeJsonFile, encodeProject, isTextFile, projectsDir, rewritePaths, sha256, walkFiles, writeAtomic } from './paths.ts';

// Nhập gói vào máy này (CDS-02): đổi đường dẫn cũ → mới, gộp không ghi đè, sao lưu + journal để hoàn tác.

interface Write {
  dest: string;
  data: Buffer | string;
}

interface Op {
  area: ImportArea;
  path: string;
  kind: ImportKind;
  note?: string;
  writes: Write[];
}

export interface Plan {
  ops: Op[];
  settings: { incoming: Record<string, unknown>; added: ImportPreview['settings'] } | null;
  settingsMissing: boolean;
  history: { add: string[]; dup: number };
  permissions: string[];
}

const readMaybe = (file: string) => readFile(file).catch(() => null);

/** File thuộc thư mục phiên nào: project/<…> là gốc repo, subproject/<thư mục con đã mã hoá>/<…> là thư mục con */
export function splitProject(rel: string): { sub: string; rest: string } | null {
  if (rel.startsWith('project/')) return { sub: '', rest: rel.slice('project/'.length) };
  const m = /^subproject\/([^/]+)\/(.+)$/.exec(rel);
  if (!m) return null;
  let sub: string;
  try {
    sub = decodeURIComponent(m[1]);
  } catch {
    throw new CdError(400, `Tên thư mục con hỏng trong gói: ${m[1]}`);
  }
  // Thư mục con phải nằm trong repo
  if (!sub || path.isAbsolute(sub) || sub.split('/').some((seg) => seg === '..' || seg === '' || seg === '.')) {
    throw new CdError(400, `Thư mục con không hợp lệ trong gói: ${sub}`);
  }
  return { sub, rest: m[2] };
}

function areaOf(rel: string): ImportArea {
  const p = splitProject(rel);
  if (p) {
    const r = p.rest;
    if (!r.includes('/') && r.endsWith('.jsonl')) return 'session';
    if (/(^|\/)subagents\/[^/]+\.jsonl$/.test(r)) return 'subagent';
    if (r.startsWith('memory/')) return 'memory';
    return 'project';
  }
  if (rel.startsWith('file-history/')) return 'file-history';
  if (rel.startsWith('tasks/')) return 'tasks';
  if (rel.startsWith('plans/')) return 'plans';
  return 'repo';
}

/** Chỗ ghi trên máy này của một file trong gói */
function destOf(rel: string, root: string): string {
  const p = splitProject(rel);
  if (p) return path.join(projectsDir(), encodeProject(p.sub ? path.join(root, p.sub) : root), p.rest);
  const [top, ...rest] = rel.split('/');
  const tail = rest.join('/');
  if (top === 'repo') return path.join(root, tail);
  if (top === 'file-history' || top === 'tasks' || top === 'plans') return path.join(claudeDir(), top, tail);
  throw new CdError(400, `File lạ trong gói: ${rel}`);
}

/** "a/MEMORY.md" → "a/MEMORY.imported.md" */
const importedName = (file: string) => {
  const ext = path.extname(file);
  return `${file.slice(0, file.length - ext.length)}.imported${ext}`;
};

/** Lập kế hoạch nhập, chưa ghi gì */
export async function planImport(pkg: OpenedPackage, root: string, thisHost: string): Promise<Plan> {
  const m: Manifest = pkg.manifest;
  const from = m.root;
  const ops: Op[] = [];
  let permissions: string[] = [];

  for (const f of await walkFiles(pkg.dir)) {
    if (f.rel === 'manifest.json' || f.rel === 'claude-json.json' || f.rel === 'history.jsonl') continue;
    const area = areaOf(f.rel);
    const dest = destOf(f.rel, root);
    const raw = await readFile(f.abs);
    // Bản lưu trong file-history là nội dung file thật: không đổi đường dẫn
    const text = isTextFile(f.rel) && area !== 'file-history';
    const incoming: Buffer | string = text ? rewritePaths(raw.toString('utf8'), from, root) : raw;

    if (f.rel === 'repo/.claude/settings.local.json') {
      let inc: Record<string, unknown>;
      try {
        inc = JSON.parse(String(incoming)) as Record<string, unknown>;
      } catch {
        ops.push({ area, path: f.rel, kind: 'keep', note: 'File trong gói hỏng, bỏ qua', writes: [] });
        continue;
      }
      const localRaw = await readMaybe(dest);
      let local: Record<string, unknown> | null = null;
      if (localRaw) {
        try {
          local = JSON.parse(localRaw.toString('utf8')) as Record<string, unknown>;
        } catch {
          ops.push({ area, path: f.rel, kind: 'keep', note: 'File trên máy này không đọc được JSON, giữ nguyên', writes: [] });
          continue;
        }
      }
      const { next, added } = mergeLocalSettings(local, inc);
      permissions = added;
      if (!added.length) ops.push({ area, path: f.rel, kind: 'same', writes: [] });
      else
        ops.push({
          area,
          path: f.rel,
          kind: local ? 'update' : 'new',
          note: `Thêm ${added.length} quyền (bỏ qua hook)`,
          writes: [{ dest, data: `${JSON.stringify(next, null, 2)}\n` }],
        });
      continue;
    }

    const localBuf = await readMaybe(dest);
    if (!localBuf) {
      ops.push({ area, path: f.rel, kind: 'new', writes: [{ dest, data: incoming }] });
      continue;
    }
    const same = typeof incoming === 'string' ? localBuf.toString('utf8') === incoming : localBuf.equals(incoming);
    if (same) {
      ops.push({ area, path: f.rel, kind: 'same', writes: [] });
      continue;
    }

    if (f.rel.endsWith('.jsonl') && typeof incoming === 'string') {
      const d = decideJsonl(localBuf.toString('utf8'), incoming);
      if (d.kind === 'same') ops.push({ area, path: f.rel, kind: 'same', writes: [] });
      else if (d.kind === 'keep') ops.push({ area, path: f.rel, kind: 'keep', note: 'Máy này đã có bản dài hơn', writes: [] });
      else if (d.kind === 'update') ops.push({ area, path: f.rel, kind: 'update', note: 'Bản nhập dài hơn', writes: [{ dest, data: incoming }] });
      else if (d.incomingWins)
        ops.push({
          area,
          path: f.rel,
          kind: 'conflict',
          note: `Hai máy đã rẽ nhánh, bản nhập mới hơn; bản máy này lưu thành .conflict-${thisHost}`,
          writes: [
            { dest: `${dest}.conflict-${thisHost}`, data: localBuf },
            { dest, data: incoming },
          ],
        });
      else
        ops.push({
          area,
          path: f.rel,
          kind: 'conflict',
          note: `Hai máy đã rẽ nhánh, máy này mới hơn; bản nhập lưu thành .conflict-${m.host}`,
          writes: [{ dest: `${dest}.conflict-${m.host}`, data: incoming }],
        });
      continue;
    }

    // Memory, CLAUDE.local.md: không ghi đè, lưu bản nhập cạnh bên để người dùng tự gộp
    if (area === 'memory' || f.rel === 'repo/CLAUDE.local.md') {
      const side = importedName(dest);
      const sideBuf = await readMaybe(side);
      if (sideBuf && sideBuf.toString('utf8') === String(incoming)) ops.push({ area, path: f.rel, kind: 'same', note: 'Đã lưu bản nhập lần trước', writes: [] });
      else ops.push({ area, path: f.rel, kind: 'imported', note: `Khác bản máy này, lưu thành ${path.basename(side)}`, writes: [{ dest: side, data: incoming }] });
      continue;
    }
    ops.push({ area, path: f.rel, kind: 'keep', note: 'Khác bản máy này, giữ bản máy này', writes: [] });
  }

  // Cài đặt của repo trong ~/.claude.json
  let settings: Plan['settings'] = null;
  let settingsMissing = false;
  const incEntryRaw = await readMaybe(path.join(pkg.dir, 'claude-json.json'));
  if (incEntryRaw) {
    const cj = await readMaybe(claudeJsonFile());
    if (!cj) settingsMissing = true;
    else {
      const incEntry = JSON.parse(rewritePaths(incEntryRaw.toString('utf8'), from, root)) as Record<string, unknown>;
      const json = JSON.parse(cj.toString('utf8')) as { projects?: Record<string, unknown> };
      const { added } = mergeProjectEntry(json.projects?.[root], incEntry);
      if (added.allowedTools.length || added.mcpServers.length || added.other.length) settings = { incoming: incEntry, added: { ...added, missing: false } };
    }
  }

  // Lịch sử prompt
  const incHistory = await readMaybe(path.join(pkg.dir, 'history.jsonl'));
  const lines = incHistory
    ? rewritePaths(incHistory.toString('utf8'), from, root)
        .split('\n')
        .filter((l) => l.trim())
    : [];
  const existing = (await readMaybe(path.join(claudeDir(), 'history.jsonl')))?.toString('utf8') ?? '';
  const history = historyToAdd(existing, lines);

  return { ops, settings, settingsMissing, history, permissions };
}

export function previewOf(plan: Plan): Omit<ImportPreview, 'pkg' | 'from' | 'to' | 'blocked' | 'warnings'> {
  const totals: Record<ImportKind, number> = { new: 0, update: 0, same: 0, keep: 0, conflict: 0, imported: 0 };
  const items: ImportItem[] = [];
  for (const op of plan.ops) {
    totals[op.kind]++;
    if (op.kind !== 'same') items.push({ area: op.area, path: op.path, kind: op.kind, note: op.note });
  }
  return {
    items,
    totals,
    settings: plan.settings?.added ?? { allowedTools: [], mcpServers: [], other: [], missing: plan.settingsMissing },
    permissions: plan.permissions,
    history: { add: plan.history.add.length, dup: plan.history.dup },
  };
}

/** Journal một lần nhập: đủ để hoàn tác khi hỏng giữa chừng hoặc khi người dùng bấm Hoàn tác */
export interface Journal {
  id: string;
  at: number;
  root: string;
  file: string;
  host: string;
  /** File mới tạo, kèm checksum nội dung đã ghi */
  created: { dest: string; sha: string }[];
  /** File bị thay: bản cũ nằm ở backup */
  replaced: { dest: string; backup: string; sha: string }[];
  /** Mục projects[root] trong ~/.claude.json trước khi nhập; undefined = chưa có mục */
  claudeJson: { touched: boolean; before?: unknown };
  historyAdded: string[];
}

export const backupRoot = () => path.join(cdConfig.dataDir, 'claude-data-backups');

const exists = (p: string) => stat(p).then(
  () => true,
  () => false,
);

/** Ghi kế hoạch vào máy. Lỗi giữa chừng thì hoàn tác hết rồi ném lỗi */
export async function applyImport(
  plan: Plan,
  meta: { root: string; file: string; host: string },
  onStep?: (s: string) => void,
): Promise<{ journal: Journal; result: ImportResult }> {
  const step = onStep ?? (() => {});
  const id = `${Date.now()}-${randomUUID().slice(0, 8)}`;
  const dir = path.join(backupRoot(), id);
  await mkdir(path.join(dir, 'files'), { recursive: true });
  const journal: Journal = { id, at: Date.now(), root: meta.root, file: meta.file, host: meta.host, created: [], replaced: [], claudeJson: { touched: false }, historyAdded: [] };
  let written = 0;
  try {
    const writes = plan.ops.flatMap((op) => op.writes);
    for (const w of writes) {
      if (await exists(w.dest)) {
        const backup = path.join(dir, 'files', String(journal.replaced.length));
        await copyFile(w.dest, backup);
        await writeAtomic(w.dest, w.data);
        journal.replaced.push({ dest: w.dest, backup, sha: sha256(w.data) });
      } else {
        await writeAtomic(w.dest, w.data);
        journal.created.push({ dest: w.dest, sha: sha256(w.data) });
      }
      if (++written % 50 === 0) step(`Đang ghi ${written}/${writes.length} file…`);
    }
    for (const w of writes) {
      const rel = path.relative(meta.root, w.dest);
      if (!rel.startsWith('..') && !path.isAbsolute(rel)) await excludeLocal(meta.root, rel);
    }

    if (plan.settings) {
      step('Đang gộp cài đặt trong ~/.claude.json…');
      // Đọc lại ngay trước khi ghi: claude ở repo khác có thể vừa ghi file này
      const file = claudeJsonFile();
      const json = JSON.parse(await readFile(file, 'utf8')) as { projects?: Record<string, unknown> };
      const before = json.projects?.[meta.root];
      const incoming = plan.settings.incoming;
      json.projects = { ...(json.projects ?? {}), [meta.root]: mergeProjectEntry(before, incoming).next };
      await copyFile(file, path.join(dir, 'claude.json'));
      journal.claudeJson = { touched: true, before };
      await writeAtomic(file, `${JSON.stringify(json, null, 2)}\n`);
    }

    if (plan.history.add.length) {
      step('Đang thêm lịch sử prompt…');
      const file = path.join(claudeDir(), 'history.jsonl');
      const cur = (await readMaybe(file))?.toString('utf8') ?? '';
      if (cur) await copyFile(file, path.join(dir, 'history.jsonl'));
      // Thêm cuối file (claude cũng chỉ ghi thêm); file cũ không có xuống dòng cuối thì thêm vào
      const lead = cur && !cur.endsWith('\n') ? '\n' : '';
      await appendFile(file, `${lead}${plan.history.add.join('\n')}\n`);
      journal.historyAdded = plan.history.add;
    }
  } catch (err) {
    await revert(journal).catch(() => {});
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
  await writeFile(path.join(dir, 'journal.json'), `${JSON.stringify(journal)}\n`);
  const totals = previewOf(plan).totals;
  return {
    journal,
    result: { id, written, totals, history: journal.historyAdded.length, settings: journal.claudeJson.touched },
  };
}

const shaOf = async (file: string) => {
  const buf = await readMaybe(file);
  return buf ? sha256(buf) : null;
};

/**
 * Hoàn tác một lần nhập. File claude đã ghi tiếp sau khi nhập (checksum khác) thì giữ nguyên, báo lại,
 * để không làm mất phiên đang dùng.
 */
export async function revert(journal: Journal): Promise<UndoResult> {
  const result: UndoResult = { restored: 0, removed: 0, skipped: [] };
  for (const r of [...journal.replaced].reverse()) {
    if ((await shaOf(r.dest)) !== r.sha) {
      result.skipped.push(r.dest);
      continue;
    }
    await writeAtomic(r.dest, await readFile(r.backup));
    result.restored++;
  }
  for (const c of journal.created) {
    const cur = await shaOf(c.dest);
    if (cur === null) continue;
    if (cur !== c.sha) {
      result.skipped.push(c.dest);
      continue;
    }
    await rm(c.dest, { force: true });
    result.removed++;
  }
  if (journal.claudeJson.touched) {
    const file = claudeJsonFile();
    const json = JSON.parse(await readFile(file, 'utf8')) as { projects?: Record<string, unknown> };
    const projects = { ...(json.projects ?? {}) };
    if (journal.claudeJson.before === undefined) delete projects[journal.root];
    else projects[journal.root] = journal.claudeJson.before;
    json.projects = projects;
    await writeAtomic(file, `${JSON.stringify(json, null, 2)}\n`);
  }
  if (journal.historyAdded.length) {
    const file = path.join(claudeDir(), 'history.jsonl');
    const added = new Set(journal.historyAdded);
    const cur = (await readMaybe(file))?.toString('utf8') ?? '';
    const kept = cur.split('\n').filter((l) => l && !added.has(l));
    await writeAtomic(file, kept.length ? `${kept.join('\n')}\n` : '');
  }
  return result;
}

export async function readJournal(id: string): Promise<Journal | null> {
  if (!/^[\w-]+$/.test(id)) return null;
  try {
    return JSON.parse(await readFile(path.join(backupRoot(), id, 'journal.json'), 'utf8')) as Journal;
  } catch {
    return null;
  }
}

export const dropBackup = (id: string) => (/^[\w-]+$/.test(id) ? rm(path.join(backupRoot(), id), { recursive: true, force: true }) : Promise.resolve());
