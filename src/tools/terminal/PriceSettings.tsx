import { useEffect, useState } from 'react';
import './price.css';

// Cài đặt › Bảng giá token: giá USD / 1 triệu token theo model, dùng để ước tính chi phí ở Báo cáo token và Log phiên.

interface ModelPrice {
  model: string;
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

interface PricingState {
  prices: ModelPrice[];
  defaults: ModelPrice[];
  /** Model đã thấy trong log */
  models: string[];
}

const COLS: { k: keyof Omit<ModelPrice, 'model'>; l: string }[] = [
  { k: 'input', l: 'Input' },
  { k: 'output', l: 'Output' },
  { k: 'cacheWrite', l: 'Ghi cache' },
  { k: 'cacheRead', l: 'Đọc cache' },
];

/** Model có giá không (tiền tố khớp, như server) */
const hasPrice = (model: string, prices: ModelPrice[]) => {
  const id = model.replace(/ fast$/, '');
  return prices.some((p) => p.model.trim() && id.startsWith(p.model.trim()));
};

async function call(method: 'GET' | 'PUT', body?: unknown): Promise<PricingState> {
  const res = await fetch('/api/pricing', {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Lỗi ${res.status}`);
  return data as PricingState;
}

export function PriceSettings() {
  const [state, setState] = useState<PricingState | null>(null);
  /** Bảng đang sửa (giá trị dạng chuỗi để gõ dở được) */
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const apply = (s: PricingState) => {
    setState(s);
    setRows(s.prices.map((p) => ({ model: p.model, ...Object.fromEntries(COLS.map((c) => [c.k, String(p[c.k])])) })));
  };

  useEffect(() => {
    call('GET')
      .then(apply)
      .catch((err) => setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) }));
  }, []);

  const parsed = rows.map((r) => ({
    model: r.model.trim(),
    ...Object.fromEntries(COLS.map((c) => [c.k, Number(r[c.k])])),
  })) as ModelPrice[];
  const invalid = rows.some((r) => r.model.trim() && COLS.some((c) => r[c.k].trim() === '' || !(Number(r[c.k]) >= 0)));
  const dirty = state ? JSON.stringify(parsed.filter((p) => p.model)) !== JSON.stringify(state.prices) : false;
  const missing = state ? state.models.filter((m) => !hasPrice(m, parsed)) : [];

  const save = async (body: unknown, done: string) => {
    setSaving(true);
    try {
      apply(await call('PUT', body));
      setMsg({ ok: true, text: done });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const edit = (i: number, k: string, v: string) => {
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
    setMsg(null);
  };

  if (!state) return <div className="prc">{msg ? <p className="prc-msg bad">{msg.text}</p> : <p className="prc-note">Đang tải bảng giá…</p>}</div>;

  return (
    <div className="prc">
      <p className="prc-note">
        USD cho 1 triệu token. Model khớp theo tiền tố dài nhất (vd. <code>claude-opus-5-5</code> khớp cả{' '}
        <code>claude-opus-5-5-20261001</code>). Ghi cache 1 giờ tính 2× giá input, fast mode tính gấp đôi. Dùng gói Pro/Max thì đây chỉ là
        chi phí ước tính để so sánh.
      </p>
      {missing.length > 0 && (
        <div className="prc-miss">
          {missing.map((m) => (
            <div key={m}>
              Thiếu giá model <code>{m}</code>
              <button
                className="btn2"
                onClick={() => setRows((rs) => [...rs, { model: m.replace(/ fast$/, '').replace(/-\d{8}$/, ''), input: '', output: '', cacheWrite: '', cacheRead: '' }])}
              >
                Thêm dòng
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="prc-tbl">
        <table>
          <thead>
            <tr>
              <th>Model (tiền tố)</th>
              {COLS.map((c) => (
                <th key={c.k}>{c.l}</th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: dòng đang sửa, tên model có thể trùng / trống
              <tr key={i}>
                <td>
                  <input className="inp2" value={r.model} placeholder="claude-…" onChange={(e) => edit(i, 'model', e.target.value)} />
                </td>
                {COLS.map((c) => (
                  <td key={c.k}>
                    <input
                      className={`inp2 num${r.model.trim() && !(r[c.k].trim() !== '' && Number(r[c.k]) >= 0) ? ' bad' : ''}`}
                      inputMode="decimal"
                      value={r[c.k]}
                      onChange={(e) => edit(i, c.k, e.target.value.replace(',', '.'))}
                    />
                  </td>
                ))}
                <td>
                  <button className="ib" title="Xoá dòng" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="prc-act">
        <button className="btn2" onClick={() => setRows((rs) => [...rs, { model: '', input: '', output: '', cacheWrite: '', cacheRead: '' }])}>
          + Thêm model
        </button>
        <button className="btn2" disabled={saving} onClick={() => void save({ reset: true }, 'Đã về giá mặc định')}>
          Về giá mặc định
        </button>
        <span className="sp" />
        {msg && <span className={`prc-msg${msg.ok ? '' : ' bad'}`}>{msg.text}</span>}
        <button
          className="btn2 primary"
          disabled={!dirty || invalid || saving}
          onClick={() => void save({ prices: parsed.filter((p) => p.model) }, 'Đã lưu, chi phí được tính lại')}
        >
          Lưu bảng giá
        </button>
      </div>
    </div>
  );
}
