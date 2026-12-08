import { activeStages, type GateType, type Harness, ruleOn, type StageId, stageOf } from '../../shared/harness.ts';

// Luật đi qua các bước quy trình của một Agent (AGT-07). Thuần dữ liệu, manager.ts lo phần I/O.

/** Các bước Agent sẽ đi qua, chụp lại lúc giao task (đổi quy trình sau không ảnh hưởng Agent đang chạy) */
export interface FlowStep {
  id: StageId;
  gate: GateType;
}

export interface Flow {
  steps: FlowStep[];
  /** Cổng test chạy bằng hook Stop của repo (đã lưu quy trình); false = Web Tool tự chạy test sau mỗi lượt */
  hookGate: boolean;
  retries: number;
  timeoutMin: number;
  maxTokensK: number;
  commands: { test: string; lint: string };
}

export function buildFlow(h: Harness, saved: boolean): Flow {
  return {
    steps: activeStages(h).map((id) => ({ id, gate: stageOf(h, id)!.gate })),
    hookGate: saved && ruleOn(h, 'tests-green'),
    retries: h.limits.autoFixRetries,
    timeoutMin: h.limits.timeoutMin,
    maxTokensK: h.limits.maxTokensK,
    commands: h.commands,
  };
}

export const hasStep = (flow: Flow, id: StageId) => flow.steps.some((s) => s.id === id);
export const gateOf = (flow: Flow, id: StageId) => flow.steps.find((s) => s.id === id)?.gate ?? null;

/** Bước kế tiếp sau `id` trong flow; null = hết bước */
export function nextStep(flow: Flow, id: StageId): StageId | null {
  const index = flow.steps.findIndex((s) => s.id === id);
  return flow.steps[index + 1]?.id ?? null;
}

/** Sau khi Agent nhận task: bỏ qua bước lập kế hoạch tự đi tiếp (Agent tự viết kế hoạch rồi làm luôn) */
export function afterTask(flow: Flow): StageId {
  const next = nextStep(flow, 'task') ?? 'code';
  if (next === 'plan' && gateOf(flow, 'plan') === 'auto') return nextStep(flow, 'plan') ?? 'code';
  return next;
}

/** Lời dặn thêm vào system prompt của Agent theo quy trình */
export function instructions(flow: Flow, baseBranch: string): string {
  const parts = ['Bạn là một Agent do Web Tool mở để làm đúng một task, trong thư mục làm việc (git worktree) và nhánh riêng.'];
  if (gateOf(flow, 'plan') === 'you') {
    parts.push(
      'Bước Lập kế hoạch cần người dùng duyệt: trước khi sửa bất kỳ file nào, hãy viết kế hoạch ngắn gồm file sẽ sửa, hướng làm, câu hỏi còn mở, rồi DỪNG và chờ. Chỉ sửa code sau khi người dùng báo đã duyệt.',
    );
  } else if (hasStep(flow, 'plan')) {
    parts.push('Trước khi sửa code, viết ngắn kế hoạch (file sẽ sửa, hướng làm) rồi làm luôn, không cần chờ.');
  }
  if (hasStep(flow, 'test')) {
    parts.push(
      `Trước khi dừng, chạy test và kiểm tra code liên quan${flow.commands.test ? ` (${[flow.commands.test, flow.commands.lint].filter(Boolean).join(', ')})` : ''}. Web Tool sẽ không cho báo xong khi test còn đỏ.`,
    );
  }
  parts.push(
    `Làm xong thì commit trên nhánh hiện tại. Không push, không tự gộp vào ${baseBranch}: Web Tool lo việc gộp. Không sửa file ngoài thư mục làm việc.`,
  );
  return parts.join(' ');
}

export const APPROVE_PLAN = 'Kế hoạch đã được duyệt. Bắt đầu viết code theo kế hoạch.';
export const conflictPrompt = (base: string) =>
  `Gộp vào ${base} bị xung đột. Hãy chạy git rebase ${base} trong thư mục này, giải quyết xung đột, chạy test, commit rồi dừng.`;
export const testFailPrompt = (attempt: number, max: number, output: string) =>
  `Test / kiểm tra code còn đỏ (lần tự sửa ${attempt}/${max}). Sửa cho xanh, commit rồi dừng. Kết quả cuối:\n${output.split('\n').slice(-30).join('\n')}`;

/** Sửa tiếp theo góp ý: quay về bước viết code */
export const feedbackPrompt = (text: string) => `Người dùng nhờ sửa tiếp: ${text.trim()}`;

/** Tên bước kèm ghi chú hiển thị */
export const STAGE_NOTE: Record<StageId, string> = {
  task: 'Đang nhận task',
  plan: 'Đang lập kế hoạch',
  code: 'Đang viết code',
  test: 'Đang chạy test & kiểm tra code',
  review: 'Chờ bạn xem lại thay đổi',
  merge: 'Đang gộp vào nhánh gốc',
};
