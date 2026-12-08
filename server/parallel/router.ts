import { type Request, type Response, Router } from 'express';
import { isModelId, type ModelChoice, type ModelId } from '../../shared/models.ts';
import { readRepos } from '../repos.ts';
import {
  approveAgent,
  checkAgent,
  feedbackAgent,
  giveTasks,
  listAgents,
  listTasksWithState,
  maxAgentsFor,
  mergeAgent,
  ParallelError,
  removeAgent,
  resumeAgent,
  sendToAgent,
  setAgentModel,
  stopAgent,
} from './manager.ts';
import { TASK_ID } from './tasks.ts';

// API Agent chạy song song (gắn ở /api/parallel). Chỉ làm việc trên repo đã lưu trong data/repos.json.

async function savedRepo(value: unknown): Promise<string> {
  if (typeof value !== 'string' || !value) throw new ParallelError(400, 'Thiếu repo');
  const repos = await readRepos();
  if (!repos.some((r) => r.path === value)) throw new ParallelError(403, 'Repo chưa được lưu trong Web Tool');
  return value;
}

function send(res: Response, err: unknown): void {
  if (err instanceof ParallelError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
}

const handle =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response): void => {
    fn(req, res).catch((err) => send(res, err));
  };

export function createParallelRouter(): Router {
  const router = Router();

  /** Agent của một repo (hoặc mọi repo) + giới hạn chạy cùng lúc */
  router.get(
    '/agents',
    handle(async (req, res) => {
      const repo = req.query.repo ? await savedRepo(req.query.repo) : undefined;
      res.json({ agents: await listAgents(repo), maxAgents: repo ? await maxAgentsFor(repo) : null });
    }),
  );

  /** Task trong docs/tasks của repo, kèm đã giao / đang chạy chưa */
  router.get(
    '/tasks',
    handle(async (req, res) => {
      const repo = await savedRepo(req.query.repo);
      res.json({ tasks: await listTasksWithState(repo) });
    }),
  );

  router.post(
    '/give',
    handle(async (req, res) => {
      const repo = await savedRepo(req.body?.repo);
      const raw: unknown = req.body?.items;
      if (!Array.isArray(raw) || raw.length === 0 || raw.length > 50) throw new ParallelError(400, 'Chưa chọn task nào');
      const items = raw.map((item) => {
        const taskId = (item as { taskId?: unknown })?.taskId;
        const model = (item as { model?: unknown })?.model ?? 'auto';
        if (typeof taskId !== 'string' || !TASK_ID.test(taskId)) throw new ParallelError(400, 'Mã task không hợp lệ');
        if (model !== 'auto' && !isModelId(model)) throw new ParallelError(400, 'Model không hợp lệ');
        const jiraKey = (item as { jiraKey?: unknown })?.jiraKey;
        return { taskId, model: model as ModelChoice, jiraKey: typeof jiraKey === 'string' && /^[A-Z][A-Z0-9]+-\d+$/.test(jiraKey) ? jiraKey : null };
      });
      res.json({ agents: await giveTasks(repo, items) });
    }),
  );

  const action = (name: string, fn: (id: string) => Promise<unknown>) =>
    router.post(
      `/agents/:id/${name}`,
      handle(async (req, res) => {
        res.json({ agent: (await fn(String(req.params.id))) ?? null });
      }),
    );
  action('stop', stopAgent);
  action('resume', resumeAgent);
  action('merge', mergeAgent);
  action('approve', approveAgent);
  action('checks', checkAgent);

  router.post(
    '/agents/:id/feedback',
    handle(async (req, res) => {
      const text: unknown = req.body?.text;
      if (typeof text !== 'string' || !text.trim() || text.length > 8000) throw new ParallelError(400, 'Chưa nhập nội dung nhờ sửa');
      res.json({ agent: await feedbackAgent(String(req.params.id), text) });
    }),
  );

  router.post(
    '/agents/:id/model',
    handle(async (req, res) => {
      const model: unknown = req.body?.model;
      if (!isModelId(model)) throw new ParallelError(400, 'Model không hợp lệ');
      res.json({ agent: await setAgentModel(String(req.params.id), model as ModelId) });
    }),
  );

  router.post(
    '/agents/:id/input',
    handle(async (req, res) => {
      const data: unknown = req.body?.data;
      if (typeof data !== 'string' || !data || data.length > 4000) throw new ParallelError(400, 'Nội dung gửi không hợp lệ');
      await sendToAgent(String(req.params.id), data);
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/agents/:id',
    handle(async (req, res) => {
      await removeAgent(String(req.params.id));
      res.json({ ok: true });
    }),
  );

  return router;
}
