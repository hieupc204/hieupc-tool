# STD-05 Áp dụng an toàn

## Mục tiêu
Thuật toán mục 4: kiểm tra tree sạch, tạo nhánh chore/vibe-structure, move → add → fix, 1 commit, không push, quét lại, rollback khi lỗi. Bắt buộc assertWritable (mục 4.1).

## Tham chiếu
DOCS_CHUAN_HOA_REPO_VA_THU_VIEN.md: Mục 4, 4.1

## Ngoài phạm vi
- Không sửa mã nguồn của repo người dùng
- Không push

## Tiêu chí xong
- [ ] Unit test: ghi src/App.tsx, package.json, .env, ../x đều bị chặn
- [ ] Không bao giờ ghi đè: trùng tên thì *.vibe-new.md
- [ ] Lỗi giữa chừng thì repo về nguyên trạng
