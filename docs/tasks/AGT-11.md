# AGT-11: Review diff

**Tài liệu:** mục 10 trong `DOCS_AGENT_SONG_SONG_VA_QUY_TRINH.md`  
**Phụ thuộc:** AGT-01

## Việc cần làm
Overlay 3 cột: file, diff có bình luận theo dòng, kiểm tra + tóm tắt. Gửi bình luận cho Claude, khoá duyệt khi test đỏ.

## Tiêu chí nghiệm thu
- [ ] Bình luận đổi trạng thái Nháp → đang sửa → Đã sửa
- [ ] Duyệt & commit bị khoá khi test đỏ

## Lưu ý
- Giữ nguyên layout 3 cột, xem mục 0 của tài liệu.
- Đối chiếu giao diện với `ui/web-tool-mockup.html` và ảnh trong `anh/`.
