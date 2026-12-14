/* Сборка: все скрипты из index.html → один app.<hash>.js, стили и сервис-воркер с предзагрузкой. Без зависимостей. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = path.resolve(__dirname, '..'), out = path.join(root, 'dist');
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(path.join(out, 'assets'), { recursive: true }); fs.mkdirSync(path.join(out, 'styles'), { recursive: true });
let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
const js = srcs.map(s => '/* ' + s + ' */\n' + fs.readFileSync(path.join(root, s), 'utf8')).join('\n;\n');
const h8 = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 8);
const jsName = 'app.' + h8(js) + '.js'; fs.writeFileSync(path.join(out, jsName), js);
const css = fs.readFileSync(path.join(root, 'styles/base.css'), 'utf8'), cssName = 'styles/base.' + h8(css) + '.css'; fs.writeFileSync(path.join(out, cssName), css);
html = html.replace(/\s*<script src="[^"]+"><\/script>/g, '').replace('styles/base.css', cssName).replace('</body>', '<script src="' + jsName + '"></script>\n</body>');
fs.writeFileSync(path.join(out, 'index.html'), html);
for (const f of ['assets/icon.svg', 'manifest.webmanifest']) fs.copyFileSync(path.join(root, f), path.join(out, f));
const pre = ['./', 'index.html', jsName, cssName, 'assets/icon.svg', 'manifest.webmanifest'];
let sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8').replace('const PRECACHE = [];', 'const PRECACHE = ' + JSON.stringify(pre) + ';').replace(/nodonia-v[\d.]+/, 'nodonia-' + h8(js + css));
fs.writeFileSync(path.join(out, 'sw.js'), sw);
console.log('dist/: ' + srcs.length + ' скриптов → ' + jsName + ' (' + (js.length / 1024).toFixed(0) + ' КБ), ' + cssName + ', sw.js');
