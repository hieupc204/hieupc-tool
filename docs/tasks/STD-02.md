# STD-02 Nhận diện stack

## Mục tiêu
Chấm điểm từng mẫu theo detect (files, deps trong package.json, contains). Chọn mẫu cao nhất; không khớp thì min. Trả detectReason để hiện "✓ package.json có react + vite".

## Tham chiếu
DOCS_CHUAN_HOA_REPO_VA_THU_VIEN.md: Mục 5.2

## Ngoài phạm vi
- Không sửa mã nguồn của repo người dùng
- Không push

## Tiêu chí xong
- [ ] Test với 6 repo mẫu: React, Next, .NET, Spring, Go, FastAPI
- [ ] Monorepo FE+BE trả 2 gợi ý
