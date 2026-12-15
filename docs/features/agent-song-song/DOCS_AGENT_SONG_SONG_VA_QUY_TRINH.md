# Web Tool: Agent song song, quy trình (harness), Review diff, Xem trước

Tài liệu cho dev vibe code. Đọc file này trước, sau đó mở `ui/web-tool-mockup.html` để xem UI chạy được, rồi làm theo `tasks/AGT-01..12.md`.

- UI mẫu: `ui/web-tool-mockup.html` (mở bằng trình duyệt, không cần server). Thêm `#demo` vào cuối đường dẫn để tự chạy demo PRD → Agent.
- Mã nguồn từng phần của mockup: `ui/source/` (HTML/CSS/JS thuần, chỉ để tham khảo cách bố trí và trạng thái, không dùng làm code sản phẩm).
- Ảnh từng màn: `anh/`. Video cả luồng: `anh/demo-prd-den-agent.mp4`.

## 0. Nguyên tắc không được phá

1. **Giữ nguyên layout 3 cột**: sidebar "Web Tool" + REPO ĐÃ LƯU, khu giữa là tab + terminal, panel phải là Agent / Cây thư mục, dưới cùng là thanh trạng thái. Tính năng mới là overlay hoặc phần thêm nhỏ trong vùng có sẵn.
2. **Thanh tab chỉ chứa tab terminal.** Ba nút Review diff, Xem trước, Song song nằm ở **đầu panel phải** dạng icon có số báo (và trên dải dọc khi panel thu gọn).
3. **Mỗi Agent là một tiến trình `claude` thật** chạy trong pty riêng. Web Tool chỉ điều phối và hiển thị, không tự giả lập Agent.
4. **Chữ trên UI dùng lời thường**, không dùng thuật ngữ (hook, gate, worktree) ở chỗ người dùng phải quyết định. Thuật ngữ chỉ ghi nhỏ màu xám hoặc trong mục "Dành cho dev".
5. Không bước nào tự chạy thay người dùng ở chỗ quy trình ghi "Bạn duyệt".

## 1. Khái niệm

| Tên | Nghĩa |
|---|---|
| Phiên chính | Phiên `claude` người dùng gõ trực tiếp ở tab terminal đầu tiên, chạy trên nhánh hiện tại của repo |
| Agent | Một phiên `claude` do Web Tool mở để làm đúng 1 task, có nhánh và thư mục (git worktree) riêng |
| Task | Một file `docs/tasks/<ID>.md` có mô tả, tiêu chí nghiệm thu, file dự kiến sửa, phụ thuộc |
| Quy trình (harness) | Chuỗi bước mọi Agent phải đi qua, mỗi bước có cách cho qua: Tự đi tiếp / Bạn duyệt / Máy kiểm tra |
| Luật an toàn | Hook của Claude Code, luôn chạy, Agent không tự tắt được |
| Hàng chờ | Task đã giao nhưng chưa chạy vì hết chỗ hoặc còn chờ task phụ thuộc |

## 2. Mô hình dữ liệu

```ts
type AgentStatus = 'run' | 'wait' | 'done' | 'err';
type GateType = 'auto' | 'you' | 'hook';
type ModelId = 'auto' | 'opus' | 'sonnet' | 'haiku' | 'fable';

interface Task {
  id: string;            // URL-002
  title: string;
  source: { kind: 'prd' | 'jira' | 'prompt' | 'manual'; ref: string }; // "FR01 · 3.1.2 · tr.10" | "CMS-122"
  size: 'S' | 'M' | 'L';
  description: string;
  acceptance: string[];
  files: string[];       // file dự kiến sửa
  dependsOn: string[];   // id task
  openQuestion?: { id: string; text: string; assumption: string }; // Q-01
  model?: ModelId;       // bỏ trống = theo mặc định
  jiraKey?: string;
}

interface Agent {
  id: string;
  taskId: string;
  title: string;
  branch: string;        // feat/URL-002-...
  worktree: string;      // ../<repo>.wt/URL-002
  model: Exclude<ModelId, 'auto'>;
  status: AgentStatus;
  stageIndex: number;    // vị trí trong Harness.stages đang bật
  stageNote: string;     // "Đang sửa UrlTable.tsx", "1 test đỏ, Agent tự sửa lần 1/2"
  step: number; totalSteps: number;
  elapsedSec: number; tokens: number;
  filesTouched: string[];
  question?: { text: string; options: string[] };
  ptyId: string;         // terminal của Agent
}

interface Harness {
  preset: 'safe' | 'fast' | 'auto' | '';
  stages: { id: 'task'|'plan'|'code'|'test'|'review'|'merge'; gate: GateType; enabled: boolean }[];
  rules: { id: string; enabled: boolean }[];   // xem mục 8.3
  limits: { maxAgents: number; maxTokens: number; timeoutMin: number; autoFixRetries: number };
  defaultModel: ModelId;
}
```

Lưu ở repo: `docs/tasks/*.md` (task), `.claude/harness/harness.json` (bước, giới hạn, model mặc định), `.claude/settings.local.json` (hook). Hai chỗ sau là file riêng của máy, không commit. Trạng thái Agent đang chạy lưu ở máy người dùng, không commit.

## 3. Nút chức năng ở panel phải

Ảnh: `anh/00-thanh-tab-loi-vao.png`, `anh/00b-panel-thu-gon.png`.

Trong header panel phải, sau chữ tiêu đề, thêm 3 icon theo thứ tự: Review diff (số file thay đổi), Xem trước (chấm xanh khi dev server đang chạy), Song song (số Agent, đổi sang màu vàng và đếm số Agent đang chờ bạn nếu có). Khi panel thu gọn, 3 icon nằm trên dải dọc dưới icon Agent / Cây thư mục.

## 4. Danh sách Agent trong panel Agent

Ảnh: `anh/16-panel-agent-danh-sach.png`, `anh/17…19`, `anh/21`.

- Trên cùng panel Agent có khối "AGENT ĐANG CHẠY · N": dòng đầu là **Phiên chính**, sau đó mỗi Agent một dòng gồm GUBI theo hành động, mã task, tên task, nhãn trạng thái (đang chạy thì hiện `bước/tổng`).
- Hai nút nhỏ bên phải tiêu đề: "Quy trình" (mở mục 8), "Tổng quan" (mở mục 5).
- Bấm một Agent:
  - Khu giữa mở **tab terminal của Agent đó** (tab có chấm màu trạng thái, có nút đóng). Dòng đầu terminal ghi model, mã task, worktree, nhánh. Gõ vào ô nhập là gửi cho Agent đó.
  - Panel phải đổi sang thông tin Agent: GUBI, trạng thái, tên, nhãn model (bấm để đổi), nhánh, worktree, thời gian, token; **thanh quy trình dọc** (bước xong có dấu tích, bước hiện tại có ghi chú, vàng khi chờ bạn, đỏ khi máy kiểm tra không đạt); câu hỏi kèm nút trả lời nếu Agent đang hỏi; 5 dòng log gần nhất; file đang sửa (tô vàng nếu Agent khác cũng sửa); nút hành động theo trạng thái (Dừng / Review diff + Gộp vào develop / Xem diff + Nhờ sửa tiếp).
- Bấm tab đầu tiên hoặc dòng "Phiên chính" để quay về. Nội dung panel của phiên chính giữ nguyên như cũ.
- Icon các bước trong danh sách công việc của phiên chính **giữ nguyên**. GUBI chỉ dùng cho mascot và dòng Agent.

## 5. Màn Chạy song song (bảng tổng quan)

Ảnh: `anh/08-song-song.png`, `anh/09-song-song-xung-dot.png`, `anh/15-sau-khi-giao.png`.

- Header: tổng `x/N Agent`, số đang chạy / chờ bạn / xong / lỗi, tổng token; nút "▶ Demo PRD → Agent" (chỉ có ở mockup), "Quy trình", "+ Giao task mới".
- Mỗi Agent một thẻ: GUBI, mã + tên task, nhánh, worktree, nhãn model, nhãn trạng thái; tên bước quy trình + thanh tiến độ + thời gian + token; 6 dòng terminal cuối; câu hỏi và nút trả lời ngay trên thẻ; file đang sửa; nút theo trạng thái. "Mở terminal" đóng overlay và chuyển sang tab terminal của Agent.
- **Cảnh báo trùng file**: khi 2 Agent chưa gộp cùng có một file trong `filesTouched`, hiện băng vàng gợi ý gộp Agent nào trước; nút "Xem 2 Agent này" tô viền hai thẻ.
- **Hàng chờ** ở chân màn: mã + tên task, ghi "chờ URL-001" nếu còn phụ thuộc.
- Quy tắc lấy từ hàng chờ: còn chỗ (`limits.maxAgents`) và mọi `dependsOn` không còn nằm trong hàng chờ hay đang chạy (đã gộp) thì cho chạy. Chạy lại quy tắc mỗi khi một Agent được gộp hoặc bị gỡ.

## 6. Giao task mới

Ảnh: `anh/11…14`, `anh/23-chon-model-khi-giao-task.png`.

Overlay 3 cột: nguồn (trái), danh sách task (giữa), chi tiết task (phải). Có 3 tab.

### 6.1 Từ PRD (cách chính)
1. Chọn file `.docx / .pdf / .md` hoặc file trong `docs/`. Tuỳ chọn: chia theo chức năng (mỗi task ≤ 1–2 ngày) hoặc mỗi FR một task; gắn câu hỏi mở từ `05_OPEN_QUESTIONS`; bỏ qua task đã có hoặc đang chạy; tạo task test E2E riêng.
2. Bấm "Phân task bằng Claude". Hiện 5 bước tiến độ: Đọc tài liệu, Tìm chức năng, Tách task, Phụ thuộc & câu hỏi mở, Đối chiếu `docs/tasks` & Agent.
3. Kết quả: nhóm theo FR, mỗi dòng có ô chọn, mã, tên, nhãn câu hỏi mở (Q-xx), nhãn phụ thuộc (← URL-001), nhãn "đã có" / "đang chạy", cỡ S/M/L. Task đang chạy không chọn được.
4. Chi tiết: nguồn trong PRD, model, câu hỏi mở kèm **giả định tạm**, mô tả, tiêu chí nghiệm thu, file dự kiến, phụ thuộc; nút Sửa / Tách nhỏ / Gộp với… / Xem đoạn PRD.
5. Chân màn: số task đã chọn, bao nhiêu chạy ngay, bao nhiêu vào hàng chờ; ô "Lưu vào docs/tasks", "Tạo issue trên Jira"; model mặc định; nút "Chỉ lưu, chưa giao" và "Giao cho Agent (n)".

Cách gọi Claude để phân task: chạy `claude -p` (không tương tác) với PRD đã chuyển sang markdown, yêu cầu trả JSON đúng kiểu `Task[]`. Kiểm tra JSON bằng schema trước khi hiện. Không ghi file nào cho tới khi người dùng bấm lưu hoặc giao.

### 6.2 Từ Jira
Dán link epic / sprint / issue hoặc JQL, bấm "Lấy issue". Mỗi issue thành một task, giữ `jiraKey`. Issue thiếu tiêu chí nghiệm thu gắn nhãn "thiếu AC" và Claude đề xuất tiêu chí để người dùng duyệt. Tuỳ chọn đồng bộ ngược: Agent bắt đầu → In Progress; xong → In Review + bình luận link PR; ghi token và thời gian vào worklog. Token Jira lưu ở máy người dùng, không đưa vào repo.

### 6.3 docs/tasks có sẵn
Liệt kê các file task chưa giao. Mọi task từ PRD, Jira hay từ yêu cầu ở terminal đều lưu về đây.

## 7. Yêu cầu nhiều việc ở terminal

Ảnh: `anh/25…29`.

Khi người dùng gõ yêu cầu ở phiên chính và Enter:
1. Phân tích yêu cầu thành danh sách việc (mockup tách theo dấu phẩy / "và"; bản thật dùng một lượt Claude ngắn trả JSON gồm tên việc và file dự kiến).
2. Nếu chỉ có 1 việc, hoặc mọi việc đều sửa cùng một file: chạy như bình thường, không hỏi.
3. Nếu có ≥ 2 nhóm việc độc lập: hiện **thẻ trong terminal** với đúng 2 lựa chọn.
   - **1. Chạy như bình thường**: 1 Agent làm lần lượt ở phiên này.
   - **2. Chạy N Agent song song**: N là số gợi ý, chỉnh bằng −/+.
   - Chọn bằng bấm chuột hoặc gõ phím `1` / `2` khi ô nhập trống.
4. Cách tính gợi ý: gom các việc cùng file dự kiến vào một nhóm; `N = min(số nhóm, limits.maxAgents)`, tối thiểu 2. Không cho N vượt số nhóm (ghi lý do "có việc trùng file"). Khi giảm N, dồn nhóm nhỏ vào Agent đang ít việc nhất. Đánh số Agent theo thứ tự việc xuất hiện.
5. Thẻ ghi rõ từng việc thuộc Agent nào, file dự kiến, ước tính thời gian và số lần review cho mỗi cách.
6. Chọn 2: tạo task `REQ-xx` trong `docs/tasks`, đưa vào hàng chờ theo mục 5, Agent xuất hiện ở panel phải; terminal ghi một dòng tóm tắt kèm link "Mở bảng Chạy song song". Không đủ chỗ thì ghi rõ bao nhiêu chạy ngay, bao nhiêu chờ.
7. Chọn 1: phiên chính hiện danh sách việc và tích dần.

## 8. Quy trình làm việc của Agent (harness)

Ảnh: `anh/20-quy-trinh-harness.png`, `anh/20b…`, `anh/20c…`.

Áp dụng cho cả phiên chính (1 Agent) lẫn nhiều Agent. Chạy 1 Agent thì không tạo worktree và không có cảnh báo trùng file.

### 8.1 Các bước mặc định

| # | Bước | Cho qua | Agent làm gì | Không đạt thì |
|---|---|---|---|---|
| 1 | Nhận task | Tự đi tiếp (bắt buộc) | Đọc file task, tạo nhánh và worktree | – |
| 2 | Lập kế hoạch | Bạn duyệt | Viết file sẽ sửa, hướng làm, câu hỏi còn mở | Người dùng sửa / trả lời, Agent viết lại |
| 3 | Viết code | Tự đi tiếp (bắt buộc) | Sửa code theo kế hoạch | – |
| 4 | Chạy test & kiểm tra code | Máy kiểm tra | Test + lint | Agent tự sửa tối đa `autoFixRetries` lần, vẫn đỏ thì trạng thái Lỗi |
| 5 | Xem lại thay đổi | Bạn duyệt | Chờ người dùng xem diff, bình luận | Agent sửa rồi quay lại bước 4 |
| 6 | Gộp vào develop | Máy kiểm tra | Rebase develop, kiểm tra xung đột, test lần cuối, gộp | Agent tự xử lý xung đột, không được thì chờ người dùng |

Ba kiểu chọn nhanh: **An toàn** (bảng trên), **Nhanh** (bước 2 tự đi tiếp), **Tự động hết** (bước 2 và 5 tự đi tiếp, bật thêm luật ghi token).

### 8.2 Màn cấu hình
Đọc từ trên xuống: 1 Chọn nhanh một kiểu; 2 Các bước Agent đi qua (sơ đồ 6 ô nối mũi tên, bấm một ô để xem Agent làm gì, chọn cách cho qua bằng 3 thẻ có giải thích, và "nếu không đạt"); 3 Luật an toàn (câu thường + công tắc, tên hook ghi nhỏ); 4 Giới hạn (nút −/+). Cột phải là **"Ví dụ: task URL-002 sẽ chạy như thế nào"**, cập nhật ngay khi chỉnh, đánh dấu chỗ dừng chờ duyệt và đếm "Bạn cần can thiệp n lần cho mỗi task". Mục "Dành cho dev: file sẽ được ghi" mặc định đóng. Chân màn báo có thay đổi chưa lưu.

### 8.3 Luật an toàn ↔ hook

| Câu trên UI | Hook | Việc cần làm |
|---|---|---|
| Không cho sửa file bí mật và file cấu hình cá nhân | PreToolUse · Edit\|Write | Chặn `.env*`, `.claude/settings.local.json`, `CLAUDE.local.md` và mọi đường dẫn ngoài worktree |
| Không cho chạy lệnh nguy hiểm | PreToolUse · Bash | Chặn `rm -rf`, `git push --force`, `npm publish`, lệnh gọi mạng ngoài danh sách cho phép |
| Tự dọn code gọn sau mỗi lần sửa | PostToolUse · Edit\|Write | `prettier --write`, `eslint --fix` trên file vừa sửa |
| Test còn đỏ thì không được báo "xong" | Stop | Chạy test liên quan + lint; đỏ thì trả lỗi để Agent sửa tiếp, đếm số lần |
| Báo cho bạn khi Agent cần hỏi | Notification | Gửi sự kiện về Web Tool: chấm vàng trên tab, panel, âm báo |
| Ghi lại token và thời gian đã dùng | SubagentStop | Ghi vào Log phiên, dùng cho Báo cáo token |

Mỗi hook là một script trong `.claude/harness/`, được khai báo trong `.claude/settings.local.json`. Bước "Bạn duyệt" do Web Tool giữ: Agent dừng ở trạng thái `wait` cho tới khi người dùng bấm duyệt, sau đó Web Tool gửi câu trả lời vào pty của Agent.

### 8.4 Giới hạn
Số Agent chạy cùng lúc (mặc định 4), số lần tự sửa khi test đỏ (2), thời gian tối đa mỗi task (30 phút), token tối đa mỗi task (300k). Vượt thời gian hoặc token thì dừng Agent, chuyển trạng thái Lỗi và báo người dùng.

## 9. Chọn model cho từng Agent

Ảnh: `anh/22…24`.

- Nhãn model bấm được ở 3 chỗ: chân màn Giao task (mặc định cho các task được giao), chi tiết từng task, thẻ Agent và panel Agent.
- Danh sách: Tự chọn theo độ khó (chỉ có khi giao task), Opus 5.5, Sonnet 5.5, Haiku 5.5, Fable 5.2. Mỗi dòng có một câu mô tả.
- "Tự chọn theo độ khó": cỡ S → Haiku, M → Sonnet, L → Opus.
- Khởi động Agent bằng `claude --model <id>`. Đổi model khi đang chạy: áp dụng từ lượt tiếp theo (lệnh `/model` trong phiên), ghi một dòng vào terminal của Agent.

## 10. Review diff

Ảnh: `anh/01…03`.

Overlay 3 cột. Trái: danh sách file thay đổi, có ô "đã xem", loại (A/M/D), số dòng +/−, số bình luận. Giữa: diff một cột, bấm số dòng để thêm bình luận; bình luận có trạng thái Nháp → Claude đang sửa → Đã sửa (kèm câu trả lời của Claude). Phải: Build / Test / Lint / Coverage, tóm tắt thay đổi do Claude viết, danh sách bình luận.

- "Gửi n bình luận cho Claude": gửi các bình luận nháp vào phiên của Agent sở hữu nhánh đó thành một yêu cầu; khi Agent sửa xong, chạy lại kiểm tra.
- "Duyệt & commit" bị khoá khi test còn đỏ.
- Dữ liệu diff lấy từ `git diff <base>...<branch>`; kết quả kiểm tra lấy từ lần chạy gần nhất của hook Stop.

## 11. Xem trước trực tiếp

Ảnh: `anh/04…07`.

- Thanh trên: địa chỉ dev server, nút tải lại, kích thước Điện thoại 390 / Tablet 820 / Desktop 1280, "Kiểm tra UI", "Chọn phần tử nhờ sửa".
- Khung xem là iframe trỏ tới dev server của repo (hoặc của worktree Agent đang chọn), thu nhỏ cho vừa vùng hiển thị.
- Kiểm tra UI (trước gọi là So trước / sau): hai khung cạnh nhau, "Trước" là nhánh gốc hoặc link bản thiết kế, "Sau" là bản đang làm; "Khoanh chỗ khác" khoanh một vùng trên bản Trước và chỗ tương ứng trên bản Sau kèm ghi chú (khung đánh số trên cả hai, liệt kê ở cột phải), "Nhờ Claude sửa" (thanh Sau hoặc dưới danh sách ở cột phải) gửi danh sách đó cho Claude sửa.
- Chọn phần tử: bấm một phần tử trong trang, hiện ô nhập yêu cầu kèm tên component và `file:dòng` (lấy từ source map / data attribute lúc dev), gửi cho Claude.
- Cột phải: công tắc tự tải lại khi Claude sửa file, nhật ký "Claude vừa sửa", Console (cảnh báo, lỗi, có nút "Nhờ Claude sửa"), danh sách request mạng.

## 12. Kiến trúc gợi ý

- Tiến trình nền (Node): quản lý pty (`node-pty`), git worktree, hàng chờ, đọc/ghi `.claude/harness/` và `docs/tasks/`, nhận sự kiện từ hook qua HTTP nội bộ.
- Giao tiếp với UI qua WebSocket: sự kiện `agent.updated`, `agent.output`, `queue.updated`, `harness.updated`.
- Lấy trạng thái Agent từ: output stream-json của `claude`, hook Notification / Stop, và `git status` của worktree cho `filesTouched`.
- Tạo Agent: `git worktree add ../<repo>.wt/<ID> -b <branch>` → mở pty tại đó → `claude --model <id>` → gửi `/task <ID>`.
- Gộp: `git rebase develop` trong worktree → test → `git merge --ff-only` vào develop → `git worktree remove`.

## 13. Tiêu chí hoàn thành chung

- Layout 3 cột và mọi màn cũ không đổi; thanh tab chỉ có tab terminal.
- Không có lỗi console khi mở từng overlay.
- Đóng overlay bằng Esc, overlay con đóng trước overlay cha.
- Mọi hành động ghi file (`docs/tasks`, `.claude/settings.local.json`, `.claude/harness/`) chỉ xảy ra sau khi người dùng bấm nút lưu / giao / gộp.
- Hai Agent không bao giờ dùng chung một worktree.
