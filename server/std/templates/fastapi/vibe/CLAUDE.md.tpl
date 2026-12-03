# {{repoName}}

## Stack
- Python FastAPI (Python 3.12 · FastAPI), Python

## Lệnh
- Chạy dev: `uvicorn app.main:app --reload`
- Build: `—`
- Test: `pytest`
- Lint: `ruff check . && mypy app`

## Cấu trúc
- `app/`
- `alembic/`
- `tests/`
- `pyproject.toml`

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- Router mỏng, nghiệp vụ trong services/
- Schema Pydantic tách khỏi model SQLAlchemy
- Migration bằng alembic revision --autogenerate
- Không commit .env, không sửa __pycache__/

## Khi xong việc
- Chạy test và lint, sửa hết lỗi rồi mới báo xong