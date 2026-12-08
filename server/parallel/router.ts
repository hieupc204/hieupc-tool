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
import { chooseSplit, dismissSplit, setSplitAgents } from './split.ts';
import { addComment, approveReview, removeComment, reviewFile, reviewState, runChecks, sendComments, summarize, type Target } from './reviewBoard.ts';
import { cancelJob, getJob, listDocs, matchExisting, saveDrafts, type SplitOptions, startSplit } from './prd.ts';
import { fetchIssues, proposeAcceptance, publicJiraConfig, saveJiraConfig } from './jira.ts';
import type { TaskDraft } from '../../shared/taskDraft.ts';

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

  // ---- Giao task từ PRD (AGT-05) ----

  router.get(
    '/docs',
    handle(async (req, res) => {
      res.json({ docs: await listDocs(await savedRepo(req.query.repo)) });
    }),
  );

  router.post(
    '/prd/split',
    handle(async (req, res) => {
      const repo = await savedRepo(req.body?.repo);
      const o = req.body?.options ?? {};
      const options: SplitOptions = { mode: o.mode === 'fr' ? 'fr' : 'feature', openQuestions: o.openQuestions !== false, e2e: o.e2e === true };
      const up = req.body?.upload;
      const source =
        up && typeof up.name === 'string' && typeof up.base64 === 'string'
          ? { upload: { name: up.name, base64: up.base64 } }
          : { path: String(req.body?.path ?? '') };
      res.json({ jobId: await startSplit(repo, source, options) });
    }),
  );

  router.get(
    '/prd/jobs/:id',
    handle(async (req, res) => {
      res.json(getJob(String(req.params.id)));
    }),
  );

  router.delete(
    '/prd/jobs/:id',
    handle(async (req, res) => {
      cancelJob(String(req.params.id));
      res.json({ ok: true });
    }),
  );

  /** Lưu task nháp vào docs/tasks (chỉ khi người dùng bấm Lưu / Giao) */
  router.post(
    '/drafts/save',
    handle(async (req, res) => {
      const repo = await savedRepo(req.body?.repo);
      const drafts: unknown = req.body?.tasks;
      if (!Array.isArray(drafts) || drafts.length === 0) throw new ParallelError(400, 'Chưa chọn task nào');
      try {
        res.json(await saveDrafts(repo, drafts as TaskDraft[]));
      } catch (err) {
        if (err instanceof ParallelError) throw err;
        throw new ParallelError(400, err instanceof Error ? err.message : String(err));
      }
    }),
  );

  // ---- Jira (AGT-06) ----

  router.get(
    '/jira/config',
    handle(async (_req, res) => {
      res.json({ config: await publicJiraConfig() });
    }),
  );

  router.put(
    '/jira/config',
    handle(async (req, res) => {
      await saveJiraConfig(req.body ?? {});
      res.json({ config: await publicJiraConfig() });
    }),
  );

  router.post(
    '/jira/issues',
    handle(async (req, res) => {
      const repo = await savedRepo(req.body?.repo);
      const result = await fetchIssues(String(req.body?.query ?? ''));
      res.json({ ...result, matches: await matchExisting(repo, result.tasks) });
    }),
  );

  router.post(
    '/jira/propose',
    handle(async (req, res) => {
      const repo = await savedRepo(req.body?.repo);
      res.json({ acceptance: await proposeAcceptance(repo, String(req.body?.title ?? ''), String(req.body?.description ?? '')) });
    }),
  );

  // ---- Thẻ yêu cầu nhiều việc ở terminal (AGT-10) ----

  const nOf = (v: unknown) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 16) throw new ParallelError(400, 'Số Agent không hợp lệ');
    return n;
  };

  router.post(
    '/split/:session',
    handle(async (req, res) => {
      const choice = req.body?.choice;
      if (choice !== 1 && choice !== 2) throw new ParallelError(400, 'Chọn 1 hoặc 2');
      res.json({ card: await chooseSplit(String(req.params.session), choice, req.body?.n === undefined ? undefined : nOf(req.body.n)) });
    }),
  );

  router.post(
    '/split/:session/agents',
    handle(async (req, res) => {
      res.json({ card: setSplitAgents(String(req.params.session), nOf(req.body?.n)) });
    }),
  );

  router.delete(
    '/split/:session',
    handle(async (req, res) => {
      dismissSplit(String(req.params.session));
      res.json({ ok: true });
    }),
  );

  // ---- Review diff (AGT-11): đích là ?agent=<id> hoặc ?session=<id phiên terminal> ----

  const targetOf = (src: Record<string, unknown> | undefined): Target => {
    const agent = typeof src?.agent === 'string' && src.agent ? src.agent : null;
    const session = typeof src?.session === 'string' && src.session ? src.session : null;
    if (agent) return { agent };
    if (session) return { session };
    throw new ParallelError(400, 'Thiếu agent hoặc session');
  };

  router.get(
    '/review',
    handle(async (req, res) => {
      res.json(await reviewState(targetOf(req.query)));
    }),
  );

  router.get(
    '/review/file',
    handle(async (req, res) => {
      const file = typeof req.query.file === 'string' ? req.query.file : '';
      const oldPath = typeof req.query.oldPath === 'string' && req.query.oldPath ? req.query.oldPath : null;
      const context = Math.min(Math.max(Math.trunc(Number(req.query.context)) || 3, 0), 1_000_000);
      res.json({ diff: await reviewFile(targetOf(req.query), file, oldPath, context) });
    }),
  );

  router.post(
    '/review/comments',
    handle(async (req, res) => {
      const { file, line, text } = req.body ?? {};
      if (typeof file !== 'string' || !Number.isInteger(line) || line < 1 || typeof text !== 'string') throw new ParallelError(400, 'Thiếu file, dòng hoặc nội dung');
      res.json({ comment: await addComment(targetOf(req.body), file, line, text) });
    }),
  );

  router.delete(
    '/review/comments/:id',
    handle(async (req, res) => {
      await removeComment(targetOf(req.query), String(req.params.id));
      res.json({ ok: true });
    }),
  );

  router.post(
    '/review/send',
    handle(async (req, res) => {
      res.json({ sent: await sendComments(targetOf(req.body)) });
    }),
  );

  router.post(
    '/review/checks',
    handle(async (req, res) => {
      res.json({ checks: await runChecks(targetOf(req.body)) });
    }),
  );

  router.post(
    '/review/summary',
    handle(async (req, res) => {
      res.json({ summary: await summarize(targetOf(req.body)) });
    }),
  );

  router.post(
    '/review/approve',
    handle(async (req, res) => {
      res.json(await approveReview(targetOf(req.body), typeof req.body?.message === 'string' ? req.body.message : ''));
    }),
  );

  return router;
}
