<script>
{
const $=id=>document.getElementById(id);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let paused=false,stop=false,running=false,stepNo=0;const TOTAL=11;
const W=async ms=>{let t=0;while(t<ms){if(stop)throw 'stop';await sleep(100);if(!paused)t+=100}};
const bar=document.createElement('div');bar.className='dm-bar';bar.hidden=true;document.body.appendChild(bar);
const cur=document.createElement('div');cur.className='dm-cur';cur.hidden=true;cur.innerHTML='<svg viewBox="0 0 24 24"><path d="M4 2l15 9-6.5 1.5L9 19z" fill="#fff" stroke="#1b1a20" stroke-width="1.5" stroke-linejoin="round"/></svg>';document.body.appendChild(cur);
const cap=(t,p)=>{stepNo++;bar.hidden=false;bar.innerHTML=`<span class="no">${stepNo}/${TOTAL}</span><div><b>${t}</b><p>${p}</p></div><div class="bt"><button id="dmP">${paused?'▶ Tiếp tục':'❚❚ Tạm dừng'}</button><button id="dmX">Thoát demo</button></div><div class="dm-prog"><i style="width:${stepNo/TOTAL*100}%"></i></div>`};
bar.addEventListener('click',e=>{if(e.target.id==='dmP'){paused=!paused;e.target.textContent=paused?'▶ Tiếp tục':'❚❚ Tạm dừng'}if(e.target.id==='dmX'){stop=true;end()}if(e.target.id==='dmAgain'){end();setTimeout(start,100)}});
const q=s=>typeof s==='string'?document.querySelector(s):s;
const point=async(sel,click=true,wait=700)=>{const el=q(sel);if(!el)return null;el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect();cur.hidden=false;cur.style.left=(r.left+Math.min(r.width/2,60))+'px';cur.style.top=(r.top+r.height/2)+'px';el.classList.add('dm-hl');await W(wait);
 if(click){cur.classList.remove('clk');void cur.offsetWidth;cur.classList.add('clk');await W(250);el.classList.remove('dm-hl');(q(sel)||el).click();await W(300)}else{await W(900);el.classList.remove('dm-hl')}return el};
const AG=()=>window.__AG();const find=t=>AG().find(a=>a.task===t);const R=()=>window.__paRender();
const L={y:t=>`<span class="y">${t}</span>`,b:(f,a)=>`<span class="b">${f}</span>(${a})`,g:t=>`<span class="g">${t}</span>`,r:t=>`<span class="r">${t}</span>`};
const st=(i,t,m)=>({i,t,m});
const push=(a,line,o={})=>{if(!a)return;a.L.push(line);Object.assign(a,o);const n=+(a.tm.split(':')[0])*60+ +a.tm.split(':')[1]+37;a.tm=Math.floor(n/60)+':'+String(n%60).padStart(2,'0');a.tk=(parseInt(a.tk)+9)+'k'};
const PLAN={'URL-001':['UrlPage.tsx','UrlTable.tsx','useUrlFilter.ts'],'SEC-001':['SectionLibrary.tsx','sectionApi.ts'],'POP-001':['PopupList.tsx','popupApi.ts'],'URL-002':['UrlForm.tsx','slug.ts']};
const tick=async(fn,ms=900)=>{fn();R();await W(ms)};
const end=()=>{running=false;bar.hidden=true;cur.hidden=true;document.querySelectorAll('.dm-hl').forEach(e=>e.classList.remove('dm-hl'))};
async function start(){if(running)return;running=true;stop=false;paused=false;stepNo=0;
 try{
 ['rvo','pvo','tso','hno'].forEach(i=>$(i)&&($(i).hidden=true));window.__paReset();window.__tsReset();window.__raPick&&__raPick('main');window.__openX3('pao');
 cap('Bảng Chạy song song đang trống','Mọi task bắt đầu từ tài liệu. Bấm "+ Giao task mới" để đưa PRD vào.');await W(1200);
 await point('#paNew');
 cap('Đưa PRD vào, bấm "Phân task bằng Claude"','Claude đọc PRD_CMS_Quan_Ly_URL…docx (42 trang), tìm các FR, tách thành task và đối chiếu câu hỏi mở.');await W(900);
 await point('#tsRun');await W(3900);
 cap('Claude tách được 13 task từ 3 FR','Mỗi task có tiêu chí nghiệm thu, file dự kiến sửa, phụ thuộc và câu hỏi mở. Ta chọn 4 task để giao: URL-001, SEC-001, POP-001 và URL-002.');
 window.__tsSel([]);await W(600);
 for(const id of ['URL-001','SEC-001','POP-001','URL-002']){await point(`#tsList [data-c="${id}"]`,true,450)}
 await point('#tsList .ts-r[data-id="URL-002"] .tt');
 cap('URL-002 phụ thuộc URL-001','Tool tự xếp URL-002 vào hàng chờ, chạy khi URL-001 gộp xong. Câu hỏi Q-01 (regex slug) được ghi kèm giả định tạm.');await W(2600);
 await point('#tsGo');await W(500);
 cap('3 Agent bắt đầu chạy song song','Mỗi Agent một nhánh và thư mục riêng. Bước 1–2 của quy trình: Nhận task, rồi Lập kế hoạch.');
 const A=['URL-001','SEC-001','POP-001'];
 for(const t of A){const a=find(t);if(a){a.files=[];a.stg=st(0,'','Đang tạo nhánh '+a.br)}}R();await W(1200);
 await tick(()=>A.forEach(t=>push(find(t),L.b('Read',`docs/tasks/${t}.md`),{stg:st(1,'','Đang đọc task và viết kế hoạch'),step:2})));
 await tick(()=>A.forEach(t=>push(find(t),L.b('Grep',`"${t.startsWith('URL')?'Url':t.startsWith('SEC')?'Section':'Popup'}", src/features`))));
 await tick(()=>A.forEach(t=>push(find(t),L.g('Kế hoạch: sửa '+PLAN[t].join(', ')))));
 A.forEach(t=>{const a=find(t);a.s='wait';a.ask={q:`Duyệt kế hoạch ${t}: sửa ${PLAN[t].join(', ')}?`,o:['Duyệt','Sửa kế hoạch']};a.stg=st(1,'w','Kế hoạch xong, chờ bạn duyệt')});R();
 cap('Agent dừng chờ bạn duyệt kế hoạch','Đây là cổng "Bạn duyệt" của quy trình An toàn. Bạn bấm Duyệt ngay trên thẻ, hoặc trong panel Agent bên phải.');await W(1500);
 for(const t of A){const i=AG().findIndex(a=>a.task===t);await point(`#paGrid .pa-c[data-i="${i}"] [data-ans="0"]`,true,500)}
 cap('Viết code','Agent chỉ sửa file trong thư mục của mình. Luật an toàn chặn sửa file bí mật và lệnh nguy hiểm.');
 A.forEach(t=>{const a=find(t);a.stg=st(2,'','Đang sửa code');a.step=3});
 for(let k=0;k<3;k++)await tick(()=>A.forEach(t=>{const a=find(t),f=PLAN[t][k%PLAN[t].length];push(a,L.b('Edit',`src/features/…/${f}`)+' '+L.g('+'+(12+k*7)),{step:3+(k>1?1:0)});if(!a.files.includes(f))a.files.push(f)}),1000);
 await tick(()=>push(find('SEC-001'),L.r('✕ Bị chặn: không được sửa .env.local'),{}),1200);
 cap('Máy kiểm tra: chạy test & lint','Khi Agent muốn báo xong, máy chạy test. Đỏ thì Agent phải tự sửa, chưa xanh thì chưa được qua.');
 await tick(()=>A.forEach(t=>push(find(t),L.b('Bash','npm test -- --related'),{stg:st(3,'','Máy đang chạy test + lint'),step:5})),1300);
 await tick(()=>{push(find('URL-001'),L.g('✓ 14 passed · lint 0 lỗi'));push(find('POP-001'),L.g('✓ 9 passed · lint 0 lỗi'));push(find('SEC-001'),L.r('✕ SectionLibrary › lọc theo loại card'),{stg:st(3,'x','1 test đỏ, Agent tự sửa lần 1/2')})},1600);
 await tick(()=>{const a=find('URL-001');a.s='done';a.step=6;a.stg=st(4,'w','Test xanh. Chờ bạn xem lại thay đổi');push(a,L.g('Xong · +142 −18 · 3 file'));push(find('SEC-001'),L.b('Edit','SectionLibrary.tsx')+' '+L.g('+3')+' '+L.r('−1'))},1200);
 await tick(()=>{push(find('SEC-001'),L.g('✓ 11 passed · lint 0 lỗi'),{stg:st(3,'','Đã sửa, test xanh')});const p=find('POP-001');p.s='done';p.step=6;p.stg=st(4,'w','Test xanh. Chờ bạn xem lại thay đổi');push(p,L.g('Xong · +96 −7 · 2 file'))},1200);
 await tick(()=>{const a=find('SEC-001');a.s='done';a.step=6;a.stg=st(4,'w','Test xanh. Chờ bạn xem lại thay đổi');push(a,L.g('Xong · +120 −4 · 2 file'))},1000);
 cap('Xem chi tiết một Agent ở panel bên phải','Bấm Agent trong panel: terminal riêng mở ở giữa, bên phải là quy trình đang ở bước nào.');await W(800);
 $('pao').hidden=true;await W(300);
 await point('.ra-r[data-t="URL-001"]');await W(1800);
 cap('Duyệt xong thì gộp vào develop','Máy kiểm tra xung đột và test lần cuối rồi gộp. URL-001 xong nên URL-002 hết phụ thuộc và tự chạy.');await W(1000);
 await point('.agv-ft [data-k="merge"]');await W(600);
 window.__openX3('pao');await W(400);
 const u=find('URL-002');if(u){u.files=[];u.stg=st(1,'','Đang đọc task và viết kế hoạch');u.step=2;push(u,L.b('Read','docs/tasks/URL-002.md'));push(u,L.y('Q-01: dùng regex tạm ^[a-z0-9]+(-[a-z0-9]+)*$'));R()}
 await W(1800);
 cap('Xong demo','Luồng đầy đủ: PRD → Claude phân task → giao Agent → quy trình kế hoạch, code, test, review, gộp. Bạn có thể tự bấm lại từng bước.');
 bar.querySelector('.bt').innerHTML='<button id="dmAgain">↻ Xem lại</button><button class="p" id="dmX">Đóng</button>';cur.hidden=true;
 }catch(e){if(e!=='stop')console.error(e)}}
window.__demoPrd=start;if(location.hash==='#demo')setTimeout(start,900);
const b=document.createElement('button');b.className='tkbtn x3-demo';b.id='dmBtn';b.textContent='▶ Demo PRD → Agent';const ph=$('paHn');ph&&ph.parentNode.insertBefore(b,ph);b.onclick=start;
}
</script>
