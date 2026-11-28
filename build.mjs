import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(root, 'src');
const distDir = path.join(root, 'dist');

function readIf(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch { return null; }
}

const htmlPath = path.join(srcDir, 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');

const missing = [];
html = html.replace(/<script>\s*\/\*INLINE:([^*]+)\*\/\s*<\/script>/g, (m, file) => {
  const f = file.trim();
  const p = path.join(root, f);
  const code = readIf(p);
  if (code == null) {
    missing.push(f);
    return `<script>console.warn("[whiteboard] 缺少模块 ${f}");</script>`;
  }
  // 防止提前闭合脚本标签
  const safe = code.replace(/<\/script/gi, '<\\/script');
  return `<script>\n${safe}\n</script>`;
});

if (missing.length) {
  console.error('缺少模块: ' + missing.join(', '));
}

fs.mkdirSync(distDir, { recursive: true });
const outPath = path.join(distDir, '白板.html');
fs.writeFileSync(outPath, html, 'utf8');

const kb = (fs.statSync(outPath).size / 1024).toFixed(1);
console.log(`已生成 ${outPath}  (${kb} KB)`);
if (missing.length) process.exitCode = 2;
