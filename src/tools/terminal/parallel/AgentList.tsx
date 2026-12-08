import type { DotState } from '../agent.ts';
import { GUBI } from '../gubi.js';
import { type AgentView, fileOverlaps, isOpen } from './api.ts';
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

// Đầu panel Agent (mục 4 tài liệu): khối "AGENT ĐANG CHẠY · N" gồm Phiên chính + mỗi Agent một dòng,
// và thẻ thông tin của Agent khi tab đang chọn là tab terminal của Agent đó.

const MAIN_PILL: Record<DotState, string> = { idle: 'Rảnh', run: 'Đang chạy', wait: 'Chờ bạn', ok: 'Xong', stop: 'Đã dừng', error: 'Lỗi' };
const MAIN_GUBI = { idle: 'ngu', run: 'chay', wait: 'cho', ok: 'xong', stop: 'ngu', error: 'loi' } as const;

interface ListProps {
  agents: AgentView[];
  /** Tab đang chọn là tab của Agent nào; null = đang ở phiên chính */
  activeAgentId: string | null;
  mainTitle: string;
  mainDot: DotState;
  onPickMain: () => void;
  onPick: (agent: AgentView) => void;
  onOpenOverview: () => void;
  onOpenHarness: () => void;
}

export function AgentList({ agents, activeAgentId, mainTitle, mainDot, onPickMain, onPick, onOpenOverview, onOpenHarness }: ListProps) {
  const shown = agents.filter(isOpen);
  if (shown.length === 0) return null;
  return (
    <section className="pa-list" aria-label="Agent đang chạy">
      <div className="pa-list-h">
        <span>AGENT ĐANG CHẠY · {shown.length}</span>
        <span>
          <button className="pa-link" onClick={onOpenHarness}>
            Quy trình
          </button>
          <button className="pa-link" onClick={onOpenOverview}>
            Tổng quan
          </button>
        </span>
      </div>
      <div className="pa-rows">
        <button className={`pa-row${activeAgentId === null ? ' on' : ''}`} onClick={onPickMain}>
          <Gubi action={MAIN_GUBI[mainDot]} size={28} />
          <span className="pa-row-t">
            <b>Phiên chính</b>
            <small title={mainTitle}>{mainTitle}</small>
          </span>
          <span className={`pa-pill is-main-${mainDot}`}>{MAIN_PILL[mainDot]}</span>
        </button>
        {shown.map((a) => (
          <button
            key={a.id}
            className={`pa-row${a.id === activeAgentId ? ' on' : ''}`}
            title={`${a.taskId} · ${a.title}\n${a.stageNote}`}
            onClick={() => onPick(a)}
          >
            <Gubi action={gubiAction(a)} size={28} />
            <span className="pa-row-t">
              <b>{a.taskId}</b>
              <small>{a.title}</small>
            </span>
            <StatusPill status={a.status} agent={a} />
          </button>
        ))}
      </div>
    </section>
  );
}

/** Thẻ thông tin Agent ở panel phải khi đang xem tab terminal của Agent */
export function AgentInfo({ agent, agents, cb }: { agent: AgentView; agents: AgentView[]; cb: AgentCallbacks }) {
  const shared = new Set(
    fileOverlaps(agents)
      .filter(([a, b]) => a === agent.id || b === agent.id)
      .flatMap(([, , files]) => files),
  );
  const act = gubiAction(agent);
  return (
    <section className="pa-info" aria-label={`Agent ${agent.taskId}`}>
      <div className="pa-info-top">
        <div className="pa-info-gubi">
          <Gubi action={act} size={44} />
          <small>GUBI · {GUBI.LABEL[act].toUpperCase()}</small>
        </div>
        <div className="pa-info-head">
          <StatusPill status={agent.status} agent={agent} />
          <h3 title={agent.title}>
            {agent.taskId} · {agent.title}
          </h3>
          <ModelTag agent={agent} onChanged={cb.onChanged} />
          <code className="pa-mono" title={agent.branch}>
            {agent.branch}
          </code>
          <code className="pa-mono" title={agent.worktree ?? ''}>
            {shortPath(agent.worktree)} · {fmtElapsed(agent.elapsedMs)}
          </code>
        </div>
      </div>
      <StageTrack agent={agent} />
      {agent.stageNote && <p className={`pa-stage is-${agent.status}`}>{agent.stageNote}</p>}
      {agent.filesTouched.length > 0 && (
        <div className="pa-files" aria-label="File đang sửa">
          {agent.filesTouched.slice(0, 12).map((f) => (
            <span key={f} className={`pa-file${shared.has(f) ? ' is-shared' : ''}`} title={shared.has(f) ? `${f} · Agent khác cũng sửa file này` : f}>
              {baseName(f)}
            </span>
          ))}
          {agent.filesTouched.length > 12 && <span className="pa-file">+{agent.filesTouched.length - 12}</span>}
        </div>
      )}
      <AgentActions agent={agent} cb={cb} compact />
    </section>
  );
}
