import { type MouseEvent as ReactMouseEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { fmtTokens as fmt, fmtUsd as usd } from '../log/api.ts';
import '../log/log.css';
import {
  type Agg,
  addDays,
  aggregate,
  buildIndex,
  daysBetween,
  dm,
  dmy,
  downloadCsv,
  fetchUsage,
  type Index,
  keyOf,
  longDay,
  MAX_SERIES,
  merge,
  monthEnd,
  monthStart,
  nice,
  OTHER,
  shortName,
  tot,
  type UsageData,
  type Vec,
  zero,
} from './data.ts';
import './report.css';

type Mode = 'day' | 'month' | 'year';
type Metric = 'tok' | 'usd';

interface Bucket {
  /** Nhãn trục */
  l: string;
  /** Nhãn đủ (tooltip, bảng) */
  long: string;
  from: string;
  to: string;
  fut: boolean;
  now: boolean;
  /** Bấm vào thì đi xuống cấp nhỏ hơn */
  drill?: { mode: Mode; y: number; m?: number };
}

interface Series {
  name: string;
  color: string;
  ids: number[];
  oth?: boolean;
}

const PALETTE = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
const TYPES = [
  { k: 'Input', c: '#b9aefc', f: (v: Vec) => v.in },
  { k: 'Output', c: '#8b7cf6', f: (v: Vec) => v.out },
  { k: 'Cache ghi', c: '#6a5bd0', f: (v: Vec) => v.cw },
  { k: 'Cache đọc', c: '#4a3f96', f: (v: Vec) => v.cr },
];
const POLL_MS = 30_000;
const RANK_LIMIT = 5;
const UNIT: Record<Mode, string> = { day: 'ngày', month: 'tháng', year: 'năm' };
const NOW_LABEL: Record<Mode, string> = { day: 'Hôm nay', month: 'Tháng này', year: 'Năm nay' };

const Sw = ({ c }: { c: string }) => <i className="sw" style={{ background: c }} />;

interface Props {
  onClose: () => void;
  /** Mở màn Log phiên */
  onOpenLog?: () => void;
}

export function ReportView({ onClose, onOpenLog }: Props) {
  const [data, setData] = useState<UsageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('day');
  const [dEnd, setDEnd] = useState<string | null>(null);
  const [dMonth, setDMonth] = useState<{ y: number; m: number } | null>(null);
  const [cy, setCy] = useState(new Date().getFullYear());
  const [metric, setMetric] = useState<Metric>('tok');
  /** Đường dẫn repo đang chọn; null = tất cả */
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [popOpen, setPopOpen] = useState(false);
  const [popQ, setPopQ] = useState('');
  const [rkMore, setRkMore] = useState(false);
  const [hover, setHover] = useState(-1);
  const [sort, setSort] = useState<{ k: string; d: 1 | -1 }>({ k: 'tok', d: -1 });
  const [opened, setOpened] = useState<Set<number>>(new Set());
  const popRef = useRef<HTMLDivElement>(null);
  const selBtnRef = useRef<HTMLButtonElement>(null);
  const popOpenRef = useRef(popOpen);
  popOpenRef.current = popOpen;

  const load = useCallback(async (refresh = false) => {
    try {
      setData(await fetchUsage(refresh));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void load(true);
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  // Esc: đóng popover trước, lần nữa mới đóng màn. Bắt ở pha capture để terminal phía sau không nhận phím.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (popOpenRef.current) setPopOpen(false);
      else onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  // Bấm ra ngoài popover thì đóng
  useEffect(() => {
    if (!popOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!popRef.current?.contains(t) && !selBtnRef.current?.contains(t)) setPopOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [popOpen]);

  const ix: Index | null = useMemo(() => (data ? buildIndex(data) : null), [data]);
  const repos = data?.repos ?? [];
  const today = data?.today ?? keyOf(new Date());
  const end30 = dEnd ?? today;
  const curYear = Number(today.slice(0, 4));
  const first = ix?.first ?? today;
  const firstYear = Number((ix?.first ?? today).slice(0, 4));

  const sel = useMemo(() => {
    const all = repos.map((_, i) => i);
    if (!picked) return new Set(all);
    const s = new Set(all.filter((i) => picked.has(repos[i].path)));
    return s.size ? s : new Set(all);
  }, [repos, picked]);
  const isAll = sel.size === repos.length;
  const S = useMemo(() => [...sel].sort((a, b) => a - b), [sel]);
  const colorOf = (i: number) => repos[i]?.color ?? OTHER;

  // ---- Kỳ đang xem ----
  const period = useMemo(() => {
    if (mode === 'day' && dMonth) {
      const { y, m } = dMonth;
      return {
        lbl: `Tháng ${m + 1}, ${y}`,
        from: monthStart(y, m),
        to: monthEnd(y, m),
        prev: { from: monthStart(y, m - 1), to: monthEnd(y, m - 1), lbl: 'tháng trước' },
      };
    }
    if (mode === 'day') {
      const from = addDays(end30, -29);
      return {
        lbl: `${dm(from)} – ${dmy(end30)}`,
        from,
        to: end30,
        prev: { from: addDays(from, -30), to: addDays(from, -1), lbl: '30 ngày trước' },
      };
    }
    if (mode === 'month')
      return {
        lbl: `Năm ${cy}`,
        from: `${cy}-01-01`,
        to: `${cy}-12-31`,
        prev: { from: `${cy - 1}-01-01`, to: `${cy - 1}-12-31`, lbl: 'năm trước' },
      };
    return { lbl: firstYear === curYear ? String(curYear) : `${firstYear} – ${curYear}`, from: `${firstYear}-01-01`, to: today, prev: null };
  }, [mode, dMonth, end30, cy, firstYear, curYear, today]);

  const buckets: Bucket[] = useMemo(() => {
    if (mode === 'day') {
      const n = daysBetween(period.from, period.to);
      return Array.from({ length: n }, (_, i) => {
        const key = addDays(period.from, i);
        const day = Number(key.slice(8));
        return { l: day === 1 || i === 0 ? dm(key) : String(day), long: longDay(key), from: key, to: key, fut: key > today, now: key === today };
      });
    }
    if (mode === 'month')
      return Array.from({ length: 12 }, (_, m) => {
        const from = monthStart(cy, m);
        return {
          l: `Th${m + 1}`,
          long: `Tháng ${m + 1}/${cy}`,
          from,
          to: monthEnd(cy, m),
          fut: from > today,
          now: today.slice(0, 7) === from.slice(0, 7),
          drill: { mode: 'day' as Mode, y: cy, m },
        };
      });
    return Array.from({ length: curYear - firstYear + 1 }, (_, k) => {
      const y = firstYear + k;
      return { l: String(y), long: `Năm ${y}`, from: `${y}-01-01`, to: `${y}-12-31`, fut: false, now: y === curYear, drill: { mode: 'month' as Mode, y } };
    });
  }, [mode, period, cy, firstYear, curYear, today]);

  const cur: Agg | null = useMemo(() => (ix ? aggregate(ix, period.from, period.to, sel) : null), [ix, period, sel]);
  const prev: Agg | null = useMemo(
    () => (ix && period.prev ? aggregate(ix, period.prev.from, period.prev.to, sel) : null),
    [ix, period, sel],
  );
  const BV = useMemo(() => (ix ? buckets.map((b) => ({ b, ...aggregate(ix, b.from, b.to, sel) })) : []), [ix, buckets, sel]);

  const pick = (a: Agg) => merge(S.map((i) => a.per[i]));
  const C = cur ? pick(cur) : zero();
  const PV = prev ? pick(prev) : null;
  const val = (v: Vec) => (metric === 'tok' ? tot(v) : v.usd);
  const fv = (n: number) => (metric === 'tok' ? fmt(n) : usd(n));

  // Chuỗi trên biểu đồ: top repo có màu trong kỳ, quá MAX_SERIES thì phần còn lại gộp "Khác"
  const SER: Series[] = useMemo(() => {
    if (!cur) return [];
    const colored = S.filter((i) => repos[i].color !== OTHER).sort((a, b) => tot(cur.per[b]) - tot(cur.per[a]));
    const top = colored.slice(0, S.length > MAX_SERIES ? MAX_SERIES - 1 : MAX_SERIES).filter((i) => tot(cur.per[i]) > 0 || S.length <= MAX_SERIES);
    const rest = S.filter((i) => !top.includes(i));
    top.sort((a, b) => PALETTE.indexOf(repos[a].color) - PALETTE.indexOf(repos[b].color));
    const list: Series[] = top.map((i) => ({ name: repos[i].name, color: repos[i].color, ids: [i] }));
    if (rest.length) list.push({ name: `Khác (${rest.length} repo)`, color: OTHER, ids: rest, oth: true });
    return list;
  }, [cur, S, repos]);
  const sv = (s: Series, per: Vec[]) => merge(s.ids.map((i) => per[i]));
  const othS = SER.find((s) => s.oth);

  const ranked = cur ? S.map((i) => ({ i, v: cur.per[i] })).sort((a, b) => tot(b.v) - tot(a.v)) : [];

  // ---- Điều hướng ----
  const go = (d: { mode: Mode; y: number; m?: number }) => {
    setMode(d.mode);
    setCy(d.y);
    setDMonth(d.mode === 'day' && d.m != null ? { y: d.y, m: d.m } : null);
    setHover(-1);
  };
  const prevDisabled = mode === 'year' || (mode === 'day' ? period.from <= first : cy <= firstYear);
  const nextDisabled = mode === 'year' || (mode === 'day' ? period.to >= today : cy >= curYear);
  const stepPeriod = (dir: 1 | -1) => {
    if (mode === 'day' && !dMonth) {
      const next = addDays(end30, 30 * dir);
      setDEnd(next > today ? today : next);
    } else if (mode === 'day' && dMonth) {
      const d = new Date(dMonth.y, dMonth.m + dir, 1);
      setDMonth({ y: d.getFullYear(), m: d.getMonth() });
    } else setCy((y) => y + dir);
  };
  const isLast30 = mode === 'day' && !dMonth && end30 === today;

  // ---- Chọn repo ----
  const setSel = (next: Set<number>) => {
    if (!next.size || next.size === repos.length) setPicked(null);
    else setPicked(new Set([...next].map((i) => repos[i].path)));
  };
  const toggleRepo = (i: number, on: boolean) => {
    const next = new Set(sel);
    if (on) next.add(i);
    else if (next.size > 1) next.delete(i); // Luôn giữ ít nhất 1 repo
    setSel(next);
  };
  const solo = (i: number) => setSel(new Set([i]));

  const exportCsv = () => {
    const head = ['Kỳ', ...S.map((i) => repos[i].name), 'Tổng token', 'Chi phí USD', 'Phiên'];
    const rows = BV.filter((x) => !x.b.fut).map((x) => {
      const t = merge(S.map((i) => x.per[i]));
      return [x.b.long, ...S.map((i) => tot(x.per[i])), tot(t), t.usd.toFixed(2), t.ses.size];
    });
    downloadCsv(`bao-cao-token-${mode}-${period.from}_${period.to}.csv`, [head, ...rows]);
  };

  // ---- Vẽ ----
  const pct = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 100) : null);
  const delta = (a: number, b: number) => {
    if (!period.prev) return null;
    // Kỳ trước bắt đầu trước ngày đầu tiên có log: so sánh không có nghĩa (Claude Code chỉ giữ log 30 ngày)
    if (period.prev.from < first) return <span className="na">Chưa có số liệu kỳ trước</span>;
    const p = pct(a, b);
    if (p == null) return null;
    return (
      <>
        <b>
          {p > 0 ? '▲' : p < 0 ? '▼' : ''} {Math.abs(p)}%
        </b>{' '}
        so với {period.prev.lbl}
      </>
    );
  };
  const peak = BV.reduce<{ s: number; b: Bucket | null }>(
    (m, x) => {
      const s = S.reduce((q, i) => q + tot(x.per[i]), 0);
      return s > m.s ? { s, b: x.b } : m;
    },
    { s: 0, b: null },
  );
  const used = ranked.filter((x) => tot(x.v)).length;
  const top = ranked[0];
  const T = tot(C) || 1;

  const kpis: [string, React.ReactNode, React.ReactNode][] = [
    ['Tổng token', fmt(tot(C)), PV ? delta(tot(C), tot(PV)) : `Từ ${dmy(first)} đến nay`],
    ['Chi phí ước tính', usd(C.usd), PV ? delta(C.usd, PV.usd) : 'Theo bảng giá trong Cài đặt'],
    ['Phiên làm việc', C.ses.size.toLocaleString('vi-VN'), `${cur?.days ?? 0} ngày có dùng · ${used}/${S.length} repo`],
    [
      'Trung bình / ngày dùng',
      fmt(cur?.days ? tot(C) / cur.days : 0),
      peak.b ? (
        <>
          Cao nhất: <b>{fmt(peak.s)}</b> · {peak.b.long}
        </>
      ) : (
        '—'
      ),
    ],
    [
      'Repo dùng nhiều nhất',
      top && tot(top.v) ? <span className="kv-name">{repos[top.i].name}</span> : '—',
      top && tot(C) ? (
        <>
          <b>{Math.round((tot(top.v) / tot(C)) * 100)}%</b> tổng token
        </>
      ) : (
        ''
      ),
    ],
  ];

  const popList = cur
    ? repos
        .map((r, i) => ({ i, t: tot(cur.per[i]) }))
        .sort((a, b) => b.t - a.t)
        .filter((x) => !popQ.trim() || repos[x.i].name.toLowerCase().includes(popQ.trim().toLowerCase()))
    : [];
  const EX = repos.map((_, i) => i).filter((i) => !sel.has(i));

  const allNames = repos.map((r) => r.name);
  const pastDays = daysBetween(period.from, period.to > today ? today : period.to);

  // Bảng theo repo
  const repoRows = cur
    ? S.map((i) => {
        const v = cur.per[i];
        return {
          i,
          n: repos[i].name,
          days: cur.dp[i],
          last: cur.last[i],
          ses: v.ses.size,
          tok: tot(v),
          io: v.in + v.out,
          usd: v.usd,
          avg: v.ses.size ? tot(v) / v.ses.size : 0,
          pct: tot(v) / T,
          v,
        };
      })
    : [];
  repoRows.sort((a, b) => {
    if (sort.k === 'n') return a.n.localeCompare(b.n) * sort.d;
    if (sort.k === 'last') return a.last.localeCompare(b.last) * sort.d;
    return ((a[sort.k as 'tok'] as number) - (b[sort.k as 'tok'] as number)) * sort.d;
  });
  const ago = (key: string) => {
    const n = daysBetween(key, today) - 1;
    return n === 0 ? 'hôm nay' : n === 1 ? 'hôm qua' : `${n} ngày trước`;
  };
  const RCOL = [
    { k: 'n', l: 'Repo' },
    { k: 'days', l: 'Ngày dùng' },
    { k: 'last', l: 'Dùng gần nhất' },
    { k: 'ses', l: 'Phiên' },
    { k: 'tok', l: 'Token' },
    { k: 'io', l: 'Input / Output' },
    { k: 'usd', l: 'Chi phí' },
    { k: 'avg', l: 'TB / phiên' },
    { k: 'pct', l: '% tổng' },
  ];

  const empty = data && data.days.length === 0;

  return (
    <div className="tko" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="tkm tkrm" role="dialog" aria-label="Báo cáo token">
        <div className="tkh">
          <h2>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
            </svg>
            Báo cáo token
          </h2>
          <div className="tkseg">
            {(['day', 'month', 'year'] as Mode[]).map((m) => (
              <button
                key={m}
                className={mode === m ? 'on' : ''}
                onClick={() => {
                  setMode(m);
                  setDMonth(null);
                  if (m === 'day') setDEnd(null);
                  setHover(-1);
                }}
              >
                {m === 'day' ? 'Ngày' : m === 'month' ? 'Tháng' : 'Năm'}
              </button>
            ))}
          </div>
          <div className="tknav">
            <button className="ib" title="Kỳ trước" disabled={prevDisabled} onClick={() => stepPeriod(-1)}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="m15 6-6 6 6 6" />
              </svg>
            </button>
            <b>{period.lbl}</b>
            <button className="ib" title="Kỳ sau" disabled={nextDisabled} onClick={() => stepPeriod(1)}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="m9 6 6 6-6 6" />
              </svg>
            </button>
          </div>
          <button
            className={`tkbtn${isLast30 ? ' on' : ''}`}
            onClick={() => {
              setMode('day');
              setDMonth(null);
              setDEnd(null);
              setCy(curYear);
            }}
          >
            30 ngày gần nhất
          </button>
          <button className="tkbtn" title='Tải CSV đủ từng repo (không gộp "Khác")' onClick={exportCsv} disabled={!data}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
            </svg>
            Xuất CSV
          </button>
          {onOpenLog && (
            <button className="tkbtn" title="Mở Log phiên" onClick={onOpenLog}>
              Log phiên
            </button>
          )}
          <button className="ib" title="Đóng (Esc)" onClick={onClose}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        <div className="tkf">
          <span className="lb">Repo</span>
          <button ref={selBtnRef} className={`rsel${popOpen ? ' open' : ''}`} onClick={() => (setPopOpen((o) => !o), setPopQ(''))}>
            {isAll ? (
              <>
                Tất cả repo <b>{repos.length}</b>
              </>
            ) : (
              <>
                Đã chọn{' '}
                <b>
                  {sel.size}/{repos.length}
                </b>
              </>
            )}
            <span className="cv2">▾</span>
          </button>
          {!isAll && EX.length < S.length && (
            <>
              <span className="lb">Trừ</span>
              {EX.slice(0, 3).map((i) => (
                <span className="tchip ex" key={i}>
                  <Sw c={colorOf(i)} />
                  {repos[i].name}
                  <button title="Thêm lại" onClick={() => toggleRepo(i, true)}>
                    ×
                  </button>
                </span>
              ))}
              {EX.length > 3 && <span className="tchip">+{EX.length - 3}</span>}
            </>
          )}
          {!isAll && EX.length >= S.length && cur && (
            <>
              {[...S]
                .sort((a, b) => tot(cur.per[b]) - tot(cur.per[a]))
                .slice(0, 3)
                .map((i) => (
                  <span className="tchip on" key={i}>
                    <Sw c={colorOf(i)} />
                    {repos[i].name}
                    <button title="Bỏ lọc repo này" onClick={() => toggleRepo(i, false)}>
                      ×
                    </button>
                  </span>
                ))}
              {S.length > 3 && <span className="tchip on">+{S.length - 3}</span>}
            </>
          )}
          {!isAll && (
            <button className="tclr" onClick={() => setPicked(null)}>
              Xoá lọc
            </button>
          )}
          <span className="sp" />
          {data && data.missingPrices.length > 0 && (
            <span className="note warn" title={data.missingPrices.join(', ')}>
              Thiếu giá {data.missingPrices.length} model, chi phí chưa đủ · sửa trong Cài đặt
            </span>
          )}
          <span className="note" title={data?.source}>
            Nguồn: log phiên Claude Code (~/.claude/projects/*.jsonl)
          </span>
          {popOpen && (
            <div className="rpop" ref={popRef}>
              <label className="rq">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" />
                </svg>
                {/* biome-ignore lint/a11y/noAutofocus: mở popover là để tìm repo */}
                <input autoFocus value={popQ} placeholder="Tìm repo" onChange={(e) => setPopQ(e.target.value)} />
              </label>
              <div className="pl2">
                {popList.length ? (
                  popList.map(({ i, t }) => (
                    <label className={`pr${t ? '' : ' none'}`} key={repos[i].path} title={repos[i].path}>
                      <input type="checkbox" checked={sel.has(i)} onChange={(e) => toggleRepo(i, e.target.checked)} />
                      <Sw c={colorOf(i)} />
                      <span className="rnm">
                        {repos[i].name}
                        {!repos[i].saved && <em> · chưa lưu</em>}
                      </span>
                      <small>{t ? fmt(t) : '—'}</small>
                      <button
                        className="only"
                        onClick={(e) => {
                          e.preventDefault();
                          solo(i);
                        }}
                      >
                        Chỉ repo này
                      </button>
                    </label>
                  ))
                ) : (
                  <div className="pe">Không có repo khớp “{popQ}”</div>
                )}
              </div>
              <div className="pf2">
                <span>
                  {sel.size}/{repos.length} đã chọn
                </span>
                <button
                  onClick={() =>
                    cur &&
                    setSel(
                      new Set(
                        repos
                          .map((_, i) => i)
                          .sort((a, b) => tot(cur.per[b]) - tot(cur.per[a]))
                          .slice(0, 5),
                      ),
                    )
                  }
                >
                  Top 5
                </button>
                <button onClick={() => setPicked(null)}>Chọn tất cả</button>
              </div>
            </div>
          )}
        </div>

        <div className="tkbody">
          {error && !data && <div className="lge">Không đọc được số liệu token: {error}</div>}
          {!data && !error && <div className="lgload">Đang đọc log phiên…</div>}
          {empty && (
            <div className="lge">
              Chưa có log phiên Claude Code nào.
              <br />
              Đang quét <code>{data.source}</code>
            </div>
          )}
          {data && !empty && cur && (
            <>
              <div className="kpis">
                {kpis.map(([k, v, d]) => (
                  <div className="kpi" key={k}>
                    <div className="kk">{k}</div>
                    <div className="kv">{v}</div>
                    <div className="kd">{d}</div>
                  </div>
                ))}
              </div>

              <div className="tkgrid">
                <div className="card">
                  <h3>
                    {metric === 'tok' ? 'Token' : 'Chi phí'} theo {UNIT[mode]}
                    <span className="tsub">
                      {[
                        othS ? `top ${SER.length - 1} repo + Khác` : '',
                        mode === 'year' ? 'bấm cột để xem theo tháng' : mode === 'month' ? 'bấm cột để xem theo ngày' : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <div className="mtg r">
                      <button className={metric === 'tok' ? 'on' : ''} onClick={() => setMetric('tok')}>
                        Token
                      </button>
                      <button className={metric === 'usd' ? 'on' : ''} onClick={() => setMetric('usd')}>
                        Chi phí
                      </button>
                    </div>
                  </h3>
                  <Chart
                    BV={BV}
                    SER={SER}
                    S={S}
                    val={val}
                    metric={metric}
                    hover={hover}
                    setHover={setHover}
                    fv={fv}
                    onDrill={(b) => b.drill && go(b.drill)}
                    sv={sv}
                    wide={mode === 'year'}
                  />
                  <div className="lgd">
                    {SER.map((s) => (
                      <span key={s.name}>
                        <Sw c={s.color} />
                        {s.name}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="card">
                  <h3>
                    Theo repo <span className="tsub">{S.length} repo · bấm để lọc riêng</span>
                  </h3>
                  <ul className="rk">
                    {(rkMore ? ranked : ranked.slice(0, RANK_LIMIT)).map(({ i, v }, k) => {
                      const mx = Math.max(1, tot(ranked[0]?.v ?? zero()));
                      return (
                        // biome-ignore lint/a11y/useKeyWithClickEvents: có nút tương đương ở bộ lọc repo
                        <li
                          key={repos[i].path}
                          className={`${sel.size === 1 ? 'solo' : ''}${tot(v) ? '' : ' none'}`}
                          onClick={() => (sel.size === 1 && sel.has(i) ? setPicked(null) : solo(i))}
                        >
                          <div className="t1">
                            <span className="no">{k + 1}</span>
                            <Sw c={colorOf(i)} />
                            <span className="rnm" title={repos[i].path}>
                              {repos[i].name}
                            </span>
                            <b>{tot(v) ? fmt(tot(v)) : '—'}</b>
                          </div>
                          <div className="ln">
                            <div className="bar">
                              <span style={{ width: `${(tot(v) / mx) * 100}%`, background: colorOf(i) }} />
                            </div>
                            <div className="t2">
                              <span>{Math.round((tot(v) / T) * 100)}%</span>
                              <span>{usd(v.usd)}</span>
                              <span>{v.ses.size} phiên</span>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                    {ranked.length > RANK_LIMIT && (
                      // biome-ignore lint/a11y/useKeyWithClickEvents: phụ trợ
                      <li className="more2" onClick={() => setRkMore((m) => !m)}>
                        {rkMore ? (
                          'Thu gọn ▴'
                        ) : (
                          <>
                            Xem thêm {ranked.length - RANK_LIMIT} repo ▾{' '}
                            <span>{fmt(ranked.slice(RANK_LIMIT).reduce((s, x) => s + tot(x.v), 0))}</span>
                          </>
                        )}
                      </li>
                    )}
                    {sel.size === 1 && (
                      // biome-ignore lint/a11y/useKeyWithClickEvents: phụ trợ
                      <li className="more2" onClick={() => setPicked(null)}>
                        Hiện lại tất cả repo
                      </li>
                    )}
                  </ul>
                  <div className="ttype">
                    <h3>
                      Loại token <span className="tsub" title="Cache đọc rẻ hơn ~10 lần input nên chiếm nhiều token nhưng ít chi phí">cache đọc rẻ ~10 lần input</span>
                    </h3>
                    <div className="stk">
                      {TYPES.map((x) => (
                        <span key={x.k} style={{ flex: x.f(C), background: x.c }} title={`${x.k}: ${fmt(x.f(C))}`} />
                      ))}
                    </div>
                    <div className="grid2">
                      {TYPES.map((x) => (
                        <div className="trow" key={x.k}>
                          <Sw c={x.c} />
                          {x.k}
                          <b>{fmt(x.f(C))}</b>
                          <small>{Math.round((x.f(C) / T) * 100)}%</small>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="card">
                <h3>
                  Chi tiết theo {UNIT[mode]}
                  <span className="tsub">
                    {period.lbl} · {metric === 'tok' ? 'token' : 'chi phí USD'}
                    {othS ? ' · cột giống biểu đồ, xem đủ từng repo ở mục Theo repo' : ''}
                  </span>
                </h3>
                <div className="tbl">
                  <table>
                    <thead>
                      <tr>
                        <th>{mode === 'day' ? 'Ngày' : mode === 'month' ? 'Tháng' : 'Năm'}</th>
                        {SER.map((s) => (
                          <th key={s.name} title={s.oth ? s.ids.map((i) => repos[i].name).join(', ') : s.name}>
                            <Sw c={s.color} />
                            {s.oth ? s.name : shortName(s.name, allNames)}
                          </th>
                        ))}
                        <th>Tổng</th>
                        <th>Phiên</th>
                      </tr>
                    </thead>
                    <tbody>
                      {BV.map((x, k) => ({ x, k }))
                        .filter(({ x }) => !x.b.fut)
                        .reverse()
                        .map(({ x, k }) => {
                          const t = merge(S.map((i) => x.per[i]));
                          return (
                            <tr key={k} className={`${x.b.now ? 'now' : ''}${x.b.drill ? ' drill' : ''}`} onClick={() => x.b.drill && go(x.b.drill)}>
                              <td>
                                {x.b.long}
                                {x.b.now && <span className="nowtag">{NOW_LABEL[mode]}</span>}
                              </td>
                              {SER.map((s) => {
                                const v = val(sv(s, x.per));
                                return (
                                  <td key={s.name} className={v ? '' : 'z'}>
                                    {v ? fv(v) : '—'}
                                  </td>
                                );
                              })}
                              <td className={`tot${val(t) ? '' : ' z'}`}>{val(t) ? fv(val(t)) : '—'}</td>
                              <td className={t.ses.size ? '' : 'z'}>{t.ses.size || '—'}</td>
                            </tr>
                          );
                        })}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>Cộng</td>
                        {SER.map((s) => (
                          <td key={s.name}>{fv(val(sv(s, cur.per)))}</td>
                        ))}
                        <td>{fv(val(C))}</td>
                        <td>{C.ses.size}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              <div className="card">
                <h3>
                  Chi tiết theo repo
                  <span className="tsub">
                    {period.lbl} · {repoRows.filter((r) => r.tok).length}/{repoRows.length} repo có dùng · bấm 1 dòng để xem theo {UNIT[mode]}
                  </span>
                </h3>
                <div className="tbl tall">
                  <table className="rtb">
                    <thead>
                      <tr>
                        {RCOL.map((c) => (
                          <th
                            key={c.k}
                            className={sort.k === c.k ? 'srt' : ''}
                            onClick={() => setSort((s) => (s.k === c.k ? { k: c.k, d: (-s.d as 1 | -1) } : { k: c.k, d: c.k === 'n' ? 1 : -1 }))}
                          >
                            {c.l}
                            {sort.k === c.k ? (sort.d === -1 ? ' ↓' : ' ↑') : ''}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {repoRows.map((r) => {
                        const op = opened.has(r.i);
                        const sub = op ? BV.filter((x) => !x.b.fut && tot(x.per[r.i]) > 0).reverse() : [];
                        return [
                          <tr
                            key={repos[r.i].path}
                            className={`rr${op ? ' op' : ''}${r.tok ? '' : ' none'}`}
                            onClick={() =>
                              setOpened((o) => {
                                const n = new Set(o);
                                if (n.has(r.i)) n.delete(r.i);
                                else n.add(r.i);
                                return n;
                              })
                            }
                          >
                            <td title={repos[r.i].path}>
                              <span className="cv3">▸</span>
                              <Sw c={colorOf(r.i)} />
                              {r.n}
                              {!repos[r.i].saved && <small> · chưa lưu</small>}
                            </td>
                            <td className={r.days ? '' : 'z'}>
                              {r.days ? (
                                <>
                                  {r.days}
                                  <small> / {pastDays}</small>
                                </>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className={r.last ? '' : 'z'}>
                              {r.last ? (
                                <>
                                  {dmy(r.last)}
                                  <small> · {ago(r.last)}</small>
                                </>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td>{r.ses || '—'}</td>
                            <td className="tot">{r.tok ? fmt(r.tok) : '—'}</td>
                            <td>{r.tok ? `${fmt(r.v.in)} / ${fmt(r.v.out)}` : '—'}</td>
                            <td>{r.tok ? usd(r.usd) : '—'}</td>
                            <td>{r.avg ? fmt(r.avg) : '—'}</td>
                            <td>
                              <span className="pb">
                                <i style={{ width: `${r.pct * 100}%`, background: colorOf(r.i) }} />
                              </span>
                              {Math.round(r.pct * 100)}%
                            </td>
                          </tr>,
                          ...(op
                            ? sub.length
                              ? sub.map((x) => {
                                  const v = x.per[r.i];
                                  return (
                                    <tr className="rsub" key={`${repos[r.i].path}-${x.b.from}`}>
                                      <td>{x.b.long}</td>
                                      <td>{mode === 'day' ? '' : `${x.dp[r.i]} ngày`}</td>
                                      <td />
                                      <td>{v.ses.size}</td>
                                      <td className="tot">{fmt(tot(v))}</td>
                                      <td>
                                        {fmt(v.in)} / {fmt(v.out)}
                                      </td>
                                      <td>{usd(v.usd)}</td>
                                      <td>{v.ses.size ? fmt(tot(v) / v.ses.size) : '—'}</td>
                                      <td>
                                        {r.tok ? Math.round((tot(v) / r.tok) * 100) : 0}%<small> của repo</small>
                                      </td>
                                    </tr>
                                  );
                                })
                              : [
                                  <tr className="rsub" key={`${repos[r.i].path}-none`}>
                                    <td colSpan={9}>Không dùng trong kỳ này</td>
                                  </tr>,
                                ]
                            : []),
                        ];
                      })}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>Cộng {repoRows.length} repo</td>
                        <td>
                          {cur.days}
                          <small> ngày có dùng</small>
                        </td>
                        <td />
                        <td>{C.ses.size}</td>
                        <td>{fmt(tot(C))}</td>
                        <td>
                          {fmt(C.in)} / {fmt(C.out)}
                        </td>
                        <td>{usd(C.usd)}</td>
                        <td>{C.ses.size ? fmt(tot(C) / C.ses.size) : '—'}</td>
                        <td>100%</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

interface ChartProps {
  BV: ({ b: Bucket } & Agg)[];
  SER: Series[];
  S: number[];
  val: (v: Vec) => number;
  fv: (n: number) => string;
  sv: (s: Series, per: Vec[]) => Vec;
  metric: Metric;
  hover: number;
  setHover: (k: number) => void;
  onDrill: (b: Bucket) => void;
  wide: boolean;
}

/** Biểu đồ cột chồng theo repo, giãn theo khung; rê cả cột dọc để xem tooltip */
function Chart({ BV, SER, S, val, fv, sv, metric, hover, setHover, onDrill, wide }: ChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 320 });
  const [tipPos, setTipPos] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ w: Math.max(320, el.clientWidth), h: Math.max(200, el.clientHeight) });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { w: W, h: H } = size;
  const L = 46;
  const R = 6;
  const Tp = 10;
  const B = 24;
  const totals = BV.map((x) => SER.reduce((s, q) => s + val(sv(q, x.per)), 0));
  const ymax = nice((Math.max(0, ...totals) * 1.05) / 4) * 4;
  const n = BV.length || 1;
  const bw = (W - L - R) / n;
  const barW = Math.min(Math.max(bw * 0.62, 4), wide ? 90 : 48);
  const y = (v: number) => Tp + (H - Tp - B) * (1 - v / ymax);
  const every = n > 20 ? (W < 600 ? 5 : 3) : 1;
  const nowIdx = BV.findIndex((x) => x.b.now);
  const axis = (v: number) => (metric === 'tok' ? fmt(v) : `$${v >= 1000 ? fmt(v) : Math.round(v)}`);

  const onMove = (e: ReactMouseEvent) => {
    const t = (e.target as Element).closest('[data-k]');
    const k = t ? Number(t.getAttribute('data-k')) : -1;
    if (k !== hover) setHover(k);
    const box = ref.current?.getBoundingClientRect();
    if (!box || k < 0) return setTipPos(null);
    setTipPos({ x: e.clientX - box.left, y: e.clientY - box.top });
  };

  // Tooltip: đặt bên phải con trỏ, tràn khung thì sang trái
  const hx = hover >= 0 ? BV[hover] : null;
  const tipW = tipRef.current?.offsetWidth ?? 220;
  const tipH = tipRef.current?.offsetHeight ?? 120;
  const tipLeft = tipPos ? (tipPos.x + 14 + tipW > W ? tipPos.x - tipW - 14 : tipPos.x + 14) : 0;
  const tipTop = tipPos ? Math.max(0, tipPos.y - tipH / 2) : 0;

  return (
    <div
      className={`chart${hover >= 0 ? ' hov' : ''}`}
      ref={ref}
      onMouseMove={onMove}
      onMouseLeave={() => {
        setHover(-1);
        setTipPos(null);
      }}
    >
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Biểu đồ cột chồng theo repo">
        {[0, 1, 2, 3, 4].map((k) => {
          const v = (ymax * k) / 4;
          const yy = y(v);
          return (
            <g key={k}>
              <line className="grl" x1={L} x2={W - R} y1={yy} y2={yy} />
              <text className="ax" x={L - 8} y={yy + 3.5} textAnchor="end">
                {axis(v)}
              </text>
            </g>
          );
        })}
        {BV.map((x, k) => {
          const cx = L + bw * k + bw / 2;
          const x0 = cx - barW / 2;
          let acc = 0;
          const segs = SER.map((s) => ({ c: s.color, v: val(sv(s, x.per)) })).filter((s) => s.v > 0);
          // Nhãn trục: cách đều, luôn có kỳ hiện tại, bỏ nhãn quá sát kỳ hiện tại
          const showLabel = x.b.now || (k % every === 0 && !(nowIdx >= 0 && Math.abs(nowIdx - k) < every));
          return (
            <g key={k}>
              {segs.map((s, j) => {
                const y1 = y(acc + s.v);
                const y0 = y(acc);
                acc += s.v;
                const h = Math.max(0, y0 - y1 - (j ? 2 : 0));
                if (h <= 0) return null;
                const last = j === segs.length - 1;
                const r = Math.min(4, h, barW / 2);
                const yb = y1 + h;
                const d = last
                  ? `M${x0},${yb}V${y1 + r}Q${x0},${y1} ${x0 + r},${y1}H${x0 + barW - r}Q${x0 + barW},${y1} ${x0 + barW},${y1 + r}V${yb}Z`
                  : `M${x0},${yb}V${y1}H${x0 + barW}V${yb}Z`;
                return <path key={j} className={`bs${hover === k ? ' hl' : ''}`} fill={s.c} d={d} />;
              })}
              {showLabel && (
                <text className={`ax${x.b.now ? ' today' : ''}`} x={cx} y={H - 6} textAnchor="middle">
                  {x.b.l}
                </text>
              )}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: bảng bên dưới có cùng thao tác */}
              <rect
                className={`col${x.b.drill ? ' drill' : ''}`}
                data-k={k}
                x={L + bw * k}
                y={Tp}
                width={bw}
                height={H - Tp - B}
                fill="transparent"
                onClick={() => onDrill(x.b)}
              />
            </g>
          );
        })}
        <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="#4a4656" />
      </svg>
      {hx && tipPos && (
        <div className="tkt" ref={tipRef} style={{ left: tipLeft, top: tipTop }}>
          {(() => {
            const rows = SER.map((s) => ({ s, v: sv(s, hx.per) }))
              .filter((r) => tot(r.v))
              .sort((a, b) => (a.s.oth ? 1 : 0) - (b.s.oth ? 1 : 0) || val(b.v) - val(a.v));
            const t = merge(S.map((i) => hx.per[i]));
            return (
              <>
                <div className="h">
                  {hx.b.long}
                  <span>{t.ses.size} phiên</span>
                </div>
                {rows.length ? (
                  rows.map((r) => (
                    <div className="r" key={r.s.name}>
                      <Sw c={r.s.color} />
                      {r.s.name}
                      <b>{fv(val(r.v))}</b>
                    </div>
                  ))
                ) : (
                  <div className="r">Không dùng</div>
                )}
                <div className="r tt">
                  Tổng
                  <b>
                    {fmt(tot(t))} · {usd(t.usd)}
                  </b>
                </div>
                {hx.b.drill && <div className="hint3">Bấm để xem chi tiết</div>}
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
}
