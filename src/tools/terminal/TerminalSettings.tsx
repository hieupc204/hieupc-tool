import { PriceSettings } from './PriceSettings.tsx';
import { RemoteAccessSettings } from './RemoteAccessSettings.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Keys,
  Segmented,
  Select,
  type SettingsEntry,
  SettingsModal,
  settingIcon,
  Toggle,
} from '../../components/SettingsModal.tsx';
import { agentApi, type Usage, type UsageWindow } from './agent.ts';
import { type AgentSettingsState, HookControl, useAgentSettings } from './AgentPanel.tsx';
import { FAST_MS, MANY_FILES, SLOW_MS } from './fireworks.ts';
import type { Repo } from './repos.ts';
import { isLightTheme, loadThemeLibrary, type TerminalTheme, themes } from './themes.ts';

// Nội dung modal Cài đặt của tool Terminal. Mỗi mục là một phần tử trong mảng: thêm chức năng mới
// chỉ cần thêm phần tử.

export const FONT_SIZES = [12, 12.5, 13, 14];
export const LINE_HEIGHTS = [1, 1.2, 1.45];
export const SCROLLBACKS = [1000, 5000, 10000, 50000];
export const CURSOR_STYLES = ['block', 'bar', 'underline'] as const;
export type CursorStyle = (typeof CURSOR_STYLES)[number];
export const USAGE_WARNS = [70, 80, 90, 0];

/** Mức màu thanh mức sử dụng: ≥70% vàng, ≥90% đỏ */
export const usageLevel = (percent: number) => (percent >= 90 ? 'hi' : percent >= 70 ? 'mid' : '');

/** "Làm mới lúc 18:40 hôm nay" / "Làm mới 00:00 Thứ Tư" */
function resetLabel(at: number | null): string {
  if (!at) return 'Chưa rõ giờ làm mới';
  const date = new Date(at);
  const time = date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return `Làm mới lúc ${time} hôm nay`;
  const tomorrow = new Date(today.getTime() + 86_400_000);
  if (date.toDateString() === tomorrow.toDateString()) return `Làm mới lúc ${time} ngày mai`;
  const weekday = date.toLocaleDateString('vi-VN', { weekday: 'long' });
  return `Làm mới ${time} ${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}`;
}

function UsageBar({ window }: { window: UsageWindow }) {
  const pct = Math.round(window.usedPercent);
  return (
    <div className="ubar">
      <div className={`ut ${usageLevel(pct)}`}>
        <i style={{ width: `${pct}%` }} />
      </div>
      <span>{pct}% đã dùng</span>
    </div>
  );
}

const WEEK = 7 * 86_400_000;

/** So mức đã dùng trong tuần với phần thời gian đã trôi của tuần */
function UsageHead({ usage }: { usage: Usage }) {
  const week = usage.sevenDay;
  if (!week?.resetsAt) return null;
  const elapsed = Math.min(1, Math.max(0, 1 - (week.resetsAt - Date.now()) / WEEK));
  const fast = week.usedPercent / 100 > elapsed + 0.05;
  return (
    <div className={`uhead${fast ? ' is-fast' : ''}`}>
      {usage.model && <span className="plan">{usage.model}</span>}
      {fast ? (
        <>
          <b>Nhanh hơn tiến độ.</b> Đã dùng {Math.round(week.usedPercent)}% trong khi tuần mới trôi{' '}
          {Math.round(elapsed * 100)}%, có thể hết trước lần làm mới.
        </>
      ) : (
        <>
          <b>Đúng tiến độ.</b> Với tốc độ hiện tại, bạn sẽ tới lần làm mới tiếp theo mà vẫn còn dư.
        </>
      )}
    </div>
  );
}

/** Mức sử dụng đọc lại mỗi 30 giây khi modal đang mở */
function useUsage() {
  const [usage, setUsage] = useState<Usage | null | undefined>(undefined);
  useEffect(() => {
    let stop = false;
    const load = () =>
      agentApi
        .usage()
        .then((r) => !stop && setUsage(r.usage))
        .catch(() => !stop && setUsage(null));
    load();
    const timer = setInterval(load, 30_000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, []);
  return usage;
}

/** Nút bật nguồn số liệu: status line của Claude Code */
function StatusLineControl({ state }: { state: AgentSettingsState }) {
  const owner = state.hooks?.statusLine;
  if (!owner) return <span className="hint-text">Đang kiểm tra…</span>;
  if (owner === 'other') return <span className="hint-text">Đang dùng status line riêng của bạn</span>;
  return owner === 'ours' ? (
    <button className="btn2 dng" disabled={state.saving} onClick={() => void state.changeStatusLine(false)}>
      Tắt
    </button>
  ) : (
    <button className="btn2 primary" disabled={state.saving} onClick={() => void state.changeStatusLine(true)}>
      Bật
    </button>
  );
}

function ShellSelect({ state }: { state: AgentSettingsState }) {
  const [shells, setShells] = useState<{ shells: string[]; loginShell: string | null } | null>(null);
  useEffect(() => {
    agentApi.shells().then(setShells).catch(() => setShells({ shells: [], loginShell: null }));
  }, []);
  if (!shells || !state.settings) return <span className="hint-text">Đang tải…</span>;
  return (
    <Select
      value={state.settings.shell}
      onChange={(shell) => void state.setShell(shell)}
      options={[
        { value: '', label: `Mặc định của máy${shells.loginShell ? ` (${shells.loginShell})` : ''}` },
        ...shells.shells.map((s) => ({ value: s, label: s })),
      ]}
    />
  );
}

type FireworksWord = 'fast' | 'slow' | 'manyFiles' | 'failed';

/** Ô chữ của một tình huống: lưu khi rời ô hoặc nhấn Enter, không lưu theo từng phím */
function WordInput({ state, field }: { state: AgentSettingsState; field: FireworksWord }) {
  const saved = state.settings?.fireworks[field] ?? '';
  const [value, setValue] = useState(saved);
  useEffect(() => setValue(saved), [saved]);
  const commit = () => {
    if (value.trim() !== saved) void state.setFireworks({ [field]: value.trim() });
  };
  return (
    <input
      className="inp2 fw-word"
      value={value}
      maxLength={24}
      placeholder="Để trống: rút ngẫu nhiên"
      disabled={!state.settings?.fireworks.enabled}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
    />
  );
}

/** Danh sách chữ rút ngẫu nhiên, mỗi dòng một chữ */
function WordList({ state }: { state: AgentSettingsState }) {
  const saved = (state.settings?.fireworks.random ?? []).join('\n');
  const [value, setValue] = useState(saved);
  useEffect(() => setValue(saved), [saved]);
  const commit = () => {
    const random = value.split('\n').map((w) => w.trim()).filter(Boolean);
    if (random.join('\n') !== saved) void state.setFireworks({ random });
  };
  return (
    <textarea
      className="inp2 fw-list"
      rows={6}
      value={value}
      placeholder="Mỗi dòng một chữ"
      disabled={!state.settings?.fireworks.enabled}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
    />
  );
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl';

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

type Tone = 'all' | 'dark' | 'light';
const TONE_LABELS: Record<Tone, string> = { all: 'Tất cả', dark: 'Tối', light: 'Sáng' };
/** Thư viện nhiều theme: mỗi lần hiện thêm chừng này thẻ */
const PAGE = 48;

function ThemeCard({ theme, active, onPick }: { theme: TerminalTheme; active: boolean; onPick: () => void }) {
  const c = theme.colors;
  return (
    <button className={`thc${active ? ' on' : ''}`} onClick={onPick} title={theme.name}>
      <div className="pv" style={{ background: c.background, color: c.foreground }}>
        <span style={{ color: c.green }}>❯</span> git status
        <br />
        <span style={{ color: c.yellow }}>M</span> <span style={{ color: c.blue }}>src/App.tsx</span>
        <br />
        <span style={{ color: c.red }}>error</span> <span style={{ color: c.magenta }}>1 test</span>{' '}
        <span style={{ color: c.cyan }}>ok</span>
      </div>
      <div className="nm2">
        <span>{theme.name}</span>
        {active && <i>✓</i>}
      </div>
    </button>
  );
}

/** Lưới thẻ xem trước theme: 10 theme tuyển chọn + thư viện 912 theme, tìm và lọc Tối / Sáng */
function ThemeGrid({ value, onChange }: { value: TerminalTheme; onChange: (theme: TerminalTheme) => void }) {
  const [query, setQuery] = useState('');
  const [tone, setTone] = useState<Tone>('all');
  const [library, setLibrary] = useState<TerminalTheme[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  useEffect(() => {
    loadThemeLibrary()
      .then(setLibrary)
      .catch(() => setFailed(true));
  }, []);

  // Đổi bộ lọc thì về trang đầu
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setLimit(PAGE);
    scrollRef.current?.scrollTo({ top: 0 });
  }, [query, tone]);

  const keep = useMemo(() => {
    const q = normalize(query);
    return (t: TerminalTheme) =>
      (!q || normalize(t.name).includes(q)) && (tone === 'all' || isLightTheme(t) === (tone === 'light'));
  }, [query, tone]);

  const curated = themes.filter(keep);
  // Theme tuyển chọn trùng tên trong thư viện (vd. Dracula) thì không hiện lại lần nữa
  const curatedNames = new Set(themes.map((t) => normalize(t.name)));
  const libraryHits = (library ?? []).filter((t) => !curatedNames.has(normalize(t.name)) && keep(t));
  const pick = (theme: TerminalTheme) => onChange(theme);

  return (
    <div className="theme-block">
      <div className="theme-tools">
        <input
          className="inp2"
          placeholder={`Tìm trong ${themes.length + (library?.length ?? 0)} theme…`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Segmented value={tone} options={['all', 'dark', 'light'] as Tone[]} onChange={setTone} format={(t) => TONE_LABELS[t]} />
        <span className="hint-text">Đang dùng: {value.name}</span>
      </div>

      {/* Danh sách cuộn bên trong, không kéo dài cả modal; gần cuối thì tự hiện thêm */}
      <div
        ref={scrollRef}
        className="thg-scroll"
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollTop + el.clientHeight > el.scrollHeight - 200 && libraryHits.length > limit) {
            setLimit((n) => n + PAGE);
          }
        }}
      >
      {curated.length > 0 && (
        <>
          <div className="thg-title">
            Tuyển chọn <span>{curated.length}</span>
          </div>
          <div className="thg">
            {curated.map((t) => (
              <ThemeCard key={t.id} theme={t} active={t.id === value.id} onPick={() => pick(t)} />
            ))}
          </div>
        </>
      )}

      <div className="thg-title">
        Thư viện <span>{library ? libraryHits.length : '…'}</span>
      </div>
      {failed && <p className="hint-text">Không tải được thư viện theme.</p>}
      {!library && !failed && <p className="hint-text">Đang tải thư viện…</p>}
      {library && libraryHits.length === 0 && <p className="hint-text">Không có theme nào khớp.</p>}
      {library && libraryHits.length > 0 && (
        <div className="thg">
          {libraryHits.slice(0, limit).map((t) => (
            <ThemeCard key={t.id} theme={t} active={t.id === value.id} onPick={() => pick(t)} />
          ))}
        </div>
      )}
      {libraryHits.length > limit && (
        <button className="btn2 thg-more" onClick={() => setLimit((n) => n + PAGE * 2)}>
          Hiện thêm ({libraryHits.length - limit} theme nữa)
        </button>
      )}
      </div>
    </div>
  );
}

interface Props {
  initial?: string;
  onClose: () => void;
  theme: TerminalTheme;
  onTheme: (theme: TerminalTheme) => void;
  fontSize: number;
  onFontSize: (size: number) => void;
  lineHeight: number;
  onLineHeight: (value: number) => void;
  notifySupported: boolean;
  notifyEnabled: boolean;
  notifyBlocked: boolean;
  onToggleNotify: () => void;
  repos: Repo[];
  home: string;
  onRemoveRepo: (repo: Repo) => void;
  restoreTabs: boolean;
  onRestoreTabs: (on: boolean) => void;
  showUsage: boolean;
  onShowUsage: (on: boolean) => void;
  usageWarn: number;
  onUsageWarn: (percent: number) => void;
  cursorStyle: CursorStyle;
  onCursorStyle: (style: CursorStyle) => void;
  cursorBlink: boolean;
  onCursorBlink: (on: boolean) => void;
  scrollback: number;
  onScrollback: (lines: number) => void;
}

export function TerminalSettings(props: Props) {
  const agent = useAgentSettings();
  const usage = useUsage();
  const usageSource = agent.hooks?.statusLine;
  const shorten = (p: string) =>
    props.home && (p === props.home || p.startsWith(`${props.home}/`)) ? `~${p.slice(props.home.length)}` : p;

  const sections: SettingsEntry[] = [
    {
      id: 'general',
      title: 'Chung',
      icon: settingIcon(
        <>
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1" />
        </>
      ),
      desc: 'Cài đặt chung của Web Tool.',
      rows: [
        {
          label: 'Ngôn ngữ',
          desc: 'Hiện giao diện mới có tiếng Việt.',
          keywords: 'language',
          control: <Select value="vi" options={[{ value: 'vi', label: 'Tiếng Việt' }]} onChange={() => {}} disabled />,
        },
        {
          label: 'Khôi phục phiên trước',
          desc: 'Tải lại trang thì mở lại đủ các tab và nối vào đúng shell đang chạy. Tắt thì lần sau mở một terminal mới.',
          keywords: 'restore tab layout',
          control: <Toggle on={props.restoreTabs} onChange={props.onRestoreTabs} />,
        },
      ],
    },
    {
      id: 'usage',
      title: 'Mức sử dụng',
      icon: settingIcon(
        <>
          <circle cx="12" cy="13" r="8" />
          <path d="M12 13l4-4M12 3v2" />
        </>
      ),
      desc: '',
      intro: usage ? <UsageHead usage={usage} /> : null,
      rows: [
        ...(usage?.fiveHour
          ? [{ label: 'Phiên hiện tại', desc: resetLabel(usage.fiveHour.resetsAt), control: <UsageBar window={usage.fiveHour} /> }]
          : []),
        ...(usage?.sevenDay
          ? [{ label: 'Tuần này', desc: resetLabel(usage.sevenDay.resetsAt), control: <UsageBar window={usage.sevenDay} /> }]
          : []),
        ...(usage && !usage.fiveHour && !usage.sevenDay
          ? [
              {
                label: 'Chưa có số liệu',
                desc: 'Claude Code chỉ biết mức sử dụng sau khi gửi câu đầu tiên. Gửi một câu trong claude (ở tab web-tool) là số liệu hiện ở đây. Nếu claude đăng nhập bằng API key thì không có giới hạn phiên/tuần để hiện.',
                control: null,
              },
            ]
          : []),
        {
          label: 'Lấy số liệu từ Claude Code',
          desc:
            usageSource === 'other'
              ? 'Bạn đã có status line riêng trong settings.json nên web-tool không ghi đè. Tắt nó đi nếu muốn web-tool lấy số liệu.'
              : usageSource === 'ours'
                ? usage
                  ? `Cập nhật ${new Date(usage.updatedAt).toLocaleString('vi-VN')}. Status line của claude cũng hiện “phiên x% · tuần y%”.`
                  : 'Đã bật. Chạy claude trong một tab của web-tool là số liệu hiện ở đây.'
                : 'Thêm status line vào settings.json của Claude Code để web-tool đọc mức sử dụng gói (phiên 5 giờ, tuần).',
          keywords: 'status line usage',
          control: <StatusLineControl state={agent} />,
        },
        {
          label: 'Hiện mức sử dụng ở status bar',
          desc: 'Hiện % phiên hiện tại ở góc phải status bar.',
          keywords: 'usage status bar',
          control: <Toggle on={props.showUsage} onChange={props.onShowUsage} />,
        },
        {
          label: 'Cảnh báo khi gần hết',
          desc: 'Báo khi mức sử dụng phiên vượt ngưỡng (cần bật Thông báo).',
          keywords: 'warning limit',
          control: (
            <Select
              value={props.usageWarn}
              onChange={props.onUsageWarn}
              options={USAGE_WARNS.map((v) => ({ value: v, label: v ? `${v}%` : 'Không báo' }))}
            />
          ),
        },
      ],
    },
    {
      id: 'pricing',
      title: 'Bảng giá token',
      icon: settingIcon(
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M14.5 9.5c-.4-1-1.4-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1.2 0-2.2-.6-2.6-1.6M12 6.5v11" />
        </>
      ),
      desc: 'Giá USD / 1 triệu token theo model, để ước tính chi phí ở Báo cáo token và Log phiên.',
      intro: <PriceSettings />,
      rows: [],
    },
    {
      id: 'appearance',
      title: 'Giao diện',
      icon: settingIcon(
        <>
          <circle cx="13.5" cy="6.5" r="1.5" />
          <circle cx="17.5" cy="10.5" r="1.5" />
          <circle cx="8.5" cy="7.5" r="1.5" />
          <circle cx="6.5" cy="12.5" r="1.5" />
          <path d="M12 2a10 10 0 1 0 0 20c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.4A5.6 5.6 0 0 0 22 9.8C22 5.5 17.5 2 12 2z" />
        </>
      ),
      desc: 'Màu và chữ của terminal.',
      intro: (
        <div className="rw is-block">
          <div className="l">
            <b>Theme terminal</b>
            <span>Áp dụng cho mọi tab terminal.</span>
          </div>
          <ThemeGrid value={props.theme} onChange={props.onTheme} />
        </div>
      ),
      rows: [
        {
          label: 'Cỡ chữ terminal',
          desc: 'Cỡ chữ của các tab terminal.',
          keywords: 'font size',
          control: (
            <Segmented value={props.fontSize} options={FONT_SIZES} onChange={props.onFontSize} format={(v) => `${v}px`} />
          ),
        },
        {
          label: 'Giãn dòng',
          desc: 'Khoảng cách giữa các dòng trong terminal.',
          keywords: 'line height',
          control: <Segmented value={props.lineHeight} options={LINE_HEIGHTS} onChange={props.onLineHeight} />,
        },
      ],
    },
    {
      id: 'noti',
      title: 'Thông báo',
      icon: settingIcon(<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0" />),
      desc: 'Khi nào Web Tool báo cho bạn.',
      rows: [
        {
          label: 'Thông báo của trình duyệt',
          desc: props.notifyBlocked
            ? 'Trình duyệt đang chặn thông báo của trang này. Cho phép trong cài đặt trang rồi bật lại.'
            : 'Báo khi agent hỏi bạn hoặc chạy xong, lúc bạn không nhìn vào tab đó.',
          keywords: 'notification agent hỏi xong',
          control: (
            <Toggle on={props.notifyEnabled} onChange={props.onToggleNotify} disabled={!props.notifySupported} />
          ),
        },
      ],
    },
    'gap',
    {
      id: 'terminal',
      title: 'Terminal',
      icon: settingIcon(
        <>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="m7 9 3 3-3 3M13 15h4" />
        </>
      ),
      desc: 'Cách terminal chạy và hiển thị.',
      rows: [
        {
          label: 'Shell mặc định',
          desc: 'Áp dụng cho tab terminal mở sau khi đổi.',
          keywords: 'zsh bash fish',
          control: <ShellSelect state={agent} />,
        },
        {
          label: 'Kiểu con trỏ',
          keywords: 'cursor',
          control: (
            <Segmented
              value={props.cursorStyle}
              options={[...CURSOR_STYLES]}
              onChange={props.onCursorStyle}
              format={(v) => ({ block: 'Khối', bar: 'Thanh', underline: 'Gạch dưới' })[v]}
            />
          ),
        },
        {
          label: 'Con trỏ nhấp nháy',
          keywords: 'cursor blink',
          control: <Toggle on={props.cursorBlink} onChange={props.onCursorBlink} />,
        },
        {
          label: 'Số dòng lưu lại',
          desc: 'Số dòng cũ giữ lại để cuộn lên xem.',
          keywords: 'scrollback',
          control: (
            <Select
              value={props.scrollback}
              onChange={props.onScrollback}
              options={SCROLLBACKS.map((v) => ({ value: v, label: v.toLocaleString('vi-VN') }))}
            />
          ),
        },
      ],
    },
    {
      id: 'agent',
      title: 'Agent',
      icon: settingIcon(
        <>
          <rect x="5" y="3" width="14" height="18" rx="2" />
          <path d="M9 8h6M9 12h6M9 16h3" />
        </>
      ),
      desc: 'Theo dõi Claude Code chạy trong các tab.',
      rows: [
        {
          label: 'Theo dõi agent',
          desc: agent.hooks ? (
            <>
              Thêm hook vào <code title={agent.hooks.settingsFile}>settings.json</code> của Claude Code để thấy bước, subagent,
              trạng thái chờ. Chỉ chạy trong terminal của web-tool.
            </>
          ) : (
            'Đang kiểm tra…'
          ),
          keywords: 'hook claude code cài',
          control: <HookControl state={agent} />,
        },
        {
          label: 'Tự lập danh sách bước',
          desc: 'Mỗi lần gửi prompt, nhắc agent chia việc thành các bước để pipeline có tiến trình. Việc một bước thì agent bỏ qua.',
          keywords: 'plan todo nhắc',
          control: (
            <Toggle
              on={Boolean(agent.settings?.askForPlan)}
              disabled={!agent.settings}
              onChange={(on) => void agent.setAskForPlan(on)}
            />
          ),
        },
        {
          label: 'Hỏi khi yêu cầu có nhiều việc',
          desc: 'Gửi một yêu cầu gồm nhiều việc độc lập ở phiên chính thì hiện thẻ chọn: chạy như bình thường, hay chia cho nhiều Agent song song (mỗi Agent một nhánh).',
          keywords: 'song song agent nhieu viec tach chia req',
          control: (
            <Toggle
              on={agent.settings?.splitRequests !== false}
              disabled={!agent.settings}
              onChange={(on) => void agent.setSplitRequests(on)}
            />
          ),
        },
        {
          label: 'Pháo hoa khi xong',
          desc: 'Agent xong lượt có làm việc thì bắn pháo hoa, ghép thành chữ theo tình huống bên dưới.',
          keywords: 'phao hoa fireworks chu vui',
          control: (
            <Toggle
              on={Boolean(agent.settings?.fireworks.enabled)}
              disabled={!agent.settings}
              onChange={(enabled) => void agent.setFireworks({ enabled })}
            />
          ),
        },
        {
          label: 'Chữ khi có bước lỗi',
          desc: 'Có lệnh hoặc bước lỗi trong lượt nhưng cuối cùng vẫn xong. Ưu tiên cao nhất.',
          keywords: 'phao hoa chu loi',
          control: <WordInput state={agent} field="failed" />,
        },
        {
          label: 'Chữ khi sửa nhiều file',
          desc: `Lượt đổi từ ${MANY_FILES} file trở lên.`,
          keywords: 'phao hoa chu file',
          control: <WordInput state={agent} field="manyFiles" />,
        },
        {
          label: 'Chữ khi chạy lâu',
          desc: `Lượt chạy hơn ${SLOW_MS / 60_000} phút.`,
          keywords: 'phao hoa chu lau',
          control: <WordInput state={agent} field="slow" />,
        },
        {
          label: 'Chữ khi xong nhanh',
          desc: `Lượt xong trong chưa tới ${FAST_MS / 1000} giây.`,
          keywords: 'phao hoa chu nhanh',
          control: <WordInput state={agent} field="fast" />,
        },
        {
          label: 'Chữ ngẫu nhiên',
          desc: 'Các trường hợp còn lại rút ngẫu nhiên một chữ. Mỗi dòng một chữ, tối đa 24 ký tự; để trống thì chỉ bắn pháo.',
          keywords: 'phao hoa chu ngau nhien trending',
          control: <WordList state={agent} />,
        },
      ],
    },
    {
      id: 'repo',
      title: 'Repo',
      icon: settingIcon(<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />),
      desc: 'Danh sách repo đã lưu. Gỡ khỏi danh sách không xoá thư mục.',
      rows:
        props.repos.length === 0
          ? [{ label: 'Chưa có repo nào', desc: 'Bấm biểu tượng thư mục ở mục REPO ĐÃ LƯU để thêm.', control: null }]
          : props.repos.map((repo) => ({
              label: repo.name,
              desc: <span className="rpath">{shorten(repo.path)}</span>,
              keywords: repo.path,
              control: (
                <button className="btn2 dng" onClick={() => props.onRemoveRepo(repo)}>
                  Gỡ
                </button>
              ),
            })),
    },
    {
      id: 'remote',
      title: 'Truy cập từ xa',
      icon: settingIcon(
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
        </>
      ),
      desc: 'Mở Web Tool qua tên miền riêng bằng Cloudflare Tunnel, có đăng nhập Cloudflare Access.',
      intro: <RemoteAccessSettings />,
      rows: [],
    },
    {
      id: 'keys',
      title: 'Phím tắt',
      icon: settingIcon(
        <>
          <rect x="2" y="6" width="20" height="12" rx="2" />
          <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" />
        </>
      ),
      desc: 'Phím tắt dùng được khi đang ở Web Tool.',
      rows: [
        { label: 'Mở cài đặt', control: <Keys keys={[MOD, ',']} /> },
        { label: 'Ẩn/hiện sidebar', control: <Keys keys={[MOD, 'B']} /> },
        { label: 'Thu gọn/mở panel phải', control: <Keys keys={[MOD, 'J']} /> },
      ],
    },
    'gap',
    {
      id: 'docs',
      title: 'Đọc tài liệu',
      icon: settingIcon(<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5" />),
      desc: 'Cài đặt cho tool Agent đọc tài liệu.',
      rows: [],
      soon: true,
    },
    {
      id: 'excel',
      title: 'Excel DBA',
      icon: settingIcon(
        <>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M3 10h18M3 15h18M9 4v16" />
        </>
      ),
      desc: 'Cài đặt cho tool làm template Excel.',
      rows: [],
      soon: true,
    },
  ];

  return <SettingsModal sections={sections} initial={props.initial} onClose={props.onClose} />;
}
