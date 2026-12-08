# ARCHITECTURE

## Tổng quan

```
Trình duyệt (React, Vite)  ──HTTP /api──▶  Express (server/index.ts)  ──▶ git, file system, data/
          │                                       │
          └──WebSocket /ws/terminal──────────▶  node-pty (shell đăng nhập)
                                                  ▲
Claude Code trong terminal ──hook HTTP (token)────┘
```

- Dev: Vite (5180) phục vụ giao diện và proxy `/api`, `/ws` sang server (3001).
- Production / dịch vụ nền: server phục vụ luôn `dist/` trên một cổng (3001, hoặc 3100 với `npm run service`).
- Không có database: dữ liệu là file JSON trong `data/` và đọc trực tiếp `~/.claude` (log phiên, token).

## Module

**Server (`server/`)**

| File | Việc |
|---|---|
| `index.ts` | Dựng Express, gắn router, phục vụ `dist/` khi production |
| `security.ts` | `apiGuard`: chỉ nhận yêu cầu từ loopback, chặn DNS rebinding |
| `terminal.ts` | WebSocket `/ws/terminal`, quản lý phiên node-pty sống độc lập với kết nối |
| `agent.ts`, `agentState.ts`, `agentFiles.ts` | Nhận hook của Claude Code, trạng thái agent, cài đặt agent |
| `repos.ts`, `git.ts`, `review.ts`, `fs.ts` | Repo đã lưu, worktree, git status/diff/nhánh, cây thư mục, chọn thư mục |
| `clone.ts` | Clone repo từ link git (`POST /api/repos/clone`), kiểm link và tên thư mục, hỏng thì xoá thư mục dở |
| `sessionLog.ts`, `tokenUsage.ts`, `pricing.ts` | Log phiên, kho token, bảng giá |
| `uploads.ts` | Kéo thả file vào terminal |
| `parallel/` | Agent chạy song song: `manager.ts` (giao task, hàng chờ, worktree + pty, dừng / chạy lại / gộp / gỡ, lưu `data/parallel.json`), `queue.ts` (kiểu dữ liệu, luật hàng chờ, trùng file; thuần), `tasks.ts` (đọc `docs/tasks/*.md` của repo), `router.ts` (`/api/parallel`) |
| `std/` | Chuẩn hoá repo: `scan.ts` (quét, chấm điểm), `apply.ts` (áp dụng, hoàn tác), `templates.ts` + `templates/` (mẫu theo stack), `router.ts` |
| `bin/` | Lệnh `wt-plan`, `wt-step` để agent báo kế hoạch/bước |

**Giao diện (`src/`)**

- `App.tsx`: sidebar + khung chứa tool; tool đã mở được giữ mount để không mất phiên.
- `tools/index.ts`: danh sách tool. Mỗi tool nằm trong `tools/<tên>/`.
- `tools/terminal/TerminalTool.tsx`: màn chính (tab, sidebar repo, panel phải, mở các màn con).
- Màn con có thư mục riêng, mỗi thư mục có `api.ts` + view + css: `std/` (Chuẩn hoá repo), `log/` (Log phiên), `report/` (Báo cáo token), `parallel/` (Agent song song: khối Agent ở panel, màn Chạy song song, Giao task).
- Đầu panel phải có 3 nút chức năng: Review diff (hiện mở view Thay đổi), Xem trước (chưa có), Chạy song song.
- `components/`: dùng chung giữa các tool (`SettingsModal`, `Fireworks`).
- `shared/`: code dùng cả hai phía (`pricing.ts`, `models.ts` danh sách model cho Agent).

## Luồng dữ liệu

- **Terminal:** mở tab → WebSocket kèm cwd → server tạo pty. Mất kết nối thì phiên vẫn sống, kết nối lại nhận phần màn hình đã lưu.
- **Agent:** terminal cài hook cho Claude Code → hook gửi sự kiện về `AGENT_HOOK_PATH` (có token) → server cập nhật trạng thái → giao diện hỏi lại và vẽ panel Agent.
- **Agent song song:** giao task (`/api/parallel/give`) → vào hàng chờ → còn chỗ và task phụ thuộc đã gộp thì tạo worktree `<repo>.worktrees/feat-<ID>-…` + nhánh `feat/<ID>-…` từ nhánh đang đứng → server tự mở pty (không cần trang) chạy `claude --model <m> '/task <ID>'`. Tab Agent nối vào pty bằng `?session=`, đóng tab không tắt Agent. Gộp = rebase lên nhánh gốc → fast-forward → gỡ worktree (giữ nhánh) → chạy lại luật hàng chờ. Giao diện đọc lại `/api/parallel/agents` mỗi 2,5 giây.
- **Thay đổi / cây thư mục:** giao diện gọi `/api/review*` theo repo của tab đang chọn, server chạy git bằng `execFile`.
- **Chuẩn hoá repo:** `/api/std/repos` (quét, có cache theo HEAD) → xem trước `/api/std/preview` → `/api/std/apply` (tạo nhánh `chore/vibe-structure`, ghi file trong danh sách trắng, 1 commit, lỗi thì hoàn tác) → giao diện có thể mở tab chạy `claude` để điền nội dung file mới.
- **Dữ liệu lưu:** `data/*.json` (repo, cài đặt agent, giá, mức sử dụng, kho token). Cài đặt giao diện lưu trong `localStorage` theo cổng.

## Tích hợp ngoài

- **Claude Code**: hook, status line, log trong `~/.claude/projects`.
- **git**: gọi trực tiếp qua `execFile`.
- **Shell của máy**: qua node-pty; Spotlight (`mdfind`) để tìm file gốc khi kéo thả (không có trong Docker).
- **VS Code**: nút mở file bằng `vscode://`.
