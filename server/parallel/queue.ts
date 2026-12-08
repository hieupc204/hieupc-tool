import type { AgentState } from '../agentState.ts';
import type { StageId } from '../../shared/harness.ts';
import type { ModelId } from '../../shared/models.ts';
import type { Flow } from './flow.ts';

// Kiểu dữ liệu và luật của Agent chạy song song. Thuần dữ liệu, không I/O, để test được.

/**
 * queued: đang trong hàng chờ · live: có pty đang chạy · stopped: đã dừng, worktree còn
 * error: hỏng (không tạo được worktree, gộp lỗi…) · merged: đã gộp vào nhánh gốc, worktree đã gỡ
 */
export type AgentPhase = 'queued' | 'live' | 'stopped' | 'error' | 'merged';

/** Bản ghi lưu trong data/parallel.json */
export interface AgentRecord {
  id: string;
  /** Thư mục gốc của repo (worktree chính) */
  repo: string;
  taskId: string;
  title: string;
  model: ModelId;
  dependsOn: string[];
  /** File dự kiến sửa theo task */
  plannedFiles: string[];
  /** Nhánh gốc lúc giao task: Agent tách từ đây và gộp về đây */
  baseBranch: string;
  branch: string;
  worktree: string | null;
  phase: AgentPhase;
  ptyId: string | null;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  /** Lý do lỗi / dừng, hiện cho người dùng */
  note: string | null;
  /** Quy trình chụp lúc giao task; null = bản ghi cũ, chạy không theo bước */
  flow?: Flow | null;
  /** Bước quy trình hiện tại; 'done' = đã qua hết bước */
  stage?: StageId | 'done' | null;
  /** Đang chờ bạn ở cổng nào */
  waitFor?: 'plan' | 'review' | 'merge' | 'conflict' | null;
  /** Quy trình dừng vì lỗi (test đỏ quá số lần, vượt giới hạn) */
  halt?: string | null;
  /** Lần tự sửa test (khi Web Tool tự chạy test) và lần nhờ Agent xử lý xung đột */
  fixes?: number;
  conflictTries?: number;
  /** Kết quả cổng test gần nhất (hook Stop báo về hoặc Web Tool tự chạy) */
  gate?: { result: 'pass' | 'fail' | 'final'; attempt: number; output: string; at: number } | null;
  /** Lúc vào bước hiện tại: kết quả test cũ hơn mốc này không tính */
  stageSince?: number;
  /** Thời gian Agent thật sự chạy (không tính lúc chờ bạn) và token đã dùng */
  activeMs?: number;
  tokenParts?: Record<string, number>;
  /** Lần chạy kiểm tra gần nhất cho Review diff */
  checks?: { at: number; ok: boolean; results: { name: string; command: string; ok: boolean; output: string }[] } | null;
  /** Issue Jira của task (đồng bộ ngược trạng thái) */
  jiraKey?: string | null;
}

/** Trạng thái hiển thị: queue hàng chờ · run đang chạy · wait chờ bạn · done xong lượt · stop đã dừng · err lỗi · merged đã gộp */
export type AgentStatus = 'queue' | 'run' | 'wait' | 'done' | 'stop' | 'err' | 'merged';

export interface AgentView extends AgentRecord {
  status: AgentStatus;
  /** Ghi chú bước hiện tại: "Đang sửa UrlTable.tsx", "chờ URL-001"… */
  stageNote: string;
  step: number;
  totalSteps: number;
  elapsedMs: number;
  /** File đã đổi trong worktree (đã commit trên nhánh + chưa commit) */
  filesTouched: string[];
  /** Các dòng cuối màn hình terminal của Agent */
  tail: string[];
  /** Trạng thái claude trong pty (từ hook); null = chưa có hook gửi về */
  live: AgentState | null;
  /** Task còn chờ (chỉ có khi đang trong hàng chờ) */
  waitingFor: string[];
  /** Claude Code đang hỏi trên màn hình trước khi có hook (vd. lần đầu mở repo: có tin thư mục không) */
  screenPrompt: 'trust' | null;
  tokens: number;
}

/** Màn hỏi "tin thư mục này không" của Claude Code (lần đầu chạy trong repo) */
export const isTrustPrompt = (tail: string[]) =>
  tail.some((l) => /trust this folder|Do you trust the files/i.test(l)) && tail.some((l) => /Enter to confirm/i.test(l));

export const DEFAULT_MAX_AGENTS = 4;

/** Trạng thái hiển thị từ phase + trạng thái claude */
export function viewStatus(rec: AgentRecord, live: AgentState | null): AgentStatus {
  if (rec.phase === 'queued') return 'queue';
  if (rec.phase === 'stopped') return 'stop';
  if (rec.phase === 'error') return 'err';
  if (rec.phase === 'merged') return 'merged';
  if (rec.halt) return 'err';
  if (rec.waitFor) return 'wait';
  if (rec.stage === 'done') return 'done';
  if (!live) return 'run';
  // Theo quy trình: xong lượt mà chưa qua hết bước (máy đang kiểm tra, vừa nhờ Agent sửa) vẫn tính là chạy
  if (rec.flow && rec.stage && live.status === 'done') return 'run';
  if (live.status === 'waiting' || live.status === 'interrupted') return 'wait';
  if (live.status === 'done') return 'done';
  return 'run';
}

/** Các task còn chặn một task trong hàng chờ: task phụ thuộc đang chờ / chạy / chưa gộp */
export function blockersOf(rec: AgentRecord, all: AgentRecord[]): string[] {
  return rec.dependsOn.filter((dep) =>
    all.some((o) => o.repo === rec.repo && o.taskId === dep && o.id !== rec.id && o.phase !== 'merged'),
  );
}

/**
 * Lấy từ hàng chờ của một repo những Agent được chạy ngay: còn chỗ (số pty đang chạy < max)
 * và không còn task phụ thuộc nào chưa gộp. Giữ thứ tự giao.
 */
export function pickRunnable(all: AgentRecord[], repo: string, maxAgents: number): AgentRecord[] {
  const mine = all.filter((r) => r.repo === repo);
  let free = maxAgents - mine.filter((r) => r.phase === 'live').length;
  const out: AgentRecord[] = [];
  for (const rec of mine.filter((r) => r.phase === 'queued').sort((a, b) => a.createdAt - b.createdAt)) {
    if (free <= 0) break;
    if (blockersOf(rec, all).length > 0) continue;
    out.push(rec);
    free--;
  }
  return out;
}

/** Tên nhánh cho task: feat/<ID>-<tên-không-dấu> */
export function branchFor(taskId: string, title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug && slug !== taskId.toLowerCase() ? `feat/${taskId}-${slug}` : `feat/${taskId}`;
}

/** Bọc chuỗi trong nháy đơn cho shell (gõ lệnh vào pty) */
export const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * Các cặp Agent chưa gộp cùng sửa một file. Trả về [idA, idB, file chung].
 * Dùng cho băng cảnh báo trùng file ở bảng tổng quan.
 */
export function fileOverlaps(views: Pick<AgentView, 'id' | 'phase' | 'filesTouched'>[]): [string, string, string[]][] {
  const open = views.filter((v) => v.phase !== 'merged' && v.phase !== 'queued');
  const out: [string, string, string[]][] = [];
  for (let i = 0; i < open.length; i++) {
    for (let j = i + 1; j < open.length; j++) {
      const b = new Set(open[j].filesTouched);
      const common = open[i].filesTouched.filter((f) => b.has(f));
      if (common.length > 0) out.push([open[i].id, open[j].id, common]);
    }
  }
  return out;
}
