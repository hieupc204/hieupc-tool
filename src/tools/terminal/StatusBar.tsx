import { useEffect, useState } from 'react';
import { type AgentState, agentLabel, DOT_LABELS, type DotState, formatDuration, isAgentActive, type Usage } from './agent.ts';
import { useNow } from './AgentPanel.tsx';
import { BranchMenu } from './BranchMenu.tsx';
import type { ReviewResult } from './review.ts';
import { SyncMenu } from './SyncMenu.tsx';
import { clearSyncResult, useSyncJob } from './syncJobs.ts';
import { usageLevel } from './TerminalSettings.tsx';

// Thanh dưới terminal: powerline nhánh git → thư mục, số file thay đổi, ahead/behind so với origin (bấm để push/pull),
// bên phải là trạng thái agent (bấm để mở panel Agent).

interface Props {
  result: ReviewResult | null;
  /** Thư mục lúc mở tab, dùng tạm khi server chưa trả thư mục thật */
  cwd?: string;
  home: string;
  /** Vừa chuyển nhánh: đọc lại trạng thái repo ngay */
  onSwitched: () => void;
  /** Agent (Claude Code) đang chạy trong tab, null = không có */
  agent: AgentState | null;
  /** Trạng thái chung của tab (gồm cả việc không phải agent đang chạy trong terminal) */
  dot: DotState;
  onOpenAgent: () => void;
  /** Mức sử dụng gói Claude; null = không hiện */
  usage: Usage | null;
  onOpenUsage: () => void;
}

/**
 * Đường dẫn gọn: trong repo thì tính từ tên repo (web-tool/src/tools),
 * ngoài repo thì đổi thư mục nhà thành ~ và chỉ giữ hai cấp cuối.
 */
function shorten(dir: string, home: string, root: string | null): string {
  if (root && (dir === root || dir.startsWith(`${root}/`))) {
    return (root.split('/').pop() || root) + dir.slice(root.length);
  }
  const short = home && (dir === home || dir.startsWith(`${home}/`)) ? `~${dir.slice(home.length)}` : dir;
  const parts = short.split('/');
  if (parts.length <= 4) return short;
  return [parts[0] === '~' ? '~' : '', '…', ...parts.slice(-2)].join('/');
}

const BRANCH_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
    <circle cx="6" cy="5" r="2" />
    <circle cx="6" cy="19" r="2" />
    <circle cx="18" cy="7" r="2" />
    <path d="M6 7v10M18 9c0 5-6 4-11 8" />
  </svg>
);

const SYNC_ICON = { push: '↑ đẩy', pull: '↓ kéo', fetch: '⟳ lấy' } as const;
const DONE_SHORT = { push: 'đã đẩy', pull: 'đã kéo', fetch: 'đã lấy mới' } as const;
const FAIL_SHORT = { push: 'đẩy lỗi', pull: 'kéo lỗi', fetch: 'lấy lỗi' } as const;

export function StatusBar({ result, cwd, home, onSwitched, agent, dot, onOpenAgent, usage, onOpenUsage }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const dir = result?.dir ?? cwd;
  const repo = result?.root ? result : null;
  const active = isAgentActive(agent);
  const now = useNow(active);
  const syncJob = useSyncJob(repo?.root ?? null);
  const syncing = !!syncJob && !syncJob.result;
  const syncNow = useNow(syncing);
  const syncRoot = repo?.root ?? null;
  const syncOk = syncJob?.result?.ok;

  // Đẩy/kéo xong mà menu đã đóng: báo trên nút vài giây (thành công) hoặc tới khi mở xem (lỗi)
  useEffect(() => {
    if (!syncRoot || syncOpen || syncOk !== true) return;
    const timer = setTimeout(() => clearSyncResult(syncRoot), 8000);
    return () => clearTimeout(timer);
  }, [syncRoot, syncOpen, syncOk]);

  const closeSync = () => {
    setSyncOpen(false);
    if (syncRoot) clearSyncResult(syncRoot);
  };

  const branch = repo ? (repo.branch ?? repo.base.slice(0, 7)) : null;
  const added = repo ? repo.files.filter((f) => f.status === 'A' || f.status === '?').length : 0;
  const deleted = repo ? repo.files.filter((f) => f.status === 'D').length : 0;
  const modified = repo ? repo.total - added - deleted : 0;
  const time =
    agent?.turnStartedAt != null && active
      ? formatDuration((agent.turnEndedAt ?? now) - agent.turnStartedAt)
      : null;
  // Agent rảnh nhưng terminal đang chạy việc khác (build, dev server…)
  const label = agent ? agentLabel(agent) : dot === 'run' ? 'Đang chạy' : DOT_LABELS.idle;

  return (
    <footer className="status" aria-label="Trạng thái terminal">
      <span className="pl">
        {repo && (
          <button
            className="seg sb"
            title={`${repo.branch ? `Nhánh ${repo.branch}` : `Không đứng trên nhánh nào (${branch})`} · Bấm để chuyển nhánh`}
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            {BRANCH_ICON}
            <span>{branch}</span>
            <i>▾</i>
          </button>
        )}
        {dir && (
          <span className={`seg sr${repo ? '' : ' is-first'}`} title={dir}>
            {shorten(dir, home, repo?.root ?? null)}
          </span>
        )}
      </span>
      {repo && menuOpen && (
        <BranchMenu
          key={repo.root}
          root={repo.root}
          current={repo.branch}
          dirty={repo.total > 0}
          onClose={() => setMenuOpen(false)}
          onSwitched={onSwitched}
        />
      )}
      {repo && (
        <span className="g" title="File mới · sửa · xoá chưa commit; commit đi trước ↑ / sau ↓ so với origin">
          {added > 0 && <span className="a">+{added}</span>}
          {modified > 0 && <span className="m">~{modified}</span>}
          {deleted > 0 && <span className="d">-{deleted}</span>}
          {(repo.upstream || repo.branch) && (
            <button
              className={`sync-btn${repo.upstream?.ahead || !repo.upstream ? ' has-out' : ''}${syncing ? ' is-busy' : ''}${syncJob?.result ? (syncJob.result.ok ? ' is-ok' : ' is-err') : ''}`}
              title={syncJob?.result && !syncJob.result.ok ? `Lỗi: ${syncJob.result.text}` : 'Đẩy / kéo code với origin'}
              aria-haspopup="dialog"
              aria-expanded={syncOpen}
              onClick={() => (syncOpen ? closeSync() : setSyncOpen(true))}
            >
              {syncing && syncJob
                ? `${SYNC_ICON[syncJob.action]} ${Math.max(0, Math.round((syncNow - syncJob.startedAt) / 1000))}s…`
                : syncJob?.result
                  ? syncJob.result.ok
                    ? `✓ ${DONE_SHORT[syncJob.action]}`
                    : `✗ ${FAIL_SHORT[syncJob.action]}`
                  : repo.upstream
                    ? `↑${repo.upstream.ahead} ↓${repo.upstream.behind}`
                    : '↑ chưa đẩy'}
            </button>
          )}
        </span>
      )}
      {repo && syncOpen && (
        <SyncMenu
          key={repo.root}
          root={repo.root}
          branch={repo.branch}
          upstream={repo.upstream ?? null}
          dirty={repo.total > 0}
          onClose={closeSync}
          onDone={onSwitched}
        />
      )}
      {usage?.fiveHour && (
        <button
          className={`usage ag-usage ${usageLevel(usage.fiveHour.usedPercent)}`}
          title={`Phiên Claude hiện tại đã dùng ${Math.round(usage.fiveHour.usedPercent)}%${usage.sevenDay ? `, tuần này ${Math.round(usage.sevenDay.usedPercent)}%` : ''} · Bấm để xem`}
          onClick={onOpenUsage}
        >
          phiên {Math.round(usage.fiveHour.usedPercent)}%
        </button>
      )}
      <button className="ag" onClick={onOpenAgent} title="Mở panel Agent">
        <i className={`dot d-${dot}`} />
        <span>{label}</span>
        {time && <span className="ag-time">{time}</span>}
      </button>
    </footer>
  );
}
