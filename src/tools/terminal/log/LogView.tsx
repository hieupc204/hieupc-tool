import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clock,
  dayKey,
  dayLabel,
  fmtDuration,
  fmtTokens,
  fmtUsd,
  type LogSession,
  type LogSessionSummary,
  type LogTool,
  type LogTurn,
  logApi,
  OTHER_COLOR,
  type SessionList,
  type SessionStatus,
  STATUS_LABELS,
} from './api.ts';
import './log.css';

type Kind = 'all' | 'chat' | 'err';

const POLL_MS = 10_000;
const STATUS_FILTERS: { value: '' | SessionStatus; label: string }[] = [
  { value: '', label: 'Mọi trạng thái' },
  { value: 'ok', label: 'Xong' },
  { value: 'err', label: 'Có lỗi' },
  { value: 'wait', label: 'Chờ bạn' },
  { value: 'stop', label: 'Đã dừng' },
  { value: 'run', label: 'Đang chạy' },
];

/** Tô vàng các chỗ khớp từ khoá (không phân biệt hoa thường) */
function highlight(text: string, q: string): ReactNode {
  if (!q || !text) return text;
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  const out: ReactNode[] = [];
  let i = 0;
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, i)) {
    if (at > i) out.push(text.slice(i, at));
    out.push(<mark key={at}>{text.slice(at, at + needle.length)}</mark>);
    i = at + needle.length;
  }
  if (i < text.length) out.push(text.slice(i));
  return out;
}

/** Câu trả lời của agent: `code` tô màu, **đậm**, giữ xuống dòng */
function RichText({ text, q }: { text: string; q: string }) {
  const parts = text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g);
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith('`') && p.endsWith('`') && p.length > 2) return <code key={i}>{highlight(p.slice(1, -1), q)}</code>;
        if (p.startsWith('**') && p.endsWith('**') && p.length > 4) return <b key={i}>{highlight(p.slice(2, -2), q)}</b>;
        return <span key={i}>{highlight(p, q)}</span>;
      })}
    </>
  );
}

/** Output tool; Edit hiện diff: dòng "-" đỏ, "+" xanh */
function ToolOutput({ tool, text, q }: { tool: LogTool; text: string; q: string }) {
  if (!text) return <pre>{tool.pending ? '(chưa có kết quả)' : '(không có output)'}</pre>;
  const diff = !tool.isError && (tool.name === 'Edit' || tool.name === 'MultiEdit');
  return (
    <pre>
      {diff
        ? text.split('\n').map((line, i) => (
            <span key={i} className={line.startsWith('- ') ? 'dl' : line.startsWith('+ ') ? 'al' : undefined}>
              {highlight(line, q)}
              {'\n'}
            </span>
          ))
        : highlight(text, q)}
    </pre>
  );
}

interface Props {
  onClose: () => void;
  /** Mở tab terminal ở thư mục của phiên và chạy `claude --resume <id>` */
  onResume: (session: LogSessionSummary) => void;
  /** Chuyển sang màn Báo cáo token */
  onOpenReport?: () => void;
}

export function LogView({ onClose, onResume, onOpenReport }: Props) {
  const [list, setList] = useState<SessionList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [repo, setRepo] = useState('');
  const [status, setStatus] = useState<'' | SessionStatus>('');
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<LogSession | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>('all');
  const [openTools, setOpenTools] = useState<Set<string>>(new Set());
  const [fullOutputs, setFullOutputs] = useState<Record<string, string>>({});
  const searchRef = useRef<HTMLInputElement>(null);
  const turnsRef = useRef<HTMLDivElement>(null);

  // Gõ tìm kiếm: chờ người dùng ngừng gõ một chút rồi mới hỏi server
  useEffect(() => {
    const timer = setTimeout(() => setQ(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const loadList = useCallback(async () => {
    try {
      setList(await logApi.list(q));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [q]);

  useEffect(() => {
    void loadList();
    const timer = setInterval(() => void loadList(), POLL_MS);
    return () => clearInterval(timer);
  }, [loadList]);

  useEffect(() => searchRef.current?.focus(), []);

  // Esc đóng màn; chặn để terminal phía sau không nhận phím
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const colorOf = (r: string) => list?.colors[r] ?? OTHER_COLOR;

  const repos = useMemo(() => {
    const seen = new Map<string, { name: string; saved: boolean; count: number }>();
    for (const s of list?.items ?? []) {
      const prev = seen.get(s.repo);
      seen.set(s.repo, { name: s.repoName, saved: s.repoSaved, count: (prev?.count ?? 0) + 1 });
    }
    return [...seen.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
  }, [list]);

  const filtered = useMemo(
    () =>
      (list?.items ?? []).filter(
        (s) => (!repo || s.repo === repo) && (!status || s.status === status || (status === 'err' && s.toolErrors > 0)),
      ),
    [list, repo, status],
  );

  // Phiên đang chọn không còn trong danh sách lọc: chọn phiên đầu tiên
  const current = filtered.find((s) => s.id === selected) ?? filtered[0] ?? null;
  const currentId = current?.id ?? null;
  const currentStamp = current ? `${current.end}:${current.turns}:${current.status}` : '';

  useEffect(() => {
    if (!currentId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    logApi
      .detail(currentId)
      .then((d) => {
        if (cancelled) return;
        setDetail(d);
        setDetailError(null);
      })
      .catch((err) => !cancelled && setDetailError(err instanceof Error ? err.message : String(err)));
    return () => {
      cancelled = true;
    };
  }, [currentId, currentStamp]);

  // Đang tìm: cuộn tới chỗ khớp đầu tiên trong phiên
  const detailId = detail?.id;
  useEffect(() => {
    if (!q || !detailId) return;
    turnsRef.current?.querySelector('mark')?.scrollIntoView({ block: 'center' });
  }, [q, detailId, kind]);

  // Đổi phiên: về chế độ đầy đủ, thu hết tool
  useEffect(() => {
    setOpenTools(new Set());
    setKind('all');
  }, [currentId]);

  const groups = useMemo(() => {
    const out: { key: string; label: string; items: LogSessionSummary[]; cost: number | null }[] = [];
    for (const s of filtered) {
      const key = dayKey(s.end);
      let g = out.at(-1);
      if (!g || g.key !== key) {
        g = { key, label: dayLabel(s.end), items: [], cost: 0 };
        out.push(g);
      }
      g.items.push(s);
      g.cost = g.cost == null || s.usage.costUsd == null ? null : g.cost + s.usage.costUsd;
    }
    return out;
  }, [filtered]);

  const toggleTool = (id: string) =>
    setOpenTools((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const loadFull = async (toolId: string) => {
    if (!detail) return;
    try {
      const { output } = await logApi.toolOutput(detail.id, toolId);
      setFullOutputs((prev) => ({ ...prev, [toolId]: output }));
    } catch {
      // Phiên đã đổi / file đã bị xoá: giữ bản cắt
    }
  };

  const allTools = detail?.turnsDetail.flatMap((t) => t.tools) ?? [];
  const allOpen = allTools.length > 0 && allTools.every((t) => openTools.has(t.id));

  const sessionList = (
    <div className="lgs">
      {groups.map((g) => (
        <div key={g.key}>
          <div className="lgday">
            {g.label}
            <span>
              {g.items.length} phiên · {fmtUsd(g.cost)}
            </span>
          </div>
          {g.items.map((s) => (
            <button key={s.id} className={`ses${s.id === currentId ? ' on' : ''}`} onClick={() => setSelected(s.id)}>
              <div className="s1">
                <i style={{ background: colorOf(s.repo) }} />
                <span className="rn2" title={s.repo}>
                  {s.repoName}
                  {!s.repoSaved && <span className="ns"> · chưa lưu</span>}
                </span>
                <span className={`st3 x-${s.status}`}>{STATUS_LABELS[s.status]}</span>
              </div>
              <div className="s2">{s.firstInput || s.title || '(không có input)'}</div>
              <div className="s3">
                <span>{dayKey(s.start) === g.key ? clock(s.start) : `${dayLabel(s.start)} ${clock(s.start)}`}</span>
                <span>{s.turns} lượt</span>
                <span>
                  in <b>{fmtTokens(s.usage.input)}</b>
                </span>
                <span>
                  out <b>{fmtTokens(s.usage.output)}</b>
                </span>
                <span>{fmtUsd(s.usage.costUsd)}</span>
              </div>
            </button>
          ))}
        </div>
      ))}
      {list && !filtered.length && (
        <div className="lge">
          {list.total === 0 ? (
            <>
              Chưa có log phiên Claude Code nào.
              <br />
              Đang quét <code>{list.source}</code>
            </>
          ) : (
            'Không có phiên nào khớp bộ lọc'
          )}
        </div>
      )}
      {!list && !error && <div className="lgload">Đang đọc log phiên…</div>}
      {error && <div className="lge">Không đọc được log phiên: {error}</div>}
    </div>
  );

  const renderTurn = (t: LogTurn, index: number) => {
    const hasError = t.tools.some((x) => x.isError);
    if (kind === 'err' && !hasError) return null;
    const tools = kind === 'err' ? t.tools.filter((x) => x.isError) : t.tools;
    const cache = t.usage.cacheWrite + t.usage.cacheRead;
    return (
      <div className="turn" key={index}>
        <div className="th2">
          <b>Lượt {index + 1}</b>
          <span>{clock(t.at)}</span>
          <span>{fmtDuration(t.durationMs)}</span>
          {t.interrupted && <span className="st3 x-stop">Đã dừng</span>}
          <span className="tk2">
            <span className="k-in">in {fmtTokens(t.usage.input)}</span>
            <span className="k-out">out {fmtTokens(t.usage.output)}</span>
            <span>cache {fmtTokens(cache)}</span>
            <span>{fmtUsd(t.usage.costUsd)}</span>
          </span>
        </div>
        <div className="io i-in">
          <div className="lb2">{t.isCommand ? 'LỆNH' : 'INPUT'}</div>
          <div className="tx">{t.isCommand ? <span className="cmd">{highlight(t.input, q)}</span> : highlight(t.input, q)}</div>
        </div>
        {kind !== 'chat' && tools.length > 0 && (
          <div className="io i-tl">
            <div className="lb2">TOOL · {t.tools.length}</div>
            <div className="tls">
              {tools.map((tool) => {
                // Đang tìm: tự mở tool có output chứa từ khoá để thấy chỗ khớp
                const matched = q !== '' && tool.output.toLowerCase().includes(q.toLowerCase());
                const open = openTools.has(tool.id) || (kind === 'err' && tool.isError) || matched;
                const text = fullOutputs[tool.id] ?? tool.output;
                return (
                  <div key={tool.id} className={`tlr${tool.isError ? ' err' : ''}${tool.pending ? ' pend' : ''}`}>
                    <button onClick={() => toggleTool(tool.id)} title={tool.args}>
                      <span className="dt2" />
                      <span className="nm3">{tool.name}</span>
                      <span className="cm">{highlight(tool.args, q)}</span>
                      <span className="du">{tool.pending ? '…' : fmtDuration(tool.ms)}</span>
                    </button>
                    {open && <ToolOutput tool={tool} text={text} q={q} />}
                    {open && tool.truncated && !fullOutputs[tool.id] && (
                      <button className="more3" onClick={() => void loadFull(tool.id)}>
                        Đã cắt bớt · Xem đủ
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {kind !== 'err' &&
          t.asks.length > 0 &&
          (
            <div className="io i-ask">
              <div className="lb2">HỎI BẠN</div>
              <div>
                {t.asks.map((a, i) => (
                  <div className="tx" key={i}>
                    {highlight(a.question, q)}
                    <div className={`ans${a.answer === undefined ? ' wait' : ''}`}>
                      ↳ {a.answer === undefined ? 'Đang chờ bạn trả lời' : highlight(a.answer, q)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        {kind !== 'err' && (
          <div className="io i-out">
            <div className="lb2">OUTPUT</div>
            {t.output ? (
              <div className="tx">
                <RichText text={t.output} q={q} />
              </div>
            ) : (
              <div className="tx none">{t.interrupted ? '(Bạn đã dừng lượt này)' : '(Chưa có câu trả lời)'}</div>
            )}
          </div>
        )}
      </div>
    );
  };

  const detailView = () => {
    if (!current) return <div className="lge">{list ? 'Chọn một phiên bên trái' : ''}</div>;
    if (detailError && !detail) return <div className="lge">Không đọc được phiên: {detailError}</div>;
    if (!detail || detail.id !== current.id) return <div className="lgload">Đang đọc phiên…</div>;
    const u = detail.usage;
    const turns = detail.turnsDetail.map(renderTurn).filter(Boolean);
    return (
      <>
        <div className="lgh">
          <div className="h1">
            <h3 title={detail.firstInput}>{detail.firstInput || detail.title || '(không có input)'}</h3>
            <span className={`st3 big x-${current.status}`}>{STATUS_LABELS[current.status]}</span>
          </div>
          <div className="meta2">
            <span title={detail.repo}>
              <i style={{ background: colorOf(detail.repo) }} />
              {detail.repoName}
              {!detail.repoSaved && ' (chưa lưu)'}
            </span>
            {detail.branch && (
              <span>
                ⎇ <code>{detail.branch}</code>
              </span>
            )}
            <span>
              {dayLabel(detail.start)} {clock(detail.start)} – {dayKey(detail.end) === dayKey(detail.start) ? '' : `${dayLabel(detail.end)} `}
              {clock(detail.end)}
            </span>
            {detail.model && (
              <span>
                <code>{detail.model}</code>
              </span>
            )}
            <span title={detail.id}>
              phiên <code>{detail.id.slice(0, 8)}</code>
            </span>
          </div>
          <div className="lgst">
            <div>
              <small>Input</small>
              <b>{fmtTokens(u.input)}</b>
            </div>
            <div>
              <small>Output</small>
              <b>{fmtTokens(u.output)}</b>
            </div>
            <div>
              <small>Cache ghi / đọc</small>
              <b>
                {fmtTokens(u.cacheWrite)} / {fmtTokens(u.cacheRead)}
              </b>
            </div>
            <div>
              <small>Chi phí</small>
              <b>{fmtUsd(u.costUsd)}</b>
            </div>
            <div>
              <small>Lượt · Tool</small>
              <b>
                {detail.turns} · {detail.toolCount}
              </b>
            </div>
            <div>
              <small>Lỗi tool</small>
              <b className={detail.toolErrors ? 'bad' : undefined}>{detail.toolErrors}</b>
            </div>
          </div>
        </div>
        <div className="lgtb">
          <button className={`chip2${kind === 'all' ? ' on' : ''}`} onClick={() => setKind('all')}>
            Đầy đủ
          </button>
          <button className={`chip2${kind === 'chat' ? ' on' : ''}`} onClick={() => setKind('chat')}>
            Chỉ Input → Output
          </button>
          <button className={`chip2${kind === 'err' ? ' on' : ''}`} onClick={() => setKind('err')}>
            Chỉ lỗi<em>{detail.toolErrors}</em>
          </button>
          <span className="sp" />
          <button
            className="tkbtn"
            title="Mở hết / thu hết output của tool"
            disabled={!allTools.length || kind === 'chat'}
            onClick={() => setOpenTools(allOpen ? new Set() : new Set(allTools.map((t) => t.id)))}
          >
            {allOpen ? 'Thu hết tool' : 'Mở hết tool'}
          </button>
          <button
            className="tkbtn"
            title={`Mở tab terminal ở ${detail.cwd || 'thư mục của phiên'} và chạy claude --resume ${detail.id}`}
            disabled={current.status === 'run'}
            onClick={() => onResume(detail)}
          >
            ↻ Mở lại trong terminal
          </button>
        </div>
        <div className="turns" ref={turnsRef}>{turns.length ? turns : <div className="lge">{kind === 'err' ? 'Phiên này không có lỗi' : 'Phiên chưa có lượt nào'}</div>}</div>
      </>
    );
  };

  return (
    <div className="tko" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="tkm lgm" role="dialog" aria-label="Log phiên">
        <div className="tkh">
          <h2>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
            </svg>
            Log phiên
            {list && (
              <span className="lgsub">
                {filtered.length}/{list.total} phiên
              </span>
            )}
          </h2>
          {onOpenReport && (
            <button className="tkbtn" title="Mở Báo cáo token" onClick={onOpenReport}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
              </svg>
              Báo cáo token
            </button>
          )}
          <button className="ib" title="Đóng (Esc)" onClick={onClose}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <div className="lgb">
          <div className="lgl">
            <div className="lgflt">
              <label className="lgq">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" />
                </svg>
                <input
                  ref={searchRef}
                  value={query}
                  placeholder="Tìm trong input, output, lệnh"
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <div className="row3">
                <select value={repo} onChange={(e) => setRepo(e.target.value)}>
                  <option value="">Tất cả repo ({repos.length})</option>
                  {repos.map(([path, r]) => (
                    <option key={path} value={path}>
                      {r.name}
                      {r.saved ? '' : ' (chưa lưu)'} · {r.count}
                    </option>
                  ))}
                </select>
                <select value={status} onChange={(e) => setStatus(e.target.value as '' | SessionStatus)}>
                  {STATUS_FILTERS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {sessionList}
          </div>
          <div className="lgr">{detailView()}</div>
        </div>
      </div>
    </div>
  );
}
