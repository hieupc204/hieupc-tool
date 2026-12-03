# {{repoName}}

## Stack
- Python Django (Django 5 · DRF), Python

## Lệnh
- Chạy dev: `python manage.py runserver`
- Build: `—`
- Test: `python manage.py test`
- Lint: `ruff check .`

## Cấu trúc
- `config/` settings/, urls.py, wsgi.py
- `apps/`
- `templates/`
- `manage.py`
- `requirements.txt`

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- Mỗi chức năng 1 app trong apps/
- Logic nghiệp vụ trong services.py, không nhồi vào views
- Không sửa migration đã chạy, tạo migration mới
- Không commit .env, không sửa staticfiles/

## Khi xong việc
- Chạy test và lint, sửa hết lỗi rồi mới báo xong