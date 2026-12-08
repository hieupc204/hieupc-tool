# AGT-04: Màn Chạy song song + hàng chờ có phụ thuộc

**Tài liệu:** mục 5 trong `DOCS_AGENT_SONG_SONG_VA_QUY_TRINH.md`  
**Phụ thuộc:** AGT-01

## Việc cần làm
Bảng thẻ Agent, cảnh báo trùng file, hàng chờ. Lấy task từ hàng chờ khi còn chỗ và hết phụ thuộc.

## Tiêu chí nghiệm thu
- [ ] Task phụ thuộc chỉ chạy sau khi task nền đã gộp
- [ ] Cảnh báo hiện khi 2 Agent chưa gộp cùng sửa một file
- [ ] "Mở terminal" chuyển sang tab của Agent

## Lưu ý
- Giữ nguyên layout 3 cột, xem mục 0 của tài liệu.
- Đối chiếu giao diện với `ui/web-tool-mockup.html` và ảnh trong `anh/`.
