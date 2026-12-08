import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TaskDraft } from '../../shared/taskDraft.ts';
import { claudeRunner, extractJson } from './claudeRun.ts';
import { ParallelError, syncHooks } from './manager.ts';
import type { AgentRecord } from './queue.ts';

// Giao task từ Jira (AGT-06, mục 6.2). Token lưu ở data/jira.json trên máy người dùng (quyền 600),
// không bao giờ ghi vào repo và không trả về giao diện. Đồng bộ ngược: Agent bắt đầu → In Progress,
// chờ xem lại → In Review + bình luận, gộp xong → Done + worklog.

export interface JiraConfig {
  baseUrl: string;
  email: string;
  token: string;
  /** Đồng bộ trạng thái issue theo Agent */
  sync: boolean;
}

let configFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data/jira.json');
export function setJiraFile(file: string): void {
  configFile = file;
}

/** Gọi mạng, test thay bằng bản giả */
export const jiraHttp = { fetch: (url: string, init: RequestInit) => fetch(url, init) };

export async function readJiraConfig(): Promise<JiraConfig | null> {
  try {
    const raw = JSON.parse(await readFile(configFile, 'utf8'));
    if (raw && typeof raw.baseUrl === 'string' && typeof raw.token === 'string') {
      return { baseUrl: raw.baseUrl, email: String(raw.email ?? ''), token: raw.token, sync: raw.sync !== false };
    }
  } catch {
    // Chưa cấu hình
  }
  return null;
}

/** Cấu hình cho giao diện: không kèm token */
export async function publicJiraConfig() {
  const c = await readJiraConfig();
  return c ? { baseUrl: c.baseUrl, email: c.email, hasToken: Boolean(c.token), sync: c.sync } : null;
}

export async function saveJiraConfig(input: { baseUrl?: unknown; email?: unknown; token?: unknown; sync?: unknown }): Promise<void> {
  const prev = await readJiraConfig();
  let url: URL;
  try {
    url = new URL(String(input.baseUrl ?? ''));
  } catch {
    throw new ParallelError(400, 'Địa chỉ Jira không hợp lệ (vd. https://ten-cong-ty.atlassian.net)');
  }
  if (url.protocol !== 'https:') throw new ParallelError(400, 'Địa chỉ Jira phải là https');
  const token = typeof input.token === 'string' && input.token.trim() ? input.token.trim() : (prev?.token ?? '');
  if (!token) throw new ParallelError(400, 'Thiếu API token Jira');
  const config: JiraConfig = { baseUrl: url.origin, email: String(input.email ?? '').trim().slice(0, 200), token, sync: input.sync !== false };
  await mkdir(path.dirname(configFile), { recursive: true });
  const tmp = `${configFile}.tmp`;
  await writeFile(tmp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  await rename(tmp, configFile);
  await chmod(configFile, 0o600).catch(() => {});
}

async function call<T>(c: JiraConfig, method: string, api: string, body?: unknown): Promise<T> {
  // Jira Cloud: email + API token (Basic); Jira Server / Data Center: Personal Access Token (Bearer)
  const auth = c.email ? `Basic ${Buffer.from(`${c.email}:${c.token}`).toString('base64')}` : `Bearer ${c.token}`;
  let res: Response;
  try {
    res = await jiraHttp.fetch(`${c.baseUrl}${api}`, {
      method,
      headers: { Authorization: auth, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new ParallelError(502, `Không gọi được Jira: ${(err as Error).message}`);
  }
  if (res.status === 401 || res.status === 403) throw new ParallelError(403, 'Jira từ chối: kiểm tra email và API token');
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let msg = text.slice(0, 300);
    try {
      const j = JSON.parse(text);
      msg = [...(j.errorMessages ?? []), ...Object.values(j.errors ?? {})].join('; ') || msg;
    } catch {
      // Giữ nguyên chữ
    }
    throw new ParallelError(res.status === 400 ? 400 : 502, `Jira báo lỗi (${res.status}): ${msg}`);
  }
  return res.status === 204 ? (null as T) : ((await res.json()) as T);
}

/** Chữ thường từ mô tả dạng ADF (Jira Cloud v3) hoặc chuỗi (v2) */
export function adfText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (!node || typeof node !== 'object') return '';
  const n = node as { type?: string; text?: string; content?: unknown[] };
  if (n.type === 'text') return n.text ?? '';
  if (n.type === 'hardBreak') return '\n';
  const inner = (n.content ?? []).map(adfText).join('');
  switch (n.type) {
    case 'paragraph':
      return `${inner}\n`;
    case 'heading':
      return `\n## ${inner.trim()}\n`;
    case 'listItem':
      return `- ${inner.trim()}\n`;
    case 'taskItem':
      return `- [ ] ${inner.trim()}\n`;
    case 'codeBlock':
      return `\n\`\`\`\n${inner}\n\`\`\`\n`;
    default:
      return inner;
  }
}

/** Tách tiêu chí nghiệm thu khỏi mô tả: mục "Acceptance criteria" / "Tiêu chí", checklist, Given/When/Then */
export function splitAcceptance(text: string): { description: string; acceptance: string[] } {
  const lines = text.split('\n');
  const acceptance: string[] = [];
  const keep: string[] = [];
  let inAC = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^(#+\s*|\*\s*|h\d\.\s*)?(acceptance criteria|tiêu chí( nghiệm thu)?|ac)\b\s*:?\**$/i.test(line)) {
      inAC = true;
      continue;
    }
    if (inAC && /^#+\s|^h\d\./.test(line)) inAC = false;
    const item = /^(?:[-*•]|\d+[.)]|- \[[ x]\])\s*(.+)$/.exec(line)?.[1]?.replace(/^\[[ x]\]\s*/, '');
    if (inAC && item) acceptance.push(item.trim());
    else if (!inAC && /^- \[[ x]\]\s+/.test(line)) acceptance.push(line.replace(/^- \[[ x]\]\s+/, ''));
    else if (/^(given|khi|cho)\b.*\b(then|thì)\b/i.test(line)) acceptance.push(line);
    else if (!(inAC && !line)) keep.push(raw);
  }
  return { description: keep.join('\n').replace(/\n{3,}/g, '\n\n').trim(), acceptance };
}

/** Link (issue / epic / board có selectedIssue) hoặc JQL → JQL */
export function toJql(input: string): string {
  const s = input.trim();
  if (!s) throw new ParallelError(400, 'Dán link Jira hoặc JQL');
  if (/^https?:\/\//i.test(s)) {
    let url: URL;
    try {
      url = new URL(s);
    } catch {
      throw new ParallelError(400, 'Link Jira không hợp lệ');
    }
    const jql = url.searchParams.get('jql');
    if (jql) return jql;
    const key = /\/browse\/([A-Z][A-Z0-9]+-\d+)/.exec(url.pathname)?.[1] ?? url.searchParams.get('selectedIssue');
    if (key && /^[A-Z][A-Z0-9]+-\d+$/.test(key)) return `key = ${key} OR parent = ${key} OR "Epic Link" = ${key} ORDER BY key`;
    const sprint = /sprint=(\d+)/.exec(url.search)?.[1];
    if (sprint) return `sprint = ${sprint} ORDER BY key`;
    throw new ParallelError(400, 'Không đọc được issue / epic / sprint từ link này, thử dán JQL');
  }
  if (/^[A-Z][A-Z0-9]+-\d+$/.test(s)) return `key = ${s} OR parent = ${s} OR "Epic Link" = ${s} ORDER BY key`;
  return s;
}

interface JiraIssue {
  key: string;
  fields: {
    summary?: string;
    description?: unknown;
    issuetype?: { name?: string };
    status?: { name?: string };
    parent?: { key?: string; fields?: { summary?: string } };
    issuelinks?: { type?: { inward?: string }; inwardIssue?: { key?: string } }[];
    customfield_10016?: number;
  };
}

/** Lấy issue theo link / JQL, đổi thành task nháp */
export async function fetchIssues(input: string): Promise<{ tasks: TaskDraft[]; groups: { id: string; title: string }[]; jql: string }> {
  const c = await readJiraConfig();
  if (!c) throw new ParallelError(409, 'Chưa kết nối Jira');
  const jql = toJql(input);
  const fields = 'summary,description,issuetype,status,parent,issuelinks,customfield_10016';
  const data = await call<{ issues?: JiraIssue[] }>(
    c,
    'GET',
    `/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&maxResults=100&fields=${fields}`,
  );
  const issues = (data.issues ?? []).filter((i) => i.fields.issuetype?.name?.toLowerCase() !== 'epic' || (data.issues ?? []).length === 1);
  const groups = new Map<string, string>();
  const tasks = issues.map((i): TaskDraft => {
    const { description, acceptance } = splitAcceptance(adfText(i.fields.description));
    const group = i.fields.parent?.key ?? i.fields.issuetype?.name ?? 'Jira';
    groups.set(group, i.fields.parent?.fields?.summary ?? '');
    const points = Number(i.fields.customfield_10016);
    const deps = (i.fields.issuelinks ?? [])
      .filter((l) => /block/i.test(l.type?.inward ?? '') && l.inwardIssue?.key)
      .map((l) => l.inwardIssue!.key!);
    return {
      id: i.key,
      title: i.fields.summary ?? i.key,
      group,
      source: { kind: 'jira', ref: `${i.key} · ${i.fields.status?.name ?? ''}`.trim() },
      size: points >= 5 ? 'L' : points > 0 && points <= 2 ? 'S' : 'M',
      description,
      acceptance,
      files: [],
      dependsOn: deps,
      openQuestion: null,
      quote: '',
      estimateDays: null,
      jiraKey: i.key,
      missingAC: acceptance.length === 0,
    };
  });
  return { tasks, groups: [...groups].map(([id, title]) => ({ id, title })), jql };
}

/** Claude đề xuất tiêu chí nghiệm thu cho issue thiếu AC (người dùng duyệt trước khi dùng) */
export async function proposeAcceptance(repo: string, title: string, description: string): Promise<string[]> {
  const prompt = [
    'Đề xuất 3–6 tiêu chí nghiệm thu (kiểm được, ngắn, tiếng Việt) cho issue sau. Có thể đọc code trong repo để đề xuất sát thực tế.',
    'Chỉ trả về một mảng JSON các chuỗi, không giải thích.',
    `Tiêu đề: ${title.slice(0, 300)}`,
    `Mô tả:\n${description.slice(0, 8000) || '(trống)'}`,
  ].join('\n\n');
  const raw = extractJson(await claudeRunner.run({ cwd: repo, prompt, timeoutMs: 3 * 60_000 }));
  if (!Array.isArray(raw)) throw new ParallelError(502, 'Claude không trả danh sách tiêu chí');
  const list = raw.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim().slice(0, 300));
  if (!list.length) throw new ParallelError(502, 'Claude không đề xuất được tiêu chí');
  return list.slice(0, 10);
}

// ---- Đồng bộ ngược ----

async function transition(c: JiraConfig, key: string, pattern: RegExp): Promise<void> {
  const data = await call<{ transitions?: { id: string; name: string; to?: { name?: string } }[] }>(c, 'GET', `/rest/api/3/issue/${key}/transitions`);
  const t = (data.transitions ?? []).find((x) => pattern.test(x.to?.name ?? '') || pattern.test(x.name));
  if (t) await call(c, 'POST', `/rest/api/3/issue/${key}/transitions`, { transition: { id: t.id } });
}

const adfDoc = (text: string) => ({
  type: 'doc',
  version: 1,
  content: text.split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })),
});

export async function syncAgent(rec: AgentRecord, event: 'start' | 'review' | 'merged'): Promise<void> {
  if (!rec.jiraKey) return;
  const c = await readJiraConfig();
  if (!c?.sync) return;
  const key = rec.jiraKey;
  if (event === 'start') {
    await transition(c, key, /in progress|đang làm|doing/i);
  } else if (event === 'review') {
    await transition(c, key, /review|xem lại/i);
    await call(c, 'POST', `/rest/api/3/issue/${key}/comment`, {
      body: adfDoc(`Web Tool: Agent đã làm xong ${rec.taskId}, nhánh ${rec.branch} đang chờ xem lại.`),
    });
  } else {
    await transition(c, key, /^(done|xong|closed|resolved)/i);
    const tokens = Object.values(rec.tokenParts ?? {}).reduce((a, b) => a + b, 0);
    const seconds = Math.max(60, Math.round((rec.activeMs ?? 0) / 1000));
    await call(c, 'POST', `/rest/api/3/issue/${key}/worklog`, {
      timeSpentSeconds: seconds,
      comment: adfDoc(`Agent (${rec.model}) làm ${rec.taskId}, gộp vào ${rec.baseBranch}. Token: ${Math.round(tokens / 1000)}k.`),
    });
  }
}

syncHooks.onEvent = (rec, event) => {
  void syncAgent(rec, event).catch((err: Error) => console.warn(`[jira] Đồng bộ ${rec.jiraKey} lỗi: ${err.message}`));
};
