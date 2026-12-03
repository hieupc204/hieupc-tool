# Chuẩn hoá repo và Thư viện cấu trúc

Hai việc trong một màn (overlay to, giống Báo cáo token):

1. **Kiểm tra repo**: quét các repo đã lưu, chấm điểm cấu trúc vibe code, liệt kê từng chỗ thiếu, sai chỗ, chưa đạt, rồi sửa an toàn (từng repo hoặc hàng loạt).
2. **Thư viện cấu trúc**: 15 mẫu chuẩn cho các ngôn ngữ và framework phổ biến. Mỗi mẫu gồm cây mã nguồn chuẩn, lớp vibe (CLAUDE.md, .claude/, docs/), lệnh dev/build/test/lint và quy tắc ghi vào CLAUDE.md.

Layout 3 cột của Web Tool giữ nguyên. Màn này là overlay.

**Biết sửa repo nào:** màn luôn làm việc trên **một repo đang chọn** (cột giữa ghi rõ tên, đường dẫn, nhánh). Mở từ sidebar thì chọn sẵn repo đang mở; muốn sửa repo khác thì bấm repo đó ở cột trái. Chuẩn hoá hàng loạt chỉ chạy trên các repo được tick.

Ảnh: `anh-chuan-hoa/`. Mockup: nút **Chuẩn hoá repo** ở chân sidebar.

---

## 1. Lối vào

| Lối vào | Hành vi |
|---|---|
| Nút **Chuẩn hoá repo** ở chân sidebar (trên Log phiên) | Mở tab Kiểm tra repo, **chọn sẵn repo đang mở** (repo đang sáng trong REPO ĐÃ LƯU / tab terminal đang active). Repo đó có nhãn "Đang mở" trong danh sách và "Repo đang mở" cạnh tên ở cột giữa. Không có repo nào đang mở thì chọn repo điểm thấp nhất. Bên phải nút hiện "N cần sửa" màu vàng (ẩn khi 0) |
| Điểm `7/10` cạnh tên repo trong REPO ĐÃ LƯU | Lối vào rõ nhất cho từng repo. Chỉ hiện khi điểm < 10. Bấm vào mở thẳng repo đó (không đổi repo đang mở). Repo có nhãn "Chờ" thì điểm xếp dưới nhãn |
| Nút **Đổi mẫu** trong tab Kiểm tra | Chuyển sang Thư viện, chọn sẵn mẫu đang dùng |
| Wizard Thêm repo | Repo đã có code thì sau bước 1 chạy luôn bước kiểm tra này |

---

## 2. Tab Kiểm tra repo (3 cột: 272px · còn lại · 400px)

### 2.1 Cột trái: danh sách repo
- Sắp theo điểm tăng dần (repo tệ nhất lên đầu).
- Mỗi dòng: checkbox (để chuẩn hoá hàng loạt, chỉ hiện khi điểm < 10), vòng điểm 0–10, tên, badge mẫu (ví dụ `.N ASP.NET Core Web API`), số mục `+thiếu ↔sai chỗ !chưa đạt`, hoặc "Đạt chuẩn".
- Màu vòng điểm: 10 xanh, 7–9 xanh vàng, 4–6 vàng, 0–3 đỏ.
- Chân cột: nút **Chuẩn hoá N repo đã chọn**. Hàng loạt chỉ làm mục an toàn (tạo file thiếu, chuyển chỗ, chèn thêm), bỏ qua mục "Cần bạn".

### 2.2 Cột giữa: các mục của repo
- Đầu cột: vòng điểm 46px, tên, đường dẫn, nhánh, dòng "So với mẫu **X** ✓ lý do nhận diện · Đổi mẫu".
- Chip lọc: Tất cả · Chưa đạt · Sai chỗ · Thiếu · Không thuộc mẫu · Đúng (chỉ hiện chip có số > 0).
- Thứ tự: Chưa đạt → Sai chỗ → Thiếu → Không thuộc mẫu → Đúng (mờ 60%).
- Mỗi mục: checkbox · icon loại · đường dẫn (+ `→ chỗ mới`) · lý do 1 dòng · hành động ở bên phải.

| Loại | Icon | Mặc định tick | Hành động |
|---|---|---|---|
| **Thiếu** `add` | + xanh lá | có | Tạo mới từ mẫu |
| **Sai chỗ** `move` | → xanh dương | có | `git mv` (qua tên tạm để macOS nhận đổi hoa thường) + sửa đường dẫn `@docs/...` trong CLAUDE.md |
| **Chưa đạt** `fix` | ! vàng | có | Chèn thêm vào cuối file, có dòng `<!-- vibe:added -->` |
| Chưa đạt, CLAUDE.md quá dài | ! vàng | có | **Tách sang docs**: chuyển nguyên văn các mục dài sang docs/01, docs/02, thay bằng 1 dòng `Xem @docs/...` |
| **Cần bạn** `fix + manual` | ! vàng, nhãn đỏ | không có checkbox | Không sửa tự động. Nút "Nhờ Claude viết từ code" (mở luồng Viết docs từ code) |
| **Không thuộc mẫu** `extra` | – xám | không có checkbox | Không đụng tới, chỉ gợi ý |
| **Đúng** `ok` | ✓ xanh | — | Giữ nguyên; sau khi áp dụng hiện "Đã sửa" |

### 2.3 Cột phải: xem trước và áp dụng
- Chưa chọn mục: hướng dẫn ngắn. Repo 10/10: vòng điểm lớn + "Repo đạt chuẩn".
- Thiếu: nội dung file sẽ tạo (CLAUDE.md sinh theo mẫu, settings.json, agent, 02_CODING_CONVENTIONS...).
- Sai chỗ: lệnh git mv + diff đường dẫn trong CLAUDE.md.
- Chưa đạt: nội dung cũ mờ, dòng thêm xanh có dấu `+`.
- Chân cột: tóm tắt "4 tạo mới · 2 chuyển chỗ · 2 chèn thêm · 1 cần bạn"; 2 tuỳ chọn tick sẵn: **Tạo nhánh `chore/vibe-structure` từ nhánh hiện tại**, **Gộp thành 1 commit, chưa push**; nút **Áp dụng N thay đổi**.
- Sau khi áp dụng: vòng điểm mới, các bước ✓ (tạo nhánh, git mv, tạo file, chèn thêm, commit, quét lại), danh sách mục còn cần bạn + nút "Nhờ Claude viết docs từ code", nhắc tự xem diff rồi push.

---

## 3. Luật quét và chấm điểm

Điểm = số mục **Đúng** / tổng số mục kiểm tra (trừ "Không thuộc mẫu") × 10, làm tròn.

| # | Kiểm tra | Loại khi hỏng |
|---|---|---|
| 1 | Có `CLAUDE.md` ở gốc (đúng chữ hoa) | Thiếu, hoặc Sai chỗ nếu là `claude.md` |
| 2 | CLAUDE.md có các mục: Stack, Lệnh, Quy tắc, Khi xong việc | Chưa đạt (chèn mục thiếu, lệnh lấy từ mẫu + package.json/csproj) |
| 3 | CLAUDE.md ≤ 300 dòng | Chưa đạt (tách sang docs) |
| 4 | Lệnh trong CLAUDE.md chạy được (`--help` hoặc dry-run, timeout 10s) | Chưa đạt, Cần bạn |
| 5 | `.claude/settings.json` có deny `Read(./.env*)` và `Bash(git push *)` | Thiếu / Chưa đạt (json-merge) |
| 6 | `.claude/commands/` có plan, task, review, test, document | Thiếu từng file; Sai chỗ nếu nằm ở `commands/`, `claude-commands/` |
| 7 | `.claude/agents/` có dev theo stack, reviewer, tester | Thiếu từng file |
| 8 | `docs/` đúng tên (không phải `Docs/`, `doc/`, `documentation/`) | Sai chỗ |
| 9 | docs 00, 01, 02 và 03/04/05 theo mẫu tồn tại | Thiếu |
| 10 | docs không còn `TODO`, không rỗng (< 5 dòng nội dung) | Chưa đạt, Cần bạn |
| 11 | docs khớp code: số endpoint trong 03 bằng số route thực tế; 02 không nhắc tool đã bỏ (ví dụ Webpack khi đã dùng Vite) | Chưa đạt, Cần bạn |
| 12 | `.gitignore` có `CLAUDE.local.md` và `.claude/settings.local.json` | Chưa đạt (append-lines) |
| 13 | `docs/tasks/_TEMPLATE.md`, `docs/features/_TEMPLATE.md` | Thiếu |

File/thư mục ở gốc không thuộc mẫu, không phải code (ví dụ `notes.txt`, `old-docs/`) → **Không thuộc mẫu**. Không quét `node_modules`, `bin`, `obj`, `dist`, `.git`.

---

## 4. Thuật toán ghi (an toàn)

1. Kiểm tra working tree sạch. Nếu bẩn: hỏi "Stash rồi tiếp tục / Huỷ".
2. Tạo nhánh `chore/vibe-structure` (đã có thì thêm `-2`).
3. Thứ tự: **move → add → fix**.
   - move: `git mv A A_tmp && git mv A_tmp B`, rồi thay chuỗi đường dẫn cũ trong CLAUDE.md và docs.
   - add: file đích đã tồn tại (do move vừa tạo) thì ghi `*.vibe-new.md` thay vì ghi đè.
   - fix: chỉ append; JSON thì deep-merge, không xoá key cũ; `.gitignore` chỉ thêm dòng chưa có.
4. 1 commit: `chore: chuẩn hoá cấu trúc vibe code`. **Không push.**
5. Quét lại, lưu điểm mới.
6. Lỗi giữa chừng: `git reset --hard` về commit trước, xoá nhánh, báo lỗi ở bước nào.

Hàng loạt: chạy tuần tự từng repo, mỗi repo một nhánh riêng; repo lỗi thì bỏ qua và báo cuối.

### 4.1 Không đổi code: danh sách trắng (bắt buộc)

Chức năng này **không được sửa mã nguồn**. Backend kiểm tra mọi đường dẫn trước khi ghi, đổi tên hoặc chuyển:

```ts
const WRITE_ALLOW = ['CLAUDE.md', '.claude/**', 'docs/**', '.gitignore', '.mcp.json'];
const NEVER = ['.claude/settings.local.json', 'CLAUDE.local.md', '.env*'];
function assertWritable(repoRoot: string, rel: string) {
  const p = path.posix.normalize(rel);
  if (p.startsWith('..') || path.isAbsolute(p)) throw new StdError('OUTSIDE_REPO', rel);
  if (NEVER.some(g => minimatch(p, g))) throw new StdError('PERSONAL_FILE', rel);
  if (!WRITE_ALLOW.some(g => minimatch(p, g, { nocase: false }))) throw new StdError('NOT_ALLOWED', rel);
}
```

- Gọi `assertWritable` cho **cả nguồn và đích** của `git mv`. Ví dụ `Docs/` → `docs/` hợp lệ vì đích nằm trong `docs/**` và nguồn là thư mục tài liệu đã nhận diện.
- Vi phạm thì dừng toàn bộ lần áp dụng, rollback như bước 6.
- Có unit test: thử ghi `src/App.tsx`, `package.json`, `../x`, `.env` đều phải ném lỗi.
- Phần "Mã nguồn" trong Thư viện chỉ để hiển thị và so sánh, không sinh thao tác ghi nào.

### 4.2 Chuyển thư mục docs: kiểm tra code có tham chiếu không

Trước khi tạo mục **Sai chỗ** cho một thư mục (ví dụ `Docs/` → `docs/`):

1. Tìm chuỗi đường dẫn cũ trong code, bỏ qua `docs/`, `.claude/`, `CLAUDE.md`, `node_modules`, `bin`, `obj`, `dist`: `git grep -n -I -e "Docs/" -- . ":!Docs" ":!CLAUDE.md"`.
2. Không có kết quả: mục là **Sai chỗ**, tick sẵn.
3. Có kết quả (ví dụ `.csproj` copy `Docs/**` vào output, hoặc code đọc `Docs/help.md`): đổi thành **Cần bạn**, không có checkbox. Xem trước liệt kê `file:dòng` tìm thấy, ghi "Chuyển thư mục này sẽ làm code trên đọc sai đường dẫn. Sửa code trước hoặc bỏ qua mục này."
4. Chỉ đường dẫn trong `CLAUDE.md` và `docs/**` mới được tự sửa sau khi chuyển.

---

## 5. Tab Thư viện cấu trúc (3 cột: 272px · còn lại · 420px)

- **Cột trái**: ô tìm (tên, ngôn ngữ, phiên bản), nhóm Frontend / Backend / Mobile / Khác, mỗi mẫu có badge viết tắt màu riêng, tên, ngôn ngữ · phiên bản, số repo đang dùng. Chân cột: **Tạo mẫu riêng từ repo…** (chụp cấu trúc một repo đã chuẩn thành mẫu).
- **Cột giữa**: header mẫu + "Nhận diện khi: …"; cây **Lớp vibe** (tím, giống mọi mẫu, khác docs 04/05 và agent) rồi cây **Mã nguồn** (xanh dương) với chú thích từng thư mục.
- **Cột phải**: 2 tab **CLAUDE.md** (bản sinh sẵn theo mẫu) và **Lệnh & quy tắc** (bảng dev/build/test/lint, quy tắc, thư mục không cho Claude sửa). Chân: chọn repo **Áp dụng vào** + nút **Kiểm tra repo với mẫu này** (chuyển sang tab Kiểm tra, so repo đó với mẫu mới), **Nhân bản để tuỳ chỉnh**, **Mở thư mục mẫu**, đường dẫn `~/.web-tool/templates/<id>/`.

### 5.1 15 mẫu có sẵn

| Mẫu | Ngôn ngữ | Phiên bản | Nhận diện | Dev | Test | Lint |
|---|---|---|---|---|---|---|
| React + Vite | TypeScript | React 19 · Vite 6 | package.json có react + vite | `npm run dev` | `npx vitest run` | `npm run lint` |
| Next.js (App Router) | TypeScript | Next 15 | package.json có next | `npm run dev` | `npx vitest run` | `npm run lint` |
| Vue 3 + Vite | TypeScript | Vue 3.5 · Pinia | package.json có vue | `npm run dev` | `npx vitest run` | `npm run lint` |
| Angular | TypeScript | Angular 19 · standalone | angular.json | `ng serve` | `ng test --watch=false` | `ng lint` |
| Node.js + Express | TypeScript | Node 22 · Express 5 | package.json có express | `npm run dev` | `npm test` | `npm run lint` |
| NestJS | TypeScript | NestJS 11 | package.json có @nestjs/core | `npm run start:dev` | `npm test` | `npm run lint` |
| ASP.NET Core Web API | C# | .NET 8 · Clean Architecture | *.csproj có Microsoft.NET.Sdk.Web | `dotnet run --project src/App.Api` | `dotnet test` | `dotnet format --verify-no-changes` |
| Java Spring Boot | Java | Spring Boot 3 · Java 21 | pom.xml hoặc build.gradle có spring-boot | `./mvnw spring-boot:run` | `./mvnw test` | `./mvnw spotless:check` |
| Go (REST API) | Go | Go 1.23 | go.mod | `go run ./cmd/api` | `go test ./...` | `golangci-lint run` |
| Python FastAPI | Python | Python 3.12 · FastAPI | pyproject.toml có fastapi | `uvicorn app.main:app --reload` | `pytest` | `ruff check . && mypy app` |
| Python Django | Python | Django 5 · DRF | manage.py | `python manage.py runserver` | `python manage.py test` | `ruff check .` |
| PHP Laravel | PHP | Laravel 11 | artisan + composer.json | `php artisan serve` | `php artisan test` | `./vendor/bin/pint --test` |
| Flutter | Dart | Flutter 3.27 | pubspec.yaml | `flutter run` | `flutter test` | `flutter analyze` |
| React Native (Expo) | TypeScript | Expo SDK 52 | app.json có expo | `npx expo start` | `npm test` | `npm run lint` |
| Tối thiểu (script, tool nhỏ) | Bất kỳ | Chỉ lớp vibe | Không khớp mẫu nào | `—` | `—` | `—` |


Lệnh build: React/Vue/Next `npm run build`, Angular `ng build`, NestJS/Express `npm run build`, .NET `dotnet build`, Spring `./mvnw package -DskipTests`, Go `go build ./...`, Flutter `flutter build apk`, Expo `eas build`; Python/PHP không có bước build.

### 5.2 Mẫu là dữ liệu

```
~/.web-tool/templates/<id>/
├── template.json        # id, name, cat, lang, ver, ab, color, detect, cmd, rules, protect, src[]
├── vibe/                # CLAUDE.md.tpl, settings.json.tpl, commands/*, agents/*, docs/*
└── src-skeleton/        # (tuỳ chọn) khung mã nguồn khi tạo repo mới từ đầu
```

```jsonc
{
  "id": "dotnet", "name": "ASP.NET Core Web API", "cat": "be", "lang": "C#", "ver": ".NET 8 · Clean Architecture",
  "ab": ".N", "color": "#8b7cf6",
  "detect": { "files": ["*.csproj"], "contains": { "*.csproj": "Microsoft.NET.Sdk.Web" } },
  "cmd": { "dev": "dotnet run --project src/App.Api", "build": "dotnet build", "test": "dotnet test", "lint": "dotnet format --verify-no-changes" },
  "rules": ["Controller chỉ gọi service ở Application, không gọi DbContext trực tiếp", "..."],
  "protect": ["bin/", "obj/"],
  "src": [{ "path": "src/App.Api/", "note": "Controllers/, Program.cs" }]
}
```

- Nhận diện: chấm điểm từng mẫu theo `detect`, chọn mẫu điểm cao nhất; repo có cả FE và BE thì đề xuất 2 mẫu (monorepo: mỗi thư mục con một mẫu).
- `src` chỉ dùng để **hiển thị và so sánh**, không tự di chuyển mã nguồn. Cấu trúc mã nguồn lệch mẫu chỉ hiện ở mức gợi ý trong docs/02.

---

## 6. API gợi ý

| Method | Path | Mô tả |
|---|---|---|
| GET | `/api/std/repos` | Danh sách repo đã lưu + điểm + mẫu (cache kết quả quét gần nhất) |
| POST | `/api/std/scan` `{repoIds?}` | Quét lại (không truyền = tất cả). Trả `ScanResult[]` |
| GET | `/api/std/preview?repoId&itemId` | Nội dung xem trước: file mới, diff, lệnh git |
| POST | `/api/std/apply` `{repoId, itemIds, branch, commit:true}` | Ghi theo mục 4, trả các bước + điểm mới |
| POST | `/api/std/apply-bulk` `{repoIds}` | Hàng loạt, chỉ mục an toàn. Stream tiến độ qua SSE |
| GET | `/api/templates` · `/api/templates/:id` | Thư viện mẫu |
| POST | `/api/templates/:id/duplicate` · `/api/templates/from-repo` | Nhân bản / tạo mẫu từ repo |
| PUT | `/api/std/repos/:id/template` `{templateId}` | Đổi mẫu so sánh cho repo |

```ts
type ItemType = 'add' | 'move' | 'fix' | 'ok' | 'extra';
interface ScanItem { id: string; type: ItemType; path: string; to?: string; reason: string;
  manual?: boolean; split?: boolean; defaultSelected: boolean; fileCount?: number }
interface ScanResult { repoId: string; templateId: string; detectReason: string; score: number; items: ScanItem[]; scannedAt: string }
```

---

## 7. Trường hợp đặc biệt

- Repo không phải git: tắt tuỳ chọn tạo nhánh/commit, ghi thẳng, cảnh báo "Không hoàn tác được".
- Đang có thay đổi chưa commit: hỏi stash.
- Repo trên nhánh `main`/`master`: vẫn tạo nhánh mới, không bao giờ commit thẳng.
- File bị khoá / không có quyền ghi: đánh dấu mục lỗi, các mục khác vẫn chạy.
- Hai mẫu khớp ngang nhau: hiện cả hai, mặc định mẫu có nhiều file khớp hơn.
- Đổi mẫu sau khi đã chuẩn hoá: quét lại; file của mẫu cũ không còn trong mẫu mới → "Không thuộc mẫu", không xoá.

## 8. Checklist nghiệm thu

- [ ] Nút sidebar hiện "N cần sửa"; điểm cạnh tên repo chỉ khi < 10, không làm vỡ dòng có nhãn "Chờ"
- [ ] Danh sách repo sắp từ điểm thấp đến cao; bấm đổi repo, chip lọc, checkbox hoạt động
- [ ] Xem trước đúng cho cả 5 loại mục; mục Cần bạn không có checkbox
- [ ] Áp dụng: tạo nhánh, 1 commit, không push, điểm cập nhật cả trong overlay và sidebar
- [ ] Không có thao tác nào xoá hoặc ghi đè file
- [ ] Ghi ra ngoài danh sách trắng (src/, package.json, .env, ../) bị chặn, có unit test
- [ ] Thư mục docs bị code tham chiếu thì thành mục Cần bạn, không tự chuyển
- [ ] Hàng loạt bỏ qua mục Cần bạn, repo lỗi không chặn repo khác
- [ ] Thư viện: tìm kiếm, đổi mẫu, 2 tab CLAUDE.md / Lệnh, "Kiểm tra repo với mẫu này" chuyển tab đúng repo
- [ ] Esc đóng overlay

## 9. Ảnh (`anh-chuan-hoa/`)

| File | Nội dung |
|---|---|
| 00-loi-vao-sidebar.png | Nút Chuẩn hoá repo + điểm cạnh từng repo |
| 01-kiem-tra-repo.png | Tab Kiểm tra, chưa chọn mục |
| 02-xem-truoc-chen-them.png | CLAUDE.md thiếu mục Lệnh, diff chèn thêm |
| 03-xem-truoc-chuyen-cho.png | `Docs/ → docs/`, lệnh git mv |
| 04-xem-truoc-tao-moi.png | settings.json sẽ tạo |
| 05-muc-can-ban.png | Mục cần bạn, nút nhờ Claude viết từ code |
| 06-da-ap-dung.png | Sau khi áp dụng, điểm 2 → 9 |
| 07-claude-md-qua-dai.png | CLAUDE.md 412 dòng, tách sang docs |
| 08-thu-vien-cau-truc.png | Thư viện, mẫu ASP.NET Core |
| 09-thu-vien-lenh-quy-tac.png | Mẫu React + Vite, tab Lệnh & quy tắc |
| 10-thu-vien-tim.png | Tìm "py" |
| 11-diem-canh-repo.png | Điểm cạnh tên repo sau khi sửa |
