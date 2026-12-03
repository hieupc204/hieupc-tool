import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Router } from 'express';
import { estimateCost } from '../shared/pricing.ts';
import { readRepos } from './repos.ts';
import { runningClaudeSessions } from './terminal.ts';
import { loadPrices, onPricesChanged } from './pricing.ts';
import { repoColors, repoOf } from './tokenUsage.ts';

// Log phiên: đọc transcript Claude Code (~/.claude/projects/<thư-mục>/<phiên>.jsonl), tách mỗi phiên thành các
// lượt INPUT → TOOL → (HỎI BẠN) → OUTPUT, kèm token / chi phí từng lượt. Transcript của subagent nằm ở
// <phiên>/subagents/agent-<id>.jsonl và được tính vào lượt đã gọi subagent đó.
// Định dạng do Claude Code ghi và có thể đổi giữa các bản: dòng lạ hoặc hỏng thì bỏ qua, không làm hỏng cả phiên.

const projectsDir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');

/** 8 màu repo cố định (theo tổng token toàn thời gian), ngoài top 8 là xám */

const MAX_TOOL_LINES = 200;
const MAX_TOOL_CHARS = 20_000;
/** Mỗi output tool chỉ giữ chừng này ký tự để tìm kiếm (giới hạn bộ nhớ) */
const SEARCH_TOOL_CHARS = 4_000;

export interface Usage {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  /** null = có model không có trong bảng giá */
  costUsd: number | null;
}

export interface LogTool {
  id: string;
  name: string;
  args: string;
  output: string;
  /** Output đã bị cắt bớt (xem đủ qua API riêng) */
  truncated: boolean;
  isError: boolean;
  /** Chưa có kết quả (đang chạy / chờ quyền / bị ngắt) */
  pending: boolean;
  ms: number | null;
}

export interface LogAsk {
  question: string;
  /** Câu trả lời; không có = chưa trả lời */
  answer?: string;
}

export interface LogTurn {
  at: number;
  durationMs: number;
  input: string;
  /** Input là slash command (/compact, /model…) */
  isCommand: boolean;
  /** Người dùng ngắt lượt này */
  interrupted: boolean;
  tools: LogTool[];
  asks: LogAsk[];
  output: string;
  usage: Usage;
}

export type SessionStatus = 'ok' | 'err' | 'wait' | 'stop' | 'run';

export interface LogSessionSummary {
  id: string;
  repo: string;
  repoName: string;
  /** Repo có trong danh sách REPO ĐÃ LƯU */
  repoSaved: boolean;
  cwd: string;
  branch: string;
  model: string;
  /** Tên Claude Code tự đặt cho phiên */
  title: string;
  start: number;
  end: number;
  status: SessionStatus;
  firstInput: string;
  turns: number;
  usage: Usage;
  toolCount: number;
  toolErrors: number;
}

export interface LogSession extends LogSessionSummary {
  turnsDetail: LogTurn[];
}

// ---- Đọc và tách lượt ----

type Json = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});

/** Khối text do Claude Code tự chèn vào câu người dùng gõ: bỏ đi khi hiện input */
const INJECTED_BLOCKS = /<(ide_opened_file|ide_selection|system-reminder|local-command-caveat)>[\s\S]*?<\/\1>/g;

/** Nội dung text của một message (chuỗi, hoặc mảng khối text) */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => {
      const block = obj(b);
      if (block.type === 'text') return str(block.text);
      if (block.type === 'image') return '[ảnh]';
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

/** Mã màu / điều khiển của terminal (ANSI) trong output lệnh */
// biome-ignore lint/suspicious/noControlCharactersInRegex: cần khớp ký tự ESC
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(?:\x07|\x1b\\)/g;

/** Output của tool_result: chuỗi, hoặc mảng khối text / ảnh */
function resultText(content: unknown): string {
  return rawResultText(content).replace(ANSI, '');
}

function rawResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => {
      const block = obj(b);
      if (block.type === 'text') return str(block.text);
      if (block.type === 'image') return '[ảnh]';
      return '';
    })
    .join('\n');
}

const relPath = (file: string, cwd: string) => {
  if (!file) return '';
  if (cwd && file.startsWith(`${cwd}/`)) return file.slice(cwd.length + 1);
  const home = os.homedir();
  return file.startsWith(`${home}/`) ? `~/${file.slice(home.length + 1)}` : file;
};

const oneLine = (s: string, max = 400) => {
  const t = s.replace(/\s*\n\s*/g, ' ⏎ ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

/** Tham số tool hiện trên một dòng, theo từng loại tool */
function toolArgs(name: string, input: Json, cwd: string): string {
  switch (name) {
    case 'Bash':
      return oneLine(str(input.command));
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
      return relPath(str(input.file_path), cwd);
    case 'NotebookEdit':
      return relPath(str(input.notebook_path), cwd);
    case 'Grep': {
      const parts = [JSON.stringify(str(input.pattern))];
      if (input.type) parts.push(`--type ${str(input.type)}`);
      if (input.glob) parts.push(`--glob ${str(input.glob)}`);
      if (input.path) parts.push(relPath(str(input.path), cwd));
      return parts.join(' ');
    }
    case 'Glob':
      return [str(input.pattern), input.path ? relPath(str(input.path), cwd) : ''].filter(Boolean).join(' ');
    case 'Task':
    case 'Agent':
      return `subagent ${str(input.subagent_type) || 'general-purpose'}: ${oneLine(str(input.description), 200)}`;
    case 'WebFetch':
      return str(input.url);
    case 'WebSearch':
      return str(input.query);
    case 'Skill':
      return [str(input.skill), oneLine(str(input.args), 200)].filter(Boolean).join(' ');
    default: {
      // Tool khác (MCP…): tham số đầu tiên là chuỗi, không có thì JSON gọn
      const first = Object.values(input).find((v) => typeof v === 'string');
      if (typeof first === 'string') return oneLine(first, 300);
      const json = JSON.stringify(input);
      return json && json !== '{}' ? oneLine(json, 300) : '';
    }
  }
}

/** Diff -/+ từ tham số Edit (old_string → new_string) */
function editDiff(input: Json): string {
  const edits = Array.isArray(input.edits) ? input.edits.map(obj) : [input];
  return edits
    .map((e) => {
      const minus = str(e.old_string)
        .split('\n')
        .map((l) => `- ${l}`);
      const plus = str(e.new_string)
        .split('\n')
        .map((l) => `+ ${l}`);
      return [...minus, ...plus].join('\n');
    })
    .join('\n…\n');
}

const countLines = (s: string) => (s ? s.split('\n').length : 0);

/** Cắt output dài: tối đa 200 dòng / 20.000 ký tự */
function clipOutput(text: string): { output: string; truncated: boolean } {
  let out = text;
  let truncated = false;
  const lines = out.split('\n');
  if (lines.length > MAX_TOOL_LINES) {
    out = lines.slice(0, MAX_TOOL_LINES).join('\n');
    truncated = true;
  }
  if (out.length > MAX_TOOL_CHARS) {
    out = out.slice(0, MAX_TOOL_CHARS);
    truncated = true;
  }
  return { output: out, truncated };
}

/** Câu trả lời AskUserQuestion: lấy phần sau dấu = trong `"câu hỏi"="trả lời"` */
function askAnswer(text: string): string {
  const answers = [...text.matchAll(/"[^"]*"="([^"]*)"/g)].map((m) => m[1]);
  if (answers.length) return answers.join(' · ');
  return oneLine(text, 300);
}

interface TokenEntry {
  turn: number;
  model: string;
  in: number;
  out: number;
  cw5: number;
  cw1: number;
  cr: number;
}

const emptyUsage = (): Usage => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0, costUsd: 0 });

function addTokens(u: Usage, t: TokenEntry): void {
  u.input += t.in;
  u.output += t.out;
  u.cacheWrite += t.cw5 + t.cw1;
  u.cacheRead += t.cr;
  const cost = estimateCost(t.model, { in: t.in, out: t.out, cw5: t.cw5, cw1: t.cw1, cr: t.cr });
  u.costUsd = u.costUsd == null || cost == null ? null : u.costUsd + cost;
}

interface WorkTurn extends LogTurn {
  /** Giờ của dòng cuối thuộc lượt */
  lastAt: number;
  /** tool_use_id → tool, để ghép kết quả */
  toolIndex: Map<string, { tool: LogTool; startedAt: number; name: string; input: Json; full: string }>;
  askIds: Map<string, LogAsk>;
}

interface ParseResult {
  session: LogSession;
  /** Văn bản để tìm kiếm (chữ thường) */
  search: string;
  /** Output đầy đủ của tool bị cắt: id → text */
  fullOutputs: Map<string, string>;
}

async function eachLine(file: string, fn: (d: Json) => void): Promise<number> {
  let bad = 0;
  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    let d: unknown;
    try {
      d = JSON.parse(line);
    } catch {
      // Dòng đang ghi dở (cuối file) hoặc hỏng
      bad++;
      continue;
    }
    if (d && typeof d === 'object') fn(d as Json);
  }
  return bad;
}

const tsOf = (d: Json) => {
  const t = Date.parse(str(d.timestamp));
  return Number.isFinite(t) ? t : null;
};

async function parseSession(file: string, subagentFiles: string[]): Promise<ParseResult> {
  const id = path.basename(file, '.jsonl');
  const turns: WorkTurn[] = [];
  const tokens = new Map<string, TokenEntry>();
  const agentTurn = new Map<string, number>(); // agentId của subagent → lượt gọi nó
  const fullOutputs = new Map<string, string>();
  const models = new Map<string, number>();
  let cwd = '';
  let branch = '';
  let title = '';
  let start = 0;
  let end = 0;
  let lastAssistantText: { turn: number; text: string } | null = null;

  const current = () => turns.at(-1);
  const newTurn = (at: number, input: string, isCommand: boolean) => {
    turns.push({
      at,
      lastAt: at,
      durationMs: 0,
      input,
      isCommand,
      interrupted: false,
      tools: [],
      asks: [],
      output: '',
      usage: emptyUsage(),
      toolIndex: new Map(),
      askIds: new Map(),
    });
  };

  const recordTokens = (d: Json, msg: Json, turnIdx: number) => {
    const usage = obj(msg.usage);
    const model = str(msg.model);
    if (!msg.id || !Object.keys(usage).length || model === '<synthetic>') return;
    const cache = obj(usage.cache_creation);
    const cwTotal = num(usage.cache_creation_input_tokens);
    const cw1 = num(cache.ephemeral_1h_input_tokens);
    const entry: TokenEntry = {
      turn: turnIdx,
      model: usage.speed === 'fast' ? `${model} fast` : model,
      in: num(usage.input_tokens),
      out: num(usage.output_tokens),
      cw1,
      cw5: Math.max(0, cwTotal - cw1),
      cr: num(usage.cache_read_input_tokens),
    };
    // Một câu trả lời ghi thành nhiều dòng (mỗi khối một dòng) cùng message.id: chỉ tính một lần, giữ bản đủ nhất
    const key = `${str(msg.id)}:${str(d.requestId)}`;
    const prev = tokens.get(key);
    if (prev && prev.out >= entry.out) return;
    tokens.set(key, prev ? { ...entry, turn: prev.turn } : entry);
    if (model) models.set(model, (models.get(model) ?? 0) + 1);
  };

  await eachLine(file, (d) => {
    const type = d.type;
    if (type === 'ai-title' && typeof d.aiTitle === 'string') title = d.aiTitle;
    if (type !== 'user' && type !== 'assistant') return;
    const at = tsOf(d);
    if (at == null) return;
    if (typeof d.cwd === 'string' && d.cwd) cwd ||= d.cwd;
    if (typeof d.gitBranch === 'string' && d.gitBranch && d.gitBranch !== 'HEAD') branch = d.gitBranch;
    const msg = obj(d.message);
    const content = msg.content;
    const side = d.isSidechain === true;
    start ||= at;
    end = Math.max(end, at);

    if (type === 'user' && !side) {
      const blocks = Array.isArray(content) ? content.map(obj) : [];
      const results = blocks.filter((b) => b.type === 'tool_result');
      // Kết quả tool: ghép vào tool_use cùng id
      for (const r of results) {
        const toolId = str(r.tool_use_id);
        for (let i = turns.length - 1; i >= 0; i--) {
          const turn = turns[i];
          const ask = turn.askIds.get(toolId);
          if (ask) {
            const text = resultText(r.content);
            ask.answer = r.is_error === true ? 'Bạn đã bỏ qua câu hỏi' : askAnswer(text);
            turn.lastAt = Math.max(turn.lastAt, at);
            break;
          }
          const hit = turn.toolIndex.get(toolId);
          if (!hit) continue;
          const text = resultText(r.content);
          const isError = r.is_error === true;
          let shown = text;
          if (!isError && (hit.name === 'Edit' || hit.name === 'MultiEdit')) shown = editDiff(hit.input);
          else if (!isError && hit.name === 'Read') shown = `(${countLines(text)} dòng)`;
          else if (!isError && hit.name === 'Write') shown = `(+${countLines(str(hit.input.content))} dòng)`;
          const clipped = clipOutput(shown);
          hit.tool.output = clipped.output;
          hit.tool.truncated = clipped.truncated;
          if (clipped.truncated) fullOutputs.set(toolId, shown);
          hit.tool.isError = isError;
          hit.tool.pending = false;
          hit.tool.ms = Math.max(0, at - hit.startedAt);
          hit.full = shown.slice(0, SEARCH_TOOL_CHARS);
          // Subagent: nhớ agentId để tính token của transcript subagent vào lượt này
          const agentId = str(obj(d.toolUseResult).agentId);
          if (agentId) agentTurn.set(agentId, i);
          turn.lastAt = Math.max(turn.lastAt, at);
          break;
        }
      }
      if (results.length) return;
      if (d.isMeta === true) return;

      const raw = textOf(content);
      // Nội dung dán vào: bỏ thẻ <pasted_content id="…">, giữ phần nội dung
      const text = raw
        .replace(INJECTED_BLOCKS, '')
        .replace(/<\/?pasted_content(?: id="[^"]*")?>/g, '')
        .trim();
      if (!text) return;
      // Người dùng ngắt: đánh dấu lượt đang chạy, không mở lượt mới
      if (/^\[Request interrupted by user/.test(text)) {
        const turn = current();
        if (turn) {
          turn.interrupted = true;
          turn.lastAt = Math.max(turn.lastAt, at);
        }
        return;
      }
      // Subagent / shell nền xong: agent làm tiếp lượt cũ
      if (text.startsWith('<task-notification>')) return;
      // Kết quả của slash command: làm output cho lượt lệnh vừa gõ
      const stdout = /^<local-command-stdout>([\s\S]*)<\/local-command-stdout>$/.exec(text);
      if (stdout) {
        const turn = current();
        if (turn?.isCommand) {
          turn.output = stdout[1].trim() || turn.output;
          turn.lastAt = Math.max(turn.lastAt, at);
        }
        return;
      }
      if (text.startsWith('<local-command-stderr>')) return;
      const command = /<command-name>([^<]*)<\/command-name>/.exec(text);
      if (command) {
        const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1]?.trim() ?? '';
        newTurn(at, `${command[1].trim()}${args ? ` ${args}` : ''}`, true);
        return;
      }
      newTurn(at, text, false);
      return;
    }

    if (type !== 'assistant') return;
    // Dòng trước lượt đầu tiên (hiếm): gom vào một lượt rỗng
    if (!turns.length) newTurn(at, '', false);
    const turnIdx = turns.length - 1;
    const turn = turns[turnIdx];
    turn.lastAt = Math.max(turn.lastAt, at);
    recordTokens(d, msg, turnIdx);
    if (side || !Array.isArray(content)) return;
    for (const b of content.map(obj)) {
      if (b.type === 'text' && str(b.text).trim()) {
        lastAssistantText = { turn: turnIdx, text: str(b.text).trim() };
        turn.output = lastAssistantText.text;
      } else if (b.type === 'tool_use') {
        const toolId = str(b.id);
        const name = str(b.name) || 'tool';
        const input = obj(b.input);
        if (name === 'AskUserQuestion') {
          const qs = Array.isArray(input.questions) ? input.questions.map(obj) : [];
          const question = qs.map((q) => str(q.question)).filter(Boolean).join('\n') || 'Agent hỏi bạn';
          const ask: LogAsk = { question };
          turn.asks.push(ask);
          turn.askIds.set(toolId, ask);
          continue;
        }
        const tool: LogTool = {
          id: toolId,
          name,
          args: toolArgs(name, input, cwd),
          output: '',
          truncated: false,
          isError: false,
          pending: true,
          ms: null,
        };
        turn.tools.push(tool);
        turn.toolIndex.set(toolId, { tool, startedAt: at, name, input, full: '' });
      }
    }
  });

  // Transcript của subagent: token tính vào lượt đã gọi subagent (không rõ thì lượt cuối)
  for (const sub of subagentFiles) {
    const agentId = /agent-([^/.]+)\.jsonl$/.exec(sub)?.[1] ?? '';
    const turnIdx = agentTurn.get(agentId) ?? Math.max(0, turns.length - 1);
    if (!turns.length) break;
    await eachLine(sub, (d) => {
      if (d.type !== 'assistant') return;
      recordTokens(d, obj(d.message), turnIdx);
    }).catch(() => 0);
  }

  // Token / chi phí theo lượt và cả phiên
  const total = emptyUsage();
  for (const entry of tokens.values()) {
    const turn = turns[entry.turn];
    if (turn) addTokens(turn.usage, entry);
    addTokens(total, entry);
  }

  const detail: LogTurn[] = turns.map(({ toolIndex: _t, askIds: _a, lastAt, ...t }) => ({
    ...t,
    durationMs: Math.max(0, lastAt - t.at),
  }));
  const last = detail.at(-1);
  const lastTool = last?.tools.at(-1);
  let status: SessionStatus = 'ok';
  if (last?.asks.some((a) => a.answer === undefined) && !last.output) status = 'wait';
  else if (last && (last.interrupted || (!last.output && !last.isCommand))) status = 'stop';
  else if (lastTool?.isError) status = 'err';

  const toolCount = detail.reduce((n, t) => n + t.tools.length, 0);
  const toolErrors = detail.reduce((n, t) => n + t.tools.filter((x) => x.isError).length, 0);
  const firstInput = detail.find((t) => t.input)?.input ?? '';
  const model = [...models.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';

  const search = turns
    .map((t) =>
      [t.input, t.output, ...t.asks.map((a) => `${a.question} ${a.answer ?? ''}`), ...[...t.toolIndex.values()].map((x) => `${x.tool.args} ${x.full}`)].join(
        '\n',
      ),
    )
    .join('\n')
    .toLowerCase();

  return {
    session: {
      id,
      repo: '',
      repoName: '',
      repoSaved: false,
      cwd,
      branch,
      model,
      title,
      start,
      end,
      status,
      firstInput,
      turns: detail.length,
      usage: total,
      toolCount,
      toolErrors,
      turnsDetail: detail,
    },
    search,
    fullOutputs,
  };
}

// ---- Danh sách phiên và cache ----

interface CacheEntry {
  key: string;
  file: string;
  summary: LogSessionSummary;
  search: string;
}

/** id phiên → bản tóm tắt; key = (mtime, size) của file phiên và các file subagent */
const cache = new Map<string, CacheEntry>();
/** Vài phiên vừa mở gần đây: giữ đủ chi tiết */
const details = new Map<string, { key: string; result: ParseResult }>();
const MAX_DETAILS = 4;
// Đổi bảng giá: chi phí đã tính trong cache không còn đúng, đọc lại hết ở lần quét sau
onPricesChanged(() => {
  cache.clear();
  details.clear();
  scannedAt = 0; // Lần gọi tới quét lại ngay, không trả danh sách rỗng
});
let scanning: Promise<void> | null = null;
let scannedAt = 0;

async function subagentFilesOf(file: string): Promise<string[]> {
  const dir = path.join(path.dirname(file), path.basename(file, '.jsonl'), 'subagents');
  try {
    return (await readdir(dir)).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

async function fileKey(file: string, subs: string[]): Promise<string> {
  const parts: string[] = [];
  for (const f of [file, ...subs]) {
    try {
      const s = await stat(f);
      parts.push(`${s.mtimeMs}:${s.size}`);
    } catch {
      parts.push('x');
    }
  }
  return parts.join('|');
}

/** Gắn repo: thư mục gốc git (worktree tính vào repo chính); khớp REPO ĐÃ LƯU thì lấy tên đã lưu */
async function withRepo(session: LogSession, saved: { name: string; path: string }[]): Promise<void> {
  const root = session.cwd ? await repoOf(session.cwd) : '';
  session.repo = root || '(không rõ)';
  const match = saved
    .filter((r) => session.cwd === r.path || session.cwd.startsWith(`${r.path}/`) || root === r.path)
    .sort((a, b) => b.path.length - a.path.length)[0];
  session.repoName = match?.name ?? (path.basename(root || session.cwd) || '(không rõ)');
  session.repoSaved = Boolean(match);
}

async function scan(): Promise<void> {
  await loadPrices();
  const root = projectsDir();
  let dirs: string[] = [];
  try {
    dirs = (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => path.join(root, d.name));
  } catch {
    dirs = [];
  }
  const saved = await readRepos().catch(() => []);
  const alive = new Set<string>();
  for (const dir of dirs) {
    let files: string[] = [];
    try {
      files = (await readdir(dir)).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(dir, f));
    } catch {
      continue;
    }
    for (const file of files) {
      const id = path.basename(file, '.jsonl');
      alive.add(id);
      try {
        const subs = await subagentFilesOf(file);
        const key = await fileKey(file, subs);
        const hit = cache.get(id);
        if (hit && hit.key === key && hit.file === file) continue;
        const result = await parseSession(file, subs);
        // Phiên không có câu trả lời nào (mở rồi thoát ngay): bỏ
        if (!result.session.turns || !result.session.end) {
          cache.delete(id);
          continue;
        }
        await withRepo(result.session, saved);
        const { turnsDetail: _d, ...summary } = result.session;
        cache.set(id, { key, file, summary, search: result.search });
      } catch (err) {
        console.error('[session-log]', file, err instanceof Error ? err.message : err);
      }
    }
  }
  for (const id of cache.keys()) if (!alive.has(id)) cache.delete(id);
  scannedAt = Date.now();
}

function scanOnce(): Promise<void> {
  scanning ??= scan().finally(() => {
    scanning = null;
  });
  return scanning;
}

async function ensureFresh(force = false): Promise<void> {
  if (force || Date.now() - scannedAt > 5_000) await scanOnce();
}

/** Trạng thái "đang chạy" lấy từ tab terminal đang chạy agent ở phiên đó */
function liveStatus(summary: LogSessionSummary, running: Map<string, string>): SessionStatus {
  const live = running.get(summary.id);
  if (live === 'waiting') return 'wait';
  if (live) return 'run';
  return summary.status;
}

async function sessionDetail(id: string): Promise<ParseResult | null> {
  const entry = cache.get(id);
  if (!entry) return null;
  const subs = await subagentFilesOf(entry.file);
  const key = await fileKey(entry.file, subs);
  const hit = details.get(id);
  if (hit && hit.key === key) {
    // Đưa lên cuối (mới dùng)
    details.delete(id);
    details.set(id, hit);
    return hit.result;
  }
  const result = await parseSession(entry.file, subs);
  const saved = await readRepos().catch(() => []);
  await withRepo(result.session, saved);
  details.set(id, { key, result });
  while (details.size > MAX_DETAILS) details.delete(details.keys().next().value as string);
  return result;
}

const localDay = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function createSessionLogRouter(): Router {
  const router = Router();

  // Danh sách phiên (mới nhất trước); q = tìm trong input, output, lệnh tool và output tool
  router.get('/', async (req, res) => {
    try {
      await ensureFresh(req.query.refresh === '1');
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const running = runningClaudeSessions() as Map<string, string>;
      const all = [...cache.values()].sort((a, b) => b.summary.end - a.summary.end);
      const items = all
        .filter((e) => !q || e.search.includes(q))
        .map((e) => ({ ...e.summary, status: liveStatus(e.summary, running) }));
      const repos = [...new Set(all.map((e) => e.summary.repo))];
      const today = localDay(Date.now());
      res.json({
        items,
        total: all.length,
        todayCount: all.filter((e) => localDay(e.summary.end) === today).length,
        colors: await repoColors(repos).catch(() => ({})),
        source: projectsDir(),
        scannedAt,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/:id', async (req, res) => {
    try {
      await ensureFresh();
      const result = await sessionDetail(req.params.id);
      if (!result) {
        res.status(404).json({ error: 'Không tìm thấy phiên' });
        return;
      }
      const running = runningClaudeSessions() as Map<string, string>;
      res.json({ ...result.session, status: liveStatus(result.session, running) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Output đầy đủ của một tool đã bị cắt
  router.get('/:id/tools/:toolId', async (req, res) => {
    try {
      const result = await sessionDetail(req.params.id);
      const output = result?.fullOutputs.get(req.params.toolId);
      if (output == null) {
        res.status(404).json({ error: 'Không có output đầy đủ' });
        return;
      }
      res.json({ output });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  return router;
}

/** Quét sẵn khi server khởi động để lần mở đầu tiên nhanh */
export function warmSessionLog(): void {
  void scanOnce().catch((err) => console.error('[session-log]', err));
}
