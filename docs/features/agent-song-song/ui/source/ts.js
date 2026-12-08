<script>
{
const $=id=>document.getElementById(id);
const esc=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
/* ---------- dữ liệu mẫu ---------- */
const PRD_FILE='PRD_CMS_Quan_Ly_URL_Va_Thu_Vien_Sections_Va_Popup.docx';
const P=(g,id,t,sz,src,desc,ac,files,dep=[],q=null,ex=null)=>({g,id,t,sz,src,desc,ac,files,dep,q,ex});
const PRD=[
P('FR01 · Quản lý URL','URL-001','Danh sách URL, tìm kiếm và lọc trạng thái','M','FR01 · 3.1.1 · tr.8','Màn danh sách URL: bảng đường dẫn, trang đích, trạng thái, cập nhật; tìm theo đường dẫn; lọc Tất cả / Đang hoạt động / Tạm dừng; phân trang 20 dòng.',['Tìm theo đường dẫn, không phân biệt hoa thường','Bộ lọc giữ nguyên khi chuyển trang','Trạng thái rỗng có hướng dẫn tạo URL đầu tiên'],['UrlPage.tsx','UrlTable.tsx','useUrlFilter.ts','api.ts']),
P('FR01 · Quản lý URL','URL-002','Tạo / sửa URL, kiểm tra slug','M','FR01 · 3.1.2 · tr.10','Form tạo và sửa URL: slug, trang đích, SEO title. Kiểm tra slug trùng và đúng định dạng trước khi lưu.',['Slug chỉ gồm a–z, 0–9, dấu gạch ngang','Báo trùng slug ngay khi gõ (debounce 400ms)','Sửa slug đang chạy phải hiện cảnh báo'],['UrlForm.tsx','slug.ts','api.ts'],['URL-001'],{id:'Q-01',t:'Regex slug trong PRD thiếu dấu *, chỉ khớp 1 ký tự.',a:'Tạm dùng ^[a-z0-9]+(-[a-z0-9]+)*$'}),
P('FR01 · Quản lý URL','URL-003','Bật / tắt trạng thái URL ngay trên bảng','S','FR01 · 3.1.3 · tr.12','Nút bật/tắt trên từng dòng, gọi PATCH status, báo lỗi nếu thất bại và quay lại trạng thái cũ.',['Đổi trạng thái không tải lại trang','Lỗi API hiện toast "Không đổi được trạng thái"','Chỉ Admin CMS và Biên tập viên được bật/tắt'],['UrlStatusToggle.tsx','api.ts'],['URL-001']),
P('FR01 · Quản lý URL','URL-004','Xoá URL có xác nhận','S','FR01 · 3.1.4 · tr.13','Xoá URL với modal xác nhận. URL đang gắn popup thì không cho xoá.',['Modal ghi rõ đường dẫn sắp xoá','URL đang gắn popup: nút xoá bị khoá kèm lý do'],['UrlDeleteModal.tsx','api.ts'],['URL-001'],null,'Đã có trong docs/tasks, sẽ cập nhật'),
P('FR01 · Quản lý URL','URL-005','Phân quyền thao tác URL','S','FR01 · 3.1.5 · tr.14','Ẩn hoặc khoá thao tác theo vai trò trong ma trận phân quyền.',['Viewer chỉ xem','Biên tập viên tạo, sửa, bật/tắt','Admin CMS có toàn quyền'],['usePermission.ts','UrlPage.tsx'],['URL-002','URL-003','URL-004'],{id:'Q-03',t:'Ma trận RBAC chỉ ghi "X" cho Admin CMS, không có chú giải.',a:'Tạm hiểu X là toàn quyền'}),
P('FR02 · Thư viện Sections','SEC-001','Danh sách section và tìm theo tên','M','FR02 · 3.2.1 · tr.16','Thư viện section dạng lưới thẻ, có ảnh thu nhỏ, loại card và ngày cập nhật.',['Lọc theo 7 loại Card UI','Tìm theo tên section'],['SectionLibrary.tsx','sectionApi.ts']),
P('FR02 · Thư viện Sections','SEC-002','7 mẫu Card UI','L','FR02 · 3.2.2 · tr.18','Dựng 7 mẫu Card UI theo thiết kế, dùng chung cho thư viện và trang xem trước.',['Đủ 7 card, khớp Figma','Có story cho từng card'],['cards/*.tsx'],['SEC-001']),
P('FR02 · Thư viện Sections','SEC-003','Trình sửa HTML và xem trước','L','FR02 · 3.2.3 · tr.21','Trình sửa HTML có tô màu cú pháp, xem trước song song và kiểm tra thẻ không an toàn.',['Chặn script và iframe lạ','Xem trước cập nhật khi gõ'],['HtmlEditor.tsx','sanitize.ts'],['SEC-001']),
P('FR02 · Thư viện Sections','SEC-004','Xoá section đang được dùng','S','FR02 · 3.2.4 · tr.23','Xoá section, cảnh báo nếu section đang nằm trong trang hoặc popup.',['Liệt kê nơi đang dùng section trước khi xoá'],['SectionDeleteModal.tsx'],['SEC-001'],{id:'Q-07',t:'PRD có 2 nội dung modal xoá khác nhau ở tr.23 và tr.31.',a:'Tạm dùng bản ở tr.23'}),
P('FR03 · Popup','POP-001','Danh sách popup','M','FR03 · 3.3.1 · tr.26','Danh sách popup theo trang, trạng thái và thời gian hiển thị.',['Lọc theo trang gắn popup','Bật/tắt nhanh'],['PopupList.tsx','popupApi.ts']),
P('FR03 · Popup','POP-002','Popup trang thường: tab Link','M','FR03 · 3.3.2 · tr.28','Tab Link: chọn URL đích từ danh sách Quản lý URL, mở tab mới hoặc cùng tab.',['Chỉ chọn được URL đang hoạt động'],['PopupForm.tsx','LinkTab.tsx'],['POP-001','URL-001']),
P('FR03 · Popup','POP-003','Popup trang thường: tab CTA','M','FR03 · 3.3.3 · tr.29','Tab CTA: tối đa 2 nút, mỗi nút có nhãn, màu và link.',['Tối đa 2 CTA','Nhãn CTA ≤ 30 ký tự'],['PopupForm.tsx','CtaTab.tsx'],['POP-001']),
P('FR03 · Popup','POP-004','Kiểm tra link CTA hợp lệ','S','FR03 · 3.3.4 · tr.30','Kiểm tra link CTA đúng định dạng và không trỏ tới URL đã tắt.',['Báo lỗi ngay dưới ô nhập'],['ctaSchema.ts'],['POP-003'],null,'Đang chạy ở Agent khác'),
];
const SZ={S:'≤ ½ ngày',M:'~1 ngày',L:'2–3 ngày'};
const JI=[
{k:'CMS-121',t:'Ẩn URL đã hết hạn khỏi danh sách',st:'To Do',sp:2,id:'URL-006',ac:1,desc:'URL có ngày hết hạn đã qua không hiện ở danh sách mặc định, có bộ lọc "Đã hết hạn".'},
{k:'CMS-122',t:'Đổi slug hàng loạt',st:'To Do',sp:5,id:'URL-007',ac:0,desc:'Chọn nhiều URL và đổi tiền tố slug. Issue chưa có tiêu chí nghiệm thu.'},
{k:'CMS-123',t:'Thêm cột người cập nhật',st:'To Do',sp:1,id:'URL-008',ac:1,desc:'Hiện tên người cập nhật cuối và thời gian, có tooltip email.'},
{k:'CMS-124',t:'Popup: hẹn giờ hiển thị',st:'In Progress',sp:3,id:'POP-005',ac:1,desc:'Đặt thời gian bắt đầu và kết thúc hiển thị popup theo giờ Việt Nam.'},
{k:'CMS-125',t:'Section: tìm theo tag',st:'To Do',sp:2,id:'SEC-010',ac:0,desc:'Gắn tag cho section và tìm theo tag trong thư viện.'},
];
const DOCS=[['URL-008','Thêm cột người cập nhật','docs/tasks/URL-008.md'],['POP-005','Popup: hẹn giờ hiển thị','docs/tasks/POP-005.md'],['SEC-010','Thư viện section: tìm theo tag','docs/tasks/SEC-010.md']];
/* ---------- trạng thái ---------- */
let tab='prd',prdSt=0,jiSt=0,cur=null;const sel={prd:new Set(),jira:new Set(),docs:new Set(['URL-008'])};
let opt={save:true,jira:false};const MD={'*':'auto'};const mdOf=i=>{const v=MD[i]||MD['*'];if(v!=='auto')return v;const p=PRD.find(x=>x.id===i);return __mdAuto(p?p.sz:'M')};window.__tsGetModel=i=>MD[i]||(i==='*'?'auto':'auto');window.__tsSetModel=(i,m)=>{MD[i]=m;render()};
const STEPS=[['Đọc tài liệu','42 trang · 6 bảng'],['Tìm chức năng','3 FR · 17 màn hình'],['Tách task','13 task · S/M/L'],['Phụ thuộc & câu hỏi mở','3 câu hỏi · 05_OPEN_QUESTIONS'],['Đối chiếu docs/tasks & Agent','1 đã có · 1 đang chạy']];
/* ---------- cột nguồn ---------- */
const srcPRD=()=>`<div class="ts-sec"><div class="ts-h">Tài liệu PRD</div>
<div class="ts-file"><span class="ic">DOCX</span><div><b>${PRD_FILE}</b><small>v1.5 · 19/11/2026 · 42 trang</small></div><div class="ch"><button class="ts-mini">Đổi file</button><button class="ts-mini">+ Thêm tài liệu</button></div></div>
<div class="ts-alt">Hoặc kéo thả .docx / .pdf / .md, hoặc chọn trong repo: <code>docs/00_PRODUCT_OVERVIEW.md</code></div></div>
<div class="ts-sec"><div class="ts-h">Cách chia</div>
<label class="ts-opt"><input type="radio" name="tsHow" checked><span>Theo chức năng, mỗi task ≤ 1–2 ngày<small>Màn lớn tự tách thành nhiều task</small></span></label>
<label class="ts-opt"><input type="radio" name="tsHow"><span>Mỗi FR một task lớn<small>Hợp khi giao cho 1 Agent làm trọn</small></span></label>
<label class="ts-opt"><input type="checkbox" checked><span>Gắn câu hỏi mở từ 05_OPEN_QUESTIONS<small>Task có câu hỏi sẽ ghi rõ giả định tạm</small></span></label>
<label class="ts-opt"><input type="checkbox" checked><span>Bỏ qua task đã có hoặc đang chạy</span></label>
<label class="ts-opt"><input type="checkbox"><span>Tạo task test E2E riêng cho từng FR</span></label></div>
<button class="rv-pri ts-go" id="tsRun">${prdSt===2?'Phân task lại':prdSt===1?'Claude đang đọc…':'Phân task bằng Claude'}</button>
${prdSt?`<div class="ts-steps">${STEPS.map((s,i)=>{const c=prdSt===2||i<tsK?'ok':i===tsK?'on':'';return `<div class="ts-st ${c}"><i></i><span>${s[0]}</span><small>${c==='ok'?s[1]:''}</small></div>`}).join('')}</div>`:''}`;
let tsK=0;
const srcJira=()=>`<div class="ts-sec"><div class="ts-h">Link Jira</div>
<input class="ts-in" id="tsJl" value="https://congty.atlassian.net/browse/CMS-120"><div class="ts-alt">Dán link epic, sprint, board hoặc một issue</div></div>
<div class="ts-sec"><div class="ts-h">Hoặc JQL</div><textarea class="ts-in">project = CMS AND sprint in openSprints() AND status != Done</textarea></div>
<button class="rv-pri ts-go" id="tsJr">${jiSt===1?'Đang lấy issue…':jiSt===2?'Lấy lại':'Lấy issue'}</button>
<div class="ts-sec" style="margin-top:16px"><div class="ts-h">Đồng bộ ngược về Jira</div><div class="ts-sync">
<label class="ts-opt"><input type="checkbox" checked><span>Agent bắt đầu → chuyển In Progress</span></label>
<label class="ts-opt"><input type="checkbox" checked><span>Xong → In Review, bình luận link PR</span></label>
<label class="ts-opt"><input type="checkbox"><span>Ghi số token và thời gian vào worklog</span></label></div></div>
<div class="ts-alt">Kết nối bằng Jira API token của bạn, lưu trong máy, không đẩy lên repo.</div>`;
const srcDocs=()=>`<div class="ts-sec"><div class="ts-h">Thư mục</div><code style="font:12px 'JetBrains Mono';color:var(--ref)">docs/tasks/*.md</code><div class="ts-alt">Task tạo từ PRD hoặc Jira đều được lưu ở đây, nên tab này luôn là danh sách đầy đủ.</div></div>`;
/* ---------- danh sách ---------- */
const row=(id,t,tags,off)=>`<div class="ts-r${cur===id?' cur':''}${off?' off':''}" data-id="${id}"><input type="checkbox" data-c="${id}" ${sel[tab].has(id)?'checked':''} ${off?'disabled':''}><code>${id}</code><span class="tt">${esc(t)}</span><span class="tgs">${tags}</span></div>`;
const listPRD=()=>{if(!prdSt)return `<div class="ts-empty"><div><b>Chưa có task</b>Chọn tài liệu PRD rồi bấm "Phân task bằng Claude".<br>Claude đọc từng FR, tách thành task có tiêu chí nghiệm thu,<br>bạn duyệt lại trước khi lưu hay giao cho Agent.</div></div>`;
 if(prdSt===1)return `<div class="ts-empty"><div><b>Claude đang đọc PRD…</b>${STEPS[tsK]?STEPS[tsK][0]:''}</div></div>`;
 const nq=PRD.filter(x=>x.q).length,nx=PRD.filter(x=>x.ex).length;let h=`<div class="ts-sum"><span class="n">${PRD.length} task từ 3 FR</span><span class="w">${nq} có câu hỏi mở</span><span>${nx} đã có / đang chạy</span><span>Ước tính ~14 ngày công</span></div>`,g='';
 PRD.forEach(x=>{if(x.g!==g){g=x.g;const ids=PRD.filter(y=>y.g===g&&!y.ex).map(y=>y.id);h+=`<div class="ts-g"><input type="checkbox" data-gr="${esc(g)}" ${ids.every(i=>sel.prd.has(i))?'checked':''}>${esc(g)} <small>${PRD.filter(y=>y.g===g).length} task</small></div>`}
  const tags=(x.q?`<span class="ts-c q">${x.q.id}</span>`:'')+(x.dep.length?`<span class="ts-c dp">← ${x.dep[0]}${x.dep.length>1?' +'+(x.dep.length-1):''}</span>`:'')+(x.ex?`<span class="ts-c ex">${x.ex.startsWith('Đang')?'đang chạy':'đã có'}</span>`:'')+`<span class="ts-c">${x.sz}</span>`;
  h+=row(x.id,x.t,tags+(MD[x.id]?__mdChip(MD[x.id],`data-mdt="${x.id}"`):''),x.ex&&x.ex.startsWith('Đang'))});return h};
const listJira=()=>{if(!jiSt)return `<div class="ts-empty"><div><b>Dán link Jira</b>Lấy issue từ epic, sprint hoặc JQL.<br>Mỗi issue thành một task trong docs/tasks, giữ liên kết với Jira.</div></div>`;
 if(jiSt===1)return `<div class="ts-empty"><div><b>Đang lấy issue từ Jira…</b>CMS-120 · Epic Quản lý URL</div></div>`;
 const miss=JI.filter(x=>!x.ac).length;return `<div class="ts-sum"><span class="n">${JI.length} issue · Epic CMS-120</span><span class="w">${miss} thiếu tiêu chí nghiệm thu</span><span>13 story point</span></div>`+JI.map(x=>row(x.id,x.t,`<span class="ts-c jr">${x.k}</span><span class="ts-c ${x.st==='To Do'?'st-todo':'st-prog'}">${x.st}</span>${x.ac?'':'<span class="ts-c q">thiếu AC</span>'}<span class="ts-c">${x.sp} SP</span>`)).join('')};
const listDocs=()=>`<div class="ts-sum"><span class="n">${DOCS.length} task chưa giao</span></div>`+DOCS.map(d=>row(d[0],d[1],`<span class="ts-c">${d[2]}</span>`)).join('');
/* ---------- chi tiết ---------- */
const detPRD=x=>`<code style="font:600 12px 'JetBrains Mono';color:#b9aefc">${x.id}</code><h3>${esc(x.t)}</h3><div class="src">Nguồn: <code>${x.src}</code> · ${x.sz} · ${SZ[x.sz]}</div><div class="ts-mdrow">Model: ${__mdChip(MD[x.id]||'auto',`data-mdt="${x.id}"`)} ${MD[x.id]&&MD[x.id]!=='auto'?'':`<span>→ sẽ dùng <b>${__MODELS[mdOf(x.id)].n}</b> (task cỡ ${x.sz})</span>`}</div>
${x.ex?`<div class="ts-nb">${esc(x.ex)}${x.ex.startsWith('Đã')?'. Claude so với bản cũ và chỉ bổ sung tiêu chí còn thiếu.':'. Không giao lại.'}</div>`:''}
${x.q?`<div class="ts-qb"><b>${x.q.id}</b> ${esc(x.q.t)}<small>Giả định tạm: ${esc(x.q.a)}. Agent sẽ làm theo giả định này và ghi chú lại để BA xác nhận.</small></div>`:''}
<div class="ts-h">Mô tả</div><p>${esc(x.desc)}</p><div class="ts-h">Tiêu chí nghiệm thu</div><ul>${x.ac.map(a=>`<li>${esc(a)}</li>`).join('')}</ul>
<div class="ts-h">File dự kiến sửa</div><div class="fl">${x.files.map(f=>`<code>${f}</code>`).join('')}</div>
${x.dep.length?`<div class="ts-h">Phụ thuộc</div><p>Chạy sau ${x.dep.join(', ')}. Nếu giao cùng lúc, task này tự vào hàng chờ.</p>`:''}
<div class="ts-acts"><button class="ts-mini">Sửa</button><button class="ts-mini">Tách nhỏ</button><button class="ts-mini">Gộp với…</button><button class="ts-mini">Xem đoạn PRD</button></div>`;
const detJira=x=>`<code style="font:600 12px 'JetBrains Mono';color:#b9aefc">${x.id}</code> <span class="ts-c jr">${x.k}</span><h3>${esc(x.t)}</h3><div class="src">Jira · ${x.st} · ${x.sp} story point</div>
${x.ac?'':`<div class="ts-qb"><b>Thiếu tiêu chí nghiệm thu</b> Issue chưa ghi điều kiện xong.<small>Claude đề xuất 3 tiêu chí từ PRD FR01 bên dưới, bạn duyệt rồi mới ghi vào task.</small></div>`}
<div class="ts-h">Mô tả</div><p>${esc(x.desc)}</p><div class="ts-h">Tiêu chí nghiệm thu${x.ac?'':' (đề xuất)'}</div><ul><li>Danh sách mặc định không hiện mục bị loại</li><li>Có bộ lọc riêng để xem lại</li><li>Có test cho trường hợp biên</li></ul>
<div class="ts-h">Sẽ lưu thành</div><div class="fl"><code>docs/tasks/${x.id}.md</code><code>jira: ${x.k}</code></div>
<div class="ts-acts"><button class="ts-mini">Mở trên Jira</button><button class="ts-mini">Sửa</button></div>`;
const detEmpty=()=>`<div class="ts-empty"><div><b>Chi tiết task</b>Bấm vào một task để xem mô tả,<br>tiêu chí nghiệm thu và file dự kiến sửa.</div></div>`;
/* ---------- render ---------- */
const render=()=>{$('tsTab').querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.t===tab));
 $('tsSrc').innerHTML=tab==='prd'?srcPRD():tab==='jira'?srcJira():srcDocs();
 $('tsList').innerHTML=tab==='prd'?listPRD():tab==='jira'?listJira():listDocs();
 const x=tab==='prd'?PRD.find(p=>p.id===cur):tab==='jira'?JI.find(j=>j.id===cur):null;
 $('tsDet').innerHTML=x?(tab==='prd'?detPRD(x):detJira(x)):tab==='docs'&&cur?`<code style="font:600 12px 'JetBrains Mono';color:#b9aefc">${cur}</code><h3>${esc((DOCS.find(d=>d[0]===cur)||[])[1]||'')}</h3><div class="src">docs/tasks/${cur}.md</div>`:detEmpty();
 const n=sel[tab].size,free=window.__paFree?window.__paFree():0,dep=tab==='prd'?[...sel.prd].filter(i=>{const p=PRD.find(y=>y.id===i);return p&&p.dep.some(d=>sel.prd.has(d))}).length:0;
 const run=Math.min(n-dep,free);
 $('tsFt').innerHTML=`<span class="s">Đã chọn <b>${n}</b> task${n?` · ${free?run+' chạy ngay, ':'đã đủ 4 Agent, '}${n-run} vào hàng chờ${dep?` (${dep} chờ task phụ thuộc)`:''}`:''}</span>
 ${tab!=='docs'?`<label><input type="checkbox" id="tsSave" ${opt.save?'checked':''}> Lưu vào docs/tasks</label>`:''}
 ${tab==='prd'?`<label><input type="checkbox" id="tsJira" ${opt.jira?'checked':''}> Tạo issue trên Jira</label>`:''}
 <span class="md-wrap">Model ${__mdChip(MD['*'],'data-mdt="*"')}</span><button class="tkbtn" id="tsOnly" ${n?'':'disabled'}>Chỉ lưu, chưa giao</button><button class="rv-pri" id="tsGo" ${n?'':'disabled'}>Giao cho Agent (${n})</button>`};
/* ---------- sự kiện ---------- */
const openTs=()=>{$('tso').hidden=false;render()};const closeTs=()=>{$('tso').hidden=true};
$('tsX').onclick=closeTs;$('tso').addEventListener('click',e=>{if(e.target.id==='tso')closeTs()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('tso').hidden){e.stopImmediatePropagation();closeTs()}},true);
$('tsTab').onclick=e=>{const b=e.target.closest('button');if(!b)return;tab=b.dataset.t;cur=null;render()};
$('tsSrc').addEventListener('click',e=>{
 if(e.target.id==='tsRun'&&prdSt!==1){prdSt=1;tsK=0;cur=null;render();const t=setInterval(()=>{tsK++;if(tsK>=STEPS.length){clearInterval(t);prdSt=2;PRD.forEach(p=>{if(!p.ex)sel.prd.add(p.id)});cur='URL-002'}render()},650)}
 if(e.target.id==='tsJr'&&jiSt!==1){jiSt=1;render();setTimeout(()=>{jiSt=2;JI.forEach(j=>sel.jira.add(j.id));cur='URL-007';render()},1100)}});
$('tsList').addEventListener('click',e=>{const c=e.target.closest('[data-c]'),g=e.target.closest('[data-gr]');
 if(g){const ids=PRD.filter(y=>y.g===g.dataset.gr&&!y.ex).map(y=>y.id);const all=ids.every(i=>sel.prd.has(i));ids.forEach(i=>all?sel.prd.delete(i):sel.prd.add(i));render();return}
 if(c){c.checked?sel[tab].add(c.dataset.c):sel[tab].delete(c.dataset.c);render();return}
 const r=e.target.closest('.ts-r');if(r){cur=r.dataset.id;render()}});
$('tsFt').addEventListener('click',e=>{if(e.target.id==='tsSave')opt.save=e.target.checked;if(e.target.id==='tsJira')opt.jira=e.target.checked;
 if(e.target.id==='tsGo'||e.target.id==='tsOnly'){const ids=[...sel[tab]];const name=i=>(PRD.find(p=>p.id===i)||JI.find(j=>j.id===i)||{t:(DOCS.find(d=>d[0]===i)||[])[1]}).t;
  if(e.target.id==='tsGo'&&window.__paAdd)window.__paAdd(ids.map(i=>{const p=PRD.find(x=>x.id===i);return {task:i,t:name(i),m:mdOf(i),dep:tab==='prd'&&p?p.dep:[],files:p?p.files:[]}}));
  if(tab==='docs')DOCS.splice(0,DOCS.length,...DOCS.filter(d=>!sel.docs.has(d[0])));sel[tab].clear();closeTs()}});
window.__openTasks=openTs;window.__tsReset=()=>{tab='prd';prdSt=0;cur=null;sel.prd.clear();render()};window.__tsSel=(ids,c)=>{sel[tab].clear();ids.forEach(i=>sel[tab].add(i));if(c)cur=c;render()};
}
</script>
