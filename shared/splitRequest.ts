// Yêu cầu nhiều việc ở terminal (mục 7, AGT-10): tách việc, gom việc trùng file, gợi ý số Agent.
// Thuần dữ liệu, dùng cả server (hook) lẫn giao diện (thẻ trong terminal).

export interface SplitItem {
  title: string;
  /** File dự kiến sửa (Claude đoán; rỗng = chưa biết) */
  files: string[];
}

export interface SplitPlan {
  /** Mỗi phần tử là một Agent: danh sách chỉ số việc (theo thứ tự xuất hiện) */
  agents: number[][];
  /** Số nhóm độc lập (việc trùng file chung một nhóm) = số Agent tối đa */
  groups: number;
  /** Có việc trùng file (lý do không cho N vượt số nhóm) */
  sharedFiles: string[];
}

const MIN_WORDS = 2;

/**
 * Tách nhanh bằng luật (chạy trong hook, phải xong ngay): dòng gạch đầu / đánh số, rồi dấu phẩy, chấm phẩy, "và".
 * Trả về [] nếu chỉ có một việc hoặc không chắc.
 */
export function quickSplit(prompt: string): string[] {
  const text = prompt.trim();
  if (text.length < 20 || text.length > 2000 || /^[/!#]/.test(text) || text.includes('```')) return [];
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const bullets = lines.filter((l) => /^([-*•]|\d+[.)])\s+/.test(l));
  let parts: string[];
  if (bullets.length >= 2 && bullets.length >= lines.length - 1) {
    parts = bullets.map((l) => l.replace(/^([-*•]|\d+[.)])\s+/, ''));
  } else if (lines.length > 1) {
    return [];
  } else {
    // Không tách trong ngoặc / nháy (vd. "đổi chữ 'a, b'")
    const outside = text.replace(/(["'“”`(][^"'“”`()]*["'“”`)])/g, (m) => m.replace(/[,;]/g, '\u0000'));
    parts = outside
      .split(/\s*[;,]\s*(?:và\s+|and\s+)?|\s+(?:và|and|rồi|sau đó|với lại)\s+(?=\p{L})/u)
      .map((p) => p.replace(/\u0000/g, ','));
  }
  parts = parts.map((p) => p.trim().replace(/[.。]+$/, '')).filter(Boolean);
  if (parts.length < 2 || parts.some((p) => p.split(/\s+/).length < MIN_WORDS)) return [];
  // Câu có động từ ở mỗi phần thì mới là việc riêng: phần quá ngắn (≤ 2 từ) thường là liệt kê đối tượng
  if (parts.filter((p) => p.split(/\s+/).length >= 3).length < 2) return [];
  return parts.slice(0, 12).map((p) => p.charAt(0).toUpperCase() + p.slice(1));
}

/** Gom việc dùng chung file vào một nhóm (union-find), nhóm xếp theo việc xuất hiện đầu */
export function groupByFiles(items: SplitItem[]): { groups: number[][]; sharedFiles: string[] } {
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const owner = new Map<string, number>();
  const shared = new Set<string>();
  items.forEach((it, i) => {
    for (const f of it.files) {
      const key = f.trim().toLowerCase();
      if (!key) continue;
      const o = owner.get(key);
      if (o === undefined) owner.set(key, i);
      else {
        shared.add(f.split('/').pop() ?? f);
        parent[find(i)] = find(o);
      }
    }
  });
  const map = new Map<number, number[]>();
  items.forEach((_, i) => {
    const r = find(i);
    if (!map.has(r)) map.set(r, []);
    map.get(r)!.push(i);
  });
  const groups = [...map.values()].sort((a, b) => a[0] - b[0]);
  return { groups, sharedFiles: [...shared] };
}

/** Số Agent gợi ý: min(số nhóm, tối đa), ít nhất 2 */
export function suggestAgents(groups: number, maxAgents: number): number {
  return Math.max(2, Math.min(groups, maxAgents));
}

/**
 * Chia nhóm cho N Agent. Nhóm nhiều hơn N thì dồn nhóm nhỏ nhất (gặp sau) vào Agent đang ít việc nhất.
 * Agent đánh số theo việc xuất hiện đầu. N bị kẹp trong [1, số nhóm].
 */
export function planAgents(items: SplitItem[], n: number): SplitPlan {
  const { groups, sharedFiles } = groupByFiles(items);
  const target = Math.max(1, Math.min(n, groups.length));
  const buckets = groups.map((g) => [...g]);
  while (buckets.length > target) {
    // Nhóm nhỏ nhất, bằng nhau thì lấy nhóm gặp sau
    let small = 0;
    buckets.forEach((b, i) => {
      if (b.length <= buckets[small].length) small = i;
    });
    const [moved] = buckets.splice(small, 1);
    let into = 0;
    buckets.forEach((b, i) => {
      if (b.length < buckets[into].length) into = i;
    });
    buckets[into] = [...buckets[into], ...moved].sort((a, b) => a - b);
  }
  buckets.sort((a, b) => a[0] - b[0]);
  return { agents: buckets, groups: groups.length, sharedFiles };
}

/** Ước tính (phút) cho thẻ: mỗi việc ~6 phút; song song tính theo Agent nhiều việc nhất */
export const PER_ITEM_MIN = 6;
export function estimate(plan: SplitPlan, items: number) {
  return {
    normal: { minutes: items * PER_ITEM_MIN, reviews: 1 },
    parallel: { minutes: Math.max(...plan.agents.map((a) => a.length)) * PER_ITEM_MIN + 2, reviews: plan.agents.length },
  };
}
