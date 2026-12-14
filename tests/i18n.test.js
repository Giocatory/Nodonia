'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm'); const ND = require('./load')(), R = ND.reg;
// словарь грузится без DOM: движку нужен только объект ND.i18n
ND.i18n = { dict: {}, rules: [] }; vm.runInThisContext(fs.readFileSync(path.join(__dirname, '../scripts/ui/i18n-en.js'), 'utf8'));
const D = ND.i18n.dict, hasRu = s => /[А-Яа-яЁё]/.test(s);
const tr = s => { if (D[s] !== undefined) return D[s]; for (const [re, fn] of ND.i18n.rules) { const m = s.match(re); if (m) return fn.apply(null, m.slice(1)); } return undefined; };

// названия языков («Русский») — единственное допустимое исключение: в переводе остаётся кириллица
test('словарь: нет дублей ключей, пустых и непереведённых значений', () => {
  const src = fs.readFileSync(path.join(__dirname, '../scripts/ui/i18n-en.js'), 'utf8'), keys = [...src.matchAll(/'((?:[^'\\]|\\.)+)': '/g)].map(m => m[1]), seen = {}, dup = [];
  for (const k of keys) { if (seen[k]) dup.push(k); seen[k] = 1; } assert.deepStrictEqual(dup, [], 'повторяющиеся ключи: ' + dup.slice(0, 5));
  for (const k in D) { assert.ok(D[k] && D[k].trim(), 'пустой перевод: ' + k); assert.ok(!hasRu(D[k]) || /^Язык/.test(k), 'в переводе осталась кириллица: ' + k + ' → ' + D[k]); }
});
test('правила: единицы, числа и шаблоны', () => {
  assert.strictEqual(tr('40 мс'), '40 ms'); assert.strictEqual(tr('1.5 с'), '1.5 s'); assert.strictEqual(tr('12 бит (≈ 4 096 попыток)'), '12 bits (≈ 4 096 attempts)'); assert.strictEqual(tr('5 узл., 10 кан.'), '5 nodes, 10 links');
  assert.strictEqual(tr('t = 2.5 с · событий 18'), 't = 2.5 s · events 18'); assert.strictEqual(tr('Верно 7 из 10 · время 1 мин 5 с'), 'Correct 7 of 10 · time 1 min 5 s'); assert.strictEqual(tr('10 вопросов'), '10 questions'); assert.strictEqual(tr('1 вопрос'), '1 question');
});
test('переведены все названия разделов, групп, шаблонов, действий и параметров протоколов (≥ 97%)', () => {
  const want = new Set(), add = s => { if (typeof s === 'string' && hasRu(s) && s.length <= 70) want.add(s); };
  for (const id in R.protocols) { const d = R.protocols[id]; add(d.title); add(d.group); (d.actions || []).forEach(a => { add(a.label); (a.args || []).forEach(x => add(x.label)); }); (d.params || []).forEach(p => { add(p.label); (p.options || []).forEach(o => add(o.t || o)); }); (d.legend || []).forEach(l => add(l.t)); }
  R.templates.forEach(t => add(t.title)); R.atlasCats.forEach(c => add(c.title));
  const miss = [...want].filter(s => tr(s) === undefined); const share = 1 - miss.length / want.size;
  assert.ok(share >= 0.97, 'переведено ' + Math.round(100 * share) + '% (' + (want.size - miss.length) + ' из ' + want.size + '); нет перевода: ' + miss.slice(0, 12).join(' | '));
});
