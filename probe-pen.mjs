// 测试: 压感笔触力度 + 笔侧键临时橡皮
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'dist', '白板.html');
const out = path.join(root, 'dist', '_pen.html');

let html = fs.readFileSync(src, 'utf8');

const probe = `
<script>
(function(){
  window.__errs = [];
  function rec(m){ window.__errs.push(String(m)); document.documentElement.setAttribute('data-err', window.__errs.join(' || ')); }
  function attr(k,v){ document.documentElement.setAttribute(k, String(v)); }
  window.onerror = function(m,s,l,c){ rec(m + ' @' + l); };
  window.addEventListener('unhandledrejection', function(e){ rec('reject:' + ((e.reason && e.reason.message) || e.reason)); });

  var st, C, I;

  function pev(t, x, y, o){
    o = o || {};
    return new PointerEvent(t, {
      clientX: x, clientY: y,
      pointerId: o.id || 7,
      pointerType: o.type || 'pen',
      buttons: (o.buttons == null ? 1 : o.buttons),
      button: (o.button == null ? 0 : o.button),
      pressure: (o.pressure == null ? 0.5 : o.pressure),
      bubbles: true, cancelable: true
    });
  }

  // 带压力渐变的笔迹
  function penDrag(x0,y0,x1,y1,p0,p1,id){
    id = id || 7;
    st.dispatchEvent(pev('pointerdown', x0, y0, {id:id, pressure:p0, buttons:1}));
    for (var i=1;i<=30;i++){
      var k=i/30;
      st.dispatchEvent(pev('pointermove', x0+(x1-x0)*k, y0+(y1-y0)*k, {id:id, pressure:p0+(p1-p0)*k, buttons:1}));
    }
    st.dispatchEvent(pev('pointerup', x1, y1, {id:id, pressure:0, buttons:0}));
  }

  function strokes(){ return C.doc.pages[C.doc.cur].items.filter(function(x){return x.t==='s';}); }

  var steps=[];
  function step(fn, ms){ steps.push({fn:fn, ms:ms||80}); }
  function run(i){
    if (i>=steps.length) return;
    try { steps[i].fn(); } catch(e){ rec('step'+(i+1)+':'+e.message+'|'+String(e.stack||'').split('\\n')[1]); }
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
    C.doc.pages[C.doc.cur].items.length = 0;
    C.view.scale = 1;
    C.view.tx = st.clientWidth/2;
    C.view.ty = st.clientHeight/2;
    I.setTool('pen');
    C.invalidateAll();

    // 1) 压感笔迹: 压力 0.2 → 0.95
    step(function(){
      C.tools.pen.ps = 0.5;
      penDrag(200, 200, 400, 260, 0.2, 0.95);
      var s = strokes()[0];
      attr('t1_stroke', s ? 1 : 0);
      if (s) {
        attr('t1_ps_saved', s.ps);
        attr('t1_pts', s.pts.length/3);
        var first = s.pts[2], last = s.pts[s.pts.length-1];
        attr('t1_p_first', first.toFixed(2));
        attr('t1_p_last', last.toFixed(2));
        // 压力应该确实在变化
        var varies = false;
        for (var i=3;i<s.pts.length;i+=3) if (Math.abs(s.pts[i]-first) > 0.1) varies = true;
        attr('t1_pressure_varies', varies);
      }
    });

    // 2) 力度曲线: 同样压力、不同强度 → 线宽系数应不同
    step(function(){
      var r0 = C.pressureWidthRatio(0.3, 0);
      var r5 = C.pressureWidthRatio(0.3, 0.5);
      var r1 = C.pressureWidthRatio(0.3, 1);
      attr('t2_ratio_soft', r0.toFixed(3));
      attr('t2_ratio_mid', r5.toFixed(3));
      attr('t2_ratio_hard', r1.toFixed(3));
      attr('t2_ordered', (r0 > r5 && r5 > r1) ? 'ok' : 'BAD');
      // 满压时三种强度都应为 1
      attr('t2_full_pressure', [C.pressureWidthRatio(1,0), C.pressureWidthRatio(1,0.5), C.pressureWidthRatio(1,1)]
        .map(function(v){return v.toFixed(2);}).join('/'));
    });

    // 3) 不同强度画出的笔迹各自记录自己的 ps
    step(function(){
      C.tools.pen.ps = 1;
      penDrag(200, 380, 380, 420, 0.15, 1, 11);
      C.tools.pen.ps = 0.2;
      penDrag(200, 480, 380, 520, 0.15, 1, 12);
      var ss = strokes();
      attr('t3_total', ss.length);
      attr('t3_ps_list', ss.map(function(s){return s.ps;} ).join(','));
    });

    // 4) 侧键: 按住侧键不应产生笔迹, 且擦除目标
    step(function(){
      var before = strokes().length;
      // 先记录一条独立笔迹用于擦除
      penDrag(700, 300, 760, 340, 0.5, 0.5, 21);
      var afterDraw = strokes().length;
      // 按住侧键(buttons=3: 笔尖+侧键)划过刚画的笔迹
      st.dispatchEvent(pev('pointerdown', 700, 300, {id:23, buttons:3, pressure:0.6}));
      var during = C.rt.barrelErase;
      var duringBarrel = C.rt.barrel;
      st.dispatchEvent(pev('pointermove', 730, 320, {id:23, buttons:3, pressure:0.6}));
      st.dispatchEvent(pev('pointermove', 760, 340, {id:23, buttons:3, pressure:0.6}));
      st.dispatchEvent(pev('pointerup', 760, 340, {id:23, buttons:0, pressure:0}));
      var after = strokes().length;
      attr('t4_before', before);
      attr('t4_afterDraw', afterDraw);
      attr('t4_during_erase', during);
      attr('t4_during_barrel', duringBarrel);
      attr('t4_after_up_erase', C.rt.barrelErase);
      attr('t4_after', after);
      attr('t4_erased_one', (afterDraw - after) === 1 ? 'yes' : ('no:' + afterDraw + '->' + after));
    });

    // 5) 侧键只在按住时生效: 松开后继续画应是笔迹而不是擦除
    step(function(){
      var before = strokes().length;
      penDrag(200, 600, 320, 640, 0.5, 0.8, 31);
      attr('t5_new_stroke', strokes().length - before);
      attr('t5_tool_still_pen', C.tools.active);
    });

    // 6) 画到一半按下侧键: 当前未完成笔迹应被丢弃
    step(function(){
      var before = strokes().length;
      st.dispatchEvent(pev('pointerdown', 500, 200, {id:41, pressure:0.6, buttons:1}));
      for (var i=1;i<=8;i++) st.dispatchEvent(pev('pointermove', 500+i*8, 200+i*4, {id:41, pressure:0.6, buttons:1}));
      var midStroke = !!C.rt.stroke;
      // 按下侧键
      st.dispatchEvent(pev('pointermove', 570, 232, {id:41, pressure:0.6, buttons:3}));
      var strokeCancelled = (C.rt.stroke === null);
      var erasing = C.rt.barrelErase;
      st.dispatchEvent(pev('pointerup', 570, 232, {id:41, buttons:0, pressure:0}));
      attr('t6_mid_stroke', midStroke);
      attr('t6_cancelled', strokeCancelled);
      attr('t6_switched_to_erase', erasing);
      attr('t6_committed', strokes().length - before);
    });

    // 7) 鼠标不受影响: pointerType=mouse 时压力恒为 1、不触发侧键
    step(function(){
      var m = pev('pointermove', 100, 100, {type:'mouse', buttons:1, pressure:0.5});
      attr('t7_mouse_barrel', I.penBarrelDown(m));
      var before = strokes().length;
      st.dispatchEvent(pev('pointerdown', 900, 500, {type:'mouse', id:51, pressure:0.5, buttons:1}));
      for (var i=1;i<=10;i++) st.dispatchEvent(pev('pointermove', 900+i*10, 500, {type:'mouse', id:51, pressure:0.5, buttons:1}));
      st.dispatchEvent(pev('pointerup', 1000, 500, {type:'mouse', id:51, pressure:0, buttons:0}));
      var s = strokes()[strokes().length-1];
      attr('t7_mouse_stroke', strokes().length - before);
      var flat = true;
      for (var j=2;j<s.pts.length;j+=3) if (Math.abs(s.pts[j]-1) > 0.001) flat = false;
      attr('t7_mouse_flat', flat);
    });

    // 8) 面板: 滑杆值 / 预览可绘制
    step(function(){
      C.tools.pen.ps = 0.72;
      WB_UI.syncPenPanel();
      var r = document.getElementById('psRange');
      attr('t8_slider', r ? r.value : 'none');
      attr('t8_label', document.getElementById('psVal').textContent);
      WB_UI.drawPenPreview();
      var cv = document.getElementById('psPreview');
      var ctx = cv.getContext('2d');
      var d = ctx.getImageData(0, cv.height/2, cv.width, 1).data;
      var ink = 0;
      for (var i=0;i<d.length;i+=4) if (d[i] < 200) ink++;
      attr('t8_preview_ink', ink);
    });

    step(function(){ attr('data-done','1'); });
    run(0);
  }
  waitBoot();
})();
</script>
`;

html = html.replace('</head>', probe + '</head>');
fs.writeFileSync(out, html, 'utf8');
console.log('pen probe -> ' + out);
