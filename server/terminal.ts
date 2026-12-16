import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readlink, stat } from 'node:fs/promises';
import type { IncomingMessage, Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import serializeAddon from '@xterm/addon-serialize';
import headless from '@xterm/headless';
import pty from 'node-pty';
import { createActivityTracker } from './activity.ts';
import { countChanged, type Snapshot, snapshotChanges } from './agentFiles.ts';
import {
  type AgentState,
  archiveTurn,
  type HookEvent,
  isTaskNotification,
  MAX_HISTORY,
  reduceAgent,
  type TurnRecord,
} from './agentState.ts';
import { WebSocketServer, type WebSocket } from 'ws';
import { isTrustedUpgrade } from './security.ts';

/** Thư mục chứa lệnh wt-plan / wt-step, thêm vào PATH của shell */
const BIN_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin');

export const TERMINAL_WS_PATH = '/ws/terminal';

const execFileAsync = promisify(execFile);

/** Các phiên đang chạy (kể cả phiên không có trang nào đang xem), theo id. */
const sessions = new Map<string, Session>();

export async function isDirectory(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

/** Thư mục hiện tại của shell trong phiên (nơi người dùng đã `cd` tới). */
export async function getSessionCwd(sessionId: string): Promise<string | null> {
  const term = sessions.get(sessionId)?.term;
  if (!term) return null;
  try {
    if (process.platform === 'linux') return await readlink(`/proc/${term.pid}/cwd`);
    const { stdout } = await execFileAsync('lsof', ['-a', '-p', String(term.pid), '-d', 'cwd', '-Fn']);
    const line = stdout.split('\n').find((l) => l.startsWith('n'));
    return line ? line.slice(1) : null;
  } catch {
    return null;
  }
}

/**
 * Nhận một sự kiện hook của Claude Code chạy trong phiên có token này.
 * Trả về false nếu không có phiên nào khớp token (hook giả hoặc phiên đã đóng).
 */
/** Trạng thái agent của phiên có token này; mark = ghi thêm vào trạng thái (không gửi lên trang) */
export function agentStateFor(token: string, mark?: Partial<AgentState>): AgentState | null {
  for (const s of sessions.values()) {
    if (s.agentToken !== token) continue;
    if (mark && s.agent) s.agent = { ...s.agent, ...mark };
    return s.agent;
  }
  return null;
}

/** Trạng thái agent của một phiên terminal theo id phiên (undefined = không có phiên này) */
export function agentStateOf(sessionId: string): AgentState | null | undefined {
  const s = sessions.get(sessionId);
  return s ? s.agent : undefined;
}

/** Phiên Claude Code đang chạy (chưa xong lượt) trong các tab terminal: id phiên Claude → trạng thái */
export function runningClaudeSessions(): Map<string, AgentState['status']> {
  const out = new Map<string, AgentState['status']>();
  for (const s of sessions.values()) {
    const a = s.agent;
    if (a?.claudeSession && a.status !== 'done' && a.status !== 'interrupted') out.set(a.claudeSession, a.status);
  }
  return out;
}

export function applyAgentEvent(token: string, event: HookEvent): boolean {
  if (!token) return false;
  let session: Session | undefined;
  for (const s of sessions.values()) if (s.agentToken === token) session = s;
  if (!session) return false;
  const transcript = (event as { transcript_path?: unknown }).transcript_path;
  if (typeof transcript === 'string' && transcript) session.transcriptPath = transcript;
  updateAgent(session, event);
  trackFiles(session, event);
  return true;
}

/** Gửi trạng thái agent và lịch sử tiến trình của tab lên trang */
function sendAgent(session: Session): void {
  sendTo(session.ws, { type: 'agent', state: session.agent, history: session.history });
}

/** Xoá lịch sử tiến trình của một tab (nút "Xoá" trong panel Agent) */
export function clearAgentHistory(sessionId: string): boolean {
  const session = sessions.get(sessionId);
  if (!session) return false;
  session.history = [];
  if (session.agent) session.agent = { ...session.agent, history: [] };
  sendAgent(session);
  return true;
}

/** Áp sự kiện (của hook, hoặc web-tool tự sinh) vào agent của phiên và gửi lên trang nếu có đổi */
function updateAgent(session: Session, event: HookEvent): void {
  const prev = session.agent;
  let next = reduceAgent(prev, event);
  if (next === prev) return;
  // Lịch sử thuộc về tab, không mất khi thoát claude rồi chạy lại
  if (!next && prev) session.history = archiveTurn(prev, Date.now());
  else if (next && !prev && session.history.length > 0) {
    next = { ...next, history: [...session.history, ...(next.history ?? [])].slice(-MAX_HISTORY) };
  }
  if (next) session.history = next.history ?? [];
  session.agent = next;
  if (next) {
    session.interruptArmed = next.status !== 'done' && next.status !== 'interrupted';
    if (!next.termTitle && session.termTitle) {
      session.agent = reduceAgent(next, { hook_event_name: 'WebToolTitle', title: session.termTitle });
    }
  }
  sendAgent(session);
  watchBackground(session);
  for (const listener of agentListeners) listener(session.id, session.agent, event);
}

// ---- Cho bộ quản lý Agent song song nghe trạng thái claude trong từng phiên ----

type AgentListener = (sessionId: string, state: AgentState | null, event: HookEvent) => void;
const agentListeners = new Set<AgentListener>();
export function onAgentChange(listener: AgentListener): void {
  agentListeners.add(listener);
}

/** Id phiên terminal có token này (hook báo về), null = không có */
export function sessionIdForToken(token: string): string | null {
  if (!token) return null;
  for (const s of sessions.values()) if (s.agentToken === token) return s.id;
  return null;
}

/**
 * Gửi thông điệp cho giao diện đang nối vào phiên; `key` có giá trị thì giữ lại để gửi lại khi tab
 * kết nối lại (msg null = bỏ). Trả về false nếu không có phiên.
 */
export function sendToSession(id: string, msg: object | null, key?: string): boolean {
  const session = sessions.get(id);
  if (!session) return false;
  if (key) {
    session.sticky ??= new Map();
    if (msg) session.sticky.set(key, msg);
    else session.sticky.delete(key);
  }
  if (msg) sendTo(session.ws, msg);
  return true;
}

/** File transcript của phiên claude gần nhất trong phiên terminal */
export const sessionTranscript = (id: string): string | null => sessions.get(id)?.transcriptPath ?? null;

// ---- Số file đổi trong git của lượt hiện tại ----

function trackFiles(session: Session, event: HookEvent): void {
  const name = event.hook_event_name;
  const cwd = event.cwd;
  if (name === 'UserPromptSubmit' && !isTaskNotification(event) && cwd) {
    session.filesCwd = cwd;
    session.filesBaseline = snapshotChanges(cwd);
    return;
  }
  if (!session.filesBaseline || !['PostToolUse', 'PostToolUseFailure', 'Stop'].includes(name ?? '')) return;
  // Gộp các lần đếm sát nhau: git status trên repo lớn không rẻ
  clearTimeout(session.filesTimer);
  session.filesTimer = setTimeout(() => void recountFiles(session), name === 'Stop' ? 50 : 600);
}

async function recountFiles(session: Session): Promise<void> {
  const baseline = session.filesBaseline;
  if (!baseline || !session.filesCwd) return;
  const before: Snapshot = await baseline;
  const count = countChanged(before, await snapshotChanges(session.filesCwd));
  // Lượt mới đã bắt đầu trong lúc đang đếm
  if (session.filesBaseline !== baseline || !session.agent || !sessions.has(session.id)) return;
  if (count === null || count === session.agent.gitFilesChanged) return;
  session.agent = { ...session.agent, gitFilesChanged: count };
  sendAgent(session);
}

// ---- Đọc màn hình: bị ngắt (Esc), shell chạy nền ----

const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;
/** Claude Code in dòng này khi bị ngắt giữa lượt (Esc, Ctrl+C) */
const INTERRUPTED = /interrupted\s*(?:by\s*user|·\s*What\s*should)/i;

/** Chỉ tin chữ "Interrupted" khi người dùng vừa bấm Esc / Ctrl+C (Claude Code vẽ lại cả hội thoại khi đổi cỡ) */
const INTERRUPT_WINDOW_MS = 5000;

function watchInterrupt(session: Session, data: string): void {
  if (!session.interruptArmed || Date.now() - session.interruptKeyAt > INTERRUPT_WINDOW_MS) return;
  session.outputTail = (session.outputTail + data.replace(ANSI, ' ')).slice(-400);
  if (!INTERRUPTED.test(session.outputTail)) return;
  session.outputTail = '';
  session.interruptArmed = false;
  updateAgent(session, { hook_event_name: 'WebToolInterrupt' });
}

/** Chân màn hình của Claude Code: "1 shell still running", "2 background tasks"… */
const BACKGROUND_COUNT =
  /(\d+)\s+(?:background\s+(?:tasks?|shells?|bash(?:es)?|jobs?)|(?:shells?|bash(?:es)?|tasks?|jobs?)\s+(?:still\s+)?running)/i;
/** Chưa từng thấy dòng đếm shell nền sau chừng này thì coi như đã xong, không để kẹt "chờ tác vụ nền" */
const BACKGROUND_GIVE_UP_MS = 20_000;

function backgroundOnScreen(session: Session): number | null {
  const buffer = session.screen.buffer.active;
  const bottom = buffer.baseY + session.screen.rows;
  for (let y = bottom - 1; y >= Math.max(0, bottom - 6); y--) {
    const text = buffer.getLine(y)?.translateToString(true) ?? '';
    const m = BACKGROUND_COUNT.exec(text);
    if (m) return Number(m[1]);
  }
  return null;
}

/** Có shell chạy nền thì đọc chân màn hình định kỳ để biết khi nào chúng xong */
function watchBackground(session: Session): void {
  const waiting = (session.agent?.backgroundShells?.length ?? 0) > 0;
  if (!waiting) {
    clearInterval(session.backgroundTimer);
    session.backgroundTimer = undefined;
    session.backgroundSince = 0;
    return;
  }
  if (session.agent?.status === 'background' && !session.backgroundSince) session.backgroundSince = Date.now();
  if (session.backgroundTimer) return;
  session.backgroundTimer = setInterval(() => {
    if (!sessions.has(session.id) || !session.agent) return watchBackground(session);
    const count = backgroundOnScreen(session);
    const stale =
      count === null &&
      session.agent.backgroundSeen == null &&
      session.backgroundSince > 0 &&
      Date.now() - session.backgroundSince > BACKGROUND_GIVE_UP_MS;
    updateAgent(session, { hook_event_name: 'WebToolBackground', count, force: stale });
  }, 1500);
}

// ---- Bàn phím ----

/**
 * Claude Code coi một cụm ký tự đến cùng lúc là nội dung dán, nên Enter đi liền sau chữ (gõ nhanh,
 * hoặc pty gộp hai lần gửi) chỉ thành xuống dòng. Tách Enter ở cuối ra và gửi sau chữ một nhịp.
 * Nội dung dán thật (bracketed paste) thì giữ nguyên.
 */
const ENTER_GAP_MS = 40;

function enqueueInput(session: Session, data: string): void {
  if (data === '\x1b' || data === '\x1b\x1b' || data.includes('\x03')) {
    session.interruptKeyAt = Date.now();
    session.outputTail = '';
  }
  const pasted = data.includes('\x1b[200~');
  if (!pasted && data.length > 1 && data.endsWith('\r') && !data.startsWith('\x1b')) {
    session.inputQueue.push(data.slice(0, -1), '\r');
  } else {
    session.inputQueue.push(data);
  }
  if (!session.inputTimer) pumpInput(session);
}

function pumpInput(session: Session): void {
  session.inputTimer = undefined;
  while (session.inputQueue.length > 0) {
    const data = session.inputQueue[0];
    if (data === '\r') {
      const wait = session.lastTextAt + ENTER_GAP_MS - Date.now();
      if (wait > 0) {
        session.inputTimer = setTimeout(() => pumpInput(session), wait);
        return;
      }
    }
    session.inputQueue.shift();
    if (!sessions.has(session.id)) continue;
    session.term.write(data);
    if (data !== '\r') session.lastTextAt = Date.now();
  }
}

function clampSize(value: string | null, fallback: number, max: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
}

// Biến chỉ dùng để chạy server, không truyền vào shell: HOST làm zsh hiện sai tên máy trên prompt,
// NODE_ENV=production làm `npm install` trong terminal bỏ qua devDependencies.
const SERVER_ONLY_ENV = ['HOST', 'PORT', 'NODE_ENV'];

/** Địa chỉ hook của Claude Code gửi sự kiện về (xem server/agent.ts) */
export const AGENT_HOOK_PATH = '/agent-hook';

function shellEnv(sessionId: string, agentToken: string): Record<string, string> {
  const port = Number(process.env.PORT) || 3001;
  const env: Record<string, string> = {
    TERM_PROGRAM: 'web-tool',
    // Hook của Claude Code dùng các biến này để báo về đúng tab; ngoài web-tool không có nên hook không làm gì
    WEB_TOOL_SESSION: sessionId,
    WEB_TOOL_AGENT_TOKEN: agentToken,
    WEB_TOOL_AGENT_URL: `http://127.0.0.1:${port}${AGENT_HOOK_PATH}`,
  };
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !SERVER_ONLY_ENV.includes(key) && !(key in env)) env[key] = value;
  }
  // Lệnh wt-plan / wt-step để agent khai báo các bước (xem agentState.ts)
  env.PATH = [env.PATH, BIN_DIR].filter(Boolean).join(path.delimiter);
  return env;
}

/** Shell người dùng chọn trong Cài đặt › Terminal; rỗng = shell đăng nhập của máy */
let preferredShell = '';
export function setPreferredShell(shell: string): void {
  preferredShell = shell;
}

function defaultShell(): { file: string; args: string[] } {
  if (process.platform === 'win32') return { file: 'powershell.exe', args: [] };
  // Login shell để PATH và cấu hình giống Terminal.app
  return { file: preferredShell || process.env.SHELL || '/bin/zsh', args: ['-l'] };
}

/** Gửi một tin tới mọi trang đang mở (vd. mức sử dụng gói vừa cập nhật) */
export function broadcast(msg: object): void {
  for (const s of sessions.values()) sendTo(s.ws, msg);
}

/** Token có thuộc một phiên terminal đang mở không */
export function hasAgentToken(token: string): boolean {
  if (!token) return false;
  for (const s of sessions.values()) if (s.agentToken === token) return true;
  return false;
}

type ClientMessage =
  | { type: 'input'; data: string }
  | { type: 'resize'; cols: number; rows: number }
  | { type: 'kill' };

// Shell sống độc lập với kết nối WebSocket: khoá máy, mất mạng hay tải lại trang chỉ làm rớt
// kết nối, shell vẫn chạy tiếp và trang nối lại đúng phiên (?session=<id>). Mỗi phiên giữ một
// terminal ảo (xterm headless) nhận cùng output, để lúc nối lại gửi đúng màn hình + lịch sử cuộn.
// Shell chỉ bị tắt khi người dùng đóng tab (tin nhắn `kill`), shell tự thoát, hoặc không ai
// nối lại trong DETACHED_TTL_MS.

const DETACHED_TTL_MS = (Number(process.env.WEB_TOOL_DETACHED_TTL_HOURS) || 24) * 3_600_000;
const SCROLLBACK = 5000;

interface Session {
  id: string;
  term: pty.IPty;
  screen: InstanceType<typeof headless.Terminal>;
  serializer: InstanceType<typeof serializeAddon.SerializeAddon>;
  activity: ReturnType<typeof createActivityTracker>;
  /** Bí mật riêng của phiên, hook phải gửi kèm để báo trạng thái agent */
  agentToken: string;
  /** Agent (Claude Code) đang chạy trong phiên, dựng từ sự kiện hook; null = không có */
  agent: AgentState | null;
  /** Kết nối đang gắn với phiên; null = không có trang nào đang xem */
  ws: WebSocket | null;
  /** Hẹn giờ tắt shell khi không ai nối lại */
  expiry: ReturnType<typeof setTimeout> | null;
  /** Tiêu đề terminal gần nhất (Claude Code đặt tên việc vào đây) */
  termTitle: string;
  /** Agent đang chạy: dò chữ "Interrupted" trong output */
  interruptArmed: boolean;
  outputTail: string;
  backgroundTimer?: ReturnType<typeof setInterval>;
  backgroundSince: number;
  filesBaseline?: Promise<Snapshot>;
  filesCwd?: string;
  filesTimer?: ReturnType<typeof setTimeout>;
  inputQueue: string[];
  inputTimer?: ReturnType<typeof setTimeout>;
  lastTextAt: number;
  interruptKeyAt: number;
  /** Lịch sử tiến trình của tab, gồm cả các phiên claude đã thoát */
  history: TurnRecord[];
  /** transcript_path hook gửi kèm: đếm token, đọc câu trả lời cuối của claude */
  transcriptPath?: string;
  /** Thông điệp gửi lại khi tab kết nối lại (thẻ chọn cách chạy…), theo khoá */
  sticky?: Map<string, object>;
}

const sendTo = (ws: WebSocket | null, msg: object) => {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
};

function createSession(cwd: string, cols: number, rows: number): Session {
  const { file, args } = defaultShell();
  const id = randomUUID();
  const agentToken = randomUUID();
  const term = pty.spawn(file, args, { name: 'xterm-256color', cols, rows, cwd, env: shellEnv(id, agentToken) });
  const screen = new headless.Terminal({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true });
  const serializer = new serializeAddon.SerializeAddon();
  screen.loadAddon(serializer as unknown as Parameters<typeof screen.loadAddon>[0]);

  const session: Session = {
    id,
    term,
    screen,
    serializer,
    activity: createActivityTracker((state) => sendTo(session.ws, { type: 'activity', state })),
    agentToken,
    agent: null,
    ws: null,
    expiry: null,
    termTitle: '',
    interruptArmed: false,
    outputTail: '',
    backgroundSince: 0,
    inputQueue: [],
    lastTextAt: 0,
    interruptKeyAt: 0,
    history: [],
  };
  sessions.set(session.id, session);

  screen.onTitleChange((title) => {
    session.termTitle = title;
    if (session.agent) updateAgent(session, { hook_event_name: 'WebToolTitle', title });
  });

  term.onData((data) => {
    session.activity.output();
    screen.write(data);
    sendTo(session.ws, { type: 'output', data });
    watchInterrupt(session, data);
  });

  term.onExit(({ exitCode }) => {
    disposeSession(session);
    sendTo(session.ws, { type: 'exit', code: exitCode });
    session.ws?.close();
  });

  return session;
}

function disposeSession(session: Session): void {
  if (!sessions.has(session.id)) return;
  sessions.delete(session.id);
  if (session.expiry) clearTimeout(session.expiry);
  clearInterval(session.backgroundTimer);
  clearTimeout(session.filesTimer);
  clearTimeout(session.inputTimer);
  session.activity.stop();
  session.screen.dispose();
}

function killSession(session: Session): void {
  disposeSession(session);
  try {
    session.term.kill();
  } catch {
    // Đã thoát
  }
}

function resizeSession(session: Session, cols: number, rows: number): void {
  // Không đổi thì bỏ qua: resize làm shell (zsh) vẽ lại prompt, lặp dòng khi nối lại
  if (session.term.cols === cols && session.term.rows === rows) return;
  try {
    session.term.resize(cols, rows);
    session.screen.resize(cols, rows);
  } catch {
    // pty vừa thoát giữa chừng
  }
}

/** Gắn một kết nối vào phiên; kết nối cũ (vd. tab trình duyệt khác) bị thay thế */
function attach(session: Session, ws: WebSocket, resumed: boolean): void {
  if (session.expiry) {
    clearTimeout(session.expiry);
    session.expiry = null;
  }
  const previous = session.ws;
  session.ws = ws;
  if (previous && previous !== ws) {
    sendTo(previous, { type: 'error', message: 'Phiên này đã được mở ở nơi khác.' });
    previous.close(4001, 'taken-over');
  }

  sendTo(ws, { type: 'ready', id: session.id, resumed });
  if (resumed) {
    // Chờ terminal ảo xử lý hết output đang dở rồi mới chụp màn hình
    session.screen.write('', () => {
      if (session.ws !== ws) return;
      sendTo(ws, { type: 'replay', data: session.serializer.serialize({ scrollback: SCROLLBACK }) });
      if (session.activity.isBusy()) sendTo(ws, { type: 'activity', state: 'busy' });
      if (session.agent || session.history.length > 0) sendAgent(session);
      for (const msg of session.sticky?.values() ?? []) sendTo(ws, msg);
    });
  } else {
    for (const msg of session.sticky?.values() ?? []) sendTo(ws, msg);
  }

  ws.on('message', (raw) => {
    if (session.ws !== ws || !sessions.has(session.id)) return;
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (msg.type === 'input' && typeof msg.data === 'string') {
      session.activity.input();
      enqueueInput(session, msg.data);
    } else if (msg.type === 'resize') {
      resizeSession(session, clampSize(String(msg.cols), 80, 500), clampSize(String(msg.rows), 24, 300));
    } else if (msg.type === 'kill') {
      killSession(session);
    }
  });

  ws.on('close', () => {
    if (session.ws !== ws) return;
    session.ws = null;
    if (sessions.has(session.id)) session.expiry = setTimeout(() => killSession(session), DETACHED_TTL_MS);
  });
}

async function handleConnection(ws: WebSocket, req: IncomingMessage): Promise<void> {
  const params = new URL(req.url ?? '', 'http://localhost').searchParams;
  const cols = clampSize(params.get('cols'), 80, 500);
  const rows = clampSize(params.get('rows'), 24, 300);

  // Nối lại phiên cũ nếu còn
  const existing = sessions.get(params.get('session') ?? '');
  if (existing) {
    resizeSession(existing, cols, rows);
    attach(existing, ws, true);
    return;
  }

  // Tin nhắn có thể tới trong lúc đang kiểm tra thư mục, giữ lại để không mất phím gõ
  const pending: unknown[] = [];
  const queue = (raw: unknown) => pending.push(raw);
  ws.on('message', queue);

  const defaultCwd = process.env.WEB_TOOL_CWD || os.homedir();
  const requestedCwd = params.get('cwd');
  const cwdOk = requestedCwd ? await isDirectory(requestedCwd) : false;
  if (ws.readyState !== ws.OPEN) return;

  let session: Session;
  try {
    session = createSession(cwdOk ? requestedCwd! : defaultCwd, cols, rows);
  } catch (err) {
    sendTo(ws, { type: 'error', message: `Không khởi động được shell: ${String(err)}` });
    ws.close();
    return;
  }

  if (params.get('session')) {
    sendTo(ws, { type: 'error', message: 'Shell cũ không còn chạy (server đã khởi động lại hoặc shell đã bị tắt), đã mở shell mới.' });
  }
  if (requestedCwd && !cwdOk) {
    sendTo(ws, { type: 'error', message: `Không tìm thấy thư mục ${requestedCwd}, mở ở thư mục mặc định.` });
  }
  ws.off('message', queue);
  attach(session, ws, false);
  for (const raw of pending) ws.emit('message', raw);
}

// ---- Phiên do server tự mở (Agent chạy song song, xem server/parallel/) ----

export interface DetachedOptions {
  cwd: string;
  /** Dòng ghi đầu màn hình (model, task, worktree, nhánh), không phải output của shell */
  banner?: string;
  /** Lệnh gõ vào shell ngay khi mở, vd. `claude --model sonnet '/task URL-002'` */
  command?: string;
  cols?: number;
  rows?: number;
}

/** Mở một phiên shell không gắn trang nào; trang nối vào sau bằng ?session=<id>. Trả về id phiên. */
export function spawnDetachedSession(opts: DetachedOptions): string {
  const session = createSession(opts.cwd, opts.cols ?? 120, opts.rows ?? 32);
  if (opts.banner) {
    const line = `\x1b[2m${opts.banner}\x1b[0m\r\n\r\n`;
    session.screen.write(line);
  }
  if (opts.command) {
    // Chờ shell đăng nhập in xong prompt rồi mới gõ lệnh
    setTimeout(() => {
      if (sessions.has(session.id)) enqueueInput(session, `${opts.command}\r`);
    }, 400);
  }
  return session.id;
}

export const isSessionAlive = (id: string) => sessions.has(id);

/** Tắt hẳn shell của phiên (Dừng Agent). Không thấy phiên thì thôi. */
export function killSessionById(id: string): void {
  const session = sessions.get(id);
  if (!session) return;
  sendTo(session.ws, { type: 'exit', code: 0 });
  session.ws?.close();
  killSession(session);
}

/** Gõ chữ vào phiên (trả lời câu hỏi của Agent từ panel / bảng tổng quan) */
export function writeToSession(id: string, data: string): boolean {
  const session = sessions.get(id);
  if (!session) return false;
  session.activity.input();
  enqueueInput(session, data);
  return true;
}

/** Trạng thái agent (từ hook) của phiên, null = chưa có claude chạy hoặc phiên đã đóng */
export const sessionAgent = (id: string): AgentState | null => sessions.get(id)?.agent ?? null;

/** Tên tiến trình đang chạy ở tiền cảnh của pty (vd. zsh, claude, npm); null = không có phiên / không đọc được */
export function sessionForeground(id: string): string | null {
  const session = sessions.get(id);
  if (!session) return null;
  try {
    return session.term.process || null;
  } catch {
    return null;
  }
}

/**
 * Phiên terminal đang chạy claude trong repo (gồm thư mục con và worktree `<repo>.worktrees/*`).
 * Nhận ra claude qua tiến trình tiền cảnh; "node" thì tính khi phiên có trạng thái agent.
 */
export async function claudeSessionsIn(root: string): Promise<string[]> {
  const out: string[] = [];
  for (const s of sessions.values()) {
    const fg = path.basename(sessionForeground(s.id) ?? '');
    if (!/claude/i.test(fg) && !(s.agent && /node/i.test(fg))) continue;
    const cwd = await getSessionCwd(s.id);
    if (cwd && (cwd === root || cwd.startsWith(`${root}/`) || cwd.startsWith(`${root}.worktrees/`))) out.push(s.id);
  }
  return out;
}

/** Các dòng cuối có chữ trên màn hình của phiên, bỏ khung trang trí của Claude Code */
export function sessionTail(id: string, count: number): string[] {
  const session = sessions.get(id);
  if (!session) return [];
  const buffer = session.screen.buffer.active;
  const bottom = buffer.baseY + session.screen.rows;
  const out: string[] = [];
  for (let y = bottom - 1; y >= 0 && out.length < count; y--) {
    const text = (buffer.getLine(y)?.translateToString(true) ?? '').trimEnd();
    if (!text.trim() || /^[\s─━│╭╮╰╯┌┐└┘═\-]+$/.test(text)) continue;
    out.push(text);
  }
  return out.reverse();
}

export function attachTerminal(server: Server): void {
  const wss = new WebSocketServer({ noServer: true });
  wss.on('connection', handleConnection);

  server.on('upgrade', (req, socket, head) => {
    const { pathname } = new URL(req.url ?? '', 'http://localhost');
    if (pathname !== TERMINAL_WS_PATH) {
      socket.destroy();
      return;
    }
    void isTrustedUpgrade(req).then((ok) => {
      if (!ok) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
  });
}
