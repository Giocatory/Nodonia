'use strict';
const test = require('node:test'), assert = require('node:assert'); const ND = require('./load')();
const mk = (n, topo, params, seed) => { const sc = ND.makeScheme({ proto: 'htlc', n, topo, lat: 60, jit: 20, title: 'x' }); sc.params = Object.assign({ auto: false }, params); sc.seed = seed || 1; const s = new ND.Sim(ND.cleanScheme(sc)); s.start(); return s; };
const total = (s, id) => Object.values(s.byId[id].st.ch).reduce((a, c) => a + c.bal, 0);
const inv = s => s.violations.map(v => v.text);

test('платёж через двух посредников: отправитель −X, получатель +X, посредники в нуле', () => {
  const s = mk(5, 'line'); s.runUntil(500); const before = s.nodes.map(n => total(s, n.id));
  s.act('client', { id: 'pay', args: { node: 'n1', to: 'n5', amount: 20 } }); s.runUntil(s.now + 8000);
  const after = s.nodes.map(n => total(s, n.id)); assert.deepStrictEqual(after.map((a, i) => a - before[i]), [-20, 0, 0, 0, 20]);
  assert.deepStrictEqual(inv(s), []); assert.strictEqual(s.G_ln.lossOk + s.G_ln.lossBad, 0);
  assert.ok(Object.values(s.G_ln.ledger).every(e => e.state === 'claimed'), 'все звенья исполнены');
});
test('нехватка ликвидности на ВТОРОМ звене: отказ идёт назад, все звенья возвращены (атомарность)', () => {
  const s = mk(3, 'line', { cap: 100 }); s.runUntil(500);
  s.act('client', { id: 'pay', args: { node: 'n2', to: 'n3', amount: 40 } }); s.runUntil(s.now + 8000);   // сдвигаем ликвидность: у n2 на канале к n3 остаётся 10
  assert.strictEqual(s.byId.n2.st.ch.n3.bal, 10); assert.strictEqual(s.byId.n1.st.ch.n2.bal, 50);
  const before = s.nodes.map(n => total(s, n.id)), pays = Object.keys(s.G_ln.pays).length;
  s.act('client', { id: 'pay', args: { node: 'n1', to: 'n3', amount: 30 } }); s.runUntil(s.now + 9000);   // первое звено проходит, на втором у n2 только 10
  const pid = Object.keys(s.G_ln.pays).length; assert.strictEqual(pid, pays + 1);
  const mine = Object.entries(s.G_ln.ledger).filter(([k]) => k.startsWith(pid + ':')); assert.strictEqual(mine.length, 1, 'заблокировано было только первое звено'); assert.strictEqual(mine[0][1].state, 'refunded');
  assert.deepStrictEqual(s.nodes.map(n => total(s, n.id)), before); assert.deepStrictEqual(inv(s), []);
  assert.ok(s.log.some(e => /нет ликвидности/.test(e.text || '')), 'посредник сообщил причину отказа');
});
test('посредник отключился до исполнения: срок истекает, все звенья возвращены, деньги целы', () => {
  const s = mk(4, 'line', { delta: 1000, base: 1000 }); s.runUntil(500); const before = s.nodes.map(n => total(s, n.id));
  s.act('crash', { node: 'n3' }); s.act('client', { id: 'pay', args: { node: 'n1', to: 'n4', amount: 10 } }); s.runUntil(s.now + 15000); s.act('recover', { node: 'n3' }); s.runUntil(s.now + 5000);
  assert.deepStrictEqual(s.nodes.map(n => total(s, n.id)), before); assert.deepStrictEqual(inv(s), []); assert.ok(Object.values(s.G_ln.ledger).every(e => e.state === 'refunded'));
});
test('риск посредника: недоступен дольше delta после раскрытия секрета — теряет сумму (и это «оправданная» потеря)', () => {
  const s = mk(3, 'line', { delta: 1000, base: 1000 }); s.runUntil(500); const before = s.nodes.map(n => total(s, n.id)), t0 = s.now;
  s.act('client', { id: 'pay', args: { node: 'n1', to: 'n3', amount: 10 } });
  let guard = 0; while (!(s.G_ln.ledger['1:n2>n3'] && s.G_ln.ledger['1:n2>n3'].state === 'claimed') && guard++ < 500) s.step();
  assert.ok(guard < 500, 'получатель забрал деньги'); s.act('crash', { node: 'n2' });
  s.runUntil(t0 + 6000); s.act('recover', { node: 'n2' }); s.runUntil(s.now + 3000);
  const d = s.nodes.map((n, i) => total(s, n.id) - before[i]); assert.deepStrictEqual(d, [0, -10, 10], 'n1 вернул деньги, n2 потерял, n3 получил');
  assert.strictEqual(s.G_ln.lossOk, 10); assert.strictEqual(s.G_ln.lossBad, 0); assert.deepStrictEqual(inv(s), []);
});
test('если посредник доступен, он всегда забирает деньги (потерь без отказа узла нет): 300 платежей на разных топологиях', () => {
  for (const [n, topo] of [[6, 'ring'], [8, 'mesh'], [5, 'star']]) for (const seed of [1, 2]) {
    const s = mk(n, topo, { auto: true, every: 300, delta: 700, base: 700, maxAmt: 20 }, seed); s.runUntil(40000, 400000);
    assert.strictEqual(s.G_ln.lossBad + s.G_ln.lossOk, 0, topo + ' seed ' + seed); assert.deepStrictEqual(inv(s), [], topo); assert.ok(s.G_ln.started > 50);
  }
});
test('хаос-тест: сохранение денег выполняется всегда; потери только у недоступных', () => {
  const sc = ND.cleanScheme(ND.reg.templates.find(t => t.id === 'ln-ring6').build()); const r = ND.chaos.run(sc, { runs: 10, seconds: 40, budgetMs: 60000 });
  assert.strictEqual(r.failed.length, 0, JSON.stringify(r.failed[0]));
});
