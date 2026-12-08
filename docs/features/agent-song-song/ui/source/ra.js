<script>
{
const $=id=>document.getElementById(id);
const esc=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const G=(a,s)=>window.GUBI?GUBI.svg(a,{size:s}):'';
/* ---------- Quy trình (harness) dùng chung ---------- */
const GT={auto:'Tự đi tiếp',you:'Bạn duyệt',hook:'Máy kiểm tra'};
const GD={auto:'Xong bước là Agent tự sang bước sau, không dừng lại.',you:'Agent dừng lại, báo chấm vàng cho bạn. Bạn bấm Duyệt thì mới đi tiếp.',hook:'Máy tự chạy kiểm tra (test, lint, xung đột). Đạt thì đi tiếp, không đạt thì Agent phải sửa lại.'};
const HN={stages:[
 {k:'task',ic:'📥',n:'Nhận task',g:'auto',on:1,lock:1,does:'Đọc file task trong docs/tasks, tạo nhánh code riêng (và thư mục riêng nếu chạy nhiều Agent).',fail:'Không có.'},
 {k:'plan',ic:'📝',n:'Lập kế hoạch',g:'you',on:1,does:'Viết ra sẽ sửa những file nào, làm theo hướng nào, và các câu hỏi còn chưa rõ.',fail:'Bạn sửa kế hoạch hoặc trả lời câu hỏi, Agent viết lại.'},
 {k:'code',ic:'⌨️',n:'Viết code',g:'auto',on:1,lock:1,does:'Sửa code theo kế hoạch đã duyệt. Luật an toàn bên dưới luôn được áp dụng ở bước này.',fail:'Không có.'},
 {k:'test',ic:'🧪',n:'Chạy test & kiểm tra code',g:'hook',on:1,does:'Máy chạy test và lint (kiểm tra cách viết code).',fail:'Agent tự sửa rồi chạy lại, tối đa số lần ở phần Giới hạn. Vẫn đỏ thì dừng và báo Lỗi.'},
 {k:'review',ic:'👀',n:'Xem lại thay đổi',g:'you',on:1,does:'Bạn xem diff (dòng thêm, dòng xoá), bình luận cho Agent sửa nếu cần.',fail:'Agent sửa theo bình luận rồi quay lại bước Chạy test.'},
 {k:'merge',ic:'🔀',n:'Gộp vào develop',g:'hook',on:1,does:'Cập nhật code mới nhất của develop, kiểm tra không xung đột, test xanh lần cuối rồi gộp.',fail:'Có xung đột thì Agent tự xử lý, không được thì chờ bạn.'}],
hooks:[
 {e:'PreToolUse',m:'Edit|Write',n:'Không cho sửa file bí mật và file cấu hình cá nhân',d:'Ví dụ .env, mật khẩu, settings.local.json. Agent định sửa sẽ bị chặn ngay.',on:1,cmd:'guard-files.js'},
 {e:'PreToolUse',m:'Bash',n:'Không cho chạy lệnh nguy hiểm',d:'Xoá hàng loạt (rm -rf), ghi đè lịch sử git (push --force), đăng package.',on:1,cmd:'guard-bash.js'},
 {e:'PostToolUse',m:'Edit|Write',n:'Tự dọn code gọn sau mỗi lần sửa',d:'Chạy prettier và eslint --fix trên file vừa sửa.',on:1,cmd:'lint-file.js'},
 {e:'Stop',m:'',n:'Test còn đỏ thì không được báo "xong"',d:'Agent muốn dừng thì máy chạy test trước. Đỏ là phải sửa tiếp.',on:1,cmd:'gate-test.js'},
 {e:'Notification',m:'',n:'Báo cho bạn khi Agent cần hỏi',d:'Chấm vàng trên tab, panel Agent và có âm báo.',on:1,cmd:'notify-webtool.js'},
 {e:'SubagentStop',m:'',n:'Ghi lại token và thời gian đã dùng',d:'Để xem trong Báo cáo token theo repo.',on:0,cmd:'log-usage.js'}],
lim:{agents:4,tok:300,min:30,retry:2},preset:'safe'};
const PRESETS={
 safe:{n:'An toàn',tag:'Khuyên dùng',d:'Bạn duyệt kế hoạch và duyệt code. Máy kiểm tra test trước khi tới tay bạn.',g:{plan:'you',test:'hook',review:'you',merge:'hook'},h:[1,1,1,1,1,0]},
 fast:{n:'Nhanh',tag:'Task nhỏ, quen',d:'Bỏ duyệt kế hoạch. Bạn chỉ xem code ở cuối. Máy vẫn kiểm tra test.',g:{plan:'auto',test:'hook',review:'you',merge:'hook'},h:[1,1,1,1,1,0]},
 auto:{n:'Tự động hết',tag:'Việc lặp lại',d:'Agent tự làm tới khi gộp, chỉ dừng khi test đỏ hoặc có xung đột. Hợp cho thêm test, sửa docs.',g:{plan:'auto',test:'hook',review:'auto',merge:'hook'},h:[1,1,1,1,1,1]}};
window.__HN=HN;window.__stageName=a=>{const S=HN.stages.filter(s=>s.on);const st=(a.stg||stage(a));return (S[st.i]||{n:''}).n+(a.s==='wait'?' · chờ bạn':'')};
/* bước hiện tại của một Agent theo quy trình */
const stage=a=>{if(a.stg)return a.stg;if(a.s==='wait')return{i:1,t:'w',m:'Đang chờ bạn trả lời câu hỏi trong kế hoạch'};
 if(a.s==='err')return{i:3,t:'x',m:'Máy kiểm tra không đạt: 1 test đỏ, Agent đã tự sửa 2 lần chưa được'};
 if(a.s==='done')return{i:4,t:'w',m:'Test + lint xanh. Chờ bạn duyệt diff'};
 const r=a.step/a.of;return r<.3?{i:1,t:'',m:'Đang viết kế hoạch'}:r<.85?{i:2,t:'',m:'Đang sửa '+(a.files[0]||'code')}:{i:3,t:'',m:'Máy đang chạy test + lint'}};
const flow=a=>{const st=stage(a),S=HN.stages.filter(s=>s.on);return `<div class="hs-flow">${S.map((s,i)=>{const c=i<st.i?'ok':i===st.i?'cur '+st.t:'';return `<div class="hs-s ${c}"><i>${i<st.i?'✓':st.t==='x'&&i===st.i?'!':''}</i><div><div class="n">${s.n}<span class="hs-g ${s.g}">${GT[s.g]}</span></div>${i===st.i?`<div class="m">${esc(st.m)}</div>`:''}</div></div>`}).join('')}</div>`};
/* ---------- DOM ---------- */
const va=$('v-agent');let sel='main';const opened=new Set();
const ra=document.createElement('div');ra.className='ra';va.insertBefore(ra,va.firstChild);
const agv=document.createElement('div');agv.className='agv';agv.hidden=true;va.appendChild(agv);
const term=document.querySelector('.term'),rt=document.createElement('div');rt.className='ra-term';rt.hidden=true;term.after(rt);
const tabs=document.querySelector('.tabs'),mainTab=tabs.querySelector('.tab');mainTab.classList.add('ra-main','on');const addBtn=tabs.querySelector('.add');
const AG=()=>window.__AG?window.__AG():[];
const SL={run:'Chạy',wait:'Chờ bạn',done:'Xong',err:'Lỗi'},DOT={run:'d-run',wait:'d-wait',done:'d-ok',err:'d-err'};
const pose=a=>a.s==='run'&&window.__ACT?__ACT(a.L[a.L.length-1]):a.s==='wait'?'cho':a.s==='done'?'xong':'loi';
const cfFiles=()=>{const m={};AG().forEach(a=>a.files.forEach(f=>(m[f]=m[f]||[]).push(a.task)));return Object.keys(m).filter(k=>m[k].length>1)};
const render=()=>{const L=AG();if(sel!=='main'&&!L.find(a=>a.task===sel))sel='main';
 ra.innerHTML=`<div class="ra-h">AGENT ĐANG CHẠY · ${L.length+1}<span><button id="raHn" title="Quy trình harness">Quy trình</button><button id="raAll" title="Mở bảng Chạy song song">Tổng quan</button></span></div>
 <div class="ra-r${sel==='main'?' on':''}" data-t="main"><span class="gb">${G('cho',26)}</span><div><b>Phiên chính</b><small>Push release lên origin</small></div><span class="ra-st wait">Chờ bạn</span></div>`+
 L.map(a=>`<div class="ra-r${sel===a.task?' on':''}" data-t="${a.task}"><span class="gb">${G(pose(a),26)}</span><div><b>${a.task}</b><small>${esc(a.t)}</small></div><span class="ra-st ${a.s}">${a.s==='run'?a.step+'/'+a.of:SL[a.s]}</span></div>`).join('');
 /* tab terminal */
 tabs.querySelectorAll('.ra-tab').forEach(t=>t.remove());
 [...opened].forEach(id=>{const a=L.find(x=>x.task===id);if(!a){opened.delete(id);return}const d=document.createElement('div');d.className='tab ra-tab'+(sel===id?' on':'');d.dataset.t=id;d.innerHTML=`<i class="dot ${DOT[a.s]}"></i><span>${id}</span><button class="x" data-x="${id}">×</button>`;tabs.insertBefore(d,addBtn)});
 mainTab.classList.toggle('on',sel==='main');
 const a=L.find(x=>x.task===sel);va.classList.toggle('ra-on',!!a);agv.hidden=!a;term.hidden=!!a;rt.hidden=!a;
 if(!a)return;const cf=cfFiles();
 agv.innerHTML=`<div class="agv-top"><span class="gb">${G(pose(a),46)}</span><div style="min-width:0"><span class="ra-st ${a.s}">${SL[a.s]}</span><h3>${a.task} · ${esc(a.t)}</h3><div style="margin:3px 0">${__mdChip(a.m||'sonnet',`data-md="${a.task}"`)}</div><small>${esc(a.br)}</small><small>../mgt-web.wt/${a.task} · ${a.tm} · ${a.tk}</small></div></div>
 <div class="agv-b"><div><div class="agv-sh">QUY TRÌNH <button data-k="hn">Sửa quy trình</button></div>${flow(a)}</div>
 ${a.s==='wait'&&a.ask?`<div class="agv-ask"><b>Hỏi:</b> ${esc(a.ask.q)}<div class="o">${a.ask.o.map((o,k)=>`<button data-ans="${k}">${esc(o)}</button>`).join('')}</div></div>`:''}
 <div><div class="agv-sh">ĐANG LÀM <span>bước ${a.step}/${a.of}</span></div><div class="agv-log">${a.L.slice(-5).map(l=>`<div>${l}</div>`).join('')}</div></div>
 <div><div class="agv-sh">FILE ĐANG SỬA</div><div class="agv-fl">${a.files.map(f=>`<code class="${cf.includes(f)?'cf':''}" title="${cf.includes(f)?'Agent khác cũng sửa file này':''}">${f}</code>`).join('')||'<span style="font-size:12px;color:var(--dim)">chưa có</span>'}</div></div></div>
 <div class="agv-ft">${a.s==='done'?'<button data-k="review">Review diff</button><button class="p" data-k="merge">Gộp vào develop</button>':a.s==='err'?'<button data-k="review">Xem diff</button><button class="p" data-k="retry">Nhờ sửa tiếp</button>':a.s==='run'?'<button data-k="stop">Dừng</button>':''}</div>`;
 rt.innerHTML=`<div class="hd">claude --model ${(__MODELS[a.m||'sonnet']||{}).n} · ${a.task} · worktree ../mgt-web.wt/${a.task} · branch ${esc(a.br)}</div>${a.L.map((l,i,arr)=>`<div class="${i===arr.length-1&&a.s==='run'?'cur':''}">${l}</div>`).join('')}${a.s==='wait'&&a.ask?`<div class="ask">? ${esc(a.ask.q)}<br>${a.ask.o.map((o,k)=>`  ${k+1}. ${esc(o)}`).join('<br>')}</div>`:''}`;rt.scrollTop=rt.scrollHeight};
const pick=t=>{sel=t;if(t!=='main')opened.add(t);if(window.show)try{show('agent')}catch(e){}render()};
ra.addEventListener('click',e=>{if(e.target.id==='raAll'){window.__openX3&&__openX3('pao');return}if(e.target.id==='raHn'){openHn();return}const r=e.target.closest('.ra-r');if(r)pick(r.dataset.t)});
tabs.addEventListener('click',e=>{const x=e.target.closest('[data-x]');if(x){opened.delete(x.dataset.x);if(sel===x.dataset.x)sel='main';render();return}const t=e.target.closest('.ra-tab');if(t){pick(t.dataset.t);return}if(e.target.closest('.ra-main'))pick('main')});
agv.addEventListener('click',e=>{const a=AG().find(x=>x.task===sel);if(!a)return;const an=e.target.closest('[data-ans]');
 if(an){a.L.push('<span class="y">Bạn:</span> '+esc(a.ask.o[+an.dataset.ans]));a.s='run';a.ask=null;window.__paRender&&__paRender();return}
 const k=(e.target.closest('[data-k]')||{}).dataset?.k;if(!k)return;
 if(k==='hn')openHn();if(k==='review')__openX3&&__openX3('rvo');
 if(k==='retry'){a.s='run';a.L.push('<span class="y">Bạn:</span> sửa tiếp, giữ bộ lọc khi đổi trang');a.id='a4';a.k=0}
 if(k==='stop'){a.s='err';a.L.push('<span class="y">Đã dừng theo yêu cầu</span>')}
 if(k==='merge'){const L=AG();L.splice(L.indexOf(a),1);sel='main';window.__startQ&&__startQ()}
 window.__paRender&&__paRender()});
window.__raRender=render;window.__raPick=pick;
/* ---------- Màn cấu hình quy trình (bản dễ hiểu) ---------- */
let hnCur=1,hnDirty=0;
const ho=document.createElement('div');ho.className='tko';ho.id='hno';ho.hidden=true;ho.style.zIndex=112;
ho.innerHTML=`<div class="tkm hn-m" role="dialog" aria-label="Quy trình làm việc của Agent"><div class="tkh"><h2><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="6" r="2"/><circle cx="5" cy="18" r="2"/><circle cx="19" cy="12" r="2"/><path d="M7 6h4a4 4 0 0 1 4 4v0a2 2 0 0 0 2 2M7 18h4a4 4 0 0 0 4-4"/></svg>Quy trình làm việc của Agent</h2><span class="hn-sub">Agent sẽ đi qua các bước này cho mọi task trong repo <b>ecom-platform-channel-mgt-web</b></span><button class="ib" id="hnX" title="Đóng (Esc)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
<div class="hn-body"><div class="hn-main x3-scroll" id="hnMain"></div><div class="hn-side x3-scroll" id="hnSide"></div></div>
<div class="hn-ft"><span id="hnMsg"></span><button class="tkbtn" id="hnRs">Về mặc định</button><button class="rv-pri" id="hnSv">Lưu quy trình</button></div></div>`;
document.body.appendChild(ho);
const story=()=>{const S=HN.stages.filter(s=>s.on),out=[];let t=0;
 S.forEach(s=>{const line={task:'Agent mở docs/tasks/URL-002.md, tạo nhánh feat/URL-002.',plan:'Agent viết kế hoạch: sửa UrlTable.tsx, thêm useUrlFilter.ts.',code:'Agent sửa 2 file. Có lúc định sửa .env thì bị chặn.',test:'Máy chạy test: 1 test đỏ → Agent tự sửa → chạy lại xanh.',review:'Diff +86 −12 trên 3 file.',merge:'Cập nhật develop, không xung đột, gộp xong.'}[s.k];
  const stop=s.g==='you';out.push(`<div class="hn-sl${stop?' hn-stop':''}"><i>${s.ic}</i><div><b>${s.n}</b><p>${line}</p>${stop?`<em>⏸ Dừng ở đây chờ bạn bấm Duyệt</em>`:s.g==='hook'?`<em class="h">✓ Máy kiểm tra đạt, tự đi tiếp</em>`:''}</div></div>`)});
 const stops=S.filter(s=>s.g==='you').length;
 return `<div class="hn-h">VÍ DỤ: TASK URL-002 SẼ CHẠY NHƯ THẾ NÀO</div><div class="hn-story">${out.join('')}</div><div class="hn-tot">Bạn cần can thiệp <b>${stops} lần</b> cho mỗi task${stops?'':' (Agent tự làm từ đầu tới cuối)'}.</div>`};
const devPrev=()=>{const on=HN.hooks.filter(h=>h.on),ev={};on.forEach(h=>(ev[h.e]=ev[h.e]||[]).push(h));
 const js=Object.entries(ev).map(([e,hs])=>`    "${e}": [\n${hs.map(h=>`      { ${h.m?`"matcher": "${h.m}", `:''}"hooks": [{ "type": "command", "command": "node .webtool/harness/${h.cmd}" }] }`).join(',\n')}\n    ]`).join(',\n');
 return `<details class="hn-dev"><summary>Dành cho dev: file sẽ được ghi</summary><div class="fn">.claude/settings.json</div><pre class="hn-pre">${esc(`{\n  "hooks": {\n${js}\n  }\n}`)}</pre><div class="fn">.webtool/harness.json</div><pre class="hn-pre">${esc(`{\n  "stages": [${HN.stages.filter(s=>s.on).map(s=>`\n    { "id": "${s.k}", "gate": "${s.g}" }`).join(',')}\n  ],\n  "maxAgents": ${HN.lim.agents}, "maxTokens": ${HN.lim.tok*1000},\n  "timeoutMin": ${HN.lim.min}, "autoFixRetries": ${HN.lim.retry}\n}`)}</pre></details>`};
const LIM=[['agents','Số Agent chạy cùng lúc','Agent thứ 5 trở đi sẽ xếp hàng chờ.',1,8,1,''],['retry','Test đỏ: cho Agent tự sửa tối đa','Quá số lần này thì dừng và báo Lỗi cho bạn.',0,5,1,' lần'],['min','Một task chạy quá','thì dừng lại và báo bạn, tránh chạy vòng vòng.',10,120,10,' phút'],['tok','Một task dùng quá','token thì dừng lại và báo bạn, tránh tốn chi phí.',100,1000,100,'k token']];
const hnR=()=>{const S=HN.stages,cs=S[hnCur];
 $('hnMain').innerHTML=`<div class="hn-sec"><div class="hn-h">1 · CHỌN NHANH MỘT KIỂU <small>chọn xong vẫn chỉnh từng bước được</small></div><div class="hn-pre3">${Object.entries(PRESETS).map(([k,p])=>`<button class="hn-pc${HN.preset===k?' on':''}" data-pre="${k}"><b>${p.n}</b><span class="hn-tag">${p.tag}</span><p>${p.d}</p></button>`).join('')}</div></div>
 <div class="hn-sec"><div class="hn-h">2 · CÁC BƯỚC AGENT ĐI QUA <small>bấm vào một bước để chỉnh</small></div>
 <div class="hn-legend">${Object.keys(GT).map(g=>`<span><i class="hn-gi ${g}"></i><b>${GT[g]}</b> ${GD[g]}</span>`).join('')}</div>
 <div class="hn-flow">${S.map((s,i)=>`<button class="hn-node${i===hnCur?' cur':''}${s.on?'':' off'}" data-st="${i}"><span class="ic">${s.ic}</span><b>${s.n}</b><span class="hn-gate ${s.on?s.g:'skip'}">${s.on?GT[s.g]:'Bỏ qua'}</span></button>${i<S.length-1?'<span class="hn-arr">→</span>':''}`).join('')}</div>
 <div class="hn-det"><div class="hd"><span class="ic">${cs.ic}</span><div><b>Bước ${hnCur+1}: ${cs.n}</b><small>${cs.lock?'Bước bắt buộc':`<label class="hn-chk"><input type="checkbox" data-on ${cs.on?'checked':''}> Dùng bước này</label>`}</small></div></div>
  <div class="row"><span>Agent làm gì</span><p>${esc(cs.does)}</p></div>
  <div class="row"><span>Khi nào được đi tiếp?</span><div class="hn-opts">${Object.keys(GT).map(g=>`<label class="hn-opt${cs.g===g?' on':''}${!cs.on?' dis':''}"><input type="radio" name="hng" value="${g}" ${cs.g===g?'checked':''} ${cs.on?'':'disabled'}><i class="hn-gi ${g}"></i><div><b>${GT[g]}</b><small>${GD[g]}</small></div></label>`).join('')}</div></div>
  <div class="row"><span>Nếu không đạt</span><p>${esc(cs.fail)}</p></div></div></div>
 <div class="hn-sec"><div class="hn-h">3 · LUẬT AN TOÀN <small>luôn chạy ở mọi bước, Agent không tự tắt được</small></div>${HN.hooks.map((h,i)=>`<div class="hn-rule"><div><b>${esc(h.n)}</b><small>${esc(h.d)}</small><code>kỹ thuật: hook ${h.e}${h.m?' · '+h.m:''}</code></div><span class="hn-sw${h.on?' on':''}" data-ho="${i}" role="switch" aria-checked="${!!h.on}"></span></div>`).join('')}</div>
 <div class="hn-sec"><div class="hn-h">4 · GIỚI HẠN</div><div class="hn-lims">${LIM.map(([k,a,b,mn,mx,st,u])=>`<div class="hn-l"><span>${a}</span><div class="sp"><button data-lm="${k}" data-d="-${st}" ${HN.lim[k]<=mn?'disabled':''}>−</button><b>${HN.lim[k]}${u}</b><button data-lm="${k}" data-d="${st}" ${HN.lim[k]>=mx?'disabled':''}>+</button></div><small>${b}</small></div>`).join('')}</div></div>`;
 $('hnSide').innerHTML=story()+devPrev();
 $('hnMsg').innerHTML=hnDirty?`<b style="color:var(--wait)">● Có thay đổi chưa lưu.</b> Agent đang chạy dùng quy trình mới từ bước kế tiếp.`:'Áp dụng cho cả khi chạy 1 Agent lẫn nhiều Agent.'};
const openHn=()=>{ho.hidden=false;hnR()};window.__openHn=openHn;
const applyPre=k=>{const p=PRESETS[k];HN.preset=k;HN.stages.forEach(s=>{if(p.g[s.k]){s.g=p.g[s.k];s.on=1}});HN.hooks.forEach((h,i)=>h.on=p.h[i])};
ho.addEventListener('click',e=>{if(e.target===ho||e.target.closest('#hnX')){ho.hidden=true;return}
 const pre=e.target.closest('[data-pre]'),st=e.target.closest('[data-st]'),ho2=e.target.closest('[data-ho]'),lm=e.target.closest('[data-lm]');
 if(pre){applyPre(pre.dataset.pre);hnDirty=1}
 else if(st){hnCur=+st.dataset.st}
 else if(ho2){HN.hooks[+ho2.dataset.ho].on^=1;HN.preset='';hnDirty=1}
 else if(lm){const k=lm.dataset.lm;HN.lim[k]+=+lm.dataset.d;hnDirty=1}
 else if(e.target.id==='hnRs'){applyPre('safe');HN.lim={agents:4,tok:300,min:30,retry:2};hnDirty=1}
 else if(e.target.id==='hnSv'){hnDirty=0;hnR();$('hnMsg').innerHTML='<b style="color:var(--ok)">✓ Đã lưu.</b> Agent đang chạy dùng quy trình mới từ bước kế tiếp.';render();return}
 else return;hnR();render()});
ho.addEventListener('change',e=>{const cs=HN.stages[hnCur];if(e.target.name==='hng'){cs.g=e.target.value;HN.preset=''}if(e.target.hasAttribute('data-on'))cs.on=e.target.checked?1:0;hnDirty=1;hnR();render()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!ho.hidden){e.stopImmediatePropagation();ho.hidden=true}},true);
if($('paHn'))$('paHn').onclick=openHn;
render();
}
</script>
