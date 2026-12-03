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
