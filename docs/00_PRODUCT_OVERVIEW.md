# PRODUCT OVERVIEW

## Mục tiêu

Một trang web chạy trên chính máy lập trình viên, gom các công cụ hay dùng khi làm việc với nhiều repo và AI agent. Tool đầu tiên là **Terminal**: mở shell đăng nhập của máy ngay trong trình duyệt, theo dõi Claude Code đang làm gì, xem thay đổi và chi phí token mà không phải chuyển qua lại giữa nhiều cửa sổ.

## Người dùng

- Một người, trên máy của chính họ (macOS là chính, có bản Docker).
- Làm việc song song trên nhiều repo, chạy nhiều phiên `claude` cùng lúc.

## Phạm vi

- Terminal nhiều tab, chia đôi màn hình, theme, giữ phiên khi tải lại trang.
- Danh sách repo đã lưu ở sidebar, worktree, đổi nhánh.
- Panel phải: Agent (tiến độ việc của Claude qua hook), Thay đổi (diff git), Cây thư mục; popup xem file/diff.
- Log phiên Claude Code, Báo cáo token theo ngày/tháng/năm, bảng giá token.
- Chuẩn hoá repo: quét lớp "vibe" (CLAUDE.md, `.claude/`, `docs/`), chấm điểm, áp dụng theo mẫu stack trên nhánh riêng.
- Chạy nền bằng LaunchAgent (cổng 3100) hoặc Docker (cổng 3001).

## Ngoài phạm vi

- Dùng nhiều người, đăng nhập, phân quyền.
- Truy cập từ máy khác qua mạng: server cố ý chỉ nghe loopback.
- Thay thế IDE (không có trình sửa code).
