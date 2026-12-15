// Góp ý khoanh vùng trên màn Xem trước (AGT-13): kiểu dữ liệu và hằng số dùng chung server + giao diện.

export const DEVICE_WIDTHS = [390, 820, 1280] as const;
export type DeviceWidth = (typeof DEVICE_WIDTHS)[number];
export const DEVICE_NAMES: Record<DeviceWidth, string> = { 390: 'Điện thoại', 820: 'Tablet', 1280: 'Desktop' };

/** d nháp · s đã gửi, Claude đang sửa · f đã sửa */
export type AnnotationStatus = 'd' | 's' | 'f';

export interface Annotation {
  id: number;
  /** Số hiển thị trên khung, đánh lại khi xoá */
  n: number;
  route: string;
  /** Thiết bị lúc vẽ */
  w: DeviceWidth;
  /** Toạ độ theo px của trang thật (đã cộng phần cuộn) */
  x: number;
  y: number;
  wd: number;
  ht: number;
  text: string;
  tags: string[];
  /** Component trong vùng: "UrlTable · src/pages/UrlTable.tsx:73" */
  els: string[];
  /** Phần tử HTML trong vùng (cho trang không phải React): 'select#UrlType.form-select "Landing Page"' */
  dom?: string[];
  st: AnnotationStatus;
  /** Tên đích đã gửi: "Phiên chính" hoặc mã task Agent */
  target?: string;
  /** Phiên terminal đã nhận góp ý */
  session?: string;
  /** Ảnh chụp vùng, đường dẫn tương đối với repo */
  shot?: string;
  reply?: string;
  /** Các lượt trước khi người dùng thấy chưa ổn: câu trả lời của Claude, góp ý thêm (theo thứ tự) */
  thread?: { who: 'claude' | 'me'; text: string }[];
  /** Số # lúc gửi (để khớp câu trả lời dù sau đó số hiển thị đổi) */
  sentN?: number;
  createdAt: number;
  sentAt?: number;
  fixedAt?: number;
}

/** Nhãn nhanh trong ô góp ý */
export const TAGS = ['Lệch / căn lề', 'Khoảng cách', 'Chữ / font', 'Màu sắc', 'Bị tràn / cắt chữ', 'Thiếu nội dung'];
