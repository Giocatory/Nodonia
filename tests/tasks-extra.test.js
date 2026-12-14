'use strict';
const test = require('node:test'), assert = require('node:assert'); const ND = require('./load')(), R = ND.reg;
const score = (t, sim) => { const res = t.goals.map(g => !!g.check(sim)); return { res, got: t.goals.reduce((a, g, i) => a + (res[i] ? g.w : 0), 0), tot: t.goals.reduce((a, g) => a + g.w, 0) }; };
const task = id => { const t = R.tasks.find(x => x.id === id); assert.ok(t, 'нет задания ' + id); return t; };
const mk = (t, mut) => { const sc = ND.cleanScheme(t.scheme()); if (mut) mut(sc); const s = new ND.Sim(ND.cleanScheme(sc)); s.start(); return s; };

test('t-mutex-block: эталонное решение даёт полный балл', () => {
  const t = task('t-mutex-block'), s = mk(t); s.runUntil(10000); s.act('crash', { node: 'n3' }); s.runUntil(s.now + 15000); s.act('recover', { node: 'n3' }); s.runUntil(s.now + 40000);
  const r = score(t, s); assert.strictEqual(r.got, r.tot, JSON.stringify(r.res));
});
test('t-snapshot-cut: за несколько попыток снимок с токенами в каналах достижим', () => {
  const t = task('t-snapshot-cut'); let ok = 0;
  for (const seed of [1, 2, 3, 4, 5]) { const s = mk(t, sc => { sc.seed = seed; }); s.runUntil(3000); s.act('client', { id: 'snap', args: { node: 'n1' } }); s.runUntil(s.now + 12000); if (score(t, s).got === score(t, s).tot) ok++; }
  assert.ok(ok >= 4, 'полный балл лишь в ' + ok + ' из 5 прогонов');
});
test('t-aval-agree: после усиления параметров согласие достигается для разных seed', () => {
  const t = task('t-aval-agree'); let ok = 0;
  for (let seed = 1; seed <= 8; seed++) { const s = mk(t, sc => { sc.seed = seed; sc.params = { k: 8, alpha: 6, beta: 10 }; }); s.runUntil(60000); const r = score(t, s); if (r.got === r.tot) ok++; }
  assert.strictEqual(ok, 8);
});
test('t-aval-agree: на исходных слабых параметрах задание не решено (балл < 40%)', () => {
  const t = task('t-aval-agree'), s = mk(t); s.runUntil(60000); const r = score(t, s); assert.ok(r.got / r.tot < 0.4, JSON.stringify(r));
});
test('новые вопросы: верный ответ не выдаёт длина (самый длинный не чаще 40%)', () => {
  const nq = R.quiz.filter(q => +q.id.slice(1) > 101); assert.ok(nq.length >= 16, 'новых вопросов: ' + nq.length);
  const longest = nq.filter(q => q.a[0].length === Math.max(...q.a.map(x => x.length))).length; assert.ok(longest / nq.length <= 0.4, longest + ' из ' + nq.length);
  for (const q of nq) { assert.strictEqual(new Set(q.a).size, 4, q.id); assert.ok(q.why.length > 20, q.id); }
});
test('лабораторные новых протоколов заполнены и ссылаются на существующие шаблоны', () => {
  for (const id of ['lab-mutex', 'lab-snapshot', 'lab-avalanche']) { const l = R.labs.find(x => x.id === id); assert.ok(l, id); assert.ok(l.steps.length >= 4 && l.questions.length >= 3, id); assert.ok(R.templates.some(t => t.id === l.template && t.proto === l.proto), id); }
});

test('t-kad-survive: эталонное решение даёт полный балл, бездействие — нет', () => {
  const t = task('t-kad-survive'); let s = mk(t); s.runUntil(40000); assert.ok(score(t, s).got / score(t, s).tot < 0.4);
  s = mk(t); s.runUntil(2000); s.act('client', { id: 'store', args: { node: 'n1', key: 'файл', value: 'привет' } }); s.runUntil(s.now + 3000);
  s.act('client', { id: 'get', args: { node: 'n9', key: 'файл' } }); s.runUntil(s.now + 3000);
  s.act('crash', { node: 'n4' }); s.act('crash', { node: 'n7' }); s.act('client', { id: 'get', args: { node: 'n9', key: 'файл' } }); s.runUntil(s.now + 6000);
  const r = score(t, s); assert.strictEqual(r.got, r.tot, JSON.stringify(r.res));
});
test('лабораторная Kademlia заполнена и ведёт на существующий шаблон', () => { const l = R.labs.find(x => x.id === 'lab-kademlia'); assert.ok(l && l.steps.length >= 4 && l.questions.length >= 3); assert.ok(R.templates.some(t => t.id === l.template && t.proto === 'kademlia')); });

test('t-tm-survive: остановка двух валидаторов даёт полный балл, бездействие — нет', () => {
  const t = task('t-tm-survive'); let s = mk(t); s.runUntil(40000); assert.ok(score(t, s).got / score(t, s).tot < 0.4);
  s = mk(t); s.runUntil(2000); s.act('crash', { node: 'n2' }); s.act('crash', { node: 'n5' }); s.runUntil(s.now + 30000); const r = score(t, s); assert.strictEqual(r.got, r.tot, JSON.stringify(r.res));
});
test('t-ln-refund: исполнение и возврат дают полный балл, бездействие — нет', () => {
  const t = task('t-ln-refund'); let s = mk(t); s.runUntil(40000); assert.ok(score(t, s).got / score(t, s).tot < 0.4);
  s = mk(t); s.runUntil(1000); s.act('client', { id: 'pay', args: { node: 'n1', to: 'n5', amount: 20 } }); s.runUntil(s.now + 8000);
  s.act('crash', { node: 'n3' }); s.act('client', { id: 'pay', args: { node: 'n1', to: 'n5', amount: 10 } }); s.runUntil(s.now + 25000); const r = score(t, s); assert.strictEqual(r.got, r.tot, JSON.stringify(r.res));
});
test('лабораторные Tendermint и HTLC заполнены', () => { for (const id of ['lab-tendermint', 'lab-htlc']) { const l = R.labs.find(x => x.id === id); assert.ok(l && l.steps.length >= 4 && l.questions.length >= 3, id); assert.ok(R.templates.some(t => t.id === l.template && t.proto === l.proto), id); } });
