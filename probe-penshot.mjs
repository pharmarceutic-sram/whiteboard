// 视觉验证: 三种力度强度的笔迹对比 + 笔触面板
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'dist', '白板.html');
const out = path.join(root, 'dist', '_penshot.html');

let html = fs.readFileSync(src, 'utf8');

const probe = `
<script>
(function(){
  function attr(k,v){ document.documentElement.setAttribute(k, String(v)); }
  var tries=0;
  function wait(){
    tries++;
    if (window.__wbReady && window.WB_CORE) return go();
    if (tries>150) return;
    setTimeout(wait, 40);
  }
  function mkStroke(cx, cy, ps, color, label){
    var pts=[];
    for (var i=0;i<=90;i++){
      var t=i/90;
      pts.push(cx + t*430, cy + Math.sin(t*Math.PI*2.4)*46, 0.06 + t*0.94);
    }
    return { t:'s', id:'s'+ps+label, tool:'pen', c:color, w:3.2, ps:ps, pts:pts };
  }
  function go(){
    setTimeout(function(){
      try {
        var C = WB_CORE, pg = C.doc.pages[0];
        pg.bg = 'grid';
        pg.items.length = 0;
        // 三条同压力、不同强度的笔迹
        pg.items.push(mkStroke(-520, -190, 0.0, '#94a3b8', 'a'));
        pg.items.push(mkStroke(-520,  -60, 0.5, '#2b2f36', 'b'));
        pg.items.push(mkStroke(-520,   70, 1.0, '#4f6ef7', 'c'));
        // 标签
        ['压感强度 很柔和 (均匀)','压感强度 中 (默认)','压感强度 强烈 (轻重分明)'].forEach(function(t, i){
          pg.items.push({ t:'tx', id:'lab'+i, x:-520, y:-240 + i*130, w:420, fs:15, c:'#8b939e', text:t });
        });
        C.view.scale = 1;
        C.view.tx = document.getElementById('stage').clientWidth/2 - 40;
        C.view.ty = document.getElementById('stage').clientHeight/2 + 40;
        C.invalidateAll();
        // 打开笔触面板
        C.tools.pen.ps = 0.8;
        document.getElementById('btnPen').click();
        attr('data-ok','1');
      } catch(e) { attr('data-err', e.message); }
    }, 350);
  }
  wait();
})();
</script>
`;

html = html.replace('</head>', probe + '</head>');
fs.writeFileSync(out, html, 'utf8');
console.log('penshot -> ' + out);
