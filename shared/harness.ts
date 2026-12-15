// Quy trình (harness) mọi Agent đi qua (mục 8 tài liệu Agent song song). Dùng cả server lẫn giao diện.
// Lưu ở repo người dùng: .claude/harness/harness.json (không vào git). Chữ trên giao diện dùng lời thường, thuật ngữ ghi nhỏ.

import type { ModelChoice } from './models.ts';

export type StageId = 'task' | 'plan' | 'code' | 'test' | 'review' | 'merge';
/** auto = Tự đi tiếp · you = Bạn duyệt · hook = Máy kiểm tra */
export type GateType = 'auto' | 'you' | 'hook';
export type PresetId = 'safe' | 'fast' | 'auto';
export type RuleId = 'protect-files' | 'guard-bash' | 'format' | 'tests-green' | 'notify' | 'log-tokens';

export interface HarnessStage {
  id: StageId;
  gate: GateType;
  enabled: boolean;
}

export interface HarnessLimits {
  maxAgents: number;
  /** Token tối đa mỗi task, đơn vị nghìn */
  maxTokensK: number;
  timeoutMin: number;
  autoFixRetries: number;
}

export interface Harness {
  preset: PresetId | '';
  stages: HarnessStage[];
  rules: { id: RuleId; enabled: boolean }[];
  limits: HarnessLimits;
  defaultModel: ModelChoice;
  /** Lệnh kiểm tra của repo (tự dò từ package.json…, sửa được ở mục Dành cho dev) */
  commands: { test: string; lint: string };
}

export interface StageMeta {
  id: StageId;
  title: string;
  /** Agent làm gì ở bước này */
  does: string;
  /** Không đạt thì sao */
  onFail: string;
  /** Cách cho qua được chọn; chỉ một cách = bắt buộc */
  gates: GateType[];
  /** Tắt được bước này không */
  optional: boolean;
}

export const STAGES: StageMeta[] = [
  { id: 'task', title: 'Nhận task', does: 'Đọc file task, tạo nhánh và thư mục làm việc riêng', onFail: '–', gates: ['auto'], optional: false },
  {
    id: 'plan',
    title: 'Lập kế hoạch',
    does: 'Viết ra file sẽ sửa, hướng làm, câu hỏi còn mở',
    onFail: 'Bạn sửa hoặc trả lời, Agent viết lại kế hoạch',
    gates: ['you', 'auto'],
    optional: true,
  },
  { id: 'code', title: 'Viết code', does: 'Sửa code theo kế hoạch', onFail: '–', gates: ['auto'], optional: false },
  {
    id: 'test',
    title: 'Chạy test & kiểm tra code',
    does: 'Chạy test và lint của repo',
    onFail: 'Agent tự sửa, quá số lần cho phép thì báo Lỗi',
    gates: ['hook'],
    optional: true,
  },
  {
    id: 'review',
    title: 'Xem lại thay đổi',
    does: 'Chờ bạn xem diff, bình luận',
    onFail: 'Agent sửa theo bình luận rồi quay lại bước kiểm tra',
    gates: ['you', 'auto'],
    optional: true,
  },
  {
    id: 'merge',
    title: 'Gộp vào nhánh gốc',
    does: 'Đưa nhánh lên nhánh gốc mới nhất, kiểm tra xung đột, test lần cuối, gộp',
    onFail: 'Agent tự xử lý xung đột, không được thì chờ bạn',
    gates: ['hook', 'you'],
    optional: true,
  },
];

export const GATE_TEXT: Record<GateType, { title: string; hint: string }> = {
  auto: { title: 'Tự đi tiếp', hint: 'Agent làm xong là sang bước sau, không hỏi bạn' },
  you: { title: 'Bạn duyệt', hint: 'Agent dừng lại chờ bạn bấm duyệt' },
  hook: { title: 'Máy kiểm tra', hint: 'Máy chạy kiểm tra, đạt thì đi tiếp, không đạt thì Agent tự sửa' },
};

export interface RuleMeta {
  id: RuleId;
  text: string;
  /** Giải thích bằng lời thường */
  hint: string;
  /** Tên kỹ thuật, ghi nhỏ màu xám */
  tech: string;
}

export const RULES: RuleMeta[] = [
  {
    id: 'protect-files',
    text: 'Không cho sửa file bí mật và file cấu hình cá nhân',
    hint: 'Ví dụ .env, mật khẩu, settings.local.json. Agent định sửa sẽ bị chặn ngay.',
    tech: 'PreToolUse · Edit|Write',
  },
  {
    id: 'guard-bash',
    text: 'Không cho chạy lệnh nguy hiểm',
    hint: 'Xoá hàng loạt (rm -rf), ghi đè lịch sử git (push --force), đăng package, gọi mạng lạ.',
    tech: 'PreToolUse · Bash',
  },
  { id: 'format', text: 'Tự dọn code gọn sau mỗi lần sửa', hint: 'Chạy prettier và eslint --fix trên file vừa sửa.', tech: 'PostToolUse · Edit|Write' },
  { id: 'tests-green', text: 'Test còn đỏ thì không được báo "xong"', hint: 'Agent muốn dừng thì máy chạy test trước. Đỏ là phải sửa tiếp.', tech: 'Stop' },
  { id: 'notify', text: 'Báo cho bạn khi Agent cần hỏi', hint: 'Chấm vàng trên tab, panel Agent và có âm báo.', tech: 'Notification' },
  { id: 'log-tokens', text: 'Ghi lại token và thời gian đã dùng', hint: 'Để xem trong Báo cáo token theo repo.', tech: 'SubagentStop' },
];

export const PRESETS: { id: PresetId; title: string; tag: string; hint: string }[] = [
  { id: 'safe', title: 'An toàn', tag: 'Khuyên dùng', hint: 'Bạn duyệt kế hoạch và duyệt code. Máy kiểm tra test trước khi tới tay bạn.' },
  { id: 'fast', title: 'Nhanh', tag: 'Task nhỏ, quen', hint: 'Bỏ duyệt kế hoạch. Bạn chỉ xem code ở cuối. Máy vẫn kiểm tra test.' },
  {
    id: 'auto',
    title: 'Tự động hết',
    tag: 'Việc lặp lại',
    hint: 'Agent tự làm tới khi gộp, chỉ dừng khi test đỏ hoặc có xung đột. Hợp cho thêm test, sửa docs.',
  },
];

/** File script của từng luật trong .claude/harness/ */
export const RULE_FILES: Record<RuleId, string> = {
  'protect-files': 'protect-files.sh',
  'guard-bash': 'guard-bash.sh',
  format: 'format.sh',
  'tests-green': 'stop-gate.sh',
  notify: 'notify.sh',
  'log-tokens': 'log-tokens.sh',
};

/** Danh sách file sẽ ghi vào repo khi lưu (mục "Dành cho dev"), đường dẫn kiểu POSIX */
export function plannedFiles(h: Harness): string[] {
  const on = RULES.filter((r) => ruleOn(h, r.id)).map((r) => `.claude/harness/${RULE_FILES[r.id]}`);
  return ['.claude/harness/harness.json', ...on, '.claude/harness/agent-settings.json', '.claude/harness/.gitignore', '.claude/settings.local.json'];
}

const stage = (id: StageId, gate: GateType, enabled = true): HarnessStage => ({ id, gate, enabled });

/** Cấu hình các bước và luật theo kiểu chọn nhanh (giữ nguyên giới hạn, model, lệnh) */
export function applyPreset(base: Harness, preset: PresetId): Harness {
  const planGate: GateType = preset === 'safe' ? 'you' : 'auto';
  const reviewGate: GateType = preset === 'auto' ? 'auto' : 'you';
  return {
    ...base,
    preset,
    stages: [
      stage('task', 'auto'),
      stage('plan', planGate),
      stage('code', 'auto'),
      stage('test', 'hook'),
      stage('review', reviewGate),
      stage('merge', 'hook'),
    ],
    rules: RULES.map((r) => ({ id: r.id, enabled: r.id === 'log-tokens' ? preset === 'auto' : true })),
  };
}

export const DEFAULT_LIMITS: HarnessLimits = { maxAgents: 4, maxTokensK: 300, timeoutMin: 30, autoFixRetries: 2 };

export const defaultHarness = (commands = { test: '', lint: '' }): Harness =>
  applyPreset(
    { preset: 'safe', stages: [], rules: [], limits: { ...DEFAULT_LIMITS }, defaultModel: 'auto', commands },
    'safe',
  );

/** Kiểu chọn nhanh nào khớp với cấu hình hiện tại ('' = tự chỉnh) */
export function matchPreset(h: Harness): PresetId | '' {
  for (const p of PRESETS) {
    const ref = applyPreset(h, p.id);
    if (JSON.stringify(ref.stages) === JSON.stringify(h.stages) && JSON.stringify(ref.rules) === JSON.stringify(h.rules)) return p.id;
  }
  return '';
}

export const stageOf = (h: Harness, id: StageId) => h.stages.find((s) => s.id === id);
export const ruleOn = (h: Harness, id: RuleId) => h.rules.find((r) => r.id === id)?.enabled ?? false;
/** Các bước đang bật, theo thứ tự */
export const activeStages = (h: Harness) => STAGES.filter((m) => stageOf(h, m.id)?.enabled !== false).map((m) => m.id);

/** Làm sạch cấu hình đọc từ file / gửi lên: thiếu hay sai thì lấy mặc định */
export function normalizeHarness(raw: unknown, commands = { test: '', lint: '' }): Harness {
  const base = defaultHarness(commands);
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<Harness>;
  const stages = STAGES.map((meta) => {
    const got = Array.isArray(r.stages) ? r.stages.find((s) => s?.id === meta.id) : undefined;
    const gate = got && meta.gates.includes(got.gate) ? got.gate : stageOf(base, meta.id)!.gate;
    return { id: meta.id, gate, enabled: meta.optional ? got?.enabled !== false : true };
  });
  const rules = RULES.map((meta) => {
    const got = Array.isArray(r.rules) ? r.rules.find((x) => x?.id === meta.id) : undefined;
    return { id: meta.id, enabled: got ? Boolean(got.enabled) : ruleOn(base, meta.id) };
  });
  const num = (v: unknown, min: number, max: number, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
  };
  const l = (r.limits ?? {}) as Partial<HarnessLimits>;
  const limits: HarnessLimits = {
    maxAgents: num(l.maxAgents, 1, 16, DEFAULT_LIMITS.maxAgents),
    maxTokensK: num(l.maxTokensK, 10, 5000, DEFAULT_LIMITS.maxTokensK),
    timeoutMin: num(l.timeoutMin, 1, 600, DEFAULT_LIMITS.timeoutMin),
    autoFixRetries: num(l.autoFixRetries, 0, 10, DEFAULT_LIMITS.autoFixRetries),
  };
  const models = ['auto', 'opus', 'sonnet', 'haiku', 'fable'];
  const cmd = (v: unknown, fallback: string) => (typeof v === 'string' ? v.slice(0, 300) : fallback);
  const out: Harness = {
    preset: '',
    stages,
    rules,
    limits,
    defaultModel: models.includes(r.defaultModel as string) ? (r.defaultModel as ModelChoice) : 'auto',
    commands: { test: cmd(r.commands?.test, commands.test), lint: cmd(r.commands?.lint, commands.lint) },
  };
  out.preset = matchPreset(out);
  return out;
}

/**
 * Ví dụ một task sẽ đi qua quy trình thế nào (cột phải màn cấu hình): mỗi bước đang bật một dòng,
 * đánh dấu chỗ dừng chờ bạn. Số lần bạn cần can thiệp = số bước "Bạn duyệt".
 */
export function walkthrough(h: Harness): { id: StageId; title: string; gate: GateType; text: string; stops: boolean }[] {
  const retries = h.limits.autoFixRetries;
  return activeStages(h).map((id) => {
    const meta = STAGES.find((m) => m.id === id)!;
    const gate = stageOf(h, id)!.gate;
    const stops = gate === 'you';
    const text: Record<StageId, string> = {
      task: 'Agent đọc task, tạo nhánh riêng và thư mục làm việc riêng.',
      plan: stops ? 'Agent viết kế hoạch rồi dừng. Bạn đọc và bấm Duyệt mới được viết code.' : 'Agent tự viết kế hoạch rồi làm luôn.',
      code: 'Agent sửa code theo kế hoạch.',
      test: `Máy chạy test${h.commands.lint ? ' và lint' : ''}. Đỏ thì Agent tự sửa, tối đa ${retries} lần; vẫn đỏ thì báo Lỗi.`,
      review: stops ? 'Agent dừng. Bạn xem diff, bình luận hoặc bấm Duyệt.' : 'Bỏ qua bước xem lại, sang gộp luôn.',
      merge: stops
        ? 'Bạn bấm Gộp khi muốn đưa vào nhánh gốc.'
        : 'Máy đưa nhánh lên nhánh gốc mới nhất, test lần cuối rồi gộp. Xung đột thì Agent tự xử lý, không được thì chờ bạn.',
    };
    return { id, title: meta.title, gate, text: text[id], stops };
  });
}
