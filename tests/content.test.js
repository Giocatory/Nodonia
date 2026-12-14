'use strict';
const test = require('node:test'), assert = require('node:assert'); const ND = require('./load')(), R = ND.reg;
test('лабораторные ссылаются на существующие шаблоны, id уникальны', () => { const t = new Set(R.templates.map(x => x.id)), seen = new Set(); for (const l of R.labs) { assert.ok(!seen.has(l.id), l.id); seen.add(l.id); if (l.template) assert.ok(t.has(l.template), l.id); assert.ok(l.title && l.goal && l.theory, l.id); } });
test('вопросы: нет дублей, пустых и повторяющихся вариантов, есть пояснение', () => { const seen = new Set(); for (const q of R.quiz) { assert.ok(!seen.has(q.q), q.q); seen.add(q.q); assert.strictEqual(new Set(q.a).size, q.a.length, q.id); assert.ok(q.a.every(x => x && x.trim()), q.id); assert.ok(q.why, q.id); } });
test('глоссарий: термины уникальны', () => { const s = new Set(); for (const g of R.glossary) { const k = g.term.toLowerCase(); assert.ok(!s.has(k), k); s.add(k); } });
test('задания нельзя пройти бездействием', () => {
  for (const t of R.tasks) { const sim = new ND.Sim(ND.cleanScheme(t.scheme())); sim.start(); sim.runUntil(40000);
    const res = t.goals.map(g => !!g.check(sim)), got = t.goals.reduce((a, g, i) => a + (res[i] ? g.w : 0), 0), tot = t.goals.reduce((a, g) => a + g.w, 0);
    assert.ok(got / tot < 0.4, t.id + ' даёт ' + Math.round(100 * got / tot) + '% баллов без действий'); }
});
