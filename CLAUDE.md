# web-tool

Bộ công cụ chạy trên web để phát triển phần mềm trên chính máy mình. Tool hiện có: **Terminal** (shell trong trình duyệt, tối ưu cho chạy Claude Code trên nhiều repo).

## Stack
- React 19 + Vite, TypeScript (frontend, `src/`)
- Node + Express 5 + ws + node-pty, chạy bằng tsx (server, `server/`)
- Không có thư viện state, router hay UI kit: React thuần + CSS thuần

## Lệnh
- Chạy dev: `npm run dev` (server 3001 + giao diện http://localhost:5180)
- Build: `npm run build` (tsc --noEmit rồi vite build)
- Test: `npm test` (node --test, chạy các file server/**/*.test.ts)
- Kiểm tra kiểu: `npm run typecheck`
- Dịch vụ nền cổng 3100: `npm run service <install|update|restart|logs>`
- Chưa có lint

## Cấu trúc
- `server/` API Express + WebSocket terminal; `server/std/` Chuẩn hoá repo (có mẫu trong `server/std/templates/`)
- `src/tools/<tên-tool>/` mỗi tool một thư mục, khai báo ở `src/tools/index.ts`
- `src/tools/terminal/` tool Terminal; màn con ở `std/`, `log/`, `report/`
- `src/components/` component dùng chung giữa các tool
- `shared/` code dùng cả server lẫn giao diện
- `data/` dữ liệu chạy (repo đã lưu, cài đặt, token), không đưa vào git
- `scripts/` dịch vụ nền macOS, nhập theme; `docker/` file cho image

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- Component dạng function + hooks; gọi API qua file `api.ts`/`repos.ts`/`review.ts` của từng màn, không fetch rải rác trong component
- Server chỉ nghe loopback; mọi route `/api` đi qua `apiGuard` (`server/security.ts`), không nới điều kiện này (ngoại lệ duy nhất: Truy cập từ xa có JWT Cloudflare Access, `server/remoteAccess.ts`)
- Gọi git/lệnh ngoài bằng `execFile` với mảng tham số, không ghép chuỗi qua shell
- Chữ trên giao diện và comment viết tiếng Việt
- Không commit `.env`, `data/`, `dist/`
- Đang sửa chính repo này từ trong tool: chạy `claude` ở bản dịch vụ 3100, không ở `npm run dev` (server khởi động lại sẽ giết phiên)

## Khi xong việc
- Chạy `npm run typecheck` và `npm test`, sửa hết lỗi rồi mới báo xong
