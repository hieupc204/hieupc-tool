# Gói cho dev: Agent song song, quy trình, Review diff, Xem trước

## Cách dùng
1. Đọc `DOCS_AGENT_SONG_SONG_VA_QUY_TRINH.md` (mục 0 là các nguyên tắc không được phá).
2. Mở `ui/web-tool-mockup.html` bằng trình duyệt để bấm thử. Thêm `#demo` vào cuối đường dẫn để tự chạy demo PRD → Agent. Video: `anh/demo-prd-den-agent.mp4`.
3. Làm theo thứ tự `tasks/AGT-01` → `AGT-12`. Mỗi task ghi mục tài liệu liên quan, phụ thuộc và tiêu chí nghiệm thu.
4. Khi vibe code: đưa cho Claude Code file tài liệu, file task đang làm và ảnh màn tương ứng.

## Trong gói có gì
- `DOCS_AGENT_SONG_SONG_VA_QUY_TRINH.md`: mô tả đầy đủ.
- `ui/web-tool-mockup.html`: UI mẫu chạy được (một file).
- `ui/source/`: từng phần của mockup (x3 = Review/Xem trước/Song song, ts = Giao task, ra = panel Agent + quy trình, md = chọn model, mt = yêu cầu nhiều việc, demo = demo tự chạy). Chỉ để tham khảo.
- `anh/`: ảnh từng màn + video demo.
- `tasks/`: 12 task.

## Thứ tự task
| Task | Nội dung | Phụ thuộc |
|---|---|---|
| AGT-01 | Nền: quản lý Agent, pty và worktree | - |
| AGT-02 | Nút chức năng ở đầu panel phải | - |
| AGT-03 | Danh sách Agent trong panel Agent + tab terminal riêng | AGT-01 |
| AGT-04 | Màn Chạy song song + hàng chờ có phụ thuộc | AGT-01 |
| AGT-05 | Giao task: từ PRD | AGT-04 |
| AGT-06 | Giao task: từ Jira và docs/tasks | AGT-05 |
| AGT-07 | Quy trình (harness): engine + hook | AGT-01 |
| AGT-08 | Màn cấu hình quy trình (bản dễ hiểu) | AGT-07 |
| AGT-09 | Chọn model cho từng Agent | AGT-03, AGT-05 |
| AGT-10 | Yêu cầu nhiều việc ở terminal | AGT-04, AGT-07 |
| AGT-11 | Review diff | AGT-01 |
| AGT-12 | Xem trước trực tiếp | AGT-01 |

## Danh sách ảnh
- `anh/00-thanh-tab-loi-vao.png`
- `anh/00b-panel-thu-gon.png`
- `anh/01-review-diff.png`
- `anh/02-review-them-binh-luan.png`
- `anh/03-review-claude-da-sua.png`
- `anh/04-xem-truoc-desktop.png`
- `anh/05-xem-truoc-dien-thoai.png`
- `anh/06-xem-truoc-so-truoc-sau.png`
- `anh/07-xem-truoc-chon-phan-tu.png`
- `anh/08-song-song.png`
- `anh/09-song-song-xung-dot.png`
- `anh/11-giao-task-prd-chua-phan.png`
- `anh/12-giao-task-prd-dang-doc.png`
- `anh/13-giao-task-prd-ket-qua.png`
- `anh/14-giao-task-jira.png`
- `anh/15-sau-khi-giao.png`
- `anh/16-panel-agent-danh-sach.png`
- `anh/17-agent-url-002-terminal.png`
- `anh/18-agent-url-003-cho-ban.png`
- `anh/19-agent-url-005-hook-chan.png`
- `anh/20-quy-trinh-harness.png`
- `anh/20b-quy-trinh-luat-gioi-han.png`
- `anh/20c-quy-trinh-chon-nhanh.png`
- `anh/21-ve-phien-chinh.png`
- `anh/22-chon-model-the-agent.png`
- `anh/23-chon-model-khi-giao-task.png`
- `anh/24-chon-model-panel-agent.png`
- `anh/25-terminal-nhieu-viec-chon-cach-chay.png`
- `anh/26-terminal-doi-so-agent.png`
- `anh/27-terminal-da-tach-agent.png`
- `anh/28-agent-tach-tu-yeu-cau.png`
- `anh/29-terminal-chay-binh-thuong.png`
