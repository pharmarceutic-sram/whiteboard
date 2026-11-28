// 交互行为探针: 橡皮 / 套索 / 拖动 / 复制 / 删除 / 文字编辑 / 图片插入 / 存取往返
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'dist', '白板.html');
const out = path.join(root, 'dist', '_act.html');

let html = fs.readFileSync(src, 'utf8');

const probe = `
<script>
(function(){
  window.__errs = [];
  function rec(m){ window.__errs.push(String(m)); document.documentElement.setAttribute('data-err', window.__errs.join(' || ')); }
  function attr(k,v){ document.documentElement.setAttribute(k, String(v)); }
  window.onerror = function(m,s,l,c){ rec(m + ' @' + l); };
  window.addEventListener('unhandledrejection', function(e){ rec('reject:' + ((e.reason && e.reason.message) || e.reason)); });

  var PNG1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  var st, C, I;

  function pe(t,x,y,b){ return new PointerEvent(t,{clientX:x,clientY:y,pointerId:1,pointerType:'mouse',buttons:b,bubbles:true,cancelable:true,pressure:b?0.5:0}); }
  function drag(x0,y0,x1,y1,n){
    st.dispatchEvent(pe('pointerdown',x0,y0,1));
    for (var i=1;i<=n;i++){ var k=i/n; st.dispatchEvent(pe('pointermove', x0+(x1-x0)*k, y0+(y1-y0)*k, 1)); }
    st.dispatchEvent(pe('pointerup',x1,y1,0));
  }
  function count(){ return C.doc.pages[C.doc.cur].items.length; }

  var steps = [];
  function step(fn, ms){ steps.push({fn:fn, ms:ms||60}); }
  function run(i){
    if (i >= steps.length) return;
    try { steps[i].fn(); } catch(e){ rec('step'+(i+1)+':' + e.message + '|' + String(e.stack||'').split('\\n')[1]); }
    setTimeout(function(){ run(i+1); }, steps[i].ms);
  }

  var tries=0;
  function waitBoot(){
    tries++;
    if (window.__wbReady && window.WB_CORE) return begin();
    if (tries>150) { rec('boot timeout'); return; }
    setTimeout(waitBoot, 40);
  }

  function begin(){
    C = WB_CORE; I = WB_INPUT; st = document.getElementById('stage');
    var pg = C.doc.pages[C.doc.cur];
    pg.items.length = 0;
    C.view.scale = 1;
    C.view.tx = st.clientWidth/2;
    C.view.ty = st.clientHeight/2;
    C.invalidateAll();

    // 1) 画笔: 两条分离的笔迹
    step(function(){
      WB_INPUT.setTool('pen');
      drag(160, 150, 260, 220, 12);   // A
      drag(760, 520, 860, 590, 12);   // B
      attr('s1_strokes', count());
    });

    // 2) 橡皮: 擦掉 A
    step(function(){
      WB_INPUT.setTool('eraser');
      st.dispatchEvent(pe('pointerdown', 210, 185, 1));
      st.dispatchEvent(pe('pointerup', 210, 185, 0));
      attr('s2_after_erase', count());
    });

    // 3) 重新画一条用于套索
    step(function(){
      WB_INPUT.setTool('pen');
      drag(200, 200, 300, 260, 12);
      attr('s3_items', count());
    });

    // 4) 套索选中 (框住 200..300 区域)
    step(function(){
      WB_INPUT.setTool('select');
      st.dispatchEvent(pe('pointerdown', 150, 150, 1));
      var poly = [[150,150],[360,150],[360,320],[150,320]];
      for (var p=0;p<poly.length;p++) st.dispatchEvent(pe('pointermove', poly[p][0], poly[p][1], 1));
      st.dispatchEvent(pe('pointerup', 150, 320, 0));
      attr('s4_selected', C.rt.selection.size);
    });

    // 5) 拖动选中的对象
    step(function(){
      var selId = Array.from(C.rt.selection)[0];
      var pick = function(){ return C.doc.pages[C.doc.cur].items.filter(function(x){return x.id===selId;})[0]; };
      var it = pick();
      var bx0 = it ? it.pts[0] : 0;
      drag(250, 230, 350, 230, 10);
      var it2 = pick();
      attr('s5_moved', it2 ? Math.round(it2.pts[0] - bx0) : 'none');
    });

    // 6) 复制 + 删除
    step(function(){
      var before = count();
      I.duplicateSelection();
      attr('s6_after_dup', count() - before);
      I.deleteSelection();
      attr('s6_after_del', count());
    });

    // 7) 文字: 新建并写入
    step(function(){
      WB_INPUT.setTool('text');
      var t = I.createText(400, 400);
      var ed = document.getElementById('editor');
      attr('s7_editor_visible', ed && ed.classList.contains('on'));
      ed.value = '测试文字 ABC';
      ed.dispatchEvent(new Event('input', {bubbles:true}));
      I.finishEdit(true);
      var tx = C.doc.pages[C.doc.cur].items.filter(function(x){return x.t==='tx';})[0];
      attr('s7_text', tx ? tx.text : 'none');
    });

    // 8) 图片插入
    step(function(){
      I.insertImageFromSrc(PNG1, 0, 0);
    }, 300);

    step(function(){
      var ims = C.doc.pages[C.doc.cur].items.filter(function(x){return x.t==='i';});
      attr('s8_images', ims.length);
      attr('s8_img_dims', ims[0] ? Math.round(ims[0].w)+'x'+Math.round(ims[0].h) : 'none');
    });

    // 9) 撤销恢复
    step(function(){
      var before = count();
      C.undo();
      attr('s9_after_undo', count() + '/' + before);
      C.redo();
      attr('s9_after_redo', count() + '/' + before);
    });

    // 10) 项目序列化往返
    step(function(){
      var snap = C.snapshot();
      var o = JSON.parse(snap);
      attr('s10_roundtrip', (o.pages.length === C.doc.pages.length && o.pages[0].items.length === count()) ? 'ok' : 'mismatch');
    });

    // 11) 背景切换
    step(function(){
      C.doc.pages[C.doc.cur].bg = 'dots';
      C.invalidateAll();
      attr('s11_bg', C.doc.pages[C.doc.cur].bg);
    });

    // 12) 导出一页 PNG 尺寸
    step(function(){
      var r = WB_UI.renderPageToCanvas(C.doc.pages[C.doc.cur], 2, 32);
      attr('s12_export', r.canvas.width + 'x' + r.canvas.height);
      attr('data-done','1');
    });

    run(0);
  }
  waitBoot();
})();
</script>
`;

html = html.replace('</head>', probe + '</head>');
fs.writeFileSync(out, html, 'utf8');
console.log('act -> ' + out);
