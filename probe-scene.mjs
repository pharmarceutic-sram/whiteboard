// 生成一个"演示场景"页面, 用于目视检查渲染效果
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'dist', '白板.html');
const out = path.join(root, 'dist', '_scene.html');
const bgType = process.argv[2] || 'grid';

let html = fs.readFileSync(src, 'utf8');

const scene = `
<script>
(function(){
  window.__errs = [];
  function attr(k,v){ document.documentElement.setAttribute(k, String(v)); }
  window.onerror = function(m,s,l,c){ window.__errs.push(m+'@'+l); attr('data-err', window.__errs.join('||')); };
  var tries=0;
  function ready(){
    tries++;
    if (window.__wbReady && window.WB_CORE) return build();
    if (tries>150) { attr('data-err','boot timeout'); return; }
    setTimeout(ready, 40);
  }
  function nid(){ return 'x' + Math.random().toString(36).slice(2,9); }
  function stroke(color, w, pts, tool){
    return { t:'s', id:nid(), tool: tool||'pen', c:color, w:w, pts:pts };
  }
  function wave(y0, x0, x1, amp, per, step){
    var a=[]; for (var x=x0; x<=x1; x+=step) a.push(x, y0 + Math.sin((x-x0)/per)*amp, 1); return a;
  }
  function build(){
    setTimeout(function(){
      var C = WB_CORE;
      var pg = C.doc.pages[0];
      pg.bg = ${JSON.stringify(bgType)};
      pg.items.length = 0;

      // 彩色笔迹
      pg.items.push(stroke('#e5484d', 5, wave(-120, -520, -300, 26, 34, 4)));
      pg.items.push(stroke('#3b82f6', 4, wave(-60, -520, -280, 20, 28, 4)));
      pg.items.push(stroke('#46a758', 6, wave(10, -500, -320, 30, 40, 4)));

      // 一段"手写字"感的曲线
      var hw = [];
      for (var i=0;i<220;i++){
        var t=i/220*Math.PI*2;
        hw.push(-120 + i*2.1, 120 + Math.sin(t*3)*18 + Math.sin(t*7)*6, 1);
      }
      pg.items.push(stroke('#1f2328', 4, hw));

      // 荧光笔
      pg.items.push(stroke('#ffe066', 18, wave(200, -160, 240, 4, 90, 5), 'marker'));
      pg.items.push(stroke('#a8d8ff', 18, wave(250, -160, 240, 4, 90, 5), 'marker'));

      // 文字
      pg.items.push({ t:'tx', id:nid(), x:-520, y:220, w:420, fs:22, c:'#1f2328',
        text:'白板已经能用了。\\n笔迹平滑、网格跟随缩放。' });

      // 便签
      pg.items.push({ t:'n', id:nid(), x:120, y:-260, w:230, h:160, c:'#ffd9e2', fs:17,
        text:'这是一张便签\\n双击可以改字' });
      pg.items.push({ t:'n', id:nid(), x:380, y:-300, w:210, h:150, c:'#cfe8ff', fs:17,
        text:'拖动便签\\n多选后一起移动' });

      C.view.scale = 1;
      C.view.tx = document.getElementById('stage').clientWidth/2 + 60;
      C.view.ty = document.getElementById('stage').clientHeight/2 + 40;
      C.invalidateAll();
      var st = document.getElementById('stage');
      attr('data-scene','ok');
      attr('data-stage', st.clientWidth+'x'+st.clientHeight);
      attr('data-bg', pg.bg);
      attr('data-hasbg', !!window.WB_BG);
      attr('data-bgtypes', window.WB_BG && WB_BG.types ? WB_BG.types.join(',') : '');
    }, 250);
  }
  ready();
})();
</script>
`;

html = html.replace('</head>', scene + '</head>');
fs.writeFileSync(out, html, 'utf8');
console.log('scene -> ' + out + '  bg=' + bgType);
