# CODING CONVENTIONS

## Cấu trúc thư mục

- Tool mới: `src/tools/<tên-tool>/`, khai báo trong `src/tools/index.ts`.
- Màn con lớn của một tool: thư mục riêng gồm `api.ts` (gọi server), `<Tên>View.tsx`, `<tên>.css`.
- Server: mỗi nhóm API một file `server/<nhóm>.ts` export `create<Nhóm>Router()`, gắn trong `server/index.ts`. Chức năng lớn thì thành thư mục (`server/std/`).
- Code dùng cả hai phía để trong `shared/`.

## Đặt tên

- Component và file component: `PascalCase.tsx`. Module khác: `camelCase.ts`.
- Import kèm đuôi `.ts`/`.tsx` (ESM, tsx).
- Class CSS ngắn theo tiền tố của màn: `sr-` (Chuẩn hoá repo), `tk` (modal/nút chung)… Không dùng CSS module hay CSS-in-JS.
- Khoá `localStorage`: `web-tool.<khu>.<tên>`.
- Chữ trên giao diện, thông báo lỗi và comment viết tiếng Việt, câu ngắn.

## Xử lý lỗi

- Server trả lỗi dạng `{ error: string }` với mã HTTP đúng nghĩa (400 sai đầu vào, 403 bị chặn, 404 không thấy, 409 xung đột như repo đang dở, 500 còn lại).
- Giao diện gọi API qua hàm `request` trong `api.ts`, lỗi ném `ApiError` (có `status`, `data`); component bắt và hiện ngay tại chỗ, không nuốt lỗi.
- Thao tác ghi lên repo người dùng phải hoàn tác được khi hỏng giữa chừng (xem `server/std/apply.ts`).
- Ghi `localStorage` bọc `try/catch`: không ghi được thì bỏ qua.
- Lệnh ngoài luôn qua `execFile` với mảng tham số và timeout.

## Test

- `npm test`: `node --test` qua tsx, file `server/**/*.test.ts`. Hiện có `server/std/std.test.ts`, `server/parallel/parallel.test.ts`, `give.test.ts` (PRD, Jira), `split.test.ts` (yêu cầu nhiều việc), `review.test.ts` (Review diff), `server/harness/harness.test.ts` (quy trình, script hook), `server/preview/preview.test.ts` (proxy, source map, Kiểm tra UI), `server/preview/annotations.test.ts` (góp ý khoanh vùng), `server/remoteAccess.test.ts` (truy cập từ xa, khoá RSA giả thay Cloudflare), `server/claudeData/claudeData.test.ts` (đồng bộ dữ liệu Claude CLI, dùng `CLAUDE_CONFIG_DIR` trỏ vào `~/.claude` giả, rclone giả cho Google Drive). Pty, `claude -p`, fetch Jira và phiên terminal đều thay bằng bản giả, không chạy claude thật.
- Server http / websocket mở trong test phải đóng hết ở `after` (kể cả socket đã nâng cấp), không thì `npm test` treo.
- Test tạo repo git tạm trong thư mục tạm, không đụng repo thật.
- Tên test ghi mã task/luật (vd. `STD-05 …`) để truy ngược về `docs/tasks/`.
- Chưa có test cho giao diện; trước khi báo xong chạy thêm `npm run typecheck`.
