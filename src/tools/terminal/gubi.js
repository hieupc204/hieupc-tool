// @ts-nocheck — mã vẽ GUBI lấy nguyên từ bộ tài liệu gubi-cho-dev (gubi/gubi.js), chỉ đổi sang ES module.
// Thêm miệng "flat" còn thiếu cho tư thế Lỗi. Kiểu dữ liệu ở gubi.d.ts.
/* GUBI – chú mèo linh vật của Web Tool. GUBI.svg(action,{size,anim,standalone}) */
const K='#2b2230',FUR='#f4a259',SHD='#df8a43',HL='#ffc48a',STR='#c8692a',CRM='#ffe8cc',PNK='#f28fa0',BEAN='#e9768d',COL='#7c6cf0',BEL='#ffd166';
const O=`stroke="${K}" stroke-width="1.6" stroke-linejoin="round"`;
const el=(cx,cy,rx,ry,f,x='')=>`<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${f}" ${x}/>`;
const cls=(c,d)=>c?` class="${c}"${d?` style="animation-delay:${d}"`:''}`:'';
const fb='transform-box:fill-box;transform-origin:center';
const star=(cx,cy,r,c,k,d)=>`<path class="${k}" style="${fb}${d?';animation-delay:'+d:''}" d="M${cx} ${cy-r}Q${cx+r*.18} ${cy-r*.18} ${cx+r} ${cy}Q${cx+r*.18} ${cy+r*.18} ${cx} ${cy+r}Q${cx-r*.18} ${cy+r*.18} ${cx-r} ${cy}Q${cx-r*.18} ${cy-r*.18} ${cx} ${cy-r}Z" fill="${c}"/>`;
const heart=(x,y,s,k,d)=>`<path class="${k}" style="${fb}${d?';animation-delay:'+d:''}" d="M${x} ${y+s*.9}C${x-s*1.4} ${y-s*.1} ${x-s*.7} ${y-s*1.1} ${x} ${y-s*.3}C${x+s*.7} ${y-s*1.1} ${x+s*1.4} ${y-s*.1} ${x} ${y+s*.9}Z" fill="#f2555a" stroke="${K}" stroke-width=".8"/>`;
/* bàn chân: nhìn trên (có ngón) */
const paw=(x,y,k,d)=>`<g${cls(k,d)}>${el(x,y,3.7,3,FUR,O)}<path d="M${x-1.2} ${y-2.6}v1.6M${x+1.2} ${y-2.6}v1.6" stroke="${SHD}" stroke-width=".9" stroke-linecap="round"/></g>`;
/* bàn chân đưa về phía người xem: có đệm thịt hồng */
const beans=(x,y,r=5)=>el(x,y,r,r*.95,CRM,O)+el(x,y+r*.28,r*.42,r*.32,BEAN)+[-.5,-.17,.17,.5].map((t,i)=>el(x+t*r*1.15,y-r*.38-(i%3?r*.12:0),r*.17,r*.2,BEAN)).join('');
const arm=(x1,y1,x2,y2)=>`<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${K}" stroke-width="7.6" stroke-linecap="round"/><path d="M${x1} ${y1}L${x2} ${y2}" stroke="${FUR}" stroke-width="4.6" stroke-linecap="round"/>`;
const pupil=(x,y,r=2.7,ry=3.3)=>el(x,y,r,ry,K)+`<circle cx="${x+r*.35}" cy="${y-ry*.38}" r="${r*.38}" fill="#fff"/><circle cx="${x-r*.35}" cy="${y+ry*.4}" r="${r*.16}" fill="#fff" opacity=".8"/>`;
const EYES={
 open:()=>`<g class="a-gblink">${pupil(25,26)+pupil(39,26)}</g>`,
 down:()=>`<g class="a-gblink"><g class="a-gread">${pupil(25,27.4,2.7,2.7)+pupil(39,27.4,2.7,2.7)}</g></g>`,
 upr:()=>`<g class="a-gblink">${pupil(26.4,24.8)+pupil(40.4,24.8)}</g>`,
 right:()=>`<g class="a-gblink">${pupil(26.2,26.4)+pupil(40.2,26.4)}</g>`,
 wide:()=>`<g class="a-gblink">${pupil(25.6,26.6,3.4,3.7)+pupil(39.6,26.6,3.4,3.7)}</g>`,
 half:()=>`<path d="M22.2 25.8h5.6a2.8 2.6 0 0 1-5.6 0zM36.2 25.8h5.6a2.8 2.6 0 0 1-5.6 0z" fill="${K}"/><path d="M21.6 25.6h6.8M35.6 25.6h6.8" stroke="${K}" stroke-width="1.6" stroke-linecap="round"/>`,
 smug:()=>`<path d="M23.4 26h5.4a2.7 2.5 0 0 1-5.4 0zM37.4 26h5.4a2.7 2.5 0 0 1-5.4 0z" fill="${K}"/><path d="M22 25.4l7.2.6M36 25.4l7.2.6" stroke="${K}" stroke-width="1.6" stroke-linecap="round"/>`,
 focus:()=>`<g class="a-gblink">${el(25,26.4,2.6,2.3,K)+el(39,26.4,2.6,2.3,K)}</g><path d="M21.5 21.6l6.5 1.6M42.5 21.6l-6.5 1.6" stroke="${K}" stroke-width="1.5" stroke-linecap="round"/>`,
 x:()=>`<path d="M23 24l4 4M27 24l-4 4M37 24l4 4M41 24l-4 4" stroke="${K}" stroke-width="1.7" stroke-linecap="round"/>`,
 closed:()=>`<path d="M22.2 26q2.8 2.4 5.6 0M36.2 26q2.8 2.4 5.6 0" fill="none" stroke="${K}" stroke-width="1.6" stroke-linecap="round"/>`,
 happy:()=>`<path d="M22.2 27.4q2.8-3.6 5.6 0M36.2 27.4q2.8-3.6 5.6 0" fill="none" stroke="${K}" stroke-width="1.8" stroke-linecap="round"/>`,
 angry:()=>`${el(25,26.6,2.9,2.9,'#e6e04a',`stroke="${K}" stroke-width="1"`)+el(39,26.6,2.9,2.9,'#e6e04a',`stroke="${K}" stroke-width="1"`)}<path d="M25 24.4v4.4M39 24.4v4.4" stroke="${K}" stroke-width="1.3" stroke-linecap="round"/><path d="M21 22.2l7 2.4M43 22.2l-7 2.4" stroke="${K}" stroke-width="1.8" stroke-linecap="round"/>`};
const MOUTH={
 cat:`<path d="M32 32.6q-1.4 2.2-3 1.2M32 32.6q1.4 2.2 3 1.2" fill="none" stroke="${K}" stroke-width="1.1" stroke-linecap="round"/>`,
 w:`<path d="M29 33.4q1.5 1.8 3 0q1.5 1.8 3 0" fill="none" stroke="${K}" stroke-width="1.1" stroke-linecap="round"/>`,
 open:`<path d="M28.6 33.4q3.4 5.6 6.8 0z" fill="#7a2a3a" stroke="${K}" stroke-width="1" stroke-linejoin="round"/><path d="M30.4 36q1.6 1 3.2 0" stroke="${PNK}" stroke-width="1.2" stroke-linecap="round"/>`,
 o:el(32,35,1.5,1.8,'#7a2a3a'),
 flat:`<path d="M29.4 34.4h5.2" stroke="${K}" stroke-width="1.2" stroke-linecap="round"/>`,
 hiss:`<path d="M27.6 33.2q4.4 6.6 8.8 0z" fill="#7a2a3a" stroke="${K}" stroke-width="1" stroke-linejoin="round"/><path d="M28.8 33.6l.9 2 .9-1.9zM35.2 33.6l-.9 2-.9-1.9z" fill="#fff"/>`};
const EARS={
 up:`<path d="M15.6 23L17.6 5.6 29.4 15Z" fill="${FUR}" ${O}/><path d="M48.4 23L46.4 5.6 34.6 15Z" fill="${FUR}" ${O}/><path d="M19.2 18.4L20.2 10.2 26 15ZM44.8 18.4L43.8 10.2 38 15Z" fill="${PNK}"/><path d="M21 16.6l1.6-2.6M43 16.6l-1.6-2.6" stroke="${CRM}" stroke-width=".8" stroke-linecap="round"/>`,
 flat:`<path d="M15.4 24L5.6 15.6 22.6 15.2Z" fill="${FUR}" ${O}/><path d="M48.6 24L58.4 15.6 41.4 15.2Z" fill="${FUR}" ${O}/><path d="M16.4 20.2L10.6 16.8 20 16.6ZM47.6 20.2L53.4 16.8 44 16.6Z" fill="${PNK}"/>`};
const TAIL={
 side:'M43 53C55 54 59 44 55 35',up:'M42 50C54 47 57 33 50 22',crouch:'M42 50C47 36 53 32 56 17',hook:'M43 53C56 54 60 40 54 32C51 28 47 30 49 33'};
const tail=(t,w,k)=>`<g${cls(k||'a-gtail')}><path d="${TAIL[t]}" fill="none" stroke="${K}" stroke-width="${w+3}" stroke-linecap="round"${w>5?' stroke-dasharray="1.6 1.3"':''}/><path d="${TAIL[t]}" fill="none" stroke="${K}" stroke-width="${w+3}" stroke-linecap="round" opacity="${w>5?0:1}"/><path d="${TAIL[t]}" fill="none" stroke="${FUR}" stroke-width="${w}" stroke-linecap="round"/><path d="${TAIL[t]}" fill="none" stroke="${STR}" stroke-width="${w}" stroke-dasharray="1.6 4.5" opacity=".7"/></g>`;
const BODY={
 sit:(f)=>el(32,50,13,10,FUR,O)+`<path d="M20 53q2 6 8 6.6" stroke="${SHD}" stroke-width="3" fill="none" stroke-linecap="round"/>`+el(32,52.5,7.4,6.2,CRM)+el(25,59.4,4.6,2.8,CRM,O+cls(f[0]))+el(39,59.4,4.6,2.8,CRM,O+cls(f[1])),
 loaf:()=>el(32,53,19.5,9.6,FUR,O)+`<path d="M15 55q5 6 14 6.4" stroke="${SHD}" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M44 47.6l3-1.4M47.5 50.6l3-1" stroke="${STR}" stroke-width="2" stroke-linecap="round"/>`,
 crouch:()=>el(32,53.4,18,8,FUR,O)+`<path d="M16.5 55q4 5.6 12 6" stroke="${SHD}" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M45 49.4l3-1.2M48 52.4l3-.8" stroke="${STR}" stroke-width="2" stroke-linecap="round"/>`,
 none:()=>''};
const fringe=(cx,cy,rx,ry,n=20)=>{let d='';for(let i=0;i<n*2;i++){const a=i*Math.PI/n,r=i%2?-.5:5.4;d+=(i?'L':'M')+(cx+(rx+r)*Math.cos(a)).toFixed(1)+' '+(cy+(ry+r)*Math.sin(a)).toFixed(1)}return `<path d="${d}Z" fill="${FUR}" ${O}/>`};
const head=(p)=>{const e=p.ears||'up';return `<g${cls(p.head)}><g transform="translate(0 ${p.dy||0})">`
 +(p.puff?fringe(32,27,18,14.5):'')+EARS[e]
 +el(32,27,18,14.5,FUR,O)+el(26,20,8,4.5,HL,'opacity=".55"')+`<path d="M32 13.4v4.8M27 14.2l1.1 4.2M37 14.2l-1.1 4.2M14.6 27.4h4M14.9 30.4l3.6-.6M49.4 27.4h-4M49.1 30.4l-3.6-.6" stroke="${STR}" stroke-width="2" stroke-linecap="round"/>`
 +el(21,32.4,2.8,1.8,PNK,`opacity="${p.blush?.9:.45}"`)+el(43,32.4,2.8,1.8,PNK,`opacity="${p.blush?.9:.45}"`)
 +el(32,33.6,6.2,4.3,CRM)+EYES[p.eyes||'open']()+`<path d="M30.4 30.8h3.2l-1.6 1.9z" fill="${PNK}" stroke="${K}" stroke-width=".8" stroke-linejoin="round"/>`+MOUTH[p.mouth||'cat']
 +`<g${cls(p.wsk)}><path d="${p.wfwd?'M11 28.5l7.6 1.4M11.4 33.6l7-1.2M53 28.5l-7.6 1.4M52.6 33.6l-7-1.2':'M11 30.5h7M11.5 34.6l6.6-1.6M53 30.5h-7M52.5 34.6l-6.6-1.6'}" stroke="${K}" stroke-width=".9" stroke-linecap="round" opacity=".55"/></g>`
 +`<path d="M20.4 39.2q11.6 6 23.2 0" fill="none" stroke="${K}" stroke-width="4.6" stroke-linecap="round"/><path d="M20.4 39.2q11.6 6 23.2 0" fill="none" stroke="${COL}" stroke-width="2.6" stroke-linecap="round"/><circle cx="32" cy="43.6" r="2.4" fill="${BEL}" stroke="${K}" stroke-width="1.1"/><path d="M30.2 43.8h3.6" stroke="${K}" stroke-width=".7"/>`
 +(p.hat||'')+`</g></g>`};
const zz=[[47,15,8],[53,9,6.5],[58,3.6,5]].map(([x,y,s],i)=>`<text class="a-gz" style="animation-delay:${i*.8}s" x="${x}" y="${y}" font-family="Inter,Arial,sans-serif" font-weight="800" font-size="${s}" fill="#b9aefc">z</text>`).join('');
const limb=(x1,y1,x2,y2,w=4.6)=>`<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${K}" stroke-width="${w+3}" stroke-linecap="round"/><path d="M${x1} ${y1}L${x2} ${y2}" stroke="${FUR}" stroke-width="${w}" stroke-linecap="round"/>`;
/* mèo nhìn nghiêng đang chạy (giống icon người chạy) */
const sideRun=()=>{const legsA=limb(39,40,52,45)+el(53,45.4,2.8,2.2,CRM,O)+limb(36,42,45,51)+el(46,51.6,2.8,2.2,CRM,O)+limb(21,41,8,46)+el(7,46.4,2.8,2.2,CRM,O)+limb(24,43,15,53)+el(14.4,53.6,2.8,2.2,CRM,O);
 const legsB=limb(38,41,43,53)+el(43.6,53.8,2.8,2.2,CRM,O)+limb(35,42,32,53)+el(31.6,53.8,2.8,2.2,CRM,O)+limb(22,41,26,53)+el(26.4,53.8,2.8,2.2,CRM,O)+limb(19,40,13,52)+el(12.6,52.6,2.8,2.2,CRM,O);
 return `<g class="a-gtail"><path d="M17 35C9 33 6 25 9 17" fill="none" stroke="${K}" stroke-width="7" stroke-linecap="round"/><path d="M17 35C9 33 6 25 9 17" fill="none" stroke="${FUR}" stroke-width="4" stroke-linecap="round"/><path d="M17 35C9 33 6 25 9 17" fill="none" stroke="${STR}" stroke-width="4" stroke-dasharray="1.6 4.5" opacity=".7"/></g>`
 +`<g class="a-gla">${legsA}</g><g class="a-glb" opacity="0">${legsB}</g>`
 +`<ellipse cx="29" cy="37" rx="14.5" ry="8.4" transform="rotate(-8 29 37)" fill="${FUR}" ${O}/><path d="M19 41q9 5 20 1" stroke="${CRM}" stroke-width="3.4" fill="none" stroke-linecap="round"/><path d="M24 29.6l1.4 3.6M29 28.8l1 3.6M34 28.4l.6 3.4" stroke="${STR}" stroke-width="2" stroke-linecap="round"/>`
 +`<path d="M38.4 18L39.4 5.6 46.6 14ZM45.6 15L50.6 4.6 53.6 16.4Z" fill="${FUR}" ${O}/><path d="M40.4 14.6L41 9 44.4 13ZM48.2 14.2L50.4 8.6 51.8 14.2Z" fill="${PNK}"/>`
 +`<circle cx="47" cy="25" r="11.2" fill="${FUR}" ${O}/><path d="M42 15.4l1 3.4M46.6 14.2v3.6" stroke="${STR}" stroke-width="2" stroke-linecap="round"/>`
 +el(55.2,29,4.8,3.6,CRM)+`<path d="M58.4 26.6l1.8.4-.8 1.6z" fill="${PNK}" stroke="${K}" stroke-width=".7"/><path d="M59 29.6q-1.6 2.2-3.6 1.2" fill="none" stroke="${K}" stroke-width="1" stroke-linecap="round"/>`
 +el(49.6,23.2,2.4,2.9,K)+`<circle cx="50.4" cy="22.1" r=".9" fill="#fff"/>`+el(46,29.4,2.4,1.5,PNK,'opacity=".55"')
 +`<path d="M57 30.4l6.6-1.2M57 32l6 1.4" stroke="${K}" stroke-width=".9" stroke-linecap="round" opacity=".55"/><path d="M38.4 31.6q3.6 4.4 9.4 3.4" fill="none" stroke="${K}" stroke-width="4.4" stroke-linecap="round"/><path d="M38.4 31.6q3.6 4.4 9.4 3.4" fill="none" stroke="${COL}" stroke-width="2.4" stroke-linecap="round"/><circle cx="43" cy="35.4" r="2" fill="${BEL}" stroke="${K}" stroke-width="1"/>`};
const cloud=(x,y)=>`<g class="a-gq"><circle cx="${x-14}" cy="${y+14}" r="1.3" fill="#e4e2ea" stroke="${K}" stroke-width=".8"/><circle cx="${x-10.5}" cy="${y+10.6}" r="1.9" fill="#e4e2ea" stroke="${K}" stroke-width=".8"/><path d="M${x-7} ${y+6}a3.6 3.6 0 0 1 1.4-6.8a5 5 0 0 1 9-1.6a4.4 4.4 0 0 1 7.6 2.4a3.6 3.6 0 0 1-.6 7.2a4 4 0 0 1-6.8 1.4a4.6 4.6 0 0 1-7.6-.4a3.6 3.6 0 0 1-3-2.2z" fill="#fff" ${O}/>${[0,1,2].map(i=>`<circle class="a-gdot" style="animation-delay:${i*.2}s" cx="${x-4+i*4}" cy="${y+3}" r="1.2" fill="${K}"/>`).join('')}</g>`;
const PROPS={
 /* Nghĩ: chống cằm, mắt nhìn lên, bong bóng suy nghĩ "..." */
 nghi:{eyes:'upr',mouth:'cat',head:'a-gthink',paws:paw(38,47)+limb(23,47,29,39.4)+el(29.6,38.8,3.4,2.8,FUR,O),over:cloud(50,6)},
 /* Ngủ: cuộn tròn, thở đều (dùng khi Agent rảnh) */
 ngu:{body:'loaf',dy:4,eyes:'closed',wrap:'a-gtip',grp:'a-gbreath',over:zz},
 /* Đọc: đeo kính tròn, ôm cuốn sách mở, mắt dò dòng, lật trang */
 doc:{eyes:'down',hat:`<g fill="none" stroke="${K}" stroke-width="1.4"><circle cx="25" cy="27" r="5"/><circle cx="39" cy="27" r="5"/><path d="M30 26.4q2-1.4 4 0M20 25.6l-4.6-1.4M44 25.6l4.6-1.4"/></g><circle cx="25" cy="27" r="5" fill="#cfe9ff" opacity=".18"/><circle cx="39" cy="27" r="5" fill="#cfe9ff" opacity=".18"/>`,
  front:`<path d="M15.5 46Q24 43.6 32 48Q40 43.6 48.5 46V59.4Q40 57 32 60.4Q24 57 15.5 59.4Z" fill="${COL}" ${O}/><path d="M17 45Q24 43 31.5 46.5V58Q24 55.2 17 57Z" fill="#fff7ea" ${O}/><path d="M47 45Q40 43 32.5 46.5V58Q40 55.2 47 57Z" fill="#fff7ea" ${O}/><path d="M20 49q5-1 9 1M20 52q5-1 9 1M35 50q4-2 9-1M35 53q4-2 9-1" stroke="#b9b0c8" stroke-width="1" fill="none"/><path class="a-gpage" d="M47 45Q40 43 32.5 46.5V58Q40 55.2 47 57Z" fill="#f1e6d6" ${O}/>`+paw(16.5,51)+paw(47.5,51)},
 /* Tìm: cầm kính lúp to soi, mắt phóng to trong kính */
 tim:{eyes:'open',paws:paw(26,47),front:`<g class="a-gorb"><path d="M45.5 32.4L53 42" stroke="${K}" stroke-width="5.6" stroke-linecap="round"/><path d="M45.5 32.4L53 42" stroke="#8a5a2b" stroke-width="3.2" stroke-linecap="round"/><circle cx="39.6" cy="26.4" r="8.2" fill="#eaf5ff" fill-opacity=".9" stroke="${K}" stroke-width="3.2"/><circle cx="39.6" cy="26.4" r="8.2" fill="none" stroke="#c9ced9" stroke-width="1.5"/>${pupil(39.8,26.8,4.2,4.8)}<path d="M34.4 22.6q2-2.6 5.4-2.2" fill="none" stroke="#fff" stroke-width="1.4" stroke-linecap="round"/>${paw(53.4,43)}</g>`},
 /* Sửa: ngồi sau laptop gõ code, đầu gật gù, ký hiệu code bay lên */
 sua:{eyes:'focus',head:'a-gnod',paws:'',front:`<path d="M13 41.6h38q1.6 0 1.6 1.6v16.4H11.4V43.2q0-1.6 1.6-1.6z" fill="#b9c0cf" ${O}/><path d="M14.6 43.4h34.8" stroke="#dde2ea" stroke-width="1.2" stroke-linecap="round"/>${el(32,50.4,2.4,2,'#8d96a8')}${[-1,0,1].map(i=>el(32+i*2.4,46.6-(i?0:.6),.9,1.1,'#8d96a8')).join('')}<path d="M6.6 59.6h50.8l-2.4 3.6H9z" fill="#9aa3b5" ${O}/>`+paw(20,41.6,'a-gknd')+paw(44,41.6,'a-gknd','-.3s'),
  over:`<text class="a-gcode" x="46" y="13" font-family="JetBrains Mono,monospace" font-weight="800" font-size="8" fill="#8fe3b0">&lt;/&gt;</text><text class="a-gcode" style="animation-delay:1s" x="2" y="17" font-family="JetBrains Mono,monospace" font-weight="800" font-size="7.5" fill="#b9aefc">{ }</text>`},
 /* Build: đội mũ bảo hộ, mặc yếm thợ, vung búa, xách hộp đồ nghề */
 build:{eyes:'open',mouth:'open',tail:'side',
  hat:`<path d="M19 9.4L21.2 1.6 26.4 7.4ZM45 9.4L42.8 1.6 37.6 7.4Z" fill="${FUR}" ${O}/><path d="M15.4 20.4Q15.4 3.4 32 3.4Q48.6 3.4 48.6 20.4Z" fill="#ffc93c" ${O}/><path d="M32 3.6v16.6" stroke="#e0a800" stroke-width="2.4"/><path d="M21 9q3-4 8-4.6" stroke="#fff3c4" stroke-width="1.6" fill="none" stroke-linecap="round"/><path d="M11.8 19.4h40.4q2.2 0 2.2 1.7t-2.2 1.7H11.8q-2.2 0-2.2-1.7t2.2-1.7z" fill="#e5484d" ${O}/>`,
  front:`<path d="M24.6 44.4h14.8v10.6q0 2-2 2H26.6q-2 0-2-2z" fill="#c9a26b" ${O}/><path d="M24.8 45l-3.6-5M39.2 45l3.6-5" stroke="#a87f4a" stroke-width="2.4" stroke-linecap="round"/><rect x="29" y="47.4" width="6" height="4.4" rx="1" fill="#b48a55" stroke="${K}" stroke-width="1"/><circle cx="25.6" cy="45.6" r="1" fill="${BEL}"/><circle cx="38.4" cy="45.6" r="1" fill="${BEL}"/>`
   +`<path d="M47.4 49.6q0-4.4 4.6-4.4t4.6 4.4" fill="none" stroke="${K}" stroke-width="2.2"/><rect x="43.6" y="49.4" width="17" height="11" rx="1.6" fill="#f5a524" ${O}/><path d="M43.6 53.4h17" stroke="#c97f0a" stroke-width="1.4"/><rect x="50.4" y="52" width="3.4" height="2.8" rx=".6" fill="#ffd98a" stroke="${K}" stroke-width=".8"/>`+limb(40,46,51,46)+paw(52,46.6)
   +`<g class="a-gham">${limb(24,46,13,37)}<path d="M12 39L15.6 26" stroke="${K}" stroke-width="4.8" stroke-linecap="round"/><path d="M12 39L15.6 26" stroke="#c0392b" stroke-width="2.6" stroke-linecap="round"/><path d="M9.6 21.6l11 3.2-1.4 4.6-11-3.2z" fill="#b9c0cf" ${O}/>${paw(12.6,37.6)}</g>`,
  over:star(4,8,2.6,BEL,'a-gtwk')+star(60,30,2.4,BEL,'a-gtwk','.5s')+star(26,2.4,1.8,BEL,'a-gtwk','.9s')},
 /* Test: đeo kính bảo hộ, giơ bình thí nghiệm sủi bọt */
 test:{eyes:'upr',mouth:'o',paws:paw(26,47)+limb(40,46,48,42),
  hat:`<path d="M14.4 17.6q17.6-5 35.2 0" stroke="#2fb99a" stroke-width="2.6" fill="none"/><rect x="20.4" y="12.6" width="9.6" height="7" rx="3.4" fill="#bff3e4" fill-opacity=".85" ${O}/><rect x="34" y="12.6" width="9.6" height="7" rx="3.4" fill="#bff3e4" fill-opacity=".85" ${O}/><path d="M30 15.6h4" stroke="${K}" stroke-width="1.4"/>`,
  front:`<path d="M46.8 21.4h6.4M47.4 22v7l-6 11.4q-1 2.6 1.8 2.6h13.6q2.8 0 1.8-2.6l-6-11.4v-7" fill="#e9f6ff" fill-opacity=".55" ${O}/><path d="M44.2 35.6h12.4l2.8 5q.8 1.6-1.2 1.6H42.6q-2 0-1.2-1.6z" fill="#4cc26b"/><circle class="a-gbub" cx="48" cy="38" r="1.3" fill="#d6ffe1"/><circle class="a-gbub" style="animation-delay:.45s" cx="52.4" cy="37" r="1.1" fill="#d6ffe1"/><circle class="a-gbub" style="animation-delay:.9s" cx="50.2" cy="20" r="1.4" fill="#d6ffe1"/><circle class="a-gbub" style="animation-delay:.2s" cx="52.4" cy="17" r="1" fill="#d6ffe1"/>`+paw(48.6,42.6)},
 /* Push: giơ tay phóng tên lửa lên */
 push:{eyes:'upr',mouth:'open',paws:paw(26,47)+arm(42,45,52,31)+el(52,31,3.6,3.2,FUR,O),
  over:`<g class="a-glift"><g class="a-gflm" style="transform-box:fill-box;transform-origin:50% 0"><path d="M51.4 19.4Q54 28.4 56.6 19.4Z" fill="#ff9f43"/><path d="M52.7 19.4Q54 24.6 55.3 19.4Z" fill="#fff1a8"/></g><path d="M51 15l-3.2 5.2h3.4zM57 15l3.2 5.2h-3.4z" fill="#f2555a" ${O}/><path d="M54 2.6C58 6.6 59 12.6 57.2 19.4H50.8C49 12.6 50 6.6 54 2.6Z" fill="#f1eff7" ${O}/><circle cx="54" cy="11" r="2" fill="#8fb8ff" stroke="${K}" stroke-width="1"/></g>`},
 /* Chạy: nhìn nghiêng, chạy hết tốc lực, vệt tốc độ màu cam phía sau */
 chay:{side:sideRun,grp:'a-grun2',over:[[2,24,14],[0,32,12],[3,40,10]].map(([x,y,w],i)=>`<path class="a-gspd" style="animation-delay:${i*.15}s" d="M${x} ${y+3}q${w*.5}-4 ${w}-4" fill="none" stroke="#f0883e" stroke-width="2.4" stroke-linecap="round"/>`).join('')},
 /* Xong: giơ cúp vàng, mắt cười, pháo giấy */
 xong:{eyes:'happy',mouth:'open',blush:1,grp:'a-gjump',paws:paw(26,47)+`<g class="a-gwave">${arm(42,45,51,30)}${el(51,30,3.6,3.2,FUR,O)}<path d="M46 12.6h11v4.4q0 5.2-5.5 5.2t-5.5-5.2z" fill="#ffd166" ${O}/><path d="M46 14.4q-3.4 0-3.4 2.4t3.8 2.6M57 14.4q3.4 0 3.4 2.4t-3.8 2.6" fill="none" stroke="${K}" stroke-width="1.4"/><path d="M50.4 22.2h2.2v3.4h-2.2zM48 25.6h7v2.6h-7z" fill="#e5a800" ${O}/><path d="M48.6 14.2q.6 3.4 2.6 4.6" stroke="#fff6c8" stroke-width="1.2" fill="none" stroke-linecap="round"/></g>`,
  over:[[8,6,'#f2555a',0],[18,2,'#4cc26b',.3],[60,40,'#3fa9d6',.6],[6,30,'#8b7cf6',.9],[40,3,'#ffd166',.45]].map(([x,y,c,d])=>`<rect class="a-gconf" style="animation-delay:${d}s" x="${x}" y="${y}" width="2.6" height="1.6" rx=".4" fill="${c}"/>`).join('')+star(4,46,2.6,BEL,'a-gtwk','.4s')},
 /* Chờ: ôm đồng hồ cát, cát chảy, nghiêng đầu nhìn bạn */
 cho:{eyes:'open',head:'a-gtilt',paws:'',front:`<g><path d="M24.6 41.4h14.8M24.6 61h14.8" stroke="#8a5a2b" stroke-width="2.8" stroke-linecap="round"/><path d="M26.4 42.6h11.2q0 6.4-4.6 8.6q4.6 2.2 4.6 8.6H26.4q0-6.4 4.6-8.6q-4.6-2.2-4.6-8.6z" fill="#e9f6ff" fill-opacity=".6" ${O}/><path class="a-gsand1" d="M28 44.4h8q-.6 4-4 5.8q-3.4-1.8-4-5.8z" fill="#f4c46b"/><path class="a-gsand2" d="M27.8 59.2q.8-4 4.2-5.2q3.4 1.2 4.2 5.2z" fill="#f4c46b"/><path class="a-gstream" d="M32 50.8v7.6" stroke="#f4c46b" stroke-width=".9"/></g>`+paw(24.2,50)+paw(39.8,50)},
 /* Lỗi: chóng mặt, mắt X, băng cá nhân, sao quay quanh đầu */
 loi:{eyes:'x',mouth:'flat',grp:'a-gshake',hat:`<g transform="rotate(-24 40 16)"><rect x="34.4" y="13.6" width="11.4" height="4.6" rx="2.3" fill="#f3d2b0" ${O}/><path d="M38.4 14.6v2.6M41.8 14.6v2.6" stroke="#d8a77a" stroke-width=".9"/></g>`,
  over:`<g class="a-gdizzy">${star(14,6,2.6,BEL,'')}${star(50,4,2.2,BEL,'')}${star(32,1.6,2,'#ff9fb6','')}</g><path class="a-gdrip" d="M51 12.5q-3.4 4.6 0 6.6q3.4-2 0-6.6z" fill="#8fb8ff" stroke="${K}" stroke-width="1"/>`}
};
const LABEL={nghi:'Nghĩ',doc:'Đọc',tim:'Tìm',sua:'Sửa',build:'Build',test:'Test',push:'Push',chay:'Chạy',xong:'Xong',cho:'Chờ',loi:'Lỗi',ngu:'Ngủ'};
const DESC={nghi:'Chống cằm, mắt nhìn lên, bong bóng suy nghĩ "..."',doc:'Đeo kính tròn, ôm sách mở, mắt dò dòng, lật trang',tim:'Cầm kính lúp to soi, mắt phóng to trong kính',sua:'Ngồi sau laptop gõ code, đầu gật gù, ký hiệu code bay',build:'Đội mũ bảo hộ, mặc yếm thợ, vung búa, xách hộp đồ nghề',test:'Đeo kính bảo hộ, giơ bình thí nghiệm sủi bọt',push:'Giơ tay phóng tên lửa lên',chay:'Nhìn nghiêng, chạy hết tốc lực, vệt tốc độ phía sau',xong:'Giơ cúp vàng, mắt cười, pháo giấy',cho:'Ôm đồng hồ cát, cát chảy, nghiêng đầu chờ',loi:'Chóng mặt, mắt X, băng cá nhân, sao quay quanh đầu',ngu:'Cuộn tròn ngủ khi Agent rảnh, chữ z bay'};
const CSS=`.gubi{overflow:visible}.gubi *{transform-box:view-box}
.a-gtail{transform-origin:44px 52px;animation:gb-tail 1.6s ease-in-out infinite}@keyframes gb-tail{50%{transform:rotate(12deg)}}
.a-gtip{transform-origin:22px 60px;animation:gb-tip 3s ease-in-out infinite}@keyframes gb-tip{50%{transform:rotate(-6deg)}}
.a-gtail2{transform-origin:42px 50px;animation:gb-tail2 1s ease-in-out infinite}@keyframes gb-tail2{50%{transform:rotate(-8deg)}}
.a-gblink{transform-origin:32px 26px;animation:gb-blink 3.8s infinite}@keyframes gb-blink{0%,91%,97%,100%{transform:scaleY(1)}94%{transform:scaleY(.08)}}
.a-gbreath{transform-origin:32px 63px;animation:gb-breath 3.2s ease-in-out infinite}@keyframes gb-breath{50%{transform:scale(1.02,1.045)}}
.a-gz{animation:gb-z 2.4s ease-in infinite}@keyframes gb-z{0%{opacity:0;transform:translate(-2px,4px)}30%{opacity:1}100%{opacity:0;transform:translate(3px,-4px)}}
.a-gread{animation:gb-read 2.2s ease-in-out infinite}@keyframes gb-read{0%,100%{transform:translateX(-1.4px)}50%{transform:translateX(1.4px)}}
.a-gpage{transform-origin:32px 56px;animation:gb-page 2.6s ease-in-out infinite}@keyframes gb-page{0%,35%{transform:scaleX(1);opacity:1}68%,88%{transform:scaleX(-1);opacity:1}100%{transform:scaleX(-1);opacity:0}}
.a-gpaw{animation:gb-paw 2.6s ease-in-out infinite}@keyframes gb-paw{0%,25%,70%,100%{transform:translate(0,0)}40%{transform:translate(-2px,-3px)}55%{transform:translate(-9px,-1px)}}
.a-gwig{transform-origin:32px 44px;animation:gb-wig .5s ease-in-out infinite}@keyframes gb-wig{0%,100%{transform:translateX(-1.6px) rotate(-3deg)}50%{transform:translateX(1.6px) rotate(3deg)}}
.a-gmouse{animation:gb-mouse 2s ease-in-out infinite}@keyframes gb-mouse{0%,60%,100%{transform:translateX(0)}70%{transform:translateX(2px)}80%{transform:translateX(-1px)}}
.a-gknd{animation:gb-knd .6s ease-in-out infinite}@keyframes gb-knd{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px) scale(1.02)}}
.a-gkey{animation:gb-key .6s steps(1) infinite}@keyframes gb-key{50%{fill:#b9aefc}}
.a-gpurr{animation:gb-purr 1.2s ease-in-out infinite}@keyframes gb-purr{0%,100%{opacity:.25;transform:translateY(0)}50%{opacity:1;transform:translateY(-1px)}}
.a-gcode{animation:gb-code 2s ease-out infinite}@keyframes gb-code{0%{opacity:0;transform:translateY(4px)}25%{opacity:1}100%{opacity:0;transform:translateY(-6px)}}
.a-gpop{animation:gb-pop 1.6s ease-in-out infinite}@keyframes gb-pop{0%,100%{transform:translateY(0)}45%,55%{transform:translateY(-2.6px)}}
.a-gflapl{transform-origin:12px 49px;animation:gb-flap 1.6s ease-in-out infinite}.a-gflapr{transform-origin:52px 49px;animation:gb-flap2 1.6s ease-in-out infinite}
@keyframes gb-flap{50%{transform:rotate(-14deg)}}@keyframes gb-flap2{50%{transform:rotate(14deg)}}
.a-gpoke{transform-origin:37px 47px;animation:gb-poke 1.1s ease-in-out infinite}@keyframes gb-poke{0%,100%{transform:rotate(-14deg)}40%,55%{transform:rotate(0)}}
.a-grip{animation:gb-rip 1.1s ease-out infinite}@keyframes gb-rip{0%,40%{transform:scaleX(1)}55%{transform:scaleX(.6) translateY(-.6px)}75%{transform:scaleX(1.1)}}
.a-gdrop{animation:gb-drop 1.1s ease-out infinite}@keyframes gb-drop{0%,45%{opacity:0;transform:translateY(3px)}60%{opacity:1;transform:translateY(-3px)}100%{opacity:0;transform:translateY(1px)}}
.a-gmug{transform-origin:57.4px 51.4px;animation:gb-mug 2.6s ease-in infinite}@keyframes gb-mug{0%,10%{transform:translate(0,0);opacity:1}38%{transform:translate(3px,0);opacity:1}52%{transform:translate(3px,0) rotate(50deg);opacity:1}75%{transform:translate(6px,16px) rotate(140deg);opacity:0}76%,90%{transform:translate(0,0);opacity:0}100%{transform:translate(0,0);opacity:1}}
.a-gshove{animation:gb-shove 2.6s ease-in-out infinite}@keyframes gb-shove{0%,10%{transform:translateX(0)}38%,52%{transform:translateX(3px)}70%,100%{transform:translateX(0)}}
.a-grun{animation:gb-run .36s ease-in-out infinite}@keyframes gb-run{0%,100%{transform:translateY(0) rotate(2deg)}50%{transform:translateY(-3px) rotate(4deg)}}
.a-gf1,.a-gf2{animation:gb-f .36s ease-in-out infinite}.a-gf2{animation-delay:-.18s}@keyframes gb-f{0%,100%{transform:translate(0,0)}50%{transform:translate(1.5px,-3px)}}
.a-gspd{animation:gb-spd .5s linear infinite}@keyframes gb-spd{0%{opacity:0;transform:translateX(6px)}30%{opacity:1}100%{opacity:0;transform:translateX(-6px)}}
.a-gjump{transform-origin:32px 62px;animation:gb-jump 1s ease-in-out infinite}@keyframes gb-jump{0%,100%{transform:translateY(0) scale(1.04,.96)}40%,60%{transform:translateY(-4px) scale(.98,1.02)}}
.a-gfish{transform-origin:34px 50px;animation:gb-fish .5s ease-in-out infinite alternate}@keyframes gb-fish{to{transform:rotate(4deg)}}
.a-ghrt{animation:gb-hrt 2s ease-out infinite}@keyframes gb-hrt{0%{opacity:0;transform:translateY(4px) scale(.6)}30%{opacity:1;transform:translateY(0) scale(1)}100%{opacity:0;transform:translateY(-6px) scale(.9)}}
.a-gtwk{animation:gb-twk 1.4s ease-in-out infinite}@keyframes gb-twk{0%,100%{transform:scale(.35);opacity:.3}50%{transform:scale(1.1);opacity:1}}
.a-gtilt{transform-origin:32px 42px;animation:gb-tilt 2.4s ease-in-out infinite}@keyframes gb-tilt{0%,100%{transform:rotate(-7deg)}50%{transform:rotate(7deg)}}
.a-gtapv{animation:gb-tapv .9s ease-in-out infinite}@keyframes gb-tapv{0%,100%{transform:scale(1)}30%{transform:scale(1.22) translate(.6px,-.6px)}45%{transform:scale(1)}}
.a-gq{animation:gb-q 1.2s ease-in-out infinite}@keyframes gb-q{50%{transform:translateY(-2px)}}
.a-gshake{animation:gb-shake .45s ease-in-out infinite}@keyframes gb-shake{0%,100%{transform:translateX(0)}20%{transform:translateX(-1.6px)}40%{transform:translateX(1.6px)}60%{transform:translateX(-1px)}80%{transform:translateX(1px)}}
.a-gdrip{animation:gb-drip 1.6s ease-in infinite}@keyframes gb-drip{0%{opacity:0;transform:translateY(0)}20%{opacity:1}100%{opacity:0;transform:translateY(7px)}}
.a-gthink{transform-origin:32px 42px;animation:gb-think 3s ease-in-out infinite}@keyframes gb-think{0%,100%{transform:rotate(-3deg)}50%{transform:rotate(3deg)}}
.a-gdot{animation:gb-dot 1.2s ease-in-out infinite}@keyframes gb-dot{0%,60%,100%{transform:translateY(0)}30%{transform:translateY(-1.6px)}}
.a-gnod{transform-origin:32px 42px;animation:gb-nod .6s ease-in-out infinite}@keyframes gb-nod{50%{transform:translateY(1px) rotate(1deg)}}
.a-gla{animation:gb-la .36s steps(1) infinite}.a-glb{animation:gb-lb .36s steps(1) infinite}@keyframes gb-la{50%{opacity:0}}@keyframes gb-lb{0%{opacity:0}50%{opacity:1}}
.a-grun2{animation:gb-run2 .36s ease-in-out infinite}@keyframes gb-run2{0%,100%{transform:translateY(0)}25%{transform:translateY(-2.4px)}}
.a-gconf{animation:gb-conf 1.6s linear infinite}@keyframes gb-conf{0%{transform:translateY(-4px) rotate(0);opacity:0}15%{opacity:1}100%{transform:translateY(12px) rotate(260deg);opacity:0}}
.a-gsand1{transform-origin:32px 50px;animation:gb-s1 3s linear infinite}@keyframes gb-s1{0%{transform:scaleY(1)}100%{transform:scaleY(.15)}}
.a-gsand2{transform-origin:32px 59.2px;animation:gb-s2 3s linear infinite}@keyframes gb-s2{0%{transform:scaleY(.2)}100%{transform:scaleY(1)}}
.a-gstream{animation:gb-stream .3s linear infinite}@keyframes gb-stream{50%{opacity:.4}}
.a-gdizzy{transform-origin:32px 8px;animation:gb-dizzy 1.6s linear infinite}@keyframes gb-dizzy{to{transform:rotate(360deg)}}
.a-gorb{animation:gb-orb 2.4s ease-in-out infinite}@keyframes gb-orb{0%,100%{transform:translate(0,0)}25%{transform:translate(-3px,1px)}50%{transform:translate(-1px,3px)}75%{transform:translate(2px,1px)}}
.a-gflm{animation:gb-flm .14s ease-in-out infinite alternate}@keyframes gb-flm{to{transform:scaleY(.6)}}
.a-gwave{transform-origin:42px 45px;animation:gb-wave .45s ease-in-out infinite alternate}@keyframes gb-wave{from{transform:rotate(-14deg)}to{transform:rotate(18deg)}}
.a-gham{transform-origin:38px 47.2px;animation:gb-ham .8s ease-in infinite}@keyframes gb-ham{0%,8%{transform:rotate(0)}55%{transform:rotate(-58deg)}92%{transform:rotate(3deg)}100%{transform:rotate(0)}}
.a-glift{animation:gb-lift 1.4s ease-in-out infinite}@keyframes gb-lift{50%{transform:translateY(-3.5px)}}
.a-gbub{animation:gb-bub 1.3s ease-in infinite}@keyframes gb-bub{0%{opacity:0;transform:translateY(0)}20%{opacity:1}100%{opacity:0;transform:translateY(-8px)}}
.a-gham{transform-origin:24px 46px;animation:gb-ham .8s ease-in infinite}@keyframes gb-ham{0%,100%{transform:rotate(0)}50%{transform:rotate(-28deg)}80%{transform:rotate(8deg)}}
.gubi.still [class^=a-]{animation:none!important}
@media(prefers-reduced-motion:reduce){.gubi [class^=a-]{animation:none!important}}`;
function svg(act,o={}){
 const p=PROPS[act]||PROPS.nghi,s=o.size?` width="${o.size}" height="${o.size}"`:'';
 const b=p.body||'sit',t=p.tail||(b==='loaf'?'':'side');
 let back='';
 if(t&&t!=='none')back=b==='crouch'?'':tail(t,p.tw||4);
 let bodyS=(p.puff?fringe(32,50,13,10):'')+BODY[b](p.feet||['','']);
 if(b==='crouch')bodyS=`<g${cls(p.rear)}>${tail('crouch',4,'a-gtail2')}${bodyS}</g>`;
 const wrap=p.wrap?`<g${cls(p.wrap)}><path d="M48 56C46 63.4 22 64 15 59.6" fill="none" stroke="${K}" stroke-width="7.4" stroke-linecap="round"/><path d="M48 56C46 63.4 22 64 15 59.6" fill="none" stroke="${FUR}" stroke-width="4.4" stroke-linecap="round"/><path d="M48 56C46 63.4 22 64 15 59.6" fill="none" stroke="${STR}" stroke-width="4.4" stroke-dasharray="1.6 4.5" opacity=".7"/></g>`:'';
 const paws=p.paws!==undefined?p.paws:(p.front||b!=='sit'?'':paw(26,47)+paw(38,47));
 if(p.side){const st=o.standalone?`<style>${CSS}</style>`:'';return `<svg class="gubi g-${act}${o.anim===false?' still':''}" viewBox="0 0 64 64"${s} xmlns="http://www.w3.org/2000/svg" role="img" aria-label="GUBI ${LABEL[act]||act}">${st}${p.over||''}<g${cls(p.grp)}>${p.side()}</g></svg>`}
 const st=o.standalone?`<style>${CSS}</style>`:'';
 return `<svg class="gubi g-${act}${o.anim===false?' still':''}" viewBox="0 0 64 64"${s} xmlns="http://www.w3.org/2000/svg" role="img" aria-label="GUBI ${LABEL[act]||act}">${st}<g${cls(p.grp)}>${back}${bodyS}${wrap}${head(p)}${paws}${p.front||''}</g>${p.over||''}</svg>`;
}
/* icon key của bước → hành động GUBI */
const map={read:'doc',find:'tim',cmp:'tim',cloud:'tim',edit:'sua',bug:'sua',build:'build',test:'test',push:'push',commit:'push',git:'chay'};
const API={svg,map,LABEL,DESC,css:CSS,list:Object.keys(LABEL),forStep:k=>svg(map[k]||'chay')};
export const GUBI = API;
// Chèn CSS chuyển động một lần
if (typeof document !== 'undefined') {
  let t = document.getElementById('gubi-css');
  if (!t) { t = document.createElement('style'); t.id = 'gubi-css'; (document.head || document.documentElement).appendChild(t); }
  t.textContent = CSS;
}
