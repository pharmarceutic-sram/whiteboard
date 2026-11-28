// UI 弹出层样式检查: 把所有面板同时摆出来
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'dist', '白板.html');
const out = path.join(root, 'dist', '_ui.html');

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
        WB_CORE.doc.pages[0].bg = 'dots';
        WB_UI.buildBgList();
        WB_UI.buildSwatches(false);
        // 摆开各面板
        var layout = [
          ['popColor', 30, 90],
          ['popBg', 260, 90],
          ['popExport', 560, 90],
          ['popHelp', 830, 90],
          ['popPage', 1120, 90]
        ];
        layout.forEach(function(a){
          var el = document.getElementById(a[0]);
          if (!el) { attr('missing-'+a[0],'1'); return; }
          el.classList.add('show');
          el.style.left = a[1] + 'px';
          el.style.top = a[2] + 'px';
        });
        // 选中两个对象,看控制条
        var pg = WB_CORE.doc.pages[0];
        pg.items.length = 0;
        pg.items.push({ t:'s', id:'a1', tool:'pen', c:'#3b82f6', w:4, pts:[-80,-40,1, -20,10,1, 40,-40,1] });
        pg.items.push({ t:'n', id:'a2', x:60, y:-80, w:200, h:140, c:'#ffd9e2', fs:17, text:'选中状态\\n看控制条' });
        WB_CORE.invalidateAll();
        WB_CORE.rt.selection = new Set(['a1','a2']);
        WB_UI.syncSelectionBar();
        WB_UI.toggleThumbs(true);
        attr('data-ui','ok');
      } catch(e) { attr('data-err', e.message); }
    }, 400);
  }
  wait();
})();
</script>
`;

html = html.replace('</head>', probe + '</head>');
fs.writeFileSync(out, html, 'utf8');
console.log('ui -> ' + out);
