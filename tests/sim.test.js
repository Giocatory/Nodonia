'use strict';
const test = require('node:test'), assert = require('node:assert'); const ND = require('./load')();
const raft = () => ND.reg.templates.find(t => t.id === 'raft-5').build();
test('Sim: один seed — один ход событий; replay совпадает', () => {
  const run = () => { const s = new ND.Sim(ND.cleanScheme(raft())); s.start(); s.runUntil(3000); s.act('crash', { node: 'n1' }); s.runUntil(9000); return s; };
  const a = run(), b = run(), key = s => ND.sha256(s.log.map(e => e.t + e.k + (e.text || '')).join());
  assert.strictEqual(key(a), key(b));
  const r = ND.Sim.replay(ND.cleanScheme(raft()), a.hist, a.evCount); assert.strictEqual(key(r), key(a));
});
test('Sim: недопустимые параметры не вызывают «шторм» и приводятся к диапазону', () => {
  for (const bad of [0, -1, NaN, Infinity, 'abc', 1e12]) {
    const s = new ND.Sim(ND.cleanScheme(raft())); s.start();
    s.act('setparam', { key: 'heartbeat', value: bad });
    assert.ok(s.runUntil(s.now + 20000, 60000) < 60000, 'шторм при heartbeat=' + bad);
    assert.ok(!s.halted);
  }
});
test('Sim: неизвестные и опасные ключи отвергаются', () => {
  const s = new ND.Sim(ND.cleanScheme(raft())); s.start();
  s.act('setparam', { key: '__proto__', value: { x: 1 } }); s.act('setcfg', { node: 'n1', key: '__proto__', value: 1 }); s.act('setcfg', { node: 'n1', key: 'нет_такого', value: 1 });
  assert.strictEqual({}.x, undefined); assert.ok(!('нет_такого' in s.byId.n1.cfg));
});
test('Sim: испорченная история не роняет загрузку', () => {
  const hist = [{ ev: 0, t: 0, kind: 'partition', args: { groups: [1, null, 'x'] } }, { ev: 0, t: 0, kind: 'at', args: {} }, { ev: 1, t: 0, kind: 'client', args: { id: 5, args: 7 } }, { ev: 1, t: 0, kind: 'zzz', args: {} }];
  const s = ND.Sim.replay(ND.cleanScheme(raft()), hist, 50); assert.ok(s.evCount >= 1); assert.strictEqual(s.errors.length, 0);
});
test('Sim: защита от шторма в один момент времени', () => {
  ND.Sim.strict = false;
  const s = new ND.Sim(ND.cleanScheme(raft())); s.start();
  const n = s.byId.n1; (function loop() { s._sched(s.now, { kind: 'call', fn: loop }); })();
  s.runUntil(1000, 1e6); assert.ok(s.halted, 'симуляция должна остановиться'); ND.Sim.strict = true;
});
test('cleanScheme: мусор, огромные массивы, чужой proto', () => {
  const sc = ND.cleanScheme({ proto: '__proto__', nodes: new Array(500).fill({ id: '<b>', name: '<img src=x>' }), links: 'x', seed: -5 });
  assert.ok(ND.reg.protocols[sc.proto]); assert.ok(sc.nodes.length <= 64); assert.ok(sc.seed >= 1);
  assert.ok(/^[A-Za-z0-9_-]*$/.test(sc.nodes[0].id));
});
test('chaos: короткая серия на Raft не находит нарушений безопасности', () => {
  const r = ND.chaos.run(ND.cleanScheme(raft()), { runs: 6, seconds: 30, budgetMs: 20000 });
  assert.strictEqual(r.failed.length, 0, JSON.stringify(r.failed[0]));
});
