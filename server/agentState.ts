// Trạng thái agent (Claude Code) trong một phiên terminal, dựng lại từ các sự kiện hook mà
// Claude Code gửi về (xem server/agent.ts). Thuần dữ liệu, không đụng tới I/O.

/**
 * interrupted = người dùng bấm Esc / Dừng giữa lượt (Claude Code không gửi Stop khi bị ngắt);
 * background = agent chính đã dừng nhưng còn shell chạy nền (Bash run_in_background)
 */
export type AgentStatus = 'thinking' | 'tool' | 'waiting' | 'background' | 'interrupted' | 'done';

export interface AgentTool {
  name: string;
  /** Tóm tắt việc tool đang làm: file đang sửa, lệnh đang chạy… */
  summary: string;
  /** Lệnh thật của Bash (rút gọn), để giao diện đoán loại bước: build, test, commit, push… */
  command?: string;
}

export interface AgentTodo {
  id: string;
  content: string;
  /** Câu mô tả lúc đang làm (vd. "Đang chạy test"), nếu agent có ghi */
  activeForm?: string;
  status: 'pending' | 'in_progress' | 'completed';
  /** Việc thật đầu tiên agent làm trong bước này (để chọn icon) và việc gần nhất (để hiện mô tả) */
  firstTool?: AgentTool;
  lastTool?: AgentTool;
  /** Lệnh gần nhất trong bước này chạy lỗi (exit code ≠ 0, test fail…); chạy lại thành công thì hết */
  failed?: boolean;
  /** Tóm tắt lỗi để hiện dưới tên bước */
  failNote?: string;
}

/** Một lần agent chính gọi tool, để dựng dòng thời gian khi agent không lập danh sách bước */
export interface AgentAction {
  id: string;
  name: string;
  summary: string;
  command?: string;
  /** stopped = đang chạy thì người dùng ngắt */
  status: 'running' | 'done' | 'fail' | 'stopped';
  at: number;
}

/** Một bước của lượt đã qua, lưu gọn cho Lịch sử tiến trình */
export interface TurnStep {
  title: string;
  status: 'done' | 'fail' | 'pending' | 'stopped';
  /** Lệnh / kết quả / lỗi của bước, hiện dưới tên bước */
  detail?: string;
  /** Tool / lệnh thật, để giao diện chọn icon khi tên bước không gợi ý gì */
  toolName?: string;
  command?: string;
}

/** Một lượt đã xong hoặc bị dừng */
export interface TurnRecord {
  id: string;
  title: string;
  outcome: 'done' | 'interrupted';
  startedAt: number;
  endedAt: number;
  toolCount: number;
  filesChanged: number;
  /** Số bước / việc bị lỗi */
  failed: number;
  fromTodos: boolean;
  steps: TurnStep[];
}

/** Một lần subagent gọi tool */
export interface SubagentAction {
  id: string;
  name: string;
  summary: string;
  command?: string;
  status: 'running' | 'done' | 'fail';
}

export interface Subagent {
  id: string;
  type: string;
  description?: string;
  startedAt: number;
  currentTool: AgentTool | null;
  toolCount: number;
  /** Các việc gần nhất của subagent (mới nhất ở cuối) */
  actions?: SubagentAction[];
  /** Subagent đã xong lúc nào (chỉ có trong finishedSubagents) */
  endedAt?: number;
}

export interface AgentState {
  /** session_id của Claude Code; chạy `claude` lần mới trong cùng tab thì làm lại từ đầu */
  claudeSession: string;
  status: AgentStatus;
  /** Lượt hiện tại (từ lúc người dùng gửi prompt) bắt đầu lúc nào */
  turnStartedAt: number | null;
  /** Lượt vừa xong lúc nào (status = done) */
  turnEndedAt: number | null;
  currentTool: AgentTool | null;
  /** Nội dung đang hỏi / xin quyền khi status = waiting */
  waitingFor: string | null;
  todos: AgentTodo[];
  subagents: Subagent[];
  /** Số subagent đã xong trong lượt hiện tại */
  subagentsDone: number;
  /** Các subagent đã xong trong lượt hiện tại, để vẫn hiện thẻ "xong" (mới nhất ở cuối) */
  finishedSubagents?: Subagent[];
  /** Số lần gọi tool trong lượt hiện tại (kể cả của subagent) */
  toolCount: number;
  lastEventAt: number;
  /** Các lần gọi tool Agent chưa khớp với subagent nào: để gắn mô tả khi subagent bắt đầu */
  pendingAgents: { type: string; description: string }[];
  /** Sự kiện tool vừa nhận ("PreToolUse:<tool_use_id>"), để bỏ qua bản trùng khi hook được cài hai nơi */
  seenTools: string[];
  /** Các việc agent chính đã làm trong lượt này (mới nhất ở cuối), tối đa MAX_ACTIONS */
  actions: AgentAction[];
  /** Agent chính đã dừng nhưng còn subagent chạy nền: xong thật khi subagent cuối cùng xong */
  stopPending: boolean;
  /** Câu người dùng vừa giao (rút gọn), làm tên việc của lượt này */
  prompt: string | null;
  /** Đã nhắc agent khai kế hoạch giữa lượt (chỉ nhắc một lần mỗi lượt) */
  planNudged?: boolean;
  /** Đã nhắc agent cập nhật danh sách bước khi nó định dừng lượt (chỉ nhắc một lần mỗi lượt) */
  stopNudged?: boolean;
  /** Tên việc agent tự đặt: `wt-plan -t "…"` */
  planTitle?: string | null;
  /** Tên Claude Code đặt cho tiêu đề terminal (OSC 0/2), vd. "Chạy vòng lặp in 1–15" */
  termTitle?: string | null;
  /** tool_use_id của các lệnh Bash đang chạy nền */
  backgroundShells?: string[];
  /** Số shell chạy nền Claude Code đang hiện ở chân màn hình (đọc từ terminal); null = không thấy */
  backgroundSeen?: number | null;
  /** File agent sửa bằng Edit/Write trong lượt này */
  editedFiles?: string[];
  /** Số file đổi trong git kể từ đầu lượt (gồm cả sửa bằng Bash); null = không phải repo git */
  gitFilesChanged?: number | null;
  /** Agent đang hỏi gì: xin quyền, câu hỏi có lựa chọn (AskUserQuestion), hay khác */
  waitingKind?: 'permission' | 'question' | 'other' | null;
  /** Các lựa chọn của câu hỏi (AskUserQuestion có đúng một câu hỏi) */
  waitingOptions?: string[];
  /** Các lượt đã qua, mới nhất ở cuối */
  history?: TurnRecord[];
}

const MAX_ACTIONS = 40;
export const MAX_HISTORY = 15;
const MAX_SUB_ACTIONS = 8;
const MAX_FINISHED_SUBAGENTS = 6;
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
/** Tool lo việc quản lý của agent, không phải việc thật: không đưa vào dòng thời gian */
const BOOKKEEPING_TOOLS = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'ToolSearch']);

/** Một phần JSON mà Claude Code đưa vào stdin của hook; chỉ đọc những trường cần */
export interface HookEvent {
  hook_event_name?: string;
  session_id?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: unknown;
  /** Id của một lần gọi tool, giống nhau giữa PreToolUse và PostToolUse */
  tool_use_id?: string;
  /** Có khi sự kiện đến từ bên trong một subagent */
  agent_id?: string;
  agent_type?: string;
  message?: string;
  notification_type?: string;
  /** Nội dung prompt (UserPromptSubmit) */
  prompt?: string;
  /** Thư mục Claude Code đang chạy */
  cwd?: string;
  /** PostToolUseFailure: lỗi do người dùng ngắt, và nội dung lỗi */
  is_interrupt?: boolean;
  error?: unknown;
  /** Sự kiện do web-tool tự sinh (xem terminal.ts): tiêu đề terminal, số shell nền đọc được trên màn hình */
  title?: string;
  count?: number | null;
  force?: boolean;
  /** Stop: Claude Code đang làm tiếp vì một hook Stop đã chặn trước đó */
  stop_hook_active?: boolean;
  /** Stop (Claude Code mới): câu trả lời cuối của lượt, có trước khi transcript ghi xong */
  last_assistant_message?: string;
}

/**
 * Subagent chạy nền xong thì Claude Code báo lại bằng một "prompt" <task-notification>: đó là agent
 * làm tiếp lượt cũ, không phải người dùng hỏi việc mới.
 */
export const isTaskNotification = (ev: HookEvent) => (ev.prompt ?? '').trimStart().startsWith('<task-notification');

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

const clip = (text: string, max = 80) => {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
};

const baseName = (p: string) => p.split('/').filter(Boolean).pop() ?? p;

/** Câu ngắn mô tả một lần gọi tool, để hiện "đang làm gì" */
export function summarizeTool(name: string, input: Record<string, unknown> = {}): AgentTool {
  const file = str(input.file_path) || str(input.notebook_path) || str(input.path);
  let summary = '';
  switch (name) {
    case 'Read':
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      summary = baseName(file);
      break;
    case 'Bash':
      summary = str(input.description) || str(input.command);
      break;
    case 'Grep':
    case 'Glob':
      summary = str(input.pattern);
      break;
    case 'WebFetch':
      summary = str(input.url);
      break;
    case 'WebSearch':
      summary = str(input.query);
      break;
    case 'Agent':
    case 'Task':
      summary = str(input.description) || str(input.subagent_type);
      break;
    case 'Skill':
      summary = str(input.skill);
      break;
    default:
      summary = str(input.description) || file;
  }
  const command = name === 'Bash' ? clip(str(input.command), 200) : '';
  return command ? { name, summary: clip(summary), command } : { name, summary: clip(summary) };
}

const TODO_STATUSES = new Set(['pending', 'in_progress', 'completed']);

function todosFromTodoWrite(input: Record<string, unknown>): AgentTodo[] | null {
  if (!Array.isArray(input.todos)) return null;
  return input.todos
    .filter((t): t is Record<string, unknown> => Boolean(t) && typeof t === 'object')
    .map((t, i) => ({
      id: str(t.id) || String(i + 1),
      content: str(t.content) || str(t.subject),
      activeForm: str(t.activeForm) || undefined,
      status: (TODO_STATUSES.has(str(t.status)) ? str(t.status) : 'pending') as AgentTodo['status'],
    }));
}

/** Id của task vừa tạo bằng TaskCreate: lấy từ kết quả tool nếu có, không thì đánh số tiếp */
function createdTaskId(response: unknown, todos: AgentTodo[]): string {
  const r = response as Record<string, unknown> | null;
  const task = r && typeof r === 'object' ? (r.task as Record<string, unknown> | undefined) : undefined;
  const id = str(task?.id) || str(r?.id) || str(r?.taskId);
  if (id) return id;
  const text = typeof response === 'string' ? response : '';
  const match = /#(\d+)/.exec(text) ?? /\b(?:task|id)\D{0,3}(\d+)/i.exec(text);
  if (match) return match[1];
  return String(todos.reduce((max, t) => Math.max(max, Number(t.id) || 0), 0) + 1);
}

function applyTodoTool(todos: AgentTodo[], ev: HookEvent, phase: 'pre' | 'post'): AgentTodo[] {
  const input = ev.tool_input ?? {};
  if (ev.tool_name === 'TodoWrite') {
    if (phase !== 'pre') return todos;
    const next = todosFromTodoWrite(input);
    if (!next) return todos;
    // TodoWrite gửi lại cả danh sách: giữ việc đã làm và trạng thái lỗi của các bước cũ (khớp theo tên)
    return next.map((t) => {
      const old = todos.find((o) => o.content === t.content);
      return old ? { ...t, firstTool: old.firstTool, lastTool: old.lastTool, failed: old.failed, failNote: old.failNote } : t;
    });
  }
  if (ev.tool_name === 'TaskCreate' && phase === 'post') {
    const content = str(input.subject) || str(input.content) || str(input.description);
    const todo: AgentTodo = { id: createdTaskId(ev.tool_response, todos), content: clip(content, 120), activeForm: str(input.activeForm) || undefined, status: 'pending' };
    // Cùng id thì thay chứ không thêm (sự kiện trùng)
    return todos.some((t) => t.id === todo.id) ? todos.map((t) => (t.id === todo.id ? todo : t)) : [...todos, todo];
  }
  if (ev.tool_name === 'TaskUpdate' && phase === 'pre') {
    const id = str(input.taskId) || str(input.id);
    const status = str(input.status);
    if (status === 'deleted') return todos.filter((t) => t.id !== id);
    return todos.map((t) =>
      t.id === id
        ? {
            ...t,
            status: TODO_STATUSES.has(status) ? (status as AgentTodo['status']) : t.status,
            content: str(input.subject) || t.content,
            activeForm: str(input.activeForm) || t.activeForm,
          }
        : t,
    );
  }
  return todos;
}

// ---- Kế hoạch khai bằng lệnh của web-tool ----
// claude chạy tương tác ở một số bản không có công cụ todo/task. Terminal của web-tool có sẵn hai lệnh:
//   wt-plan "Bước 1" "Bước 2" …   khai báo toàn bộ các bước (bước 1 thành đang làm)
//   wt-step 2 ["Đang build"]      sang bước 2;   wt-step done   xong hết
// Hook đọc thẳng lệnh trong PreToolUse nên không cần lệnh chạy được; web-tool tự cho phép chạy hai lệnh này.

/** Tách tham số kiểu shell; null nếu có ký tự điều khiển (; | & $ ` …) để không lẫn lệnh khác vào */
function shellWords(command: string): string[] | null {
  const words: string[] = [];
  const re = /\s*(?:"((?:[^"\\$`]|\\.)*)"|'([^']*)'|([^\s"';&|`$<>(){}\\]+))/y;
  let i = 0;
  const text = command.trim();
  while (i < text.length) {
    re.lastIndex = i;
    const m = re.exec(text);
    if (!m) return null;
    words.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : (m[2] ?? m[3]));
    i = re.lastIndex;
    while (text[i] === ' ' || text[i] === '\t') i++;
  }
  return words;
}

export type PlanCommand =
  | { kind: 'plan'; steps: string[]; title?: string }
  | { kind: 'step'; step: number | 'done'; label?: string };

/**
 * Có nên nhắc agent khai kế hoạch ngay sau lần gọi tool này không: agent chính đã bắt tay làm việc thật
 * mà lượt này chưa có danh sách bước, và chưa nhắc lần nào.
 */
export function needsPlanNudge(state: AgentState | null, ev: HookEvent): boolean {
  if (!state || ev.hook_event_name !== 'PostToolUse' || ev.agent_id) return false;
  if (state.todos.length > 0 || state.planNudged || state.status === 'done') return false;
  return !BOOKKEEPING_TOOLS.has(ev.tool_name ?? '') && !planCommand(ev) && ev.tool_name !== 'AskUserQuestion';
}

/**
 * Agent chính định dừng lượt mà danh sách bước còn dở (vd. khai wt-plan rồi quên wt-step): chặn lại một lần
 * để nó cập nhật bước cho khớp việc đã làm. Không nhắc khi bị ngắt, còn subagent/shell nền, hay đã nhắc rồi.
 */
export function needsStopNudge(state: AgentState | null, ev: HookEvent): boolean {
  if (!state || ev.hook_event_name !== 'Stop' || ev.agent_id || ev.stop_hook_active) return false;
  if (state.stopNudged || state.status === 'interrupted' || state.status === 'waiting') return false;
  if (state.subagents.length > 0 || (state.backgroundShells?.length ?? 0) > 0) return false;
  return state.todos.length > 0 && state.todos.some((t) => t.status !== 'completed');
}

/** Lệnh Bash là wt-plan / wt-step hợp lệ thì trả về nội dung, không thì null */
export function planCommand(ev: HookEvent): PlanCommand | null {
  if (ev.tool_name !== 'Bash') return null;
  const command = str(ev.tool_input?.command);
  if (!/^\s*wt-(plan|step)\b/.test(command) || command.includes('\n')) return null;
  const words = shellWords(command);
  if (!words || words.length < 2) return null;
  if (words[0] === 'wt-plan') {
    let rest = words.slice(1);
    let title: string | undefined;
    if ((rest[0] === '-t' || rest[0] === '--title') && rest.length > 1) {
      title = clip(rest[1], 80) || undefined;
      rest = rest.slice(2);
    }
    const steps = rest.map((w) => clip(w, 120)).filter(Boolean).slice(0, 30);
    return steps.length ? { kind: 'plan', steps, title } : null;
  }
  if (words[0] !== 'wt-step') return null;
  if (words[1] === 'done') return { kind: 'step', step: 'done' };
  const n = Number.parseInt(words[1], 10);
  return Number.isFinite(n) && n > 0 ? { kind: 'step', step: n, label: words[2] ? clip(words[2], 120) : undefined } : null;
}

function applyPlanCommand(todos: AgentTodo[], cmd: PlanCommand): AgentTodo[] {
  if (cmd.kind === 'plan') {
    return cmd.steps.map((content, i) => ({ id: `p${i + 1}`, content, status: i === 0 ? 'in_progress' : 'pending' }));
  }
  if (cmd.step === 'done') return todos.map((t) => ({ ...t, status: 'completed' }));
  const n = cmd.step;
  return todos.map((t, i) => {
    if (i < n - 1) return { ...t, status: 'completed' };
    if (i === n - 1) return { ...t, status: 'in_progress', activeForm: cmd.label ?? t.activeForm };
    return t.status === 'in_progress' ? { ...t, status: 'pending' } : t;
  });
}

// ---- Lệnh chạy lỗi ----

const FAIL_PATTERNS: RegExp[] = [
  /\bExit code ([1-9]\d*)\b/,
  // node --test (TAP và spec), mocha, jest, vitest, pytest…
  /(?:^|\n)\s*(?:#|ℹ)\s*fail\s+[1-9]/,
  /\b[1-9]\d*\s+(?:failed|failing|failures?)\b/i,
  /\bTests?:\s+[1-9]\d*\s+failed\b/i,
];

function responseText(response: unknown): string {
  if (typeof response === 'string') return response;
  if (!response || typeof response !== 'object') return '';
  const r = response as Record<string, unknown>;
  return [r.stdout, r.stderr, r.output, r.error, r.content].filter((v) => typeof v === 'string').join('\n');
}

/** Lần gọi tool có lỗi không, kèm tóm tắt lỗi. Chỉ xét lệnh Bash (exit code, kết quả test). */
export function toolFailure(ev: HookEvent): string | null {
  if (ev.hook_event_name === 'PostToolUseFailure') {
    if (ev.is_interrupt) return null;
    const text = typeof ev.error === 'string' ? ev.error : responseText(ev.tool_response);
    return clip(text.split('\n').find((l) => l.trim()) ?? 'Lỗi', 100) || 'Lỗi';
  }
  if (ev.tool_name !== 'Bash') return null;
  const r = ev.tool_response as Record<string, unknown> | null | undefined;
  if (r && typeof r === 'object') {
    if (r.interrupted === true) return null;
    for (const key of ['exitCode', 'exit_code', 'returnCode', 'code']) {
      const code = r[key];
      if (typeof code === 'number' && code !== 0) return `Exit code ${code}`;
    }
  }
  const text = responseText(ev.tool_response);
  for (const re of FAIL_PATTERNS) {
    const m = re.exec(text);
    if (m) return clip(m[0], 100);
  }
  return null;
}

// ---- Tên việc ----

/** Tiêu đề terminal Claude Code đặt ("✳ Chạy vòng lặp in 1–15"): bỏ ký hiệu spinner, bỏ tên mặc định */
export function cleanTermTitle(title: string): string | null {
  const raw = title.trim();
  // Tiêu đề do shell đặt (user@host: ~/dir, đường dẫn) không phải tên việc
  if (/^[\w.-]+@[\w.-]+[: ]/.test(raw) || /^[~/]/.test(raw)) return null;
  const text = raw.replace(/^[^\p{L}\p{N}]+/u, '').trim();
  if (!text || /^claude(?: code)?$/i.test(text)) return null;
  return clip(text, 80);
}

/** Tên của lượt: tên agent tự đặt cho kế hoạch, tên Claude Code đặt cho terminal, rồi mới tới câu prompt */
export const turnTitle = (state: AgentState) => state.planTitle || state.termTitle || state.prompt || 'Claude Code';

// ---- Lịch sử ----

function turnSteps(state: AgentState): { fromTodos: boolean; steps: TurnStep[] } {
  const stopped = state.status === 'interrupted';
  if (state.todos.length > 0) {
    return {
      fromTodos: true,
      steps: state.todos.map((t) => {
        const status: TurnStep['status'] = t.failed
          ? 'fail'
          : t.status === 'completed'
            ? 'done'
            : t.status === 'in_progress' && stopped
              ? 'stopped'
              : 'pending';
        const did = t.lastTool ? (t.lastTool.command ?? [t.lastTool.name, t.lastTool.summary].filter(Boolean).join(' ')) : '';
        const detail =
          status === 'fail'
            ? `Lỗi: ${t.failNote ?? 'lệnh chạy lỗi'}`
            : status === 'stopped'
              ? 'Bị bỏ dở'
              : status === 'pending'
                ? 'Chưa chạy'
                : did || 'Xong';
        return { title: t.content, status, detail, toolName: t.firstTool?.name, command: t.firstTool?.command };
      }),
    };
  }
  return {
    fromTodos: false,
    steps: state.actions.slice(-12).map((a) => ({
      title: a.summary,
      status: a.status === 'fail' ? 'fail' : a.status === 'stopped' ? 'stopped' : 'done',
      detail: a.status === 'stopped' ? 'Bị bỏ dở' : (a.command ?? ''),
      toolName: a.name,
      command: a.command,
    })),
  };
}

const filesChanged = (state: AgentState) => state.gitFilesChanged ?? state.editedFiles?.length ?? 0;

/** Cất lượt vừa qua vào lịch sử (bỏ qua lượt không làm gì) */
export function archiveTurn(state: AgentState, now: number): TurnRecord[] {
  const history = state.history ?? [];
  if (state.turnStartedAt == null || (state.todos.length === 0 && state.actions.length === 0)) return history;
  const { fromTodos, steps } = turnSteps(state);
  const record: TurnRecord = {
    id: `t${state.turnStartedAt}`,
    title: turnTitle(state),
    outcome: state.status === 'interrupted' ? 'interrupted' : 'done',
    startedAt: state.turnStartedAt,
    endedAt: state.turnEndedAt ?? now,
    toolCount: state.toolCount,
    filesChanged: filesChanged(state),
    failed: steps.filter((s) => s.status === 'fail').length,
    fromTodos,
    steps,
  };
  return [...history.filter((h) => h.id !== record.id), record].slice(-MAX_HISTORY);
}

function fresh(claudeSession: string, now: number): AgentState {
  return {
    claudeSession,
    status: 'thinking',
    turnStartedAt: now,
    turnEndedAt: null,
    currentTool: null,
    waitingFor: null,
    todos: [],
    subagents: [],
    subagentsDone: 0,
    finishedSubagents: [],
    toolCount: 0,
    lastEventAt: now,
    pendingAgents: [],
    seenTools: [],
    actions: [],
    stopPending: false,
    prompt: null,
    planTitle: null,
    termTitle: null,
    backgroundShells: [],
    backgroundSeen: null,
    editedFiles: [],
    gitFilesChanged: null,
    waitingKind: null,
    waitingOptions: [],
    history: [],
  };
}

/** Agent chính đã xong việc của mình: xong hẳn, hay còn chờ shell chạy nền */
function finishTurn(state: AgentState, now: number): AgentState {
  const base = {
    ...state,
    stopPending: false,
    currentTool: null,
    waitingFor: null,
    waitingKind: null,
    waitingOptions: [],
    actions: state.actions.map((a) => (a.status === 'running' ? { ...a, status: 'done' as const } : a)),
    // Agent quên báo "wt-step done": bước cuối đang làm mà các bước trước đã xong thì tính là xong
    todos:
      state.todos.length > 0 &&
      state.todos.at(-1)!.status === 'in_progress' &&
      state.todos.slice(0, -1).every((t) => t.status === 'completed')
        ? state.todos.map((t) => ({ ...t, status: 'completed' as const }))
        : state.todos,
  };
  if ((state.backgroundShells?.length ?? 0) > 0) {
    // Còn shell chạy nền: chưa xong, đồng hồ vẫn chạy
    return { ...base, status: 'background', turnEndedAt: null };
  }
  return { ...base, status: 'done', turnEndedAt: now };
}

const isRunning = (s: AgentState) => s.status !== 'done' && s.status !== 'interrupted';

/** Người dùng ngắt agent: lượt dừng ở đây, việc đang chạy thành "đã dừng" */
function interrupt(state: AgentState, now: number): AgentState {
  if (!isRunning(state)) return state;
  return {
    ...state,
    status: 'interrupted',
    turnEndedAt: now,
    currentTool: null,
    waitingFor: null,
    waitingKind: null,
    waitingOptions: [],
    stopPending: false,
    actions: state.actions.map((a) => (a.status === 'running' ? { ...a, status: 'stopped' } : a)),
  };
}

/** Câu hỏi của AskUserQuestion: lấy các lựa chọn khi chỉ có một câu hỏi */
function questionOptions(input: Record<string, unknown> = {}): { text: string; options: string[] } {
  const questions = Array.isArray(input.questions) ? (input.questions as Record<string, unknown>[]) : [];
  const first = questions[0];
  if (!first || typeof first !== 'object') return { text: 'Agent đang hỏi bạn', options: [] };
  const options =
    questions.length === 1 && Array.isArray(first.options)
      ? (first.options as unknown[])
          .map((o) => (o && typeof o === 'object' ? str((o as Record<string, unknown>).label) : str(o)))
          .filter(Boolean)
          .slice(0, 6)
      : [];
  return { text: clip(str(first.question) || 'Agent đang hỏi bạn', 160), options };
}

/**
 * Áp một sự kiện hook vào trạng thái hiện tại. Trả về trạng thái mới;
 * null = phiên Claude Code đã kết thúc, không còn gì để hiện.
 */
export function reduceAgent(prev: AgentState | null, ev: HookEvent, now = Date.now()): AgentState | null {
  const event = ev.hook_event_name ?? '';
  const sessionId = ev.session_id ?? prev?.claudeSession ?? '';
  if (event === 'SessionEnd') return prev && prev.claudeSession !== sessionId ? prev : null;

  // Sự kiện web-tool tự sinh từ màn hình terminal: chỉ áp vào agent đang có
  if (event === 'WebToolInterrupt') return prev ? interrupt(prev, now) : prev;
  if (event === 'WebToolTitle') {
    if (!prev) return prev;
    const termTitle = cleanTermTitle(ev.title ?? '');
    return termTitle && termTitle !== prev.termTitle ? { ...prev, termTitle } : prev;
  }
  if (event === 'WebToolBackground') {
    if (!prev) return prev;
    const seen = ev.count ?? null;
    if (seen === prev.backgroundSeen && !ev.force) return prev;
    let state: AgentState = { ...prev, backgroundSeen: seen };
    // Chân màn hình không còn shell nào chạy nền: các shell nền đã xong
    // (force: chưa từng thấy dòng đếm shell nền trên màn hình sau một lúc chờ, coi như đã xong để không kẹt mãi)
    if (!seen && (prev.backgroundSeen != null || ev.force) && (prev.backgroundShells?.length ?? 0) > 0) {
      state = { ...state, backgroundShells: [] };
      if (state.status === 'background') state = { ...state, status: 'done', turnEndedAt: now };
    }
    return state;
  }

  // Phiên Claude mới trong cùng tab: bỏ trạng thái của phiên cũ (giữ lịch sử và tên terminal)
  let state: AgentState =
    prev && prev.claudeSession === sessionId
      ? { ...prev, lastEventAt: now }
      : { ...fresh(sessionId, now), history: prev ? archiveTurn(prev, now) : [], termTitle: prev?.termTitle ?? null };
  const pending = [...state.pendingAgents];
  state.pendingAgents = pending;

  // Hook cài ở hai nơi (vd. settings của người dùng và của dự án) thì mỗi sự kiện đến hai lần
  if ((event === 'PreToolUse' || event === 'PostToolUse' || event === 'PostToolUseFailure') && ev.tool_use_id) {
    const key = `${event}:${ev.tool_use_id}`;
    if (state.seenTools.includes(key)) return prev;
    state.seenTools = [...state.seenTools.slice(-199), key];
  }

  // Sự kiện tool từ bên trong subagent: cập nhật subagent đó, không đổi việc của agent chính
  const sub = ev.agent_id ? state.subagents.find((s) => s.id === ev.agent_id) : undefined;
  if (sub && (event === 'PreToolUse' || event === 'PostToolUse' || event === 'PostToolUseFailure')) {
    const isPre = event === 'PreToolUse';
    const tool = summarizeTool(ev.tool_name ?? '', ev.tool_input);
    const failed = !isPre && toolFailure(ev) !== null;
    const tracked = !BOOKKEEPING_TOOLS.has(ev.tool_name ?? '');
    state.subagents = state.subagents.map((s) => {
      if (s !== sub) return s;
      let actions = s.actions ?? [];
      if (tracked && isPre) {
        actions = [...actions, { id: ev.tool_use_id || `s${now}`, ...tool, status: 'running' as const }].slice(-MAX_SUB_ACTIONS);
      } else if (tracked) {
        actions = actions.map((a) =>
          a.id === ev.tool_use_id || (!ev.tool_use_id && a.status === 'running' && a.name === ev.tool_name)
            ? { ...a, status: failed ? ('fail' as const) : ('done' as const) }
            : a,
        );
      }
      return { ...s, actions, currentTool: isPre ? tool : null, toolCount: s.toolCount + (isPre ? 1 : 0) };
    });
    if (isPre) state.toolCount += 1;
    state.todos = applyTodoTool(state.todos, ev, isPre ? 'pre' : 'post');
    return state;
  }

  switch (event) {
    case 'UserPromptSubmit':
      if (isTaskNotification(ev)) {
        // Subagent / shell chạy nền vừa xong, agent chính làm tiếp lượt cũ: giữ nguyên dòng thời gian
        state = {
          ...state,
          status: 'thinking',
          turnEndedAt: null,
          waitingFor: null,
          stopPending: false,
          backgroundShells: (state.backgroundShells ?? []).slice(1),
        };
        break;
      }
      const planDone = state.todos.every((t) => t.status === 'completed');
      state = {
        ...state,
        history: archiveTurn(state, now),
        stopPending: false,
        pendingAgents: pending,
        status: 'thinking',
        turnStartedAt: now,
        turnEndedAt: null,
        currentTool: null,
        waitingFor: null,
        waitingKind: null,
        waitingOptions: [],
        toolCount: 0,
        subagentsDone: 0,
        finishedSubagents: [],
        actions: [],
        planNudged: false,
        stopNudged: false,
        // Kế hoạch còn dở thì agent làm tiếp: giữ cả tên việc
        planTitle: planDone ? null : state.planTitle,
        editedFiles: [],
        gitFilesChanged: null,
        prompt: clip(str(ev.prompt), 120) || null,
        // Danh sách bước đã xong hết thì bỏ, còn dở (kể cả bị ngắt) thì giữ (agent làm tiếp)
        todos: planDone ? [] : state.todos.map((t) => ({ ...t, failed: false, failNote: undefined })),
      };
      break;
    case 'PreToolUse': {
      const plan = planCommand(ev);
      if (plan) {
        // Việc quản lý kế hoạch, không phải việc thật: chỉ cập nhật danh sách bước
        state = {
          ...state,
          status: 'thinking',
          turnStartedAt: state.turnStartedAt ?? now,
          turnEndedAt: null,
          todos: applyPlanCommand(state.todos, plan),
          // Kế hoạch mới thay kế hoạch cũ: tên cũ không còn đúng
          planTitle: plan.kind === 'plan' ? (plan.title ?? null) : state.planTitle,
        };
        break;
      }
      const input = ev.tool_input ?? {};
      const tool = summarizeTool(ev.tool_name ?? '', input);
      const asking = ev.tool_name === 'AskUserQuestion';
      const question = asking ? questionOptions(input) : null;
      state = {
        ...state,
        pendingAgents: pending,
        status: asking ? 'waiting' : 'tool',
        waitingFor: question ? question.text : null,
        waitingKind: question ? 'question' : null,
        waitingOptions: question ? question.options : [],
        currentTool: tool,
        toolCount: state.toolCount + 1,
        turnStartedAt: state.turnStartedAt ?? now,
        turnEndedAt: null,
        todos: applyTodoTool(state.todos, ev, 'pre'),
      };
      // Danh sách bước mới hoàn toàn khác danh sách cũ: tên việc đặt cho kế hoạch cũ không còn đúng
      if (ev.tool_name === 'TodoWrite' && !state.todos.some((t) => prev?.todos.some((o) => o.content === t.content))) {
        state.planTitle = null;
      }
      if (!BOOKKEEPING_TOOLS.has(ev.tool_name ?? '')) {
        // Gắn việc này vào bước đang làm
        state.todos = state.todos.map((t) =>
          t.status === 'in_progress' ? { ...t, firstTool: t.firstTool ?? tool, lastTool: tool } : t,
        );
        const action: AgentAction = { id: ev.tool_use_id || `a${now}`, ...tool, status: 'running', at: now };
        state.actions = [...state.actions.filter((a) => a.id !== action.id), action].slice(-MAX_ACTIONS);
      }
      if (ev.tool_name === 'Bash' && input.run_in_background === true) {
        state.backgroundShells = [...(state.backgroundShells ?? []), ev.tool_use_id || `b${now}`].slice(-20);
      }
      if (ev.tool_name === 'KillShell' || ev.tool_name === 'KillBash') {
        state.backgroundShells = (state.backgroundShells ?? []).slice(1);
      }
      if (EDIT_TOOLS.has(ev.tool_name ?? '')) {
        const file = str(input.file_path) || str(input.notebook_path);
        if (file && !state.editedFiles?.includes(file)) state.editedFiles = [...(state.editedFiles ?? []), file].slice(-500);
      }
      if (ev.tool_name === 'Agent' || ev.tool_name === 'Task') {
        pending.push({ type: str(input.subagent_type) || 'general-purpose', description: clip(str(input.description)) });
        if (pending.length > 20) pending.shift();
      }
      break;
    }
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      if (event === 'PostToolUseFailure' && ev.is_interrupt) {
        state = interrupt(state, now);
        break;
      }
      const failure = planCommand(ev) ? null : toolFailure(ev);
      const matches = (a: AgentAction) =>
        a.id === ev.tool_use_id || (!ev.tool_use_id && a.status === 'running' && a.name === ev.tool_name);
      // Lệnh Bash cho biết bước đang làm có lỗi hay không: lỗi thì đỏ, chạy lại thành công thì hết đỏ
      const judged = ev.tool_name === 'Bash' || failure !== null;
      state = {
        ...state,
        actions: state.actions.map((a) => (matches(a) ? { ...a, status: failure ? 'fail' : 'done' } : a)),
        pendingAgents: pending,
        status: isRunning(state) && state.status !== 'background' ? 'thinking' : state.status,
        currentTool: null,
        waitingFor: null,
        waitingKind: null,
        waitingOptions: [],
        todos: applyTodoTool(state.todos, ev, 'post').map((t) =>
          judged && t.status === 'in_progress' && !planCommand(ev)
            ? { ...t, failed: Boolean(failure), failNote: failure ?? undefined }
            : t,
        ),
      };
      break;
    }
    case 'SubagentStart': {
      if (!ev.agent_id || state.subagents.some((s) => s.id === ev.agent_id)) break;
      const type = ev.agent_type || 'agent';
      const index = pending.findIndex((p) => p.type === type);
      const match = index >= 0 ? pending.splice(index, 1)[0] : undefined;
      state.subagents = [
        ...state.subagents,
        { id: ev.agent_id, type, description: match?.description || undefined, startedAt: now, currentTool: null, toolCount: 0, actions: [] },
      ];
      break;
    }
    case 'SubagentStop':
      if (state.subagents.some((s) => s.id === ev.agent_id)) {
        const done = state.subagents.find((s) => s.id === ev.agent_id)!;
        state.subagents = state.subagents.filter((s) => s.id !== ev.agent_id);
        state.subagentsDone += 1;
        state.finishedSubagents = [
          ...(state.finishedSubagents ?? []),
          {
            ...done,
            currentTool: null,
            endedAt: now,
            actions: (done.actions ?? []).map((a) => (a.status === 'running' ? { ...a, status: 'done' as const } : a)),
          },
        ].slice(-MAX_FINISHED_SUBAGENTS);
        // Agent chính đã dừng chờ subagent: subagent cuối cùng xong thì Claude Code báo lại cho agent chính
        // (<task-notification>) và nó làm tiếp, nên chưa phải xong lượt; xong thật khi có Stop tiếp theo
        if (state.stopPending && state.subagents.length === 0) {
          state = { ...state, status: 'thinking', currentTool: null, stopPending: false };
        }
      }
      break;
    case 'Notification': {
      // idle_prompt = đã xong và ngồi chờ lâu; vẫn là "xong", không phải đang hỏi
      if (ev.notification_type === 'idle_prompt' || !isRunning(state) || state.status === 'background') break;
      const permission = ev.notification_type === 'permission_prompt' || /permission/i.test(str(ev.message));
      state = {
        ...state,
        status: 'waiting',
        waitingFor: clip(str(ev.message) || 'Agent cần bạn xem', 160),
        waitingKind: permission ? 'permission' : state.waitingKind === 'question' ? 'question' : 'other',
        waitingOptions: permission ? [] : (state.waitingOptions ?? []),
      };
      break;
    }
    case 'Stop':
    case 'StopFailure':
      if (state.status === 'interrupted') break;
      if (state.subagents.length > 0) {
        // Agent chính dừng để chờ subagent chạy nền: chưa xong
        state = {
          ...state,
          status: 'tool',
          currentTool: { name: 'Agent', summary: `Chờ ${state.subagents.length} subagent chạy nền` },
          waitingFor: null,
          stopPending: true,
        };
        break;
      }
      state = finishTurn(state, now);
      break;
    default:
      break;
  }
  return state;
}
