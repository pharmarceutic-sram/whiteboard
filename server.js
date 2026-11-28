// 极简静态服务器: 让白板跑在 http://127.0.0.1:8137 上
// 好处: 浏览器允许 IndexedDB 自动保存; 剪贴板/文件接口也更完整
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { exec } = require('node:child_process');

const ROOT = path.join(__dirname, 'dist');
const PORT = Number(process.env.WB_PORT || 8137);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf', '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { res.writeHead(400); return res.end('bad request'); }
  if (urlPath === '/') urlPath = '/白板.html';
  const filePath = path.join(ROOT, urlPath);
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 ' + urlPath);
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}/`;
  console.log('');
  console.log('  白板已启动: ' + url);
  console.log('  关掉这个窗口即可停止。');
  console.log('');
  if (process.env.WB_NO_OPEN !== '1') {
    exec(`start "" "${url}"`, { shell: 'cmd.exe' });
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`端口 ${PORT} 已被占用。可能白板已经在运行, 直接打开 http://127.0.0.1:${PORT}/ 即可。`);
  } else {
    console.error(e);
  }
  process.exit(1);
});
