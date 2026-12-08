import { request } from '../repos.ts';
import type { ChangedFile } from '../review.ts';

// Gọi server cho màn Review diff (AGT-11). Đích là Agent (theo id) hoặc tab terminal (theo id phiên phía server).

export type ReviewTarget = { agent: string } | { session: string };

export interface ReviewComment {
  id: string;
  file: string;
  line: number;
  text: string;
  status: 'draft' | 'fixing' | 'fixed';
  reply: string | null;
  at: number;
}

export interface CheckRun {
  at: number;
  ok: boolean;
  results: { name: string; command: string; ok: boolean; output: string }[];
}

export interface ReviewSummary {
  headline: string;
  bullets: string[];
  at: number;
}

export interface ReviewState {
  root: string;
  branch: string;
  baseLabel: string;
  agent: { id: string; taskId: string; title: string; waitFor: string | null; phase: string } | null;
  canSend: boolean;
  files: ChangedFile[];
  total: number;
  comments: ReviewComment[];
  checks: CheckRun | null;
  gate: { result: 'pass' | 'fail' | 'final'; attempt: number; output: string; at: number } | null;
  testRed: boolean;
  summary: ReviewSummary | null;
}

const qs = (t: ReviewTarget, extra: Record<string, string> = {}) =>
  new URLSearchParams({ ...('agent' in t ? { agent: t.agent } : { session: t.session }), ...extra }).toString();
const post = <T>(url: string, body: object) => request<T>(url, { method: 'POST', body: JSON.stringify(body) });

export const reviewDiffApi = {
  state: (t: ReviewTarget) => request<ReviewState>(`/api/parallel/review?${qs(t)}`),
  file: (t: ReviewTarget, file: ChangedFile) =>
    request<{ diff: string }>(`/api/parallel/review/file?${qs(t, { file: file.path, ...(file.oldPath ? { oldPath: file.oldPath } : {}) })}`),
  addComment: (t: ReviewTarget, file: string, line: number, text: string) =>
    post<{ comment: ReviewComment }>('/api/parallel/review/comments', { ...t, file, line, text }),
  removeComment: (t: ReviewTarget, id: string) => request(`/api/parallel/review/comments/${encodeURIComponent(id)}?${qs(t)}`, { method: 'DELETE' }),
  send: (t: ReviewTarget) => post<{ sent: number }>('/api/parallel/review/send', t),
  checks: (t: ReviewTarget) => post<{ checks: CheckRun }>('/api/parallel/review/checks', t),
  summary: (t: ReviewTarget) => post<{ summary: ReviewSummary }>('/api/parallel/review/summary', t),
  approve: (t: ReviewTarget, message: string) => post<{ committed: boolean; approved: boolean }>('/api/parallel/review/approve', { ...t, message }),
};
