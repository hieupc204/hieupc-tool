# UI GUIDE

## Màu và chữ

Token màu khai báo ở đầu `src/styles.css`, chỉ có giao diện tối. Dùng biến, không viết mã màu mới nếu đã có token phù hợp.

| Token | Dùng cho |
|---|---|
| `--bg` `#211f26` | Nền vùng terminal |
| `--side` `#18171c` | Sidebar trái, thanh tab, status bar |
| `--panel` `#1c1b21` | Panel phải, cột phải của modal |
| `--card` `#26242d` | Thẻ, nút phụ, hover |
| `--line` / `--line2` | Đường kẻ / viền control |
| `--ink` / `--mute` / `--dim` | Chữ chính / phụ / mờ |
| `--acc` `#8b7cf6` (nền `--accbg`) | Màu nhấn duy nhất: đang chạy, đang chọn, toggle bật, nút chính |
| `--ok` | Xong, file mới |
| `--wait` (nền `--waitbg`) | Chờ người dùng, file sửa |
| `--err` | Lỗi, file xoá |
| `--ref` | Link, tên nhánh, commit, file chuyển chỗ |

Chữ: Inter 13px/1.5 cho giao diện; `--mono` (JetBrains Mono) cho đường dẫn, lệnh, code, tên nhánh. Tiêu đề modal ~15px đậm, chú thích 11.5–12px màu `--mute`.

Ba trạng thái file thống nhất mọi nơi: xanh lá = mới, vàng = sửa, đỏ = xoá, xanh dương = chuyển chỗ.

## Component dùng chung

- `src/components/SettingsModal.tsx` — modal Cài đặt có ô tìm kiếm, chia mục.
- `src/components/Fireworks.tsx` — pháo hoa khi agent xong.
- `src/tools/terminal/FileModal.tsx` — popup xem file / diff (Shiki, theme Dark+), mở bằng `createPortal` vào `document.body`.
- `src/tools/terminal/FileTree.tsx` — cây thư mục có màu trạng thái git, lọc "chỉ file thay đổi".
- `src/tools/terminal/icons.ts` — icon file / thư mục theo ngôn ngữ.
- Lớp CSS dùng lại: `.ib` (nút icon, `src/styles.css`); `.tko` + `.tkm` (nền mờ + hộp modal), `.tkh` (đầu modal), `.tkbtn` (nút phụ), `.chip` (lọc) khai báo trong `src/tools/terminal/log/log.css` và được Log phiên, Báo cáo, Chuẩn hoá repo dùng chung; `.tkseg` (nút chia đoạn) và `.sr-pri` (nút chính) ở `std/std.css`.
- Modal đóng bằng Esc, nút ✕ và bấm ra nền mờ.

## Trạng thái rỗng, tải, lỗi

- **Tải:** chữ ngắn tại chỗ ("Đang quét…", "Đang áp dụng…"); nút đang chạy thì `disabled` và đổi chữ. Không dùng spinner toàn màn.
- **Rỗng:** một dòng giải thích + việc cần làm tiếp, căn giữa màu `--dim` (vd. "Chưa lưu repo nào. Thêm repo ở sidebar trước.").
- **Lỗi:** hiện ngay trong khối đang thao tác (nền đỏ nhạt, chữ hồng), giữ nguyên câu lỗi từ server. Lỗi cần người dùng chọn (vd. repo đang dở) thì hiện kèm nút hành động.
- **Kết quả thao tác lâu / ghi dữ liệu:** thông báo nổi ở dưới màn hình (xanh = xong, đỏ = lỗi), tự ẩn, bấm để đóng; chi tiết vẫn nằm trong màn.
