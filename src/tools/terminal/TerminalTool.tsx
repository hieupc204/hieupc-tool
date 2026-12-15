import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Fireworks } from '../../components/Fireworks.tsx';
import type { ToolProps } from '../index.ts';
import {
  type AgentState,
  agentApi,
  agentDot,
  agentLabel,
  DOT_LABELS,
  type DotState,
  isAgentActive,
  taskTitle,
  type TurnRecord,
  type Usage,
} from './agent.ts';
import { AskBox } from './AgentView.tsx';
import { pickFireworksText } from './fireworks.ts';
import { logApi, type LogSessionSummary } from './log/api.ts';
import { LogView } from './log/LogView.tsx';
import { fetchUsage } from './report/data.ts';
import { ReportView } from './report/ReportView.tsx';
import { stdApi, type ScanResult } from './std/api.ts';
import { type StdTab, StdView } from './std/StdView.tsx';
import { fmtTokens } from './log/api.ts';
import { MiniProgress } from './MiniProgress.tsx';
import {
  loadNotifyEnabled,
  notificationsSupported,
  requestNotifyPermission,
  saveNotifyEnabled,
  showNotification,
} from './notifications.ts';
import { RepoPanel, worktreeTitle } from './RepoPanel.tsx';
import { type Repo, reposApi, type Worktree } from './repos.ts';
import { type PanelView, RightPanel } from './RightPanel.tsx';
import { StatusBar } from './StatusBar.tsx';
import {
  CURSOR_STYLES,
  type CursorStyle,
  FONT_SIZES,
  LINE_HEIGHTS,
  MOD,
  SCROLLBACKS,
  TerminalSettings,
  USAGE_WARNS,
} from './TerminalSettings.tsx';
import { type AttentionReason, type SessionStatus, type Slot, TerminalView } from './TerminalView.tsx';
import { loadTheme, saveTheme, type TerminalTheme } from './themes.ts';
import { useReview } from './useReview.ts';
import { type AgentView, isOpen, useParallel } from './parallel/api.ts';
import { AgentInfo, AgentList } from './parallel/AgentList.tsx';
import { ParallelView } from './parallel/ParallelView.tsx';
import { HarnessView } from './harness/HarnessView.tsx';
import { ClaudeDataView } from './claudedata/ClaudeDataView.tsx';
import { ReviewDiffView } from './reviewdiff/ReviewDiffView.tsx';
import type { ReviewTarget } from './reviewdiff/api.ts';
import { PreviewView } from './preview/PreviewView.tsx';
import { parseAddress, previewApi, savedAddress } from './preview/api.ts';
import './parallel/parallel.css';

/** Ghi nhớ nhỏ trong trình duyệt (panel đang mở view nào, cỡ chữ…); lỗi thì dùng mặc định */
function loadPref<T>(key: string, fallback: T, valid: (value: unknown) => boolean): T {
  try {
    const raw = localStorage.getItem(key);
    const value = raw === null ? null : JSON.parse(raw);
    return valid(value) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function savePref(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Không lưu được thì lần sau mở lại như mặc định
  }
}

/** useState có ghi nhớ vào localStorage */
function usePref<T>(key: string, fallback: T, valid: (value: unknown) => boolean) {
  const [value, setValue] = useState<T>(() => loadPref(key, fallback, valid));
  const set = useCallback(
    (next: T) => {
      setValue(next);
      savePref(key, next);
    },
    [key],
  );
  return [value, set] as const;
}

const PANEL_VIEWS: PanelView[] = ['agent', 'changes', 'files'];

/** Tab có việc đang chạy: theo output terminal, hoặc agent chưa xong lượt */
const isBusy = (s: { busy?: boolean; agent?: AgentState | null }) => Boolean(s.busy) || isAgentActive(s.agent);

interface Session {
  id: number;
  title: string;
  status: SessionStatus;
  /** Thư mục (repo hoặc worktree) mà tab này gắn với; bỏ trống = terminal tự do */
  cwd?: string;
  /** Id phiên phía server, dùng để hỏi thư mục hiện tại của shell */
  serverId?: string;
  /** Đang có việc chạy trong terminal (agent, build, test…) */
  busy?: boolean;
  /** Có việc vừa xong hoặc đang chờ, mà người dùng chưa nhìn tới tab này */
  attention?: boolean;
  /** Agent (Claude Code) trong tab, dựng từ hook; không lưu khi tải lại trang (server gửi lại) */
  agent?: AgentState | null;
  /** Lịch sử tiến trình của tab (server gửi kèm trạng thái agent) */
  agentHistory?: TurnRecord[];
  /** Tab thuộc ô nào khi chia đôi: 0 = trái, 1 = phải. Tab ở bên nào thì luôn hiện ở bên đó. */
  side: PaneIndex;
  /** Lệnh chạy ngay khi shell mới sẵn sàng (vd. `claude --resume <id>` từ Log phiên); chạy xong thì bỏ */
  startCommand?: string;
  /** Tab terminal của Agent chạy song song (id Agent) */
  agentId?: string;
  /** Tab nối vào đúng pty của Agent: đóng tab chỉ ẩn, Agent vẫn chạy */
  agentOwned?: boolean;
  /** Repo gốc của Agent (worktree nằm ngoài thư mục repo) */
  repo?: string;
}

/** Các trường của tab được lưu để tải lại trang vẫn mở lại đúng */
const SAVED_FIELDS = ['id', 'title', 'cwd', 'serverId', 'side', 'agentId', 'agentOwned', 'repo'] as const;
type SavedSession = Pick<Session, (typeof SAVED_FIELDS)[number]>;
const savedOf = (s: SavedSession): SavedSession =>
  Object.fromEntries(SAVED_FIELDS.map((k) => [k, s[k]])) as unknown as SavedSession;

/** Tab đang được chọn của mỗi ô: [trái, phải]. null = ô đó chưa có tab nào. */
type Panes = [number | null, number | null];
type PaneIndex = 0 | 1;

interface Layout {
  sessions: Session[];
  shown: Panes;
  split: boolean;
  focusedPane: PaneIndex;
}

/** Bỏ một tab khỏi bố cục: ô nào mất tab đang chọn thì chọn tab kề bên cùng ô; ô nào hết tab thì gộp về một ô */
function withoutSession(layout: Layout, id: number): Layout {
  const closed = layout.sessions.find((s) => s.id === id);
  if (!closed) return layout;
  const index = layout.sessions.indexOf(closed);
  let sessions = layout.sessions.filter((s) => s.id !== id);
  const shown: Panes = [...layout.shown];
  if (shown[closed.side] === id) {
    const sameSide = sessions.filter((s) => s.side === closed.side);
    const next = sameSide.find((s) => layout.sessions.indexOf(s) > index) ?? sameSide.at(-1);
    shown[closed.side] = next?.id ?? null;
  }
  // Ô trái hết tab mà ô phải còn: dồn tab bên phải sang trái
  if (shown[0] === null && shown[1] !== null) {
    sessions = sessions.map((s) => ({ ...s, side: 0 as const }));
    shown[0] = shown[1];
    shown[1] = null;
  }
  const split = layout.split && shown[0] !== null && shown[1] !== null;
  const focusedPane = shown[layout.focusedPane] === null ? 0 : layout.focusedPane;
  return { sessions, shown, split, focusedPane };
}

// Lưu bố cục tab (kèm id phiên phía server) để tải lại trang, khoá máy mở lại… vẫn mở lại đủ
// các tab và nối vào đúng shell đang chạy.
const LAYOUT_KEY = 'web-tool.terminal.layout';

const DEFAULT_LAYOUT: Layout = {
  sessions: [{ id: 1, title: 'Terminal 1', status: 'connecting', side: 0 }],
  shown: [1, null],
  split: false,
  focusedPane: 0,
};

const RESTORE_KEY = 'web-tool.terminal.restore';

function loadLayout(): Layout {
  // Cài đặt › Chung › Khôi phục phiên trước đang tắt: mở một terminal mới
  if (!loadPref(RESTORE_KEY, true, (v) => typeof v === 'boolean')) return DEFAULT_LAYOUT;
  try {
    const raw = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null') as Layout | null;
    if (!raw || !Array.isArray(raw.sessions) || !Array.isArray(raw.shown)) return DEFAULT_LAYOUT;
    const sessions: Session[] = raw.sessions
      .filter((s) => Number.isInteger(s.id) && typeof s.title === 'string' && (s.side === 0 || s.side === 1))
      .map((s): Session => ({ ...savedOf(s), status: 'connecting' }));
    const ids = new Set(sessions.map((s) => s.id));
    const pick = (id: unknown, side: PaneIndex) =>
      typeof id === 'number' && ids.has(id) ? id : (sessions.find((s) => s.side === side)?.id ?? null);
    const shown: Panes = [pick(raw.shown[0], 0), pick(raw.shown[1], 1)];
    if (shown[0] === null && sessions.length > 0) return DEFAULT_LAYOUT;
    return {
      sessions,
      shown,
      split: Boolean(raw.split) && shown[1] !== null,
      focusedPane: raw.focusedPane === 1 && shown[1] !== null ? 1 : 0,
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

function saveLayout(layout: Layout): void {
  try {
    const sessions = layout.sessions.map(savedOf);
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ ...layout, sessions }));
  } catch {
    // Không lưu được thì tải lại trang sẽ mở terminal mới như trước
  }
}

// Màn hình hẹp: bảng repo nổi đè lên terminal thay vì chiếm chỗ bên cạnh
const isNarrowScreen = () => window.matchMedia('(max-width: 900px)').matches;

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));


export function TerminalTool({ active, navSlot, footSlot, sidebarOpen, onSidebarOpen }: ToolProps) {
  const [initialLayout] = useState(loadLayout);
  const nextId = useRef(Math.max(1, ...initialLayout.sessions.map((s) => s.id)) + 1);
  const [sessions, setSessions] = useState<Session[]>(initialLayout.sessions);
  const [shown, setShown] = useState<Panes>(initialLayout.shown);
  const [isSplit, setIsSplit] = useState(initialLayout.split);
  const [focusedPane, setFocusedPane] = useState<PaneIndex>(initialLayout.focusedPane);

  // Chỉ lưu khi những gì cần để mở lại thay đổi (không lưu theo trạng thái busy/attention)
  const layoutKey = JSON.stringify([
    sessions.map(savedOf),
    shown,
    isSplit,
    focusedPane,
  ]);
  useEffect(() => {
    saveLayout({ sessions, shown, split: isSplit, focusedPane });
  }, [layoutKey]);
  const [savedTheme, setSavedTheme] = useState(loadTheme);
  const theme = savedTheme;
  const [repos, setRepos] = useState<Repo[]>([]);
  const [home, setHome] = useState('');
  const [repoError, setRepoError] = useState<string | null>(null);
  const [notifyEnabled, setNotifyEnabled] = useState(loadNotifyEnabled);
  const [notifyBlocked, setNotifyBlocked] = useState(
    () => notificationsSupported && Notification.permission === 'denied',
  );

  /** Tab đang nhận bàn phím; các thao tác "hiện tại" đều tính theo tab này */
  const activeId = shown[focusedPane] ?? shown[0];
  const activeSession = sessions.find((s) => s.id === activeId);

  /** Panel phải: view đang mở (Agent / Thay đổi / Cây thư mục) và có đang thu gọn thành dải hẹp không */
  const [panelView, setPanelView] = usePref<PanelView>('web-tool.panel.view', 'agent', (v) =>
    PANEL_VIEWS.includes(v as PanelView),
  );
  const [panelCollapsed, setPanelCollapsed] = usePref('web-tool.panel.collapsed', false, (v) => typeof v === 'boolean');
  const [fontSize, setFontSize] = usePref('web-tool.terminal.font-size', 12.5, (v) => FONT_SIZES.includes(v as number));
  const [lineHeight, setLineHeight] = usePref('web-tool.terminal.line-height', 1.2, (v) =>
    LINE_HEIGHTS.includes(v as number),
  );
  const [restoreTabs, setRestoreTabs] = usePref(RESTORE_KEY, true, (v) => typeof v === 'boolean');
  const [cursorStyle, setCursorStyle] = usePref<CursorStyle>('web-tool.terminal.cursor', 'block', (v) =>
    CURSOR_STYLES.includes(v as CursorStyle),
  );
  const [cursorBlink, setCursorBlink] = usePref('web-tool.terminal.cursor-blink', true, (v) => typeof v === 'boolean');
  const [scrollback, setScrollback] = usePref('web-tool.terminal.scrollback', 5000, (v) =>
    SCROLLBACKS.includes(v as number),
  );
  const [showUsage, setShowUsage] = usePref('web-tool.usage.status-bar', true, (v) => typeof v === 'boolean');
  const [usageWarn, setUsageWarn] = usePref('web-tool.usage.warn', 80, (v) => USAGE_WARNS.includes(v as number));
  /** Mức sử dụng gói Claude (từ status line của Claude Code), đọc lại mỗi phút */
  const [usage, setUsage] = useState<Usage | null>(null);
  /** Modal Cài đặt: null = đóng, hoặc mục đang mở */
  const [settingsOpen, setSettingsOpen] = useState<string | null>(null);
  /** Màn Log phiên đang mở; số phiên hôm nay hiện ở nút sidebar */
  const [logOpen, setLogOpen] = useState(false);
  const [logToday, setLogToday] = useState<number | null>(null);
  /** Màn Báo cáo token đang mở; token hôm nay hiện ở nút sidebar */
  const [reportOpen, setReportOpen] = useState(false);
  const [tokensToday, setTokensToday] = useState<number | null>(null);
  /** Màn Chuẩn hoá repo: repo chọn sẵn và tab; điểm x/10 từng repo hiện ở sidebar */
  const [stdOpen, setStdOpen] = useState<{ repo: string | null; tab: StdTab } | null>(null);
  const [stdScores, setStdScores] = useState<Map<string, number>>(new Map());
  const applyStdResults = useCallback((list: ScanResult[]) => {
    setStdScores(new Map(list.filter((r) => !r.error).map((r) => [r.repo, r.score])));
  }, []);
  /** Số lần bấm Dừng theo tab: tăng lên là terminal gửi Esc */
  const [keysOut, setKeysOut] = useState<Record<number, { seq: number; data: string }>>({});
  /** Gửi phím vào terminal của tab đang chọn */
  const sendKeys = (data: string) => {
    if (activeId == null) return;
    setKeysOut((prev) => ({ ...prev, [activeId]: { seq: (prev[activeId]?.seq ?? 0) + 1, data } }));
  };
  const reviewOpen = !panelCollapsed && panelView !== 'agent';
  const openAgentPanel = () => {
    setPanelView('agent');
    setPanelCollapsed(false);
  };
  // Thay đổi chưa commit của repo mà tab đang chọn đang đứng; agent chạy xong thì đọc lại ngay
  const review = useReview(
    { sessionId: activeSession?.serverId, path: activeSession?.cwd },
    active,
    reviewOpen,
    Boolean(activeSession && isBusy(activeSession)),
  );
  const reviewResult = activeSession ? review.result : { root: null };
  /** Các tab đang hiện trên màn hình: chia đôi thì mỗi ô một tab, không thì chỉ tab đang chọn */
  const visibleIds = isSplit ? shown : [activeId];

  // Các callback từ terminal sống lâu hơn một lần render, nên đọc trạng thái mới nhất qua ref
  const latest = useRef({ sessions, visibleIds, active, notifyEnabled });
  latest.current = { sessions, visibleIds, active, notifyEnabled };

  /** Tab này có đang hiện trước mắt người dùng không (ở ô trái hoặc ô phải) */
  const isWatching = (id: number) =>
    latest.current.active &&
    latest.current.visibleIds.includes(id) &&
    document.visibilityState === 'visible' &&
    document.hasFocus();

  const loadRepos = () =>
    reposApi
      .list()
      .then((data) => {
        setRepos(data.repos);
        setHome(data.home);
      })
      .catch((err) => setRepoError(`Không tải được danh sách repo: ${errorMessage(err)}`));

  useEffect(() => {
    loadRepos();
  }, []);

  const changeTheme = (next: TerminalTheme) => {
    setSavedTheme(next);
    saveTheme(next);
  };

  /** Đưa một tab lên hiển thị ở đúng ô của nó và chuyển bàn phím sang ô đó */
  const showSession = (id: number) => {
    const session = latest.current.sessions.find((s) => s.id === id);
    if (!session) return;
    setShown((prev) => {
      const next: Panes = [...prev];
      next[session.side] = id;
      return next;
    });
    setFocusedPane(session.side);
  };

  type SessionInit = Pick<Session, 'title'> &
    Partial<Pick<Session, 'cwd' | 'startCommand' | 'serverId' | 'agentId' | 'agentOwned' | 'repo'>>;
  const addSession = (init?: SessionInit, side: PaneIndex = focusedPane) => {
    const id = nextId.current++;
    setSessions((prev) => [...prev, { title: `Terminal ${id}`, ...init, id, status: 'connecting', side }]);
    setShown((prev) => {
      const next: Panes = [...prev];
      next[side] = id;
      return next;
    });
    setFocusedPane(side);
  };

  const closeSession = (id: number) => {
    const next = withoutSession({ sessions, shown, split: isSplit, focusedPane }, id);
    setSessions(next.sessions);
    setShown(next.shown);
    setIsSplit(next.split);
    setFocusedPane(next.focusedPane);
  };

  // Chia đôi: ô phải đã có tab thì hiện lại; chưa có thì mở một terminal mới ở đó,
  // cùng thư mục với tab đang xem (agent bên này, dev server bên kia)
  const toggleSplit = () => {
    if (isSplit) {
      setIsSplit(false);
      return;
    }
    if (!activeSession) return;
    if (shown[1] === null) {
      addSession(activeSession.cwd ? { title: activeSession.title, cwd: activeSession.cwd } : undefined, 1);
    }
    setIsSplit(true);
  };

  const patchSession = useCallback((id: number, patch: Partial<Session>) => {
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }, []);

  // Terminal báo có việc vừa xong / cần người dùng: đánh dấu tab và gửi thông báo nếu họ không đang nhìn
  const handleAttention = (id: number, reason: AttentionReason, text?: string) => {
    if (isWatching(id)) return;
    const session = latest.current.sessions.find((s) => s.id === id);
    // Đã báo mà chưa xem thì không báo dồn (vd. dev server cứ in log từng đợt)
    if (!session || session.attention) return;
    patchSession(id, { attention: true });
    if (!latest.current.notifyEnabled) return;
    const title =
      reason === 'done'
        ? `${session.title}: đã chạy xong`
        : reason === 'waiting'
          ? `${session.title}: agent đang chờ bạn`
          : `${session.title}: cần bạn xem`;
    showNotification(title, text || session.cwd || '', `web-tool-terminal-${id}`, () => {
      window.focus();
      showSession(id);
    });
  };

  // Số phiên Claude Code hôm nay cho nút Log phiên ở sidebar
  useEffect(() => {
    if (!active) return;
    const load = () =>
      void logApi
        .list()
        .then((r) => setLogToday(r.todayCount))
        .catch(() => {});
    const loadTokens = () =>
      void fetchUsage()
        .then((r) => setTokensToday(r.todayTokens))
        .catch(() => {});
    load();
    loadTokens();
    const timer = setInterval(() => {
      load();
      loadTokens();
    }, 60_000);
    return () => clearInterval(timer);
  }, [active, logOpen, reportOpen]);

  // Điểm cấu trúc vibe của các repo đã lưu (server cache theo HEAD + trạng thái, quét lại khi repo đổi)
  const repoKey = repos.map((r) => r.path).join('\n');
  useEffect(() => {
    if (!active || stdOpen || !repoKey) return;
    const load = () =>
      void stdApi
        .repos()
        .then((r) => applyStdResults(r.repos))
        .catch(() => {});
    load();
    const timer = setInterval(load, 5 * 60_000);
    return () => clearInterval(timer);
  }, [active, stdOpen, repoKey, applyStdResults]);
  const stdNeedFix = [...stdScores.values()].filter((s) => s < 10).length;

  // Chuẩn hoá repo › Nhờ Claude viết từ code: tab mới ở repo, chạy claude với lời nhắc
  const askClaude = (repo: string, prompt: string) => {
    const name = repos.find((r) => r.path === repo)?.name ?? repo.split('/').pop() ?? repo;
    addSession({ title: name, cwd: repo, startCommand: `claude '${prompt.replace(/'/g, `'\\''`)}'` });
  };

  // Chuẩn hoá repo › Mở repo ở bảng Cây thư mục: dùng tab đang ở repo đó, chưa có thì mở tab mới
  const openRepoTree = (repo: string) => {
    const found = sessions.find((s) => s.cwd === repo);
    if (found) showSession(found.id);
    else addSession({ title: repos.find((r) => r.path === repo)?.name ?? repo.split('/').pop() ?? repo, cwd: repo });
    setPanelView('files');
    setPanelCollapsed(false);
  };

  // Chuẩn hoá repo › điền file mới từ code: claude được tự sửa file (chỉ sửa, không chạy lệnh tuỳ ý)
  const fillWithClaude = (repo: string, prompt: string) => {
    const name = repos.find((r) => r.path === repo)?.name ?? repo.split('/').pop() ?? repo;
    addSession({ title: `${name} · điền docs`, cwd: repo, startCommand: `claude --permission-mode acceptEdits '${prompt.replace(/'/g, `'\\''`)}'` });
  };

  // Log phiên › Mở lại trong terminal: tab mới ở thư mục của phiên, chạy claude --resume
  const resumeSession = (s: LogSessionSummary) => {
    setLogOpen(false);
    addSession({ title: s.repoName, cwd: s.cwd || undefined, startCommand: `claude --resume ${s.id}` });
  };

  // Trạng thái agent đổi: agent hỏi / xin quyền hoặc xong lượt thì báo ngay, không chờ terminal im lặng
  const [fireworks, setFireworks] = useState({ n: 0, text: '' });
  const handleAgent = (id: number, agent: AgentState | null, history?: TurnRecord[]) => {
    const prev = latest.current.sessions.find((s) => s.id === id)?.agent;
    // Xong lượt có làm việc thật (không phải bị ngắt, không phải chỉ trả lời câu hỏi): bắn pháo hoa,
    // ghép chữ theo tình huống. Đọc cài đặt mới nhất lúc bắn để sửa trong Cài đặt là có tác dụng ngay.
    if (agent?.status === 'done' && isAgentActive(prev) && (agent.toolCount > 0 || agent.todos.length > 0)) {
      void agentApi
        .settings()
        .then((s) => s.fireworks)
        .catch(() => null)
        .then((fw) => {
          if (fw && !fw.enabled) return;
          const text = fw ? pickFireworksText(agent, fw) : '';
          setFireworks((prevFw) => ({ n: prevFw.n + 1, text }));
        });
    }
    patchSession(id, { agent, agentHistory: history ?? agent?.history ?? [] });
    if (agent?.status === 'waiting' && prev?.status !== 'waiting') {
      handleAttention(id, 'waiting', agent.waitingFor ?? undefined);
    } else if (agent?.status === 'done' && isAgentActive(prev)) {
      handleAttention(id, 'done');
    }
  };

  // Nhìn tới tab nào thì tắt dấu báo của tab đó
  useEffect(() => {
    const clear = () => {
      const watched = (s: Session) => s.attention && isWatching(s.id);
      setSessions((prev) => (prev.some(watched) ? prev.map((s) => (watched(s) ? { ...s, attention: false } : s)) : prev));
    };
    clear();
    window.addEventListener('focus', clear);
    document.addEventListener('visibilitychange', clear);
    return () => {
      window.removeEventListener('focus', clear);
      document.removeEventListener('visibilitychange', clear);
    };
  }, [shown, isSplit, focusedPane, active, sessions]);

  const attentionCount = sessions.filter((s) => s.attention).length;
  useEffect(() => {
    document.title = attentionCount > 0 ? `(${attentionCount}) Web Tool` : 'Web Tool';
  }, [attentionCount]);

  useEffect(() => {
    if (!active) return;
    let stop = false;
    const load = () =>
      agentApi
        .usage()
        .then((r) => !stop && setUsage((prev) => (JSON.stringify(prev) === JSON.stringify(r.usage) ? prev : r.usage)))
        .catch(() => {});
    load();
    const timer = setInterval(load, 60_000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [active]);

  // Phiên vượt ngưỡng cảnh báo: báo một lần cho mỗi phiên 5 giờ
  useEffect(() => {
    const session = usage?.fiveHour;
    if (!session || !usageWarn || session.usedPercent < usageWarn || !notifyEnabled) return;
    const key = `${session.resetsAt}:${usageWarn}`;
    if (loadPref('web-tool.usage.warned', '', (v) => typeof v === 'string') === key) return;
    savePref('web-tool.usage.warned', key);
    showNotification(
      `Đã dùng ${Math.round(session.usedPercent)}% phiên Claude`,
      session.resetsAt ? `Làm mới lúc ${new Date(session.resetsAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : '',
      'web-tool-usage',
      () => window.focus(),
    );
  }, [usage, usageWarn, notifyEnabled]);

  // ⌘, mở Cài đặt · ⌘J thu gọn/mở panel phải (bắt trước terminal)
  const shortcuts = useRef({ active, panelCollapsed, setPanelCollapsed });
  shortcuts.current = { active, panelCollapsed, setPanelCollapsed };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!shortcuts.current.active || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== ',' && key !== 'j') return;
      event.preventDefault();
      event.stopPropagation();
      if (key === ',') setSettingsOpen((open) => open ?? 'appearance');
      else shortcuts.current.setPanelCollapsed(!shortcuts.current.panelCollapsed);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const toggleNotify = async () => {
    if (notifyEnabled) {
      setNotifyEnabled(false);
      saveNotifyEnabled(false);
      return;
    }
    const granted = await requestNotifyPermission();
    setNotifyBlocked(!granted && Notification.permission === 'denied');
    setNotifyEnabled(granted);
    saveNotifyEnabled(granted);
  };

  const mergeRepo = (repo: Repo) =>
    setRepos((prev) =>
      [...prev.filter((r) => r.id !== repo.id), repo].sort((a, b) => a.name.localeCompare(b.name)),
    );

  // Bấm vào repo hoặc worktree: quay lại tab đang mở ở thư mục đó nếu có, không thì mở tab mới ở ô đang đứng
  const openPath = (path: string, title: string, forceNew: boolean) => {
    setRepoError(null);
    // Đang chia đôi thì chỉ tính tab của ô đang đứng: ô này chưa có repo đó thì mở tab mới ngay tại đây,
    // dù ô bên kia đã mở sẵn
    const open = sessions.filter(
      (s) => s.cwd === path && s.status !== 'closed' && (!isSplit || s.side === focusedPane),
    );
    // Ưu tiên tab đang chờ người dùng xem
    const existing = open.find((s) => s.attention) ?? open[0];
    if (existing && !forceNew) showSession(existing.id);
    else addSession({ title, cwd: path });
    if (isNarrowScreen()) onSidebarOpen(false);
  };

  const addRepoByPath = async (path: string) => {
    try {
      const { repo, created } = await reposApi.add({ path });
      mergeRepo(repo);
      setRepoError(created ? null : `“${repo.name}” đã có trong danh sách.`);
      return true;
    } catch (err) {
      setRepoError(errorMessage(err));
      return false;
    }
  };

  // Clone xong: thêm vào danh sách và mở terminal ở đó
  const onRepoCloned = (repo: Repo, created: boolean) => {
    mergeRepo(repo);
    setRepoError(created ? null : `“${repo.name}” đã có trong danh sách.`);
    openPath(repo.path, repo.name, false);
  };

  const removeRepo = async (repo: Repo) => {
    try {
      await reposApi.remove(repo.id);
      setRepos((prev) => prev.filter((r) => r.id !== repo.id));
      setRepoError(null);
    } catch (err) {
      setRepoError(errorMessage(err));
    }
  };

  // Tạo worktree rồi mở luôn terminal ở đó
  const createWorktree = async (repo: Repo, branch: string) => {
    try {
      const result = await reposApi.addWorktree(repo.id, branch);
      mergeRepo(result.repo);
      setRepoError(null);
      addSession({ title: worktreeTitle(repo, result.worktree), cwd: result.worktree.path });
      return true;
    } catch (err) {
      setRepoError(errorMessage(err));
      return false;
    }
  };

  const removeWorktree = async (repo: Repo, worktree: Worktree) => {
    try {
      const result = await reposApi.removeWorktree(repo.id, worktree.path);
      mergeRepo(result.repo);
      setRepoError(null);
    } catch (err) {
      setRepoError(`Không xoá được worktree: ${errorMessage(err)}`);
    }
  };

  /** Một nguồn trạng thái cho mỗi tab: chấm ở tab, repo, status bar, panel đều đọc từ đây */
  const dotOf = (session: Session): DotState => {
    if (session.status !== 'open') return 'idle';
    // Có agent thì theo agent: Claude Code vẫn vẽ lại màn hình sau khi xong lượt, nếu đoán theo output
    // thì tab cứ "đang chạy" (tím) trong khi panel đã báo xong (xanh)
    if (session.agent) return agentDot(session.agent);
    if (session.busy) return 'run';
    return session.attention ? 'ok' : 'idle';
  };

  /** Trạng thái theo thư mục cho danh sách repo: tab nào cần chú ý nhất thì lấy tab đó */
  const RANK: Record<DotState, number> = { wait: 5, error: 4, run: 3, ok: 2, stop: 1, idle: 0 };
  const repoStates = new Map<string, DotState>();
  for (const session of sessions) {
    if (!session.cwd) continue;
    const dot = dotOf(session);
    const prev = repoStates.get(session.cwd);
    if (!prev || RANK[dot] > RANK[prev]) repoStates.set(session.cwd, dot);
  }
  const activeDot: DotState = activeSession ? dotOf(activeSession) : 'idle';
  const activeDotLabel = activeSession?.agent
    ? agentLabel(activeSession.agent)
    : activeDot === 'run'
      ? 'Đang chạy'
      : DOT_LABELS[activeDot];

  // Dải thu gọn bên phải: các tab có agent, cần chú ý (chờ, lỗi, đang chạy) xếp trước
  const stripAgents = sessions
    .filter((s) => s.status === 'open' && s.agent)
    .map((s) => ({ session: s, dot: dotOf(s) }))
    .sort((a, b) => RANK[b.dot] - RANK[a.dot])
    .map(({ session, dot }) => ({
      id: session.id,
      title: session.title,
      dot,
      label: agentLabel(session.agent!),
      active: session.id === activeSession?.id,
    }));

  // ---- Agent chạy song song ----

  /** Repo đã lưu chứa thư mục này (kể cả worktree của repo); null = không thuộc repo đã lưu */
  const repoOfPath = (dir: string | undefined): string | null => {
    if (!dir) return null;
    const inside = (root: string) => dir === root || dir.startsWith(`${root}/`);
    const hit =
      repos.find((r) => inside(r.path)) ?? repos.find((r) => r.worktrees?.some((w) => inside(w.path)));
    return hit?.path ?? null;
  };
  const currentRepo = activeSession?.repo ?? repoOfPath(activeSession?.cwd);
  const parallel = useParallel(currentRepo, active);
  const [parallelOpen, setParallelOpen] = useState(false);
  const [harnessOpen, setHarnessOpen] = useState(false);
  const [claudeDataOpen, setClaudeDataOpen] = useState(false);
  /** Màn Review diff đang mở cho Agent / tab nào */
  const [reviewTarget, setReviewTarget] = useState<ReviewTarget | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLive, setPreviewLive] = useState(false);
  const activeAgent = activeSession?.agentId ? (parallel.agents.find((a) => a.id === activeSession.agentId) ?? null) : null;
  /** Phiên chính của repo: tab đầu tiên ở repo này không phải tab Agent */
  const mainSession = sessions.find((s) => !s.agentId && s.cwd && repoOfPath(s.cwd) === currentRepo);
  /** Tab thường ở repo này đang chạy claude: nơi nhận góp ý từ Xem trước (không có thì dùng phiên chính, server tự mở claude) */
  const claudeTab =
    (activeSession && !activeSession.agentId && activeSession.agent && repoOfPath(activeSession.cwd) === currentRepo ? activeSession : null) ??
    sessions.find((s) => !s.agentId && s.agent && s.cwd && repoOfPath(s.cwd) === currentRepo);
  /** Thư mục Xem trước theo: worktree của Agent đang xem, không thì repo */
  const previewRoot = activeAgent?.worktree ?? currentRepo ?? null;

  // Chấm xanh trên nút Xem trước: dev server đã nhập cho thư mục này đang chạy
  useEffect(() => {
    const address = previewRoot ? parseAddress(savedAddress(previewRoot).url ?? '') : null;
    if (!address) {
      setPreviewLive(false);
      return;
    }
    let alive = true;
    const check = () =>
      previewApi
        .status(address.port)
        .then((r) => alive && setPreviewLive(r.live))
        .catch(() => alive && setPreviewLive(false));
    void check();
    const timer = setInterval(() => void check(), 10_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [previewRoot, previewOpen]);

  /** Mở tab terminal của Agent: có rồi thì chuyển sang; pty đổi (chạy lại) thì mở lại cho đúng pty */
  const openAgentTab = (agent: AgentView) => {
    const existing = latest.current.sessions.find((s) => s.agentId === agent.id);
    if (existing && (existing.serverId === agent.ptyId || (!agent.ptyId && !existing.agentOwned))) {
      showSession(existing.id);
      return;
    }
    if (existing) closeSession(existing.id);
    if (!agent.ptyId && !agent.worktree) return;
    addSession({
      title: agent.taskId,
      cwd: agent.worktree ?? undefined,
      serverId: agent.ptyId ?? undefined,
      agentId: agent.id,
      agentOwned: Boolean(agent.ptyId),
      repo: agent.repo,
    });
  };

  const agentCallbacks = {
    onOpenTerminal: (agent: AgentView) => {
      setParallelOpen(false);
      openAgentTab(agent);
    },
    onReviewDiff: (agent: AgentView) => setReviewTarget({ agent: agent.id }),
    onChanged: () => void parallel.refresh(),
  };

  const openParallel = () => {
    if (!currentRepo) {
      setRepoError('Mở terminal ở một repo đã lưu để chạy Agent song song.');
      onSidebarOpen(true);
      return;
    }
    setParallelOpen(true);
  };

  const openAgents = parallel.agents.filter(isOpen);
  const agentTop = (
    <>
      <AgentList
        agents={parallel.agents}
        activeAgentId={activeSession?.agentId ?? null}
        mainTitle={mainSession?.agent ? taskTitle(mainSession.agent) : (mainSession?.title ?? 'Chưa mở')}
        mainDot={mainSession ? dotOf(mainSession) : 'idle'}
        onPickMain={() => {
          if (mainSession) showSession(mainSession.id);
          else if (currentRepo) openPath(currentRepo, repos.find((r) => r.path === currentRepo)?.name ?? currentRepo, false);
        }}
        onPick={openAgentTab}
        onOpenOverview={openParallel}
        onOpenHarness={() => setHarnessOpen(true)}
      />
      {activeAgent && <AgentInfo agent={activeAgent} agents={parallel.agents} cb={agentCallbacks} />}
    </>
  );

  const slotOf = (id: number): Slot => {
    if (!isSplit) return id === activeId ? 'full' : null;
    if (shown[0] === id) return 'left';
    return shown[1] === id ? 'right' : null;
  };

  const tabClass = (session: Session) =>
    [
      'tab',
      session.id === activeId && 'is-active',
      session.id !== activeId && visibleIds.includes(session.id) && 'is-shown',
      session.attention && 'has-attention',
    ]
      .filter(Boolean)
      .join(' ');

  const splitTitle = isSplit
    ? 'Bỏ chia đôi (các tab bên phải vẫn còn, chia lại là về đúng chỗ cũ)'
    : shown[1] !== null
      ? 'Chia đôi: hiện lại các tab bên phải'
      : 'Chia đôi: mở thêm một terminal bên phải, cùng thư mục';

  // Chia đôi thì mỗi ô có dải tab riêng nằm ngay trên ô đó; không chia thì một dải chứa mọi tab
  const tabStrip = (list: Session[], side?: PaneIndex) => (
    <div className="tab-strip">
      {list.map((session) => (
        <div
          key={session.id}
          className={tabClass(session)}
          // Không để tab lấy mất focus của terminal
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => showSession(session.id)}
        >
          <i className={`dot d-${dotOf(session)}`} />
          <span className="tab-title">{session.title}</span>
          <button
            className="tab-close"
            title="Đóng phiên"
            onClick={(event) => {
              event.stopPropagation();
              closeSession(session.id);
            }}
          >
            ×
          </button>
        </div>
      ))}
      <button
        className="tab-add"
        title={side === undefined ? 'Mở terminal mới' : `Mở terminal mới ở ô bên ${side === 0 ? 'trái' : 'phải'}`}
        onClick={() => addSession(undefined, side)}
      >
        +
      </button>
    </div>
  );

  return (
    <div
      className="terminal-tool"
      style={
        {
          '--term-bg': theme.colors.background,
          '--term-fg': theme.colors.foreground,
          '--term-green': theme.colors.green,
          '--term-red': theme.colors.red,
        } as CSSProperties
      }
    >
      {/* Danh sách repo là menu con của mục Terminal ở sidebar */}
      {navSlot &&
        createPortal(
          <RepoPanel
            repos={repos}
            home={home}
            activePath={activeSession?.cwd}
            states={repoStates}
            error={repoError}
            onOpen={openPath}
            onAddPath={addRepoByPath}
            onCloned={onRepoCloned}
            onRemove={removeRepo}
            onCreateWorktree={createWorktree}
            onRemoveWorktree={removeWorktree}
            scores={stdScores}
            onStd={(path) => setStdOpen({ repo: path, tab: 'chk' })}
          />,
          navSlot,
        )}
      {/* Nút Log phiên và Cài đặt ở đáy sidebar */}
      {footSlot &&
        createPortal(
          <>
          <button
            className={`sbtn${stdOpen ? ' on' : ''}`}
            title="Kiểm tra và chuẩn hoá cấu trúc vibe code (CLAUDE.md, .claude/, docs/) của các repo đã lưu"
            onClick={() => setStdOpen({ repo: activeSession?.cwd ?? null, tab: 'chk' })}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 7h6l2 2h10v10H3z" />
              <path d="m9 14 2 2 4-4" />
            </svg>
            <span>Chuẩn hoá repo</span>
            {stdNeedFix > 0 && <span className="tkb sr-need">{stdNeedFix} cần sửa</span>}
          </button>
          <button
            className={`sbtn${logOpen ? ' on' : ''}`}
            title="Log input → output của từng phiên Claude Code theo repo"
            onClick={() => setLogOpen(true)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
            </svg>
            <span>Log phiên</span>
            {logToday != null && <span className="tkb">{logToday} hôm nay</span>}
          </button>
          <button
            className={`sbtn${reportOpen ? ' on' : ''}`}
            title="Báo cáo token theo ngày, tháng, năm và theo repo"
            onClick={() => setReportOpen(true)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
            </svg>
            <span>Báo cáo token</span>
            {tokensToday != null && <span className="tkb">{fmtTokens(tokensToday)} hôm nay</span>}
          </button>
          <button
            className={`sbtn${claudeDataOpen ? ' on' : ''}`}
            title={currentRepo ? 'Đồng bộ phiên, memory, cài đặt Claude Code của repo đang chọn giữa các máy' : 'Mở một tab ở repo để đồng bộ dữ liệu Claude CLI'}
            disabled={!currentRepo}
            onClick={() => setClaudeDataOpen(true)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 12a8 8 0 0 1 14-5.3L20 9" />
              <path d="M20 4v5h-5" />
              <path d="M20 12a8 8 0 0 1-14 5.3L4 15" />
              <path d="M4 20v-5h5" />
            </svg>
            <span>Đồng bộ Claude</span>
          </button>
          <button
            className={`sbtn${settingsOpen ? ' on' : ''}`}
            title={`Cài đặt (${MOD},)`}
            onClick={() => setSettingsOpen('appearance')}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
            </svg>
            <span>Cài đặt</span>
            <span className="sbadge">
              {notifyEnabled ? '🔔' : '🔕'} · {savedTheme.name}
            </span>
          </button>
          </>,
          footSlot,
        )}
      {stdOpen && (
        <StdView
          home={home}
          activePath={activeSession?.cwd}
          initialRepo={stdOpen.repo}
          initialTab={stdOpen.tab}
          onClose={() => setStdOpen(null)}
          onAskClaude={askClaude}
          onResults={applyStdResults}
          onOpenRepo={openRepoTree}
          onFillClaude={fillWithClaude}
        />
      )}
      {logOpen && (
        <LogView
          onClose={() => setLogOpen(false)}
          onResume={resumeSession}
          onOpenReport={() => {
            setLogOpen(false);
            setReportOpen(true);
          }}
        />
      )}
      {reportOpen && (
        <ReportView
          onClose={() => setReportOpen(false)}
          onOpenLog={() => {
            setReportOpen(false);
            setLogOpen(true);
          }}
        />
      )}
      {settingsOpen && (
        <TerminalSettings
          initial={settingsOpen}
          onClose={() => setSettingsOpen(null)}
          theme={savedTheme}
          onTheme={changeTheme}
          fontSize={fontSize}
          onFontSize={setFontSize}
          lineHeight={lineHeight}
          onLineHeight={setLineHeight}
          notifySupported={notificationsSupported}
          notifyEnabled={notifyEnabled}
          notifyBlocked={notifyBlocked}
          onToggleNotify={() => void toggleNotify()}
          repos={repos}
          home={home}
          onRemoveRepo={(repo) => void removeRepo(repo)}
          restoreTabs={restoreTabs}
          onRestoreTabs={setRestoreTabs}
          showUsage={showUsage}
          onShowUsage={setShowUsage}
          usageWarn={usageWarn}
          onUsageWarn={setUsageWarn}
          cursorStyle={cursorStyle}
          onCursorStyle={setCursorStyle}
          cursorBlink={cursorBlink}
          onCursorBlink={setCursorBlink}
          scrollback={scrollback}
          onScrollback={setScrollback}
        />
      )}
      <div className="terminal-main">
        <div className="tabs">
          <div className="tab-group">
            <button
              className={`ib side-toggle${attentionCount > 0 && !sidebarOpen ? ' has-attention' : ''}`}
              title={`${sidebarOpen ? 'Ẩn sidebar' : 'Hiện sidebar (menu và repo đã lưu)'} (${MOD}B)`}
              aria-label={sidebarOpen ? 'Ẩn sidebar' : 'Hiện sidebar'}
              aria-pressed={sidebarOpen}
              onClick={() => onSidebarOpen(!sidebarOpen)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M9 4v16" />
              </svg>
            </button>
            {tabStrip(isSplit ? sessions.filter((s) => s.side === 0) : sessions, isSplit ? 0 : undefined)}
          </div>
          {isSplit && <div className="tab-group">{tabStrip(sessions.filter((s) => s.side === 1), 1)}</div>}
        </div>
        <MiniProgress agent={activeSession?.agent ?? null} onOpen={openAgentPanel} />
        <div className={`terminal-body${isSplit ? ` is-split focus-${focusedPane === 0 ? 'left' : 'right'}` : ''}`}>
          {sessions.length === 0 && (
            <div className="empty">
              <button className="btn2 primary" onClick={() => addSession()}>
                Mở terminal mới
              </button>
            </div>
          )}
          {sessions.map((session) => (
            <TerminalView
              key={session.id}
              onOpenParallel={openParallel}
              slot={active ? slotOf(session.id) : null}
              focused={active && session.id === activeId}
              theme={theme}
              fontSize={fontSize}
              lineHeight={lineHeight}
              cursorStyle={cursorStyle}
              cursorBlink={cursorBlink}
              scrollback={scrollback}
              sendKeys={keysOut[session.id]}
              onUsage={(next) => setUsage((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))}
              cwd={session.cwd}
              resumeId={session.serverId}
              keepAlive={session.agentOwned}
              onFocus={() => setFocusedPane(session.side)}
              onStatus={(status) => patchSession(session.id, { status })}
              onReady={(serverId) => patchSession(session.id, { serverId })}
              startCommand={session.startCommand}
              onStarted={() => patchSession(session.id, { startCommand: undefined })}
              onBusy={(busy) => patchSession(session.id, { busy })}
              onAttention={(reason, text) => handleAttention(session.id, reason, text)}
              onAgent={(agent, history) => handleAgent(session.id, agent, history)}
            />
          ))}
        </div>
        {activeSession?.agent?.status === 'waiting' && (
          <AskBox key={activeSession.id} agent={activeSession.agent} onSend={sendKeys} compact />
        )}
        {activeSession && (
          <StatusBar
            result={reviewResult}
            cwd={activeSession.cwd}
            home={home}
            onSwitched={() => void review.refresh()}
            agent={activeSession.agent ?? null}
            dot={activeDot}
            onOpenAgent={openAgentPanel}
            usage={showUsage ? usage : null}
            onOpenUsage={() => setSettingsOpen('usage')}
          />
        )}
      </div>
      <RightPanel
        view={panelView}
        onViewChange={setPanelView}
        collapsed={panelCollapsed}
        onCollapsedChange={setPanelCollapsed}
        agent={activeSession?.agent ?? null}
        dot={activeDot}
        dotLabel={activeDotLabel}
        agents={stripAgents}
        onPickAgent={showSession}
        onSend={sendKeys}
        history={activeSession?.agentHistory ?? []}
        onClearHistory={() => {
          const serverId = activeSession?.serverId;
          if (serverId) void agentApi.clearHistory(serverId).catch(() => {});
        }}
        theme={theme}
        result={reviewResult}
        error={review.error}
        onRefresh={() => void review.refresh()}
        split={isSplit}
        splitTitle={splitTitle}
        onToggleSplit={toggleSplit}
        agentTop={agentTop}
        quick={{
          agentCount: openAgents.length,
          waitCount: openAgents.filter((a) => a.status === 'wait').length,
          previewLive,
          onReview: () => {
            // Tab Agent: diff nhánh Agent so với nhánh gốc; tab thường: thay đổi chưa commit
            if (activeSession?.agentId) setReviewTarget({ agent: activeSession.agentId });
            else if (activeSession?.serverId) setReviewTarget({ session: activeSession.serverId });
            else setPanelView('changes');
          },
          onPreview: previewRoot ? () => setPreviewOpen(true) : null,
          onParallel: openParallel,
        }}
      />
      {parallelOpen && currentRepo && (
        <ParallelView
          repo={currentRepo}
          repoName={repos.find((r) => r.path === currentRepo)?.name ?? currentRepo}
          agents={parallel.agents}
          maxAgents={parallel.maxAgents}
          error={parallel.error}
          onClose={() => setParallelOpen(false)}
          onOpenHarness={() => setHarnessOpen(true)}
          covered={harnessOpen}
          {...agentCallbacks}
        />
      )}
      {previewOpen && previewRoot && (
        <PreviewView
          root={previewRoot}
          title={activeAgent ? activeAgent.taskId : (repos.find((r) => r.path === currentRepo)?.name ?? previewRoot)}
          sessionId={activeSession?.serverId ?? null}
          targets={[
            { key: 'main', label: 'Phiên chính', session: (claudeTab ?? mainSession)?.serverId ?? null },
            ...parallel.agents
              .filter((a) => a.phase === 'live' && a.ptyId)
              .map((a) => ({ key: a.id, label: `Agent ${a.taskId}`, session: a.ptyId })),
          ]}
          defaultTarget={activeAgent?.phase === 'live' && activeAgent.ptyId ? activeAgent.id : 'main'}
          onClose={() => setPreviewOpen(false)}
        />
      )}
      {reviewTarget && (
        <ReviewDiffView
          target={reviewTarget}
          onClose={() => {
            setReviewTarget(null);
            void review.refresh();
          }}
          onChanged={() => void parallel.refresh()}
        />
      )}
      {claudeDataOpen && currentRepo && (
        <ClaudeDataView
          repo={currentRepo}
          repoName={repos.find((r) => r.path === currentRepo)?.name ?? currentRepo}
          onClose={() => setClaudeDataOpen(false)}
        />
      )}
      {harnessOpen && currentRepo && (
        <HarnessView
          repo={currentRepo}
          repoName={repos.find((r) => r.path === currentRepo)?.name ?? currentRepo}
          onClose={() => {
            setHarnessOpen(false);
            void parallel.refresh();
          }}
        />
      )}
      <Fireworks trigger={fireworks.n} text={fireworks.text} />
    </div>
  );
}
