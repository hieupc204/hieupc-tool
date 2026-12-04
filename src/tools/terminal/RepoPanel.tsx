import { type FormEvent, Fragment, useState } from 'react';
import { DOT_LABELS, type DotState } from './agent.ts';
import { CloneModal } from './CloneModal.tsx';
import { FolderPicker } from './FolderPicker.tsx';
import type { Repo, Worktree } from './repos.ts';

interface Props {
  repos: Repo[];
  home: string;
  /** Thư mục của terminal đang được chọn */
  activePath?: string;
  /** Trạng thái agent / terminal theo thư mục: một nguồn cho mọi chấm trạng thái */
  states: Map<string, DotState>;
  error: string | null;
  /** Mở terminal tại `path`; forceNew = luôn mở tab mới thay vì quay lại tab đang có */
  onOpen: (path: string, title: string, forceNew: boolean) => void;
  onAddPath: (path: string) => Promise<boolean>;
  /** Clone xong từ link git: lưu vào danh sách và mở terminal */
  onCloned: (repo: Repo, created: boolean) => void;
  onRemove: (repo: Repo) => void;
  onCreateWorktree: (repo: Repo, branch: string) => Promise<boolean>;
  onRemoveWorktree: (repo: Repo, worktree: Worktree) => void;
  /** Điểm cấu trúc vibe (Chuẩn hoá repo) theo thư mục: hiện x/10 khi chưa đạt */
  scores?: Map<string, number>;
  onStd?: (path: string) => void;
}

/** Nhãn "Chờ" và điểm x/10 (dưới nhãn Chờ nếu có cả hai) */
function RepoBadges({ wait, score, onStd }: { wait: boolean; score?: number; onStd: () => void }) {
  const sc =
    score !== undefined && score < 10 ? (
      <span
        className="sr-sc"
        role="button"
        title={`Cấu trúc vibe ${score}/10, bấm để chuẩn hoá`}
        onClick={(e) => {
          e.stopPropagation();
          onStd();
        }}
      >
        {score}/10
      </span>
    ) : null;
  if (wait && sc)
    return (
      <span className="sr-wr">
        <span className="badge">Chờ</span>
        {sc}
      </span>
    );
  return wait ? <span className="badge">Chờ</span> : sc;
}

// Giữ focus ở terminal khi bấm chuột vào danh sách
const keepFocus = (event: React.MouseEvent) => event.preventDefault();

export const worktreeTitle = (repo: Repo, worktree: Worktree) =>
  `${repo.name} ⑂ ${worktree.branch ?? 'detached'}`;

/**
 * Tách tiền tố chung: tiền tố dài nhất kết thúc bằng "-", có ít nhất 2 dấu "-", mà repo khác cũng dùng.
 * "ecom-platform-channel-" + "mgt-web". Không có thì cả tên là phần chính.
 */
export function splitName(name: string, others: string[]): [string, string] {
  let prefix = '';
  for (let i = name.indexOf('-'); i > 0; i = name.indexOf('-', i + 1)) {
    const candidate = name.slice(0, i + 1);
    if ((candidate.match(/-/g) ?? []).length >= 2 && others.some((o) => o !== name && o.startsWith(candidate))) {
      prefix = candidate;
    }
  }
  return [prefix, name.slice(prefix.length)];
}

/** Cho phép xuống dòng sau mỗi dấu "-" của tiền tố */
function Breakable({ text }: { text: string }) {
  const parts = text.split('-');
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part}
          {i < parts.length - 1 && (
            <>
              -<wbr />
            </>
          )}
        </Fragment>
      ))}
    </>
  );
}

/** Thư mục cha hay gặp nhất của các repo đã lưu: nơi hợp lý để clone repo mới */
function parentOfRepos(repos: Repo[]): string | null {
  const counts = new Map<string, number>();
  for (const repo of repos) {
    const parent = repo.path.replace(/\/[^/]+\/?$/, '') || '/';
    counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [dir, n] of counts) if (!best || n > counts.get(best)!) best = dir;
  return best;
}

interface Tip {
  repo: Repo;
  path: string;
  branch: string | null | undefined;
  state: DotState;
  top: number;
  left: number;
}

export function RepoPanel(props: Props) {
  const { repos, home, activePath, error, states } = props;
  const [filter, setFilter] = useState('');
  const [picking, setPicking] = useState(false);
  const [cloning, setCloning] = useState(false);
  /** Repo đang mở ô nhập tên nhánh để tạo worktree */
  const [branchFormFor, setBranchFormFor] = useState<string | null>(null);
  const [branch, setBranch] = useState('');
  const [creating, setCreating] = useState(false);
  /** Worktree đang chờ bấm lần hai để xác nhận xoá */
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);

  const shorten = (p: string) => (home && (p === home || p.startsWith(`${home}/`)) ? `~${p.slice(home.length)}` : p);
  const names = repos.map((r) => r.name);

  const keyword = filter.trim().toLowerCase();
  const visible = keyword
    ? repos.filter((r) => r.name.toLowerCase().includes(keyword) || r.path.toLowerCase().includes(keyword))
    : repos;

  const submitBranch = async (event: FormEvent, repo: Repo) => {
    event.preventDefault();
    if (!branch.trim() || creating) return;
    setCreating(true);
    const ok = await props.onCreateWorktree(repo, branch.trim());
    setCreating(false);
    if (ok) {
      setBranch('');
      setBranchFormFor(null);
    }
  };

  const showTip = (event: React.MouseEvent<HTMLElement>, repo: Repo, path: string, branchName: string | null | undefined) => {
    const box = event.currentTarget.getBoundingClientRect();
    setTip({
      repo,
      path,
      branch: branchName,
      state: states.get(path) ?? 'idle',
      top: Math.max(8, Math.min(box.top, window.innerHeight - 150)),
      left: box.right + 10,
    });
  };

  return (
    <div className="repo-panel">
      <div className="gh">
        <span>REPO ĐÃ LƯU</span>
        <span className="gh-actions">
          <button
            className="ib"
            title="Clone repo từ link git"
            aria-label="Clone repo từ link git"
            onMouseDown={keepFocus}
            onClick={() => setCloning(true)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
            </svg>
          </button>
          <button
            className="ib"
            title="Chọn thư mục trên máy để thêm repo"
            aria-label="Chọn thư mục trên máy để thêm repo"
            onMouseDown={keepFocus}
            onClick={() => setPicking(true)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10v6M9 13h6" />
            </svg>
          </button>
        </span>
      </div>
      {repos.length > 6 && (
        <input className="repo-input" placeholder="Tìm repo…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      )}

      <div className="repo-list" onMouseLeave={() => setTip(null)}>
        {repos.length === 0 && (
          <p className="repo-hint">Chưa có repo nào. Bấm biểu tượng thư mục ở trên để chọn repo trên máy, hoặc mũi tên để clone từ link git.</p>
        )}
        {repos.length > 0 && visible.length === 0 && <p className="repo-hint">Không có repo nào khớp.</p>}
        {visible.map((repo) => {
          const state = states.get(repo.path) ?? 'idle';
          const [prefix, rest] = splitName(repo.name, names);
          return (
            <div key={repo.id} className="repo-group">
              <div
                className={`repo${repo.path === activePath ? ' on' : ''}${repo.exists ? '' : ' is-missing'}`}
                onMouseEnter={(e) => showTip(e, repo, repo.path, repo.branch)}
                onMouseLeave={() => setTip(null)}
              >
                <button
                  className="repo-open"
                  aria-label={`Mở ${repo.name}`}
                  onMouseDown={keepFocus}
                  onClick={() => props.onOpen(repo.path, repo.name, false)}
                >
                  <i className={`dot d-${state}`} />
                  <span className="rn">
                    {prefix && (
                      <span className="pre">
                        <Breakable text={prefix} />
                      </span>
                    )}
                    <wbr />
                    <span className="suf">{rest}</span>
                  </span>
                  <RepoBadges wait={state === 'wait'} score={props.scores?.get(repo.path)} onStd={() => props.onStd?.(repo.path)} />
                </button>
                <span className="repo-actions">
                  {repo.isGit && (
                    <button
                      className="repo-action"
                      title="Tạo worktree: thư mục riêng trên nhánh riêng, để chạy thêm một agent song song"
                      onClick={() => {
                        setBranchFormFor(branchFormFor === repo.id ? null : repo.id);
                        setBranch('');
                      }}
                    >
                      ⑂
                    </button>
                  )}
                  <button
                    className="repo-action"
                    title="Mở thêm một terminal mới ở repo này"
                    onMouseDown={keepFocus}
                    onClick={() => props.onOpen(repo.path, repo.name, true)}
                  >
                    +
                  </button>
                  <button
                    className="repo-action"
                    title="Bỏ khỏi danh sách (không xoá thư mục)"
                    onMouseDown={keepFocus}
                    onClick={() => props.onRemove(repo)}
                  >
                    ×
                  </button>
                </span>
              </div>

              {branchFormFor === repo.id && (
                <form className="repo-add worktree-form" onSubmit={(e) => submitBranch(e, repo)}>
                  <input
                    className="repo-input"
                    placeholder="Tên nhánh, vd. fix-login"
                    value={branch}
                    autoFocus
                    onChange={(e) => setBranch(e.target.value)}
                    onKeyDown={(e) => e.key === 'Escape' && setBranchFormFor(null)}
                  />
                  <button className="btn2" type="submit" disabled={!branch.trim() || creating}>
                    {creating ? '…' : 'Tạo'}
                  </button>
                </form>
              )}

              {repo.worktrees.map((worktree) => {
                const wtState = states.get(worktree.path) ?? 'idle';
                return (
                  <div
                    key={worktree.path}
                    className={`repo is-worktree${worktree.path === activePath ? ' on' : ''}`}
                    onMouseEnter={(e) => showTip(e, repo, worktree.path, worktree.branch)}
                    onMouseLeave={() => {
                      setTip(null);
                      setConfirmRemove(null);
                    }}
                  >
                    <button
                      className="repo-open"
                      onMouseDown={keepFocus}
                      onClick={() => props.onOpen(worktree.path, worktreeTitle(repo, worktree), false)}
                    >
                      <i className={`dot d-${wtState}`} />
                      <span className="rn">
                        <span className="wt-mark">⑂</span>
                        <span className="suf">{worktree.branch ?? 'detached'}</span>
                      </span>
                      {wtState === 'wait' && <span className="badge">Chờ</span>}
                    </button>
                    <span className="repo-actions">
                      <button
                        className={`repo-action${confirmRemove === worktree.path ? ' is-confirm' : ''}`}
                        title="Xoá thư mục worktree, giữ lại nhánh. Git sẽ từ chối nếu còn thay đổi chưa commit."
                        onMouseDown={keepFocus}
                        onClick={() => {
                          if (confirmRemove !== worktree.path) {
                            setConfirmRemove(worktree.path);
                            return;
                          }
                          setConfirmRemove(null);
                          props.onRemoveWorktree(repo, worktree);
                        }}
                      >
                        {confirmRemove === worktree.path ? 'Xoá?' : '×'}
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {tip && (
        <div className="rtip" style={{ top: tip.top, left: tip.left }} role="tooltip">
          <b>{tip.path === tip.repo.path ? tip.repo.name : `${tip.repo.name} ⑂ ${tip.branch ?? 'detached'}`}</b>
          <div className="row">
            <span>Đường dẫn</span>
            <code>{shorten(tip.path)}</code>
          </div>
          {tip.repo.isGit && (
            <div className="row">
              <span>Branch</span>
              <code>{tip.branch ?? '–'}</code>
            </div>
          )}
          <div className="row">
            <span>Trạng thái</span>
            <span className="tip-state">
              <i className={`dot d-${tip.state}`} />
              {DOT_LABELS[tip.state]}
            </span>
          </div>
          {!tip.repo.exists && <div className="row tip-warn">Không tìm thấy thư mục trên máy</div>}
          <div className="hint2">Bấm để mở, nút + để mở trong tab mới</div>
        </div>
      )}

      {error && <p className="repo-error">{error}</p>}
      {cloning && (
        <CloneModal
          home={home}
          defaultParent={parentOfRepos(repos) ?? home}
          onClose={() => setCloning(false)}
          onCloned={(repo, created) => {
            setCloning(false);
            props.onCloned(repo, created);
          }}
        />
      )}
      {picking && (
        <FolderPicker
          onClose={() => setPicking(false)}
          onPick={async (picked) => {
            setPicking(false);
            await props.onAddPath(picked);
          }}
        />
      )}
    </div>
  );
}
