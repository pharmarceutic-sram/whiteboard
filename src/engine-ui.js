/* =========================================================================
 * 白板 · 界面 / 存储 / 导出
 * ========================================================================= */
(function () {
'use strict';

const C = window.WB_CORE;
const I = window.WB_INPUT;
const {
  doc, view, tools, rt, hist, NOTE_COLORS, PALETTE, MARKER_PALETTE,
  $, stage, clamp, toast, page, items, itemBBox, unionBBox, invalidateAll,
  invalidateBase, invalidateLive, newId, drawItem, wrapLines, snapshotSerializable,
  hydrateItem, pushHistory, updateUndoButtons,
} = C;

/* 与 core 保持一致的浅色主题 */
const THEME = { bg: '#ffffff', line: '#eceff3', lineStrong: '#dfe3e9', text: '#9aa0a6', dark: false };

/* ---------------------------------------------------------------- 弹出层管理 */
let openPop = null;
let openAnchor = null;

function showPop(pop, anchor) {
  if (openPop === pop) { hidePops(); return; }
  hidePops();
  pop.classList.add('show');
  const r = anchor.getBoundingClientRect();
  const pr = pop.getBoundingClientRect();
  let left = r.left + r.width / 2 - pr.width / 2;
  left = clamp(left, 8, Math.max(8, innerWidth - pr.width - 8));
  let top = r.bottom + 8;
  if (top + pr.height > innerHeight - 8) {
    top = Math.max(8, r.top - pr.height - 8);
  }
  pop.style.left = Math.round(left) + 'px';
  pop.style.top = Math.round(top) + 'px';
  openPop = pop; openAnchor = anchor;
}
function hidePops() {
  document.querySelectorAll('.pop.show').forEach(p => p.classList.remove('show'));
  openPop = null; openAnchor = null;
}
document.addEventListener('pointerdown', (e) => {
  if (!openPop) return;
  if (openPop.contains(e.target) || (openAnchor && openAnchor.contains(e.target))) return;
  hidePops();
}, true);

/* ---------------------------------------------------------------- 工具栏同步 */
const W_MIN = 1, W_MAX = 20;
/** 滑杆位置(0-100) → 线宽。平方映射: 细笔占大半轨道, 方便微调 */
function sliderToWidth(sv) {
  const t = Math.max(0, Math.min(100, sv)) / 100;
  return W_MIN + t * t * (W_MAX - W_MIN);
}
function widthToSlider(w) {
  const t = Math.max(0, Math.min(1, (w - W_MIN) / (W_MAX - W_MIN)));
  return Math.round(Math.sqrt(t) * 100);
}

function currentConf() {
  if (tools.active === 'marker') return tools.marker;
  return tools.pen;
}

function syncToolbar() {
  document.querySelectorAll('#toolbar [data-tool]').forEach(b => {
    b.classList.toggle('on', b.dataset.tool === tools.active);
  });
  const conf = currentConf();
  const dot = $('#colorDot');
  if (dot) dot.style.background = conf.color;
  const range = $('#widthRange');
  if (range) {
    const v = tools.active === 'eraser' ? tools.eraser.width : conf.width;
    const sv = widthToSlider(v);
    range.value = sv;
    range.style.setProperty('--p', sv + '%');
    const pv = $('#widthPreview');
    const d = clamp(v * 0.62, 2, 13);
    if (pv) { pv.style.width = d + 'px'; pv.style.height = d + 'px'; pv.style.background = conf.color; }
    const num = $('#widthNum');
    if (num) num.textContent = String(Math.round(v * 2) / 2);
  }
  $('#btnImage').classList.toggle('on', false);
  updateUndoButtons();
  syncSelectionBar();
}

function applyPenColor(c) {
  if (tools.active === 'marker') {
    tools.marker.color = c;
  } else {
    tools.pen.color = c;
    if (tools.active === 'text') tools.text.color = c;
  }
  if (tools.active !== 'marker' && tools.active !== 'pen' && tools.active !== 'text') I.setTool('pen');
  syncToolbar();
}

function buildSwatches(forMarker) {
  const wrap = $('#swatches');
  const list = (forMarker ? MARKER_PALETTE : PALETTE).slice();
  const cur = forMarker ? tools.marker.color : tools.pen.color;
  const lower = (s) => (s || '').toLowerCase();
  // 自定义色如果不在预设里, 单独补一个在最前面
  if (cur && !list.some(c => lower(c) === lower(cur))) list.unshift(cur);

  wrap.innerHTML = '';
  for (const c of list) {
    const b = document.createElement('button');
    b.className = 'sw';
    if (lower(c) === lower(cur)) b.classList.add('sel');
    b.innerHTML = `<i style="background:${c}"></i>`;
    b.title = c;
    b.onclick = () => {
      applyPenColor(c);
      buildSwatches(tools.active === 'marker');
      hidePops();
    };
    wrap.appendChild(b);
  }
  const cc = $('#customColor');
  if (cc) cc.value = /^#[0-9a-f]{6}$/i.test(cur || '') ? cur : '#000000';
}

/* ---------------------------------------------------------------- 背景面板 */
const BG_FALLBACK = [
  ['blank', '空白'], ['grid', '网格'], ['dots', '点阵'], ['lines', '横线'],
  ['calendar', '日历'], ['mindmap', '思维导图'], ['isometric', '等轴'],
];

function buildBgList() {
  const wrap = $('#bgList');
  wrap.innerHTML = '';
  const types = (window.WB_BG && WB_BG.types) ? WB_BG.types : BG_FALLBACK.map(x => x[0]);
  const names = (window.WB_BG && WB_BG.names) ? WB_BG.names : Object.fromEntries(BG_FALLBACK);
  const cur = page().bg || 'blank';
  for (const t of types) {
    const b = document.createElement('button');
    b.className = 'bgitem' + (t === cur ? ' sel' : '');
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 88;
    b.appendChild(cv);
    const sp = document.createElement('span');
    sp.textContent = names[t] || t;
    b.appendChild(sp);
    b.onclick = () => {
      page().bg = t;
      invalidateAll();
      pushHistory();
      buildBgList();
      hidePops();
      syncThumbsSoon();
    };
    wrap.appendChild(b);
    // 预览: 用稍深的配色,保证 64px 小格子里也能分辨模板
    const c2 = cv.getContext('2d');
    c2.fillStyle = '#fff'; c2.fillRect(0, 0, 128, 88);
    if (window.WB_BG && WB_BG.draw) {
      try {
        WB_BG.draw(c2, {
          type: t, width: 128, height: 88,
          theme: { bg: '#ffffff', line: '#dbe0e7', lineStrong: '#c2c9d3', text: '#9aa0a6', dark: false },
          view: { tx: 64, ty: 44, scale: 0.85 },
        });
      } catch (_) {}
    }
  }
}

/* ---------------------------------------------------------------- 笔触手感面板 */
function strengthLabel(s) {
  if (s < 0.18) return '很柔和';
  if (s < 0.38) return '柔和';
  if (s < 0.62) return '中';
  if (s < 0.82) return '明显';
  return '强烈';
}

function inkLabel(s) {
  if (s <= 0.001) return '关闭';
  if (s < 0.22) return '轻微';
  if (s < 0.5) return '中';
  if (s < 0.78) return '明显';
  return '强烈';
}

function syncBarrelState() {
  const el = $('#barrelState');
  if (!el) return;
  if (rt.barrelLatch) {
    el.innerHTML = '侧键：检测到你的笔不上报持续按键，已改为<b>「抬笔后恢复」</b>。<span style="color:var(--accent-ink)">点此重置</span>';
    el.style.color = '#8a6d3b';
  } else {
    el.textContent = '侧键：按住时临时橡皮，松开恢复。';
    el.style.color = '';
  }
}

function syncPenPanel() {
  const v = Math.round((tools.pen.ps == null ? 0.5 : tools.pen.ps) * 100);
  const r = $('#psRange');
  if (r) { r.value = v; r.style.setProperty('--p', v + '%'); }
  const lab = $('#psVal');
  if (lab) lab.textContent = strengthLabel(v / 100);

  const sv = Math.round((tools.pen.sp == null ? 0.3 : tools.pen.sp) * 100);
  const sr = $('#spRange');
  if (sr) { sr.value = sv; sr.style.setProperty('--p', sv + '%'); }
  const slab = $('#spVal');
  if (slab) slab.textContent = inkLabel(sv / 100);

  const stl = tools.pen.style || 'round';
  document.querySelectorAll('#styleRow button').forEach(b => {
    b.classList.toggle('on', b.dataset.style === stl);
  });

  syncBarrelState();
}

/** 用当前强度 + 墨量实时画一条"由慢到快、由轻到重"的示范笔迹 */
function drawPenPreview() {
  if (!window.WB_CORE) return;
  const cv = $('#psPreview');
  if (!cv) return;
  const cw = 240, ch = 76, dpr = 2;
  if (cv.width !== cw * dpr || cv.height !== ch * dpr) {
    cv.width = cw * dpr;
    cv.height = ch * dpr;
  }
  const ctx = cv.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#fafbfc';
  ctx.fillRect(0, 0, cv.width, cv.height);

  // 采样点刻意不均匀: 左边密(慢)、右边疏(快), 用来体现"速度墨量"
  const pts = [];
  const N = 90;
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const t = Math.pow(u, 1.75);            // 前密后疏 = 由慢到快
    const px = 15 + t * (cw - 30);
    const py = ch * 0.52 - Math.sin(t * Math.PI) * 19 + t * 5;
    const p = 0.30 + 0.55 * Math.pow(Math.sin(t * Math.PI), 0.75);
    pts.push(px, py, p);
  }
  const item = { t: 's', tool: 'pen', c: '#24282e', w: 5.2, ps: tools.pen.ps, sp: tools.pen.sp, st: tools.pen.style, pts };

  const saved = { tx: C.view.tx, ty: C.view.ty, scale: C.view.scale };
  C.view.tx = 0; C.view.ty = 0; C.view.scale = dpr;
  try {
    C.drawStroke(ctx, item);
  } finally {
    C.view.tx = saved.tx; C.view.ty = saved.ty; C.view.scale = saved.scale;
  }

  // 标注(画布是 2 倍物理像素, 字号也要 ×2)
  ctx.fillStyle = '#98a1ad';
  ctx.font = '600 19px -apple-system,"Segoe UI","PingFang SC",sans-serif';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('慢', 22, ch * dpr - 10);
  const wt = ctx.measureText('快').width;
  ctx.fillText('快', cw * dpr - 22 - wt, ch * dpr - 10);
  ctx.textBaseline = 'top';
}

/* ---------------------------------------------------------------- 页条 / 缩略图 */
let thumbsOpen = false;
let thumbsDirty = true;
let thumbsTimer = 0;

function syncPageBar() {
  const n = doc.pages.length;
  const el = $('#pgCount');
  if (el) el.textContent = (doc.cur + 1) + ' / ' + n;
  const prev = $('#pgPrev'), next = $('#pgNext');
  if (prev) prev.disabled = doc.cur <= 0;
  if (next) next.disabled = doc.cur >= n - 1;
  if (thumbsOpen) renderThumbs();
}

function renderThumbTo(cv, pg) {
  const bw = cv.width, bh = cv.height;
  const ctx = cv.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, bw, bh);
  const bb = unionBBox(pg.items);
  const saved = { tx: view.tx, ty: view.ty, scale: view.scale };
  let sc, tx, ty;
  if (!bb || bb.w <= 0 || bb.h <= 0) {
    sc = 0.12; tx = bw / 2; ty = bh / 2;
  } else {
    sc = Math.min((bw - 14) / bb.w, (bh - 14) / bb.h, 1.4);
    if (!isFinite(sc) || sc <= 0) sc = 0.12;
    tx = (bw - bb.w * sc) / 2 - bb.x * sc;
    ty = (bh - bb.h * sc) / 2 - bb.y * sc;
  }
  view.tx = tx; view.ty = ty; view.scale = sc;
  rt.fullRender = true;
  const oldSel = rt.selection;
  rt.selection = new Set();
  try {
    if (window.WB_BG && WB_BG.draw && pg.bg && pg.bg !== 'blank') {
      WB_BG.draw(ctx, { type: pg.bg, width: bw, height: bh, theme: THEME, view: { tx, ty, scale: sc } });
    }
    for (const it of pg.items) drawItem(ctx, it);
  } catch (err) { /* 单个缩略图失败不影响整体 */ }
  rt.selection = oldSel;
  rt.fullRender = false;
  view.tx = saved.tx; view.ty = saved.ty; view.scale = saved.scale;
}

function renderThumbs() {
  const wrap = $('#thumbs');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  wrap.innerHTML = '';
  doc.pages.forEach((pg, i) => {
    const d = document.createElement('div');
    d.className = 'thumb' + (i === doc.cur ? ' sel' : '');
    const cv = document.createElement('canvas');
    cv.width = Math.round(132 * dpr);
    cv.height = Math.round(88 * dpr);
    d.appendChild(cv);
    const n = document.createElement('span');
    n.className = 'n'; n.textContent = i + 1;
    d.appendChild(n);
    const del = document.createElement('button');
    del.className = 'del';
    del.title = '删除这一页';
    del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    del.onclick = (ev) => { ev.stopPropagation(); deletePage(i); };
    d.appendChild(del);
    d.onclick = () => { goPage(i); };
    wrap.appendChild(d);
    renderThumbTo(cv, pg);
  });
  thumbsDirty = false;
}

function syncThumbsSoon() {
  thumbsDirty = true;
  clearTimeout(thumbsTimer);
  thumbsTimer = setTimeout(() => { if (thumbsOpen) renderThumbs(); }, 260);
}

function toggleThumbs(force) {
  thumbsOpen = force == null ? !thumbsOpen : force;
  const el = $('#thumbs');
  el.classList.toggle('show', thumbsOpen);
  if (thumbsOpen && thumbsDirty) renderThumbs();
}

function goPage(i) {
  if (i < 0 || i >= doc.pages.length) return;
  I.finishEdit(true);
  doc.cur = i;
  rt.selection.clear();
  rt.stroke = null;
  invalidateAll();
  syncPageBar();
  if (window.WB_STORE) WB_STORE.scheduleSave();
  syncSelectionBar();
}

function addPage(silent) {
  doc.pages.push({ id: newId(), bg: page().bg || 'grid', items: [] });
  goPage(doc.pages.length - 1);
  if (!silent) toast('已新建一页');
}

function duplicatePage() {
  const src = page();
  const copy = {
    id: newId(),
    bg: src.bg,
    items: src.items.map(it => {
      const o = hydrateItem(snapshotSerializable ? JSON.parse(JSON.stringify(C.serializeItem(it))) : C.serializeItem(it));
      o.id = newId();
      return o;
    }),
  };
  doc.pages.splice(doc.cur + 1, 0, copy);
  goPage(doc.cur + 1);
  toast('已复制当前页');
}

function deletePage(i) {
  if (doc.pages.length <= 1) { toast('至少要保留一页'); return; }
  doc.pages.splice(i, 1);
  if (doc.cur >= doc.pages.length) doc.cur = doc.pages.length - 1;
  else if (i < doc.cur) doc.cur--;
  rt.selection.clear();
  invalidateAll();
  syncPageBar();
  syncThumbsSoon();
  if (window.WB_STORE) WB_STORE.scheduleSave();
}

/* ---------------------------------------------------------------- 选中控制条 */
function syncSelectionBar() {
  const bar = $('#selbar');
  if (!bar) return;
  const sel = items().filter(it => rt.selection.has(it.id));
  if (!sel.length) { bar.classList.remove('show'); return; }
  const bb = unionBBox(sel);
  if (!bb) { bar.classList.remove('show'); return; }
  bar.classList.add('show');
  const x = (bb.x + bb.w / 2) * view.scale + view.tx;
  const yTop = bb.y * view.scale + view.ty;
  const r = bar.getBoundingClientRect();
  const left = clamp(x - r.width / 2, 8, innerWidth - r.width - 8);
  let top = yTop - r.height - 12;
  if (top < 60) top = yTop + bb.h * view.scale + 12;
  bar.style.left = Math.round(left) + 'px';
  bar.style.top = Math.round(top) + 'px';
}

/* ---------------------------------------------------------------- 存储层 */
const STORE = {
  db: null,
  mode: 'memory',
  pending: null,
  timer: 0,
  async open() {
    // 1. IndexedDB
    try {
      const db = await new Promise((res, rej) => {
        const req = indexedDB.open('whiteboard-db', 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains('boards')) d.createObjectStore('boards');
        };
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
        req.onblocked = () => rej(new Error('blocked'));
        setTimeout(() => rej(new Error('timeout')), 1500);
      });
      this.db = db;
      this.mode = 'idb';
      return true;
    } catch (e) { /* 继续降级 */ }
    // 2. localStorage
    try {
      localStorage.setItem('__wb_t', '1');
      localStorage.removeItem('__wb_t');
      this.mode = 'ls';
      return true;
    } catch (e) { /* 继续降级 */ }
    this.mode = 'memory';
    return false;
  },
  scheduleSave() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.saveNow(), 700);
  },
  async saveNow() {
    const data = { app: 'whiteboard', version: 1, savedAt: Date.now(), view: { ...view }, data: snapshotSerializable() };
    try {
      const str = JSON.stringify(data);
      if (this.mode === 'idb' && this.db) {
        await new Promise((res, rej) => {
          const tx = this.db.transaction('boards', 'readwrite');
          tx.objectStore('boards').put(str, 'autosave');
          tx.oncomplete = res;
          tx.onerror = () => rej(tx.error);
          tx.onabort = () => rej(tx.error);
        });
      } else if (this.mode === 'ls') {
        localStorage.setItem('whiteboard-autosave', str);
      }
    } catch (e) {
      // 存储满了(图片太多) -> 降级为内存,提示用户导出项目文件
      if (String(e && e.name).includes('Quota') || String(e).includes('quota')) {
        this.mode = 'memory';
        toast('浏览器存储空间已满，请导出项目文件备份', 3200);
      }
    }
  },
  async load() {
    try {
      let str = null;
      if (this.mode === 'idb' && this.db) {
        str = await new Promise((res, rej) => {
          const tx = this.db.transaction('boards', 'readonly');
          const rq = tx.objectStore('boards').get('autosave');
          rq.onsuccess = () => res(rq.result || null);
          rq.onerror = () => rej(rq.error);
        });
      } else if (this.mode === 'ls') {
        str = localStorage.getItem('whiteboard-autosave');
      }
      if (!str) return null;
      const o = JSON.parse(str);
      if (!o || !o.data) return null;
      return o;
    } catch (e) { return null; }
  },
  async clear() {
    try {
      if (this.mode === 'idb' && this.db) {
        await new Promise((res) => {
          const tx = this.db.transaction('boards', 'readwrite');
          tx.objectStore('boards').delete('autosave');
          tx.oncomplete = res; tx.onerror = res;
        });
      } else if (this.mode === 'ls') localStorage.removeItem('whiteboard-autosave');
    } catch (_) {}
  },
};
window.WB_STORE = STORE;

/* ---------------------------------------------------------------- 下载工具 */
function download(data, filename, mime) {
  let blob;
  if (data instanceof Blob) blob = data;
  else if (data instanceof Uint8Array) blob = new Blob([data], { type: mime || 'application/octet-stream' });
  else blob = new Blob([data], { type: mime || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 3000);
}

const stamp = () => {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};

/* ---------------------------------------------------------------- 导出: SVG */
function svgEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const r2 = (v) => Math.round(v * 100) / 100;
const SVG_FONT = "-apple-system,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif";

function emitSvgText(out, meas, text, x, y, maxW, fs, lhK, fill) {
  meas.font = `500 ${fs}px ${SVG_FONT}`;
  const lines = wrapLines(meas, text, Math.max(10, maxW));
  const lh = fs * lhK;
  out.push(`<text font-family="${SVG_FONT}" font-size="${r2(fs)}" font-weight="500" fill="${fill}">`);
  for (let i = 0; i < lines.length; i++) {
    // SVG 的基线是 alphabetic, 这里换算成 canvas 的 top 基线
    const by = y + fs * 0.82 + i * lh;
    out.push(`<tspan x="${r2(x)}" y="${r2(by)}">${svgEsc(lines[i])}</tspan>`);
  }
  out.push('</text>');
}

/**
 * 导出当前页为矢量 SVG。笔迹用的是同一套绘图命令流, 所以和画布上看到的形状一致。
 */
function cmdsToD(cmds) {
  const parts = [];
  for (let i = 0; i < cmds.length; i++) {
    const c = cmds[i];
    if (c[0] === 'Z') { parts.push('Z'); continue; }
    let s = c[0];
    for (let k = 1; k < c.length; k++) s += (k === 1 ? '' : ' ') + r2(c[k]);
    parts.push(s);
  }
  return parts.join(' ');
}

function buildSVG() {
  const pg = page();
  const bb = unionBBox(pg.items);
  if (!bb || bb.w < 1 || bb.h < 1) return null;

  const pad = 24;
  const ox = bb.x - pad, oy = bb.y - pad;
  const vw = Math.ceil(bb.w + pad * 2), vh = Math.ceil(bb.h + pad * 2);

  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}" viewBox="0 0 ${vw} ${vh}">`);
  out.push(`<rect x="0" y="0" width="${vw}" height="${vh}" fill="#ffffff"/>`);

  if (pg.bg === 'grid') {
    out.push('<defs><pattern id="wbGrid" width="20" height="20" patternUnits="userSpaceOnUse">'
      + '<path d="M20 0H0V20" fill="none" stroke="#eceff3" stroke-width="1"/></pattern></defs>');
    out.push(`<rect x="0" y="0" width="${vw}" height="${vh}" fill="url(#wbGrid)"/>`);
  } else if (pg.bg === 'dots') {
    out.push('<defs><pattern id="wbDots" width="20" height="20" patternUnits="userSpaceOnUse">'
      + '<circle cx="0" cy="0" r="1.2" fill="#dfe3e9"/></pattern></defs>');
    out.push(`<rect x="0" y="0" width="${vw}" height="${vh}" fill="url(#wbDots)"/>`);
  } else if (pg.bg === 'lines') {
    out.push('<defs><pattern id="wbLines" width="20" height="20" patternUnits="userSpaceOnUse">'
      + '<path d="M0 20H20" fill="none" stroke="#eceff3" stroke-width="1"/></pattern></defs>');
    out.push(`<rect x="0" y="0" width="${vw}" height="${vh}" fill="url(#wbLines)"/>`);
  }

  const meas = document.createElement('canvas').getContext('2d');

  for (const it of pg.items) {
    if (it.t === 's') {
      const g = C.strokeSamples(it, 1, -ox, -oy, false);
      if (!g) continue;
      if (it.st === 'wei') {
        out.push(`<path d="${cmdsToD(C.weiOutline(g))}" fill="${it.c}"/>`);
      } else {
        // 圆润: 分段圆头描边, 把连续同宽的段合并成一个 path
        const sx = g.sx, sy = g.sy, radii = g.radii, m = sx.length;
        if (m === 1) {
          out.push(`<circle cx="${r2(sx[0])}" cy="${r2(sy[0])}" r="${r2(radii[0])}" fill="${it.c}"/>`);
        } else {
          let curW = -1, d = '';
          let px = sx[0], py = sy[0];
          const flush = () => {
            if (!d) return;
            const op = g.alpha < 1 ? ` stroke-opacity="${g.alpha}"` : '';
            out.push(`<path d="${d}" fill="none" stroke="${it.c}" stroke-width="${r2(curW)}" stroke-linecap="round" stroke-linejoin="round"${op}/>`);
            d = '';
          };
          for (let i = 1; i < m; i++) {
            const w = Math.max(0.45, radii[i - 1] + radii[i]);
            const qw = Math.round(w * 4) / 4;
            if (qw !== curW) { flush(); curW = qw; d = `M${r2(px)} ${r2(py)}`; }
            if (i < m - 1) {
              const mx = (sx[i] + sx[i + 1]) * 0.5, my = (sy[i] + sy[i + 1]) * 0.5;
              d += `Q${r2(sx[i])} ${r2(sy[i])} ${r2(mx)} ${r2(my)}`;
              px = mx; py = my;
            } else {
              d += `L${r2(sx[i])} ${r2(sy[i])}`;
              px = sx[i]; py = sy[i];
            }
          }
          flush();
        }
      }
    } else if (it.t === 'n') {
      const x = it.x - ox, y = it.y - oy;
      out.push(`<rect x="${r2(x)}" y="${r2(y)}" width="${r2(it.w)}" height="${r2(it.h)}" rx="4" fill="${it.c}"/>`);
      if (it.text) emitSvgText(out, meas, it.text, x + 10, y + 10, it.w - 20, it.fs, 1.32, '#2c3038');
    } else if (it.t === 'tx') {
      const x = it.x - ox, y = it.y - oy;
      if (it.text) emitSvgText(out, meas, it.text, x, y, it.w, it.fs, 1.34, it.c || '#1f2328');
    } else if (it.t === 'i') {
      out.push(`<image x="${r2(it.x - ox)}" y="${r2(it.y - oy)}" width="${r2(it.w)}" height="${r2(it.h)}" href="${it.src}"/>`);
    }
  }

  out.push('</svg>');
  return out.join('\n');
}

function exportSVG() {
  const s = buildSVG();
  if (!s) { toast('当前页是空的，没有可导出的内容'); return; }
  download(new Blob([s], { type: 'image/svg+xml' }), `白板-第${doc.cur + 1}页-${stamp()}.svg`, 'image/svg+xml');
  toast('已导出 SVG（矢量）');
}

/* ---------------------------------------------------------------- 清屏 */
function clearCurrentPage() {
  if (!items().length) { toast('当前页已经是空的'); return; }
  // 直接记录"清空前"的快照, 不依赖 pushHistory 的 lastKey 推导
  const before = C.snapshot();
  items().length = 0;
  rt.selection.clear();
  invalidateAll();
  hist.undo.push(before);
  if (hist.undo.length > 60) hist.undo.shift();
  hist.redo.length = 0;
  hist.lastKey = C.snapshot();
  updateUndoButtons();
  syncThumbsSoon();
  syncSelectionBar();
  if (window.WB_STORE) WB_STORE.scheduleSave();
  toast('已清空当前页（Ctrl+Z 可撤销）');
}

/* ---------------------------------------------------------------- 橡皮菜单 */
function syncEraserPanel() {
  const v = Math.round(tools.eraser.width);
  const r = $('#erRange');
  if (r) {
    r.value = v;
    r.style.setProperty('--p', ((v - 8) / 72 * 100) + '%');
  }
  const lab = $('#erVal');
  if (lab) lab.textContent = v;
}

/* ---------------------------------------------------------------- 页面离屏渲染 */
function renderPageToCanvas(pg, scale, pad) {
  pad = pad == null ? 32 : pad;
  let bb = unionBBox(pg.items);
  if (!bb || bb.w < 1 || bb.h < 1) {
    const wv = stage.clientWidth / view.scale, hv = stage.clientHeight / view.scale;
    const cx = (stage.clientWidth / 2 - view.tx) / view.scale;
    const cy = (stage.clientHeight / 2 - view.ty) / view.scale;
    bb = { x: cx - wv / 2, y: cy - hv / 2, w: wv, h: hv };
    scale = Math.min(scale, 1.2);
  }
  let cw = Math.ceil(bb.w * scale + pad * 2);
  let ch = Math.ceil(bb.h * scale + pad * 2);
  const MAXDIM = 8192;
  if (cw > MAXDIM || ch > MAXDIM) {
    const k = MAXDIM / Math.max(cw, ch);
    scale *= k;
    cw = Math.ceil(bb.w * scale + pad * 2);
    ch = Math.ceil(bb.h * scale + pad * 2);
  }
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, cw);
  cv.height = Math.max(1, ch);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, cw, ch);

  const stx = pad - bb.x * scale, sty = pad - bb.y * scale;
  const saved = { tx: view.tx, ty: view.ty, scale: view.scale };
  const oldSel = rt.selection;
  rt.selection = new Set();
  rt.fullRender = true;
  view.tx = stx; view.ty = sty; view.scale = scale;
  try {
    if (window.WB_BG && WB_BG.draw && pg.bg && pg.bg !== 'blank') {
      WB_BG.draw(ctx, { type: pg.bg, width: cw, height: ch, theme: THEME, view: { tx: stx, ty: sty, scale } });
    }
    for (const it of pg.items) drawItem(ctx, it);
  } finally {
    rt.fullRender = false;
    rt.selection = oldSel;
    view.tx = saved.tx; view.ty = saved.ty; view.scale = saved.scale;
  }
  return { canvas: cv, bb, scale };
}

/* ---------------------------------------------------------------- 导出: PNG */
function exportPNG() {
  const pg = page();
  const { canvas } = renderPageToCanvas(pg, 2, 32);
  canvas.toBlob((blob) => {
    if (!blob) { toast('导出失败'); return; }
    download(blob, `白板-第${doc.cur + 1}页-${stamp()}.png`);
    toast('已导出 PNG');
  }, 'image/png');
}

async function exportPNGAll() {
  toast('正在生成 ' + doc.pages.length + ' 页 PNG…', 2000);
  const files = [];
  for (let i = 0; i < doc.pages.length; i++) {
    const { canvas } = renderPageToCanvas(doc.pages[i], 2, 32);
    const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
    if (!blob) continue;
    const buf = new Uint8Array(await blob.arrayBuffer());
    files.push({ name: `page-${String(i + 1).padStart(2, '0')}.png`, data: buf });
  }
  const zip = makeZip(files);
  download(zip, `白板-PNG-${stamp()}.zip`, 'application/zip');
  toast('已导出 ' + files.length + ' 页 PNG');
}

/* ---------------------------------------------------------------- 导出: PDF */
function dataURLtoBytes(u) {
  const b64 = u.split(',')[1];
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function exportPDF() {
  if (!window.WB_PDF || typeof WB_PDF.build !== 'function') {
    toast('PDF 模块未就绪，请稍后再试', 2600);
    return;
  }
  toast('正在生成 PDF…', 2400);
  const pages = [];
  for (let i = 0; i < doc.pages.length; i++) {
    const { canvas } = renderPageToCanvas(doc.pages[i], 2, 24);
    const url = canvas.toDataURL('image/jpeg', 0.92);
    const bytes = dataURLtoBytes(url);
    // 以 A4 宽度 842pt 为上限,按内容比例定页尺寸
    const ratio = canvas.height / canvas.width;
    let wPt = 842, hPt = Math.round(842 * ratio);
    const maxH = 1191;
    if (hPt > maxH) { wPt = Math.round(maxH / ratio); hPt = maxH; }
    pages.push({ jpeg: bytes, widthPt: wPt, heightPt: hPt });
  }
  try {
    const out = WB_PDF.build(pages);
    download(out instanceof Uint8Array ? out : new Uint8Array(out), `白板-${stamp()}.pdf`, 'application/pdf');
    toast('已导出 PDF（' + pages.length + ' 页）');
  } catch (e) {
    console.error(e);
    toast('PDF 生成失败：' + (e && e.message ? e.message : e), 3200);
  }
}

/* ---------------------------------------------------------------- 极简 ZIP(store) */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function dosDateTime(d) {
  const time = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF;
  const date = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF;
  return { time, date };
}

function makeZip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  const now = dosDateTime(new Date());

  for (const f of files) {
    const nameBuf = enc.encode(f.name);
    const crc = crc32(f.data);
    const size = f.data.length;
    const lh = new Uint8Array(30 + nameBuf.length);
    const dv = new DataView(lh.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 0x0800, true);
    dv.setUint16(8, 0, true);
    dv.setUint16(10, now.time, true);
    dv.setUint16(12, now.date, true);
    dv.setUint32(14, crc, true);
    dv.setUint32(18, size, true);
    dv.setUint32(22, size, true);
    dv.setUint16(26, nameBuf.length, true);
    dv.setUint16(28, 0, true);
    lh.set(nameBuf, 30);
    parts.push(lh, f.data);

    const ch = new Uint8Array(46 + nameBuf.length);
    const cdv = new DataView(ch.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint16(12, now.time, true);
    cdv.setUint16(14, now.date, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, size, true);
    cdv.setUint32(24, size, true);
    cdv.setUint16(28, nameBuf.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    ch.set(nameBuf, 46);
    central.push(ch);

    offset += lh.length + size;
  }

  let cdSize = 0;
  for (const c of central) cdSize += c.length;

  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(8, files.length, true);
  edv.setUint16(10, files.length, true);
  edv.setUint32(12, cdSize, true);
  edv.setUint32(16, offset, true);

  let total = offset + cdSize + 22;
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of parts) { out.set(part, p); p += part.length; }
  for (const c of central) { out.set(c, p); p += c.length; }
  out.set(eocd, p);
  return out;
}

/* ---------------------------------------------------------------- 项目文件 */
function exportProject() {
  const payload = {
    app: 'whiteboard', version: 1, savedAt: new Date().toISOString(),
    name: doc.name, view: { ...view }, data: snapshotSerializable(),
  };
  const str = JSON.stringify(payload);
  download(new Blob([str], { type: 'application/json' }), `白板-${stamp()}.wboard`, 'application/json');
  toast('项目文件已保存');
}

function importProjectFile(file) {
  const fr = new FileReader();
  fr.onload = () => {
    try {
      const o = JSON.parse(fr.result);
      const data = o.data || o;
      if (!data || !Array.isArray(data.pages) || !data.pages.length) throw new Error('格式不正确');
      hist.undo.length = 0; hist.redo.length = 0;
      doc.name = data.name || '未命名白板';
      doc.pages = data.pages.map(p => ({
        id: p.id || newId(),
        bg: p.bg || 'blank',
        items: (p.items || []).map(hydrateItem),
      }));
      doc.cur = clamp(data.cur || 0, 0, doc.pages.length - 1);
      if (o.view && isFinite(o.view.scale)) {
        view.scale = clamp(o.view.scale, C.MIN_SCALE, C.MAX_SCALE);
        view.tx = o.view.tx; view.ty = o.view.ty;
      }
      rt.selection.clear();
      invalidateAll();
      syncPageBar();
      syncThumbsSoon();
      pushHistory(true);
      if (window.WB_STORE) WB_STORE.scheduleSave();
      toast('已打开：' + doc.name);
    } catch (e) {
      toast('打开失败：' + (e && e.message ? e.message : '文件不是有效的白板项目'), 3200);
    }
  };
  fr.readAsText(file);
}

/* ---------------------------------------------------------------- 剪贴板 */
let clipItems = null;

function copySelection() {
  const sel = items().filter(it => rt.selection.has(it.id));
  if (!sel.length) return false;
  clipItems = sel.map(it => JSON.parse(JSON.stringify(C.serializeItem(it))));
  toast(`已复制 ${sel.length} 个对象`);
  return true;
}

function pasteClipboard() {
  if (!clipItems || !clipItems.length) return false;
  const olds = clipItems;
  const created = olds.map(o => {
    const c = { ...o, id: newId(), pts: o.pts ? Array.from(o.pts) : undefined };
    const d = 26 / view.scale;
    if (c.t === 's') for (let i = 0; i < c.pts.length; i += 3) { c.pts[i] += d; c.pts[i + 1] += d; }
    else { c.x += d; c.y += d; }
    return c;
  });
  items().push(...created);
  // 连续粘贴继续偏移
  clipItems = created.map(it => JSON.parse(JSON.stringify(C.serializeItem(it))));
  rt.selection = new Set(created.map(c => c.id));
  invalidateAll();
  pushHistory(true);
  syncSelectionBar();
  syncThumbsSoon();
  toast(`已粘贴 ${created.length} 个对象`);
  return true;
}

/* ---------------------------------------------------------------- 快捷键 */
function onKeyDown(e) {
  if (rt.editingItem) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key;

  if (mod && (k === 'z' || k === 'Z')) {
    e.preventDefault();
    if (e.shiftKey) C.redo(); else C.undo();
    return;
  }
  if (mod && (k === 'y' || k === 'Y')) { e.preventDefault(); C.redo(); return; }
  if (mod && (k === 's' || k === 'S')) { e.preventDefault(); STORE.saveNow().then(() => toast('已保存到本机')); return; }
  if (mod && (k === 'o' || k === 'O')) { e.preventDefault(); $('#fileProject').click(); return; }
  if (mod && (k === 'c' || k === 'C')) { if (copySelection()) e.preventDefault(); return; }
  if (mod && (k === 'v' || k === 'V')) { if (pasteClipboard()) e.preventDefault(); return; }
  if (mod && (k === 'd' || k === 'D')) { e.preventDefault(); I.duplicateSelection(); return; }
  if (mod && (k === 'a' || k === 'A')) {
    e.preventDefault();
    rt.selection = new Set(items().map(it => it.id));
    invalidateLive(); syncSelectionBar();
    return;
  }
  if (mod && k === '0') { e.preventDefault(); I.fitToContent(); return; }
  if (mod && (k === '+' || k === '=')) { e.preventDefault(); I.zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, 1.2); return; }
  if (mod && k === '-') { e.preventDefault(); I.zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, 1 / 1.2); return; }

  if (k === 'Delete' || k === 'Backspace') {
    if (rt.selection.size) { e.preventDefault(); I.deleteSelection(); }
    return;
  }
  if (k === 'Escape') {
    if (openPop) { hidePops(); return; }
    rt.selection.clear();
    invalidateLive(); syncSelectionBar();
    return;
  }
  if (k === 'Tab') {
    e.preventDefault();
    $('#toolbar').classList.toggle('hide');
    $('#pagebar').classList.toggle('hide');
    return;
  }
  if (k === ' ' && !rt.spaceDown) { rt.spaceDown = true; I.updateCursorForSpace(); return; }

  const map = { p: 'pen', m: 'marker', e: 'eraser', v: 'select', n: 'note', t: 'text', h: 'pan' };
  if (!mod && map[k.toLowerCase()]) {
    I.setTool(map[k.toLowerCase()]);
    syncToolbar();
    return;
  }
  if (k === '[' || k === ']') {
    const conf = currentConf();
    const step = conf.width < 6 ? 0.5 : 1;
    const v = clamp(conf.width + (k === ']' ? step : -step), 1, 20);
    conf.width = v;
    if (tools.active === 'eraser') tools.eraser.width = clamp(tools.eraser.width + (k === ']' ? 2 : -2), 6, 80);
    syncToolbar();
    return;
  }
}

/* ---------------------------------------------------------------- 事件绑定 */
function bindUI() {
  document.querySelectorAll('#toolbar [data-tool]').forEach(b => {
    b.addEventListener('click', () => {
      const t = b.dataset.tool;
      // 已经处于橡皮状态时, 再点一次打开橡皮面板(大小 / 清屏)
      if (t === 'eraser' && tools.active === 'eraser') {
        syncEraserPanel();
        showPop($('#popEraser'), b);
        return;
      }
      I.setTool(t);
      syncToolbar();
    });
  });

  // 橡皮面板
  $('#erRange').addEventListener('input', (e) => {
    tools.eraser.width = parseFloat(e.target.value);
    syncEraserPanel();
    syncToolbar();
  });
  $('#erClearPage').addEventListener('click', () => { hidePops(); clearCurrentPage(); });
  $('#erClearAll').addEventListener('click', () => {
    hidePops();
    if (!confirm('清空全部页面和内容，确定吗？')) return;
    doc.pages = [{ id: newId(), bg: 'grid', items: [] }];
    doc.cur = 0;
    hist.undo.length = 0; hist.redo.length = 0;
    rt.selection.clear();
    view.scale = 1;
    view.tx = stage.clientWidth / 2;
    view.ty = stage.clientHeight / 2;
    invalidateAll();
    syncPageBar();
    syncThumbsSoon();
    STORE.clear();
    updateUndoButtons();
    toast('已清空全部');
  });

  $('#btnColor').addEventListener('click', (e) => {
    buildSwatches(tools.active === 'marker');
    showPop($('#popColor'), e.currentTarget);
  });
  // 自定义颜色: 拖动时只更新颜色, 关闭取色器(change)后才重建色板 DOM
  $('#customColor').addEventListener('input', (e) => applyPenColor(e.target.value));
  $('#customColor').addEventListener('change', (e) => {
    applyPenColor(e.target.value);
    buildSwatches(tools.active === 'marker');
  });

  $('#widthRange').addEventListener('input', (e) => {
    const w = sliderToWidth(parseFloat(e.target.value));
    if (tools.active === 'eraser') tools.eraser.width = Math.min(80, w * 2);
    else currentConf().width = w;
    syncToolbar();
  });

  $('#btnUndo').addEventListener('click', () => C.undo());
  $('#btnRedo').addEventListener('click', () => C.redo());

  $('#btnBg').addEventListener('click', (e) => {
    buildBgList();
    showPop($('#popBg'), e.currentTarget);
  });

  // 笔触手感
  $('#btnPen').addEventListener('click', (e) => {
    syncPenPanel();
    drawPenPreview();
    showPop($('#popPen'), e.currentTarget);
  });
  $('#psRange').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    tools.pen.ps = v / 100;
    e.target.style.setProperty('--p', v + '%');
    const lab = $('#psVal');
    if (lab) lab.textContent = strengthLabel(v / 100);
    drawPenPreview();
  });
  $('#spRange').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    tools.pen.sp = v / 100;
    e.target.style.setProperty('--p', v + '%');
    const lab = $('#spVal');
    if (lab) lab.textContent = inkLabel(v / 100);
    drawPenPreview();
  });
  $('#psDefault').addEventListener('click', () => {
    tools.pen.ps = 0.55;
    tools.pen.sp = 0.45;
    tools.pen.style = 'round';
    syncPenPanel();
    drawPenPreview();
    toast('已恢复默认手感');
  });
  $('#spDefault').addEventListener('click', () => {
    tools.pen.sp = 0.45;
    syncPenPanel();
    drawPenPreview();
    toast('速度墨量已重置');
  });
  $('#styleRow').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-style]');
    if (!b) return;
    tools.pen.style = b.dataset.style;
    syncPenPanel();
    drawPenPreview();
  });
  $('#barrelState').addEventListener('click', () => {
    rt.barrelLatch = false;
    try { localStorage.removeItem('wb.barrelLatch'); } catch (_) {}
    syncBarrelState();
    toast('已恢复「按住生效、松开恢复」');
  });

  $('#btnExport').addEventListener('click', (e) => showPop($('#popExport'), e.currentTarget));
  $('#btnHelp').addEventListener('click', (e) => showPop($('#popHelp'), e.currentTarget));

  $('#miSave').addEventListener('click', () => { hidePops(); exportProject(); });
  $('#miOpen').addEventListener('click', () => { hidePops(); $('#fileProject').click(); });
  $('#miPng').addEventListener('click', () => { hidePops(); exportPNG(); });
  $('#miPngAll').addEventListener('click', () => { hidePops(); exportPNGAll(); });
  $('#miSvg').addEventListener('click', () => { hidePops(); exportSVG(); });
  $('#miPdf').addEventListener('click', () => { hidePops(); exportPDF(); });
  $('#miClear').addEventListener('click', () => { hidePops(); clearCurrentPage(); });
  $('#miReset').addEventListener('click', () => {
    hidePops();
    if (!confirm('清空全部页面和内容，确定吗？')) return;
    doc.pages = [{ id: newId(), bg: 'grid', items: [] }];
    doc.cur = 0;
    hist.undo.length = 0; hist.redo.length = 0;
    rt.selection.clear();
    view.scale = 1;
    view.tx = stage.clientWidth / 2;
    view.ty = stage.clientHeight / 2;
    invalidateAll();
    syncPageBar();
    syncThumbsSoon();
    STORE.clear();
    updateUndoButtons();
    toast('已重置');
  });

  $('#btnImage').addEventListener('click', () => $('#fileImage').click());
  $('#fileImage').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) await I.insertImageFiles(files, null, null);
    syncThumbsSoon();
  });
  $('#fileProject').addEventListener('change', (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) importProjectFile(f);
  });

  // 页条
  $('#pgPrev').addEventListener('click', () => goPage(doc.cur - 1));
  $('#pgNext').addEventListener('click', () => goPage(doc.cur + 1));
  $('#btnThumbs').addEventListener('click', () => { toggleThumbs(); });
  $('#pgAdd').addEventListener('click', () => { addPage(); syncThumbsSoon(); });
  $('#pgMenu').addEventListener('click', (e) => showPop($('#popPage'), e.currentTarget));
  $('#miPageDup').addEventListener('click', () => { hidePops(); duplicatePage(); syncThumbsSoon(); });
  $('#miPageNew').addEventListener('click', () => { hidePops(); addPage(); syncThumbsSoon(); });
  $('#miPageDel').addEventListener('click', () => { hidePops(); deletePage(doc.cur); syncThumbsSoon(); });

  // 选中条
  $('#sbDup').addEventListener('click', () => I.duplicateSelection());
  $('#sbDel').addEventListener('click', () => I.deleteSelection());
  $('#sbFront').addEventListener('click', () => { I.bringToFront(); syncThumbsSoon(); });
  $('#sbBack').addEventListener('click', () => { I.sendToBack(); syncThumbsSoon(); });

  // 拖放图片
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || ![...(e.dataTransfer.types || [])].includes('Files')) return;
    dragDepth++;
    $('#dropMask').classList.add('on');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', (e) => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) $('#dropMask').classList.remove('on');
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('#dropMask').classList.remove('on');
    if (!e.dataTransfer) return;
    const files = [...e.dataTransfer.files];
    const proj = files.find(f => /\.(wboard|json)$/i.test(f.name));
    if (proj) { importProjectFile(proj); return; }
    const w = C.toWorld(e.clientX, e.clientY);
    await I.insertImageFiles(files, w.x, w.y);
    syncThumbsSoon();
  });

  // 粘贴
  window.addEventListener('paste', async (e) => {
    if (rt.editingItem) return;
    const items2 = e.clipboardData && e.clipboardData.items;
    if (!items2) return;
    const imgs = [];
    for (const it of items2) {
      if (it.type && it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) imgs.push(f);
      }
    }
    if (imgs.length) {
      e.preventDefault();
      await I.insertImageFiles(imgs, null, null);
      syncThumbsSoon();
      return;
    }
    if (pasteClipboard()) e.preventDefault();
  });

  // 键盘
  window.addEventListener('keydown', onKeyDown);

  // 缩放/窗口
  let rzTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(rzTimer);
    rzTimer = setTimeout(() => {
      const cx = (stage.clientWidth / 2 - view.tx) / view.scale;
      const cy = (stage.clientHeight / 2 - view.ty) / view.scale;
      C.resizeCanvas();
      view.tx = stage.clientWidth / 2 - cx * view.scale;
      view.ty = stage.clientHeight / 2 - cy * view.scale;
      invalidateAll();
    }, 120);
  });

  // 手势缩放(触控板 pinch 会发 ctrl+wheel,已在 wheel 处理)
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  // 前台切换时补存
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') STORE.saveNow();
  });
  window.addEventListener('beforeunload', () => { STORE.saveNow(); });
}

/* ---------------------------------------------------------------- 初始文档 */
function welcomeDoc() {
  doc.pages = [{ id: newId(), bg: 'grid', items: [] }];
  doc.cur = 0;
  const cx = (stage.clientWidth / 2 - view.tx) / view.scale;
  const cy = (stage.clientHeight / 2 - view.ty) / view.scale;
  const nw = 260, nh = 180;
  doc.pages[0].items.push({
    t: 'n', id: newId(),
    x: Math.round(cx - nw / 2), y: Math.round(cy - nh / 2),
    w: nw, h: nh, c: NOTE_COLORS[0],
    text: '欢迎！\n\n双击这里可以改字。\n用画笔随手写点什么吧～',
    fs: 17,
  });
}

/* ---------------------------------------------------------------- 启动 */
async function boot() {
  // 先放一页空的占位文档: 存储探测可能耗时,期间画布必须已经可用
  doc.pages = [{ id: newId(), bg: 'grid', items: [] }];
  doc.cur = 0;
  try { if (localStorage.getItem('wb.barrelLatch') === '1') rt.barrelLatch = true; } catch (_) {}
  C.resizeCanvas();
  await STORE.open();

  let loaded = null;
  try { loaded = await STORE.load(); } catch (_) {}

  if (loaded && loaded.data && loaded.data.pages && loaded.data.pages.length) {
    doc.name = loaded.data.name || '未命名白板';
    doc.pages = loaded.data.pages.map(p => ({
      id: p.id || newId(), bg: p.bg || 'blank',
      items: (p.items || []).map(hydrateItem),
    }));
    doc.cur = clamp(loaded.data.cur || 0, 0, doc.pages.length - 1);
    if (loaded.view && isFinite(loaded.view.scale)) {
      view.scale = clamp(loaded.view.scale, C.MIN_SCALE, C.MAX_SCALE);
      view.tx = loaded.view.tx;
      view.ty = loaded.view.ty;
    }
    hist.lastKey = C.snapshot();
  } else {
    welcomeDoc();
    hist.lastKey = C.snapshot();
  }

  bindUI();
  syncToolbar();
  syncPageBar();
  invalidateAll();
  window.__wbReady = true;

  if (STORE.mode === 'memory') {
    setTimeout(() => {
      if (location.protocol === 'file:') {
        toast('提示：用「启动白板.bat」打开可启用自动保存', 4200);
      } else {
        toast('浏览器存储不可用，请用 Ctrl+S 保存项目文件备份', 4200);
      }
    }, 1200);
  }
}

window.WB_UI = {
  syncToolbar, syncPageBar, syncSelectionBar, syncThumbsSoon, renderThumbs,
  toggleThumbs, goPage, addPage, duplicatePage, deletePage, buildBgList, buildSwatches,
  syncPenPanel, drawPenPreview, strengthLabel, inkLabel, applyPenColor, syncBarrelState,
  exportPNG, exportPNGAll, exportPDF, exportSVG, buildSVG, cmdsToD, exportProject, importProjectFile,
  clearCurrentPage, syncEraserPanel,
  copySelection, pasteClipboard, hidePops, STORE, download, makeZip, renderPageToCanvas,
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
})();
