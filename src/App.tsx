import { useEffect, useRef, useState } from 'react';
import { tools } from './tools/index.ts';

const SUBMENU_KEY = 'web-tool.nav.collapsed';

/** Menu con nào đang thu gọn (theo id tool), nhớ trong trình duyệt */
function loadCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SUBMENU_KEY) ?? '[]'));
  } catch {
    return new Set();
  }
}

function saveCollapsed(ids: Set<string>): void {
  try {
    localStorage.setItem(SUBMENU_KEY, JSON.stringify([...ids]));
  } catch {
    // Không lưu được thì lần sau mở lại như mặc định
  }
}

// Màn hẹp: sidebar nổi đè lên nội dung và mặc định đóng
const isNarrowScreen = () => window.matchMedia('(max-width: 900px)').matches;

const DEFAULT_TOOL = (tools.find((t) => t.isDefault) ?? tools[0]).id;

export function App() {
  const [activeId, setActiveId] = useState(DEFAULT_TOOL);
  // Tool đã mở được giữ mount (chỉ ẩn đi) để không mất trạng thái, vd. phiên terminal.
  const [opened, setOpened] = useState(() => new Set([DEFAULT_TOOL]));
  const [sidebarOpen, setSidebarOpen] = useState(() => !isNarrowScreen());
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  /** Chỗ dưới mỗi mục menu để tool tự vẽ menu con của nó (vd. Terminal: danh sách repo) */
  const [slots, setSlots] = useState<Record<string, HTMLElement | null>>({});
  /** Chỗ ở đáy sidebar để tool đang mở đặt nút của nó (vd. Terminal: Cài đặt) */
  const [footSlot, setFootSlot] = useState<HTMLElement | null>(null);

  // ⌘B / Ctrl+B: ẩn/hiện sidebar. Bắt ở pha capture để terminal không nhận phím này.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        event.stopPropagation();
        setSidebarOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Mỗi tool một hàm ref cố định: hàm mới mỗi lần render làm React gọi lại ref → setState → lặp vô tận
  const slotRefs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const slotRef = (id: string) => {
    let ref = slotRefs.current.get(id);
    if (!ref) {
      ref = (el) => setSlots((prev) => (prev[id] === el ? prev : { ...prev, [id]: el }));
      slotRefs.current.set(id, ref);
    }
    return ref;
  };

  const toggleSubmenu = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveCollapsed(next);
      return next;
    });

  const select = (id: string) => {
    // Bấm lại mục đang mở thì thu gọn / mở menu con của nó
    if (id === activeId) {
      if (tools.find((t) => t.id === id)?.hasSubmenu) toggleSubmenu(id);
      return;
    }
    setActiveId(id);
    setOpened((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  };

  return (
    <div className={`app${sidebarOpen ? '' : ' sidebar-hidden'}`}>
      {sidebarOpen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
      <aside className="sidebar" hidden={!sidebarOpen}>
        <div className="brand">Web Tool</div>
        <nav className="nav">
          {tools.map((tool) => {
            const isActive = tool.id === activeId;
            const expanded = isActive && Boolean(tool.hasSubmenu) && !collapsed.has(tool.id);
            return (
              <div key={tool.id} className={`nav-group${expanded ? ' is-expanded' : ''}`}>
                <button
                  className={`nav-item${isActive ? ' is-active' : ''}`}
                  title={tool.description}
                  aria-expanded={isActive && tool.hasSubmenu ? expanded : undefined}
                  onClick={() => select(tool.id)}
                >
                  <span className="nav-icon gt">{tool.icon}</span>
                  <span className="nav-label">{tool.name}</span>
                  {isActive && tool.hasSubmenu && (
                    <svg className="nav-chevron" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                      <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" />
                    </svg>
                  )}
                </button>
                {/* Luôn giữ chỗ (chỉ ẩn) để menu con không mất nội dung đang gõ dở khi thu gọn */}
                <div className="nav-sub" ref={slotRef(tool.id)} hidden={!expanded} />
              </div>
            );
          })}
        </nav>
        <div className="sfoot" ref={setFootSlot} />
      </aside>
      <main className="content">
        {tools
          .filter((tool) => opened.has(tool.id))
          .map((tool) => (
            <section key={tool.id} className="tool-pane" hidden={tool.id !== activeId}>
              <tool.component
                active={tool.id === activeId}
                navSlot={slots[tool.id] ?? null}
                footSlot={tool.id === activeId ? footSlot : null}
                sidebarOpen={sidebarOpen}
                onSidebarOpen={setSidebarOpen}
              />
            </section>
          ))}
      </main>
    </div>
  );
}
