import { useEffect, useState } from 'react';
import { type AgentSettings, agentApi, type HookStatus } from './agent.ts';

// Phần dùng chung của theo dõi agent: đồng hồ chạy, trạng thái hook và lời nhắc lập danh sách bước.
// Dùng ở panel Agent (khi chưa có agent) và ở Cài đặt › Agent.

/** Đồng hồ chạy mỗi giây khi cần hiện thời gian đang trôi */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Hook trong settings.json của Claude Code và cài đặt theo dõi agent của web-tool */
export function useAgentSettings() {
  const [hooks, setHooks] = useState<HookStatus | null>(null);
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [justInstalled, setJustInstalled] = useState(false);

  useEffect(() => {
    agentApi.hooks().then(setHooks).catch((err) => setError(message(err)));
    agentApi.settings().then(setSettings).catch((err) => setError(message(err)));
  }, []);

  const save = async (patch: Partial<AgentSettings>) => {
    setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
    try {
      setSettings(await agentApi.saveSettings(patch));
    } catch (err) {
      setError(message(err));
    }
  };
  const setAskForPlan = (askForPlan: boolean) => save({ askForPlan });
  const setShell = (shell: string) => save({ shell });
  const setSplitRequests = (splitRequests: boolean) => save({ splitRequests });
  const setFireworks = (patch: Partial<AgentSettings['fireworks']>) =>
    settings && save({ fireworks: { ...settings.fireworks, ...patch } });

  const changeStatusLine = async (install: boolean) => {
    setSaving(true);
    setError(null);
    try {
      setHooks(await (install ? agentApi.installStatusLine() : agentApi.uninstallStatusLine()));
    } catch (err) {
      setError(message(err));
    } finally {
      setSaving(false);
    }
  };

  const changeHooks = async (install: boolean) => {
    setSaving(true);
    setError(null);
    try {
      setHooks(await (install ? agentApi.install() : agentApi.uninstall()));
      setJustInstalled(install);
    } catch (err) {
      setError(message(err));
    } finally {
      setSaving(false);
    }
  };

  return { hooks, settings, error, saving, justInstalled, setAskForPlan, setShell, setSplitRequests, setFireworks, changeHooks, changeStatusLine };
}

export type AgentSettingsState = ReturnType<typeof useAgentSettings>;

/** Mô tả ngắn trạng thái hook, kèm nút cài / cài lại / tắt */
export function HookControl({ state, compact }: { state: AgentSettingsState; compact?: boolean }) {
  const { hooks, saving, justInstalled, changeHooks, error } = state;
  if (!hooks) return <span className="hint-text">{error ?? 'Đang kiểm tra…'}</span>;
  if (hooks.installed) {
    return (
      <span className="hook-control">
        {!compact && (
          <span className="hint-text">
            {justInstalled ? 'Đã bật. Mở tab mới và khởi động lại claude để có hiệu lực.' : 'Đang bật'}
          </span>
        )}
        <button className="btn2 dng" disabled={saving} onClick={() => void changeHooks(false)}>
          Tắt
        </button>
      </span>
    );
  }
  return (
    <button className="btn2 primary" disabled={saving} onClick={() => void changeHooks(true)}>
      {hooks.partial ? 'Cài lại' : 'Bật theo dõi agent'}
    </button>
  );
}
