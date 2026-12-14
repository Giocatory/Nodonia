/* Нодония — хаос-тест: серия прогонов со случайными отказами (узлы, каналы, разделы сети, действия клиента).
   Проверяет инварианты протокола, отсутствие ошибок и «штормов». Каждый провал воспроизводим по seed. Без DOM. */
(function (G) {
  'use strict';
  const ND = G.ND;

  function randomAct(sim, rng) {
    const ids = sim.nodes.map(n => n.id), r = rng.float(), pick = () => rng.pick(ids);
    if (r < .22) return ['crash', { node: pick() }];
    if (r < .42) return ['recover', { node: pick() }];
    if (r < .52 && sim.links.length) { const l = rng.pick(sim.links); return ['cut', { a: l.a, b: l.b }]; }
    if (r < .62 && sim.links.length) { const l = rng.pick(sim.links); return ['heal', { a: l.a, b: l.b }]; }
    if (r < .68 && ids.length > 1) { const sh = rng.shuffle(ids), k = rng.int(1, sh.length - 1); return ['partition', { groups: [sh.slice(0, k), sh.slice(k)] }]; }
    if (r < .72) return ['healall', {}];
    const acts = sim.def.actions || [];
    if (acts.length) {
      const a = rng.pick(acts), args = {};
      for (const x of a.args || []) args[x.id] = x.type === 'node' ? pick() : x.type === 'number' ? (x.def != null ? x.def : rng.int(x.min != null ? x.min : 1, x.max != null ? Math.min(x.max, x.min != null ? x.min + 8 : 9) : 9)) : (x.def != null ? x.def : 'v' + rng.int(1, 9));
      return ['client', { id: a.id, args }];
    }
    return ['note', { text: 'хаос: пауза' }];
  }

  /** scheme — очищенная схема; o: {runs=20, seconds=60, intensity=0.7, budgetMs=8000, seed0}.
      Возвращает {runs, done, failed:[{seed, violations, errors, halted, actions}], ms} */
  function run(scheme, o) {
    o = o || {}; const runs = ND.clamp(o.runs | 0 || 20, 1, 500), horizon = ND.clamp(+o.seconds || 60, 5, 600) * 1000, p = ND.num(o.intensity, 0.7, 0, 1);
    const base = (scheme.seed | 0) || 1, t0 = Date.now(), failed = []; let done = 0;
    for (let i = 0; i < runs; i++) {
      if (Date.now() - t0 > (o.budgetMs || 8000)) break;
      const seed = (base + i * 7919) % 2147483646 + 1, sc = ND.cleanScheme(Object.assign(ND.clone(scheme), { seed, hist: undefined }));
      const sim = new ND.Sim(sc), rng = new ND.RNG(seed ^ 0x5bd1e995); sim.start();
      while (sim.now < horizon && !sim.halted) {
        if (rng.chance(p)) { const a = randomAct(sim, rng); sim.act(a[0], a[1]); }
        if (sim.runUntil(sim.now + rng.int(200, 4000), 20000) >= 20000) { sim._halt('шторм событий в хаос-тесте'); }
      }
      done++;
      if (sim.violations.length || sim.errors.length || sim.halted) failed.push({ seed, violations: sim.violations.map(v => v.text), errors: sim.errors.map(e => e.where + ': ' + e.message), halted: sim.halted, actions: sim.hist.filter(h => h.kind !== 'note') });
    }
    return { runs, done, failed, ms: Date.now() - t0 };
  }
  ND.chaos = { run, randomAct };
})(typeof window !== 'undefined' ? window : globalThis);
