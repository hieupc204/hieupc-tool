# CDS-05: Chuyển bằng file, không cần đăng nhập

**Tài liệu:** mục "Đồng bộ dữ liệu Claude CLI" trong `docs/01_ARCHITECTURE.md`  
**Phụ thuộc:** CDS-01, CDS-02

## Việc cần làm
Đăng nhập rclone với Google hay bị chặn. Thêm "Tải gói xuống" (trình duyệt tải file gói) và "Nhập từ file" (chọn / kéo file gói vào màn) để người dùng tự mang file qua Google Drive bằng trình duyệt đã đăng nhập.

## Tiêu chí nghiệm thu
- [x] Tải gói xuống ra một file `.tar.gz` tự chứa (manifest bên trong)
- [x] Nhập từ file: từ chối file không phải gói và gói của repo khác; xem trước rồi nhập như gói ở nơi đồng bộ
- [x] File tạm (tải xuống, hộp thư) tự dọn; nhập xong xoá bản trong hộp thư
- [x] Tên máy không đổi theo mạng (ComputerName của macOS)
- [ ] Thử thật: tải xuống ở máy A, đưa qua Drive, nhập ở máy B
