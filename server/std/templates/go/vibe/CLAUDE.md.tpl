# {{repoName}}

## Stack
- Go (REST API) (Go 1.23), Go

## Lệnh
- Chạy dev: `go run ./cmd/api`
- Build: `go build ./...`
- Test: `go test ./...`
- Lint: `golangci-lint run`

## Cấu trúc
- `cmd/api/` main.go
- `internal/`
- `pkg/` Thư viện dùng lại được
- `migrations/`
- `go.mod`

## Quy tắc
- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code
- Code nội bộ để trong internal/, chỉ thứ dùng lại mới vào pkg/
- Truyền context.Context làm tham số đầu
- Trả lỗi bằng fmt.Errorf("...: %w", err), không panic
- Không commit .env, không sửa bin/

## Khi xong việc
- Chạy test và lint, sửa hết lỗi rồi mới báo xong