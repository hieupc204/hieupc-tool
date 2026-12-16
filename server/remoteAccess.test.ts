import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import type { Request, Response } from 'express';
import { createRemoteAccess } from './remoteAccess.ts';
import { createApiGuard, isTrustedUpgrade } from './security.ts';

// Truy cập từ xa qua Cloudflare Access: khoá RSA giả, không gọi Cloudflare thật.

const TEAM = 'myteam.cloudflareaccess.com';
const AUD = 'a'.repeat(64);
const HOST = 'tool.example.com';
const NOW = 1_800_000_000_000;

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };

const dir = mkdtempSync(path.join(tmpdir(), 'remote-access-'));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;

function jwt(claims: Record<string, unknown> = {}, opts: { key?: typeof privateKey; kid?: string; alg?: string } = {}) {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = enc({ alg: opts.alg ?? 'RS256', kid: opts.kid ?? 'k1' });
  const body = enc({ aud: [AUD], iss: `https://${TEAM}`, exp: NOW / 1000 + 600, email: 'me@example.com', ...claims });
  const sig = sign('RSA-SHA256', Buffer.from(`${head}.${body}`), opts.key ?? privateKey).toString('base64url');
  return `${head}.${body}.${sig}`;
}

async function setup(enabled = true) {
  let fetches = 0;
  const ra = createRemoteAccess({
    file: path.join(dir, `ra-${n++}.json`),
    now: () => NOW,
    fetcher: async (team) => {
      fetches++;
      if (team !== TEAM) throw new Error('sai team');
      return [jwk];
    },
  });
  const res = await ra.update({ enabled, host: HOST, teamDomain: TEAM, aud: AUD });
  assert.ok(!('error' in res), JSON.stringify(res));
  return { ra, fetches: () => fetches };
}

const req = (headers: Record<string, string>, method = 'GET') => ({ method, headers }) as unknown as IncomingMessage;
const remote = (extra: Record<string, string> = {}) => req({ host: HOST, origin: `https://${HOST}`, 'cf-access-jwt-assertion': jwt(), ...extra });

describe('RMT truy cập từ xa', () => {
  test('RMT-01 JWT hợp lệ, đúng host, đúng origin thì cho qua và đọc được email', async () => {
    const { ra } = await setup();
    assert.deepEqual(await ra.check(remote(), true), { email: 'me@example.com' });
    // Cookie CF_Authorization thay cho header
    assert.ok(await ra.check(req({ host: HOST, origin: `https://${HOST}`, cookie: `a=b; CF_Authorization=${jwt()}` }), true));
  });

  test('RMT-02 từ chối token sai: chữ ký, aud, iss, hết hạn, alg, kid lạ, thiếu token', async () => {
    const { ra } = await setup();
    const bad = [
      jwt({}, { key: other.privateKey }),
      jwt({ aud: ['khac'] }),
      jwt({ iss: 'https://khac.cloudflareaccess.com' }),
      jwt({ exp: NOW / 1000 - 3600 }),
      jwt({ nbf: NOW / 1000 + 3600 }),
      jwt({}, { alg: 'none' }),
      jwt({}, { kid: 'la' }),
      'abc',
    ];
    for (const token of bad) assert.equal(await ra.check(remote({ 'cf-access-jwt-assertion': token }), false), null, token);
    assert.equal(await ra.check(req({ host: HOST, origin: `https://${HOST}` }), false), null);
  });

  test('RMT-03 host khác, origin khác, thiếu origin khi ghi, đang tắt thì từ chối', async () => {
    const { ra } = await setup();
    assert.equal(await ra.check(remote({ host: 'evil.example.com' }), false), null);
    assert.equal(await ra.check(remote({ origin: 'https://evil.example.com' }), false), null);
    const noOrigin = req({ host: HOST, 'cf-access-jwt-assertion': jwt() });
    assert.equal(await ra.check(noOrigin, true), null);
    assert.ok(await ra.check(noOrigin, false));
    const off = (await setup(false)).ra;
    assert.equal(await off.check(remote(), false), null);
  });

  test('RMT-04 kiểm đầu vào khi lưu, file quyền 600, khoá được cache', async () => {
    const { ra, fetches } = await setup();
    assert.match(String((await ra.update({ enabled: true, host: 'localhost', teamDomain: TEAM, aud: AUD }) as { error: string }).error), /Tên miền/);
    assert.match(String((await ra.update({ enabled: true, host: HOST, teamDomain: 'evil.com', aud: AUD }) as { error: string }).error), /Team domain/);
    assert.match(String((await ra.update({ enabled: true, host: HOST, teamDomain: TEAM, aud: 'x' }) as { error: string }).error), /AUD/);
    assert.match(
      String((await ra.update({ enabled: true, host: HOST, teamDomain: 'khac.cloudflareaccess.com', aud: AUD }) as { error: string }).error),
      /Không lấy được khoá/,
    );
    // Dán cả link https:// vẫn nhận
    const ok = await ra.update({ enabled: true, host: `https://${HOST.toUpperCase()}/`, teamDomain: TEAM, aud: AUD });
    assert.ok('config' in ok && ok.config.host === HOST);
    const before = fetches();
    await ra.check(remote(), true);
    await ra.check(remote(), true);
    assert.equal(fetches() - before, 1);
    const file = path.join(dir, `ra-${n - 1}.json`);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).host, HOST);
    assert.equal(statSync(file).mode & 0o777, 0o600);
  });

  test('RMT-05 apiGuard và WebSocket: loopback như cũ, từ xa cần JWT', async () => {
    const { ra } = await setup();
    const guard = createApiGuard(ra);
    const run = (r: IncomingMessage) =>
      new Promise<number>((resolve) => {
        const res = { status: (code: number) => ({ json: () => resolve(code) }) } as unknown as Response;
        guard(r as Request, res, () => resolve(200));
      });
    assert.equal(await run(req({ host: '127.0.0.1:3100' })), 200);
    assert.equal(await run(req({ host: '127.0.0.1:3100', origin: 'https://evil.com' }, 'POST')), 403);
    assert.equal(await run(req({ host: 'evil.example.com' })), 403);
    assert.equal(await run(req({ ...remoteHeaders(), 'cf-access-jwt-assertion': jwt() }, 'POST')), 200);
    assert.equal(await run(req({ ...remoteHeaders(), 'cf-access-jwt-assertion': jwt({ aud: ['x'] }) }, 'POST')), 403);
    assert.equal(await run(req({ host: HOST, 'cf-access-jwt-assertion': jwt() }, 'POST')), 403);

    assert.equal(await isTrustedUpgrade(req({ host: 'localhost:3100', origin: 'http://localhost:3100' }), ra), true);
    assert.equal(await isTrustedUpgrade(remote(), ra), true);
    assert.equal(await isTrustedUpgrade(req({ host: HOST, 'cf-access-jwt-assertion': jwt() }), ra), false);
  });
});

function remoteHeaders() {
  return { host: HOST, origin: `https://${HOST}` };
}
