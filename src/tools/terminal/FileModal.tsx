import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { ThemedToken } from 'shiki';
import './filemodal.css';
import { highlight, langLabel } from './highlight.ts';
import { fileIconSvg } from './icons.ts';
import { type ChangedFile, type DiffLine, type FileContent, parseDiff, reviewApi } from './review.ts';

// Popup xem file toàn màn hình, tô màu như VS Code (theme Dark+). Chỉ đọc.
// Hai tab: "Thay đổi" (diff so với HEAD, có tô màu) và "Nội dung" (cả file).

/** Dài hơn mức này thì hiện trước một phần */
const LINE_LIMIT = 5000;
/** Diff "Toàn bộ file": số dòng ngữ cảnh đủ lớn để git gộp cả file thành một đoạn */
const FULL_CONTEXT = 1_000_000;
const WRAP_KEY = 'web-tool.fileview.wrap';
const FULL_KEY = 'web-tool.fileview.full';

const STATUS_TITLE: Record<string, string> = {
  M: 'Đã sửa',
  A: 'Thêm mới',
  U: 'Chưa theo dõi',
  D: 'Đã xoá',
  R: 'Đổi tên',
  C: 'Sao chép',
  T: 'Đổi kiểu',
};
const groupOf = (mark: string) => (mark === 'A' || mark === 'U' ? 'add' : mark === 'D' ? 'del' : 'mod');

type Tab = 'diff' | 'content';

export interface FileModalProps {
  root: string;
  file: string;
  /** Chữ trạng thái git (M, A, U, D, R…); null = không đổi */
  status: string | null;
  /** Đổi khi file trên đĩa đổi (chỉ có với file đang thay đổi) */
  version: string;
  refreshKey: number;
  onClose: () => void;
  /** File nằm trong danh sách thay đổi: có tab "Thay đổi" */
  change?: ChangedFile | null;
  /** Tab mở đầu tiên; mặc định "Thay đổi" nếu có */
  tab?: Tab;
  /** Chuyển sang file thay đổi trước / sau trong danh sách */
  nav?: { pos: number; total: number; go: (step: 1 | -1) => void };
  /** Ô "Đã xem" giống ở danh sách Thay đổi */
  viewed?: { on: boolean; toggle: () => void };
}

/** Thông tin hiện ở thanh dưới */
interface Meta {
  left: string[];
  lang: string;
  note?: string;
}

function tokenStyle(t: ThemedToken): CSSProperties | undefined {
  const fs = t.fontStyle ?? 0;
  if (!t.color && !fs) return undefined;
  return {
    color: t.color,
    fontStyle: fs & 1 ? 'italic' : undefined,
    fontWeight: fs & 2 ? 'bold' : undefined,
    textDecoration: fs & 4 ? 'underline' : undefined,
  };
}

/** Một dòng code: token có màu nếu khớp đúng nội dung dòng, không thì chữ thường */
function Code({ text, tokens }: { text: string; tokens?: ThemedToken[] | null }) {
  const ok = tokens && tokens.map((t) => t.content).join('') === text;
  return (
    <span className="fvt">
      {ok
        ? tokens.map((t, j) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: token trong dòng
            <span key={j} style={tokenStyle(t)}>
              {t.content}
            </span>
          ))
        : text}
      {'\n'}
    </span>
  );
}

const sizeOf = (text: string) => {
  const b = new TextEncoder().encode(text).length;
  return b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(2)} MB`;
};

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const splitLines = (text: string) => {
  const rows = text.split('\n');
  if (rows.length > 1 && rows.at(-1) === '') rows.pop();
  return rows;
};

/** Tô màu cả file rồi lấy theo dòng; null = không tô được */
async function tokensOf(file: string, content: FileContent | null) {
  if (content?.kind !== 'text') return null;
  const h = await highlight(file, content.text).catch(() => null);
  return h ? { lines: h.lines, lang: h.lang } : null;
}

export function FileModal(props: FileModalProps) {
  const { root, file, status, onClose, change, nav, viewed } = props;
  const [tab, setTab] = useState<Tab>(props.tab ?? (change ? 'diff' : 'content'));
  const [wrap, setWrap] = useState(() => localStorage.getItem(WRAP_KEY) === '1');
  const [full, setFull] = useState(() => localStorage.getItem(FULL_KEY) === '1');
  const [picked, setPicked] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [meta, setMeta] = useState<Meta>({ left: [], lang: '' });
  /** Đi tới đoạn thay đổi trước / sau (do tab Thay đổi gắn vào) */
  const jump = useRef<((step: 1 | -1) => void) | null>(null);

  const showDiff = tab === 'diff' && change;

  // Sang file khác: bỏ dòng đang đánh dấu; file đã xoá thì chỉ xem được thay đổi
  useEffect(() => {
    setPicked(null);
    if (change?.status === 'D') setTab('diff');
  }, [file, change?.status]);

  // Esc đóng popup (bắt trước để không đóng luôn các khung bên dưới); F7 / Shift+F7 qua đoạn thay đổi như VS Code;
  // [ ] sang file thay đổi trước / sau
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (e.key === 'Escape') onClose();
      else if (e.key === 'F7') jump.current?.(e.shiftKey ? -1 : 1);
      else if (!typing && nav && (e.key === '[' || e.key === ']')) nav.go(e.key === ']' ? 1 : -1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose, nav]);

  const toggle = (key: string, value: boolean, set: (v: boolean) => void) => {
    set(value);
    localStorage.setItem(key, value ? '1' : '0');
  };

  const copyPath = () => {
    void navigator.clipboard.writeText(`${root}/${file}`).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  };

  const slash = file.lastIndexOf('/');
  const dir = slash >= 0 ? file.slice(0, slash + 1) : '';
  const name = file.slice(slash + 1);

  return (
    <div className="fvo" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="fvm" role="dialog" aria-label={`Xem file ${file}`}>
        <div className="fvh">
          {nav && (
            <span className="fvnav">
              <button className="fvb" onClick={() => nav.go(-1)} disabled={nav.total < 2} title="File thay đổi trước ( [ )">
                ‹
              </button>
              <span>
                {nav.pos}/{nav.total}
              </span>
              <button className="fvb" onClick={() => nav.go(1)} disabled={nav.total < 2} title="File thay đổi sau ( ] )">
                ›
              </button>
            </span>
          )}
          <span className="fvi" dangerouslySetInnerHTML={{ __html: fileIconSvg(name) }} />
          <span className="fvp" title={change?.oldPath ? `${change.oldPath} → ${file}` : `${root}/${file}`}>
            <span className="fvd">
              <bdi>{dir}</bdi>
            </span>
            <b>{name}</b>
          </span>
          {status && <span className={`fvs g-${groupOf(status)}`}>{STATUS_TITLE[status] ?? status}</span>}
          {change && (
            <span className="fvtabs" role="tablist">
              <button role="tab" aria-selected={tab === 'diff'} className={tab === 'diff' ? 'on' : ''} onClick={() => setTab('diff')}>
                Thay đổi
              </button>
              <button
                role="tab"
                aria-selected={tab === 'content'}
                className={tab === 'content' ? 'on' : ''}
                onClick={() => setTab('content')}
                disabled={change.status === 'D'}
                title={change.status === 'D' ? 'File đã bị xoá' : undefined}
              >
                Nội dung
              </button>
            </span>
          )}
          <span className="fvsp" />
          {showDiff && (
            <>
              <button className="fvb" onClick={() => jump.current?.(-1)} title="Đoạn thay đổi trước (Shift+F7)">
                ↑
              </button>
              <button className="fvb" onClick={() => jump.current?.(1)} title="Đoạn thay đổi sau (F7)">
                ↓
              </button>
              <button
                className={`fvb${full ? ' on' : ''}`}
                onClick={() => toggle(FULL_KEY, !full, setFull)}
                title="Hiện cả file quanh các thay đổi, thay vì chỉ 3 dòng trước/sau"
              >
                Toàn bộ file
              </button>
            </>
          )}
          <button className={`fvb${wrap ? ' on' : ''}`} onClick={() => toggle(WRAP_KEY, !wrap, setWrap)} title="Xuống dòng khi dòng dài">
            Xuống dòng
          </button>
          <button className="fvb" onClick={copyPath} title="Chép đường dẫn đầy đủ">
            {copied ? 'Đã chép' : 'Chép đường dẫn'}
          </button>
          <a className="fvb" href={`vscode://file${root}/${file}${picked ? `:${picked}` : ''}`} title="Mở file trong VS Code">
            Mở bằng VS Code
          </a>
          {viewed && (
            <label className="fvviewed" title="Đánh dấu đã xem. File bị sửa tiếp thì dấu này tự mất.">
              <input type="checkbox" checked={viewed.on} onChange={viewed.toggle} />
              Đã xem
            </label>
          )}
          <button className="fvx" onClick={onClose} title="Đóng (Esc)" aria-label="Đóng">
            ×
          </button>
        </div>

        {showDiff ? (
          <DiffBody
            key={`diff:${file}`}
            root={root}
            change={change}
            version={props.version}
            refreshKey={props.refreshKey}
            wrap={wrap}
            full={full}
            picked={picked}
            onPick={setPicked}
            onMeta={setMeta}
            jump={jump}
          />
        ) : (
          <ContentBody
            key={`content:${file}`}
            root={root}
            file={file}
            version={props.version}
            refreshKey={props.refreshKey}
            wrap={wrap}
            picked={picked}
            onPick={setPicked}
            onMeta={setMeta}
          />
        )}

        <div className="fvf">
          {picked ? <span>Dòng {picked}</span> : null}
          {meta.left.map((t) => (
            <span key={t}>{t}</span>
          ))}
          <span className="fvsp" />
          {meta.note && <span>{meta.note}</span>}
          <span>{meta.lang || '…'}</span>
          <span>Chỉ đọc</span>
        </div>
      </div>
    </div>
  );
}

interface BodyProps {
  root: string;
  version: string;
  refreshKey: number;
  wrap: boolean;
  picked: number | null;
  onPick: (line: number | null) => void;
  onMeta: (meta: Meta) => void;
}

function Message({ children, error }: { children: ReactNode; error?: boolean }) {
  return (
    <div className="fvc">
      <p className={`fvn${error ? ' err' : ''}`}>{children}</p>
    </div>
  );
}

function ContentBody({ root, file, version, refreshKey, wrap, picked, onPick, onMeta }: BodyProps & { file: string }) {
  const [content, setContent] = useState<FileContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tokens, setTokens] = useState<ThemedToken[][] | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let stale = false;
    reviewApi
      .content(root, file)
      .then(async (res) => {
        if (stale) return;
        setContent(res);
        setError(null);
        if (res.kind !== 'text') return onMeta({ left: [], lang: '' });
        const rows = splitLines(res.text).length;
        onMeta({ left: [`${rows.toLocaleString('vi-VN')} dòng`, sizeOf(res.text), 'UTF-8'], lang: '' });
        const t = await tokensOf(file, res);
        if (stale) return;
        setTokens(t?.lines ?? null);
        onMeta({
          left: [`${rows.toLocaleString('vi-VN')} dòng`, sizeOf(res.text), 'UTF-8'],
          lang: t ? await langLabel(t.lang) : 'Văn bản',
          note: t && !t.lines && t.lang !== 'text' ? 'File lớn: không tô màu' : undefined,
        });
      })
      .catch((err) => !stale && setError(errText(err)));
    return () => {
      stale = true;
    };
  }, [root, file, version, refreshKey, onMeta]);

  const lines = useMemo(() => (content?.kind === 'text' ? splitLines(content.text) : null), [content]);

  if (error) return <Message error>{error}</Message>;
  if (!content) return <Message>Đang tải…</Message>;
  if (content.kind === 'note') return <Message>{content.text}</Message>;
  if (!lines || (lines.length === 1 && lines[0] === '')) return <Message>File rỗng.</Message>;

  const shown = showAll ? lines.length : Math.min(lines.length, LINE_LIMIT);
  return (
    <div className="fvc">
      <div className={`fvcode${wrap ? ' wrap' : ''}`} style={{ '--gw': `${String(lines.length).length + 2}ch` } as CSSProperties}>
        {lines.slice(0, shown).map((text, i) => {
          const n = i + 1;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: dòng file, thứ tự cố định
            <div key={i} className={`fvl${picked === n ? ' on' : ''}`}>
              <span className="fvno" onClick={() => onPick(picked === n ? null : n)}>
                {n}
              </span>
              <Code text={text} tokens={tokens?.[i]} />
            </div>
          );
        })}
        {shown < lines.length && (
          <button className="fvmore" onClick={() => setShowAll(true)}>
            Hiện nốt {(lines.length - shown).toLocaleString('vi-VN')} dòng
          </button>
        )}
      </div>
    </div>
  );
}

interface DiffBodyProps extends BodyProps {
  change: ChangedFile;
  full: boolean;
  jump: { current: ((step: 1 | -1) => void) | null };
}

const SIGN = { add: '+', del: '−', same: ' ', hunk: '', note: '' } as const;

function DiffBody({ root, change, version, refreshKey, wrap, full, picked, onPick, onMeta, jump }: DiffBodyProps) {
  const [lines, setLines] = useState<DiffLine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Token theo dòng của bản mới (trên đĩa) và bản cũ (HEAD) */
  const [tok, setTok] = useState<{ ne: ThemedToken[][] | null; ol: ThemedToken[][] | null }>({ ne: null, ol: null });
  const [showAll, setShowAll] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const at = useRef(-1);
  const firstLoad = useRef(true);

  useEffect(() => {
    let stale = false;
    const isNew = change.status === '?' || change.status === 'A';
    Promise.all([
      reviewApi.diff(root, change, full ? FULL_CONTEXT : undefined),
      change.status === 'D' ? null : reviewApi.content(root, change.path).catch(() => null),
      isNew ? null : reviewApi.baseContent(root, change.path, change.oldPath).catch(() => null),
    ])
      .then(async ([res, now, before]) => {
        if (stale) return;
        const parsed = parseDiff(res.diff);
        setLines(parsed);
        setError(null);
        const adds = parsed.filter((l) => l.kind === 'add').length;
        const dels = parsed.filter((l) => l.kind === 'del').length;
        const left = [`+${adds} −${dels}`];
        onMeta({ left, lang: '' });
        const [ne, ol] = await Promise.all([tokensOf(change.path, now), tokensOf(change.oldPath ?? change.path, before)]);
        if (stale) return;
        setTok({ ne: ne?.lines ?? null, ol: ol?.lines ?? null });
        const t = ne ?? ol;
        onMeta({
          left,
          lang: t ? await langLabel(t.lang) : 'Văn bản',
          note: t && !t.lines && t.lang !== 'text' ? 'File lớn: không tô màu' : undefined,
        });
      })
      .catch((err) => !stale && setError(errText(err)));
    return () => {
      stale = true;
    };
    // biome-ignore lint/correctness/useExhaustiveDependencies: danh sách thay đổi tạo object mới mỗi lần làm mới; chỉ đọc lại khi file đổi
  }, [root, change.path, change.oldPath, change.status, version, refreshKey, full, onMeta]);

  // Chỉ số dòng bắt đầu mỗi đoạn thay đổi (để nhảy ↑ ↓ / F7)
  const starts = useMemo(() => {
    const out: number[] = [];
    lines?.forEach((l, i) => {
      const changed = l.kind === 'add' || l.kind === 'del';
      const prev = lines[i - 1];
      if (changed && !(prev && (prev.kind === 'add' || prev.kind === 'del'))) out.push(i);
    });
    return out;
  }, [lines]);

  useEffect(() => {
    const go = (step: 1 | -1) => {
      if (!starts.length || !box.current) return;
      const next = at.current < 0 && step === 1 ? 0 : (at.current + step + starts.length) % starts.length;
      at.current = next;
      if (starts[next] >= LINE_LIMIT) setShowAll(true);
      requestAnimationFrame(() => {
        const row = box.current?.querySelector(`[data-i="${starts[next]}"]`);
        row?.scrollIntoView({ block: 'center' });
        row?.classList.add('flash');
        setTimeout(() => row?.classList.remove('flash'), 700);
      });
    };
    jump.current = go;
    return () => {
      jump.current = null;
    };
  }, [starts, jump]);

  // Xem cả file thì cuộn tới chỗ đổi đầu tiên ngay khi mở
  useEffect(() => {
    if (!lines || !full || !starts.length) return;
    if (!firstLoad.current && at.current >= 0) return;
    firstLoad.current = false;
    at.current = -1;
    jump.current?.(1);
  }, [lines, full, starts, jump]);

  if (error) return <Message error>{error}</Message>;
  if (!lines) return <Message>Đang tải…</Message>;
  if (lines.length === 0) {
    return (
      <Message>
        {change.path.endsWith('/')
          ? 'Thư mục này là một repo git khác, hãy mở terminal ở đó để xem.'
          : change.status === 'R'
            ? `Chỉ đổi tên, từ ${change.oldPath}`
            : 'File rỗng.'}
      </Message>
    );
  }

  const shown = showAll ? lines.length : Math.min(lines.length, LINE_LIMIT);
  const maxNo = lines.reduce((m, l) => Math.max(m, l.oldLine ?? 0, l.newLine ?? 0), 1);
  return (
    <div className="fvc" ref={box}>
      <div className={`fvcode fvdiff${wrap ? ' wrap' : ''}`} style={{ '--gw': `${String(maxNo).length + 1}ch` } as CSSProperties}>
        {lines.slice(0, shown).map((line, i) => {
          // Có cả file thì đầu đoạn "@@" chỉ là dòng thừa
          if (line.kind === 'hunk' && full) return null;
          if (line.kind === 'hunk' || line.kind === 'note') {
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: dòng diff, thứ tự cố định
              <div key={i} className={`fvl fv-${line.kind}`}>
                <span className="fvg">
                  <span className="fvno" />
                  <span className="fvno" />
                  <span className="fvsg" />
                </span>
                <span className="fvt">{line.kind === 'hunk' ? `⋯ ${line.text}` : line.text}</span>
              </div>
            );
          }
          const n = line.newLine ?? null;
          const tokens = line.kind === 'del' ? tok.ol?.[(line.oldLine ?? 0) - 1] : tok.ne?.[(line.newLine ?? 0) - 1];
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: dòng diff, thứ tự cố định
            <div key={i} data-i={i} className={`fvl fv-${line.kind}${n && picked === n ? ' on' : ''}`}>
              <span className="fvg" onClick={() => n && onPick(picked === n ? null : n)}>
                <span className="fvno">{line.oldLine}</span>
                <span className="fvno">{line.newLine}</span>
                <span className="fvsg">{SIGN[line.kind]}</span>
              </span>
              <Code text={line.text} tokens={tokens} />
            </div>
          );
        })}
        {shown < lines.length && (
          <button className="fvmore" onClick={() => setShowAll(true)}>
            Hiện nốt {(lines.length - shown).toLocaleString('vi-VN')} dòng
          </button>
        )}
      </div>
    </div>
  );
}
