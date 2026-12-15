// Gọi API Đồng bộ dữ liệu Claude CLI (server/claudeData/router.ts)
import type { DriveTarget, JobView, LastImport, LocalSummary, PackageEntry, RcloneStatus } from '../../../../shared/claudeData.ts';

export type { ImportItem, ImportKind, ImportPreview, ImportResult, JobView, LastImport, LocalSummary, PackageEntry, PkgCounts, UndoResult } from '../../../../shared/claudeData.ts';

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

export interface Settings {
  syncDir: string | null;
  drive: DriveTarget | null;
  rclone: RcloneStatus;
  host: string;
  imports: Record<string, LastImport>;
}

const BASE = '/api/claude-data';

export type PackageSource = 'file';
const q = (repo: string) => `repo=${encodeURIComponent(repo)}`;

export const claudeDataApi = {
  settings: () => request<Settings>(`${BASE}/settings`),
  setSyncDir: (syncDir: string) => request<Settings>(`${BASE}/settings`, { method: 'PUT', body: { syncDir } }),
  setDrive: (driveUrl: string, remote?: string) => request<Settings>(`${BASE}/settings`, { method: 'PUT', body: { driveUrl, remote } }),
  summary: (repo: string) => request<LocalSummary>(`${BASE}/summary?${q(repo)}`),
  packages: (repo: string) => request<{ packages: PackageEntry[] }>(`${BASE}/packages?${q(repo)}`),
  /** global: kèm cài đặt chung của Claude */
  exportRepo: (repo: string, global = false) => request<{ job: JobView }>(`${BASE}/export`, { method: 'POST', body: { repo, global } }),
  /** source 'file' = gói vừa tải lên bằng Nhập từ file; bỏ trống = gói ở nơi đồng bộ */
  preview: (repo: string, file: string, source?: PackageSource) => request<{ job: JobView }>(`${BASE}/preview`, { method: 'POST', body: { repo, file, source } }),
  importPkg: (repo: string, file: string, source?: PackageSource) => request<{ job: JobView }>(`${BASE}/import`, { method: 'POST', body: { repo, file, source } }),
  /** Đóng gói để trình duyệt tải về (chuyển tay qua Drive / USB, không cần đăng nhập) */
  exportFile: (repo: string, global = false) => request<{ job: JobView }>(`${BASE}/export-file`, { method: 'POST', body: { repo, global } }),
  downloadUrl: (file: string) => `${BASE}/download/${encodeURIComponent(file)}`,
  /** Gửi file gói lên server (nội dung file là body) */
  upload: async (repo: string, file: File): Promise<{ package: PackageEntry }> => {
    const res = await fetch(`${BASE}/upload?${q(repo)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new ApiError(typeof data.error === 'string' ? data.error : `Lỗi ${res.status}`, res.status, data);
    return data as unknown as { package: PackageEntry };
  },
  undo: (repo: string) => request<{ job: JobView }>(`${BASE}/undo`, { method: 'POST', body: { repo } }),
  job: (id: string) => request<{ job: JobView }>(`${BASE}/jobs/${encodeURIComponent(id)}`),
  currentJob: (repo: string) => request<{ job: JobView | null }>(`${BASE}/jobs?${q(repo)}`),
};
