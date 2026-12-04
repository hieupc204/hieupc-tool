import { type FormEvent, useEffect, useState } from 'react';
import { FolderPicker } from './FolderPicker.tsx';
import { type Repo, reposApi } from './repos.ts';

const CLONE_DIR_KEY = 'web-tool.terminal.cloneDir';

function readCloneDir(): string | null {
  try {
    return localStorage.getItem(CLONE_DIR_KEY);
  } catch {
    return null;
  }
}

function rememberCloneDir(dir: string): void {
  try {
    localStorage.setItem(CLONE_DIR_KEY, dir);
  } catch {
    // Không lưu được thì lần sau lại dùng thư mục mặc định
  }
}

/** Đoán tên thư mục từ link (server tự lấy lại nếu để trống), chỉ để hiện gợi ý */
export function guessName(url: string): string {
  const clean = url
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')
    .replace(/[?#].*$/, '')
    .replace(/\/-\/.*$/, '')
    .replace(/^(https?:\/\/[^/]+\/[^/]+\/[^/]+)\/(tree|blob|commits?|branches|pulls?|issues)(\/.*)?$/, '$1')
    .replace(/\/+$/, '');
  return (clean.split(/[/:]/).pop() ?? '').replace(/\.git$/i, '');
}

interface Props {
  /** Thư mục cha mặc định khi chưa clone lần nào */
  defaultParent: string;
  home: string;
  onClose: () => void;
  onCloned: (repo: Repo, created: boolean) => void;
}

export function CloneModal({ defaultParent, home, onClose, onCloned }: Props) {
  const [url, setUrl] = useState('');
  const [parentDir, setParentDir] = useState(() => readCloneDir() ?? defaultParent);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  const guessed = guessName(url);
  const finalName = name.trim() || guessed;
  const shorten = (p: string) => (home && (p === home || p.startsWith(`${home}/`)) ? `~${p.slice(home.length)}` : p);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Đang mở bảng chọn thư mục thì để bảng đó xử lý Esc; đang clone thì không đóng
      if (event.key === 'Escape' && !picking && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picking, busy, onClose]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!url.trim() || !parentDir.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { repo, created } = await reposApi.clone({
        url: url.trim(),
        parentDir: parentDir.trim(),
        name: name.trim() || undefined,
      });
      rememberCloneDir(parentDir.trim());
      onCloned(repo, created);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <>
      <div className="picker-backdrop" onClick={() => !busy && onClose()}>
        <form
          className="picker clone-modal"
          role="dialog"
          aria-label="Clone repo từ link git"
          onClick={(e) => e.stopPropagation()}
          onSubmit={submit}
        >
          <div className="picker-header">
            <span className="picker-title">Clone repo từ link git</span>
            <button type="button" className="repo-action picker-close" title="Đóng" disabled={busy} onClick={onClose}>
              ×
            </button>
          </div>

          <div className="clone-body">
            <label className="clone-field">
              <span>Link git</span>
              <input
                className="repo-input"
                placeholder="https://github.com/owner/repo.git hoặc git@github.com:owner/repo.git"
                value={url}
                autoFocus
                disabled={busy}
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>

            <label className="clone-field">
              <span>Clone vào thư mục</span>
              <span className="repo-add">
                <input
                  className="repo-input"
                  value={parentDir}
                  disabled={busy}
                  onChange={(e) => setParentDir(e.target.value)}
                />
                <button type="button" className="repo-add-button" disabled={busy} onClick={() => setPicking(true)}>
                  Chọn…
                </button>
              </span>
            </label>

            <label className="clone-field">
              <span>Tên thư mục</span>
              <input
                className="repo-input"
                placeholder={guessed || 'Lấy theo tên repo'}
                value={name}
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
              />
            </label>

            {finalName && parentDir.trim() && (
              <p className="repo-hint">
                Sẽ tạo <code>{shorten(`${parentDir.trim().replace(/\/+$/, '')}/${finalName}`)}</code>
              </p>
            )}
            <p className="repo-hint">Repo riêng cần SSH key hoặc tài khoản git đã đăng nhập sẵn trên máy.</p>
            {error && <p className="repo-error">{error}</p>}
          </div>

          <div className="picker-footer">
            <span className="clone-status">{busy ? 'Đang clone, repo lớn có thể mất vài phút…' : ''}</span>
            <button type="button" className="repo-add-button" disabled={busy} onClick={onClose}>
              Huỷ
            </button>
            <button className="primary" type="submit" disabled={busy || !url.trim() || !parentDir.trim()}>
              {busy ? 'Đang clone…' : 'Clone'}
            </button>
          </div>
        </form>
      </div>

      {/* Đặt ngoài backdrop: bấm ra ngoài bảng chọn thư mục không đóng luôn hộp clone */}
      {picking && (
        <FolderPicker
          startPath={parentDir}
          title="Chọn thư mục để clone vào"
          pickLabel="Chọn thư mục này"
          quickLabel="Chọn"
          onClose={() => setPicking(false)}
          onPick={(picked) => {
            setPicking(false);
            setParentDir(picked);
          }}
        />
      )}
    </>
  );
}
