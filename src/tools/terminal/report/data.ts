// Dữ liệu và phép gom cho Báo cáo token. Server trả tổng theo ngày × repo (GET /api/usage);
// mọi phép gom theo kỳ / repo đang chọn làm ở trình duyệt.

export interface DayRow {
  /** YYYY-MM-DD giờ máy */
  d: string;
  /** Đường dẫn repo */
  r: string;
  in: number;
  out: number;
  cw: number;
  cr: number;
  /** null = có model chưa có giá */
  usd: number | null;
  /** Chỉ số phiên */
  s: number[];
}

export interface RepoInfo {
  path: string;
  name: string;
  saved: boolean;
  color: string;
}

export interface UsageData {
  days: DayRow[];
  sessions: number;
  missingPrices: string[];
  today: string;
  todayTokens: number;
  repos: RepoInfo[];
  source: string;
  scannedAt: number;
}

export async function fetchUsage(refresh = false): Promise<UsageData> {
  const res = await fetch(`/api/usage${refresh ? '?refresh=1' : ''}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Lỗi ${res.status}`);
  return data as UsageData;
}

export const OTHER = '#6b6778';
/** Tối đa số chuỗi trên biểu đồ (kể cả "Khác") */
export const MAX_SERIES = 6;

/** Tổng của một nhóm: token theo loại, tiền, tập phiên */
export interface Vec {
  in: number;
  out: number;
  cw: number;
  cr: number;
  usd: number;
  ses: Set<number>;
}

export const zero = (): Vec => ({ in: 0, out: 0, cw: 0, cr: 0, usd: 0, ses: new Set() });
export const tot = (v: Vec) => v.in + v.out + v.cw + v.cr;

export function addRow(v: Vec, row: DayRow): void {
  v.in += row.in;
  v.out += row.out;
  v.cw += row.cw;
  v.cr += row.cr;
  v.usd += row.usd ?? 0;
  for (const s of row.s) v.ses.add(s);
}

export function merge(vs: Vec[]): Vec {
  const out = zero();
  for (const v of vs) {
    out.in += v.in;
    out.out += v.out;
    out.cw += v.cw;
    out.cr += v.cr;
    out.usd += v.usd;
    for (const s of v.ses) out.ses.add(s);
  }
  return out;
}

// ---- Ngày (chuỗi YYYY-MM-DD, giờ máy) ----

const pad = (n: number) => String(n).padStart(2, '0');
export const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const dateOf = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (key: string, n: number) => {
  const d = dateOf(key);
  d.setDate(d.getDate() + n);
  return keyOf(d);
};
export const monthStart = (y: number, m: number) => keyOf(new Date(y, m, 1));
export const monthEnd = (y: number, m: number) => keyOf(new Date(y, m + 1, 0));
export const daysBetween = (a: string, b: string) => Math.round((dateOf(b).getTime() - dateOf(a).getTime()) / 86_400_000) + 1;

const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
export const dm = (key: string) => {
  const d = dateOf(key);
  return `${d.getDate()}/${d.getMonth() + 1}`;
};
export const dmy = (key: string) => `${dm(key)}/${dateOf(key).getFullYear()}`;
export const longDay = (key: string) => `${WD[dateOf(key).getDay()]}, ${dmy(key)}`;

/** Tổng theo repo trong khoảng [from, to] (gồm cả 2 đầu) */
export interface Agg {
  /** repo index → tổng */
  per: Vec[];
  /** repo index → số ngày có dùng */
  dp: number[];
  /** repo index → ngày dùng gần nhất ('' = chưa dùng) */
  last: string[];
  /** Số ngày có ít nhất 1 repo đang chọn được dùng */
  days: number;
}

/** Dữ liệu đã đánh chỉ mục: ngày → các dòng (repo index, dòng) */
export interface Index {
  repos: RepoInfo[];
  byDay: Map<string, { i: number; row: DayRow }[]>;
  first: string;
}

export function buildIndex(data: UsageData): Index {
  const pos = new Map(data.repos.map((r, i) => [r.path, i]));
  const byDay = new Map<string, { i: number; row: DayRow }[]>();
  for (const row of data.days) {
    const i = pos.get(row.r);
    if (i == null) continue;
    let list = byDay.get(row.d);
    if (!list) {
      list = [];
      byDay.set(row.d, list);
    }
    list.push({ i, row });
  }
  return { repos: data.repos, byDay, first: data.days[0]?.d ?? data.today };
}

export function aggregate(ix: Index, from: string, to: string, sel: Set<number>): Agg {
  const n = ix.repos.length;
  const per = Array.from({ length: n }, zero);
  const dp = new Array<number>(n).fill(0);
  const last = new Array<string>(n).fill('');
  let days = 0;
  // Đi theo các ngày có dữ liệu (ít hơn số ngày trong kỳ khi kỳ dài)
  for (const [d, list] of ix.byDay) {
    if (d < from || d > to) continue;
    let active = false;
    for (const { i, row } of list) {
      addRow(per[i], row);
      dp[i]++;
      if (d > last[i]) last[i] = d;
      if (sel.has(i)) active = true;
    }
    if (active) days++;
  }
  return { per, dp, last, days };
}

/** Bỏ tiền tố chung cho tiêu đề cột: "ecom-platform-channel-api" → "…channel-api" */
export function shortName(name: string, all: string[]): string {
  for (let x = name.indexOf('-'); x > 0; x = name.indexOf('-', x + 1)) {
    const prefix = name.slice(0, x + 1);
    if ((prefix.match(/-/g) ?? []).length >= 2 && all.some((o) => o !== name && o.startsWith(prefix))) return `…${name.slice(prefix.length)}`;
  }
  return name;
}

/** Bước lưới tròn: 1, 2, 5 × 10ⁿ */
export function nice(m: number): number {
  if (m <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(m));
  const f = m / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

/** CSV có BOM UTF-8 để Excel đọc đúng tiếng Việt */
export function downloadCsv(name: string, rows: (string | number)[][]): void {
  const esc = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = `﻿${rows.map((r) => r.map(esc).join(',')).join('\n')}`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
