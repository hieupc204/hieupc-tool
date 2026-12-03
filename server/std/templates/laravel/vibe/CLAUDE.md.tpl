# {{repoName}}

## Stack
- PHP Laravel (Laravel 11), PHP

## Lệnh
- Chạy dev: `php artisan serve`
- Build: `—`
- Test: `php artisan test`
- Lint: `./vendor/bin/pint --test`

## Cấu trúc
- `app/`
- `routes/` web.php, api.php
- `database/migrations/`
- `resources/views/`
- `tests/Feature/`

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- Validate bằng FormRequest
- Nghiệp vụ trong app/Services, controller mỏng
- Dùng Eloquent resource để trả JSON
- Không commit .env, không sửa vendor/

## Khi xong việc
- Chạy test và lint, sửa hết lỗi rồi mới báo xong