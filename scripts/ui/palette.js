/* Нодония — палитра команд (Ctrl+K или «/»): быстрый переход к разделам, шаблонам, темам атласа, терминам и командам. */
(function (G) {
  'use strict';
  const ND = G.ND, ui = ND.ui, h = ui.h, R = ND.reg;
  function index() {
    const out = [];
    for (const i of ui.catalog()) out.push({ t: i.title, s: i.group || 'Начало', k: 'Раздел', run: () => ui.open(i.key), hay: (i.title + ' ' + ND.t(i.title) + ' ' + (i.short || '')).toLowerCase(), w: -5 });
    for (const t of R.templates) out.push({ t: t.title, s: 'Шаблон · ' + (R.protocols[t.proto] ? R.protocols[t.proto].title : t.proto), k: 'Шаблон', run: () => { ui.pendingScheme = ND.cleanScheme(t.build()); ui.open('p:' + t.proto); }, hay: (t.title + ' ' + ND.t(t.title) + ' ' + (t.desc || '')).toLowerCase(), w: 1 });
    for (const a of R.atlas || []) out.push({ t: a.title, s: 'Атлас', k: 'Тема', run: () => { ui.atlasFocus = a.id; ui.open('w:atlas'); }, hay: (a.title + ' ' + a.text).toLowerCase(), w: 3 });
    for (const g of R.glossary || []) out.push({ t: g.term, s: 'Глоссарий', k: 'Термин', run: () => ui.open('w:glossary'), hay: (g.term + ' ' + g.def).toLowerCase(), w: 4 });
    const cmds = [['Переключить тему (светлая / тёмная)', () => ui.toggleTheme()], ['Режим «инженер» / «студент»', () => ui.toggleMode()], ['Проверить текущую сеть…', () => ui.verifyCurrent()], ['Инструкция', () => ui.showHelp()], ['Горячие клавиши', () => ui.showKeys()], ['Язык / Language', () => ui.toggleLang()], ['Диагностика', () => ui.showDiag()], ['О программе', () => ui.showAbout()]];
    for (const [t, f] of cmds) out.push({ t, s: 'Команда', k: 'Команда', run: f, hay: (t + ' ' + ND.t(t)).toLowerCase(), w: -3 });
    return out;
  }
  let open = false;
  ui.palette = function () {
    if (open) return; open = true;
    const prev = document.activeElement, all = index(); let items = [], cur = 0;
    const inp = h('input', { class: 'pal-in', type: 'text', placeholder: 'Найти раздел, шаблон сети, тему, термин или команду…', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal-list', 'aria-label': 'Поиск', autocomplete: 'off', spellcheck: 'false' });
    const list = h('ul', { class: 'pal-list', id: 'pal-list', role: 'listbox' }), ov = h('div', { class: 'pal-ov', onmousedown: e => { if (e.target === ov) close(); } }, h('div', { class: 'pal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Поиск и команды' }, inp, list, h('div', { class: 'pal-ft sm', text: '↑↓ выбор · Enter открыть · Esc закрыть' })));
    function find(q) {
      const toks = q.toLowerCase().split(/\s+/).filter(Boolean);
      if (!toks.length) return all.filter(x => x.k === 'Раздел' || x.k === 'Команда').slice(0, 30);
      const sc = [];
      for (const x of all) { let s = x.w; let ok = true; for (const t of toks) { const ti = x.t.toLowerCase().indexOf(t), hi = x.hay.indexOf(t); if (ti < 0 && hi < 0) { ok = false; break; } s += ti >= 0 ? (ti === 0 ? -6 : ti / 20) : 8; } if (ok) sc.push([s, x]); }
      return sc.sort((a, b) => a[0] - b[0]).slice(0, 14).map(a => a[1]);
    }
    function draw() {
      items = find(inp.value); cur = Math.min(cur, Math.max(0, items.length - 1)); list.innerHTML = '';
      items.forEach((x, i) => list.append(h('li', { class: 'pal-it' + (i === cur ? ' sel' : ''), role: 'option', id: 'pal-' + i, 'aria-selected': String(i === cur), onmousemove: () => { if (cur !== i) { cur = i; mark(); } }, onclick: () => go(i) }, h('span', { class: 'pal-k', text: x.k }), h('span', { class: 'pal-t', text: x.t }), h('span', { class: 'pal-s sm', text: x.s }))));
      if (!items.length) list.append(h('li', { class: 'pal-empty', text: 'Ничего не найдено' })); inp.setAttribute('aria-activedescendant', items.length ? 'pal-' + cur : '');
    }
    function mark() { [...list.children].forEach((li, i) => { li.classList.toggle('sel', i === cur); li.setAttribute('aria-selected', String(i === cur)); }); inp.setAttribute('aria-activedescendant', 'pal-' + cur); const e = list.children[cur]; if (e && e.scrollIntoView) e.scrollIntoView({ block: 'nearest' }); }
    function close() { open = false; ov.remove(); document.removeEventListener('keydown', key, true); if (prev && prev.focus) { try { prev.focus(); } catch (e) { } } }
    function go(i) { const x = items[i]; if (!x) return; close(); try { x.run(); } catch (e) { ui.toast('Не удалось выполнить: ' + e.message, 'bad'); } }
    function key(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } else if (e.key === 'ArrowDown') { e.preventDefault(); if (items.length) { cur = (cur + 1) % items.length; mark(); } } else if (e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { cur = (cur - 1 + items.length) % items.length; mark(); } } else if (e.key === 'Enter') { e.preventDefault(); go(cur); } else if (e.key === 'Tab') { e.preventDefault(); } }
    inp.addEventListener('input', () => { cur = 0; draw(); }); document.addEventListener('keydown', key, true);
    (ui.$('#modals') || document.body).append(ov); draw(); inp.focus();
  };
  document.addEventListener('keydown', e => {
    const t = e.target, typing = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); ui.palette(); }
    else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); ui.palette(); }
  });
})(typeof window !== 'undefined' ? window : globalThis);
