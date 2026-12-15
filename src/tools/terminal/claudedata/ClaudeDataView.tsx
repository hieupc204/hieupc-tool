import { useCallback, useEffect, useRef, useState } from 'react';
import { AREA_LABEL, KIND_LABEL } from '../../../../shared/claudeData.ts';
import {
  claudeDataApi,
  type ImportPreview,
  type ImportResult,
  type JobView,
  type LocalSummary,
  type PackageEntry,
  type PkgCounts,
  type Settings,
  type UndoResult,
} from './api.ts';
import './claudedata.css';

// Màn Đồng bộ dữ liệu Claude CLI của repo (CDS-03): xuất gói vào thư mục đồng bộ, xem trước rồi nhập gói từ máy khác, hoàn tác lần nhập gần nhất.

const WARNED_KEY = 'web-tool.claudeData.warned';
const GLOBAL_KEY = 'web-tool.claudeData.global';

function readGlobal(): boolean {
  try {
    return localStorage.getItem(GLOBAL_KEY) !== '0';
  } catch {
    return true;
  }
}

function rememberGlobal(on: boolean): void {
  try {
    localStorage.setItem(GLOBAL_KEY, on ? '1' : '0');
  } catch {
    // Không ghi được thì bỏ qua
  }
}

/** Nhắc code chưa mang theo: gói chỉ có dữ liệu Claude, code phải đi qua git */
function gitWarnings(g: LocalSummary['git']): string[] {
  if (!g) return [];
  const out: string[] = [];
  if (g.dirty) out.push(`Còn ${g.dirty} file chưa commit`);
  if (g.branch && !g.upstream) out.push(`Nhánh ${g.branch} chưa push lên remote`);
  else if (g.ahead) out.push(`Nhánh ${g.branch ?? ''} còn ${g.ahead} commit chưa push`);
  return out;
}
const MAX_ROWS = 300;

function readWarned(): boolean {
  try {
    return localStorage.getItem(WARNED_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberWarned(): void {
  try {
    localStorage.setItem(WARNED_KEY, '1');
  } catch {
    // Không ghi được thì lần sau hỏi lại
  }
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

const fmtTime = (ms: number) => new Date(ms).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });

function countsText(c: PkgCounts): string {
  const parts = [`${c.sessions} phiên`, `${c.memory} memory`];
  if (c.subagents) parts.push(`${c.subagents} subagent`);
  if (c.history) parts.push(`${c.history} prompt`);
  if (c.global) parts.push('kèm cài đặt chung');
  return parts.join(' · ');
}

interface Props {
  repo: string;
  repoName: string;
  onClose: () => void;
}

export function ClaudeDataView({ repo, repoName, onClose }: Props) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [summary, setSummary] = useState<LocalSummary | null>(null);
  const [packages, setPackages] = useState<PackageEntry[]>([]);
  const [job, setJob] = useState<JobView | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Đang hỏi lại trước lần xuất đầu tiên: xuất ra file hay lên nơi đồng bộ */
  const [warnAsk, setWarnAsk] = useState<'file' | 'sync' | null>(null);
  /** Gói đang xem trước lấy từ đâu: file vừa tải lên hay nơi đồng bộ */
  const [previewSource, setPreviewSource] = useState<'file' | undefined>(undefined);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [withGlobal, setWithGlobal] = useState(readGlobal);
  const [undoAsk, setUndoAsk] = useState(false);
  const [driveUrl, setDriveUrl] = useState('');
  const [remote, setRemote] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadingPkgs, setLoadingPkgs] = useState(false);

  const busy = job !== null && !job.done;
  const showError = (err: unknown) => setError(err instanceof Error ? err.message : String(err));

  const refresh = useCallback(async () => {
    try {
      const [s, sum] = await Promise.all([claudeDataApi.settings(), claudeDataApi.summary(repo)]);
      setSettings(s);
      setSummary(sum);
      setDriveUrl((cur) => cur || s.drive?.url || '');
      setRemote((cur) => cur || s.drive?.remote || s.rclone.remotes[0] || '');
      if (!s.syncDir && !s.drive) {
        setPackages([]);
        return;
      }
      // Google Drive phải hỏi qua mạng: hiện chữ "đang đọc" riêng cho danh sách gói
      setLoadingPkgs(true);
      try {
        setPackages((await claudeDataApi.packages(repo)).packages);
      } finally {
        setLoadingPkgs(false);
      }
    } catch (err) {
      showError(err);
    }
  }, [repo]);

  useEffect(() => {
    void refresh();
    // Mở lại màn giữa chừng: tiếp tục theo dõi việc đang chạy
    claudeDataApi
      .currentJob(repo)
      .then((r) => r.job && !r.job.done && setJob(r.job))
      .catch(() => {});
  }, [repo, refresh]);

  // Hỏi lại tiến độ khi có việc đang chạy
  useEffect(() => {
    if (!job || job.done) return;
    const t = setTimeout(() => {
      claudeDataApi
        .job(job.id)
        .then((r) => setJob(r.job))
        .catch((err: unknown) => {
          showError(err);
          setJob(null);
        });
    }, 700);
    return () => clearTimeout(t);
  }, [job]);

  // Việc xong: hiện kết quả theo loại
  useEffect(() => {
    if (!job?.done) return;
    if (job.error) setError(job.error);
    else if (job.kind === 'export') {
      const r = job.result as { file: string; packageBytes: number; bytes: number; drive?: boolean; download?: boolean };
      if (r.download) {
        // Trình duyệt tải file về thư mục Downloads
        const a = document.createElement('a');
        a.href = claudeDataApi.downloadUrl(r.file);
        a.download = r.file;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setNotice(`Đã tải xuống ${r.file} (${fmtBytes(r.packageBytes)}). Kéo file này vào thư mục Google Drive đã chia sẻ, rồi ở máy kia bấm Nhập từ file.`);
      } else {
        setNotice(
          `Đã xuất ${r.file} (${fmtBytes(r.packageBytes)}, trước nén ${fmtBytes(r.bytes)}). ` +
            (r.drive ? 'Đã tải lên Google Drive.' : 'App đồng bộ sẽ đẩy lên mây.'),
        );
      }
    } else if (job.kind === 'preview') setPreview(job.result as ImportPreview);
    else if (job.kind === 'import') {
      const r = job.result as ImportResult;
      setPreview(null);
      setNotice(`Đã nhập: ghi ${r.written} file, thêm ${r.history} prompt${r.settings ? ', gộp cài đặt repo' : ''}. Mở claude --resume để thấy phiên.`);
    } else if (job.kind === 'undo') {
      const r = job.result as UndoResult;
      setNotice(
        `Đã hoàn tác: trả lại ${r.restored} file, gỡ ${r.removed} file.` +
          (r.skipped.length ? ` Giữ nguyên ${r.skipped.length} file claude đã ghi tiếp sau khi nhập.` : ''),
      );
    }
    setJob(null);
    void refresh();
  }, [job, refresh]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const start = async (fn: () => Promise<{ job: JobView }>) => {
    setError(null);
    setNotice(null);
    try {
      setJob((await fn()).job);
    } catch (err) {
      showError(err);
    }
  };

  const doExport = (kind: 'file' | 'sync') => {
    if (!readWarned() && warnAsk !== kind) {
      setWarnAsk(kind);
      return;
    }
    rememberWarned();
    setWarnAsk(null);
    void start(() => (kind === 'file' ? claudeDataApi.exportFile(repo, withGlobal) : claudeDataApi.exportRepo(repo, withGlobal)));
  };

  /** Nhập từ file: gửi file lên server rồi xem trước ngay */
  const uploadFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setNotice(null);
    setUploading(true);
    try {
      const { package: pkg } = await claudeDataApi.upload(repo, file);
      setPreviewSource('file');
      await start(() => claudeDataApi.preview(repo, pkg.file, 'file'));
    } catch (err) {
      showError(err);
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const saveTarget = async (fn: () => Promise<Settings>) => {
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      setSettings(await fn());
      await refresh();
    } catch (err) {
      showError(err);
    } finally {
      setSaving(false);
    }
  };

  const useDrive = () => void saveTarget(() => claudeDataApi.setDrive(driveUrl, remote || undefined));

  const hasTarget = !!(settings?.syncDir || settings?.drive);
  const rclone = settings?.rclone;

  const last = settings?.imports[repo] ?? null;

  return (
    <div className="tko" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="tkm cd-m" role="dialog" aria-label="Đồng bộ dữ liệu Claude CLI">
        <div className="tkh">
          <h2>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 12a8 8 0 0 1 14-5.3L20 9" />
              <path d="M20 4v5h-5" />
              <path d="M20 12a8 8 0 0 1-14 5.3L4 15" />
              <path d="M4 20v-5h5" />
            </svg>
            Đồng bộ dữ liệu Claude CLI
          </h2>
          <span className="cd-sub">
            Phiên, memory, cài đặt của repo <code>{repoName}</code> giữa các máy
          </span>
          <button className="ib" title="Đóng (Esc)" aria-label="Đóng" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="cd-main">
          <section className="cd-sec">
            <h3>Máy này {settings && <small>{settings.host}</small>}</h3>
            {!summary ? (
              <p className="cd-dim">Đang đọc dữ liệu…</p>
            ) : (
              <>
                <p className="cd-path" title={summary.root}>
                  {summary.root}
                </p>
                <div className="cd-dirs">
                  <span className="cd-label">Dữ liệu Claude CLI của repo (tự nhận theo nơi chạy claude)</span>
                  {summary.projectDirs.length === 0 ? (
                    <p className="cd-dim">Chưa có phiên claude nào chạy trong repo này.</p>
                  ) : (
                    <ul>
                      {summary.projectDirs.map((d) => (
                        <li key={d.dir} title={d.dir}>
                          <span className="cd-dir-at">{d.sub ? `${d.sub}/` : 'Gốc repo'}</span>
                          <span className="cd-dim">{d.sessions} phiên</span>
                          <code>~/.claude/projects/{d.name}</code>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="cd-stats">
                  <Stat n={summary.counts.sessions} label="phiên" />
                  <Stat n={summary.counts.memory} label="memory" />
                  <Stat n={summary.counts.subagents} label="subagent" />
                  <Stat n={summary.counts.history} label="prompt" />
                  <Stat n={summary.counts.fileHistory + summary.counts.tasks + summary.counts.plans} label="lịch sử file, task" />
                  <Stat text={fmtBytes(summary.bytes)} label="dung lượng" />
                </div>
                {summary.running > 0 && <p className="cd-warn">● Đang có {summary.running} phiên claude chạy trong repo: xuất vẫn được, nhưng phiên đang chạy sẽ chưa đủ.</p>}
                <label className="cd-check" title="~/.claude/CLAUDE.md, settings.json (bỏ hook, status line), skills, agents, commands, output-styles, MCP server cấp người dùng">
                  <input
                    type="checkbox"
                    checked={withGlobal}
                    onChange={(e) => {
                      setWithGlobal(e.target.checked);
                      rememberGlobal(e.target.checked);
                    }}
                  />
                  <span>
                    Kèm cài đặt chung của Claude
                    <span className="cd-dim">
                      {' '}
                      ({summary.global.files} file, {fmtBytes(summary.global.bytes)}
                      {summary.global.mcp ? `, ${summary.global.mcp} MCP` : ''}): CLAUDE.md chung, settings.json, skills, agents, commands
                    </span>
                  </span>
                </label>
                {gitWarnings(summary.git).length > 0 && (
                  <div className="cd-warn">
                    Code không nằm trong gói. {gitWarnings(summary.git).join('; ')}: commit + push để máy kia có code khớp với phiên.
                  </div>
                )}
                {warnAsk && (
                  <p className="cd-warn">
                    Gói chứa nguyên văn hội thoại (có thể có token, mật khẩu đã dán), chưa mã hoá. Chỉ để trong Drive / thư mục của riêng bạn. Bấm lần nữa để
                    tiếp tục.
                  </p>
                )}
                <div className="cd-row">
                  <button className="cd-btn cd-pri" disabled={busy || uploading} onClick={() => doExport('file')}>
                    {warnAsk === 'file' ? 'Vẫn tải xuống' : 'Tải gói xuống'}
                  </button>
                  {hasTarget && (
                    <button className="tkbtn" disabled={busy || saving || uploading} onClick={() => doExport('sync')}>
                      {warnAsk === 'sync' ? 'Vẫn xuất' : settings?.drive ? 'Xuất thẳng lên Drive' : 'Xuất vào thư mục đồng bộ'}
                    </button>
                  )}
                </div>
                <p className="cd-dim cd-small cd-gap">
                  Tải gói xuống rồi kéo file vào thư mục Google Drive đã chia sẻ (trình duyệt của bạn đã đăng nhập sẵn). Ở máy kia: tải file về, mở repo,
                  bấm Nhập từ file.
                </p>
              </>
            )}

            <details className="cd-auto" open={hasTarget}>
            <summary>Tự động qua Google Drive (tuỳ chọn, cần rclone đăng nhập)</summary>
            <p className="cd-dim">Xuất / nhập thẳng với một thư mục Drive, không phải kéo file. Mỗi máy giữ 3 gói mới nhất.</p>
            <p className="cd-now">
              {settings?.drive ? (
                <>
                  Google Drive <span className="tkb">{settings.drive.remote}</span>
                  <a href={settings.drive.url || `https://drive.google.com/drive/folders/${settings.drive.folderId}`} target="_blank" rel="noreferrer">
                    {settings.drive.folderId}
                  </a>
                </>
              ) : settings?.syncDir ? (
                <>
                  Thư mục trên máy <code>{settings.syncDir}</code>
                </>
              ) : (
                <span className="cd-dim">Chưa chọn</span>
              )}
            </p>

            <label className="cd-label" htmlFor="cd-drive">
              Link thư mục Google Drive
            </label>
            <div className="cd-row cd-row-tight">
              <input
                id="cd-drive"
                className="cd-input"
                placeholder="https://drive.google.com/drive/folders/…"
                value={driveUrl}
                spellCheck={false}
                onChange={(e) => setDriveUrl(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && driveUrl.trim() && useDrive()}
              />
              <button className="tkbtn" disabled={busy || saving || !driveUrl.trim()} onClick={useDrive}>
                {saving ? 'Đang kiểm…' : 'Dùng link'}
              </button>
            </div>
            {rclone && !rclone.installed && (
              <div className="cd-help">
                Cần rclone để đọc / ghi Google Drive. Chạy trong terminal:
                <code>brew install rclone</code>
                <code>rclone config</code>
                Trong <code>rclone config</code>: tạo remote mới (n), đặt tên (vd. <b>gdrive</b>), chọn kiểu <b>drive</b>, để trống client id, chọn quyền <b>1</b> (full), đăng nhập Google trên trình duyệt. Xong bấm Tải lại.
              </div>
            )}
            {rclone?.installed && rclone.remotes.length === 0 && (
              <div className="cd-help">
                rclone chưa có remote Google Drive. Chạy <code>rclone config</code>, tạo remote kiểu <b>drive</b> và đăng nhập Google, rồi bấm Tải lại.
              </div>
            )}
            {rclone?.installed && rclone.remotes.length > 1 && (
              <div className="cd-row cd-row-tight">
                <span className="cd-dim">Remote rclone</span>
                <select className="cd-input cd-select" value={remote} onChange={(e) => setRemote(e.target.value)}>
                  {rclone.remotes.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {rclone?.installed && <p className="cd-dim cd-small">{rclone.version}</p>}
            </details>

            {last && (
              <>
                <h3 className="cd-h3-gap">Lần nhập gần nhất</h3>
                <p className="cd-dim">
                  Từ <b>{last.host}</b> lúc {fmtTime(last.at)}, ghi {last.written} file.
                </p>
                <div className="cd-row">
                  <button
                    className="tkbtn"
                    disabled={busy}
                    onClick={() => {
                      if (!undoAsk) {
                        setUndoAsk(true);
                        return;
                      }
                      setUndoAsk(false);
                      void start(() => claudeDataApi.undo(repo));
                    }}
                  >
                    {undoAsk ? 'Bấm lần nữa để hoàn tác' : 'Hoàn tác lần nhập'}
                  </button>
                  {undoAsk && <span className="cd-dim">File claude đã ghi tiếp sau khi nhập sẽ được giữ nguyên.</span>}
                </div>
              </>
            )}
          </section>

          <section className="cd-sec cd-right">
            {preview ? (
              <PreviewPanel
                preview={preview}
                busy={busy}
                onCancel={() => setPreview(null)}
                onImport={() => void start(() => claudeDataApi.importPkg(repo, preview.pkg.file, previewSource))}
              />
            ) : (
              <>
                <h3>Nhập từ file</h3>
                <div
                  className={`cd-drop${dragOver ? ' is-over' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    void uploadFile(e.dataTransfer.files[0]);
                  }}
                >
                  <p>Kéo file gói <code>.tar.gz</code> (tải từ Google Drive về) vào đây</p>
                  <button className="tkbtn" disabled={busy || uploading} onClick={() => fileInput.current?.click()}>
                    {uploading ? 'Đang gửi file…' : 'Chọn file gói…'}
                  </button>
                  <input
                    ref={fileInput}
                    type="file"
                    accept=".gz,.tgz,application/gzip"
                    hidden
                    onChange={(e) => void uploadFile(e.target.files?.[0])}
                  />
                  <span className="cd-dim cd-small">Chỉ nhận gói của đúng repo này. Xem trước trước khi ghi gì vào máy.</span>
                </div>

                {hasTarget && <h3 className="cd-h3-gap">Gói trên {settings?.drive ? 'Google Drive' : 'thư mục đồng bộ'} {loadingPkgs && packages.length > 0 && <small>đang đọc lại…</small>}</h3>}
                {!hasTarget ? null : loadingPkgs && packages.length === 0 ? (
                  <p className="cd-dim">{settings?.drive ? 'Đang đọc thư mục Google Drive…' : 'Đang đọc…'}</p>
                ) : packages.length === 0 ? (
                  <p className="cd-dim">
                    Chưa có gói nào của repo này. Xuất ở máy kia{settings?.drive ? ' (cùng link Drive)' : ' rồi chờ app đồng bộ tải về'}.
                  </p>
                ) : (
                  <ul className="cd-pkgs">
                    {packages.map((p) => (
                      <li key={p.file} className={`cd-pkg${p.mine ? ' is-mine' : ''}`}>
                        <div className="cd-pkg-t">
                          <b>{p.host}</b>
                          {p.mine && <span className="tkb">Máy này</span>}
                          {last?.file === p.file && <span className="tkb cd-ok">Đã nhập</span>}
                          {!p.ready && <span className="tkb cd-wait">Đang đồng bộ…</span>}
                          <span className="cd-dim cd-ml">{fmtTime(p.createdAt)}</span>
                        </div>
                        <div className="cd-dim">
                          {countsText(p.counts)} · {fmtBytes(p.packageBytes)}
                          {p.claudeVersion && ` · claude ${p.claudeVersion}`}
                        </div>
                        <div className="cd-path" title={p.root}>
                          {p.root}
                        </div>
                        {!p.mine && (
                          <button className="tkbtn cd-pkg-b" disabled={busy || !p.ready} onClick={() => {
                              setPreviewSource(undefined);
                              void start(() => claudeDataApi.preview(repo, p.file));
                            }}>
                            Xem trước khi nhập
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
        </div>

        <footer className="cd-foot">
          {busy ? (
            <span className="cd-busy">
              <span className="cd-spin" aria-hidden="true" /> {job?.step}
            </span>
          ) : error ? (
            <b className="cd-err">{error}</b>
          ) : notice ? (
            <b className="cd-okt">{notice}</b>
          ) : (
            <span className="cd-dim">Nhập không ghi đè dữ liệu máy này; mọi thay đổi hoàn tác được.</span>
          )}
          <button className="tkbtn cd-ml" disabled={busy} onClick={() => void refresh()}>
            Tải lại
          </button>
        </footer>
      </div>
    </div>
  );
}

function Stat({ n, text, label }: { n?: number; text?: string; label: string }) {
  return (
    <div className="cd-stat">
      <b>{text ?? n}</b>
      <span>{label}</span>
    </div>
  );
}

function PreviewPanel({ preview, busy, onCancel, onImport }: { preview: ImportPreview; busy: boolean; onCancel: () => void; onImport: () => void }) {
  const t = preview.totals;
  const s = preview.settings;
  const nothing =
    preview.items.length === 0 && preview.history.add === 0 && !s.allowedTools.length && !s.mcpServers.length && !s.other.length && !preview.global.mcp.length;
  return (
    <div className="cd-pv">
      <h3>
        Nhập từ {preview.pkg.host} <small>{fmtTime(preview.pkg.createdAt)}</small>
      </h3>
      {preview.blocked && <p className="cd-err">{preview.blocked}</p>}
      {preview.warnings.map((w) => (
        <p key={w} className="cd-warn">
          {w}
        </p>
      ))}
      <div className="cd-chips">
        {(['new', 'update', 'conflict', 'imported', 'keep', 'same'] as const).map((k) =>
          t[k] ? (
            <span key={k} className={`cd-chip is-${k}`}>
              {KIND_LABEL[k]} {t[k]}
            </span>
          ) : null,
        )}
      </div>
      <ul className="cd-list">
        <li>
          Lịch sử prompt: thêm <b>{preview.history.add}</b>
          {preview.history.dup > 0 && <span className="cd-dim">, {preview.history.dup} dòng đã có</span>}
        </li>
        {s.missing ? (
          <li className="cd-dim">Cài đặt repo: bỏ qua (máy này chưa có ~/.claude.json)</li>
        ) : (
          <li>
            Cài đặt repo: {s.allowedTools.length + s.mcpServers.length + s.other.length === 0 ? <span className="cd-dim">không có gì mới</span> : null}
            {s.allowedTools.length > 0 && <span> thêm quyền {s.allowedTools.map((x) => <code key={x}>{x}</code>)}</span>}
            {s.mcpServers.length > 0 && <span> thêm MCP {s.mcpServers.map((x) => <code key={x}>{x}</code>)}</span>}
            {s.other.length > 0 && <span> {s.other.map((x) => <code key={x}>{x}</code>)}</span>}
          </li>
        )}
        {preview.permissions.length > 0 && (
          <li>
            settings.local.json: thêm {preview.permissions.map((x) => <code key={x}>{x}</code>)}
          </li>
        )}
        {preview.global.settings.length > 0 && (
          <li>
            ~/.claude/settings.json: thêm {preview.global.settings.map((x) => <code key={x}>{x}</code>)}
          </li>
        )}
        {preview.global.mcp.length > 0 && (
          <li>
            MCP cấp người dùng: thêm {preview.global.mcp.map((x) => <code key={x}>{x}</code>)}
          </li>
        )}
      </ul>
      {preview.items.length > 0 && (
        <div className="cd-table">
          <table>
            <thead>
              <tr>
                <th>Loại</th>
                <th>File</th>
                <th>Xử lý</th>
              </tr>
            </thead>
            <tbody>
              {preview.items.slice(0, MAX_ROWS).map((it) => (
                <tr key={it.path}>
                  <td>{AREA_LABEL[it.area]}</td>
                  <td className="cd-file" title={it.path}>
                    {it.path}
                  </td>
                  <td>
                    <span className={`cd-chip is-${it.kind}`}>{KIND_LABEL[it.kind]}</span>
                    {it.note && <div className="cd-dim cd-note">{it.note}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {preview.items.length > MAX_ROWS && <p className="cd-dim">… và {preview.items.length - MAX_ROWS} mục nữa</p>}
        </div>
      )}
      <p className="cd-dim">
        Đường dẫn: <code>{preview.from}</code> → <code>{preview.to}</code>
      </p>
      <div className="cd-row">
        <button className="tkbtn" disabled={busy} onClick={onCancel}>
          Bỏ
        </button>
        <button className="cd-btn cd-pri" disabled={busy || !!preview.blocked || nothing} onClick={onImport}>
          {nothing ? 'Máy này đã có đủ' : 'Nhập vào máy này'}
        </button>
      </div>
    </div>
  );
}
