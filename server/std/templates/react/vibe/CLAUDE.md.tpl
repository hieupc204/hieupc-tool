# {{repoName}}

## Stack
- React + Vite (React 19 · Vite 6), TypeScript

## Lệnh
- Chạy dev: `npm run dev`
- Build: `npm run build`
- Test: `npx vitest run`
- Lint: `npm run lint`

## Cấu trúc
- `src/` Mã nguồn
- `tests/` Vitest + Testing Library
- `public/` Ảnh, favicon
- `vite.config.ts`
- `.env.example` Biến môi trường mẫu, không chứa giá trị thật

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- Component dạng function + hooks, không dùng class component
- Gọi API qua src/services/api-client.ts, không fetch trực tiếp trong component
- Mỗi chức năng nằm trong src/features/<tên>/
- Không commit .env, không sửa dist/

## Khi xong việc
- Chạy test và lint, sửa hết lỗi rồi mới báo xong