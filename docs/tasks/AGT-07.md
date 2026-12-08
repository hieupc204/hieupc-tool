# AGT-07: Quy trình (harness): engine + hook

**Tài liệu:** mục 8.1, 8.3, 8.4 trong `DOCS_AGENT_SONG_SONG_VA_QUY_TRINH.md`  
**Phụ thuộc:** AGT-01

## Việc cần làm
Đọc .webtool/harness.json, điều khiển Agent qua các bước, giữ cổng "Bạn duyệt", cài 6 hook vào .claude/settings.json, áp giới hạn.

## Tiêu chí nghiệm thu
- [ ] Agent dừng ở bước Bạn duyệt cho tới khi người dùng bấm
- [ ] Hook Stop chặn khi test đỏ và đếm số lần tự sửa
- [ ] Vượt thời gian hoặc token thì Agent dừng và báo Lỗi
- [ ] Chạy được cả với phiên chính (1 Agent)

## Lưu ý
- Giữ nguyên layout 3 cột, xem mục 0 của tài liệu.
- Đối chiếu giao diện với `ui/web-tool-mockup.html` và ảnh trong `anh/`.
