# CDS-03: Màn Đồng bộ Claude

**Tài liệu:** mục "Đồng bộ dữ liệu Claude CLI" trong `docs/01_ARCHITECTURE.md`  
**Phụ thuộc:** CDS-01, CDS-02

## Việc cần làm
Nút "Đồng bộ Claude" ở đáy sidebar mở màn cho repo của tab đang chọn: dữ liệu máy này, chọn thư mục đồng bộ, xuất, danh sách gói các máy, xem trước, nhập, hoàn tác.

## Tiêu chí nghiệm thu
- [x] Cảnh báo dữ liệu nhạy cảm trước lần xuất đầu tiên
- [x] Việc chạy nền hiện tiến độ; đóng rồi mở lại màn vẫn thấy
- [x] Xem trước liệt kê từng file mới / cập nhật / xung đột, quyền và MCP sẽ thêm, số prompt
- [ ] Thử tay luồng xuất → nhập giữa hai máy thật
