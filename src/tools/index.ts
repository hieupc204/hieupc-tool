import type { ComponentType } from 'react';
import { TerminalTool } from './terminal/TerminalTool.tsx';

export interface ToolDefinition {
  id: string;
  name: string;
  /** Ký hiệu ngắn hiển thị ở sidebar */
  icon: string;
  description: string;
  /** `active` = tool đang được hiển thị (tool vẫn được giữ mount khi ẩn) */
  component: ComponentType<ToolProps>;
  /** Tool mở sẵn khi vào trang */
  isDefault?: boolean;
  /** Tool vẽ menu con dưới mục của nó ở sidebar (vd. Terminal: danh sách repo) */
  hasSubmenu?: boolean;
}

export interface ToolProps {
  active: boolean;
  /** Chỗ dưới mục menu của tool ở sidebar, để tool vẽ menu con (qua portal); null = chưa có */
  navSlot: HTMLElement | null;
  /** Chỗ ở đáy sidebar (chỉ có khi tool đang được chọn), vd. để đặt nút Cài đặt */
  footSlot: HTMLElement | null;
  /** Sidebar của app đang hiện hay không, và cách bật/tắt nó từ trong tool */
  sidebarOpen: boolean;
  onSidebarOpen: (open: boolean) => void;
}

// Thêm tool mới: tạo thư mục trong src/tools/<ten-tool>/ rồi khai báo vào đây.
export const tools: ToolDefinition[] = [
  {
    id: 'terminal',
    name: 'Terminal',
    icon: '>_',
    description: 'Kết nối shell trên máy và gõ lệnh ngay trong trình duyệt',
    component: TerminalTool,
    isDefault: true,
    hasSubmenu: true,
  },
];
