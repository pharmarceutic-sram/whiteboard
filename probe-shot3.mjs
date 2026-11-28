// 效果图: mode=pen 速度墨量对比 | mode=color 扩展色板
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const mode = process.argv[2] || 'pen';
const src = path.join(root, 'dist', '白板.html');
const out = path.join(root, 'dist', `_shot_${mode}.html`);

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
        pg.bg = 'grid';
        pg.items.length = 0;

        function mk(y, N, color){
          var pts = [];
          for (var i=0;i<=N;i++){
            var t = i/N;
            pts.push(-540 + t*580, y + Math.sin(t*Math.PI*2.1)*26, 0.92);
          }
          return { t:'s', id:'sp'+y, tool:'pen', c:color, w:4.6, ps:0.5, sp:1, pts:pts };
        }

        if ('${mode}' === 'pen') {
          // 同一条曲线, 三种采样密度 = 三种书写速度
          pg.items.push(mk(-170, 400, '#24282e'));
          pg.items.push(mk(-40, 130, '#24282e'));
          pg.items.push(mk(90, 42, '#24282e'));
          ['慢速书写 (墨足，笔画厚实)','中速','快速 (墨少，笔画变细)'].forEach(function(t,i){
            pg.items.push({ t:'tx', id:'l'+i, x:-540, y:-215 + i*130, w:460, fs:15, c:'#8b939e', text:t });
          });
          C.tools.pen.ps = 0.5;
          C.tools.pen.sp = 1;
        } else {
          // 色板展示: 用新色板画一圈彩色笔迹
          var cols = WB_CORE.PALETTE;
          for (var k=0;k<cols.length;k++){
            var row = Math.floor(k/5), col = k%5;
            var pts=[];
            for (var q=0;q<=40;q++){
              var tt=q/40;
              pts.push(-500 + col*115 + tt*85, -210 + row*95 + Math.sin(tt*Math.PI)*16, 0.75);
            }
            pg.items.push({ t:'s', id:'c'+k, tool:'pen', c:cols[k], w:7, ps:0.5, sp:0.6, pts:pts });
          }
        }

        C.view.scale = 1;
        C.view.tx = document.getElementById('stage').clientWidth/2 - 40;
        C.view.ty = document.getElementById('stage').clientHeight/2 + 20;
        C.invalidateAll();

        if ('${mode}' === 'pen') {
          document.getElementById('btnPen').click();
        } else {
          document.getElementById('btnColor').click();
        }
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
console.log('shot -> ' + out);
