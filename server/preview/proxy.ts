import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Proxy cho màn Xem trước (AGT-12). Mỗi dev server (cổng trên máy này) có một proxy riêng, chỉ nghe 127.0.0.1:
// chuyển tiếp mọi request và websocket (HMR vẫn chạy), chèn script của Web Tool vào trang HTML để đọc console,
// request mạng và chọn phần tử. Chỉ trỏ tới cổng loopback, nên không mở thêm gì ra ngoài máy.

export const CLIENT_PATH = '/__webtool_preview.js';
/** html2canvas cho script trong trang: chỉ tải khi cần chụp vùng góp ý (AGT-13) */
export const SHOT_LIB_PATH = '/__webtool_preview_h2c.js';
let shotLib: string | null = null;
function readShotLib(): string | null {
  if (shotLib === null) {
    try {
      shotLib = readFileSync(createRequire(import.meta.url).resolve('html2canvas/dist/html2canvas.min.js'), 'utf8');
    } catch {
      return null;
    }
  }
  return shotLib;
}
/** Dev server có thể chỉ nghe IPv4 (127.0.0.1) hoặc chỉ IPv6 (::1, Vite mới): gọi qua localhost, Node thử cả hai */
const UPSTREAM = 'localhost';
const CLIENT = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'client.js'), 'utf8');
const TAG = `<script src="${CLIENT_PATH}"></script>`;

/** Header làm trang không nhúng được trong khung hoặc chặn script chèn thêm */
const DROP = ['content-security-policy', 'content-security-policy-report-only', 'x-frame-options', 'content-length'];
/** Header chỉ có nghĩa trên một chặng kết nối: Node tự đặt lại khi trả cho trình duyệt */
const HOP = ['transfer-encoding', 'connection', 'keep-alive'];

/** Chèn script vào đầu <head> (chạy trước script của trang), không có head thì chèn đầu tài liệu */
export function injectScript(html: string): string {
  if (html.includes(CLIENT_PATH)) return html;
  const head = /<head[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + TAG + html.slice(head.index + head[0].length);
  const doctype = /<!doctype[^>]*>/i.exec(html);
  if (doctype) return html.slice(0, doctype.index + doctype[0].length) + TAG + html.slice(doctype.index + doctype[0].length);
  return TAG + html;
}

/** Host gửi tới proxy phải là tên của chính máy này (chặn DNS rebinding) */
export function hostAllowed(host: string | undefined): boolean {
  if (!host) return false;
  const name = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return name === 'localhost' || name === '127.0.0.1' || name === '::1';
}

/**
 * Request đến từ chính trang trong proxy (hoặc điều hướng không kèm Origin), không phải trang web khác trong trình duyệt.
 * Cần vì proxy đổi Origin thành của dev server: không chặn thì trang lạ mượn proxy để vượt kiểm tra Origin của dev server.
 */
export function originAllowed(headers: http.IncomingHttpHeaders, ownPort: number): boolean {
  if (headers['sec-fetch-site'] === 'cross-site') return false;
  const origin = headers.origin;
  if (origin === undefined) return true;
  return new RegExp(`^http://(localhost|127\\.0\\.0\\.1|\\[::1\\]):${ownPort}$`).test(origin);
}

interface Proxy {
  server: http.Server;
  port: number;
}
/** Socket websocket đã nối thẳng: server không còn theo dõi, phải tự đóng */
const tunnels = new Set<net.Socket>();
const proxies = new Map<number, Promise<Proxy>>();
/** Cổng không được trỏ tới: chính Web Tool và các proxy */
const blocked = new Set<number>();
export function blockPort(port: number): void {
  blocked.add(port);
}

function rewriteHeaders(headers: http.IncomingHttpHeaders, target: number): http.OutgoingHttpHeaders {
  const out: http.OutgoingHttpHeaders = { ...headers, host: `localhost:${target}` };
  if (headers.origin) out.origin = `http://localhost:${target}`;
  if (headers.referer) out.referer = String(headers.referer).replace(/^http:\/\/[^/]+/, `http://localhost:${target}`);
  return out;
}

function handle(target: number, own: () => number) {
  return (req: http.IncomingMessage, res: http.ServerResponse) => {
    if (!hostAllowed(req.headers.host) || !originAllowed(req.headers, own())) {
      res.writeHead(403).end('Chỉ mở từ máy này');
      return;
    }
    if (req.url?.split('?')[0] === CLIENT_PATH) {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
      res.end(CLIENT);
      return;
    }
    if (req.url?.split('?')[0] === SHOT_LIB_PATH) {
      const lib = readShotLib();
      res.writeHead(lib ? 200 : 404, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'max-age=3600' });
      res.end(lib ?? '');
      return;
    }
    const headers = rewriteHeaders(req.headers, target);
    const wantsHtml = String(req.headers.accept ?? '').includes('text/html');
    // Trang HTML: xin bản không nén để chèn script
    if (wantsHtml) headers['accept-encoding'] = 'identity';
    const up = http.request({ host: UPSTREAM, port: target, method: req.method, path: req.url, headers }, (upRes) => {
      const out: http.OutgoingHttpHeaders = { ...upRes.headers };
      for (const h of [...DROP, ...HOP]) delete out[h];
      if (typeof out.location === 'string') out.location = out.location.replace(new RegExp(`^http://(localhost|127\\.0\\.0\\.1):${target}`), `http://localhost:${own()}`);
      const isHtml = String(upRes.headers['content-type'] ?? '').includes('text/html') && !upRes.headers['content-encoding'];
      if (!isHtml) {
        if (upRes.headers['content-length']) out['content-length'] = upRes.headers['content-length'];
        res.writeHead(upRes.statusCode ?? 502, out);
        upRes.pipe(res);
        return;
      }
      const chunks: Buffer[] = [];
      upRes.on('data', (c: Buffer) => chunks.push(c));
      upRes.on('end', () => {
        const body = Buffer.from(injectScript(Buffer.concat(chunks).toString('utf8')));
        out['content-length'] = String(body.length);
        out['cache-control'] = 'no-store';
        res.writeHead(upRes.statusCode ?? 200, out);
        res.end(body);
      });
    });
    up.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<p style="font:14px sans-serif;padding:24px">Không kết nối được dev server ở cổng ${target}. Chạy dev server rồi bấm tải lại.</p>`);
    });
    req.pipe(up);
  };
}

/** Websocket (HMR): nối thẳng hai đầu sau khi chuyển tiếp lời chào */
function upgrade(target: number, own: () => number) {
  return (req: http.IncomingMessage, socket: net.Socket, head: Buffer) => {
    if (!hostAllowed(req.headers.host) || !originAllowed(req.headers, own())) {
      socket.destroy();
      return;
    }
    const up = net.connect({ port: target, host: UPSTREAM, autoSelectFamily: true }, () => {
      const headers = rewriteHeaders(req.headers, target);
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (const [k, v] of Object.entries(headers)) {
        if (v === undefined) continue;
        for (const one of Array.isArray(v) ? v : [v]) lines.push(`${k}: ${one}`);
      }
      up.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    tunnels.add(up).add(socket);
    const close = () => {
      up.destroy();
      socket.destroy();
      tunnels.delete(up);
      tunnels.delete(socket);
    };
    up.on('close', close);
    socket.on('close', close);
    up.on('error', close);
    socket.on('error', close);
  };
}

export function validTarget(port: unknown): number | null {
  const n = Number(port);
  return Number.isInteger(n) && n > 0 && n < 65536 && !blocked.has(n) ? n : null;
}

/** Proxy cho cổng dev server (tạo khi cần, dùng lại); trả về cổng của proxy */
export function proxyFor(target: number): Promise<number> {
  let p = proxies.get(target);
  if (!p) {
    p = new Promise<Proxy>((resolve, reject) => {
      let port = 0;
      const server = http.createServer(handle(target, () => port));
      server.on('upgrade', upgrade(target, () => port));
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        port = (server.address() as net.AddressInfo).port;
        blocked.add(port);
        resolve({ server, port });
      });
    });
    proxies.set(target, p);
    p.catch(() => proxies.delete(target));
  }
  return p.then((x) => x.port);
}

// ---- Bản thiết kế ngoài máy (Kiểm tra UI) ----
// Proxy riêng cho một link: chỉ tải đúng trang HTML đó (server tải, không chuyển tiếp request nào khác), chèn script
// của Web Tool và <base> trỏ về nơi gốc để ảnh / CSS / JS của trang tải thẳng từ đó. Trang chạy ở origin của proxy
// (127.0.0.1:<cổng riêng>), không phải origin của Web Tool, nên không gọi được /api.

const MAX_REMOTE_HTML = 5 * 1024 * 1024;
const designs = new Map<string, Promise<Proxy>>();
/** Hàm tải trang (thay được trong test) */
export const remoteIO = { fetch: (url: string, init: RequestInit) => fetch(url, init) };

/** Link bản thiết kế hợp lệ: http(s), không trỏ vào máy này hay mạng nội bộ (bản trên máy thì dùng dev server) */
export function remoteUrl(input: unknown): URL | null {
  if (typeof input !== 'string' || input.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  const h = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '0.0.0.0') return null;
  if (/^(127|10)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\./.test(h)) return null;
  if (h.includes(':') && (h === '::1' || h === '::' || /^f[cd]|^fe80/.test(h))) return null;
  return url;
}

/** Chèn <base> (trang chưa có) và script của Web Tool vào đầu <head> */
export function injectRemote(html: string, base: string, ownPort: number): string {
  // Script ghi đường dẫn tuyệt đối về proxy: sau <base>, đường dẫn /… sẽ trỏ về nơi gốc của trang
  const script = `<script src="http://localhost:${ownPort}${CLIENT_PATH}"></script>`;
  const tag = /<base\s/i.test(html) ? '' : `<base href="${base.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`;
  const at = /<head[^>]*>/i.exec(html) ?? /<!doctype[^>]*>/i.exec(html);
  const end = at ? at.index + at[0].length : 0;
  return html.slice(0, end) + script + tag + html.slice(end);
}

function designHandle(target: URL, own: () => number) {
  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    if (!hostAllowed(req.headers.host) || !originAllowed(req.headers, own())) {
      res.writeHead(403).end('Chỉ mở từ máy này');
      return;
    }
    const p = req.url?.split('?')[0];
    if (p === CLIENT_PATH || p === SHOT_LIB_PATH) {
      const body = p === CLIENT_PATH ? CLIENT : readShotLib();
      res.writeHead(body ? 200 : 404, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
      res.end(body ?? '');
      return;
    }
    // Chỉ trả trang thiết kế (GET); request khác của trang đã đi thẳng về nơi gốc nhờ <base>
    if (req.method !== 'GET' || p !== '/') {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Không có');
      return;
    }
    const fail = (msg: string) => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<p style="font:14px sans-serif;padding:24px">${msg.replace(/</g, '&lt;')}</p>`);
    };
    try {
      const page = new URL(target.href);
      page.hash = '';
      const up = await remoteIO.fetch(page.href, { redirect: 'follow', signal: AbortSignal.timeout(15000), headers: { accept: 'text/html' } });
      // Chuyển hướng sang máy này / mạng nội bộ thì thôi
      if (!remoteUrl(up.url || page.href)) return fail('Link bản thiết kế chuyển hướng vào mạng nội bộ, không mở.');
      if (!String(up.headers.get('content-type') ?? '').includes('text/html')) return fail(`Link không phải trang HTML (mã ${up.status}).`);
      const buf = Buffer.from(await up.arrayBuffer());
      if (buf.length > MAX_REMOTE_HTML) return fail('Trang thiết kế quá lớn.');
      const body = Buffer.from(injectRemote(buf.toString('utf8'), up.url || page.href, own()));
      res.writeHead(up.status, { 'content-type': 'text/html; charset=utf-8', 'content-length': String(body.length), 'cache-control': 'no-store' });
      res.end(body);
    } catch (err) {
      fail(`Không tải được bản thiết kế: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
}

/** Proxy cho một link bản thiết kế (tạo khi cần, dùng lại theo link không tính phần #) */
export function designProxyFor(url: URL): Promise<number> {
  const key = url.href.split('#')[0];
  let p = designs.get(key);
  if (!p) {
    p = new Promise<Proxy>((resolve, reject) => {
      let port = 0;
      const server = http.createServer(designHandle(url, () => port));
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        port = (server.address() as net.AddressInfo).port;
        blocked.add(port);
        resolve({ server, port });
      });
    });
    designs.set(key, p);
    p.catch(() => designs.delete(key));
  }
  return p.then((x) => x.port);
}

/** Đóng mọi proxy (test) */
export async function closeProxies(): Promise<void> {
  const all = [...proxies.values(), ...designs.values()];
  proxies.clear();
  designs.clear();
  for (const s of tunnels) s.destroy();
  tunnels.clear();
  for (const p of all) {
    const { server } = await p.catch(() => ({ server: null }));
    server?.closeAllConnections();
    await new Promise((r) => (server ? server.close(r) : r(null)));
  }
}

/** Cổng có đang trả trang web không (dò dev server) */
export function probe(port: number, timeout = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.request({ host: UPSTREAM, port, path: '/', method: 'GET', timeout, headers: { accept: 'text/html' } }, (res) => {
      res.resume();
      resolve((res.statusCode ?? 500) < 500);
    });
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
    req.end();
  });
}

/** Cổng dev server hay gặp: Vite, Next/CRA, Angular, Django/Rails… */
export const COMMON_PORTS = [5173, 5174, 5175, 3000, 3001, 4200, 8080, 8000, 4321, 5000, 8888];
