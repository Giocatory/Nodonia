/* Сквозные проверки интерфейса в реальном браузере (нужен Playwright: npm i -D playwright && npx playwright install chromium).
   Запуск: node tools/e2e.js [путь к index.html]. Регрессии: обрезанное дерево Меркла, «сырой» HTML вместо таблиц, подсчёт теста и экзамена,
   клавиатурное управление схемой, доступность (имена и подписи). Код возврата 1 — есть нарушения. */
'use strict';
const path = require('path');
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { try { ({ chromium } = require('/opt/npm-tools/node_modules/playwright')); } catch (e2) { console.log('Playwright не установлен — пропуск e2e'); process.exit(0); } }
const url = 'file://' + path.resolve(process.argv[2] || path.join(__dirname, '..', 'index.html'));
const fails = []; const ok = (c, m) => { if (!c) { fails.push(m); console.log('✘', m); } else console.log('✔', m); };
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1360, height: 860 } }), errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(url); await p.waitForTimeout(500);
  const open = async k => { await p.evaluate(k => ND.ui.open(k), k); await p.waitForTimeout(250); };

  // 1. дерево Меркла помещается целиком при любом числе листьев
  await open('w:merkle'); const bad = [];
  for (const n of [1, 2, 3, 5, 6, 7, 9, 13, 17, 31, 32]) {
    await p.fill('textarea', Array.from({ length: n }, (_, i) => 'tx' + (i + 1)).join('\n')); await p.dispatchEvent('textarea', 'input'); await p.waitForTimeout(80);
    const r = await p.evaluate(() => { const s = document.querySelector('#ws svg[viewBox]'); if (!s) return null; const vb = s.viewBox.baseVal; return { out: [...s.querySelectorAll('rect')].filter(r => +r.getAttribute('x') < 0 || +r.getAttribute('x') + +r.getAttribute('width') > vb.width).length, leaves: s.querySelectorAll('g[data-i]').length }; });
    if (!r || r.out || r.leaves !== n) bad.push(n);
  }
  ok(!bad.length, 'Меркл: дерево не обрезается (листьев: 1…32)' + (bad.length ? ' — сбой на ' + bad : ''));

  // 2. нигде нет «сырого» HTML в видимом тексте
  const sus = () => p.evaluate(() => { const t = document.querySelector('#ws').innerText || ''; const m = t.match(/<\/?(table|tr|td|th|div|span|b|h[1-4]|ul|li|p|code|pre)[\s>\/]|&lt;|&gt;|&amp;[a-z]+;/i); return m ? t.slice(Math.max(0, m.index - 30), m.index + 60) : null; });
  const keys = await p.evaluate(() => ND.ui.catalog().map(i => i.key).concat('w:home')), raw = {};
  for (const k of keys) { await open(k); const s = await sus(); if (s) raw[k] = s; }
  ok(!Object.keys(raw).length, 'Нет «сырого» HTML в 35+ разделах' + (Object.keys(raw).length ? ': ' + JSON.stringify(raw) : ''));

  // 3. тест и экзамен: верные ответы → 100%, таблица по темам отрисована, экзамен выставляет «5»
  for (const key of ['w:quiz', 'w:exam']) {
    await open(key); await p.click('#ws button:text-is("Начать"), #ws button:text-is("Начать экзамен")');
    for (let n = 0; n < 60; n++) {
      const q = await p.evaluate(() => { const h = document.querySelector('#ws h3'); return h ? h.textContent : null; }); if (!q) break;
      const right = await p.evaluate(q => { const Q = ND.reg.quiz.find(x => x.q === q); return Q ? Q.a[Q.c] : null; }, q); if (!right) break;
      const h = await p.evaluateHandle(r => [...document.querySelectorAll('#ws button.btn[style*="display:block"]')].find(b => b.textContent === r), right), el = h.asElement(); if (!el) break; await el.click();
      const nx = await p.$('#ws button:text-is("Дальше"), #ws button:text-is("Результат")'); if (!nx) break; await nx.click(); await p.waitForTimeout(8);
    }
    await p.waitForTimeout(200);
    const r = await p.evaluate(() => ({ big: (document.querySelector('.score .big') || {}).textContent, rows: document.querySelectorAll('.tblwrap tr').length, bars: document.querySelectorAll('.pbar').length, grade: (document.querySelector('.callout b') || {}).textContent || '' }));
    ok(r.big === '100%' && r.rows >= 2 && r.bars >= 1 && !(await sus()), key + ': итог 100%, таблица по темам отрисована (' + r.rows + ' строк)');
    if (key === 'w:exam') ok(/оценка 5/.test(r.grade), 'Экзамен: оценка «5» при 100%');
  }

  // 4. схема управляется с клавиатуры
  await open('p:raft'); await p.focus('.nd[data-id=n2]'); await p.keyboard.press('m'); await p.waitForTimeout(150);
  ok(await p.evaluate(() => !!document.activeElement.closest('.ctxm')), 'Клавиатура: M открывает меню узла и переводит в него фокус');
  await p.keyboard.press('Escape'); ok(await p.evaluate(() => document.activeElement.dataset.id === 'n2'), 'Клавиатура: Esc возвращает фокус на узел');

  // 4b. язык: переключение на английский переводит оболочку, обратное переключение точно восстанавливает русский
  await open('w:home'); const menuRu = await p.$$eval('.menus .menu > button', e => e.map(x => x.textContent).join('|'));
  await p.click('#langbtn'); await p.waitForTimeout(250);
  const menuEn = await p.$$eval('.menus .menu > button', e => e.map(x => x.textContent).join('|'));
  ok(menuEn === 'File|Edit|Simulation|Tools|Practice|Help' && await p.evaluate(() => document.documentElement.lang === 'en'), 'Язык: меню переведено на английский (' + menuEn + ')');
  await open('p:raft'); await p.waitForTimeout(250); const raftTitle = await p.evaluate(() => document.querySelector('#ws').innerText.slice(0, 400));
  ok(/Select/.test(raftTitle) && /Templates/.test(raftTitle) && /Step/.test(raftTitle), 'Язык: панель симулятора переведена');
  await p.click('#langbtn'); await p.waitForTimeout(250);
  ok(await p.$$eval('.menus .menu > button', e => e.map(x => x.textContent).join('|')) === menuRu && await p.evaluate(() => document.documentElement.lang === 'ru'), 'Язык: обратное переключение восстанавливает русский');

  // 5. доступность: нет безымянных кнопок и полей
  let noName = 0, noLabel = 0;
  for (const k of keys) { await open(k); const r = await p.evaluate(() => { const vis = e => e.getBoundingClientRect().width > 0; const nm = e => (e.getAttribute('aria-label') || e.textContent || e.title || '').trim(); let a = 0, l = 0; for (const e of document.querySelectorAll('button,a[href]')) if (vis(e) && !nm(e)) a++; for (const e of document.querySelectorAll('input:not([type=hidden]),select,textarea')) if (vis(e) && !(e.getAttribute('aria-label') || e.title || e.closest('label'))) l++; return [a, l]; }); noName += r[0]; noLabel += r[1]; }
  ok(!noName && !noLabel, 'Доступность: безымянных кнопок ' + noName + ', полей без подписи ' + noLabel);
  ok(!errs.length, 'Нет ошибок в консоли' + (errs.length ? ': ' + errs.slice(0, 3) : ''));
  await b.close(); console.log(fails.length ? '\nНАРУШЕНИЙ: ' + fails.length : '\nВсе e2e-проверки пройдены'); process.exit(fails.length ? 1 : 0);
})();
