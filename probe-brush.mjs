// 视觉验证: 笔锋形态 + 速度墨量开关对比
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const mode = process.argv[2] || 'on';
const src = path.join(root, 'dist', '白板.html');
const out = path.join(root, 'dist', `_brush_${mode}.html`);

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
  function cosT(u){ return 0.5 - 0.5*Math.cos(u*Math.PI); }

  function go(){
    setTimeout(function(){
      try {
        var C = WB_CORE, pg = C.doc.pages[0];
        pg.bg = 'blank';
        pg.items.length = 0;

        var PS = 0.55;
        var SP = ${mode === 'on' ? '0.45' : '0'};
        var W  = 8;

        function push(id, pts){
          pg.items.push({ t:'s', id:id, tool:'pen', c:'#1f2328', w:W, ps:PS, sp:SP, pts:pts });
        }

        // 横: 起笔顿 → 行笔轻快 → 收笔顿
        (function(){
          var a = [], N = 90;
          for (var i=0;i<=N;i++){
            var u = i/N, t = cosT(u);
            var p = 0.48 + 0.48*Math.pow(Math.abs(2*t-1), 1.5);
            a.push(-380 + t*330, -230 + Math.sin(t*Math.PI*0.9)*6, p);
          }
          push('heng', a);
        })();

        // 竖: 起笔重、行笔略提、收笔顿
        (function(){
          var a = [], N = 90;
          for (var i=0;i<=N;i++){
            var u = i/N, t = cosT(u);
            var p = 0.5 + 0.42*Math.pow(Math.abs(2*t-1), 1.3);
            a.push(60 + Math.sin(t*Math.PI)*5, -210 + t*250, p);
          }
          push('shu', a);
        })();

        // 撇: 重起 → 渐轻收锋
        (function(){
          var a = [], N = 80;
          for (var i=0;i<=N;i++){
            var u = i/N;
            a.push(180 + u*150, -240 + u*230 + Math.pow(u,2)*22, 1.0 - 0.85*u);
          }
          push('pie', a);
        })();

        // 捺: 轻起 → 渐重 → 收笔出锋
        (function(){
          var a = [], N = 80;
          for (var i=0;i<=N;i++){
            var u = i/N;
            var p = 0.18 + 0.80*Math.pow(u, 1.6);
            a.push(-380 + u*240, -140 + u*180 - Math.sin(u*Math.PI)*22, p);
          }
          push('na', a);
        })();

        // 快速长横(飞白) 与 慢速短横(对照)
        (function(){
          var a = [], N = 20;
          for (var i=0;i<=N;i++){ var u=i/N; a.push(-380 + u*520, 120, 0.85); }
          push('fast', a);
        })();
        (function(){
          var a = [], N = 220;
          for (var i=0;i<=N;i++){ var u=i/N; a.push(-380 + u*520, 180, 0.85); }
          push('slow', a);
        })();

        // 标注
        pg.items.push({ t:'tx', id:'t1', x:-380, y:-275, w:340, fs:14, c:'#9aa0a6', text:'横：起笔顿、行笔细、收笔回锋' });
        pg.items.push({ t:'tx', id:'t2', x:-380, y:245, w:560, fs:14, c:'#9aa0a6', text:'上＝快速长横（墨少、更细）　下＝慢速长横（墨足、更实）' });

        C.view.scale = 1.35;
        C.view.tx = document.getElementById('stage').clientWidth/2;
        C.view.ty = document.getElementById('stage').clientHeight/2 + 10;
        C.invalidateAll();
        attr('data-ok','1'); attr('sp', SP);
      } catch(e) { attr('data-err', e.message + '|' + String(e.stack||'').split('\\n')[1]); }
    }, 350);
  }
  wait();
})();
</script>
`;

html = html.replace('</head>', probe + '</head>');
fs.writeFileSync(out, html, 'utf8');
console.log('brush -> ' + out + ' sp=' + mode);

