# CDS-07: Kèm cài đặt chung của Claude, nhắc code chưa mang theo

**Tài liệu:** mục "Đồng bộ dữ liệu Claude CLI" trong `docs/01_ARCHITECTURE.md`  
**Phụ thuộc:** CDS-05, CDS-06

## Việc cần làm
Hai máy cư xử khác nhau khi cài đặt chung khác nhau, và gói không chứa code. Cho xuất kèm cài đặt chung (CLAUDE.md chung, settings.json, skills, agents, commands, output-styles, MCP cấp người dùng), nhập theo luật không ghi đè; màn Đồng bộ nhắc file chưa commit / nhánh chưa push.

## Tiêu chí nghiệm thu
- [x] Ô "Kèm cài đặt chung" (nhớ lựa chọn), hiện số file / MCP
- [x] settings.json: gộp quyền, chỉ thêm khoá và biến env chưa có; bỏ hook, status line, lệnh lấy key
- [x] Skill / agent / command mới thì thêm; cùng sửa thì để ở `~/.claude/sync-imported/<máy>/`
- [x] MCP cấp người dùng chỉ thêm server chưa có; hoàn tác gỡ đúng các server đã thêm
- [x] Cảnh báo file chưa commit, nhánh chưa push / còn commit chưa push
- [ ] Thử thật trên hai máy
