// Kiểu dữ liệu và gọi API của Log phiên (server/sessionLog.ts)

export interface Usage {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  costUsd: number | null;
}

export interface LogTool {
  id: string;
  name: string;
  args: string;
  output: string;
  truncated: boolean;
  isError: boolean;
  pending: boolean;
  ms: number | null;
}

export interface LogAsk {
  question: string;
  answer?: string;
}

export interface LogTurn {
  at: number;
  durationMs: number;
  input: string;
  isCommand: boolean;
  interrupted: boolean;
  tools: LogTool[];
  asks: LogAsk[];
  output: string;
  usage: Usage;
}

export type SessionStatus = 'ok' | 'err' | 'wait' | 'stop' | 'run';

export interface LogSessionSummary {
  id: string;
  repo: string;
  repoName: string;
  repoSaved: boolean;
  cwd: string;
  branch: string;
  model: string;
  title: string;
  start: number;
  end: number;
  status: SessionStatus;
  firstInput: string;
  turns: number;
  usage: Usage;
  toolCount: number;
  toolErrors: number;
}

export interface LogSession extends LogSessionSummary {
  turnsDetail: LogTurn[];
}

export interface SessionList {
  items: LogSessionSummary[];
  total: number;
  todayCount: number;
  colors: Record<string, string>;
  source: string;
  scannedAt: number;
}

async function request<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Lỗi ${res.status}`);
  return data as T;
}

export const logApi = {
  list: (q = '') => request<SessionList>(`/api/sessions${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  detail: (id: string) => request<LogSession>(`/api/sessions/${encodeURIComponent(id)}`),
  toolOutput: (id: string, toolId: string) =>
    request<{ output: string }>(`/api/sessions/${encodeURIComponent(id)}/tools/${encodeURIComponent(toolId)}`),
};

export const STATUS_LABELS: Record<SessionStatus, string> = {
  ok: 'Xong',
  err: 'Có lỗi',
  stop: 'Đã dừng',
  wait: 'Chờ bạn',
  run: 'Đang chạy',
};

export const OTHER_COLOR = '#6b6778';

/** 1.2K, 3.4M, 1.39B */
export function fmtTokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2).replace(/\.?0+$/, '')}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '')}K`;
  return String(Math.round(n));
}

/** $0.45, $2,819 (từ 1.000 trở lên bỏ số lẻ); null = thiếu giá model */
export function fmtUsd(n: number | null): string {
  if (n == null) return '—';
  if (n >= 1000) return `$${Math.round(n).toLocaleString('en-US')}`;
  return `$${n.toFixed(2)}`;
}

export const totalTokens = (u: Usage) => u.input + u.output + u.cacheWrite + u.cacheRead;

/** 0.2s, 38s, 4m 12s, 1h 05m */
export function fmtDuration(ms: number | null): string {
  if (ms == null) return '';
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
export const clock = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** "Hôm nay", "Hôm qua", "30/11/2026" */
export function dayLabel(t: number, now = Date.now()): string {
  const key = dayKey(t);
  if (key === dayKey(now)) return 'Hôm nay';
  if (key === dayKey(now - 86_400_000)) return 'Hôm qua';
  const d = new Date(t);
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
}
