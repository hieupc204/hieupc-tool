import { request } from '../repos.ts';

// Gọi server cho màn Xem trước (AGT-12), và địa chỉ dev server đã nhập (lưu theo repo trong trình duyệt).

export interface EditEntry {
  id: number;
  at: number;
  sessionId: string;
  tool: string;
  /** Đường dẫn tương đối trong repo */
  file: string;
}

const post = <T>(url: string, body: object) => request<T>(url, { method: 'POST', body: JSON.stringify(body) });

export const previewApi = {
  detect: () => request<{ ports: number[] }>('/api/preview/detect'),
  status: (port: number) => request<{ live: boolean }>(`/api/preview/status?port=${port}`),
  proxy: (port: number) => post<{ proxyPort: number; live: boolean }>('/api/preview/proxy', { port }),
  edits: (root: string, since: number) => request<{ edits: EditEntry[] }>(`/api/preview/edits?root=${encodeURIComponent(root)}&since=${since}`),
  ask: (session: string, text: string) => post<{ ok: true }>('/api/preview/ask', { session, text }),
  designProxy: (url: string) => post<{ proxyPort: number }>('/api/preview/design-proxy', { url }),
};

/** "localhost:5173/url" hay "http://127.0.0.1:5173/url" → cổng + đường dẫn; null = không phải địa chỉ trên máy này */
export function parseAddress(input: string): { port: number; path: string } | null {
  const raw = input.trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return { port: Number(raw), path: '/' };
  try {
    const url = new URL(/^https?:\/\//.test(raw) ? raw : `http://${raw}`);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !url.port) return null;
    return { port: Number(url.port), path: `${url.pathname}${url.search}${url.hash}` || '/' };
  } catch {
    return null;
  }
}

/** Link web ngoài máy (bản thiết kế, staging) để so: chỉ http(s), không phải localhost; null = không phải */
export function parseRemote(input: string): string | null {
  const raw = input.trim();
  if (!/^https?:\/\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export const formatAddress = (a: { port: number; path: string }) => `localhost:${a.port}${a.path === '/' ? '' : a.path}`;

const KEY = 'web-tool.preview.addresses';
type Saved = Record<string, { url?: string; before?: string }>;

function readSaved(): Saved {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' ? (v as Saved) : {};
  } catch {
    return {};
  }
}

export function savedAddress(root: string): { url?: string; before?: string } {
  return readSaved()[root] ?? {};
}

export function saveAddress(root: string, patch: { url?: string; before?: string }): void {
  try {
    const all = readSaved();
    all[root] = { ...all[root], ...patch };
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Không lưu được thì lần sau nhập lại
  }
}

// ---- Góp ý khoanh vùng (AGT-13) ----

import type { Annotation } from '../../../../shared/annotations.ts';
export type { Annotation };

export interface AnnotationInput {
  id?: number;
  w: number;
  x: number;
  y: number;
  wd: number;
  ht: number;
  text: string;
  tags: string[];
  els: string[];
  dom?: string[];
}

export const annotationApi = {
  list: (root: string, route: string) =>
    request<{ items: Annotation[] }>(`/api/preview/annotations?root=${encodeURIComponent(root)}&route=${encodeURIComponent(route)}`),
  save: (root: string, route: string, annotation: AnnotationInput, shot: string | null) =>
    post<{ items: Annotation[] }>('/api/preview/annotations', { root, route, annotation, shot }),
  remove: (root: string, route: string, id: number) => post<{ items: Annotation[] }>('/api/preview/annotations/delete', { root, route, id }),
  send: (root: string, route: string, session: string, target: string, viewport: { w: number; h: number }) =>
    post<{ sent: number; started: boolean; items: Annotation[] }>('/api/preview/annotations/send', { root, route, session, target, viewport }),
  followUp: (root: string, route: string, id: number, text: string, shot: string | null) =>
    post<{ items: Annotation[] }>('/api/preview/annotations/follow-up', { root, route, id, text, shot }),
  clearFixed: (root: string, route: string) => post<{ items: Annotation[] }>('/api/preview/annotations/clear-fixed', { root, route }),
  reset: (root: string, route: string, id: number) => post<{ items: Annotation[] }>('/api/preview/annotations/reset', { root, route, id }),
  compare: (b: { root: string; session: string; target: string; before: string; page: string; route: string; viewport: { w: number; h: number }; shot: string | null; diffs: string[] }) =>
    post<{ sent: number; started: boolean; items: Annotation[] }>('/api/preview/annotations/compare', b),
};
