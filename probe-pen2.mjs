// 验证: 侧键容错(驱动不上报/正常上报两种) + 速度墨量 + 扩展色板
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'dist', '白板.html');
const out = path.join(root, 'dist', '_pen2.html');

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
  function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
  function pev(t,x,y,o){
    o = o || {};
    return new PointerEvent(t, {
      clientX:x, clientY:y, pointerId:(o.id||7), pointerType:(o.type||'pen'),
      buttons:(o.buttons==null?1:o.buttons), button:(o.button==null?0:o.button),
      pressure:(o.pressure==null?0.5:o.pressure), bubbles:true, cancelable:true
    });
  }
  function its(){ return C.doc.pages[C.doc.cur].items; }
  function strokes(){ return its().filter(function(x){return x.t==='s';}); }

  var tries=0;
  function waitBoot(){
    tries++;
    if (window.__wbReady && window.WB_CORE) { run().catch(function(e){ rec('run:'+e.message); }); return; }
    if (tries>150) { rec('boot timeout'); return; }
    setTimeout(waitBoot, 40);
  }

  async function run(){
    C = WB_CORE; I = WB_INPUT; st = document.getElementById('stage');
    C.view.scale = 1; C.view.tx = st.clientWidth/2; C.view.ty = st.clientHeight/2;
    I.setTool('pen');

    /* ---------- A. 驱动只报一次侧键(真实 bug 场景) ---------- */
    its().length = 0;
    // 目标: 一条位于擦除路径上的笔迹
    st.dispatchEvent(pev('pointerdown', 400, 300, {id:3, buttons:1, pressure:0.5}));
    for (var i=1;i<=12;i++) st.dispatchEvent(pev('pointermove', 400+i*13, 300, {id:3, buttons:1, pressure:0.5}));
    st.dispatchEvent(pev('pointerup', 556, 300, {id:3, buttons:0, pressure:0}));
    var aTarget = strokes()[0];
    attr('a_target', strokes().length);

    // 再开一笔, 中途按侧键(只上报一次), 之后 buttons 里不再有侧键
    st.dispatchEvent(pev('pointerdown', 300, 500, {id:5, buttons:1, pressure:0.5}));
    for (var j=1;j<=5;j++) st.dispatchEvent(pev('pointermove', 300+j*10, 500, {id:5, buttons:1, pressure:0.5}));
    st.dispatchEvent(pev('pointermove', 360, 500, {id:5, buttons:3, pressure:0.5})); // 侧键按下
    st.dispatchEvent(pev('pointermove', 370, 500, {id:5, buttons:1, pressure:0.5})); // 驱动不再报侧键
    attr('a_latch', C.rt.barrelLatch);
    attr('a_still_erasing', C.rt.barrelErase);
    // 继续移动并划过目标笔迹, 应该持续擦除
    for (var k=1;k<=14;k++) st.dispatchEvent(pev('pointermove', 400+k*12, 300, {id:5, buttons:1, pressure:0.5}));
    st.dispatchEvent(pev('pointerup', 570, 300, {id:5, buttons:0, pressure:0}));
    attr('a_target_gone', its().indexOf(aTarget) < 0);
    attr('a_after_up', C.rt.barrelErase);

    /* ---------- B. 正常驱动: 一直上报侧键 ---------- */
    C.rt.barrelLatch = false;
    C.rt.barrelErase = false;
    its().length = 0;
    // 目标笔迹: 放在擦除路径上
    st.dispatchEvent(pev('pointerdown', 400, 400, {id:11, buttons:1, pressure:0.5}));
    for (var i2=1;i2<=12;i2++) st.dispatchEvent(pev('pointermove', 400+i2*13, 400, {id:11, buttons:1, pressure:0.5}));
    st.dispatchEvent(pev('pointerup', 556, 400, {id:11, buttons:0, pressure:0}));
    var bTarget = strokes()[0];
    attr('b_target', strokes().length);

    st.dispatchEvent(pev('pointerdown', 300, 700, {id:13, buttons:1, pressure:0.5}));
    st.dispatchEvent(pev('pointermove', 320, 700, {id:13, buttons:3, pressure:0.5}));  // 按侧键
    await sleep(320);                                                                   // 超过判定窗口
    attr('b_erasing_after_wait', C.rt.barrelErase);
    st.dispatchEvent(pev('pointermove', 360, 400, {id:13, buttons:3, pressure:0.5})); // 一路划过去
    for (var m=1;m<=8;m++) st.dispatchEvent(pev('pointermove', 360+m*20, 400, {id:13, buttons:3, pressure:0.5}));
    var bDuring = C.rt.barrelErase;
    // 松开侧键(笔尖还按着)
    st.dispatchEvent(pev('pointermove', 560, 400, {id:13, buttons:1, pressure:0.5}));
    var bReleased = C.rt.barrelErase;
    st.dispatchEvent(pev('pointerup', 560, 400, {id:13, buttons:0, pressure:0}));
    attr('b_target_gone', its().indexOf(bTarget) < 0);
    attr('b_during', bDuring);
    attr('b_released_to_pen', bReleased === false);
    attr('b_latch', C.rt.barrelLatch);

    /* ---------- C. 速度墨量对线宽的影响 ---------- */
    function mkPts(uniform, N){
      var a = [];
      for (var i=0;i<=N;i++){
        var t = i/N;
        // uniform: 等间距(慢速); 否则 pow(t,2.6) 前密后疏(越来越快)
        var x = uniform ? (20 + t*200) : (20 + Math.pow(t, 2.6)*200);
        a.push(x, 0, 1);   // 压力恒为 1, 只让速度起作用
      }
      return a;
    }
    function renderWith(sp){
      var cv = document.createElement('canvas');
      cv.width = 240; cv.height = 90;
      var ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0,0,240,90);
      var saved = { tx:C.view.tx, ty:C.view.ty, scale:C.view.scale };
      C.view.tx = 0; C.view.ty = 0; C.view.scale = 1;
      C.rt.fullRender = true;
      C.drawStroke(ctx, { t:'s', tool:'pen', c:'#000', w:4, ps:0.5, sp:sp, pts: mkPts(true, 200).map(function(v,idx){ return idx%3===1 ? 30 : v; }) });
      C.drawStroke(ctx, { t:'s', tool:'pen', c:'#000', w:4, ps:0.5, sp:sp, pts: mkPts(false, 60).map(function(v,idx){ return idx%3===1 ? 65 : v; }) });
      C.rt.fullRender = false;
      C.view.tx = saved.tx; C.view.ty = saved.ty; C.view.scale = saved.scale;
      function ink(x, y0, y1){
        var d = ctx.getImageData(x, y0, 1, y1-y0).data;
        var n = 0;
        for (var i=0;i<d.length;i+=4) if (d[i] < 128) n++;   // 按亮度判断(背景不透明白)
        return n;
      }
      return { uniform: ink(210, 10, 45), fast: ink(210, 45, 85) };
    }
    var rOn  = renderWith(1);
    var rOff = renderWith(0);
    attr('c_sp1_uniform', rOn.uniform);
    attr('c_sp1_fast', rOn.fast);
    attr('c_sp1_thinner', rOn.fast < rOn.uniform ? 'yes' : ('no:' + rOn.fast + '>=' + rOn.uniform));
    attr('c_sp0_uniform', rOff.uniform);
    attr('c_sp0_fast', rOff.fast);
    attr('c_sp0_same', Math.abs(rOff.fast - rOff.uniform) <= 1 ? 'yes' : ('no:' + rOff.fast + '/' + rOff.uniform));

    /* ---------- D. 色板 ---------- */
    WB_UI.buildSwatches(false);
    attr('d_swatches', document.querySelectorAll('#swatches .sw').length);
    var ci = document.getElementById('customColor');
    ci.value = '#ff00aa';
    ci.dispatchEvent(new Event('change', {bubbles:true}));
    attr('d_custom_applied', C.tools.pen.color);
    attr('d_custom_in_swatches', document.querySelectorAll('#swatches .sw').length);

    /* ---------- E. 笔触面板 ---------- */
    C.tools.pen.ps = 0.6; C.tools.pen.sp = 0.55;
    WB_UI.syncPenPanel();
    attr('e_ps', document.getElementById('psRange').value);
    attr('e_sp', document.getElementById('spRange').value);
    attr('e_sp_label', document.getElementById('spVal').textContent);
    WB_UI.drawPenPreview();
    var pv = document.getElementById('psPreview');
    var pd = pv.getContext('2d').getImageData(0, pv.height/2, pv.width, 1).data;
    var inkN = 0;
    for (var q=0;q<pd.length;q+=4) if (pd[q] < 200) inkN++;
    attr('e_preview_ink', inkN);
    attr('e_barrel_hint', document.getElementById('barrelState').textContent.slice(0, 22));

    /* ---------- F. 鼠标右键拖拽平移 ---------- */
    var tx0 = C.view.tx, ty0 = C.view.ty;
    function mev(t,x,y,btn,btns){
      return new PointerEvent(t, { clientX:x, clientY:y, pointerId:61, pointerType:'mouse', button:btn, buttons:btns, pressure:0.5, bubbles:true, cancelable:true });
    }
    st.dispatchEvent(mev('pointerdown', 600, 400, 2, 2));
    st.dispatchEvent(mev('pointermove', 640, 420, -1, 2));
    st.dispatchEvent(mev('pointermove', 660, 430, -1, 2));
    st.dispatchEvent(mev('pointerup', 660, 430, 2, 0));
    attr('f_pan_dx', Math.round(C.view.tx - tx0));
    attr('f_pan_dy', Math.round(C.view.ty - ty0));
    // 右键拖动不应留下任何笔迹
    attr('f_items', its().length);

    /* ---------- G. Alt+左键拖动平移 ---------- */
    var tx1 = C.view.tx, ty1 = C.view.ty;
    st.dispatchEvent(new PointerEvent('pointerdown', { clientX:500, clientY:400, pointerId:71, pointerType:'mouse', button:0, buttons:1, altKey:true, pressure:0.5, bubbles:true, cancelable:true }));
    st.dispatchEvent(new PointerEvent('pointermove', { clientX:545, clientY:425, pointerId:71, pointerType:'mouse', buttons:1, altKey:true, pressure:0.5, bubbles:true, cancelable:true }));
    st.dispatchEvent(new PointerEvent('pointerup', { clientX:545, clientY:425, pointerId:71, pointerType:'mouse', button:0, buttons:0, altKey:true, pressure:0.5, bubbles:true, cancelable:true }));
    attr('g_alt_pan_dx', Math.round(C.view.tx - tx1));
    attr('g_alt_pan_dy', Math.round(C.view.ty - ty1));
    attr('g_items', its().length);

    /* ---------- H. 中键拖动平移(不产生笔迹) ---------- */
    var tx2 = C.view.tx;
    st.dispatchEvent(new PointerEvent('pointerdown', { clientX:400, clientY:300, pointerId:81, pointerType:'mouse', button:1, buttons:4, pressure:0.5, bubbles:true, cancelable:true }));
    st.dispatchEvent(new PointerEvent('pointermove', { clientX:440, clientY:300, pointerId:81, pointerType:'mouse', buttons:4, pressure:0.5, bubbles:true, cancelable:true }));
    st.dispatchEvent(new PointerEvent('pointerup', { clientX:440, clientY:300, pointerId:81, pointerType:'mouse', button:1, buttons:0, pressure:0.5, bubbles:true, cancelable:true }));
    attr('h_mid_pan_dx', Math.round(C.view.tx - tx2));

    attr('data-done','1');
  }
  waitBoot();
})();
</script>
`;

html = html.replace('</head>', probe + '</head>');
fs.writeFileSync(out, html, 'utf8');
console.log('pen2 probe -> ' + out);
