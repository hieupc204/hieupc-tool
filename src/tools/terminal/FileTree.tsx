import { type DragEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileModal } from './FileModal.tsx';
import { DIM_FOLDERS, fileIconSvg, folderIconSvg } from './icons.ts';
import { type ChangedFile, reviewApi, type TreeEntry } from './review.ts';

// Cây thư mục của repo mà terminal đang đứng. Mở thư mục nào mới đọc thư mục đó.

type Listing = { entries: TreeEntry[]; total: number } | { error: string };

const ONLY_CHANGED_KEY = 'web-tool.tree.only-changed';

/** Chữ trạng thái git hiện trên cây: file mới chưa git add hiện là U (chưa theo dõi) */
const markOf = (status: string) => (status === '?' ? 'U' : status);

/** Nhóm màu: g-add mới, g-mod sửa, g-del xoá */
const groupOf = (mark: string) => (mark === 'A' || mark === 'U' ? 'add' : mark === 'D' ? 'del' : 'mod');

/** Thư mục: toàn file mới thì xanh, toàn file xoá thì đỏ, còn lại vàng */
function dirGroup(marks: string[]): string {
  const groups = new Set(marks.map(groupOf));
  return groups.size === 1 ? [...groups][0] : 'mod';
}

interface ChangedNode {
  name: string;
  path: string;
  children: ChangedNode[] | null;
}

/** Cây chỉ gồm các file thay đổi (kể cả file đã xoá, không còn trên đĩa) */
function changedTree(changes: ChangedFile[]): ChangedNode[] {
  const root: ChangedNode = { name: '', path: '', children: [] };
  for (const file of changes) {
    const parts = file.path.replace(/\/$/, '').split('/');
    let node = root;
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join('/');
      const isFile = i === parts.length - 1;
      let child = node.children!.find((c) => c.name === part);
      if (!child) {
        child = { name: part, path, children: isFile ? null : [] };
        node.children!.push(child);
      }
      node = child;
    });
  }
  const sort = (nodes: ChangedNode[]): ChangedNode[] =>
    nodes
      .sort((a, b) => (!a.children === !b.children ? a.name.localeCompare(b.name) : a.children ? -1 : 1))
      .map((n) => (n.children ? { ...n, children: sort(n.children) } : n));
  return sort(root.children!);
}

interface Props {
  root: string;
  changes: ChangedFile[];
  /** Đổi giá trị để đọc lại các thư mục đang mở */
  refreshKey: number;
}

export function FileTree({ root, changes, refreshKey }: Props) {
  const [listings, setListings] = useState<Record<string, Listing>>({});
  /** Thư mục đang mở; '' là gốc repo */
  const [open, setOpen] = useState<Set<string>>(() => new Set(['']));
  const [viewing, setViewing] = useState<string | null>(null);
  const closeView = useCallback(() => setViewing(null), []);
  const [onlyChanged, setOnlyChanged] = useState(() => {
    try {
      return localStorage.getItem(ONLY_CHANGED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggleOnlyChanged = () => {
    const next = !onlyChanged;
    setOnlyChanged(next);
    try {
      localStorage.setItem(ONLY_CHANGED_KEY, next ? '1' : '0');
    } catch {
      // Chỉ là ghi nhớ tiện lợi
    }
  };
  const openRef = useRef(open);
  openRef.current = open;

  const load = useCallback(
    async (dir: string) => {
      try {
        const listing = await reviewApi.tree(root, dir);
        setListings((prev) =>
          JSON.stringify(prev[dir]) === JSON.stringify(listing) ? prev : { ...prev, [dir]: listing },
        );
      } catch (err) {
        setListings((prev) => ({ ...prev, [dir]: { error: err instanceof Error ? err.message : String(err) } }));
      }
    },
    [root],
  );

  // File thêm/xoá/sửa thì danh sách thay đổi đổi theo: đọc lại các thư mục đang mở
  const changeStamp = useMemo(() => changes.map((f) => `${f.path}:${f.version}`).join('\n'), [changes]);
  useEffect(() => {
    for (const dir of openRef.current) void load(dir);
  }, [load, changeStamp, refreshKey]);

  /** Trạng thái git của từng file, và các trạng thái gộp lại theo từng thư mục chứa nó */
  const { status, dirMarks, counts } = useMemo(() => {
    const status = new Map<string, string>();
    const dirMarks = new Map<string, string[]>();
    const counts = { add: 0, mod: 0, del: 0 };
    for (const file of changes) {
      const p = file.path.replace(/\/$/, '');
      const mark = markOf(file.status);
      status.set(p, mark);
      counts[groupOf(mark) as keyof typeof counts] += 1;
      for (let i = p.lastIndexOf('/'); i > 0; i = p.lastIndexOf('/', i - 1)) {
        const dir = p.slice(0, i);
        dirMarks.set(dir, [...(dirMarks.get(dir) ?? []), mark]);
      }
    }
    return { status, dirMarks, counts };
  }, [changes]);
  const changed = useMemo(() => (onlyChanged ? changedTree(changes) : []), [onlyChanged, changes]);

  const toggle = (dir: string) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(dir)) next.delete(dir);
      else {
        next.add(dir);
        void load(dir);
      }
      return next;
    });
  };

  const name = root.split('/').pop() || root;

  const renderDir = (dir: string, depth: number) => {
    const listing = listings[dir];
    if (!listing) return <Hint depth={depth}>Đang đọc…</Hint>;
    if ('error' in listing) return <Hint depth={depth} error>{listing.error}</Hint>;
    if (listing.entries.length === 0) return <Hint depth={depth}>Thư mục trống</Hint>;
    return (
      <>
        {listing.entries.map((entry) => {
          const isOpen = entry.isDir && open.has(entry.path);
          return (
            <div key={entry.path} role="treeitem" aria-expanded={entry.isDir ? isOpen : undefined}>
              <Row
                root={root}
                entry={entry}
                depth={depth}
                open={isOpen}
                mark={entry.isDir ? null : (status.get(entry.path) ?? null)}
                dirMarks={entry.isDir ? (dirMarks.get(entry.path) ?? null) : null}
                onClick={() => (entry.isDir ? toggle(entry.path) : setViewing(entry.path))}
              />
              {isOpen && <div role="group">{renderDir(entry.path, depth + 1)}</div>}
            </div>
          );
        })}
        {listing.total > listing.entries.length && (
          <Hint depth={depth}>Chỉ hiện {listing.entries.length} trên {listing.total} mục</Hint>
        )}
      </>
    );
  };

  // Chế độ "chỉ file thay đổi": dựng cây từ danh sách thay đổi, mở sẵn hết
  const renderChanged = (nodes: ChangedNode[], depth: number): ReactNode =>
    nodes.map((node) => (
      <div key={node.path} role="treeitem" aria-expanded={node.children ? true : undefined}>
        <Row
          root={root}
          entry={{ name: node.name, path: node.path, isDir: Boolean(node.children), ignored: false }}
          depth={depth}
          open
          mark={node.children ? null : (status.get(node.path) ?? null)}
          dirMarks={node.children ? (dirMarks.get(node.path) ?? null) : null}
          onClick={() => !node.children && status.get(node.path) !== 'D' && setViewing(node.path)}
        />
        {node.children && <div role="group">{renderChanged(node.children, depth + 1)}</div>}
      </div>
    ));

  const allMarks = [...status.values()];

  return (
    <>
      <div className="tree" role="tree" aria-label={`Thư mục ${name}`}>
        <div className="gsum">
          <span className="g-add">● {counts.add} mới</span>
          <span className="g-mod">● {counts.mod} sửa</span>
          <span className="g-del">● {counts.del} xoá</span>
          <button className="gonly" onClick={toggleOnlyChanged} aria-pressed={onlyChanged}>
            {onlyChanged ? 'Hiện tất cả' : 'Chỉ file thay đổi'}
          </button>
        </div>
        <button
          className={`tree-row is-root${allMarks.length ? ` g-${dirGroup(allMarks)}` : ''}`}
          title={root}
          aria-expanded={onlyChanged || open.has('')}
          onClick={() => !onlyChanged && toggle('')}
        >
          <span className="tree-caret">{onlyChanged || open.has('') ? '▾' : '▸'}</span>
          <span className="iw" dangerouslySetInnerHTML={{ __html: folderIconSvg(name, onlyChanged || open.has(''), true) }} />
          <span className="tree-name">{name}</span>
          {allMarks.length > 0 && <span className="gd">{allMarks.length}</span>}
        </button>
        {onlyChanged
          ? changed.length > 0
            ? renderChanged(changed, 1)
            : <Hint depth={1}>Không có file nào thay đổi</Hint>
          : open.has('') && renderDir('', 1)}
      </div>
      {viewing !== null &&
        createPortal(
          <FileModal
            root={root}
            file={viewing}
            status={status.get(viewing) ?? null}
            version={changes.find((f) => f.path === viewing)?.version ?? ''}
            refreshKey={refreshKey}
            onClose={closeView}
            change={changes.find((f) => f.path === viewing) ?? null}
            tab="content"
          />,
          document.body,
        )}
    </>
  );
}

function Hint({ depth, error, children }: { depth: number; error?: boolean; children: ReactNode }) {
  return (
    <p className={`tree-hint${error ? ' is-error' : ''}`} style={{ paddingLeft: indent(depth) + 18 }}>
      {children}
    </p>
  );
}

const indent = (depth: number) => 8 + depth * 14;

const STATUS_TITLE: Record<string, string> = {
  M: 'Đã sửa',
  A: 'Thêm mới',
  U: 'Chưa theo dõi',
  D: 'Đã xoá',
  R: 'Đổi tên',
  C: 'Sao chép',
  T: 'Đổi kiểu',
};

interface RowProps {
  root: string;
  entry: TreeEntry;
  depth: number;
  open: boolean;
  /** Chữ trạng thái git của file */
  mark: string | null;
  /** Thư mục: trạng thái các file thay đổi bên trong */
  dirMarks: string[] | null;
  onClick: () => void;
}

function Row({ root, entry, depth, open, mark, dirMarks, onClick }: RowProps) {
  // Kéo vào terminal thì thành đường dẫn file, giống kéo từ Finder/VS Code
  const onDragStart = (event: DragEvent<HTMLButtonElement>) => {
    const full = `${root}/${entry.path}`;
    const uri = `file://${full.split('/').map(encodeURIComponent).join('/')}`;
    event.dataTransfer.setData('text/uri-list', uri);
    event.dataTransfer.setData('text/plain', full);
    event.dataTransfer.effectAllowed = 'copy';
  };

  const group = mark ? groupOf(mark) : dirMarks?.length ? dirGroup(dirMarks) : null;
  const className = [
    'tree-row',
    entry.isDir && 'is-dir',
    (entry.ignored || (entry.isDir && DIM_FOLDERS.has(entry.name))) && 'is-ignored',
    group && `g-${group}`,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      className={className}
      style={{ paddingLeft: indent(depth) }}
      title={`${entry.path}${mark ? ` · ${STATUS_TITLE[mark] ?? mark}` : dirMarks?.length ? ` · ${dirMarks.length} file thay đổi` : ''}\nKéo vào terminal để chèn đường dẫn`}
      draggable
      onDragStart={onDragStart}
      onClick={onClick}
    >
      <span className="tree-caret">{entry.isDir ? (open ? '▾' : '▸') : ''}</span>
      <span className="iw">
        <span
          className="iw-svg"
          dangerouslySetInnerHTML={{ __html: entry.isDir ? folderIconSvg(entry.name, open) : fileIconSvg(entry.name) }}
        />
        {group && <i className="gdot" />}
      </span>
      <span className="tree-name">{entry.name}</span>
      {mark && <span className="gl">{mark}</span>}
      {!mark && dirMarks && dirMarks.length > 0 && (
        <span className="gd" title={`${dirMarks.length} file thay đổi`}>
          {dirMarks.length}
        </span>
      )}
    </button>
  );
}
