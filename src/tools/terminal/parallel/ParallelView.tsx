import { useEffect, useState } from 'react';
import { answerChoices } from '../AgentView.tsx';
import { type AgentView, fileOverlaps, parallelApi } from './api.ts';
import {
  AgentActions,
  type AgentCallbacks,
  baseName,
  fmtElapsed,
  Gubi,
  gubiAction,
  ModelTag,
  StageTrack,
  shortPath,
  StatusPill,
} from './common.tsx';
import { GiveTask } from './GiveTask.tsx';

// Màn Chạy song song (mục 5 tài liệu): mỗi Agent một thẻ, băng cảnh báo trùng file, hàng chờ ở chân.

interface Props extends AgentCallbacks {
  repo: string;
  repoName: string;
  agents: AgentView[];
  maxAgents: number;
  error: string | null;
  onClose: () => void;
  onOpenHarness: () => void;
  /** Màn khác (Quy trình) đang mở đè lên: không tự đóng khi bấm Esc */
  covered?: boolean;
}

export function ParallelView({ repo, repoName, agents, maxAgents, error, onClose, onOpenHarness, covered, ...cb }: Props) {
  const [giveOpen, setGiveOpen] = useState(false);
  const [focus, setFocus] = useState<[string, string] | null>(null);

  // Esc: hộp Giao task đang mở thì hộp đó tự đóng trước
  useEffect(() => {
    if (giveOpen || covered) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [giveOpen, covered, onClose]);

  const cards = agents.filter((a) => a.phase !== 'queued' && a.phase !== 'merged');
  const queue = agents.filter((a) => a.phase === 'queued');
  const merged = agents.filter((a) => a.phase === 'merged');
  const live = agents.filter((a) => a.phase === 'live').length;
  const count = (s: AgentView['status']) => cards.filter((a) => a.status === s).length;
  const overlaps = fileOverlaps(agents);
  const byId = new Map(agents.map((a) => [a.id, a]));

  /** Gợi ý gộp Agent nào trước: Agent đã xong trước, cùng trạng thái thì Agent giao trước */
  const order = (x: AgentView, y: AgentView): [AgentView, AgentView] => {
    const rank = (a: AgentView) => (a.status === 'done' ? 0 : a.status === 'err' ? 2 : 1);
    const diff = rank(x) - rank(y) || x.createdAt - y.createdAt;
    return diff <= 0 ? [x, y] : [y, x];
  };

  return (
    <div className="tko" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="tkm pa-m" role="dialog" aria-label="Chạy song song">
        <div className="tkh">
          <h2>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <rect x="3" y="3" width="7" height="7" rx="1.5" />
              <rect x="14" y="3" width="7" height="7" rx="1.5" />
              <rect x="3" y="14" width="7" height="7" rx="1.5" />
              <rect x="14" y="14" width="7" height="7" rx="1.5" />
            </svg>
            Chạy song song
            <span className="pa-sub">{repoName}</span>
          </h2>
          <div className="pa-sum">
            <span>
              <b>
                {live}/{maxAgents}
              </b>{' '}
              Agent
            </span>
            <span className="is-run">{count('run')} đang chạy</span>
            <span className="is-wait">{count('wait')} chờ bạn</span>
            <span className="is-done">{count('done')} xong</span>
            <span className="is-err">{count('err')} lỗi</span>
            {queue.length > 0 && <span>{queue.length} chờ chạy</span>}
          </div>
          <button className="tkbtn" title="Các bước, luật an toàn, giới hạn cho Agent của repo" onClick={onOpenHarness}>
            Quy trình
          </button>
          <button className="sr-pri sm" onClick={() => setGiveOpen(true)}>
            + Giao task mới
          </button>
          <button className="ib" title="Đóng (Esc)" aria-label="Đóng" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="pa-body">
          {error && <p className="pa-error">{error}</p>}
          {overlaps.map(([a, b, files]) => {
            const [first, second] = order(byId.get(a)!, byId.get(b)!);
            return (
              <div key={`${a}-${b}`} className="pa-warn">
                <span>
                  ⚠ <b>{first.taskId}</b> và <b>{second.taskId}</b> cùng sửa <code>{files.map(baseName).join(', ')}</code>. Nên gộp{' '}
                  {first.taskId} trước rồi để {second.taskId} rebase, tránh xung đột.
                </span>
                <button className="pa-btn" onClick={() => setFocus((f) => (f?.[0] === a && f[1] === b ? null : [a, b]))}>
                  {focus?.[0] === a && focus[1] === b ? 'Bỏ đánh dấu' : 'Xem 2 Agent này'}
                </button>
              </div>
            );
          })}

          {cards.length === 0 ? (
            <div className="pa-empty">
              {queue.length > 0
                ? 'Các task đang trong hàng chờ, sẽ chạy khi có chỗ hoặc khi task phụ thuộc đã gộp.'
                : 'Chưa có Agent nào. Bấm “+ Giao task mới” để chọn task trong docs/tasks và giao cho Agent.'}
            </div>
          ) : (
            <div className="pa-grid">
              {cards.map((a) => (
                <AgentCard key={a.id} agent={a} agents={agents} cb={cb} focused={focus?.includes(a.id) ?? false} />
              ))}
            </div>
          )}
          {merged.length > 0 && (
            <p className="pa-merged">
              Đã gộp: {merged.map((a) => `${a.taskId} → ${a.baseBranch}`).join(' · ')}
            </p>
          )}
        </div>

        <div className="pa-queue">
          <b>Hàng chờ</b>
          {queue.length === 0 && <span className="pa-dim">trống</span>}
          {queue.map((a) => (
            <span key={a.id} className="pa-q" title={a.stageNote}>
              <code>{a.taskId}</code> {a.title}
              {a.waitingFor.length > 0 && <em> · chờ {a.waitingFor.join(', ')}</em>}
              <button className="pa-x" title="Bỏ khỏi hàng chờ" aria-label={`Bỏ ${a.taskId} khỏi hàng chờ`} onClick={() => void parallelApi.stop(a.id).then(cb.onChanged, cb.onChanged)}>
                ×
              </button>
            </span>
          ))}
          <span className="pa-dim pa-note">Tự chạy khi có chỗ trống · mỗi Agent một git worktree riêng, không giẫm code nhau</span>
        </div>
      </div>
      {giveOpen && (
        <GiveTask
          repo={repo}
          repoName={repoName}
          freeSlots={Math.max(0, maxAgents - live)}
          onClose={() => setGiveOpen(false)}
          onGiven={() => {
            setGiveOpen(false);
            cb.onChanged();
          }}
        />
      )}
    </div>
  );
}

function AgentCard({ agent, agents, cb, focused }: { agent: AgentView; agents: AgentView[]; cb: AgentCallbacks; focused: boolean }) {
  const shared = new Set(
    fileOverlaps(agents)
      .filter(([a, b]) => a === agent.id || b === agent.id)
      .flatMap(([, , files]) => files),
  );
  const pct =
    agent.totalSteps > 0
      ? Math.round((agent.step / agent.totalSteps) * 100)
      : agent.status === 'done'
        ? 100
        : agent.status === 'run'
          ? 35
          : 60;
  // Màn hỏi tin thư mục: lựa chọn thứ hai là "Yes, I trust": mũi tên xuống rồi Enter
  const choices =
    agent.screenPrompt === 'trust'
      ? [
          { label: 'Tin repo này', keys: '\x1b[B', then: '\r' },
          { label: 'Không, thoát', keys: '\x1b' },
        ]
      : agent.status === 'wait' && agent.live
        ? answerChoices(agent.live)
        : [];
  const [sendError, setSendError] = useState<string | null>(null);
  // Phím Enter gửi riêng sau phím chọn một nhịp, để Claude Code không coi cả cụm là nội dung dán
  const answer = (keys: string, then?: string) =>
    void parallelApi
      .input(agent.id, keys)
      .then(() => then && new Promise((r) => setTimeout(r, 150)).then(() => parallelApi.input(agent.id, then)))
      .then(() => setSendError(null))
      .catch((err: Error) => setSendError(err.message))
      .finally(cb.onChanged);

  return (
    <article className={`pa-card is-${agent.status}${focused ? ' is-focus' : ''}`}>
      <header className="pa-card-h">
        <Gubi action={gubiAction(agent)} size={40} />
        <div className="pa-card-t">
          <h3>
            <code>{agent.taskId}</code> {agent.title}
          </h3>
          <small className="pa-mono" title={`${agent.branch} · ${agent.worktree ?? ''}`}>
            {agent.branch} · {shortPath(agent.worktree)}
          </small>
        </div>
        <ModelTag agent={agent} onChanged={cb.onChanged} />
        <StatusPill status={agent.status} agent={agent} />
      </header>
      <div className="pa-progress">
        <span className="pa-stage-t" title={agent.stageNote}>
          {agent.stageNote || '—'}
        </span>
        <i className={`pa-bar is-${agent.status}`}>
          <b style={{ width: `${pct}%` }} />
        </i>
        <span className="pa-dim">{fmtElapsed(agent.elapsedMs)}</span>
      </div>
      <StageTrack agent={agent} />
      <pre className="pa-tail">{agent.tail.slice(-6).join('\n') || ' '}</pre>
      {agent.status === 'wait' && !agent.waitFor && (
        <div className="pa-ask">
          <p>
            <b>Hỏi:</b> {agent.screenPrompt ? agent.stageNote : (agent.live?.waitingFor ?? 'Agent đang chờ bạn trả lời')}
          </p>
          {choices.length > 0 ? (
            <div className="pa-ask-btns">
              {choices.map((c) => (
                <button key={c.label} className="pa-btn" onClick={() => answer(c.keys, 'then' in c ? c.then : undefined)}>
                  {c.label}
                </button>
              ))}
            </div>
          ) : (
            <small className="pa-dim">Trả lời trong terminal của Agent</small>
          )}
          {sendError && <p className="pa-error">{sendError}</p>}
        </div>
      )}
      <footer className="pa-card-f">
        <div className="pa-files">
          {agent.filesTouched.slice(0, 6).map((f) => (
            <span key={f} className={`pa-file${shared.has(f) ? ' is-shared' : ''}`} title={f}>
              {baseName(f)}
            </span>
          ))}
          {agent.filesTouched.length > 6 && <span className="pa-file">+{agent.filesTouched.length - 6}</span>}
        </div>
        <AgentActions agent={agent} cb={cb} />
      </footer>
    </article>
  );
}
