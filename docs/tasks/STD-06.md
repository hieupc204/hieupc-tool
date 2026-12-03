# STD-06 Chuẩn hoá hàng loạt

## Mục tiêu
POST /api/std/apply-bulk, chạy tuần tự, chỉ mục an toàn, SSE tiến độ, repo lỗi không chặn repo khác.

## Tham chiếu
DOCS_CHUAN_HOA_REPO_VA_THU_VIEN.md: Mục 2.1, 4

## Ngoài phạm vi
- Không sửa mã nguồn của repo người dùng
- Không push

## Tiêu chí xong
- [ ] 3 repo, 1 repo có thay đổi chưa commit: 2 repo xong, 1 báo lỗi
