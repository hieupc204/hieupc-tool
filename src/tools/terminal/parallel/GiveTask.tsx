import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ModelChoice } from '../../../../shared/models.ts';
import {
  type DraftGroup,
  type DraftMatch,
  type JiraPublicConfig,
  type JobStep,
  parallelApi,
  type SplitJob,
  type SplitOptions,
  type TaskDraft,
  type TaskItem,
} from './api.ts';
import { choiceLabel, ModelPicker } from './ModelPicker.tsx';
import './give.css';

// Giao task mới (mục 6, AGT-05/06/09): 3 tab Từ PRD / Từ Jira / docs/tasks có sẵn, 3 cột nguồn – danh sách – chi tiết.
// Task từ PRD, Jira chỉ là bản nháp: chỉ ghi vào docs/tasks khi bấm "Chỉ lưu" hoặc "Giao cho Agent".

type Tab = 'prd' | 'jira' | 'docs';

interface DraftSet {
  groups: DraftGroup[];
  tasks: TaskDraft[];
  matches: Record<string, DraftMatch>;
  /** Dòng tóm tắt nguồn (Epic CMS-120…) */
  label: string;
}

interface Row {
  id: string;
  title: string;
  group: string;
  size: string | null;
  draft: TaskDraft | null;
  item: TaskItem | null;
  match: DraftMatch | null;
  /** Đang có Agent làm: không chọn được */
  locked: boolean;
}

const PHASE_TEXT: Record<string, string> = {
  queued: 'trong hàng chờ',
  live: 'đang chạy',
  stopped: 'đã giao, đang dừng',
  error: 'đã giao, lỗi',
  merged: 'đã gộp',
};
const MATCH_TEXT: Record<DraftMatch['state'], string> = { exists: 'đã có', running: 'đang chạy', merged: 'đã gộp' };

interface Props {
  repo: string;
  repoName: string;
  freeSlots: number;
  onClose: () => void;
  onGiven: () => void;
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function GiveTask({ repo, repoName, freeSlots, onClose, onGiven }: Props) {
  const [tab, setTab] = useState<Tab>('prd');
  const [docTasks, setDocTasks] = useState<TaskItem[] | null>(null);
  const [drafts, setDrafts] = useState<Record<'prd' | 'jira', DraftSet | null>>({ prd: null, jira: null });
  const [picked, setPicked] = useState<Record<Tab, Set<string>>>({ prd: new Set(), jira: new Set(), docs: new Set() });
  const [selected, setSelected] = useState<string | null>(null);
  const [models, setModels] = useState<Record<string, ModelChoice>>({});
  const [defaultModel, setDefaultModel] = useState<ModelChoice>('auto');
  const [skipExisting, setSkipExisting] = useState(true);
  const [busy, setBusy] = useState<'give' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadDocTasks = useCallback(() => {
    parallelApi
      .tasks(repo)
      .then((r) => setDocTasks(r.tasks))
      .catch((err: unknown) => setError(errText(err)));
  }, [repo]);
  useEffect(loadDocTasks, [loadDocTasks]);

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

  /** Nhận kết quả tách task / lấy issue: chọn sẵn mọi task trừ task đang chạy (và đã có nếu bật "bỏ qua") */
  const receive = (which: 'prd' | 'jira', set: DraftSet) => {
    setDrafts((d) => ({ ...d, [which]: set }));
    const pick = set.tasks.filter((t) => {
      const m = set.matches[t.id];
      return !(m?.state === 'running' || (skipExisting && m));
    });
    setPicked((p) => ({ ...p, [which]: new Set(pick.map((t) => t.id)) }));
    setSelected(set.tasks[0]?.id ?? null);
    setNotice(null);
  };

  const editDrafts = (which: 'prd' | 'jira', fn: (tasks: TaskDraft[]) => TaskDraft[]) =>
    setDrafts((d) => (d[which] ? { ...d, [which]: { ...d[which]!, tasks: fn(d[which]!.tasks) } } : d));

  const rows: Row[] = useMemo(() => {
    if (tab === 'docs') {
      return (docTasks ?? [])
        .filter((t) => t.phase !== 'merged')
        .map((t) => ({ id: t.id, title: t.title, group: '', size: t.size, draft: null, item: t, match: null, locked: Boolean(t.agentId) }));
    }
    const set = drafts[tab];
    return (set?.tasks ?? []).map((t) => {
      const match = set!.matches[t.id] ?? null;
      return { id: t.id, title: t.title, group: t.group, size: t.size, draft: t, item: null, match, locked: match?.state === 'running' };
    });
  }, [tab, docTasks, drafts]);

  const chosen = rows.filter((r) => picked[tab].has(r.id) && !r.locked);
  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p[tab]);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { ...p, [tab]: next };
    });
  const toggleGroup = (ids: string[], on: boolean) =>
    setPicked((p) => {
      const next = new Set(p[tab]);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return { ...p, [tab]: next };
    });

  // Ước lượng chạy ngay / vào hàng chờ: task có phụ thuộc đang làm hoặc cùng đợt thì chờ
  const busyIds = new Set((docTasks ?? []).filter((t) => t.agentId).map((t) => t.id));
  const depsOf = (r: Row) => r.draft?.dependsOn ?? r.item?.dependsOn ?? [];
  const chosenIds = new Set(chosen.map((r) => r.id));
  const blocked = chosen.filter((r) => depsOf(r).some((d) => busyIds.has(d) || chosenIds.has(d)));
  const runNow = Math.min(freeSlots, chosen.length - blocked.length);
  const queued = chosen.length - runNow;

  const save = async (): Promise<string[]> => {
    if (tab === 'docs') return chosen.map((r) => r.id);
    const toWrite = chosen.filter((r) => !r.match).map((r) => r.draft!);
    if (toWrite.length) await parallelApi.saveDrafts(repo, toWrite);
    return chosen.map((r) => r.match?.taskId ?? r.id);
  };

  const run = async (kind: 'give' | 'save') => {
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      const ids = await save();
      if (kind === 'save') {
        setNotice(`Đã lưu ${chosen.filter((r) => !r.match).length} task vào docs/tasks.`);
        loadDocTasks();
        // Task vừa lưu giờ đã có trong docs/tasks
        if (tab !== 'docs') {
          setDrafts((d) => {
            const set = d[tab];
            if (!set) return d;
            const matches = { ...set.matches };
            for (const r of chosen) matches[r.id] ??= { state: 'exists', taskId: r.id };
            return { ...d, [tab]: { ...set, matches } };
          });
        }
        return;
      }
      await parallelApi.give(
        repo,
        chosen.map((r, i) => ({ taskId: ids[i], model: models[r.id] ?? defaultModel, jiraKey: r.draft?.jiraKey ?? r.item?.jiraKey ?? null })),
      );
      onGiven();
    } catch (err) {
      setError(errText(err));
      loadDocTasks();
    } finally {
      setBusy(null);
    }
  };

  const current = rows.find((r) => r.id === selected) ?? null;
  const allDrafts = tab === 'docs' ? [] : (drafts[tab]?.tasks ?? []);
  const knownIds = [...allDrafts.map((t) => t.id), ...(docTasks ?? []).map((t) => t.id)];

  return (
    <div className="tko pa-give-o" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="tkm gt-m" role="dialog" aria-label="Giao task mới">
        <div className="tkh gt-h">
          <h2>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" />
            </svg>
            Giao task mới
          </h2>
          <div className="gt-tabs" role="tablist">
            {(
              [
                ['prd', 'Từ PRD'],
                ['jira', 'Từ Jira'],
                ['docs', 'docs/tasks có sẵn'],
              ] as [Tab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                className={tab === id ? 'is-on' : ''}
                onClick={() => {
                  setTab(id);
                  setSelected(null);
                  setError(null);
                  setNotice(null);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="gt-repo">
            repo <code>{repoName}</code>
          </span>
          <button className="ib" title="Đóng (Esc)" aria-label="Đóng" onClick={onClose}>
            ✕
          </button>
        </div>

        <aside className="gt-src">
          {tab === 'prd' && <PrdSource repo={repo} skipExisting={skipExisting} setSkipExisting={setSkipExisting} hasResult={!!drafts.prd} onResult={(set) => receive('prd', set)} />}
          {tab === 'jira' && <JiraSource repo={repo} hasResult={!!drafts.jira} onResult={(set) => receive('jira', set)} />}
          {tab === 'docs' && (
            <div className="gt-sec">
              <h4>docs/tasks</h4>
              <p className="gt-note">
                Task đã có trong <code>docs/tasks</code> của repo. Task từ PRD, Jira hay từ yêu cầu ở terminal đều lưu về đây. Task đang có Agent làm thì
                không chọn được.
              </p>
              <button className="tkbtn" onClick={loadDocTasks}>
                Đọc lại
              </button>
            </div>
          )}
        </aside>

        <section className="gt-list">
          <TaskList
            tab={tab}
            rows={rows}
            set={tab === 'docs' ? null : drafts[tab]}
            loading={tab === 'docs' && !docTasks}
            picked={picked[tab]}
            selected={selected}
            models={models}
            onToggle={toggle}
            onToggleGroup={toggleGroup}
            onSelect={setSelected}
          />
        </section>

        <aside className="gt-detail">
          {current ? (
            <Detail
              key={`${tab}-${current.id}`}
              repo={repo}
              row={current}
              others={allDrafts.filter((t) => t.id !== current.id)}
              knownIds={knownIds}
              model={models[current.id] ?? defaultModel}
              onModel={(m) => setModels((x) => ({ ...x, [current.id]: m }))}
              onEdit={tab === 'docs' ? null : (fn) => editDrafts(tab, fn)}
              onSelect={setSelected}
              onAdded={(id) => setPicked((p) => ({ ...p, [tab]: new Set([...p[tab], id]) }))}
            />
          ) : (
            <div className="gt-empty">
              <b>Chi tiết task</b>
              Bấm vào một task để xem mô tả,
              <br />
              tiêu chí nghiệm thu và file dự kiến sửa.
            </div>
          )}
        </aside>

        <footer className="gt-foot">
          <span className="gt-foot-t">
            {error ? (
              <b className="gt-err">{error}</b>
            ) : notice ? (
              <b className="gt-ok">{notice}</b>
            ) : (
              <>
                Đã chọn <b>{chosen.length}</b> task
                {chosen.length > 0 && (
                  <>
                    {' '}
                    · {runNow > 0 ? `${runNow} chạy ngay` : `đã đủ Agent`}
                    {queued > 0 && `, ${queued} vào hàng chờ${blocked.length ? ` (${blocked.length} chờ task phụ thuộc)` : ''}`}
                  </>
                )}
              </>
            )}
          </span>
          <span className="gt-model">
            Model <ModelPicker value={defaultModel} onChange={setDefaultModel} title="Model mặc định cho task được giao" up />
          </span>
          {tab !== 'docs' && (
            <button className="tkbtn" disabled={busy !== null || chosen.filter((r) => !r.match).length === 0} onClick={() => void run('save')}>
              {busy === 'save' ? 'Đang lưu…' : 'Chỉ lưu, chưa giao'}
            </button>
          )}
          <button className="gt-pri" disabled={busy !== null || chosen.length === 0} onClick={() => void run('give')}>
            {busy === 'give' ? 'Đang giao…' : `Giao cho Agent (${chosen.length})`}
          </button>
        </footer>
      </div>
    </div>
  );
}

// ---- Cột trái: Từ PRD ----

const STEP_ICON: Record<JobStep['state'], string> = { todo: '○', run: '◌', done: '✓', err: '✕' };

function PrdSource({
  repo,
  skipExisting,
  setSkipExisting,
  hasResult,
  onResult,
}: {
  repo: string;
  skipExisting: boolean;
  setSkipExisting: (v: boolean) => void;
  hasResult: boolean;
  onResult: (set: DraftSet) => void;
}) {
  const [docs, setDocs] = useState<string[]>([]);
  const [source, setSource] = useState<{ path?: string; upload?: { name: string; base64: string; size: number } } | null>(null);
  const [options, setOptions] = useState<SplitOptions>({ mode: 'feature', openQuestions: true, e2e: false });
  const [job, setJob] = useState<SplitJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  useEffect(() => {
    parallelApi
      .docs(repo)
      .then((r) => {
        setDocs(r.docs);
        const prd = r.docs.find((d) => /prd|product|yeu.?cau|requirement/i.test(d));
        setSource((s) => s ?? (prd ? { path: prd } : null));
      })
      .catch(() => {});
  }, [repo]);

  // Hỏi tiến độ cho tới khi xong
  const jobId = job?.id;
  const jobDone = Boolean(job?.endedAt);
  useEffect(() => {
    if (!jobId || jobDone) return;
    const timer = setInterval(() => {
      parallelApi
        .job(jobId)
        .then((j) => {
          setJob(j);
          if (j.endedAt && j.result) {
            onResultRef.current({ ...j.result, label: j.doc.name });
          }
          if (j.endedAt && j.error) setError(j.error);
        })
        .catch((err: unknown) => {
          setError(errText(err));
          setJob((x) => (x ? { ...x, endedAt: Date.now() } : x));
        });
    }, 800);
    return () => clearInterval(timer);
  }, [jobId, jobDone]);

  const pickFile = async (file: File) => {
    setError(null);
    if (!/\.(docx|pdf|md|markdown|txt)$/i.test(file.name)) {
      setError('Chỉ nhận .docx, .pdf, .md, .txt');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setError('File lớn quá 25 MB');
      return;
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    setSource({ upload: { name: file.name, base64: btoa(bin), size: file.size } });
  };

  const start = async () => {
    if (!source) return;
    setError(null);
    try {
      const src = source.upload ? { upload: { name: source.upload.name, base64: source.upload.base64 } } : { path: source.path };
      const { jobId: id } = await parallelApi.split(repo, src, options);
      setJob({ id, steps: [], doc: { name: '', pages: null, size: 0 }, result: null, error: null, endedAt: null });
    } catch (err) {
      setError(errText(err));
    }
  };

  const running = Boolean(job && !job.endedAt);
  const name = source?.upload?.name ?? source?.path?.split('/').pop() ?? '';
  const ext = name.split('.').pop()?.toUpperCase() ?? '';
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    const f = e.dataTransfer.files[0];
    if (f) void pickFile(f);
  };

  return (
    <>
      <div className="gt-sec">
        <h4>Tài liệu PRD</h4>
        <div
          className={`gt-file${drag ? ' is-drag' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={onDrop}
        >
          {source ? (
            <div className="gt-file-i">
              <span className={`gt-ext is-${ext.toLowerCase()}`}>{ext}</span>
              <span>
                <b title={name}>{name}</b>
                <small>
                  {source.upload ? `tải lên · ${Math.round(source.upload.size / 1024)} KB` : source.path}
                  {job?.doc.pages ? ` · ${job.doc.pages} trang` : ''}
                </small>
              </span>
            </div>
          ) : (
            <p className="gt-note">Kéo thả file vào đây</p>
          )}
          <div className="gt-file-b">
            <button className="tkbtn" onClick={() => fileRef.current?.click()} disabled={running}>
              {source ? 'Đổi file' : 'Chọn file'}
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            hidden
            accept=".docx,.pdf,.md,.markdown,.txt"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void pickFile(f);
              e.target.value = '';
            }}
          />
        </div>
        <p className="gt-note">
          Hoặc kéo thả .docx / .pdf / .md, hoặc chọn trong repo:
          {docs.length === 0 ? (
            <> (chưa có file trong docs/)</>
          ) : (
            <select
              className="gt-docs"
              value={source?.path ?? ''}
              onChange={(e) => e.target.value && setSource({ path: e.target.value })}
              disabled={running}
            >
              <option value="">— chọn file trong docs/ —</option>
              {docs.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          )}
        </p>
      </div>

      <div className="gt-sec">
        <h4>Cách chia</h4>
        <label className="gt-opt">
          <input type="radio" checked={options.mode === 'feature'} onChange={() => setOptions((o) => ({ ...o, mode: 'feature' }))} />
          <span>
            Theo chức năng, mỗi task ≤ 1–2 ngày<small>Màn lớn tự tách thành nhiều task</small>
          </span>
        </label>
        <label className="gt-opt">
          <input type="radio" checked={options.mode === 'fr'} onChange={() => setOptions((o) => ({ ...o, mode: 'fr' }))} />
          <span>
            Mỗi FR một task lớn<small>Hợp khi giao cho 1 Agent làm trọn</small>
          </span>
        </label>
        <label className="gt-opt">
          <input type="checkbox" checked={options.openQuestions} onChange={(e) => setOptions((o) => ({ ...o, openQuestions: e.target.checked }))} />
          <span>
            Gắn câu hỏi mở từ 05_OPEN_QUESTIONS<small>Task có câu hỏi sẽ ghi rõ giả định tạm</small>
          </span>
        </label>
        <label className="gt-opt">
          <input type="checkbox" checked={skipExisting} onChange={(e) => setSkipExisting(e.target.checked)} />
          <span>Bỏ qua task đã có hoặc đang chạy</span>
        </label>
        <label className="gt-opt">
          <input type="checkbox" checked={options.e2e} onChange={(e) => setOptions((o) => ({ ...o, e2e: e.target.checked }))} />
          <span>Tạo task test E2E riêng cho từng FR</span>
        </label>
      </div>

      {running ? (
        <button className="gt-pri wide is-ghost" onClick={() => job && void parallelApi.cancelJob(job.id)}>
          Đang phân task… bấm để huỷ
        </button>
      ) : (
        <button className="gt-pri wide" disabled={!source} onClick={() => void start()}>
          {hasResult ? 'Phân task lại' : 'Phân task bằng Claude'}
        </button>
      )}
      {error && <p className="gt-err-box">{error}</p>}
      {job && job.steps.length > 0 && (
        <ol className="gt-steps">
          {job.steps.map((s) => (
            <li key={s.id} className={`is-${s.state}`}>
              <i>{STEP_ICON[s.state]}</i>
              <span>{s.label}</span>
              <small>{s.meta}</small>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

// ---- Cột trái: Từ Jira ----

function JiraSource({ repo, hasResult, onResult }: { repo: string; hasResult: boolean; onResult: (set: DraftSet) => void }) {
  const [config, setConfig] = useState<JiraPublicConfig | null | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ baseUrl: '', email: '', token: '', sync: true });
  const [link, setLink] = useState('');
  const [jql, setJql] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    parallelApi
      .jiraConfig()
      .then((r) => {
        setConfig(r.config);
        if (r.config) setForm({ baseUrl: r.config.baseUrl, email: r.config.email, token: '', sync: r.config.sync });
      })
      .catch((err: unknown) => setError(errText(err)));
  }, []);

  const saveConfig = async (next = form) => {
    setBusy(true);
    setError(null);
    try {
      const r = await parallelApi.saveJiraConfig(next);
      setConfig(r.config);
      setEditing(false);
      setForm((f) => ({ ...f, token: '' }));
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const fetchIssues = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await parallelApi.jiraIssues(repo, jql.trim() || link.trim());
      if (r.tasks.length === 0) {
        setError('Không có issue nào khớp');
        return;
      }
      const parent = r.groups.length === 1 && /^[A-Z][A-Z0-9]+-\d+$/.test(r.groups[0].id) ? ` · Epic ${r.groups[0].id}` : '';
      onResult({ groups: r.groups, tasks: r.tasks, matches: r.matches, label: `${r.tasks.length} issue${parent}` });
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  if (config === undefined) return <p className="gt-note">{error ?? 'Đang đọc kết nối Jira…'}</p>;

  if (!config || editing) {
    return (
      <div className="gt-sec">
        <h4>Kết nối Jira</h4>
        <label className="gt-field">
          Địa chỉ Jira
          <input value={form.baseUrl} placeholder="https://ten-cong-ty.atlassian.net" onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
        </label>
        <label className="gt-field">
          Email (Jira Cloud; bỏ trống nếu dùng Personal Access Token)
          <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </label>
        <label className="gt-field">
          API token
          <input
            type="password"
            value={form.token}
            placeholder={config?.hasToken ? 'Giữ token cũ' : ''}
            autoComplete="off"
            onChange={(e) => setForm({ ...form, token: e.target.value })}
          />
        </label>
        <button className="gt-pri wide" disabled={busy} onClick={() => void saveConfig()}>
          {busy ? 'Đang lưu…' : 'Lưu kết nối'}
        </button>
        {config && (
          <button className="tkbtn" onClick={() => setEditing(false)}>
            Huỷ
          </button>
        )}
        {error && <p className="gt-err-box">{error}</p>}
        <p className="gt-note">Kết nối bằng Jira API token của bạn, lưu trong máy (data/jira.json), không đẩy lên repo.</p>
      </div>
    );
  }

  return (
    <>
      <div className="gt-sec">
        <h4>Link Jira</h4>
        <input className="gt-input" value={link} placeholder={`${config.baseUrl}/browse/…`} onChange={(e) => setLink(e.target.value)} />
        <p className="gt-note">Dán link epic, sprint, board hoặc một issue</p>
        <h4>Hoặc JQL</h4>
        <textarea className="gt-input mono" rows={3} value={jql} placeholder="project = CMS AND sprint in openSprints() AND status != Done" onChange={(e) => setJql(e.target.value)} />
      </div>
      <button className="gt-pri wide" disabled={busy || (!link.trim() && !jql.trim())} onClick={() => void fetchIssues()}>
        {busy ? 'Đang lấy…' : hasResult ? 'Lấy lại' : 'Lấy issue'}
      </button>
      {error && <p className="gt-err-box">{error}</p>}
      <div className="gt-sec">
        <h4>Đồng bộ ngược về Jira</h4>
        <label className="gt-opt gt-box">
          <input type="checkbox" checked={config.sync} disabled={busy} onChange={(e) => void saveConfig({ ...form, token: '', sync: e.target.checked })} />
          <span>
            Bật đồng bộ
            <small>Agent bắt đầu → In Progress · chờ xem lại → In Review + bình luận · gộp xong → Done + ghi thời gian, token vào worklog</small>
          </span>
        </label>
      </div>
      <p className="gt-note">
        Kết nối {config.email ? `${config.email} · ` : ''}
        {config.baseUrl}. Token lưu trong máy, không đẩy lên repo.{' '}
        <button className="gt-link" onClick={() => setEditing(true)}>
          Đổi kết nối
        </button>
      </p>
    </>
  );
}

// ---- Cột giữa ----

function TaskList({
  tab,
  rows,
  set,
  loading,
  picked,
  selected,
  models,
  onToggle,
  onToggleGroup,
  onSelect,
}: {
  tab: Tab;
  rows: Row[];
  set: DraftSet | null;
  loading: boolean;
  picked: Set<string>;
  selected: string | null;
  models: Record<string, ModelChoice>;
  onToggle: (id: string) => void;
  onToggleGroup: (ids: string[], on: boolean) => void;
  onSelect: (id: string) => void;
}) {
  if (loading) return <div className="gt-empty">Đang đọc docs/tasks…</div>;
  if (rows.length === 0) {
    return (
      <div className="gt-empty">
        <b>Chưa có task</b>
        {tab === 'prd' && (
          <>
            Chọn tài liệu PRD rồi bấm "Phân task bằng Claude".
            <br />
            Claude đọc từng FR, tách thành task có tiêu chí nghiệm thu,
            <br />
            bạn duyệt lại trước khi lưu hay giao cho Agent.
          </>
        )}
        {tab === 'jira' && <>Dán link Jira hoặc JQL rồi bấm "Lấy issue". Mỗi issue thành một task, giữ mã Jira.</>}
        {tab === 'docs' && <>Repo chưa có file task nào trong docs/tasks.</>}
      </div>
    );
  }
  const groups = tab === 'docs' ? [{ id: '', title: '' }] : (set?.groups.length ? set.groups : [{ id: '', title: '' }]);
  const ungrouped = rows.filter((r) => !groups.some((g) => g.id === r.group));
  const questions = rows.filter((r) => r.draft?.openQuestion).length;
  const missingAC = rows.filter((r) => r.draft?.missingAC).length;
  const existing = rows.filter((r) => r.match || r.locked).length;
  const days = rows.reduce((a, r) => a + (r.draft?.estimateDays ?? 0), 0);
  return (
    <>
      <div className="gt-chips">
        {tab === 'docs' ? (
          <span className="gt-chip is-acc">{rows.length} task trong docs/tasks</span>
        ) : tab === 'jira' ? (
          <span className="gt-chip is-acc">{set?.label}</span>
        ) : (
          <span className="gt-chip is-acc">
            {rows.length} task từ {set?.groups.length ?? 0} FR
          </span>
        )}
        {questions > 0 && <span className="gt-chip is-wait">{questions} có câu hỏi mở</span>}
        {missingAC > 0 && <span className="gt-chip is-wait">{missingAC} thiếu tiêu chí nghiệm thu</span>}
        {existing > 0 && <span className="gt-chip">{existing} đã có / đang chạy</span>}
        {days > 0 && <span className="gt-chip">Ước tính ~{Math.round(days)} ngày công</span>}
      </div>
      {[...groups, ...(ungrouped.length && tab !== 'docs' ? [{ id: '__', title: 'Khác' }] : [])].map((g) => {
        const list = tab === 'docs' || (groups.length === 1 && !g.id) ? rows : g.id === '__' ? ungrouped : rows.filter((r) => r.group === g.id);
        if (!list.length) return null;
        const free = list.filter((r) => !r.locked).map((r) => r.id);
        const allOn = free.length > 0 && free.every((id) => picked.has(id));
        return (
          <div key={g.id || 'all'} className="gt-group">
            {g.id && (
              <label className="gt-group-h">
                <input type="checkbox" checked={allOn} onChange={() => onToggleGroup(free, !allOn)} />
                <b>{[g.id === '__' ? '' : g.id, g.title].filter(Boolean).join(' · ')}</b>
                <small>{list.length} task</small>
              </label>
            )}
            {list.map((r) => (
              <div
                key={r.id}
                className={`gt-row${selected === r.id ? ' is-sel' : ''}${r.locked ? ' is-off' : ''}`}
                onClick={() => onSelect(r.id)}
              >
                <input
                  type="checkbox"
                  checked={picked.has(r.id) && !r.locked}
                  disabled={r.locked}
                  onClick={(e) => e.stopPropagation()}
                  onChange={() => onToggle(r.id)}
                  aria-label={`Chọn ${r.id}`}
                />
                <code>{r.id}</code>
                <span className="gt-row-t">{r.title}</span>
                <span className="gt-tags">
                  {r.draft?.openQuestion && <span className="gt-tag is-wait">{r.draft.openQuestion.id}</span>}
                  {r.draft?.jiraKey && r.draft.jiraKey !== r.id && <span className="gt-tag is-blue">{r.draft.jiraKey}</span>}
                  {r.draft?.source.kind === 'jira' && r.draft.source.ref.includes('·') && (
                    <span className="gt-tag">{r.draft.source.ref.split('·').pop()!.trim()}</span>
                  )}
                  {r.draft?.missingAC && <span className="gt-tag is-wait">thiếu AC</span>}
                  {(r.draft?.dependsOn ?? r.item?.dependsOn ?? []).length > 0 && (
                    <span className="gt-tag is-blue">
                      ← {(r.draft?.dependsOn ?? r.item!.dependsOn)[0]}
                      {(r.draft?.dependsOn ?? r.item!.dependsOn).length > 1 && ` +${(r.draft?.dependsOn ?? r.item!.dependsOn).length - 1}`}
                    </span>
                  )}
                  {r.match && <span className="gt-tag is-state">{MATCH_TEXT[r.match.state]}</span>}
                  {r.item?.phase && <span className="gt-tag is-state">{PHASE_TEXT[r.item.phase]}</span>}
                  {models[r.id] && <span className="gt-tag is-model">{choiceLabel(models[r.id])}</span>}
                  {r.size && <span className="gt-size">{r.size}</span>}
                </span>
              </div>
            ))}
          </div>
        );
      })}
    </>
  );
}

// ---- Cột phải: chi tiết ----

function nextId(id: string, known: string[]): string {
  const prefix = id.replace(/-\d+$/, '');
  const width = /-(\d+)$/.exec(id)?.[1].length ?? 3;
  const max = Math.max(0, ...known.filter((k) => k.startsWith(`${prefix}-`)).map((k) => Number(/-(\d+)$/.exec(k)?.[1] ?? 0)));
  return `${prefix}-${String(max + 1).padStart(width, '0')}`;
}

function Detail({
  repo,
  row,
  others,
  knownIds,
  model,
  onModel,
  onEdit,
  onSelect,
  onAdded,
}: {
  repo: string;
  row: Row;
  others: TaskDraft[];
  knownIds: string[];
  model: ModelChoice;
  onModel: (m: ModelChoice) => void;
  onEdit: ((fn: (tasks: TaskDraft[]) => TaskDraft[]) => void) | null;
  onSelect: (id: string) => void;
  /** Tách nhỏ tạo task mới: chọn sẵn để lưu / giao cùng */
  onAdded: (id: string) => void;
}) {
  const t = row.draft;
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(() => ({
    title: t?.title ?? '',
    size: t?.size ?? 'M',
    description: t?.description ?? '',
    acceptance: (t?.acceptance ?? []).join('\n'),
    files: (t?.files ?? []).join('\n'),
    dependsOn: (t?.dependsOn ?? []).join(', '),
  }));
  const [showQuote, setShowQuote] = useState(false);
  const [mergeWith, setMergeWith] = useState('');
  const [proposal, setProposal] = useState<{ list: string[]; on: Set<number> } | null>(null);
  const [proposing, setProposing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const patch = (change: Partial<TaskDraft>) => onEdit?.((list) => list.map((x) => (x.id === row.id ? { ...x, ...change } : x)));

  const saveEdit = () => {
    const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);
    patch({
      title: form.title.trim() || t!.title,
      size: form.size as TaskDraft['size'],
      description: form.description.trim(),
      acceptance: lines(form.acceptance),
      files: lines(form.files),
      dependsOn: form.dependsOn.split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter((x) => x && x !== row.id),
    });
    setEditing(false);
  };

  const split = () => {
    if (!t) return;
    const half = Math.ceil(t.acceptance.length / 2);
    const id = nextId(t.id, knownIds);
    onEdit?.((list) => {
      const i = list.findIndex((x) => x.id === t.id);
      const first = { ...t, acceptance: t.acceptance.slice(0, half), size: t.size === 'L' ? 'M' : t.size } as TaskDraft;
      const second: TaskDraft = { ...first, id, title: `${t.title} (phần 2)`, acceptance: t.acceptance.slice(half), dependsOn: [t.id], openQuestion: null };
      return [...list.slice(0, i), first, second, ...list.slice(i + 1)];
    });
    onAdded(id);
    onSelect(id);
  };

  const merge = () => {
    const other = others.find((o) => o.id === mergeWith);
    if (!t || !other) return;
    onEdit?.((list) =>
      list
        .filter((x) => x.id !== other.id)
        .map((x) => {
          if (x.id === t.id) {
            const uniq = (a: string[]) => [...new Set(a)];
            return {
              ...x,
              title: `${x.title} + ${other.title}`,
              description: [x.description, other.description].filter(Boolean).join('\n\n'),
              acceptance: uniq([...x.acceptance, ...other.acceptance]),
              files: uniq([...x.files, ...other.files]),
              dependsOn: uniq([...x.dependsOn, ...other.dependsOn]).filter((d) => d !== x.id && d !== other.id),
              size: x.size === 'L' || other.size === 'L' || (x.size === 'M' && other.size === 'M') ? 'L' : 'M',
            };
          }
          // Task phụ thuộc task bị gộp thì giờ phụ thuộc task gộp
          return { ...x, dependsOn: [...new Set(x.dependsOn.map((d) => (d === other.id ? t.id : d)))].filter((d) => d !== x.id) };
        }),
    );
    setMergeWith('');
  };

  const propose = async () => {
    if (!t) return;
    setProposing(true);
    setError(null);
    try {
      const r = await parallelApi.proposeAC(repo, t.title, t.description);
      setProposal({ list: r.acceptance, on: new Set(r.acceptance.map((_, i) => i)) });
    } catch (err) {
      setError(errText(err));
    } finally {
      setProposing(false);
    }
  };

  const item = row.item;
  const deps = t?.dependsOn ?? item?.dependsOn ?? [];
  const files = t?.files ?? item?.files ?? [];

  return (
    <div className="gt-d">
      <div className="gt-d-id">
        <code>{row.id}</code>
        {t?.jiraKey && t.jiraKey !== row.id && <span className="gt-tag is-blue">{t.jiraKey}</span>}
        {row.match && <span className="gt-tag is-state">{MATCH_TEXT[row.match.state]}</span>}
      </div>
      {editing ? (
        <input className="gt-input big" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
      ) : (
        <h3>{row.title}</h3>
      )}
      <p className="gt-d-src">
        {t ? (
          <>
            Nguồn: <code>{t.source.ref || (t.source.kind === 'jira' ? 'Jira' : 'PRD')}</code>
          </>
        ) : (
          <code>{item?.file}</code>
        )}
        {row.size && ` · ${row.size}`}
        {t?.estimateDays ? ` · ~${t.estimateDays} ngày` : ''}
      </p>
      <div className="gt-d-model">
        Model: <ModelPicker value={model} onChange={onModel} title={`Model cho ${row.id}`} />
      </div>

      {t?.openQuestion && (
        <div className="gt-q">
          <b>{t.openQuestion.id}</b> {t.openQuestion.text}
          {t.openQuestion.assumption && (
            <small>
              Giả định tạm: {t.openQuestion.assumption.replace(/[.\s]+$/, '')}. Agent sẽ làm theo giả định này và ghi chú lại để BA xác nhận.
            </small>
          )}
        </div>
      )}
      {t?.missingAC && (
        <div className="gt-q">
          <b>Thiếu tiêu chí nghiệm thu</b> Issue chưa ghi điều kiện xong.
          {!proposal && (
            <button className="tkbtn" disabled={proposing} onClick={() => void propose()}>
              {proposing ? 'Claude đang đọc…' : 'Nhờ Claude đề xuất tiêu chí'}
            </button>
          )}
          {proposal && <small>Claude đề xuất {proposal.list.length} tiêu chí bên dưới, bạn duyệt rồi mới ghi vào task.</small>}
        </div>
      )}
      {error && <p className="gt-err-box">{error}</p>}

      {editing ? (
        <div className="gt-edit">
          <label className="gt-field">
            Cỡ
            <select value={form.size} onChange={(e) => setForm({ ...form, size: e.target.value as TaskDraft['size'] })}>
              <option value="S">S · dưới nửa ngày</option>
              <option value="M">M · khoảng 1 ngày</option>
              <option value="L">L · 2 ngày trở lên</option>
            </select>
          </label>
          <label className="gt-field">
            Mô tả
            <textarea rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </label>
          <label className="gt-field">
            Tiêu chí nghiệm thu (mỗi dòng một tiêu chí)
            <textarea rows={4} value={form.acceptance} onChange={(e) => setForm({ ...form, acceptance: e.target.value })} />
          </label>
          <label className="gt-field">
            File dự kiến sửa (mỗi dòng một file)
            <textarea rows={3} className="mono" value={form.files} onChange={(e) => setForm({ ...form, files: e.target.value })} />
          </label>
          <label className="gt-field">
            Phụ thuộc (mã task, cách nhau bằng dấu phẩy)
            <input value={form.dependsOn} onChange={(e) => setForm({ ...form, dependsOn: e.target.value })} />
          </label>
          <div className="gt-d-btns">
            <button className="gt-pri" onClick={saveEdit}>
              Xong
            </button>
            <button className="tkbtn" onClick={() => setEditing(false)}>
              Huỷ
            </button>
          </div>
        </div>
      ) : (
        <>
          {t?.description && (
            <>
              <h4>Mô tả</h4>
              <p className="gt-d-text">{t.description}</p>
            </>
          )}
          {proposal ? (
            <>
              <h4>Tiêu chí nghiệm thu (đề xuất)</h4>
              <ul className="gt-ac">
                {proposal.list.map((a, i) => (
                  <li key={i}>
                    <label>
                      <input
                        type="checkbox"
                        checked={proposal.on.has(i)}
                        onChange={() =>
                          setProposal((p) => {
                            if (!p) return p;
                            const on = new Set(p.on);
                            if (on.has(i)) on.delete(i);
                            else on.add(i);
                            return { ...p, on };
                          })
                        }
                      />
                      {a}
                    </label>
                  </li>
                ))}
              </ul>
              <div className="gt-d-btns">
                <button
                  className="gt-pri"
                  disabled={proposal.on.size === 0}
                  onClick={() => {
                    patch({ acceptance: proposal.list.filter((_, i) => proposal.on.has(i)), missingAC: false });
                    setProposal(null);
                  }}
                >
                  Duyệt, ghi vào task
                </button>
                <button className="tkbtn" onClick={() => setProposal(null)}>
                  Bỏ đề xuất
                </button>
              </div>
            </>
          ) : (
            t &&
            t.acceptance.length > 0 && (
              <>
                <h4>Tiêu chí nghiệm thu</h4>
                <ul className="gt-ac">
                  {t.acceptance.map((a, i) => (
                    <li key={i}>☐ {a}</li>
                  ))}
                </ul>
              </>
            )
          )}
          {files.length > 0 && (
            <>
              <h4>File dự kiến sửa</h4>
              <div className="gt-files">
                {files.map((f) => (
                  <code key={f}>{f}</code>
                ))}
              </div>
            </>
          )}
          {deps.length > 0 && (
            <>
              <h4>Phụ thuộc</h4>
              <p className="gt-d-text">
                {deps.join(', ')}: task này vào hàng chờ, chạy khi {deps.length > 1 ? 'các task trên' : 'task trên'} đã gộp.
              </p>
            </>
          )}
          {t && (
            <>
              <h4>Sẽ lưu thành</h4>
              <div className="gt-files">
                <code>docs/tasks/{row.match?.taskId ?? row.id}.md</code>
                {t.jiraKey && <code>jira: {t.jiraKey}</code>}
              </div>
            </>
          )}
          {showQuote && t?.quote && <blockquote className="gt-quote">{t.quote}</blockquote>}
          {t && onEdit && !row.match && (
            <div className="gt-d-btns">
              <button className="tkbtn" onClick={() => setEditing(true)}>
                Sửa
              </button>
              <button className="tkbtn" disabled={t.acceptance.length < 2} title={t.acceptance.length < 2 ? 'Cần ít nhất 2 tiêu chí để tách' : 'Chia đôi tiêu chí thành 2 task'} onClick={split}>
                Tách nhỏ
              </button>
              {others.length > 0 && (
                <span className="gt-merge">
                  <select value={mergeWith} onChange={(e) => setMergeWith(e.target.value)} aria-label="Gộp với task">
                    <option value="">Gộp với…</option>
                    {others.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.id} · {o.title}
                        </option>
                      ))}
                  </select>
                  {mergeWith && (
                    <button className="tkbtn" onClick={merge}>
                      Gộp
                    </button>
                  )}
                </span>
              )}
              {t.quote && (
                <button className="tkbtn" onClick={() => setShowQuote((s) => !s)}>
                  {showQuote ? 'Ẩn đoạn PRD' : 'Xem đoạn PRD'}
                </button>
              )}
              {t.jiraKey && <JiraLink jiraKey={t.jiraKey} />}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function JiraLink({ jiraKey }: { jiraKey: string }) {
  const [base, setBase] = useState<string | null>(null);
  useEffect(() => {
    parallelApi
      .jiraConfig()
      .then((r) => setBase(r.config?.baseUrl ?? null))
      .catch(() => {});
  }, []);
  if (!base) return null;
  return (
    <a className="tkbtn" href={`${base}/browse/${jiraKey}`} target="_blank" rel="noreferrer">
      Mở trên Jira
    </a>
  );
}
