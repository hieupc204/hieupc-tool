# Web Tool

Bộ công cụ chạy trên web phục vụ việc phát triển phần mềm, dùng trên chính máy của mình. Tool đầu tiên là **Terminal**: mở shell của máy ngay trong trình duyệt, tối ưu cho việc chạy AI agent trên nhiều repo.

Việc còn lại và các điểm cần quyết định nằm ở [CHECKLIST.md](CHECKLIST.md).

## Chạy

```bash
npm install
npm run dev      # mở http://localhost:5180
```

| Lệnh | Tác dụng |
|---|---|
| `npm run dev` | Chạy server (cổng 3001) và giao diện (cổng 5180) cùng lúc, tự nạp lại khi sửa code |
| `npm run build` | Kiểm tra kiểu và build giao diện vào `dist/` |
| `npm start` | Chạy bản production trên một cổng duy nhất, 3001 (cần `npm run build` trước) |
| `npm run typecheck` | Chỉ kiểm tra kiểu |
| `npm test` | Unit test (hiện có cho Chuẩn hoá repo: `server/std/std.test.ts`) |

Lưu ý khi dev:

- Mở đúng `http://localhost:5180`. Cổng 3001 chỉ là API nên sẽ hiện "Cannot GET /"; `127.0.0.1:5180` không kết nối được vì Vite chỉ nghe trên `localhost`.
- Giao diện dev cố định ở cổng 5180 (để không đụng các dự án Vite khác dùng 5173); cổng bận thì Vite báo lỗi thay vì tự nhảy cổng.
- Sửa file trong `server/` làm server khởi động lại, mọi phiên terminal đang mở sẽ bị ngắt.

**Dùng tool để sửa chính repo này:** mỗi tab terminal (kể cả `claude` chạy trong đó) là process con của server, server khởi động lại là tab chết theo. Vì vậy:

- Mở `claude` trong bản **dịch vụ nền 3100** (`npm run service`, chạy không có watch): agent sửa `server/*.ts` cũng không làm server khởi động lại.
- Xem thử thay đổi ở một bản khác: chạy `npm run dev` trong một tab của 3100 rồi mở `localhost:5180`. Bản dev khởi động lại thoải mái, không đụng 3100.
- **Không** code trong `npm run dev`: `tsx watch` khởi động lại server mỗi lần sửa `server/`, giết luôn phiên agent đang sửa.
- 3100 phục vụ `dist/` của chính repo: `npm run build` xong thì tải lại trang 3100 là thấy giao diện mới (shell không chết). Thay đổi phía server chỉ có hiệu lực sau `npm run service update`, lệnh này đóng hết tab, nên chạy lúc rảnh rồi mở lại phiên bằng **Log phiên › Mở lại trong terminal** (`claude --resume`).

### Chạy nền trên Mac (tự bật khi đăng nhập)

Chạy thẳng trên máy nên `claude` dùng chung đăng nhập, `~/.claude`, git, ssh của Mac. Cài một lần:

```bash
npm run service install   # build, cài LaunchAgent và bật; từ nay tự chạy mỗi khi đăng nhập
```

Sau đó chỉ cần mở http://localhost:3100 (nên cài thành app trong Chrome: ⋮ › Truyền, lưu và chia sẻ › Cài đặt trang dưới dạng ứng dụng).

| Lệnh | Tác dụng |
|---|---|
| `npm run service update` | Build lại và khởi động lại sau khi pull/sửa code |
| `npm run service restart` / `stop` / `start` | Khởi động lại / dừng / bật |
| `npm run service status` | Xem đang chạy không |
| `npm run service logs` | Xem log (`~/Library/Logs/web-tool.log`) |
| `npm run service uninstall` | Gỡ hẳn, không tự bật nữa |

- Dịch vụ dùng cổng 3100 nên chạy song song được với `npm run dev` / `npm start` / Docker (3001); hai bản dùng chung `data/` và `~/.claude`. Đổi cổng: `WEB_TOOL_SERVICE_PORT=xxxx npm run service install`.
- Cài đặt giao diện (theme…) lưu trong trình duyệt theo từng cổng, nên ở 3100 sẽ bắt đầu lại từ mặc định.
- Đường dẫn node (nvm) và `PATH` được ghi lúc cài; đổi phiên bản Node thì chạy lại `install`.
- Khởi động lại dịch vụ sẽ ngắt các phiên terminal đang mở.

### Chạy bằng Docker

```bash
docker compose up -d --build     # mở http://localhost:3001
docker compose logs -f           # xem log
docker compose down              # dừng
```

- Terminal là shell **trong container** (Linux, zsh, có sẵn git), không phải shell của máy. Chỉ thấy được thư mục đã gắn vào.
- Terminal mới mở ở thư mục home (`~`) như trên máy. Thư mục code (`WORKSPACE`, mặc định `/Volumes/HIEUPC-DATA/Project`) được gắn vào đúng đường dẫn như trên máy, nên repo đã lưu vẫn mở được; trong home có sẵn lối tắt `~/Project` tới thư mục này. Đổi bằng `WORKSPACE=/đường/dẫn docker compose up -d`.
- `data/` gắn vào container nên danh sách repo dùng chung với lúc chạy `npm run dev`.
- `~/.gitconfig` và `~/.ssh` của máy được gắn chỉ đọc để git commit/push như bình thường.
- Prompt của terminal có dạng `<user>@<tên máy>` giống máy thật, lấy từ file `.env` (không đưa vào git). Lần đầu tạo bằng:
  `printf "WEB_TOOL_USER=%s\nWEB_TOOL_HOSTNAME=%s\n" "$(whoami)" "$(hostname -s)" > .env`
  Không có file này thì tên máy là `web-tool`.
- Cổng chỉ mở trên `127.0.0.1`; phải mở bằng `localhost` (đổi cổng bằng `WEB_TOOL_PORT`).
- Image có sẵn Claude Code (`claude`). Lần đầu chạy `claude` sẽ được hỏi đăng nhập: trên Mac, Claude Code lưu đăng nhập trong Keychain nên container không dùng chung được. Đăng nhập và cấu hình được giữ trong volume `claude-config`, build lại không mất. Claude Code không tự cập nhật trong container; build lại bằng `docker compose build --no-cache` để lên bản mới.
- Công cụ khác chưa có trong image thì cài thêm vào `Dockerfile`. Tìm file gốc khi kéo thả (Spotlight) không chạy trong container, trang sẽ tự gửi bản sao lên.

Biến môi trường (đều không bắt buộc):

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | `3001` | Cổng của server |
| `HOST` | `127.0.0.1` | Địa chỉ server nghe |
| `WEB_TOOL_CWD` | thư mục home | Thư mục mở đầu của terminal không gắn với repo nào |
| `WEB_TOOL_BUSY_MS` | `3000` | Terminal in ra liên tục bao lâu thì coi là "đang chạy" |
| `WEB_TOOL_QUIET_MS` | `5000` | Im lặng bao lâu sau khi chạy thì coi là "xong" |

## Tính năng của tool Terminal

**Giao diện** (theo `UI_DESIGN_SPEC.md`)
- Ba cột: sidebar trái (Web Tool › Terminal › Repo đã lưu, nút Cài đặt ở đáy) · thanh tab + terminal + status bar · panel phải (Agent / Thay đổi / Cây thư mục).
- Màu lấy từ token trong `src/styles.css` (`--bg`, `--acc`…): một màu nhấn tím, ba màu trạng thái xanh lá xong, vàng chờ bạn, đỏ lỗi. Chữ Inter cho giao diện, JetBrains Mono cho terminal.
- Chấm trạng thái dùng chung ở repo, tab, status bar, panel và dải thu gọn: xám rảnh, tím đang chạy, vàng chờ bạn, xanh vừa xong. Mỗi tab một nguồn trạng thái, mọi chỗ cùng đọc.
- Phím tắt: `⌘,` mở Cài đặt, `⌘B` ẩn/hiện sidebar, `⌘J` thu gọn/mở panel phải.
- Dưới 900px sidebar nổi đè lên nội dung; dưới 640px chỉ còn terminal, dải tiến độ mini là chỗ duy nhất hiện tiến độ. Tắt hết animation khi hệ thống bật giảm chuyển động.

**Terminal**
- Shell đăng nhập của máy (`$SHELL`, mặc định zsh), nhiều tab, tự co giãn theo cửa sổ. Thanh tab chỉ có nút sidebar, các tab và `+`.
- Status bar kiểu powerline: nhánh git (bấm để chuyển nhánh) → thư mục, sau đó số file `+mới ~sửa -xoá` và `↑ ↓` so với origin, bên phải là trạng thái agent (bấm để mở panel Agent).

**Cài đặt** (nút ⚙ ở đáy sidebar)
- Modal có ô tìm kiếm trên mọi mục, đóng bằng `×`, Esc hoặc bấm ra ngoài. Các mục khai báo bằng mảng trong `TerminalSettings.tsx`; thêm chức năng chỉ cần thêm phần tử.
- Giao diện: theme terminal dạng thẻ xem trước (Calamity mặc định): 10 theme tuyển chọn và đủ thư viện 912 theme, có ô tìm, lọc Tối / Sáng, hiện dần 48 thẻ mỗi lần, lấy từ [iTerm2-Color-Schemes](https://github.com/mbadolato/iTerm2-Color-Schemes), MIT), cỡ chữ, giãn dòng.
- Chung: khôi phục các tab khi mở lại trang (tắt thì mở một terminal mới).
- Mức sử dụng: % đã dùng của phiên 5 giờ và của tuần, giờ làm mới, nhận xét "đúng tiến độ" / "nhanh hơn tiến độ" so với phần tuần đã trôi. Số liệu lấy từ **status line** của Claude Code: bấm "Bật" để thêm status line vào `settings.json` (chỉ khi bạn chưa có status line riêng, không ghi đè), sau đó mỗi lần `claude` chạy trong tab web-tool là số liệu được cập nhật, lưu ở `data/usage.json`; status line của claude cũng hiện `Opus 5.5 · phiên 6% · tuần 51%`. Có tuỳ chọn hiện `phiên x%` ở status bar và cảnh báo khi vượt 70/80/90%.
- Terminal: shell mặc định (theo `/etc/shells`, áp dụng cho tab mới), kiểu con trỏ, con trỏ nhấp nháy, số dòng lưu lại.
- Thông báo, Agent (bật/tắt hook, nhắc lập danh sách bước, pháo hoa khi xong và chữ hiện trên pháo hoa theo tình huống: có bước lỗi / sửa nhiều file / chạy lâu / xong nhanh / ngẫu nhiên), Repo (gỡ khỏi danh sách), Phím tắt.
- **Bảng giá token**: giá USD / 1 triệu token theo model (input, output, ghi cache, đọc cache), dùng cho chi phí ước tính ở Báo cáo token và Log phiên. Sửa từng ô, thêm/xoá model, "Về giá mặc định". Model khớp theo tiền tố dài nhất (`claude-opus-5-5` khớp cả `claude-opus-5-5-20261001`); ghi cache 1 giờ tính 2× giá input, fast mode ×2. Model có trong log mà chưa có giá thì báo "Thiếu giá model …" kèm nút thêm dòng. Lưu ở `data/pricing.json`; đổi giá là cả hai màn tính lại ngay. Giá mặc định nằm trong `shared/pricing.ts`. Dùng gói Pro/Max thì đây chỉ là số để so sánh, không phải tiền bị trừ.
- Cập nhật thư viện theme: `git clone --depth 1 https://github.com/mbadolato/iTerm2-Color-Schemes.git /tmp/schemes && node scripts/import-themes.mjs /tmp/schemes`.

**Repo đã lưu** (menu con của mục Terminal ở thanh bên)
- Thêm repo: bấm biểu tượng thư mục bên phải tiêu đề "REPO ĐÃ LƯU" để duyệt và chọn thư mục trên máy.
- Tên repo luôn hiện đủ: phần tiền tố chung với repo khác (vd. `ecom-platform-channel-`) mờ, phần riêng in đậm. Rê chuột hiện đường dẫn đầy đủ, nhánh, trạng thái agent; repo có agent đang chờ hiện badge "Chờ".
- Bấm vào repo: chuyển về tab đang mở của repo đó, chưa có thì mở tab mới. Rê chuột: `⑂` tạo worktree, `+` mở thêm tab, `×` bỏ khỏi danh sách (không xoá thư mục).
- Hộp duyệt thư mục gắn nhãn `git` cho repo, ẩn thư mục bắt đầu bằng dấu chấm, và mở lại ở nơi duyệt lần trước. Có ô tìm khi danh sách hơn 6 repo.

**Thông báo khi chạy xong**
- Tab có việc đang chạy hiện chấm tím nhấp nháy; xong mà chưa xem thì chấm xanh, tiêu đề trang hiện số tab đang chờ, ví dụ `(1) Web Tool`.
- Bật thông báo của trình duyệt trong Cài đặt › Thông báo; bấm vào thông báo sẽ về đúng tab.

**Panel phải** (rộng 300px, kéo mép trái để đổi, `›` thu thành dải 46px)
- **Agent**: linh vật **GUBI** (SVG động, `gubi.js` theo `GUBI_SPEC.md`) đổi dáng theo việc agent đang làm: nghĩ, đọc, tìm, sửa, build, test, push, chạy lệnh, chờ bạn (bong bóng `?`), lỗi, xong (bong bóng `✓`), ngủ khi rảnh; nhãn `GUBI · <TRẠNG THÁI>` bên dưới. Kèm tên việc (câu prompt vừa gửi), thời gian, số lần gọi tool, số lần sửa file; agent hỏi thì có khung câu hỏi. Timeline các bước: ô icon theo loại bước (đọc, tìm, sửa, build, test, sửa lỗi, commit, push, git, deploy, subagent, lệnh khác), bước đang chạy có vệt sáng chạy quanh viền và icon chuyển động, bước xong có ✓, chờ bạn có `?`. Xong hết thì bắn pháo giấy, xong lượt có làm việc thì bắn pháo hoa ghép thành chữ (đặt trong Cài đặt › Agent). Footer có nút **Dừng** (gửi Esc vào terminal để ngắt agent).
- **Thay đổi**: diff các file chưa commit, đánh dấu đã xem. Nút ⤢ cạnh "Đã xem" mở diff của file trong popup lớn (xem dưới).
- **Cây thư mục**: icon theo ngôn ngữ, thư mục tô màu theo tên, trạng thái git bằng chấm ở góc icon + màu chữ + mã (M sửa, A/U mới, D xoá), thư mục có pill số file thay đổi; nút "Chỉ file thay đổi". Bấm file thì mở popup lớn. Bên dưới là terminal phụ của repo.
- **Popup xem file** (`FileModal.tsx`): gần toàn màn hình, tô màu như VS Code bằng [Shiki](https://shiki.style) với theme Dark+ (cùng grammar với VS Code, ~330 ngôn ngữ; thư viện và từng ngôn ngữ chỉ tải khi mở file đầu tiên). Bấm số dòng để đánh dấu; "Xuống dòng"; "Chép đường dẫn"; "Mở bằng VS Code" (mở đúng dòng đang đánh dấu); thanh dưới hiện số dòng, dung lượng, ngôn ngữ; Esc hoặc bấm ra ngoài để đóng; tìm trong file bằng ⌘F. File trên 400KB hiện chữ thường, trên 5.000 dòng hiện trước một phần.
  - File đang thay đổi có hai tab **Thay đổi / Nội dung**. Tab Thay đổi: nền dòng thêm/xoá theo màu VS Code, hai cột số dòng cũ/mới. Màu code đúng cả ở dòng xoá vì tool tô màu cả bản HEAD và bản trên đĩa rồi ghép theo số dòng (không tô từng mẩu rời).
  - "Toàn bộ file" xem diff giữa cả file (mở là cuộn tới chỗ đổi đầu tiên), ↑ ↓ hoặc F7 / Shift+F7 qua từng đoạn đổi, ‹ › hoặc `[` `]` sang file thay đổi trước/sau, ô "Đã xem" dùng chung với danh sách.
- Bảng icon gom trong `src/tools/terminal/icons.ts`: thêm loại file, màu thư mục hay loại bước chỉ cần thêm một dòng.

**Dải tiến độ mini** (dưới thanh tab)
- Hiện khi agent đang chạy hoặc chờ: chuỗi icon bước + `n/N · trạng thái · bước hiện tại`. Xong thì hiện "Xong" 3 giây rồi ẩn. Bấm để mở panel Agent.

**Log phiên** (nút ở đáy sidebar, kèm số phiên hôm nay)
- Đọc transcript Claude Code ở `~/.claude/projects/*/*.jsonl`, gom phiên theo ngày, lọc theo repo / trạng thái, tìm theo chữ (tô vàng chỗ khớp, tự cuộn tới chỗ đầu tiên).
- Mỗi phiên tách thành các lượt **INPUT → TOOL → (HỎI BẠN) → OUTPUT**, kèm token và chi phí ước tính từng lượt; subagent được tính vào lượt đã gọi nó. Chế độ xem: Đầy đủ / Chỉ Input→Output / Chỉ lỗi. Tool bấm để mở, "Xem đủ" để lấy toàn bộ output.
- "↻ Mở lại trong terminal": mở tab mới ở đúng thư mục của phiên và chạy `claude --resume <id>`.
- Nút "Báo cáo token" ở header để chuyển qua lại với Báo cáo token.

**Báo cáo token** (nút ở đáy sidebar, kèm số token hôm nay; thay cho tool "Thống kê" cũ)
- Server đọc dần phần mới của transcript mỗi 60 giây và giữ bản gọn từng câu trả lời trong `data/token-usage/` (Claude Code tự xoá transcript sau 30 ngày, kho này thì giữ mãi). API `GET /api/usage` trả tổng theo ngày × repo; mọi phép gom theo kỳ / repo làm ở trình duyệt.
- Xem theo Ngày / Tháng / Năm, ‹ › chuyển kỳ, "30 ngày gần nhất". Bấm cột hoặc dòng bảng để đi xuống cấp nhỏ hơn (Năm → Tháng → Ngày).
- 5 thẻ KPI: tổng token, chi phí ước tính, số phiên, trung bình / ngày dùng (kèm ngày cao nhất), repo dùng nhiều nhất; % so với kỳ trước (kỳ trước bắt đầu trước ngày có log đầu tiên thì ghi "Chưa có số liệu kỳ trước").
- Biểu đồ cột chồng (tối đa 5 repo + "Khác"), rê chuột để xem chi tiết, công tắc Token / Chi phí. Khung "Theo repo" (bấm để chỉ xem repo đó) và thanh tỉ lệ loại token.
- Lọc repo: dropdown có ô tìm, "Chỉ repo này", "Top 5", chip "Trừ …". Esc đóng dropdown trước rồi mới đóng màn.
- Bảng theo kỳ (dòng "Cộng" dính đáy) và bảng theo repo (sắp xếp từng cột, bấm dòng để mở chi tiết theo kỳ). "Xuất CSV" đủ từng repo, có BOM để Excel đọc đúng tiếng Việt.
- Màu repo cố định theo tổng token từ trước tới nay, dùng chung với Log phiên.

**Chuẩn hoá repo** (nút ở đáy sidebar, kèm "N cần sửa"; điểm `x/10` cạnh tên repo chưa đạt, bấm để mở thẳng repo đó). Đặc tả: `docs/features/chuan-hoa-repo/`.
- **Kiểm tra repo**: quét các repo đã lưu, so lớp vibe (`CLAUDE.md`, `.claude/settings.json`, `.claude/commands/`, `.claude/agents/`, `docs/00…09`, `.gitignore`) với mẫu nhận diện theo stack. Mỗi mục là Thiếu / Sai chỗ / Chưa đạt / Đúng / Không thuộc mẫu / Cần bạn; điểm = mục đúng / (tổng − mục không thuộc mẫu) × 10. Kết quả quét được nhớ theo HEAD + trạng thái working tree (`data/std.json`).
- Bấm một mục để xem trước: nội dung file sẽ tạo, lệnh `git mv` và các dòng đường dẫn sẽ sửa, phần chèn thêm vào cuối file, cách tách CLAUDE.md quá 300 dòng.
- **Áp dụng**: working tree phải sạch (hoặc chọn "Stash rồi tiếp tục") → tạo nhánh `chore/vibe-structure` (trên main/master luôn tạo) → chuyển chỗ → tạo file → chèn thêm → 1 commit, **không push**. Lỗi giữa chừng thì trả repo về như cũ và xoá nhánh vừa tạo.
- An toàn: chỉ ghi vào `CLAUDE.md`, `.claude/**`, `docs/**`, `.gitignore`, `.mcp.json`; không bao giờ đụng `.env*`, `CLAUDE.local.md`, `.claude/settings.local.json` hay mã nguồn; không xoá, không ghi đè (trùng tên thì ghi `*.vibe-new.md`); thư mục docs mà code đang tham chiếu thì để "Cần bạn". File mới bị `.gitignore` (của repo hoặc toàn máy) bỏ qua thì để trên đĩa và báo, không ép commit.
- "Chuẩn hoá N repo đã chọn": làm tuần tự, chỉ mục an toàn, repo có thay đổi chưa commit bị bỏ qua. "Nhờ Claude viết từ code" mở tab terminal ở repo và chạy `claude` với lời nhắc viết docs.
- **Thư viện cấu trúc**: 15 mẫu (React, Next, Vue, Angular, Express, Nest, ASP.NET Core, Spring, Go, FastAPI, Django, Laravel, Flutter, React Native, Tối thiểu) lưu ở `~/.web-tool/templates/<id>/` (đổi bằng `WEB_TOOL_TEMPLATES_DIR`), chép lần đầu từ `server/std/templates/`. Xem cây lớp vibe + cây mã nguồn chuẩn, CLAUDE.md sinh ra, lệnh và quy tắc; "Kiểm tra repo với mẫu này" (ghim mẫu cho repo), "Nhân bản để tuỳ chỉnh", "Mở thư mục mẫu", "Tạo mẫu riêng từ repo…".

**Theo dõi agent (Claude Code)**
- Agent hỏi hoặc xin quyền: mọi chấm chuyển vàng, repo có badge "Chờ", thông báo "agent đang chờ bạn". Xong lượt thì báo ngay, không chờ terminal im lặng 5 giây.
- Bật một lần: panel Agent hoặc Cài đặt › Agent → "Bật theo dõi agent". Tool thêm hook vào `~/.claude/settings.json` (Docker: trong volume `claude-config`), bản cũ được sao lưu thành `settings.json.web-tool.bak`, các hook sẵn có giữ nguyên; bấm "Tắt" để gỡ đúng phần đã thêm. Hook chỉ gửi dữ liệu khi `claude` chạy trong terminal của web-tool (nhờ biến `WEB_TOOL_AGENT_TOKEN` riêng của từng tab), chạy ở chỗ khác thì không làm gì.
- Sau khi bật cần mở tab terminal mới và khởi động lại `claude`.
- **Tự lập danh sách bước** (Cài đặt › Agent, mặc định bật): mỗi lần gửi prompt trong terminal của web-tool, hook dặn Claude khai báo **toàn bộ các bước trước khi làm** cho mọi việc có dùng công cụ, kể cả sửa nhỏ (chỉ bỏ qua câu hỏi trả lời ngay); agent vẫn bắt tay làm mà chưa khai thì hook nhắc thêm một lần ngay sau việc đầu tiên, nên panel hiện đủ kế hoạch ngay từ đầu và bước đang làm sáng lên khi agent tới đó. Claude dùng công cụ todo/task nếu có; bản `claude` không có công cụ này thì dùng hai lệnh có sẵn trong terminal của web-tool (`server/bin`): `wt-plan "Bước 1" "Bước 2" …` và `wt-step N` / `wt-step done`. Hook tự cho phép hai lệnh này (không hỏi quyền), chỉ khi lệnh đứng một mình, không ghép `;` `&&` `|` `$( )`. Mỗi bước nhớ lệnh thật agent đã chạy trong bước đó để chọn icon và hiện ở dòng mô tả. Lưu trong `data/agent-settings.json`. Hook cài từ bản trước cần bấm "Cài lại".
- Agent định dừng mà danh sách bước còn dở thì hook chặn lần dừng đó một lần để nó cập nhật bước cho khớp rồi mới dừng.
- Agent không lập danh sách bước thì panel hiện **Hoạt động**: mỗi lần agent gọi tool là một bước (icon theo lệnh thật, vd. `dotnet build` là búa, `git push` là tên lửa). Giữ 10 việc gần nhất, mỗi prompt mới bắt đầu lại.
- Hook lỡ cài ở hai nơi thì sự kiện trùng được bỏ qua. Chưa thấy được giai đoạn bên trong một workflow nhiều agent, chỉ thấy số subagent đang chạy.

**Đồng bộ Claude** (nút ở đáy sidebar, cho repo của tab đang chọn)
- Tự nhận các thư mục dữ liệu Claude CLI của repo trong `~/.claude/projects` (kể cả lần chạy `claude` trong thư mục con của repo), không phải chọn tay; màn liệt kê từng thư mục và số phiên.
- Mang toàn bộ dữ liệu Claude Code CLI của repo sang máy khác: phiên (`claude --resume`), subagent, tool-results, memory, lịch sử file, task, kế hoạch, quyền + MCP của repo trong `~/.claude.json`, lịch sử prompt, `CLAUDE.local.md`, quyền trong `.claude/settings.local.json`. Worktree của Agent song song không tính.
- **Cách chính, không cần đăng nhập gì:** bấm **Tải gói xuống** → trình duyệt tải về file `<repo>__<máy>__<thời điểm>.tar.gz` → kéo file vào thư mục Google Drive (hoặc USB, AirDrop…). Ở máy kia: tải file về, mở repo, bấm **Nhập từ file** (hoặc kéo file vào) → Xem trước → Nhập. Chỉ nhận gói của đúng repo (so link origin).
- Tự động (tuỳ chọn) — chọn **nơi đồng bộ** dùng chung giữa các máy:
  - **Link thư mục Google Drive**: dán link `https://drive.google.com/drive/folders/<id>`. Cần [rclone](https://rclone.org): `brew install rclone`, rồi `rclone config` → tạo remote mới kiểu `drive`, đăng nhập Google. Có nhiều remote thì chọn trong màn.
  - (API vẫn nhận một thư mục trên máy do app đồng bộ quản lý qua `PUT /api/claude-data/settings { syncDir }`, màn không còn nút chọn.)
- **Xuất gói** ghi `<repo>__<máy>__<thời điểm>.tar.gz` + `.manifest.json` vào đó; mỗi máy giữ 3 gói mới nhất.
- Ở máy kia: gói của cùng repo (nhận theo link origin) hiện trong danh sách → **Xem trước khi nhập** → **Nhập vào máy này**. Đường dẫn repo khác nhau giữa hai máy được đổi tự động.
- Nhập không ghi đè: phiên trùng mã lấy bản dài hơn, hai máy rẽ nhánh thì bản kia lưu `.conflict-<máy>`; memory khác lưu `.imported.md`. Có nút **Hoàn tác lần nhập** (sao lưu trong `data/claude-data-backups/`).
- Thoát `claude` trong repo trước khi nhập (đang chạy thì bị chặn). Gói chưa mã hoá và log phiên chứa nguyên văn hội thoại: chỉ dùng thư mục mây của riêng bạn.

## Cấu trúc

Giao diện: React + Vite + TypeScript, hiển thị terminal bằng xterm.js. Server: Express + `ws` + `node-pty`, chạy trực tiếp TypeScript bằng `tsx`.

```
server/
  index.ts        Khởi động Express, gắn API và WebSocket, phục vụ dist/ khi production
  terminal.ts     WebSocket /ws/terminal: mỗi kết nối là một shell (pty)
  activity.ts     Đoán "đang chạy / xong" theo dòng output của shell
  repos.ts        API /api/repos: danh sách repo đã lưu
  fs.ts           API /api/fs/dirs: liệt kê thư mục cho hộp chọn
  review.ts       API /api/review: file thay đổi, diff (?context=), cây thư mục, nội dung file (?rev=base: bản ở HEAD), đổi nhánh
  git.ts          Lệnh git dùng chung: danh sách nhánh, đổi nhánh, worktree
  agent.ts        Cài/gỡ hook Claude Code, nhận sự kiện hook, API /api/agent
  agentState.ts   Dựng trạng thái agent (bước, hoạt động) từ sự kiện hook
  agentFiles.ts   Đếm file agent đã đổi trong lượt (theo git, bắt cả sửa bằng Bash)
  bin/            wt-plan, wt-step: lệnh khai báo bước cho agent
  sessionLog.ts   API /api/sessions: Log phiên (đọc transcript, tách lượt)
  tokenUsage.ts   Kho data/token-usage + API /api/usage cho Báo cáo token
  pricing.ts      API /api/pricing: đọc/lưu data/pricing.json
  uploads.ts      API /api/uploads: tìm đường dẫn thật của file kéo thả, lưu ảnh dán
  security.ts     Kiểm tra nguồn gốc yêu cầu
  std/            Chuẩn hoá repo: templates.ts (thư viện mẫu), detect.ts (nhận diện stack), scan.ts (quét, chấm điểm),
                  apply.ts (áp dụng an toàn, xem trước), safety.ts (danh sách trắng), router.ts (/api/std, /api/templates),
                  templates/ (15 mẫu gốc), std.test.ts (unit test)
shared/
  pricing.ts      Bảng giá mặc định, ước tính chi phí, tên model (dùng chung server và giao diện)
src/
  App.tsx         Khung chung: sidebar danh sách tool, giữ tool đã mở không bị mất trạng thái
  components/SettingsModal.tsx  Modal Cài đặt dùng chung (mục, tìm kiếm, toggle, segmented)
  tools/index.ts  Nơi đăng ký các tool
  tools/terminal/
    TerminalTool.tsx   Quản lý tab, repo, theme, thông báo, phím tắt
    TerminalView.tsx   Một terminal xterm.js nối với một WebSocket
    RepoPanel.tsx      Repo đã lưu ở sidebar (tách tiền tố, tooltip)
    RightPanel.tsx     Panel phải: Agent / Thay đổi / Cây thư mục
    AgentView.tsx      View Agent: GUBI, timeline các bước
    gubi.js            Linh vật GUBI (SVG + CSS animation, theo GUBI_SPEC.md)
    fireworks.ts       Pháo hoa ghép chữ khi agent xong
    FileTree.tsx       Cây thư mục
    FileModal.tsx      Popup xem file / diff
    highlight.ts       Tô màu code bằng Shiki (tải lười)
    PriceSettings.tsx  Cài đặt › Bảng giá token
    log/               Log phiên (LogView.tsx, api.ts)
    report/            Báo cáo token (ReportView.tsx, data.ts)
    std/               Chuẩn hoá repo + Thư viện cấu trúc (StdView.tsx, api.ts, std.css)
    MiniProgress.tsx   Dải tiến độ mini dưới thanh tab
    StatusBar.tsx      Status bar powerline
    TerminalSettings.tsx  Các mục của modal Cài đặt
    icons.ts           Bảng icon: loại bước, file, màu thư mục
    FolderPicker.tsx   Hộp duyệt và chọn thư mục
    themes.ts          Bảng màu các theme
    repos.ts           Gọi API repo và API thư mục
    notifications.ts   Thông báo của trình duyệt
public/
  favicon.svg     Biểu tượng trang
data/             Tự tạo, không đưa vào git
  repos.json          Danh sách repo đã lưu
  agent-settings.json Cài đặt agent, pháo hoa
  usage.json          Mức sử dụng từ status line
  pricing.json        Bảng giá đã sửa (chưa có thì dùng giá mặc định)
  token-usage/        Kho token theo từng câu trả lời của Claude
  std.json            Chuẩn hoá repo: mẫu đã ghim theo repo, kết quả quét gần nhất
```

**Thêm tool mới:** tạo thư mục `src/tools/<tên-tool>/` với một component nhận prop `active`, rồi khai báo vào mảng `tools` trong `src/tools/index.ts`. API phía server gắn dưới `/api/...` trong `server/index.ts` để được kiểm tra nguồn gốc sẵn.

**Giao thức terminal** (JSON qua WebSocket, tham số `cols`, `rows`, `cwd` trên URL):

| Chiều | Tin nhắn |
|---|---|
| Trình duyệt → server | `input` (phím gõ), `resize` |
| Server → trình duyệt | `ready` (id phiên), `output`, `activity` (`busy` / `done`), `exit`, `error` |

## Bảo mật

Tool này cho toàn quyền shell trên máy, nên chỉ dành cho dùng cục bộ:

- Server chỉ nghe trên `127.0.0.1`.
- WebSocket và các API ghi dữ liệu chỉ nhận yêu cầu có `Host` và `Origin` là `localhost` / `127.0.0.1`. Website bên ngoài và kiểu tấn công DNS rebinding bị từ chối với mã 403.
- Mọi trang chạy trên `localhost` của máy này đều được tin, kể cả ứng dụng dev khác.
- Chưa có đăng nhập. **Không đổi `HOST` để mở ra mạng** khi chưa làm phần đăng nhập.

## Giới hạn hiện tại

- Shell chạy độc lập với trang: khoá máy, mất mạng, tải lại trang hay đóng tab trình duyệt thì shell vẫn chạy tiếp; trang tự nối lại và hiện lại màn hình + lịch sử cuộn (5000 dòng), các tab được mở lại đủ. Shell chỉ tắt khi bấm × đóng tab, shell tự thoát, hoặc không ai nối lại trong 24 giờ (`WEB_TOOL_DETACHED_TTL_HOURS`).
- Server khởi động lại (khi dev: sửa file trong `server/`; Docker: `docker compose up --build`) thì mọi shell vẫn bị tắt, tab được mở lại với shell mới.
- Mở web tool ở hai tab trình duyệt cùng lúc: tab mở sau giành lấy các phiên, tab kia báo "đã được mở ở nơi khác".
- "Chạy xong" được đoán theo dòng output: lệnh có quãng im lặng hơn 5 giây giữa chừng bị báo sớm, và chưa phân biệt "xong hẳn" với "agent đang hỏi".
- Thông báo của trình duyệt đã viết nhưng chưa được thử thực tế.
- Trong 9 theme mới xem thử Midnight và Solarized Light.
- Đọc thư mục hiện tại của shell dùng `lsof` (macOS) hoặc `/proc` (Linux); chưa hỗ trợ Windows.
- Log phiên chỉ nhận ra phiên "đang chạy" với tab terminal của cùng một server (3100 và 3001 không thấy tab của nhau).
- Báo cáo token chỉ có số liệu từ ngày bắt đầu dùng (Claude Code chỉ giữ transcript 30 ngày); so sánh với kỳ trước có nghĩa khi kho `data/token-usage` tích luỹ đủ lâu. Chi phí là ước tính theo bảng giá, không phải hoá đơn.
- Diff trong popup mới có kiểu một cột (chưa có kiểu hai cột cũ/mới cạnh nhau).
- Mới có unit test cho Chuẩn hoá repo (`npm test`); các tính năng khác được thử tay trong trình duyệt.
- Chuẩn hoá repo: luật "lệnh trong CLAUDE.md chạy được" chỉ kiểm tra lệnh có tồn tại (không chạy thật); đếm endpoint cho `03_API_CONTRACT.md` là ước lượng theo mẫu route phổ biến. Chưa có bước "Thêm repo" kiểu wizard trong màn này (thêm repo ở sidebar như cũ).

## Ghi chú cài đặt

Bản dựng sẵn của `node-pty` trên macOS thiếu quyền chạy cho file `spawn-helper`, gây lỗi `posix_spawnp failed`. Bước `postinstall` trong `package.json` tự sửa quyền này sau mỗi lần `npm install`.
