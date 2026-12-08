import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

// Đọc các file task `docs/tasks/<ID>.md` của repo người dùng. Chỉ đọc, không ghi.

export interface TaskInfo {
  id: string;
  title: string;
  /** Đường dẫn tương đối trong repo, vd. docs/tasks/URL-002.md */
  file: string;
  dependsOn: string[];
  /** File dự kiến sửa (nếu task có ghi) */
  files: string[];
  size: 'S' | 'M' | 'L' | null;
  /** Issue Jira gắn với task (dòng "**Jira:** CMS-122") */
  jiraKey: string | null;
}

export const TASKS_DIR = path.join('docs', 'tasks');

/** Mã task hợp lệ: chữ cái đầu, rồi chữ/số/gạch, kết thúc bằng -số (URL-002, AGT-01, REQ-12) */
export const TASK_ID = /^[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*-\d+$/;
const ID_IN_TEXT = /\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d+\b/g;

/** Tách thông tin task từ nội dung markdown. `fallbackId` lấy từ tên file. */
export function parseTask(markdown: string, fallbackId: string): TaskInfo {
  const lines = markdown.split(/\r?\n/);
  let id = fallbackId;
  let title = fallbackId;
  const heading = lines.find((l) => /^#\s+\S/.test(l));
  if (heading) {
    const text = heading.replace(/^#\s+/, '').trim();
    const m = /^([A-Za-z][\w.-]*-\d+)\s*[:\-–—·]?\s*(.*)$/.exec(text);
    if (m && TASK_ID.test(m[1])) {
      id = m[1];
      title = m[2].trim() || m[1];
    } else {
      title = text;
    }
  }

  const dependsOn = new Set<string>();
  const files = new Set<string>();
  let size: TaskInfo['size'] = null;
  let jiraKey: string | null = null;
  let section = '';
  for (const raw of lines) {
    const line = raw.trim();
    if (/^#{2,}\s/.test(line)) {
      section = line.replace(/^#+\s*/, '').toLowerCase();
      continue;
    }
    const lower = line.toLowerCase();
    if (/phụ thuộc|depends on|dependencies/.test(lower) && line.includes(':')) {
      for (const dep of line.slice(line.indexOf(':') + 1).match(ID_IN_TEXT) ?? []) dependsOn.add(dep);
    } else if (/^phụ thuộc|^depend/.test(section) && line.startsWith('-')) {
      for (const dep of line.match(ID_IN_TEXT) ?? []) dependsOn.add(dep);
    }
    if (/^(file dự kiến|files?)\b/.test(section) && line.startsWith('-')) {
      const m = /`([^`]+)`/.exec(line) ?? /^-\s*(\S+)/.exec(line);
      if (m) files.add(m[1]);
    }
    const sizeMatch = /^(?:\*\*)?(?:cỡ|size)(?:\*\*)?\s*:?\s*(?:\*\*)?\s*([SML])\b/i.exec(line);
    if (sizeMatch) size = sizeMatch[1].toUpperCase() as TaskInfo['size'];
    const jiraMatch = /^(?:\*\*)?jira(?:\*\*)?\s*:?\s*(?:\*\*)?\s*\[?([A-Z][A-Z0-9]+-\d+)/i.exec(line);
    if (jiraMatch) jiraKey = jiraMatch[1].toUpperCase();
  }
  dependsOn.delete(id);
  return { id, title, file: path.join(TASKS_DIR, `${fallbackId}.md`), dependsOn: [...dependsOn], files: [...files], size, jiraKey };
}

/** Mọi task trong docs/tasks của repo (bỏ file mẫu bắt đầu bằng _), sắp theo mã */
export async function listTasks(repo: string): Promise<TaskInfo[]> {
  let names: string[];
  try {
    names = await readdir(path.join(repo, TASKS_DIR));
  } catch {
    return [];
  }
  const out: TaskInfo[] = [];
  for (const name of names) {
    if (!name.endsWith('.md') || name.startsWith('_')) continue;
    const base = name.slice(0, -3);
    if (!TASK_ID.test(base)) continue;
    try {
      out.push(parseTask(await readFile(path.join(repo, TASKS_DIR, name), 'utf8'), base));
    } catch {
      // File không đọc được thì bỏ qua
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}
