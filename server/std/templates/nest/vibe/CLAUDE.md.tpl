# {{repoName}}

## Stack
- NestJS (NestJS 11), TypeScript

## Lệnh
- Chạy dev: `npm run start:dev`
- Build: `npm run build`
- Test: `npm test`
- Lint: `npm run lint`

## Cấu trúc
- `src/`
- `test/` e2e
- `nest-cli.json`

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- Mỗi chức năng là 1 module: controller, service, dto, entity
- Validate bằng class-validator trong DTO
- Không truy cập repository từ controller
- Không commit .env, không sửa dist/

## Khi xong việc
- Chạy test và lint, sửa hết lỗi rồi mới báo xong