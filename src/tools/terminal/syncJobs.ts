import { useSyncExternalStore } from 'react';
import { reviewApi, type SyncAction } from './review.ts';

// Việc push / pull / fetch đang chạy theo từng repo. Để ngoài component nên đóng menu
// (hay chuyển tab) giữa chừng vẫn không mất kết quả: thanh trạng thái hiện tiếp.

export interface SyncJob {
  action: SyncAction;
  startedAt: number;
  /** null = đang chạy */
  result: { ok: boolean; text: string; output: string; endedAt: number } | null;
}

export const DONE_LABEL: Record<SyncAction, string> = {
  push: 'Đã đẩy lên origin',
  pull: 'Đã kéo về',
  fetch: 'Đã lấy mới từ origin',
};

const jobs = new Map<string, SyncJob>();
const listeners = new Set<() => void>();

function set(root: string, job: SyncJob | null) {
  if (job) jobs.set(root, job);
  else jobs.delete(root);
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useSyncJob(root: string | null): SyncJob | null {
  return useSyncExternalStore(subscribe, () => (root ? (jobs.get(root) ?? null) : null));
}

export function isSyncRunning(root: string): boolean {
  const job = jobs.get(root);
  return !!job && !job.result;
}

/** Chạy một thao tác; repo đang có việc chạy thì bỏ qua. onDone gọi khi xong (cả lỗi) để đọc lại trạng thái repo. */
export async function startSync(root: string, action: SyncAction, onDone: () => void): Promise<void> {
  if (isSyncRunning(root)) return;
  const startedAt = Date.now();
  set(root, { action, startedAt, result: null });
  try {
    const { output } = await reviewApi.sync(root, action);
    set(root, { action, startedAt, result: { ok: true, text: DONE_LABEL[action], output, endedAt: Date.now() } });
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    set(root, { action, startedAt, result: { ok: false, text, output: '', endedAt: Date.now() } });
  }
  onDone();
}

/** Ẩn kết quả đã xem */
export function clearSyncResult(root: string) {
  if (jobs.get(root)?.result) set(root, null);
}
