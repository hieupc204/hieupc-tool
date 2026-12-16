import { useEffect, useState } from 'react';
import { type RemoteAccessConfig, type RemoteAccessState, remoteAccessApi } from './remoteAccess.ts';
import './remote.css';

// Cài đặt › Truy cập từ xa: mở Web Tool qua tên miền của Cloudflare Tunnel.
// Server chỉ cho qua khi có JWT Cloudflare Access hợp lệ, nên phải bật Access cho tên miền trước.

const FIELDS: { k: 'host' | 'teamDomain' | 'aud'; l: string; ph: string; hint: string }[] = [
  { k: 'host', l: 'Tên miền', ph: 'tool.example.com', hint: 'Public hostname của tunnel trỏ về cổng Web Tool.' },
  {
    k: 'teamDomain',
    l: 'Team domain',
    ph: 'ten-team.cloudflareaccess.com',
    hint: 'Zero Trust › Settings › Custom Pages (hoặc Team domain).',
  },
  {
    k: 'aud',
    l: 'AUD Tag',
    ph: 'chuỗi 64 ký tự',
    hint: 'Zero Trust › Access › Applications › ứng dụng của tên miền › Overview › Application Audience (AUD) Tag.',
  },
];

/** Cổng tunnel nên trỏ vào: cổng đang mở, trừ cổng Vite lúc dev thì là bản dịch vụ 3100 */
const SERVICE_PORT = !location.port || location.port === '5180' ? '3100' : location.port;

export function RemoteAccessSettings() {
  const [state, setState] = useState<RemoteAccessState | null>(null);
  const [form, setForm] = useState<RemoteAccessConfig | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const apply = (s: RemoteAccessState) => {
    setState(s);
    setForm(s.config);
  };

  useEffect(() => {
    remoteAccessApi
      .get()
      .then(apply)
      .catch((err) => setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) }));
  }, []);

  const save = async (next: RemoteAccessConfig, done: string) => {
    setSaving(true);
    setMsg(null);
    try {
      apply(await remoteAccessApi.save(next));
      setMsg({ ok: true, text: done });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  if (!state || !form)
    return <div className="rma">{msg ? <p className="rma-msg bad">{msg.text}</p> : <p className="rma-note">Đang tải…</p>}</div>;

  const locked = !state.local || saving;
  const dirty = JSON.stringify(form) !== JSON.stringify(state.config);
  const filled = FIELDS.every((f) => form[f.k].trim());
  const on = state.config.enabled;

  return (
    <div className="rma">
      <div className={`rma-state${on ? ' on' : ''}`}>
        <i />
        {on ? (
          <span>
            Đang bật cho <b>https://{state.config.host}</b>
          </span>
        ) : (
          <span>Đang tắt: chỉ mở được trên chính máy này (localhost)</span>
        )}
      </div>
      {!state.local && (
        <p className="rma-note warn">
          Bạn đang vào từ xa{state.email ? ` bằng ${state.email}` : ''}. Chỉ đổi được cài đặt này khi mở Web Tool trên chính máy chạy nó.
        </p>
      )}
      <p className="rma-note">
        Web Tool mở được shell trên máy, nên chỉ cho vào qua tên miền khi yêu cầu có vé đăng nhập (JWT) của <b>Cloudflare Access</b> ký đúng.
        Trước khi bật: tạo tunnel trỏ tên miền về <code>http://localhost:{SERVICE_PORT}</code>, rồi ở Zero Trust › Access › Applications
        thêm ứng dụng Self-hosted cho đúng tên miền đó với chính sách chỉ cho email của bạn.
      </p>
      <div className="rma-form">
        {FIELDS.map((f) => (
          <label key={f.k}>
            <b>{f.l}</b>
            <input
              className="inp2"
              value={form[f.k]}
              placeholder={f.ph}
              disabled={locked}
              spellCheck={false}
              onChange={(e) => {
                setForm({ ...form, [f.k]: e.target.value });
                setMsg(null);
              }}
            />
            <span>{f.hint}</span>
          </label>
        ))}
      </div>
      <p className="rma-note">
        Khi vào từ xa, phần Xem trước (dev server trên máy) chưa dùng được. Lúc chạy <code>npm run dev</code> chỉ hỗ trợ localhost, hãy dùng bản
        dịch vụ (<code>npm run service</code>).
      </p>
      <div className="rma-act">
        {msg && <span className={`rma-msg${msg.ok ? '' : ' bad'}`}>{msg.text}</span>}
        <span className="sp" />
        {on && (
          <button className="btn2 dng" disabled={locked} onClick={() => void save({ ...form, enabled: false }, 'Đã tắt truy cập từ xa')}>
            Tắt
          </button>
        )}
        <button
          className="btn2 primary"
          disabled={locked || !filled || (on && !dirty)}
          onClick={() => void save({ ...form, enabled: true }, on ? 'Đã lưu' : 'Đã bật, mở tên miền để thử')}
        >
          {on ? 'Lưu' : 'Kiểm tra & bật'}
        </button>
      </div>
    </div>
  );
}
