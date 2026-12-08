import { useEffect, useRef, useState } from 'react';
import { type ModelChoice, MODELS } from '../../../../shared/models.ts';
import { MODEL_HINT } from '../../../../shared/taskDraft.ts';

// Nhãn model bấm được, mở danh sách có câu mô tả từng model (mục 9, ảnh 22–24).

const ORDER: ModelChoice[] = ['auto', 'opus', 'sonnet', 'fable', 'haiku'];

export const choiceLabel = (m: ModelChoice) => (m === 'auto' ? 'Tự chọn' : (MODELS.find((x) => x.id === m)?.label ?? m));

interface Props {
  value: ModelChoice;
  onChange: (m: ModelChoice) => void;
  /** Có dòng "Tự chọn theo độ khó" (chỉ khi giao task) */
  allowAuto?: boolean;
  title?: string;
  /** Mở danh sách lên trên (nút ở chân màn) */
  up?: boolean;
}

export function ModelPicker({ value, onChange, allowAuto = true, title = 'Model', up }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Esc đóng danh sách trước, không đóng màn
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  return (
    <span className="mp" ref={ref}>
      <button type="button" className="mp-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {choiceLabel(value)} <i>▾</i>
      </button>
      {open && (
        <div className={`mp-pop${up ? ' is-up' : ''}`} role="listbox" aria-label={title}>
          <div className="mp-h">{title}</div>
          {ORDER.filter((m) => allowAuto || m !== 'auto').map((m) => (
            <button
              key={m}
              type="button"
              role="option"
              aria-selected={value === m}
              className={`mp-opt${value === m ? ' is-on' : ''}`}
              onClick={() => {
                onChange(m);
                setOpen(false);
              }}
            >
              <span className="mp-radio" />
              <span className="mp-t">
                <b>
                  {m === 'auto' ? 'Tự chọn theo độ khó' : choiceLabel(m)}
                  {MODEL_HINT[m].cost && <em>{MODEL_HINT[m].cost}</em>}
                </b>
                <small>{MODEL_HINT[m].hint}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </span>
  );
}
