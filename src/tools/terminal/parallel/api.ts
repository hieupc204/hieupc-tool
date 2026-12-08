import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentStatus, AgentView } from '../../../../server/parallel/queue.ts';
import type { ModelChoice, ModelId } from '../../../../shared/models.ts';
import { request } from '../repos.ts';

// Gọi API Agent chạy song song (/api/parallel) và hook đọc định kỳ danh sách Agent của repo.

export type { AgentStatus, AgentView };
export { fileOverlaps } from '../../../../server/parallel/queue.ts';

export interface TaskItem {
  id: string;
  title: string;
  file: string;
  dependsOn: string[];
  files: string[];
  size: 'S' | 'M' | 'L' | null;
  jiraKey: string | null;
  /** Agent đang giữ task này (chưa gộp) */
  agentId: string | null;
  phase: AgentView['phase'] | null;
}

const enc = encodeURIComponent;
const post = <T>(url: string, body?: unknown) =>
  request<T>(url, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

export const parallelApi = {
  agents: (repo: string) => request<{ agents: AgentView[]; maxAgents: number }>(`/api/parallel/agents?repo=${enc(repo)}`),
  tasks: (repo: string) => request<{ tasks: TaskItem[] }>(`/api/parallel/tasks?repo=${enc(repo)}`),
  give: (repo: string, items: { taskId: string; model: ModelChoice; jiraKey?: string | null }[]) =>
    post<{ agents: AgentView[] }>('/api/parallel/give', { repo, items }),
  stop: (id: string) => post(`/api/parallel/agents/${enc(id)}/stop`),
  resume: (id: string) => post(`/api/parallel/agents/${enc(id)}/resume`),
  merge: (id: string) => post(`/api/parallel/agents/${enc(id)}/merge`),
  input: (id: string, data: string) => post(`/api/parallel/agents/${enc(id)}/input`, { data }),
  remove: (id: string) => request(`/api/parallel/agents/${enc(id)}`, { method: 'DELETE' }),
  approve: (id: string) => post(`/api/parallel/agents/${enc(id)}/approve`),
  feedback: (id: string, text: string) => post(`/api/parallel/agents/${enc(id)}/feedback`, { text }),
  model: (id: string, model: ModelId) => post(`/api/parallel/agents/${enc(id)}/model`, { model }),
  checks: (id: string) => post<{ agent: NonNullable<AgentView['checks']> }>(`/api/parallel/agents/${enc(id)}/checks`),
};

export const STATUS_TEXT: Record<AgentStatus, string> = {
  queue: 'Hàng chờ',
  run: 'Đang chạy',
  wait: 'Chờ bạn',
  done: 'Xong',
  stop: 'Đã dừng',
  err: 'Lỗi',
  merged: 'Đã gộp',
};

/** Agent còn chiếm chỗ / còn việc (không tính đã gộp) */
export const isOpen = (a: AgentView) => a.phase !== 'merged';

/** Danh sách Agent của repo, đọc lại mỗi 2,5 giây khi tool đang mở */
export function useParallel(repo: string | null, active: boolean) {
  const [agents, setAgents] = useState<AgentView[]>([]);
  const [maxAgents, setMaxAgents] = useState(4);
  const [error, setError] = useState<string | null>(null);
  const repoRef = useRef(repo);
  repoRef.current = repo;

  const refresh = useCallback(async () => {
    const current = repoRef.current;
    if (!current) {
      setAgents([]);
      return;
    }
    try {
      const r = await parallelApi.agents(current);
      if (repoRef.current !== current) return;
      setAgents((prev) => (JSON.stringify(prev) === JSON.stringify(r.agents) ? prev : r.agents));
      setMaxAgents(r.maxAgents);
      setError(null);
    } catch (err) {
      if (repoRef.current === current) setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    setAgents([]);
    if (!repo || !active) return;
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 2500);
    return () => clearInterval(timer);
  }, [repo, active, refresh]);

  return { agents, maxAgents, error, refresh };
}
