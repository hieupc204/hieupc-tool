import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router } from 'express';
import { type HookEvent, isTaskNotification, needsPlanNudge, needsStopNudge, planCommand } from './agentState.ts';
import { isLoopbackHost } from './security.ts';
import { onGateReport, planGuard } from './parallel/manager.ts';
import { intercept } from './parallel/split.ts';
import {
  agentStateFor,
  agentStateOf,
  applyAgentEvent,
  broadcast,
  clearAgentHistory,
  hasAgentToken,
  sessionIdForToken,
  setPreferredShell,
} from './terminal.ts';

// Theo dõi agent: Claude Code chạy trong terminal của web-tool gửi sự kiện (hook) về đây,
// server dựng lại trạng thái (đang ở bước nào, bao nhiêu subagent…) và đẩy lên trang.

/** Sự kiện của Claude Code mà web-tool cần nghe */
const HOOK_EVENTS = [
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  // Tool chạy lỗi (lệnh Bash exit code ≠ 0…) hoặc bị người dùng ngắt
  'PostToolUseFailure',
  'SubagentStart',
  'SubagentStop',
  'Notification',
  'Stop',
  'SessionEnd',
] as const;
/** Sự kiện có lọc theo tên tool (matcher) */
const TOOL_EVENTS = new Set<string>(['PreToolUse', 'PostToolUse', 'PostToolUseFailure']);

/** Dấu nhận biết hook của web-tool trong settings.json, để gỡ đúng phần của mình */
const HOOK_MARK = 'WEB_TOOL_AGENT_TOKEN';

// Ngoài terminal của web-tool không có biến token nên hook thoát ngay. Luôn exit 0 để không bao giờ
// chặn Claude. In ra đúng phần thân trả lời của server (-f: lỗi HTTP thì không in gì): server chỉ trả nội
// dung cho UserPromptSubmit (lời nhắc lập danh sách bước), mọi sự kiện khác thân rỗng.
const HOOK_COMMAND =
  `[ -n "$${HOOK_MARK}" ] && curl -sf -m 2 -X POST "$WEB_TOOL_AGENT_URL" ` +
  `-H "X-Web-Tool-Token: $${HOOK_MARK}" -H 'Content-Type: application/json' ` +
  `--data-binary @- 2>/dev/null; exit 0`;

// Status line của Claude Code: Claude Code đưa JSON (model, mức sử dụng gói…) vào stdin rồi in ra
// dòng chữ mà lệnh trả về. Lệnh này gửi JSON về web-tool và in lại dòng tóm tắt server trả lời.
const STATUS_COMMAND =
  `[ -n "$${HOOK_MARK}" ] && curl -sf -m 2 -X POST "$WEB_TOOL_AGENT_URL/status" ` +
  `-H "X-Web-Tool-Token: $${HOOK_MARK}" -H 'Content-Type: application/json' ` +
  `--data-binary @- 2>/dev/null; exit 0`;

const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data');

// ---- Cài đặt theo dõi agent, lưu trong data/agent-settings.json (không đưa vào git) ----

interface AgentSettings {
  /** Mỗi lần gửi prompt, nhắc agent lập danh sách bước để pipeline có tiến trình mà hiện */
  askForPlan: boolean;
  /** Yêu cầu có nhiều việc ở phiên chính: hỏi chạy bình thường hay chia cho nhiều Agent (AGT-10) */
  splitRequests: boolean;
  /** Shell cho tab terminal mới; rỗng = shell đăng nhập của máy */
  shell: string;
  /** Pháo hoa khi agent xong lượt và chữ ghép bằng pháo theo tình huống */
  fireworks: FireworksSettings;
}

interface FireworksSettings {
  enabled: boolean;
  /** Xong nhanh (< 30 giây) */
  fast: string;
  /** Chạy lâu (> 10 phút) */
  slow: string;
  /** Sửa nhiều file (≥ 10) */
  manyFiles: string;
  /** Có bước lỗi nhưng vẫn xong */
  failed: string;
  /** Các trường hợp còn lại: rút ngẫu nhiên một chữ */
  random: string[];
}

const DEFAULT_FIREWORKS: FireworksSettings = {
  enabled: true,
  fast: 'NHANH VÃI!',
  slow: 'VẤT VẢ RỒI!',
  manyFiles: 'CÀY XONG!',
  failed: 'TOANG MÀ KHÔNG TOANG!',
  random: ['ĐỈNH NÓC!', 'KỊCH TRẦN!', 'HẾT NƯỚC CHẤM', '10 ĐIỂM!', 'XỊN XÒ!', 'U LÀ TRỜI!', 'QUÁ ĐÃ!', 'SLAY!', 'GOAT', 'CHILL THÔI!'],
};

const MAX_WORD = 24;
const cleanWord = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, MAX_WORD) : '');

/** Chỉ nhận đúng kiểu, chữ gọn lại và giới hạn độ dài; thiếu trường nào thì giữ giá trị cũ */
function cleanFireworks(input: unknown, prev: FireworksSettings): FireworksSettings {
  const v = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const word = (key: 'fast' | 'slow' | 'manyFiles' | 'failed') => (typeof v[key] === 'string' ? cleanWord(v[key]) : prev[key]);
  return {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : prev.enabled,
    fast: word('fast'),
    slow: word('slow'),
    manyFiles: word('manyFiles'),
    failed: word('failed'),
    random: Array.isArray(v.random) ? v.random.map(cleanWord).filter(Boolean).slice(0, 50) : prev.random,
  };
}

const SETTINGS_FILE = path.join(DATA_DIR, 'agent-settings.json');
let agentSettings: AgentSettings = { askForPlan: true, splitRequests: true, shell: '', fireworks: DEFAULT_FIREWORKS };

async function loadAgentSettings(): Promise<void> {
  try {
    const saved = JSON.parse(await readFile(SETTINGS_FILE, 'utf8'));
    agentSettings = { ...agentSettings, ...saved, fireworks: cleanFireworks(saved?.fireworks, DEFAULT_FIREWORKS) };
  } catch {
    // Chưa có file: dùng mặc định
  }
  setPreferredShell(agentSettings.shell);
}
void loadAgentSettings();

/** Các shell hợp lệ trên máy (theo /etc/shells) */
async function listShells(): Promise<string[]> {
  try {
    const text = await readFile('/etc/shells', 'utf8');
    return [...new Set(text.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('/')))];
  } catch {
    return [];
  }
}

// ---- Mức sử dụng gói Claude, lấy từ status line, lưu trong data/usage.json ----

interface UsageWindow {
  /** Phần trăm đã dùng, 0–100 */
  usedPercent: number;
  /** Lúc làm mới (ms) */
  resetsAt: number | null;
}

export interface Usage {
  fiveHour: UsageWindow | null;
  sevenDay: UsageWindow | null;
  model: string | null;
  updatedAt: number;
}

const USAGE_FILE = path.join(DATA_DIR, 'usage.json');
let usage: Usage | null = null;
void readFile(USAGE_FILE, 'utf8')
  .then((text) => {
    usage = JSON.parse(text);
  })
  .catch(() => {});

function usageWindow(raw: unknown): UsageWindow | null {
  if (!raw || typeof raw !== 'object') return null;
  const { used_percentage: used, resets_at: resets } = raw as Record<string, unknown>;
  if (typeof used !== 'number' || !Number.isFinite(used)) return null;
  return {
    usedPercent: Math.max(0, Math.min(100, used)),
    resetsAt: typeof resets === 'number' && Number.isFinite(resets) ? resets * 1000 : null,
  };
}

let usageSaveTimer: ReturnType<typeof setTimeout> | undefined;
function updateUsage(input: Record<string, unknown>): void {
  const limits = (input.rate_limits ?? null) as Record<string, unknown> | null;
  const model = (input.model as { display_name?: unknown } | undefined)?.display_name;
  const next: Usage = {
    fiveHour: usageWindow(limits?.five_hour) ?? usage?.fiveHour ?? null,
    sevenDay: usageWindow(limits?.seven_day) ?? usage?.sevenDay ?? null,
    model: typeof model === 'string' ? model : (usage?.model ?? null),
    updatedAt: Date.now(),
  };
  const changed = JSON.stringify({ ...usage, updatedAt: 0 }) !== JSON.stringify({ ...next, updatedAt: 0 });
  usage = next;
  // Đẩy ngay lên trang để status bar khớp số với status line của Claude Code
  if (changed) broadcast({ type: 'usage', usage });
  // Status line chạy rất dày: ghi file thưa thôi
  clearTimeout(usageSaveTimer);
  usageSaveTimer = setTimeout(() => {
    void mkdir(DATA_DIR, { recursive: true })
      .then(() => writeFile(USAGE_FILE, `${JSON.stringify(usage)}\n`))
      .catch(() => {});
  }, 5000);
}

/** Dòng chữ hiện ở status line của Claude Code */
function statusText(): string {
  if (!usage) return '';
  const parts = [usage.model ?? ''];
  if (usage.fiveHour) parts.push(`phiên ${Math.round(usage.fiveHour.usedPercent)}%`);
  if (usage.sevenDay) parts.push(`tuần ${Math.round(usage.sevenDay.usedPercent)}%`);
  return parts.filter(Boolean).join(' · ');
}

async function saveAgentSettings(): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = `${SETTINGS_FILE}.tmp`;
  await writeFile(tmp, `${JSON.stringify(agentSettings, null, 2)}\n`);
  await rename(tmp, SETTINGS_FILE);
}

/** Thêm vào ngữ cảnh của Claude khi người dùng gửi prompt (chỉ trong terminal của web-tool) */
const PLAN_REMINDER =
  'Người dùng đang theo dõi tiến trình của bạn trên một pipeline trong web-tool và muốn thấy kế hoạch ngay từ đầu. ' +
  'Với MỌI yêu cầu mà bạn sẽ dùng công cụ để làm (tìm, đọc, sửa code, chạy lệnh…), kể cả việc sửa nhỏ, ' +
  'hãy khai báo toàn bộ các bước TRƯỚC lần gọi công cụ đầu tiên: 2–7 bước, mỗi bước một câu ngắn tiếng Việt ' +
  '(vd. "Tìm chỗ hiển thị header", "Sửa Edit.cshtml", "Kiểm tra lại"). ' +
  'Nếu bạn có công cụ TodoWrite hoặc TaskCreate thì dùng nó (giữ đúng một bước in_progress, đánh dấu completed ngay khi xong). ' +
  'Nếu không có, chạy lệnh Bash: wt-plan -t "Tên ngắn của cả việc" "Bước 1" "Bước 2" "Bước 3" (bước 1 tự thành đang làm); ' +
  'khi bắt đầu bước N chạy riêng lệnh: wt-step N; khi xong hết chạy: wt-step done. ' +
  'Mỗi lệnh wt-plan / wt-step chạy riêng một mình, không ghép với lệnh khác; web-tool tự cho phép, không cần hỏi người dùng. ' +
  'Chỉ bỏ qua khi bạn trả lời ngay mà không dùng công cụ nào. Không nhắc lại lời dặn này với người dùng.';

/** Nhắc lần hai, khi agent đã bắt tay làm mà chưa khai kế hoạch */
const PLAN_NUDGE =
  'Bạn chưa khai báo kế hoạch cho pipeline của người dùng. Trước khi gọi công cụ tiếp theo, hãy chạy riêng lệnh ' +
  'wt-plan "Bước 1" "Bước 2" … với các bước của cả việc này (gồm cả bước vừa làm), rồi wt-step N khi sang bước N, ' +
  'wt-step done khi xong (hoặc dùng TodoWrite/TaskCreate nếu có). Không nhắc lại lời dặn này với người dùng.';

/** Agent định dừng mà danh sách bước còn dở: chặn Stop một lần để nó cập nhật cho khớp */
const STOP_NUDGE =
  'Danh sách bước trên pipeline của người dùng chưa khớp với việc bạn đã làm (còn bước chưa đánh dấu xong). ' +
  'Nếu đã làm xong hết, chạy riêng lệnh: wt-step done (hoặc đánh dấu completed bằng TodoWrite/TaskUpdate nếu bạn dùng công cụ đó), ' +
  'rồi dừng, không cần nói lại kết quả. Nếu còn dở vì đang chờ người dùng trả lời hoặc quyết định, ' +
  'chạy wt-step N cho đúng bước đang dừng rồi dừng. Không nhắc lại lời dặn này với người dùng.';

function settingsFile(): string {
  const dir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(dir, 'settings.json');
}

type HookEntry = { type?: string; command?: string; [key: string]: unknown };
type HookGroup = { matcher?: string; hooks?: HookEntry[]; [key: string]: unknown };
type Settings = { hooks?: Record<string, HookGroup[]>; statusLine?: { command?: unknown; [key: string]: unknown }; [key: string]: unknown };

/** Status line trong settings.json: của web-tool, của người dùng (không đụng tới), hay chưa có */
function statusLineOwner(settings: Settings): 'ours' | 'other' | 'none' {
  const command = settings.statusLine?.command;
  if (!settings.statusLine) return 'none';
  return typeof command === 'string' && command.includes(HOOK_MARK) ? 'ours' : 'other';
}

async function readSettings(): Promise<Settings> {
  try {
    const parsed = JSON.parse(await readFile(settingsFile(), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(`Không đọc được ${settingsFile()}: ${(err as Error).message}`);
  }
}

async function writeSettings(settings: Settings): Promise<void> {
  const file = settingsFile();
  await mkdir(path.dirname(file), { recursive: true });
  // Sao lưu bản trước khi sửa (chỉ giữ bản gần nhất)
  await copyFile(file, `${file}.web-tool.bak`).catch(() => {});
  const tmp = `${file}.web-tool.tmp`;
  await writeFile(tmp, `${JSON.stringify(settings, null, 2)}\n`);
  await rename(tmp, file);
}

const isOurs = (hook: HookEntry) => typeof hook.command === 'string' && hook.command.includes(HOOK_MARK);

/** Bỏ hook của web-tool, giữ nguyên mọi hook khác */
function withoutOurHooks(settings: Settings): Settings {
  if (!settings.hooks) return settings;
  const hooks: Record<string, HookGroup[]> = {};
  for (const [event, groups] of Object.entries(settings.hooks)) {
    if (!Array.isArray(groups)) {
      hooks[event] = groups;
      continue;
    }
    const kept = groups
      .map((g) => (Array.isArray(g.hooks) ? { ...g, hooks: g.hooks.filter((h) => !isOurs(h)) } : g))
      .filter((g) => !Array.isArray(g.hooks) || g.hooks.length > 0);
    if (kept.length > 0) hooks[event] = kept;
  }
  const { hooks: _old, ...rest } = settings;
  return Object.keys(hooks).length > 0 ? { ...rest, hooks } : rest;
}

/** Sự kiện đã có hook của web-tool; current = đúng bản lệnh hiện tại (không phải bản cũ) */
function installedEvents(settings: Settings, current = false): string[] {
  return HOOK_EVENTS.filter((event) => {
    const groups = settings.hooks?.[event];
    return (
      Array.isArray(groups) &&
      groups.some(
        (g) => Array.isArray(g.hooks) && g.hooks.some((h) => isOurs(h) && (!current || h.command === HOOK_COMMAND)),
      )
    );
  });
}

async function hookStatus() {
  const settings = await readSettings();
  const any = installedEvents(settings).length;
  const current = installedEvents(settings, true).length;
  return {
    installed: current === HOOK_EVENTS.length,
    // Có hook của web-tool nhưng thiếu sự kiện hoặc là bản cũ: cần cài lại
    partial: any > 0 && current < HOOK_EVENTS.length,
    statusLine: statusLineOwner(settings),
    settingsFile: settingsFile(),
  };
}

/** Nhận sự kiện từ hook. Đặt ngoài /api: curl trong hook không gửi Origin nên không qua được apiGuard. */
export function createAgentHookRouter(): Router {
  const router = Router();
  router.post('/', express.json({ limit: '10mb' }), async (req, res) => {
    // Chỉ nhận từ chính máy này, và phải có token của một phiên terminal đang mở
    const token = req.get('x-web-tool-token') ?? '';
    const event = (req.body ?? {}) as HookEvent;
    // Định dừng mà danh sách bước còn dở: chặn lại một lần (không áp Stop, agent vẫn đang chạy)
    if (isLoopbackHost(req) && agentSettings.askForPlan && needsStopNudge(agentStateFor(token), event)) {
      agentStateFor(token, { stopNudged: true });
      res.json({ decision: 'block', reason: STOP_NUDGE });
      return;
    }
    // Yêu cầu nhiều việc ở phiên chính: chặn prompt, hiện thẻ chọn cách chạy trong terminal (AGT-10).
    // Xét trước applyAgentEvent để prompt bị chặn không làm trạng thái thành "đang chạy".
    const prompt = (event as { prompt?: unknown }).prompt;
    if (
      isLoopbackHost(req) &&
      agentSettings.splitRequests &&
      event.hook_event_name === 'UserPromptSubmit' &&
      !isTaskNotification(event) &&
      typeof prompt === 'string'
    ) {
      const sessionId = sessionIdForToken(token);
      const reason = sessionId ? await intercept(sessionId, prompt, typeof event.cwd === 'string' ? event.cwd : '').catch(() => null) : null;
      if (reason) {
        res.json({ decision: 'block', reason });
        return;
      }
    }
    if (!isLoopbackHost(req) || !applyAgentEvent(token, event)) {
      res.status(403).json({ error: 'forbidden' });
      return;
    }
    // Agent bắt tay làm mà chưa khai kế hoạch: nhắc thêm một lần, ngay sau việc đầu tiên
    if (agentSettings.askForPlan && needsPlanNudge(agentStateFor(token), event)) {
      agentStateFor(token, { planNudged: true });
      res.json({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: PLAN_NUDGE } });
      return;
    }
    // Agent song song đang chờ duyệt kế hoạch: chưa cho sửa file (quy trình, AGT-07)
    if (event.hook_event_name === 'PreToolUse') {
      const sessionId = sessionIdForToken(token);
      const reason = sessionId ? planGuard(sessionId, (event as { tool_name?: string }).tool_name) : null;
      if (reason) {
        res.json({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
        return;
      }
    }
    // Lệnh khai kế hoạch wt-plan / wt-step: cho chạy luôn, không hỏi quyền người dùng
    if (event.hook_event_name === 'PreToolUse' && planCommand(event)) {
      res.json({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'allow',
          permissionDecisionReason: 'Lệnh khai tiến trình của web-tool',
        },
      });
      return;
    }
    // Thân trả lời được hook in ra và Claude Code đọc làm kết quả hook: chỉ UserPromptSubmit có nội dung
    if (event.hook_event_name === 'UserPromptSubmit' && agentSettings.askForPlan && !isTaskNotification(event)) {
      res.json({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: PLAN_REMINDER } });
      return;
    }
    res.status(200).end();
  });
  // Script cổng test của quy trình (.claude/harness/stop-gate.sh) báo kết quả; thân là output test
  router.post('/gate', express.text({ limit: '2mb', type: '*/*' }), (req, res) => {
    const sessionId = isLoopbackHost(req) ? sessionIdForToken(req.get('x-web-tool-token') ?? '') : null;
    if (!sessionId) {
      res.status(403).end();
      return;
    }
    const result = String(req.get('x-gate-result') ?? '');
    const attempt = Number(req.get('x-gate-attempt')) || 0;
    void onGateReport(sessionId, result, attempt, typeof req.body === 'string' ? req.body : '').catch(() => false);
    res.status(200).end();
  });
  // Status line: nhận mức sử dụng gói, trả lại dòng chữ để Claude Code hiện
  router.post('/status', express.json({ limit: '1mb' }), (req, res) => {
    if (!isLoopbackHost(req) || !hasAgentToken(req.get('x-web-tool-token') ?? '')) {
      res.status(403).end();
      return;
    }
    updateUsage((req.body ?? {}) as Record<string, unknown>);
    res.type('text/plain').send(statusText());
  });
  // JSON hỏng hay quá lớn: trả lời ngay, không để hook phải chờ
  router.use((_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({});
  });
  return router;
}

/** Xem / cài / gỡ hook trong settings.json của Claude Code (qua apiGuard như các API khác) */
export function createAgentApiRouter(): Router {
  const router = Router();
  const handle =
    (fn: () => Promise<unknown>) =>
    async (_req: express.Request, res: express.Response) => {
      try {
        res.json(await fn());
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
      }
    };

  router.get('/hooks', handle(hookStatus));

  // Xoá lịch sử tiến trình của một tab terminal (theo id phiên phía server)
  router.delete('/history/:session', (req, res) => {
    if (clearAgentHistory(req.params.session)) res.json({ ok: true });
    else res.status(404).json({ error: 'Không tìm thấy phiên terminal' });
  });

  // Trạng thái agent của một phiên (màn Xem trước theo dõi Claude đang sửa góp ý)
  router.get('/state/:session', (req, res) => {
    const agent = agentStateOf(req.params.session);
    if (agent === undefined) res.status(404).json({ error: 'Không tìm thấy phiên terminal' });
    else res.json({ agent });
  });

  router.get('/usage', handle(async () => ({ usage })));
  router.get('/shells', handle(async () => ({ shells: await listShells(), loginShell: process.env.SHELL ?? null })));

  router.get('/settings', handle(async () => agentSettings));
  router.put('/settings', async (req, res) => {
    const body = (req.body ?? {}) as Partial<AgentSettings>;
    if (typeof body.askForPlan === 'boolean') agentSettings = { ...agentSettings, askForPlan: body.askForPlan };
    if (typeof body.splitRequests === 'boolean') agentSettings = { ...agentSettings, splitRequests: body.splitRequests };
    if (body.fireworks !== undefined) agentSettings = { ...agentSettings, fireworks: cleanFireworks(body.fireworks, agentSettings.fireworks) };
    if (typeof body.shell === 'string') {
      if (body.shell && !(await listShells()).includes(body.shell)) {
        res.status(400).json({ error: 'Shell không có trong /etc/shells' });
        return;
      }
      agentSettings = { ...agentSettings, shell: body.shell };
      setPreferredShell(body.shell);
    }
    try {
      await saveAgentSettings();
      res.json(agentSettings);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post(
    '/hooks',
    handle(async () => {
      const settings = withoutOurHooks(await readSettings());
      const hooks = { ...(settings.hooks ?? {}) };
      for (const event of HOOK_EVENTS) {
        const group: HookGroup = { hooks: [{ type: 'command', command: HOOK_COMMAND, timeout: 5 }] };
        if (TOOL_EVENTS.has(event)) group.matcher = '*';
        hooks[event] = [...(Array.isArray(hooks[event]) ? hooks[event] : []), group];
      }
      await writeSettings({ ...settings, hooks });
      return hookStatus();
    }),
  );

  // Status line: chỉ cài khi chưa có status line nào, không ghi đè cái người dùng tự đặt
  router.post(
    '/statusline',
    handle(async () => {
      const settings = await readSettings();
      if (statusLineOwner(settings) === 'other') {
        throw new Error('Claude Code đã có status line riêng của bạn, web-tool không ghi đè.');
      }
      await writeSettings({ ...settings, statusLine: { type: 'command', command: STATUS_COMMAND, padding: 0 } });
      return hookStatus();
    }),
  );

  router.delete(
    '/statusline',
    handle(async () => {
      const settings = await readSettings();
      if (statusLineOwner(settings) === 'ours') {
        const { statusLine: _old, ...rest } = settings;
        await writeSettings(rest);
      }
      return hookStatus();
    }),
  );

  router.delete(
    '/hooks',
    handle(async () => {
      const settings = await readSettings();
      if (installedEvents(settings).length > 0) await writeSettings(withoutOurHooks(settings));
      return hookStatus();
    }),
  );

  return router;
}
