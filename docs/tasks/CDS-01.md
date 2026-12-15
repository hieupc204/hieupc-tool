# CDS-01: Xuất dữ liệu Claude CLI của repo

**Tài liệu:** mục "Đồng bộ dữ liệu Claude CLI" trong `docs/01_ARCHITECTURE.md`; câu hỏi mở ở `docs/09_OPEN_QUESTIONS.md` (CDS)  
**Phụ thuộc:** không

## Việc cần làm
Gom toàn bộ dữ liệu Claude Code CLI của repo chính (phiên, subagent, tool-results, memory, file-history, tasks, plans, mục trong `~/.claude.json`, dòng trong `history.jsonl`, `CLAUDE.local.md`, `.claude/settings.local.json`) thành một gói `.tar.gz` + `.manifest.json` trong thư mục đồng bộ.

## Tiêu chí nghiệm thu
- [x] Không gom nhầm worktree `<repo>.worktrees/*` hay repo tên gần giống
- [x] Không mang cờ tin thư mục và thống kê `last*` của `~/.claude.json`
- [x] Ghi `.part` rồi đổi tên; manifest có checksum từng file và cả gói
- [x] Mỗi (repo, máy) chỉ giữ 3 gói mới nhất
- [x] Tự đối chiếu thư mục phiên theo `cwd`: gồm cả lần chạy claude trong thư mục con, không lấy repo anh em `<repo>-x`
