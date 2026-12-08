<script>
{
const M=window.__MODELS;let pop=null;
const close=()=>{if(pop){pop.remove();pop=null}};
const open=(btn,cur,auto,cb,title)=>{close();pop=document.createElement('div');pop.className='md-pop';
 pop.innerHTML=`<h5>${title}</h5>`+Object.entries(M).filter(([k])=>auto||k!=='auto').map(([k,v])=>`<button class="md-op${cur===k?' on':''}" data-m="${k}"><i></i><div><b>${v.n}</b><small>${v.d}</small></div><em>${v.c||''}</em></button>`).join('')+`<div class="nt">${auto?'Áp dụng khi Agent bắt đầu task.':'Đổi giữa chừng: áp dụng từ lượt tiếp theo, không mất tiến độ.'}</div>`;
 document.body.appendChild(pop);const r=btn.getBoundingClientRect();let x=Math.min(r.left,innerWidth-310),y=r.bottom+6;if(y+330>innerHeight)y=Math.max(8,r.top-330);pop.style.left=x+'px';pop.style.top=y+'px';
 pop.onclick=e=>{const o=e.target.closest('[data-m]');if(o){cb(o.dataset.m);close()}}};
document.addEventListener('click',e=>{const a=e.target.closest('[data-md]'),t=e.target.closest('[data-mdt]');
 if(a){e.stopPropagation();const ag=(window.__AG?__AG():[]).find(x=>x.task===a.dataset.md);if(!ag)return;
  open(a,ag.m||'sonnet',false,m=>{if(m===ag.m)return;ag.m=m;ag.L.push(`<span class="y">Đổi model → ${M[m].n}</span> <span style="color:var(--dim)">(từ lượt tiếp theo)</span>`);window.__paRender&&__paRender()},'Model cho '+ag.task);return}
 if(t){e.stopPropagation();const id=t.dataset.mdt;open(t,window.__tsGetModel(id),true,m=>window.__tsSetModel(id,m),id==='*'?'Model mặc định cho task được giao':'Model cho '+id);return}
 if(pop&&!e.target.closest('.md-pop'))close()},true);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&pop){e.stopImmediatePropagation();close()}},true);
}
</script>
