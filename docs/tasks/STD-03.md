# STD-03 Quét và chấm điểm

## Mục tiêu
Cài 13 luật ở mục 3, trả ScanResult. Bỏ qua node_modules, bin, obj, dist, .git. Cache kết quả theo repo + HEAD commit.

## Tham chiếu
DOCS_CHUAN_HOA_REPO_VA_THU_VIEN.md: Mục 3, 4.2

## Ngoài phạm vi
- Không sửa mã nguồn của repo người dùng
- Không push

## Tiêu chí xong
- [ ] Đúng loại add/move/fix/ok/extra cho từng luật
- [ ] Điểm = ok / (tổng − extra) × 10, làm tròn
- [ ] Mục 4.2: thư mục docs bị code tham chiếu thành Cần bạn
