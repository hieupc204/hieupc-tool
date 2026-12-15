// Đồng bộ dữ liệu Claude Code CLI của một repo giữa các máy (CDS): kiểu dùng chung server và giao diện

export const PKG_FORMAT = 'web-tool.claude-data';
export const PKG_VERSION = 1;
/** Số gói giữ lại trong thư mục đồng bộ cho mỗi (repo, máy) */
export const KEEP_PACKAGES = 3;

export interface PkgFile {
  /** Đường dẫn trong gói, vd. project/<phiên>.jsonl */
  path: string;
  size: number;
  sha256: string;
}

export interface PkgCounts {
  sessions: number;
  subagents: number;
  memory: number;
  /** File khác trong thư mục phiên (tool-results…) */
  other: number;
  history: number;
  fileHistory: number;
  tasks: number;
  plans: number;
  /** CLAUDE.local.md, .claude/settings.local.json */
  repoFiles: number;
  /** Có mục cài đặt của repo trong ~/.claude.json */
  settings: boolean;
  /** File cài đặt chung (CLAUDE.md chung, settings.json, skills, agents, commands…); không có = gói không kèm */
  global?: number;
}

export interface Manifest {
  format: typeof PKG_FORMAT;
  version: number;
  /** Khoá nhận ra cùng một repo ở máy khác: link origin đã chuẩn hoá, hoặc dir:<tên thư mục> */
  repoKey: string;
  repoName: string;
  /** Đường dẫn repo trên máy xuất */
  root: string;
  host: string;
  claudeVersion: string | null;
  /** Thư mục home của máy xuất: đổi sang home máy nhập trong cài đặt chung */
  home?: string;
  createdAt: number;
  counts: PkgCounts;
  /** Tổng dung lượng trước nén */
  bytes: number;
  files: PkgFile[];
}

/** File <tên>.manifest.json nằm cạnh gói .tar.gz: đọc nhanh, khỏi giải nén để liệt kê */
export interface Sidecar {
  manifest: Manifest;
  packageBytes: number;
  packageSha256: string;
}

export interface PackageEntry {
  /** Tên file gói trong thư mục đồng bộ */
  file: string;
  host: string;
  repoName: string;
  root: string;
  createdAt: number;
  claudeVersion: string | null;
  counts: PkgCounts;
  bytes: number;
  packageBytes: number;
  /** Gói đã đồng bộ đủ về máy này (có file .tar.gz đúng cỡ) */
  ready: boolean;
  /** Gói do chính máy này xuất */
  mine: boolean;
}

/** Một thư mục phiên trong ~/.claude/projects thuộc repo (tự đối chiếu theo cwd) */
export interface ProjectDirInfo {
  /** Đường dẫn thư mục phiên */
  dir: string;
  /** Tên thư mục (đường dẫn đã mã hoá) */
  name: string;
  /** Nơi đã chạy claude */
  path: string;
  /** Thư mục con trong repo; '' = gốc repo */
  sub: string;
  sessions: number;
}

export interface LocalSummary {
  root: string;
  repoKey: string;
  repoName: string;
  host: string;
  /** Các thư mục phiên trong ~/.claude/projects thuộc repo; rỗng = repo chưa có phiên nào */
  projectDirs: ProjectDirInfo[];
  counts: PkgCounts;
  bytes: number;
  /** Phiên terminal đang chạy claude trong repo (chặn nhập) */
  running: number;
  /** Cài đặt chung của Claude trên máy này (mang theo khi chọn Kèm cài đặt chung) */
  global: GlobalSummary;
  /** Trạng thái git: code không nằm trong gói, cần commit + push để máy kia có */
  git: GitState | null;
}

export interface GlobalSummary {
  files: number;
  bytes: number;
  /** MCP server cấp người dùng trong ~/.claude.json */
  mcp: number;
}

export interface GitState {
  branch: string | null;
  /** Số file chưa commit (kể cả chưa track) */
  dirty: number;
  /** Nhánh theo dõi trên remote; null = nhánh chưa push lần nào */
  upstream: string | null;
  /** Số commit chưa push (so với lần fetch gần nhất); null khi chưa có upstream */
  ahead: number | null;
}

export type ImportKind = 'new' | 'update' | 'same' | 'keep' | 'conflict' | 'imported';
export type ImportArea = 'session' | 'subagent' | 'memory' | 'project' | 'file-history' | 'tasks' | 'plans' | 'repo' | 'global';

export interface ImportItem {
  area: ImportArea;
  /** Đường dẫn hiển thị (trong gói) */
  path: string;
  kind: ImportKind;
  note?: string;
}

export interface ImportPreview {
  pkg: PackageEntry;
  from: string;
  to: string;
  /** Các mục có thay đổi (bỏ các mục 'same') */
  items: ImportItem[];
  totals: Record<ImportKind, number>;
  settings: { allowedTools: string[]; mcpServers: string[]; other: string[]; missing: boolean };
  permissions: string[];
  /** Cài đặt chung: mục thêm vào ~/.claude/settings.json, MCP server cấp người dùng thêm vào */
  global: { settings: string[]; mcp: string[] };
  history: { add: number; dup: number };
  /** Lý do không nhập được ngay (vd. đang có claude chạy); null = nhập được */
  blocked: string | null;
  warnings: string[];
}

export interface ImportResult {
  id: string;
  written: number;
  totals: Record<ImportKind, number>;
  history: number;
  settings: boolean;
}

export interface UndoResult {
  restored: number;
  removed: number;
  /** File đã bị đổi sau khi nhập (claude ghi tiếp): giữ nguyên, không hoàn tác */
  skipped: string[];
}

export interface LastImport {
  id: string;
  at: number;
  file: string;
  host: string;
  written: number;
}

/** Thư mục đồng bộ là một thư mục Google Drive, đi qua rclone */
export interface DriveTarget {
  /** Link người dùng dán */
  url: string;
  folderId: string;
  /** Tên remote kiểu drive trong rclone config */
  remote: string;
}

export interface RcloneStatus {
  installed: boolean;
  version: string | null;
  /** Các remote kiểu drive đã cấu hình */
  remotes: string[];
}

export type JobKind ='export' | 'preview' | 'import' | 'undo';

export interface JobView {
  id: string;
  kind: JobKind;
  repo: string;
  startedAt: number;
  step: string;
  done: boolean;
  error: string | null;
  result: unknown;
}

export const KIND_LABEL: Record<ImportKind, string> = {
  new: 'Mới',
  update: 'Cập nhật',
  same: 'Đã có',
  keep: 'Giữ bản máy này',
  conflict: 'Xung đột',
  imported: 'Lưu bản nhập riêng',
};

export const AREA_LABEL: Record<ImportArea, string> = {
  session: 'Phiên',
  subagent: 'Subagent',
  memory: 'Memory',
  project: 'Tool-results / khác',
  'file-history': 'Lịch sử file',
  tasks: 'Task',
  plans: 'Kế hoạch',
  repo: 'File trong repo',
  global: 'Cài đặt chung',
};

export const emptyCounts = (): PkgCounts => ({
  sessions: 0,
  subagents: 0,
  memory: 0,
  other: 0,
  history: 0,
  fileHistory: 0,
  tasks: 0,
  plans: 0,
  repoFiles: 0,
  settings: false,
});
