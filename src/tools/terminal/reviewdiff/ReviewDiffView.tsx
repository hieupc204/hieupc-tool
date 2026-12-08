import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { type ChangedFile, type DiffLine, loadViewed, parseDiff, saveViewed, type Viewed, viewedKey } from '../review.ts';
import { type ReviewComment, type ReviewState, type ReviewTarget, reviewDiffApi } from './api.ts';
import './reviewdiff.css';

// Màn Review diff (AGT-11, mục 10 tài liệu, ảnh 01–03): overlay 3 cột.
// Trái: file thay đổi (đã xem, A/M/D, +/−, số bình luận). Giữa: diff, bấm số dòng để bình luận.
// Phải: kiểm tra tự động, tóm tắt của Claude, danh sách bình luận.

interface Props {
  target: ReviewTarget;
  onClose: () => void;
  /** Agent / bảng song song cần đọc lại sau khi duyệt */
  onChanged?: () => void;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const baseName = (p: string) => p.split('/').pop() ?? p;
const dirName = (p: string) => p.split('/').slice(0, -1).join('/');
const letter = (s: string) => (s === '?' ? 'A' : s === 'R' || s === 'C' ? 'R' : s === 'D' ? 'D' : s === 'A' ? 'A' : 'M');
const STATUS_TEXT = { draft: 'Nháp', fixing: 'Claude đang sửa', fixed: 'Đã sửa' } as const;
const SIGN = { add: '+', del: '−', same: ' ', hunk: '', note: '' } as const;

export function ReviewDiffView({ target, onClose, onChanged }: Props) {
  const [state, setState] = useState<ReviewState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [viewed, setViewed] = useState<Viewed>(loadViewed);
  const [busy, setBusy] = useState<'send' | 'checks' | 'summary' | 'approve' | null>(null);
  const [commitOpen, setCommitOpen] = useState(false);
  const [commitMsg, setCommitMsg] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const targetKey = JSON.stringify(target);

  const refresh = useCallback(async () => {
    try {
      const next = await reviewDiffApi.state(target);
      setState(next);
      setError(null);
      setCurrent((cur) => (cur && next.files.some((f) => f.path === cur) ? cur : (next.files[0]?.path ?? null)));
    } catch (err) {
      setError(message(err));
    }
  }, [targetKey]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 4000);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !commitOpen) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, commitOpen]);

  const file = state?.files.find((f) => f.path === current) ?? null;
  const drafts = state?.comments.filter((c) => c.status === 'draft') ?? [];
  const fixing = state?.comments.some((c) => c.status === 'fixing') ?? false;
  const adds = state?.files.reduce((n, f) => n + (f.additions ?? 0), 0) ?? 0;
  const dels = state?.files.reduce((n, f) => n + (f.deletions ?? 0), 0) ?? 0;
  const seen = state ? state.files.filter((f) => viewed[viewedKey(state.root, f)] === f.version).length : 0;

  const run = async (kind: NonNullable<typeof busy>, fn: () => Promise<unknown>, done?: string) => {
    setBusy(kind);
    setNote(null);
    try {
      await fn();
      if (done) setNote(done);
      await refresh();
    } catch (err) {
      setNote(message(err));
    } finally {
      setBusy(null);
    }
  };

  const toggleViewed = (f: ChangedFile) => {
    if (!state) return;
    const key = viewedKey(state.root, f);
    const next = { ...viewed };
    if (next[key] === f.version) delete next[key];
    else next[key] = f.version;
    setViewed(next);
    saveViewed(next);
  };

  const approve = () =>
    run(
      'approve',
      async () => {
        const res = await reviewDiffApi.approve(target, commitMsg);
        setCommitOpen(false);
        onChanged?.();
        setNote(res.approved ? 'Đã duyệt, Agent đi tiếp bước sau.' : 'Đã commit.');
      },
    );

  const approveLabel = state?.testRed ? 'Duyệt & commit (test còn lỗi)' : 'Duyệt & commit';

  return (
    <div className="rd-o" role="dialog" aria-label="Review diff" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="rd">
        <header className="rd-h">
          <b className="rd-title">
            <span className="rd-ico">⑂</span> Review diff
          </b>
          {state && (
            <span className="rd-meta">
              <code className="rd-br">{state.branch}</code>
              <span className="rd-arrow">→</span>
              <code className="rd-base">{state.baseLabel}</code>
              <span>{state.total} file</span>
              <span className="rd-add">+{adds}</span>
              <span className="rd-del">−{dels}</span>
            </span>
          )}
          <span className="rd-sp" />
          {note && <span className="rd-note">{note}</span>}
          <button
            className="rd-btn"
            disabled={!drafts.length || !state?.canSend || busy !== null}
            title={state && !state.canSend ? 'Không có phiên Claude nào đang chạy để nhận bình luận' : undefined}
            onClick={() => void run('send', () => reviewDiffApi.send(target), 'Đã gửi bình luận cho Claude.')}
          >
            {busy === 'send' ? 'Đang gửi…' : drafts.length ? `Gửi ${drafts.length} bình luận cho Claude` : 'Chưa có bình luận nháp'}
          </button>
          <div className="rd-commit">
            <button
              className="rd-btn is-pri"
              disabled={!state || state.testRed || fixing || busy !== null}
              title={state?.testRed ? 'Test còn đỏ: sửa xong mới duyệt được' : fixing ? 'Claude còn đang sửa theo bình luận' : undefined}
              onClick={() => {
                setCommitMsg(state?.agent ? `${state.agent.taskId}: ${state.agent.title}` : '');
                setCommitOpen((v) => !v);
              }}
            >
              {busy === 'approve' ? 'Đang commit…' : approveLabel}
            </button>
            {commitOpen && state && (
              <div className="rd-pop">
                <label>
                  Nội dung commit
                  <input
                    autoFocus
                    value={commitMsg}
                    placeholder="Mô tả ngắn thay đổi"
                    onChange={(e) => setCommitMsg(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void approve();
                      if (e.key === 'Escape') setCommitOpen(false);
                    }}
                  />
                </label>
                <small>
                  Commit mọi thay đổi còn dở trên nhánh <code>{state.branch}</code>
                  {state.agent?.waitFor === 'review' ? ', rồi cho Agent đi tiếp bước sau.' : '.'}
                </small>
                <div className="rd-pop-b">
                  <button className="rd-btn" onClick={() => setCommitOpen(false)}>
                    Huỷ
                  </button>
                  <button className="rd-btn is-pri" onClick={() => void approve()}>
                    Duyệt & commit
                  </button>
                </div>
              </div>
            )}
          </div>
          <button className="rd-x" aria-label="Đóng" onClick={onClose}>
            ✕
          </button>
        </header>

        {error && !state && <p className="rd-empty is-err">{error}</p>}
        {state && (
          <div className="rd-body">
            <aside className="rd-files">
              <div className="rd-col-h">
                <span>File thay đổi</span>
                <small>
                  {seen}/{state.files.length} đã xem
                </small>
              </div>
              {state.files.length === 0 && <p className="rd-empty">Chưa có thay đổi nào.</p>}
              {state.files.map((f) => {
                const count = state.comments.filter((c) => c.file === f.path && c.status !== 'fixed').length;
                const isSeen = viewed[viewedKey(state.root, f)] === f.version;
                return (
                  <div key={f.path} className={`rd-file${f.path === current ? ' on' : ''}`} onClick={() => setCurrent(f.path)}>
                    <input
                      type="checkbox"
                      checked={isSeen}
                      title="Đã xem"
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggleViewed(f)}
                    />
                    <span className={`rd-st is-${letter(f.status)}`}>{letter(f.status)}</span>
                    <span className="rd-fn">
                      <b>{baseName(f.path)}</b>
                      <small>{dirName(f.path)}</small>
                    </span>
                    <span className="rd-num">
                      {(f.additions ?? 0) > 0 && <span className="rd-add">+{f.additions}</span>}
                      {(f.deletions ?? 0) > 0 && <span className="rd-del">−{f.deletions}</span>}
                      {count > 0 && <span className="rd-cc" title="Bình luận chưa xử lý">{count} bl</span>}
                    </span>
                  </div>
                );
              })}
            </aside>

            <section className="rd-diff">
              {file ? (
                <FileDiff
                  key={`${file.path}:${file.version}`}
                  target={target}
                  file={file}
                  comments={state.comments.filter((c) => c.file === file.path)}
                  onChanged={() => void refresh()}
                />
              ) : (
                <p className="rd-empty">Chọn một file ở bên trái.</p>
              )}
            </section>

            <aside className="rd-side">
              <Checks state={state} busy={busy === 'checks'} onRun={() => void run('checks', () => reviewDiffApi.checks(target))} />
              <div className="rd-sec">
                <div className="rd-col-h">
                  <span>Claude tóm tắt thay đổi</span>
                  {state.summary && (
                    <button className="rd-link" disabled={busy !== null} onClick={() => void run('summary', () => reviewDiffApi.summary(target))}>
                      Làm lại
                    </button>
                  )}
                </div>
                {state.summary ? (
                  <div className="rd-sum">
                    <p>{state.summary.headline}</p>
                    <ul>
                      {state.summary.bullets.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <button className="rd-btn" disabled={busy !== null || !state.files.length} onClick={() => void run('summary', () => reviewDiffApi.summary(target))}>
                    {busy === 'summary' ? 'Claude đang đọc diff…' : 'Nhờ Claude tóm tắt'}
                  </button>
                )}
              </div>
              <div className="rd-sec">
                <div className="rd-col-h">
                  <span>Bình luận</span>
                  <small>{state.comments.length}</small>
                </div>
                {state.comments.length === 0 && <p className="rd-hint">Bấm số dòng trong diff để thêm bình luận.</p>}
                {state.comments.map((c) => (
                  <button key={c.id} className="rd-cl" onClick={() => setCurrent(c.file)}>
                    <small>
                      <code>
                        {baseName(c.file)}:{c.line}
                      </code>{' '}
                      · <span className={`rd-cs is-${c.status}`}>{STATUS_TEXT[c.status]}</span>
                    </small>
                    <span>{c.text}</span>
                  </button>
                ))}
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}

function Checks({ state, busy, onRun }: { state: ReviewState; busy: boolean; onRun: () => void }) {
  const { checks, gate } = state;
  const failed = checks?.results.filter((r) => !r.ok).length ?? 0;
  const gateNewer = gate && (!checks || gate.at > checks.at);
  const status = !checks && !gateNewer ? 'Chưa chạy' : checks && !checks.results.length && !gateNewer ? 'Chưa có lệnh' : state.testRed || failed ? `${Math.max(failed, state.testRed ? 1 : 0)} lỗi` : 'Tất cả xanh';
  return (
    <div className="rd-sec">
      <div className="rd-col-h">
        <span>Kiểm tra tự động</span>
        <small className={status === 'Tất cả xanh' ? 'is-ok' : /^Chưa/.test(status) ? '' : 'is-err'}>{status}</small>
      </div>
      {checks?.results.map((r) => (
        <div key={r.name} className="rd-check">
          <div className="rd-check-h">
            <span className={r.ok ? 'is-ok' : 'is-err'}>{r.ok ? '✓' : '✕'}</span>
            <b>{r.name}</b>
            <code>{r.command}</code>
          </div>
          {!r.ok && r.output && <pre className="rd-out">{r.output.trim().slice(-700)}</pre>}
        </div>
      ))}
      {gateNewer && gate && (
        <div className="rd-check">
          <div className="rd-check-h">
            <span className={gate.result === 'pass' ? 'is-ok' : 'is-err'}>{gate.result === 'pass' ? '✓' : '✕'}</span>
            <b>Test của quy trình</b>
            <code>lần {gate.attempt}</code>
          </div>
          {gate.result !== 'pass' && gate.output && <pre className="rd-out">{gate.output.trim().slice(-700)}</pre>}
        </div>
      )}
      {checks && checks.results.length === 0 && <p className="rd-hint">Repo chưa có lệnh test / lint (đặt trong Quy trình).</p>}
      <button className="rd-btn rd-run" disabled={busy} onClick={onRun}>
        {busy ? 'Đang chạy test, lint…' : checks ? 'Chạy lại kiểm tra' : 'Chạy test, lint'}
      </button>
    </div>
  );
}

function FileDiff({
  target,
  file,
  comments,
  onChanged,
}: {
  target: ReviewTarget;
  file: ChangedFile;
  comments: ReviewComment[];
  onChanged: () => void;
}) {
  const [lines, setLines] = useState<DiffLine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [composeAt, setComposeAt] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    reviewDiffApi
      .file(target, file)
      .then((res) => alive && setLines(parseDiff(res.diff)))
      .catch((err: unknown) => alive && setError(message(err)));
    return () => {
      alive = false;
    };
  }, [file.path, file.version]);

  const shownLines = useMemo(() => new Set(lines?.map((l) => l.newLine).filter((n): n is number => n !== undefined)), [lines]);
  const orphan = comments.filter((c) => !shownLines.has(c.line));

  const add = async () => {
    if (composeAt === null || !text.trim()) return;
    setSaving(true);
    try {
      await reviewDiffApi.addComment(target, file.path, composeAt, text);
      setComposeAt(null);
      setText('');
      onChanged();
    } catch (err) {
      setError(message(err));
    } finally {
      setSaving(false);
    }
  };
  const remove = async (id: string) => {
    try {
      await reviewDiffApi.removeComment(target, id);
      onChanged();
    } catch (err) {
      setError(message(err));
    }
  };

  const cards = (list: ReviewComment[]) =>
    list.map((c) => <CommentCard key={c.id} c={c} onRemove={() => void remove(c.id)} />);

  return (
    <>
      <div className="rd-diff-h">
        <span className={`rd-st is-${letter(file.status)}`}>{letter(file.status)}</span>
        <code>{file.path}</code>
        <small>Bấm số dòng để thêm bình luận</small>
      </div>
      {error && <p className="rd-empty is-err">{error}</p>}
      {!lines && !error && <p className="rd-empty">Đang tải diff…</p>}
      <div className="rd-code">
        {orphan.length > 0 && <div className="rd-orphan">{cards(orphan)}</div>}
        {lines?.length === 0 && <p className="rd-empty">Không có thay đổi nội dung (đổi tên hoặc quyền file).</p>}
        {lines?.map((l, i) => {
          if (l.kind === 'hunk' || l.kind === 'note')
            return (
              <div key={i} className={`rd-ln is-${l.kind}`}>
                <span className="rd-no" />
                <span className="rd-t">{l.kind === 'hunk' ? `@@ ${l.text}` : l.text}</span>
              </div>
            );
          const here = l.newLine !== undefined && l.kind !== 'del' ? comments.filter((c) => c.line === l.newLine) : [];
          return (
            <Fragment key={i}>
              <div className={`rd-ln is-${l.kind}`}>
                <button
                  className="rd-no"
                  disabled={l.kind === 'del'}
                  title={l.kind === 'del' ? undefined : 'Thêm bình luận ở dòng này'}
                  onClick={() => {
                    setComposeAt(l.newLine ?? null);
                    setText('');
                  }}
                >
                  {l.kind === 'del' ? l.oldLine : l.newLine}
                </button>
                <span className="rd-sg">{SIGN[l.kind]}</span>
                <span className="rd-t">{l.text || ' '}</span>
              </div>
              {cards(here)}
              {composeAt !== null && l.kind !== 'del' && composeAt === l.newLine && (
                <div className="rd-cm is-new">
                  <div className="rd-cm-h">
                    <b>Bình luận mới</b> <small>dòng {composeAt}</small>
                  </div>
                  <textarea
                    autoFocus
                    rows={3}
                    value={text}
                    placeholder="Muốn Claude sửa gì ở dòng này?"
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void add();
                      if (e.key === 'Escape') {
                        e.stopPropagation();
                        setComposeAt(null);
                      }
                    }}
                  />
                  <div className="rd-cm-b">
                    <button className="rd-btn" onClick={() => setComposeAt(null)}>
                      Huỷ
                    </button>
                    <button className="rd-btn is-pri" disabled={saving || !text.trim()} onClick={() => void add()}>
                      Thêm bình luận
                    </button>
                  </div>
                </div>
              )}
            </Fragment>
          );
        })}
      </div>
    </>
  );
}

function CommentCard({ c, onRemove }: { c: ReviewComment; onRemove: () => void }) {
  return (
    <div className={`rd-cm is-${c.status}`}>
      <div className="rd-cm-h">
        <b>Bạn</b> <small>dòng {c.line}</small>
        <span className={`rd-cs is-${c.status}`}>{STATUS_TEXT[c.status]}</span>
        {c.status === 'draft' && (
          <button className="rd-link" onClick={onRemove}>
            Xoá
          </button>
        )}
      </div>
      <p>{c.text}</p>
      {c.reply && (
        <div className="rd-reply">
          <b>Claude:</b>
          <p>{c.reply}</p>
        </div>
      )}
    </div>
  );
}
