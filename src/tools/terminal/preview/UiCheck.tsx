import { useRef, useState } from 'react';
import type { Box, UiDiff } from '../../../../shared/uiDiff.ts';

/**
 * Lớp kéo chuột khoanh một vùng trên một khung xem (Kiểm tra UI → Khoanh chỗ khác).
 * Toạ độ trả về theo trang thật: chia tỉ lệ thu nhỏ, cộng phần trang đã cuộn.
 */
export function PairLayer(props: { on: boolean; scale: number; scroll: { x: number; y: number }; box: Box | null; onBox: (b: Box) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const { scale, scroll } = props;
  const at = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  // Vùng đã khoanh (toạ độ trang) → toạ độ trên khung đã thu nhỏ
  const shown = drag
    ? { left: Math.min(drag.x0, drag.x1), top: Math.min(drag.y0, drag.y1), width: Math.abs(drag.x1 - drag.x0), height: Math.abs(drag.y1 - drag.y0) }
    : props.box
      ? { left: (props.box.x - scroll.x) * scale, top: (props.box.y - scroll.y) * scale, width: props.box.w * scale, height: props.box.h * scale }
      : null;
  if (!props.on) return null;
  return (
    <div
      ref={ref}
      className="uc-draw"
      onPointerDown={(e) => {
        const p = at(e);
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        const p = at(e);
        setDrag({ ...drag, x1: p.x, y1: p.y });
      }}
      onPointerUp={() => {
        if (!drag) return;
        const l = Math.min(drag.x0, drag.x1);
        const t = Math.min(drag.y0, drag.y1);
        const w = Math.abs(drag.x1 - drag.x0) / scale;
        const h = Math.abs(drag.y1 - drag.y0) / scale;
        setDrag(null);
        if (w < 8 || h < 8) return;
        props.onBox({ x: Math.round(l / scale + scroll.x), y: Math.round(t / scale + scroll.y), w: Math.round(w), h: Math.round(h) });
      }}
    >
      {shown && <div className="uc-draw-r" style={shown} />}
    </div>
  );
}

/** Thanh nổi khi đang khoanh chỗ khác: đã khoanh bên nào, ghi chú, lưu / huỷ */
export function PairBar(props: { a: Box | null; b: Box | null; onSave: (note: string) => void; onCancel: () => void }) {
  const [note, setNote] = useState('');
  const ready = (props.a || props.b) && note.trim();
  return (
    <form
      className="uc-pair"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) props.onSave(note.trim());
      }}
    >
      <span className={props.a ? 'is-ok' : ''}>{props.a ? '✓' : '1'} Khoanh trên bản Trước</span>
      <span className={props.b ? 'is-ok' : ''}>{props.b ? '✓' : '2'} Khoanh chỗ tương ứng trên bản Sau</span>
      <input
        autoFocus
        value={note}
        placeholder="Khác gì? vd. nút Tạo URL phải nằm dưới ô lọc"
        onChange={(e) => setNote(e.target.value)}
        aria-label="Ghi chú chỗ khác"
      />
      <button type="submit" className="pv-btn is-pri" disabled={!ready} title={ready ? '' : 'Khoanh ít nhất một bên và ghi chú ngắn'}>
        Lưu
      </button>
      <button type="button" className="pv-btn" onClick={props.onCancel}>
        Huỷ
      </button>
    </form>
  );
}

/** Khối "Chỗ khác" ở cột phải khi Kiểm tra UI: chỗ bạn đã khoanh; bấm một chỗ để cuộn hai khung tới đó */
export function UiDiffPanel(props: {
  items: UiDiff[];
  active: number | null;
  busy: boolean;
  onPick: (d: UiDiff) => void;
  onRemove: (d: UiDiff) => void;
  onSend: () => void;
  onClear: () => void;
}) {
  return (
    <div className="uc-sec">
      <div className="pv-sec-h">
        <span>Chỗ khác giữa hai bản</span>
        <small>{props.items.length}</small>
      </div>
      {props.items.length === 0 ? (
        <p className="uc-empty">
          Bấm <b>Khoanh chỗ khác</b>, kéo chuột khoanh một vùng trên bản Trước và chỗ tương ứng trên bản Sau, ghi chú khác gì. Khoanh được nhiều chỗ rồi bấm{' '}
          <b>Nhờ Claude sửa</b>.
        </p>
      ) : (
        <>
          <ul className="uc-list">
            {props.items.map((d) => (
              <li key={d.n}>
                <button className={`uc-item${props.active === d.n ? ' on' : ''}`} onClick={() => props.onPick(d)}>
                  <b>{d.n}</b>
                  <span>
                    {d.text}
                    <small>{[d.a ? 'bản Trước' : '', d.b ? 'bản Sau' : ''].filter(Boolean).join(' + ')}</small>
                  </span>
                </button>
                <button className="uc-x" aria-label="Xoá chỗ này" onClick={() => props.onRemove(d)}>
                  ×
                </button>
              </li>
            ))}
          </ul>
          <button className="pv-btn is-pri uc-send" disabled={props.busy} onClick={props.onSend}>
            {props.busy ? 'Đang gửi…' : `Nhờ Claude sửa ${props.items.length} chỗ này`}
          </button>
          <button className="pv-link" onClick={props.onClear}>
            Xoá hết khung trên hai bản
          </button>
        </>
      )}
    </div>
  );
}
