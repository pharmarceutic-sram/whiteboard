// 验证: 急转弯处是否有轮廓自交造成的空洞
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'dist', '白板.html');
const out = path.join(root, 'dist', '_corner.html');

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

        // 1. 90 度折线(直角转折)
        pg.items.push({ t:'s', id:'c1', tool:'pen', c:'#1f2328', w:14, ps:0.3, sp:0, st:'round',
          pts: [80,120,0.9, 150,120,0.9, 220,120,0.9, 290,120,0.9, 290,190,0.9, 290,260,0.9, 290,330,0.9, 220,330,0.9, 150,330,0.9] });

        // 2. 锐角折返(像"乙")
        pg.items.push({ t:'s', id:'c2', tool:'pen', c:'#1f2328', w:14, ps:0.3, sp:0, st:'round',
          pts: [420,120,0.9, 500,120,0.9, 580,120,0.9, 500,200,0.9, 430,290,0.9] });

        // 3. 连续急转弯(像"近"的底部)
        var a = [];
        for (var i=0;i<=12;i++){ a.push(700 + i*28, 120 + i*6, 0.9); }
        for (var j=0;j<=12;j++){ a.push(1036 - j*30, 192 + j*5, 0.9); }
        for (var k=0;k<=12;k++){ a.push(676 + k*8, 252 + k*14, 0.9); }
        pg.items.push({ t:'s', id:'c3', tool:'pen', c:'#1f2328', w:14, ps:0.3, sp:0, st:'round', pts:a });

        // 4. 大宽度 + 急转弯(最容易自交)
        pg.items.push({ t:'s', id:'c4', tool:'pen', c:'#1f2328', w:22, ps:0.3, sp:0, st:'round',
          pts: [820,420,1, 900,420,1, 980,420,1, 980,500,1, 900,500,1, 820,500,1, 820,580,1] });

        pg.items.push({ t:'tx', id:'t1', x:80, y:70, w:240, fs:14, c:'#9aa0a6', text:'直角转折' });
        pg.items.push({ t:'tx', id:'t2', x:420, y:70, w:240, fs:14, c:'#9aa0a6', text:'锐角折返' });
        pg.items.push({ t:'tx', id:'t3', x:700, y:70, w:340, fs:14, c:'#9aa0a6', text:'连续急转' });
        pg.items.push({ t:'tx', id:'t4', x:820, y:370, w:260, fs:14, c:'#9aa0a6', text:'大宽度急转' });

        C.view.scale = 1;
        C.view.tx = 30;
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
console.log('corner -> ' + out);
