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
