# API CONTRACT

## Quy ước chung

- Server chỉ nghe `127.0.0.1` (cổng 3001, dịch vụ nền 3100). Dev thì Vite (5180) proxy `/api` và `/ws`.
- Mọi route `/api/*` qua `apiGuard`: Host phải là loopback; yêu cầu ghi (khác GET/HEAD) bắt buộc có header `Origin` loopback. Sai thì `403 { error }`.
- Body và kết quả là JSON. Lỗi luôn có dạng `{ "error": "<câu tiếng Việt>" }`, có thể kèm trường thêm (vd. `dirty` khi 409).
- Không có xác thực người dùng: tin cậy dựa vào loopback + Origin. Riêng hook của agent dùng token theo phiên.
- Đường dẫn repo truyền bằng đường dẫn tuyệt đối; các API Chuẩn hoá repo chỉ nhận repo đã lưu (`404` nếu không).

## Endpoint

**Chung**
- `GET /api/health` → `{ ok: true }`

**Repo, file, git** (`server/repos.ts`, `fs.ts`, `review.ts`, `uploads.ts`)
- `GET /api/repos` · `POST /api/repos` · `DELETE /api/repos/:id` — repo đã lưu
- `POST /api/repos/:id/worktrees` · `DELETE /api/repos/:id/worktrees` — tạo / xoá worktree
- `GET /api/fs/dirs` — liệt kê thư mục cho hộp chọn thư mục
- `GET /api/review` — file thay đổi (git status) của repo
- `GET /api/review/file` — diff một file
- `GET /api/review/branches` · `POST /api/review/switch` — danh sách nhánh, đổi nhánh
- `GET /api/review/tree` — một cấp của cây thư mục
- `GET /api/review/content` — nội dung file
- `GET /api/uploads/locate` · `POST /api/uploads` — tìm file gốc khi kéo thả (Spotlight) / gửi bản sao lên

**Agent, token** (`server/agent.ts`, `tokenUsage.ts`, `pricing.ts`, `sessionLog.ts`)
- `POST /api/agent` · `POST /api/agent/status` — trạng thái/kế hoạch agent
- `GET /api/agent/hooks` · `POST /api/agent/hooks` · `DELETE /api/agent/hooks` — cài / gỡ hook Claude Code
- `POST /api/agent/statusline` · `DELETE /api/agent/statusline` — cài / gỡ status line
- `GET /api/agent/usage` · `GET /api/agent/shells` · `GET|PUT /api/agent/settings`
- `DELETE /api/agent/history/:session`
- `GET /api/usage` — báo cáo token
- `GET|PUT /api/pricing` — bảng giá token
- `GET /api/sessions` · `GET /api/sessions/:id` · `GET /api/sessions/:id/tools/:toolId` — log phiên Claude Code

**Chuẩn hoá repo** (`server/std/router.ts`)
- `GET /api/std/repos` — kết quả quét các repo đã lưu (cache theo HEAD)
- `POST /api/std/scan` `{ repos?: string[] }` — quét lại
- `GET /api/std/preview?repo&item` — xem trước một mục
- `POST /api/std/apply` `{ repo, itemIds, branch, commit, stash? }` → `{ report, before, result }`; `report.files` là file đã đổi, `report.fillable` là file mới cần điền theo repo
- `POST /api/std/apply-bulk` `{ repos }` — chạy hàng loạt, trả tiến độ qua SSE
- `PUT /api/std/template` — ghim mẫu cho repo (null = tự nhận diện)
- `GET /api/templates` · `GET /api/templates/:id` · `POST /api/templates/:id/duplicate` · `POST /api/templates/from-repo` · `POST /api/templates/:id/reveal`

**Đồng bộ dữ liệu Claude CLI** (`server/claudeData/router.ts`, chỉ repo đã lưu)
- `GET /api/claude-data/settings` · `PUT /api/claude-data/settings` `{ syncDir }` hoặc `{ driveUrl, remote? }` → `{ syncDir, drive, host, imports, rclone }`; thư mục đồng bộ không được nằm trong repo hay `~/.claude`; link Drive: `400` khi link sai / chưa cài rclone / chưa có remote kiểu drive, `502` khi rclone không vào được thư mục
- `GET /api/claude-data/summary?repo` — dữ liệu Claude của repo trên máy này (số phiên, memory, dung lượng, số phiên claude đang chạy)
- `GET /api/claude-data/packages?repo` — gói của cùng repo (khớp link origin) trong thư mục đồng bộ
- Chuyển bằng file (không cần đăng nhập): `POST /api/claude-data/export-file` `{ repo }` → `202 { job }`, xong thì `GET /api/claude-data/download/:file` tải gói về; `POST /api/claude-data/upload?repo` (body là nội dung file gói, `application/octet-stream`, tối đa 4 GB) → `{ package }` hoặc `400` khi không phải gói / gói của repo khác; xem trước / nhập gói đó bằng `source: 'file'`
- `POST /api/claude-data/export` / `export-file` nhận thêm `global: true` để kèm cài đặt chung; `GET /summary` trả thêm `global { files, bytes, mcp }` và `git { branch, dirty, upstream, ahead }` (null khi không phải repo git); xem trước trả thêm `global { settings, mcp }`
- `POST /api/claude-data/export` `{ repo }` · `POST /api/claude-data/preview` `{ repo, file }` · `POST /api/claude-data/import` `{ repo, file }` · `POST /api/claude-data/undo` `{ repo }` → `202 { job }`; việc chạy nền, hỏi tiến độ bằng `GET /api/claude-data/jobs/:id` (hoặc `GET /api/claude-data/jobs?repo` lấy việc gần nhất). Nhập / hoàn tác trả `409` khi repo đang có claude chạy hoặc đang có việc dở

**Ngoài `/api`**
- `WS /ws/terminal?cwd&cols&rows&session` — phiên terminal. Client gửi `{type:'input',data}`, `{type:'resize',cols,rows}`, `{type:'kill'}`. Có `session` thì nối lại phiên cũ.
- `POST /agent-hook/...` — hook của Claude Code gửi về, kiểm tra token của phiên thay cho `apiGuard`.

## Mã lỗi

| Mã | Khi nào |
|---|---|
| 400 | Thiếu / sai tham số, vi phạm danh sách trắng khi ghi file |
| 403 | Không đến từ trang trên loopback (`apiGuard`) hoặc sai token hook |
| 404 | Repo chưa lưu, mục / file không còn (repo vừa đổi, cần quét lại) |
| 409 | Repo có thay đổi chưa commit khi áp dụng chuẩn hoá; body có `dirty: string[]` |
| 500 | Lỗi khác; `error` là thông báo gốc |
