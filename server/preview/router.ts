import path from 'node:path';
import { Router } from 'express';
import type { HookEvent } from '../agentState.ts';
import { askClaude } from '../parallel/ask.ts';
import { ParallelError } from '../parallel/manager.ts';
import { onAgentChange } from '../terminal.ts';
import { askCompare, clearFixed, deleteAnnotation, followUpAnnotation, listAnnotations, resetAnnotation, saveAnnotation, sendAnnotations } from './annotations.ts';
import { COMMON_PORTS, designProxyFor, probe, proxyFor, remoteUrl, validTarget } from './proxy.ts';

// API màn Xem trước (AGT-12): dò dev server, mở proxy, nhật ký "Claude vừa sửa", gửi yêu cầu sửa cho Claude.

export interface EditEntry {
  id: number;
  at: number;
  sessionId: string;
  tool: string;
  /** Đường dẫn tuyệt đối của file vừa sửa */
  file: string;
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const MAX_EDITS = 300;
const edits: EditEntry[] = [];
let nextId = 1;

/** Ghi lại lần sửa file từ sự kiện hook PostToolUse (export để test) */
export function recordEdit(sessionId: string, event: HookEvent): EditEntry | null {
  if (event.hook_event_name !== 'PostToolUse' || !event.tool_name || !EDIT_TOOLS.has(event.tool_name)) return null;
  const input = event.tool_input ?? {};
  const raw = typeof input.file_path === 'string' ? input.file_path : typeof input.notebook_path === 'string' ? input.notebook_path : null;
  if (!raw) return null;
  const file = path.resolve(typeof event.cwd === 'string' ? event.cwd : '/', raw);
  const entry = { id: nextId++, at: Date.now(), sessionId, tool: event.tool_name, file };
  edits.push(entry);
  if (edits.length > MAX_EDITS) edits.splice(0, edits.length - MAX_EDITS);
  return entry;
}

/** Lần sửa file nằm trong thư mục root, mới hơn id `since` */
export function editsUnder(root: string, since = 0): EditEntry[] {
  const base = path.resolve(root);
  return edits.filter((e) => e.id > since && (e.file === base || e.file.startsWith(`${base}${path.sep}`)));
}

onAgentChange((sessionId, _state, event) => {
  recordEdit(sessionId, event);
});

function handle(fn: (req: import('express').Request, res: import('express').Response) => Promise<void>) {
  return async (req: import('express').Request, res: import('express').Response) => {
    try {
      await fn(req, res);
    } catch (err) {
      const status = err instanceof ParallelError ? err.status : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
    }
  };
}

export function createPreviewRouter(): Router {
  const router = Router();

  // Dev server đang chạy trên máy này (các cổng hay gặp, trừ chính Web Tool)
  router.get(
    '/detect',
    handle(async (_req, res) => {
      const ports = COMMON_PORTS.filter((p) => validTarget(p) !== null);
      const alive = await Promise.all(ports.map((p) => probe(p)));
      res.json({ ports: ports.filter((_, i) => alive[i]) });
    }),
  );

  // Cổng còn sống không (chấm xanh trên nút Xem trước)
  router.get(
    '/status',
    handle(async (req, res) => {
      const port = validTarget(req.query.port);
      if (!port) throw new ParallelError(400, 'Cổng không hợp lệ');
      res.json({ live: await probe(port) });
    }),
  );

  // Mở (hoặc dùng lại) proxy cho cổng dev server; trả về cổng của proxy để khung xem trỏ vào
  router.post(
    '/proxy',
    handle(async (req, res) => {
      const port = validTarget(req.body?.port);
      if (!port) throw new ParallelError(400, 'Cổng không hợp lệ (chỉ cổng trên máy này, không phải cổng của Web Tool)');
      res.json({ proxyPort: await proxyFor(port), live: await probe(port) });
    }),
  );

  // Kiểm tra UI: mở (hoặc dùng lại) proxy cho link bản thiết kế ngoài máy, để chèn script đọc chữ / tô chỗ khác
  router.post(
    '/design-proxy',
    handle(async (req, res) => {
      const url = remoteUrl(req.body?.url);
      if (!url) throw new ParallelError(400, 'Link bản thiết kế không hợp lệ (http / https, không phải máy này hay mạng nội bộ)');
      res.json({ proxyPort: await designProxyFor(url) });
    }),
  );

  router.get(
    '/edits',
    handle(async (req, res) => {
      const root = typeof req.query.root === 'string' ? req.query.root : '';
      if (!root || !path.isAbsolute(root)) throw new ParallelError(400, 'Thiếu thư mục repo');
      const since = Number(req.query.since) || 0;
      res.json({
        edits: editsUnder(root, since)
          .slice(-50)
          .map((e) => ({ ...e, file: path.relative(root, e.file) })),
      });
    }),
  );

  // Nhờ Claude sửa (phần tử được chọn, lỗi console, request hỏng): gửi vào phiên của tab đang xem
  router.post(
    '/ask',
    handle(async (req, res) => {
      const session = typeof req.body?.session === 'string' ? req.body.session : '';
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!session || !text) throw new ParallelError(400, 'Thiếu phiên hoặc nội dung');
      await askClaude(session, text.slice(0, 6000));
      res.json({ ok: true });
    }),
  );

  // Góp ý khoanh vùng (AGT-13): theo repo + route của trang đang xem
  router.get(
    '/annotations',
    handle(async (req, res) => {
      res.json({ items: await listAnnotations(req.query.root, req.query.route) });
    }),
  );
  router.post(
    '/annotations',
    handle(async (req, res) => {
      const b = req.body ?? {};
      res.json({ items: await saveAnnotation(b.root, b.route, b.annotation, b.shot) });
    }),
  );
  router.post(
    '/annotations/delete',
    handle(async (req, res) => {
      const b = req.body ?? {};
      res.json({ items: await deleteAnnotation(b.root, b.route, b.id) });
    }),
  );
  router.post(
    '/annotations/send',
    handle(async (req, res) => {
      const b = req.body ?? {};
      const r = await sendAnnotations(b.root, b.route, { session: b.session, target: b.target, viewport: b.viewport });
      res.json({ sent: r.sent, started: r.started, items: r.list });
    }),
  );
  router.post(
    '/annotations/follow-up',
    handle(async (req, res) => {
      const b = req.body ?? {};
      res.json({ items: await followUpAnnotation(b.root, b.route, b.id, b.text, b.shot) });
    }),
  );
  router.post(
    '/annotations/clear-fixed',
    handle(async (req, res) => {
      const b = req.body ?? {};
      res.json({ items: await clearFixed(b.root, b.route) });
    }),
  );
  router.post(
    '/annotations/reset',
    handle(async (req, res) => {
      const b = req.body ?? {};
      res.json({ items: await resetAnnotation(b.root, b.route, b.id) });
    }),
  );

  // Kiểm tra UI: nhờ Claude so trang đang làm với bản Trước (bản thiết kế / nhánh gốc), kèm các chỗ khác đã đánh dấu
  router.post(
    '/annotations/compare',
    handle(async (req, res) => {
      const b = req.body ?? {};
      const r = await askCompare(b.root, b);
      res.json({ sent: r.sent, started: r.started, items: r.list });
    }),
  );

  return router;
}
