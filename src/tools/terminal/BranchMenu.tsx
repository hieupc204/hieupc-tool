import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { type Branch, reviewApi, type SwitchMode } from './review.ts';

// Menu chọn nhánh mở từ thanh trạng thái: tìm, chuyển nhánh, hoặc tạo nhánh mới

interface Props {
  root: string;
  current: string | null;
  /** Repo đang có thay đổi chưa commit: nhắc trước khi chuyển */
  dirty: boolean;
  onClose: () => void;
  onSwitched: () => void;
}

export function BranchMenu({ root, current, dirty, onClose, onSwitched }: Props) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    reviewApi
      .branches(root)
      .then((res) => setBranches(res.branches))
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [root]);

  // Bấm ra ngoài thì đóng; bấm lại nút nhánh thì để nút tự đóng
  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!menuRef.current?.contains(target) && !target.closest?.('.status-seg.is-branch')) onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [onClose]);

  const name = query.trim();
  const shown = useMemo(() => {
    const q = name.toLowerCase();
    return (branches ?? []).filter((b) => b.name.toLowerCase().includes(q));
  }, [branches, name]);
  const canCreate = Boolean(name) && !(branches ?? []).some((b) => b.name === name);

  /** Các mục chọn được bằng bàn phím: các nhánh, rồi dòng "tạo nhánh mới" */
  const options: { branch: string; mode: SwitchMode }[] = [
    ...shown.filter((b) => !b.worktree && b.name !== current).map((b) => ({
      branch: b.name,
      mode: (b.remote ? 'remote' : 'local') as SwitchMode,
    })),
    ...(canCreate ? [{ branch: name, mode: 'create' as SwitchMode }] : []),
  ];
  const active = options[Math.min(selected, options.length - 1)];

  const pick = async (branch: string, mode: SwitchMode) => {
    if (busy) return;
    setBusy(branch);
    setError(null);
    try {
      await reviewApi.switchBranch(root, branch, mode);
      onSwitched();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(null);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') onClose();
    else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelected((i) => Math.min(i + 1, options.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelected((i) => Math.max(i - 1, 0));
    } else if (event.key === 'Enter' && active) {
      event.preventDefault();
      void pick(active.branch, active.mode);
    }
  };

  const isActive = (branch: string, mode: SwitchMode) => active?.branch === branch && active.mode === mode;

  return (
    <div className="branch-menu" ref={menuRef} role="dialog" aria-label="Chuyển nhánh">
      <input
        className="branch-search"
        autoFocus
        placeholder="Tìm hoặc gõ tên nhánh mới…"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setSelected(0);
        }}
        onKeyDown={onKeyDown}
      />
      {dirty && <p className="branch-note">Có thay đổi chưa commit: git sẽ mang theo, hoặc từ chối nếu bị đụng nhau.</p>}
      {error && <p className="branch-error">{error}</p>}
      <div className="branch-list" role="listbox">
        {!branches && !error && <p className="branch-note">Đang tải…</p>}
        {shown.map((b) => {
          const mode: SwitchMode = b.remote ? 'remote' : 'local';
          const disabled = b.name === current || Boolean(b.worktree);
          return (
            <button
              key={`${mode}:${b.name}`}
              role="option"
              aria-selected={isActive(b.name, mode)}
              className={`branch-item${b.name === current ? ' is-current' : ''}${isActive(b.name, mode) ? ' is-active' : ''}`}
              disabled={disabled || busy !== null}
              title={b.worktree ? `Đang mở ở worktree ${b.worktree}` : b.remote ? `Tạo nhánh local theo dõi ${b.name}` : b.name}
              onClick={() => void pick(b.name, mode)}
            >
              <span className="branch-check">{b.name === current ? '✓' : ''}</span>
              <span className="branch-name">{b.name}</span>
              <span className="branch-tag">
                {busy === b.name ? 'đang chuyển…' : b.worktree ? 'worktree' : b.remote ? 'remote' : ''}
              </span>
            </button>
          );
        })}
        {branches && shown.length === 0 && !canCreate && <p className="branch-note">Không có nhánh nào.</p>}
        {canCreate && (
          <button
            role="option"
            aria-selected={isActive(name, 'create')}
            className={`branch-item is-create${isActive(name, 'create') ? ' is-active' : ''}`}
            disabled={busy !== null}
            onClick={() => void pick(name, 'create')}
          >
            <span className="branch-check">+</span>
            <span className="branch-name">
              Tạo nhánh mới <b>{name}</b>
            </span>
            <span className="branch-tag">{busy === name ? 'đang tạo…' : ''}</span>
          </button>
        )}
      </div>
    </div>
  );
}
