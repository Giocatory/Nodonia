'use strict';
const test = require('node:test'), assert = require('node:assert'); const ND = require('./load')(), R = ND.reg;
const mk = (n, o) => { const sc = ND.makeScheme({ proto: 'kademlia', n, topo: 'full', lat: 40, jit: 15, title: 'x' }); sc.params = Object.assign({ k: 4, alpha: 2, timeout: 700, auto: true, every: 400 }, o && o.params); sc.seed = (o && o.seed) || 1; const s = new ND.Sim(ND.cleanScheme(sc)); s.start(); return s; };

test('идентификаторы уникальны, корзины не больше k и не содержат узел сам', () => {
  const s = mk(48); const ids = s.nodes.map(n => s.G_kad.ids[n.id]); assert.strictEqual(new Set(ids).size, 48);
  for (const n of s.nodes) for (const b in n.st.table) { assert.ok(n.st.table[b].length <= 4); assert.ok(!n.st.table[b].includes(n.id)); }
});
test('в исправной сети поиск всегда находит истинно ближайший узел (разные n, k, α)', () => {
  for (const [n, k, a] of [[16, 4, 2], [32, 2, 1], [32, 4, 3], [64, 8, 3], [24, 1, 1]]) for (const seed of [1, 2, 3]) {
    const s = mk(n, { seed, params: { k, alpha: a } }); s.runUntil(20000, 500000); assert.ok(s.G_kad.judged > 100, 'мало поисков'); assert.strictEqual(s.G_kad.wrong, 0, 'n=' + n + ' k=' + k + ' α=' + a + ' seed=' + seed); assert.strictEqual(s.violations.length, 0);
  }
});
test('число прыжков растёт логарифмически, а не линейно', () => {
  const hops = n => { const s = mk(n); s.runUntil(25000, 500000); return s.G_kad.hops / s.G_kad.done; };
  const h16 = hops(16), h64 = hops(64); assert.ok(h64 > h16, h16 + ' → ' + h64); assert.ok(h64 < Math.log2(64), 'сред. прыжков ' + h64 + ' ≥ log₂N'); assert.ok(h64 < h16 * 2.5);
});
test('запись и чтение: значение лежит на k репликах и читается с другого узла', () => {
  const s = mk(16, { params: { auto: false } }); s.runUntil(500); s.act('client', { id: 'store', args: { node: 'n1', key: 'файл', value: 'привет' } }); s.runUntil(s.now + 3000);
  assert.strictEqual(s.nodes.filter(n => Object.keys(n.st.data).length).length, 4); s.act('client', { id: 'get', args: { node: 'n9', key: 'файл' } }); s.runUntil(s.now + 3000); assert.strictEqual(s.G_kad.found, 1);
});
test('значение переживает отказ k−1 реплик, а поиск обходит молчащие узлы', () => {
  const s = mk(16, { params: { auto: false, k: 4 } }); s.runUntil(500); s.act('client', { id: 'store', args: { node: 'n1', key: 'ключ', value: 'v' } }); s.runUntil(s.now + 3000);
  const holders = s.nodes.filter(n => Object.keys(n.st.data).length && n.id !== 'n9'); assert.ok(holders.length >= 3);
  for (const h of holders.slice(0, 2)) s.act('crash', { node: h.id }); s.act('client', { id: 'get', args: { node: 'n9', key: 'ключ' } }); s.runUntil(s.now + 8000); assert.strictEqual(s.G_kad.found, 1);
  assert.strictEqual(s.errors.length, 0);
});
test('шаблоны Kademlia и его параметры устойчивы к экстремальным значениям', () => {
  for (const id of ['kad-16', 'kad-32', 'kad-churn']) assert.ok(R.templates.some(t => t.id === id), id);
  for (const key of ['k', 'alpha', 'timeout', 'every']) for (const v of [0, -1, Infinity, NaN, 'abc', 1e9]) { const s = mk(16); s.runUntil(1000); s.act('setparam', { key, value: v }); assert.ok(s.runUntil(s.now + 10000, 80000) < 80000, key + '=' + v); assert.ok(!s.halted); }
});
test('проверка сети знает Kademlia', () => { const t = ND.verify.tolerance('kademlia', 16); assert.strictEqual(t.model, 'crash'); assert.ok(ND.advisor.recommend({ goal: 'lookup', faults: 'crash', membership: 'open', consistency: 'eventual', scale: 'large' })[0].proto === 'kademlia'); });

const mkd = (n, seed, extra) => { const sc = ND.makeScheme({ proto: 'kademlia', n, topo: 'full', lat: 40, jit: 15, title: 'x' }); sc.params = Object.assign({ dynamic: true, k: 4, alpha: 2, timeout: 500, auto: true, every: 300, refresh: 1500 }, extra); sc.seed = seed || 1; const s = new ND.Sim(ND.cleanScheme(sc)); s.start(); return s; };
const ideal = s => { let a = 0, ide = 0; const g = s.G_kad; for (const x of s.nodes) { const cnt = {}; for (const o of s.nodes) if (o !== x) { const b = 31 - Math.clz32(g.ids[x.id] ^ g.ids[o.id]); cnt[b] = (cnt[b] || 0) + 1; } for (const b in cnt) ide += Math.min(s.params.k, cnt[b]); a += Object.values(x.st.table).reduce((t, arr) => t + arr.length, 0); } return a / ide; };

test('динамический режим: узел стартует с одним контактом, таблицы сами заполняются почти до идеала', () => {
  for (const n of [16, 32, 48]) { const s = mkd(n, 2); assert.ok(s.nodes.every(x => Object.values(x.st.table).reduce((t, a) => t + a.length, 0) === 1), 'старт: ровно один контакт'); s.runUntil(8000, 600000); assert.ok(ideal(s) >= 0.95, 'n=' + n + ' заполнено ' + Math.round(100 * ideal(s)) + '%'); assert.ok(s.nodes.every(x => x.st.joined)); }
});
test('динамический режим: после прогрева поиск всегда находит истинно ближайший узел', () => {
  for (const [n, k] of [[24, 4], [40, 3], [32, 8]]) for (const seed of [1, 2]) { const s = mkd(n, seed, { k }); s.runUntil(40000, 900000); assert.ok(s.G_kad.judged > 500, 'проверено ' + s.G_kad.judged); assert.strictEqual(s.G_kad.wrong, 0, 'n=' + n + ' k=' + k + ' seed=' + seed); assert.deepStrictEqual(s.violations, []); }
});
test('динамический режим: контакты отказавших узлов вытесняются и не «воскресают»', () => {
  const s = mkd(32, 3); s.runUntil(12000, 900000); const dead = ['n3', 'n7', 'n11', 'n15', 'n19', 'n23']; dead.forEach(d => s.act('crash', { node: d }));
  const stale = () => s.nodes.filter(n => n.up).reduce((t, n) => t + Object.values(n.st.table).flat().filter(c => dead.includes(c)).length, 0), before = stale(); assert.ok(before > 30, 'до отказа контактов на мёртвых: ' + before);
  s.runUntil(s.now + 10000, 900000); assert.strictEqual(stale(), 0, 'остались мёртвые контакты'); s.runUntil(s.now + 10000, 900000); assert.strictEqual(stale(), 0, 'мёртвые вернулись');
  assert.ok(ideal(s) > 0.6, 'таблицы остались рабочими');
});
test('динамический режим: вернувшийся узел снова находит данные; запись и чтение работают', () => {
  const s = mkd(24, 4, { auto: false }); s.runUntil(10000, 900000); s.act('client', { id: 'store', args: { node: 'n1', key: 'файл', value: 'привет' } }); s.runUntil(s.now + 3000);
  s.act('crash', { node: 'n9' }); s.runUntil(s.now + 5000); s.act('recover', { node: 'n9' }); s.runUntil(s.now + 5000); s.act('client', { id: 'get', args: { node: 'n9', key: 'файл' } }); s.runUntil(s.now + 4000);
  assert.strictEqual(s.G_kad.found, 1); assert.deepStrictEqual(s.violations, []);
});
test('шаблон kad-join в хаос-тесте: без ошибок и нарушений', () => { const r = ND.chaos.run(ND.cleanScheme(R.templates.find(t => t.id === 'kad-join').build()), { runs: 4, seconds: 40, budgetMs: 60000 }); assert.strictEqual(r.failed.length, 0, JSON.stringify(r.failed[0])); });
