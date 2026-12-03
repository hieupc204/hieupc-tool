# STD-01 Nạp thư viện mẫu

## Mục tiêu
Đọc ~/.web-tool/templates/*/template.json; lần chạy đầu copy 15 mẫu trong templates/ của gói này ra đó. API GET /api/templates, /api/templates/:id. Thay biến {{repoName}}, {{cmd.*}}, {{agentDev}}, {{#rules}}.

## Tham chiếu
DOCS_CHUAN_HOA_REPO_VA_THU_VIEN.md: Mục 5, 5.2

## Ngoài phạm vi
- Không sửa mã nguồn của repo người dùng
- Không push

## Tiêu chí xong
- [ ] Trả đủ 15 mẫu + _common
- [ ] Mẫu lỗi JSON bị bỏ qua và ghi log, không làm sập
- [ ] Unit test render CLAUDE.md.tpl cho mẫu dotnet và react
