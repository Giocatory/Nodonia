'use strict';
const test = require('node:test'), assert = require('node:assert'); const ND = require('./load')(), V = ND.verify;
test('сравнение: полная связность лучше цепочки по связности, точкам отказа и вердикту', { timeout: 120000 }, async () => {
  const full = ND.makeScheme({ proto: 'raft', n: 5, topo: 'full', lat: 40, jit: 15, title: 'полная' }), line = ND.makeScheme({ proto: 'raft', n: 5, topo: 'line', lat: 40, jit: 15, title: 'цепочка' });
  const A = await V.run(full, { chaosRuns: 2 }), B = await V.run(line, { chaosRuns: 2 }), c = V.compare(A, B), row = l => c.rows.find(r => r.label === l);
  assert.strictEqual(row('Единых точек отказа (узлов)').better, 'a'); assert.strictEqual(row('Связность κ').better, 'a'); assert.ok(row('Диаметр, прыжков').better === 'a');
  assert.ok(c.aWins > c.bWins && /Вариант A лучше/.test(c.summary), c.summary);
  assert.ok(A.stats.sent > 0 && A.protoMetrics.length > 0, 'в отчёте есть нагрузка и метрики протокола');
  assert.ok(V.compareMarkdown(A, B, c, 'полная', 'цепочка').includes('| Показатель |'));
});
test('сравнение: идентичные сети равноценны, метрики протокола сопоставляются по названию', { timeout: 120000 }, async () => {
  const s = ND.makeScheme({ proto: 'mutex', n: 4, topo: 'full', lat: 80, jit: 30, title: 'm' }), A = await V.run(s, { chaosRuns: 1 }), B = await V.run(s, { chaosRuns: 1 }), c = V.compare(A, B);
  assert.strictEqual(c.aWins, 0); assert.strictEqual(c.bWins, 0); assert.ok(c.rows.some(r => r.group === 'Метрики протокола'));
});
