import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useState } from 'react';
import type { AgentState, TurnRecord, Usage } from './agent.ts';
import { droppedPaths, hasDroppable } from './dropFiles.ts';
import type { TerminalTheme } from './themes.ts';
import { SplitCard, type SplitCardData, splitApi } from './parallel/SplitCard.tsx';

export type SessionStatus = 'connecting' | 'open' | 'closed';

/**
 * done = việc đang chạy vừa dừng; bell/message = chương trình trong terminal chủ động gọi người dùng;
 * waiting = agent (Claude Code) đang hỏi hoặc xin quyền
 */
export type AttentionReason = 'done' | 'bell' | 'message' | 'waiting';

type ServerMessage =
  | { type: 'ready'; id: string; resumed: boolean }
  | { type: 'output'; data: string }
  /** Toàn bộ màn hình + lịch sử cuộn của phiên, gửi khi nối lại */
  | { type: 'replay'; data: string }
  | { type: 'activity'; state: 'busy' | 'done' }
  /** Trạng thái agent từ hook của Claude Code; null = agent đã thoát */
  | { type: 'agent'; state: AgentState | null; history?: TurnRecord[] }
  | { type: 'usage'; usage: Usage | null }
  | { type: 'exit'; code: number }
  /** Thẻ chọn cách chạy khi yêu cầu có nhiều việc (AGT-10); null = đóng thẻ */
  | { type: 'split'; card: SplitCardData | null }
  | { type: 'error'; message: string };

/** Vị trí hiển thị: cả vùng, nửa trái, nửa phải; null = đang ẩn */
export type Slot = 'full' | 'left' | 'right' | null;

interface Props {
  slot: Slot;
  /** Ô đang nhận bàn phím */
  focused: boolean;
  /** Người dùng bấm vào terminal này */
  onFocus: () => void;
  theme: TerminalTheme;
  /** Thư mục khởi đầu của shell (chỉ dùng lúc tạo phiên) */
  cwd?: string;
  /** Id phiên phía server để nối lại (sau khi tải lại trang); chỉ đọc lúc mở */
  resumeId?: string;
  onStatus: (status: SessionStatus) => void;
  /** Server đã tạo shell và cấp id cho phiên */
  onReady: (serverId: string) => void;
  /** Lệnh gõ sẵn vào shell mới (chỉ khi shell vừa được tạo, không phải nối lại) */
  startCommand?: string;
  onStarted?: () => void;
  /** Có việc đang chạy trong terminal hay không (server đoán theo dòng output) */
  onBusy: (busy: boolean) => void;
  onAttention: (reason: AttentionReason, text?: string) => void;
  /** Agent của tab và lịch sử tiến trình của tab (giữ cả khi đã thoát claude) */
  onAgent?: (agent: AgentState | null, history?: TurnRecord[]) => void;
  /** Cỡ chữ và giãn dòng của terminal (Cài đặt › Giao diện) */
  fontSize: number;
  lineHeight: number;
  /** Kiểu con trỏ, con trỏ nhấp nháy, số dòng lưu lại (Cài đặt › Terminal) */
  cursorStyle?: 'block' | 'bar' | 'underline';
  cursorBlink?: boolean;
  scrollback?: number;
  /** Phím cần gửi vào terminal (nút Dừng = Esc, trả lời nhanh…); seq tăng mỗi lần gửi */
  sendKeys?: { seq: number; data: string };
  /** Mức sử dụng gói Claude server vừa đẩy về */
  onUsage?: (usage: Usage | null) => void;
  /** Phiên thuộc về Agent chạy song song: đóng tab chỉ ngắt kết nối, không tắt shell */
  keepAlive?: boolean;
  /** Mở bảng Chạy song song (link trên thẻ nhiều việc) */
  onOpenParallel?: () => void;
}

const FONT_FAMILY = '"JetBrains Mono", Menlo, Monaco, "SF Mono", Consolas, monospace';

export function TerminalView(props: Props) {
  const { slot, focused, theme, cwd } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  // Callback mới nhất, để effect tạo terminal (chỉ chạy một lần) luôn gọi đúng bản hiện tại
  const callbacks = useRef(props);
  callbacks.current = props;
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<() => void>(() => {});
  const initialTheme = useRef(theme);
  const insertRef = useRef<(data: DataTransfer) => void>(() => {});
  const sendRef = useRef<(msg: object) => void>(() => {});
  const initialFont = useRef({
    fontSize: props.fontSize,
    lineHeight: props.lineHeight,
    cursorStyle: props.cursorStyle ?? 'block',
    cursorBlink: props.cursorBlink ?? true,
    scrollback: props.scrollback ?? 5000,
  });
  const dragDepth = useRef(0);
  const [dragOver, setDragOver] = useState(false);
  /** Dòng báo nổi ở góc: đang tải file lên, hoặc lỗi */
  const [note, setNote] = useState<string | null>(null);
  const [split, setSplit] = useState<SplitCardData | null>(null);
  const splitRef = useRef<SplitCardData | null>(null);
  splitRef.current = split;
  const serverIdRef = useRef<string | null>(null);
  const chooseSplit = (choice: 1 | 2) => {
    const card = splitRef.current;
    if (!card || !serverIdRef.current) return;
    splitApi.choose(serverIdRef.current, choice, choice === 2 ? card.plan.agents.length : undefined).catch((err: unknown) => {
      setNote(err instanceof Error ? err.message : String(err));
      setTimeout(() => setNote(null), 4000);
    });
  };
  const chooseRef = useRef(chooseSplit);
  chooseRef.current = chooseSplit;

  useEffect(() => {
    const container = containerRef.current!;
    const term = new Terminal({
      cursorBlink: initialFont.current.cursorBlink,
      cursorStyle: initialFont.current.cursorStyle,
      fontFamily: FONT_FAMILY,
      fontSize: initialFont.current.fontSize,
      lineHeight: initialFont.current.lineHeight,
      scrollback: initialFont.current.scrollback,
      macOptionIsMeta: true,
      theme: initialTheme.current.colors,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.loadAddon(new WebLinksAddon());
    term.open(container);

    // Chương trình trong terminal gọi người dùng: chuông, hoặc thông báo kiểu iTerm2 (OSC 9) / OSC 777
    const onBell = term.onBell(() => callbacks.current.onAttention('bell'));
    const osc9 = term.parser.registerOscHandler(9, (data) => {
      if (/^4(;|$)/.test(data)) return false; // OSC 9;4 là thanh tiến độ, không phải thông báo
      callbacks.current.onAttention('message', data);
      return true;
    });
    const osc777 = term.parser.registerOscHandler(777, (data) => {
      const [kind, title, ...body] = data.split(';');
      if (kind !== 'notify') return false;
      callbacks.current.onAttention('message', [title, body.join(';')].filter(Boolean).join(': '));
      return true;
    });
    termRef.current = term;

    // Khi tab đang ẩn thì kích thước = 0, fit sẽ cho ra số cột/dòng sai.
    const fit = () => {
      if (container.offsetWidth > 0 && container.offsetHeight > 0) fitAddon.fit();
    };
    fitRef.current = fit;
    fit();
    // Font web tải xong sau khi terminal đã đo chữ: gán lại để xterm đo theo font thật
    void document.fonts?.load(`${initialFont.current.fontSize}px "JetBrains Mono"`).then(() => {
      if (termRef.current !== term) return;
      term.options.fontFamily = 'monospace';
      term.options.fontFamily = FONT_FAMILY;
      fit();
    });

    // Kết nối tự nối lại: khoá máy, mất mạng hay server tạm ngắt thì shell phía server vẫn chạy,
    // trang nối lại đúng phiên và nhận lại màn hình. Chỉ dừng khi shell thoát hoặc phiên bị mở ở nơi khác.
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    let ws: WebSocket | null = null;
    let sessionId = props.resumeId;
    let ended = false;
    let disposedConn = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let lostNoticeShown = false;

    const send = (msg: object) => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    };
    sendRef.current = send;

    const connect = () => {
      clearTimeout(retryTimer);
      if (ended || disposedConn) return;
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
      callbacks.current.onStatus('connecting');
      const query = new URLSearchParams({ cols: String(term.cols), rows: String(term.rows) });
      if (cwd) query.set('cwd', cwd);
      if (sessionId) query.set('session', sessionId);
      const socket = new WebSocket(`${proto}://${location.host}/ws/terminal?${query}`);
      ws = socket;

      socket.onopen = () => {
        attempt = 0;
        lostNoticeShown = false;
        callbacks.current.onStatus('open');
        // Kích thước có thể đã đổi trong lúc đang kết nối
        send({ type: 'resize', cols: term.cols, rows: term.rows });
      };
      socket.onmessage = (event) => {
        const msg = JSON.parse(event.data as string) as ServerMessage;
        if (msg.type === 'output') term.write(msg.data);
        else if (msg.type === 'replay') {
          term.reset();
          term.write(msg.data);
        } else if (msg.type === 'ready') {
          sessionId = msg.id;
          serverIdRef.current = msg.id;
          callbacks.current.onReady(msg.id);
          // Shell vừa tạo: gõ sẵn lệnh được giao (vd. claude --resume <id>)
          if (!msg.resumed && callbacks.current.startCommand) {
            send({ type: 'input', data: `${callbacks.current.startCommand}\r` });
            callbacks.current.onStarted?.();
          }
          // Shell mới (server khởi động lại…): agent của shell cũ không còn
          if (!msg.resumed) callbacks.current.onAgent?.(null);
        } else if (msg.type === 'activity') {
          callbacks.current.onBusy(msg.state === 'busy');
          if (msg.state === 'done') callbacks.current.onAttention('done');
        } else if (msg.type === 'agent') {
          callbacks.current.onAgent?.(msg.state, msg.history);
        } else if (msg.type === 'split') {
          setSplit(msg.card);
        } else if (msg.type === 'usage') {
          callbacks.current.onUsage?.(msg.usage);
        } else if (msg.type === 'exit') {
          ended = true;
          term.write(`\r\n\x1b[90m[shell đã thoát, mã ${msg.code}]\x1b[0m\r\n`);
        } else if (msg.type === 'error') term.write(`\r\n\x1b[31m${msg.message}\x1b[0m\r\n`);
      };
      socket.onclose = (event) => {
        if (ws !== socket) return;
        callbacks.current.onBusy(false);
        if (event.code === 4001) ended = true; // phiên đã được mở ở tab trình duyệt khác
        if (ended) {
          callbacks.current.onStatus('closed');
          return;
        }
        callbacks.current.onStatus('connecting');
        if (!lostNoticeShown) {
          lostNoticeShown = true;
          term.write('\r\n\x1b[90m[mất kết nối, đang nối lại…]\x1b[0m');
        }
        const delay = Math.min(5000, 500 * 2 ** attempt++);
        retryTimer = setTimeout(connect, delay);
      };
    };
    connect();

    // Mở máy lại / có mạng lại / quay lại tab: nối lại ngay, không chờ hết lượt chờ
    const reconnectNow = () => {
      if (document.visibilityState === 'visible') {
        attempt = 0;
        connect();
      }
    };
    window.addEventListener('online', reconnectNow);
    document.addEventListener('visibilitychange', reconnectNow);

    const onData = term.onData((data) => {
      // Thẻ chọn cách chạy đang chờ: phím 1 / 2 chọn luôn, không gửi vào shell
      const card = splitRef.current;
      if (card?.status === 'ready' && (data === '1' || data === '2')) {
        chooseRef.current(data === '1' ? 1 : 2);
        return;
      }
      send({ type: 'input', data });
    });
    const onResize = term.onResize(({ cols, rows }) => send({ type: 'resize', cols, rows }));
    const observer = new ResizeObserver(fit);
    observer.observe(container);

    // Kéo thả / dán file: chèn đường dẫn vào dòng lệnh như terminal thật.
    // Dùng term.paste để chương trình bật bracketed paste (Claude Code…) nhận ra đây là nội dung dán.
    let noteTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    const insert = async (data: DataTransfer) => {
      clearTimeout(noteTimer);
      setNote('Đang đưa file vào…');
      const { paths, errors } = await droppedPaths(data);
      if (disposed) return;
      if (paths.length) {
        term.paste(paths.join(' ') + ' ');
        term.focus();
      }
      setNote(errors.length ? errors.join(' · ') : null);
      if (errors.length) noteTimer = setTimeout(() => setNote(null), 6000);
    };
    insertRef.current = (data) => void insert(data);
    // Bắt ở pha capture để chặn trước xterm; văn bản thường thì vẫn để xterm tự dán
    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!data || data.files.length === 0 || data.getData('text/plain')) return;
      event.preventDefault();
      event.stopPropagation();
      void insert(data);
    };
    container.addEventListener('paste', onPaste, true);

    return () => {
      disposed = true;
      clearTimeout(noteTimer);
      container.removeEventListener('paste', onPaste, true);
      observer.disconnect();
      onData.dispose();
      onResize.dispose();
      onBell.dispose();
      osc9.dispose();
      osc777.dispose();
      // Gỡ terminal = người dùng đóng tab này: tắt hẳn shell phía server (trừ phiên của Agent)
      disposedConn = true;
      clearTimeout(retryTimer);
      window.removeEventListener('online', reconnectNow);
      document.removeEventListener('visibilitychange', reconnectNow);
      if (ws) {
        ws.onclose = null;
        const socket = ws;
        const killAndClose = () => {
          if (!callbacks.current.keepAlive) socket.send(JSON.stringify({ type: 'kill' }));
          socket.close();
        };
        socket.onmessage = null;
        // Đóng tab khi đang kết nối: chờ mở xong để báo tắt shell, không để shell mồ côi
        if (socket.readyState === WebSocket.CONNECTING) socket.onopen = killAndClose;
        else if (socket.readyState === WebSocket.OPEN) killAndClose();
      }
      term.dispose();
      termRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = theme.colors;
  }, [theme]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    if (term.options.fontSize === props.fontSize && term.options.lineHeight === props.lineHeight) return;
    term.options.fontSize = props.fontSize;
    term.options.lineHeight = props.lineHeight;
    fitRef.current();
  }, [props.fontSize, props.lineHeight]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.cursorStyle = props.cursorStyle ?? 'block';
    term.options.cursorBlink = props.cursorBlink ?? true;
    term.options.scrollback = props.scrollback ?? 5000;
  }, [props.cursorStyle, props.cursorBlink, props.scrollback]);

  useEffect(() => {
    if (props.sendKeys) {
      sendRef.current({ type: 'input', data: props.sendKeys.data });
      termRef.current?.focus();
    }
  }, [props.sendKeys]);

  useEffect(() => {
    if (!slot) return;
    // Lúc ẩn xterm không vẽ: hiện lại thì đo lại và vẽ lại toàn bộ ngay, không để màn hình cũ nán lại
    fitRef.current();
    const frame = requestAnimationFrame(() => {
      const term = termRef.current;
      if (!term) return;
      fitRef.current();
      term.refresh(0, term.rows - 1);
    });
    return () => cancelAnimationFrame(frame);
  }, [slot]);

  useEffect(() => {
    if (focused) termRef.current?.focus();
  }, [focused]);

  return (
    <div
      ref={containerRef}
      className={`terminal-view slot-${slot ?? 'none'}${dragOver ? ' is-drop-target' : ''}`}
      hidden={!slot}
      onMouseDown={props.onFocus}
      onFocusCapture={props.onFocus}
      onDragEnter={(event) => {
        if (!hasDroppable(event.dataTransfer)) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDragOver(true);
      }}
      onDragOver={(event) => {
        if (!hasDroppable(event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragOver(false);
      }}
      onDrop={(event) => {
        dragDepth.current = 0;
        setDragOver(false);
        if (!hasDroppable(event.dataTransfer)) return;
        event.preventDefault();
        props.onFocus();
        insertRef.current(event.dataTransfer);
      }}
    >
      {dragOver && <div className="terminal-drop-hint">Thả để chèn đường dẫn file</div>}
      {note && <div className="terminal-note">{note}</div>}
      {split && <SplitCard card={split} onChoose={chooseSplit} onOpenParallel={props.onOpenParallel} />}
    </div>
  );
}
