# {{repoName}}

## Stack
- ASP.NET Core Web API (.NET 8 · Clean Architecture), C#

## Lệnh
- Chạy dev: `dotnet run --project src/App.Api`
- Build: `dotnet build`
- Test: `dotnet test`
- Lint: `dotnet format --verify-no-changes`

## Cấu trúc
- `App.sln`
- `src/`
- `tests/`
- `Directory.Build.props` Phiên bản, analyzer dùng chung

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- Controller chỉ gọi service ở Application, không gọi DbContext trực tiếp
- Mỗi tầng 1 project: Api → Application → Domain ← Infrastructure
- Migration EF Core tạo bằng dotnet ef, không sửa tay file đã chạy
- Không commit .env, không sửa bin/, obj/

## Khi xong việc
- Chạy test và lint, sửa hết lỗi rồi mới báo xong