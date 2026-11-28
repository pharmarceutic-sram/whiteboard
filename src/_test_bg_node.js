/**
 * _test_bg_node.js —— 零依赖 Node 侧最小校验(不需要 node-canvas)
 *
 * 思路:用 vm 把 backgrounds.js 跑起来,传入一个“假 ctx”记录所有绘制调用与参数,
 * 然后对每个模板 × 各种极端 view 做检查:
 *   - 不抛异常、不出现 NaN / Infinity 坐标
 *   - 不调用 setTransform / translate / scale(不碰变换矩阵)
 *   - save / restore 成对
 *   - 只画可见范围内的线(调用次数有上界,且与理论值一致)
 *   - 1px 线都落在半像素上(不发虚)
 *   - calendar 真的写出了“年/月”和日期数字
 *
 * 运行:node src/_test_bg_node.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const MODULE_PATH = path.join(__dirname, 'backgrounds.js');
const code = fs.readFileSync(MODULE_PATH, 'utf8');

/* ------------------------------ 假 canvas 2D context ------------------------------ */

const TRANSFORM_METHODS = new Set([
  'setTransform', 'resetTransform', 'translate', 'scale', 'rotate', 'transform'
]);

const CTX_METHODS = [
  'save', 'restore', 'fillRect', 'clearRect', 'beginPath', 'closePath',
  'moveTo', 'lineTo', 'arc', 'rect', 'stroke', 'fill', 'fillText', 'strokeText',
  'setLineDash', 'translate', 'scale', 'rotate', 'transform', 'setTransform', 'resetTransform'
];

function makeCtx() {
  const stats = {
    calls: 0, nan: 0, samples: [], transforms: 0, saves: 0, restores: 0,
    fillTexts: [], maxAbs: 0, counts: Object.create(null), points: []
  };
  const ctx = {};
  for (const name of CTX_METHODS) {
    ctx[name] = function (...args) {
      stats.calls++;
      stats.counts[name] = (stats.counts[name] || 0) + 1;
      if (TRANSFORM_METHODS.has(name)) stats.transforms++;
      if (name === 'save') stats.saves++;
      if (name === 'restore') stats.restores++;
      if (name === 'fillText' && args.length) stats.fillTexts.push(String(args[0]));
      if ((name === 'moveTo' || name === 'lineTo') && args.length === 2 && stats.points.length < 20000) {
        stats.points.push({ op: name, x: args[0], y: args[1] });
      }
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (typeof a === 'number') {
          if (!Number.isFinite(a)) {
            stats.nan++;
            if (stats.samples.length < 4) stats.samples.push(`${name}#${i}=${a}`);
          } else if (Math.abs(a) > stats.maxAbs) {
            stats.maxAbs = Math.abs(a);
          }
        }
      }
      return undefined;
    };
  }
  ctx.measureText = () => ({ width: 10 });
  return { ctx, stats };
}

/* ------------------------------ 载入模块 ------------------------------ */

const sandbox = { window: {}, console: { warn() {}, error() {}, log: console.log } };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: MODULE_PATH });

const WB = sandbox.window.WB_BG;

/* ------------------------------ 断言工具 ------------------------------ */

let failures = 0;
let checks = 0;
function ok(cond, label, detail) {
  checks++;
  if (cond) {
    console.log(`  ✓ ${label}`);
  } else {
    failures++;
    console.log(`  ✗ ${label}${detail ? '  → ' + detail : ''}`);
  }
}

console.log('WB_BG 接口自检');
ok(!!WB && typeof WB === 'object', 'window.WB_BG 存在');
if (!WB) {
  console.log('\nFAIL: 模块没有导出 WB_BG');
  process.exit(1);
}

const REQUIRED = ['blank', 'grid', 'dots', 'lines', 'calendar', 'mindmap', 'isometric'];
ok(Array.isArray(WB.types), 'types 是数组', typeof WB.types);
ok(REQUIRED.every((t) => WB.types.includes(t)), 'types 含全部 7 个模板 id', WB.types.join(','));
ok(WB.types.length === REQUIRED.length, 'types 没有多余/重复 id', WB.types.join(','));
ok(REQUIRED.every((t) => typeof WB.names[t] === 'string' && WB.names[t].length), 'names 覆盖所有 id');
ok(typeof WB.draw === 'function', 'draw 是函数');
ok(WB.minStep === 8, 'minStep === 8', String(WB.minStep));

/* ------------------------------ 通用渲染检查 ------------------------------ */

function render(type, opts) {
  const { ctx, stats } = makeCtx();
  let error = null;
  try {
    WB.draw(ctx, opts);
  } catch (e) {
    error = e;
  }
  return { stats, error };
}

function assertClean(label, res, limit) {
  const { stats, error } = res;
  const problems = [];
  if (error) problems.push('抛异常 ' + error.message);
  if (stats.nan) problems.push('NaN 参数 ' + stats.samples.join(','));
  if (stats.transforms) problems.push('调用了变换方法 ' + stats.transforms + ' 次');
  if (stats.saves !== stats.restores) problems.push(`save/restore 不平衡 ${stats.saves}/${stats.restores}`);
  if (stats.calls > limit) problems.push(`调用次数 ${stats.calls} > 上限 ${limit}`);
  ok(problems.length === 0, label, problems.join('; '));
  return stats;
}

const VIEWS = [
  { tx: 400, ty: 300, scale: 1 },
  { tx: 400, ty: 300, scale: 2.5 },
  { tx: 400, ty: 300, scale: 0.35 },
  { tx: 400, ty: 300, scale: 0.08 },
  { tx: -1200, ty: -900, scale: 0.7 },
  { tx: 1e6, ty: -1e6, scale: 1.2 },
  { tx: 0, ty: 0, scale: 1e-4 },
  { tx: 0, ty: 0, scale: 1e4 }
];

console.log('\n各模板 × 极端 view(800×600)');
for (const type of WB.types) {
  for (const view of VIEWS) {
    const label = `${type.padEnd(9)} scale=${view.scale}`;
    const res = render(type, {
      type, width: 800, height: 600, view,
      theme: { bg: '#fff', line: '#e6e6e6', lineStrong: '#cfcfcf', text: '#9aa0a6', dark: false }
    });
    // 上限:一个屏幕内最多约 (800/8)*(600/8) 个点;每点 2 次调用;线条远小于此
    assertClean(label, res, 220000);
  }
}

console.log('\n参数保护');
const guards = [
  ['type 缺失', { width: 800, height: 600 }],
  ['view 缺失', { type: 'grid', width: 800, height: 600 }],
  ['scale = 0', { type: 'grid', width: 800, height: 600, view: { tx: 1, ty: 1, scale: 0 } }],
  ['scale = NaN', { type: 'dots', width: 800, height: 600, view: { tx: NaN, ty: NaN, scale: NaN } }],
  ['scale = 负数', { type: 'lines', width: 800, height: 600, view: { tx: 5, ty: 5, scale: -3 } }],
  ['width/height = 0', { type: 'calendar', width: 0, height: 0, view: { tx: 0, ty: 0, scale: 1 } }],
  ['theme 缺省 dark:true', { type: 'grid', width: 800, height: 600, view: { tx: 400, ty: 300, scale: 1 }, theme: { dark: true } }],
  ['未知 type', { type: 'no-such-type', width: 800, height: 600, view: { tx: 400, ty: 300, scale: 1 } }]
];
for (const [label, opts] of guards) {
  assertClean(label, render(label, opts), 5000);
}

// 无 opts / 无 ctx 不能抛
checks++;
try {
  WB.draw(makeCtx().ctx, undefined);
  ok(true, 'draw(ctx) 不带 opts 不抛异常');
} catch (e) {
  failures++;
  ok(false, 'draw(ctx) 不带 opts 不抛异常', e.message);
}
checks++;
try {
  WB.draw(null, { type: 'grid' });
  ok(true, 'draw(null, opts) 安静返回');
} catch (e) {
  failures++;
  ok(false, 'draw(null, opts) 安静返回', e.message);
}

/* ------------------------------ 只画可见范围 ------------------------------ */

console.log('\n只画可见范围(调用次数与理论值对齐)');
{
  const g = render('grid', { type: 'grid', width: 800, height: 600, view: { tx: 400, ty: 300, scale: 1 } });
  // 800/20 + 1 = 41 条竖线;600/20 + 1 = 31 条横线 → 共 72 条,每条 1 次 moveTo + 1 次 lineTo
  const moves = g.stats.counts.moveTo || 0;
  ok(moves === 72, 'scale=1 网格只画 72 条可见线', `实际 ${moves} 条`);
  ok((g.stats.counts.lineTo || 0) === 72, '每条线只画一次 lineTo', `实际 ${g.stats.counts.lineTo || 0} 次`);
}
{
  // scale 极小:自适应后间距仍 >= 8px,调用次数应有上界(不会画几万条)
  const g = render('grid', { type: 'grid', width: 800, height: 600, view: { tx: 400, ty: 300, scale: 1e-6 } });
  ok(g.stats.calls < 2000, 'scale=1e-6 时自适应仍受控', `总调用 ${g.stats.calls}`);
  ok(((g.stats.counts.moveTo || 0) < 300), 'scale=1e-6 时可见线数有上限', `moveTo ${g.stats.counts.moveTo || 0}`);
  const d = render('dots', { type: 'dots', width: 800, height: 600, view: { tx: 400, ty: 300, scale: 1e-6 } });
  ok(d.stats.calls < 200000, 'scale=1e-6 点阵调用次数有上限', `总调用 ${d.stats.calls}`);
}
{
  // 点阵数量应与 (800/sp+1)*(600/sp+1) 同量级
  const d = render('dots', { type: 'dots', width: 800, height: 600, view: { tx: 400, ty: 300, scale: 1 } });
  const dots = d.stats.counts.arc || 0;
  ok(dots === 41 * 31, 'scale=1 点阵 41×31 个点', `实际 ${dots} 个点`);
}
{
  // 横格纸:31 条横线 + 每 200 世界单位一条竖参考线(本视图 5 条)
  const l = render('lines', { type: 'lines', width: 800, height: 600, view: { tx: 400, ty: 300, scale: 1 } });
  ok((l.stats.counts.moveTo || 0) === 36, 'lines 只画 31 横 + 5 竖', `实际 ${l.stats.counts.moveTo || 0}`);
}
{
  // 像素对齐:1px 的线必须落在 半像素 上,否则会发虚
  const half = (v) => Math.abs(v - Math.floor(v) - 0.5) < 1e-9;
  const g = render('grid', { type: 'grid', width: 800, height: 600, view: { tx: 400, ty: 300, scale: 1 } });
  const pts = g.stats.points;
  const bad = pts.filter((p) => !(half(p.x) || half(p.y)));
  ok(bad.length === 0 && pts.length > 0, 'grid 所有线端点都对齐半像素',
    `${bad.length}/${pts.length} 个点未对齐,例 ${JSON.stringify(bad[0] || {})}`);

  // 每条 moveTo/lineTo 对:竖线两端 x 相同,横线两端 y 相同
  const pairs = pts.length / 2;
  let okV = true;
  for (let i = 0; i < pairs; i++) {
    const a = pts[i * 2], b = pts[i * 2 + 1];
    if (a.op !== 'moveTo' || b.op !== 'lineTo') { okV = false; break; }
    if (half(a.x)) {
      if (!half(b.x) || Math.abs(a.x - b.x) > 1e-9) { okV = false; break; }
    } else if (!half(a.y) || !half(b.y) || Math.abs(a.y - b.y) > 1e-9) {
      okV = false; break;
    }
  }
  ok(okV, 'grid 每条线的 moveTo / lineTo 对齐一致');
}
{
  // 点阵圆心落在整数像素上(更清晰)
  const d = render('dots', { type: 'dots', width: 800, height: 600, view: { tx: 400, ty: 300, scale: 1 } });
  const moves = d.stats.points.filter((p) => p.op === 'moveTo');
  const frac = moves.filter((p) => Math.abs(p.y - Math.round(p.y)) > 1e-9);
  ok(frac.length === 0 && moves.length === 1271, 'dots 圆心取整数像素',
    `非整数 ${frac.length} 个 / 共 ${moves.length} 个`);
}
{
  // 月历:必须真实写出“年/月”标签和日期数字
  const c = render('calendar', { type: 'calendar', width: 800, height: 600, view: { tx: 400, ty: 300, scale: 1 } });
  const texts = c.stats.fillTexts;
  ok(texts.some((s) => /^\d{4}年\d{1,2}月$/.test(s)), 'calendar 输出月份标签', texts.slice(0, 6).join(' | '));
  ok(texts.some((s) => /^\d{1,2}$/.test(s)), 'calendar 输出日期数字', texts.slice(0, 6).join(' | '));
  ok(texts.length > 20, 'calendar 文字数量合理(有日期)', `文字 ${texts.length} 条`);
}
{
  // 月历在极小时整体隐藏(不能画上万格)
  const c = render('calendar', { type: 'calendar', width: 800, height: 600, view: { tx: 400, ty: 300, scale: 0.02 } });
  ok(c.stats.calls < 50, '月历 scale=0.02 时隐藏', `总调用 ${c.stats.calls}`);
  ok(c.stats.fillTexts.length === 0, '月历 scale=0.02 时不写文字', `文字 ${c.stats.fillTexts.length} 条`);
}

/* ------------------------------ 汇总 ------------------------------ */

const summary = {
  pass: failures === 0,
  checks,
  failures,
  module: path.relative(process.cwd(), MODULE_PATH),
  bytes: fs.statSync(MODULE_PATH).size,
  types: WB.types,
  minStep: WB.minStep
};
console.log('\n' + JSON.stringify(summary, null, 2));
console.log(failures === 0 ? '\nPASS: 全部通过' : `\nFAIL: ${failures} 项失败`);
process.exit(failures === 0 ? 0 : 1);
