import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileModal } from '../FileModal.tsx';
import {
  ACT,
  type AppliedFile,
  type ApplyReport,
  ApiError,
  CAT_LABEL,
  type ItemType,
  type LibTemplate,
  NOTE,
  ORDER,
  type OverviewStatus,
  type RepoOverview,
  type Preview,
  type ScanItem,
  type ScanResult,
  shortPath,
  stdApi,
  type TemplateDetail,
} from './api.ts';
import './std.css';

// Chuẩn hoá repo + Thư viện cấu trúc (docs/features/chuan-hoa-repo). Bố cục theo mockup ui/source/sr.*

export type StdTab = 'chk' | 'lib';

interface Props {
  home: string;
  /** Thư mục terminal đang chọn: repo này hiện nhãn "Đang mở" và được chọn sẵn */
  activePath?: string;
  initialRepo?: string | null;
  initialTab?: StdTab;
  onClose: () => void;
  /** Mở tab terminal ở repo và chạy claude với lời nhắc */
  onAskClaude: (repo: string, prompt: string) => void;
  /** Mở tab terminal ở repo, chạy claude được tự sửa file (không đóng cửa sổ này) */
  onFillClaude?: (repo: string, prompt: string) => void;
  /** Kết quả quét mới: cập nhật điểm cạnh tên repo ở sidebar */
  onResults: (repos: ScanResult[]) => void;
  /** Chuyển terminal sang repo và mở bảng Cây thư mục */
  onOpenRepo?: (repo: string) => void;
}

const scoreColor = (s: number) => (s >= 10 ? 'var(--ok)' : s >= 7 ? '#b9d36a' : s >= 4 ? 'var(--wait)' : 'var(--err)');

function Ring({ score, size = 34, spin }: { score: number; size?: number; spin?: boolean }) {
  const c = scoreColor(score);
  const L = 2 * Math.PI * 14;
  return (
    <svg className={`sr-ring${spin ? ' spin' : ''}`} viewBox="0 0 34 34" width={size} height={size} aria-label={`${score}/10`}>
      <circle cx="17" cy="17" r="14" fill="none" stroke="#2d2b35" strokeWidth="3.4" />
      <circle
        cx="17"
        cy="17"
        r="14"
        fill="none"
        stroke={c}
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeDasharray={`${spin ? L / 4 : (L * score) / 10} ${L}`}
        transform="rotate(-90 17 17)"
      />
      {!spin && (
        <text x="17" y="21" textAnchor="middle" fill={c}>
          {score}
        </text>
      )}
    </svg>
  );
}

const Badge = ({ t }: { t?: Pick<LibTemplate, 'ab' | 'color'> }) =>
  t ? (
    <span className="sr-tb" style={{ '--tc': t.color } as React.CSSProperties}>
      {t.ab}
    </span>
  ) : null;

const ICON: Record<ItemType, ReactNode> = {
  add: <path d="M12 5v14M5 12h14" strokeWidth="2.4" />,
  move: <path d="M4 12h15M14 6l6 6-6 6" strokeWidth="2.2" />,
  fix: <path d="M12 6v8M12 18v.5" strokeWidth="2.4" />,
  ok: <path d="m5 12 5 5 9-10" strokeWidth="2.6" />,
  extra: <path d="M6 12h12" strokeWidth="2.2" />,
};

const Close = ({ onClick }: { onClick: () => void }) => (
  <button className="ib" title="Đóng (Esc)" onClick={onClick}>
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  </button>
);

/** Mục có ô chọn (được áp dụng tự động) */
const selectable = (i: ScanItem) => !i.manual && (i.type === 'add' || i.type === 'move' || i.type === 'fix');

const counts = (r: ScanResult) => {
  const c = { add: 0, move: 0, fix: 0 };
  for (const i of r.items) if (i.type in c) c[i.type as keyof typeof c]++;
  return c;
};

const FILL_KEY = 'web-tool.std.fill-with-claude';
const VIEW_KEY = 'web-tool.std.repo-view';

/** Nhãn trạng thái ở cột phải của Tổng quan; ok và text không có nhãn */
const OV_LABEL: Partial<Record<OverviewStatus, string>> = {
  missing: 'Thiếu',
  warn: 'Chưa đạt',
  blank: 'Còn trống',
  move: 'Sai chỗ',
  absent: 'Repo không có',
  extra: 'Ngoài mẫu',
};

/** Cây tổng quan của repo thật: lớp vibe + mã nguồn, đặt cạnh cấu trúc chuẩn của mẫu */
function OverviewPane({ r, onOpenFile }: { r: ScanResult; onOpenFile: (f: string) => void }) {
  const [ov, setOv] = useState<RepoOverview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setErr(null);
    stdApi
      .overview(r.repo)
      .then((o) => alive && setOv(o))
      .catch((e: Error) => alive && setErr(e.message));
    return () => {
      alive = false;
    };
    // r đổi (quét lại, vừa áp dụng) thì đọc lại
  }, [r]);
  if (err) return <div className="sr-err">{err}</div>;
  if (!ov) return <div className="sr-loading">Đang đọc repo…</div>;
  const need = ov.vibe.filter((x) => x.status !== 'ok' && x.status !== 'absent').length;
  const rows = (list: RepoOverview['vibe'], vibe: boolean) =>
    list.map((x, i) => {
      const label = OV_LABEL[x.status];
      const Tag = x.file ? 'button' : 'div';
      return (
        <Tag
          key={`${vibe ? 'v' : 's'}${i}`}
          className={`sr-tr sr-ov d${Math.min(x.depth, 3)}${vibe ? ' v' : ''} os-${x.status}${x.file ? ' click' : ''}`}
          title={x.file ? `Mở ${x.file}` : undefined}
          onClick={x.file ? () => onOpenFile(x.file!) : undefined}
        >
          <span className="sr-tn">
            {x.status !== 'text' && <i className={x.dir ? 'fo' : 'fi'} />}
            {x.name}
          </span>
          <small>{x.note}</small>
          {label ? <em className="sr-os">{label}</em> : x.status === 'ok' && vibe ? <em className="sr-os">✓</em> : <span />}
        </Tag>
      );
    });
  return (
    <div className="sr-tree">
      <div className="sr-grp">
        <span className="sr-gt v">Lớp vibe</span>
        {need ? `${need} mục cần xử lý` : 'đủ theo mẫu'}
      </div>
      {rows(ov.vibe, true)}
      <div className="sr-grp">
        <span className="sr-gt s">Mã nguồn</span>so với cấu trúc chuẩn của {ov.templateName} · mờ là repo không có, chỉ để tham khảo
      </div>
      {rows(ov.src, false)}
    </div>
  );
}

/** Lời nhắc cho Claude điền các file vừa tạo từ khung mẫu bằng thông tin thật của repo */
function fillPrompt(files: string[]): string {
  return [
    `Repo này vừa được chuẩn hoá cấu trúc vibe code. Các file sau mới tạo từ khung mẫu chung, chưa đúng với repo: ${files.join(', ')}.`,
    'Đọc code thật của repo (package.json hoặc file build tương đương, cấu trúc thư mục, code chính) rồi viết lại nội dung các file đó cho đúng repo này, thay hết các chỗ (điền).',
    files.includes('CLAUDE.md')
      ? 'Với CLAUDE.md: sửa lệnh chạy dev, build, test, lint theo script thật; mục Cấu trúc chỉ ghi thư mục có thật; quy tắc nào không khớp với code thì sửa hoặc bỏ.'
      : '',
    'Chỉ sửa các file trên, không sửa code. Chỗ nào không suy ra được từ code thì ghi câu hỏi vào docs/09_OPEN_QUESTIONS.md, không bịa.',
    'Không commit. Xong thì liệt kê ngắn từng file đã điền gì.',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Lời nhắc cho Claude viết docs từ code (mục Cần bạn) */
function askPrompt(items: ScanItem[]): string {
  const files = items.map((i) => i.path).join(', ');
  return `Đọc code của repo này rồi viết hoặc hoàn thiện ${files}. Chỉ sửa các file đó, giữ phần đang đúng, ghi chỗ chưa chắc vào docs/09_OPEN_QUESTIONS.md.`;
}

export function StdView({ home, activePath, initialRepo, initialTab = 'chk', onClose, onAskClaude, onFillClaude, onResults, onOpenRepo }: Props) {
  const [tab, setTab] = useState<StdTab>(initialTab);
  const [results, setResults] = useState<ScanResult[] | null>(null);
  const [templates, setTemplates] = useState<LibTemplate[]>([]);
  const [tplDir, setTplDir] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [cur, setCur] = useState<string | null>(initialRepo ?? null);
  const [filter, setFilter] = useState<'all' | ItemType>('all');
  const [pick, setPick] = useState<string | null>(null);
  const [sel, setSel] = useState<Record<string, Set<string>>>({});
  const [bulk, setBulk] = useState<Set<string>>(new Set());
  const [bulkLog, setBulkLog] = useState<Record<string, { state: 'run' | 'ok' | 'bad' | 'skip'; text: string }> | null>(null);
  const [viewing, setViewing] = useState<{ root: string; file: string } | null>(null);
  // Thư viện
  const [ltpl, setLtpl] = useState<string | null>(null);
  /** Thông báo nổi sau khi áp dụng (tự ẩn) */
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.ok ? 6000 : 10000);
    return () => clearTimeout(t);
  }, [toast]);

  const byPath = useMemo(() => new Map((results ?? []).map((r) => [r.repo, r])), [results]);
  const tplById = useMemo(() => new Map(templates.map((t) => [t.id, t])), [templates]);

  const merge = useCallback(
    (list: ScanResult[]) => {
      setResults((prev) => (prev ? prev.map((r) => list.find((x) => x.repo === r.repo) ?? r) : list));
      // Mục chọn sẵn theo kết quả quét mới
      setSel((prev) => {
        const next = { ...prev };
        for (const r of list) next[r.repo] = new Set(r.items.filter((i) => selectable(i) && i.defaultSelected).map((i) => i.id));
        return next;
      });
    },
    [],
  );
  // Báo điểm mới lên sidebar sau khi render, không gọi setState của component cha giữa lúc render
  useEffect(() => {
    if (results) onResults(results);
  }, [results, onResults]);

  const reloadTemplates = useCallback(async () => {
    const t = await stdApi.templates();
    setTemplates(t.templates);
    setTplDir(t.dir);
    return t.templates;
  }, []);

  useEffect(() => {
    let alive = true;
    Promise.all([stdApi.repos(), reloadTemplates()])
      .then(([r]) => {
        if (!alive) return;
        merge(r.repos);
        setCur((c) => {
          if (c && r.repos.some((x) => x.repo === c)) return c;
          const active = r.repos.find((x) => x.repo === activePath);
          return active?.repo ?? [...r.repos].sort((a, b) => a.score - b.score)[0]?.repo ?? null;
        });
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [merge, reloadTemplates, activePath]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || viewing) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, viewing]);

  const rescanAll = async () => {
    setScanning(true);
    setError(null);
    try {
      merge((await stdApi.scan()).repos);
      setPick(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setScanning(false);
    }
  };

  const openRepo = (repo: string) => {
    setCur(repo);
    setPick(null);
    setFilter('all');
    setTab('chk');
  };

  /** Dùng mẫu khác cho repo (null = nhận diện tự động) rồi quét lại */
  const pinTemplate = async (repo: string, id: string | null) => {
    setError(null);
    try {
      merge([(await stdApi.setTemplate(repo, id)).result]);
      openRepo(repo);
      void reloadTemplates();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const runBulk = async () => {
    const list = [...bulk].filter((p) => (byPath.get(p)?.score ?? 10) < 10);
    if (!list.length) return;
    setBulkLog(Object.fromEntries(list.map((p) => [p, { state: 'run' as const, text: 'Đang chờ…' }])));
    try {
      await stdApi.bulk(list, (ev) => {
        if (ev.type === 'end') return;
        setBulkLog((prev) => {
          const next = { ...prev };
          if (ev.type === 'start') next[ev.repo] = { state: 'run', text: 'Đang làm…' };
          else if (ev.type === 'done')
            next[ev.repo] = ev.skipped ? { state: 'skip', text: ev.message ?? 'Bỏ qua' } : { state: 'ok', text: `${ev.before ?? '?'} → ${ev.score}/10 · nhánh ${ev.branch ?? ''}` };
          else next[ev.repo] = { state: 'bad', text: ev.message };
          return next;
        });
      });
    } catch (e) {
      setError((e as Error).message);
    }
    setBulk(new Set());
    merge((await stdApi.scan(list).catch(() => ({ repos: [] }))).repos);
  };

  const needFix = (results ?? []).filter((r) => !r.error && r.score < 10).length;

  return (
    <div
      className="tko"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="tkm sr-m" role="dialog" aria-label="Chuẩn hoá repo">
        <div className="tkh">
          <h2>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 7h6l2 2h10v10H3z" />
              <path d="m9 14 2 2 4-4" />
            </svg>
            Chuẩn hoá repo
          </h2>
          <div className="tkseg">
            <button className={tab === 'chk' ? 'on' : ''} onClick={() => setTab('chk')}>
              Kiểm tra repo
            </button>
            <button
              className={tab === 'lib' ? 'on' : ''}
              onClick={() => {
                setLtpl((t) => t ?? (cur ? byPath.get(cur)?.templateId : null) ?? templates[0]?.id ?? null);
                setTab('lib');
              }}
            >
              Thư viện cấu trúc
            </button>
          </div>
          {tab === 'chk' && (
            <button className={`tkbtn${scanning ? ' on' : ''}`} title="Quét lại tất cả repo đã lưu" disabled={scanning} onClick={() => void rescanAll()}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
              </svg>
              {scanning ? 'Đang quét…' : 'Quét lại tất cả'}
            </button>
          )}
          <Close onClick={onClose} />
        </div>

        {tab === 'chk' ? (
          <div className="sr-body">
            <aside className="sr-col sr-repos">
              <div className="sr-ch">
                Repo đã lưu {needFix > 0 && <span>{needFix} cần sửa</span>}
              </div>
              <div className="sr-scroll">
                {results === null && !error && <div className="sr-loading">Đang quét…</div>}
                {results?.length === 0 && <div className="sr-empty">Chưa lưu repo nào. Thêm repo ở sidebar trước.</div>}
                {[...(results ?? [])]
                  .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
                  .map((r) => {
                    const t = tplById.get(r.templateId);
                    const c = counts(r);
                    const running = bulkLog?.[r.repo]?.state === 'run';
                    return (
                      <div key={r.repo} className={`sr-r${r.repo === cur ? ' on' : ''}`} onClick={() => openRepo(r.repo)} title={r.repo}>
                        {r.score < 10 && !r.error ? (
                          <input
                            type="checkbox"
                            className="sr-bk"
                            title="Chọn để chuẩn hoá hàng loạt"
                            checked={bulk.has(r.repo)}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setBulk((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(r.repo);
                                else next.delete(r.repo);
                                return next;
                              })
                            }
                          />
                        ) : (
                          <span className="sr-bk0" />
                        )}
                        <Ring score={r.score} spin={running} />
                        <div className="sr-rt">
                          <b>{r.name}</b>
                          {r.repo === activePath && <span className="sr-on">Đang mở</span>}
                          <small>
                            <Badge t={t} />
                            {t?.name ?? r.templateId}
                          </small>
                          <span className="sr-cnt">
                            {r.error ? (
                              <em className="k-you">{r.error}</em>
                            ) : r.score >= 10 ? (
                              <em className="x-ok">Đạt chuẩn</em>
                            ) : (
                              <>
                                {c.add > 0 && <em className="k-add">+{c.add}</em>}
                                {c.move > 0 && <em className="k-mv">↔{c.move}</em>}
                                {c.fix > 0 && <em className="k-fx">!{c.fix}</em>}
                              </>
                            )}
                          </span>
                        </div>
                      </div>
                    );
                  })}
              </div>
              <div className="sr-bulk">
                {bulkLog && (
                  <div className="sr-bp">
                    {Object.entries(bulkLog).map(([repo, s]) => (
                      <div key={repo}>
                        <b>{byPath.get(repo)?.name ?? repo}</b>: <span className={s.state === 'ok' ? 'ok' : s.state === 'bad' ? 'bad' : ''}>{s.text}</span>
                      </div>
                    ))}
                  </div>
                )}
                <button className="sr-pri sm" disabled={!bulk.size || (bulkLog !== null && Object.values(bulkLog).some((s) => s.state === 'run'))} onClick={() => void runBulk()}>
                  Chuẩn hoá {bulk.size} repo đã chọn
                </button>
                <small>Chỉ làm mục an toàn: tạo file thiếu, chuyển chỗ, chèn thêm. Mục cần bạn để lại. Repo có thay đổi chưa commit bị bỏ qua.</small>
              </div>
            </aside>
            {error && !results ? (
              <section className="sr-col sr-mid">
                <div className="sr-err">{error}</div>
              </section>
            ) : cur && byPath.get(cur) ? (
              <RepoDetail
                key={cur}
                r={byPath.get(cur)!}
                home={home}
                active={cur === activePath}
                tpl={tplById.get(byPath.get(cur)!.templateId)}
                tplById={tplById}
                filter={filter}
                setFilter={setFilter}
                pick={pick}
                setPick={setPick}
                sel={sel[cur] ?? new Set()}
                setSel={(s) => setSel((prev) => ({ ...prev, [cur]: s }))}
                onResult={(r) => merge([r])}
                onToast={setToast}
                onFill={onFillClaude && ((files) => onFillClaude(cur, fillPrompt(files)))}
                onOpenRepo={
                  onOpenRepo &&
                  (() => {
                    onOpenRepo(cur);
                    onClose();
                  })
                }
                onChangeTemplate={() => {
                  setLtpl(byPath.get(cur)!.templateId);
                  setTab('lib');
                }}
                onAutoTemplate={() => void pinTemplate(cur, null)}
                onAsk={(items) => {
                  onAskClaude(cur, askPrompt(items));
                  onClose();
                }}
                onOpenFile={(file) => setViewing({ root: cur, file })}
                topError={error}
              />
            ) : (
              <>
                <section className="sr-col sr-mid" />
                <aside className="sr-col sr-right" />
              </>
            )}
          </div>
        ) : (
          <Library
            templates={templates}
            dir={tplDir}
            results={results ?? []}
            picked={ltpl}
            setPicked={setLtpl}
            defaultRepo={cur}
            onUse={(repo, id) => void pinTemplate(repo, id)}
            reload={reloadTemplates}
          />
        )}
      </div>
      {toast && (
        <div className={`sr-toast ${toast.ok ? 'ok' : 'bad'}`} role="status" onClick={() => setToast(null)}>
          <span>{toast.ok ? '✓' : '!'}</span>
          {toast.text}
        </div>
      )}
      {viewing &&
        createPortal(
          <FileModal root={viewing.root} file={viewing.file} status={null} version="" refreshKey={0} onClose={() => setViewing(null)} tab="content" />,
          document.body,
        )}
    </div>
  );
}

// ---------------- Kiểm tra repo: cột giữa + cột phải ----------------

interface DetailProps {
  r: ScanResult;
  home: string;
  active: boolean;
  tpl?: LibTemplate;
  tplById: Map<string, LibTemplate>;
  filter: 'all' | ItemType;
  setFilter: (f: 'all' | ItemType) => void;
  pick: string | null;
  setPick: (id: string | null) => void;
  sel: Set<string>;
  setSel: (s: Set<string>) => void;
  onResult: (r: ScanResult) => void;
  onChangeTemplate: () => void;
  onAutoTemplate: () => void;
  onAsk: (items: ScanItem[]) => void;
  onOpenFile: (file: string) => void;
  onToast: (t: { ok: boolean; text: string }) => void;
  onOpenRepo?: () => void;
  /** Chạy Claude điền các file vừa tạo */
  onFill?: (files: string[]) => void;
  topError: string | null;
}

function RepoDetail(p: DetailProps) {
  const { r, tpl } = p;
  const [branch, setBranch] = useState(true);
  const [commit, setCommit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState<string[] | null>(null);
  const [done, setDone] = useState<{ report: ApplyReport; before: number; filling: string[] } | null>(null);
  const [view, setView] = useState<'list' | 'overview'>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === 'overview' ? 'overview' : 'list';
    } catch {
      return 'list';
    }
  });
  const changeView = (v: 'list' | 'overview') => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // Chỉ là ghi nhớ tiện lợi
    }
  };
  const [fill, setFill] = useState(() => {
    try {
      return localStorage.getItem(FILL_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const toggleFill = (v: boolean) => {
    setFill(v);
    try {
      localStorage.setItem(FILL_KEY, v ? '1' : '0');
    } catch {
      // Chỉ là ghi nhớ tiện lợi
    }
  };
  const [err, setErr] = useState<string | null>(null);

  const cnt = (k: 'all' | ItemType) => r.items.filter((x) => k === 'all' || x.type === k).length;
  const list = ORDER.flatMap((k) => r.items.filter((x) => x.type === k && (p.filter === 'all' || p.filter === k)));
  const chosen = r.items.filter((i) => selectable(i) && p.sel.has(i.id));
  const sum = { add: 0, move: 0, fix: 0 };
  for (const i of chosen) sum[i.type as keyof typeof sum]++;
  const manual = r.items.filter((i) => i.manual);
  const item = p.pick ? r.items.find((i) => i.id === p.pick) : undefined;

  const apply = async (stash = false) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await stdApi.apply({ repo: r.repo, itemIds: chosen.map((i) => i.id), branch, commit, stash });
      setDirty(null);
      if (res.report.ok) {
        const filling = fill && p.onFill ? (res.report.fillable ?? []) : [];
        if (filling.length) p.onFill!(filling);
        setDone({ report: res.report, before: res.before, filling });
        p.setPick(null);
        const n = res.report.files?.length ?? chosen.length;
        p.onToast({
          ok: true,
          text: `Đã áp dụng vào ${r.name}: ${n} file thay đổi${res.report.branch && r.isGit ? ` · nhánh ${res.report.branch}` : ''}. Điểm ${res.before} → ${res.result.score}/10${filling.length ? `. Claude đang điền ${filling.length} file từ code ở tab terminal mới` : ''}`,
        });
      } else {
        const msg = res.report.error ?? 'Không áp dụng được';
        setErr(msg);
        p.onToast({ ok: false, text: msg });
      }
      p.onResult(res.result);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setDirty((e.data.dirty as string[]) ?? []);
        p.onToast({ ok: false, text: 'Chưa áp dụng: repo đang có thay đổi chưa commit. Xem bên dưới nút Áp dụng.' });
      } else {
        setErr((e as Error).message);
        p.onToast({ ok: false, text: (e as Error).message });
      }
    } finally {
      setBusy(false);
    }
  };

  const others = r.others.map((o) => p.tplById.get(o.templateId)?.name ?? o.templateId);

  return (
    <>
      <section className="sr-col sr-mid">
        <div className="sr-hd">
          <Ring score={r.score} size={46} />
          <div className="sr-hdt">
            <b>
              {r.name} {p.active && <span className="sr-on">Repo đang mở</span>}
            </b>
            <small>
              <code>{shortPath(r.repo, p.home)}</code>
              {r.branch && (
                <>
                  {' · '}
                  <span className="sr-br">{r.branch}</span>
                </>
              )}
              {!r.isGit && ' · không phải git'}
            </small>
            <div className="sr-st">
              <Badge t={tpl} />
              <span>
                So với mẫu <b>{tpl?.name ?? r.templateId}</b>
              </span>
              {r.templatePinned ? <span className="sr-det">bạn đã chọn</span> : r.detectReason && <span className="sr-det">✓ {r.detectReason}</span>}
              <button className="sr-lnk" onClick={p.onChangeTemplate}>
                Đổi mẫu
              </button>
              {r.templatePinned && (
                <button className="sr-lnk" onClick={p.onAutoTemplate}>
                  Về nhận diện tự động
                </button>
              )}
              {others.length > 0 && <span title="Repo có nhiều phần (monorepo) hoặc khớp nhiều mẫu">Cũng khớp: {others.join(', ')}</span>}
            </div>
          </div>
        </div>
        {p.topError && <div className="sr-err">{p.topError}</div>}
        {r.error ? (
          <div className="sr-err">{r.error}</div>
        ) : (
          <>
            <div className="sr-fl">
              <div className="tkseg sr-rv">
                <button className={view === 'list' ? 'on' : ''} onClick={() => changeView('list')}>
                  Danh sách
                </button>
                <button className={view === 'overview' ? 'on' : ''} onClick={() => changeView('overview')}>
                  Tổng quan
                </button>
              </div>
              {view === 'list' && (['all', 'fix', 'move', 'add', 'extra', 'ok'] as const).map((k) =>
                cnt(k) || k === 'all' ? (
                  <button key={k} className={`chip${p.filter === k ? ' on' : ''}`} onClick={() => p.setFilter(k)}>
                    {k === 'all' ? 'Tất cả' : NOTE[k]} <span>{cnt(k)}</span>
                  </button>
                ) : null,
              )}
            </div>
            {view === 'overview' ? (
              <div className="sr-items sr-scroll">
                <OverviewPane r={r} onOpenFile={p.onOpenFile} />
              </div>
            ) : (
              <div className="sr-items sr-scroll">
                {list.map((x) => (
                  <div
                    key={x.id}
                    className={`sr-it si-${x.type}${p.pick === x.id ? ' on' : ''}`}
                    onClick={() => {
                      p.setPick(x.id);
                      setDone(null);
                    }}
                  >
                    {selectable(x) ? (
                      <input
                        type="checkbox"
                        className="sr-cb"
                        checked={p.sel.has(x.id)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          const next = new Set(p.sel);
                          if (e.target.checked) next.add(x.id);
                          else next.delete(x.id);
                          p.setSel(next);
                        }}
                      />
                    ) : (
                      <span className="sr-cb0" />
                    )}
                    <span className="sr-ic">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        {ICON[x.type]}
                      </svg>
                    </span>
                    <div className="sr-itt">
                      <code>
                        {x.path}
                        {x.to && (
                          <>
                            {' '}
                            <i>→</i> {x.to}
                          </>
                        )}
                      </code>
                      {x.reason && <small>{x.reason}</small>}
                    </div>
                    <span className="sr-act">{x.manual ? <em className="k-you">Cần bạn</em> : x.split ? 'Tách sang docs' : ACT[x.type]}</span>
                  </div>
                ))}
                {!list.length && <div className="sr-empty">Không có mục nào.</div>}
              </div>
            )}
          </>
        )}
      </section>

      <aside className="sr-col sr-right">
        <div className="sr-pv sr-scroll">
          {done ? (
            <Done r={r} home={p.home} done={done} onAsk={p.onAsk} onOpenFile={p.onOpenFile} onOpenRepo={p.onOpenRepo} />
          ) : item ? (
            <PreviewPane r={r} item={item} onAsk={() => p.onAsk([item])} onOpenFile={p.onOpenFile} />
          ) : (
            <div className="sr-pv0">
              {r.score >= 10 ? (
                <>
                  <div className="sr-big">
                    <Ring score={10} size={64} />
                  </div>
                  <b>Repo đạt chuẩn</b>
                  <p>Đủ lớp vibe theo mẫu {tpl?.name ?? r.templateId}. Không cần làm gì.</p>
                </>
              ) : (
                <>
                  <b>Bấm một mục để xem trước</b>
                  <p>
                    Mục <em className="k-add">Thiếu</em> xem nội dung file sẽ tạo, <em className="k-mv">Sai chỗ</em> xem lệnh chuyển, <em className="k-fx">Chưa đạt</em> xem phần chèn thêm.
                  </p>
                </>
              )}
            </div>
          )}
        </div>
        {!done && r.score < 10 && !r.error && (
          <div className="sr-ap">
            {err && <div className="sr-err" style={{ margin: 0 }}>{err}</div>}
            {dirty && (
              <div className="sr-warn">
                Repo đang có thay đổi chưa commit. Commit hoặc stash trước, hoặc để Web Tool stash giúp rồi làm tiếp.
                <ul>
                  {dirty.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
                <div className="sr-row">
                  <button className="sr-pri sm" disabled={busy} onClick={() => void apply(true)}>
                    Stash rồi tiếp tục
                  </button>
                  <button className="tkbtn" onClick={() => setDirty(null)}>
                    Huỷ
                  </button>
                </div>
              </div>
            )}
            <div className="sr-sum">
              <span>
                <b>{sum.add}</b> tạo mới
              </span>
              <span>
                <b>{sum.move}</b> chuyển chỗ
              </span>
              <span>
                <b>{sum.fix}</b> chèn thêm
              </span>
              {manual.length > 0 && (
                <span className="k-you2">
                  <b>{manual.length}</b> cần bạn
                </span>
              )}
            </div>
            {r.isGit ? (
              <>
                <label className="sr-opt">
                  <input type="checkbox" checked={branch} onChange={(e) => setBranch(e.target.checked)} /> Tạo nhánh <code>chore/vibe-structure</code> từ <code>{r.branch ?? 'HEAD'}</code>
                </label>
                <label className="sr-opt">
                  <input type="checkbox" checked={commit} onChange={(e) => setCommit(e.target.checked)} /> Gộp thành 1 commit, chưa push
                </label>
                {commit && !branch && (r.branch === 'main' || r.branch === 'master') && (
                  <small className="sr-n" style={{ margin: 0 }}>
                    Đang ở {r.branch}: vẫn tạo nhánh riêng, không commit thẳng lên {r.branch}.
                  </small>
                )}
              </>
            ) : (
              <div className="sr-warn">Thư mục không phải git: file được ghi thẳng, không có nhánh và không hoàn tác được.</div>
            )}
            {p.onFill && sum.add > 0 && (
              <label className="sr-opt">
                <input type="checkbox" checked={fill} onChange={(e) => toggleFill(e.target.checked)} /> Để Claude đọc code rồi điền nội dung file mới theo repo
                <small className="sr-n" style={{ display: 'block', margin: '0 0 0 22px' }}>
                  Mở tab terminal chạy claude, tốn token, khoảng 1–3 phút. Chỉ sửa file vừa tạo, không commit.
                </small>
              </label>
            )}
            <button className="sr-pri" disabled={!chosen.length || busy} onClick={() => void apply()}>
              {busy ? 'Đang áp dụng…' : `Áp dụng ${chosen.length} thay đổi`}
            </button>
          </div>
        )}
      </aside>
    </>
  );
}

interface TreeNode {
  name: string;
  path: string;
  file?: AppliedFile;
  children: TreeNode[];
}

/** Cây thư mục chỉ gồm các file vừa đổi */
function appliedTree(files: AppliedFile[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', children: [] };
  for (const f of files) {
    const parts = f.path.replace(/\/$/, '').split('/');
    let node = root;
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join('/');
      let child = node.children.find((c) => c.name === part);
      if (!child) {
        child = { name: part, path, children: [] };
        node.children.push(child);
      }
      if (i === parts.length - 1) child.file = f;
      node = child;
    });
  }
  const sort = (ns: TreeNode[]): TreeNode[] =>
    ns
      .sort((a, b) => (!a.children.length === !b.children.length ? a.name.localeCompare(b.name) : a.children.length ? -1 : 1))
      .map((n) => ({ ...n, children: sort(n.children) }));
  return sort(root.children);
}

const KIND_LABEL: Record<AppliedFile['kind'], string> = { add: 'mới', mod: 'sửa', move: 'chuyển' };

function AppliedTree({ files, onOpenFile }: { files: AppliedFile[]; onOpenFile: (f: string) => void }) {
  const render = (nodes: TreeNode[], depth: number): ReactNode =>
    nodes.map((n) => (
      <div key={n.path}>
        {n.file ? (
          <button
            className={`sr-at-f sk-${n.file.kind}`}
            style={{ paddingLeft: 8 + depth * 14 }}
            title={n.file.from ? `${n.file.from} → ${n.file.path}` : `Mở ${n.file.path}`}
            onClick={() => onOpenFile(n.file!.path)}
          >
            <span className="sr-at-n">{n.name}</span>
            {n.file.from && <small>từ {n.file.from}</small>}
            <em>{KIND_LABEL[n.file.kind]}</em>
          </button>
        ) : null}
        {n.children.length > 0 && (
          <>
            {!n.file && (
              <div className="sr-at-d" style={{ paddingLeft: 8 + depth * 14 }}>
                {n.name}/
              </div>
            )}
            {render(n.children, depth + 1)}
          </>
        )}
      </div>
    ));
  return <div className="sr-at">{render(appliedTree(files), 0)}</div>;
}

function Done({
  r,
  home,
  done,
  onAsk,
  onOpenFile,
  onOpenRepo,
}: {
  r: ScanResult;
  home: string;
  done: { report: ApplyReport; before: number; filling: string[] };
  onAsk: (items: ScanItem[]) => void;
  onOpenFile: (f: string) => void;
  onOpenRepo?: () => void;
}) {
  const manual = r.items.filter((i) => i.manual);
  const { report } = done;
  return (
    <div className="sr-done">
      <div className="sr-big">
        <Ring score={r.score} size={64} />
      </div>
      <b>{r.score >= 10 ? 'Repo đã đạt chuẩn' : 'Đã xong phần tự động'}</b>
      <p className="sr-n" style={{ textAlign: 'center' }}>
        Điểm {done.before} → {r.score}/10
      </p>
      <ol className="sr-steps">
        {report.steps.map((s, i) => (
          <li key={i} className={s.ok ? '' : 'bad'}>
            {s.ok ? '✓' : '!'} {s.label}
          </li>
        ))}
      </ol>
      {done.filling.length > 0 && (
        <div className="sr-fill">
          <b>Claude đang điền {done.filling.length} file từ code của repo</b>
          <p>
            Ở tab terminal mới mở phía sau cửa sổ này. Nội dung điền xong chưa commit: xem ở bảng Cây thư mục (file tô vàng) rồi tự commit khi ổn.
          </p>
          <div>
            {done.filling.map((f) => (
              <code key={f}>{f}</code>
            ))}
          </div>
          {onOpenRepo && (
            <button className="sr-pri sm" onClick={onOpenRepo}>
              Xem terminal và Cây thư mục
            </button>
          )}
        </div>
      )}
      {report.files && report.files.length > 0 && (
        <div className="sr-at-box">
          <div className="sr-at-h">
            <b>File đã thay đổi ({report.files.length})</b>
            <small>
              trong <code>{shortPath(r.repo, home)}</code>
              {report.branch && r.isGit && (
                <>
                  {' '}
                  · nhánh <code>{report.branch}</code>
                </>
              )}
            </small>
          </div>
          <AppliedTree files={report.files} onOpenFile={onOpenFile} />
          <small className="sr-n" style={{ margin: '6px 0 0' }}>
            Bấm tên file để xem nội dung.
          </small>
          {onOpenRepo && !done.filling.length && (
            <button className="sr-pri sm" onClick={onOpenRepo}>
              Mở repo ở bảng Cây thư mục
            </button>
          )}
        </div>
      )}
      {report.sideFiles.length > 0 && (
        <p className="sr-n">
          File trùng tên được ghi riêng, bạn tự gộp: {report.sideFiles.map((f) => <code key={f}>{f} </code>)}
        </p>
      )}
      {report.stashed && (
        <p className="sr-n">
          Thay đổi đang dở nằm trong <code>git stash</code>. Lấy lại bằng <code>git stash pop</code> khi về nhánh cũ.
        </p>
      )}
      {manual.length > 0 && (
        <>
          <p className="sr-n">
            Còn {manual.length} mục cần bạn: {manual.map((m) => <code key={m.id}>{m.path} </code>)}
          </p>
          <button className="sr-pri sm" onClick={() => onAsk(manual)}>
            Nhờ Claude viết docs từ code
          </button>
        </>
      )}
      {report.branch && r.isGit && (
        <p className="sr-n">
          Xem lại diff trên nhánh <code>{report.branch}</code> rồi tự push khi ổn.
        </p>
      )}
    </div>
  );
}

function PreviewPane({ r, item, onAsk, onOpenFile }: { r: ScanResult; item: ScanItem; onAsk: () => void; onOpenFile: (f: string) => void }) {
  const [pv, setPv] = useState<Preview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [file, setFile] = useState(0);
  useEffect(() => {
    let alive = true;
    setPv(null);
    setErr(null);
    setFile(0);
    stdApi
      .preview(r.repo, item.id)
      .then((x) => alive && setPv(x))
      .catch((e: Error) => alive && setErr(e.message));
    return () => {
      alive = false;
    };
  }, [r.repo, r.scannedAt, item.id]);

  if (err) return <div className="sr-err">{err}</div>;
  if (!pv) return <div className="sr-loading">Đang tải…</div>;
  const realFile = (f: string) => !f.endsWith('/') && !/\(\d+ file\)$/.test(f);

  if (pv.kind === 'create') {
    const files = pv.files ?? [{ path: pv.path, content: pv.content }];
    const shown = files[Math.min(file, files.length - 1)];
    return (
      <>
        <div className="sr-pvh">
          <span className="k-add">Tạo mới</span>
          <code>{files.length > 1 ? item.path : pv.path}</code>
        </div>
        {files.length > 1 && (
          <div className="sr-files">
            {files.map((f, i) => (
              <button key={f.path} className={i === file ? 'on' : ''} onClick={() => setFile(i)}>
                {f.path.split('/').pop()}
              </button>
            ))}
          </div>
        )}
        <pre className="sr-code">{shown.content}</pre>
        {pv.writeAs && (
          <p className="sr-n">
            Đã có file trùng tên nên sẽ ghi thành <code>{pv.writeAs}</code>, không ghi đè.
          </p>
        )}
      </>
    );
  }
  if (pv.kind === 'move')
    return (
      <>
        <div className="sr-pvh">
          <span className="k-mv">Chuyển chỗ</span>
          <code>
            {pv.from} → {pv.to}
          </code>
        </div>
        <pre className="sr-code">
          <span className="sr-cmt">{r.isGit ? `# giữ lịch sử git${pv.fileCount ? ` của ${pv.fileCount} file` : ''}` : '# đổi tên thư mục'}</span>
          {'\n'}
          {pv.commands.join('\n')}
          {pv.refs.length > 0 && (
            <>
              {'\n\n'}
              <span className="sr-cmt"># cập nhật đường dẫn</span>
              {pv.refs.map((x, i) => (
                <span key={i}>
                  {'\n'}
                  <span className="sr-cmt">
                    {x.file}:{x.line}
                  </span>
                  <span className="d-">- {x.old}</span>
                  <span className="d+">+ {x.new}</span>
                </span>
              ))}
            </>
          )}
        </pre>
        <p className="sr-n">Đổi qua tên tạm để git nhận cả trường hợp chỉ khác hoa thường trên macOS.</p>
      </>
    );
  if (pv.kind === 'append')
    return (
      <>
        <div className="sr-pvh">
          <span className="k-fx">Chèn thêm</span>
          <code>{pv.path}</code>
        </div>
        <pre className="sr-code">
          {pv.old.map((l, i) => (
            <span key={`o${i}`} className="d0">
              {'  '}
              {l}
            </span>
          ))}
          {pv.add.map((l, i) => (
            <span key={`a${i}`} className="d+">
              + {l}
            </span>
          ))}
        </pre>
        <p className="sr-n">{pv.note}</p>
      </>
    );
  if (pv.kind === 'split')
    return (
      <>
        <div className="sr-pvh">
          <span className="k-fx">Tách sang docs</span>
          <code>{pv.path}</code>
        </div>
        <pre className="sr-code">
          {pv.old.map((l, i) => (
            <span key={`o${i}`} className="d0">
              {'  '}
              {l}
            </span>
          ))}
          {pv.add.map((l, i) => (
            <span key={`a${i}`} className="d+">
              + {l}
            </span>
          ))}
        </pre>
        <p className="sr-n">
          {pv.moves.map((m) => `"${m.title}" (${m.lines} dòng) → ${m.to}`).join('; ')}. Chuyển nguyên văn, CLAUDE.md từ {pv.before} còn khoảng {pv.after} dòng.
        </p>
      </>
    );
  if (pv.kind === 'manual')
    return (
      <>
        <div className="sr-pvh">
          <span className="k-you">Cần bạn</span>
          <code>{pv.path}</code>
        </div>
        <p className="sr-n">{pv.reason}</p>
        {pv.codeRefs?.length ? (
          <>
            <p className="sr-n">Code đang tham chiếu thư mục này, chuyển chỗ sẽ làm hỏng. Sửa code trước (Web Tool không sửa mã nguồn):</p>
            <ul className="sr-refs">
              {pv.codeRefs.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="sr-n">Mục này cần hiểu nội dung, không sửa tự động được.</p>
        )}
        <div className="sr-row">
          {!pv.codeRefs?.length && (
            <button className="sr-pri sm" onClick={onAsk}>
              Nhờ Claude viết từ code
            </button>
          )}
          {realFile(pv.path) && (
            <button className="tkbtn" onClick={() => onOpenFile(pv.path)}>
              Mở file
            </button>
          )}
        </div>
      </>
    );
  // info
  return (
    <>
      <div className="sr-pvh">
        <span className={pv.type === 'ok' ? 'x-ok' : 'k-ex'}>{pv.type === 'ok' ? 'Đúng' : 'Không thuộc mẫu'}</span>
        <code>{pv.path}</code>
      </div>
      <p className="sr-n">{pv.reason || 'Khớp mẫu.'}</p>
      {pv.type === 'extra' && <p className="sr-n">Web Tool không xoá hay di chuyển file lạ.</p>}
      {realFile(pv.path) && (
        <div className="sr-row">
          <button className="tkbtn" onClick={() => onOpenFile(pv.path)}>
            Mở file
          </button>
        </div>
      )}
    </>
  );
}

// ---------------- Thư viện cấu trúc ----------------

interface LibProps {
  templates: LibTemplate[];
  dir: string;
  results: ScanResult[];
  picked: string | null;
  setPicked: (id: string) => void;
  defaultRepo: string | null;
  onUse: (repo: string, id: string) => void;
  reload: () => Promise<LibTemplate[]>;
}

function Library({ templates, dir, results, picked, setPicked, defaultRepo, onUse, reload }: LibProps) {
  const [q, setQ] = useState('');
  const [view, setView] = useState<'md' | 'cmd'>('md');
  const [detail, setDetail] = useState<TemplateDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [fromRepo, setFromRepo] = useState<string | null>(null);
  const id = picked ?? templates[0]?.id ?? null;
  const t = templates.find((x) => x.id === id);
  const [target, setTarget] = useState<string>('');

  useEffect(() => {
    if (!id) return;
    let alive = true;
    setDetail(null);
    setErr(null);
    setNote(null);
    stdApi
      .template(id)
      .then((d) => alive && setDetail(d))
      .catch((e: Error) => alive && setErr(e.message));
    return () => {
      alive = false;
    };
  }, [id]);

  useEffect(() => {
    // Repo mặc định của ô "Áp dụng vào": repo đang dùng mẫu này, rồi tới repo đang xem
    const using = results.find((r) => r.templateId === id);
    setTarget(using?.repo ?? defaultRepo ?? results[0]?.repo ?? '');
  }, [id, results, defaultRepo]);

  const ql = q.trim().toLowerCase();
  const shown = templates.filter((x) => !ql || `${x.name} ${x.lang} ${x.ver} ${x.id}`.toLowerCase().includes(ql));

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    try {
      await fn();
      setNote(ok);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const Row = ({ depth, path, note: n, vibe }: { depth: number; path: string; note: string; vibe?: boolean }) => (
    <div className={`sr-tr d${Math.min(depth, 3)}${vibe ? ' v' : ''}`}>
      <span className="sr-tn">
        <i className={/\/(\s|$)/.test(path) ? 'fo' : 'fi'} />
        {path}
      </span>
      {n && <small>{n}</small>}
    </div>
  );

  return (
    <div className="sr-body sr-lib">
      <aside className="sr-col">
        <div className="sr-search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-4-4" />
          </svg>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm ngôn ngữ, framework…" autoComplete="off" />
        </div>
        <div className="sr-scroll">
          {Object.keys(CAT_LABEL).map((c) => {
            const L = shown.filter((x) => x.cat === c);
            if (!L.length) return null;
            return (
              <div key={c}>
                <div className="sr-cat">{CAT_LABEL[c]}</div>
                {L.map((x) => (
                  <div key={x.id} className={`sr-tp${x.id === id ? ' on' : ''}`} onClick={() => setPicked(x.id)}>
                    <Badge t={x} />
                    <div>
                      <b>
                        {x.name}
                        {x.custom && <span className="sr-on" style={{ marginLeft: 6 }}>Riêng</span>}
                      </b>
                      <small>
                        {x.lang} · {x.ver}
                      </small>
                    </div>
                    {x.used > 0 && (
                      <span className="sr-used" title="Số repo đang dùng">
                        {x.used}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
          {!shown.length && <div className="sr-empty">Không tìm thấy mẫu.</div>}
        </div>
        <div className="sr-bulk">
          {fromRepo === null ? (
            <button className="tkbtn" onClick={() => setFromRepo(defaultRepo ?? results[0]?.repo ?? '')} disabled={!results.length}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
              Tạo mẫu riêng từ repo…
            </button>
          ) : (
            <>
              <label className="sr-lbl">Chụp lớp vibe của repo thành mẫu mới</label>
              <select className="sr-sel" value={fromRepo} onChange={(e) => setFromRepo(e.target.value)}>
                {results.map((r) => (
                  <option key={r.repo} value={r.repo}>
                    {r.name}
                  </option>
                ))}
              </select>
              <div className="sr-row" style={{ marginTop: 0 }}>
                <button
                  className="sr-pri sm"
                  onClick={() =>
                    void act(async () => {
                      const res = await stdApi.fromRepo(fromRepo);
                      await reload();
                      setPicked(res.template.id);
                      setFromRepo(null);
                    }, 'Đã tạo mẫu riêng từ repo.')
                  }
                >
                  Tạo mẫu
                </button>
                <button className="tkbtn" onClick={() => setFromRepo(null)}>
                  Huỷ
                </button>
              </div>
            </>
          )}
        </div>
      </aside>

      <section className="sr-col sr-mid">
        {t && (
          <>
            <div className="sr-hd">
              <Badge t={t} />
              <div className="sr-hdt">
                <b>{t.name}</b>
                <small>
                  {t.lang} · {t.ver} · Nhận diện khi: {t.detectLabel}
                </small>
              </div>
            </div>
            <div className="sr-tree sr-scroll">
              <div className="sr-grp">
                <span className="sr-gt v">Lớp vibe</span>giống nhau ở mọi mẫu, khác ở docs 04/05 và agent
              </div>
              {detail?.vibe.map((n, i) => (
                <Row key={`v${i}`} {...n} vibe />
              ))}
              <div className="sr-grp">
                <span className="sr-gt s">Mã nguồn</span>cấu trúc chuẩn của {t.name}
              </div>
              {t.src.map((n, i) => (
                <Row key={`s${i}`} {...n} />
              ))}
            </div>
          </>
        )}
      </section>

      <aside className="sr-col sr-right">
        <div className="tkseg sr-vs">
          <button className={view === 'md' ? 'on' : ''} onClick={() => setView('md')}>
            CLAUDE.md
          </button>
          <button className={view === 'cmd' ? 'on' : ''} onClick={() => setView('cmd')}>
            Lệnh &amp; quy tắc
          </button>
        </div>
        <div className="sr-pv sr-scroll">
          {err && <div className="sr-err" style={{ margin: '0 0 10px' }}>{err}</div>}
          {t &&
            (view === 'md' ? (
              <pre className="sr-code">{detail?.claudeMd ?? 'Đang tải…'}</pre>
            ) : (
              <>
                <table className="sr-cmd">
                  <tbody>
                    {(
                      [
                        ['Chạy dev', t.cmd.dev],
                        ['Build', t.cmd.build],
                        ['Test', t.cmd.test],
                        ['Lint', t.cmd.lint],
                      ] as const
                    ).map(([k, v]) => (
                      <tr key={k}>
                        <td>{k}</td>
                        <td>
                          <code>{v}</code>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="sr-cat">Quy tắc ghi vào CLAUDE.md</div>
                <ul className="sr-ul">
                  {t.rules.map((z) => (
                    <li key={z}>{z}</li>
                  ))}
                </ul>
                <div className="sr-cat">Không cho Claude sửa</div>
                <p className="sr-n">{[...t.protect, '.env'].join(', ')}</p>
              </>
            ))}
        </div>
        {t && (
          <div className="sr-ap">
            <label className="sr-lbl">Áp dụng vào</label>
            <select className="sr-sel" value={target} onChange={(e) => setTarget(e.target.value)}>
              {results.map((r) => (
                <option key={r.repo} value={r.repo}>
                  {r.name}
                  {r.templateId === t.id ? ' (đang dùng)' : ''}
                </option>
              ))}
            </select>
            <button className="sr-pri" disabled={!target} onClick={() => onUse(target, t.id)}>
              Kiểm tra repo với mẫu này
            </button>
            <div className="sr-row" style={{ marginTop: 0 }}>
              <button
                className="tkbtn"
                onClick={() =>
                  void act(async () => {
                    const res = await stdApi.duplicate(t.id);
                    await reload();
                    setPicked(res.template.id);
                  }, 'Đã nhân bản. Sửa file trong thư mục mẫu mới rồi bấm Quét lại.')
                }
              >
                Nhân bản để tuỳ chỉnh
              </button>
              <button className="tkbtn" onClick={() => void act(() => stdApi.reveal(t.id), 'Đã mở thư mục mẫu.')}>
                Mở thư mục mẫu
              </button>
            </div>
            {note && <small className="sr-n" style={{ margin: 0, color: 'var(--ok)' }}>{note}</small>}
            <small className="sr-n" style={{ margin: 0 }}>
              Mẫu lưu ở <code>{detail?.dir ?? `${dir}/${t.id}`}/</code>
            </small>
          </div>
        )}
      </aside>
    </div>
  );
}
