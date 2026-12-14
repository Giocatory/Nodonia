/* Нодония — дополнительные классические протоколы:
   1) Ricart–Agrawala: взаимное исключение без координатора;
   2) Chandy–Lamport: согласованный глобальный снимок состояния (и «наивный» снимок для контраста);
   3) Snowball/Avalanche: консенсус выборкой случайных узлов (идея Avalanche). */
(function (G) {
  'use strict';
  const ND = G.ND, M = o => () => ND.makeScheme(o);
  const PCT = (a, b) => Math.round(100 * a / Math.max(1, b));

  /* =========================================================================================
     1. Ricart–Agrawala
     ========================================================================================= */
  const mg = sim => sim.G_mutex = sim.G_mutex || { entries: 0 };
  function want(ctx) {
    const st = ctx.st; if (st.state !== 'idle') return false;
    st.clock++; st.state = 'want'; st.reqTs = st.clock; st.replies = {}; st.since = ctx.now;
    ctx.mark('хочет в критическую секцию (метка ' + st.reqTs + ')', 'c-orange');
    for (const p of ctx.peers) ctx.send(p, 'req', { ts: st.reqTs });
    ctx.timer('retry', ctx.params.retry);
    if (!ctx.peers.length) enter(ctx);
    return true;
  }
  function enter(ctx) {
    const st = ctx.st, w = ctx.now - st.since;
    st.state = 'cs'; st.entries++; st.maxWait = Math.max(st.maxWait, w); mg(ctx.sim).entries++;
    ctx.cancel('retry'); ctx.mark('вошёл в критическую секцию (ждал ' + ND.fmtT(w) + ')', 'c-red'); ctx.timer('cs', ctx.params.csTime);
  }
  ND.registerProtocol({
    id: 'mutex', title: 'Взаимное исключение (Ricart–Agrawala)', group: 'Распространение и согласование', order: 60,
    short: 'Как узлам по очереди пользоваться общим ресурсом без координатора: запрос с меткой времени и ответы всех остальных.',
    desc: '<p>Несколько узлов хотят войти в <b>критическую секцию</b> (общий ресурс, который нельзя использовать одновременно). Координатора нет. Узел рассылает всем <b>запрос с логической меткой Лампорта</b> и входит, когда получил <b>ответы от всех</b>. Свободный узел отвечает сразу; занятый или имеющий более ранний запрос — <b>откладывает</b> ответ до выхода. Равные метки разрешаются по номеру узла.</p><p><b>Безопасность</b> (никогда двое сразу) гарантируют метки Лампорта. <b>Живость</b> страдает: пока узел остановлен или отрезан, остальные не соберут все ответы и ждут. Цена — 2(N−1) сообщений на вход. Попробуйте: <code>crash n3</code> и посмотрите, кто застрянет; затем <code>recover n3</code>. Здесь узел хранит часы на «диске» и повторяет запросы, поэтому потери сообщений и перезапуски переживаются.</p>',
    legend: [{ c: 'c-red', t: 'в критической секции' }, { c: 'c-orange', t: 'ждёт ответов' }, { c: 'c-blue', t: 'свободен' }, { c: 'c-gray', t: 'отказал' }],
    params: [
      { id: 'auto', label: 'Автозапросы', type: 'bool', def: true, hint: 'узлы сами периодически просят секцию; иначе — кнопкой «Запросить секцию»' },
      { id: 'csTime', label: 'Время в секции, мс', type: 'number', def: 1500, min: 100, max: 30000, hint: 'сколько узел держит ресурс' },
      { id: 'think', label: 'Пауза между запросами, мс', type: 'number', def: 4000, min: 300, max: 60000, hint: 'сколько узел «работает» вне секции' },
      { id: 'retry', label: 'Повтор запроса, мс', type: 'number', def: 1500, min: 200, max: 20000, hint: 'ожидающий узел повторяет запрос тем, кто не ответил (переживает потери и перезапуски)' },
    ],
    actions: [{ id: 'want', label: 'Запросить секцию', args: [{ id: 'node', label: 'Узел', type: 'node' }], run(sim, a) { const n = sim.byId[a.node || sim.nodes[0].id]; if (!n || !n.up) return { text: 'узел недоступен' }; return { text: want(sim.ctx(n)) ? 'узел ' + n.name + ' запросил секцию' : 'узел ' + n.name + ' уже ждёт или в секции' }; } }],
    init(node, sim) { mg(sim); return { clock: 0, state: 'idle', reqTs: 0, replies: {}, deferred: [], entries: 0, maxWait: 0, since: 0 }; },
    onStart(ctx) { if (ctx.params.auto) ctx.timer('think', ctx.rng.int(200, ctx.params.think)); },
    onRecover(ctx) { const st = ctx.st; st.state = 'idle'; st.replies = {}; st.deferred = []; if (ctx.params.auto) ctx.timer('think', ctx.rng.int(200, ctx.params.think)); }, // часы переживают перезапуск, остальное — в памяти и теряется
    onTimer(ctx, name) {
      const st = ctx.st;
      if (name === 'think') { if (ctx.params.auto && st.state === 'idle') want(ctx); }
      else if (name === 'retry') { if (st.state === 'want') { for (const p of ctx.peers) if (!st.replies[p]) ctx.send(p, 'req', { ts: st.reqTs }); ctx.timer('retry', ctx.params.retry); } }
      else if (name === 'cs') {
        st.state = 'idle'; ctx.mark('вышел из критической секции', 'c-blue');
        for (const d of st.deferred) ctx.send(d.from, 'reply', { ts: d.ts });
        st.deferred = []; if (ctx.params.auto) ctx.timer('think', ctx.rng.int(Math.round(ctx.params.think / 2), Math.round(ctx.params.think * 1.5)));
      }
    },
    onMessage(ctx, m) {
      const st = ctx.st, b = m.body;
      if (m.type === 'req') {
        st.clock = Math.max(st.clock, b.ts) + 1;
        const mine = st.state === 'cs' || (st.state === 'want' && (st.reqTs < b.ts || (st.reqTs === b.ts && ctx.id < m.from)));
        if (mine) { const i = st.deferred.findIndex(d => d.from === m.from); if (i >= 0) st.deferred[i].ts = b.ts; else st.deferred.push({ from: m.from, ts: b.ts }); }
        else ctx.send(m.from, 'reply', { ts: b.ts });
      } else if (m.type === 'reply') {
        if (st.state === 'want' && b.ts === st.reqTs && !st.replies[m.from]) { st.replies[m.from] = 1; if (Object.keys(st.replies).length >= ctx.peers.length) enter(ctx); }
      }
    },
    describe(m) { const b = m.body; return m.type === 'req' ? m.from + ' просит у ' + m.to + ' разрешение войти в секцию (метка ' + b.ts + ')' : m.from + ' разрешает ' + m.to + ' войти (ответ на запрос с меткой ' + b.ts + ')'; },
    label(m) { return m.type === 'req' ? 'запрос ' + m.body.ts : 'ответ'; },
    badge(n) { const s = n.st; return !s ? '' : s.state === 'cs' ? 'в секции' : s.state === 'want' ? 'ждёт, ответов: ' + Object.keys(s.replies).length : 'свободен'; },
    nodeClass(n) { return !n.up ? 'c-gray' : n.st.state === 'cs' ? 'c-red' : n.st.state === 'want' ? 'c-orange' : 'c-blue'; },
    inspector(n) {
      const s = n.st;
      return '<h4>Состояние</h4><table class="tbl"><tr><td>Состояние</td><td>' + ({ idle: 'свободен', want: 'ждёт ответов', cs: 'в критической секции' })[s.state] + '</td></tr><tr><td>Часы Лампорта</td><td>' + s.clock + '</td></tr><tr><td>Метка запроса</td><td>' + (s.state === 'want' ? s.reqTs : '—') + '</td></tr><tr><td>Получено ответов</td><td>' + Object.keys(s.replies).join(', ') + '</td></tr><tr><td>Отложенные ответы</td><td>' + (s.deferred.map(d => d.from + '(' + d.ts + ')').join(', ') || '—') + '</td></tr><tr><td>Входов в секцию</td><td>' + s.entries + '</td></tr><tr><td>Макс. ожидание</td><td>' + ND.fmtT(s.maxWait) + '</td></tr></table>';
    },
    metrics(sim) {
      const up = sim.nodes.filter(n => n.up), e = mg(sim).entries, waiting = up.filter(n => n.st.state === 'want');
      return [{ label: 'входов в секцию', value: e }, { label: 'сейчас ждут', value: waiting.length + (waiting.length ? ' (' + waiting.map(n => n.name).join(', ') + ')' : '') }, { label: 'в секции сейчас', value: up.filter(n => n.st.state === 'cs').map(n => n.name).join(', ') || '—' }, { label: 'сообщений на вход', value: e ? (sim.stats.sent / e).toFixed(1) + ' (теория 2(N−1) = ' + 2 * (sim.nodes.length - 1) + ')' : '—' }];
    },
    invariants(sim) { const cs = sim.nodes.filter(n => n.up && n.st.state === 'cs'); return [{ id: 'mutex', ok: cs.length <= 1, text: 'Безопасность: в критической секции не больше одного узла' + (cs.length > 1 ? ' (сейчас: ' + cs.map(n => n.name).join(', ') + ')' : '') }]; },
    defaultScheme() { return ND.makeScheme({ proto: 'mutex', n: 4, topo: 'full', lat: 80, jit: 30, title: 'Ricart–Agrawala: 4 узла' }); },
  });

  /* =========================================================================================
     2. Chandy–Lamport
     ========================================================================================= */
  const sg = sim => sim.G_snap = sim.G_snap || { sid: 0, sids: {}, total: 0 };
  /* надёжный FIFO-канал поверх ненадёжной сети: номера, подтверждения, повторы (минимальный «TCP») */
  function rsend(ctx, to, type, body) {
    const st = ctx.st, seq = st.out[to] = (st.out[to] || 0) + 1;
    (st.unacked[to] = st.unacked[to] || []).push({ seq, type, body });
    ctx.send(to, 'm', { seq, type, body });
  }
  function startSnap(ctx, sid, mode) {
    const st = ctx.st, s = { sid, mode, rec: st.bal, chan: {}, closed: {}, done: false };
    for (const p of ctx.peers) s.chan[p] = [];
    st.snaps[sid] = s; ctx.mark('записал своё состояние: ' + s.rec + ' ток.', 'c-orange');
    for (const p of ctx.peers) rsend(ctx, p, 'marker', { sid });
    return s;
  }
  function checkDone(ctx, s) { if (!s.done && ctx.peers.every(p => s.closed[p])) { s.done = true; ctx.mark('локальный снимок #' + s.sid + ' готов', 'c-green'); } }
  function handle(ctx, from, type, b) {
    const st = ctx.st;
    if (type === 'xfer') {
      st.bal += b.amt;
      for (const sid in st.snaps) { const s = st.snaps[sid]; if (s.mode === 'chandy' && !s.done && !s.closed[from]) s.chan[from].push(b.amt); }
    } else if (type === 'marker') {
      let s = st.snaps[b.sid];
      if (!s) { s = startSnap(ctx, b.sid, 'chandy'); }
      s.closed[from] = true; checkDone(ctx, s);
    }
  }
  function inflight(sim) {
    let sum = 0;
    for (const a of sim.nodes) for (const to in a.st.unacked) { const r = sim.byId[to]; if (!r) continue; const exp = r.st.inExp[a.id] || 1; for (const e of a.st.unacked[to]) if (e.type === 'xfer' && e.seq >= exp) sum += e.body.amt; }
    return sum;
  }
  function results(sim) {
    const g = sg(sim), out = [];
    for (const sid in g.sids) {
      const all = sim.nodes.every(n => n.st.snaps[sid] && n.st.snaps[sid].done); let rec = 0, ch = 0;
      for (const n of sim.nodes) { const s = n.st.snaps[sid]; if (!s) continue; rec += s.rec; for (const p in s.chan) for (const a of s.chan[p]) ch += a; }
      out.push({ sid: +sid, mode: g.sids[sid].mode, done: all, rec, ch, total: rec + ch, ok: !all || rec + ch === g.total, got: sim.nodes.filter(n => n.st.snaps[sid] && n.st.snaps[sid].done).length });
    }
    return out;
  }
  ND.registerProtocol({
    id: 'snapshot', title: 'Глобальный снимок (Chandy–Lamport)', group: 'Распространение и согласование', order: 70,
    short: 'Как «сфотографировать» всю систему, не останавливая её: маркеры по каналам и запись сообщений «в пути».',
    desc: '<p>Узлы обмениваются <b>токенами</b> («деньгами»); их общее число неизменно. Как узнать, сколько токенов в системе, если часы разные, а переводы идут прямо сейчас? Простая попытка «все посмотрели баланс» ошибается: токены, которые <b>в пути</b>, не попали ни к кому.</p><p><b>Chandy–Lamport:</b> инициатор записывает своё состояние и шлёт <b>маркер</b> по всем каналам. Узел, получив первый маркер, записывает состояние и рассылает маркеры; сообщения, пришедшие по каналу <i>после</i> записи, но <i>до</i> маркера этого канала, — и есть «состояние канала». Итог — <b>согласованный срез</b>: сумма записанных остатков и каналов равна общему числу токенов. Нужны надёжные FIFO-каналы — здесь они построены поверх сети (номера, подтверждения, повторы).</p><p>Нажмите «Снимок», затем в параметрах переключите режим на <b>naive</b> и повторите — инвариант покажет разницу.</p>',
    legend: [{ c: 'c-orange', t: 'записывает снимок' }, { c: 'c-green', t: 'снимок готов' }, { c: 'c-blue', t: 'обычный режим' }, { c: 'c-gray', t: 'отказал' }],
    params: [
      { id: 'mode', label: 'Метод снимка', type: 'select', def: 'chandy', options: [{ v: 'chandy', t: 'Chandy–Lamport (маркеры)' }, { v: 'naive', t: 'naive (все смотрят баланс)' }], hint: 'naive не учитывает токены в пути и даёт неверную сумму' },
      { id: 'auto', label: 'Автопереводы', type: 'bool', def: true, hint: 'узлы сами переводят токены друг другу' },
      { id: 'initial', label: 'Токенов у узла в начале', type: 'number', def: 100, min: 1, max: 100000, hint: 'учитывается при запуске' },
      { id: 'xferEvery', label: 'Период переводов, мс', type: 'number', def: 1200, min: 100, max: 30000, hint: 'чем чаще переводы, тем больше токенов «в пути»' },
      { id: 'maxAmt', label: 'Макс. сумма перевода', type: 'number', def: 30, min: 1, max: 100000, hint: '' },
      { id: 'rto', label: 'Таймаут повтора, мс', type: 'number', def: 600, min: 100, max: 20000, hint: 'через сколько неподтверждённое сообщение отправляется снова' },
    ],
    actions: [{ id: 'snap', label: 'Снимок', args: [{ id: 'node', label: 'Инициатор', type: 'node' }], run(sim, a) {
      const n = sim.byId[a.node || sim.nodes[0].id]; if (!n || !n.up) return { text: 'узел недоступен' };
      const g = sg(sim), sid = ++g.sid, mode = sim.params.mode === 'naive' ? 'naive' : 'chandy'; g.sids[sid] = { mode, t: sim.now, init: n.id };
      const ctx = sim.ctx(n);
      if (mode === 'chandy') { const s = startSnap(ctx, sid, 'chandy'); checkDone(ctx, s); }
      else { n.st.snaps[sid] = { sid, mode, rec: n.st.bal, chan: {}, closed: {}, done: true }; for (const p of ctx.peers) ctx.send(p, 'snapreq', { sid }); }
      return { text: 'снимок #' + sid + ' (' + mode + ') начал ' + n.name };
    } }],
    init(node, sim) { const g = sg(sim); g.total = sim.nodes.length * sim.params.initial; return { bal: sim.params.initial, out: {}, unacked: {}, inExp: {}, inBuf: {}, snaps: {} }; },
    onStart(ctx) { ctx.timer('rto', ctx.params.rto); if (ctx.params.auto) ctx.timer('xfer', ctx.rng.int(100, ctx.params.xferEvery)); },
    onRecover(ctx) { ctx.timer('rto', ctx.params.rto); if (ctx.params.auto) ctx.timer('xfer', ctx.rng.int(100, ctx.params.xferEvery)); },
    onTimer(ctx, name) {
      const st = ctx.st;
      if (name === 'rto') { for (const to in st.unacked) for (const e of st.unacked[to].slice(0, 3)) ctx.send(to, 'm', e); ctx.timer('rto', ctx.params.rto); }
      else if (name === 'xfer') {
        if (ctx.params.auto && st.bal > 0 && ctx.peers.length) { const to = ctx.rng.pick(ctx.peers), amt = ctx.rng.int(1, Math.min(st.bal, ctx.params.maxAmt)); st.bal -= amt; rsend(ctx, to, 'xfer', { amt }); }
        if (ctx.params.auto) ctx.timer('xfer', ctx.rng.int(Math.round(ctx.params.xferEvery / 2), Math.round(ctx.params.xferEvery * 1.5)));
      }
    },
    onMessage(ctx, m) {
      const st = ctx.st, b = m.body;
      if (m.type === 'm') {
        let e = st.inExp[m.from] || 1; const buf = st.inBuf[m.from] = st.inBuf[m.from] || {};
        if (b.seq >= e) buf[b.seq] = b;
        while (buf[e]) { const x = buf[e]; delete buf[e]; e++; st.inExp[m.from] = e; handle(ctx, m.from, x.type, x.body); }
        ctx.send(m.from, 'ack', { upto: (st.inExp[m.from] || 1) - 1 });
      } else if (m.type === 'ack') { st.unacked[m.from] = (st.unacked[m.from] || []).filter(x => x.seq > b.upto); }
      else if (m.type === 'snapreq') { if (!st.snaps[b.sid]) st.snaps[b.sid] = { sid: b.sid, mode: 'naive', rec: st.bal, chan: {}, closed: {}, done: true }; }
    },
    describe(m) {
      const b = m.body;
      if (m.type === 'm') return b.type === 'xfer' ? m.from + ' переводит ' + m.to + ' ' + b.body.amt + ' ток. (№' + b.seq + ' в канале)' : m.from + ' шлёт ' + m.to + ' МАРКЕР снимка #' + b.body.sid + ' (№' + b.seq + ')';
      if (m.type === 'ack') return m.to + ' получает подтверждение от ' + m.from + ' (до №' + b.upto + ')';
      return m.from + ' просит ' + m.to + ' посмотреть свой баланс (naive-снимок #' + b.sid + ')';
    },
    label(m) { return m.type === 'm' ? (m.body.type === 'xfer' ? '+' + m.body.body.amt : 'МАРКЕР') : m.type === 'ack' ? 'ack' : 'снимок?'; },
    badge(n) { return n.st ? n.st.bal + ' ток.' : ''; },
    nodeClass(n) { if (!n.up) return 'c-gray'; const ss = Object.values(n.st.snaps); return ss.some(s => !s.done) ? 'c-orange' : ss.length ? 'c-green' : 'c-blue'; },
    inspector(n) {
      const ss = Object.values(n.st.snaps), pend = Object.values(n.st.unacked).reduce((a, x) => a + x.length, 0);
      return '<h4>Состояние</h4><table class="tbl"><tr><td>Баланс</td><td>' + n.st.bal + '</td></tr><tr><td>Неподтверждённых сообщений</td><td>' + pend + '</td></tr></table><h4>Снимки</h4>' + (ss.length ? '<table class="tbl"><tr><th>#</th><th>метод</th><th>записано</th><th>каналы</th><th>готов</th></tr>' + ss.map(s => '<tr><td>' + s.sid + '</td><td>' + s.mode + '</td><td>' + s.rec + '</td><td>' + Object.keys(s.chan).filter(p => s.chan[p].length).map(p => p + ':' + s.chan[p].join('+')).join(' ') + '</td><td>' + (s.done ? 'да' : 'нет') + '</td></tr>').join('') + '</table>' : '<p class="mt">Снимков нет. Нажмите «Снимок».</p>');
    },
    metrics(sim) {
      const g = sg(sim), bal = sim.nodes.reduce((a, n) => a + n.st.bal, 0), fl = inflight(sim), out = [{ label: 'всего токенов (должно быть)', value: g.total }, { label: 'на узлах + в пути', value: bal + ' + ' + fl + ' = ' + (bal + fl) }];
      for (const r of results(sim).slice(-5)) out.push({ label: 'снимок #' + r.sid + ' (' + r.mode + ')', value: r.done ? r.rec + ' на узлах + ' + r.ch + ' в каналах = ' + r.total + (r.ok ? ' ✔' : ' ✘ (потеряно ' + (g.total - r.total) + ')') : 'идёт: готово ' + r.got + ' из ' + sim.nodes.length });
      return out;
    },
    invariants(sim) {
      const g = sg(sim), bal = sim.nodes.reduce((a, n) => a + n.st.bal, 0), bad = results(sim).filter(r => !r.ok);
      return [
        { id: 'conserve', ok: bal + inflight(sim) === g.total, text: 'Токены не создаются и не пропадают: на узлах + в пути = ' + g.total },
        { id: 'cut', ok: !bad.length, text: 'Снимок согласован: записанные остатки + сообщения в каналах = общему числу токенов' + (bad.length ? ' (неверны: #' + bad.map(r => r.sid + ' ' + r.mode).join(', #') + ')' : '') },
      ];
    },
    defaultScheme() { return ND.makeScheme({ proto: 'snapshot', n: 4, topo: 'full', lat: 120, jit: 60, title: 'Chandy–Lamport: 4 узла' }); },
  });

  /* =========================================================================================
     3. Snowball / Avalanche
     ========================================================================================= */
  const COL = { R: 'красный', B: 'синий' };
  function adopt(ctx, color) { const st = ctx.st; if (!st.pref && (color === 'R' || color === 'B')) { st.pref = color; ctx.mark('впервые узнал цвет: ' + COL[color], color === 'R' ? 'c-red' : 'c-blue'); ctx.timer('q', ctx.rng.int(1, ctx.params.interval)); } }
  ND.registerProtocol({
    id: 'avalanche', title: 'Snowball / Avalanche (выборочный консенсус)', group: 'Консенсус', order: 70,
    short: 'Консенсус «опросом соседей»: каждый раз спрашиваем случайную выборку и склоняемся к большинству, пока не станет необратимо.',
    desc: '<p>Вместо кворума всех узлов — <b>повторный опрос малых случайных выборок</b>. Узел спрашивает <b>k</b> случайных узлов; если не меньше <b>α</b> ответили одним цветом, он «подталкивает» к нему своё предпочтение. После <b>β</b> подряд успешных опросов одним цветом узел <b>принимает решение</b> (финализирует). Малый перекос быстро усиливается — как снежный ком: отсюда название. Сложность не растёт линейно с числом узлов: опрашивается только k.</p><p>Гарантии <b>вероятностные</b>, а не абсолютные: при достаточных (k, α, β) и доле честных узлов расхождение практически невозможно. Добавьте «врагов» (настройки узла: <i>роль</i>), уменьшите α или β — и посмотрите, как ломается согласие. Нет лидера, нет раундов голосования — этим подход отличается от Raft и PBFT.</p>',
    legend: [{ c: 'c-red', t: 'красный' }, { c: 'c-blue', t: 'синий' }, { c: 'c-green', t: 'решил (рамка)' }, { c: 'c-purple', t: 'враг' }, { c: 'c-gray', t: 'без цвета / отказал' }],
    params: [
      { id: 'k', label: 'Размер выборки k', type: 'number', def: 8, min: 1, max: 30, hint: 'сколько узлов опрашивается за раз' },
      { id: 'alpha', label: 'Порог α', type: 'number', def: 6, min: 1, max: 30, hint: 'сколько одинаковых ответов нужно из k (лучше α > k/2)' },
      { id: 'beta', label: 'Порог β', type: 'number', def: 10, min: 1, max: 60, hint: 'сколько успешных опросов подряд нужно для решения' },
      { id: 'interval', label: 'Период опроса, мс', type: 'number', def: 600, min: 100, max: 10000, hint: '' },
      { id: 'wait', label: 'Ожидание ответов, мс', type: 'number', def: 350, min: 50, max: 5000, hint: 'сколько ждать ответов выборки; опоздавшие не учитываются' },
    ],
    nodeCfg: [
      { id: 'init', label: 'Начальный цвет', type: 'select', def: 'none', options: [{ v: 'none', t: 'нет' }, { v: 'R', t: 'красный' }, { v: 'B', t: 'синий' }], hint: 'учитывается при запуске' },
      { id: 'role', label: 'Роль', type: 'select', def: 'honest', options: [{ v: 'honest', t: 'честный' }, { v: 'byzB', t: 'враг: всегда «синий»' }, { v: 'byzR', t: 'враг: всегда «красный»' }, { v: 'silent', t: 'молчит' }], hint: 'враги отвечают одним цветом независимо от предпочтений' },
    ],
    actions: [{ id: 'color', label: 'Задать предпочтение', args: [{ id: 'node', label: 'Узел', type: 'node' }, { id: 'value', label: 'Цвет (R или B)', type: 'text', def: 'R' }], run(sim, a) {
      const n = sim.byId[a.node || sim.nodes[0].id], c = String(a.value || '').toUpperCase().slice(0, 1); if (!n || !n.up || (c !== 'R' && c !== 'B')) return { text: 'нужны живой узел и цвет R или B' };
      if (n.st.decided) return { text: 'узел уже принял решение — оно необратимо' };
      const was = n.st.pref; n.st.pref = c; n.st.cnt = 0; n.st.last = null; if (!was) sim.setTimer(n, 'q', 1); return { text: n.name + ' теперь предпочитает ' + COL[c] };
    } }],
    init(node) { const c = node.cfg.init === 'R' || node.cfg.init === 'B' ? node.cfg.init : null; return { pref: c, d: { R: 0, B: 0 }, last: null, cnt: 0, decided: null, qid: 0, got: {}, rounds: 0, flips: 0 }; },
    onStart(ctx) { if (ctx.cfg.role === 'honest' && ctx.st.pref) ctx.timer('q', ctx.rng.int(1, ctx.params.interval)); },
    onRecover(ctx) { if (ctx.cfg.role === 'honest' && ctx.st.pref && !ctx.st.decided) ctx.timer('q', ctx.rng.int(1, ctx.params.interval)); },
    onTimer(ctx, name) {
      const st = ctx.st, p = ctx.params;
      if (ctx.cfg.role !== 'honest' || st.decided || !st.pref) return;
      if (name === 'q') {
        st.qid++; st.got = {}; const picks = ctx.rng.shuffle(ctx.peers.slice()).slice(0, p.k);
        for (const to of picks) ctx.send(to, 'query', { qid: st.qid, color: st.pref });
        ctx.timer('eval', p.wait);
      } else if (name === 'eval') {
        st.rounds++; const cnt = { R: 0, B: 0 }; for (const id in st.got) if (st.got[id] === 'R' || st.got[id] === 'B') cnt[st.got[id]]++;
        const c = cnt.R >= p.alpha && cnt.R >= cnt.B ? 'R' : cnt.B >= p.alpha ? 'B' : null;
        if (c) {
          st.d[c]++; if (st.d[c] > st.d[st.pref] && c !== st.pref) { st.pref = c; st.flips++; ctx.mark('сменил предпочтение на ' + COL[c], c === 'R' ? 'c-red' : 'c-blue'); }
          if (st.last !== c) { st.last = c; st.cnt = 1; } else st.cnt++;
          if (st.cnt >= p.beta) { st.decided = c; st.pref = c; ctx.mark('РЕШИЛ: ' + COL[c] + ' (' + st.cnt + ' успешных опросов подряд)', 'c-green'); return; }
        } else st.cnt = 0;
        ctx.timer('q', p.interval);
      }
    },
    onMessage(ctx, m) {
      const st = ctx.st, b = m.body, role = ctx.cfg.role;
      if (m.type === 'query') {
        if (role === 'silent') return;
        if (role === 'byzB') return ctx.send(m.from, 'resp', { qid: b.qid, color: 'B' });
        if (role === 'byzR') return ctx.send(m.from, 'resp', { qid: b.qid, color: 'R' });
        adopt(ctx, b.color); ctx.send(m.from, 'resp', { qid: b.qid, color: st.pref || 'none' });
      } else if (m.type === 'resp') { if (b.qid === st.qid && st.got[m.from] === undefined) st.got[m.from] = b.color; }
    },
    describe(m) { const b = m.body; return m.type === 'query' ? m.from + ' опрашивает ' + m.to + ' (круг ' + b.qid + ', свой цвет: ' + (COL[b.color] || '—') + ')' : m.to + ' получает от ' + m.from + ' ответ «' + (COL[b.color] || 'нет цвета') + '» (круг ' + b.qid + ')'; },
    label(m) { return m.type === 'query' ? '?' : (m.body.color === 'none' ? '–' : m.body.color); },
    badge(n) { const s = n.st; return !s ? '' : n.cfg.role !== 'honest' ? 'враг' : s.decided ? 'решил ' + s.decided : s.pref ? s.pref + ' ' + s.cnt + '/β' : 'без цвета'; },
    nodeClass(n) { if (!n.up) return 'c-gray'; if (n.cfg.role !== 'honest') return 'c-purple'; return n.st.pref === 'R' ? 'c-red' : n.st.pref === 'B' ? 'c-blue' : 'c-gray'; },
    inspector(n) { const s = n.st; return '<h4>Состояние</h4><table class="tbl"><tr><td>Роль</td><td>' + ND.esc(n.cfg.role) + '</td></tr><tr><td>Предпочтение</td><td>' + (COL[s.pref] || '—') + '</td></tr><tr><td>Решение</td><td>' + (COL[s.decided] || 'нет') + '</td></tr><tr><td>Успешных опросов подряд</td><td>' + s.cnt + '</td></tr><tr><td>Счётчики побед R / B</td><td>' + s.d.R + ' / ' + s.d.B + '</td></tr><tr><td>Опросов проведено</td><td>' + s.rounds + '</td></tr><tr><td>Смен предпочтения</td><td>' + s.flips + '</td></tr></table>'; },
    metrics(sim) {
      const hon = sim.nodes.filter(n => n.cfg.role === 'honest'), c = x => hon.filter(n => n.st.pref === x).length, dec = hon.filter(n => n.st.decided);
      return [{ label: 'честные: красные / синие', value: c('R') + ' / ' + c('B') }, { label: 'решили', value: dec.length + ' из ' + hon.length + ' (' + PCT(dec.length, hon.length) + '%)' }, { label: 'врагов', value: sim.nodes.length - hon.length }, { label: 'сообщений', value: sim.stats.sent }];
    },
    invariants(sim) { const cols = new Set(sim.nodes.filter(n => n.cfg.role === 'honest' && n.st.decided).map(n => n.st.decided)); return [{ id: 'agree', ok: cols.size <= 1, text: 'Согласие: честные узлы, принявшие решение, выбрали один цвет (гарантия вероятностная)' }]; },
    defaultScheme() { return tplAval({ n: 12, title: 'Snowball: 12 узлов' }); },
  });
  function tplAval(o) {
    const s = ND.makeScheme({ proto: 'avalanche', n: o.n, topo: 'full', lat: o.lat || 60, jit: 25, loss: o.loss || 0, title: o.title });
    s.nodes.forEach((n, i) => { n.cfg = { init: i % 2 ? 'B' : 'R', role: o.byz && i >= o.n - o.byz ? 'byzB' : 'honest' }; });
    if (o.params) s.params = o.params; return s;
  }

  ND.reg.templates.push(
    { id: 'mutex-4', proto: 'mutex', title: 'Ricart–Agrawala: 4 узла', desc: 'Узлы по очереди входят в секцию; инвариант: не больше одного одновременно.', build: M({ proto: 'mutex', n: 4, topo: 'full', lat: 80, jit: 30, title: 'Ricart–Agrawala: 4 узла' }) },
    { id: 'mutex-lossy', proto: 'mutex', title: 'Ricart–Agrawala: 5 узлов, потери 15%', desc: 'Повторы запросов спасают от потерь, но вход замедляется.', build: M({ proto: 'mutex', n: 5, topo: 'full', lat: 90, jit: 40, loss: 0.15, title: 'Ricart–Agrawala: потери' }) },
    { id: 'snap-4', proto: 'snapshot', title: 'Chandy–Lamport: 4 узла', desc: 'do snap node=n1 — маркеры дают согласованную сумму токенов.', build: M({ proto: 'snapshot', n: 4, topo: 'full', lat: 120, jit: 60, title: 'Chandy–Lamport: 4 узла' }) },
    { id: 'snap-naive', proto: 'snapshot', title: 'Снимок «naive»: почему нельзя просто посмотреть балансы', desc: 'Токены «в пути» теряются — инвариант согласованности нарушается.', build() { const s = ND.makeScheme({ proto: 'snapshot', n: 5, topo: 'full', lat: 200, jit: 80, title: 'Naive-снимок' }); s.params = { mode: 'naive', xferEvery: 300, maxAmt: 40 }; return s; } },
    { id: 'aval-12', proto: 'avalanche', title: 'Snowball: 12 узлов, поровну R и B', desc: 'Начальный раскол 50/50 быстро сходится к одному цвету.', build: () => tplAval({ n: 12, title: 'Snowball: 12 узлов' }) },
    { id: 'aval-byz', proto: 'avalanche', title: 'Snowball: 16 узлов, 3 врага', desc: 'Враги всегда отвечают «синий»; при достаточных α и β согласие сохраняется.', build: () => tplAval({ n: 16, byz: 3, title: 'Snowball: 3 врага' }) },
    { id: 'aval-weak', proto: 'avalanche', title: 'Snowball: слишком слабые параметры (k=3, α=2, β=1)', desc: 'Решение после одного удачного опроса: честные узлы почти всегда расходятся — зачем нужен порог β.', build: () => tplAval({ n: 12, title: 'Snowball: слабые параметры', params: { k: 3, alpha: 2, beta: 1 } }) });
})(typeof window !== 'undefined' ? window : globalThis);
