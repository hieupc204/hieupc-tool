import { type PointerEvent, useEffect, useState } from 'react';
import { TerminalView } from './TerminalView.tsx';
import type { TerminalTheme } from './themes.ts';

// Terminal nhỏ nằm dưới cây thư mục ở bảng bên phải. Mỗi repo một shell riêng, mở ở gốc repo;
// đổi qua repo khác rồi quay lại thì shell cũ vẫn còn nguyên.

const OPEN_KEY = 'web-tool.panel-terminal-open';
const HEIGHT_KEY = 'web-tool.panel-terminal-height';
const MIN_HEIGHT = 100;
/** repo → id phiên phía server, để tải lại trang vẫn nối lại đúng shell */
const SESSIONS_KEY = 'web-tool.panel-terminal-sessions';

function loadSessions(): Record<string, string> {
  try {
    const value = JSON.parse(load(SESSIONS_KEY) ?? '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Chỉ là ghi nhớ tiện lợi
  }
}

interface Props {
  /** Gốc repo đang xem; null khi terminal chính không đứng trong repo */
  root: string | null;
  theme: TerminalTheme;
}

export function PanelTerminal({ root, theme }: Props) {
  const [open, setOpen] = useState(() => load(OPEN_KEY) === '1');
  const [height, setHeight] = useState(() => Number(load(HEIGHT_KEY)) || 240);
  /** Các repo đã có shell, giữ sống cho tới khi người dùng đóng */
  const [serverIds, setServerIds] = useState(loadSessions);
  const [roots, setRoots] = useState<string[]>(() => Object.keys(serverIds));

  useEffect(() => {
    const kept = Object.fromEntries(Object.entries(serverIds).filter(([r]) => roots.includes(r)));
    save(SESSIONS_KEY, JSON.stringify(kept));
  }, [serverIds, roots]);
  const [focusKey, setFocusKey] = useState(0);

  const show = open && root !== null;

  useEffect(() => {
    if (show && !roots.includes(root)) setRoots((prev) => [...prev, root]);
  }, [show, root, roots]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    save(OPEN_KEY, next ? '1' : '0');
    if (next) setFocusKey((k) => k + 1);
  };

  /** Tắt hẳn shell của repo này */
  const kill = () => {
    setRoots((prev) => prev.filter((r) => r !== root));
    setServerIds(({ [root ?? '']: _, ...rest }) => rest);
    setOpen(false);
    save(OPEN_KEY, '0');
  };

  const startResize = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startY = event.clientY;
    const startHeight = height;
    // Chừa chỗ cho cây thư mục ở trên
    const max = Math.max(MIN_HEIGHT, (handle.closest('aside')?.clientHeight ?? 600) - 140);
    let next = height;
    const move = (e: globalThis.PointerEvent) => {
      next = Math.round(Math.min(max, Math.max(MIN_HEIGHT, startHeight + startY - e.clientY)));
      setHeight(next);
    };
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
      save(HEIGHT_KEY, String(next));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  };

  const name = root?.split('/').pop() ?? '';

  return (
    <>
      <div className="panel-term" style={{ height }} hidden={!show}>
        <div className="panel-term-resize" title="Kéo để đổi chiều cao" onPointerDown={startResize} />
        {roots.map((r) => (
          <TerminalView
            key={r}
            slot={show && r === root ? 'full' : null}
            focused={show && r === root && focusKey > 0}
            theme={theme}
            fontSize={11.5}
            lineHeight={1.3}
            cwd={r}
            resumeId={serverIds[r]}
            onFocus={() => {}}
            onStatus={() => {}}
            onReady={(id) => setServerIds((prev) => (prev[r] === id ? prev : { ...prev, [r]: id }))}
            onBusy={() => {}}
            onAttention={() => {}}
          />
        ))}
      </div>
      <div className="panel-footer">
        <button
          className={`panel-footer-button${show ? ' is-on' : ''}`}
          title={root ? (open ? 'Ẩn terminal (shell vẫn chạy)' : `Mở terminal ở ${name}`) : 'Chỉ mở được khi đang ở trong repo'}
          aria-pressed={show}
          disabled={!root}
          onClick={toggle}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="2" />
            <path d="M4.5 6l2 2-2 2M8 10.5h3.5" />
          </svg>
          <span>Terminal</span>
        </button>
        {show && <span className="panel-footer-path" title={root}>{name}</span>}
        <div className="tabs-spacer" />
        {show && roots.includes(root) && (
          <button className="review-button" title="Tắt shell của terminal này" onClick={kill}>
            ×
          </button>
        )}
      </div>
    </>
  );
}
