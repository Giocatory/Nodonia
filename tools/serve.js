/* Минимальный статический сервер для разработки (без зависимостей): npm run serve → http://localhost:8080 */
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..', process.argv[2] || '.'), port = +process.env.PORT || 8080;
const types = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
http.createServer((req, res) => {
  let p = path.normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, ''); if (p.endsWith(path.sep)) p += 'index.html';
  const f = path.join(root, p); if (!f.startsWith(root)) { res.writeHead(403).end(); return; }
  fs.readFile(f, (e, d) => e ? res.writeHead(404).end('not found') : res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }).end(d));
}).listen(port, () => console.log('Нодония: http://localhost:' + port + '  (корень: ' + root + ')'));
