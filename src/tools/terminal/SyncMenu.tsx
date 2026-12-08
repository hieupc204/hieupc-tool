import { useEffect, useRef } from 'react';
import { useNow } from './AgentPanel.tsx';
import type { SyncAction } from './review.ts';
import { startSync, useSyncJob } from './syncJobs.ts';

// Menu đẩy / kéo code với origin, mở từ ô ↑↓ trên thanh trạng thái

interface Props {
  root: string;
  branch: string | null;
  /** null = nhánh chưa có upstream (chưa đẩy lần nào) */
  upstream: { ahead: number; behind: number } | null;
  /** Có thay đổi chưa commit: nhắc là push chỉ đẩy phần đã commit */
  dirty: boolean;
  onClose: () => void;
  onDone: () => void;
}

const BUSY_LABEL: Record<SyncAction, string> = { push: 'Đang đẩy…', pull: 'Đang kéo…', fetch: 'Đang lấy…' };

export function SyncMenu({ root, branch, upstream, dirty, onClose, onDone }: Props) {
  const menuRef = useRef<HTMLDivElement>(null);
  // Việc chạy giữ ở syncJobs: đóng menu giữa chừng thì mở lại vẫn thấy tiến độ / kết quả
  const job = useSyncJob(root);
  const busy = job && !job.result ? job.action : null;
  const result = job?.result ?? null;
  const now = useNow(busy !== null);
  const elapsed = job && busy ? Math.max(0, Math.round((now - job.startedAt) / 1000)) : 0;

  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!menuRef.current?.contains(target) && !target.closest?.('.sync-btn')) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const run = (action: SyncAction) => startSync(root, action, onDone);
  const busyLabel = (action: SyncAction) => `${BUSY_LABEL[action]} ${elapsed}s`;

  const ahead = upstream?.ahead ?? 0;
  const behind = upstream?.behind ?? 0;
  const pushHint = !upstream
    ? `Nhánh chưa có trên origin: tạo origin/${branch ?? '?'}`
    : behind > 0
      ? 'Origin có commit mới, nên kéo về trước'
      : ahead > 0
        ? `${ahead} commit chưa đẩy`
        : 'Không có commit nào để đẩy';

  return (
    <div className="branch-menu sync-menu" ref={menuRef} role="dialog" aria-label="Đồng bộ với origin">
      <p className="sync-title">
        {branch ?? 'HEAD'} {upstream ? `↔ origin · ↑${ahead} ↓${behind}` : '· chưa có trên origin'}
      </p>
      <div className="branch-list">
        <button
          className="branch-item"
          disabled={busy !== null || !branch || (upstream !== null && ahead === 0)}
          onClick={() => void run('push')}
        >
          <span className="branch-check">↑</span>
          <span className="branch-name">Đẩy lên (push)</span>
          <span className="branch-tag">{busy === 'push' ? busyLabel('push') : pushHint}</span>
        </button>
        <button className="branch-item" disabled={busy !== null || !upstream || behind === 0} onClick={() => void run('pull')}>
          <span className="branch-check">↓</span>
          <span className="branch-name">Kéo về (pull)</span>
          <span className="branch-tag">
            {busy === 'pull' ? busyLabel('pull') : !upstream ? 'Chưa có upstream' : behind > 0 ? `${behind} commit mới · chỉ fast-forward` : 'Đã mới nhất'}
          </span>
        </button>
        <button className="branch-item" disabled={busy !== null} onClick={() => void run('fetch')}>
          <span className="branch-check">⟳</span>
          <span className="branch-name">Lấy mới (fetch)</span>
          <span className="branch-tag">{busy === 'fetch' ? busyLabel('fetch') : 'Cập nhật số ↑↓'}</span>
        </button>
      </div>
      {dirty && <p className="branch-note">Còn thay đổi chưa commit: push chỉ đẩy phần đã commit.</p>}
      {busy === 'push' && elapsed >= 5 && (
        <p className="branch-note">Đang chờ git (hook pre-push có thể build, chạy kiểm tra…). Đóng menu vẫn chạy tiếp.</p>
      )}
      {result && (
        <p className={result.ok ? 'sync-ok' : 'branch-error sync-error'}>
          {result.ok ? '✓ ' : '✗ '}
          {result.text}
        </p>
      )}
    </div>
  );
}
