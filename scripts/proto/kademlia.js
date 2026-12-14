/* Нодония — Kademlia: структурированная P2P-сеть (DHT). 16-битные идентификаторы, метрика XOR, k-корзины,
   итеративный поиск с параллелизмом α, хранение значений на k ближайших узлах. */
(function (G) {
  'use strict';
  const ND = G.ND;
  const kidOf = s => parseInt(ND.sha256(String(s)).slice(0, 4), 16);   // 16 бит
  const bucketOf = d => d ? 31 - Math.clz32(d) : -1;                    // номер корзины = ⌊log₂ расстояния⌋
  const hex = n => n.toString(16).padStart(4, '0');
  const bin = n => n.toString(2).padStart(16, '0');
  const gk = sim => {
    if (!sim.G_kad) {
      const used = {}, ids = {};
      for (const n of sim.nodes) { let v = kidOf('node:' + n.id); while (used[v]) v = (v + 1) & 0xffff; used[v] = 1; ids[n.id] = v; }
      sim.G_kad = { ids, maint: 0, lookups: 0, done: 0, correct: 0, judged: 0, wrong: 0, hops: 0, msgs: 0, stores: 0, gets: 0, found: 0 };
    }
    return sim.G_kad;
  };
  function closest(sim, nodeId, key, n, excl) {   // n ближайших к ключу из таблицы маршрутизации узла
    const g = gk(sim), tb = sim.byId[nodeId].st.table, c = [];
    for (const b in tb) for (const id of tb[b]) if (id !== excl) c.push(id);
    c.sort((a, b) => (g.ids[a] ^ key) - (g.ids[b] ^ key) || (a < b ? -1 : 1));
    return c.slice(0, n);
  }
  function learn(ctx, id) {   // Kademlia: контакт запоминается, если в корзине есть место (старые живые контакты предпочтительнее новых)
    if (!ctx.params.dynamic || id === ctx.id || !ctx.sim.byId[id]) return;
    const g = gk(ctx.sim), st = ctx.st, b = bucketOf(g.ids[ctx.id] ^ g.ids[id]), arr = st.table[b] = st.table[b] || [];
    if (!arr.includes(id) && arr.length < ctx.params.k) arr.push(id); if (st.strikes) delete st.strikes[id];
  }
  function probe(ctx, id) {   // контакт из чужого ответа: сначала проверяем пингом; в таблицу он попадёт лишь после ответа (прямой обмен сообщениями)
    if (!ctx.params.dynamic || id === ctx.id || !ctx.sim.byId[id]) return;
    const g = gk(ctx.sim), st = ctx.st, b = bucketOf(g.ids[ctx.id] ^ g.ids[id]), arr = st.table[b] || [];
    if (arr.includes(id) || arr.length >= ctx.params.k || (st.probed[id] !== undefined && ctx.now - st.probed[id] < ctx.params.timeout * 3)) return;
    st.probed[id] = ctx.now; ctx.send(id, 'ping', {});
  }
  function strike(ctx, id) {   // молчащий контакт: после двух неответов вытесняется из таблицы
    if (!ctx.params.dynamic) return; const g = gk(ctx.sim), st = ctx.st; st.strikes[id] = (st.strikes[id] || 0) + 1;
    if (st.strikes[id] >= 2) { const b = bucketOf(g.ids[ctx.id] ^ g.ids[id]); if (st.table[b]) st.table[b] = st.table[b].filter(x => x !== id); delete st.strikes[id]; }
  }
  function startLookup(ctx, keyText, purpose, value, rawKey) {
    const sim = ctx.sim, g = gk(sim), st = ctx.st, key = rawKey !== undefined ? rawKey : kidOf('key:' + keyText), my = g.ids[ctx.id], qid = ++st.qid;
    const lk = { qid, keyText, key, purpose, value, start: ctx.now, startTopo: sim.topoAt, short: {}, msgs: 0, done: false };
    lk.short[ctx.id] = { id: ctx.id, d: my ^ key, state: 'ok', depth: 0 };
    for (const c of closest(sim, ctx.id, key, ctx.params.k)) lk.short[c] = { id: c, d: g.ids[c] ^ key, state: 'new', depth: 1 };
    st.lk[qid] = lk; g.lookups++;
    if (purpose !== 'join' && purpose !== 'refresh') ctx.mark('ищет «' + keyText + '» (ключ ' + hex(key) + ')', 'c-orange');
    advance(ctx, lk); if (!lk.done) ctx.timer('lk' + qid, ctx.params.timeout);
    return lk;
  }
  function advance(ctx, lk) {
    const p = ctx.params, list = Object.values(lk.short).filter(e => e.state !== 'fail').sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1)), top = list.slice(0, p.k);
    let inflight = list.filter(e => e.state === 'asked').length;
    for (const e of top) { if (inflight >= p.alpha) break; if (e.state === 'new') { e.state = 'asked'; e.sent = ctx.now; inflight++; lk.msgs++; ctx.send(e.id, 'find', { qid: lk.qid, key: lk.key }); } }
    if (!top.some(e => e.state === 'new' || e.state === 'asked')) finish(ctx, lk, top);
  }
  function finish(ctx, lk, top) {
    const sim = ctx.sim, g = gk(sim), st = ctx.st; lk.done = true; ctx.cancel('lk' + lk.qid);
    const res = top[0]; let best = null, bd = Infinity;
    if (lk.purpose === 'join' || lk.purpose === 'refresh') { g.maint++; if (lk.purpose === 'join') { st.joined = true; ctx.mark('присоединился к сети: найдены ближайшие узлы, таблица заполняется', 'c-teal'); } return; }
    for (const n of sim.nodes) if (n.up) { const d = g.ids[n.id] ^ lk.key; if (d < bd || (d === bd && n.id < best)) { bd = d; best = n.id; } }
    const ok = !!res && res.id === best;
    // «исправная сеть»: все узлы живы, сеть цела, без потерь и без изменений топологии за время поиска — только тогда неточность считается ошибкой протокола
    const warm = !ctx.params.dynamic || ctx.now > ctx.params.refresh * 8;   // в динамическом режиме таблицам нужно время на заполнение
    const clean = warm && sim.nodes.every(n => n.up) && sim.links.every(l => l.up && !l.loss) && lk.startTopo === sim.topoAt && sim.components().length === 1;
    if (clean) { g.judged++; if (!ok) g.wrong++; }
    g.done++; if (ok) g.correct++; g.hops += res ? res.depth : 0; g.msgs += lk.msgs;
    const holders = top.filter(e => e.state === 'ok').slice(0, ctx.params.k);
    st.log.unshift({ key: lk.keyText, kid: hex(lk.key), got: res ? res.id : '—', depth: res ? res.depth : 0, msgs: lk.msgs, ok, ms: Math.round(ctx.now - lk.start), purpose: lk.purpose });
    if (st.log.length > 6) st.log.pop();
    ctx.mark('нашёл ближайший к ' + hex(lk.key) + ': ' + (res ? sim.byId[res.id].name : '—') + (ok ? '' : ' (не самый близкий!)') + ', прыжков ' + (res ? res.depth : 0), ok ? 'c-green' : 'c-red');
    if (lk.purpose === 'store') { g.stores++; for (const e of holders) { if (e.id === ctx.id) st.data[lk.key] = lk.value; else { ctx.send(e.id, 'store', { key: lk.key, value: lk.value }); } } }
    else if (lk.purpose === 'get' && res) { g.gets++; if (res.id === ctx.id) { if (st.data[lk.key] !== undefined) { g.found++; ctx.mark('значение найдено локально: ' + st.data[lk.key], 'c-green'); } } else { ctx.send(res.id, 'get', { qid: lk.qid, key: lk.key }); } }
  }

  ND.registerProtocol({
    id: 'kademlia', title: 'Kademlia (DHT, поиск по XOR)', group: 'Данные и маршрутизация', order: 20,
    short: 'Как найти узел или данные в большой P2P-сети, где никто не знает всех: расстояние XOR, корзины и итеративный поиск за O(log N) шагов.',
    desc: '<p>У каждого узла и каждого ключа — 16-битный идентификатор. <b>Расстояние</b> между ними — XOR идентификаторов. Узел помнит не всех, а по несколько контактов (<b>k</b>) в каждой «корзине» — на каждом расстоянии 2<sup>i</sup>…2<sup>i+1</sup>: много знакомых рядом и всё меньше вдали.</p><p><b>Поиск ключа</b> итеративный: спросить α ближайших известных узлов, получить от них контакты ещё ближе к ключу, повторять, пока k ближайших не опрошены. Каждый шаг примерно вдвое сокращает расстояние, поэтому прыжков порядка <b>log₂N</b>, хотя таблица мала. Значения хранятся на <b>k ближайших</b> узлах и переживают отказ части из них.</p><p>Попробуйте: <code>do store node=n1 key=файл value=привет</code>, затем <code>do get node=n9 key=файл</code>; остановите несколько узлов и повторите поиск. Инвариант проверяет: в исправной сети поиск всегда находит истинно ближайший узел.</p>',
    legend: [{ c: 'c-orange', t: 'ведёт поиск' }, { c: 'c-teal', t: 'хранит данные' }, { c: 'c-blue', t: 'обычный узел' }, { c: 'c-gray', t: 'отказал' }],
    params: [
      { id: 'k', label: 'Размер корзины k', type: 'number', def: 4, min: 1, max: 20, hint: 'сколько контактов помнить на каждом расстоянии и на скольких узлах хранить значение (в реальных сетях k=20)' },
      { id: 'alpha', label: 'Параллелизм α', type: 'number', def: 2, min: 1, max: 8, hint: 'сколько запросов одновременно в полёте во время поиска' },
      { id: 'timeout', label: 'Таймаут ответа, мс', type: 'number', def: 700, min: 100, max: 10000, hint: 'молчащий узел считается отказавшим и исключается из поиска' },
      { id: 'dynamic', label: 'Динамическая таблица', type: 'bool', def: false, hint: 'узел знает лишь одного соседа, присоединяется поиском собственного ID, учится из сообщений, обновляет корзины и вытесняет молчащих (иначе таблицы заполнены заранее)' },
      { id: 'refresh', label: 'Период обновления корзин, мс', type: 'number', def: 3000, min: 500, max: 60000, hint: 'раз в период узел ищет случайный ID из очередной корзины (только в динамическом режиме)' },
      { id: 'auto', label: 'Фоновые поиски', type: 'bool', def: true, hint: 'узлы сами периодически ищут случайные ключи' },
      { id: 'every', label: 'Период фоновых поисков, мс', type: 'number', def: 2500, min: 200, max: 60000, hint: '' },
    ],
    actions: [
      { id: 'lookup', label: 'Найти ближайший узел к ключу', args: [{ id: 'node', label: 'Откуда', type: 'node' }, { id: 'key', label: 'Ключ', type: 'text', def: 'файл-1' }], run(sim, a) { const n = sim.byId[a.node || sim.nodes[0].id]; if (!n || !n.up) return { text: 'узел недоступен' }; startLookup(sim.ctx(n), String(a.key || 'файл-1'), 'lookup'); return { text: n.name + ' ищет ключ «' + a.key + '»' }; } },
      { id: 'store', label: 'Сохранить значение', args: [{ id: 'node', label: 'Откуда', type: 'node' }, { id: 'key', label: 'Ключ', type: 'text', def: 'файл-1' }, { id: 'value', label: 'Значение', type: 'text', def: 'привет' }], run(sim, a) { const n = sim.byId[a.node || sim.nodes[0].id]; if (!n || !n.up) return { text: 'узел недоступен' }; startLookup(sim.ctx(n), String(a.key || 'файл-1'), 'store', String(a.value === undefined ? 'привет' : a.value)); return { text: n.name + ' сохраняет «' + a.key + '» на k ближайших узлах' }; } },
      { id: 'get', label: 'Прочитать значение', args: [{ id: 'node', label: 'Откуда', type: 'node' }, { id: 'key', label: 'Ключ', type: 'text', def: 'файл-1' }], run(sim, a) { const n = sim.byId[a.node || sim.nodes[0].id]; if (!n || !n.up) return { text: 'узел недоступен' }; startLookup(sim.ctx(n), String(a.key || 'файл-1'), 'get'); return { text: n.name + ' читает «' + a.key + '»' }; } },
    ],
    init(node, sim) {
      const g = gk(sim), my = g.ids[node.id], k = sim.params.k, tb = {};
      if (sim.params.dynamic) { const boot = sim.nodes[0].id === node.id ? sim.nodes[1] : sim.nodes[0]; if (boot) tb[bucketOf(my ^ g.ids[boot.id])] = [boot.id]; }   // единственный известный контакт — «загрузочный» узел
      else for (const o of sim.nodes) { if (o.id === node.id) continue; const b = bucketOf(my ^ g.ids[o.id]); (tb[b] = tb[b] || []).push(o.id); }
      for (const b in tb) { tb[b].sort((x, y) => (my ^ g.ids[x]) - (my ^ g.ids[y]) || (x < y ? -1 : 1)); tb[b] = tb[b].slice(0, k); }
      return { kid: my, table: tb, data: {}, lk: {}, qid: 0, log: [], strikes: {}, pend: {}, probed: {}, rb: 0, joined: false };
    },
    onStart(ctx) { if (ctx.params.dynamic) { ctx.timer('join', ctx.rng.int(50, 800)); ctx.timer('refresh', ctx.params.refresh + ctx.rng.int(0, 500)); } if (ctx.params.auto) ctx.timer('auto', ctx.rng.int(300, ctx.params.every)); },
    onRecover(ctx) { ctx.st.lk = {}; ctx.st.pend = {}; ctx.st.probed = {}; if (ctx.params.dynamic) ctx.timer('refresh', ctx.params.refresh); if (ctx.params.auto) ctx.timer('auto', ctx.rng.int(300, ctx.params.every)); },   // незавершённые поиски в памяти теряются; данные на диске сохраняются
    onTimer(ctx, name) {
      const st = ctx.st;
      if (name === 'auto') { if (ctx.params.auto) { startLookup(ctx, 'k' + ctx.rng.int(1, 60), 'lookup'); ctx.timer('auto', ctx.rng.int(Math.round(ctx.params.every / 2), Math.round(ctx.params.every * 1.5))); } return; }
      if (name === 'join') { startLookup(ctx, 'self', 'join', undefined, gk(ctx.sim).ids[ctx.id]); return; }
      if (name === 'pchk') { for (const id of Object.keys(st.pend)) if (ctx.now - st.pend[id] >= ctx.params.timeout) { delete st.pend[id]; strike(ctx, id); } return; }
      if (name === 'refresh') { for (const b in st.table) for (const c of st.table[b]) { if (st.pend[c] === undefined) st.pend[c] = ctx.now; ctx.send(c, 'ping', {}); } ctx.timer('pchk', ctx.params.timeout + 50);   // проверка живости контактов
        const b = st.rb = (st.rb + 1) % 16; startLookup(ctx, 'refresh', 'refresh', undefined, gk(ctx.sim).ids[ctx.id] ^ ((1 << b) | ctx.rng.int(0, (1 << b) - 1))); ctx.timer('refresh', ctx.params.refresh); return; }
      const qid = +name.slice(2), lk = st.lk[qid]; if (!lk || lk.done) return;
      for (const e of Object.values(lk.short)) if (e.state === 'asked' && ctx.now - e.sent >= ctx.params.timeout) { e.state = 'fail'; strike(ctx, e.id); }
      advance(ctx, lk); if (!lk.done) ctx.timer(name, ctx.params.timeout);
    },
    onMessage(ctx, m) {
      const st = ctx.st, b = m.body, g = gk(ctx.sim); learn(ctx, m.from);
      if (m.type === 'ping') ctx.send(m.from, 'pong', {});
      else if (m.type === 'pong') delete st.pend[m.from];
      else if (m.type === 'find') ctx.send(m.from, 'nodes', { qid: b.qid, list: closest(ctx.sim, ctx.id, b.key, ctx.params.k, m.from) });
      else if (m.type === 'nodes') {
        const lk = st.lk[b.qid]; if (!lk || lk.done) return; const e = lk.short[m.from]; if (e && e.state === 'asked') e.state = 'ok'; else if (e && e.state === 'fail') e.state = 'ok';
        for (const id of b.list) probe(ctx, id);
        for (const id of b.list) if (!lk.short[id] && id !== ctx.id) lk.short[id] = { id, d: g.ids[id] ^ lk.key, state: 'new', depth: (e ? e.depth : 0) + 1 };
        advance(ctx, lk);
      } else if (m.type === 'store') { st.data[b.key] = b.value; ctx.mark('сохранил значение ключа ' + hex(b.key), 'c-teal'); }
      else if (m.type === 'get') ctx.send(m.from, 'val', { qid: b.qid, key: b.key, found: st.data[b.key] !== undefined, value: st.data[b.key] === undefined ? null : st.data[b.key] });
      else if (m.type === 'val') { if (b.found) { g.found++; ctx.mark('получил значение «' + b.value + '»', 'c-green'); } else ctx.mark('значения нет на ближайшем узле', 'c-orange'); }
    },
    describe(m) {
      const b = m.body;
      return m.type === 'ping' ? m.from + ' проверяет, жив ли ' + m.to : m.type === 'pong' ? m.from + ' отвечает ' + m.to + ': жив' : m.type === 'find' ? m.from + ' спрашивает ' + m.to + ': «кого ты знаешь ближе к ключу ' + hex(b.key) + '?»' : m.type === 'nodes' ? m.from + ' отвечает ' + m.to + ' списком ближайших известных узлов (' + b.list.length + ')' : m.type === 'store' ? m.from + ' просит ' + m.to + ' сохранить значение ключа ' + hex(b.key) : m.type === 'get' ? m.from + ' просит у ' + m.to + ' значение ключа ' + hex(b.key) : m.to + ' получает от ' + m.from + (b.found ? ' значение «' + b.value + '»' : ' ответ «нет значения»');
    },
    label(m) { return ({ find: '?', nodes: 'узлы', store: 'store', get: 'get', val: 'val', ping: 'ping', pong: 'pong' })[m.type] || m.type; },
    badge(n) { return n.st && n.st.kid !== undefined ? hex(n.st.kid) : ''; },
    nodeClass(n) { return !n.up ? 'c-gray' : Object.values(n.st.lk).some(l => !l.done) ? 'c-orange' : Object.keys(n.st.data).length ? 'c-teal' : 'c-blue'; },
    inspector(n, sim) {
      const g = gk(sim), my = g.ids[n.id], rows = Object.keys(n.st.table).map(Number).sort((a, b) => b - a).map(b => '<tr><td>' + b + '</td><td class="mono">2^' + b + '…2^' + (b + 1) + '</td><td>' + n.st.table[b].map(id => ND.esc(sim.byId[id].name) + ' <span class="mono">' + hex(g.ids[id]) + '</span>').join(', ') + '</td></tr>').join('');
      return '<h4>Идентификатор</h4><p class="mono">' + hex(my) + ' = ' + bin(my) + '</p><h4>Корзины (k = ' + sim.params.k + ')</h4><table class="tbl"><tr><th>№</th><th>расстояние</th><th>контакты</th></tr>' + rows + '</table><h4>Хранит ключей: ' + Object.keys(n.st.data).length + '</h4>' + (Object.keys(n.st.data).length ? '<p class="mono">' + Object.keys(n.st.data).map(k => hex(+k)).join(', ') + '</p>' : '') + '<h4>Последние поиски</h4>' + (n.st.log.length ? '<table class="tbl"><tr><th>ключ</th><th>нашёл</th><th>прыжков</th><th>сообщ.</th><th>точно</th></tr>' + n.st.log.map(l => '<tr><td>' + ND.esc(l.key) + ' <span class="mono">' + l.kid + '</span></td><td>' + ND.esc(l.got) + '</td><td>' + l.depth + '</td><td>' + l.msgs + '</td><td>' + (l.ok ? '✔' : '✘') + '</td></tr>').join('') + '</table>' : '<p class="mt">Поисков ещё не было.</p>');
    },
    metrics(sim) {
      const g = gk(sim), n = sim.nodes.length;
      return [{ label: 'поисков начато / завершено', value: g.lookups + ' / ' + g.done }, { label: 'сред. прыжков', value: g.done ? (g.hops / g.done).toFixed(2) + '  (log₂N = ' + Math.log2(n).toFixed(1) + ')' : '—' }, { label: 'сред. сообщений на поиск', value: g.done ? (g.msgs / g.done).toFixed(1) : '—' }, { label: 'нашли истинно ближайший (из завершённых)', value: g.done ? Math.round(100 * g.correct / g.done) + '%' : '—' }, { label: 'записей / чтений (найдено)', value: g.stores + ' / ' + g.gets + ' (' + g.found + ')' }].concat(sim.params.dynamic ? [{ label: 'таблицы: известно контактов / в идеале', value: (() => { let a = 0, ideal = 0; for (const x of sim.nodes) { const my = g.ids[x.id], cntb = {}; for (const o of sim.nodes) if (o !== x) { const b = bucketOf(my ^ g.ids[o.id]); cntb[b] = (cntb[b] || 0) + 1; } for (const b in cntb) ideal += Math.min(sim.params.k, cntb[b]); a += Object.values(x.st.table).reduce((s, arr) => s + arr.length, 0); } return Math.round(100 * a / Math.max(1, ideal)) + '%  (' + a + ' / ' + ideal + ')'; })() }, { label: 'обслуживающих поисков (присоединение, обновление)', value: g.maint }] : []);
    },
    invariants(sim) { const g = gk(sim); return [{ id: 'kad', ok: g.wrong === 0, text: 'В исправной сети поиск находит истинно ближайший узел' + (g.judged ? ' (проверено поисков: ' + g.judged + ', ошибок: ' + g.wrong + ')' : '') }]; },
    defaultScheme() { return ND.makeScheme({ proto: 'kademlia', n: 16, topo: 'full', lat: 40, jit: 15, title: 'Kademlia: 16 узлов' }); },
  });
  ND.reg.templates.push(
    { id: 'kad-16', proto: 'kademlia', title: 'Kademlia: 16 узлов', desc: 'Сохраните значение и прочитайте его с другого узла; посмотрите число прыжков.', build: () => ND.makeScheme({ proto: 'kademlia', n: 16, topo: 'full', lat: 40, jit: 15, title: 'Kademlia: 16 узлов' }) },
    { id: 'kad-32', proto: 'kademlia', title: 'Kademlia: 32 узла', desc: 'Больше узлов — прыжков чуть больше (рост ~ log N), а таблица всё ещё мала.', build: () => ND.makeScheme({ proto: 'kademlia', n: 32, topo: 'full', lat: 40, jit: 15, title: 'Kademlia: 32 узла' }) },
    { id: 'kad-join', proto: 'kademlia', title: 'Kademlia: присоединение и обновление корзин', desc: 'Узлы знают лишь одного соседа: смотрите, как таблицы заполняются сами (метрика «таблицы: известно контактов»).', build() { const s = ND.makeScheme({ proto: 'kademlia', n: 24, topo: 'full', lat: 40, jit: 15, title: 'Kademlia: присоединение узлов' }); s.params = { dynamic: true, k: 4, refresh: 2500, every: 1500 }; return s; } },
    { id: 'kad-churn', proto: 'kademlia', title: 'Kademlia: отказы узлов', desc: 'Остановите несколько узлов во время поиска: таймауты исключают молчащих, а данные живут на реплицах.', build() { const s = ND.makeScheme({ proto: 'kademlia', n: 16, topo: 'full', lat: 40, jit: 15, title: 'Kademlia: отказы узлов' }); s.params = { k: 4, timeout: 400, every: 1500 }; return s; } });
})(typeof window !== 'undefined' ? window : globalThis);
