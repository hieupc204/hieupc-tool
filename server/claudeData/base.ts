import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { cdConfig, writeAtomic } from './paths.ts';

// Mốc đồng bộ (so 3 phía): checksum memory / CLAUDE.local.md ở lần xuất hoặc nhập gần nhất của mỗi repo trên máy này.
// Khi nhập: máy này chưa sửa file từ mốc → lấy bản mới; chỉ gói chưa đổi → giữ bản máy này; cả hai cùng sửa → lưu .imported.

type BaseStore = Record<string, Record<string, string>>;

const baseFile = () => path.join(cdConfig.dataDir, 'claude-data-base.json');

async function loadAll(): Promise<BaseStore> {
  try {
    const raw = JSON.parse(await readFile(baseFile(), 'utf8')) as unknown;
    return raw && typeof raw === 'object' ? (raw as BaseStore) : {};
  } catch {
    return {};
  }
}

/** Mốc của một repo: đường dẫn trong gói → sha256 */
// Mốc của cài đặt chung (global/…) dùng chung cho mọi repo, để dưới khoá '*'
const GLOBAL_KEY = '*';

export async function readBase(root: string): Promise<Record<string, string>> {
  const all = await loadAll();
  return { ...(all[GLOBAL_KEY] ?? {}), ...(all[root] ?? {}) };
}

/** Ghi thêm / thay mốc cho các file vừa đồng bộ */
export async function recordBase(root: string, shas: Record<string, string>): Promise<void> {
  if (!Object.keys(shas).length) return;
  const all = await loadAll();
  for (const [rel, sha] of Object.entries(shas)) {
    const key = rel.startsWith('global/') ? GLOBAL_KEY : root;
    all[key] = { ...(all[key] ?? {}), [rel]: sha };
  }
  await writeAtomic(baseFile(), `${JSON.stringify(all, null, 2)}\n`);
}

/** Bỏ mốc của repo (sau khi hoàn tác: không còn biết chắc bản chung, quay về cách an toàn) */
export async function forgetBase(root: string): Promise<void> {
  const all = await loadAll();
  if (!(root in all) && !(GLOBAL_KEY in all)) return;
  delete all[root];
  delete all[GLOBAL_KEY];
  await writeAtomic(baseFile(), `${JSON.stringify(all, null, 2)}\n`);
}
