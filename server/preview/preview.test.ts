import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { after, before, describe, test } from 'node:test';
import { closeProxies, CLIENT_PATH, designProxyFor, injectRemote, injectScript, originAllowed, proxyFor, remoteIO, remoteUrl, validTarget, blockPort } from './proxy.ts';
import { diffLine } from '../../shared/uiDiff.ts';
import { editsUnder, recordEdit } from './router.ts';

// Unit test màn Xem trước (AGT-12). Chạy: npm test. Dev server là một server http giả trong test.

const here = path.dirname(fileURLToPath(import.meta.url));

/** Hàm thuần của script chèn vào trang, chạy trong vm (không có window) */
function clientFns() {
  const ctx: Record<string, unknown> = {};
  ctx.globalThis = ctx;
  ctx.URL = URL;
  vm.runInNewContext(readFileSync(path.join(here, 'client.js'), 'utf8'), ctx);
  // Kết quả tạo trong vm khác realm: đưa qua JSON để so sánh bằng deepEqual
  const raw = ctx.__webtoolPreviewTest as Record<string, (...a: unknown[]) => unknown>;
  const plain = (fn: (...a: unknown[]) => unknown) => (...a: unknown[]) => JSON.parse(JSON.stringify(fn(...a)) ?? 'null');
  return Object.fromEntries(Object.entries(raw).map(([k, f]) => [k, plain(f)])) as unknown as {
    decodeVlq: (s: string) => number[];
    originalPosition: (map: object, line: number, col: number) => { source: string; line: number } | null;
    appFrame: (stack: string) => { fn: string; url: string; line: number; column: number } | null;
    fileOfUrl: (url: string) => string;
  };
}

let dev: http.Server;
const devSockets = new Set<import('node:stream').Duplex>();
let devPort = 0;

before(async () => {
  dev = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': "script-src 'self'", 'x-frame-options': 'DENY' });
      res.end(`<!doctype html><html><head><title>t</title></head><body>host=${req.headers.host}</body></html>`);
    } else if (req.url === '/api') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ origin: req.headers.origin ?? null }));
    } else {
      res.writeHead(404).end();
    }
  });
  dev.on('upgrade', (_req, socket) => {
    devSockets.add(socket);
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.on('data', (d) => socket.write(`echo:${d}`));
  });
  await new Promise<void>((r) => dev.listen(0, '127.0.0.1', r));
  devPort = (dev.address() as AddressInfo).port;
});
after(async () => {
  await closeProxies();
  for (const s of devSockets) s.destroy();
  dev.closeAllConnections();
  await new Promise((r) => dev.close(r));
});

function get(port: number, url: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: url, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      })
      .on('error', reject);
  });
}

describe('AGT-12 proxy xem trước', () => {
  test('chèn script vào đầu <head>, bỏ CSP / X-Frame-Options, giữ Host của dev server', async () => {
    const proxy = await proxyFor(devPort);
    assert.equal(await proxyFor(devPort), proxy, 'dùng lại proxy');
    const page = await get(proxy, '/', { accept: 'text/html' });
    assert.equal(page.status, 200);
    assert.match(page.body, new RegExp(`<head><script src="${CLIENT_PATH}"></script><title>`));
    assert.match(page.body, new RegExp(`host=localhost:${devPort}`));
    assert.equal(page.headers['content-security-policy'], undefined);
    assert.equal(page.headers['x-frame-options'], undefined);
    assert.equal(Number(page.headers['content-length']), Buffer.byteLength(page.body));
    const script = await get(proxy, CLIENT_PATH);
    assert.match(script.body, /webtool-preview/);
  });

  test('chặn Host lạ (DNS rebinding) và request từ trang web khác; trang trong proxy thì cho qua', async () => {
    const proxy = await proxyFor(devPort);
    assert.equal((await get(proxy, '/api', { host: 'evil.example:80' })).status, 403);
    assert.equal((await get(proxy, '/api', { origin: 'https://evil.example' })).status, 403);
    assert.equal((await get(proxy, '/api', { 'sec-fetch-site': 'cross-site' })).status, 403);
    const own = await get(proxy, '/api', { origin: `http://localhost:${proxy}` });
    assert.equal(own.status, 200);
    assert.deepEqual(JSON.parse(own.body), { origin: `http://localhost:${devPort}` });
    assert.equal(originAllowed({ origin: `http://127.0.0.1:${proxy}` }, proxy), true);
    assert.equal(originAllowed({ origin: `http://localhost:${proxy + 1}` }, proxy), false);
  });

  test('websocket (HMR) đi xuyên proxy', async () => {
    const proxy = await proxyFor(devPort);
    const reply = await new Promise<string>((resolve, reject) => {
      const s = net.connect(proxy, '127.0.0.1', () => {
        s.write(`GET /hmr HTTP/1.1\r\nHost: localhost:${proxy}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nOrigin: http://localhost:${proxy}\r\n\r\n`);
      });
      let got = '';
      s.on('data', (d) => {
        got += d;
        if (got.includes('101') && !got.includes('echo')) s.write('ping');
        if (got.includes('echo:ping')) {
          s.destroy();
          resolve(got);
        }
      });
      s.on('error', reject);
      setTimeout(() => reject(new Error(`hết giờ: ${got}`)), 3000);
    });
    assert.match(reply, /101 Switching Protocols/);
  });

  test('không trỏ được vào cổng của Web Tool hay cổng lạ', () => {
    blockPort(43210);
    assert.equal(validTarget(43210), null);
    assert.equal(validTarget('abc'), null);
    assert.equal(validTarget(70000), null);
    assert.equal(validTarget('5173'), 5173);
  });

  test('chèn script cả khi trang không có <head>, không chèn hai lần', () => {
    assert.match(injectScript('<!DOCTYPE html><p>x</p>'), /^<!DOCTYPE html><script/);
    const once = injectScript('<head></head>');
    assert.equal(injectScript(once), once);
  });
});

describe('AGT-12 chọn phần tử ra đúng file:dòng', () => {
  const c = clientFns();

  test('giải VLQ và tra source map ra dòng gốc', () => {
    assert.deepEqual(c.decodeVlq('AAAA'), [0, 0, 0, 0]);
    assert.deepEqual(c.decodeVlq('IAAU'), [4, 0, 0, 10]);
    assert.deepEqual(c.decodeVlq('D'), [-1]);
    // Dòng 3 của code đã biên dịch: cột 0 ứng với dòng gốc 11, cột 8 ứng với dòng gốc 12
    const map = { sources: ['src/UrlPage.tsx'], mappings: 'AAAA;;AAUA,QACA' };
    assert.deepEqual(c.originalPosition(map, 3, 2), { source: 'src/UrlPage.tsx', line: 11 });
    assert.deepEqual(c.originalPosition(map, 3, 9), { source: 'src/UrlPage.tsx', line: 12 });
    assert.equal(c.originalPosition(map, 2, 0), null);
  });

  test('lấy khung stack của code app, bỏ thư viện và code của Vite (Chrome và Firefox)', () => {
    const chrome = [
      'Error: react-stack-top-frame',
      '    at exports.jsxDEV (http://localhost:5173/node_modules/.vite/deps/react_jsx-dev-runtime.js?v=1:250:15)',
      '    at UrlPage (http://localhost:5173/src/features/url/UrlPage.tsx?t=17:41:7)',
      '    at renderWithHooks (http://localhost:5173/node_modules/.vite/deps/react-dom_client.js?v=1:100:1)',
    ].join('\n');
    assert.deepEqual(c.appFrame(chrome), { fn: 'UrlPage', url: 'http://localhost:5173/src/features/url/UrlPage.tsx?t=17', line: 41, column: 7 });
    const firefox = 'jsxDEV@http://localhost:5173/node_modules/.vite/deps/x.js:1:1\nUrlPage@http://localhost:5173/src/UrlPage.tsx:9:3';
    assert.equal(c.appFrame(firefox)?.line, 9);
    assert.equal(c.fileOfUrl('http://localhost:5173/src/features/url/UrlPage.tsx?t=17'), 'src/features/url/UrlPage.tsx');
  });
});

describe('AGT-12 nhật ký Claude vừa sửa', () => {
  test('ghi lần Edit / Write trong repo, bỏ tool khác và file ngoài repo', () => {
    const before = editsUnder('/repo').length;
    assert.ok(recordEdit('s1', { hook_event_name: 'PostToolUse', tool_name: 'Edit', cwd: '/repo', tool_input: { file_path: 'src/a.ts' } }));
    assert.equal(recordEdit('s1', { hook_event_name: 'PostToolUse', tool_name: 'Read', cwd: '/repo', tool_input: { file_path: 'src/a.ts' } }), null);
    assert.equal(recordEdit('s1', { hook_event_name: 'PreToolUse', tool_name: 'Edit', cwd: '/repo', tool_input: { file_path: 'src/a.ts' } }), null);
    recordEdit('s1', { hook_event_name: 'PostToolUse', tool_name: 'Write', cwd: '/other', tool_input: { file_path: '/other/b.ts' } });
    const mine = editsUnder('/repo');
    assert.equal(mine.length, before + 1);
    assert.equal(mine.at(-1)?.file, '/repo/src/a.ts');
    assert.equal(editsUnder('/repo', mine.at(-1)!.id).length, 0, 'chỉ lấy lần mới hơn');
    assert.equal(editsUnder('/rep').length, 0, 'không khớp tiền tố tên thư mục');
  });
});

describe('Kiểm tra UI', () => {
  test('chỗ người dùng tự khoanh: dòng gửi Claude có ghi chú và vùng trên hai bản, bên chưa khoanh để trống', () => {
    assert.equal(
      diffLine({ n: 3, text: 'Thiếu nút Xuất Excel', a: { x: 900, y: 60, w: 100, h: 32 } }),
      'K3 "Thiếu nút Xuất Excel" · Trước x=900 y=60 100×32 · Đang làm —',
    );
  });

  test('link bản thiết kế: chỉ http(s) ngoài máy, không localhost / mạng nội bộ', () => {
    assert.ok(remoteUrl('https://min-t-design.github.io/fptcms/FPT%20CMS%20Admin.dc.html#module=urls'));
    for (const bad of ['http://localhost:3000', 'http://127.0.0.1/', 'http://10.0.0.5/', 'http://192.168.1.2/', 'http://[::1]/', 'file:///etc/passwd', 'https://a:b@x.com/', 'javascript:1', 'http://router.local/']) {
      assert.equal(remoteUrl(bad), null, bad);
    }
  });

  test('chèn script (đường dẫn tuyệt đối về proxy) rồi <base> trỏ về nơi gốc; trang có <base> sẵn thì giữ', () => {
    const out = injectRemote('<!doctype html><html><head><title>t</title></head></html>', 'https://x.io/a/b.html?q=1&r=2', 4321);
    assert.match(out, /<head><script src="http:\/\/localhost:4321\/__webtool_preview\.js"><\/script><base href="https:\/\/x\.io\/a\/b\.html\?q=1&amp;r=2"><title>/);
    const kept = injectRemote('<html><head><base href="/x/"></head></html>', 'https://x.io/', 1);
    assert.equal((kept.match(/<base /g) ?? []).length, 1);
  });

  test('proxy bản thiết kế: chỉ trả đúng trang đó (đã chèn script), đường dẫn khác 404, chặn Host lạ', async () => {
    const asked: string[] = [];
    const real = remoteIO.fetch;
    remoteIO.fetch = async (url) => {
      asked.push(url);
      return new Response('<html><head></head><body>thiết kế</body></html>', { headers: { 'content-type': 'text/html' } });
    };
    try {
      const port = await designProxyFor(remoteUrl('https://x.io/d.html#module=urls')!);
      assert.equal(await designProxyFor(remoteUrl('https://x.io/d.html#khac')!), port, 'dùng lại theo link, bỏ phần #');
      const page = await get(port, '/');
      assert.equal(page.status, 200);
      assert.match(page.body, /__webtool_preview\.js"><\/script><base href="https:\/\/x\.io\/d\.html">/);
      assert.deepEqual(asked, ['https://x.io/d.html']);
      assert.equal((await get(port, CLIENT_PATH)).status, 200);
      assert.equal((await get(port, '/api/repos')).status, 404);
      assert.equal((await get(port, '/', { host: 'evil.com' })).status, 403);
    } finally {
      remoteIO.fetch = real;
    }
  });
});
