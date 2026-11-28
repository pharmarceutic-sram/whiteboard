// 生成带探针的测试副本: 捕获运行时错误 + 自动模拟画一笔 + 校验各项功能
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'dist', '白板.html');
const out = path.join(root, 'dist', '_probe.html');

let html = fs.readFileSync(src, 'utf8');

const probe = `
<script>
(function(){
  window.__errs = [];
  function rec(m){ window.__errs.push(String(m)); document.documentElement.setAttribute('data-err', window.__errs.join(' || ')); }
  function attr(k,v){ document.documentElement.setAttribute(k, String(v)); }
  window.onerror = function(m,s,l,c){ rec(m + ' @' + l + ':' + c); };
  window.addEventListener('unhandledrejection', function(e){ rec('reject:' + ((e.reason && e.reason.message) || e.reason)); });

  var tries = 0;
  function waitReady(cb){
    tries++;
    var ok = window.__wbReady && window.WB_CORE && WB_CORE.doc && WB_CORE.doc.pages && WB_CORE.doc.pages.length;
    if (ok) return cb();
    if (tries > 120) { rec('boot timeout'); return; }
    setTimeout(function(){ waitReady(cb); }, 50);
  }

  function drawStroke(){
    var st = document.getElementById('stage');
    function mk(t,x,y,b){ return new PointerEvent(t,{clientX:x,clientY:y,pointerId:1,pointerType:'mouse',buttons:b,bubbles:true,cancelable:true,pressure:b?0.5:0}); }
    st.dispatchEvent(mk('pointerdown', 300, 300, 1));
    for (var i=1;i<=80;i++) st.dispatchEvent(mk('pointermove', 300+i*7, 300+Math.sin(i/6)*60, 1));
    st.dispatchEvent(mk('pointerup', 860, 300, 0));
  }

  waitReady(function(){
    setTimeout(function(){
      try {
        var C = WB_CORE;
        attr('data-boot', 'ok');
        attr('data-mode', (WB_UI && WB_UI.STORE && WB_UI.STORE.mode) || '?');
        attr('data-pages', C.doc.pages.length);

        // 1) 画一笔
        drawStroke();
        var its = C.doc.pages[C.doc.cur].items;
        attr('data-items', its.length);
        attr('data-strokes', its.filter(function(x){return x.t==='s';}).length);
        var s = its.filter(function(x){return x.t==='s';})[0];
        attr('data-pts', s ? s.pts.length/3 : 0);

        // 2) 撤销 / 重做
        C.undo();
        attr('data-after-undo', C.doc.pages[C.doc.cur].items.length);
        C.redo();
        attr('data-after-redo', C.doc.pages[C.doc.cur].items.length);

        // 3) 多页
        WB_UI.addPage(true);
        attr('data-pages-after-add', C.doc.pages.length);
        WB_UI.goPage(0);
        attr('data-cur', C.doc.cur);

        // 4) 导出渲染(离屏)
        var r = WB_UI.renderPageToCanvas(C.doc.pages[0], 2, 32);
        attr('data-export-size', r.canvas.width + 'x' + r.canvas.height);
        var url = r.canvas.toDataURL('image/png');
        attr('data-export-ok', url.indexOf('data:image/png') === 0);

        // 5) PDF 模块
        var pdfOk = false;
        try {
          if (window.WB_PDF && WB_PDF.build) {
            var jpg = r.canvas.toDataURL('image/jpeg', .9).split(',')[1];
            var bin = atob(jpg), bytes = new Uint8Array(bin.length);
            for (var i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
            var outPdf = WB_PDF.build([{ jpeg: bytes, widthPt: 842, heightPt: 595 }]);
            pdfOk = outPdf.length > 1000 && String.fromCharCode.apply(null, outPdf.slice(0,4)) === '%PDF';
            attr('data-pdf-bytes', outPdf.length);
          }
        } catch(e) { rec('pdf:' + e.message); }
        attr('data-pdf-ok', pdfOk);

        // 6) 背景模块
        attr('data-hasbg', !!window.WB_BG);
        attr('data-bgtypes', window.WB_BG && WB_BG.types ? WB_BG.types.join(',') : '');

        // 7) ZIP 导出
        try {
          var zip = WB_UI.makeZip([{ name:'a.txt', data: new TextEncoder().encode('hello') }]);
          attr('data-zip-bytes', zip.length);
        } catch(e) { rec('zip:' + e.message); }

        // 8) 切工具
        WB_INPUT.setTool('note');
        attr('data-tool', C.tools.active);
        WB_INPUT.setTool('select');

        // 9) 滚轮缩放
        var stEl = document.getElementById('stage');
        var sc0 = C.view.scale;
        stEl.dispatchEvent(new WheelEvent('wheel', { deltaY: -240, clientX: 700, clientY: 400, bubbles: true, cancelable: true }));
        attr('data-zoom', C.view.scale > sc0 ? 'in' : ('no:' + sc0 + '->' + C.view.scale));
        var sc1 = C.view.scale;
        stEl.dispatchEvent(new WheelEvent('wheel', { deltaY: 240, clientX: 700, clientY: 400, bubbles: true, cancelable: true }));
        attr('data-zoom-back', Math.abs(C.view.scale - sc0) < Math.abs(sc1 - sc0) ? 'ok' : 'drift');

        // 10) 空格平移
        var tx0 = C.view.tx;
        C.rt.spaceDown = true;
        function mke(t,x,y,b){ return new PointerEvent(t,{clientX:x,clientY:y,pointerId:41,pointerType:'mouse',buttons:b,bubbles:true,cancelable:true,pressure:b?0.5:0}); }
        stEl.dispatchEvent(mke('pointerdown', 600, 400, 1));
        stEl.dispatchEvent(mke('pointermove', 640, 430, 1));
        stEl.dispatchEvent(mke('pointerup', 640, 430, 0));
        C.rt.spaceDown = false;
        attr('data-pan', Math.round(C.view.tx - tx0));

        // 9) 缩略图
        WB_UI.toggleThumbs(true);
        attr('data-thumbs', document.querySelectorAll('#thumbs .thumb').length);
        WB_UI.toggleThumbs(false);

        attr('data-done', '1');
      } catch(err) { rec('probe:' + err.message + ' | ' + String(err.stack||'').split('\\n')[1]); }
    }, 300);
  });
})();
</script>
`;

html = html.replace('</head>', probe + '</head>');
fs.writeFileSync(out, html, 'utf8');
console.log('probe -> ' + out);
