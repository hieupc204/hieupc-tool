import { useEffect, useState } from 'react';
import { type ModelChoice, MODELS } from '../../../../shared/models.ts';
import { parallelApi, type TaskItem } from './api.ts';

// Giao task (bản đầu): chọn task có sẵn trong docs/tasks, chọn model mặc định, giao cho Agent.
// Phân task từ PRD / Jira (mục 6.1, 6.2) làm ở AGT-05, AGT-06.

const PHASE_TEXT: Record<string, string> = {
  queued: 'trong hàng chờ',
  live: 'đang chạy',
  stopped: 'đã giao, đang dừng',
  error: 'đã giao, lỗi',
  merged: 'đã gộp',
};

interface Props {
  repo: string;
  freeSlots: number;
  onClose: () => void;
  onGiven: () => void;
}

export function GiveTask({ repo, freeSlots, onClose, onGiven }: Props) {
  const [tasks, setTasks] = useState<TaskItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [model, setModel] = useState<ModelChoice>('auto');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    parallelApi
      .tasks(repo)
      .then((r) => setTasks(r.tasks))
      .catch((err: Error) => setLoadError(err.message));
  }, [repo]);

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

  const free = (t: TaskItem) => !t.agentId;
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Ước lượng chạy ngay / vào hàng chờ: task có phụ thuộc nằm trong nhóm chọn hoặc chưa gộp thì chờ
  const chosen = (tasks ?? []).filter((t) => picked.has(t.id));
  const pending = new Set((tasks ?? []).filter((t) => t.agentId || picked.has(t.id)).map((t) => t.id));
  const blocked = chosen.filter((t) => t.dependsOn.some((d) => pending.has(d)));
  const runNow = Math.min(freeSlots, chosen.length - blocked.length);
  const queued = chosen.length - runNow;

  const give = async () => {
    setBusy(true);
    setError(null);
    try {
      await parallelApi.give(
        repo,
        chosen.map((t) => ({ taskId: t.id, model })),
      );
      onGiven();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tko pa-give-o" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="tkm pa-give" role="dialog" aria-label="Giao task mới">
        <div className="tkh">
          <h2>Giao task mới</h2>
          <span className="pa-sub">Task có sẵn trong docs/tasks</span>
          <button className="ib" title="Đóng (Esc)" aria-label="Đóng" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="pa-give-list">
          {loadError && <p className="pa-error">{loadError}</p>}
          {!tasks && !loadError && <p className="pa-empty">Đang đọc docs/tasks…</p>}
          {tasks?.length === 0 && (
            <p className="pa-empty">Repo chưa có file task nào trong docs/tasks. Tạo file docs/tasks/&lt;MÃ&gt;.md trước.</p>
          )}
          {tasks?.map((t) => (
            <label key={t.id} className={`pa-task${free(t) ? '' : ' is-off'}`}>
              <input type="checkbox" disabled={!free(t)} checked={picked.has(t.id)} onChange={() => toggle(t.id)} />
              <code>{t.id}</code>
              <span className="pa-task-t">{t.title}</span>
              {t.dependsOn.length > 0 && <span className="pa-tag">← {t.dependsOn.join(', ')}</span>}
              {t.size && <span className="pa-tag">{t.size}</span>}
              {t.phase && <span className="pa-tag is-state">{PHASE_TEXT[t.phase]}</span>}
            </label>
          ))}
        </div>
        <div className="pa-give-f">
          <span>
            Đã chọn <b>{chosen.length}</b>
            {chosen.length > 0 && (
              <>
                {' '}
                · {runNow} chạy ngay · {queued} vào hàng chờ
              </>
            )}
          </span>
          <label className="pa-model-pick">
            Model
            <select value={model} onChange={(e) => setModel(e.target.value as ModelChoice)}>
              <option value="auto">Tự chọn theo độ khó (S Haiku · M Sonnet · L Opus)</option>
              {MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} · {m.note}
                </option>
              ))}
            </select>
          </label>
          <button className="sr-pri sm" disabled={busy || chosen.length === 0} onClick={() => void give()}>
            {busy ? 'Đang giao…' : `Giao cho Agent (${chosen.length})`}
          </button>
        </div>
        {error && <p className="pa-error pa-give-err">{error}</p>}
      </div>
    </div>
  );
}
