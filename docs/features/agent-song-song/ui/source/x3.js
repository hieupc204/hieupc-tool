<script>
{
const $=id=>document.getElementById(id);
const esc=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const open=id=>{['rvo','pvo','pao'].forEach(x=>$(x).hidden=x!==id);if(id==='rvo')rvRender();if(id==='pvo')pvRender();if(id==='pao')paRender()};
window.__openX3=open;
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$(b.dataset.close).hidden=true);
['rvo','pvo','pao'].forEach(id=>$(id).addEventListener('click',e=>{if(e.target.id===id)$(id).hidden=true}));
document.addEventListener('keydown',e=>{if(e.key!=='Escape')return;if(!$('paPop').hidden){$('paPop').hidden=true;return}if($('pvAsk')){$('pvAsk').remove();return}['rvo','pvo','pao'].forEach(id=>$(id).hidden=true)});

/* =================== REVIEW DIFF =================== */
const D=(start,txt)=>{let o=start[0],n=start[1];return txt.split('\n').map(l=>{const t=l[0],x=l.slice(1);if(t==='@')return['h',0,0,l];if(t==='+')return['a',0,n++,x];if(t==='-')return['d',o++,0,x];o++;return['c',o-1,n++,x]})};
const F=[
 {p:'src/features/url/UrlStatusToggle.tsx',k:'A',L:D([1,1],`@@ -0,0 +1,30 @@
+import { useState } from 'react';
+import { Switch } from '@/components/ui/Switch';
+import { updateUrlStatus } from './api';
+import type { UrlItem } from './types';
+
+type Props = { item: UrlItem; onChange?: (s: UrlItem['status']) => void };
+
+export function UrlStatusToggle({ item, onChange }: Props) {
+  const [on, setOn] = useState(item.status === 'active');
+  const [busy, setBusy] = useState(false);
+
+  const toggle = async () => {
+    const next = on ? 'inactive' : 'active';
+    setOn(!on);
+    setBusy(true);
+    try {
+      await updateUrlStatus(item.id, next);
+      onChange?.(next);
+    } catch {
+      setOn(on);
+    } finally {
+      setBusy(false);
+    }
+  };
+
+  return (
+    <Switch checked={on} disabled={busy} onChange={toggle}
+      label={on ? 'Đang hoạt động' : 'Tạm dừng'} />
+  );
+}`)},
 {p:'src/features/url/UrlTable.tsx',k:'M',L:D([72,72],`@@ -72,14 +72,18 @@ export function UrlTable({ items, onStatus }: Props) {
   return (
     <table className="url-table">
       <thead>
         <tr>
           <th>Đường dẫn</th>
           <th>Trang đích</th>
-          <th>Trạng thái</th>
+          <th className="col-status">Trạng thái hoạt động</th>
           <th>Cập nhật</th>
         </tr>
       </thead>
       <tbody>
         {items.map(it => (
-          <tr>
+          <tr key={it.id}>
             <td><code>{it.slug}</code></td>
             <td>{it.target}</td>
-            <td>{it.status === 'active' ? 'Bật' : 'Tắt'}</td>
+            <td>
+              <UrlStatusToggle item={it} onChange={s => onStatus(it.id, s)} />
+            </td>
             <td>{formatDate(it.updatedAt)}</td>
           </tr>`)},
 {p:'src/features/url/api.ts',k:'M',L:D([18,18],`@@ -18,6 +18,9 @@ export const getUrls = (q: UrlQuery) =>
   http.get<Page<UrlItem>>('/api/urls', { params: q });

+export const updateUrlStatus = (id: number, status: UrlItem['status']) =>
+  http.patch<UrlItem>(\`/api/urls/\${id}/status\`, { status });
+
 export const deleteUrl = (id: number) =>
   http.delete(\`/api/urls/\${id}\`);`)},
 {p:'src/features/url/types.ts',k:'M',L:D([4,4],`@@ -4,7 +4,7 @@ export interface UrlItem {
   slug: string;
   target: string;
-  status: 'on' | 'off';
+  status: 'active' | 'inactive';
   updatedAt: string;
 }`)},
 {p:'src/components/ui/Badge.tsx',k:'M',L:D([11,11],`@@ -11,6 +11,8 @@ const TONE = {
   neutral: 'bg-gray-100 text-gray-600',
   warn: 'bg-amber-50 text-amber-700',
+  success: 'bg-green-50 text-green-700',
+  muted: 'bg-slate-100 text-slate-500',
 } as const;`)},
 {p:'tests/url/UrlStatusToggle.test.tsx',k:'A',L:D([1,1],`@@ -0,0 +1,14 @@
+import { render, screen, fireEvent } from '@testing-library/react';
+import { UrlStatusToggle } from '@/features/url/UrlStatusToggle';
+import * as api from '@/features/url/api';
+
+it('quay lại trạng thái cũ khi API lỗi', async () => {
+  vi.spyOn(api, 'updateUrlStatus').mockRejectedValue(new Error('500'));
+  render(<UrlStatusToggle item={{ id: 1, slug: '/km', target: '/', status: 'active', updatedAt: '' }} />);
+  fireEvent.click(screen.getByRole('switch'));
+  expect(await screen.findByRole('switch')).toBeChecked();
+  expect(await screen.findByText('Không đổi được trạng thái')).toBeVisible();
+});`)},
 {p:'docs/features/url-management.md',k:'M',L:D([31,31],`@@ -31,3 +31,6 @@ ## Luồng chính
 3. Bấm "Lưu" để tạo URL mới.
 4. Bấm biểu tượng thùng rác để xoá, có hộp xác nhận.
+5. Bật / tắt trạng thái ngay trên bảng (UrlStatusToggle).
+   Lỗi API: quay lại trạng thái cũ và báo toast.
+   (UrlStatusToggle.tsx:19–21)`)}];
F.forEach(f=>{f.a=f.L.filter(l=>l[0]==='a').length;f.d=f.L.filter(l=>l[0]==='d').length;f.seen=false});
F[2].seen=F[3].seen=true;
let rvCur=0,rvDraft=null,rvTest='err',rvCov=78;
const CM=[
 {f:0,n:20,who:'Bạn',t:'Lỗi thì phải báo toast "Không đổi được trạng thái", đừng im lặng quay lại. Test đang fail vì chỗ này.',st:'d'},
 {f:1,n:78,who:'Bạn',t:'Giữ tiêu đề cột "Trạng thái" như module cũ, không đổi thành "Trạng thái hoạt động".',st:'d'}];
const REPLY=['Đã thêm toast.error("Không đổi được trạng thái") trong catch. Test UrlStatusToggle đã xanh.','Đã đổi lại tiêu đề cột thành "Trạng thái", giữ className col-status.'];
const rvFiles=()=>{$('rvSeen').textContent=F.filter(f=>f.seen).length+'/'+F.length+' đã xem';
 $('rvFiles').innerHTML=F.map((f,i)=>{const d=f.p.lastIndexOf('/'),c=CM.filter(m=>m.f===i).length;return `<div class="rv-f${i===rvCur?' on':''}${f.seen?' seen':''}" data-i="${i}"><input type="checkbox" data-s="${i}" ${f.seen?'checked':''} title="Đánh dấu đã xem"><span class="k k${f.k}">${f.k}</span><span class="n"><b>${esc(f.p.slice(d+1))}</b><small>${esc(f.p.slice(0,d))}</small></span><span class="c"><i>+${f.a}</i>${f.d?`<u>−${f.d}</u>`:''}${c?`<span class="cm">💬${c}</span>`:''}</span></div>`}).join('')};
const cmBox=m=>{const i=CM.indexOf(m);const tg=m.st==='d'?'<span class="rv-tag t-d">Nháp</span>':m.st==='s'?'<span class="rv-tag t-s">Claude đang sửa…</span>':'<span class="rv-tag t-f">Đã sửa</span>';
 return `<tr class="rv-cm"><td colspan="4"><div class="rv-cmb"><div class="h"><b>${esc(m.who)}</b> dòng ${m.n}${tg}</div>${esc(m.t)}${m.st==='f'?`<div class="rp"><b>Claude:</b> ${esc(REPLY[i]||'Đã sửa theo góp ý.')}</div>`:''}</div></td></tr>`};
const rvDiff=()=>{const f=F[rvCur];
 $('rvFh').innerHTML=`<span class="rv-f" style="padding:0;margin:0;display:contents"><span class="k k${f.k}" style="padding:0 5px;border-radius:4px;font:700 10px 'JetBrains Mono'">${f.k}</span></span>${esc(f.p)}<small>Bấm số dòng để bình luận</small>`;
 let h='<table class="rv-tbl">';
 f.L.forEach(l=>{if(l[0]==='h'){h+=`<tr class="hk"><td colspan="4">${esc(l[3])}</td></tr>`;return}
  const n=l[2]||l[1];h+=`<tr class="l${l[0]}"><td class="ln">${l[1]||''}</td><td class="ln nw" data-n="${n}">${l[2]||''}</td><td class="sg">${l[0]==='a'?'+':l[0]==='d'?'−':''}</td><td class="tx">${esc(l[3])||' '}</td></tr>`;
  CM.filter(m=>m.f===rvCur&&m.n===n&&l[0]!=='d').forEach(m=>h+=cmBox(m));
  if(rvDraft&&rvDraft.n===n&&l[0]!=='d')h+=`<tr class="rv-cm"><td colspan="4"><div class="rv-cmb"><div class="h"><b>Bình luận mới</b> dòng ${n}</div><textarea id="rvTa" placeholder="Muốn Claude sửa gì ở dòng này?"></textarea><div class="bt"><button class="tkbtn" id="rvCan">Huỷ</button><button class="rv-pri" id="rvAdd">Thêm bình luận</button></div></div></td></tr>`});
 $('rvDiff').innerHTML=h+'</table>';const ta=$('rvTa');if(ta)ta.focus()};
const rvSide=()=>{const ck=[['ok','Build','npm run build · 14s'],[rvTest,'Test',rvTest==='ok'?'47/47 · 9s':rvTest==='run'?'đang chạy…':'46/47 · 1 lỗi'],['ok','Lint','eslint · 0 lỗi'],['ok','Coverage',rvCov+'% (+'+(rvCov-75)+'%)']];
 $('rvSide').innerHTML=`<div><div class="rv-h">Kiểm tra tự động <span>${rvTest==='err'?'<span style="color:var(--err)">1 lỗi</span>':rvTest==='ok'?'<span style="color:var(--ok)">Tất cả xanh</span>':''}</span></div>${ck.map(([s,n,d])=>`<div class="rv-ck"><span class="s s-${s==='ok'?'ok':s==='run'?'ru':'er'}">${s==='ok'?'✓':s==='run'?'':'✕'}</span><span>${n}</span><small>${d}</small>${s==='err'&&n==='Test'?`<div class="er">UrlStatusToggle.test.tsx › quay lại trạng thái cũ khi API lỗi<br>Unable to find text: "Không đổi được trạng thái"</div>`:''}</div>`).join('')}</div>
 <div><div class="rv-h">Claude tóm tắt thay đổi</div><div class="rv-sum">Thêm nút bật/tắt trạng thái URL ngay trên bảng.<ul><li>Component mới <code>UrlStatusToggle</code>, gọi <code>PATCH /api/urls/:id/status</code></li><li>Đổi kiểu status từ on/off sang active/inactive</li><li>Sửa thiếu <code>key</code> trong danh sách dòng</li><li>1 test mới, cập nhật docs chức năng</li></ul></div></div>
 <div><div class="rv-h">Bình luận <span>${CM.length}</span></div>${CM.map((m,i)=>`<div class="rv-cl" data-g="${i}"><code>${esc(F[m.f].p.split('/').pop())}:${m.n}</code> ${m.st==='d'?'· nháp':m.st==='s'?'· đang sửa':'· <span style="color:var(--ok)">đã sửa</span>'}<p>${esc(m.t)}</p></div>`).join('')}</div>`;
 const a=F.reduce((s,f)=>s+f.a,0),d=F.reduce((s,f)=>s+f.d,0);$('rvSt').innerHTML=`<span>${F.length} file</span><span class="p">+${a}</span><span class="m">−${d}</span>`;
 const nd=CM.filter(m=>m.st==='d').length;$('rvSend').textContent=nd?`Gửi ${nd} bình luận cho Claude`:'Chưa có bình luận nháp';$('rvSend').disabled=!nd;$('rvSend').style.opacity=nd?1:.5;
 $('rvOk').textContent=rvTest==='ok'?'Duyệt & commit':'Duyệt & commit (test còn lỗi)';$('rvOk').disabled=rvTest!=='ok'};
const rvRender=()=>{rvFiles();rvDiff();rvSide();upd()};
$('rvFiles').addEventListener('click',e=>{const s=e.target.closest('[data-s]');if(s){F[+s.dataset.s].seen=s.checked;rvFiles();return}const r=e.target.closest('.rv-f');if(r){rvCur=+r.dataset.i;rvDraft=null;F[rvCur].seen=true;rvRender()}});
$('rvDiff').addEventListener('click',e=>{const ln=e.target.closest('.ln.nw');if(ln&&ln.dataset.n&&ln.textContent){rvDraft={n:+ln.dataset.n};rvDiff();return}
 if(e.target.id==='rvCan'){rvDraft=null;rvDiff()}
 if(e.target.id==='rvAdd'){const t=$('rvTa').value.trim();if(t){CM.push({f:rvCur,n:rvDraft.n,who:'Bạn',t,st:'d'})}rvDraft=null;rvRender()}});
$('rvSide').addEventListener('click',e=>{const c=e.target.closest('[data-g]');if(c){rvCur=CM[+c.dataset.g].f;rvRender()}});
$('rvSend').onclick=()=>{CM.forEach(m=>{if(m.st==='d')m.st='s'});rvTest='run';rvRender();setTimeout(()=>{CM.forEach(m=>{if(m.st==='s')m.st='f'});rvTest='ok';rvCov=81;
 const r=F[1].L.find(l=>l[3].includes('Trạng thái hoạt động'));if(r)r[3]='          <th className="col-status">Trạng thái</th>';rvRender()},1800)};
$('rvOk').onclick=()=>{$('rvOk').textContent='✓ Đã commit trên feature/URL-001';$('rvOk').disabled=true};

/* =================== XEM TRƯỚC =================== */
let pvW=1280,pvCmp=false,pvPick=false,pvAuto=true;
const DEV={390:[390,844,'iPhone 15'],820:[820,1180,'iPad Air'],1280:[1280,800,'Desktop']};
const ROWS=[['/khuyen-mai-thang-12','/landing/km-t12',1,'08/12 08:31'],['/internet-cap-quang','/san-pham/fiber',1,'07/12 16:02'],['/wifi-6-mesh','/san-pham/mesh',0,'06/12 10:44'],['/fpt-play-box','/san-pham/play-box',1,'05/12 09:12'],['/camera-ai','/san-pham/camera',0,'02/12 14:20'],['/doi-tac','/lien-he/doi-tac',1,'28/11 11:05']];
const st=(on,old)=>old?`<span class="mk-st old">${on?'Bật':'Tắt'}</span>`:`<span class="mk-st ${on?'on':'off'}" data-chg data-pk="UrlStatusToggle · UrlStatusToggle.tsx:27"><i></i>${on?'Đang hoạt động':'Tạm dừng'}</span>`;
const page=(w,old)=>{const ph=w<600;
 const body=ph?`<div class="mk-cards">${ROWS.map(r=>`<div class="mk-card" data-pk="UrlCard · UrlTable.tsx:112"><div class="r"><code>${r[0]}</code>${st(r[2],old)}</div><div style="color:#6b7080;font-size:12px">→ ${r[1]} · ${r[3]}</div></div>`).join('')}</div>`
 :`<div class="mk-tb" data-pk="UrlTable · UrlTable.tsx:73"><div class="mk-tr hd"><span>Đường dẫn</span><span>Trang đích</span><span ${old?'':'data-chg'}>Trạng thái</span><span>Cập nhật</span><span></span></div>${ROWS.map(r=>`<div class="mk-tr"><code>${r[0]}</code><span>${r[1]}</span><span>${st(r[2],old)}</span><span style="color:#6b7080">${r[3]}</span><span style="color:#9aa0b0">⋯</span></div>`).join('')}</div>`;
 return `<div class="mk-top"><span class="mk-logo">F</span><b>CMS Kênh</b><span>${ph?'☰':'Hiếu · Admin'}</span></div><div class="mk-in"><div class="mk-h"><h1>Quản lý URL</h1><span class="mk-btn" data-pk="Button tạo URL · UrlPage.tsx:41">+ Tạo URL</span></div><div class="mk-f"><span class="mk-q" data-pk="Ô tìm kiếm · UrlFilter.tsx:12">Tìm theo đường dẫn…</span><span class="mk-chip on">Tất cả 24</span><span class="mk-chip">Đang hoạt động 17</span><span class="mk-chip">Tạm dừng 7</span></div>${body}<div class="mk-pg"><span>‹</span><span class="on">1</span><span>2</span><span>3</span><span>4</span><span>›</span></div></div>`};
const frame=(w,old,sc,lab)=>{const [W,H,nm]=DEV[w];const ph=w<600;return `<div class="pv-col"><div class="pv-lab">${lab?`<b>${lab}</b> · `:''}${nm} · ${W}×${H} · ${Math.round(sc*100)}%</div><div class="pv-frame${ph?' ph':''}"><div class="pv-vp" style="width:${W*sc}px;height:${H*sc}px"><div class="pv-pg${pvCmp&&!old?' pv-cmpon':''}" style="width:${W}px;height:${H}px;transform:scale(${sc})">${page(W,old)}</div><div class="pv-flash"></div></div></div></div>`};
const pvStage=()=>{const s=$('pvStage');const n=pvCmp?2:1;const aw=(s.clientWidth-60-(n-1)*24)/n,ah=s.clientHeight-70;const [W,H]=DEV[pvW];const sc=Math.min(aw/(W+20),ah/(H+20),1);
 s.innerHTML=(pvCmp?frame(pvW,1,sc,'Trước')+frame(pvW,0,sc,'Sau'):frame(pvW,0,sc))+'<div class="pv-toast" id="pvToast"></div>';s.classList.toggle('pv-picking',pvPick)};
const EV=[['08:45:12','Edit','UrlStatusToggle.tsx','Tải lại 0.3s'],['08:45:40','Edit','UrlTable.tsx','Tải lại 0.4s'],['08:46:05','Edit','api.ts','Tải lại 0.2s']];
const pvSideR=()=>{$('pvSide').innerHTML=`<div class="pv-sw"><div>Tự tải lại khi Claude sửa file<small>Vite HMR · đang nghe cổng 5173</small></div><button class="pv-tg${pvAuto?'':' off'}" id="pvAuto" aria-label="Tự tải lại"></button></div>
 <div><div class="rv-h">Claude vừa sửa <span>${EV.length}</span></div><div id="pvEv">${EV.slice().reverse().map((e,i)=>`<div class="pv-ev${i===0&&EV.length>3?' new':''}"><time>${e[0]}</time><div><b>${e[1]}</b> <code>${esc(e[2])}</code><small>${esc(e[3])}</small></div></div>`).join('')}</div></div>
 <div><div class="rv-h">Console <span>1 cảnh báo · 1 lỗi</span></div><div class="pv-cs w">Each child in a list should have a unique "key" prop.<code>UrlTable.tsx:84</code><button data-fix="key">Nhờ Claude sửa</button></div><div class="pv-cs e">PATCH /api/urls/12/status 500 (Internal Server Error)<code>api.ts:22 · lúc bấm Tạm dừng dòng /wifi-6-mesh</code><button data-fix="500">Nhờ Claude xem log server</button></div></div>
 <div><div class="rv-h">Mạng <span>4 request</span></div>${[['GET','/api/urls?page=1','200 · 142ms','ok'],['GET','/api/me','200 · 38ms','ok'],['PATCH','/api/urls/12/status','500 · 310ms','er'],['GET','/api/urls/counts','200 · 51ms','ok']].map(r=>`<div class="pv-nw"><span class="m">${r[0]}</span><span>${r[1]}</span><span class="${r[3]}">${r[2]}</span></div>`).join('')}</div>`};
const pvRender=()=>{$('pvDev').querySelectorAll('button').forEach(b=>b.classList.toggle('on',+b.dataset.d===pvW));$('pvCmp').classList.toggle('on',pvCmp);$('pvPick').classList.toggle('on',pvPick);pvStage();pvSideR();upd()};
const toast=t=>{const x=$('pvToast');if(!x)return;x.textContent=t;x.classList.add('on');setTimeout(()=>x.classList.remove('on'),1600)};
const reload=t=>{document.querySelectorAll('#pvStage .pv-flash').forEach(f=>{f.classList.remove('go');void f.offsetWidth;f.classList.add('go')});toast(t||'Đã tải lại')};
$('pvDev').onclick=e=>{const b=e.target.closest('button');if(b){pvW=+b.dataset.d;pvRender()}};
$('pvCmp').onclick=()=>{pvCmp=!pvCmp;pvRender()};
$('pvPick').onclick=()=>{pvPick=!pvPick;$('pvAsk')?.remove();pvRender()};
$('pvReload').onclick=()=>reload();
$('pvStage').addEventListener('click',e=>{if(!pvPick)return;const el=e.target.closest('[data-pk]');if(!el)return;document.querySelectorAll('.pv-pk').forEach(x=>x.classList.remove('pv-pk'));el.classList.add('pv-pk');$('pvAsk')?.remove();
 const d=document.createElement('div');d.className='pv-ask';d.id='pvAsk';d.innerHTML=`<b>Nhờ Claude sửa phần tử này</b><br><code>${esc(el.dataset.pk)}</code><textarea id="pvTa" placeholder="Muốn Claude sửa gì ở phần tử này?">${/Toggle|UrlCard/.test(el.dataset.pk)?'Trên điện thoại, nút bật/tắt bị xuống dòng. Cho chữ nhỏ lại và giữ trên một dòng.':''}</textarea><div class="bt"><button class="tkbtn" id="pvAc">Huỷ</button><button class="rv-pri" id="pvAs">Gửi cho Claude</button></div>`;$('pvo').querySelector('.pv-body').style.position='relative';$('pvo').querySelector('.pv-body').appendChild(d);
 $('pvAc').onclick=()=>d.remove();$('pvAs').onclick=()=>{const f=(el.dataset.pk.split('·')[1]||'').trim().split(':')[0];d.remove();pvPick=false;toast('Đã gửi cho Claude');setTimeout(()=>{EV.push(['08:47:31','Edit',f,'Tải lại 0.3s · theo yêu cầu của bạn']);pvRender();reload('Claude đã sửa, đã tải lại')},1400)}});
$('pvSide').addEventListener('click',e=>{if(e.target.id==='pvAuto'){pvAuto=!pvAuto;pvSideR()}const f=e.target.closest('[data-fix]');if(f){f.textContent='Đã gửi, Claude đang sửa…';f.disabled=true}});
addEventListener('resize',()=>{if(!$('pvo').hidden)pvStage()});

/* =================== CHẠY SONG SONG =================== */
const SCRIPT={
 a1:['<span class="b">Read</span>(src/features/url/UrlTable.tsx)','<span class="b">Grep</span>("status", src/features/url)','<span class="b">Edit</span>(src/features/url/useUrlFilter.ts) <span class="g">+28</span>','<span class="b">Edit</span>(src/features/url/UrlTable.tsx) <span class="g">+6</span> <span class="r">−2</span>','<span class="b">Bash</span>(npx vitest run url)','<span class="g">✓ 12 passed</span>','<span class="b">Edit</span>(docs/features/url-management.md) <span class="g">+4</span>'],
 a2:['<span class="b">Read</span>(src/lib/csv.ts)','<span class="b">Edit</span>(src/features/url/exportCsv.ts) <span class="g">+41</span>','<span class="b">Edit</span>(src/features/url/UrlPage.tsx) <span class="g">+9</span>','<span class="b">Bash</span>(npx vitest run export)','<span class="g">✓ 5 passed</span>'],
 a4:['<span class="b">Read</span>(tests/url/UrlTable.test.tsx)','<span class="b">Edit</span>(src/features/url/UrlTable.tsx) <span class="g">+3</span> <span class="r">−3</span>','<span class="b">Bash</span>(npx vitest run url)','<span class="g">✓ 9 passed</span>']};
const ACT=l=>/Read/.test(l)?'doc':/Grep|Glob/.test(l)?'tim':/Edit|Write/.test(l)?'sua':/vitest|test/.test(l)?'test':/build/.test(l)?'build':'chay';
let AG=[
 {id:'a1',m:'sonnet',task:'URL-002',t:'Lọc URL theo trạng thái',br:'feat/URL-002-loc-trang-thai',s:'run',step:3,of:7,tk:'182k',tm:'6:12',files:['UrlTable.tsx','useUrlFilter.ts'],L:['<span class="y">$</span> /task URL-002','<span class="b">Read</span>(docs/tasks/URL-002.md)','<span class="b">Read</span>(src/features/url/api.ts)'],k:0},
 {id:'a2',m:'haiku',task:'URL-003',t:'Xuất danh sách URL ra CSV',br:'feat/URL-003-xuat-csv',s:'wait',step:2,of:6,tk:'64k',tm:'3:40',files:['exportCsv.ts'],L:['<span class="y">$</span> /task URL-003','<span class="b">Read</span>(docs/tasks/URL-003.md)','<span class="b">Grep</span>("csv", src)'],ask:{q:'File CSV xuất tất cả URL hay chỉ những URL đang lọc trên màn hình?',o:['Chỉ URL đang lọc','Tất cả URL','Hỏi người dùng mỗi lần']},k:0},
 {id:'a3',m:'sonnet',task:'POP-004',t:'Popup: kiểm tra link CTA hợp lệ',br:'feat/POP-004-validate-cta',s:'done',step:6,of:6,tk:'141k',tm:'11:05',files:['PopupForm.tsx','ctaSchema.ts','ctaSchema.test.ts'],L:['<span class="b">Edit</span>(src/features/popup/ctaSchema.ts) <span class="g">+34</span>','<span class="b">Bash</span>(npx vitest run popup)','<span class="g">✓ 18 passed</span>','<span class="b">Bash</span>(npm run lint)','<span class="g">✓ 0 lỗi</span>','<span class="g">Xong · +86 −12 · 3 file</span>'],k:0},
 {id:'a4',m:'opus',task:'URL-005',t:'Sửa lỗi phân trang mất bộ lọc',br:'fix/URL-005-phan-trang',s:'err',step:4,of:6,tk:'97k',tm:'8:47',files:['UrlTable.tsx','usePaging.ts'],L:['<span class="b">Edit</span>(src/features/url/usePaging.ts) <span class="g">+12</span> <span class="r">−5</span>','<span class="b">Bash</span>(npx vitest run url)','<span class="r">✕ UrlTable › giữ bộ lọc khi sang trang 2</span>','<span class="r">  expected "Tạm dừng" received "Tất cả"</span>','<span class="y">Dừng: test lỗi, chờ bạn quyết định</span>'],k:0}];
let QUEUE=[{task:'URL-006',t:'Ẩn URL đã hết hạn'},{task:'URL-007',t:'Đổi slug hàng loạt'}];
const TASKS=[['URL-008','Thêm cột người cập nhật','docs/tasks/URL-008.md'],['POP-005','Popup: hẹn giờ hiển thị','docs/tasks/POP-005.md'],['SEC-010','Thư viện section: tìm theo tag','docs/tasks/SEC-010.md']];
const SL={run:'Đang chạy',wait:'Chờ bạn',done:'Xong',err:'Lỗi'};
const conflict=()=>{const m={};AG.filter(a=>a.s!=='merged').forEach(a=>a.files.forEach(f=>(m[f]=m[f]||[]).push(a.task)));return Object.entries(m).filter(([,v])=>v.length>1)};
let paHl=false;
const paRender=()=>{const cf=conflict(),cff=cf.map(c=>c[0]);
 const c={run:0,wait:0,done:0,err:0};AG.forEach(a=>c[a.s]++);
 $('paSum').innerHTML=`<span><b>${AG.length}/4</b> Agent</span><span>${c.run} đang chạy</span><span style="color:var(--wait)">${c.wait} chờ bạn</span><span style="color:var(--ok)">${c.done} xong</span><span style="color:var(--err)">${c.err} lỗi</span><span>· 484k token phiên này</span>`;
 $('paWarn').hidden=!cf.length;$('paWarn').innerHTML=cf.length?`⚠ <span><b>${cf[0][1].join(' và ')}</b> cùng sửa <code>${esc(cf[0][0])}</code>. Nên gộp ${cf[0][1][1]} trước rồi để ${cf[0][1][0]} rebase, tránh xung đột.</span><button id="paHl">${paHl?'Bỏ đánh dấu':'Xem 2 Agent này'}</button>`:'';
 $('paGrid').innerHTML=AG.map((a,i)=>{const act=a.s==='run'?ACT(a.L[a.L.length-1]):a.s==='wait'?'cho':a.s==='done'?'xong':'loi';const pct=Math.round(a.step/a.of*100);const hl=paHl&&cf.some(x=>x[1].includes(a.task));
  const bt=a.s==='run'?'<button data-a="term">Mở terminal</button><button data-a="stop">Dừng</button>':a.s==='err'?'<button data-a="term">Xem lỗi</button><button class="p" data-a="retry">Nhờ sửa tiếp</button>':a.s==='done'?'<button data-a="review">Review diff</button><button class="p" data-a="merge">Gộp vào develop</button>':'<button data-a="term">Mở terminal</button>';
  return `<div class="pa-c s-${a.s}${hl?' hl':''}" data-i="${i}"><div class="pa-hd">${window.GUBI?GUBI.svg(act):''}<div class="t"><b><em>${a.task}</em>${esc(a.t)}</b><small>${esc(a.br)} · ../mgt-web.wt/${a.task}</small></div>${window.__mdChip?__mdChip(a.m||'sonnet',`data-md="${a.task}"`):''}<span class="pa-s ${a.s}">${SL[a.s]}</span></div>
  <div class="pa-pr"><span>${window.__stageName?__stageName(a):'Bước '+a.step+'/'+a.of}</span><span class="pa-bar"><i style="width:${pct}%"></i></span><span>${a.tm} · ${a.tk}</span></div>
  <div style="display:flex;flex-direction:column;min-height:0"><div class="pa-term">${a.L.slice(-6).map((l,j,arr)=>`<div class="${j===arr.length-1&&a.s==='run'?'cur':''}">${l}</div>`).join('')}</div>${a.s==='wait'&&a.ask?`<div class="pa-ask"><b>Hỏi:</b> ${esc(a.ask.q)}<div class="o">${a.ask.o.map((o,k)=>`<button data-ans="${k}">${esc(o)}</button>`).join('')}</div></div>`:''}</div>
  <div class="pa-ft"><span class="fl">${a.files.map(f=>`<code class="${cff.includes(f)?'cf':''}">${esc(f)}</code>`).join('')}</span>${bt}</div></div>`}).join('');
 $('paQ').innerHTML=`<b>Hàng chờ</b>${QUEUE.length?QUEUE.map(q=>`<span class="q">${q.task} ${esc(q.t)}${q.dep&&q.dep.length?` <em style="font-style:normal;color:var(--wait)">· chờ ${q.dep.join(', ')}</em>`:''}</span>`).join(''):'<span style="color:var(--dim)">trống</span>'}<small>Tự chạy khi có chỗ trống · mỗi Agent một git worktree riêng, không giẫm code nhau</small>`;upd();window.__raRender&&__raRender()};
const startQ=()=>{while(AG.length<4&&QUEUE.length){const busy=new Set([...QUEUE.map(q=>q.task),...AG.map(a=>a.task)]);const qi=QUEUE.findIndex(q=>!(q.dep||[]).some(d=>busy.has(d)));if(qi<0)break;const q=QUEUE.splice(qi,1)[0];AG.push({id:'q'+q.task,m:q.m||'sonnet',task:q.task,t:q.t,br:'feat/'+q.task,s:'run',step:1,of:6,tk:'2k',tm:'0:04',files:q.files||[],sim:q.sim,L:['<span class="y">$</span> git worktree add ../mgt-web.wt/'+q.task,'<span class="y">$</span> /task '+q.task],k:0})}};
$('paGrid').addEventListener('click',e=>{const c=e.target.closest('.pa-c');if(!c)return;const a=AG[+c.dataset.i];
 const ans=e.target.closest('[data-ans]');if(ans){a.L.push('<span class="y">Bạn:</span> '+esc(a.ask.o[+ans.dataset.ans]));a.s='run';a.ask=null;paRender();return}
 const b=e.target.closest('[data-a]');if(!b)return;const k=b.dataset.a;
 if(k==='retry'){a.s='run';a.L.push('<span class="y">Bạn:</span> sửa tiếp, giữ bộ lọc khi đổi trang');a.id='a4';a.k=0;paRender()}
 if(k==='stop'){a.s='err';a.L.push('<span class="y">Đã dừng theo yêu cầu</span>');paRender()}
 if(k==='review')open('rvo');
 if(k==='merge'){AG.splice(+c.dataset.i,1);startQ();paRender()}
 if(k==='term'){if(window.__raPick){__raPick(a.task);['rvo','pvo','pao'].forEach(x=>$(x).hidden=true)}else b.textContent='Đã mở tab '+a.task}});
$('paWarn').addEventListener('click',e=>{if(e.target.id==='paHl'){paHl=!paHl;paRender()}});
$('paNew').onclick=()=>window.__openTasks&&window.__openTasks();
window.__AG=()=>AG;window.__paReset=()=>{AG.splice(0);QUEUE.splice(0);paRender()};window.__ACT=ACT;window.__paRender=()=>paRender();window.__startQ=()=>startQ();
window.__paAdd=items=>{items.forEach(i=>{if(!QUEUE.some(q=>q.task===i.task)&&!AG.some(a=>a.task===i.task))QUEUE.push(i)});startQ();paRender()};window.__paFree=()=>Math.max(0,4-AG.length);
setInterval(()=>{let ch=0;AG.forEach(a=>{if(a.s!=='run')return;const sc=SCRIPT[a.id];if(!sc||a.k>=sc.length)return;a.L.push(sc[a.k++]);a.step=Math.min(a.of,a.step+(a.k%2?1:0));ch=1;if(a.k>=sc.length&&a.id!=='a1'){a.s='done';a.step=a.of;a.L.push('<span class="g">Xong · sẵn sàng review</span>')}});if(ch)paRender()},1400);

/* =================== Lối vào trên thanh tab =================== */
const upd=()=>{const w=AG.filter(a=>a.s==='wait').length;document.querySelectorAll('.x3pa').forEach(e=>e.innerHTML=w?`<em class="e-w">${w}</em>`:AG.length?`<em class="e-a">${AG.length}</em>`:'');document.querySelectorAll('.x3rv').forEach(e=>e.innerHTML=`<em class="e-a">${F.length}</em>`);document.querySelectorAll('[data-x3="pao"]').forEach(e=>e.title=`Chạy song song: ${AG.length} Agent${w?', '+w+' đang chờ bạn':''}`)};
document.addEventListener('click',e=>{const b=e.target.closest('[data-x3]');if(b)open(b.dataset.x3)});
upd();
}
</script>
