import { useEffect, useState } from 'react';
import { type AgentState, backgroundCount, buildSteps, isAgentActive, stepsDone } from './agent.ts';
import { StepTile } from './AgentView.tsx';

// Dải tiến độ mỏng ngay dưới thanh tab: chuỗi icon bước + "n/N · trạng thái · bước hiện tại".
// Hiện khi agent đang chạy hoặc chờ; xong thì hiện "Xong" 3 giây rồi ẩn. Bấm để mở panel Agent.

const MAX_DOTS = 12;

export function MiniProgress({ agent, onOpen }: { agent: AgentState | null; onOpen: () => void }) {
  const active = isAgentActive(agent);
  const endedAt = agent && !active ? agent.turnEndedAt : null;
  const [showDone, setShowDone] = useState(false);

  useEffect(() => {
    if (!endedAt || Date.now() - endedAt > 3000) {
      setShowDone(false);
      return;
    }
    setShowDone(true);
    const timer = setTimeout(() => setShowDone(false), 3000 - (Date.now() - endedAt));
    return () => clearTimeout(timer);
  }, [endedAt]);

  if (!agent || (!active && !showDone)) return null;
  const { steps, fromTodos } = buildSteps(agent);
  if (steps.length === 0) return null;

  const done = stepsDone(steps);
  const current = steps.find((s) => s.status === 'run' || s.status === 'cur');
  const shown = steps.slice(-MAX_DOTS);

  return (
    <button className="mini" onClick={onOpen} title="Mở panel Agent">
      <span className="mdots" aria-hidden="true">
        {shown.map((step) => (
          <StepTile key={step.key} step={step} small />
        ))}
      </span>
      <span className="mtxt">
        {fromTodos && (
          <>
            <b>
              {done}/{steps.length}
            </b>
            {' · '}
          </>
        )}
        {active ? (
          agent.status === 'waiting' ? (
            <span className="st is-wait">Chờ bạn</span>
          ) : agent.status === 'background' ? (
            <span className="st is-run">Chờ tác vụ nền</span>
          ) : (
            <span className="st is-run">Đang chạy</span>
          )
        ) : agent.status === 'interrupted' ? (
          <span className="st is-stop">Đã dừng</span>
        ) : (
          <span className="st is-ok">Xong</span>
        )}
        {' · '}
        {active
          ? agent.status === 'background'
            ? `còn ${backgroundCount(agent)} shell chạy nền`
            : (current?.title ?? 'Đang suy nghĩ…')
          : agent.status === 'interrupted'
            ? `sau ${done}/${steps.length} ${fromTodos ? 'bước' : 'việc'}`
            : fromTodos
              ? 'tất cả các bước'
              : `${agent.toolCount} việc`}
      </span>
      <span className="mopen">Xem chi tiết ›</span>
    </button>
  );
}
