/* =========================================================================
 * 白板 · 交互层
 * 指针事件 / 笔迹 / 橡皮 / 套索选择 / 平移缩放 / 文字便签编辑 / 图片插入
 * ========================================================================= */
(function () {
'use strict';

const C = window.WB_CORE;
const {
  doc, view, tools, rt, hist, NOTE_COLORS,
  $, stage, clamp, toast, page, items, toWorld, viewRect, roundRect, distToSeg, pointInPoly,
  itemBBox, invalidateBBox, unionBBox, invalidateAll, invalidateBase, invalidateLive,
  pushHistory, W: _w, H: _h, newId,
} = C;

/* ---------------------------------------------------------------- 工具切换 */
function setTool(name) {
  if (tools.active === name) return;
  finishEdit(true);
  tools.active = name;
  rt.selection.clear();
  rt.lasso = null;
  rt.marquee = null;
  rt.stroke = null;
  stage.className = '';
  if (name === 'select') stage.classList.add('tool-select');
  else if (name === 'eraser') stage.classList.add('tool-eraser');
  else if (name === 'pan') stage.classList.add('tool-pan');
  updateCursorForSpace();
  if (window.WB_UI && WB_UI.syncToolbar) WB_UI.syncToolbar();
  invalidateLive();
}

function updateCursorForSpace() {
  const pan = rt.spaceDown || tools.active === 'pan' || (rt.pointers.size > 1);
  stage.classList.toggle('tool-pan', !!pan);
  if (!pan && tools.active === 'select') stage.classList.add('tool-select');
  if (!pan && tools.active === 'eraser') stage.classList.add('tool-eraser');
}

/* ---------------------------------------------------------------- 平移缩放 */
function zoomAt(sx, sy, factor) {
  const nsc = clamp(view.scale * factor, C.MIN_SCALE, C.MAX_SCALE);
  if (nsc === view.scale) return;
  const k = nsc / view.scale;
  view.tx = sx - (sx - view.tx) * k;
  view.ty = sy - (sy - view.ty) * k;
  view.scale = nsc;
  invalidateAll();
  return true;
}

function panBy(dx, dy) {
  view.tx += dx;
  view.ty += dy;
  invalidateAll();
}

/* 让内容适应屏幕 */
function fitToContent() {
  const bb = unionBBox(items());
  if (!bb || bb.w <= 0 || bb.h <= 0) {
    view.scale = 1;
    view.tx = (_w || stage.clientWidth) / 2;
    view.ty = (_h || stage.clientHeight) / 2;
    invalidateAll();
    return;
  }
  const w = stage.clientWidth, h = stage.clientHeight;
  const pad = 80;
  const sc = clamp(Math.min((w - pad * 2) / bb.w, (h - pad * 2) / bb.h), C.MIN_SCALE, 2);
  view.scale = sc;
  view.tx = w / 2 - (bb.x + bb.w / 2) * sc;
  view.ty = h / 2 - (bb.y + bb.h / 2) * sc;
  invalidateAll();
}

/* ---------------------------------------------------------------- 命中测试 */
function hitTest(wx, wy, allowStrokeNear) {
  const list = items();
  const tolWorld = 7 / view.scale;
  for (let i = list.length - 1; i >= 0; i--) {
    const it = list[i];
    if (it.t === 's') {
      const p = it.pts, n = p.length / 3;
      const tol = Math.max(it.w * (it.tool === 'marker' ? 0.9 : 0.65), tolWorld);
      const bb = itemBBox(it);
      if (wx < bb.x - tol || wx > bb.x + bb.w + tol || wy < bb.y - tol || wy > bb.y + bb.h + tol) continue;
      for (let k = 0; k < n - 1; k++) {
        if (distToSeg(wx, wy, p[k * 3], p[k * 3 + 1], p[k * 3 + 3], p[k * 3 + 4]) <= tol) return it;
      }
      if (n === 1 && Math.hypot(wx - p[0], wy - p[1]) <= tol) return it;
    } else {
      if (wx >= it.x && wx <= it.x + it.w && wy >= it.y && wy <= it.y + it.h) return it;
    }
  }
  return null;
}

/* 套索 / 矩形 选中的元素 */
function collectInPoly(poly) {
  const list = items();
  const out = [];
  const vr = viewRect();
  for (const it of list) {
    const bb = itemBBox(it);
    if (bb.x + bb.w < vr.x || bb.x > vr.x + vr.w || bb.y + bb.h < vr.y || bb.y > vr.y + vr.h) continue;
    let hit = false;
    if (it.t === 's') {
      const p = it.pts, n = p.length / 3;
      const step = Math.max(1, Math.floor(n / 60));
      for (let k = 0; k < n; k += step) {
        if (pointInPoly(p[k * 3], p[k * 3 + 1], poly)) { hit = true; break; }
      }
      if (!hit) {
        // 整条在内部
        hit = pointInPoly(bb.x + bb.w / 2, bb.y + bb.h / 2, poly);
      }
    } else {
      const cx = it.x + it.w / 2, cy = it.y + it.h / 2;
      hit = pointInPoly(cx, cy, poly)
        || pointInPoly(it.x, it.y, poly)
        || pointInPoly(it.x + it.w, it.y, poly)
        || pointInPoly(it.x, it.y + it.h, poly)
        || pointInPoly(it.x + it.w, it.y + it.h, poly);
    }
    if (hit) out.push(it);
  }
  return out;
}

/* ---------------------------------------------------------------- 笔迹 */
function beginStroke(e) {
  const w = toWorld(e.clientX, e.clientY);
  const isMarker = tools.active === 'marker';
  const conf = isMarker ? tools.marker : tools.pen;
  const pr = isMarker ? 1 : pressureOf(e);
  rt.press = pr;
  rt.stroke = {
    t: 's', id: newId(), tool: isMarker ? 'marker' : 'pen',
    c: conf.color, w: conf.width, ps: conf.ps, sp: conf.sp, st: conf.style,
    pts: [w.x, w.y, pr],
  };
  invalidateLive();
}

function pressureOf(e) {
  if (e.pointerType === 'pen') {
    const p = e.pressure;
    if (p > 0.02 && p <= 1) return p;
    return 0.5;
  }
  return 1;
}

function extendStroke(e) {
  const s = rt.stroke;
  if (!s) return;
  const events = (typeof e.getCoalescedEvents === 'function') ? e.getCoalescedEvents() : null;
  const list = (events && events.length) ? events : [e];
  const pts = s.pts;
  const smooth = s.tool === 'marker';
  for (const ev of list) {
    const w = toWorld(ev.clientX, ev.clientY);
    const n = pts.length;
    if (n >= 3) {
      const dx = w.x - pts[n - 3], dy = w.y - pts[n - 2];
      const minD = 0.55 / view.scale;
      if (dx * dx + dy * dy < minD * minD) continue;
    }
    const raw = smooth ? 1 : pressureOf(ev);
    // 压力低通滤波: 避免线宽随采样抖动出锯齿
    rt.press = (rt.press == null) ? raw : rt.press + (raw - rt.press) * 0.45;
    pts.push(w.x, w.y, smooth ? 1 : rt.press);
  }
  invalidateLive();
}

function endStroke() {
  const s = rt.stroke;
  rt.stroke = null;
  if (!s || s.pts.length < 3) { invalidateLive(); return; }
  items().push(s);
  invalidateBBox(s);
  invalidateBase();
  invalidateLive();
  commitChange();
}

/* ---------------------------------------------------------------- 笔侧键 → 临时橡皮 */
/**
 * 判断触控笔侧键是否按下。
 * W3C Pointer Events 里侧键是 buttons 的 bit 1(值 2);
 * 少数笔把笔尾橡皮按钮映射成 button === 5。
 */
function penBarrelDown(e) {
  if (e.pointerType !== 'pen') return false;
  if ((e.buttons & 2) !== 0) return true;
  if (e.button === 5) return true;
  return false;
}

function startBarrelErase(sx, sy) {
  // 正在画的这一笔先提交掉(不丢用户已经画好的内容), 再切橡皮
  const interrupted = !!rt.stroke;
  if (rt.stroke) {
    const s = rt.stroke;
    rt.stroke = null;
    rt.press = null;
    if (s.pts.length >= 3) {
      items().push(s);
      invalidateBBox(s);
      invalidateBase();
    }
  }
  if (rt.lasso) rt.lasso = null;
  if (rt.drag) rt.drag = null;
  rt.barrelErase = true;
  rt.barrelEnterAt = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  rt.marquee = { x: sx, y: sy, r: tools.eraser.width / 2 };
  stage.classList.add('tool-eraser');
  beginChange();
  // 从笔画中断过来时先别擦: 光标就在刚画完的笔迹末端, 一擦就把整笔删掉
  if (!interrupted) eraseAt(sx, sy);
  invalidateLive();
}

/** @returns {boolean} 是否仍处于橡皮状态 */
function tickBarrelErase(e, sx, sy) {
  if (!rt.barrelErase) return false;
  // 正常设备: 侧键松开就退出。但只在"进入后过了一小会儿"才信这个信号,
  // 因为不少驱动只在按下的那一瞬上报侧键, 之后的 move 里按钮位就消失了。
  if (!rt.barrelLatch) {
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (!penBarrelDown(e)) {
      if (now - rt.barrelEnterAt < 220) {
        // 几乎立刻"丢失"侧键 → 判定该设备不上报持续状态, 改用抬笔恢复
        rt.barrelLatch = true;
        try { localStorage.setItem('wb.barrelLatch', '1'); } catch (_) {}
        toast('这支笔不上报侧键持续状态，已改为「抬笔后恢复」', 3000);
      } else {
        endBarrelErase();
        return false;
      }
    }
  }
  moveBarrelErase(sx, sy);
  return true;
}

function moveBarrelErase(sx, sy) {
  if (rt.marquee) { rt.marquee.x = sx; rt.marquee.y = sy; }
  eraseAt(sx, sy);
  invalidateLive();
}

function endBarrelErase() {
  if (!rt.barrelErase) return;
  rt.barrelErase = false;
  rt.marquee = null;
  stage.classList.remove('tool-eraser');
  commitChange();
  invalidateLive();
  if (window.WB_UI) {
    if (WB_UI.syncThumbsSoon) WB_UI.syncThumbsSoon();
    if (WB_UI.syncSelectionBar) WB_UI.syncSelectionBar();
  }
}

/* ---------------------------------------------------------------- 橡皮 */
function eraseAt(sx, sy) {
  const r = tools.eraser.width / 2;
  const list = items();
  let removed = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const it = list[i];
    let hit = false;
    if (it.t === 's') {
      const p = it.pts, n = p.length / 3;
      const step = Math.max(1, Math.floor(n / 40));
      for (let k = 0; k < n; k += step) {
        const px = p[k * 3] * view.scale + view.tx;
        const py = p[k * 3 + 1] * view.scale + view.ty;
        if (Math.hypot(px - sx, py - sy) < r + it.w * view.scale * 0.5) { hit = true; break; }
      }
    } else {
      const x = it.x * view.scale + view.tx, y = it.y * view.scale + view.ty;
      const w = it.w * view.scale, h = it.h * view.scale;
      if (sx > x - r && sx < x + w + r && sy > y - r && sy < y + h + r) hit = true;
    }
    if (hit) {
      list.splice(i, 1);
      rt.selection.delete(it.id);
      bboxCacheDrop(it);
      removed++;
    }
  }
  if (removed) { invalidateBase(); invalidateLive(); }
  return removed;
}
function bboxCacheDrop(it) { invalidateBBox(it); }

/* ---------------------------------------------------------------- 选择操作 */
function selectedItems() {
  return items().filter(it => rt.selection.has(it.id));
}

function moveSelection(dx, dy) {
  const sel = selectedItems();
  for (const it of sel) {
    if (it.t === 's') {
      const p = it.pts;
      for (let i = 0; i < p.length; i += 3) { p[i] += dx; p[i + 1] += dy; }
    } else { it.x += dx; it.y += dy; }
    invalidateBBox(it);
  }
  invalidateBase(); invalidateLive();
}

function deleteSelection() {
  if (!rt.selection.size) return;
  const list = items();
  for (let i = list.length - 1; i >= 0; i--) {
    if (rt.selection.has(list[i].id)) list.splice(i, 1);
  }
  rt.selection.clear();
  invalidateBase(); invalidateLive();
  commitChange();
  if (window.WB_UI) WB_UI.syncSelectionBar();
}

function duplicateSelection(offset) {
  if (!rt.selection.size) return;
  const d = offset == null ? 24 / view.scale : offset;
  const copies = selectedItems().map(it => {
    const c = C.serializeItem(it);
    c.id = newId();
    delete c.src; // 图片共享 src 引用即可
    const o = hydrateCopy(c);
    if (o.t === 's') {
      for (let i = 0; i < o.pts.length; i += 3) { o.pts[i] += d; o.pts[i + 1] += d; }
    } else { o.x += d; o.y += d; }
    if (it.t === 'i') o.src = it.src;
    return o;
  });
  items().push(...copies);
  rt.selection = new Set(copies.map(c => c.id));
  invalidateAll();
  commitChange();
  if (window.WB_UI) WB_UI.syncSelectionBar();
  return copies;
}

function hydrateCopy(c) {
  const it = Object.assign({}, c);
  if (it.t === 's') it.pts = Array.from(c.pts);
  return it;
}

function bringToFront() {
  if (!rt.selection.size) return;
  const list = items();
  const sel = list.filter(it => rt.selection.has(it.id));
  const rest = list.filter(it => !rt.selection.has(it.id));
  list.length = 0;
  list.push(...rest, ...sel);
  invalidateBase();
  commitChange();
}
function sendToBack() {
  if (!rt.selection.size) return;
  const list = items();
  const sel = list.filter(it => rt.selection.has(it.id));
  const rest = list.filter(it => !rt.selection.has(it.id));
  list.length = 0;
  list.push(...sel, ...rest);
  invalidateBase();
  commitChange();
}

/* ---------------------------------------------------------------- 文字 / 便签 */
const editorEl = $('#editor');
let editorState = null;

function openEditor(it) {
  finishEdit(true);
  const sc = view.scale;
  const x = it.x * sc + view.tx, y = it.y * sc + view.ty;
  editorState = { it, orig: it.text || '' };
  it.text = '';
  rt.editingItem = it;

  editorEl.className = 'on';
  editorEl.style.left = Math.round(x) + 'px';
  editorEl.style.top = Math.round(y) + 'px';
  editorEl.style.width = Math.max(40, it.w * sc) + 'px';
  editorEl.style.fontSize = Math.max(11, (it.fs || 22) * sc) + 'px';
  editorEl.style.color = it.t === 'n' ? '#2c3038' : (it.c || '#1f2328');
  editorEl.style.fontWeight = '500';

  if (it.t === 'n') {
    editorEl.style.background = it.c;
    editorEl.style.height = Math.max(20, it.h * sc) + 'px';
    editorEl.classList.add('note');
  } else {
    editorEl.style.background = 'transparent';
    editorEl.style.height = 'auto';
  }
  editorEl.value = editorState.orig;
  editorEl.style.display = 'block';
  autoGrow();
  requestAnimationFrame(() => {
    editorEl.focus();
    editorEl.setSelectionRange(editorEl.value.length, editorEl.value.length);
  });
  invalidateBase();
}

function autoGrow() {
  if (editorState && editorState.it.t === 'n') return;
  editorEl.style.height = 'auto';
  editorEl.style.height = Math.max(editorEl.scrollHeight, 20) + 'px';
}

function finishEdit(commit) {
  if (!editorState) return;
  const { it, orig } = editorState;
  const val = editorEl.value;
  editorState = null;
  rt.editingItem = null;
  editorEl.classList.remove('on');
  editorEl.classList.remove('note');
  editorEl.style.display = 'none';
  editorEl.blur();

  const list = items();
  const idx = list.indexOf(it);
  if (!commit) {
    it.text = orig;
    if (idx >= 0 && !orig) { list.splice(idx, 1); }
  } else {
    it.text = val;
    if (it.t === 'n') {
      // 便签高度随内容自适应
      const sc = view.scale;
      const c = document.createElement('canvas').getContext('2d');
      c.font = `500 ${it.fs}px -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif`;
      const lines = C.wrapLines(c, val || ' ', Math.max(30, it.w - 20));
      const need = lines.length * it.fs * 1.32 + 24;
      if (need > it.h) it.h = need;
    } else if (!val.trim() && idx >= 0) {
      list.splice(idx, 1);
    }
    invalidateBBox(it);
  }
  invalidateAll();
  if (commit && (it.text || '').trim()) pushHistory();
}

editorEl.addEventListener('input', () => {
  autoGrow();
  if (editorState && editorState.it.t === 'n') {
    // 便签高度实时跟随
    const it = editorState.it;
    const sc = view.scale;
    const c = document.createElement('canvas').getContext('2d');
    c.font = `500 ${it.fs}px -apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif`;
    const lines = C.wrapLines(c, editorEl.value || ' ', Math.max(30, it.w - 20));
    const need = Math.max(it.h, lines.length * it.fs * 1.32 + 24);
    if (need > it.h) {
      it.h = need;
      editorEl.style.height = Math.max(20, it.h * sc) + 'px';
      invalidateBBox(it);
      invalidateBase();
    }
  }
});
editorEl.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') { e.preventDefault(); finishEdit(true); }
  else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); finishEdit(true); }
});
editorEl.addEventListener('blur', () => { finishEdit(true); });

/* 创建新文字 */
function createText(sx, sy) {
  const w = toWorld(sx, sy);
  const it = {
    t: 'tx', id: newId(), x: w.x, y: w.y - tools.text.size / 2,
    w: Math.max(120, 260 / view.scale), text: '', fs: tools.text.size, c: tools.pen.color,
  };
  items().push(it);
  invalidateBBox(it);
  invalidateBase();
  openEditor(it);
  return it;
}

/* 创建新便签 */
function createNote(sx, sy) {
  const w = toWorld(sx, sy);
  const nw = 200, nh = 150;
  const it = {
    t: 'n', id: newId(), x: w.x - nw / 2, y: w.y - nh / 2,
    w: nw, h: nh, c: tools.note.color, text: '', fs: 17,
  };
  items().push(it);
  invalidateBBox(it);
  invalidateBase();
  pushHistory();
  return it;
}

/* ---------------------------------------------------------------- 图片插入 */
function insertImageFromSrc(src, cx, cy) {
  const im = new Image();
  im.onload = () => {
    let w = im.naturalWidth, h = im.naturalHeight;
    const maxW = 520 / view.scale;
    if (w > maxW) { h = h * maxW / w; w = maxW; }
    // 小图放大到可见尺寸(避免 1px 图标插进来看不见)
    if (w < 48 && h < 48) {
      const k = 48 / Math.max(w, h, 1);
      w *= k; h *= k;
    }
    const c = cx != null ? cx : (stage.clientWidth / 2 - view.tx) / view.scale;
    const cyc = cy != null ? cy : (stage.clientHeight / 2 - view.ty) / view.scale;
    const it = { t: 'i', id: newId(), x: c - w / 2, y: cyc - h / 2, w, h, src };
    items().push(it);
    invalidateBBox(it);
    invalidateAll();
    pushHistory();
    if (window.WB_UI) WB_UI.syncThumbsSoon();
  };
  im.src = src;
}

function readFileAsDataURL(file) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = rej;
    fr.readAsDataURL(file);
  });
}

async function insertImageFiles(files, cx, cy) {
  let n = 0;
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue;
    const url = await readFileAsDataURL(f);
    insertImageFromSrc(url, cx, cy + n * 10);
    n++;
  }
  if (n) toast(`已插入 ${n} 张图片`);
  return n;
}

/* ---------------------------------------------------------------- 手势状态 */
function beginChange() { hist.pending = C.snapshot(); }
function commitChange() {
  if (!hist.pending) return;
  const now = C.snapshot();
  if (now !== hist.pending) {
    hist.undo.push(hist.pending);
    if (hist.undo.length > 50) hist.undo.shift();
    hist.redo.length = 0;
    hist.lastKey = now;
    C.updateUndoButtons();
    if (window.WB_UI) WB_UI.syncThumbsSoon();
    if (window.WB_STORE) WB_STORE.scheduleSave();
  }
  hist.pending = null;
}

/* ---------------------------------------------------------------- 指针事件 */
let activePointerId = null;

function onDown(e) {
  if (rt.editingItem && e.target !== editorEl) finishEdit(true);
  // 中键/右键按下时阻止浏览器默认行为(中键自动滚动、右键菜单)
  if (e.button === 1 || e.button === 2) {
    try { e.preventDefault(); } catch (_) {}
  }
  // 双指: 进入缩放
  rt.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  if (rt.pointers.size === 2) {
    startPinch();
    return;
  }
  if (rt.pointers.size > 2) return;

  try { stage.setPointerCapture && stage.setPointerCapture(e.pointerId); } catch (_) {}
  activePointerId = e.pointerId;

  const sx = e.clientX, sy = e.clientY;

  // 中键 / 空格 / 手型工具 => 平移
  // 中键 / 空格 / 手型工具 / Alt+左键 => 平移
  // Alt+左键 是特意加的: 浏览器若开了"鼠标手势", 右键拖动会被浏览器抢走,
  // 而 Alt+左键拖动在任何浏览器里都不会触发手势。
  if (e.button === 1 || rt.spaceDown || tools.active === 'pan' || (e.button === 0 && e.altKey)) {
    rt.pan = { sx, sy, moved: false };
    stage.classList.add('dragging');
    return;
  }
  // 触控笔侧键 → 临时橡皮(优先于当前工具)
  if (penBarrelDown(e)) {
    startBarrelErase(sx, sy);
    return;
  }
  // 鼠标右键 = 按住拖动平移画布
  // (浏览器若启用了"鼠标手势", 右键拖动会被浏览器优先处理, 那种情况请用 Alt+左键 或中键)
  if (e.button === 2) {
    rt.pan = { sx, sy, moved: false };
    stage.classList.add('dragging');
    return;
  }

  const tool = tools.active;

  if (tool === 'pen' || tool === 'marker') {
    beginChange();
    beginStroke(e);
    return;
  }

  if (tool === 'eraser') {
    beginChange();
    rt.marquee = { x: sx, y: sy, r: tools.eraser.width / 2 };
    eraseAt(sx, sy);
    invalidateLive();
    return;
  }

  if (tool === 'select') {
    const w = toWorld(sx, sy);
    const hit = hitTest(w.x, w.y);
    if (hit) {
      if (!rt.selection.has(hit.id)) {
        rt.selection = new Set([hit.id]);
        invalidateLive();
        if (window.WB_UI) WB_UI.syncSelectionBar();
      }
      beginChange();
      rt.drag = { mode: 'move', last: { x: w.x, y: w.y }, moved: false };
      invalidateLive();
    } else {
      rt.selection.clear();
      rt.lasso = [{ x: sx, y: sy }];
      if (window.WB_UI) WB_UI.syncSelectionBar();
      invalidateLive();
    }
    return;
  }

  if (tool === 'text') {
    createText(sx, sy);
    return;
  }

  if (tool === 'note') {
    const n = createNote(sx, sy);
    rt.selection = new Set([n.id]);
    setTool('select');
    if (window.WB_UI) WB_UI.syncSelectionBar();
    // 立刻进入编辑
    setTimeout(() => openEditor(n), 30);
    return;
  }
}

function onMove(e) {
  const sx = e.clientX, sy = e.clientY;

  if (rt.pointers.has(e.pointerId)) {
    rt.pointers.set(e.pointerId, { x: sx, y: sy, type: e.pointerType });
  }

  if (rt.pinch) { movePinch(); return; }

  // 侧键橡皮: 激活中优先处理, 未激活则检测是否要进入
  if (e.pointerType === 'pen') {
    if (rt.barrelErase) {
      if (tickBarrelErase(e, sx, sy)) return;
    } else if (penBarrelDown(e)) {
      startBarrelErase(sx, sy);
      return;   // 这一下只切模式, 不擦
    }
  }
  if (rt.barrelErase) { moveBarrelErase(sx, sy); return; }

  if (rt.pan) {
    const dx = sx - rt.pan.sx, dy = sy - rt.pan.sy;
    if (Math.abs(dx) + Math.abs(dy) > 2) rt.pan.moved = true;
    panBy(dx, dy);
    rt.pan.sx = sx; rt.pan.sy = sy;
    return;
  }

  if (rt.stroke) { extendStroke(e); return; }

  if (rt.marquee) {
    rt.marquee.x = sx; rt.marquee.y = sy;
    eraseAt(sx, sy);
    invalidateLive();
    return;
  }

  if (rt.drag && rt.drag.mode === 'move') {
    const w = toWorld(sx, sy);
    const dx = w.x - rt.drag.last.x, dy = w.y - rt.drag.last.y;
    if (dx || dy) {
      rt.drag.moved = true;
      moveSelection(dx, dy);
      rt.drag.last = { x: w.x, y: w.y };
      if (window.WB_UI) WB_UI.syncSelectionBar();
    }
    return;
  }

  if (rt.lasso) {
    const last = rt.lasso[rt.lasso.length - 1];
    if (Math.hypot(sx - last.x, sy - last.y) > 2) {
      rt.lasso.push({ x: sx, y: sy });
      invalidateLive();
    }
    return;
  }
}

function onUp(e) {
  rt.pointers.delete(e.pointerId);

  if (rt.pinch) {
    if (rt.pointers.size < 2) { rt.pinch = null; }
    else return;
  }
  if (rt.pinching) { rt.pinching = false; }

  if (activePointerId === e.pointerId) {
    try { stage.releasePointerCapture && stage.releasePointerCapture(e.pointerId); } catch (_) {}
    activePointerId = null;
  }

  rt.barrel = false;
  if (rt.barrelErase) { endBarrelErase(); return; }

  if (rt.pan) {
    rt.pan = null;
    stage.classList.remove('dragging');
    return;
  }

  if (rt.stroke) { endStroke(); return; }

  if (rt.marquee) {
    rt.marquee = null;
    commitChange();
    invalidateLive();
    return;
  }

  if (rt.drag) {
    const moved = rt.drag.moved;
    rt.drag = null;
    if (moved) commitChange();
    if (window.WB_UI) WB_UI.syncSelectionBar();
    invalidateLive();
    return;
  }

  if (rt.lasso) {
    const poly = rt.lasso.map(p => toWorld(p.x, p.y));
    rt.lasso = null;
    if (poly.length > 2) {
      const hits = collectInPoly(poly);
      rt.selection = new Set(hits.map(it => it.id));
      if (hits.length) toast(`选中 ${hits.length} 个对象`);
    }
    invalidateLive();
    if (window.WB_UI) WB_UI.syncSelectionBar();
    return;
  }
}

function onCancel(e) {
  rt.pointers.delete(e.pointerId);
  rt.barrel = false;
  if (rt.barrelErase) {
    rt.barrelErase = false;
    rt.marquee = null;
    stage.classList.remove('tool-eraser');
    commitChange();
  }
  if (rt.stroke) { rt.stroke = null; hist.pending = null; invalidateAll(); }
  if (rt.pan) { rt.pan = null; stage.classList.remove('dragging'); }
  if (rt.marquee) { rt.marquee = null; commitChange(); }
  if (rt.drag) { rt.drag = null; commitChange(); }
  if (rt.lasso) { rt.lasso = null; invalidateLive(); }
  rt.pinch = null;
}

/* ---------------------------------------------------------------- 双指缩放 */
function startPinch() {
  const pts = [...rt.pointers.values()].slice(0, 2);
  if (pts.length < 2) return;
  const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  rt.pinch = {
    d0: Math.max(1, d), scale0: view.scale,
    cx: (pts[0].x + pts[1].x) / 2, cy: (pts[0].y + pts[1].y) / 2,
    tx0: view.tx, ty0: view.ty,
  };
  // 取消进行中的绘制
  rt.stroke = null;
  rt.lasso = null;
  rt.marquee = null;
  invalidateAll();
}

function movePinch() {
  const pts = [...rt.pointers.values()].slice(0, 2);
  if (pts.length < 2) return;
  const p = rt.pinch;
  const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  const cx = (pts[0].x + pts[1].x) / 2, cy = (pts[0].y + pts[1].y) / 2;
  const sc = clamp(p.scale0 * (d / p.d0), C.MIN_SCALE, C.MAX_SCALE);
  const k = sc / p.scale0;
  view.scale = sc;
  view.tx = cx - (p.cx - p.tx0) * k;
  view.ty = cy - (p.cy - p.ty0) * k;
  invalidateAll();
}

/* ---------------------------------------------------------------- 滚轮 */
function onWheel(e) {
  e.preventDefault();
  if (e.shiftKey) { panBy(-e.deltaY, 0); return; }
  if (e.altKey) { panBy(0, -e.deltaY); return; }
  // 缩放
  let dy = e.deltaY;
  if (e.deltaMode === 1) dy *= 16; else if (e.deltaMode === 2) dy *= 100;
  const factor = Math.exp(-dy * 0.0016);
  zoomAt(e.clientX, e.clientY, clamp(factor, 0.7, 1.42));
}

/* ---------------------------------------------------------------- 双击编辑 */
function onDblClick(e) {
  const w = toWorld(e.clientX, e.clientY);
  const hit = hitTest(w.x, w.y);
  if (hit && (hit.t === 'tx' || hit.t === 'n')) {
    rt.selection = new Set([hit.id]);
    openEditor(hit);
    invalidateLive();
    if (window.WB_UI) WB_UI.syncSelectionBar();
  } else if (tools.active === 'select' && !hit) {
    // 双击空白: 直接新建文字
    createText(e.clientX, e.clientY);
  }
}

/* ---------------------------------------------------------------- 绑定 */
stage.addEventListener('pointerdown', onDown);
// 中键按下会触发浏览器的"自动滚动", 单独拦掉
stage.addEventListener('mousedown', (e) => {
  if (e.button === 1) { try { e.preventDefault(); } catch (_) {} }
});
stage.addEventListener('pointermove', onMove);
stage.addEventListener('pointerup', onUp);
stage.addEventListener('pointercancel', onCancel);
stage.addEventListener('lostpointercapture', (e) => { if (activePointerId === e.pointerId) activePointerId = null; });
stage.addEventListener('wheel', onWheel, { passive: false });
stage.addEventListener('dblclick', onDblClick);
stage.addEventListener('contextmenu', (e) => e.preventDefault());

/* 空格平移 */
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !rt.editingItem) {
    if (!rt.spaceDown) { rt.spaceDown = true; updateCursorForSpace(); }
    if (e.target === document.body) e.preventDefault();
  }
  rt.ctrlDown = e.ctrlKey || e.metaKey;
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') { rt.spaceDown = false; updateCursorForSpace(); }
  rt.ctrlDown = e.ctrlKey || e.metaKey;
});
window.addEventListener('blur', () => {
  rt.spaceDown = false; rt.ctrlDown = false; updateCursorForSpace();
  rt.pointers.clear();
});

/* ---------------------------------------------------------------- 导出 */
window.WB_INPUT = {
  setTool, zoomAt, panBy, fitToContent, hitTest, collectInPoly,
  deleteSelection, duplicateSelection, bringToFront, sendToBack,
  selectedItems, moveSelection, openEditor, finishEdit, createText, createNote,
  insertImageFiles, insertImageFromSrc, readFileAsDataURL,
  beginChange, commitChange, updateCursorForSpace,
  penBarrelDown, startBarrelErase, endBarrelErase, tickBarrelErase, pressureOf,
};
})();
