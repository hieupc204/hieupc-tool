import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type Annotation, DEVICE_NAMES, type DeviceWidth, TAGS } from '../../../../shared/annotations.ts';

// Khoanh vùng góp ý trên màn Xem trước (AGT-13, ảnh 30–33): lớp vẽ khung đè lên khung xem, ô ghi góp ý,
// khối "Góp ý khoanh vùng" ở cột phải. Toạ độ khung theo px của trang thật (đã cộng phần cuộn).

export interface Rect {
  x: number;
  y: number;
  wd: number;
  ht: number;
}
/** Khung vừa vẽ, chưa lưu; els null = đang tìm component trong vùng */
export interface DraftArea extends Rect {
  w: DeviceWidth;
  els: string[] | null;
  /** Phần tử HTML trong vùng (trang không phải React) */
  dom?: string[];
}
interface Anchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** "UrlTable · src/pages/UrlTable.tsx:73" → "UrlTable · UrlTable.tsx:73" */
export const shortEl = (el: string) => {
  const [comp, where] = el.split(' · ');
  return where ? `${comp} · ${where.split('/').pop()}` : (comp.split('/').pop() ?? comp);
};
const compOf = (el: string) => el.split(' · ')[0].split('/').pop() ?? el;
const sizeText = (a: { w: DeviceWidth; wd: number; ht: number }) => `${DEVICE_NAMES[a.w]} · ${Math.round(a.wd)}×${Math.round(a.ht)}px`;

/** Lớp đè lên khung xem: hiện khung góp ý của thiết bị đang xem, kéo chuột để vẽ khung mới khi đang bật */
export function AnnotateLayer(props: {
  on: boolean;
  items: Annotation[];
  draft: DraftArea | null;
  draftN: number;
  scale: number;
  scroll: { x: number; y: number };
  size: { w: number; h: number };
  highlight: number | null;
  onDraw: (r: Rect) => void;
  onOpen: (a: Annotation) => void;
  /** Ô góp ý đặt cạnh khung này */
  popover: { rect: Rect; node: (anchor: Anchor) => ReactNode } | null;
}) {
  const { on, scale, scroll } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<Rect | null>(null);

  /** Toạ độ chuột → px của trang */
  const toPage = (clientX: number, clientY: number) => {
    const box = ref.current!.getBoundingClientRect();
    return { x: (clientX - box.left) / scale + scroll.x, y: (clientY - box.top) / scale + scroll.y };
  };

  const start = (e: React.MouseEvent) => {
    if (!on || e.button !== 0) return;
    e.preventDefault();
    const p0 = toPage(e.clientX, e.clientY);
    let rect: Rect = { x: p0.x, y: p0.y, wd: 0, ht: 0 };
    setLive(rect);
    const move = (ev: MouseEvent) => {
      const p = toPage(ev.clientX, ev.clientY);
      rect = { x: Math.min(p0.x, p.x), y: Math.min(p0.y, p.y), wd: Math.abs(p.x - p0.x), ht: Math.abs(p.y - p0.y) };
      setLive(rect);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setLive(null);
      // Khung nhỏ hơn 12×12 px: coi như bấm nhầm
      if (rect.wd >= 12 && rect.ht >= 12) props.onDraw({ x: Math.round(rect.x), y: Math.round(rect.y), wd: Math.round(rect.wd), ht: Math.round(rect.ht) });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const box = (r: Rect) => ({ left: r.x, top: r.y, width: r.wd, height: r.ht });
  const shown = live ?? props.draft;
  let anchor: Anchor | null = null;
  if (props.popover && ref.current) {
    const b = ref.current.getBoundingClientRect();
    const r = props.popover.rect;
    anchor = {
      left: b.left + (r.x - scroll.x) * scale,
      top: b.top + (r.y - scroll.y) * scale,
      right: b.left + (r.x + r.wd - scroll.x) * scale,
      bottom: b.top + (r.y + r.ht - scroll.y) * scale,
    };
  }

  return (
    <div ref={ref} className={`an-layer${on ? ' is-on' : ''}`} onMouseDown={start}>
      <div className="an-page" style={{ width: props.size.w, height: props.size.h, transform: `scale(${scale}) translate(${-scroll.x}px, ${-scroll.y}px)` }}>
        {props.items.map((a) => (
          <div
            key={a.id}
            className={`an-r st-${a.st}${props.highlight === a.id ? ' is-hl' : ''}`}
            style={box(a)}
            title={a.text}
            onMouseDown={(e) => {
              if (!on) return;
              e.stopPropagation();
              if (a.st === 'd') props.onOpen(a);
            }}
          >
            <b>{a.n}</b>
          </div>
        ))}
        {shown && shown.wd > 0 && (
          <div className="an-r is-draft" style={box(shown)}>
            <b>{props.draftN}</b>
          </div>
        )}
      </div>
      {anchor && props.popover && createPortal(props.popover.node(anchor), document.body)}
    </div>
  );
}

/** Ô ghi góp ý cạnh khung: nội dung, nhãn nhanh, component trong vùng */
export function AnnotatePopover(props: {
  anchor: Anchor;
  n: number;
  isNew: boolean;
  area: { w: DeviceWidth; wd: number; ht: number };
  els: string[] | null;
  dom: string[];
  text: string;
  tags: string[];
  busy: boolean;
  error: string | null;
  onSave: (text: string, tags: string[]) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [text, setText] = useState(props.text);
  const [tags, setTags] = useState(props.tags);
  const [invalid, setInvalid] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const { anchor } = props;

  // Đặt cạnh phải khung; tràn thì lật sang trái / đẩy lên
  useEffect(() => {
    const w = ref.current?.offsetWidth ?? 340;
    const h = ref.current?.offsetHeight ?? 320;
    let left = anchor.right + 12;
    if (left + w > window.innerWidth - 10) left = Math.max(10, anchor.left - w - 12);
    let top = anchor.top;
    if (top + h > window.innerHeight - 10) top = window.innerHeight - h - 10;
    setPos({ left, top: Math.max(10, top) });
  }, [anchor.left, anchor.top, anchor.right, anchor.bottom]);

  const save = () => {
    if (!text.trim() && !tags.length) {
      setInvalid(true);
      return;
    }
    props.onSave(text.trim(), tags);
  };

  return (
    <div ref={ref} className="an-pop" role="dialog" aria-label="Góp ý cho vùng này" style={pos ?? { left: -9999, top: 0 }} onMouseDown={(e) => e.stopPropagation()}>
      <h5>
        <i>{props.n}</i>
        {props.isNew ? 'Góp ý cho vùng này' : 'Sửa góp ý'}
      </h5>
      {props.els === null ? (
        <p className="an-dim">Đang tìm component trong vùng…</p>
      ) : props.els.length ? (
        <div className="an-els">
          Trong vùng:
          {props.els.map((e) => (
            <code key={e} title={e}>
              {shortEl(e)}
            </code>
          ))}
        </div>
      ) : props.dom.length ? (
        <div className="an-els">
          Phần tử:
          {props.dom.slice(0, 3).map((e) => (
            <code key={e} title={e}>
              {e}
            </code>
          ))}
        </div>
      ) : (
        <p className="an-dim">Claude sẽ tự tìm component theo ảnh chụp vùng này.</p>
      )}
      <textarea
        autoFocus
        className={invalid ? 'is-bad' : ''}
        value={text}
        placeholder={invalid ? 'Ghi một câu ngắn để Claude hiểu cần sửa gì' : 'Chỗ này cần sửa gì? Ví dụ: cột Ngày bị cắt chữ, cho rộng ra hoặc rút gọn định dạng.'}
        onChange={(e) => {
          setText(e.target.value);
          setInvalid(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
        }}
      />
      <div className="an-tags">
        {TAGS.map((t) => (
          <button
            key={t}
            className={tags.includes(t) ? 'on' : ''}
            onClick={() => {
              setTags((v) => (v.includes(t) ? v.filter((x) => x !== t) : [...v, t]));
              setInvalid(false);
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {props.error && <p className="an-bad">{props.error}</p>}
      <div className="an-pop-b">
        <small>{sizeText(props.area)}</small>
        <span>
          {props.onDelete && (
            <button className="pv-btn" disabled={props.busy} onClick={props.onDelete}>
              Xoá
            </button>
          )}
          <button className="pv-btn" disabled={props.busy} onClick={props.onCancel}>
            Huỷ
          </button>
          <button className="pv-btn is-pri" disabled={props.busy} onClick={save}>
            {props.busy ? 'Đang lưu…' : 'Lưu góp ý'}
          </button>
        </span>
      </div>
    </div>
  );
}

export interface SendTarget {
  key: string;
  label: string;
  session: string | null;
}

/** Một góp ý trong danh sách: nội dung, các lượt trước, trạng thái; đã sửa mà chưa ổn thì ghi thêm ngay bên dưới */
function AnnotationItem(props: {
  a: Annotation;
  onGo: (a: Annotation) => void;
  onDelete: (a: Annotation) => void;
  onReset: (a: Annotation) => void;
  onFollowUp: (a: Annotation, text: string) => Promise<boolean>;
}) {
  const { a } = props;
  const [more, setMore] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const submit = async () => {
    if (!more?.trim() || busy) return;
    setBusy(true);
    const ok = await props.onFollowUp(a, more.trim());
    setBusy(false);
    if (ok) setMore(null);
  };
  return (
    <div className={`an-it st-${a.st}`} role="button" tabIndex={0} onClick={() => props.onGo(a)} onKeyDown={(e) => e.target === e.currentTarget && e.key === 'Enter' && props.onGo(a)}>
      <i>{a.n}</i>
      <div>
        <p>{a.text}</p>
        <small>
          {sizeText(a)}
          {a.tags.length ? ` · ${a.tags.join(', ')}` : ''}
        </small>
        {a.els.length > 0 && (
          <div className="an-els">
            {a.els.map((e) => (
              <code key={e} title={e}>
                {compOf(e)}
              </code>
            ))}
          </div>
        )}
        {(a.thread ?? []).map((t, i) => (
          <div key={i} className={`an-th is-${t.who}`}>
            {t.who === 'claude' ? `✓ ${t.text}` : `↳ ${t.text}`}
          </div>
        ))}
        {a.st === 's' && (
          <div className="an-rp is-wait">
            Claude đang sửa…{a.target ? ` (${a.target})` : ''}{' '}
            <button
              className="pv-link"
              title="Không thấy Claude trả lời? Đưa về nháp để gửi lại"
              onClick={(e) => {
                stop(e);
                props.onReset(a);
              }}
            >
              Gửi lại
            </button>
          </div>
        )}
        {a.st === 'f' && <div className="an-rp">✓ {a.reply || 'Đã sửa'}</div>}
        {a.st === 'f' && more === null && (
          <button
            className="pv-link an-more-l"
            onClick={(e) => {
              stop(e);
              setMore('');
            }}
          >
            Chưa ổn? Góp ý thêm
          </button>
        )}
        {a.st === 'f' && more !== null && (
          <div className="an-more" onClick={stop} onKeyDown={stop}>
            <textarea
              autoFocus
              rows={2}
              value={more}
              placeholder="Còn chỗ nào chưa ổn? Ví dụ: đã có nút xoá nhưng vẫn chưa disable khi chỉ 1 option."
              onChange={(e) => setMore(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit();
                if (e.key === 'Escape') {
                  e.nativeEvent.stopImmediatePropagation();
                  setMore(null);
                }
              }}
            />
            <span>
              <button className="pv-btn" disabled={busy} onClick={() => setMore(null)}>
                Huỷ
              </button>
              <button className="pv-btn is-pri" disabled={busy || !more.trim()} onClick={() => void submit()}>
                {busy ? 'Đang lưu…' : 'Thêm góp ý'}
              </button>
            </span>
          </div>
        )}
      </div>
      {a.st !== 's' ? (
        <button
          className="an-x"
          title={a.st === 'f' ? 'Đã ổn, xoá khung này' : 'Xoá góp ý'}
          aria-label="Xoá góp ý"
          onClick={(e) => {
            stop(e);
            props.onDelete(a);
          }}
        >
          ×
        </button>
      ) : (
        <span />
      )}
    </div>
  );
}

/** Khối "Góp ý khoanh vùng" ở đầu cột phải */
export function AnnotatePanel(props: {
  items: Annotation[];
  targets: SendTarget[];
  target: string;
  sending: boolean;
  error: string | null;
  onTarget: (key: string) => void;
  onSend: () => void;
  onGo: (a: Annotation) => void;
  onDelete: (a: Annotation) => void;
  onReset: (a: Annotation) => void;
  onFollowUp: (a: Annotation, text: string) => Promise<boolean>;
  onClearFixed: () => void;
}) {
  const drafts = props.items.filter((a) => a.st === 'd').length;
  const fixed = props.items.filter((a) => a.st === 'f').length;
  return (
    <div className="an-sec">
      <div className="pv-sec-h">
        <span>Góp ý khoanh vùng</span>
        <small>{props.items.length}</small>
      </div>
      {props.items.length === 0 ? (
        <p className="an-empty">
          Bấm <b>Khoanh vùng góp ý</b> rồi kéo chuột quanh chỗ cần sửa trên trang. Ghi được nhiều vùng, sau đó gửi một lần cho Claude.
        </p>
      ) : (
        <>
          <label className="an-to">
            Gửi cho
            <select value={props.target} onChange={(e) => props.onTarget(e.target.value)}>
              {props.targets.map((t) => (
                <option key={t.key} value={t.key} disabled={!t.session}>
                  {t.label}
                  {t.session ? '' : ' (chưa mở)'}
                </option>
              ))}
            </select>
            {fixed > 0 && (
              <button className="pv-link an-clear" title="Các chỗ đã sửa ổn: xoá khung khỏi trang" onClick={props.onClearFixed}>
                Xoá {fixed} đã sửa
              </button>
            )}
          </label>
          {props.items.map((a) => (
            <AnnotationItem key={a.id} a={a} onGo={props.onGo} onDelete={props.onDelete} onReset={props.onReset} onFollowUp={props.onFollowUp} />
          ))}
          <button className="pv-btn is-pri an-send" disabled={!drafts || props.sending} onClick={props.onSend}>
            {props.sending ? 'Đang gửi…' : drafts ? `Gửi ${drafts} góp ý cho Claude` : 'Đã gửi hết góp ý'}
          </button>
          {props.error && <p className="an-bad">{props.error}</p>}
          <p className="an-note">Mỗi góp ý gửi kèm ảnh chụp vùng đã khoanh, kích thước màn hình và tên component bên trong vùng.</p>
        </>
      )}
    </div>
  );
}
