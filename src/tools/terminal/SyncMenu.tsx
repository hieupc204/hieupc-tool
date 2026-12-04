import { useEffect, useRef, useState } from 'react';
import { reviewApi, type SyncAction } from './review.ts';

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
const DONE_LABEL: Record<SyncAction, string> = { push: 'Đã đẩy lên origin', pull: 'Đã kéo về', fetch: 'Đã lấy mới từ origin' };

export function SyncMenu({ root, branch, upstream, dirty, onClose, onDone }: Props) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<SyncAction | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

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

  const run = async (action: SyncAction) => {
    if (busy) return;
    setBusy(action);
    setResult(null);
    try {
      await reviewApi.sync(root, action);
      setResult({ ok: true, text: DONE_LABEL[action] });
      onDone();
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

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
          <span className="branch-tag">{busy === 'push' ? BUSY_LABEL.push : pushHint}</span>
        </button>
        <button className="branch-item" disabled={busy !== null || !upstream || behind === 0} onClick={() => void run('pull')}>
          <span className="branch-check">↓</span>
          <span className="branch-name">Kéo về (pull)</span>
          <span className="branch-tag">
            {busy === 'pull' ? BUSY_LABEL.pull : !upstream ? 'Chưa có upstream' : behind > 0 ? `${behind} commit mới · chỉ fast-forward` : 'Đã mới nhất'}
          </span>
        </button>
        <button className="branch-item" disabled={busy !== null} onClick={() => void run('fetch')}>
          <span className="branch-check">⟳</span>
          <span className="branch-name">Lấy mới (fetch)</span>
          <span className="branch-tag">{busy === 'fetch' ? BUSY_LABEL.fetch : 'Cập nhật số ↑↓'}</span>
        </button>
      </div>
      {dirty && <p className="branch-note">Còn thay đổi chưa commit: push chỉ đẩy phần đã commit.</p>}
      {result && <p className={result.ok ? 'sync-ok' : 'branch-error'}>{result.text}</p>}
    </div>
  );
}
