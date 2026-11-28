// 验证: 抖动压力下的平滑度 + 三种笔刷风格对比
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'dist', '白板.html');
const out = path.join(root, 'dist', '_styles.html');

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

        // 模拟真实手写: 方向连续变化 + 压力高频抖动 + 采样间距不均
        function scribble(y, style, id){
          var a = [];
          for (var i=0;i<=70;i++){
            var t = i/70;
            // 不均匀采样(模拟数位板丢点)
            var tt = t + Math.sin(i*2.3)*0.006;
            var x = 70 + tt*860;
            var yy = y + Math.sin(tt*Math.PI*2.6)*26 + Math.sin(tt*11)*4;
            // 压力高频抖动
            var p = 0.62 + Math.sin(i*1.9)*0.22 + Math.cos(i*3.1)*0.08;
            p = Math.max(0.12, Math.min(1, p));
            a.push(x, yy, p);
          }
          return { t:'s', id:id, tool:'pen', c:'#1f2328', w:9, ps:0.55, sp:0.3, st:style, pts:a };
        }

        pg.items.push(scribble(120, 'round', 'a'));
        pg.items.push(scribble(265, 'wei', 'b'));
        pg.items.push(scribble(410, 'round', 'c'));

        pg.items.push({ t:'tx', id:'l1', x:70, y:70, w:300, fs:15, c:'#8b939e', text:'圆润（默认）' });
        pg.items.push({ t:'tx', id:'l2', x:70, y:215, w:300, fs:15, c:'#8b939e', text:'魏碑（硬边、收尖、平头）' });
        pg.items.push({ t:'tx', id:'l3', x:70, y:360, w:300, fs:15, c:'#8b939e', text:'圆润（更重的压力抖动）' });

        C.view.scale = 1.15;
        C.view.tx = 40;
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
console.log('styles -> ' + out);

