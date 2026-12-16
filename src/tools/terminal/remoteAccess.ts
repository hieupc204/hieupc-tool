import { request } from './repos.ts';

// Cài đặt › Truy cập từ xa (Cloudflare Tunnel + Access)

export interface RemoteAccessConfig {
  enabled: boolean;
  host: string;
  teamDomain: string;
  aud: string;
}

export interface RemoteAccessState {
  config: RemoteAccessConfig;
  /** Đang mở trên chính máy này: chỉ khi đó mới đổi được */
  local: boolean;
  /** Email Cloudflare Access khi đang vào từ xa */
  email: string | null;
}

export const remoteAccessApi = {
  get: () => request<RemoteAccessState>('/api/remote-access'),
  save: (config: RemoteAccessConfig) =>
    request<RemoteAccessState>('/api/remote-access', { method: 'PUT', body: JSON.stringify(config) }),
};
