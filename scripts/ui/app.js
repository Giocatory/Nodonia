/* Нодония — оболочка: меню, левая навигация, рабочие области, темы, справка, горячие клавиши. */
(function (G) {
  'use strict';
  const ND = G.ND, ui = ND.ui, h = ui.h, esc = ND.esc;
  ui.GROUP_ORDER = ['Основы', 'Распространение и согласование', 'Консенсус', 'Транзакции и репликация', 'Данные и маршрутизация', 'Блокчейн', 'Архитектуры', 'Инструменты', 'Практика'];
  const spaces = {};
  ui.registerWorkspace = def => { spaces[def.id] = def; ND.reg.workspaces.push(def); return def; };
  ui.cur = null; ui.curKey = null;

  /* ---------- каталог: протоколы кластера + прочие области ---------- */
  ui.catalog = function () {
    const items = [];
    for (const id in ND.reg.protocols) { const p = ND.reg.protocols[id]; items.push({ key: 'p:' + id, title: p.title, group: p.group || 'Основы', short: p.short || '', order: p.order || 50, kind: 'кластер' }); }
    for (const id in spaces) { const w = spaces[id]; if (w.hidden) continue; items.push({ key: 'w:' + id, title: w.title, group: w.group || 'Основы', short: w.short || '', order: w.order || 50, kind: w.group === 'Практика' ? 'практика' : 'лаборатория' }); }
    items.sort((a, b) => ui.GROUP_ORDER.indexOf(a.group) - ui.GROUP_ORDER.indexOf(b.group) || a.order - b.order || a.title.localeCompare(b.title, 'ru'));
    return items;
  };
  function buildRail() {
    const rail = ui.$('#rail'); rail.innerHTML = '';
    rail.append(h('button', { 'data-k': 'w:home', onclick: () => ui.open('w:home') }, h('i'), 'Начало'));
    let g = null;
    for (const it of ui.catalog()) {
      if (it.group !== g) { g = it.group; rail.append(h('h5', { text: g })); }
      rail.append(h('button', { 'data-k': it.key, title: it.short, onclick: () => ui.open(it.key) }, h('i'), it.title));
    }
  }
  function markRail() { ui.$$('#rail button').forEach(b => b.classList.toggle('on', b.dataset.k === ui.curKey)); }

  /** открыть область: 'p:raft' (протокол в кластере) или 'w:id' (рабочая область); opts передаются в mount */
  ui.open = function (key, opts) {
    const root = ui.$('#ws');
    if (ui.cur && ui.cur.unmount) { try { ui.cur.unmount(); } catch (e) { console.error(e); } }
    ui.cur = null; root.innerHTML = ''; ui.curKey = key;
    let def, o = Object.assign({}, opts);
    if (key.startsWith('p:')) { def = spaces.cluster; o.proto = key.slice(2); } else def = spaces[key.slice(2)];
    if (!def) { key = 'w:home'; ui.curKey = key; def = spaces.home; }
    document.title = (key.startsWith('p:') ? ND.reg.protocols[o.proto].title : def.title) + ' — Нодония';
    try { ui.cur = def.mount(root, o) || {}; } catch (e) { console.error(e); root.append(h('div', { class: 'page' }, h('div', { class: 'callout bad', text: 'Ошибка при открытии раздела: ' + e.message }))); }
    ui.cur.key = key; markRail();
    try { history.replaceState(null, '', '#' + key.replace(':', '=')); } catch (e) { }
    ui.store.set('last', key);
    document.body.classList.remove('rail-open');
    ui.$('#ws').scrollTop = 0;
  };
  ui.reopen = () => ui.open(ui.curKey);

  /* ---------- темы ---------- */
  function setTheme(t) { if (t) document.documentElement.setAttribute('data-theme', t); else document.documentElement.removeAttribute('data-theme'); if (t) ui.store.set('theme', t); }
  ui.toggleTheme = () => { const cur = document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); setTheme(cur === 'dark' ? 'light' : 'dark'); };

  /* ---------- меню ---------- */
  const call = (name, ...a) => { if (ui.cur && ui.cur[name]) return ui.cur[name](...a); ui.toast('Это действие недоступно в текущем разделе'); };
  const MENUS = () => [
    ['Файл', [
      ['Новая схема', () => call('newScheme'), ''], ['Открыть схему или сеанс…', () => call('openFile'), 'Ctrl+O'], ['Сохранить схему и сеанс…', () => call('saveFile'), 'Ctrl+S'], '-',
      ['Журнал событий (CSV)', () => call('exportLog')], ['Трасса событий (NDJSON)', () => call('exportTrace')], ['Снимок схемы (SVG)', () => call('exportSvg')], ['Скопировать ссылку на схему', () => call('shareLink')], '-',
      ['Сбросить все сохранённые данные…', async () => { if (await ui.confirm('Удалить сохранённые схемы, результаты заданий и настройки из этого браузера?', 'Удалить')) { Object.keys(localStorage).filter(k => k.startsWith('nd.')).forEach(k => localStorage.removeItem(k)); location.reload(); } }],
    ]],
    ['Правка', [['Отменить', () => call('undo'), 'Ctrl+Z'], ['Вернуть', () => call('redo'), 'Ctrl+Y'], ['Удалить выбранное', () => call('deleteSel'), 'Del']]],
    ['Симуляция', [['Пуск / пауза', () => call('toggle'), 'Пробел'], ['Шаг вперёд', () => call('stepFwd'), '→'], ['Шаг назад', () => call('stepBack'), '←'], ['Начать заново', () => call('resetSim'), 'R'], '-', ['Перемешать seed (другой «случай»)', () => call('newSeed')], '-', ['Проверить сеть…', () => ui.verifyCurrent()]]],
    ['Инструменты', [['Конструктор сети', () => ui.open('w:builder')], ['Калькуляторы', () => ui.open('w:calc')], ['Атлас: карта области', () => ui.open('w:atlas')], '-', ['Поиск и команды', () => ui.palette(), 'Ctrl K']]],
    ['Практика', [['Лабораторные работы', () => ui.open('w:labs')], ['Задания с автопроверкой', () => ui.open('w:tasks')], ['Экзамен', () => ui.open('w:exam')], ['Тест по теории', () => ui.open('w:quiz')], ['Глоссарий', () => ui.open('w:glossary')]]],
    ['Справка', [['Инструкция', () => ui.showHelp(), 'F1'], ['Горячие клавиши', () => ui.showKeys()], ['Подсказки «?» вкл/выкл', () => { document.body.classList.toggle('nohelp'); ui.store.set('nohelp', document.body.classList.contains('nohelp')); }], ['Светлая / тёмная тема', () => ui.toggleTheme()], ['Язык / Language', () => ui.toggleLang()], ['Режим «инженер» (компактно, без подсказок)', () => ui.toggleMode()], '-', ['Диагностика…', () => ui.showDiag()], ['О программе', () => ui.showAbout()]]],
  ];
  function buildTop() {
    const top = ui.$('#top'); top.innerHTML = '';
    top.append(h('button', { id: 'burger', class: 'ib', 'aria-label': 'Разделы', text: '☰', onclick: () => document.body.classList.toggle('rail-open') }));
    top.append(h('a', { class: 'logo', href: '#w=home', onclick: e => { e.preventDefault(); ui.open('w:home'); }, html: '<svg viewBox="0 0 32 32"><g stroke="#8b93ff" stroke-width="2" fill="none"><path d="M16 5 6 11v10l10 6 10-6V11z"/><path d="M6 11l10 6 10-6M16 17v10"/></g><g fill="#2dd4bf"><circle cx="16" cy="5" r="3"/><circle cx="6" cy="11" r="2.4"/><circle cx="26" cy="11" r="2.4"/><circle cx="6" cy="21" r="2.4"/><circle cx="26" cy="21" r="2.4"/><circle cx="16" cy="27" r="3"/></g></svg><span>Нодония</span>' }));
    const menus = h('div', { class: 'menus', role: 'menubar' });
    top.append(h('button', { id: 'menubtn', class: 'ib', 'aria-label': 'Меню', text: 'Меню ▾', onclick: e => { e.stopPropagation(); document.body.classList.toggle('menus-open'); } }), menus);
    for (const [title, items] of MENUS()) {
      const dd = h('div', { class: 'dd' });
      for (const it of items) dd.append(it === '-' ? h('hr') : h('button', { onclick: () => { close(); it[1](); } }, h('span', { text: it[0] }), it[2] ? h('kbd', { text: it[2] }) : null));
      const m = h('div', { class: 'menu' }, h('button', { text: title, 'aria-haspopup': 'true', onclick: e => { e.stopPropagation(); const o = m.classList.contains('open'); close(true); if (!o) m.classList.add('open'); m.firstChild.setAttribute('aria-expanded', String(!o)); } }), dd);
      menus.append(m);
    }
    top.append(h('span', { class: 'sp' }));
    top.append(h('button', { id: 'langbtn', class: 'ib', 'aria-label': 'Language / Язык', title: 'Language / Язык', onclick: e => { e.stopPropagation(); ui.toggleLang(); } }, h('span', { text: 'EN' })));
    top.append(h('button', { id: 'palbtn', class: 'ib', 'aria-label': 'Поиск и команды (Ctrl+K)', title: 'Поиск и команды (Ctrl+K)', onclick: e => { e.stopPropagation(); ui.palette(); } }, '⌕ ', h('span', { class: 'palhint', text: 'Поиск' })));
    top.append(h('button', { class: 'ib', title: 'Подсказки «?»', 'aria-label': 'Подсказки', html: '?', onclick: () => { document.body.classList.toggle('nohelp'); ui.store.set('nohelp', document.body.classList.contains('nohelp')); } }));
    top.append(h('button', { class: 'ib', title: 'Тема', 'aria-label': 'Сменить тему', html: '◐', onclick: () => ui.toggleTheme() }));
    function close(keepPanel) { ui.$$('.menu.open').forEach(x => { x.classList.remove('open'); x.firstChild.setAttribute('aria-expanded', 'false'); }); if (keepPanel !== true) document.body.classList.remove('menus-open'); }
    document.addEventListener('click', close);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  }

  /* ---------- справка ---------- */
  ui.showHelp = function (id) {
    const secs = ND.reg.help; if (!secs.length) return ui.toast('Справка не загружена');
    const body = h('div', { style: 'display:grid;grid-template-columns:200px 1fr;gap:16px' });
    const nav = h('div', { style: 'border-right:1px solid var(--bd);padding-right:10px' }), cont = h('div');
    const show = s => { cont.innerHTML = '<h2 style="margin-top:0">' + esc(s.title) + '</h2>' + s.html; ui.$$('button', nav).forEach(b => b.classList.toggle('on', b.dataset.id === s.id)); };
    secs.forEach(s => nav.append(h('button', { class: 'btn sm', 'data-id': s.id, style: 'display:block;width:100%;margin:3px 0;text-align:left', text: s.title, onclick: () => show(s) })));
    body.append(nav, cont); show(secs.find(s => s.id === id) || secs[0]);
    ui.modal({ title: 'Инструкция', body, size: 'wide' });
  };
  ui.showKeys = () => ui.modal({ title: 'Горячие клавиши', body: ui.table(['Клавиша', 'Действие'], [['Пробел', 'пуск / пауза симуляции'], ['→ / ←', 'шаг вперёд / назад (на одно событие)'], ['R', 'начать симуляцию заново'], ['Ctrl+Z / Ctrl+Y', 'отменить / вернуть правку схемы'], ['Del', 'удалить выбранный узел или канал'], ['Ctrl+S / Ctrl+O', 'сохранить / открыть схему'], ['F1', 'инструкция'], ['Esc', 'закрыть окно, отменить режим'], ['Правая кнопка на узле', 'отказ, восстановление, действия клиента']]) });
  ui.showAbout = () => ui.modal({ title: 'О программе', body: '<p><b>Нодония</b> — открытый учебный симулятор распределённых систем и блокчейна. Версия ' + ND.version + '.</p><p>Всё работает в вашем браузере: без сервера, регистрации и сборки. Сеансы воспроизводимы: одинаковая схема и seed дают одинаковый ход событий.</p><p class="mt">Лицензия AGPL-3.0-or-later. Модели учебные: они показывают принципы, а не заменяют промышленные реализации (в частности, криптография здесь — для обучения, не для защиты реальных средств).</p>' });

  /* ---------- начальная страница ---------- */
  function heroSvg() {
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), mk = (t, a) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
    svg.setAttribute('viewBox', '0 0 320 240'); svg.setAttribute('class', 'hero-svg'); svg.setAttribute('aria-hidden', 'true');
    const P = [[160, 30], [260, 85], [260, 165], [160, 215], [60, 165], [60, 85], [160, 122]];
    const E = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [0, 6], [2, 6], [4, 6], [1, 6], [3, 6], [5, 6]];
    E.forEach(([a, b], i) => svg.append(mk('line', { x1: P[a][0], y1: P[a][1], x2: P[b][0], y2: P[b][1], class: 'hl', style: 'animation-delay:' + (i * -0.25) + 's' })));
    P.forEach((p, i) => { svg.append(mk('circle', { cx: p[0], cy: p[1], r: i === 6 ? 17 : 13, class: 'hn' + (i === 6 ? ' lead' : ''), style: 'animation-delay:' + (i * 0.35) + 's' })); });
    return svg;
  }
  ui.registerWorkspace({
    id: 'home', title: 'Начало', group: '', hidden: true,
    mount(root) {
      const R = ND.reg, items = ui.catalog().filter(i => i.key !== 'w:home'), groups = {}, keys = new Set(items.map(i => i.key)), byKey = {};
      items.forEach(i => { (groups[i.group] = groups[i.group] || []).push(i); byKey[i.key] = i; });
      const page = h('div', { class: 'page home' });
      const hero = h('section', { class: 'hero' }, h('div', { class: 'hero-t' },
        h('h1', { text: 'Нодония' }), h('p', { class: 'lead', text: 'Лаборатория распределённых систем и блокчейна' }),
        h('p', { class: 'mt' }, 'Соберите сеть, запустите протокол, оборвите связь, остановите узел — и увидите, ', h('b', { text: 'почему' }), ' система ведёт себя именно так. Каждый прогон воспроизводим по seed: можно шагать по событиям, отматывать назад, проверять сеть автоматически и получать пакет для реализации.'),
        h('div', { class: 'row', style: 'margin:14px 0 10px' }, h('button', { class: 'btn pri lg', text: '🛠 Собрать и проверить сеть', onclick: () => ui.open('w:builder') }), h('button', { class: 'btn lg', text: '▶ Начать с Raft', onclick: () => ui.open('p:raft') }), h('button', { class: 'btn lg', text: 'Лабораторные', onclick: () => ui.open('w:labs') })),
        h('button', { class: 'herosearch', onclick: () => ui.palette(), 'aria-label': 'Поиск и команды' }, h('span', { text: '⌕  Найти раздел, шаблон, тему или термин' }), h('kbd', { text: 'Ctrl K' }))), heroSvg());
      const stat = [[Object.keys(R.protocols).length, 'протоколов'], [R.templates.length, 'шаблонов сетей'], [(R.labs || []).length, 'лабораторных'], [(R.tasks || []).length, 'заданий'], [(R.atlas || []).length, 'тем в атласе'], [(R.quiz || []).length, 'вопросов теста']];
      const stats = h('div', { class: 'stats' }, stat.map(s => h('div', { class: 'stat' }, h('b', { text: String(s[0]) }), h('span', { text: s[1] }))));
      const paths = [['🎓 Студенту', 'От интуиции к алгоритмам', [['Логические часы', 'p:clocks'], ['Gossip', 'p:gossip'], ['Raft', 'p:raft'], ['Лабораторные', 'w:labs'], ['Тест', 'w:quiz']]], ['⚙ Инженеру', 'Проектирование и проверка', [['Конструктор сети', 'w:builder'], ['PBFT', 'p:pbft'], ['Снимок состояния', 'p:snapshot'], ['Калькуляторы', 'w:calc'], ['Атака на сеть', 'w:attack']]], ['⛓ Блокчейн', 'От хеша до контракта', [['SHA-256', 'w:hash'], ['Дерево Меркла', 'w:merkle'], ['Кошельки', 'w:wallet'], ['Цепочка и майнинг', 'w:chain'], ['PoW и PoS', 'p:pow'], ['Контракты (VM)', 'w:vm']]]];
      const pathEl = h('div', { class: 'paths' }, paths.map(p => h('div', { class: 'card path' }, h('b', { text: p[0] }), h('div', { class: 'sm', text: p[1] }), h('ol', {}, p[2].filter(s => keys.has(s[1])).map(s => h('li', {}, h('button', { class: 'lnk', text: s[0], onclick: () => ui.open(s[1]) })))))));
      page.append(hero, stats, h('h3', { text: 'Пути обучения' }), pathEl);
      ui.GROUP_ORDER.forEach((g, gi) => { if (!groups[g]) return; page.append(h('h3', { text: g })); page.append(h('div', { class: 'cols' }, groups[g].map(i => h('div', { class: 'card tile g' + (gi % 8), tabindex: 0, role: 'button', onclick: () => ui.open(i.key), onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ui.open(i.key); } } }, h('b', { text: i.title }), h('div', { class: 'mt sm', style: 'margin-top:4px', text: i.short }))))); });
      root.append(page); return {};
    },
  });

  /* ---------- доступность: автоматические подписи полей и роли вкладок (в том числе в динамически созданном содержимом) ---------- */
  (function () {
    const labelFor = e => {
      const t = e.getAttribute('placeholder') || e.title; if (t) return t;
      let p = e.previousElementSibling; for (let i = 0; p && i < 2; i++, p = p.previousElementSibling) { const s = (p.textContent || '').trim(); if (s && s.length < 80 && !/^(INPUT|SELECT|TEXTAREA)$/.test(p.tagName)) return s.replace(/[:：]\s*$/, ''); }
      const par = e.parentElement; if (par) for (const n of par.childNodes) if (n.nodeType === 3 && n.textContent.trim().length > 1) return n.textContent.trim().slice(0, 60);
      const box = e.closest('.card,.row,section,.page'), hd = box && box.querySelector('h2,h3,h4,b'); if (hd && hd.textContent.trim()) return hd.textContent.trim().slice(0, 60);
      return e.tagName === 'SELECT' ? 'Выбор значения' : e.tagName === 'TEXTAREA' ? 'Текст' : 'Значение';
    };
    function run() {
      for (const e of document.querySelectorAll('input:not([type=hidden]),select,textarea')) {
        if (e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.title || e.closest('label') || (e.id && document.querySelector('label[for="' + e.id + '"]'))) continue;
        e.setAttribute('aria-label', labelFor(e));
      }
      for (const t of document.querySelectorAll('.tabs')) { if (t.getAttribute('role')) continue; t.setAttribute('role', 'tablist'); }
      for (const b of document.querySelectorAll('.tabs > button')) { b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(b.classList.contains('on') || b.getAttribute('aria-current') === 'true')); }
    }
    // колбэк MutationObserver — микрозадача: подпись появляется сразу после вставки элемента, до следующего кадра; реагируем только на добавление узлов и смену активной вкладки
    new MutationObserver(recs => { if (recs.some(r => r.type === 'childList' ? r.addedNodes.length > 0 : (r.target.parentElement && r.target.parentElement.classList.contains('tabs')))) run(); }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    ui.autoLabel = run;
  })();

  /* ---------- режим интерфейса: «студент» (подсказки и пояснения) / «инженер» (компактно) ---------- */
  ui.toggleMode = function () { const pro = document.body.classList.toggle('pro'); ui.store.set('mode', pro ? 'pro' : 'student'); ui.toast(pro ? 'Режим «инженер»: пояснения и подсказки скрыты' : 'Режим «студент»: пояснения включены'); };

  /* ---------- диагностика: версия, окружение, последние ошибки; отчёт можно приложить к обращению ---------- */
  ui.showDiag = function () {
    const D = ND.diag || { errors: [], report: () => '{}' };
    const rows = [['Версия', ND.version], ['Раздел', ui.curKey || '—'], ['Браузер', navigator.userAgent], ['Язык', navigator.language], ['Экран', innerWidth + '×' + innerHeight + ' @' + (devicePixelRatio || 1)], ['Хранилище', ui.store.set('probe', 1) ? 'доступно' : 'недоступно (настройки не сохранятся)'], ['Ошибок в сеансе', String(D.errors.length)]];
    ui.store.del('probe');
    const body = h('div', { html: ui.table(['Параметр', 'Значение'], rows.map(r => [esc(r[0]), esc(r[1])])) + (D.errors.length ? '<h4>Последние ошибки</h4><pre class="mono" style="white-space:pre-wrap;max-height:200px;overflow:auto">' + esc(D.errors.slice(-8).map(e => e.t + ' [' + e.kind + '] ' + e.msg).join('\n')) + '</pre>' : '<p class="mt">Ошибок не зафиксировано.</p>') });
    ui.modal({ title: 'Диагностика', body, buttons: [{ t: 'Копировать отчёт', pri: true, cb: () => { const t = D.report(); (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => ui.toast('Отчёт скопирован', 'ok'), () => ui.toast('Не удалось скопировать', 'bad')); return false; } }, { t: 'Закрыть' }] });
  };

  /* ---------- запуск ---------- */
  ui.boot = function () {
    if (ui.store.get('theme')) setTheme(ui.store.get('theme'));
    if (ui.store.get('nohelp')) document.body.classList.add('nohelp');
    if (ui.store.get('mode') === 'pro') document.body.classList.add('pro');
    buildTop(); buildRail();
    document.addEventListener('keydown', e => {
      const t = e.target, typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (e.key === 'F1') { e.preventDefault(); ui.showHelp(); return; }
      if ((e.ctrlKey || e.metaKey) && !typing) {
        const k = e.key.toLowerCase();
        if (k === 'z') { e.preventDefault(); call('undo'); } else if (k === 'y') { e.preventDefault(); call('redo'); } else if (k === 's') { e.preventDefault(); call('saveFile'); } else if (k === 'o') { e.preventDefault(); call('openFile'); }
        return;
      }
      if (typing || e.altKey) return;
      if (e.key === ' ') { if (ui.cur && ui.cur.toggle) { e.preventDefault(); ui.cur.toggle(); } }
      else if (e.key === 'ArrowRight') { if (ui.cur && ui.cur.stepFwd) { e.preventDefault(); ui.cur.stepFwd(); } }
      else if (e.key === 'ArrowLeft') { if (ui.cur && ui.cur.stepBack) { e.preventDefault(); ui.cur.stepBack(); } }
      else if (e.key === 'r' || e.key === 'R' || e.key === 'к' || e.key === 'К') { if (ui.cur && ui.cur.resetSim) ui.cur.resetSim(); }
      else if (e.key === 'Delete') { if (ui.cur && ui.cur.deleteSel) ui.cur.deleteSel(); }
    });
    let key = null; const hs = location.hash.replace(/^#/, '');
    if (/^[pw]=[A-Za-z0-9_-]+$/.test(hs)) key = hs.replace('=', ':');
    else if (/^s=/.test(hs)) { const sc = ui.decodeShare ? ui.decodeShare(hs) : null; if (sc) { ui.pendingScheme = sc; key = 'p:' + sc.proto; } }
    if (!key) key = ui.store.get('last', null) || 'w:home';
    const ok = k => k.startsWith('p:') ? !!ND.reg.protocols[k.slice(2)] : !!spaces[k.slice(2)];
    ui.open(ok(key) ? key : 'w:home');
    addEventListener('hashchange', () => { const m = /^#([pw])=([A-Za-z0-9_-]+)$/.exec(location.hash); if (m && ok(m[1] + ':' + m[2]) && ui.curKey !== m[1] + ':' + m[2]) ui.open(m[1] + ':' + m[2]); });
  };
  document.addEventListener('DOMContentLoaded', () => { if (document.getElementById('ws')) ui.boot(); });
})(typeof window !== 'undefined' ? window : globalThis);
