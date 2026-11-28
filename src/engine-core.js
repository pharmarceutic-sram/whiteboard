/* =========================================================================
 * 白板 · 核心引擎
 * 数据模型 / 视图变换 / 渲染 / 历史
 * ========================================================================= */
(function () {
'use strict';

/* ------------------------------ 基础常量 ------------------------------ */
const MIN_SCALE = 0.06;
const MAX_SCALE = 16;
const HISTORY_LIMIT = 60;
const PAPER = '#ffffff';

const NOTE_COLORS = ['#fff5b8', '#ffd9e2', '#cfe8ff', '#d4f4d2', '#e8dcff', '#ffe2c4', '#ffd9d0', '#d8f2ef'];
/* 25 色书写色板: 灰阶 / 暖 / 冷 / 蓝紫 / 棕粉 */
const PALETTE = [
  '#000000', '#2b2f36', '#5b6370', '#8b939e', '#ffffff',
  '#e5484d', '#f76808', '#f5b400', '#facc15', '#ff8fab',
  '#166534', '#46a758', '#12a594', '#14b8a6', '#84cc16',
  '#0ea5e9', '#3b82f6', '#4f6ef7', '#6366f1', '#8b5cf6',
  '#a0522d', '#92400e', '#d6336c', '#ec4899', '#78716c',
];
/* 荧光笔色板 */
const MARKER_PALETTE = [
  '#ffe066', '#ffb3c7', '#a8d8ff', '#b9f0c0', '#ffc9a8', '#d9b8ff',
  '#ffe9a8', '#c7f0e8', '#f9a8d4', '#bfdbfe', '#bbf7d0', '#ddd6fe',
];

/* ------------------------------ 全局状态 ------------------------------ */
let uid = 0;
function newId() { return (Date.now().toString(36) + '-' + (++uid).toString(36) + '-' + Math.random().toString(36).slice(2, 7)); }

/** 文档 */
const doc = {
  version: 1,
  name: '未命名白板',
  pages: [],
  cur: 0,
};

/** 视图: 世界 → 屏幕  sx = wx*scale + tx */
const view = { tx: 0, ty: 0, scale: 1 };

/** 当前工具状态 */
const tools = {
  active: 'pen',
  pen: { color: '#000000', width: 4, ps: 0.55, sp: 0.45, style: 'round' },
  marker: { color: '#ffe066', width: 14 },
  eraser: { width: 24 },
  text: { size: 22, color: '#1f2328' },
  note: { color: NOTE_COLORS[0] },
};

/**
 * 压感强度 → 线宽比例。
 * strength 0  : 几乎不随压力变化(均匀,适合速记)
 * strength 0.5: 温和变化(默认)
 * strength 1  : 下笔很细、用力很粗(适合书法/素描)
 * @param {number} p 压力 0..1
 * @param {number} strength 0..1
 */
function pressureWidthRatio(p, strength) {
  const s = Math.max(0, Math.min(1, typeof strength === 'number' ? strength : 0.5));
  const pp = p < 0 ? 0 : (p > 1 ? 1 : p);
  const minR = 0.95 + (0.30 - 0.95) * s;   // 轻压时的最小宽度比例(不下探太多, 免得太瘦)
  const gamma = 1.0 + 1.05 * s;            // 曲线陡峭度
  return minR + (1 - minR) * Math.pow(pp, gamma);
}

/** 运行时(不持久化) */
const rt = {
  selection: new Set(),      // item id
  stroke: null,              // 正在绘制的笔迹
  lasso: null,               // 正在框选的自由曲线(屏幕坐标数组)
  marquee: null,             // 橡皮/选择框
  drag: null,                // 拖拽状态
  pan: null,                 // 平移状态
  pointers: new Map(),       // 活跃指针
  hover: null,
  editing: null,             // 正在编辑的 item
  pinch: null,
  spaceDown: false,
  ctrlDown: false,
  fullRender: false,         // 导出时置 true: 关闭视野裁剪
  editingItem: null,
  barrel: false,             // 触控笔侧键是否按住
  barrelErase: false,        // 侧键临时橡皮是否生效
  barrelLatch: false,        // 该设备不上报侧键持续状态时: 锁定到抬笔再恢复
  barrelEnterAt: 0,
  press: null,               // 压力平滑的中间状态
};

/** 历史 */
const hist = { undo: [], redo: [], lastKey: '' };

/* ------------------------------ DOM ------------------------------ */
const $ = (s) => document.querySelector(s);
const stage = $('#stage');
const cvsBase = $('#base');
const cvsLive = $('#live');
const ctxBase = cvsBase.getContext('2d', { alpha: false });
const ctxLive = cvsLive.getContext('2d');
let W = 0, H = 0, DPR = 1;

/* ------------------------------ 小工具 ------------------------------ */
const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

function toast(msg, ms = 1500) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), ms);
}

function page() { return doc.pages[doc.cur]; }
function items() { const p = page(); return p ? p.items : []; }

function toWorld(sx, sy) { return { x: (sx - view.tx) / view.scale, y: (sy - view.ty) / view.scale }; }
function viewRect() {
  return { x: -view.tx / view.scale, y: -view.ty / view.scale, w: W / view.scale, h: H / view.scale };
}

/* 圆角矩形 */
function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* 点到线段距离 */
function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = t < 0 ? 0 : (t > 1 ? 1 : t);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/* 点在多边形内(射线法) */
function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

/* ------------------------------ 包围盒 ------------------------------ */
const bboxCache = new WeakMap();

function itemBBox(it) {
  let bb = bboxCache.get(it);
  if (bb) return bb;
  if (it.t === 's') {
    const p = it.pts, n = p.length;
    if (!n) { bb = { x: 0, y: 0, w: 0, h: 0 }; }
    else {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < n; i += 3) {
        const x = p[i], y = p[i + 1];
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      const pad = it.w * (it.tool === 'marker' ? 1.1 : 0.5) + 2;
      bb = { x: x0 - pad, y: y0 - pad, w: (x1 - x0) + pad * 2, h: (y1 - y0) + pad * 2 };
    }
  } else {
    bb = { x: it.x, y: it.y, w: it.w, h: it.h };
  }
  bboxCache.set(it, bb);
  return bb;
}
function invalidateBBox(it) { bboxCache.delete(it); }

function unionBBox(list) {
  if (!list.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const it of list) {
    const b = itemBBox(it);
    if (b.x < x0) x0 = b.x; if (b.y < y0) y0 = b.y;
    if (b.x + b.w > x1) x1 = b.x + b.w; if (b.y + b.h > y1) y1 = b.y + b.h;
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/* ------------------------------ 渲染调度 ------------------------------ */
let needBase = true, needLive = true, rafId = 0;

function requestRender() {
  if (rafId) return;
  rafId = requestAnimationFrame(() => { rafId = 0; paint(); });
}
function invalidateAll() { needBase = needLive = true; requestRender(); }
function invalidateBase() { needBase = true; requestRender(); }
function invalidateLive() { needLive = true; requestRender(); }

function paint() {
  if (needBase) { drawBase(); needBase = false; }
  if (needLive) { drawLive(); needLive = false; }
}

/* ------------------------------ 画布尺寸 ------------------------------ */
function resizeCanvas() {
  DPR = clamp(window.devicePixelRatio || 1, 1, 3);
  const nw = stage.clientWidth || window.innerWidth;
  const nh = stage.clientHeight || window.innerHeight;
  const first = W === 0;
  W = nw; H = nh;
  for (const c of [cvsBase, cvsLive]) {
    c.width = Math.max(1, Math.round(W * DPR));
    c.height = Math.max(1, Math.round(H * DPR));
    c.style.width = W + 'px';
    c.style.height = H + 'px';
  }
  if (first) { view.tx = W / 2; view.ty = H / 2; }
  invalidateAll();
}

/* ------------------------------ 背景 ------------------------------ */
const THEME_LIGHT = { bg: PAPER, line: '#eceff3', lineStrong: '#dfe3e9', text: '#9aa0a6', dark: false };

function drawBackground(ctx) {
  const p = page();
  const type = (p && p.bg) || 'blank';
  ctx.save();
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
  if (!window.WB_BG || typeof window.WB_BG.draw !== 'function') {
    if (type === 'blank') return;
    // 兜底: 简单网格
    ctx.save();
    ctx.strokeStyle = '#eceff3'; ctx.lineWidth = 1;
    let step = 24 * view.scale;
    while (step < 8) step *= 2;
    for (let x = ((view.tx % step) + step) % step; x < W; x += step) {
      ctx.beginPath(); ctx.moveTo(Math.round(x) + .5, 0); ctx.lineTo(Math.round(x) + .5, H); ctx.stroke();
    }
    for (let y = ((view.ty % step) + step) % step; y < H; y += step) {
      ctx.beginPath(); ctx.moveTo(0, Math.round(y) + .5); ctx.lineTo(W, Math.round(y) + .5); ctx.stroke();
    }
    ctx.restore();
    return;
  }
  window.WB_BG.draw(ctx, {
    type, width: W, height: H, theme: THEME_LIGHT,
    view: { tx: view.tx, ty: view.ty, scale: view.scale },
  });
}

/* ------------------------------ 图片缓存 ------------------------------ */
const imgCache = new Map();
function getImage(src) {
  let im = imgCache.get(src);
  if (im) return im.complete && im.naturalWidth ? im : null;
  im = new Image();
  im.onload = () => invalidateAll();
  im.src = src;
  imgCache.set(src, im);
  return null;
}

/* ------------------------------ 笔迹几何 ------------------------------ */

/**
 * 计算笔迹的屏幕采样点与每点半径。
 * canvas 渲染和 SVG 导出都基于这份数据, 保证两边一致。
 *
 * @param {object} s   笔迹 item
 * @param {number} sc  view.scale
 * @param {number} tx  view.tx
 * @param {number} ty  view.ty
 * @param {boolean} cull 是否按当前视口裁剪
 * @returns {{sx:number[], sy:number[], radii:Float32Array, alpha:number, color:string}|null}
 */
function strokeSamples(s, sc, tx, ty, cull) {
  const pts = s.pts, n = pts.length / 3;
  if (!n) return null;
  const isMarker = s.tool === 'marker';

  // ---- 屏幕坐标 + 过滤过密点 ----
  const sx = [], sy = [], pr = [];
  let lx = NaN, ly = NaN;
  for (let i = 0; i < n; i++) {
    const x = pts[i * 3] * sc + tx;
    const y = pts[i * 3 + 1] * sc + ty;
    if (cull && (x < -200 || y < -200 || x > W + 200 || y > H + 200)) {
      if (sx.length && i < n - 1) continue;
    }
    if (i > 0 && i < n - 1 && Math.hypot(x - lx, y - ly) < 0.75) continue;
    sx.push(x); sy.push(y); pr.push(pts[i * 3 + 2]);
    lx = x; ly = y;
  }
  const m = sx.length;
  if (!m) return null;

  const alpha = isMarker ? 0.34 : 1;
  const baseW = Math.max(0.7, s.w * (isMarker ? 2.4 : 1) * sc);
  const half = Math.max(0.35, baseW / 2);
  const radii = new Float32Array(m);

  if (isMarker) {
    for (let i = 0; i < m; i++) radii[i] = half;
  } else {
    const strength = (typeof s.ps === 'number') ? s.ps : 0.5;
    const spAmp = (typeof s.sp === 'number') ? s.sp : 0;
    const hard = (s.st === 'wei');

    // 速度 = 相邻点距, 窗口平滑
    const speeds = new Float32Array(m);
    for (let i = 1; i < m; i++) speeds[i] = Math.hypot(sx[i] - sx[i - 1], sy[i] - sy[i - 1]);
    speeds[0] = speeds[1] || 0;
    const ss = new Float32Array(m);
    for (let i = 0; i < m; i++) {
      let a = 0, c = 0;
      for (let k = i - 2; k <= i + 2; k++) {
        if (k >= 0 && k < m) { a += speeds[k]; c++; }
      }
      ss[i] = a / c;
    }

    for (let i = 0; i < m; i++) {
      let v = (ss[i] - 0.7) / 5.2;
      v = v < 0 ? 0 : (v > 1 ? 1 : v);
      const sf = 1 - 0.52 * spAmp * v;
      radii[i] = half * pressureWidthRatio(pr[i], strength) * sf;
    }

    // 半径再平滑一次: 压掉笔压抖动, 否则边缘会一格一格
    const rs = new Float32Array(m);
    for (let i = 0; i < m; i++) {
      let a = 0, c = 0;
      for (let k = i - 3; k <= i + 3; k++) {
        if (k >= 0 && k < m) { a += radii[k]; c++; }
      }
      rs[i] = a / c;
    }
    for (let i = 0; i < m; i++) radii[i] = rs[i];

    // 端点收束: 起笔略钝, 收笔收细(避免收笔留一大坨墨)
    const tp = hard
      ? Math.max(1, Math.min(Math.floor(m * 0.14), 22))
      : Math.max(1, Math.min(Math.floor(m * 0.08), 12));
    const startK = hard ? 0.28 : 0.80;
    const endK = hard ? 0.28 : 0.50;
    for (let i = 0; i < tp; i++) {
      const e = (i + 1) / (tp + 1);
      radii[i] *= startK + (1 - startK) * e * e;
      const j = m - 1 - i;
      if (j > i) radii[j] *= endK + (1 - endK) * e * e;
    }
  }

  return { sx, sy, radii, alpha, color: s.c };
}

/** 命令流 → Path2D */
function cmdsToPath(cmds) {
  const p = new Path2D();
  for (let i = 0; i < cmds.length; i++) {
    const c = cmds[i];
    switch (c[0]) {
      case 'M': p.moveTo(c[1], c[2]); break;
      case 'L': p.lineTo(c[1], c[2]); break;
      case 'Q': p.quadraticCurveTo(c[1], c[2], c[3], c[4]); break;
      case 'C': p.bezierCurveTo(c[1], c[2], c[3], c[4], c[5], c[6]); break;
      case 'Z': p.closePath(); break;
    }
  }
  return p;
}

/** 魏碑轮廓: 直线连接 + 平头(不用曲线, 所以是硬边) */
function weiOutline(g) {
  const { sx, sy, radii } = g;
  const m = sx.length;
  const Lx = [], Ly = [], Rx = [], Ry = [];
  for (let i = 0; i < m; i++) {
    let dx, dy;
    if (i === 0) { dx = sx[1] - sx[0]; dy = sy[1] - sy[0]; }
    else if (i === m - 1) { dx = sx[m - 1] - sx[m - 2]; dy = sy[m - 1] - sy[m - 2]; }
    else { dx = sx[i + 1] - sx[i - 1]; dy = sy[i + 1] - sy[i - 1]; }
    const len = Math.hypot(dx, dy);
    let nx = 0, ny = 0;
    if (len > 1e-6) { nx = -dy / len; ny = dx / len; }
    const r = Math.max(0.12, radii[i]);
    Lx.push(sx[i] + nx * r); Ly.push(sy[i] + ny * r);
    Rx.push(sx[i] - nx * r); Ry.push(sy[i] - ny * r);
  }
  const cmds = [];
  for (let i = 0; i < m; i++) cmds.push([i === 0 ? 'M' : 'L', Lx[i], Ly[i]]);
  cmds.push(['L', Rx[m - 1], Ry[m - 1]]);
  for (let i = m - 1; i >= 0; i--) cmds.push(['L', Rx[i], Ry[i]]);
  cmds.push(['Z']);
  return cmds;
}

/**
 * 画一条笔迹。
 *
 * 圆润风格用**分段圆头描边**: 相邻两点之间画一段曲线, 线宽随点变化,
 * 端点的圆帽互相覆盖形成连续笔迹。这样不会像轮廓填充那样在急转弯处
 * 自交、被 nonzero 规则挖出空洞。
 */
function drawStroke(ctx, s) {
  const g = strokeSamples(s, view.scale, view.tx, view.ty, !rt.fullRender);
  if (!g) return;
  const sx = g.sx, sy = g.sy, radii = g.radii;
  const m = sx.length;

  ctx.save();
  ctx.strokeStyle = g.color;
  ctx.fillStyle = g.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = g.alpha;

  if (m === 1) {
    ctx.beginPath();
    ctx.arc(sx[0], sy[0], Math.max(0.4, radii[0]), 0, 6.2832);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (s.st === 'wei') {
    ctx.fill(cmdsToPath(weiOutline(g)), 'nonzero');
    ctx.restore();
    return;
  }

  // ---- 圆润: 分段描边 ----
  let px = sx[0], py = sy[0];
  for (let i = 1; i < m; i++) {
    const w = Math.max(0.45, radii[i - 1] + radii[i]);
    ctx.beginPath();
    ctx.moveTo(px, py);
    if (i < m - 1) {
      const mx = (sx[i] + sx[i + 1]) * 0.5;
      const my = (sy[i] + sy[i + 1]) * 0.5;
      ctx.quadraticCurveTo(sx[i], sy[i], mx, my);
      px = mx; py = my;
    } else {
      ctx.lineTo(sx[i], sy[i]);
      px = sx[i]; py = sy[i];
    }
    ctx.lineWidth = w;
    ctx.stroke();
  }

  ctx.restore();
}

/* ------------------------------ 文字排版 ------------------------------ */
function wrapLines(ctx, text, maxW) {
  const out = [];
  const paras = String(text).split('\n');
  for (const para of paras) {
    if (para === '') { out.push(''); continue; }
    let line = '';
    for (const ch of para) {
      const test = line + ch;
      if (ctx.measureText(test).width > maxW && line) { out.push(line); line = ch; }
      else line = test;
    }
    out.push(line);
  }
  return out;
}

function drawNote(ctx, it) {
  const sc = view.scale;
  const x = it.x * sc + view.tx, y = it.y * sc + view.ty;
  const w = it.w * sc, h = it.h * sc;
  if (!rt.fullRender && (x > W || y > H || x + w < 0 || y + h < 0)) return;
  ctx.save();
  // 阴影
  ctx.shadowColor = 'rgba(16,24,40,.14)';
  ctx.shadowBlur = 10 * Math.min(sc, 1.4);
  ctx.shadowOffsetY = 3 * Math.min(sc, 1.4);
  ctx.fillStyle = it.c;
  roundRect(ctx, x, y, w, h, 4 * sc);
  ctx.fill();
  ctx.restore();

  if (it.text) {
    ctx.save();
    const fs = it.fs * sc;
    ctx.font = `500 ${fs}px -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif`;
    ctx.fillStyle = '#2c3038';
    ctx.textBaseline = 'top';
    const pad = 10 * sc;
    const inner = Math.max(8, w - pad * 2);
    if (fs > 3.4) {
      const lines = wrapLines(ctx, it.text, inner);
      const lh = fs * 1.32;
      let ty = y + pad;
      for (const ln of lines) {
        if (ty > y + h) break;
        ctx.fillText(ln, x + pad, ty);
        ty += lh;
      }
    }
    ctx.restore();
  }
  if (it === rt.editingItem) {
    ctx.save();
    ctx.strokeStyle = '#4f6ef7'; ctx.lineWidth = 2;
    roundRect(ctx, x - 1, y - 1, w + 2, h + 2, 5 * sc);
    ctx.stroke();
    ctx.restore();
  }
}

function drawText(ctx, it) {
  const sc = view.scale;
  const x = it.x * sc + view.tx, y = it.y * sc + view.ty;
  const w = it.w * sc;
  if (!rt.fullRender && (x > W + 400 || y > H + 400 || x + w < -400 || y < -400)) return;
  const fs = it.fs * sc;
  if (fs < 1.6) return;
  ctx.save();
  ctx.font = `500 ${fs}px -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif`;
  ctx.fillStyle = it.c || '#1f2328';
  ctx.textBaseline = 'top';
  const lines = wrapLines(ctx, it.text || '', Math.max(10, w));
  const lh = fs * 1.34;
  let ty = y;
  for (const ln of lines) {
    if (ty > H + lh) break;
    ctx.fillText(ln, x, ty);
    ty += lh;
  }
  ctx.restore();
}

function drawImageItem(ctx, it) {
  const im = getImage(it.src);
  const sc = view.scale;
  const x = it.x * sc + view.tx, y = it.y * sc + view.ty;
  const w = it.w * sc, h = it.h * sc;
  if (!rt.fullRender && (x > W || y > H || x + w < 0 || y + h < 0)) return;
  if (!im) {
    ctx.save();
    ctx.fillStyle = '#eef1f6';
    roundRect(ctx, x, y, w, h, 4 * Math.min(sc, 1));
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(im, x, y, w, h);
  ctx.restore();
}

function drawItem(ctx, it) {
  switch (it.t) {
    case 's': drawStroke(ctx, it); break;
    case 'n': drawNote(ctx, it); break;
    case 'tx': drawText(ctx, it); break;
    case 'i': drawImageItem(ctx, it); break;
  }
}

/* ------------------------------ 绘制基底层 ------------------------------ */
function drawBase() {
  ctxBase.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctxBase.clearRect(0, 0, W, H);
  drawBackground(ctxBase);

  const vr = viewRect();
  const pad = 40 / view.scale;
  const list = items();
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    if (it === rt.stroke) continue;
    const b = itemBBox(it);
    if (b.x + b.w < vr.x - pad || b.x > vr.x + vr.w + pad) continue;
    if (b.y + b.h < vr.y - pad || b.y > vr.y + vr.h + pad) continue;
    drawItem(ctxBase, it);
  }
}

/* ------------------------------ 绘制交互层 ------------------------------ */
function drawLive() {
  ctxLive.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctxLive.clearRect(0, 0, W, H);

  // 正在画的笔迹
  if (rt.stroke) drawStroke(ctxLive, rt.stroke);

  // 选中高亮
  if (rt.selection.size) {
    const sel = items().filter(it => rt.selection.has(it.id));
    const bb = unionBBox(sel);
    if (bb) {
      const sc = view.scale;
      ctxLive.save();
      ctxLive.strokeStyle = '#4f6ef7';
      ctxLive.lineWidth = 1.5;
      ctxLive.setLineDash([5, 4]);
      const x = bb.x * sc + view.tx, y = bb.y * sc + view.ty;
      ctxLive.strokeRect(Math.round(x) - .5, Math.round(y) - .5, Math.round(bb.w * sc), Math.round(bb.h * sc));
      ctxLive.restore();
      // 单个 item 的细框
      if (rt.selection.size > 1) {
        ctxLive.save();
        ctxLive.strokeStyle = 'rgba(79,110,247,.4)';
        ctxLive.lineWidth = 1;
        for (const it of sel) {
          const b = itemBBox(it);
          ctxLive.strokeRect(b.x * sc + view.tx, b.y * sc + view.ty, b.w * sc, b.h * sc);
        }
        ctxLive.restore();
      }
    }
  }

  // 套索框
  if (rt.lasso && rt.lasso.length > 1) {
    ctxLive.save();
    ctxLive.strokeStyle = '#4f6ef7';
    ctxLive.lineWidth = 1.5;
    ctxLive.setLineDash([6, 4]);
    ctxLive.beginPath();
    ctxLive.moveTo(rt.lasso[0].x, rt.lasso[0].y);
    for (let i = 1; i < rt.lasso.length; i++) ctxLive.lineTo(rt.lasso[i].x, rt.lasso[i].y);
    ctxLive.stroke();
    ctxLive.setLineDash([]);
    ctxLive.fillStyle = 'rgba(79,110,247,.07)';
    ctxLive.closePath();
    ctxLive.fill();
    ctxLive.restore();
  }

  // 橡皮圈
  if (rt.marquee) {
    const m = rt.marquee;
    ctxLive.save();
    ctxLive.strokeStyle = 'rgba(120,128,140,.8)';
    ctxLive.fillStyle = 'rgba(120,128,140,.10)';
    ctxLive.lineWidth = 1.2;
    ctxLive.beginPath();
    ctxLive.arc(m.x, m.y, m.r, 0, 6.2832);
    ctxLive.fill();
    ctxLive.stroke();
    ctxLive.restore();
  }
}

/* ------------------------------ 历史 ------------------------------ */
function snapshotSerializable() {
  return {
    v: doc.version,
    name: doc.name,
    cur: doc.cur,
    pages: doc.pages.map(p => ({ id: p.id, bg: p.bg, items: p.items.map(serializeItem) })),
  };
}
function serializeItem(it) {
  switch (it.t) {
    case 's': return { t: 's', id: it.id, tool: it.tool, c: it.c, w: it.w, ps: it.ps, sp: it.sp, st: it.st, pts: it.pts.slice() };
    case 'n': return { t: 'n', id: it.id, x: it.x, y: it.y, w: it.w, h: it.h, c: it.c, text: it.text, fs: it.fs };
    case 'tx': return { t: 'tx', id: it.id, x: it.x, y: it.y, w: it.w, text: it.text, fs: it.fs, c: it.c };
    case 'i': return { t: 'i', id: it.id, x: it.x, y: it.y, w: it.w, h: it.h, src: it.src };
  }
  return null;
}
function hydrateItem(o) {
  const it = Object.assign({}, o);
  if (it.t === 's') it.pts = Array.from(o.pts);
  return it;
}

function snapshot() {
  return JSON.stringify(snapshotSerializable());
}

function restore(snapStr) {
  const o = JSON.parse(snapStr);
  doc.name = o.name;
  doc.cur = clamp(o.cur, 0, o.pages.length - 1);
  doc.pages = o.pages.map(p => ({ id: p.id, bg: p.bg, items: p.items.map(hydrateItem) }));
  rt.selection.clear();
  rt.stroke = null;
  bboxCacheCleanup();
  invalidateAll();
  if (window.WB_UI && WB_UI.syncPageBar) WB_UI.syncPageBar();
  if (window.WB_STORE && WB_STORE.scheduleSave) WB_STORE.scheduleSave();
}

function bboxCacheCleanup() { /* WeakMap 自动回收 */ }

/**
 * 记录一次已经完成的变更:把"变更前"的快照压入撤销栈。
 * 与 commitChange() 保持同一语义(栈里一律存变更前状态)。
 */
function pushHistory(force) {
  const s = snapshot();
  if (s === hist.lastKey) return;
  if (hist.lastKey) {
    hist.undo.push(hist.lastKey);
    if (hist.undo.length > HISTORY_LIMIT) hist.undo.shift();
  }
  hist.lastKey = s;
  hist.redo.length = 0;
  updateUndoButtons();
  if (window.WB_STORE && WB_STORE.scheduleSave) WB_STORE.scheduleSave();
}

function undo() {
  if (!hist.undo.length) { toast('没有可撤销的操作'); return; }
  const cur = snapshot();
  const prev = hist.undo.pop();
  hist.redo.push(cur);
  hist.lastKey = prev;
  restore(prev);
  updateUndoButtons();
  toast('已撤销');
}

function redo() {
  if (!hist.redo.length) { toast('没有可重做的操作'); return; }
  const cur = snapshot();
  const next = hist.redo.pop();
  hist.undo.push(cur);
  hist.lastKey = next;
  restore(next);
  updateUndoButtons();
}

function updateUndoButtons() {
  const u = $('#btnUndo'), r = $('#btnRedo');
  if (u) u.disabled = !hist.undo.length;
  if (r) r.disabled = !hist.redo.length;
}

/* 导出给后续模块 */
window.WB_CORE = {
  doc, view, tools, rt, hist, NOTE_COLORS, PALETTE, MARKER_PALETTE,
  MIN_SCALE, MAX_SCALE, PAPER,
  $, stage, cvsBase, cvsLive, ctxBase, ctxLive,
  get W() { return W; }, get H() { return H; }, get DPR() { return DPR; },
  clamp, lerp, toast, page, items, toWorld, viewRect, roundRect, distToSeg, pointInPoly,
  pressureWidthRatio,
  itemBBox, invalidateBBox, unionBBox, invalidateAll, invalidateBase, invalidateLive, requestRender,
  resizeCanvas, drawBase, drawLive, drawStroke, drawItem, drawNote, drawText, wrapLines, getImage,
  strokeSamples, weiOutline, cmdsToPath,
  drawBackground, pushHistory, undo, redo, updateUndoButtons, snapshot, restore, snapshotSerializable,
  serializeItem, hydrateItem, newId, imgCache,
};
})();
