<script>
/* Model dùng chung cho Agent */
window.__MODELS={auto:{n:'Tự chọn theo độ khó',s:'Tự chọn',d:'Task nhỏ dùng Haiku, vừa dùng Sonnet, lớn hoặc khó dùng Opus.'},
 opus:{n:'Opus 5.5',s:'Opus 5.5',d:'Mạnh nhất. Hợp task khó, sửa nhiều file, kiến trúc. Chậm hơn và tốn token hơn.',c:'$$$'},
 sonnet:{n:'Sonnet 5.5',s:'Sonnet 5.5',d:'Cân bằng giữa chất lượng và tốc độ. Hợp phần lớn task code hằng ngày.',c:'$$'},
 fable:{n:'Fable 5.2',s:'Fable 5.2',d:'Model khác trong dòng Claude 5. Chọn khi bạn muốn thử so với các model trên.'},
 haiku:{n:'Haiku 5.5',s:'Haiku 5.5',d:'Nhanh và rẻ nhất. Hợp task nhỏ: sửa text, thêm test đơn giản, docs.',c:'$'}};
window.__mdAuto=sz=>sz==='S'?'haiku':sz==='L'?'opus':'sonnet';
window.__mdChip=(m,attr)=>{const M=__MODELS[m]||__MODELS.sonnet;return `<button class="md-chip md-${m}" ${attr} title="Đổi model">${M.s} <span>▾</span></button>`};
</script>
