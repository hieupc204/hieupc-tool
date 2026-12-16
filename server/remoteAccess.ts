import { createPublicKey, type KeyObject, verify, type webcrypto } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Router } from 'express';

// Truy cập từ xa qua Cloudflare Tunnel + Cloudflare Access.
// Server vẫn chỉ nghe loopback; cloudflared chuyển yêu cầu vào với Host là tên miền công khai.
// Chỉ cho qua khi Host khớp tên miền đã cài VÀ có JWT của Cloudflare Access ký đúng (đúng team, đúng AUD, còn hạn).
// Chỉ kiểm Host thì không đủ: Access chưa bật thì ai có link cũng vào được shell.

export interface RemoteAccessConfig {
  enabled: boolean;
  /** Tên miền công khai, vd. tool.example.com */
  host: string;
  /** Team domain của Cloudflare Zero Trust, vd. myteam.cloudflareaccess.com */
  teamDomain: string;
  /** Application Audience (AUD) Tag của ứng dụng Access */
  aud: string;
}

export const EMPTY_REMOTE: RemoteAccessConfig = { enabled: false, host: '', teamDomain: '', aud: '' };

export interface RemoteIdentity {
  email: string | null;
}

type JsonWebKey = webcrypto.JsonWebKey & { kid?: string };
type CertFetcher = (teamDomain: string) => Promise<JsonWebKey[]>;

const DATA_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/remote-access.json');
const CERT_TTL = 10 * 60_000;
/** Gặp kid lạ thì tải lại khoá, nhưng không quá một lần mỗi 30 giây */
const CERT_RETRY = 30_000;
/** Lệch giờ cho phép khi so exp / nbf (giây) */
const LEEWAY = 60;

const HOST_RE = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const TEAM_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;
const AUD_RE = /^[a-z0-9]{16,128}$/;

async function fetchCerts(teamDomain: string): Promise<JsonWebKey[]> {
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Cloudflare trả ${res.status}`);
  const body = (await res.json()) as { keys?: JsonWebKey[] };
  if (!Array.isArray(body.keys) || body.keys.length === 0) throw new Error('Không có khoá công khai');
  return body.keys;
}

const b64url = (s: string) => Buffer.from(s, 'base64url');

function parseJson(part: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(b64url(part).toString('utf8'));
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Lấy giá trị cookie theo tên, không cần thư viện */
function cookie(req: IncomingMessage, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** Hostname của header Host, bỏ cổng, chữ thường */
function hostOf(req: IncomingMessage): string {
  const raw = String(req.headers.host ?? '').toLowerCase();
  return raw.startsWith('[') ? raw : raw.replace(/:\d+$/, '');
}

export function normalizeRemoteConfig(input: unknown): RemoteAccessConfig {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const text = (v: unknown) =>
    String(v ?? '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '');
  return {
    enabled: o.enabled === true,
    host: text(o.host),
    teamDomain: text(o.teamDomain),
    aud: String(o.aud ?? '').trim().toLowerCase(),
  };
}

/** Lỗi đầu vào (tiếng Việt) hoặc null nếu hợp lệ. Đang tắt thì cho lưu dở. */
export function validateRemoteConfig(cfg: RemoteAccessConfig): string | null {
  if (!cfg.enabled) return null;
  if (!HOST_RE.test(cfg.host)) return 'Tên miền không hợp lệ (vd. tool.example.com)';
  if (cfg.host === 'localhost' || cfg.host.endsWith('.localhost')) return 'Tên miền không được là localhost';
  if (!TEAM_RE.test(cfg.teamDomain)) return 'Team domain phải có dạng <tên-team>.cloudflareaccess.com';
  if (!AUD_RE.test(cfg.aud)) return 'AUD Tag không hợp lệ (chuỗi chữ số dài trong trang ứng dụng Access)';
  return null;
}

export function createRemoteAccess(opts: { file?: string; fetcher?: CertFetcher; now?: () => number } = {}) {
  const file = opts.file ?? DATA_FILE;
  const fetcher = opts.fetcher ?? fetchCerts;
  const now = opts.now ?? Date.now;

  let config: RemoteAccessConfig = { ...EMPTY_REMOTE };
  try {
    config = normalizeRemoteConfig(JSON.parse(readFileSync(file, 'utf8')));
    if (validateRemoteConfig(config)) config = { ...config, enabled: false };
  } catch {
    // Chưa có file: tắt
  }

  let certs: { team: string; at: number; tried: number; keys: Map<string, KeyObject> } | null = null;

  async function loadKeys(team: string): Promise<Map<string, KeyObject>> {
    const keys = new Map<string, KeyObject>();
    for (const jwk of await fetcher(team)) {
      const kid = typeof jwk.kid === 'string' ? jwk.kid : '';
      if (!kid || jwk.kty !== 'RSA') continue;
      try {
        keys.set(kid, createPublicKey({ key: jwk, format: 'jwk' }));
      } catch {
        // Khoá hỏng: bỏ qua
      }
    }
    if (keys.size === 0) throw new Error('Không đọc được khoá công khai RSA nào');
    return keys;
  }

  async function keyFor(team: string, kid: string): Promise<KeyObject | null> {
    const t = now();
    const stale = !certs || certs.team !== team || t - certs.at > CERT_TTL;
    const missing = certs && !certs.keys.has(kid) && t - certs.tried > CERT_RETRY;
    if (stale || missing) {
      try {
        certs = { team, at: t, tried: t, keys: await loadKeys(team) };
      } catch {
        if (certs) certs.tried = t;
        if (!certs || certs.team !== team) return null;
      }
    }
    return certs?.keys.get(kid) ?? null;
  }

  /** Kiểm JWT của Cloudflare Access; trả danh tính hoặc null */
  async function verifyToken(token: string, cfg: RemoteAccessConfig): Promise<RemoteIdentity | null> {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const header = parseJson(parts[0]);
    const payload = parseJson(parts[1]);
    if (!header || !payload || header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
    const key = await keyFor(cfg.teamDomain, header.kid);
    if (!key) return null;
    const ok = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, b64url(parts[2]));
    if (!ok) return null;
    const sec = now() / 1000;
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(cfg.aud)) return null;
    if (payload.iss !== `https://${cfg.teamDomain}`) return null;
    if (typeof payload.exp !== 'number' || payload.exp + LEEWAY < sec) return null;
    if (typeof payload.nbf === 'number' && payload.nbf - LEEWAY > sec) return null;
    return { email: typeof payload.email === 'string' ? payload.email : null };
  }

  /** Host có phải tên miền từ xa đã bật không (chưa kiểm JWT) */
  function isRemoteHost(req: IncomingMessage): boolean {
    return config.enabled && config.host !== '' && hostOf(req) === config.host;
  }

  /**
   * Kiểm một yêu cầu đến từ tên miền công khai.
   * requireOrigin: yêu cầu ghi và WebSocket bắt buộc có Origin đúng trang.
   */
  async function check(req: IncomingMessage, requireOrigin: boolean): Promise<RemoteIdentity | null> {
    const cfg = config;
    if (!isRemoteHost(req)) return null;
    const origin = req.headers.origin;
    if (origin ? origin.toLowerCase() !== `https://${cfg.host}` : requireOrigin) return null;
    const token = String(req.headers['cf-access-jwt-assertion'] ?? '') || cookie(req, 'CF_Authorization') || '';
    if (!token) return null;
    try {
      return await verifyToken(token, cfg);
    } catch {
      return null;
    }
  }

  function save(next: RemoteAccessConfig): void {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, file);
    config = next;
    certs = null;
  }

  return {
    get: () => ({ ...config }),
    isRemoteHost,
    check,
    /** Lưu cài đặt; bật thì thử tải khoá của team trước để báo sai sớm */
    async update(input: unknown): Promise<{ error: string } | { config: RemoteAccessConfig }> {
      const next = normalizeRemoteConfig(input);
      const err = validateRemoteConfig(next);
      if (err) return { error: err };
      if (next.enabled) {
        try {
          await loadKeys(next.teamDomain);
        } catch (e) {
          return { error: `Không lấy được khoá của team ${next.teamDomain}: ${e instanceof Error ? e.message : String(e)}` };
        }
      }
      save(next);
      return { config: { ...next } };
    },
  };
}

export type RemoteAccess = ReturnType<typeof createRemoteAccess>;

/** Bản dùng chung của server */
export const remoteAccess = createRemoteAccess();

/**
 * /api/remote-access: xem và đổi cài đặt.
 * Chỉ đổi được khi mở trên chính máy này (loopback), người vào từ xa chỉ xem.
 */
export function createRemoteAccessRouter(ra: RemoteAccess, isLocal: (req: IncomingMessage) => boolean): Router {
  const router = express.Router();
  router.get('/', async (req, res) => {
    const local = isLocal(req);
    const you = local ? null : await ra.check(req, false);
    res.json({ config: ra.get(), local, email: you?.email ?? null });
  });
  router.put('/', async (req, res) => {
    if (!isLocal(req)) {
      res.status(403).json({ error: 'Chỉ đổi được khi mở Web Tool trên chính máy này' });
      return;
    }
    const result = await ra.update(req.body);
    if ('error' in result) {
      res.status(400).json(result);
      return;
    }
    res.json({ config: result.config, local: true, email: null });
  });
  return router;
}
