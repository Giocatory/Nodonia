/* Нодония — локализация интерфейса. Движок: переводит видимые текстовые узлы и атрибуты (aria-label, placeholder, title) по словарю
   ND.i18n.dict (точные строки «рус → англ.») и правилам ND.i18n.rules (числа, единицы). Для динамически создаваемых элементов работает
   MutationObserver. Что в словаре не найдено — остаётся по-русски (учебное содержание: описания протоколов, лабораторные, атлас, тест).
   Переключение обратно на русский восстанавливает исходный текст. */
(function (G) {
  'use strict';
  const ND = G.ND, ui = ND.ui, I = ND.i18n = { lang: 'ru', dict: {}, rules: [] };
  const ATTRS = ['aria-label', 'placeholder', 'title'], SKIP = /^(SCRIPT|STYLE|TEXTAREA|CODE|PRE)$/;
  const orig = new WeakMap();   // текстовый узел → {ru, en}

  function t(s) {
    if (I.lang === 'ru' || typeof s !== 'string') return s;
    const m = s.match(/^(\s*)([\s\S]*?)(\s*)$/), core = m[2]; if (!core || !/[А-Яа-яЁё]/.test(core)) return s;
    let r = I.dict[core];
    if (r === undefined) for (const [re, fn] of I.rules) { const mm = core.match(re); if (mm) { r = fn.apply(null, mm.slice(1)); break; } }
    return r === undefined ? s : m[1] + r + m[3];
  }
  ND.t = t;

  function doText(n) {
    if (!n.parentElement || SKIP.test(n.parentElement.tagName)) return;
    const o = orig.get(n), cur = n.nodeValue; if (o && cur === o.en) return;
    const en = t(cur); if (en !== cur) { orig.set(n, { ru: cur, en }); n.nodeValue = en; } else if (o) orig.delete(n);
  }
  function doAttrs(e) {
    for (const a of ATTRS) {
      const v = e.getAttribute && e.getAttribute(a); if (!v) continue;
      const o = e.__i18n && e.__i18n[a]; if (o && v === o.en) continue;
      const en = t(v); if (en !== v) { (e.__i18n = e.__i18n || {})[a] = { ru: v, en }; e.setAttribute(a, en); }
    }
  }
  function doTree(root) {
    if (!root) return;
    if (root.nodeType === 3) { doText(root); return; } if (root.nodeType !== 1) return;
    doAttrs(root); for (const e of root.querySelectorAll('[aria-label],[placeholder],[title]')) doAttrs(e);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); while (w.nextNode()) doText(w.currentNode);
  }
  function restore() {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const n = w.currentNode, o = orig.get(n); if (o && n.nodeValue === o.en) { n.nodeValue = o.ru; orig.delete(n); } }
    for (const e of document.querySelectorAll('*')) if (e.__i18n) { for (const a in e.__i18n) if (e.getAttribute(a) === e.__i18n[a].en) e.setAttribute(a, e.__i18n[a].ru); e.__i18n = null; }
  }
  let mo = null;
  function observe() {
    if (mo) return; mo = new MutationObserver(recs => { if (I.lang === 'ru') return; for (const r of recs) { if (r.type === 'childList') r.addedNodes.forEach(doTree); else if (r.type === 'characterData') doText(r.target); else if (r.type === 'attributes') doAttrs(r.target); } });
    mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  I.setLang = function (lang) {
    lang = lang === 'en' ? 'en' : 'ru'; if (lang === I.lang && !I.force) return; I.lang = lang; I.force = false;
    document.documentElement.lang = lang; ui.store.set('lang', lang);
    if (lang === 'en') { observe(); doTree(document.body); document.title = t('Нодония — симулятор распределённых систем и блокчейна'); } else { restore(); document.title = 'Нодония — симулятор распределённых систем и блокчейна'; }
    const lb = document.getElementById('langbtn'); if (lb && lb.firstChild) lb.firstChild.textContent = lang === 'en' ? 'RU' : 'EN';
    if (ui.rebuildMenus) ui.rebuildMenus();
  };
  I.coverage = function () {   // для диагностики: сколько коротких русских строк на экране осталось без перевода
    const left = {}; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) { const n = w.currentNode, s = n.nodeValue.replace(/\s+/g, ' ').trim(); if (s && s.length <= 90 && /[А-Яа-яЁё]/.test(s) && !SKIP.test(n.parentElement.tagName)) left[s] = (left[s] || 0) + 1; }
    return left;
  };
  const boot = () => setTimeout(() => { if (ui.store.get('lang', 'ru') === 'en') { I.force = true; I.setLang('en'); } }, 30);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  ui.setLang = I.setLang; ui.toggleLang = () => I.setLang(I.lang === 'en' ? 'ru' : 'en');
})(typeof window !== 'undefined' ? window : globalThis);
