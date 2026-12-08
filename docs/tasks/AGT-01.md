# AGT-01: Nền: quản lý Agent, pty và worktree

**Tài liệu:** mục 12 trong `DOCS_AGENT_SONG_SONG_VA_QUY_TRINH.md`  
**Phụ thuộc:** -

## Việc cần làm
Tiến trình nền tạo/dừng Agent: git worktree + nhánh riêng, mở pty, chạy claude --model, gửi /task. Phát sự kiện agent.updated, agent.output qua WebSocket.

## Tiêu chí nghiệm thu
- [ ] Tạo 2 Agent cùng lúc, mỗi Agent một worktree khác nhau
- [ ] Dừng Agent thì pty đóng, worktree còn nguyên
- [ ] Trạng thái Agent khôi phục được sau khi tải lại trang

## Lưu ý
- Giữ nguyên layout 3 cột, xem mục 0 của tài liệu.
- Đối chiếu giao diện với `ui/web-tool-mockup.html` và ảnh trong `anh/`.
