import { type Dispatch, type PointerEvent, type ReactElement, type ReactNode, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AgentState, DotState, TurnRecord } from './agent.ts';
import { AgentView } from './AgentView.tsx';
import { FileModal } from './FileModal.tsx';
import { FileTree } from './FileTree.tsx';
import { PanelTerminal } from './PanelTerminal.tsx';
import type { TerminalTheme } from './themes.ts';
import {
  type ChangedFile,
  type DiffLine,
  loadViewed,
  parseDiff,
  type Review,
  type ReviewResult,
  reviewApi,
  saveViewed,
  viewedKey,
} from './review.ts';

// Panel bên phải terminal: Agent (tiến trình), Thay đổi (diff chưa commit), Cây thư mục.
// Thu gọn được thành dải dọc 46px (⌘J).

const STATUS_LABEL: Record<string, string> = {
  M: 'sửa',
  A: 'mới',
  '?': 'mới',
  D: 'xoá',
  R: 'đổi tên',
  C: 'sao chép',
  T: 'đổi kiểu',
  U: 'xung đột',
};

type Toggled = Record<string, boolean>;

/** Diff dài hơn mức này thì hiện trước một phần, bấm để hiện hết */
const LINE_LIMIT = 800;
/** Ít file thì mở sẵn hết, nhiều quá thì để người dùng tự mở */
const AUTO_EXPAND_FILES = 8;

const WIDTH_KEY = 'web-tool.right-panel-width';
const MIN_WIDTH = 260;
const DEFAULT_WIDTH = 300;

function loadWidth(): number {
  try {
    return Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH;
  }
}

function saveWidth(width: number) {
  try {
    localStorage.setItem(WIDTH_KEY, String(width));
  } catch {
    // Chỉ là ghi nhớ tiện lợi
  }
}

export type PanelView = 'agent' | 'changes' | 'files';

const VIEW_TITLES: Record<PanelView, string> = { agent: 'AGENT', changes: 'THAY ĐỔI', files: 'CÂY THƯ MỤC' };

const ICONS: Record<PanelView | 'split' | 'collapse' | 'expand', ReactElement> = {
  agent: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M9 8h6M9 12h6M9 16h3" />
    </svg>
  ),
  changes: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M12 3v8M8 7h8M8 17h8" />
      <rect x="3" y="2" width="18" height="20" rx="3" opacity=".55" />
    </svg>
  ),
  files: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  ),
  split: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M12 4v16" />
    </svg>
  ),
  collapse: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="m9 6 6 6-6 6" />
    </svg>
  ),
  expand: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="m15 6-6 6 6 6" />
    </svg>
  ),
};

/** Một agent trong dải thu gọn */
export interface StripAgent {
  id: number;
  title: string;
  dot: DotState;
  label: string;
  active: boolean;
}

interface Props {
  view: PanelView;
  onViewChange: (view: PanelView) => void;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  agent: AgentState | null;
  /** Trạng thái của tab đang chọn, cho chấm và chữ dọc khi thu gọn */
  dot: DotState;
  dotLabel: string;
  /** Các tab có agent, hiện thành danh sách dọc khi thu gọn; bấm để chuyển sang tab đó */
  agents: StripAgent[];
  onPickAgent: (id: number) => void;
  /** Gửi phím vào terminal của tab đang chọn (Esc để dừng agent, trả lời nhanh…) */
  onSend: (data: string) => void;
  /** Lịch sử tiến trình của tab đang chọn, và nút xoá lịch sử */
  history: TurnRecord[];
  onClearHistory: () => void;
  theme: TerminalTheme;
  result: ReviewResult | null;
  error: string | null;
  onRefresh: () => void;
  split: boolean;
  splitTitle: string;
  onToggleSplit: () => void;
  /** Phần chèn lên đầu view Agent: danh sách Agent chạy song song, thẻ Agent đang xem */
  agentTop?: ReactNode;
  /** Ba nút chức năng ở đầu panel (mục 3 tài liệu Agent song song) */
  quick: QuickActions;
}

export interface QuickActions {
  /** Số Agent chưa gộp của repo, và số Agent đang chờ bạn */
  agentCount: number;
  waitCount: number;
  /** Dev server của repo đang chạy (chấm xanh) */
  previewLive: boolean;
  onReview: () => void;
  onPreview: (() => void) | null;
  onParallel: () => void;
}

const QUICK_ICONS = {
  review: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M6 3v12M18 9v12M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" opacity=".9" />
      <path d="M3 9h6M15 15h6M18 12v6" />
    </svg>
  ),
  preview: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="13" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  ),
  parallel: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  ),
};

export function RightPanel(props: Props) {
  const { view, collapsed, result, error } = props;
  const panelRef = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(loadWidth);
  const [expanded, setExpanded] = useState(false);
  /** File người dùng đã tự đóng/mở, theo từng repo; chưa đụng tới thì theo mặc định */
  const [toggled, setToggled] = useState<Toggled>({});
  /** Tăng khi bấm tải lại, để cây thư mục đọc lại */
  const [treeKey, setTreeKey] = useState(0);

  const startResize = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const right = panelRef.current!.getBoundingClientRect().right;
    // Chừa chỗ cho terminal bên trái
    const max = Math.max(MIN_WIDTH, panelRef.current!.parentElement!.clientWidth - 420);
    let next = width;
    const move = (e: globalThis.PointerEvent) => {
      next = Math.round(Math.min(max, Math.max(MIN_WIDTH, right - e.clientX)));
      setWidth(next);
    };
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
      saveWidth(next);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  };

  const review = result?.root ? result : null;
  const changeCount = review?.total ?? 0;
  const open = (next?: PanelView) => {
    props.onCollapsedChange(false);
    if (next) props.onViewChange(next);
  };

  const viewButton = (v: PanelView, onClick: () => void, active: boolean) => (
    <button
      key={v}
      className={`ib${active ? ' on' : ''}`}
      title={v === 'agent' ? 'Agent' : v === 'changes' ? 'Thay đổi chưa commit' : 'Cây thư mục'}
      aria-label={v === 'agent' ? 'Agent' : v === 'changes' ? 'Thay đổi chưa commit' : 'Cây thư mục'}
      aria-pressed={active}
      onClick={onClick}
    >
      {ICONS[v]}
      {v === 'changes' && changeCount > 0 && <span className="ib-count">{changeCount}</span>}
    </button>
  );

  const { quick } = props;
  const quickButtons = (
    <>
      <button
        className={`ib${view === 'changes' ? ' on' : ''}`}
        title={changeCount > 0 ? `Review diff: ${changeCount} file thay đổi` : 'Review diff: chưa có thay đổi'}
        aria-label="Review diff"
        onClick={() => {
          props.onCollapsedChange(false);
          quick.onReview();
        }}
      >
        {QUICK_ICONS.review}
        {changeCount > 0 && <span className="ib-count">{changeCount}</span>}
      </button>
      <button
        className="ib"
        title={quick.onPreview ? 'Xem trước trực tiếp' : 'Xem trước trực tiếp: mở terminal ở một repo đã lưu'}
        aria-label="Xem trước"
        disabled={!quick.onPreview}
        onClick={() => quick.onPreview?.()}
      >
        {QUICK_ICONS.preview}
        {quick.previewLive && <i className="ib-live" />}
      </button>
      <button
        className="ib"
        title={
          quick.waitCount > 0
            ? `Chạy song song: ${quick.waitCount} Agent đang chờ bạn`
            : `Chạy song song: ${quick.agentCount} Agent`
        }
        aria-label="Chạy song song"
        onClick={quick.onParallel}
      >
        {QUICK_ICONS.parallel}
        {quick.waitCount > 0 ? (
          <span className="ib-count is-wait">{quick.waitCount}</span>
        ) : (
          quick.agentCount > 0 && <span className="ib-count">{quick.agentCount}</span>
        )}
      </button>
    </>
  );

  if (collapsed) {
    return (
      <aside className="rp is-collapsed" aria-label="Panel phải (thu gọn)">
        <div className="rstrip">
          <button className="ib" title="Mở rộng panel (⌘J)" aria-label="Mở rộng panel" onClick={() => open()}>
            {ICONS.expand}
          </button>
          <span className="sep2" />
          {(['agent', 'files'] as const).map((v) => viewButton(v, () => open(v), false))}
          <span className="sep2" />
          {quickButtons}
          <span className="sep2" />
          {props.agents.length === 0 ? (
            <>
              <i className={`dot d-${props.dot}`} />
              <span className="vt">{props.dotLabel.toUpperCase()}</span>
            </>
          ) : (
            <div className="rs-agents">
              {props.agents.map((a) => (
                <button
                  key={a.id}
                  className={`rs-agent${a.active ? ' on' : ''}`}
                  title={`${a.title} · ${a.label}`}
                  aria-label={`${a.title}: ${a.label}`}
                  onClick={() => props.onPickAgent(a.id)}
                >
                  <i className={`dot d-${a.dot}`} />
                  <span className="vt">{a.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>
    );
  }

  return (
    <aside
      ref={panelRef}
      className={`rp${expanded ? ' is-expanded' : ''}`}
      style={expanded ? undefined : { width }}
      aria-label="Panel phải"
    >
      {!expanded && <div className="rp-resize" title="Kéo để đổi độ rộng" onPointerDown={startResize} />}
      <div className="rph">
        {(['agent', 'files'] as const).map((v) => viewButton(v, () => props.onViewChange(v), view === v))}
        <span className="ttl">{VIEW_TITLES[view]}</span>
        {quickButtons}
        <span className="sep" />
        {view !== 'agent' && (
          <>
            <button
              className="ib"
              title="Tải lại ngay (bình thường tự cập nhật)"
              aria-label="Tải lại"
              onClick={() => {
                props.onRefresh();
                setTreeKey((k) => k + 1);
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
              </svg>
            </button>
            <button
              className={`ib${expanded ? ' on' : ''}`}
              title={expanded ? 'Thu nhỏ về bên phải' : 'Phóng to, che terminal'}
              aria-pressed={expanded}
              onClick={() => setExpanded((v) => !v)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                {expanded ? <path d="M14 4v6h6M10 20v-6H4" /> : <path d="M4 10V4h6M20 14v6h-6" />}
              </svg>
            </button>
          </>
        )}
        <button
          className={`ib${props.split ? ' on' : ''}`}
          title={props.splitTitle}
          aria-label={props.splitTitle}
          aria-pressed={props.split}
          onClick={props.onToggleSplit}
        >
          {ICONS.split}
        </button>
        <span className="sep" />
        <button
          className="ib"
          title="Thu gọn panel (⌘J)"
          aria-label="Thu gọn panel"
          onClick={() => {
            setExpanded(false);
            props.onCollapsedChange(true);
          }}
        >
          {ICONS.collapse}
        </button>
      </div>

      {view === 'agent' && props.agentTop}
      {view === 'agent' && <AgentView agent={props.agent} onSend={props.onSend} history={props.history} onClearHistory={props.onClearHistory} />}

      {view !== 'agent' && (
        <div className="view">
          {error && <p className="repo-error review-message">{error}</p>}
          {!result && !error && <p className="repo-hint review-message">Đang đọc thay đổi…</p>}
          {result && !result.root && (
            <p className="repo-hint review-message">
              Terminal này không đứng trong repo git nào. Hãy <code>cd</code> vào repo hoặc chọn một tab khác.
            </p>
          )}
          {review && view === 'changes' && (
            <FileList key={review.root} review={review} toggled={toggled} setToggled={setToggled} />
          )}
          {/* Giữ cây luôn sống để đổi tab qua lại không mất các thư mục đang mở */}
          {review && (
            <div className="tree-pane" hidden={view !== 'files'}>
              <FileTree key={review.root} root={review.root} changes={review.files} refreshKey={treeKey} />
            </div>
          )}
          {/* Đẩy terminal nhỏ xuống đáy khi phía trên không có gì chiếm chỗ */}
          <div className="review-fill" />
        </div>
      )}
      {/* Terminal phụ luôn mount (shell sống), chỉ hiện ở view Thay đổi / Cây thư mục */}
      <div className="subterm-wrap" hidden={view === 'agent'}>
        <PanelTerminal root={review?.root ?? null} theme={props.theme} />
      </div>
    </aside>
  );
}

interface FileListProps {
  review: Review;
  toggled: Toggled;
  setToggled: Dispatch<SetStateAction<Toggled>>;
}

function FileList({ review, toggled, setToggled }: FileListProps) {
  const { root, files, total } = review;
  const [viewed, setViewed] = useState(loadViewed);
  const [autoExpand] = useState(files.length <= AUTO_EXPAND_FILES);
  /** File đang mở trong popup lớn */
  const [popup, setPopup] = useState<string | null>(null);
  const closePopup = useCallback(() => setPopup(null), []);

  const isViewed = (file: ChangedFile) => viewed[viewedKey(root, file)] === file.version;
  const isOpen = (file: ChangedFile) => toggled[viewedKey(root, file)] ?? (autoExpand && !isViewed(file));

  const setOpen = (file: ChangedFile, open: boolean) => setToggled((prev) => ({ ...prev, [viewedKey(root, file)]: open }));

  const toggleViewed = (file: ChangedFile) => {
    const key = viewedKey(root, file);
    const next = { ...viewed };
    const marking = !isViewed(file);
    // Xoá rồi thêm lại để dấu mới nằm cuối, khi cắt bớt thì bỏ dấu cũ trước
    delete next[key];
    if (marking) next[key] = file.version;
    setViewed(next);
    saveViewed(next);
    setOpen(file, !marking);
  };

  // Agent sửa tiếp một file đã xem: bỏ trạng thái đóng do lúc đánh dấu để nó hiện ra lại
  const versions = useRef<Record<string, string>>({});
  useEffect(() => {
    const stale = files.filter((f) => {
      const before = versions.current[f.path];
      return before && before !== f.version && viewed[viewedKey(root, f)] === before;
    });
    if (stale.length) {
      setToggled((prev) => ({ ...prev, ...Object.fromEntries(stale.map((f) => [viewedKey(root, f), true])) }));
    }
    versions.current = Object.fromEntries(files.map((f) => [f.path, f.version]));
  }, [files]);

  if (files.length === 0) {
    return <p className="repo-hint review-message">Không có thay đổi nào chưa commit.</p>;
  }

  const popupView = () => {
    const pos = popup === null ? -1 : files.findIndex((f) => f.path === popup);
    if (pos < 0) return null;
    const file = files[pos];
    return createPortal(
      <FileModal
        root={root}
        file={file.path}
        status={file.status === '?' ? 'U' : file.status}
        version={file.version}
        refreshKey={0}
        onClose={closePopup}
        change={file}
        tab="diff"
        nav={{ pos: pos + 1, total: files.length, go: (step) => setPopup(files[(pos + step + files.length) % files.length].path) }}
        viewed={{ on: isViewed(file), toggle: () => toggleViewed(file) }}
      />,
      document.body,
    );
  };

  const sum = (key: 'additions' | 'deletions') => files.reduce((n, f) => n + (f[key] ?? 0), 0);
  const viewedCount = files.filter(isViewed).length;
  const anyOpen = files.some(isOpen);

  return (
    <>
      <div className="review-summary">
        <span>
          {total} file · <span className="review-add">+{sum('additions')}</span>{' '}
          <span className="review-del">−{sum('deletions')}</span> · đã xem {viewedCount}/{files.length}
        </span>
        <div className="tabs-spacer" />
        <button
          className="review-button"
          onClick={() => setToggled((prev) => ({ ...prev, ...Object.fromEntries(files.map((f) => [viewedKey(root, f), !anyOpen])) }))}
        >
          {anyOpen ? 'Đóng hết' : 'Mở hết'}
        </button>
      </div>
      <div className="review-list">
        {files.map((file) => (
          <FileItem
            key={file.path}
            root={root}
            base={review.base}
            file={file}
            open={isOpen(file)}
            viewed={isViewed(file)}
            changedAgain={Boolean(viewed[viewedKey(root, file)]) && !isViewed(file)}
            onToggle={() => setOpen(file, !isOpen(file))}
            onToggleViewed={() => toggleViewed(file)}
            onPopup={() => setPopup(file.path)}
          />
        ))}
        {total > files.length && (
          <p className="repo-hint review-message">Chỉ hiện {files.length} trên {total} file.</p>
        )}
      </div>
      {popupView()}
    </>
  );
}

interface FileItemProps {
  root: string;
  base: string;
  file: ChangedFile;
  open: boolean;
  viewed: boolean;
  /** Đã xem rồi nhưng sau đó file lại bị sửa */
  changedAgain: boolean;
  onToggle: () => void;
  onToggleViewed: () => void;
  /** Mở file trong popup lớn */
  onPopup: () => void;
}

function FileItem({ root, base, file, open, viewed, changedAgain, onToggle, onToggleViewed, onPopup }: FileItemProps) {
  const slash = file.path.replace(/\/$/, '').lastIndexOf('/');
  const dir = slash === -1 ? '' : file.path.slice(0, slash + 1);
  const label = STATUS_LABEL[file.status] ?? file.status;

  return (
    <section className={`review-file${viewed ? ' is-viewed' : ''}`}>
      <div className="review-file-header">
        <button
          className="review-file-toggle"
          aria-expanded={open}
          title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
          onClick={onToggle}
        >
          <span className="review-caret">{open ? '▾' : '▸'}</span>
          <span className={`review-status is-${file.status === '?' ? 'A' : file.status}`}>{label}</span>
          <span className="review-path">
            <span className="review-dir">{dir}</span>
            <span className="review-name">{file.path.slice(slash + 1)}</span>
          </span>
          {changedAgain && <span className="review-again">sửa lại</span>}
          <span className="review-counts">
            {file.additions !== null && file.additions > 0 && <span className="review-add">+{file.additions}</span>}
            {file.deletions !== null && file.deletions > 0 && <span className="review-del">−{file.deletions}</span>}
          </span>
        </button>
        <button className="review-pop" title="Xem trong popup lớn, có tô màu" aria-label="Xem trong popup lớn" onClick={onPopup}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
          </svg>
        </button>
        <label className="review-viewed" title="Đánh dấu đã xem. File bị sửa tiếp thì dấu này tự mất.">
          <input type="checkbox" checked={viewed} onChange={onToggleViewed} />
          Đã xem
        </label>
      </div>
      {open && <FileDiff root={root} base={base} file={file} />}
    </section>
  );
}

function FileDiff({ root, base, file }: { root: string; base: string; file: ChangedFile }) {
  const [diff, setDiff] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let stale = false;
    reviewApi
      .diff(root, file)
      .then((res) => {
        if (stale) return;
        setDiff(res.diff);
        setError(null);
      })
      .catch((err) => !stale && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      stale = true;
    };
  }, [root, base, file.path, file.oldPath, file.status, file.version]);

  const lines = useMemo(() => (diff === null ? null : parseDiff(diff)), [diff]);

  if (error) return <p className="repo-error review-message">{error}</p>;
  if (!lines) return <p className="repo-hint review-message">Đang tải…</p>;
  if (lines.length === 0) {
    const text = file.path.endsWith('/')
      ? 'Thư mục này là một repo git khác, hãy mở terminal ở đó để xem.'
      : file.status === 'R'
        ? `Chỉ đổi tên, từ ${file.oldPath}`
        : 'File rỗng.';
    return <p className="repo-hint review-message">{text}</p>;
  }

  const shown = showAll ? lines : lines.slice(0, LINE_LIMIT);
  return (
    <div className="review-diff">
      <table>
        <tbody>
          {shown.map((line, i) => (
            <Row key={i} line={line} />
          ))}
        </tbody>
      </table>
      {shown.length < lines.length && (
        <button className="review-more" onClick={() => setShowAll(true)}>
          Hiện nốt {lines.length - shown.length} dòng
        </button>
      )}
    </div>
  );
}

const SIGN = { add: '+', del: '−', same: '', hunk: '', note: '' } as const;

function Row({ line }: { line: DiffLine }) {
  if (line.kind === 'hunk' || line.kind === 'note') {
    return (
      <tr className={`review-row is-${line.kind}`}>
        <td className="review-line-no" />
        <td className="review-line-no" />
        <td className="review-sign" />
        <td className="review-code">{line.kind === 'hunk' ? `⋯ ${line.text}` : line.text}</td>
      </tr>
    );
  }
  return (
    <tr className={`review-row is-${line.kind}`}>
      <td className="review-line-no">{line.oldLine}</td>
      <td className="review-line-no">{line.newLine}</td>
      <td className="review-sign">{SIGN[line.kind]}</td>
      <td className="review-code">{line.text || ' '}</td>
    </tr>
  );
}
