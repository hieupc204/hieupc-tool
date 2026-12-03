import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

// Đếm số file agent đã đổi trong một lượt, theo git: agent hay sửa file bằng cat/sed qua Bash chứ không chỉ
// bằng tool Edit, nên đếm theo tool là thiếu. Đầu lượt chụp lại trạng thái các file đang thay đổi, sau mỗi
// việc so lại: file mới đổi, hoặc file đã đổi từ trước nhưng bị sửa tiếp (khác giờ sửa / kích thước).

const execFileAsync = promisify(execFile);
const MAX_FILES = 3000;

/** path → dấu vết (trạng thái git + giờ sửa + kích thước); null = không phải repo git */
export type Snapshot = Map<string, string> | null;

export async function snapshotChanges(cwd: string): Promise<Snapshot> {
  let root: string;
  let output: string;
  try {
    root = (await execFileAsync('git', ['rev-parse', '--show-toplevel'], { cwd, timeout: 5000 })).stdout.trim();
    output = (
      await execFileAsync('git', ['status', '--porcelain=v1', '-z', '--untracked-files=all'], {
        cwd: root,
        timeout: 10_000,
        maxBuffer: 16 * 1024 * 1024,
      })
    ).stdout;
  } catch {
    return null;
  }
  const entries = output.split('\0');
  const files: [string, string][] = [];
  for (let i = 0; i < entries.length && files.length < MAX_FILES; i++) {
    const entry = entries[i];
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    files.push([entry.slice(3), code]);
    // Đổi tên / chép: mục kế tiếp là tên cũ
    if (code[0] === 'R' || code[0] === 'C') i++;
  }
  const snapshot = new Map<string, string>();
  await Promise.all(
    files.map(async ([file, code]) => {
      try {
        const info = await stat(path.join(root, file));
        snapshot.set(file, `${code}:${info.mtimeMs}:${info.size}`);
      } catch {
        snapshot.set(file, `${code}:gone`);
      }
    }),
  );
  return snapshot;
}

/** Số file khác đi so với lúc đầu lượt */
export function countChanged(before: Snapshot, after: Snapshot): number | null {
  if (!before || !after) return null;
  let count = 0;
  for (const [file, mark] of after) if (before.get(file) !== mark) count++;
  // File đang đổi lúc đầu lượt nay không còn trong danh sách: agent đã hoàn tác hoặc commit nó
  for (const file of before.keys()) if (!after.has(file)) count++;
  return count;
}
