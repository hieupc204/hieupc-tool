# AGT-05: Giao task: từ PRD

**Tài liệu:** mục 6.1 trong `DOCS_AGENT_SONG_SONG_VA_QUY_TRINH.md`  
**Phụ thuộc:** AGT-04

## Việc cần làm
Overlay Giao task, tab Từ PRD: chọn file, gọi claude -p trả JSON Task[], hiện danh sách theo FR, chi tiết, lưu docs/tasks, giao cho Agent.

## Tiêu chí nghiệm thu
- [ ] JSON sai schema thì báo lỗi, không hiện danh sách dở
- [ ] Không ghi file nào trước khi bấm lưu hoặc giao
- [ ] Task đã có / đang chạy được đánh dấu, không giao trùng

## Lưu ý
- Giữ nguyên layout 3 cột, xem mục 0 của tài liệu.
- Đối chiếu giao diện với `ui/web-tool-mockup.html` và ảnh trong `anh/`.
