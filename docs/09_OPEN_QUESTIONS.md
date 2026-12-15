# OPEN QUESTIONS

## Câu hỏi

- Có cần lint (ESLint/Biome) không? Hiện chỉ có `tsc --noEmit`.
- Có viết test cho giao diện (Vitest + Testing Library) không, hay chỉ test server?
- Ngoài Terminal, tool tiếp theo là gì? (`src/tools/index.ts` đã sẵn chỗ thêm.)
- Chuẩn hoá repo, luật 4 mới kiểm tra lệnh có tồn tại, chưa chạy thật; luật 11 đếm endpoint theo ước lượng. Có cần làm chính xác hơn?
- Có cần giao diện sáng không? Token màu hiện chỉ có bản tối.

## Giả định tạm

- Chỉ một người dùng, trên máy của chính họ; tin cậy dựa vào loopback + Origin, không có đăng nhập.
- macOS là môi trường chính (LaunchAgent, Spotlight); Docker là phương án phụ.
- Dữ liệu ít, lưu file JSON trong `data/` là đủ, chưa cần database.
- Mọi chữ trên giao diện là tiếng Việt.

## Đồng bộ dữ liệu Claude CLI giữa các máy (CDS)

Câu hỏi, mỗi câu kèm giả định tạm dùng khi chưa có trả lời:

- **Mã hoá gói?** Log phiên chứa nguyên văn hội thoại (có thể có token, mật khẩu đã dán) và nằm trong thư mục mây. Giả định: chưa mã hoá, giao diện cảnh báo rõ trước khi xuất lần đầu.
- **Xuất đầy đủ mỗi lần hay chỉ phần thay đổi?** Giả định: đầy đủ (repo web-tool khoảng 159 MB trước nén). Trong thư mục đồng bộ giữ 3 gói mới nhất mỗi máy, gói cũ hơn tự xoá.
- **Đổi đường dẫn tới đâu?** Giả định: chỉ đổi đường dẫn gốc của repo (cũ → mới), khớp đúng tiền tố và theo sau là `/`, `"` hoặc hết chuỗi. Đường dẫn home khác (`/Users/a` → `/Users/b`) chưa đổi.
- **Phiên trùng mã ở hai máy thì giữ bản nào?** Giả định: một file là phần đầu của file kia (`.jsonl` chỉ ghi thêm) thì lấy file dài hơn. Nếu hai bên đã rẽ nhánh thì giữ bản có `timestamp` cuối mới hơn, bản kia lưu thành `<phiên>.jsonl.conflict-<máy>`.
- **Memory trùng tên khác nội dung?** Giả định: giữ bản trên máy, bản nhập lưu thành `<tên>.imported.md`, xem trước liệt kê để người dùng tự gộp.
- **Có nhập cờ tin thư mục (`hasTrustDialogAccepted`) và `mcpServers` không?** Giả định: không nhập cờ tin (máy mới phải tự xác nhận). `allowedTools` nhập theo kiểu hợp. `mcpServers` chỉ thêm server chưa có, không ghi đè. Bỏ các trường thống kê `last*`.
- **`.claude/settings.local.json`?** File này chứa hook của Quy trình, có đường dẫn tuyệt đối. Giả định: chỉ gộp `permissions`, bỏ `hooks` (Quy trình tự sinh lại trên máy mới). `CLAUDE.local.md`: chưa có thì ghi, đã có mà khác thì ghi `CLAUDE.local.imported.md`.
- **Đang có `claude` chạy trong repo khi nhập?** Claude ghi `~/.claude.json` và `history.jsonl` liên tục, ghi chồng sẽ mất dữ liệu. Giả định: chặn nhập (409) khi còn phiên terminal hay Agent của repo đang chạy `claude`.
- **Tự nhập khi thấy gói mới?** Giả định: không, màn chỉ liệt kê gói của các máy, người dùng bấm Xem trước rồi Nhập.
- **Google Drive dùng rclone hay Drive API?** Đã chốt: rclone (người dùng tự `rclone config`, web-tool không giữ token Google). Giả định: dùng remote kiểu `drive` đầu tiên nếu không chọn; gói > vài trăm MB tải lên lâu, chưa có thanh tiến độ theo %, chỉ có chữ bước đang làm.
- **Đăng nhập rclone bị Google chặn** (client dùng chung của rclone hay dính `rate_limit_exceeded`). Đã thêm cách chuyển bằng file làm cách chính; rclone giữ làm tuỳ chọn, ổn định khi người dùng tự tạo OAuth client.
- **Claude ở repo khác đang chạy khi nhập?** `~/.claude.json` là file chung, claude ở repo khác có thể ghi đè bằng bản nó đang giữ. Giả định: chỉ chặn khi repo (và worktree của nó) có claude chạy; mục cài đặt được đọc lại ngay trước khi ghi. Nếu quyền vừa nhập bị mất thì nhập lại.
