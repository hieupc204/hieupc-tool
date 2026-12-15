import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { DeviceWidth } from '../../../../shared/annotations.ts';
import { AnnotateLayer, AnnotatePanel, AnnotatePopover, type DraftArea, type Rect, type SendTarget } from './Annotate.tsx';
import { type Annotation, annotationApi, type EditEntry, formatAddress, parseAddress, parseRemote, previewApi, saveAddress, savedAddress } from './api.ts';
import { type Box, diffLine, type UiDiff } from '../../../../shared/uiDiff.ts';
import { ClaudeWatch, type Watch } from './ClaudeWatch.tsx';
import { PairBar, PairLayer, UiDiffPanel } from './UiCheck.tsx';
import './preview.css';

// Màn Xem trước trực tiếp (AGT-12, mục 11 tài liệu, ảnh 04–07). Khung xem là iframe trỏ qua proxy của Web Tool tới dev server;
// script Web Tool chèn trong trang gửi ra console, request mạng, phần tử được chọn (component + file:dòng).

interface Props {
  /** Thư mục repo (hoặc worktree Agent) đang xem: lọc nhật ký sửa file */
  root: string;
  /** Tên hiện trên thanh trên (repo hoặc mã task Agent) */
  title: string;
  /** Phiên terminal nhận yêu cầu "Nhờ Claude sửa"; null = tab không có phiên */
  sessionId: string | null;
  /** Nơi gửi góp ý khoanh vùng: Phiên chính + Agent đang chạy */
  targets: SendTarget[];
  defaultTarget: string;
  onClose: () => void;
}

type SizeId = 'phone' | 'tablet' | 'desktop';
const SIZES: Record<SizeId, { label: string; w: number; h: number }> = {
  phone: { label: 'Điện thoại', w: 390, h: 844 },
  tablet: { label: 'Tablet', w: 820, h: 1180 },
  desktop: { label: 'Desktop', w: 1280, h: 800 },
};

interface Picked {
  tag: string;
  label: string;
  selector: string;
  component: string;
  file: string | null;
  line: number | null;
}
interface ConsoleEntry {
  level: 'warn' | 'error';
  text: string;
  loc: string | null;
  at: number;
}
interface NetEntry {
  method: string;
  url: string;
  status: number;
  ms: number;
  at: number;
}
type FromPage =
  | { type: 'hello'; url: string }
  | { type: 'console'; level: 'warn' | 'error'; text: string; loc: string | null; at: number }
  | ({ type: 'net' } & NetEntry)
  | { type: 'picked'; info: Picked }
  | { type: 'pick-cancel' }
  | { type: 'reply'; id: number; data: unknown }
  | { type: 'scroll'; x: number; y: number };

const AUTO_KEY = 'web-tool.preview.autoReload';
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const clock = (t: number) => new Date(t).toLocaleTimeString('vi-VN', { hour12: false });
const base = (p: string) => p.split('/').pop() ?? p;

interface FrameHandle {
  post: (msg: object) => void;
  /** Hỏi script trong trang, chờ câu trả lời (tìm component trong vùng, chụp ảnh vùng) */
  call: <T>(type: string, payload: object, timeoutMs?: number) => Promise<T>;
}
/** Đường dẫn trang (bỏ query, hash): khoá lưu góp ý */
const routeOf = (p: string) => p.split(/[?#]/)[0] || '/';
const sizeOfWidth = (w: number) => (Object.keys(SIZES) as SizeId[]).find((k) => SIZES[k].w === w) ?? 'desktop';

/**
 * Một khung xem: mở proxy cho cổng dev server (hoặc cho link bản thiết kế ngoài máy), thu nhỏ trang cho vừa chỗ,
 * chuyển tin nhắn của trang lên trên
 */
function Frame(props: {
  address: { port: number; path: string } | null;
  /** Link bản thiết kế ngoài máy: mở qua proxy riêng (server tải trang, chèn script) thay cho dev server */
  remote?: string;
  size: SizeId;
  root: string;
  reloadSeq: number;
  caption?: string;
  onMessage: (msg: FromPage) => void;
  onLoaded?: (ms: number) => void;
  register: (h: FrameHandle | null) => void;
  /** Lớp đè lên khung xem (khoanh vùng góp ý), nhận tỉ lệ thu nhỏ */
  overlay?: (scale: number) => ReactNode;
}) {
  const { address, remote, size, root, reloadSeq } = props;
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [proxyPort, setProxyPort] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const startedAt = useRef(0);
  const waiting = useRef(new Map<number, (data: never) => void>());
  const cb = useRef(props);
  cb.current = props;
  const dim = SIZES[size];

  useEffect(() => {
    let alive = true;
    setError(null);
    setProxyPort(null);
    const port = address?.port;
    const open = remote
      ? previewApi.designProxy(remote).then((r) => ({ ...r, live: true }))
      : port
        ? previewApi.proxy(port)
        : null;
    open
      ?.then((r) => {
        if (!alive) return;
        setProxyPort(r.proxyPort);
        if (!r.live) setError(`Chưa thấy dev server ở cổng ${port}. Chạy dev server (vd. npm run dev) rồi bấm tải lại.`);
      })
      .catch((err: unknown) => alive && setError(message(err)));
    return () => {
      alive = false;
    };
  }, [address?.port, remote]);
  // Link thiết kế: giữ phần # (màn cần xem) khi mở qua proxy
  const src = remote ? `/${remote.includes('#') ? remote.slice(remote.indexOf('#')) : ''}` : (address?.path ?? '/');

  // Thu nhỏ khung cho vừa vùng hiển thị
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const fit = () => setScale(Math.min(1, (stage.clientWidth - 32) / dim.w, (stage.clientHeight - 48) / dim.h));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [dim.w, dim.h]);

  useEffect(() => {
    startedAt.current = performance.now();
  }, [reloadSeq, proxyPort]);

  useEffect(() => {
    const origin = proxyPort ? `http://localhost:${proxyPort}` : null;
    const onMsg = (e: MessageEvent) => {
      if (!origin || e.origin !== origin || e.source !== frameRef.current?.contentWindow) return;
      const data = e.data as FromPage & { source?: string };
      if (data?.source !== 'webtool-preview') return;
      if (data.type === 'hello') frameRef.current?.contentWindow?.postMessage({ source: 'webtool', type: 'init', root }, origin);
      if (data.type === 'reply') {
        waiting.current.get(data.id)?.(data.data as never);
        waiting.current.delete(data.id);
        return;
      }
      cb.current.onMessage(data);
    };
    window.addEventListener('message', onMsg);
    const call = <T,>(type: string, payload: object, timeoutMs = 4000) =>
      new Promise<T>((resolve, reject) => {
        if (!origin) return reject(new Error('Khung chưa mở'));
        const id = Math.floor(Math.random() * 1e9);
        waiting.current.set(id, resolve as (data: never) => void);
        frameRef.current?.contentWindow?.postMessage({ source: 'webtool', ...payload, type, id }, origin);
        setTimeout(() => {
          if (waiting.current.delete(id)) reject(new Error('Trang không trả lời (chưa tải xong, hoặc không chèn được script)'));
        }, timeoutMs);
      });
    const handle: FrameHandle = {
      post: (msg) => origin && frameRef.current?.contentWindow?.postMessage({ source: 'webtool', ...msg }, origin),
      call,
    };
    cb.current.register(handle);
    return () => {
      window.removeEventListener('message', onMsg);
      cb.current.register(null);
    };
  }, [proxyPort, root]);

  return (
    <div className="pv-stage" ref={stageRef}>
      <div className="pv-cap">
        {props.caption && <b>{props.caption} · </b>}
        {dim.label} · {dim.w}×{dim.h} · {Math.round(scale * 100)}%
      </div>
      {error && <p className="pv-err">{error}</p>}
      <div className="pv-device" style={{ width: dim.w * scale, height: dim.h * scale }}>
        {proxyPort && (
          <iframe
            key={reloadSeq}
            ref={frameRef}
            title="Xem trước"
            src={`http://localhost:${proxyPort}${src}`}
            style={{ width: dim.w, height: dim.h, transform: `scale(${scale})` }}
            onLoad={() => cb.current.onLoaded?.(performance.now() - startedAt.current)}
          />
        )}
        {proxyPort && props.overlay?.(scale)}
      </div>
    </div>
  );
}

export function PreviewView({ root, title, sessionId, targets, defaultTarget, onClose }: Props) {
  const saved = savedAddress(root);
  const [text, setText] = useState(saved.url ?? '');
  const [address, setAddress] = useState(() => parseAddress(saved.url ?? ''));
  const [beforeText, setBeforeText] = useState(saved.before ?? saved.url ?? '');
  const [before, setBefore] = useState(() => parseAddress(saved.before ?? saved.url ?? ''));
  /** Bản Trước là link ngoài máy (thiết kế, staging): mở thẳng, không qua proxy */
  const [beforeRemote, setBeforeRemote] = useState(() => parseRemote(saved.before ?? ''));
  const [size, setSize] = useState<SizeId>('desktop');
  const [compare, setCompare] = useState(false);
  const [diffNote, setDiffNote] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [ask, setAsk] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [consoleLog, setConsoleLog] = useState<ConsoleEntry[]>([]);
  const [netLog, setNetLog] = useState<NetEntry[]>([]);
  const [edits, setEdits] = useState<(EditEntry & { reloadMs?: number })[]>([]);
  const [auto, setAuto] = useState(() => {
    try {
      return localStorage.getItem(AUTO_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [reloadSeq, setReloadSeq] = useState(0);
  // Kiểm tra UI: chỗ khác người dùng tự khoanh (một vùng trên bản Trước + chỗ tương ứng trên bản Sau)
  const [userDiffs, setUserDiffs] = useState<Omit<UiDiff, 'n'>[]>([]);
  const [activeDiff, setActiveDiff] = useState<number | null>(null);
  const [pairOn, setPairOn] = useState(false);
  const [pairA, setPairA] = useState<Box | null>(null);
  const [pairB, setPairB] = useState<Box | null>(null);
  const [beforeScroll, setBeforeScroll] = useState({ x: 0, y: 0 });
  /** Tăng khi một khung vừa tải xong script: vẽ lại khung chỗ khác */
  const [markSeq, setMarkSeq] = useState(0);
  // Đổi cỡ màn / địa chỉ thì toạ độ cũ không còn đúng
  useEffect(() => {
    setUserDiffs([]);
    setActiveDiff(null);
    setPairOn(false);
  }, [size, address, before, beforeRemote]);
  const [detecting, setDetecting] = useState(!saved.url);
  // Khoanh vùng góp ý (AGT-13)
  const [annOn, setAnnOn] = useState(false);
  const [anns, setAnns] = useState<Annotation[]>([]);
  const [draft, setDraft] = useState<DraftArea | null>(null);
  const [editing, setEditing] = useState<Annotation | null>(null);
  const [annBusy, setAnnBusy] = useState(false);
  const [annErr, setAnnErr] = useState<string | null>(null);
  const [sendErr, setSendErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [target, setTarget] = useState(defaultTarget);
  const [route, setRoute] = useState(() => routeOf(parseAddress(saved.url ?? '')?.path ?? '/'));
  const [scroll, setScroll] = useState({ x: 0, y: 0 });
  const [highlight, setHighlight] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const after = useRef<FrameHandle | null>(null);
  const beforeFrame = useRef<FrameHandle | null>(null);
  const lastEdit = useRef(0);
  const pendingReload = useRef<number | null>(null);
  const autoRef = useRef(auto);
  autoRef.current = auto;

  // Chưa nhập địa chỉ: dò dev server đang chạy
  useEffect(() => {
    if (saved.url) return;
    previewApi
      .detect()
      .then(({ ports }) => {
        if (!ports.length) return;
        const a = { port: ports[0], path: '/' };
        setText(formatAddress(a));
        setAddress(a);
        setBeforeText(formatAddress(a));
        setBefore(a);
      })
      .catch(() => {})
      .finally(() => setDetecting(false));
  }, []);

  const reload = useCallback(() => {
    setReloadSeq((n) => n + 1);
    setConsoleLog([]);
    setNetLog([]);
    setDiffNote(null);
    setActiveDiff(null);
    setPicking(false);
    setScroll({ x: 0, y: 0 });
  }, []);

  // Góp ý của trang đang xem; còn góp ý Claude đang sửa thì hỏi lại đều đặn để đổi sang Đã sửa
  const pendingAnn = anns.some((a) => a.st === 's');
  useEffect(() => {
    let alive = true;
    const load = () =>
      annotationApi
        .list(root, route)
        .then((r) => alive && setAnns(r.items))
        .catch(() => {});
    void load();
    const t = pendingAnn ? setInterval(() => void load(), 2000) : null;
    return () => {
      alive = false;
      if (t) clearInterval(t);
    };
  }, [root, route, pendingAnn]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // Đổi thiết bị: khung đang vẽ dở thuộc thiết bị cũ, bỏ
  useEffect(() => {
    setDraft(null);
    setEditing(null);
    setAnnErr(null);
  }, [size]);

  // Nhật ký Claude vừa sửa; bật tự tải lại thì tải lại khung sau mỗi lần sửa
  useEffect(() => {
    let alive = true;
    /** Lần đọc đầu chỉ lấy lịch sử; từ lần sau mới là sửa mới */
    let primed = false;
    let busy = false;
    const poll = async () => {
      // Lượt trước chưa xong: bỏ lượt này, tránh hai lượt cùng mốc `since` ghi trùng
      if (busy) return;
      busy = true;
      try {
        const { edits: fresh } = await previewApi.edits(root, lastEdit.current);
        const first = !primed;
        primed = true;
        if (!alive || !fresh.length) return;
        lastEdit.current = fresh[fresh.length - 1].id;
        setEdits((prev) => {
          const known = new Set(prev.map((e) => e.id));
          return [...[...fresh].reverse().filter((e) => !known.has(e.id)), ...prev].slice(0, 30);
        });
        if (!first && autoRef.current) {
          pendingReload.current = fresh[fresh.length - 1].id;
          reload();
        }
      } catch {
        // Lỗi đọc nhật ký: thử lại ở lượt sau
      } finally {
        busy = false;
      }
    };
    void poll();
    const t = setInterval(() => void poll(), 1500);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [root, reload]);
  const onLoaded = (ms: number) => {
    const id = pendingReload.current;
    if (id === null) return;
    pendingReload.current = null;
    setEdits((prev) => prev.map((e) => (e.id === id ? { ...e, reloadMs: ms } : e)));
  };

  const onMessage = useCallback((msg: FromPage) => {
    if (msg.type === 'hello') {
      setRoute(routeOf(msg.url));
      setMarkSeq((n) => n + 1);
    }
    else if (msg.type === 'scroll') setScroll({ x: msg.x, y: msg.y });
    else if (msg.type === 'console') setConsoleLog((prev) => [...prev, { level: msg.level, text: msg.text, loc: msg.loc, at: msg.at }].slice(-100));
    else if (msg.type === 'net') setNetLog((prev) => [...prev, { method: msg.method, url: msg.url, status: msg.status, ms: msg.ms, at: msg.at }].slice(-100));
    else if (msg.type === 'picked') {
      setPicking(false);
      setPicked(msg.info);
      setAsk('');
    } else if (msg.type === 'pick-cancel') setPicking(false);
  }, []);

  useEffect(() => {
    after.current?.post({ type: 'pick', on: picking });
  }, [picking]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Overlay con đóng trước overlay cha: ô góp ý → chế độ khoanh vùng → phần tử đã chọn → cả màn
      if (pairOn) cancelPair();
      else if (draft || editing) closePopover();
      else if (annOn) setAnnOn(false);
      else if (picked) setPicked(null);
      else if (picking) setPicking(false);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Khoanh vùng và chọn phần tử loại trừ nhau
  const toggleAnn = () => {
    setAnnOn((v) => !v);
    setPicking(false);
    setPairOn(false);
    closePopover();
  };
  function cancelPair() {
    setPairOn(false);
    setPairA(null);
    setPairB(null);
  }
  const togglePair = () => {
    if (pairOn) return cancelPair();
    setPairOn(true);
    setPairA(null);
    setPairB(null);
    setAnnOn(false);
    closePopover();
  };
  const savePair = (note: string) => {
    setUserDiffs((prev) => [...prev, { text: note, ...(pairA ? { a: pairA } : {}), ...(pairB ? { b: pairB } : {}) }]);
    cancelPair();
  };
  const togglePick = () => {
    setPicking((v) => !v);
    setAnnOn(false);
    closePopover();
  };
  function closePopover() {
    setDraft(null);
    setEditing(null);
    setAnnErr(null);
  }

  const onDraw = (r: Rect) => {
    const w = SIZES[size].w as DeviceWidth;
    setEditing(null);
    setAnnErr(null);
    setDraft({ ...r, w, els: null });
    after.current
      ?.call<string[] | { els?: string[]; dom?: string[] }>('region', { x: r.x, y: r.y, w: r.wd, h: r.ht })
      .then((res) => {
        // Script bản cũ trả mảng component; bản mới trả thêm phần tử HTML
        const els = Array.isArray(res) ? res : Array.isArray(res?.els) ? res.els : [];
        const dom = !Array.isArray(res) && Array.isArray(res?.dom) ? res.dom : [];
        setDraft((d) => (d && d.x === r.x && d.y === r.y ? { ...d, els, dom } : d));
      })
      .catch(() => setDraft((d) => (d && d.x === r.x && d.y === r.y ? { ...d, els: [] } : d)));
  };

  const saveAnn = async (text: string, tags: string[]) => {
    setAnnBusy(true);
    setAnnErr(null);
    try {
      if (draft) {
        // Chụp vùng lúc lưu: trang đang đúng trạng thái người dùng vừa nhìn
        const shot = await after.current?.call<string | null>('shot', { x: draft.x, y: draft.y, w: draft.wd, h: draft.ht }, 15000).catch(() => null);
        const r = await annotationApi.save(root, route, { ...draft, els: draft.els ?? [], text, tags }, shot ?? null);
        setAnns(r.items);
        setDraft(null);
      } else if (editing) {
        const r = await annotationApi.save(root, route, { ...editing, text, tags }, null);
        setAnns(r.items);
        setEditing(null);
      }
    } catch (err) {
      setAnnErr(message(err));
    } finally {
      setAnnBusy(false);
    }
  };

  const deleteAnn = async (a: Annotation) => {
    setSendErr(null);
    try {
      const r = await annotationApi.remove(root, route, a.id);
      setAnns(r.items);
      if (editing?.id === a.id) setEditing(null);
    } catch (err) {
      setSendErr(message(err));
    }
  };

  const sendAnns = async () => {
    const t = targets.find((x) => x.key === target) ?? targets[0];
    if (!t?.session) {
      setSendErr('Chưa có phiên Claude để gửi (mở một tab terminal ở repo này)');
      return;
    }
    setSending(true);
    setSendErr(null);
    try {
      const dim = SIZES[size];
      const r = await annotationApi.send(root, route, t.session, t.label, { w: dim.w, h: dim.h });
      setAnns(r.items);
      setAnnOn(false);
      closePopover();
      setToast(r.started ? `Đã mở Claude trong ${t.label} và gửi ${r.sent} góp ý` : `Đã gửi ${r.sent} góp ý cho ${t.label}`);
      setWatch({ session: t.session, label: t.label, since: Date.now() });
    } catch (err) {
      setSendErr(message(err));
    } finally {
      setSending(false);
    }
  };

  /** Đã sửa mà chưa ổn: ghi thêm, chụp lại vùng (nếu đang xem đúng thiết bị) để Claude thấy hiện trạng */
  const followUp = async (a: Annotation, text: string): Promise<boolean> => {
    setSendErr(null);
    try {
      const shot =
        a.w === SIZES[size].w
          ? await after.current?.call<string | null>('shot', { x: a.x, y: a.y, w: a.wd, h: a.ht }, 15000).catch(() => null)
          : null;
      const r = await annotationApi.followUp(root, route, a.id, text, shot ?? null);
      setAnns(r.items);
      return true;
    } catch (err) {
      setSendErr(message(err));
      return false;
    }
  };

  const goToAnn = (a: Annotation) => {
    if (a.w !== SIZES[size].w) setSize(sizeOfWidth(a.w));
    after.current?.post({ type: 'scrollTo', y: a.y - 40 });
    setHighlight(null);
    requestAnimationFrame(() => setHighlight(a.id));
  };
  useEffect(() => {
    if (highlight === null) return;
    const t = setTimeout(() => setHighlight(null), 1900);
    return () => clearTimeout(t);
  }, [highlight]);

  /** Góp ý liên quan tới lần sửa file: đã gửi trước lúc sửa và có component nằm ở file đó */
  const annsOfEdit = (e: EditEntry) =>
    anns.filter((a) => a.st !== 'd' && a.sentAt && a.sentAt <= e.at && a.els.some((el) => el.includes(base(e.file)))).map((a) => `#${a.n}`);
  const deviceW = SIZES[size].w;
  const shownAnns = anns.filter((a) => a.w === deviceW);
  const draftsCount = anns.filter((a) => a.st === 'd').length;

  const [beforeErr, setBeforeErr] = useState<string | null>(null);
  const applyAddress = (value: string, which: 'url' | 'before') => {
    const raw = value.trim();
    // Bản Trước nhận cả link web ngoài máy (bản thiết kế, staging) để so bằng mắt
    const remote = parseRemote(raw);
    if (remote && which === 'url' && !address) {
      setNote('Ô này là dev server trên máy (localhost:<cổng>). Mở bản đang làm trước, rồi dán link thiết kế vào ô Trước của Kiểm tra UI.');
      return;
    }
    if (remote) {
      // Dán link thiết kế vào ô chính: giữ bản đang làm, đưa link sang ô Trước để so
      if (which === 'url') {
        setText(formatAddress(address!));
        setCompare(true);
        setNote(null);
      }
      setBeforeErr(null);
      setBeforeRemote(remote);
      setBeforeText(remote);
      saveAddress(root, { before: remote });
      setDiffNote(null);
      return;
    }
    // Chỉ đường dẫn (/trang): dùng cùng cổng với bản đang xem
    const a = raw.startsWith('/') && address ? { port: address.port, path: raw } : parseAddress(raw);
    if (!a) {
      const msg = /^https?:\/\//i.test(raw)
        ? 'Ô này chỉ mở dev server trên máy (localhost:<cổng>). Link thiết kế / staging thì dán vào ô Trước khi bật Kiểm tra UI.'
        : 'Nhập địa chỉ dev server trên máy này, vd. localhost:5173/trang, hoặc chỉ đường dẫn /trang.';
      if (which === 'before') setBeforeErr(msg);
      else setNote(msg);
      return;
    }
    if (which === 'before') setBeforeErr(null);
    setNote(null);
    saveAddress(root, { [which]: formatAddress(a) });
    if (which === 'before') setBeforeRemote(null);
    if (which === 'url') {
      setText(formatAddress(a));
      setAddress(a);
    } else {
      setBeforeText(formatAddress(a));
      setBefore(a);
    }
    reload();
  };

  const allDiffs: UiDiff[] = userDiffs.map((d, i) => ({ ...d, n: i + 1 }));
  const diffKey = JSON.stringify(allDiffs.map((d) => [d.n, d.a, d.b]));
  // Vẽ khung đánh số lên hai khung (chỗ ở bản Trước lên khung Trước, chỗ ở bản đang làm lên khung Sau); khung tải lại thì vẽ lại
  useEffect(() => {
    if (!compare) return;
    const list = (side: 'a' | 'b') => allDiffs.filter((d) => d[side]).map((d) => ({ ...d[side], n: d.n, kind: 'user', on: d.n === activeDiff }));
    beforeFrame.current?.post({ type: 'marks', list: list('a') });
    after.current?.post({ type: 'marks', list: list('b') });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diffKey, activeDiff, markSeq, compare]);
  /** Bấm một chỗ khác: làm nổi khung đó, cuộn hai khung tới chỗ tương ứng */
  const pickDiff = (d: UiDiff) => {
    setActiveDiff(d.n);
    if (d.a) beforeFrame.current?.post({ type: 'scrollTo', y: d.a.y - 120 });
    if (d.b) after.current?.post({ type: 'scrollTo', y: d.b.y - 120 });
  };

  const [designBusy, setDesignBusy] = useState(false);
  /** Phiên vừa nhận góp ý / Kiểm tra UI: cột phải hiện các bước Claude đang làm */
  const [watch, setWatch] = useState<Watch | null>(null);
  /** Địa chỉ bản Trước để Claude mở: link ngoài (thiết kế / staging) hoặc dev server nhánh gốc */
  const beforeUrl = beforeRemote ?? (before ? `http://${formatAddress(before)}` : null);
  /**
   * Kiểm tra UI → Nhờ Claude sửa: chụp trang đang làm, gửi kèm bản Trước, các chỗ khác đã khoanh và góp ý nháp.
   * Chưa khoanh chỗ nào thì Claude tự so cả trang.
   */
  const askCompare = async () => {
    const t = targets.find((x) => x.key === target) ?? targets[0];
    if (!beforeUrl || !address) return;
    if (!t?.session) {
      setDiffNote('Chưa có phiên Claude để gửi (mở một tab terminal ở repo này)');
      return;
    }
    setDesignBusy(true);
    setSending(true);
    setDiffNote(null);
    setSendErr(null);
    try {
      const dim = SIZES[size];
      const shot = await after.current?.call<string | null>('shot', { x: scroll.x, y: scroll.y, w: dim.w, h: dim.h }, 20000).catch(() => null);
      const r = await annotationApi.compare({
        root,
        session: t.session,
        target: t.label,
        before: beforeUrl,
        page: formatAddress(address),
        route,
        viewport: { w: dim.w, h: dim.h },
        shot: shot ?? null,
        diffs: allDiffs.map(diffLine),
      });
      setAnns(r.items);
      setAnnOn(false);
      closePopover();
      const n = allDiffs.length;
      const what = [n ? `${n} chỗ khác` : '', r.sent ? `${r.sent} góp ý khoanh vùng` : ''].filter(Boolean).join(' và ') || 'so cả trang với bản Trước';
      setToast(r.started ? `Đã mở Claude trong ${t.label}, nhờ sửa ${what}` : `Đã gửi ${t.label} sửa ${what}`);
      setWatch({ session: t.session, label: t.label, since: Date.now() });
    } catch (err) {
      setDiffNote(message(err));
    } finally {
      setDesignBusy(false);
      setSending(false);
    }
  };

  const send = async (textToSend: string, done: string) => {
    if (!sessionId) return;
    setNote(null);
    try {
      await previewApi.ask(sessionId, textToSend);
      setNote(done);
      return true;
    } catch (err) {
      setNote(message(err));
      return false;
    }
  };
  const page = address ? formatAddress(address) : '';
  const where = (p: Picked) => (p.file ? `${p.file}${p.line ? `:${p.line}` : ''}` : null);
  const sendPicked = async () => {
    if (!picked || !ask.trim()) return;
    const loc = where(picked);
    const ok = await send(
      `Ở trang ${page} (xem trước), phần tử <${picked.tag}>${picked.label ? ` "${picked.label}"` : ''}${picked.component ? ` của component ${picked.component}` : ''}${loc ? ` (${loc})` : ''}, selector \`${picked.selector}\`: ${ask.trim()}`,
      'Đã gửi cho Claude.',
    );
    if (ok) setPicked(null);
  };

  const warns = consoleLog.filter((c) => c.level === 'warn').length;
  const errors = consoleLog.length - warns;
  const failed = (n: NetEntry) => n.status === 0 || n.status >= 400;

  return (
    <div className="pv-o" role="dialog" aria-label="Xem trước" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pv">
        <header className="pv-h">
          <b className="pv-title">
            <span className="pv-ico">▭</span> Xem trước <small>{title}</small>
          </b>
          <form
            className="pv-url"
            onSubmit={(e) => {
              e.preventDefault();
              applyAddress(text, 'url');
            }}
          >
            <i className={address ? 'is-on' : ''} />
            <input
              value={text}
              placeholder={detecting ? 'Đang dò dev server…' : 'localhost:5173/trang'}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => {
                if (text.trim() && text.trim() !== (address ? formatAddress(address) : '')) applyAddress(text, 'url');
              }}
              aria-label="Địa chỉ dev server"
            />
          </form>
          <button className="pv-ib" title="Tải lại" aria-label="Tải lại" disabled={!address} onClick={reload}>
            ⟳
          </button>
          <div className="pv-seg" role="group" aria-label="Kích thước">
            {(Object.keys(SIZES) as SizeId[]).map((s) => (
              <button key={s} className={size === s ? 'on' : ''} onClick={() => setSize(s)}>
                {SIZES[s].label}
              </button>
            ))}
          </div>
          <button className={`pv-btn${compare ? ' on' : ''}`} disabled={!address} onClick={() => setCompare((v) => !v)}>
            Kiểm tra UI
          </button>
          <button
            className={`pv-btn${picking ? ' on' : ''}`}
            disabled={!address || compare}
            title={compare ? 'Tắt Kiểm tra UI để chọn phần tử' : 'Bấm một phần tử trong trang để nhờ Claude sửa'}
            onClick={togglePick}
          >
            ⌖ Chọn phần tử nhờ sửa
          </button>
          <button
            className={`pv-btn an-btn${annOn ? ' on' : ''}`}
            disabled={!address}
            title="Kéo chuột khoanh vùng trên trang, ghi góp ý, gửi cả loạt cho Claude"
            onClick={toggleAnn}
          >
            <span className="an-ico" aria-hidden />
            Khoanh vùng góp ý
            {draftsCount > 0 && <em>{draftsCount}</em>}
          </button>
          <button className="pv-x" aria-label="Đóng" onClick={onClose}>
            ✕
          </button>
        </header>

        <div className="pv-body">
          <section className={`pv-main${compare ? ' is-compare' : ''}`}>
            {!address && !detecting && (
              <div className="pv-empty">
                <p>Chưa thấy dev server nào đang chạy.</p>
                <p>
                  Chạy dev server của repo (vd. <code>npm run dev</code>) trong một tab terminal, rồi nhập địa chỉ ở ô trên (vd. <code>localhost:5173</code>).
                </p>
              </div>
            )}
            {address && compare && (
              <div className="pv-pane">
                <form
                  className="pv-url is-small"
                  onSubmit={(e) => {
                    e.preventDefault();
                    applyAddress(beforeText, 'before');
                  }}
                >
                  <span>Trước</span>
                  <input
                    value={beforeText}
                    placeholder="localhost:5173/trang, /trang hoặc link bản thiết kế https://…"
                    onChange={(e) => setBeforeText(e.target.value)}
                    onBlur={() => {
                      const cur = beforeRemote ?? (before ? formatAddress(before) : '');
                      if (beforeText.trim() && beforeText.trim() !== cur) applyAddress(beforeText, 'before');
                    }}
                    aria-label="Địa chỉ bản trước (nhánh gốc)"
                  />
                </form>
                {beforeErr && <p className="pv-err">{beforeErr}</p>}
                {beforeRemote || before ? (
                  <Frame
                    address={beforeRemote ? null : before}
                    remote={beforeRemote ?? undefined}
                    size={size}
                    root={root}
                    reloadSeq={reloadSeq}
                    caption={beforeRemote ? 'Trước (bản thiết kế)' : 'Trước'}
                    onMessage={(m) => {
                      if (m.type === 'scroll') setBeforeScroll({ x: m.x, y: m.y });
                      else if (m.type === 'hello') setMarkSeq((n) => n + 1);
                    }}
                    register={(h) => (beforeFrame.current = h)}
                    overlay={(scale) => <PairLayer on={pairOn} scale={scale} scroll={beforeScroll} box={pairA} onBox={setPairA} />}
                  />
                ) : (
                  <p className="pv-err">Nhập địa chỉ dev server của nhánh gốc.</p>
                )}
              </div>
            )}
            {address && (
              <div className="pv-pane">
                {compare && (
                  <div className="pv-url is-small is-ro">
                    <span title={formatAddress(address)}>Sau</span>
                    <button
                      className={`pv-btn an-btn${pairOn ? ' on' : ''}`}
                      disabled={!beforeUrl}
                      title="Tự khoanh một vùng trên bản Trước và chỗ tương ứng trên bản Sau, ghi chú khác gì"
                      onClick={togglePair}
                    >
                      <span className="an-ico" aria-hidden />
                      Khoanh chỗ khác
                      {userDiffs.length > 0 && <em>{userDiffs.length}</em>}
                    </button>
                    <button
                      className="pv-btn is-pri uc-ask"
                      disabled={designBusy || !beforeUrl}
                      title={
                        allDiffs.length
                          ? `Gửi ${allDiffs.length} chỗ khác${draftsCount ? ` và ${draftsCount} góp ý khoanh vùng` : ''} kèm bản Trước cho Claude xem và sửa`
                          : 'Chưa khoanh chỗ nào: Claude tự so cả trang với bản Trước rồi sửa'
                      }
                      onClick={() => void askCompare()}
                    >
                      {designBusy ? 'Đang gửi…' : allDiffs.length ? `Nhờ Claude sửa ${allDiffs.length} chỗ` : 'Nhờ Claude sửa'}
                    </button>
                  </div>
                )}
                {compare && diffNote && <p className="pv-err">{diffNote}</p>}
                <Frame
                  address={address}
                  size={size}
                  root={root}
                  reloadSeq={reloadSeq}
                  caption={compare ? 'Sau' : undefined}
                  onMessage={onMessage}
                  onLoaded={onLoaded}
                  register={(h) => (after.current = h)}
                  overlay={(scale) => (
                    <>
                    <PairLayer on={pairOn} scale={scale} scroll={scroll} box={pairB} onBox={setPairB} />
                    <AnnotateLayer
                      on={annOn}
                      items={shownAnns}
                      draft={draft}
                      draftN={anns.length + 1}
                      scale={scale}
                      scroll={scroll}
                      size={SIZES[size]}
                      highlight={highlight}
                      onDraw={onDraw}
                      onOpen={(a) => {
                        setDraft(null);
                        setAnnErr(null);
                        setEditing(a);
                      }}
                      popover={
                        draft || editing
                          ? {
                              rect: (draft ?? editing)!,
                              node: (anchor) => (
                                <AnnotatePopover
                                  key={draft ? `new-${draft.x}-${draft.y}` : `ann-${editing!.id}`}
                                  anchor={anchor}
                                  n={draft ? anns.length + 1 : editing!.n}
                                  isNew={!!draft}
                                  area={draft ?? editing!}
                                  els={draft ? draft.els : editing!.els}
                                  dom={draft ? (draft.dom ?? []) : (editing!.dom ?? [])}
                                  text={editing?.text ?? ''}
                                  tags={editing?.tags ?? []}
                                  busy={annBusy}
                                  error={annErr}
                                  onSave={(t, tg) => void saveAnn(t, tg)}
                                  onCancel={closePopover}
                                  onDelete={editing ? () => void deleteAnn(editing) : undefined}
                                />
                              ),
                            }
                          : null
                      }
                    />
                    </>
                  )}
                />
              </div>
            )}
            {pairOn && <PairBar a={pairA} b={pairB} onSave={savePair} onCancel={cancelPair} />}
            {annOn && (
              <div className="an-hint">
                Kéo chuột để khoanh vùng cần sửa · bấm khung có sẵn để sửa góp ý · <kbd>Esc</kbd> để thoát
              </div>
            )}
            {toast && !annOn && <div className="an-toast">{toast}</div>}
            {compare && <p className="pv-hint">“Trước” là bản thiết kế (link https) hoặc dev server nhánh gốc chạy ở cổng khác, “Sau” là bản đang làm. Bấm Khoanh chỗ khác để khoanh một vùng trên bản Trước và chỗ tương ứng trên bản Sau, rồi bấm Nhờ Claude sửa (trên thanh Sau hoặc dưới danh sách ở cột phải).</p>}
          </section>

          <aside className="pv-side">
            {watch && <ClaudeWatch watch={watch} onClose={() => setWatch(null)} />}
            {compare && (
              <UiDiffPanel
                items={allDiffs}
                active={activeDiff}
                onPick={pickDiff}
                onRemove={(d) => {
                  setUserDiffs((prev) => prev.filter((_, i) => i !== d.n - 1));
                  setActiveDiff(null);
                }}
                busy={designBusy}
                onSend={() => void askCompare()}
                onClear={() => {
                  setUserDiffs([]);
                  setActiveDiff(null);
                  setDiffNote(null);
                }}
              />
            )}
            <AnnotatePanel
              items={anns}
              targets={targets}
              target={target}
              sending={sending}
              error={sendErr}
              onTarget={setTarget}
              onSend={() => void (compare && beforeUrl ? askCompare() : sendAnns())}
              onGo={goToAnn}
              onDelete={(a) => void deleteAnn(a)}
              onFollowUp={followUp}
              onClearFixed={() => {
                setSendErr(null);
                annotationApi
                  .clearFixed(root, route)
                  .then((r) => setAnns(r.items))
                  .catch((err: unknown) => setSendErr(message(err)));
              }}
              onReset={(a) => {
                setSendErr(null);
                annotationApi
                  .reset(root, route, a.id)
                  .then((r) => setAnns(r.items))
                  .catch((err: unknown) => setSendErr(message(err)));
              }}
            />
            <label className="pv-auto">
              <span>
                <b>Tự tải lại khi Claude sửa file</b>
                <small>{address ? `Đang nghe cổng ${address.port}` : 'Chưa có dev server'}</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={auto}
                onChange={(e) => {
                  setAuto(e.target.checked);
                  try {
                    localStorage.setItem(AUTO_KEY, e.target.checked ? '1' : '0');
                  } catch {
                    // Không lưu được: chỉ áp cho lần này
                  }
                }}
              />
            </label>

            <div className="pv-sec">
              <div className="pv-sec-h">
                <span>Claude vừa sửa</span>
                <small>{edits.length}</small>
              </div>
              {edits.length === 0 && <p className="pv-hint">Chưa có file nào được sửa trong repo này.</p>}
              {edits.slice(0, 8).map((e) => (
                <div key={e.id} className="pv-edit">
                  <code>{clock(e.at)}</code>
                  <span>
                    <b>
                      {e.tool} <span className="pv-mono">{base(e.file)}</span>
                    </b>
                    {(e.reloadMs !== undefined || annsOfEdit(e).length > 0) && (
                      <small>
                        {[e.reloadMs !== undefined ? `Tải lại ${(e.reloadMs / 1000).toFixed(1)}s` : '', annsOfEdit(e).length ? `góp ý ${annsOfEdit(e).join(', ')}` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    )}
                  </span>
                </div>
              ))}
            </div>

            <div className="pv-sec">
              <div className="pv-sec-h">
                <span>Console</span>
                <small>
                  {warns} cảnh báo · {errors} lỗi
                </small>
              </div>
              {consoleLog.length === 0 && <p className="pv-hint">Không có cảnh báo hay lỗi.</p>}
              {consoleLog
                .slice(-6)
                .reverse()
                .map((c, i) => (
                  <div key={`${c.at}-${i}`} className={`pv-log is-${c.level}`}>
                    <p>{c.text}</p>
                    {c.loc && <code>{c.loc}</code>}
                    <button
                      className="pv-link"
                      disabled={!sessionId}
                      onClick={() =>
                        void send(
                          `Trang ${page} (xem trước) báo ${c.level === 'error' ? 'lỗi' : 'cảnh báo'} console: "${c.text}"${c.loc ? ` tại ${c.loc}` : ''}. Tìm nguyên nhân và sửa.`,
                          'Đã gửi lỗi cho Claude.',
                        )
                      }
                    >
                      Nhờ Claude sửa
                    </button>
                  </div>
                ))}
            </div>

            <div className="pv-sec">
              <div className="pv-sec-h">
                <span>Mạng</span>
                <small>{netLog.length} request</small>
              </div>
              {netLog
                .slice(-12)
                .reverse()
                .map((n, i) => (
                  <div key={`${n.at}-${i}`} className={`pv-net${failed(n) ? ' is-fail' : ''}`}>
                    <span className="pv-m">{n.method}</span>
                    <span className="pv-u" title={n.url}>
                      {n.url}
                    </span>
                    <span className="pv-s">
                      {n.status || 'lỗi'} · {n.ms}ms
                    </span>
                    {failed(n) && (
                      <button
                        className="pv-link"
                        disabled={!sessionId}
                        onClick={() =>
                          void send(
                            `Ở trang ${page} (xem trước), request ${n.method} ${n.url} trả ${n.status || 'lỗi mạng'}. Xem log server và code xử lý, rồi sửa.`,
                            'Đã gửi cho Claude.',
                          )
                        }
                      >
                        Nhờ Claude xem log server
                      </button>
                    )}
                  </div>
                ))}
            </div>
            {note && <p className="pv-note">{note}</p>}
            {!sessionId && <p className="pv-hint">Tab này chưa có phiên terminal để gửi yêu cầu cho Claude.</p>}

            {picked && (
              <div className="pv-ask" role="dialog" aria-label="Nhờ Claude sửa phần tử này">
                <b>Nhờ Claude sửa phần tử này</b>
                <code className="pv-chip">
                  {picked.label || `<${picked.tag}>`}
                  {picked.component && ` · ${picked.component}`}
                  {where(picked) && ` · ${base(where(picked)!)}`}
                </code>
                {!where(picked) && <small>Không đọc được file:dòng (trang không phải React dev, hoặc không có source map); Claude sẽ tìm theo selector.</small>}
                <textarea
                  autoFocus
                  rows={3}
                  value={ask}
                  placeholder="Muốn Claude sửa gì ở phần tử này?"
                  onChange={(e) => setAsk(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void sendPicked();
                  }}
                />
                <div className="pv-ask-b">
                  <button className="pv-btn" onClick={() => setPicked(null)}>
                    Huỷ
                  </button>
                  <button className="pv-btn is-pri" disabled={!ask.trim() || !sessionId} onClick={() => void sendPicked()}>
                    Gửi cho Claude
                  </button>
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
