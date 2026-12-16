import type { IncomingMessage } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import { type RemoteAccess, remoteAccess } from './remoteAccess.ts';

// Tool này mở shell và đọc/ghi dữ liệu trên máy, nên mọi yêu cầu phải đến từ chính
// trang này trên loopback. Chặn website lạ gọi vào localhost và DNS rebinding.
// Ngoại lệ duy nhất: tên miền đã bật ở Cài đặt › Truy cập từ xa, kèm JWT Cloudflare Access hợp lệ
// (xem remoteAccess.ts).

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isLoopback(urlLike: string | undefined): boolean {
  try {
    return LOOPBACK_HOSTS.has(new URL(urlLike ?? '').hostname);
  } catch {
    return false;
  }
}

// Host chặn DNS rebinding; Origin do trình duyệt tự gắn nên trang lạ không giả được.
// Không so khớp chính xác Host với Origin vì proxy của Vite lúc dev đổi Host thành
// địa chỉ đích; hệ quả là mọi trang chạy trên localhost của máy này đều được tin.
export const isLoopbackHost = (req: IncomingMessage) => isLoopback(`http://${req.headers.host}`);
const isLoopbackOrigin = (req: IncomingMessage) => isLoopback(req.headers.origin);

/** Yêu cầu từ trang trên chính máy này (Host + Origin loopback) */
export function isTrustedOrigin(req: IncomingMessage): boolean {
  return isLoopbackHost(req) && isLoopbackOrigin(req);
}

/** Dùng cho WebSocket: trình duyệt luôn gửi Origin khi mở WebSocket. */
export async function isTrustedUpgrade(req: IncomingMessage, ra: RemoteAccess = remoteAccess): Promise<boolean> {
  if (isTrustedOrigin(req)) return true;
  return (await ra.check(req, true)) !== null;
}

const deny = (res: Response) => {
  res.status(403).json({ error: 'Yêu cầu không đến từ trang web tool trên máy này' });
};

/** Dùng cho /api: GET cùng origin có thể không kèm Origin, còn yêu cầu ghi thì bắt buộc. */
export function createApiGuard(ra: RemoteAccess = remoteAccess) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    if (isLoopbackHost(req)) {
      const originOk = req.headers.origin ? isLoopbackOrigin(req) : isRead;
      if (originOk) next();
      else deny(res);
      return;
    }
    if (!ra.isRemoteHost(req)) {
      deny(res);
      return;
    }
    ra.check(req, !isRead).then(
      (who) => (who ? next() : deny(res)),
      () => deny(res),
    );
  };
}

export const apiGuard = createApiGuard();
