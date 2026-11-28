// 验证: 圆头收笔 + SVG 导出 + 橡皮菜单清屏
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, 'dist', '白板.html');
const out = path.join(root, 'dist', '_v3.html');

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

  var tries=0;
  function waitBoot(){
    tries++;
    if (window.__wbReady && window.WB_CORE) { run().catch(function(e){ rec('run:'+e.message + '|' + String(e.stack||'').split('\\n')[1]); }); return; }
    if (tries>150) { rec('boot timeout'); return; }
    setTimeout(waitBoot, 40);
  }

  async function run(){
    C = WB_CORE; I = WB_INPUT; st = document.getElementById('stage');
    C.view.scale = 1; C.view.tx = st.clientWidth/2; C.view.ty = st.clientHeight/2;
    I.setTool('pen');
    its().length = 0;

    /* ---------- A. 采样与半径 ---------- */
    var g = C.strokeSamples({
      t:'s', tool:'pen', c:'#000', w:20, ps:0.5, sp:0, st:'round',
      pts: [40,60,1, 140,60,1, 240,60,1]
    }, 1, 0, 0, false);
    attr('a_pts', g.sx.length);
    attr('a_mid_radius', Math.round(g.radii[1] * 10) / 10);
    var lastR = g.radii[g.radii.length - 1];
    attr('a_end_ratio', Math.round(lastR / g.radii[1] * 100) / 100);
    attr('a_end_thinner', lastR < g.radii[1] * 0.9 ? 'yes' : 'no');
    attr('a_start_ratio', Math.round(g.radii[0] / g.radii[1] * 100) / 100);

    /* ---------- B. 画一条真实笔迹, 检查末端不是方形 ---------- */
    st.dispatchEvent(pev('pointerdown', 300, 300, {id:1, pressure:0.8, buttons:1}));
    for (var k=1;k<=25;k++) st.dispatchEvent(pev('pointermove', 300+k*18, 300+Math.sin(k/5)*40, {id:1, pressure:0.8, buttons:1}));
    st.dispatchEvent(pev('pointerup', 750, 300, {id:1, pressure:0, buttons:0}));
    attr('b_stroke', its().filter(function(x){return x.t==='s';}).length);

    /* ---------- C. SVG 导出 ---------- */
    // 加一个便签和文字, 保证各类元素都覆盖
    its().push({ t:'n', id:'n1', x:-300, y:-260, w:180, h:120, c:'#fff5b8', fs:16, text:'便签测试\\n第二行' });
    its().push({ t:'tx', id:'t1', x:-300, y:20, w:260, fs:20, c:'#1b5e20', text:'矢量文字 ABC' });
    C.invalidateAll();
    await sleep(120);

    var svg = WB_UI.buildSVG();
    attr('c_svg_len', svg ? svg.length : 0);
    attr('c_has_svg_tag', svg && svg.indexOf('<svg') === 0 || (svg && svg.indexOf('<svg') > 0));
    attr('c_paths', svg ? (svg.match(/<path/g) || []).length : 0);
    attr('c_rects', svg ? (svg.match(/<rect/g) || []).length : 0);
    attr('c_texts', svg ? (svg.match(/<text/g) || []).length : 0);
    attr('c_tspans', svg ? (svg.match(/<tspan/g) || []).length : 0);
    attr('c_has_viewbox', svg ? /viewBox="0 0 \\d+ \\d+"/.test(svg) : false);

    // 用 <img> 加载验证 SVG 是否合法
    var ok = await new Promise(function(res){
      var im = new Image();
      im.onload = function(){ res('ok:' + im.naturalWidth + 'x' + im.naturalHeight); };
      im.onerror = function(){ res('error'); };
      im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      setTimeout(function(){ res('timeout'); }, 2500);
    });
    attr('c_svg_render', ok);

    /* ---------- D. 橡皮菜单 + 清屏 ---------- */
    // 清屏前先记数量
    var before = its().length;
    WB_UI.clearCurrentPage();
    attr('d_before', before);
    attr('d_after_clear', its().length);
    // 应可撤销
    C.undo();
    attr('d_after_undo', its().length);

    // 橡皮面板
    WB_UI.syncEraserPanel();
    var er = document.getElementById('erRange');
    attr('d_er_slider', er ? er.value : 'none');
    er.value = '30';
    er.dispatchEvent(new Event('input', {bubbles:true}));
    attr('d_er_applied', Math.round(C.tools.eraser.width));
    // 二次点击橡皮按钮应弹出面板
    I.setTool('eraser');
    document.querySelector('#toolbar [data-tool="eraser"]').click();
    await sleep(80);
    var pop = document.getElementById('popEraser');
    attr('d_pop_shown', pop.classList.contains('show'));
    attr('d_pop_has_clear', !!document.getElementById('erClearPage'));

    /* ---------- E. 三种笔刷风格 ---------- */
    WB_UI.syncPenPanel();
    var stBtn = document.querySelector('#styleRow button[data-style="wei"]');
    stBtn.click();
    attr('e_style', C.tools.pen.style);
    attr('e_style_on', stBtn.classList.contains('on'));

    function maxXof(g) {
      var mx = -1e9;
      for (var i = 0; i < g.cmds.length; i++) {
        var c = g.cmds[i];
        if (c[0] === 'Z') continue;
        for (var k = 1; k < c.length; k += 2) if (c[k] > mx) mx = c[k];
      }
      return Math.round(mx);
    }
    function hasCurve(g) {
      for (var i = 0; i < g.cmds.length; i++) {
        if (g.cmds[i][0] === 'C' || g.cmds[i][0] === 'Q') return true;
      }
      return false;
    }

    var wei = C.weiOutline(C.strokeSamples({ t:'s', tool:'pen', c:'#000', w:10, ps:0.5, sp:0, st:'wei', pts:[40,60,1, 140,60,1, 240,60,1] }, 1, 0, 0, false));
    var rnd = C.strokeSamples({ t:'s', tool:'pen', c:'#000', w:10, ps:0.5, sp:0, st:'round', pts:[40,60,1, 140,60,1, 240,60,1] }, 1, 0, 0, false);

    var allStraight = true;
    for (var si = 0; si < wei.length; si++) {
      var sc = wei[si][0];
      if (sc !== 'M' && sc !== 'L' && sc !== 'Z') allStraight = false;
    }
    attr('e_wei_straight', allStraight);
    attr('e_wei_cmds', wei.length);
    attr('e_round_pts', rnd.sx.length);
    attr('e_no_fountain_btn', document.querySelectorAll('#styleRow button').length);

    C.tools.pen.style = 'round';
    WB_UI.syncPenPanel();

    attr('data-done','1');
  }
  waitBoot();
})();
</script>
`;

html = html.replace('</head>', probe + '</head>');
fs.writeFileSync(out, html, 'utf8');
console.log('v3 probe -> ' + out);
