# CDS-06: Gộp memory theo mốc đồng bộ (so 3 phía)

**Tài liệu:** mục "Đồng bộ dữ liệu Claude CLI" trong `docs/01_ARCHITECTURE.md`  
**Phụ thuộc:** CDS-02, CDS-05

## Việc cần làm
Chuyền tay A → B → A làm memory / `CLAUDE.local.md` luôn thành `.imported.md` vì không biết bên nào đã sửa. Ghi mốc (sha) mỗi lần xuất / nhập, khi nhập so bản máy này, bản trong gói và mốc.

## Tiêu chí nghiệm thu
- [x] Máy này chưa sửa từ mốc → Cập nhật bằng bản trong gói
- [x] Chỉ máy này sửa (gói trùng mốc) → giữ bản máy này
- [x] Cả hai cùng sửa hoặc chưa có mốc → lưu `.imported.md` như cũ
- [x] Hoàn tác lần nhập thì bỏ mốc của repo
- [ ] Thử thật trên hai máy
