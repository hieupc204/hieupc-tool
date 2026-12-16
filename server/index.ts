import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createAgentApiRouter, createAgentHookRouter } from './agent.ts';
import { createClaudeDataRouter } from './claudeData/router.ts';
import { createFsRouter } from './fs.ts';
import { PUSH_TIMEOUT } from './git.ts';
import { createHarnessRouter } from './harness/router.ts';
import { createParallelRouter } from './parallel/router.ts';
import { createPreviewRouter } from './preview/router.ts';
import { blockPort } from './preview/proxy.ts';
import { createReposRouter } from './repos.ts';
import { createReviewRouter } from './review.ts';
import { createSessionLogRouter, warmSessionLog } from './sessionLog.ts';
import { createStdRouter } from './std/router.ts';
import { createRemoteAccessRouter, remoteAccess } from './remoteAccess.ts';
import { apiGuard, isLoopbackHost } from './security.ts';
import { AGENT_HOOK_PATH, attachTerminal } from './terminal.ts';
import { createPricingRouter, loadPrices } from './pricing.ts';
import { createUsageRouter, seenModels, startTokenUsageScanner } from './tokenUsage.ts';
import { createUploadsRouter } from './uploads.ts';

// Mặc định chỉ nghe trên loopback: tool này mở shell nên không được lộ ra mạng.
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT) || 3001;
// Xem trước không được trỏ proxy vào chính Web Tool
blockPort(PORT);

const app = express();

// Hook của Claude Code trong terminal gửi về; tự kiểm tra token nên đặt trước apiGuard
app.use(AGENT_HOOK_PATH, createAgentHookRouter());

app.use('/api', apiGuard);
// Tải PRD lên (base64) cần giới hạn lớn hơn mặc định
app.use('/api/parallel/prd/split', express.json({ limit: '40mb' }));
// Góp ý khoanh vùng kèm ảnh chụp vùng (PNG base64)
app.use('/api/preview/annotations', express.json({ limit: '12mb' }));
app.use('/api', express.json());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.use('/api/repos', createReposRouter());
app.use('/api/fs', createFsRouter());
app.use('/api/review', createReviewRouter());
app.use('/api/uploads', createUploadsRouter());
app.use('/api/agent', createAgentApiRouter());
app.use('/api/usage', createUsageRouter());
app.use('/api/pricing', createPricingRouter(seenModels));
void loadPrices();
startTokenUsageScanner();
app.use('/api/sessions', createSessionLogRouter());
app.use('/api/parallel', createParallelRouter());
app.use('/api/harness', createHarnessRouter());
app.use('/api/preview', createPreviewRouter());
app.use('/api/claude-data', createClaudeDataRouter());
// apiGuard đã chạy trước: Host loopback nghĩa là đang mở trên chính máy này
app.use('/api/remote-access', createRemoteAccessRouter(remoteAccess, isLoopbackHost));
app.use('/api', createStdRouter());
warmSessionLog();

// Production: phục vụ bản build của Vite. Khi dev thì Vite tự phục vụ và proxy sang đây.
const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
if (process.env.NODE_ENV === 'production' && existsSync(distDir)) {
  app.use(express.static(distDir));
  app.use((_req, res) => res.sendFile(path.join(distDir, 'index.html')));
}

const server = createServer(app);
// Mặc định Node cắt yêu cầu sau 5 phút; push có hook pre-push chạy lâu cần chờ tới hết PUSH_TIMEOUT
server.requestTimeout = PUSH_TIMEOUT + 60_000;
attachTerminal(server);

server.listen(PORT, HOST, () => {
  console.log(`[server] http://${HOST === '127.0.0.1' ? 'localhost' : HOST}:${PORT}`);
});
