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
| `parallel/` | Agent chạy song song: `manager.ts` (giao task, hàng chờ, worktree + pty, đi theo quy trình, dừng / chạy lại / gộp / gỡ, lưu `data/parallel.json`), `queue.ts` (kiểu dữ liệu, luật hàng chờ, trùng file; thuần), `flow.ts` (bước quy trình, câu nhắc gửi Agent; thuần), `tasks.ts` (đọc `docs/tasks/*.md` của repo), `transcript.ts` (đếm token, câu trả lời cuối từ transcript của claude), `claudeRun.ts` (chạy `claude -p` một lượt), `prd.ts` (phân task từ PRD, lưu nháp vào `docs/tasks`), `jira.ts` (lấy issue Jira, đồng bộ trạng thái; cấu hình `data/jira.json`), `split.ts` (yêu cầu nhiều việc ở phiên chính → thẻ chọn chạy thường / N Agent), `reviewBoard.ts` (Review diff: bình luận, kiểm tra, tóm tắt, duyệt & commit; lưu `data/review.json`), `ask.ts` (gửi yêu cầu Web Tool soạn sẵn vào phiên claude; phiên đang ở shell rảnh thì mở `claude '<yêu cầu>'`, đang chạy chương trình khác thì báo lỗi), `router.ts` (`/api/parallel`) |
| `harness/` | Quy trình Agent: `config.ts` (đọc / lưu `.claude/harness/harness.json`, sinh script hook trong `.claude/harness/`, gộp vào `.claude/settings.local.json`; gặp chỗ lưu cũ `.webtool/` thì đọc được, lưu lại thì chuyển sang và dọn), `router.ts` (`/api/harness`) |
| `preview/` | Xem trước: `proxy.ts` (proxy loopback cho dev server, chèn script, chuyển websocket HMR, chặn Host / Origin lạ; proxy riêng cho link bản thiết kế), `client.js` (script chèn vào trang: console, mạng, chọn phần tử + source map; JS thuần), `router.ts` (`/api/preview`: dò dev server, mở proxy, nhật ký sửa file, nhờ Claude sửa), `annotations.ts` (góp ý khoanh vùng: lưu theo repo + route trong `.claude/annotations/`, ảnh chụp vùng, gửi cả loạt, hook Stop đổi thành Đã sửa) |
| `claudeData/` | Đồng bộ dữ liệu Claude CLI của repo giữa các máy qua thư mục đồng bộ: `paths.ts` (chỗ để dữ liệu, mã hoá tên thư mục phiên, đổi đường dẫn cũ → mới; thuần), `merge.ts` (luật gộp phiên / cài đặt / lịch sử; thuần), `collect.ts` (tự đối chiếu thư mục phiên của repo theo `cwd`, gom dữ liệu thuộc repo chính), `pkg.ts` (xuất gói `.tar.gz` + `.manifest.json`, kiểm gói trước khi giải nén), `importPkg.ts` (lập kế hoạch, ghi có journal, hoàn tác), `drive.ts` (nơi đồng bộ là thư mục Google Drive qua `rclone --drive-root-folder-id`, gói để tạm ở `data/claude-data-cache/`), `router.ts` (`/api/claude-data`, việc chạy nền) |
| `std/` | Chuẩn hoá repo: `scan.ts` (quét, chấm điểm), `apply.ts` (áp dụng, hoàn tác), `templates.ts` + `templates/` (mẫu theo stack), `router.ts` |
| `bin/` | Lệnh `wt-plan`, `wt-step` để agent báo kế hoạch/bước |

**Giao diện (`src/`)**

- `App.tsx`: sidebar + khung chứa tool; tool đã mở được giữ mount để không mất phiên.
- `tools/index.ts`: danh sách tool. Mỗi tool nằm trong `tools/<tên>/`.
- `tools/terminal/TerminalTool.tsx`: màn chính (tab, sidebar repo, panel phải, mở các màn con).
- Màn con có thư mục riêng, mỗi thư mục có `api.ts` + view + css: `std/` (Chuẩn hoá repo), `log/` (Log phiên), `report/` (Báo cáo token), `parallel/` (Agent song song: khối Agent ở panel, màn Chạy song song, Giao task 3 nguồn PRD / Jira / docs/tasks, chọn model, thẻ nhiều việc trong terminal), `harness/` (màn Quy trình), `reviewdiff/` (Review diff), `preview/` (Xem trước), `claudedata/` (Đồng bộ dữ liệu Claude CLI, mở từ nút "Đồng bộ Claude" ở đáy sidebar cho repo của tab đang chọn).
- Đầu panel phải có 3 nút chức năng: Review diff (overlay 3 cột cho tab đang chọn: Agent so với nhánh gốc, tab thường là thay đổi chưa commit), Xem trước (chấm xanh khi dev server đã nhập đang chạy), Chạy song song.
- `components/`: dùng chung giữa các tool (`SettingsModal`, `Fireworks`).
- `shared/`: code dùng cả hai phía (`pricing.ts`, `models.ts` danh sách model cho Agent).

## Luồng dữ liệu

- **Terminal:** mở tab → WebSocket kèm cwd → server tạo pty. Mất kết nối thì phiên vẫn sống, kết nối lại nhận phần màn hình đã lưu.
- **Agent:** terminal cài hook cho Claude Code → hook gửi sự kiện về `AGENT_HOOK_PATH` (có token) → server cập nhật trạng thái → giao diện hỏi lại và vẽ panel Agent.
- **Agent song song:** giao task (`/api/parallel/give`) → vào hàng chờ → còn chỗ và task phụ thuộc đã gộp thì tạo worktree `<repo>.worktrees/feat-<ID>-…` + nhánh `feat/<ID>-…` từ nhánh đang đứng → server tự mở pty (không cần trang) chạy `claude --model <m> '/task <ID>'`. Tab Agent nối vào pty bằng `?session=`, đóng tab không tắt Agent. Gộp = rebase lên nhánh gốc → fast-forward → gỡ worktree (giữ nhánh) → chạy lại luật hàng chờ. Giao diện đọc lại `/api/parallel/agents` mỗi 2,5 giây.
- **Thay đổi / cây thư mục:** giao diện gọi `/api/review*` theo repo của tab đang chọn, server chạy git bằng `execFile`.
- **Quy trình (harness):** Agent chạy với `--settings .claude/harness/agent-settings.json` + lời dặn quy trình. Hook Stop chạy test (`stop-gate.sh`), báo về `/agent-hook/gate`; hook PreToolUse chặn sửa file khi kế hoạch chưa duyệt. Manager đi bước theo trạng thái claude (onAgentChange), dừng ở cổng "Bạn duyệt", kiểm tra giới hạn thời gian / token mỗi 10 giây.
- **Giao task từ PRD / Jira:** đọc file (docx qua unzip, pdf qua pdftotext) → `claude -p` stream-json trả JSON task → kiểm tra schema → chỉ ghi `docs/tasks` khi bấm lưu / giao (không ghi đè file có sẵn). Jira: REST API v3, token chỉ ở `data/jira.json` (quyền 600), không trả về giao diện.
- **Yêu cầu nhiều việc:** hook UserPromptSubmit của phiên chính → tách nhanh bằng luật → ≥ 2 việc thì chặn prompt, gửi thẻ qua WebSocket (tin `split`, giữ lại khi nối lại) → `claude -p` haiku đoán file để gom việc trùng file → chọn 1 (Enter lại prompt, cho đi qua một lần) hoặc 2 (tạo `REQ-xx` + giao Agent).
- **Review diff:** `git diff <merge-base nhánh gốc>` trong worktree Agent (hoặc so với HEAD ở tab thường) → bình luận gửi vào pty của phiên (Agent theo quy trình thì quay về bước viết code) → hook Stop của lượt đó đổi bình luận thành Đã sửa kèm câu trả lời cuối trong transcript → chạy lại test / lint. Duyệt & commit khoá khi test đỏ.
- **Xem trước:** iframe → proxy `127.0.0.1:<cổng riêng>` → dev server; script chèn gửi console / mạng / phần tử được chọn qua postMessage (kiểm tra origin + source). Component lấy từ React fiber hoặc data attribute, file:dòng từ `_debugSource` (React ≤ 18) hoặc `_debugStack` + source map của module (React 19). Hook PostToolUse (Edit / Write) ghi nhật ký sửa file; bật tự tải lại thì khung tải lại sau mỗi lần sửa.
- **Khoanh vùng góp ý:** lớp vẽ đè lên khung xem, toạ độ theo px trang thật (cộng phần cuộn script báo về) → script tìm component trong vùng (data attribute / fiber) và chụp vùng bằng html2canvas (proxy phục vụ `/__webtool_preview_h2c.js`) → `/api/preview/annotations` ghi `.claude/annotations/annotations.json` + `<ngày>/ann-<id>.png` (thư mục tự có `.gitignore`; gặp `.webtool/annotations/` cũ thì chuyển sang) → Gửi: một tin vào pty của Phiên chính hoặc Agent (`askClaude`) → hook Stop của phiên đó đổi góp ý thành Đã sửa, câu trả lời tách theo số #.
- **Kiểm tra UI:** khung Trước là dev server nhánh gốc, hoặc link bản thiết kế ngoài máy mở qua proxy riêng (`designProxyFor`: server tải đúng trang HTML đó, chèn script + `<base>` để tài nguyên tải thẳng từ nơi gốc; chặn link localhost / mạng nội bộ) → "Khoanh chỗ khác": kéo chuột khoanh một vùng trên bản Trước và chỗ tương ứng trên bản Sau (toạ độ trang, cộng phần cuộn script báo về), ghi chú → script ở hai khung vẽ khung đánh số → cột phải liệt kê, bấm để cuộn cả hai tới chỗ đó → "Nhờ Claude sửa" (thanh Sau hoặc dưới danh sách ở cột phải) gửi `/api/preview/annotations/compare`: địa chỉ bản Trước, ảnh chụp, tài liệu giao diện của repo, các chỗ K1, K2… (`shared/uiDiff.ts`) và góp ý khoanh vùng nháp; chưa khoanh chỗ nào thì Claude so cả trang. Gửi xong (góp ý hoặc Kiểm tra UI), cột phải hiện khối "Claude đang sửa": đọc `/api/agent/state/:session` mỗi 1,5 giây, vẽ các bước như panel Agent (`ClaudeWatch.tsx`).
- **Đồng bộ dữ liệu Claude CLI:** Xuất: tự đối chiếu repo với các thư mục trong `~/.claude/projects` (tên thư mục là đường dẫn mã hoá, mất thông tin nên đọc `cwd` trong phiên: thư mục của gốc repo và của các lần chạy claude trong thư mục con; worktree, repo tên gần giống thì không), gom phiên, subagent, tool-results, memory (gốc repo vào `project/`, thư mục con vào `subproject/<thư mục con>/` trong gói), `file-history/`, `tasks/`, `plans/` theo mã phiên, mục `projects[<repo>]` trong `~/.claude.json` (chỉ quyền, MCP; không mang cờ tin thư mục), dòng của repo trong `history.jsonl`, `CLAUDE.local.md` + `.claude/settings.local.json` → `tar` vào thư mục đồng bộ (ghi `.part` rồi đổi tên, mỗi máy giữ 3 gói) + `<gói>.manifest.json` có checksum. Worktree Agent không gom. Tuỳ chọn kèm cài đặt chung (`global/` trong gói): `~/.claude/CLAUDE.md`, `settings.json`, `skills/`, `agents/`, `commands/`, `output-styles/` (bỏ `.git`, `node_modules`, file > 10 MB), `mcpServers` cấp người dùng trong `~/.claude.json`; khi nhập đổi thêm home máy kia → máy này, `settings.json` gộp quyền + chỉ thêm khoá / biến env chưa có (bỏ hook, status line, lệnh lấy key), MCP chỉ thêm server chưa có (hoàn tác thì gỡ), file khác so 3 phía như memory nhưng bản cả hai cùng sửa để ở `~/.claude/sync-imported/<máy>/` (để cạnh bên thì claude nạp nhầm thành lệnh / skill); mốc của phần này dùng chung mọi repo (khoá `*`). Tóm tắt kèm trạng thái git (file chưa commit, nhánh chưa push) để nhắc mang code qua git. Nhập: kiểm checksum cả gói, chặn symlink / đường dẫn thoát ra ngoài → giải nén vào thư mục tạm, kiểm từng file → đổi đường dẫn repo cũ → mới (khớp đúng ranh giới, `file-history` giữ nguyên) → gộp không ghi đè: phiên `.jsonl` lấy bản dài hơn, rẽ nhánh thì bản mới hơn vào chỗ chính, bản kia thành `.conflict-<máy>`; memory / `CLAUDE.local.md` so 3 phía với mốc lần đồng bộ trước (`data/claude-data-base.json`: sha lúc xuất / nhập gần nhất): máy này chưa sửa thì lấy bản mới, chỉ máy này sửa thì giữ, cả hai cùng sửa (hoặc chưa có mốc) mới lưu `.imported.md`; hoàn tác thì bỏ mốc; quyền, MCP, lịch sử lấy hợp → journal + bản sao lưu ở `data/claude-data-backups/<id>/`, hỏng giữa chừng tự hoàn tác. Chặn nhập khi repo còn phiên claude chạy. Hoàn tác bỏ qua file claude đã ghi tiếp sau khi nhập. Chuyển bằng file (cách chính, không cần đăng nhập): xuất vào `data/claude-data-cache/downloads/` rồi trình duyệt tải về, người dùng tự kéo lên Drive; máy kia tải file lên `/upload` → đọc `manifest.json` trong gói, từ chối gói của repo khác → đặt tên chuẩn + ghi `.manifest.json` trong `data/claude-data-cache/inbox/` → đi chung đường xem trước / nhập (`source: 'file'`), nhập xong xoá; file tạm quá một ngày tự dọn. Tên máy trong gói lấy ComputerName của macOS (không dùng hostname vì đổi theo mạng). Nơi đồng bộ là link Google Drive thì mọi bước trên chạy với thư mục tạm `data/claude-data-cache/<id thư mục>/`: xuất xong `rclone copyto` gói rồi mới tới `.manifest.json` (máy khác thấy manifest là gói đã lên đủ), xoá gói cũ trên Drive; liệt kê thì tải các `.manifest.json` và lấy cỡ gói từ `rclone lsjson`; xem trước / nhập thì tải gói về, nhập xong xoá bản tải.
- **Chuẩn hoá repo:** `/api/std/repos` (quét, có cache theo HEAD) → xem trước `/api/std/preview` → `/api/std/apply` (tạo nhánh `chore/vibe-structure`, ghi file trong danh sách trắng, 1 commit, lỗi thì hoàn tác) → giao diện có thể mở tab chạy `claude` để điền nội dung file mới.
- **Dữ liệu lưu:** `data/*.json` (repo, cài đặt agent, giá, mức sử dụng, kho token, Agent song song `parallel.json`, bình luận review `review.json`, cấu hình Jira `jira.json`, nơi đồng bộ (thư mục hoặc link Google Drive) + lần nhập gần nhất `claude-data.json`, bản sao lưu khi nhập `claude-data-backups/`, gói tạm của Google Drive `claude-data-cache/`). Trong repo người dùng: `docs/tasks/` (commit); `.claude/harness/` (quy trình, script hook), `.claude/annotations/` (góp ý khoanh vùng) và hook trong `.claude/settings.local.json` là file riêng của máy, không vào git (mỗi thư mục có `.gitignore` chứa `*`, `settings.local.json` được thêm vào `.git/info/exclude` nếu repo chưa bỏ qua). Cài đặt giao diện lưu trong `localStorage` theo cổng.

## Tích hợp ngoài

- **Claude Code**: hook, status line, log trong `~/.claude/projects`.
- **git**: gọi trực tiếp qua `execFile`.
- **Shell của máy**: qua node-pty; Spotlight (`mdfind`) để tìm file gốc khi kéo thả (không có trong Docker).
- **VS Code**: nút mở file bằng `vscode://`.
- **rclone** (tuỳ chọn): đọc / ghi thư mục Google Drive cho Đồng bộ Claude; người dùng tự cài và `rclone config` đăng nhập Google, web-tool không giữ token.
