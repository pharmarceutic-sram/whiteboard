// 诊断: 变宽轮廓填充的实际线宽
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'dist', '白板.html');
const out = path.join(root, 'dist', '_diag.html');

let html = fs.readFileSync(src, 'utf8');

const probe = `
<script>
(function(){
  function attr(k,v){ document.documentElement.setAttribute(k, String(v)); }
  window.onerror = function(m,s,l){ attr('data-err', m + '@' + l); };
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
        var C = WB_CORE;
        var saved = { tx:C.view.tx, ty:C.view.ty, scale:C.view.scale };
        C.view.tx = 0; C.view.ty = 0; C.view.scale = 1;
        C.rt.fullRender = true;

        function measure(w, ps, sp, len, N, pressure, spacing){
          var cv = document.createElement('canvas');
          cv.width = 400; cv.height = 120;
          var ctx = cv.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0,0,400,120);
          var pts = [];
          for (var i=0;i<=N;i++){
            var t = i/N;
            pts.push(20 + t*len, 60, pressure);
          }
          C.drawStroke(ctx, { t:'s', tool:'pen', c:'#000', w:w, ps:ps, sp:sp, pts:pts });
          // 取中点垂直切片的暗像素数
          var x = Math.round(20 + len/2);
          var d = ctx.getImageData(x, 0, 1, 120).data;
          var n = 0;
          for (var k=0;k<d.length;k+=4) if (d[k] < 160) n++;
          return n;
        }

        // 参考: 纯 stroke 的线宽应该是 w
        attr('d_w4_flat',  measure(4, 0.5, 0, 300, 80, 1, 0));   // 期望 ~4
        attr('d_w20_flat', measure(20, 0.5, 0, 300, 80, 1, 0)); // 期望 ~20
        attr('d_w20_p8',   measure(20, 0.5, 0, 300, 80, 0.8, 0));
        attr('d_w20_p4',   measure(20, 0.5, 0, 300, 80, 0.4, 0));
        // 稀疏点(快) vs 密集点(慢)
        attr('d_w20_fast', measure(20, 0.5, 1, 300, 12, 1, 0));
        attr('d_w20_slow', measure(20, 0.5, 1, 300, 200, 1, 0));

        C.rt.fullRender = false;
        C.view.tx = saved.tx; C.view.ty = saved.ty; C.view.scale = saved.scale;
        attr('data-done','1');
      } catch(e) { attr('data-err', e.message); }
    }, 350);
  }
  wait();
})();
</script>
`;

html = html.replace('</head>', probe + '</head>');
fs.writeFileSync(out, html, 'utf8');
console.log('diag -> ' + out);
