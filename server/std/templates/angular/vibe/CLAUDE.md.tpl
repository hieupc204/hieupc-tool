# {{repoName}}

## Stack
- Angular (Angular 19 · standalone), TypeScript

## Lệnh
- Chạy dev: `ng serve`
- Build: `ng build`
- Test: `ng test --watch=false`
- Lint: `ng lint`

## Cấu trúc
- `src/app/`
- `src/environments/`
- `angular.json`

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- Dùng standalone component, không tạo NgModule mới
- Service gọi API để trong core/ hoặc features/<f>/data-access
- Dùng signal cho state cục bộ
- Không commit .env, không sửa dist/

## Khi xong việc
- Chạy test và lint, sửa hết lỗi rồi mới báo xong