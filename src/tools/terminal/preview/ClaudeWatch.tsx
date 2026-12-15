import { useEffect, useState } from 'react';
import { type AgentState, agentApi, agentDot, buildSteps, formatDuration, isAgentActive, stepsDone, taskTitle } from '../agent.ts';
import { useNow } from '../AgentPanel.tsx';
import { StepTile } from '../AgentView.tsx';

// Khối "Claude đang sửa" ở cột phải màn Xem trước: sau khi gửi góp ý / Kiểm tra UI, hiện danh sách bước
// của phiên vừa nhận việc (giống panel Agent ngoài terminal) để theo dõi mà không phải chuyển màn.

const PILL = { idle: 'Rảnh', run: 'Đang chạy', wait: 'Chờ bạn', ok: 'Xong', stop: 'Đã dừng', error: 'Lỗi' } as const;
const POLL_MS = 1500;

export interface Watch {
  session: string;
  label: string;
  /** Lúc gửi: chỉ coi là lượt của lần gửi này khi lượt bắt đầu sau mốc này */
  since: number;
}

export function ClaudeWatch({ watch, onClose }: { watch: Watch; onClose: () => void }) {
  const [agent, setAgent] = useState<AgentState | null>(null);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    setAgent(null);
    setGone(false);
    const tick = async () => {
      try {
        const r = await agentApi.state(watch.session);
        if (!alive) return;
        setAgent((prev) => (JSON.stringify(prev) === JSON.stringify(r.agent) ? prev : r.agent));
      } catch {
        if (alive) setGone(true);
      }
      if (alive) timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [watch.session, watch.since]);

  // Lượt cũ (trước lúc gửi) chưa tính: chờ claude nhận tin
  const fresh = agent && agent.turnStartedAt != null && agent.turnStartedAt >= watch.since - 2000 ? agent : null;
  const active = isAgentActive(fresh);
  const now = useNow(active);

  const head = (pill: string, dot: string) => (
    <div className="pv-sec-h cw-h">
      <span>
        Claude đang sửa · {watch.label}
      </span>
      <span className={`pill is-${dot}`}>
        <i className={`dot d-${dot}`} />
        {pill}
      </span>
      <button className="uc-x" aria-label="Ẩn theo dõi" title="Ẩn (Claude vẫn chạy tiếp)" onClick={onClose}>
        ×
      </button>
    </div>
  );

  if (gone) {
    return (
      <div className="uc-sec cw">
        {head('Mất phiên', 'stop')}
        <p className="uc-empty">Tab terminal của {watch.label} đã đóng.</p>
      </div>
    );
  }
  if (!fresh) {
    return (
      <div className="uc-sec cw">
        {head('Chờ nhận việc', 'run')}
        <p className="uc-empty">Đã gửi, chờ Claude bắt đầu…</p>
      </div>
    );
  }

  const dot = agentDot(fresh);
  const { steps, fromTodos, hidden } = buildSteps(fresh);
  const done = stepsDone(steps);
  const elapsed = formatDuration((fresh.turnEndedAt ?? now) - (fresh.turnStartedAt ?? now));
  const pill = fresh.status === 'background' ? 'Chờ tác vụ nền' : PILL[dot];

  return (
    <div className="uc-sec cw">
      {head(pill, dot)}
      <div className="cw-meta">
        <b title={taskTitle(fresh)}>{taskTitle(fresh)}</b>
        <small>
          ⏱ {elapsed} · {fromTodos ? `${done}/${steps.length} bước` : `${(fresh.actions ?? []).length} việc`}
        </small>
      </div>
      {dot === 'wait' && <p className="cw-wait">Claude đang hỏi: {fresh.waitingFor ?? 'trả lời trong terminal'}</p>}
      {steps.length === 0 ? (
        <p className="uc-empty">Claude đang suy nghĩ, chưa làm việc gì…</p>
      ) : (
        <ol className="steps cw-steps">
          {hidden > 0 && <li className="steps-more">{hidden} việc trước đó</li>}
          {steps.map((step) => (
            <li key={step.key} className={step.status} data-kind={step.kind}>
              <StepTile step={step} />
              <div>
                <span className="tt">{step.title}</span>
                <small title={step.detail}>{step.detail}</small>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
