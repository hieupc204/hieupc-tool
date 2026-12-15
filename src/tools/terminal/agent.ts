import { kindOfText, kindOfTool, type StepKind } from './icons.ts';
import { request } from './repos.ts';

// Trạng thái agent dùng chung kiểu với server (chỉ import kiểu, không kéo code server vào trang)
export type { AgentAction, AgentState, AgentTodo, Subagent, TurnRecord, TurnStep } from '../../../server/agentState.ts';
import type { AgentState } from '../../../server/agentState.ts';

export interface HookStatus {
  installed: boolean;
  /** Có hook của web-tool nhưng thiếu hoặc là bản cũ: cần cài lại */
  partial: boolean;
  /** Status line của Claude Code: của web-tool, của bạn (không đụng tới), hay chưa có */
  statusLine: 'ours' | 'other' | 'none';
  settingsFile: string;
}

export interface AgentSettings {
  /** Nhắc agent lập danh sách bước mỗi khi gửi prompt */
  askForPlan: boolean;
  /** Yêu cầu có nhiều việc ở phiên chính: hỏi chạy bình thường hay chia nhiều Agent */
  splitRequests?: boolean;
  /** Shell cho tab mới; rỗng = shell đăng nhập của máy */
  shell: string;
  /** Pháo hoa khi agent xong lượt (xem fireworks.ts) */
  fireworks: FireworksSettings;
}

export interface FireworksSettings {
  enabled: boolean;
  fast: string;
  slow: string;
  manyFiles: string;
  failed: string;
  random: string[];
}

export interface UsageWindow {
  usedPercent: number;
  resetsAt: number | null;
}

/** Mức sử dụng gói Claude, lấy từ status line của Claude Code */
export interface Usage {
  fiveHour: UsageWindow | null;
  sevenDay: UsageWindow | null;
  model: string | null;
  updatedAt: number;
}

export const agentApi = {
  settings: () => request<AgentSettings>('/api/agent/settings'),
  saveSettings: (settings: Partial<AgentSettings>) =>
    request<AgentSettings>('/api/agent/settings', { method: 'PUT', body: JSON.stringify(settings) }),
  hooks: () => request<HookStatus>('/api/agent/hooks'),
  install: () => request<HookStatus>('/api/agent/hooks', { method: 'POST' }),
  uninstall: () => request<HookStatus>('/api/agent/hooks', { method: 'DELETE' }),
  installStatusLine: () => request<HookStatus>('/api/agent/statusline', { method: 'POST' }),
  uninstallStatusLine: () => request<HookStatus>('/api/agent/statusline', { method: 'DELETE' }),
  usage: () => request<{ usage: Usage | null }>('/api/agent/usage'),
  state: (session: string) => request<{ agent: AgentState | null }>(`/api/agent/state/${encodeURIComponent(session)}`),
  shells: () => request<{ shells: string[]; loginShell: string | null }>('/api/agent/shells'),
  clearHistory: (serverId: string) =>
    request<{ ok: boolean }>(`/api/agent/history/${encodeURIComponent(serverId)}`, { method: 'DELETE' }),
};

/** Agent đang làm việc (chưa xong lượt, chưa bị ngắt; còn shell chạy nền cũng tính là đang làm) */
export const isAgentActive = (agent: AgentState | null | undefined) =>
  Boolean(agent && agent.status !== 'done' && agent.status !== 'interrupted');

/** Tên việc của lượt: tên agent đặt cho kế hoạch → tên Claude Code đặt cho terminal → câu prompt */
export const taskTitle = (agent: AgentState) => agent.planTitle || agent.termTitle || agent.prompt || 'Claude Code';

/** Số file đã đổi trong lượt: theo git nếu là repo (gồm cả sửa bằng Bash), không thì theo tool Edit/Write */
export const filesChanged = (agent: AgentState) => agent.gitFilesChanged ?? agent.editedFiles?.length ?? 0;

/** Số shell agent đang chạy nền */
export const backgroundCount = (agent: AgentState) => agent.backgroundSeen || agent.backgroundShells?.length || 0;

/** "3:05", "1:02:10" */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

const TOOL_LABELS: Record<string, string> = {
  Read: 'Đọc',
  Edit: 'Sửa',
  MultiEdit: 'Sửa',
  Write: 'Ghi',
  NotebookEdit: 'Sửa',
  Bash: 'Chạy',
  Grep: 'Tìm',
  Glob: 'Tìm file',
  WebFetch: 'Đọc web',
  WebSearch: 'Tìm web',
  Agent: 'Giao agent',
  Task: 'Giao agent',
  TodoWrite: 'Lập kế hoạch',
  TaskCreate: 'Lập kế hoạch',
  TaskUpdate: 'Cập nhật bước',
  AskUserQuestion: 'Hỏi bạn',
  Skill: 'Dùng skill',
  Workflow: 'Chạy workflow',
};

export function toolLabel(tool: { name: string; summary: string }): string {
  const verb = TOOL_LABELS[tool.name] ?? (tool.name.startsWith('mcp__') ? tool.name.split('__').pop()! : tool.name);
  if (!tool.summary) return verb;
  // Mô tả của agent thường đã có động từ ("Chạy test"): không lặp thành "Chạy Chạy test"
  const repeats = tool.summary.toLocaleLowerCase('vi').startsWith(verb.toLocaleLowerCase('vi'));
  return repeats ? tool.summary : `${verb} ${tool.summary}`;
}

/** Bước đang làm và số thứ tự của nó trong danh sách todo */
export function currentStep(agent: AgentState) {
  const total = agent.todos.length;
  if (total === 0) return null;
  const done = agent.todos.filter((t) => t.status === 'completed').length;
  const index = agent.todos.findIndex((t) => t.status === 'in_progress');
  const todo = index >= 0 ? agent.todos[index] : null;
  return { total, done, number: index >= 0 ? index + 1 : Math.min(done + 1, total), todo };
}

export const STATUS_LABELS: Record<AgentState['status'], string> = {
  thinking: 'Đang suy nghĩ',
  tool: 'Đang làm',
  waiting: 'Đang chờ bạn',
  background: 'Chờ tác vụ nền',
  interrupted: 'Đã dừng',
  done: 'Xong',
};

// ---- Trạng thái hiển thị chung: chấm màu ở sidebar, tab, status bar, panel đều đọc từ đây ----

/** idle rảnh · run đang chạy · wait chờ bạn · ok vừa xong · stop bị dừng giữa chừng · error lỗi */
export type DotState = 'idle' | 'run' | 'wait' | 'ok' | 'stop' | 'error';

export function agentDot(agent: AgentState | null | undefined): DotState {
  if (!agent) return 'idle';
  if (agent.status === 'waiting') return 'wait';
  if (agent.status === 'interrupted') return 'stop';
  return agent.status === 'done' ? 'ok' : 'run';
}

export const DOT_LABELS: Record<DotState, string> = {
  idle: 'Agent rảnh',
  run: 'Agent đang chạy',
  wait: 'Agent chờ bạn',
  ok: 'Agent đã xong',
  stop: 'Agent đã dừng',
  error: 'Lỗi',
};

/** Chữ ở status bar / panel cho trạng thái agent, kể cả "chờ tác vụ nền" */
export function agentLabel(agent: AgentState): string {
  if (agent.status === 'background') return `Chờ tác vụ nền (${backgroundCount(agent)} shell)`;
  return DOT_LABELS[agentDot(agent)];
}

// ---- Các bước hiện trên timeline và dải tiến độ ----

/** stop = đang làm thì bị ngắt */
export type StepStatus = 'pending' | 'run' | 'cur' | 'done' | 'fail' | 'stop';

export interface Step {
  key: string;
  title: string;
  /** Lệnh khi đang chạy, mô tả hay kết quả khi xong */
  detail: string;
  kind: StepKind;
  status: StepStatus;
}

/** Dòng hoạt động dài: chỉ giữ các việc gần nhất */
export const MAX_ACTIONS_SHOWN = 10;

const nowLabel = (agent: AgentState) =>
  agent.currentTool ? (agent.currentTool.command ?? toolLabel(agent.currentTool)) : 'Đang suy nghĩ…';

/**
 * Agent có lập danh sách bước (todo) thì dùng danh sách đó; không thì dựng từ chính các việc nó đã làm.
 * `hidden` = số việc cũ bị bỏ bớt khỏi dòng hoạt động.
 */
/** Icon của bước: theo tên bước; tên không gợi ý gì thì theo việc thật agent đã làm trong bước đó */
export function stepKind(title: string, tool?: { name: string; command?: string }): StepKind {
  const textKind = kindOfText(title);
  return textKind === 'other' && tool ? kindOfTool(tool.name, tool.command) : textKind;
}

export function buildSteps(agent: AgentState): { steps: Step[]; fromTodos: boolean; hidden: number } {
  const active = isAgentActive(agent);
  const stopped = agent.status === 'interrupted';
  if (agent.todos.length > 0) {
    const steps = agent.todos.map((todo): Step => {
      const kind = stepKind(todo.content, todo.firstTool);
      const base = { key: todo.id, title: todo.content, kind };
      const did = todo.lastTool ? (todo.lastTool.command ?? toolLabel(todo.lastTool)) : null;
      if (todo.status === 'completed') {
        return todo.failed
          ? { ...base, status: 'fail', detail: todo.failNote ? `Lỗi: ${todo.failNote}` : 'Lệnh cuối chạy lỗi' }
          : { ...base, status: 'done', detail: did ?? 'Xong' };
      }
      if (todo.status === 'pending') return { ...base, status: 'pending', detail: stopped ? 'Bỏ dở' : 'Chờ tới lượt' };
      if (stopped) return { ...base, title: todo.content, status: 'stop', detail: 'Đã dừng giữa chừng' };
      const runKind =
        base.kind === 'other' && agent.currentTool
          ? kindOfTool(agent.currentTool.name, agent.currentTool.command)
          : base.kind;
      const title = todo.activeForm || todo.content;
      if (agent.status === 'waiting') return { ...base, kind: runKind, title, status: 'cur', detail: agent.waitingFor ?? 'Chờ bạn trả lời' };
      if (!active) return { ...base, title, status: todo.failed ? 'fail' : 'pending', detail: todo.failNote ?? 'Chưa xong' };
      if (agent.status === 'background') {
        return { ...base, kind: runKind, title, status: 'run', detail: `Chờ ${backgroundCount(agent)} shell chạy nền` };
      }
      const detail = todo.failed && !agent.currentTool ? `Lỗi: ${todo.failNote ?? 'lệnh chạy lỗi'}, đang xử lý…` : nowLabel(agent);
      return { ...base, kind: runKind, title, status: 'run', detail };
    });
    return { steps, fromTodos: true, hidden: 0 };
  }

  const actions = agent.actions ?? [];
  const shown = actions.slice(-MAX_ACTIONS_SHOWN);
  const steps = shown.map((action, i): Step => {
    const last = i === shown.length - 1;
    const asking = action.name === 'AskUserQuestion';
    const status: StepStatus =
      action.status === 'fail'
        ? 'fail'
        : action.status === 'stopped'
          ? 'stop'
          : action.status === 'done'
            ? 'done'
            : (agent.status === 'waiting' && last) || asking
              ? 'cur'
              : active
                ? 'run'
                : 'done';
    return {
      key: action.id,
      title: toolLabel(action),
      detail:
        status === 'cur'
          ? (agent.waitingFor ?? 'Chờ bạn trả lời')
          : status === 'stop'
            ? 'Đã dừng giữa chừng'
            : action.command ?? (status === 'run' ? 'Đang chạy…' : TOOL_NAMES_DONE[action.name] ?? 'Xong'),
      kind: kindOfTool(action.name, action.command),
      status,
    };
  });
  return { steps, fromTodos: false, hidden: actions.length - shown.length };
}

const TOOL_NAMES_DONE: Record<string, string> = {
  Read: 'Đã đọc',
  Edit: 'Đã sửa',
  MultiEdit: 'Đã sửa',
  Write: 'Đã ghi',
  Grep: 'Đã tìm',
  Glob: 'Đã tìm',
  Agent: 'Subagent đã nhận việc',
  Task: 'Subagent đã nhận việc',
};

/** Số bước đã qua (xong hoặc lỗi) */
export const stepsDone = (steps: Step[]) => steps.filter((s) => s.status === 'done' || s.status === 'fail').length;
