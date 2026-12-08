import { useState } from 'react';
import { modelInfo } from '../../../../shared/models.ts';
import { GUBI, type GubiAction } from '../gubi.js';
import { kindOfTool } from '../icons.ts';
import { type AgentStatus, type AgentView, parallelApi, STATUS_TEXT } from './api.ts';

// Mảnh giao diện dùng chung giữa panel Agent và màn Chạy song song.

/** Tư thế GUBI theo trạng thái Agent: đang chạy thì theo tool đang dùng */
export function gubiAction(agent: AgentView): GubiAction {
  switch (agent.status) {
    case 'wait':
      return 'cho';
    case 'done':
    case 'merged':
      return 'xong';
    case 'err':
      return 'loi';
    case 'stop':
    case 'queue':
      return 'ngu';
    default: {
      const tool = agent.live?.currentTool;
      return tool ? (GUBI.map[kindOfTool(tool.name, tool.command)] ?? 'chay') : 'nghi';
    }
  }
}

export function Gubi({ action, size }: { action: GubiAction; size: number }) {
  return <span className="pa-gubi" dangerouslySetInnerHTML={{ __html: GUBI.svg(action, { size }) }} />;
}

export function StatusPill({ status, agent }: { status: AgentStatus; agent?: AgentView }) {
  const text =
    status === 'run' && agent && agent.totalSteps > 0 ? `${agent.step}/${agent.totalSteps}` : STATUS_TEXT[status];
  return <span className={`pa-pill is-${status}`}>{text}</span>;
}

export function ModelTag({ agent }: { agent: AgentView }) {
  return (
    <span className="pa-model" title="Model của Agent (đổi model có ở bản sau)">
      {modelInfo(agent.model).label}
    </span>
  );
}

export function fmtElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** Rút gọn đường dẫn worktree về dạng ../<thư mục cha>/<tên> cho gọn dòng */
export const shortPath = (p: string | null) => (p ? `../${p.split('/').slice(-2).join('/')}` : '');
export const baseName = (p: string) => p.split('/').pop() ?? p;

/** Chạy một thao tác lên Agent, giữ trạng thái đang chạy và câu lỗi để hiện tại chỗ */
export function useAgentAction(onDone: () => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
      onDone();
    }
  };
  return { busy, error, run, clearError: () => setError(null) };
}

export interface AgentCallbacks {
  onOpenTerminal: (agent: AgentView) => void;
  onReviewDiff: (agent: AgentView) => void;
  onChanged: () => void;
}

/** Nút hành động theo trạng thái: Dừng / Review diff + Gộp / Chạy lại + Gỡ… */
export function AgentActions({ agent, cb, compact }: { agent: AgentView; cb: AgentCallbacks; compact?: boolean }) {
  const { busy, error, run } = useAgentAction(cb.onChanged);
  const btn = (key: string, label: string, fn: () => Promise<unknown>, primary = false, title?: string) => (
    <button
      key={key}
      className={primary ? 'pa-btn is-pri' : 'pa-btn'}
      disabled={busy !== null}
      title={title}
      onClick={() => void run(key, fn)}
    >
      {busy === key ? '…' : label}
    </button>
  );
  const open = (label = 'Mở terminal') => (
    <button key="open" className="pa-btn" onClick={() => cb.onOpenTerminal(agent)}>
      {label}
    </button>
  );
  const mergeTitle = `Rebase lên ${agent.baseBranch}, gộp fast-forward rồi gỡ worktree (nhánh giữ lại)`;
  const list = [];
  switch (agent.status) {
    case 'run':
    case 'wait':
      if (!compact) list.push(open());
      list.push(btn('stop', 'Dừng', () => parallelApi.stop(agent.id), false, 'Tắt claude, worktree và nhánh giữ nguyên'));
      break;
    case 'done':
      list.push(
        <button key="review" className="pa-btn" onClick={() => cb.onReviewDiff(agent)}>
          Review diff
        </button>,
      );
      list.push(btn('merge', `Gộp vào ${agent.baseBranch}`, () => parallelApi.merge(agent.id), true, mergeTitle));
      break;
    case 'stop':
    case 'err':
      if (agent.worktree && !compact) list.push(open('Mở thư mục'));
      list.push(btn('resume', 'Chạy lại', () => parallelApi.resume(agent.id), true));
      if (agent.worktree) list.push(btn('merge', 'Gộp', () => parallelApi.merge(agent.id), false, mergeTitle));
      list.push(btn('remove', 'Gỡ', () => parallelApi.remove(agent.id), false, 'Gỡ Agent và worktree (nhánh giữ lại). Còn việc chưa commit thì không gỡ.'));
      break;
    case 'queue':
      list.push(btn('stop', 'Bỏ khỏi hàng chờ', () => parallelApi.stop(agent.id)));
      break;
    case 'merged':
      list.push(btn('remove', 'Ẩn', () => parallelApi.remove(agent.id), false, 'Bỏ khỏi danh sách'));
      break;
  }
  return (
    <>
      <div className="pa-actions">{list}</div>
      {error && <p className="pa-error">{error}</p>}
    </>
  );
}
