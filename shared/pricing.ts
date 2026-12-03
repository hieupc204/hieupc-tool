// Bảng giá USD / 1 triệu token để ước tính chi phí. Người dùng sửa được trong Cài đặt (lưu ở data/pricing.json);
// bảng dưới đây chỉ là giá mặc định lúc đầu, lấy theo giá API công bố của Anthropic.
// Dùng gói thuê bao (Pro/Max) thì đây không phải số tiền bị trừ, chỉ để so sánh mức tiêu hao giữa các repo / model.
// Ghi cache 1 giờ = 2× giá đầu vào (ghi cache 5 phút và đọc cache có cột riêng).

export interface ModelPrice {
  /** Tiền tố model id, vd. "claude-opus-5-5" (khớp cả "claude-opus-5-5-20261001") */
  model: string;
  input: number;
  output: number;
  /** Ghi cache 5 phút */
  cacheWrite: number;
  cacheRead: number;
}

const p = (model: string, input: number, output: number, cacheRead = input * 0.1): ModelPrice => ({
  model,
  input,
  output,
  cacheWrite: input * 1.25,
  cacheRead,
});

export const DEFAULT_PRICES: ModelPrice[] = [
  p('claude-fable-5-2', 8, 40, 0.2),
  p('claude-mythos-5-2', 8, 40, 0.2),
  p('claude-fable-5-1', 10, 50),
  p('claude-mythos-5-1', 10, 50),
  p('claude-fable-5', 10, 50),
  p('claude-mythos-5', 10, 50),
  p('claude-opus-5-5', 4, 20, 0.2),
  p('claude-opus-5', 5, 25),
  p('claude-opus-4-8', 5, 25),
  p('claude-opus-4-7', 5, 25),
  p('claude-opus-4-6', 5, 25),
  p('claude-opus-4-5', 5, 25),
  p('claude-opus-4', 15, 75),
  p('claude-sonnet-5-5', 2, 10, 0.1),
  p('claude-sonnet-5', 2, 10),
  p('claude-sonnet-4', 3, 15),
  p('claude-haiku-5-5', 0.1, 0.5),
  p('claude-haiku-4-5', 1, 5),
  p('claude-3-5-haiku', 0.8, 4),
];

let prices: ModelPrice[] = DEFAULT_PRICES;

/** Đổi bảng giá đang dùng (server gọi khi đọc / lưu data/pricing.json) */
export function setPrices(list: ModelPrice[]): void {
  prices = list;
}

export function getPrices(): ModelPrice[] {
  return prices;
}

export interface Tokens {
  in: number;
  out: number;
  cw5: number;
  cw1: number;
  cr: number;
}

/** Giá của model: tiền tố dài nhất khớp được ("opus-5-5" thắng "opus-5") */
export function priceOf(model: string): ModelPrice | null {
  const id = model.endsWith(' fast') ? model.slice(0, -5) : model;
  let best: ModelPrice | null = null;
  for (const price of prices) {
    if (price.model && id.startsWith(price.model) && (!best || price.model.length > best.model.length)) best = price;
  }
  return best;
}

/** Chi phí ước tính (USD); null = model không có trong bảng giá */
export function estimateCost(model: string, t: Tokens): number | null {
  const price = priceOf(model);
  if (!price) return null;
  const usd =
    (t.in * price.input + t.cw5 * price.cacheWrite + t.cw1 * price.input * 2 + t.cr * price.cacheRead + t.out * price.output) /
    1_000_000;
  // Fast mode tính gấp đôi
  return model.endsWith(' fast') ? usd * 2 : usd;
}

/** "claude-opus-5-5" → "Opus 5.5", "claude-haiku-4-5-20251001" → "Haiku 4.5" */
export function modelLabel(model: string): string {
  const fast = model.endsWith(' fast');
  const id = (fast ? model.slice(0, -5) : model).replace(/-\d{8}$/, '');
  const m = /^claude-([a-z]+)-(\d+(?:-\d+)?)$/.exec(id) ?? /^claude-(\d+(?:-\d+)?)-([a-z]+)$/.exec(id);
  if (!m) return model;
  const [family, version] = /^\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
  const name = `${family[0].toUpperCase()}${family.slice(1)} ${version.replace('-', '.')}`;
  return fast ? `${name} (fast)` : name;
}
