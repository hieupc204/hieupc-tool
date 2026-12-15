# CDS-04: Nơi đồng bộ là link Google Drive

**Tài liệu:** mục "Đồng bộ dữ liệu Claude CLI" trong `docs/01_ARCHITECTURE.md`  
**Phụ thuộc:** CDS-01, CDS-02, CDS-03

## Việc cần làm
Màn Đồng bộ Claude nhận link thư mục Google Drive. Xuất / liệt kê / nhập gói đi qua rclone (`--drive-root-folder-id`), gói để tạm trong `data/claude-data-cache/`.

## Tiêu chí nghiệm thu
- [x] Lấy ID thư mục từ các dạng link Drive
- [x] Chưa cài rclone / chưa có remote / không vào được thư mục: báo rõ cách sửa, không lưu cài đặt
- [x] Tải gói lên trước, `.manifest.json` sau; trên Drive mỗi máy giữ 3 gói
- [x] Máy khác thấy gói, xem trước và nhập được; nhập xong xoá bản tải về
- [ ] Thử thật với một thư mục Drive và hai máy
