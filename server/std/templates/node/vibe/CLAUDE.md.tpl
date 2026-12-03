# {{repoName}}

## Stack
- Node.js + Express (Node 22 · Express 5), TypeScript

## Lệnh
- Chạy dev: `npm run dev`
- Build: `npm run build`
- Test: `npm test`
- Lint: `npm run lint`

## Cấu trúc
- `src/`
- `tests/` Jest + Supertest
- `.env.example`

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- Route → controller → service → repository, không gọi DB trong controller
- Validate request bằng zod ở middleware
- Lỗi ném AppError, xử lý tập trung ở errorHandler
- Không commit .env, không sửa dist/

## Khi xong việc
- Chạy test và lint, sửa hết lỗi rồi mới báo xong