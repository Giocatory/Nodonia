'use strict';
const test = require('node:test'), assert = require('node:assert'); const ND = require('./load')();
const INTENDED = /^(svc-|pbft-break|snap-naive|aval-weak|tm-break)/;   // учебные шаблоны, которые по замыслу нарушают инвариант (перегрузка; византийских узлов больше f)
test('все шаблоны переживают случайные отказы без ошибок, штормов и расхождения replay', { timeout: 280000 }, () => {
  const key = s => ND.sha256(s.log.map(e => e.t + e.k + (e.text || '')).join());
  for (const t of ND.reg.templates) {
    const sc = ND.cleanScheme(Object.assign(t.build(), { seed: 7 })), sim = new ND.Sim(sc), rng = new ND.RNG(99); sim.start();
    for (let i = 0; i < 25; i++) { if (rng.chance(.7)) { const a = ND.chaos.randomAct(sim, rng); sim.act(a[0], a[1]); } assert.ok(sim.runUntil(sim.now + rng.int(200, 3000), 20000) < 20000, 'шторм: ' + t.id); }
    assert.strictEqual(sim.errors.length, 0, t.id);
    if (!INTENDED.test(t.id)) assert.deepStrictEqual(sim.violations.map(v => v.text), [], t.id);
    const re = ND.Sim.replay(ND.cleanScheme(Object.assign(t.build(), { seed: 7 })), sim.hist, sim.evCount); assert.strictEqual(key(re), key(sim), 'replay: ' + t.id);
  }
});
test('Bully: после слияния сети нет ложного «нарушения» (сходится за пульс)', () => {
  const s = new ND.Sim(ND.cleanScheme(ND.reg.templates.find(t => t.id === 'bully-split').build())); s.start(); s.runUntil(8000);
  s.act('partition', { groups: [['n1', 'n2', 'n3'], ['n4', 'n5', 'n6']] }); s.runUntil(s.now + 15000); s.act('healall', {}); s.runUntil(s.now + 10000);
  assert.strictEqual(s.violations.length, 0); assert.strictEqual(s.nodes.filter(n => n.st.leader === n.id).length, 1);
});
test('Параметры всех протоколов устойчивы к экстремальным значениям', { timeout: 280000 }, () => {
  for (const id in ND.reg.protocols) { const d = ND.reg.protocols[id];
    for (const p of d.params || []) for (const v of [0, -1, Infinity, NaN, 'abc', 1e9]) {
      const s = new ND.Sim(ND.cleanScheme(d.defaultScheme ? d.defaultScheme() : ND.makeScheme({ proto: id, n: 4 }))); s.start(); s.runUntil(1000); s.act('setparam', { key: p.id, value: v });
      assert.ok(s.runUntil(s.now + 15000, 60000) < 60000, id + '.' + p.id + '=' + v); assert.ok(!s.halted, id + '.' + p.id + '=' + v);
    } }
});
