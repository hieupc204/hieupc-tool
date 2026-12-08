import { type Request, type Response, Router } from 'express';
import { normalizeHarness } from '../../shared/harness.ts';
import { readRepos } from '../repos.ts';
import { detectCommands, plannedFiles, readHarness, saveHarness } from './config.ts';

// API Quy trình (gắn ở /api/harness): đọc cấu hình của repo và lưu (ghi file vào repo, chỉ khi bấm Lưu).

async function savedRepo(value: unknown): Promise<string> {
  if (typeof value !== 'string' || !value) throw Object.assign(new Error('Thiếu repo'), { status: 400 });
  const repos = await readRepos();
  if (!repos.some((r) => r.path === value)) throw Object.assign(new Error('Repo chưa được lưu trong Web Tool'), { status: 403 });
  return value;
}

const handle =
  (fn: (req: Request) => Promise<unknown>) =>
  (req: Request, res: Response): void => {
    fn(req)
      .then((body) => res.json(body))
      .catch((err: Error & { status?: number }) => res.status(err.status ?? 500).json({ error: err.message }));
  };

export function createHarnessRouter(): Router {
  const router = Router();

  router.get(
    '/',
    handle(async (req) => {
      const repo = await savedRepo(req.query.repo);
      const { harness, saved } = await readHarness(repo);
      return { harness, saved, files: plannedFiles(harness), detected: await detectCommands(repo) };
    }),
  );

  router.put(
    '/',
    handle(async (req) => {
      const repo = await savedRepo(req.body?.repo);
      const harness = normalizeHarness(req.body?.harness, await detectCommands(repo));
      const written = await saveHarness(repo, harness);
      return { harness, saved: true, written, files: plannedFiles(harness) };
    }),
  );

  return router;
}
