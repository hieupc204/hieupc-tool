import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { DEFAULT_PRICES, getPrices, type ModelPrice, setPrices } from '../shared/pricing.ts';

// Bảng giá do người dùng sửa trong Cài đặt, lưu ở data/pricing.json (không đưa vào git).
// Chưa có file thì dùng giá mặc định trong shared/pricing.ts.

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/pricing.json');
const listeners = new Set<() => void>();

/** Báo khi bảng giá đổi (Log phiên tính lại chi phí đã lưu trong cache) */
export function onPricesChanged(fn: () => void): void {
  listeners.add(fn);
}

const price = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 100_000 ? v : null);

/** Kiểm tra dữ liệu gửi lên: bỏ dòng thiếu tên model hoặc số không hợp lệ, trùng tên thì giữ dòng đầu */
function clean(input: unknown): ModelPrice[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: ModelPrice[] = [];
  for (const row of input.slice(0, 200)) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const model = typeof r.model === 'string' ? r.model.trim().slice(0, 80) : '';
    const values = [price(r.input), price(r.output), price(r.cacheWrite), price(r.cacheRead)];
    if (!model || seen.has(model) || values.some((v) => v == null)) continue;
    seen.add(model);
    const [inp, outp, cw, cr] = values as number[];
    out.push({ model, input: inp, output: outp, cacheWrite: cw, cacheRead: cr });
  }
  return out;
}

let loaded: Promise<void> | null = null;

export function loadPrices(): Promise<void> {
  loaded ??= (async () => {
    try {
      const list = clean(JSON.parse(await readFile(FILE, 'utf8')));
      if (list.length) setPrices(list);
    } catch {
      // Chưa có file / file hỏng: giữ giá mặc định
    }
  })();
  return loaded;
}

async function savePrices(list: ModelPrice[]): Promise<void> {
  await mkdir(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  await writeFile(tmp, `${JSON.stringify(list, null, 2)}\n`);
  await rename(tmp, FILE);
  setPrices(list);
  for (const fn of listeners) fn();
}

/** GET/PUT /api/pricing. missing = model có trong log mà chưa có giá (truyền hàm lấy danh sách model đã thấy) */
export function createPricingRouter(seenModels: () => Promise<string[]>): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    await loadPrices();
    res.json({ prices: getPrices(), defaults: DEFAULT_PRICES, models: await seenModels() });
  });
  router.put('/', async (req, res) => {
    try {
      const list = req.body?.reset ? DEFAULT_PRICES : clean(req.body?.prices);
      if (!list.length) {
        res.status(400).json({ error: 'Bảng giá trống hoặc không hợp lệ' });
        return;
      }
      await savePrices(list);
      res.json({ prices: getPrices(), defaults: DEFAULT_PRICES, models: await seenModels() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });
  return router;
}
