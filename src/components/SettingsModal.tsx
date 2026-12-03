import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { version } from '../../package.json';

// Modal Cài đặt: cột trái là danh sách mục + ô tìm, cột phải là các dòng cài đặt.
// Thêm chức năng mới chỉ cần thêm một phần tử vào mảng SECTIONS mà tool truyền vào.

export interface SettingRow {
  label: string;
  desc?: ReactNode;
  /** Chữ dùng để tìm kiếm khi desc không phải chuỗi */
  keywords?: string;
  control: ReactNode;
}

export interface SettingSection {
  id: string;
  title: string;
  icon: ReactNode;
  desc: string;
  /** Nội dung riêng hiện trước các dòng (vd. lưới theme) */
  intro?: ReactNode;
  rows: SettingRow[];
  /** Tool chưa làm: hiện "Sắp có" */
  soon?: boolean;
}

/** 'gap' = đường kẻ chia nhóm trong cột trái */
export type SettingsEntry = SettingSection | 'gap';

interface Props {
  sections: SettingsEntry[];
  initial?: string;
  onClose: () => void;
}

const text = (node: ReactNode) => (typeof node === 'string' ? node : '');

export function SettingsModal({ sections, initial, onClose }: Props) {
  const list = sections.filter((s): s is SettingSection => s !== 'gap');
  const [current, setCurrent] = useState(initial ?? list[0]?.id);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    searchRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const q = query.trim().toLowerCase();
  const section = list.find((s) => s.id === current) ?? list[0];

  const rowView = (row: SettingRow, i: number) => (
    <div className="rw" key={`${row.label}-${i}`}>
      <div className="l">
        <b>{row.label}</b>
        {row.desc && <span>{row.desc}</span>}
      </div>
      <div className="c">{row.control}</div>
    </div>
  );

  const sectionView = (s: SettingSection, rows = s.rows, withIntro = true) => (
    <div className="sec2" key={s.id}>
      <h3>{s.title}</h3>
      <p>{s.desc}</p>
      {s.soon ? (
        <div className="empty2">Tool này đang phát triển. Các cài đặt sẽ hiện ở đây khi có.</div>
      ) : (
        <>
          {withIntro && s.intro}
          {rows.map(rowView)}
        </>
      )}
    </div>
  );

  let content: ReactNode;
  if (q) {
    const found = list
      .filter((s) => !s.soon)
      .map((s) => ({
        s,
        rows: s.rows.filter((r) => `${r.label} ${text(r.desc)} ${r.keywords ?? ''}`.toLowerCase().includes(q)),
      }))
      .filter(({ s, rows }) => rows.length > 0 || s.title.toLowerCase().includes(q));
    content = found.length ? (
      found.map(({ s, rows }) => sectionView(s, rows.length ? rows : s.rows, rows.length === 0))
    ) : (
      <div className="empty2">Không tìm thấy cài đặt nào.</div>
    );
  } else content = section && sectionView(section);

  return createPortal(
    <div className="ov" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mod" role="dialog" aria-modal="true" aria-label="Cài đặt">
        <div className="mh2">
          <h2>Cài đặt</h2>
          <button className="ib" title="Đóng (Esc)" aria-label="Đóng" onClick={onClose}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <div className="mb">
          <nav className="mnav">
            <label className="msearch">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input
                ref={searchRef}
                placeholder="Tìm cài đặt…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            {sections.map((s, i) =>
              s === 'gap' ? (
                <div key={`gap-${i}`} className="ngap" />
              ) : (
                <button
                  key={s.id}
                  className={`nv${s.id === section?.id && !q ? ' on' : ''}`}
                  onClick={() => {
                    setCurrent(s.id);
                    setQuery('');
                  }}
                >
                  {s.icon}
                  <span>{s.title}</span>
                  {s.soon && <span className="soon">Sắp có</span>}
                </button>
              ),
            )}
            <div className="nfoot">Web Tool · v{version}</div>
          </nav>
          <div className="mc">{content}</div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ---- Control dùng chung ----

export function Toggle({ on, onChange, disabled }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button
      className={`tg${on ? ' on' : ''}`}
      role="switch"
      aria-checked={on}
      aria-label="Bật/tắt"
      disabled={disabled}
      onClick={() => onChange(!on)}
    />
  );
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  format = String,
}: {
  value: T;
  options: T[];
  onChange: (value: T) => void;
  format?: (value: T) => string;
}) {
  return (
    <div className="seg2" role="radiogroup">
      {options.map((option) => (
        <button
          key={String(option)}
          role="radio"
          aria-checked={option === value}
          className={option === value ? 'on' : ''}
          onClick={() => onChange(option)}
        >
          {format(option)}
        </button>
      ))}
    </div>
  );
}

export function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="kb">
      {keys.map((k) => (
        <kbd key={k}>{k}</kbd>
      ))}
    </span>
  );
}

/** Icon 24px nét mảnh cho danh sách mục */
export const settingIcon = (path: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {path}
  </svg>
);

export function Select<T extends string | number>({
  value,
  options,
  onChange,
  disabled,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <select
      className="sel"
      value={String(value)}
      disabled={disabled}
      onChange={(e) => {
        const hit = options.find((o) => String(o.value) === e.target.value);
        if (hit) onChange(hit.value);
      }}
    >
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
