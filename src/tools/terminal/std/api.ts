// Gọi API Chuẩn hoá repo (server/std/router.ts). Kiểu dữ liệu lấy thẳng từ server (chỉ import type)
import type { AppliedFile, ApplyReport, Preview } from '../../../../server/std/apply.ts';
import type { OverviewRow, OverviewStatus, RepoOverview } from '../../../../server/std/overview.ts';
import type { ItemType, ScanItem, ScanResult } from '../../../../server/std/scan.ts';
import type { SrcNode, Template } from '../../../../server/std/templates.ts';

export type { OverviewRow, OverviewStatus, RepoOverview };
export type { AppliedFile, ApplyReport, ItemType, Preview, ScanItem, ScanResult, SrcNode, Template };

export type LibTemplate = Template & { used: number };

export interface TemplateDetail {
  template: LibTemplate;
  claudeMd: string;
  vibe: SrcNode[];
  dir: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly data: Record<string, unknown>,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(url, {
    method: init?.method ?? 'GET',
    headers: init?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(typeof data.error === 'string' ? data.error : `Lỗi ${res.status}`, res.status, data);
  return data as T;
}

export type BulkEvent =
  | { type: 'start'; repo: string }
  | { type: 'done'; repo: string; score: number; before?: number; branch?: string | null; skipped?: boolean; message?: string }
  | { type: 'error'; repo: string; message: string; score?: number }
  | { type: 'end'; done: number; failed: number };

export const stdApi = {
  repos: () => request<{ repos: ScanResult[]; needFix: number }>('/api/std/repos'),
  scan: (repos?: string[]) => request<{ repos: ScanResult[] }>('/api/std/scan', { method: 'POST', body: { repos } }),
  overview: (repo: string) => request<RepoOverview>(`/api/std/overview?repo=${encodeURIComponent(repo)}`),
  preview: (repo: string, item: string) => request<Preview>(`/api/std/preview?repo=${encodeURIComponent(repo)}&item=${encodeURIComponent(item)}`),
  apply: (body: { repo: string; itemIds: string[]; branch: boolean; commit: boolean; stash?: boolean }) =>
    request<{ report: ApplyReport; before: number; result: ScanResult }>('/api/std/apply', { method: 'POST', body }),
  setTemplate: (repo: string, templateId: string | null) => request<{ result: ScanResult }>('/api/std/template', { method: 'PUT', body: { repo, templateId } }),
  templates: () => request<{ templates: LibTemplate[]; dir: string }>('/api/templates'),
  template: (id: string) => request<TemplateDetail>(`/api/templates/${encodeURIComponent(id)}`),
  duplicate: (id: string) => request<{ template: Template }>(`/api/templates/${encodeURIComponent(id)}/duplicate`, { method: 'POST' }),
  fromRepo: (repo: string) => request<{ template: Template }>('/api/templates/from-repo', { method: 'POST', body: { repo } }),
  reveal: (id: string) => request<{ dir: string }>(`/api/templates/${encodeURIComponent(id)}/reveal`, { method: 'POST' }),

  /** Chuẩn hoá hàng loạt: đọc tiến độ qua SSE (POST nên tự đọc stream) */
  async bulk(repos: string[], onEvent: (e: BulkEvent) => void): Promise<void> {
    const res = await fetch('/api/std/apply-bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repos }) });
    if (!res.ok || !res.body) throw new Error(`Lỗi ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let at = buf.indexOf('\n\n');
      while (at >= 0) {
        const chunk = buf.slice(0, at);
        buf = buf.slice(at + 2);
        const line = chunk.split('\n').find((l) => l.startsWith('data: '));
        if (line) onEvent(JSON.parse(line.slice(6)) as BulkEvent);
        at = buf.indexOf('\n\n');
      }
    }
  },
};

export const CAT_LABEL: Record<string, string> = { fe: 'Frontend', be: 'Backend', mb: 'Mobile', ot: 'Khác' };
export const NOTE: Record<ItemType, string> = { add: 'Thiếu', move: 'Sai chỗ', fix: 'Chưa đạt', ok: 'Đúng', extra: 'Không thuộc mẫu' };
export const ACT: Record<ItemType, string> = { add: 'Tạo mới', move: 'Chuyển chỗ', fix: 'Chèn thêm', ok: 'Giữ nguyên', extra: 'Không đụng tới' };
export const ORDER: ItemType[] = ['fix', 'move', 'add', 'extra', 'ok'];

export const shortPath = (p: string, home: string) => (home && p.startsWith(home) ? `~${p.slice(home.length)}` : p);
