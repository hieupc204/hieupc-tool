import { lastTimestamp } from './paths.ts';

// Luật gộp khi nhập (CDS-02), hàm thuần. Không ghi đè dữ liệu máy này trừ khi chắc chắn bản nhập là bản dài hơn của cùng phiên.

export type JsonlDecision =
  | { kind: 'same' }
  /** Máy này đã có bản dài hơn của cùng phiên */
  | { kind: 'keep' }
  /** Bản nhập là bản dài hơn: thay */
  | { kind: 'update' }
  /** Hai bên đã rẽ nhánh: bản mới hơn vào chỗ chính, bản kia lưu thành .conflict-<máy> */
  | { kind: 'conflict'; incomingWins: boolean };

/** File .jsonl của Claude chỉ ghi thêm: một bên là phần đầu của bên kia thì lấy bên dài hơn */
export function decideJsonl(local: string, incoming: string): JsonlDecision {
  if (local === incoming) return { kind: 'same' };
  if (local.startsWith(incoming)) return { kind: 'keep' };
  if (incoming.startsWith(local)) return { kind: 'update' };
  return { kind: 'conflict', incomingWins: lastTimestamp(incoming) > lastTimestamp(local) };
}

/** Các trường của projects[<repo>] trong ~/.claude.json được mang theo. Cờ tin thư mục, thống kê last* thì không */
export const PROJECT_FIELDS = ['allowedTools', 'mcpServers', 'enabledMcpjsonServers', 'disabledMcpjsonServers', 'mcpContextUris'] as const;

type Json = Record<string, unknown>;

export function pickProjectEntry(entry: unknown): Json | null {
  if (!entry || typeof entry !== 'object') return null;
  const out: Json = {};
  for (const key of PROJECT_FIELDS) {
    const v = (entry as Json)[key];
    if (v !== undefined) out[key] = v;
  }
  return Object.keys(out).length ? out : null;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Hợp hai danh sách chuỗi, giữ thứ tự bên máy này; trả thêm các phần tử mới */
function unionList(local: unknown, incoming: unknown): { list: string[]; added: string[] } {
  const list = strings(local);
  const have = new Set(list);
  const added = strings(incoming).filter((x) => !have.has(x) && (have.add(x), true));
  return { list: [...list, ...added], added };
}

/**
 * Gộp mục cài đặt của repo: danh sách thì lấy hợp, mcpServers chỉ thêm server chưa có (không ghi đè cấu hình máy này).
 * Các trường khác của mục (cờ tin, thống kê) giữ nguyên.
 */
export function mergeProjectEntry(
  existing: unknown,
  incoming: Json,
): { next: Json; added: { allowedTools: string[]; mcpServers: string[]; other: string[] } } {
  const next: Json = existing && typeof existing === 'object' ? { ...(existing as Json) } : {};
  const added = { allowedTools: [] as string[], mcpServers: [] as string[], other: [] as string[] };
  for (const key of PROJECT_FIELDS) {
    const inc = incoming[key];
    if (inc === undefined) continue;
    if (key === 'mcpServers') {
      if (!inc || typeof inc !== 'object' || Array.isArray(inc)) continue;
      const cur = next.mcpServers && typeof next.mcpServers === 'object' ? { ...(next.mcpServers as Json) } : {};
      for (const [name, cfg] of Object.entries(inc as Json)) {
        if (name in cur) continue;
        cur[name] = cfg;
        added.mcpServers.push(name);
      }
      if (added.mcpServers.length || next.mcpServers !== undefined) next.mcpServers = cur;
      continue;
    }
    const { list, added: more } = unionList(next[key], inc);
    if (!more.length) continue;
    next[key] = list;
    if (key === 'allowedTools') added.allowedTools.push(...more);
    else added.other.push(...more.map((x) => `${key}: ${x}`));
  }
  return { next, added };
}

const PERMISSION_LISTS = ['allow', 'deny', 'ask', 'additionalDirectories'] as const;

/**
 * Gộp .claude/settings.local.json: chỉ phần permissions (hợp các danh sách).
 * hooks bỏ qua: Quy trình tự sinh lại hook trên máy mới, hook máy cũ có đường dẫn tuyệt đối.
 */
export function mergeLocalSettings(local: Json | null, incoming: Json): { next: Json; added: string[] } {
  const next: Json = local ? { ...local } : {};
  const incPerm = incoming.permissions && typeof incoming.permissions === 'object' ? (incoming.permissions as Json) : {};
  const perm: Json = next.permissions && typeof next.permissions === 'object' ? { ...(next.permissions as Json) } : {};
  const added: string[] = [];
  for (const key of PERMISSION_LISTS) {
    if (incPerm[key] === undefined) continue;
    const { list, added: more } = unionList(perm[key], incPerm[key]);
    if (!more.length) continue;
    perm[key] = list;
    added.push(...more.map((x) => (key === 'allow' ? x : `${key}: ${x}`)));
  }
  if (added.length) next.permissions = perm;
  return { next, added };
}

/** Khoá trong ~/.claude/settings.json không mang sang máy khác: lệnh / đường dẫn riêng của máy, hoặc đã gộp riêng */
const GLOBAL_SKIP = new Set(['hooks', 'statusLine', 'apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'otelHeadersHelper', 'permissions', 'env', '$schema']);

/**
 * Gộp ~/.claude/settings.json: quyền lấy hợp, biến env chỉ thêm biến máy này chưa có, khoá khác chỉ thêm khi máy này chưa đặt.
 * Hook, status line, lệnh lấy key thì bỏ (chạy lệnh theo đường dẫn của máy kia).
 */
export function mergeGlobalSettings(local: Json | null, incoming: Json): { next: Json; added: string[] } {
  const { next, added } = mergeLocalSettings(local, incoming);
  const incEnv = incoming.env && typeof incoming.env === 'object' ? (incoming.env as Json) : {};
  const env: Json = next.env && typeof next.env === 'object' ? { ...(next.env as Json) } : {};
  let envAdded = false;
  for (const [k, v] of Object.entries(incEnv)) {
    if (env[k] !== undefined) continue;
    env[k] = v;
    envAdded = true;
    added.push(`env ${k}`);
  }
  if (envAdded) next.env = env;
  for (const [k, v] of Object.entries(incoming)) {
    if (GLOBAL_SKIP.has(k) || next[k] !== undefined) continue;
    next[k] = v;
    added.push(k);
  }
  return { next, added };
}

/** Khoá bỏ trùng một dòng history.jsonl */
function historyKey(line: string): string | null {
  try {
    const o = JSON.parse(line) as { timestamp?: unknown; display?: unknown };
    return `${String(o.timestamp)}|${String(o.display)}`;
  } catch {
    return null;
  }
}

/** Dòng lịch sử prompt cần thêm (đã đổi đường dẫn), bỏ dòng máy này đã có */
export function historyToAdd(existing: string, incoming: string[]): { add: string[]; dup: number } {
  const have = new Set<string>();
  for (const line of existing.split('\n')) {
    const k = line.trim() ? historyKey(line) : null;
    if (k) have.add(k);
  }
  const add: string[] = [];
  let dup = 0;
  for (const line of incoming) {
    const k = historyKey(line);
    if (!k) continue;
    if (have.has(k)) {
      dup++;
      continue;
    }
    have.add(k);
    add.push(line);
  }
  return { add, dup };
}

/** Dòng history.jsonl thuộc repo (chính repo hoặc thư mục con; worktree `<repo>.worktrees` không tính) */
export function historyOfRepo(text: string, root: string): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const p = (JSON.parse(line) as { project?: unknown }).project;
      if (typeof p === 'string' && (p === root || p.startsWith(`${root}/`))) out.push(line);
    } catch {
      // Dòng hỏng: bỏ
    }
  }
  return out;
}

/** Chuẩn hoá link origin để nhận ra cùng repo ở máy khác: git@github.com:a/b.git = https://github.com/a/b */
export function normalizeRemote(url: string): string | null {
  let s = url.trim();
  if (!s) return null;
  const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(s);
  if (scp) s = `${scp[1]}/${scp[2]}`;
  else {
    s = s.replace(/^[a-z+]+:\/\//i, '').replace(/^[^@/]+@/, '');
    s = s.replace(/^([^/:]+):\d+\//, '$1/');
  }
  s = s.replace(/\.git\/?$/i, '').replace(/\/+$/, '');
  return s ? s.toLowerCase() : null;
}
