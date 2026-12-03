# Gói cho dev: Chuẩn hoá repo + Thư viện cấu trúc

Chức năng mới của Web Tool (localhost:5173): kiểm tra và đưa các repo về đúng cấu trúc vibe code (CLAUDE.md, .claude/, docs/), kèm thư viện 15 mẫu theo ngôn ngữ. **Không sửa mã nguồn của repo.**

## Trong gói có gì

| Đường dẫn | Dùng để |
|---|---|
| `DOCS_CHUAN_HOA_REPO_VA_THU_VIEN.md` | Đặc tả đầy đủ: lối vào, UI 2 tab, 13 luật quét, thuật toán ghi an toàn, danh sách trắng, API, model, trường hợp đặc biệt, checklist |
| `ui/chuan-hoa-repo-demo.html` | Mở bằng trình duyệt là thấy ngay màn Chuẩn hoá repo (mockup bấm được) |
| `ui/web-tool-mockup.html` | Toàn bộ Web Tool, bấm **Chuẩn hoá repo** ở chân sidebar |
| `ui/source/sr.html · sr.css · sr.js` | Mã mockup của riêng chức năng này (vanilla JS, dữ liệu giả). Dùng tham khảo layout, class, trạng thái; viết lại bằng stack thật của Web Tool |
| `anh/00–12*.png` | Ảnh từng trạng thái (2x). `12-cay-thu-muc-chuan.png` là cây thư mục chuẩn |
| `templates/<id>/template.json` | 15 mẫu: react, next, vue, angular, node, nest, dotnet, spring, go, fastapi, django, laravel, flutter, rn, min |
| `templates/<id>/vibe/CLAUDE.md.tpl` | CLAUDE.md sinh sẵn theo từng stack |
| `templates/_common/` | Phần dùng chung mọi mẫu: settings.json.tpl, 5 commands, 3 agents, khung docs 00–09, mẫu features/tasks/adr, dòng gộp .gitignore |
| `tasks/STD-01..08.md` | Chia việc, mỗi file có mục tiêu, tham chiếu, tiêu chí xong |

## Thứ tự làm

| Task | Việc | Tham chiếu docs |
|---|---|---|
| STD-01 | Nạp thư viện mẫu | Mục 5, 5.2 |
| STD-02 | Nhận diện stack | Mục 5.2 |
| STD-03 | Quét và chấm điểm | Mục 3, 4.2 |
| STD-04 | Xem trước | Mục 2.3 |
| STD-05 | Áp dụng an toàn | Mục 4, 4.1 |
| STD-06 | Chuẩn hoá hàng loạt | Mục 2.1, 4 |
| STD-07 | UI overlay Chuẩn hoá repo | Mục 1, 2 |
| STD-08 | UI tab Thư viện cấu trúc | Mục 5 |

STD-01 → 06 là backend, làm trước và có unit test. STD-07, 08 là UI, làm song song khi đã có API giả.

## Cách đưa cho Claude Code

1. Copy cả gói vào repo web-tool tại `docs/features/chuan-hoa-repo/`, chép `tasks/*` sang `docs/tasks/`.
2. Thêm 1 dòng vào CLAUDE.md của web-tool: `Chức năng Chuẩn hoá repo: xem @docs/features/chuan-hoa-repo/DOCS_CHUAN_HOA_REPO_VA_THU_VIEN.md`.
3. Giao từng task, ví dụ:

```
/plan Làm STD-05 theo docs/tasks/STD-05.md và mục 4, 4.1 của
docs/features/chuan-hoa-repo/DOCS_CHUAN_HOA_REPO_VA_THU_VIEN.md.
Bắt buộc có assertWritable và unit test chặn ghi src/, package.json, .env, ../.
```

```
/task STD-07
Dựng UI theo docs/features/chuan-hoa-repo/ui/source/ và ảnh anh/00–07, 11.
Giữ nguyên layout 3 cột hiện có, màn này là overlay. Dùng token màu sẵn có.
```

4. Sau mỗi task chạy `/review`, rồi so màn hình với ảnh trong `anh/`.

## 3 điều không được làm

- Không ghi ngoài danh sách trắng `CLAUDE.md`, `.claude/**`, `docs/**`, `.gitignore`, `.mcp.json`.
- Không xoá, không ghi đè file. Trùng tên thì ghi `*.vibe-new.md`.
- Không push, không commit lên nhánh hiện tại. Luôn tạo nhánh `chore/vibe-structure`.
