import { useCallback, useEffect, useRef, useState } from 'react';
import { type EditEntry, formatAddress, parseAddress, previewApi, saveAddress, savedAddress } from './api.ts';
import './preview.css';

// Màn Xem trước trực tiếp (AGT-12, mục 11 tài liệu, ảnh 04–07). Khung xem là iframe trỏ qua proxy của Web Tool tới dev server;
// script Web Tool chèn trong trang gửi ra console, request mạng, phần tử được chọn (component + file:dòng).

interface Props {
  /** Thư mục repo (hoặc worktree Agent) đang xem: lọc nhật ký sửa file */
  root: string;
  /** Tên hiện trên thanh trên (repo hoặc mã task Agent) */
  title: string;
  /** Phiên terminal nhận yêu cầu "Nhờ Claude sửa"; null = tab không có phiên */
  sessionId: string | null;
  onClose: () => void;
}

type SizeId = 'phone' | 'tablet' | 'desktop';
const SIZES: Record<SizeId, { label: string; w: number; h: number }> = {
  phone: { label: 'Điện thoại', w: 390, h: 844 },
  tablet: { label: 'Tablet', w: 820, h: 1180 },
  desktop: { label: 'Desktop', w: 1280, h: 800 },
};

interface Picked {
  tag: string;
  label: string;
  selector: string;
  component: string;
  file: string | null;
  line: number | null;
}
interface ConsoleEntry {
  level: 'warn' | 'error';
  text: string;
  loc: string | null;
  at: number;
}
interface NetEntry {
  method: string;
  url: string;
  status: number;
  ms: number;
  at: number;
}
interface SnapItem {
  path: string;
  text: string;
  w: number;
  h: number;
  cls: string;
}
type FromPage =
  | { type: 'hello'; url: string }
  | { type: 'console'; level: 'warn' | 'error'; text: string; loc: string | null; at: number }
  | ({ type: 'net' } & NetEntry)
  | { type: 'picked'; info: Picked }
  | { type: 'pick-cancel' }
  | { type: 'snapshot'; id: number; items: SnapItem[] };

const AUTO_KEY = 'web-tool.preview.autoReload';
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const clock = (t: number) => new Date(t).toLocaleTimeString('vi-VN', { hour12: false });
const base = (p: string) => p.split('/').pop() ?? p;

interface FrameHandle {
  post: (msg: object) => void;
  snapshot: () => Promise<SnapItem[]>;
}

/** Một khung xem: mở proxy cho cổng, thu nhỏ trang cho vừa chỗ, chuyển tin nhắn của trang lên trên */
function Frame(props: {
  address: { port: number; path: string };
  size: SizeId;
  root: string;
  reloadSeq: number;
  caption?: string;
  onMessage: (msg: FromPage) => void;
  onLoaded?: (ms: number) => void;
  register: (h: FrameHandle | null) => void;
}) {
  const { address, size, root, reloadSeq } = props;
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [proxyPort, setProxyPort] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const startedAt = useRef(0);
  const waiting = useRef(new Map<number, (items: SnapItem[]) => void>());
  const cb = useRef(props);
  cb.current = props;
  const dim = SIZES[size];

  useEffect(() => {
    let alive = true;
    setError(null);
    setProxyPort(null);
    previewApi
      .proxy(address.port)
      .then((r) => {
        if (!alive) return;
        setProxyPort(r.proxyPort);
        if (!r.live) setError(`Chưa thấy dev server ở cổng ${address.port}. Chạy dev server (vd. npm run dev) rồi bấm tải lại.`);
      })
      .catch((err: unknown) => alive && setError(message(err)));
    return () => {
      alive = false;
    };
  }, [address.port]);

  // Thu nhỏ khung cho vừa vùng hiển thị
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const fit = () => setScale(Math.min(1, (stage.clientWidth - 32) / dim.w, (stage.clientHeight - 48) / dim.h));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [dim.w, dim.h]);

  useEffect(() => {
    startedAt.current = performance.now();
  }, [reloadSeq, proxyPort]);

  useEffect(() => {
    const origin = proxyPort ? `http://localhost:${proxyPort}` : null;
    const onMsg = (e: MessageEvent) => {
      if (!origin || e.origin !== origin || e.source !== frameRef.current?.contentWindow) return;
      const data = e.data as FromPage & { source?: string };
      if (data?.source !== 'webtool-preview') return;
      if (data.type === 'hello') frameRef.current?.contentWindow?.postMessage({ source: 'webtool', type: 'init', root }, origin);
      if (data.type === 'snapshot') {
        waiting.current.get(data.id)?.(data.items);
        waiting.current.delete(data.id);
        return;
      }
      cb.current.onMessage(data);
    };
    window.addEventListener('message', onMsg);
    const handle: FrameHandle = {
      post: (msg) => origin && frameRef.current?.contentWindow?.postMessage({ source: 'webtool', ...msg }, origin),
      snapshot: () =>
        new Promise((resolve, reject) => {
          if (!origin) return reject(new Error('Khung chưa mở'));
          const id = Math.floor(Math.random() * 1e9);
          waiting.current.set(id, resolve);
          frameRef.current?.contentWindow?.postMessage({ source: 'webtool', type: 'snapshot', id }, origin);
          setTimeout(() => {
            if (waiting.current.delete(id)) reject(new Error('Trang không trả lời (chưa tải xong, hoặc không chèn được script)'));
          }, 4000);
        }),
    };
    cb.current.register(handle);
    return () => {
      window.removeEventListener('message', onMsg);
      cb.current.register(null);
    };
  }, [proxyPort, root]);

  return (
    <div className="pv-stage" ref={stageRef}>
      <div className="pv-cap">
        {props.caption && <b>{props.caption} · </b>}
        {dim.label} · {dim.w}×{dim.h} · {Math.round(scale * 100)}%
      </div>
      {error && <p className="pv-err">{error}</p>}
      <div className="pv-device" style={{ width: dim.w * scale, height: dim.h * scale }}>
        {proxyPort && (
          <iframe
            key={reloadSeq}
            ref={frameRef}
            title="Xem trước"
            src={`http://localhost:${proxyPort}${address.path}`}
            style={{ width: dim.w, height: dim.h, transform: `scale(${scale})` }}
            onLoad={() => cb.current.onLoaded?.(performance.now() - startedAt.current)}
          />
        )}
      </div>
    </div>
  );
}

export function PreviewView({ root, title, sessionId, onClose }: Props) {
  const saved = savedAddress(root);
  const [text, setText] = useState(saved.url ?? '');
  const [address, setAddress] = useState(() => parseAddress(saved.url ?? ''));
  const [beforeText, setBeforeText] = useState(saved.before ?? saved.url ?? '');
  const [before, setBefore] = useState(() => parseAddress(saved.before ?? saved.url ?? ''));
  const [size, setSize] = useState<SizeId>('desktop');
  const [compare, setCompare] = useState(false);
  const [diffNote, setDiffNote] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [ask, setAsk] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [consoleLog, setConsoleLog] = useState<ConsoleEntry[]>([]);
  const [netLog, setNetLog] = useState<NetEntry[]>([]);
  const [edits, setEdits] = useState<(EditEntry & { reloadMs?: number })[]>([]);
  const [auto, setAuto] = useState(() => {
    try {
      return localStorage.getItem(AUTO_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [reloadSeq, setReloadSeq] = useState(0);
  const [detecting, setDetecting] = useState(!saved.url);
  const after = useRef<FrameHandle | null>(null);
  const beforeFrame = useRef<FrameHandle | null>(null);
  const lastEdit = useRef(0);
  const pendingReload = useRef<number | null>(null);
  const autoRef = useRef(auto);
  autoRef.current = auto;

  // Chưa nhập địa chỉ: dò dev server đang chạy
  useEffect(() => {
    if (saved.url) return;
    previewApi
      .detect()
      .then(({ ports }) => {
        if (!ports.length) return;
        const a = { port: ports[0], path: '/' };
        setText(formatAddress(a));
        setAddress(a);
        setBeforeText(formatAddress(a));
        setBefore(a);
      })
      .catch(() => {})
      .finally(() => setDetecting(false));
  }, []);

  const reload = useCallback(() => {
    setReloadSeq((n) => n + 1);
    setConsoleLog([]);
    setNetLog([]);
    setDiffNote(null);
    setPicking(false);
  }, []);

  // Nhật ký Claude vừa sửa; bật tự tải lại thì tải lại khung sau mỗi lần sửa
  useEffect(() => {
    let alive = true;
    /** Lần đọc đầu chỉ lấy lịch sử; từ lần sau mới là sửa mới */
    let primed = false;
    let busy = false;
    const poll = async () => {
      // Lượt trước chưa xong: bỏ lượt này, tránh hai lượt cùng mốc `since` ghi trùng
      if (busy) return;
      busy = true;
      try {
        const { edits: fresh } = await previewApi.edits(root, lastEdit.current);
        const first = !primed;
        primed = true;
        if (!alive || !fresh.length) return;
        lastEdit.current = fresh[fresh.length - 1].id;
        setEdits((prev) => {
          const known = new Set(prev.map((e) => e.id));
          return [...[...fresh].reverse().filter((e) => !known.has(e.id)), ...prev].slice(0, 30);
        });
        if (!first && autoRef.current) {
          pendingReload.current = fresh[fresh.length - 1].id;
          reload();
        }
      } catch {
        // Lỗi đọc nhật ký: thử lại ở lượt sau
      } finally {
        busy = false;
      }
    };
    void poll();
    const t = setInterval(() => void poll(), 1500);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [root, reload]);
  const onLoaded = (ms: number) => {
    const id = pendingReload.current;
    if (id === null) return;
    pendingReload.current = null;
    setEdits((prev) => prev.map((e) => (e.id === id ? { ...e, reloadMs: ms } : e)));
  };

  const onMessage = useCallback((msg: FromPage) => {
    if (msg.type === 'console') setConsoleLog((prev) => [...prev, { level: msg.level, text: msg.text, loc: msg.loc, at: msg.at }].slice(-100));
    else if (msg.type === 'net') setNetLog((prev) => [...prev, { method: msg.method, url: msg.url, status: msg.status, ms: msg.ms, at: msg.at }].slice(-100));
    else if (msg.type === 'picked') {
      setPicking(false);
      setPicked(msg.info);
      setAsk('');
    } else if (msg.type === 'pick-cancel') setPicking(false);
  }, []);

  useEffect(() => {
    after.current?.post({ type: 'pick', on: picking });
  }, [picking]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Overlay con đóng trước overlay cha
      if (picked) setPicked(null);
      else if (picking) setPicking(false);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picked, picking, onClose]);

  const applyAddress = (value: string, which: 'url' | 'before') => {
    const a = parseAddress(value);
    if (!a) {
      setNote('Nhập địa chỉ dev server trên máy này, vd. localhost:5173/trang');
      return;
    }
    setNote(null);
    saveAddress(root, { [which]: formatAddress(a) });
    if (which === 'url') {
      setText(formatAddress(a));
      setAddress(a);
    } else {
      setBeforeText(formatAddress(a));
      setBefore(a);
    }
    reload();
  };

  const send = async (textToSend: string, done: string) => {
    if (!sessionId) return;
    setNote(null);
    try {
      await previewApi.ask(sessionId, textToSend);
      setNote(done);
      return true;
    } catch (err) {
      setNote(message(err));
      return false;
    }
  };
  const page = address ? formatAddress(address) : '';
  const where = (p: Picked) => (p.file ? `${p.file}${p.line ? `:${p.line}` : ''}` : null);
  const sendPicked = async () => {
    if (!picked || !ask.trim()) return;
    const loc = where(picked);
    const ok = await send(
      `Ở trang ${page} (xem trước), phần tử <${picked.tag}>${picked.label ? ` "${picked.label}"` : ''}${picked.component ? ` của component ${picked.component}` : ''}${loc ? ` (${loc})` : ''}, selector \`${picked.selector}\`: ${ask.trim()}`,
      'Đã gửi cho Claude.',
    );
    if (ok) setPicked(null);
  };

  const runCompare = async () => {
    setDiffNote('Đang so…');
    try {
      const [a, b] = await Promise.all([beforeFrame.current!.snapshot(), after.current!.snapshot()]);
      const old = new Map(a.map((x) => [x.path, x]));
      const changed = b
        .filter((x) => {
          const o = old.get(x.path);
          return !o || o.text !== x.text || o.cls !== x.cls || Math.abs(o.w - x.w) > 2 || Math.abs(o.h - x.h) > 2;
        })
        // Chỉ giữ phần tử ngoài cùng: con của phần tử đã khác thì bỏ
        .map((x) => x.path)
        .filter((p, _i, all) => !all.some((q) => q !== p && p.startsWith(`${q}/`)));
      after.current!.post({ type: 'mark', paths: changed });
      setDiffNote(changed.length ? `${changed.length} phần tử khác (viền đỏ)` : 'Không thấy khác biệt');
    } catch (err) {
      setDiffNote(message(err));
    }
  };

  const warns = consoleLog.filter((c) => c.level === 'warn').length;
  const errors = consoleLog.length - warns;
  const failed = (n: NetEntry) => n.status === 0 || n.status >= 400;

  return (
    <div className="pv-o" role="dialog" aria-label="Xem trước" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pv">
        <header className="pv-h">
          <b className="pv-title">
            <span className="pv-ico">▭</span> Xem trước <small>{title}</small>
          </b>
          <form
            className="pv-url"
            onSubmit={(e) => {
              e.preventDefault();
              applyAddress(text, 'url');
            }}
          >
            <i className={address ? 'is-on' : ''} />
            <input value={text} placeholder={detecting ? 'Đang dò dev server…' : 'localhost:5173/trang'} onChange={(e) => setText(e.target.value)} aria-label="Địa chỉ dev server" />
          </form>
          <button className="pv-ib" title="Tải lại" aria-label="Tải lại" disabled={!address} onClick={reload}>
            ⟳
          </button>
          <div className="pv-seg" role="group" aria-label="Kích thước">
            {(Object.keys(SIZES) as SizeId[]).map((s) => (
              <button key={s} className={size === s ? 'on' : ''} onClick={() => setSize(s)}>
                {SIZES[s].label}
              </button>
            ))}
          </div>
          <button className={`pv-btn${compare ? ' on' : ''}`} disabled={!address} onClick={() => setCompare((v) => !v)}>
            So trước / sau
          </button>
          <button
            className={`pv-btn${picking ? ' on' : ''}`}
            disabled={!address || compare}
            title={compare ? 'Tắt So trước / sau để chọn phần tử' : 'Bấm một phần tử trong trang để nhờ Claude sửa'}
            onClick={() => setPicking((v) => !v)}
          >
            ⌖ Chọn phần tử nhờ sửa
          </button>
          <button className="pv-x" aria-label="Đóng" onClick={onClose}>
            ✕
          </button>
        </header>

        <div className="pv-body">
          <section className={`pv-main${compare ? ' is-compare' : ''}`}>
            {!address && !detecting && (
              <div className="pv-empty">
                <p>Chưa thấy dev server nào đang chạy.</p>
                <p>
                  Chạy dev server của repo (vd. <code>npm run dev</code>) trong một tab terminal, rồi nhập địa chỉ ở ô trên (vd. <code>localhost:5173</code>).
                </p>
              </div>
            )}
            {address && compare && (
              <div className="pv-pane">
                <form
                  className="pv-url is-small"
                  onSubmit={(e) => {
                    e.preventDefault();
                    applyAddress(beforeText, 'before');
                  }}
                >
                  <span>Trước</span>
                  <input value={beforeText} onChange={(e) => setBeforeText(e.target.value)} aria-label="Địa chỉ bản trước (nhánh gốc)" />
                </form>
                {before ? (
                  <Frame address={before} size={size} root={root} reloadSeq={reloadSeq} caption="Trước" onMessage={() => {}} register={(h) => (beforeFrame.current = h)} />
                ) : (
                  <p className="pv-err">Nhập địa chỉ dev server của nhánh gốc.</p>
                )}
              </div>
            )}
            {address && (
              <div className="pv-pane">
                {compare && (
                  <div className="pv-url is-small is-ro">
                    <span>Sau</span>
                    <code>{formatAddress(address)}</code>
                    <button className="pv-btn" onClick={() => void runCompare()}>
                      Tô phần tử khác
                    </button>
                    {diffNote && <small>{diffNote}</small>}
                  </div>
                )}
                <Frame
                  address={address}
                  size={size}
                  root={root}
                  reloadSeq={reloadSeq}
                  caption={compare ? 'Sau' : undefined}
                  onMessage={onMessage}
                  onLoaded={onLoaded}
                  register={(h) => (after.current = h)}
                />
              </div>
            )}
            {compare && <p className="pv-hint">“Trước” là dev server chạy ở nhánh gốc, “Sau” là dev server ở nhánh (worktree) của Agent. Hai bản cần chạy cùng lúc ở hai cổng.</p>}
          </section>

          <aside className="pv-side">
            <label className="pv-auto">
              <span>
                <b>Tự tải lại khi Claude sửa file</b>
                <small>{address ? `Đang nghe cổng ${address.port}` : 'Chưa có dev server'}</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={auto}
                onChange={(e) => {
                  setAuto(e.target.checked);
                  try {
                    localStorage.setItem(AUTO_KEY, e.target.checked ? '1' : '0');
                  } catch {
                    // Không lưu được: chỉ áp cho lần này
                  }
                }}
              />
            </label>

            <div className="pv-sec">
              <div className="pv-sec-h">
                <span>Claude vừa sửa</span>
                <small>{edits.length}</small>
              </div>
              {edits.length === 0 && <p className="pv-hint">Chưa có file nào được sửa trong repo này.</p>}
              {edits.slice(0, 8).map((e) => (
                <div key={e.id} className="pv-edit">
                  <code>{clock(e.at)}</code>
                  <span>
                    <b>
                      {e.tool} <span className="pv-mono">{base(e.file)}</span>
                    </b>
                    {e.reloadMs !== undefined && <small>Tải lại {(e.reloadMs / 1000).toFixed(1)}s</small>}
                  </span>
                </div>
              ))}
            </div>

            <div className="pv-sec">
              <div className="pv-sec-h">
                <span>Console</span>
                <small>
                  {warns} cảnh báo · {errors} lỗi
                </small>
              </div>
              {consoleLog.length === 0 && <p className="pv-hint">Không có cảnh báo hay lỗi.</p>}
              {consoleLog
                .slice(-6)
                .reverse()
                .map((c, i) => (
                  <div key={`${c.at}-${i}`} className={`pv-log is-${c.level}`}>
                    <p>{c.text}</p>
                    {c.loc && <code>{c.loc}</code>}
                    <button
                      className="pv-link"
                      disabled={!sessionId}
                      onClick={() =>
                        void send(
                          `Trang ${page} (xem trước) báo ${c.level === 'error' ? 'lỗi' : 'cảnh báo'} console: "${c.text}"${c.loc ? ` tại ${c.loc}` : ''}. Tìm nguyên nhân và sửa.`,
                          'Đã gửi lỗi cho Claude.',
                        )
                      }
                    >
                      Nhờ Claude sửa
                    </button>
                  </div>
                ))}
            </div>

            <div className="pv-sec">
              <div className="pv-sec-h">
                <span>Mạng</span>
                <small>{netLog.length} request</small>
              </div>
              {netLog
                .slice(-12)
                .reverse()
                .map((n, i) => (
                  <div key={`${n.at}-${i}`} className={`pv-net${failed(n) ? ' is-fail' : ''}`}>
                    <span className="pv-m">{n.method}</span>
                    <span className="pv-u" title={n.url}>
                      {n.url}
                    </span>
                    <span className="pv-s">
                      {n.status || 'lỗi'} · {n.ms}ms
                    </span>
                    {failed(n) && (
                      <button
                        className="pv-link"
                        disabled={!sessionId}
                        onClick={() =>
                          void send(
                            `Ở trang ${page} (xem trước), request ${n.method} ${n.url} trả ${n.status || 'lỗi mạng'}. Xem log server và code xử lý, rồi sửa.`,
                            'Đã gửi cho Claude.',
                          )
                        }
                      >
                        Nhờ Claude xem log server
                      </button>
                    )}
                  </div>
                ))}
            </div>
            {note && <p className="pv-note">{note}</p>}
            {!sessionId && <p className="pv-hint">Tab này chưa có phiên terminal để gửi yêu cầu cho Claude.</p>}

            {picked && (
              <div className="pv-ask" role="dialog" aria-label="Nhờ Claude sửa phần tử này">
                <b>Nhờ Claude sửa phần tử này</b>
                <code className="pv-chip">
                  {picked.label || `<${picked.tag}>`}
                  {picked.component && ` · ${picked.component}`}
                  {where(picked) && ` · ${base(where(picked)!)}`}
                </code>
                {!where(picked) && <small>Không đọc được file:dòng (trang không phải React dev, hoặc không có source map); Claude sẽ tìm theo selector.</small>}
                <textarea
                  autoFocus
                  rows={3}
                  value={ask}
                  placeholder="Muốn Claude sửa gì ở phần tử này?"
                  onChange={(e) => setAsk(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void sendPicked();
                  }}
                />
                <div className="pv-ask-b">
                  <button className="pv-btn" onClick={() => setPicked(null)}>
                    Huỷ
                  </button>
                  <button className="pv-btn is-pri" disabled={!ask.trim() || !sessionId} onClick={() => void sendPicked()}>
                    Gửi cho Claude
                  </button>
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
