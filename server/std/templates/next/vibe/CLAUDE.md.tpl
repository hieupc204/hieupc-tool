# {{repoName}}

## Stack
- Next.js (App Router) (Next 15), TypeScript

## Lệnh
- Chạy dev: `npm run dev`
- Build: `npm run build`
- Test: `npx vitest run`
- Lint: `npm run lint`

## Cấu trúc
- `app/` Route theo thư mục
- `components/` UI dùng chung
- `features/` Logic theo chức năng
- `server/` Truy cập DB, action, chỉ chạy server
- `lib/` Tiện ích

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- Mặc định Server Component, chỉ thêm "use client" khi cần state hoặc event
- Gọi DB và secret chỉ trong server/ hoặc route handler
- Không import server/ vào component client
- Không commit .env, không sửa .next/

## Khi xong việc
- Chạy test và lint, sửa hết lỗi rồi mới báo xong