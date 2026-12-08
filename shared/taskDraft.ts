// Task nháp (mục 2 tài liệu Agent song song): Claude tách từ PRD, lấy từ Jira, hoặc tách từ yêu cầu ở terminal.
// Chưa ghi gì vào repo cho tới khi người dùng bấm Lưu / Giao. Dùng cả server lẫn giao diện.

import type { ModelChoice } from './models.ts';

export type TaskSize = 'S' | 'M' | 'L';

export interface OpenQuestion {
  id: string;
  text: string;
  /** Giả định tạm Agent làm theo trong lúc chờ trả lời */
  assumption: string;
}

export interface TaskDraft {
  id: string;
  title: string;
  /** Nhóm chức năng (FR01), Jira: epic / loại issue */
  group: string;
  source: { kind: 'prd' | 'jira' | 'prompt' | 'manual'; ref: string };
  size: TaskSize;
  description: string;
  acceptance: string[];
  files: string[];
  dependsOn: string[];
  openQuestion: OpenQuestion | null;
  /** Đoạn trích tài liệu gốc ("Xem đoạn PRD") */
  quote: string;
  estimateDays: number | null;
  model?: ModelChoice;
  jiraKey?: string | null;
  /** Jira: issue không có tiêu chí nghiệm thu */
  missingAC?: boolean;
  /** Tiêu chí Claude đề xuất, chờ người dùng duyệt */
  proposedAC?: string[];
}

export interface DraftGroup {
  id: string;
  title: string;
}

/** Mã task: chữ cái đầu, chữ/số/gạch, kết thúc -số (giống TASK_ID ở server) */
export const DRAFT_ID = /^[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*-\d+$/;

const str = (v: unknown, max = 4000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const strList = (v: unknown, max = 50) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim().slice(0, 500)).slice(0, max) : [];

/**
 * Kiểm JSON Claude trả về theo schema. Sai thì ném lỗi kèm chỗ sai, không trả danh sách dở (AGT-05).
 * Nhận { groups|frs, tasks } hoặc mảng task.
 */
export function validateDrafts(raw: unknown, kind: TaskDraft['source']['kind'] = 'prd'): { groups: DraftGroup[]; tasks: TaskDraft[] } {
  const obj = Array.isArray(raw) ? { tasks: raw } : (raw as Record<string, unknown> | null);
  if (!obj || typeof obj !== 'object') throw new Error('Kết quả không phải JSON object');
  const list = obj.tasks;
  if (!Array.isArray(list) || list.length === 0) throw new Error('Thiếu mảng "tasks" hoặc mảng rỗng');
  if (list.length > 200) throw new Error('Quá nhiều task (tối đa 200)');
  const seen = new Set<string>();
  const tasks = list.map((t, i): TaskDraft => {
    const where = `tasks[${i}]`;
    if (!t || typeof t !== 'object') throw new Error(`${where} không phải object`);
    const r = t as Record<string, unknown>;
    const id = str(r.id, 60).toUpperCase();
    if (!DRAFT_ID.test(id)) throw new Error(`${where}.id "${str(r.id, 60)}" không đúng dạng ABC-001`);
    if (seen.has(id)) throw new Error(`Mã task ${id} bị trùng`);
    seen.add(id);
    const title = str(r.title, 200);
    if (!title) throw new Error(`${where}.title trống`);
    const size = str(r.size, 2).toUpperCase();
    if (size && !['S', 'M', 'L'].includes(size)) throw new Error(`${where}.size phải là S, M hoặc L`);
    const q = r.openQuestion as Record<string, unknown> | null | undefined;
    const openQuestion =
      q && typeof q === 'object' && str(q.text) ? { id: str(q.id, 20) || 'Q-??', text: str(q.text, 1000), assumption: str(q.assumption, 1000) } : null;
    const est = Number(r.estimateDays);
    return {
      id,
      title,
      group: str(r.fr ?? r.group, 60),
      source: { kind, ref: str(r.source, 200) },
      size: (size || 'M') as TaskSize,
      description: str(r.description),
      acceptance: strList(r.acceptance),
      files: strList(r.files),
      dependsOn: strList(r.dependsOn).map((d) => d.toUpperCase()),
      openQuestion,
      quote: str(r.quote, 3000),
      estimateDays: Number.isFinite(est) && est > 0 ? Math.round(est * 10) / 10 : null,
    };
  });
  for (const t of tasks) t.dependsOn = t.dependsOn.filter((d) => d !== t.id && DRAFT_ID.test(d));
  const rawGroups = Array.isArray(obj.groups) ? obj.groups : Array.isArray(obj.frs) ? obj.frs : [];
  const groups: DraftGroup[] = rawGroups
    .map((g) => (g && typeof g === 'object' ? { id: str((g as DraftGroup).id, 60), title: str((g as DraftGroup).title, 200) } : null))
    .filter((g): g is DraftGroup => !!g && !!g.id);
  // Nhóm task nhắc tới mà không khai báo thì tự thêm
  for (const t of tasks) if (t.group && !groups.some((g) => g.id === t.group)) groups.push({ id: t.group, title: '' });
  return { groups, tasks };
}

/** Nội dung file docs/tasks/<ID>.md (đọc lại được bằng parseTask) */
export function draftMarkdown(t: TaskDraft): string {
  const lines = [`# ${t.id}: ${t.title}`, ''];
  if (t.source.ref) lines.push(`**Nguồn:** ${t.source.kind === 'jira' ? 'Jira' : t.source.kind === 'prd' ? 'PRD' : 'Yêu cầu'} · ${t.source.ref}  `);
  if (t.jiraKey) lines.push(`**Jira:** ${t.jiraKey}  `);
  lines.push(`**Phụ thuộc:** ${t.dependsOn.length ? t.dependsOn.join(', ') : 'không'}  `);
  lines.push(`**Cỡ:** ${t.size}${t.estimateDays ? ` · ~${t.estimateDays} ngày` : ''}`, '');
  lines.push('## Việc cần làm', t.description || t.title, '');
  if (t.acceptance.length) lines.push('## Tiêu chí nghiệm thu', ...t.acceptance.map((a) => `- [ ] ${a}`), '');
  if (t.files.length) lines.push('## File dự kiến', ...t.files.map((f) => `- \`${f}\``), '');
  if (t.openQuestion) {
    lines.push('## Câu hỏi mở', `- **${t.openQuestion.id}** ${t.openQuestion.text}`);
    if (t.openQuestion.assumption) lines.push(`- Giả định tạm: ${t.openQuestion.assumption.replace(/[.\s]+$/, '')} (ghi chú lại để BA xác nhận)`);
    lines.push('');
  }
  if (t.quote) lines.push('## Trích tài liệu gốc', ...t.quote.split('\n').map((l) => `> ${l}`), '');
  return `${lines.join('\n').trimEnd()}\n`;
}

/** Tự chọn theo độ khó, kèm câu mô tả cho danh sách chọn model (mục 9) */
export const MODEL_HINT: Record<ModelChoice, { hint: string; cost: string }> = {
  auto: { hint: 'Task nhỏ dùng Haiku, vừa dùng Sonnet, lớn hoặc khó dùng Opus.', cost: '' },
  opus: { hint: 'Mạnh nhất. Hợp task khó, sửa nhiều file, kiến trúc. Chậm hơn và tốn token hơn.', cost: '$$$' },
  sonnet: { hint: 'Cân bằng giữa chất lượng và tốc độ. Hợp phần lớn task code hằng ngày.', cost: '$$' },
  fable: { hint: 'Model khác trong dòng Claude 5. Chọn khi bạn muốn thử so với các model trên.', cost: '' },
  haiku: { hint: 'Nhanh và rẻ nhất. Hợp task nhỏ: sửa text, thêm test đơn giản, docs.', cost: '$' },
};
