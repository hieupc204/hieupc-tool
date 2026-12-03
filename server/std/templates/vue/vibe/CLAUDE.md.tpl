# {{repoName}}

## Stack
- Vue 3 + Vite (Vue 3.5 · Pinia), TypeScript

## Lệnh
- Chạy dev: `npm run dev`
- Build: `npm run build`
- Test: `npx vitest run`
- Lint: `npm run lint`

## Cấu trúc
- `src/`
- `tests/`
- `vite.config.ts`

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- Dùng <script setup> + Composition API
- State chung để trong stores/ (Pinia)
- Gọi API qua services/
- Không commit .env, không sửa dist/

## Khi xong việc
- Chạy test và lint, sửa hết lỗi rồi mới báo xong