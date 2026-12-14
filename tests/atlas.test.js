'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'); const ND = require('./load')(), R = ND.reg;
const WS = new Set(); for (const f of fs.readdirSync(path.join(__dirname, '../scripts/ui'))) { const s = fs.readFileSync(path.join(__dirname, '../scripts/ui', f), 'utf8'); for (const m of s.matchAll(/registerWorkspace\(\{\s*id: '(\w+)'/g)) WS.add(m[1]); }
test('атлас: темы уникальны, поля заполнены, уровни и разделы допустимы', () => {
  const cats = new Set(R.atlasCats.map(c => c.id)), seen = new Set(); assert.ok(R.atlas.length >= 100, 'тем: ' + R.atlas.length);
  for (const a of R.atlas) { assert.ok(cats.has(a.cat), a.title); assert.ok([1, 2, 3].includes(a.level), a.title); assert.ok(a.title && a.text.length > 60, a.title); assert.ok(!seen.has(a.title), 'дубль: ' + a.title); seen.add(a.title); }
  for (const c of R.atlasCats) assert.ok(R.atlas.some(a => a.cat === c.id), 'пустой раздел ' + c.title);
});
test('атлас: все ссылки ведут на существующие протоколы и рабочие области', () => {
  for (const a of R.atlas) if (a.link) { const [k, id] = a.link.split(':'); assert.ok(k === 'p' ? R.protocols[id] : WS.has(id) || id === 'home', a.title + ' → ' + a.link); }
});
test('рабочие области инструментов зарегистрированы', () => { for (const id of ['builder', 'calc', 'atlas', 'home']) assert.ok(WS.has(id), id); });
test('каждый протокол имеет шаблон, описание и инварианты или метрики', () => {
  for (const id in R.protocols) { const d = R.protocols[id]; assert.ok(d.title && d.short, id); assert.ok(R.templates.some(t => t.proto === id), 'нет шаблона у ' + id); assert.ok(d.invariants || d.metrics, id); }
});
