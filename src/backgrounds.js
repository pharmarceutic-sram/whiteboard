/*!
 * backgrounds.js —— 白板背景模板(零依赖 Canvas 2D)
 *
 * 运行环境:浏览器 <script> 直接引用,或内联进单文件 HTML(file:// 离线可用)
 * 禁止:import / require / 第三方库 / 网络请求 / 修改 ctx 变换矩阵
 *
 * 对外接口(挂到 window.WB_BG):
 *   types   : string[]  可用模板 id
 *   names   : Object    id -> 中文名
 *   draw    : function  draw(ctx, opts)
 *   minStep : number    自适应后允许的最小屏幕间距(px)
 *
 * draw(ctx, opts) 说明:
 *   ctx  已按 devicePixelRatio 设置好缩放的 2D context
 *        (坐标系 = CSS 像素,原点在画布左上角;本模块不会碰变换矩阵)
 *   opts = {
 *     type,                                  // 模板 id,未知 id 按空白处理
 *     width, height,                         // 画布 CSS 尺寸
 *     view: { tx, ty, scale },               // 世界 -> 屏幕: sx = wx*scale + tx
 *     theme: { bg, line, lineStrong, text, dark }   // 每一项都可缺省
 *   }
 *
 * 设计要点:
 *   1. 图案锚定世界坐标(平移/缩放跟随),同时屏幕步长自适应:
 *      屏幕间距 < minStep(8px) 时把世界步长依次 ×2、×4、×8… 直至 >= 8px。
 *   2. 只画可见范围:先把屏幕矩形反算回世界矩形,再枚举落在屏幕内的线/点。
 *   3. 线对齐到 Math.round(v)+0.5 的半像素,1px 线不发虚。
 *   4. 所有参数先清洗,scale/坐标异常时降级而不是产生 NaN。
 *   5. 各模板都有 LOD 与调用次数上限,极端缩放不会画上万条线/字。
 */
(function (global) {
  'use strict';

  /* ============================== 常量 ============================== */

  var BASE_WORLD_STEP = 20;    // 网格 / 点阵 / 横线的世界基础步长
  var MIN_SCREEN_STEP = 8;     // 自适应后允许的最小屏幕间距(px)
  var MAX_ITER = 4096;         // 单轴循环次数硬上限,防止极端参数卡死
  var TAU = Math.PI * 2;
  var FONT_STACK = '"Segoe UI","Microsoft YaHei","PingFang SC",system-ui,sans-serif';

  var LIGHT_THEME = { bg: '#ffffff', line: '#e6e6e6', lineStrong: '#cfcfcf', text: '#9aa0a6' };
  var DARK_THEME = { bg: '#1b1d21', line: '#2b2e34', lineStrong: '#3c414a', text: '#9aa0a6' };

  var TYPES = ['blank', 'grid', 'dots', 'lines', 'calendar', 'mindmap', 'isometric'];
  var NAMES = {
    blank: '空白',
    grid: '网格',
    dots: '点阵',
    lines: '横格纸',
    calendar: '月历',
    mindmap: '思维导图',
    isometric: '等距点阵'
  };

  /* ============================== 小工具 ============================== */

  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  function num(v, fallback) { return isNum(v) ? v : fallback; }

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function pickColor(v, fallback) {
    return (typeof v === 'string' && v.length > 0) ? v : fallback;
  }

  /** 主题清洗:允许 caller 只给部分字段,也允许 dark:true 时不带颜色 */
  function normalizeTheme(theme) {
    var src = (theme && typeof theme === 'object') ? theme : {};
    var dark = src.dark === true;
    var base = dark ? DARK_THEME : LIGHT_THEME;
    return {
      bg: pickColor(src.bg, base.bg),
      line: pickColor(src.line, base.line),
      lineStrong: pickColor(src.lineStrong, base.lineStrong),
      text: pickColor(src.text, base.text),
      dark: dark
    };
  }

  /**
   * 步长自适应(核心):
   * 屏幕间距 screen = baseWorld * scale;若 < minScreen,把世界步长按 2 的幂放大,
   * 返回同一套 world / screen / mult,保证“倍数连续且确定”(同一 scale 永远得到同一 mult,不闪)。
   */
  function stepInfo(scale, baseWorld, minScreen) {
    var raw = baseWorld * scale;
    if (!isNum(raw) || raw <= 0) return { world: baseWorld, screen: baseWorld, mult: 1 };
    if (raw >= minScreen) return { world: baseWorld, screen: raw, mult: 1 };
    var k = Math.ceil(Math.log(minScreen / raw) / Math.LN2);
    if (!isNum(k) || k < 1) k = 1;
    if (k > 40) k = 40;
    var mult = Math.pow(2, k);
    var screen = raw * mult;
    if (!isNum(screen) || screen <= 0) return { world: baseWorld, screen: baseWorld, mult: 1 };
    return { world: baseWorld * mult, screen: screen, mult: mult };
  }

  /**
   * 在屏幕区间 [0, length] 上枚举 world 网格线:位置 = origin + k * spacing。
   * 只回调落在屏幕内的线;k 用于区分“每 5 格”的主线。
   * 额外加 1e-9 容差,避免浮点抖动让正好压边的线忽隐忽现。
   */
  function eachScreenLine(origin, length, spacing, cb) {
    if (!isNum(origin) || !isNum(length) || !isNum(spacing)) return;
    if (length <= 0 || spacing <= 0) return;
    var k0 = Math.ceil((0 - origin) / spacing - 1e-9);
    var k1 = Math.floor((length - origin) / spacing + 1e-9);
    if (!isNum(k0) || !isNum(k1) || k1 < k0) return;
    var total = k1 - k0 + 1;
    if (total > MAX_ITER) k1 = k0 + MAX_ITER - 1;
    for (var k = k0; k <= k1; k++) {
      var pos = origin + k * spacing;
      if (!isFinite(pos)) continue;
      cb(pos, k);
    }
  }

  /** 收集落在屏幕区间内的网格位置(点阵用) */
  function collectPositions(origin, length, spacing) {
    var out = [];
    eachScreenLine(origin, length, spacing, function (pos) { out.push(pos); });
    return out;
  }

  /* ============================== 1. blank ============================== */
  /* blank:背景色已在主入口统一填充,什么都不画(switch 里直接 break) */

  /* ============================== 2. grid ============================== */

  function drawGrid(env) {
    var ctx = env.ctx, w = env.width, h = env.height, t = env.theme;
    var step = stepInfo(env.scale, BASE_WORLD_STEP, MIN_SCREEN_STEP);
    var sp = step.screen;
    if (!isNum(sp) || sp < 1) return;

    // 细线:跳过 5 的倍数的位置,交给主线
    ctx.strokeStyle = t.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    eachScreenLine(env.tx, w, sp, function (x, k) {
      if (k % 5 === 0) return;
      var px = Math.round(x) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
    });
    eachScreenLine(env.ty, h, sp, function (y, k) {
      if (k % 5 === 0) return;
      var py = Math.round(y) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(w, py);
    });
    ctx.stroke();

    // 每 5 格的主线(更深)
    ctx.strokeStyle = t.lineStrong;
    ctx.beginPath();
    eachScreenLine(env.tx, w, sp, function (x, k) {
      if (k % 5 !== 0) return;
      var px = Math.round(x) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
    });
    eachScreenLine(env.ty, h, sp, function (y, k) {
      if (k % 5 !== 0) return;
      var py = Math.round(y) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(w, py);
    });
    ctx.stroke();
  }

  /* ============================== 3. dots ============================== */

  function drawDots(env) {
    var ctx = env.ctx, w = env.width, h = env.height, t = env.theme;
    var step = stepInfo(env.scale, BASE_WORLD_STEP, MIN_SCREEN_STEP);
    var sp = step.screen;
    if (!isNum(sp) || sp < 1) return;

    // 半径随 scale 轻微变化(1.2px 左右,不小于 1px)
    var r = clamp(1.2 * Math.pow(env.scale, 0.16), 1, 2.4);
    if (!isNum(r) || r <= 0) return;

    // 屏幕特别大时再翻倍,避免十万级点
    var xs = [], ys = [], guard = 0;
    while (true) {
      xs = collectPositions(env.tx, w, sp);
      ys = collectPositions(env.ty, h, sp);
      if (!xs.length || !ys.length) return;
      if (xs.length * ys.length <= 90000 || guard++ > 6) break;
      sp *= 2;
      if (!isNum(sp) || sp <= 0) return;
    }

    ctx.fillStyle = t.lineStrong;
    ctx.beginPath();
    for (var i = 0; i < xs.length; i++) {
      var x = Math.round(xs[i]);
      for (var j = 0; j < ys.length; j++) {
        var y = Math.round(ys[j]);
        if (!isFinite(x) || !isFinite(y)) continue;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, TAU);
      }
    }
    ctx.fill();
  }

  /* ============================== 4. lines(横格纸) ============================== */

  function drawLines(env) {
    var ctx = env.ctx, w = env.width, h = env.height, t = env.theme;
    var step = stepInfo(env.scale, BASE_WORLD_STEP, MIN_SCREEN_STEP);
    var sp = step.screen;
    if (!isNum(sp) || sp < 1) return;

    // 横线
    ctx.strokeStyle = t.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    eachScreenLine(env.ty, h, sp, function (y) {
      var py = Math.round(y) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(w, py);
    });
    ctx.stroke();

    // 可选装饰:每 10 格一条很浅的竖向参考线
    ctx.strokeStyle = t.lineStrong;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    eachScreenLine(env.tx, w, sp * 10, function (x) {
      var px = Math.round(x) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
    });
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /* ============================== 5. calendar(月历) ============================== */

  var CAL = {
    cellW: 72,     // 单格世界宽
    cellH: 58,     // 单格世界高
    headerH: 40,   // 月份标签带高度(世界单位)
    cols: 7,
    rows: 6
  };
  var CAL_BLOCK_W = CAL.cellW * CAL.cols;              // 504 世界单位 = 一个月块宽
  var CAL_BLOCK_H = CAL.headerH + CAL.cellH * CAL.rows; // 388 世界单位 = 一个月块高

  var WEEKDAY_TABLE = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4]; // Sakamoto:月份 1..12

  function daysInMonth(year, month) {
    if (month === 2) {
      return ((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0) ? 29 : 28;
    }
    var table = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return table[month - 1] || 30;
  }

  /** 星期几(0 = 周日),纯算术,任意年份都不会产生 NaN */
  function weekdayOf(year, month, day) {
    var y = year, m = month;
    if (m < 3) y -= 1;
    var w = (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) +
      WEEKDAY_TABLE[m - 1] + day) % 7;
    w = ((w % 7) + 7) % 7;
    return isNum(w) ? w : 0;
  }

  /**
   * 月历底纹:
   * 以世界坐标铺开月块(7 列 × 6 行格子 + 顶部标签带),原点处是“当前月”;
   * 横向相邻块 = 相邻月份,纵向相邻块 = 相隔 12 个月(同一“年行”)。
   * LOD:scale 太小时整块隐藏,再大一点只剩月块边框 + 标签,再大才画格线与日期。
   */
  function drawCalendar(env) {
    var ctx = env.ctx, w = env.width, h = env.height, scale = env.scale;
    var t = env.theme, tx = env.tx, ty = env.ty;

    var blockPx = CAL_BLOCK_W * scale;
    var blockHPx = CAL_BLOCK_H * scale;
    if (!(blockPx >= 80) || !(blockHPx >= 52)) return; // LOD 0:整体隐藏,防止上万格

    var cellPx = CAL.cellW * scale;
    var cellHPx = CAL.cellH * scale;
    var showCells = cellPx >= 12;
    var showDates = cellPx >= 24;

    var halfW = CAL_BLOCK_W / 2, halfH = CAL_BLOCK_H / 2;
    var wx0 = -tx / scale, wx1 = (w - tx) / scale;
    var wy0 = -ty / scale, wy1 = (h - ty) / scale;
    var bx0 = Math.floor((wx0 + halfW) / CAL_BLOCK_W);
    var bx1 = Math.floor((wx1 + halfW) / CAL_BLOCK_W);
    var by0 = Math.floor((wy0 + halfH) / CAL_BLOCK_H);
    var by1 = Math.floor((wy1 + halfH) / CAL_BLOCK_H);
    if (!isNum(bx0) || !isNum(bx1) || !isNum(by0) || !isNum(by1)) return;
    var countX = bx1 - bx0 + 1, countY = by1 - by0 + 1;
    if (countX <= 0 || countY <= 0) return;
    if (countX * countY > 400) return; // LOD 0b:块数量上限(双保险)

    // 当前月作为锚点(每次绘制取一次,跨月自动更新)
    var now = new Date();
    var anchor = now.getFullYear() * 12 + now.getMonth();
    if (!isNum(anchor)) anchor = 2026 * 12 + 10;
    if (countX * countY > 60) showDates = false; // 日期文字总量上限

    var headerPx = CAL.headerH * scale;
    var labelPx = clamp(headerPx * 0.42, 9, 16);
    var pad = clamp(headerPx * 0.22, 5, 12);

    var leftEdge = (bx0 * CAL_BLOCK_W - halfW) * scale + tx;
    var rightEdge = ((bx1 + 1) * CAL_BLOCK_W - halfW) * scale + tx;
    var topEdge = (by0 * CAL_BLOCK_H - halfH) * scale + ty;
    var bottomEdge = ((by1 + 1) * CAL_BLOCK_H - halfH) * scale + ty;

    /* ---- 1) 月块边框(深色,一个 path) ---- */
    ctx.strokeStyle = t.lineStrong;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var ix = bx0; ix <= bx1 + 1; ix++) {
      var x = (ix * CAL_BLOCK_W - halfW) * scale + tx;
      if (!isFinite(x)) continue;
      var px = Math.round(x) + 0.5;
      ctx.moveTo(px, topEdge);
      ctx.lineTo(px, bottomEdge);
    }
    for (var iy = by0; iy <= by1 + 1; iy++) {
      var y = (iy * CAL_BLOCK_H - halfH) * scale + ty;
      if (!isFinite(y)) continue;
      var py = Math.round(y) + 0.5;
      ctx.moveTo(leftEdge, py);
      ctx.lineTo(rightEdge, py);
    }
    ctx.stroke();

    /* ---- 2) 月份内格线(细线,一个 path) ---- */
    if (showCells) {
      ctx.strokeStyle = t.line;
      ctx.beginPath();
      for (var bx = bx0; bx <= bx1; bx++) {
        var leftW = bx * CAL_BLOCK_W - halfW;
        var sxb = leftW * scale + tx;
        var sxe = (leftW + CAL_BLOCK_W) * scale + tx;
        for (var by = by0; by <= by1; by++) {
          var topW = by * CAL_BLOCK_H - halfH;
          var syGrid = (topW + CAL.headerH) * scale + ty;
          var syBottom = (topW + CAL_BLOCK_H) * scale + ty;
          if (!isFinite(sxb) || !isFinite(syGrid) || !isFinite(syBottom)) continue;

          // 标签带与格子的分隔线
          var sy = Math.round(syGrid) + 0.5;
          ctx.moveTo(sxb, sy);
          ctx.lineTo(sxe, sy);

          // 竖向格线(列 1..6)
          for (var c = 1; c < CAL.cols; c++) {
            var xv = Math.round(sxb + c * cellPx) + 0.5;
            ctx.moveTo(xv, syGrid);
            ctx.lineTo(xv, syBottom);
          }
          // 横向格线(行 1..5;第 0 行顶边就是分隔线)
          for (var rIdx = 1; rIdx < CAL.rows; rIdx++) {
            var yh = Math.round(syGrid + rIdx * cellHPx) + 0.5;
            ctx.moveTo(sxb, yh);
            ctx.lineTo(sxe, yh);
          }
        }
      }
      ctx.stroke();
    }

    /* ---- 3) 月份标签(`2026年11月`) ---- */
    ctx.fillStyle = t.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = Math.round(labelPx) + 'px ' + FONT_STACK;
    for (var lx0 = bx0; lx0 <= bx1; lx0++) {
      for (var ly0 = by0; ly0 <= by1; ly0++) {
        var total = anchor + ly0 * 12 + lx0;
        var year = Math.floor(total / 12);
        var month = total - year * 12 + 1;
        if (!isNum(year) || !isNum(month)) continue;
        if (year < -9999 || year > 9999) continue; // 极端远平移时不写离谱年份
        var lx = (lx0 * CAL_BLOCK_W - halfW) * scale + tx + pad;
        var ly = (ly0 * CAL_BLOCK_H - halfH) * scale + ty + headerPx / 2;
        if (!isFinite(lx) || !isFinite(ly)) continue;
        ctx.fillText(year + '年' + month + '月', lx, ly);
      }
    }

    /* ---- 4) 日期数字(字号随 scale 缩放,< 7px 不画) ---- */
    if (showDates) {
      var datePx = clamp(cellPx * 0.3, 7, 18);
      ctx.font = Math.round(datePx) + 'px ' + FONT_STACK;
      ctx.textAlign = 'center';
      for (var dx = bx0; dx <= bx1; dx++) {
        for (var dy = by0; dy <= by1; dy++) {
          var total2 = anchor + dy * 12 + dx;
          var year2 = Math.floor(total2 / 12);
          var month2 = total2 - year2 * 12 + 1;
          if (!isNum(year2) || !isNum(month2)) continue;
          if (year2 < -9999 || year2 > 9999) continue;
          var days = daysInMonth(year2, month2);
          // 周一作为一周起点:周日(0) 排到第 7 列
          var startCol = (weekdayOf(year2, month2, 1) + 6) % 7;
          var leftW2 = dx * CAL_BLOCK_W - halfW;
          var topW2 = dy * CAL_BLOCK_H - halfH + CAL.headerH;
          for (var d = 1; d <= days; d++) {
            var slot = startCol + d - 1;
            var row = Math.floor(slot / 7);
            if (row >= CAL.rows) continue;
            var col = slot - row * 7;
            var cx = (leftW2 + (col + 0.5) * CAL.cellW) * scale + tx;
            var cy = (topW2 + (row + 0.5) * CAL.cellH) * scale + ty;
            if (!isFinite(cx) || !isFinite(cy)) continue;
            ctx.fillText(String(d), cx, cy);
          }
        }
      }
    }
  }

  /* ============================== 6. mindmap(思维导图底纹) ============================== */

  var MINDMAP_BASE_R = 120;   // 世界单位:环半径步长
  var MINDMAP_MIN_GAP = 18;   // 屏幕最小环间距
  var MINDMAP_RAYS = 12;      // 放射线条数

  function drawMindmap(env) {
    var ctx = env.ctx, w = env.width, h = env.height, t = env.theme;
    var scale = env.scale;
    if (!(w > 0 && h > 0)) return;

    var diag = Math.sqrt(w * w + h * h);
    var cx = env.tx, cy = env.ty;
    if (!isNum(cx) || !isNum(cy)) return;

    // 原点被平移到极远时,把圆心收回到视口附近:
    // 此时圆环在屏幕里几乎就是直线,视觉差异不可见,
    // 但能避免几万像素级半径的圆弧导致路径细分爆炸。
    var nx = clamp(cx, 0, w), ny = clamp(cy, 0, h);
    var off = Math.sqrt((cx - nx) * (cx - nx) + (cy - ny) * (cy - ny));
    var maxOff = diag * 2;
    if (isNum(off) && off > maxOff) {
      var mx = w / 2, my = h / 2;
      var dx = mx - cx, dy = my - cy;
      var dl = Math.sqrt(dx * dx + dy * dy);
      if (dl > 1e-6) {
        cx = mx - (dx / dl) * maxOff;
        cy = my - (dy / dl) * maxOff;
      } else {
        cx = mx; cy = my;
      }
    }

    var dMax = 0;
    dMax = Math.max(dMax, Math.sqrt(cx * cx + cy * cy));
    dMax = Math.max(dMax, Math.sqrt((cx - w) * (cx - w) + cy * cy));
    dMax = Math.max(dMax, Math.sqrt(cx * cx + (cy - h) * (cy - h)));
    dMax = Math.max(dMax, Math.sqrt((cx - w) * (cx - w) + (cy - h) * (cy - h)));
    if (!isNum(dMax) || dMax <= 0) return;

    var step = stepInfo(scale, MINDMAP_BASE_R, MINDMAP_MIN_GAP);
    var sp = step.screen;
    if (!isNum(sp) || sp <= 0) return;

    ctx.strokeStyle = t.dark ? t.lineStrong : t.lineStrong;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 6]);
    ctx.beginPath();

    // 同心圆环(从第一个可见半径开始,数量有上限)
    var ringCount = Math.min(Math.floor(dMax / sp), 260);
    for (var i = 1; i <= ringCount; i++) {
      var r = i * sp;
      if (!isFinite(r) || r <= 0) continue;
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, TAU);
    }

    // 12 条均分放射虚线
    var rayLen = dMax * 1.02;
    for (var a = 0; a < MINDMAP_RAYS; a++) {
      var ang = a * TAU / MINDMAP_RAYS;
      var ux = Math.cos(ang), uy = Math.sin(ang);
      if (!isFinite(ux) || !isFinite(uy)) continue;
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + ux * rayLen, cy + uy * rayLen);
    }
    ctx.stroke();

    // 原点十字标记(仅在原点可见时)
    if (cx > -30 && cx < w + 30 && cy > -30 && cy < h + 30) {
      ctx.setLineDash([]);
      ctx.strokeStyle = t.lineStrong;
      ctx.beginPath();
      ctx.arc(cx, cy, 3.5, 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 8, cy); ctx.lineTo(cx + 8, cy);
      ctx.moveTo(cx, cy - 8); ctx.lineTo(cx, cy + 8);
      ctx.stroke();
    }
  }

  var ISO_BASE_WORLD = 24;    // 世界步长
  var ISO_MIN_SCREEN = 12;    // 屏幕最小间距
  var ISO_SLOPE = Math.tan(Math.PI / 6); // tan30° ≈ 0.57735
  var ISO_MAX_LINES = 900;    // 单族线数上限

  function drawIsometric(env) {
    var ctx = env.ctx, w = env.width, h = env.height, t = env.theme;
    var step = stepInfo(env.scale, ISO_BASE_WORLD, ISO_MIN_SCREEN);
    var sp = step.screen;
    if (!isNum(sp) || sp <= 0 || !(w > 0) || !(h > 0)) return;

    var k = ISO_SLOPE;
    var tx = env.tx, ty = env.ty;

    ctx.strokeStyle = t.line;
    ctx.lineWidth = 1;
    ctx.beginPath();

    // 斜率 +tan30° 的一族:y = k*x + b
    var offA = -k * tx + ty;
    if (!isNum(offA)) return;
    var startA = offA + Math.ceil((-k * w - offA) / sp) * sp;
    var n = 0;
    for (var b = startA; b <= h + sp && n < ISO_MAX_LINES; b += sp, n++) {
      if (!isFinite(b)) break;
      ctx.moveTo(0, b);
      ctx.lineTo(w, b + k * w);
    }

    // 斜率 -tan30° 的一族:y = -k*x + b
    var offB = k * tx + ty;
    if (!isNum(offB)) return;
    var startB = offB + Math.ceil((0 - offB) / sp) * sp;
    n = 0;
    for (var b2 = startB; b2 <= h + k * w + sp && n < ISO_MAX_LINES; b2 += sp, n++) {
      if (!isFinite(b2)) break;
      ctx.moveTo(0, b2);
      ctx.lineTo(w, b2 - k * w);
    }

    ctx.stroke();
  }

  /* ============================== 主入口 ============================== */

  function drawBackground(ctx, opts) {
    if (!ctx || typeof ctx.fillRect !== 'function') return;

    var o = (opts && typeof opts === 'object') ? opts : {};
    var width = num(o.width, 0);
    var height = num(o.height, 0);
    if (!(width > 0)) width = 0;
    if (!(height > 0)) height = 0;

    var view = (o.view && typeof o.view === 'object') ? o.view : {};
    var scale = num(view.scale, 1);
    if (!(scale > 0)) scale = 1;              // 0 / 负数 / NaN 都回落到 1
    scale = clamp(scale, 1e-4, 1e4);         // 极小值保护,避免 world 坐标溢出
    var tx = clamp(num(view.tx, 0), -1e9, 1e9);
    var ty = clamp(num(view.ty, 0), -1e9, 1e9);

    var theme = normalizeTheme(o.theme);
    var type = (typeof o.type === 'string') ? o.type : 'blank';

    var env = {
      ctx: ctx, width: width, height: height,
      scale: scale, tx: tx, ty: ty, theme: theme
    };

    ctx.save();
    try {
      // 统一样式基线(全部收在 save/restore 内,不污染调用方)
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'miter';

      // 背景色:用 ceil 保证边缘不留缝(超出部分被画布裁掉)
      ctx.fillStyle = theme.bg;
      ctx.fillRect(0, 0, Math.ceil(width), Math.ceil(height));

      if (width > 0 && height > 0) {
        switch (type) {
          case 'grid': drawGrid(env); break;
          case 'dots': drawDots(env); break;
          case 'lines': drawLines(env); break;
          case 'calendar': drawCalendar(env); break;
          case 'mindmap': drawMindmap(env); break;
          case 'isometric': drawIsometric(env); break;
          case 'blank':
          default: break; // 未知 type 也按空白处理,只保留背景色
        }
      }
    } catch (err) {
      // 背景出错绝不能打断白板主流程
      if (global.console && typeof global.console.warn === 'function') {
        global.console.warn('[WB_BG] 背景绘制失败:', err);
      }
    } finally {
      ctx.restore();
    }
  }

  /* ============================== 导出 ============================== */

  global.WB_BG = {
    types: TYPES,
    names: NAMES,
    draw: drawBackground,
    minStep: MIN_SCREEN_STEP
  };

})(typeof window !== 'undefined' ? window : this);
