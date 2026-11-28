// 视觉验证: 稀疏采样点下的转折是否圆润(这就是"魏碑"问题的现场)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'dist', '白板.html');
const out = path.join(root, 'dist', '_smooth.html');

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
  function go(){
    setTimeout(function(){
      try {
        var C = WB_CORE, pg = C.doc.pages[0];
        pg.bg = 'blank';
        pg.items.length = 0;

        // 1. 稀疏正弦(点距 ~12px): 转折处是否圆润
        (function(){
          var a = [];
          for (var i=0;i<=40;i++){
            var t = i/40;
            a.push(90 + t*520, 150 + Math.sin(t*Math.PI*4)*80, 0.88);
          }
          pg.items.push({ t:'s', id:'s1', tool:'pen', c:'#1f2328', w:6, ps:0.5, sp:0, pts:a });
        })();

        // 2. 极稀疏(点距 ~30px): 更大跨度的转折
        (function(){
          var a = [];
          for (var i=0;i<=16;i++){
            var t = i/16;
            a.push(90 + t*520, 380 + Math.sin(t*Math.PI*3)*70, 0.88);
          }
          pg.items.push({ t:'s', id:'s2', tool:'pen', c:'#1f2328', w:6, ps:0.5, sp:0, pts:a });
        })();

        // 3. 180 度急折返(写"之"字/回锋)
        (function(){
          var a = [];
          var xs = [100, 220, 340, 460, 580];
          for (var i=0;i<xs.length;i++){
            a.push(xs[i], 560 + (i%2?0:80), 0.88);
            a.push(xs[i] + 60, 560 + (i%2?80:0), 0.88);
          }
          pg.items.push({ t:'s', id:'s3', tool:'pen', c:'#1f2328', w:6, ps:0.5, sp:0, pts:a });
        })();

        // 4. 压力渐变 + 稀疏点(模拟真实手写)
        (function(){
          var a = [];
          for (var i=0;i<=22;i++){
            var t = i/22;
            a.push(90 + t*520, 700 + Math.sin(t*Math.PI*2.2)*50, 0.35 + 0.55*Math.sin(t*Math.PI));
          }
          pg.items.push({ t:'s', id:'s4', tool:'pen', c:'#1f2328', w:7, ps:0.55, sp:0.4, pts:a });
        })();

        pg.items.push({ t:'tx', id:'t1', x:90, y:100, w:520, fs:14, c:'#9aa0a6', text:'点距 12px: 转折应圆润' });
        pg.items.push({ t:'tx', id:'t2', x:90, y:330, w:520, fs:14, c:'#9aa0a6', text:'点距 30px: 极稀疏' });
        pg.items.push({ t:'tx', id:'t3', x:90, y:505, w:520, fs:14, c:'#9aa0a6', text:'180° 急折返' });
        pg.items.push({ t:'tx', id:'t4', x:90, y:650, w:520, fs:14, c:'#9aa0a6', text:'压力渐变 + 稀疏点' });

        C.view.scale = 1.15;
        C.view.tx = document.getElementById('stage').clientWidth/2 - 340;
        C.view.ty = 60;
        C.invalidateAll();
        attr('data-ok','1');
      } catch(e) { attr('data-err', e.message + '|' + String(e.stack||'').split('\\n')[1]); }
    }, 350);
  }
  wait();
})();
</script>
`;

html = html.replace('</head>', probe + '</head>');
fs.writeFileSync(out, html, 'utf8');
console.log('smooth -> ' + out);
