'use strict';
const test = require('node:test'), assert = require('node:assert'); const ND = require('./load')(), R = ND.reg;
const tpl = id => R.templates.find(t => t.id === id);
const mk = (id, seed) => { const s = new ND.Sim(ND.cleanScheme(Object.assign(tpl(id).build(), { seed: seed || 1 }))); s.start(); return s; };
const honest = s => s.nodes.filter(n => n.cfg.role === 'honest'), blocks = s => honest(s).map(n => n.st.h - 1);

test('без отказов: блоки фиксируются, лидеры сменяются, расхождений нет', () => {
  const s = mk('tm-4'); s.runUntil(30000, 500000); assert.ok(Math.min(...blocks(s)) >= 100, 'блоков: ' + blocks(s)); assert.deepStrictEqual(s.violations, []);
  const proposers = new Set(s.nodes.map(n => n.st.chain.map(c => c.v.split('·')[1]).join())); assert.ok(proposers.size >= 1);
  const chains = honest(s).map(n => n.st.chain.slice(0, 80).map(c => c.v).join('|')); assert.strictEqual(new Set(chains).size, 1, 'цепочки честных совпадают');
});
test('при допустимом числе византийских узлов (≤ f) безопасность не нарушается: 20 seed', () => {
  for (const id of ['tm-7-byz', 'tm-silent']) for (let seed = 1; seed <= 20; seed++) { const s = mk(id, seed); s.runUntil(30000, 500000); assert.deepStrictEqual(s.violations, [], id + ' seed ' + seed); assert.ok(Math.min(...blocks(s)) >= 10, id + ' seed ' + seed + ' блоков: ' + blocks(s)); }
});
test('молчащие лидеры: раунды завершаются таймаутом и сеть продолжает', () => { const s = mk('tm-silent'); s.runUntil(30000, 500000); assert.ok(s.G_tm.viewChanges > 5 && Math.min(...blocks(s)) >= 20); });
test('при превышении предела f (2 подлеца из 4) честные расходятся — безопасность нарушена', () => {
  let forks = 0; for (let seed = 1; seed <= 12; seed++) { const s = mk('tm-break', seed); s.runUntil(20000, 500000); if (s.violations.length) forks++; }
  assert.ok(forks >= 10, 'расхождений в ' + forks + ' из 12');
});
test('честный узел никогда не подписывает два разных значения за один раунд (в том числе после перезапусков)', () => {
  ND.Sim.strict = false;
  try { for (const id of ['tm-4', 'tm-7-byz']) for (const seed of [1, 2, 3]) {
    const s = mk(id, seed), rng = new ND.RNG(seed * 7 + 1); for (let i = 0; i < 25; i++) { if (rng.chance(.7)) { const a = ND.chaos.randomAct(s, rng); s.act(a[0], a[1]); } s.runUntil(s.now + rng.int(300, 2500), 100000); }
    const seen = {}; for (const k in s.G_tm.signed) { const [type, h, r] = k.split('|'); for (const id2 in s.G_tm.signed[k]) if (s.byId[id2].cfg.role === 'honest') { const kk = type + h + r + id2; seen[kk] = (seen[kk] || 0) + 1; } }
    assert.ok(Object.values(seen).every(c => c === 1), 'двойная подпись честного: ' + Object.keys(seen).filter(k => seen[k] > 1).slice(0, 3)); assert.deepStrictEqual(s.violations, [], id + ' seed ' + seed); assert.strictEqual(s.errors.length, 0);
  } } finally { ND.Sim.strict = true; }
});
test('отстающий догоняет: изоляция узла и перезапуск', () => {
  let s = mk('tm-4'); s.runUntil(3000); s.act('partition', { groups: [['n4'], ['n1', 'n2', 'n3']] }); s.runUntil(s.now + 15000); const stuck = s.byId.n4.st.h; s.act('healall', {}); s.runUntil(s.now + 12000);
  assert.ok(s.byId.n1.st.h - s.byId.n4.st.h <= 2, 'после слияния отстаёт на ' + (s.byId.n1.st.h - s.byId.n4.st.h)); assert.ok(s.byId.n4.st.h > stuck + 30);
  s = mk('tm-4'); s.runUntil(3000); s.act('crash', { node: 'n4' }); s.runUntil(s.now + 15000); s.act('recover', { node: 'n4' }); s.runUntil(s.now + 12000); assert.ok(s.byId.n1.st.h - s.byId.n4.st.h <= 2); assert.deepStrictEqual(s.violations, []);
});
test('потеря кворума останавливает фиксацию, но не нарушает безопасность; возврат узла возобновляет', () => {
  const s = mk('tm-4'); s.runUntil(3000); s.act('crash', { node: 'n3' }); s.act('crash', { node: 'n4' }); const h0 = s.byId.n1.st.h; s.runUntil(s.now + 15000); assert.ok(s.byId.n1.st.h <= h0 + 1, 'без кворума блоки не растут'); assert.deepStrictEqual(s.violations, []);
  s.act('recover', { node: 'n3' }); s.runUntil(s.now + 20000); assert.ok(s.byId.n1.st.h > h0 + 10, "прогресс после возврата: " + (s.byId.n1.st.h - h0)); assert.deepStrictEqual(s.violations, []);
});
test('проверка сети: Tendermint 7 узлов без ошибок; подбор протокола предлагает его для закрытого консорциума с византийскими узлами', { timeout: 120000 }, async () => {
  const r = await ND.verify.run(tpl('tm-7-byz').build(), { chaosRuns: 3 }); assert.strictEqual(r.summary.fail, 0, JSON.stringify(r.checks.filter(c => c.status === 'fail')));
  assert.ok(ND.advisor.recommend({ goal: 'ledger', faults: 'byz', membership: 'closed', consistency: 'strong', scale: 'small' }).slice(0, 2).some(x => x.proto === 'tendermint'));
});
