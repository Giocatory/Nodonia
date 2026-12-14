'use strict';
const test = require('node:test'), assert = require('node:assert'); const ND = require('./load')(), VM = ND.vm;
const world = src => { const w = new VM.World(); w.fund('alice', 100); assert.ok(w.deploy('c', src).ok); return w; };
test('счётчик работает и копит состояние', () => { const w = world(VM.examples.find(e => e.id === 'counter').src); assert.strictEqual(w.call({ from: 'alice', to: 'c', args: [] }).ret, 1n); assert.strictEqual(w.call({ from: 'alice', to: 'c', args: [5] }).ret, 6n); });
test('бесконечный цикл с растущим стеком останавливается быстро (раньше ~1 мин)', () => {
  const w = world('PUSH 1\nloop:\nDUP\nJMP loop'), t0 = Date.now(), r = w.call({ from: 'alice', to: 'c', gasLimit: 1e6 });
  assert.ok(!r.ok && r.code === 'stack'); assert.ok(Date.now() - t0 < 2000);
});
test('бесконечный цикл ограничен числом шагов', () => { const r = world('loop:\nPUSH 1\nPOP\nJMP loop').call({ from: 'alice', to: 'c' }); assert.strictEqual(r.code, 'steps'); });
test('некорректные value/аргументы дают VMError, а не исключение', () => {
  const w = world('STOP');
  for (const v of [1.5, 'abc', -5]) { const r = w.call({ from: 'alice', to: 'c', value: v }); assert.strictEqual(r.ok, false); assert.strictEqual(r.code, 'args'); }
  assert.strictEqual(w.call({ from: 'alice', to: 'c', args: [1.5] }).code, 'args');
});
test('откат сохраняет сумму балансов', () => {
  const w = world('PUSH 1\nPUSH @bob\nTRANSFER\nREVERT'), sum = () => Object.values(w.bal).reduce((a, b) => a + b, 0n), s0 = sum();
  w.call({ from: 'alice', to: 'c', value: 10 }); assert.strictEqual(sum(), s0); assert.strictEqual(w.balance('alice'), 100n);
});
test('SAFEADD откатывает при переполнении, ADD — заворачивает', () => {
  const big = '0x' + 'f'.repeat(64);
  assert.strictEqual(world(`PUSH ${big}\nPUSH 1\nSAFEADD\nRETURN`).call({ from: 'alice', to: 'c' }).code, 'overflow');
  assert.strictEqual(world(`PUSH ${big}\nPUSH 1\nADD\nRETURN`).call({ from: 'alice', to: 'c' }).ret, 0n);
});
