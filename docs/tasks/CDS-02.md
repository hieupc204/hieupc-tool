# CDS-02: Nhập gói vào máy khác

**Tài liệu:** mục "Đồng bộ dữ liệu Claude CLI" trong `docs/01_ARCHITECTURE.md`; giả định ở `docs/09_OPEN_QUESTIONS.md` (CDS)  
**Phụ thuộc:** CDS-01

## Việc cần làm
Xem trước rồi nhập gói: đổi đường dẫn repo cũ → mới, gộp vào `~/.claude` không ghi đè, sao lưu + journal, hoàn tác lần nhập gần nhất.

## Tiêu chí nghiệm thu
- [x] Phiên vào đúng thư mục mã hoá của đường dẫn mới, `cwd` đã đổi, `file-history` giữ nguyên
- [x] Phiên trùng mã: dài hơn thì lấy; rẽ nhánh thì bản mới hơn thắng, bản kia lưu `.conflict-<máy>`
- [x] Memory / `CLAUDE.local.md` khác thì lưu `.imported.md`; quyền, MCP, lịch sử lấy hợp, bỏ trùng
- [x] Gói sai checksum, có symlink hay đường dẫn thoát ra ngoài bị từ chối
- [x] Hỏng giữa chừng tự hoàn tác; Hoàn tác bỏ qua file claude đã ghi tiếp
- [x] Repo đang có claude chạy thì chặn nhập (409)
