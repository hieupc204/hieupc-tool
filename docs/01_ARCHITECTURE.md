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
| `std/` | Chuẩn hoá repo: `scan.ts` (quét, chấm điểm), `apply.ts` (áp dụng, hoàn tác), `templates.ts` + `templates/` (mẫu theo stack), `router.ts` |
| `bin/` | Lệnh `wt-plan`, `wt-step` để agent báo kế hoạch/bước |

**Giao diện (`src/`)**

- `App.tsx`: sidebar + khung chứa tool; tool đã mở được giữ mount để không mất phiên.
- `tools/index.ts`: danh sách tool. Mỗi tool nằm trong `tools/<tên>/`.
- `tools/terminal/TerminalTool.tsx`: màn chính (tab, sidebar repo, panel phải, mở các màn con).
- Màn con có thư mục riêng, mỗi thư mục có `api.ts` + view + css: `std/` (Chuẩn hoá repo), `log/` (Log phiên), `report/` (Báo cáo token).
- `components/`: dùng chung giữa các tool (`SettingsModal`, `Fireworks`).
- `shared/`: code dùng cả hai phía (`pricing.ts`).

## Luồng dữ liệu

- **Terminal:** mở tab → WebSocket kèm cwd → server tạo pty. Mất kết nối thì phiên vẫn sống, kết nối lại nhận phần màn hình đã lưu.
- **Agent:** terminal cài hook cho Claude Code → hook gửi sự kiện về `AGENT_HOOK_PATH` (có token) → server cập nhật trạng thái → giao diện hỏi lại và vẽ panel Agent.
- **Thay đổi / cây thư mục:** giao diện gọi `/api/review*` theo repo của tab đang chọn, server chạy git bằng `execFile`.
- **Chuẩn hoá repo:** `/api/std/repos` (quét, có cache theo HEAD) → xem trước `/api/std/preview` → `/api/std/apply` (tạo nhánh `chore/vibe-structure`, ghi file trong danh sách trắng, 1 commit, lỗi thì hoàn tác) → giao diện có thể mở tab chạy `claude` để điền nội dung file mới.
- **Dữ liệu lưu:** `data/*.json` (repo, cài đặt agent, giá, mức sử dụng, kho token). Cài đặt giao diện lưu trong `localStorage` theo cổng.

## Tích hợp ngoài

- **Claude Code**: hook, status line, log trong `~/.claude/projects`.
- **git**: gọi trực tiếp qua `execFile`.
- **Shell của máy**: qua node-pty; Spotlight (`mdfind`) để tìm file gốc khi kéo thả (không có trong Docker).
- **VS Code**: nút mở file bằng `vscode://`.
