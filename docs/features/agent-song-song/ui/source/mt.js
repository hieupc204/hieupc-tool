<script>
{
const $=id=>document.getElementById(id);
const esc=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const term=document.querySelector('.term'),inp=document.querySelector('#inp input'),hint=document.querySelector('.hint');
const EX='thêm cột người cập nhật vào bảng URL, sửa lỗi phân trang mất bộ lọc, viết test cho popup CTA, cập nhật docs chức năng section';
const tb=document.createElement('button');tb.className='mt-try';tb.textContent='Thử yêu cầu có nhiều việc';hint.appendChild(document.createTextNode(' · '));hint.appendChild(tb);
/* đoán file sẽ đụng tới */
const FILES=[[/bảng|cột|danh sách url|phân trang|lọc/i,'UrlTable.tsx'],[/popup|cta/i,'PopupForm.tsx'],[/section/i,'SectionLibrary.tsx'],[/slug|form/i,'UrlForm.tsx'],[/api|endpoint/i,'api.ts']];
const guess=t=>{const f=FILES.find(([r])=>r.test(t));return f?f[1]:(/docs|tài liệu/i.test(t)?'docs/':'')};
const split=s=>s.split(/\n|;|,\s+|\s+và\s+|\s+rồi\s+|(?:^|\s)\d+[.)]\s+/).map(x=>x.trim().replace(/^[-•]\s*/,'')).filter(x=>x.length>6);
const cap=t=>t.charAt(0).toUpperCase()+t.slice(1);
let card=null,st=null;
const lim=()=>(window.__HN?__HN.lim.agents:4);
/* gom việc cùng file vào một nhóm; chia nhóm cho k Agent */
const analyse=parts=>{const T=parts.map((t,i)=>({i,t:cap(t),f:guess(t)}));const gs=[];T.forEach(x=>{const g=x.f&&gs.find(g=>g.f===x.f);if(g)g.ts.push(x);else gs.push({f:x.f,ts:[x]})});return{T,gs}};
const assign=(gs,k)=>{const bins=Array.from({length:k},()=>[]);[...gs].sort((a,b)=>b.ts.length-a.ts.length).forEach(g=>{bins.sort((a,b)=>a.length-b.length)[0].push(...g.ts)});return bins.filter(b=>b.length).map(b=>b.sort((a,c)=>a.i-c.i)).sort((a,c)=>a[0].i-c[0].i)};
const draw=()=>{const {T,gs,k}=st;const bins=assign(gs,k);const of=x=>bins.findIndex(b=>b.includes(x));const maxK=Math.min(gs.length,lim());
 const shared=gs.filter(g=>g.ts.length>1);const longest=Math.max(...bins.map(b=>b.length));
 card.innerHTML=`<div class="hd"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 3v6a4 4 0 0 0 4 4h8M6 9v12M18 13l-3-3M18 13l-3 3"/></svg>Yêu cầu này có ${T.length} việc, chia cho nhiều Agent được</div>
 <p class="why">${shared.length?`${shared.map(g=>`${g.ts.length} việc cùng sửa <code style="font:11.5px 'JetBrains Mono'">${g.f}</code> nên để chung 1 Agent`).join('; ')}. `:'Các việc sửa những file khác nhau. '}Gợi ý chạy <b style="color:var(--ink)">${st.sug} Agent</b>.</p>
 <div class="mt-list">${T.map(x=>`<div class="mt-t"><span class="n">${x.i+1}</span><span>${esc(x.t)}</span><code>${x.f||''}</code><span class="mt-g g${of(x)%4}">Agent ${of(x)+1}</span></div>`).join('')}</div>
 <div class="mt-ops"><div class="mt-op" data-o="1" role="button"><span class="k">1</span><b>Chạy như bình thường</b><small>1 Agent làm lần lượt ${T.length} việc ngay ở phiên này, trên nhánh hiện tại.</small><span class="est">ước ~${T.length*6} phút · 1 lần review</span></div>
 <div class="mt-op rec" data-o="2" role="button"><span class="k">2</span><b>Chạy ${k} Agent song song ${k===st.sug?'<em>Gợi ý</em>':''}</b><small>Mỗi Agent một nhánh riêng, đi qua quy trình kế hoạch, test, review.</small><span class="est">ước ~${longest*6+2} phút · ${bins.length} lần review</span>
 <span class="mt-step">Số Agent <span class="b${k<=2?' dis':''}" data-k="-1">−</span><b>${k}</b><span class="b${k>=maxK?' dis':''}" data-k="1">+</span>${k>=maxK&&maxK<T.length?`<span style="color:var(--dim)">tối đa ${maxK} vì có việc trùng file</span>`:''}</span></div></div>`;
 term.scrollTop=term.scrollHeight};
const say=h=>{const d=document.createElement('div');d.className='msg say';d.innerHTML=h;term.appendChild(d);term.scrollTop=term.scrollHeight;return d};
const submit=text=>{if(window.__raPick)__raPick('main');$('ask')?.remove();$('meta')?.remove();$('inp').classList.remove('hl');if(card){card.remove();card=null}
 const u=document.createElement('div');u.className='msg user';u.textContent=text;term.appendChild(u);
 const parts=split(text);if(parts.length<2){say('Đang xử lý yêu cầu…');return}
 const a=analyse(parts);const sug=Math.max(2,Math.min(a.gs.length,lim()));if(a.gs.length<2){say(`Yêu cầu có ${parts.length} việc nhưng đều sửa <span class="ref">${a.gs[0].f}</span>, mình làm lần lượt ở phiên này.`);return}
 st={...a,k:sug,sug,text};card=document.createElement('div');card.className='mt-card';term.appendChild(card);draw()};
const pick=o=>{if(!card)return;const {T,gs,k}=st;const bins=assign(gs,k);card.remove();card=null;
 const d=document.createElement('div');d.className='mt-done';term.appendChild(d);
 if(o===1){d.innerHTML=`Đã chọn <b>Chạy như bình thường</b>: 1 Agent làm lần lượt ${T.length} việc.`;
  const td=document.createElement('div');td.className='msg mt-todo';term.appendChild(td);let c=0;const r=()=>{td.innerHTML=T.map((x,i)=>`<div class="${i<c?'ok':i===c?'on':''}"><i>${i<c?'✓':''}</i>${esc(x.t)}</div>`).join('');term.scrollTop=term.scrollHeight};r();
  const iv=setInterval(()=>{c++;r();if(c>=T.length){clearInterval(iv);say('Xong cả '+T.length+' việc trên nhánh hiện tại. Bạn xem lại thay đổi ở <span class="ref">Review diff</span>.')}},1500);return}
 const items=bins.map((b,i)=>({task:'REQ-'+String(i+1).padStart(2,'0'),t:b.map(x=>x.t).join(' + '),files:[...new Set(b.map(x=>x.f).filter(Boolean))],sim:1,m:b.length>1?'sonnet':window.__mdAuto?__mdAuto(/test|docs|tài liệu/i.test(b[0].t)?'S':'M'):'sonnet'}));
 const free=window.__paFree?__paFree():0;window.__paAdd&&__paAdd(items);
 d.innerHTML=`Đã tách thành <b>${items.length} Agent song song</b>: ${items.map(x=>x.task).join(', ')}. ${free>=items.length?'Tất cả đang chạy.':`${free} chạy ngay, ${items.length-free} vào hàng chờ vì đang đủ ${lim()} Agent.`} Theo dõi ở panel Agent bên phải.<button id="mtAll">Mở bảng Chạy song song</button>`;term.scrollTop=term.scrollHeight};
term.addEventListener('click',e=>{if(e.target.id==='mtAll'){window.__openX3&&__openX3('pao');return}const k=e.target.closest('[data-k]');if(k&&card){e.stopPropagation();st.k+=+k.dataset.k;draw();return}const o=e.target.closest('.mt-op');if(o)pick(+o.dataset.o)});
inp.addEventListener('keydown',e=>{if(e.key==='Enter'&&inp.value.trim()){const v=inp.value.trim();inp.value='';submit(v)}else if(card&&!inp.value&&(e.key==='1'||e.key==='2')){e.preventDefault();pick(+e.key)}});
tb.onclick=()=>{window.__paReset&&__paReset();inp.value=EX;inp.focus();setTimeout(()=>{inp.value='';submit(EX)},500)};
/* mô phỏng Agent do yêu cầu tách ra (đi theo quy trình) */
const L={b:(f,a)=>`<span class="b">${f}</span>(${a})`,g:t=>`<span class="g">${t}</span>`};
setInterval(()=>{const A=window.__AG?__AG():[];let ch=0;A.forEach(a=>{if(!a.sim||a.s!=='run')return;const k=a.simK=(a.simK||0)+1;const f=a.files[0]||'src/…';ch=1;
 const gate=window.__HN?(__HN.stages.find(s=>s.k==='plan')||{}):{g:'you',on:1};
 if(k===1){a.L.push(L.b('Read','docs/tasks/'+a.task+'.md'));a.step=2;a.stg={i:1,t:'',m:'Đang viết kế hoạch'}}
 else if(k===2){a.L.push(L.g('Kế hoạch: sửa '+(a.files.join(', ')||'các file liên quan')));if(gate.on&&gate.g==='you'){a.s='wait';a.ask={q:'Duyệt kế hoạch '+a.task+'?',o:['Duyệt','Sửa kế hoạch']};a.stg={i:1,t:'w',m:'Kế hoạch xong, chờ bạn duyệt'}}}
 else if(k<=5){a.L.push(L.b('Edit',f)+' '+L.g('+'+(8+k*5)));a.step=3;a.stg={i:2,t:'',m:'Đang sửa '+f}}
 else if(k===6){a.L.push(L.b('Bash','npm test -- --related'));a.step=5;a.stg={i:3,t:'',m:'Máy đang chạy test + lint'}}
 else if(k===7){a.L.push(L.g('✓ test xanh · lint 0 lỗi'))}
 else{a.s='done';a.step=a.of;a.stg={i:4,t:'w',m:'Test xanh. Chờ bạn xem lại thay đổi'};a.L.push(L.g('Xong · sẵn sàng review'))}});
 if(ch&&window.__paRender)__paRender()},1300);
}
</script>
