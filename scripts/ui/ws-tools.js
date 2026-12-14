/* Нодония — инструменты: «Конструктор сети» (мастер: требования → сеть → проверка → реализация), «Калькуляторы», «Атлас». */
(function (G) {
  'use strict';
  const ND = G.ND, ui = ND.ui, h = ui.h, esc = ND.esc, R = ND.reg;
  const sel = (opts, val, cb) => { const s = h('select', { class: 'inp', onchange: e => cb(e.target.value) }, opts.map(([v, t]) => h('option', { value: v, text: t }))); s.value = val; return s; };
  const num = (val, o, cb) => h('input', { class: 'inp', type: 'number', value: val, min: o.min, max: o.max, step: o.step || 1, style: 'width:110px', onchange: e => { const v = parseFloat(e.target.value); if (isFinite(v)) cb(Math.min(o.max != null ? o.max : Infinity, Math.max(o.min != null ? o.min : -Infinity, v))); } });
  const row = (label, ctl, hint) => h('label', { class: 'frow' }, h('span', { class: 'fl', text: label }), ctl, hint ? h('span', { class: 'sm mt', text: hint }) : null);
  const ICON = { pass: '✔', warn: '!', fail: '✘', info: 'i' };
  const protoList = () => Object.keys(R.protocols).map(id => [id, R.protocols[id].title, R.protocols[id].group || '']).sort((a, b) => ui.GROUP_ORDER.indexOf(R.protocols[a[0]].group) - ui.GROUP_ORDER.indexOf(R.protocols[b[0]].group) || a[1].localeCompare(b[1], 'ru'));

  /* ---- схематичный предпросмотр сети (SVG) ---- */
  function preview(sc, topo) {
    const xs = sc.nodes.map(n => n.x), ys = sc.nodes.map(n => n.y), x0 = Math.min(...xs) - 40, x1 = Math.max(...xs) + 40, y0 = Math.min(...ys) - 40, y1 = Math.max(...ys) + 40, by = {}; sc.nodes.forEach(n => { by[n.id] = n; });
    const bad = new Set(topo.articulation), NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', [x0, y0, x1 - x0, y1 - y0].join(' ')); svg.setAttribute('class', 'prev'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Схема сети: ' + sc.nodes.length + ' узлов, ' + sc.links.length + ' каналов');
    const mk = (t, a) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
    for (const l of sc.links) if (by[l.a] && by[l.b]) svg.append(mk('line', { x1: by[l.a].x, y1: by[l.a].y, x2: by[l.b].x, y2: by[l.b].y, class: 'pl' }));
    for (const n of sc.nodes) { svg.append(mk('circle', { cx: n.x, cy: n.y, r: 15, class: 'pn' + (bad.has(n.name) ? ' warn' : '') })); const t = mk('text', { x: n.x, y: n.y + 4, 'text-anchor': 'middle', class: 'pt' }); t.textContent = n.name; svg.append(t); }
    return svg;
  }

  /* ============================== Конструктор сети ============================== */
  const REMEDY = {
    connected: 'Добавьте каналы между отрезанными частями или выберите топологию «полная» или «кольцо».',
    spof: 'Добавьте обходные каналы вокруг выделенных узлов: между любыми двумя узлами должно быть минимум два независимых пути.',
    kappa: 'Повысьте связность: топология «mesh» или «полная». Цель — число узлов, которое можно потерять без распада сети, не меньше допустимых отказов.',
    size: 'Измените число узлов: для Raft и Paxos — нечётное ≥ 3, для PBFT — 3f+1 (4, 7, 10…).',
    timeout: 'Увеличьте таймаут в параметрах протокола (рекомендуется не меньше 3×RTT) либо уменьшите задержки каналов.',
    loss: 'Снизьте потери на каналах или выберите протокол с повторами и подтверждениями.',
    determinism: 'Источник недетерминизма в протоколе: используйте только sim.rng и sim.now — иначе сбои нельзя воспроизвести.',
  };
  const remedy = id => REMEDY[id] || (id.startsWith('timeout') ? REMEDY.timeout : 'Нарушен инвариант. Откройте схему в симуляторе, повторите сценарий (команда `seed N`, `partition …`, `crash …`) и разберите журнал событий; проверьте параметры протокола.');

  ui.registerWorkspace({
    id: 'builder', title: 'Конструктор сети', group: 'Инструменты', order: 1,
    short: 'Мастер: опишите требования, соберите сеть, проверьте её автоматически и получите пакет для реализации.',
    mount(root) {
      const S = { step: 0, ans: { goal: 'log', faults: 'crash', membership: 'closed', consistency: 'strong', scale: 'small' }, proto: 'raft', n: 5, topo: 'full', lat: 40, jit: 15, loss: 0, seed: 1, params: {}, scheme: null, report: null, running: false, chaos: 12, fileTab: 'IMPLEMENTATION.md', files: null, A: null };
      const page = h('div', { class: 'page' }); root.append(page);
      const rebuild = () => { const d = R.protocols[S.proto]; S.scheme = ND.makeScheme({ proto: S.proto, n: S.n, topo: S.topo, lat: S.lat, jit: S.jit, loss: S.loss, seed: S.seed, params: S.params, title: d.title.split(' (')[0] + ': ' + S.n + ' узл.' }); S.report = null; S.files = null; };
      const adopt = sc => { S.scheme = sc; S.proto = sc.proto; S.n = sc.nodes.length; S.params = Object.assign({}, sc.params); S.seed = sc.seed; S.report = null; S.files = null; const l = sc.links[0]; if (l) { S.lat = l.lat; S.jit = l.jit; S.loss = l.loss; } S.topo = 'custom'; };
      rebuild();
      const pend = ui.builderPending; ui.builderPending = null;
      if (pend) { adopt(ND.cleanScheme(pend.scheme)); S.step = 2; setTimeout(() => runCheck(), 50); }

      const stepper = () => h('div', { class: 'steps', role: 'tablist' }, ['1  Требования', '2  Сеть', '3  Проверка', '4  Реализация'].map((t, i) => h('button', { class: 'stp' + (S.step === i ? ' on' : '') + (i < S.step ? ' done' : ''), role: 'tab', 'aria-selected': String(S.step === i), text: t, onclick: () => { S.step = i; draw(); } })));

      /* --- 1. требования --- */
      function stepReq() {
        const a = S.ans, box = h('div');
        const q = [['goal', 'Что нужно сделать?', Object.entries(ND.advisor.GOALS)], ['faults', 'Какие отказы ожидать?', [['crash', 'узлы могут падать и возвращаться'], ['byz', 'узлы могут лгать или быть взломаны']]], ['membership', 'Кто участвует?', [['closed', 'известный закрытый состав'], ['open', 'любой желающий (открытая сеть)']]], ['consistency', 'Какая согласованность нужна?', [['strong', 'строгая: все видят одно и то же'], ['eventual', 'в итоге: допустимы временные расхождения']]], ['scale', 'Какой размер сети?', [['small', 'до ~10 узлов'], ['medium', 'десятки–сотни'], ['large', 'тысячи и больше']]]];
        const form = h('div', { class: 'card' }, q.map(([k, t, o]) => row(t, sel(o, a[k], v => { a[k] = v; draw(); }))));
        const recs = ND.advisor.recommend(a).slice(0, 4), max = Math.max(1, ...recs.map(r => r.score));
        const list = h('div', {}, recs.length ? recs.map((r, i) => h('div', { class: 'card rec' + (i === 0 ? ' best' : '') }, h('div', { class: 'row' }, h('b', { text: (i === 0 ? '★ ' : '') + R.protocols[r.proto].title }), h('span', { class: 'pill', text: 'балл ' + r.score })), h('div', { class: 'bar' }, h('i', { style: 'width:' + Math.max(6, Math.round(100 * Math.max(0, r.score) / max)) + '%' })), h('p', { class: 'mt', text: r.why }), r.notes.length ? h('ul', { class: 'sm' }, r.notes.map(n => h('li', { text: n }))) : null, r.caveat ? h('p', { class: 'sm mt', text: 'Ограничение: ' + r.caveat }) : null, h('div', { class: 'row' }, h('button', { class: 'btn pri sm', text: 'Выбрать и настроить сеть →', onclick: () => { S.proto = r.proto; S.params = {}; rebuild(); S.step = 1; draw(); } }), h('button', { class: 'btn sm', text: 'Теория', onclick: () => ui.open('p:' + r.proto) })))) : h('p', { class: 'mt', text: 'Для этой цели нет подходящих протоколов.' }));
        box.append(h('p', { class: 'mt', style: 'max-width:760px', html: 'Ответьте на пять вопросов — мастер подскажет подходящие протоколы с объяснением и ограничениями. Если вы уже знаете протокол, перейдите сразу к шагу «Сеть».' }), h('div', { class: 'cols2' }, form, list));
        return box;
      }

      /* --- 2. сеть --- */
      function stepNet() {
        const d = R.protocols[S.proto], sc = S.scheme, topo = ND.verify.topology(sc), ft = ND.verify.tolerance(S.proto, sc.nodes.length);
        const set = (k, v) => { S[k] = v; if (S.topo === 'custom' && ['n', 'lat', 'jit', 'loss'].includes(k)) S.topo = 'full'; rebuild(); draw(); };
        const tpls = R.templates.filter(t => t.proto === S.proto);
        const left = h('div', { class: 'card' },
          row('Протокол', sel(protoList().map(p => [p[0], p[1]]), S.proto, v => { S.proto = v; S.params = {}; if (S.topo === 'custom') S.topo = 'full'; rebuild(); draw(); })),
          row('Число узлов', num(S.n, { min: 2, max: 40 }, v => set('n', v))),
          row('Топология', sel([['full', 'полная (все со всеми)'], ['ring', 'кольцо'], ['mesh', 'кольцо с хордами'], ['star', 'звезда'], ['line', 'цепочка']].concat(S.topo === 'custom' ? [['custom', 'своя (из шаблона/файла)']] : []), S.topo, v => { if (v === 'custom') return; S.topo = v; rebuild(); draw(); })),
          row('Задержка канала, мс', num(S.lat, { min: 1, max: 5000 }, v => set('lat', v))), row('Джиттер, мс', num(S.jit, { min: 0, max: 2000 }, v => set('jit', v))), row('Потери, %', num(Math.round(S.loss * 100), { min: 0, max: 90 }, v => set('loss', v / 100)), 'доля потерянных сообщений на канале'), row('Seed (воспроизводимость)', num(S.seed, { min: 1, max: 2147483646 }, v => { S.seed = v; if (S.scheme) S.scheme.seed = v; S.report = null; })),
          (d.params || []).length ? h('h4', { text: 'Параметры протокола' }) : null,
          (d.params || []).map(p => ui.field(p, S.params[p.id] != null ? S.params[p.id] : (S.scheme.params[p.id] != null ? S.scheme.params[p.id] : p.def), v => { S.params[p.id] = v; S.scheme.params[p.id] = v; S.report = null; S.files = null; })),
          h('h4', { text: 'Или начните с готового' }),
          row('Шаблон', sel([['', '— выбрать —']].concat(tpls.map(t => [t.id, t.title])), '', v => { const t = R.templates.find(x => x.id === v); if (t) { adopt(ND.cleanScheme(t.build())); draw(); } })),
          h('div', { class: 'row' }, h('button', { class: 'btn sm', text: 'Загрузить файл схемы…', onclick: () => ui.pickFile('.json,application/json', txt => { try { const o = JSON.parse(txt); if (!o || o.app !== 'nodonia') throw new Error('это не файл Нодонии'); adopt(ND.cleanScheme(o.scheme || o)); draw(); ui.toast('Схема загружена', 'ok'); } catch (e) { ui.toast('Не удалось открыть: ' + e.message, 'bad'); } }) })));
        const right = h('div', {}, h('div', { class: 'card' }, preview(sc, topo), h('div', { class: 'sm mt', text: topo.articulation.length ? '⚠ Красным выделены узлы, потеря которых разорвёт сеть.' : 'Схема сети (редактировать узлы и каналы можно в симуляторе).' })),
          h('div', { class: 'card', style: 'margin-top:10px' }, h('b', { text: 'Что даёт эта сеть' }), h('table', { class: 'tbl kvt' }, [['Допустимо отказов', ft.model === 'n/a' ? '—' : ft.crash + (ft.byz ? ' (византийских ' + ft.byz + ')' : '')], ['Кворум', ft.quorum || '—'], ['Модель', ft.model], ['Диаметр сети', topo.hopDiameter + ' прыж., ' + Math.round(topo.latDiameter) + ' мс'], ['Связность κ', (topo.kappa.atLeast ? '≥ ' : '') + topo.kappa.value], ['Каналов', topo.m]].map(r => h('tr', {}, h('td', { text: r[0] }), h('td', { text: String(r[1]) })))), h('p', { class: 'sm mt', text: ft.text })),
          h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn', text: 'Открыть в симуляторе', onclick: () => { ui.pendingScheme = ND.cleanScheme(S.scheme); ui.open('p:' + S.proto); } }), h('button', { class: 'btn pri', text: 'Проверить сеть →', onclick: () => { S.step = 2; draw(); } })));
        return h('div', { class: 'cols2' }, left, right);
      }

      /* --- 3. проверка --- */
      async function runCheck() {
        if (S.running) return; S.running = true; S.report = null; S.progress = 'подготовка…'; draw();
        try { S.report = await ND.verify.run(S.scheme, { chaosRuns: S.chaos, onStep: name => { S.progress = name + '…'; const p = page.querySelector('.prog'); if (p) p.textContent = S.progress; } }); S.files = null; }
        catch (e) { ui.toast('Проверка не выполнена: ' + e.message, 'bad'); }
        S.running = false; draw();
      }
      function stepCheck() {
        const r = S.report, box = h('div');
        box.append(h('div', { class: 'row', style: 'margin:4px 0 12px' }, h('button', { class: 'btn pri', disabled: S.running, text: S.running ? 'Идёт проверка…' : (r ? '↻ Проверить заново' : '▶ Запустить проверку'), onclick: runCheck }), row('Прогонов хаос-теста', num(S.chaos, { min: 2, max: 100 }, v => { S.chaos = v; })), S.running ? h('span', { class: 'prog mono', text: S.progress }) : null));
        if (!r) { box.append(h('div', { class: 'card', style: 'max-width:760px' }, h('b', { text: 'Что будет проверено' }), h('ul', { class: 'mt' }, ['структура: связность, единые точки отказа, запас связности;', 'пригодность размера кластера и таймаутов к задержкам сети;', 'работа без отказов, изоляция каждого узла, разделение сети, падения и перезапуски;', 'хаос-тест — серии случайных отказов с проверкой инвариантов;', 'воспроизводимость: любой найденный сбой можно повторить по seed.'].map(t => h('li', { text: t }))), h('p', { class: 'sm mt', text: 'Проверка идёт в симуляторе и занимает несколько секунд. Она находит ошибки проектирования, но не заменяет испытания реальной реализации.' }))); return box; }
        const V = { pass: ['Проверки пройдены', 'ok'], warn: ['Есть замечания', 'warn'], fail: ['Найдены нарушения', 'bad'] }[r.verdict];
        box.append(h('div', { class: 'verdict ' + V[1] }, h('b', { text: V[0] }), h('span', { text: ' — успешно ' + r.summary.pass + ', замечаний ' + r.summary.warn + ', ошибок ' + r.summary.fail + ' · ' + (r.ms / 1000).toFixed(1) + ' с' })));
        box.append(h('div', { class: 'checks' }, r.checks.map(c => h('div', { class: 'chk ' + c.status }, h('span', { class: 'ci', 'aria-label': c.status, text: ICON[c.status] }), h('div', {}, h('b', { text: c.title }), h('div', { class: 'sm', text: c.detail }), c.status === 'warn' || c.status === 'fail' ? h('div', { class: 'sm fix', text: 'Что делать: ' + remedy(c.id) }) : null, c.seeds && c.seeds.length ? h('button', { class: 'btn sm', text: 'Открыть seed ' + c.seeds[0] + ' в симуляторе', onclick: () => { const s = ND.clone(S.scheme); s.seed = c.seeds[0]; ui.pendingScheme = ND.cleanScheme(s); ui.open('p:' + S.proto); } }) : null)))));
        // сравнение с другим вариантом (A) бок о бок
        const cmp = h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', { style: 'margin-top:0', text: 'Сравнение сетей' }));
        cmp.append(h('div', { class: 'row' },
          h('button', { class: 'btn sm', text: 'Запомнить эту сеть как вариант A', onclick: () => { S.A = { name: r.title, report: r }; ui.toast('Вариант A сохранён: измените сеть на шаге «Сеть», проверьте снова — и появится сравнение', 'ok'); draw(); } }),
          sel([['', 'Сравнить с шаблоном…']].concat(R.templates.map(t => [t.id, t.title])), '', async v => { const t = R.templates.find(x => x.id === v); if (!t) return; ui.toast('Проверяю шаблон…'); try { const rep = await ND.verify.run(t.build(), { chaosRuns: S.chaos }); S.A = { name: t.title, report: rep }; draw(); } catch (e) { ui.toast('Не удалось: ' + e.message, 'bad'); } }),
          S.A ? h('button', { class: 'btn sm', text: 'Сбросить вариант A', onclick: () => { S.A = null; draw(); } }) : null));
        if (S.A && S.A.report !== r) {
          const c = ND.verify.compare(S.A.report, r); let g = '';
          cmp.append(h('p', { class: 'mt', html: '<b>A:</b> ' + esc(S.A.name) + ' &nbsp; <b>B:</b> ' + esc(r.title) }), h('div', { class: 'verdict ' + (c.aWins === c.bWins ? 'warn' : 'ok') }, h('b', { text: c.summary })),
            h('div', { class: 'tblwrap' }, h('table', { class: 'tbl cmp' }, h('tr', {}, h('th', { text: 'Показатель' }), h('th', { text: 'A' }), h('th', { text: 'B' })),
              c.rows.flatMap(x => { const out = []; if (x.group !== g) { g = x.group; out.push(h('tr', { class: 'grp' }, h('td', { colspan: 3, text: g }))); } out.push(h('tr', {}, h('td', { text: x.label }), h('td', { class: x.better === 'a' ? 'win' : '', text: x.a }), h('td', { class: x.better === 'b' ? 'win' : '', text: x.b }))); return out; }))),
            h('button', { class: 'btn sm', style: 'margin-top:8px', text: 'Скачать сравнение (.md)', onclick: () => ui.download('nodonia-compare.md', ND.verify.compareMarkdown(S.A.report, r, c, S.A.name, r.title), 'text/markdown') }));
        } else cmp.append(h('p', { class: 'sm mt', text: S.A ? 'Это тот же результат, что и вариант A: измените сеть и проверьте снова.' : 'Сохраните эту сеть как вариант A, измените топологию или параметры и снова запустите проверку — приложение покажет, что стало лучше и хуже. Либо сравните с готовым шаблоном.' }));
        box.append(cmp);
        box.append(h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn', text: 'Скачать отчёт (.md)', onclick: () => ui.download('nodonia-report.md', ND.verify.toMarkdown(r), 'text/markdown') }), h('button', { class: 'btn', text: '← Изменить сеть', onclick: () => { S.step = 1; draw(); } }), h('button', { class: 'btn pri', text: 'Далее: реализация →', onclick: () => { S.step = 3; draw(); } })));
        return box;
      }

      /* --- 4. реализация --- */
      function stepImpl() {
        const box = h('div');
        if (!S.report) { box.append(h('div', { class: 'card', style: 'max-width:640px' }, h('p', { text: 'Пакет включает отчёт проверки и регрессионный тест, поэтому сначала проверьте сеть.' }), h('button', { class: 'btn pri', text: 'Перейти к проверке', onclick: () => { S.step = 2; draw(); } }))); return box; }
        if (!S.files) S.files = ND.exporter.bundle(S.scheme, S.report);
        const files = S.files, cur = files.find(f => f.name === S.fileTab) || files[0];
        box.append(h('p', { class: 'mt', style: 'max-width:820px', html: 'Пакет для реализации: <b>схема</b>, <b>отчёт</b>, <b>руководство</b> (параметры, узлы, сообщения протокола по трассе, требования для продакшна), <b>регрессионный тест</b> и <b>эталонные обработчики</b>. Это спецификация и учебная модель — перенос на реальную сеть требует транспорта, устойчивого хранилища и аутентификации.' }));
        box.append(h('div', { class: 'row', style: 'margin:8px 0' }, h('button', { class: 'btn pri', text: 'Скачать пакет (.zip)', onclick: () => ui.download('nodonia-network.zip', ND.zip(files), 'application/zip') }), h('button', { class: 'btn', text: 'Открыть в симуляторе', onclick: () => { ui.pendingScheme = ND.cleanScheme(S.scheme); ui.open('p:' + S.proto); } })));
        box.append(h('div', { class: 'tabs2', role: 'tablist' }, files.map(f => h('button', { class: 'tb' + (f.name === cur.name ? ' on' : ''), role: 'tab', text: f.name, onclick: () => { S.fileTab = f.name; draw(); } }))));
        box.append(h('div', { class: 'card' }, h('div', { class: 'row' }, h('span', { class: 'sm', text: cur.text.length + ' симв.' }), h('button', { class: 'btn sm', text: 'Скачать файл', onclick: () => ui.download(cur.name, cur.text, 'text/plain') })), h('pre', { class: 'filepre mono', text: cur.text })));
        return box;
      }

      function draw() { page.innerHTML = ''; page.append(h('h2', { text: 'Конструктор сети' }), stepper(), [stepReq, stepNet, stepCheck, stepImpl][S.step]()); }
      draw(); return {};
    },
  });
  ui.verifyCurrent = function () { const sc = ui.cur && ui.cur.getScheme && ui.cur.getScheme(); if (!sc) { ui.open('w:builder'); return; } ui.builderPending = { scheme: sc }; ui.open('w:builder'); };

  /* ============================== Калькуляторы ============================== */
  const C = ND.calc, P = C.fmtP, D = C.fmtDur, B = C.fmtBytes;
  const CALCS = [
    { id: 'quorum', title: 'Кворумы и отказоустойчивость', desc: 'Сколько узлов нужно и сколько отказов допустимо: 2f+1 для остановок, 3f+1 для византийских.', inputs: [{ id: 'n', label: 'Число узлов N', def: 5, min: 1, max: 1000 }], run: v => { const q = C.quorum(v.n); return [['Большинство (кворум)', q.majority], ['Допустимо отказов-остановок f', q.crashF + '  (N ≥ 2f+1)'], ['Допустимо византийских узлов f', q.byzF + '  (N ≥ 3f+1)'], ['Кворум PBFT (2f+1)', q.byzQuorum]]; } },
    { id: 'minn', title: 'Сколько узлов нужно для f отказов', desc: 'Обратная задача: задайте число отказов, которые нужно пережить.', inputs: [{ id: 'f', label: 'Отказов f', def: 2, min: 0, max: 300 }], run: v => [['Отказы-остановки (Raft, Paxos): 2f+1', C.minNodes(v.f, 'crash')], ['Византийские (PBFT): 3f+1', C.minNodes(v.f, 'byz')]] },
    { id: 'avail', title: 'Доступность и «девятки»', desc: 'Простой в год и выигрыш от резервирования: параллельные реплики, цепочка зависимостей и кластер по большинству.', inputs: [{ id: 'a', label: 'Доступность одного узла, %', def: 99.9, min: 50, max: 99.99999, step: 0.001 }, { id: 'n', label: 'Реплик N', def: 3, min: 1, max: 100 }, { id: 'd', label: 'Зависимостей подряд', def: 5, min: 1, max: 100 }], run: v => { const a = v.a / 100, q = Math.floor(v.n / 2) + 1; return [['Простой одного узла в год', D(C.downtime(a))], ['Любая из N реплик (параллельно)', P(C.parallel(a, v.n)) + ' · простой ' + D(C.downtime(C.parallel(a, v.n)))], ['Кластер по большинству (≥ ' + q + ' из ' + v.n + ')', P(C.atLeast(a, v.n, q)) + ' · простой ' + D(C.downtime(C.atLeast(a, v.n, q)))], ['Цепочка из ' + v.d + ' зависимостей подряд', P(C.series(new Array(v.d).fill(a))) + ' · простой ' + D(C.downtime(C.series(new Array(v.d).fill(a))))]]; } },
    { id: 'ds', title: 'Двойная трата (Накамото)', desc: 'Вероятность, что атакующий с долей мощности q догонит цепочку после z подтверждений (формула из whitepaper Bitcoin).', inputs: [{ id: 'q', label: 'Доля атакующего q, %', def: 10, min: 0.1, max: 49.9, step: 0.1 }, { id: 'z', label: 'Подтверждений z', def: 6, min: 0, max: 200 }, { id: 'e', label: 'Допустимый риск, %', def: 0.1, min: 0.00001, max: 50, step: 0.001 }], run: v => { const q = v.q / 100, rows = [['Вероятность успеха атаки', P(C.doubleSpend(q, v.z))], ['Подтверждений для риска < ' + v.e + '%', C.confirmationsFor(q, v.e / 100)]]; for (const z of [1, 3, 6, 10]) rows.push(['  при z = ' + z, P(C.doubleSpend(q, z))]); return rows; } },
    { id: 'orphan', title: 'Орфаны и интервал блоков', desc: 'Доля блоков, которые устаревают из-за задержки распространения (упрощённая модель).', inputs: [{ id: 'T', label: 'Интервал блоков, с', def: 600, min: 0.1, max: 100000 }, { id: 'd', label: 'Задержка распространения, с', def: 6, min: 0, max: 10000, step: 0.1 }], run: v => [['Доля орфанов ≈ 1 − e^(−d/T)', P(C.orphanRate(v.T, v.d))], ['Пока d ≪ T, доля мала; при d ≈ T половина сети «в гонке»', '']] },
    { id: 'pow', title: 'Время поиска блока (PoW)', desc: 'Сколько в среднем занимает подбор хеша с заданным числом нулевых бит.', inputs: [{ id: 'bits', label: 'Нулевых бит в начале хеша', def: 40, min: 1, max: 100 }, { id: 'h', label: 'Хешрейт, МХеш/с', def: 100, min: 0.000001, max: 1e12, step: 1 }], run: v => [['Ожидаемое число хешей 2^bits', Math.pow(2, v.bits).toExponential(3)], ['Среднее время до блока', D(C.powTime(v.h * 1e6, v.bits))]] },
    { id: 'hash', title: 'Коллизии хешей (парадокс дней рождения)', desc: 'Вероятность совпадения среди n значений для b-битного хеша и число значений до заданного риска.', inputs: [{ id: 'bits', label: 'Длина хеша, бит', def: 64, min: 8, max: 512 }, { id: 'n', label: 'Число значений n', def: 1e9, min: 2, max: 1e18, step: 1 }, { id: 'p', label: 'Целевая вероятность, %', def: 50, min: 0.000001, max: 99.99, step: 0.01 }], run: v => [['Вероятность коллизии среди n', P(C.birthday(v.n, v.bits))], ['n для целевой вероятности', C.birthdayN(v.p / 100, v.bits).toExponential(3) + '  (≈ 2^' + (v.bits / 2).toFixed(0) + ')']] },
    { id: 'merkle', title: 'Дерево Меркла', desc: 'Размер доказательства включения для N листьев.', inputs: [{ id: 'n', label: 'Листьев N', def: 1e6, min: 1, max: 1e12, step: 1 }], run: v => { const m = C.merkle(v.n); return [['Высота дерева', m.height], ['Хешей в доказательстве', m.proofHashes], ['Размер доказательства (SHA-256)', B(m.proofBytes)], ['Все листья целиком', B(m.fullBytes)]]; } },
    { id: 'tps', title: 'Пропускная способность блокчейна', desc: 'TPS по размеру блока, транзакции и интервалу; рост хранилища.', inputs: [{ id: 'b', label: 'Размер блока, КБ', def: 1000, min: 1, max: 1e6 }, { id: 'tx', label: 'Размер транзакции, Б', def: 250, min: 10, max: 1e6 }, { id: 'T', label: 'Интервал блоков, с', def: 600, min: 0.1, max: 1e5, step: 0.1 }], run: v => { const t = C.tps(v.b * 1000, v.tx, v.T); return [['Транзакций в блоке', Math.floor(v.b * 1000 / v.tx)], ['Пропускная способность', t.toFixed(2) + ' TPS'], ['Рост цепочки в год при полных блоках', B(C.storagePerYear(t, v.tx))]]; } },
    { id: 'gossip', title: 'Gossip: раунды до заражения всех', desc: 'Приближённая оценка (Питтел): log₂N + ln N раундов при push-рассылке.', inputs: [{ id: 'n', label: 'Узлов N', def: 1000, min: 2, max: 1e9, step: 1 }], run: v => [['Раундов до всех узлов', C.gossipRounds(v.n).toFixed(1)], ['Для сравнения: log₂N', Math.log2(v.n).toFixed(1)]] },
    { id: 'bloom', title: 'Фильтр Блума', desc: 'Размер фильтра и число хешей для заданной доли ложных срабатываний.', inputs: [{ id: 'n', label: 'Элементов n', def: 1e6, min: 1, max: 1e12, step: 1 }, { id: 'p', label: 'Ложных срабатываний, %', def: 1, min: 0.0001, max: 50, step: 0.01 }], run: v => { const b = C.bloomFor(v.n, v.p / 100); return [['Размер фильтра', B(b.bytes) + ' (' + b.bitsPerItem.toFixed(2) + ' бит/элемент)'], ['Хеш-функций k', b.k], ['Фактическая вероятность с этим k', P(C.bloomFp(v.n, b.m, b.k))]]; } },
    { id: 'ch', title: 'Консистентное хеширование', desc: 'Сколько ключей переедет при добавлении узла и как выровнять нагрузку виртуальными узлами.', inputs: [{ id: 'k', label: 'Ключей', def: 1e6, min: 1, max: 1e12, step: 1 }, { id: 'n', label: 'Узлов сейчас', def: 10, min: 1, max: 1e5 }, { id: 'v', label: 'Виртуальных узлов на узел', def: 100, min: 1, max: 1e4 }], run: v => { const c = C.consistentHash(v.k, v.n, v.v); return [['Переедет ключей при добавлении узла', Math.round(c.moved).toLocaleString('ru') + ' (' + P(c.movedShare) + ')'], ['Разброс нагрузки между узлами ≈ 1/√v', P(c.loadStdShare)], ['Наивное «ключ mod N» переместило бы ≈', Math.round(v.k * v.n / (v.n + 1)).toLocaleString('ru') + ' ключей']]; } },
    { id: 'little', title: 'Закон Литтла', desc: 'L = λ·W: сколько запросов одновременно находится в системе.', inputs: [{ id: 'l', label: 'Поступает запросов/с (λ)', def: 200, min: 0, max: 1e9 }, { id: 'w', label: 'Среднее время в системе, мс (W)', def: 50, min: 0, max: 1e7 }], run: v => [['Запросов в системе L', C.little(v.l, v.w / 1000).toFixed(2)], ['Если нужен запас 2×, ёмкость должна обрабатывать', Math.ceil(2 * C.little(v.l, v.w / 1000)) + ' одновременных']] },
  ];
  ui.registerWorkspace({
    id: 'calc', title: 'Калькуляторы', group: 'Инструменты', order: 2, short: 'Кворумы, доступность, двойная трата, орфаны, PoW, коллизии хешей, Меркл, TPS, gossip, Bloom, хеш-кольцо.',
    mount(root) {
      const page = h('div', { class: 'page' }), grid = h('div', { class: 'cols' }), q = h('input', { class: 'inp', placeholder: 'Найти калькулятор…', style: 'max-width:320px', 'aria-label': 'Поиск калькулятора' }); root.append(page);
      page.append(h('h2', { text: 'Калькуляторы' }), h('p', { class: 'mt', style: 'max-width:760px', text: 'Формулы, которые нужны при проектировании распределённых систем и блокчейнов. Результаты пересчитываются сразу при изменении любого поля.' }), q, grid);
      const cards = CALCS.map(c => {
        const vals = {}; c.inputs.forEach(i => { vals[i.id] = i.def; }); const out = h('table', { class: 'tbl kvt' });
        const calc = () => { out.innerHTML = ''; try { for (const [k, v] of c.run(vals)) out.append(h('tr', {}, h('td', { text: k }), h('td', { class: 'mono', text: String(v) }))); } catch (e) { out.append(h('tr', {}, h('td', { text: 'Ошибка ввода' }))); } };
        const el = h('div', { class: 'card calc', 'data-t': (c.title + ' ' + c.desc).toLowerCase() }, h('b', { text: c.title }), h('p', { class: 'sm mt', text: c.desc }), c.inputs.map(i => row(i.label, h('input', { class: 'inp', type: 'number', value: i.def, min: i.min, max: i.max, step: i.step || 'any', style: 'width:150px', oninput: e => { const x = parseFloat(e.target.value); if (isFinite(x)) { vals[i.id] = Math.min(i.max, Math.max(i.min, x)); calc(); } } }))), out);
        calc(); return el;
      });
      cards.forEach(c => grid.append(c));
      q.addEventListener('input', () => { const t = q.value.toLowerCase().trim(); cards.forEach(c => { c.style.display = !t || c.dataset.t.includes(t) ? '' : 'none'; }); });
      return {};
    },
  });

  /* ============================== Атлас ============================== */
  ui.registerWorkspace({
    id: 'atlas', title: 'Атлас: карта области', group: 'Инструменты', order: 3, short: 'Справочник по распределённым системам и блокчейну — от основ до масштабирования, со ссылками на лаборатории.',
    mount(root) {
      const A = R.atlas, cats = R.atlasCats, S = { q: '', cat: '', lvl: 0, only: false }, page = h('div', { class: 'page' }), list = h('div', { class: 'atlas' }); root.append(page);
      const focus = ui.atlasFocus; ui.atlasFocus = null; if (focus) { const a = A.find(x => x.id === focus); if (a) S.q = a.title; }
      const withLab = A.filter(a => a.link).length, lvlName = ['', 'основы', 'практика', 'углублённо'];
      const q = h('input', { class: 'inp', placeholder: 'Поиск по темам…', value: S.q, style: 'max-width:320px', 'aria-label': 'Поиск по темам' });
      const chips = h('div', { class: 'chips' });
      const draw = () => {
        chips.innerHTML = ''; [['', 'Все']].concat(cats.map(c => [c.id, c.title])).forEach(([id, t]) => chips.append(h('button', { class: 'chip' + (S.cat === id ? ' on' : ''), text: t + (id ? ' ' + A.filter(a => a.cat === id).length : ''), onclick: () => { S.cat = id; draw(); } })));
        list.innerHTML = ''; const t = S.q.toLowerCase().trim(); let n = 0;
        for (const c of cats) {
          const items = A.filter(a => a.cat === c.id && (!S.cat || S.cat === c.id) && (!S.lvl || a.level === S.lvl) && (!S.only || a.link) && (!t || (a.title + ' ' + a.text).toLowerCase().includes(t)));
          if (!items.length) continue; n += items.length; list.append(h('h3', { text: c.title }));
          list.append(h('div', { class: 'cols' }, items.map(a => h('div', { class: 'card topic' }, h('div', { class: 'row' }, h('b', { text: a.title }), h('span', { class: 'pill l' + a.level, text: lvlName[a.level] })), h('p', { class: 'mt', text: a.text }), a.link ? h('button', { class: 'btn sm', text: 'Открыть лабораторию →', onclick: () => ui.open(a.link) }) : h('span', { class: 'sm mt', text: 'только теория' })))));
        }
        if (!n) list.append(h('p', { class: 'mt', text: 'Ничего не найдено. Измените запрос или фильтры.' }));
      };
      q.addEventListener('input', () => { S.q = q.value; draw(); });
      page.append(h('h2', { text: 'Атлас: карта области' }), h('p', { class: 'mt', style: 'max-width:780px', html: 'Тем: <b>' + A.length + '</b>, из них с интерактивной лабораторией — <b>' + withLab + '</b>. Атлас показывает, как связаны основы, консенсус, данные, блокчейн и эксплуатация, и ведёт к нужной лаборатории.' }),
        h('div', { class: 'row', style: 'margin:8px 0' }, q, Object.assign(sel([['0', 'Любой уровень'], ['1', 'Основы'], ['2', 'Практика'], ['3', 'Углублённо']], '0', v => { S.lvl = +v; draw(); }), { ariaLabel: 'Уровень сложности' }), h('label', { class: 'row sm' }, h('input', { type: 'checkbox', onchange: e => { S.only = e.target.checked; draw(); } }), 'только с лабораторией')), chips, list); draw(); return {};
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
