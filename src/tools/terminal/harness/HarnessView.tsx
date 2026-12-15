import { type ReactNode, useEffect, useMemo, useState } from 'react';
import {
  applyPreset,
  defaultHarness,
  GATE_TEXT,
  type GateType,
  type Harness,
  type HarnessLimits,
  matchPreset,
  plannedFiles,
  PRESETS,
  RULES,
  type StageId,
  STAGES,
  stageOf,
  walkthrough,
} from '../../../../shared/harness.ts';
import { MODELS, type ModelChoice } from '../../../../shared/models.ts';
import { parallelApi } from '../parallel/api.ts';
import { harnessApi } from './api.ts';
import './harness.css';

// Màn cấu hình Quy trình làm việc của Agent (AGT-08, mục 8.2): chọn nhanh, sơ đồ bước, luật an toàn,
// giới hạn; cột phải là ví dụ một task sẽ chạy thế nào. Chỉ ghi vào repo khi bấm Lưu.

const ICON: Record<StageId, string> = { task: '📥', plan: '📝', code: '⌨️', test: '🧪', review: '👀', merge: '🔀' };
const GATES: GateType[] = ['auto', 'you', 'hook'];

interface Props {
  repo: string;
  repoName: string;
  onClose: () => void;
}

export function HarnessView({ repo, repoName, onClose }: Props) {
  const [saved, setSaved] = useState<Harness | null>(null);
  const [draft, setDraft] = useState<Harness | null>(null);
  const [detected, setDetected] = useState({ test: '', lint: '' });
  const [everSaved, setEverSaved] = useState(false);
  const [selected, setSelected] = useState<StageId>('plan');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [closeAsk, setCloseAsk] = useState(false);
  const [example, setExample] = useState('URL-002');

  useEffect(() => {
    harnessApi
      .get(repo)
      .then((r) => {
        setSaved(r.harness);
        setDraft(r.harness);
        setDetected(r.detected);
        setEverSaved(r.saved);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
    parallelApi
      .tasks(repo)
      .then((r) => r.tasks[0] && setExample(r.tasks[0].id))
      .catch(() => {});
  }, [repo]);

  const dirty = useMemo(() => !!draft && !!saved && (JSON.stringify(draft) !== JSON.stringify(saved) || !everSaved), [draft, saved, everSaved]);

  const tryClose = () => {
    if (dirty && !closeAsk) {
      setCloseAsk(true);
      return;
    }
    onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      tryClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });

  const edit = (fn: (h: Harness) => Harness) => {
    setCloseAsk(false);
    setNotice(null);
    setDraft((h) => {
      if (!h) return h;
      const next = fn(h);
      return { ...next, preset: matchPreset(next) };
    });
  };
  const setStage = (id: StageId, change: { gate?: GateType; enabled?: boolean }) =>
    edit((h) => ({ ...h, stages: h.stages.map((s) => (s.id === id ? { ...s, ...change } : s)) }));
  const setLimit = (key: keyof HarnessLimits, value: number) => edit((h) => ({ ...h, limits: { ...h.limits, [key]: value } }));

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      const r = await harnessApi.save(repo, draft);
      setSaved(r.harness);
      setDraft(r.harness);
      setEverSaved(true);
      setCloseAsk(false);
      setNotice(`Đã lưu, ghi ${r.written.length} file vào repo. Agent giao từ giờ sẽ đi theo quy trình này.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tko" onMouseDown={(e) => e.target === e.currentTarget && tryClose()}>
      <div className="tkm hn-m" role="dialog" aria-label="Quy trình làm việc của Agent">
        <div className="tkh">
          <h2>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="5" cy="6" r="2" />
              <circle cx="19" cy="18" r="2" />
              <path d="M7 6h6a4 4 0 0 1 0 8H11a4 4 0 0 0 0 8h6" transform="translate(0 -2)" />
            </svg>
            Quy trình làm việc của Agent
          </h2>
          <span className="hn-sub">
            Agent sẽ đi qua các bước này cho mọi task trong repo <code>{repoName}</code>
          </span>
          <button className="ib" title="Đóng (Esc)" aria-label="Đóng" onClick={tryClose}>
            ✕
          </button>
        </div>

        {!draft ? (
          <div className="hn-load">{error ?? 'Đang đọc quy trình của repo…'}</div>
        ) : (
          <>
            <div className="hn-main">
              <Section n={1} title="Chọn nhanh một kiểu" hint="chọn xong vẫn chỉnh từng bước được">
                <div className="hn-presets">
                  {PRESETS.map((p) => (
                    <button
                      key={p.id}
                      className={`hn-preset${draft.preset === p.id ? ' is-on' : ''}`}
                      onClick={() => edit((h) => applyPreset(h, p.id))}
                    >
                      <b>
                        {p.title} <span>{p.tag}</span>
                      </b>
                      <p>{p.hint}</p>
                    </button>
                  ))}
                </div>
                {draft.preset === '' && <p className="hn-note">Đang dùng cách chỉnh riêng (không khớp kiểu nào ở trên).</p>}
              </Section>

              <Section n={2} title="Các bước Agent đi qua" hint="bấm vào một bước để chỉnh">
                <ul className="hn-legend">
                  {GATES.map((g) => (
                    <li key={g}>
                      <i className={`hn-dot is-${g}`} />
                      <b>{GATE_TEXT[g].title}</b> {GATE_TEXT[g].hint}.
                    </li>
                  ))}
                </ul>
                <div className="hn-flow">
                  {STAGES.map((meta, i) => {
                    const st = stageOf(draft, meta.id)!;
                    return (
                      <div key={meta.id} className="hn-flow-item">
                        {i > 0 && <span className="hn-arrow">→</span>}
                        <button
                          className={`hn-stage${selected === meta.id ? ' is-sel' : ''}${st.enabled ? '' : ' is-off'}`}
                          onClick={() => setSelected(meta.id)}
                        >
                          <span className="hn-ico">{ICON[meta.id]}</span>
                          <b>{meta.title}</b>
                          <span className={`hn-gate is-${st.enabled ? st.gate : 'off'}`}>{st.enabled ? GATE_TEXT[st.gate].title : 'Bỏ qua'}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
                <StageDetail
                  harness={draft}
                  id={selected}
                  onGate={(gate) => setStage(selected, { gate })}
                  onEnabled={(enabled) => setStage(selected, { enabled })}
                />
              </Section>

              <Section n={3} title="Luật an toàn" hint="luôn chạy ở mọi bước, Agent không tự tắt được">
                <div className="hn-rules">
                  {RULES.map((r) => {
                    const on = draft.rules.find((x) => x.id === r.id)?.enabled ?? false;
                    return (
                      <label key={r.id} className="hn-rule">
                        <span>
                          <b>{r.text}</b>
                          <small>{r.hint}</small>
                          <code>kỹ thuật: hook {r.tech}</code>
                        </span>
                        <input
                          type="checkbox"
                          className="hn-switch"
                          checked={on}
                          onChange={(e) =>
                            edit((h) => ({ ...h, rules: h.rules.map((x) => (x.id === r.id ? { ...x, enabled: e.target.checked } : x)) }))
                          }
                        />
                      </label>
                    );
                  })}
                </div>
              </Section>

              <Section n={4} title="Giới hạn">
                <div className="hn-limits">
                  <Stepper
                    label="Số Agent chạy cùng lúc"
                    hint={`Agent thứ ${draft.limits.maxAgents + 1} trở đi sẽ xếp hàng chờ.`}
                    value={draft.limits.maxAgents}
                    unit=""
                    min={1}
                    max={16}
                    step={1}
                    onChange={(v) => setLimit('maxAgents', v)}
                  />
                  <Stepper
                    label="Test đỏ: cho Agent tự sửa tối đa"
                    hint="Quá số lần này thì dừng và báo Lỗi cho bạn."
                    value={draft.limits.autoFixRetries}
                    unit="lần"
                    min={0}
                    max={10}
                    step={1}
                    onChange={(v) => setLimit('autoFixRetries', v)}
                  />
                  <Stepper
                    label="Một task chạy quá"
                    hint="thì dừng lại và báo bạn, tránh chạy vòng vòng."
                    value={draft.limits.timeoutMin}
                    unit="phút"
                    min={5}
                    max={600}
                    step={5}
                    onChange={(v) => setLimit('timeoutMin', v)}
                  />
                  <Stepper
                    label="Một task dùng quá"
                    hint="token thì dừng lại và báo bạn, tránh tốn chi phí."
                    value={draft.limits.maxTokensK}
                    unit="k token"
                    min={50}
                    max={5000}
                    step={50}
                    onChange={(v) => setLimit('maxTokensK', v)}
                  />
                </div>
              </Section>
            </div>

            <aside className="hn-side">
              <Example harness={draft} taskId={example} />
              <details className="hn-dev">
                <summary>Dành cho dev: file sẽ được ghi</summary>
                <ul>
                  {plannedFiles(draft).map((f) => (
                    <li key={f}>
                      <code>{f}</code>
                    </li>
                  ))}
                </ul>
                <p className="hn-note">
                  Các file này chỉ ở máy bạn, không vào git. Hook khai trong <code>.claude/settings.local.json</code> nên chạy cả khi bạn tự
                  mở <code>claude</code> trong repo. Hook khác của bạn giữ nguyên.
                </p>
                <label className="hn-field">
                  Lệnh test
                  <input
                    value={draft.commands.test}
                    placeholder={detected.test || 'vd. npm test'}
                    onChange={(e) => edit((h) => ({ ...h, commands: { ...h.commands, test: e.target.value } }))}
                  />
                </label>
                <label className="hn-field">
                  Lệnh kiểm tra code (lint)
                  <input
                    value={draft.commands.lint}
                    placeholder={detected.lint || 'vd. npm run lint'}
                    onChange={(e) => edit((h) => ({ ...h, commands: { ...h.commands, lint: e.target.value } }))}
                  />
                </label>
                <label className="hn-field">
                  Model mặc định khi giao task
                  <select value={draft.defaultModel} onChange={(e) => edit((h) => ({ ...h, defaultModel: e.target.value as ModelChoice }))}>
                    <option value="auto">Tự chọn theo cỡ task</option>
                    {MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
              </details>
            </aside>

            <footer className="hn-foot">
              <span className="hn-foot-t">
                {closeAsk ? (
                  <b className="hn-warn">Còn thay đổi chưa lưu. Bấm ✕ lần nữa để bỏ, hoặc Lưu quy trình.</b>
                ) : error ? (
                  <b className="hn-err">{error}</b>
                ) : notice ? (
                  <b className="hn-ok">{notice}</b>
                ) : dirty ? (
                  <b className="hn-warn">● {everSaved ? 'Có thay đổi chưa lưu' : 'Repo chưa có quy trình, đây là mặc định. Bấm Lưu để áp dụng.'}</b>
                ) : (
                  'Áp dụng cho cả khi chạy 1 Agent lẫn nhiều Agent.'
                )}
              </span>
              <button className="tkbtn" onClick={() => edit(() => defaultHarness(detected))}>
                Về mặc định
              </button>
              <button className="hn-save" disabled={busy || !dirty} onClick={() => void save()}>
                {busy ? 'Đang lưu…' : 'Lưu quy trình'}
              </button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}

function Section({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="hn-sec">
      <h3>
        {n} · {title} {hint && <small>{hint}</small>}
      </h3>
      {children}
    </section>
  );
}

function StageDetail({
  harness,
  id,
  onGate,
  onEnabled,
}: {
  harness: Harness;
  id: StageId;
  onGate: (g: GateType) => void;
  onEnabled: (on: boolean) => void;
}) {
  const meta = STAGES.find((m) => m.id === id)!;
  const st = stageOf(harness, id)!;
  const index = STAGES.indexOf(meta) + 1;
  return (
    <div className="hn-detail">
      <div className="hn-detail-h">
        <span className="hn-ico big">{ICON[id]}</span>
        <div>
          <b>
            Bước {index}: {meta.title}
          </b>
          <label className="hn-check">
            <input type="checkbox" checked={st.enabled} disabled={!meta.optional} onChange={(e) => onEnabled(e.target.checked)} />
            {meta.optional ? 'Dùng bước này' : 'Bước bắt buộc'}
          </label>
        </div>
      </div>
      <dl>
        <dt>Agent làm gì</dt>
        <dd>{meta.does}.</dd>
        <dt>Khi nào được đi tiếp?</dt>
        <dd className="hn-gates">
          {GATES.map((g) => {
            const allowed = meta.gates.includes(g);
            return (
              <button
                key={g}
                className={`hn-gate-opt${st.gate === g ? ' is-on' : ''}`}
                disabled={!allowed || !st.enabled}
                title={allowed ? undefined : 'Bước này không dùng được cách này'}
                onClick={() => onGate(g)}
              >
                <b>
                  <i className={`hn-dot is-${g}`} /> {GATE_TEXT[g].title}
                </b>
                <small>{GATE_TEXT[g].hint}.</small>
              </button>
            );
          })}
        </dd>
        <dt>Nếu không đạt</dt>
        <dd>{meta.onFail === '–' ? 'Không có kiểm tra ở bước này.' : `${meta.onFail}.`}</dd>
      </dl>
    </div>
  );
}

function Stepper(p: {
  label: string;
  hint: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  const set = (v: number) => p.onChange(Math.min(p.max, Math.max(p.min, v)));
  return (
    <div className="hn-step">
      <div>
        <b>{p.label}</b>
        <small>{p.hint}</small>
      </div>
      <div className="hn-step-c">
        <button aria-label="Giảm" disabled={p.value <= p.min} onClick={() => set(p.value - p.step)}>
          −
        </button>
        <span>
          {p.value}
          {p.unit && ` ${p.unit}`}
        </span>
        <button aria-label="Tăng" disabled={p.value >= p.max} onClick={() => set(p.value + p.step)}>
          +
        </button>
      </div>
    </div>
  );
}

/** Cột phải: task ví dụ đi qua quy trình, đổi ngay khi chỉnh */
function Example({ harness, taskId }: { harness: Harness; taskId: string }) {
  const steps = walkthrough(harness);
  const stops = steps.filter((s) => s.stops).length;
  return (
    <div className="hn-ex">
      <h3>Ví dụ: task {taskId} sẽ chạy như thế nào</h3>
      <ol>
        {steps.map((s) => (
          <li key={s.id} className={s.stops ? 'is-stop' : ''}>
            <span className="hn-ico">{ICON[s.id]}</span>
            <div>
              <b>{s.title}</b>
              <p>{s.id === 'task' ? `Agent mở docs/tasks/${taskId}.md, tạo nhánh feat/${taskId}-… riêng.` : s.text}</p>
              {s.stops && <em className="hn-tag is-you">▪ Dừng ở đây chờ bạn bấm Duyệt</em>}
              {s.gate === 'hook' && <em className="hn-tag is-hook">✓ Máy kiểm tra đạt, tự đi tiếp</em>}
            </div>
          </li>
        ))}
      </ol>
      <p className="hn-count">
        {stops === 0 ? (
          <>Bạn không cần can thiệp, trừ khi test đỏ quá {harness.limits.autoFixRetries} lần hoặc có xung đột.</>
        ) : (
          <>
            Bạn cần can thiệp <b>{stops} lần</b> cho mỗi task.
          </>
        )}
      </p>
    </div>
  );
}
