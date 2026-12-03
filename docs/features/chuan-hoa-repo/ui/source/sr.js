{
const $=id=>document.getElementById(id);
const esc=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
/* ---------- Thư viện cấu trúc ---------- */
const CAT={fe:'Frontend',be:'Backend',mb:'Mobile',ot:'Khác'};
const TPL=[
 {id:'react',name:'React + Vite',cat:'fe',lang:'TypeScript',ab:'Re',col:'#3fa9d6',ver:'React 19 · Vite 6',det:'package.json có react + vite',cmd:{dev:'npm run dev',build:'npm run build',test:'npx vitest run',lint:'npm run lint'},rules:['Component dạng function + hooks, không dùng class component','Gọi API qua src/services/api-client.ts, không fetch trực tiếp trong component','Mỗi chức năng nằm trong src/features/<tên>/'],gen:'dist/',
  src:[[0,'src/','Mã nguồn'],[1,'app/','App.tsx, router, providers'],[1,'pages/','Mỗi route 1 trang'],[1,'features/','Gom theo chức năng'],[2,'<feature>/','components/, hooks/, api.ts, types.ts'],[1,'components/ui/','Button, Modal, Table dùng chung'],[1,'hooks/','Hook dùng chung'],[1,'services/','api-client.ts, auth.ts'],[1,'lib/','Hàm tiện ích thuần'],[1,'styles/','Token màu, global.css'],[0,'tests/','Vitest + Testing Library'],[0,'public/','Ảnh, favicon'],[0,'vite.config.ts',''],[0,'.env.example','Biến môi trường mẫu, không chứa giá trị thật']],used:2},
 {id:'next',name:'Next.js (App Router)',cat:'fe',lang:'TypeScript',ab:'N',col:'#e4e2ea',ver:'Next 15',det:'package.json có next',cmd:{dev:'npm run dev',build:'npm run build',test:'npx vitest run',lint:'npm run lint'},rules:['Mặc định Server Component, chỉ thêm "use client" khi cần state hoặc event','Gọi DB và secret chỉ trong server/ hoặc route handler','Không import server/ vào component client'],gen:'.next/',
  src:[[0,'app/','Route theo thư mục'],[1,'(marketing)/','Nhóm route không ảnh hưởng URL'],[1,'dashboard/','page.tsx, layout.tsx, loading.tsx'],[1,'api/','Route handler'],[0,'components/','UI dùng chung'],[0,'features/','Logic theo chức năng'],[0,'server/','Truy cập DB, action, chỉ chạy server'],[0,'lib/','Tiện ích'],[0,'public/',''],[0,'middleware.ts','Auth, redirect'],[0,'next.config.ts','']],used:1},
 {id:'vue',name:'Vue 3 + Vite',cat:'fe',lang:'TypeScript',ab:'V',col:'#42b883',ver:'Vue 3.5 · Pinia',det:'package.json có vue',cmd:{dev:'npm run dev',build:'npm run build',test:'npx vitest run',lint:'npm run lint'},rules:['Dùng <script setup> + Composition API','State chung để trong stores/ (Pinia)','Gọi API qua services/'],gen:'dist/',
  src:[[0,'src/',''],[1,'views/','Mỗi route 1 view'],[1,'components/','Component dùng chung'],[1,'composables/','useXxx()'],[1,'stores/','Pinia store'],[1,'router/','index.ts'],[1,'services/','Gọi API'],[1,'assets/',''],[0,'tests/',''],[0,'vite.config.ts','']],used:0},
 {id:'angular',name:'Angular',cat:'fe',lang:'TypeScript',ab:'A',col:'#e2405f',ver:'Angular 19 · standalone',det:'angular.json',cmd:{dev:'ng serve',build:'ng build',test:'ng test --watch=false',lint:'ng lint'},rules:['Dùng standalone component, không tạo NgModule mới','Service gọi API để trong core/ hoặc features/<f>/data-access','Dùng signal cho state cục bộ'],gen:'dist/',
  src:[[0,'src/app/',''],[1,'core/','Service toàn cục, interceptor, guard'],[1,'shared/','Component, pipe, directive dùng chung'],[1,'features/','Mỗi chức năng 1 thư mục'],[2,'<feature>/','pages/, ui/, data-access/'],[1,'app.routes.ts',''],[1,'app.config.ts',''],[0,'src/environments/',''],[0,'angular.json','']],used:0},
 {id:'node',name:'Node.js + Express',cat:'be',lang:'TypeScript',ab:'Ex',col:'#8cc84b',ver:'Node 22 · Express 5',det:'package.json có express',cmd:{dev:'npm run dev',build:'npm run build',test:'npm test',lint:'npm run lint'},rules:['Route → controller → service → repository, không gọi DB trong controller','Validate request bằng zod ở middleware','Lỗi ném AppError, xử lý tập trung ở errorHandler'],gen:'dist/',
  src:[[0,'src/',''],[1,'routes/','Khai báo URL'],[1,'controllers/','Nhận request, trả response'],[1,'services/','Nghiệp vụ'],[1,'repositories/','Truy vấn DB'],[1,'models/','Kiểu dữ liệu, schema'],[1,'middlewares/','auth, validate, errorHandler'],[1,'config/','Đọc env'],[1,'app.ts',''],[1,'server.ts',''],[0,'tests/','Jest + Supertest'],[0,'.env.example','']],used:0},
 {id:'nest',name:'NestJS',cat:'be',lang:'TypeScript',ab:'Ns',col:'#e0234e',ver:'NestJS 11',det:'package.json có @nestjs/core',cmd:{dev:'npm run start:dev',build:'npm run build',test:'npm test',lint:'npm run lint'},rules:['Mỗi chức năng là 1 module: controller, service, dto, entity','Validate bằng class-validator trong DTO','Không truy cập repository từ controller'],gen:'dist/',
  src:[[0,'src/',''],[1,'modules/',''],[2,'<module>/','*.controller.ts, *.service.ts, *.module.ts, dto/, entities/'],[1,'common/','guard, interceptor, filter, decorator'],[1,'config/',''],[1,'main.ts',''],[0,'test/','e2e'],[0,'nest-cli.json','']],used:0},
 {id:'dotnet',name:'ASP.NET Core Web API',cat:'be',lang:'C#',ab:'.N',col:'#8b7cf6',ver:'.NET 8 · Clean Architecture',det:'*.csproj có Microsoft.NET.Sdk.Web',cmd:{dev:'dotnet run --project src/App.Api',build:'dotnet build',test:'dotnet test',lint:'dotnet format --verify-no-changes'},rules:['Controller chỉ gọi service ở Application, không gọi DbContext trực tiếp','Mỗi tầng 1 project: Api → Application → Domain ← Infrastructure','Migration EF Core tạo bằng dotnet ef, không sửa tay file đã chạy'],gen:'bin/, obj/',
  src:[[0,'App.sln',''],[0,'src/',''],[1,'App.Api/','Controllers/, Program.cs, appsettings.json'],[1,'App.Application/','Services/, DTOs/, Interfaces/, Validators/'],[1,'App.Domain/','Entities/, Enums/, không phụ thuộc gì'],[1,'App.Infrastructure/','Data/DbContext, Repositories/, Migrations/'],[0,'tests/',''],[1,'App.UnitTests/','xUnit'],[1,'App.IntegrationTests/','WebApplicationFactory'],[0,'Directory.Build.props','Phiên bản, analyzer dùng chung']],used:1},
 {id:'spring',name:'Java Spring Boot',cat:'be',lang:'Java',ab:'Sp',col:'#6db33f',ver:'Spring Boot 3 · Java 21',det:'pom.xml hoặc build.gradle có spring-boot',cmd:{dev:'./mvnw spring-boot:run',build:'./mvnw package -DskipTests',test:'./mvnw test',lint:'./mvnw spotless:check'},rules:['controller → service → repository, DTO tách khỏi entity','Migration bằng Flyway trong db/migration','Cấu hình theo profile application-<env>.yml'],gen:'target/',
  src:[[0,'src/main/java/com/acme/app/',''],[1,'controller/',''],[1,'service/',''],[1,'repository/','Spring Data JPA'],[1,'entity/',''],[1,'dto/',''],[1,'config/',''],[1,'exception/','@ControllerAdvice'],[0,'src/main/resources/',''],[1,'application.yml',''],[1,'db/migration/','Flyway V1__init.sql'],[0,'src/test/java/',''],[0,'pom.xml','']],used:0},
 {id:'go',name:'Go (REST API)',cat:'be',lang:'Go',ab:'Go',col:'#00add8',ver:'Go 1.23',det:'go.mod',cmd:{dev:'go run ./cmd/api',build:'go build ./...',test:'go test ./...',lint:'golangci-lint run'},rules:['Code nội bộ để trong internal/, chỉ thứ dùng lại mới vào pkg/','Truyền context.Context làm tham số đầu','Trả lỗi bằng fmt.Errorf("...: %w", err), không panic'],gen:'bin/',
  src:[[0,'cmd/api/','main.go'],[0,'internal/',''],[1,'handler/','HTTP'],[1,'service/',''],[1,'repository/',''],[1,'model/',''],[1,'config/',''],[0,'pkg/','Thư viện dùng lại được'],[0,'migrations/',''],[0,'go.mod',''],[0,'Makefile','dev, test, lint']],used:0},
 {id:'fastapi',name:'Python FastAPI',cat:'be',lang:'Python',ab:'Fa',col:'#05998b',ver:'Python 3.12 · FastAPI',det:'pyproject.toml có fastapi',cmd:{dev:'uvicorn app.main:app --reload',build:'—',test:'pytest',lint:'ruff check . && mypy app'},rules:['Router mỏng, nghiệp vụ trong services/','Schema Pydantic tách khỏi model SQLAlchemy','Migration bằng alembic revision --autogenerate'],gen:'__pycache__/',
  src:[[0,'app/',''],[1,'main.py',''],[1,'api/v1/routers/',''],[1,'core/','config.py, security.py'],[1,'models/','SQLAlchemy'],[1,'schemas/','Pydantic'],[1,'services/',''],[1,'db/','session.py'],[0,'alembic/',''],[0,'tests/',''],[0,'pyproject.toml','']],used:0},
 {id:'django',name:'Python Django',cat:'be',lang:'Python',ab:'Dj',col:'#2ba977',ver:'Django 5 · DRF',det:'manage.py',cmd:{dev:'python manage.py runserver',build:'—',test:'python manage.py test',lint:'ruff check .'},rules:['Mỗi chức năng 1 app trong apps/','Logic nghiệp vụ trong services.py, không nhồi vào views','Không sửa migration đã chạy, tạo migration mới'],gen:'staticfiles/',
  src:[[0,'config/','settings/, urls.py, wsgi.py'],[0,'apps/',''],[1,'<app>/','models.py, views.py, serializers.py, services.py, urls.py, tests/'],[0,'templates/',''],[0,'manage.py',''],[0,'requirements.txt','']],used:0},
 {id:'laravel',name:'PHP Laravel',cat:'be',lang:'PHP',ab:'La',col:'#f05340',ver:'Laravel 11',det:'artisan + composer.json',cmd:{dev:'php artisan serve',build:'—',test:'php artisan test',lint:'./vendor/bin/pint --test'},rules:['Validate bằng FormRequest','Nghiệp vụ trong app/Services, controller mỏng','Dùng Eloquent resource để trả JSON'],gen:'vendor/',
  src:[[0,'app/',''],[1,'Http/Controllers/',''],[1,'Http/Requests/',''],[1,'Models/',''],[1,'Services/',''],[0,'routes/','web.php, api.php'],[0,'database/migrations/',''],[0,'resources/views/',''],[0,'tests/Feature/',''],[0,'composer.json','']],used:0},
 {id:'flutter',name:'Flutter',cat:'mb',lang:'Dart',ab:'Fl',col:'#47c5fb',ver:'Flutter 3.27',det:'pubspec.yaml',cmd:{dev:'flutter run',build:'flutter build apk',test:'flutter test',lint:'flutter analyze'},rules:['Feature-first: data / domain / presentation','State quản lý bằng Riverpod','Không gọi API trong widget'],gen:'build/',
  src:[[0,'lib/',''],[1,'main.dart',''],[1,'core/','theme, router, network'],[1,'features/',''],[2,'<feature>/','data/, domain/, presentation/'],[1,'shared/','widget dùng chung'],[0,'test/',''],[0,'pubspec.yaml','']],used:0},
 {id:'rn',name:'React Native (Expo)',cat:'mb',lang:'TypeScript',ab:'RN',col:'#61dafb',ver:'Expo SDK 52',det:'app.json có expo',cmd:{dev:'npx expo start',build:'eas build',test:'npm test',lint:'npm run lint'},rules:['Route theo thư mục app/ (expo-router)','Style bằng StyleSheet hoặc token dùng chung','Gọi API qua services/'],gen:'.expo/',
  src:[[0,'app/','expo-router'],[1,'(tabs)/',''],[0,'components/',''],[0,'hooks/',''],[0,'services/',''],[0,'assets/',''],[0,'app.json','']],used:0},
 {id:'min',name:'Tối thiểu (script, tool nhỏ)',cat:'ot',lang:'Bất kỳ',ab:'·',col:'#9a96a6',ver:'Chỉ lớp vibe',det:'Không khớp mẫu nào',cmd:{dev:'—',build:'—',test:'—',lint:'—'},rules:['Ghi rõ cách chạy script trong CLAUDE.md'],gen:'',src:[[0,'(giữ nguyên code hiện có)','']],used:1}];
const TP=Object.fromEntries(TPL.map(t=>[t.id,t]));
const vibeTree=t=>[[0,'CLAUDE.md','Claude đọc đầu mỗi phiên'],[0,'.claude/',''],[1,'settings.json','Quyền dùng chung'],[1,'commands/','plan, task, review, test, document'],[1,'agents/',(t.cat==='fe'||t.cat==='mb'?'fe-dev':t.cat==='be'?'be-dev':'dev')+', reviewer, tester'],[0,'docs/',''],[1,'00_PRODUCT_OVERVIEW.md',''],[1,'01_ARCHITECTURE.md',''],[1,'02_CODING_CONVENTIONS.md',''],[1,'03_API_CONTRACT.md',''],[1,t.cat==='be'?'05_DATA_MODEL.md':'04_UI_GUIDE.md',''],[1,'09_OPEN_QUESTIONS.md',''],[1,'features/ · tasks/ · adr/','']];
const claudeMd=(t,repo)=>`# ${repo||'<tên-repo>'}\n\n## Stack\n- ${t.name} (${t.ver}), ${t.lang}\n\n## Lệnh\n- Chạy dev: \`${t.cmd.dev}\`\n- Build: \`${t.cmd.build}\`\n- Test: \`${t.cmd.test}\`\n- Lint: \`${t.cmd.lint}\`\n\n## Cấu trúc\n${t.src.filter(s=>s[0]===0).slice(0,5).map(s=>`- \`${s[1]}\`${s[2]?' '+s[2]:''}`).join('\n')}\n\n## Quy tắc\n- Đọc @docs/01_ARCHITECTURE.md và @docs/02_CODING_CONVENTIONS.md trước khi sửa code\n${t.rules.map(r=>'- '+r).join('\n')}\n- Không commit .env${t.gen?', không sửa '+t.gen:''}\n\n## Khi xong việc\n- Chạy test và lint, sửa hết lỗi rồi mới báo xong`;
/* ---------- Repo đã lưu: kết quả quét (mock) ---------- */
const NOTE={add:'Thiếu',move:'Sai chỗ',fix:'Chưa đạt',ok:'Đúng',extra:'Không thuộc mẫu'};
const ACT={add:'Tạo mới',move:'Chuyển chỗ',fix:'Chèn thêm',ok:'Giữ nguyên',extra:'Không đụng tới'};
const R=[
 {n:'ecom-platform-channel-api',p:'~/EComCore/ecom-platform-channel-api',b:'develop',tpl:'dotnet',items:[
  {t:'fix',p:'CLAUDE.md',w:'Thiếu mục "Lệnh" và "Khi xong việc". Claude không biết chạy test bằng gì.',add:['## Lệnh','- Build: `dotnet build`','- Test: `dotnet test`','- Lint: `dotnet format --verify-no-changes`','','## Khi xong việc','- Chạy test và lint, sửa hết lỗi rồi mới báo xong'],old:['# ecom-platform-channel-api','','API kênh bán hàng FPT.','','## Quy tắc','- Không sửa Migrations đã chạy','- Trả lỗi theo ProblemDetails']},
  {t:'move',p:'Docs/',to:'docs/',w:'Sai hoa thường. Trên Linux và CI, @docs/... trong CLAUDE.md không tìm thấy.',n:6},
  {t:'move',p:'claude-commands/',to:'.claude/commands/',w:'Claude Code chỉ đọc slash command trong .claude/commands/.',n:3},
  {t:'add',p:'.claude/settings.json',w:'Chưa giới hạn quyền: Claude có thể đọc .env và tự push.'},
  {t:'add',p:'.claude/agents/be-dev.md',w:'Chưa có subagent backend.'},
  {t:'add',p:'.claude/agents/reviewer.md',w:'Chưa có subagent soát code.'},
  {t:'add',p:'docs/02_CODING_CONVENTIONS.md',w:'Chưa có quy ước code, reviewer không có gì để đối chiếu.'},
  {t:'fix',p:'docs/01_ARCHITECTURE.md',w:'Còn 3 chỗ TODO và chưa mô tả tầng Infrastructure.',manual:1},
  {t:'fix',p:'.gitignore',w:'Thiếu 2 dòng cho file cá nhân.',add:['# Claude Code (file cá nhân)','CLAUDE.local.md','.claude/settings.local.json'],old:['bin/','obj/','*.user','.vs/']},
  {t:'ok',p:'docs/00_PRODUCT_OVERVIEW.md',w:'Đủ mục tiêu, người dùng, phạm vi.'},
  {t:'ok',p:'docs/03_API_CONTRACT.md',w:'Khớp 14/14 endpoint trong Controllers/.'},
  {t:'extra',p:'notes.txt',w:'Ghi chú cũ. Có thể chuyển nội dung vào docs/09_OPEN_QUESTIONS.md.'},
  {t:'extra',p:'old-docs/',w:'Tài liệu cũ, 4 file .docx.'}]},
 {n:'ecom-platform-channel-mgt-web',p:'~/EComCore/cms-tongdaiwifi/ecom-platform-channel-mgt-web',b:'feature/URL-001-url-management',tpl:'react',items:[
  {t:'fix',p:'CLAUDE.md',w:'Dài 412 dòng, Claude đọc tốn token mỗi phiên. Nên tách phần kiến trúc và quy ước sang docs/.',split:1,old:['# ecom-platform-channel-mgt-web','','## Kiến trúc (186 dòng)','…','## Quy ước đặt tên (148 dòng)','…','## Lệnh','- npm run dev'],add:['## Kiến trúc','Xem @docs/01_ARCHITECTURE.md','','## Quy ước','Xem @docs/02_CODING_CONVENTIONS.md']},
  {t:'add',p:'docs/04_UI_GUIDE.md',w:'Chưa có hướng dẫn UI, Claude tự chọn màu và component.'},
  {t:'fix',p:'.gitignore',w:'Thiếu CLAUDE.local.md.',add:['CLAUDE.local.md'],old:['node_modules/','dist/','.env','.claude/settings.local.json']},
  {t:'ok',p:'.claude/settings.json',w:'Đã cấm đọc .env, cấm push.'},{t:'ok',p:'.claude/commands/',w:'5/5 lệnh.'},{t:'ok',p:'.claude/agents/',w:'fe-dev, reviewer, tester.'},
  {t:'ok',p:'docs/00_PRODUCT_OVERVIEW.md',w:''},{t:'ok',p:'docs/01_ARCHITECTURE.md',w:''},{t:'ok',p:'docs/02_CODING_CONVENTIONS.md',w:''}]},
 {n:'ecom-platform-channel-web',p:'~/EComCore/ecom-platform-channel-web',b:'main',tpl:'next',items:[
  {t:'add',p:'CLAUDE.md',w:'Repo chưa có cấu trúc vibe code.'},{t:'add',p:'.claude/settings.json',w:''},{t:'add',p:'.claude/commands/ (5 file)',w:'plan, task, review, test, document'},{t:'add',p:'.claude/agents/ (3 file)',w:'fe-dev, reviewer, tester'},
  {t:'add',p:'docs/00_PRODUCT_OVERVIEW.md',w:''},{t:'add',p:'docs/01_ARCHITECTURE.md',w:'Tạo khung, nên nhờ Claude viết từ code sau đó.'},{t:'add',p:'docs/02_CODING_CONVENTIONS.md',w:''},{t:'add',p:'docs/04_UI_GUIDE.md',w:''},
  {t:'fix',p:'.gitignore',w:'Thiếu 2 dòng cho file cá nhân.',add:['CLAUDE.local.md','.claude/settings.local.json'],old:['node_modules/','.next/','.env*.local']},
  {t:'extra',p:'README.md',w:'Giữ nguyên. CLAUDE.md sẽ trỏ tới phần "Cài đặt" trong README.'}]},
 {n:'web-en',p:'~/Web/web-en',b:'main',tpl:'vue',items:[
  {t:'ok',p:'CLAUDE.md',w:'86 dòng, đủ mục.'},{t:'ok',p:'.claude/settings.json',w:''},{t:'ok',p:'.claude/commands/',w:''},{t:'ok',p:'.claude/agents/',w:''},{t:'ok',p:'docs/00–04',w:''},{t:'ok',p:'.gitignore',w:''}]},
 {n:'web-tool',p:'~/Project/web-tool',b:'feat/terminal-ui',tpl:'react',items:[
  {t:'add',p:'.claude/agents/tester.md',w:'Chưa có subagent viết test.'},
  {t:'add',p:'docs/tasks/_TEMPLATE.md',w:'/task cần file mẫu này.'},
  {t:'fix',p:'docs/02_CODING_CONVENTIONS.md',w:'Còn ghi "dùng Webpack", repo đã chuyển sang Vite.',manual:1},
  {t:'ok',p:'CLAUDE.md',w:''},{t:'ok',p:'.claude/settings.json',w:''},{t:'ok',p:'.claude/commands/',w:''},{t:'ok',p:'docs/00_PRODUCT_OVERVIEW.md',w:''},{t:'ok',p:'docs/01_ARCHITECTURE.md',w:''}]}];
R.forEach(r=>r.items.forEach(it=>{it.sel=it.t==='add'||it.t==='move'||(it.t==='fix'&&!it.manual)}));
const score=r=>{const tot=r.items.filter(i=>i.t!=='extra').length,ok=r.items.filter(i=>i.t==='ok').length;return Math.round(ok/tot*10)};
let cur=0,filt='all',pick=null,tab='chk',ltpl='dotnet',lview='md',bulk=new Set([0,2]);
const ICO={add:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',move:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15M14 6l6 6-6 6"/></svg>',fix:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 6v8M12 18v.5"/></svg>',ok:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>',extra:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 12h12"/></svg>'};
const ring=(s,sz=34)=>{const c=s>=10?'var(--ok)':s>=7?'#b9d36a':s>=4?'var(--wait)':'var(--err)',L=2*Math.PI*14;return `<svg class="sr-ring" viewBox="0 0 34 34" width="${sz}" height="${sz}"><circle cx="17" cy="17" r="14" fill="none" stroke="#2d2b35" stroke-width="3.4"/><circle cx="17" cy="17" r="14" fill="none" stroke="${c}" stroke-width="3.4" stroke-linecap="round" stroke-dasharray="${L*s/10} ${L}" transform="rotate(-90 17 17)"/><text x="17" y="21" text-anchor="middle" fill="${c}">${s}</text></svg>`};
const tbadge=t=>`<span class="sr-tb" style="--tc:${t.col}">${esc(t.ab)}</span>`;
/* ----- danh sách repo ----- */
const renderRepos=()=>{const ord=R.map((r,i)=>i).sort((a,b)=>score(R[a])-score(R[b]));
 $('srSum').textContent=R.filter(r=>score(r)<10).length+' cần sửa';
 $('srRepos').innerHTML=ord.map(i=>{const r=R[i],s=score(r),t=TP[r.tpl],c={add:0,move:0,fix:0};r.items.forEach(x=>{if(x.t in c)c[x.t]++});
  return `<div class="sr-r${i===cur?' on':''}" data-i="${i}">${s<10?`<input type="checkbox" class="sr-bk" data-i="${i}" ${bulk.has(i)?'checked':''} title="Chọn để chuẩn hoá hàng loạt">`:'<span class="sr-bk0"></span>'}${ring(s)}<div class="sr-rt"><b>${esc(r.n)}</b>${i===(typeof activeIdx==='function'?activeIdx():null)?'<span class="sr-on">Đang mở</span>':''}<small>${tbadge(t)}${esc(t.name)}</small><span class="sr-cnt">${s>=10?'<em class="x-ok">Đạt chuẩn</em>':[c.add&&`<em class="k-add">+${c.add}</em>`,c.move&&`<em class="k-mv">↔${c.move}</em>`,c.fix&&`<em class="k-fx">!${c.fix}</em>`].filter(Boolean).join('')}</span></div></div>`}).join('');
 const nb=[...bulk].filter(i=>score(R[i])<10).length;
 $('srBulk').innerHTML=`<button class="sr-pri sm" id="srBulkGo" ${nb?'':'disabled'}>Chuẩn hoá ${nb} repo đã chọn</button><small>Chỉ làm mục an toàn: tạo file thiếu, chuyển chỗ, chèn thêm. Mục cần bạn để lại.</small>`};
/* ----- cột giữa: các mục ----- */
const renderMid=()=>{const r=R[cur],t=TP[r.tpl],s=score(r);const cnt=k=>r.items.filter(x=>k==='all'||x.t===k).length;
 const list=r.items.filter(x=>filt==='all'||x.t===filt);const ord=['fix','move','add','extra','ok'];
 const sel=r.items.filter(x=>x.sel);
 $('srMid').innerHTML=`<div class="sr-hd">${ring(s,46)}<div class="sr-hdt"><b>${esc(r.n)}${cur===(typeof activeIdx==='function'?activeIdx():null)?' <span class="sr-on">Repo đang mở</span>':''}</b><small><code>${esc(r.p)}</code> · <span class="sr-br">${esc(r.b)}</span></small>
  <div class="sr-st">${tbadge(t)}<span>So với mẫu <b>${esc(t.name)}</b></span><span class="sr-det">✓ ${esc(t.det)}</span><button class="sr-lnk" id="srChg">Đổi mẫu</button></div></div></div>
  <div class="sr-fl">${['all','fix','move','add','extra','ok'].map(k=>cnt(k)||k==='all'?`<button class="chip${filt===k?' on':''}" data-f="${k}">${k==='all'?'Tất cả':NOTE[k]} <span>${cnt(k)}</span></button>`:'').join('')}</div>
  <div class="sr-items sr-scroll">${ord.map(k=>list.filter(x=>x.t===k)).flat().map(x=>{const i=r.items.indexOf(x);return `<div class="sr-it si-${x.t}${pick===i?' on':''}" data-k="${i}">${x.t==='ok'||x.t==='extra'||x.manual?'<span class="sr-cb0"></span>':`<input type="checkbox" class="sr-cb" data-k="${i}" ${x.sel?'checked':''}>`}<span class="sr-ic">${ICO[x.t]}</span><div class="sr-itt"><code>${esc(x.p)}${x.to?` <i>→</i> ${esc(x.to)}`:''}</code>${x.w?`<small>${esc(x.w)}</small>`:''}</div><span class="sr-act">${x.manual?'<em class="k-you">Cần bạn</em>':x.split?'Tách sang docs':x.fixed?'<em class="x-ok2">Đã sửa</em>':ACT[x.t]}</span></div>`}).join('')||'<div class="sr-empty">Không có mục nào.</div>'}</div>`;
 renderRight()};
/* ----- cột phải: xem trước / áp dụng ----- */
const fileBody=(x,r)=>{const t=TP[r.tpl];if(x.p==='CLAUDE.md')return claudeMd(t,r.n);
 if(/settings\.json/.test(x.p))return `{\n  "permissions": {\n    "allow": [\n      "Bash(${t.cmd.test.split(' ')[0]} *)",\n      "Bash(git status)", "Bash(git diff *)", "Bash(git log *)"\n    ],\n    "deny": [\n      "Read(./.env)", "Read(./.env.*)",\n      "Bash(git push *)"\n    ]\n  }\n}`;
 if(/agents\//.test(x.p)){const nm=(x.p.match(/agents\/([\w-]+)/)||[,'dev'])[1];return `---\nname: ${nm}\ndescription: ${nm==='reviewer'?'Soát diff theo docs/02_CODING_CONVENTIONS.md, chỉ đọc':nm==='tester'?'Viết và chạy test cho phần vừa sửa':'Lập trình '+t.name+' theo kiến trúc trong docs/01'}\ntools: Read, Grep, Glob${nm==='reviewer'?'':', Edit, Bash'}\n---\n\nBạn là ${nm} của repo ${r.n}.\n- Đọc docs/01_ARCHITECTURE.md trước khi làm\n- ${t.rules[0]}\n- Chạy \`${t.cmd.test}\` trước khi báo xong`}
 if(/02_CODING/.test(x.p))return `# Quy ước code\n\n## Cấu trúc\n${t.src.filter(s=>s[0]<=1).slice(0,6).map(s=>'- '+s[1]+(s[2]?' — '+s[2]:'')).join('\n')}\n\n## Quy tắc\n${t.rules.map(z=>'- '+z).join('\n')}\n\n## Đặt tên\n- (Claude điền từ code hiện có khi chạy /document)`;
 if(/04_UI/.test(x.p))return '# Hướng dẫn UI\n\n## Màu\n- (lấy từ src/styles/tokens)\n\n## Component dùng chung\n- Button, Modal, Table, Toast\n\n## Trạng thái\n- Rỗng, đang tải, lỗi: mỗi màn đều phải có';
 if(/_TEMPLATE/.test(x.p))return '# <MÃ-TASK> <tên task>\n\n## Mục tiêu\n## Phạm vi\n## Tiêu chí xong\n- [ ] \n## Ghi chú';
 return `# ${x.p.split('/').pop().replace('.md','').replace(/^\d+_/,'').replace(/_/g,' ')}\n\n(khung từ mẫu ${t.name})`};
const renderRight=()=>{const r=R[cur];const sel=r.items.filter(x=>x.sel);const x=pick!=null?r.items[pick]:null;
 const sum={add:0,move:0,fix:0};sel.forEach(i=>sum[i.t]++);const man=r.items.filter(i=>i.manual).length;
 let pv='';
 if(r.done)pv=r.done;
 else if(!x)pv=`<div class="sr-pv0">${score(r)>=10?`<div class="sr-big">${ring(10,64)}</div><b>Repo đạt chuẩn</b><p>Đủ lớp vibe theo mẫu ${esc(TP[r.tpl].name)}. Không cần làm gì.</p>`:`<b>Bấm một mục để xem trước</b><p>Mục <em class="k-add">Thiếu</em> xem nội dung file sẽ tạo, <em class="k-mv">Sai chỗ</em> xem lệnh chuyển, <em class="k-fx">Chưa đạt</em> xem phần chèn thêm.</p>`}</div>`;
 else if(x.t==='add')pv=`<div class="sr-pvh"><span class="k-add">Tạo mới</span><code>${esc(x.p)}</code></div><pre class="sr-code">${esc(fileBody(x,r))}</pre>`;
 else if(x.t==='move')pv=`<div class="sr-pvh"><span class="k-mv">Chuyển chỗ</span><code>${esc(x.p)} → ${esc(x.to)}</code></div><pre class="sr-code"><span class="sr-cmt"># giữ lịch sử git của ${x.n} file</span>\ngit mv ${esc(x.p)} ${esc(x.p.replace(/\/$/,''))}_tmp\ngit mv ${esc(x.p.replace(/\/$/,''))}_tmp ${esc(x.to)}\n\n<span class="sr-cmt"># cập nhật đường dẫn trong CLAUDE.md</span>\n<span class="d-">- @${esc(x.p)}01_ARCHITECTURE.md</span>\n<span class="d+">+ @${esc(x.to)}01_ARCHITECTURE.md</span></pre><p class="sr-n">Đổi qua tên tạm để git nhận cả trường hợp chỉ khác hoa thường trên macOS.</p>`;
 else if(x.t==='fix'&&x.manual)pv=`<div class="sr-pvh"><span class="k-you">Cần bạn</span><code>${esc(x.p)}</code></div><p class="sr-n">${esc(x.w)}</p><p class="sr-n">Mục này cần hiểu nội dung, không sửa tự động được.</p><div class="sr-row"><button class="sr-pri sm" data-gen="1">Nhờ Claude viết từ code</button><button class="tkbtn">Mở file</button></div>`;
 else if(x.t==='fix')pv=`<div class="sr-pvh"><span class="k-fx">${x.split?'Tách sang docs':'Chèn thêm'}</span><code>${esc(x.p)}</code></div><pre class="sr-code">${x.old.map(l=>`<span class="d0">  ${esc(l)}</span>`).join('\n')}\n${x.split?'':`<span class="d+">+ &lt;!-- vibe:added --&gt;</span>\n`}${x.add.map(l=>`<span class="d+">+ ${esc(l)}</span>`).join('\n')}</pre><p class="sr-n">${x.split?'Hai mục dài được chuyển nguyên văn sang docs/01 và docs/02, CLAUDE.md còn khoảng 70 dòng.':'Chỉ thêm vào cuối file, nội dung cũ giữ nguyên.'}</p>`;
 else if(x.t==='ok')pv=`<div class="sr-pvh"><span class="x-ok">Đúng</span><code>${esc(x.p)}</code></div><p class="sr-n">${esc(x.w||'Khớp mẫu.')}</p>`;
 else pv=`<div class="sr-pvh"><span class="k-ex">Không thuộc mẫu</span><code>${esc(x.p)}</code></div><p class="sr-n">${esc(x.w)}</p><p class="sr-n">Web Tool không xoá hay di chuyển file lạ.</p>`;
 const n=sel.length;
 $('srRight').innerHTML=`<div class="sr-pv sr-scroll">${pv}</div>${r.done||score(r)>=10?'':`<div class="sr-ap"><div class="sr-sum"><span><b>${sum.add}</b> tạo mới</span><span><b>${sum.move}</b> chuyển chỗ</span><span><b>${sum.fix}</b> chèn thêm</span>${man?`<span class="k-you2"><b>${man}</b> cần bạn</span>`:''}</div>
  <label class="sr-opt"><input type="checkbox" checked> Tạo nhánh <code>chore/vibe-structure</code> từ <code>${esc(r.b)}</code></label>
  <label class="sr-opt"><input type="checkbox" checked> Gộp thành 1 commit, chưa push</label>
  <button class="sr-pri" id="srApply" ${n?'':'disabled'}>Áp dụng ${n} thay đổi</button></div>`}`};
const runApply=(i,quiet)=>{const r=R[i],sel=r.items.filter(x=>x.sel);const st=[['Tạo nhánh chore/vibe-structure',1],...(sel.some(x=>x.t==='move')?[[`Chuyển chỗ ${sel.filter(x=>x.t==='move').length} mục bằng git mv`,1]]:[]),...(sel.some(x=>x.t==='add')?[[`Tạo ${sel.filter(x=>x.t==='add').length} file từ mẫu ${TP[r.tpl].name}`,1]]:[]),...(sel.some(x=>x.t==='fix')?[[`Chèn thêm vào ${sel.filter(x=>x.t==='fix').length} file`,1]]:[]),['Commit "chore: chuẩn hoá cấu trúc vibe code"',1],['Quét lại',1]];
 sel.forEach(x=>{x.t='ok';x.sel=false;x.fixed=1;x.w=x.to?'Đã chuyển sang '+x.to:'Đã cập nhật theo mẫu';if(x.to){x.p=x.to;delete x.to}});
 const man=r.items.filter(x=>x.manual);const s=score(r);
 r.done=`<div class="sr-done"><div class="sr-big">${ring(s,64)}</div><b>${s>=10?'Repo đã đạt chuẩn':'Đã xong phần tự động'}</b><ol class="sr-steps">${st.map(z=>`<li>✓ ${esc(z[0])}</li>`).join('')}</ol>
  ${man.length?`<p class="sr-n">Còn ${man.length} mục cần bạn: ${man.map(m=>`<code>${esc(m.p)}</code>`).join(', ')}.</p><button class="sr-pri sm" data-gen="1">Nhờ Claude viết docs từ code</button>`:''}
  <p class="sr-n">Xem lại diff trên nhánh <code>chore/vibe-structure</code> rồi tự push khi ổn.</p></div>`;
 if(!quiet){pick=null;render()}};
const render=()=>{renderRepos();renderMid();if(typeof refresh==='function')refresh()};
/* ----- Thư viện ----- */
const renderLib=()=>{const q=($('srQ').value||'').toLowerCase();
 $('srTpl').innerHTML=Object.keys(CAT).map(c=>{const L=TPL.filter(t=>t.cat===c&&(!q||(t.name+t.lang+t.ver).toLowerCase().includes(q)));return L.length?`<div class="sr-cat">${CAT[c]}</div>`+L.map(t=>`<div class="sr-tp${t.id===ltpl?' on':''}" data-t="${t.id}">${tbadge(t)}<div><b>${esc(t.name)}</b><small>${esc(t.lang)} · ${esc(t.ver)}</small></div>${t.used?`<span class="sr-used" title="Số repo đang dùng">${t.used}</span>`:''}</div>`).join(''):''}).join('')||'<div class="sr-empty">Không tìm thấy mẫu.</div>';
 const t=TP[ltpl];const row=(r,v)=>`<div class="sr-tr d${r[0]}${v?' v':''}"><span class="sr-tn">${/\/$/.test(r[1])||/\/ ?$/.test(r[1])?'<i class="fo"></i>':'<i class="fi"></i>'}${esc(r[1])}</span>${r[2]?`<small>${esc(r[2])}</small>`:''}</div>`;
 $('srTree').innerHTML=`<div class="sr-hd">${tbadge(t)}<div class="sr-hdt"><b>${esc(t.name)}</b><small>${esc(t.lang)} · ${esc(t.ver)} · Nhận diện khi: ${esc(t.det)}</small></div></div>
  <div class="sr-tree sr-scroll"><div class="sr-grp"><span class="sr-gt v">Lớp vibe</span>giống nhau ở mọi mẫu, khác ở docs 04/05 và agent</div>${vibeTree(t).map(r=>row(r,1)).join('')}
  <div class="sr-grp"><span class="sr-gt s">Mã nguồn</span>cấu trúc chuẩn của ${esc(t.name)}</div>${t.src.map(r=>row(r)).join('')}</div>`;
 const cm=t.cmd;
 $('srTplR').innerHTML=`<div class="tkseg sr-vs"><button data-v="md" class="${lview==='md'?'on':''}">CLAUDE.md</button><button data-v="cmd" class="${lview==='cmd'?'on':''}">Lệnh &amp; quy tắc</button></div>
  <div class="sr-pv sr-scroll">${lview==='md'?`<pre class="sr-code">${esc(claudeMd(t))}</pre>`:`<table class="sr-cmd"><tr><td>Chạy dev</td><td><code>${esc(cm.dev)}</code></td></tr><tr><td>Build</td><td><code>${esc(cm.build)}</code></td></tr><tr><td>Test</td><td><code>${esc(cm.test)}</code></td></tr><tr><td>Lint</td><td><code>${esc(cm.lint)}</code></td></tr></table><div class="sr-cat">Quy tắc ghi vào CLAUDE.md</div><ul class="sr-ul">${t.rules.map(z=>`<li>${esc(z)}</li>`).join('')}</ul><div class="sr-cat">Không cho Claude sửa</div><p class="sr-n">${esc(t.gen||'—')}, .env</p>`}</div>
  <div class="sr-ap"><label class="sr-lbl">Áp dụng vào</label><select id="srToRepo" class="sr-sel">${R.map((r,i)=>`<option value="${i}"${r.tpl===t.id?' selected':''}>${esc(r.n)}${r.tpl===t.id?' (đang dùng)':''}</option>`).join('')}</select>
  <button class="sr-pri" id="srUse">Kiểm tra repo với mẫu này</button><div class="sr-row"><button class="tkbtn" id="srDup">Nhân bản để tuỳ chỉnh</button><button class="tkbtn">Mở thư mục mẫu</button></div><small class="sr-n">Mẫu lưu ở <code>~/.web-tool/templates/${t.id}/</code></small></div>`};
const setTab=t=>{tab=t;$('srTab').querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.t===t));$('srChk').hidden=t!=='chk';$('srLib').hidden=t!=='lib';$('srRescan').hidden=t!=='chk';t==='chk'?render():renderLib()};
/* ----- sự kiện ----- */
const sro=$('sro');
const openSr=(t,i)=>{if(i!=null){cur=i;pick=null;filt='all'}sro.hidden=false;setTab(t||'chk')};
window.__openStd=openSr;
$('srClose').onclick=()=>sro.hidden=true;
sro.addEventListener('click',e=>{if(e.target===sro)sro.hidden=true});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!sro.hidden)sro.hidden=true});
$('srTab').onclick=e=>{const b=e.target.closest('button');if(b)setTab(b.dataset.t)};
$('srRepos').addEventListener('click',e=>{const cb=e.target.closest('.sr-bk');if(cb){cb.checked?bulk.add(+cb.dataset.i):bulk.delete(+cb.dataset.i);renderRepos();return}const r=e.target.closest('.sr-r');if(!r)return;cur=+r.dataset.i;pick=null;filt='all';render()});
$('srBulk').addEventListener('click',e=>{if(!e.target.closest('#srBulkGo'))return;const L=[...bulk].filter(i=>score(R[i])<10);L.forEach(i=>runApply(i,1));bulk.clear();cur=L[0]??cur;pick=null;render()});
$('srMid').addEventListener('click',e=>{const f=e.target.closest('[data-f]');if(f){filt=f.dataset.f;renderMid();return}
 if(e.target.closest('#srChg')){$('srToRepo');ltpl=R[cur].tpl;setTab('lib');return}
 const cb=e.target.closest('.sr-cb');const it=e.target.closest('.sr-it');if(!it)return;const k=+it.dataset.k;
 if(cb){R[cur].items[k].sel=cb.checked;renderRight();return}
 pick=k;R[cur].done=null;renderMid()});
$('srRight').addEventListener('click',e=>{if(e.target.closest('#srApply'))runApply(cur);if(e.target.closest('[data-gen]')&&window.__openDocGen){sro.hidden=true;window.__openDocGen()}});
$('srRescan').onclick=()=>{const b=$('srRescan');b.classList.add('on');b.lastChild.textContent='Đang quét…';setTimeout(()=>{b.classList.remove('on');b.lastChild.textContent='Quét lại tất cả';render()},700)};
$('srQ').oninput=renderLib;
$('srTpl').addEventListener('click',e=>{const t=e.target.closest('.sr-tp');if(!t)return;ltpl=t.dataset.t;renderLib()});
$('srTplR').addEventListener('click',e=>{const v=e.target.closest('[data-v]');if(v){lview=v.dataset.v;renderLib();return}
 if(e.target.closest('#srUse')){const i=+$('srToRepo').value;R[i].tpl=ltpl;cur=i;pick=null;filt='all';R[i].done=null;setTab('chk')}});
/* lối vào: nút sidebar + điểm cạnh tên repo */
const activeIdx=()=>{const el=document.querySelector('#repos .repo.on .rn');const i=el?R.findIndex(r=>r.n===el.textContent):-1;return i<0?null:i};
const sb=$('srbtn');if(sb)sb.onclick=()=>openSr('chk',activeIdx());
const badge=()=>{const s=R.filter(r=>score(r)<10).length;const b=$('srb');if(b)b.textContent=s?s+' cần sửa':''};badge();
const reposEl=document.getElementById('repos');
const decorate=()=>{if(!reposEl)return;reposEl.querySelectorAll('.repo').forEach(el=>{if(el.querySelector('.sr-sc'))return;const nm=el.querySelector('.rn')?.textContent||'';const i=R.findIndex(r=>r.n===nm);if(i<0)return;const s=score(R[i]);if(s>=10)return;const sp=document.createElement('span');sp.className='sr-sc';sp.title=`Cấu trúc vibe ${s}/10, bấm để chuẩn hoá`;sp.textContent=s+'/10';sp.onclick=ev=>{ev.stopPropagation();openSr('chk',i)};const bd=el.querySelector(':scope>.badge');if(bd){const wr=document.createElement('span');wr.className='sr-wr';el.insertBefore(wr,bd);wr.appendChild(bd);wr.appendChild(sp)}else el.appendChild(sp)})};
var refresh=()=>{if(reposEl)reposEl.querySelectorAll('.sr-sc').forEach(x=>x.remove());reposEl.querySelectorAll('.sr-wr').forEach(w=>{w.replaceWith(...w.childNodes)});decorate();badge()};
if(reposEl){decorate();new MutationObserver(decorate).observe(reposEl,{childList:true})}
}
