import type { Harness } from '../../../../shared/harness.ts';
import { request } from '../repos.ts';

// Gọi API Quy trình (/api/harness): đọc cấu hình của repo, lưu (ghi file vào repo).

export interface HarnessInfo {
  harness: Harness;
  /** Repo đã có .claude/harness/harness.json chưa */
  saved: boolean;
  files: string[];
  /** Lệnh test / lint tự dò từ repo */
  detected: { test: string; lint: string };
}

export const harnessApi = {
  get: (repo: string) => request<HarnessInfo>(`/api/harness?repo=${encodeURIComponent(repo)}`),
  save: (repo: string, harness: Harness) =>
    request<{ harness: Harness; written: string[] }>('/api/harness', { method: 'PUT', body: JSON.stringify({ repo, harness }) }),
};
