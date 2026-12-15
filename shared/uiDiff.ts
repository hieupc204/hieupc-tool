// Kiểm tra UI: chỗ khác giữa hai bản (Trước: bản thiết kế / nhánh gốc, Sau: bản đang làm) do người dùng tự khoanh.
// Mỗi chỗ là một vùng trên bản Trước và / hoặc chỗ tương ứng trên bản Sau, kèm ghi chú. Dùng ở giao diện (vẽ khung
// trên hai khung xem) và server (soạn tin cho Claude).

export interface Box {
  /** Toạ độ theo trang (px) */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface UiDiff {
  n: number;
  /** Ghi chú: khác gì */
  text: string;
  /** Chỗ ở bản Trước */
  a?: Box;
  /** Chỗ ở bản đang làm */
  b?: Box;
}

/** Một dòng cho tin gửi Claude; bên chưa khoanh để trống */
export function diffLine(d: UiDiff): string {
  const at = (b?: Box) => (b ? `x=${b.x} y=${b.y} ${b.w}×${b.h}` : '—');
  return `K${d.n} "${d.text}" · Trước ${at(d.a)} · Đang làm ${at(d.b)}`;
}
