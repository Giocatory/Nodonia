/* Нодония — сеть платёжных каналов (в духе Lightning): маршрутизируемые платежи на HTLC.
   Каждый канал — пара балансов; платёж по цепочке каналов защищён хеш-замком (получатель раскрывает секрет r, hash(r) = h)
   и тайм-локом (срок убывает к получателю на delta). «Цепочку блоков» заменяет реестр контрактов G.ledger: первая из двух
   претензий — получателя (до срока) или отправителя (после срока) — выигрывает, так что деньги не удваиваются и не исчезают. */
(function (G) {
  'use strict';
  const ND = G.ND;
  const gl = sim => sim.G_ln || (sim.G_ln = { ledger: {}, pays: {}, secret: {}, cap: {}, seq: 0, lossOk: 0, lossBad: 0, started: 0 });
  const ckey = (a, b) => a < b ? a + '|' + b : b + '|' + a;
  const hkey = (pid, a, b) => pid + ':' + a + '>' + b;
  const tx = (ctx, to, type, body) => { const l = ctx.sim.linkBetween(ctx.id, to); if (!l || !l.up) return false; ctx.send(to, type, body); return true; };
  function bfs(sim, src, dst) {   // кратчайший маршрут по каналам (топология известна всем, балансы — нет)
    const prev = { [src]: null }, q = [src];
    while (q.length) { const u = q.shift(); if (u === dst) break; for (const l of sim.links) { const v = l.a === u ? l.b : l.b === u ? l.a : null; if (v && !(v in prev)) { prev[v] = u; q.push(v); } } }
    if (!(dst in prev)) return null; const path = []; for (let x = dst; x; x = prev[x]) path.unshift(x); return path;
  }
  function refund(ctx, pid, peer, why) {   // отправитель забирает заблокированную сумму назад (по сроку или по отказу получателя)
    const g = gl(ctx.sim), st = ctx.st, e = g.ledger[hkey(pid, ctx.id, peer)], o = st.ch[peer].out[pid];
    if (e && e.state === 'pending') { e.state = 'refunded'; st.ch[peer].bal += e.amt; ctx.mark('вернул ' + e.amt + ' из HTLC платежа #' + pid + (why ? ' (' + why + ')' : ''), 'c-orange'); }
    if (o !== undefined) delete st.ch[peer].out[pid];
  }
  function lose(ctx, pid, amt, claimedAt) {    // посредник оплатил дальше по цепочке, но не успел забрать у предыдущего звена
    const g = gl(ctx.sim), excused = !ctx.sim.byId[ctx.id].up || (ctx.st.lastRecover || -1) > claimedAt - 1 || ctx.st.downs.some(d => (d[1] == null ? Infinity : d[1]) >= claimedAt);
    if (excused) g.lossOk += amt; else g.lossBad += amt; ctx.st.lost += amt; ctx.st.lostAt = ctx.now;
    ctx.mark('ПОТЕРЯЛ ' + amt + ': заплатил дальше по цепочке, но не успел забрать у предыдущего звена' + (excused ? ' (был недоступен дольше запаса delta)' : ''), 'c-red');
  }
  function claimUp(ctx, pid, r) {   // забрать входящий HTLC, раскрыв секрет r
    const g = gl(ctx.sim), st = ctx.st, inn = st.inn[pid]; if (!inn || inn.done) return;
    const e = g.ledger[hkey(pid, inn.from, ctx.id)];
    if (e && e.state === 'pending' && ctx.now < e.exp) { e.state = 'claimed'; e.pre = r; e.claimedAt = ctx.now; st.ch[inn.from].bal += e.amt; inn.done = true; ctx.mark('получил ' + e.amt + ' от ' + ctx.sim.byId[inn.from].name + ' (раскрыт секрет платежа #' + pid + ')', 'c-green'); tx(ctx, inn.from, 'fulfill', { pid, r }); }
    else if (e) { inn.done = true; const down = g.ledger[inn.down]; lose(ctx, pid, e.amt, down ? down.claimedAt || 0 : 0); }
  }
  function failUp(ctx, pid, reason) {
    const st = ctx.st, inn = st.inn[pid]; if (!inn || inn.done) return; inn.done = true; tx(ctx, inn.from, 'fail', { pid, reason });
  }
  function startPay(ctx, dst, amt) {
    const sim = ctx.sim, g = gl(sim), st = ctx.st, p = ctx.params; amt = Math.floor(amt);
    if (!sim.byId[dst] || dst === ctx.id || !(amt >= 1)) return { text: 'нужны другой узел и сумма ≥ 1' };
    const route = bfs(sim, ctx.id, dst); if (!route) return { text: 'нет маршрута по каналам' };
    const pid = ++g.seq, secret = ND.sha256('secret:' + pid + ':' + ctx.rng.int(1, 1e9)), h = ND.sha256(secret), hops = route.length - 1;
    g.secret[pid] = secret;   // знает только получатель: раскрывается лишь при исполнении
    g.pays[pid] = { pid, src: ctx.id, dst, amt, h, route, t0: ctx.now, hops };
    const exps = route.slice(1).map((_, i) => ctx.now + p.base + (hops - i) * p.delta);   // срок убывает к получателю
    g.pays[pid].exps = exps; g.started++;
    const ch = st.ch[route[1]];
    if (!ch || ch.bal < amt) { g.pays[pid].dead = 'нет ликвидности на первом канале'; ctx.mark('платёж #' + pid + ' невозможен: на канале с ' + sim.byId[route[1]].name + ' только ' + (ch ? ch.bal : 0), 'c-red'); return { text: 'недостаточно средств на канале' }; }
    ctx.mark('платёж #' + pid + ': ' + amt + ' → ' + sim.byId[dst].name + ' по маршруту ' + route.map(x => sim.byId[x].name).join('→') + ' (хеш-замок ' + h.slice(0, 8) + ')', 'c-orange');
    if (!lockAndSend(ctx, pid, h, amt, route, 0, exps)) { g.pays[pid].dead = 'канал недоступен'; return { text: 'канал недоступен' }; }
    return { text: 'платёж #' + pid + ' отправлен' };
  }
  function lockAndSend(ctx, pid, h, amt, route, idx, exps) {   // заблокировать сумму в канале idx→idx+1 и передать HTLC дальше
    const g = gl(ctx.sim), st = ctx.st, next = route[idx + 1], ch = st.ch[next];
    if (!ch || ch.bal < amt || !ctx.sim.linkBetween(ctx.id, next) || !ctx.sim.linkBetween(ctx.id, next).up) return false;
    ch.bal -= amt; ch.out[pid] = amt; g.ledger[hkey(pid, ctx.id, next)] = { state: 'pending', amt, exp: exps[idx], from: ctx.id, to: next, pid };
    tx(ctx, next, 'add', { pid, h, amt, route, idx: idx + 1, exps }); return true;
  }

  ND.registerProtocol({
    id: 'htlc', title: 'Платёжные каналы (Lightning, HTLC)', group: 'Блокчейн', order: 70,
    short: 'Мгновенные платежи вне цепочки: балансы каналов, платёж через посредников на хеш-замках и тайм-локах, и риск посредника.',
    desc: '<p>Два узла открывают <b>канал</b>: общая сумма делится на два баланса, а платежи меняют баланс без записи в блокчейн. Чтобы заплатить тому, с кем канала нет, платёж идёт <b>через посредников</b> по цепочке каналов. Доверия между ними нет, поэтому каждое звено — <b>HTLC</b>: деньги заблокированы и достанутся получателю звена, <b>если он раскроет секрет r</b> (hash(r)=h, общий для всей цепочки), и вернутся отправителю звена после <b>срока</b>.</p><p>Секрет знает лишь конечный получатель. Он раскрывает его, забирает деньги у предыдущего звена — и секрет «катится» назад, каждый посредник забирает у своего предшественника. <b>Срок убывает к получателю на delta</b>: посредник, узнав секрет, всегда успевает забрать у предыдущего. Платёж <b>атомарен</b>: либо оплачены все звенья, либо ни одно.</p><p>Риск посредника: если он был <b>недоступен дольше delta</b> после того, как получатель забрал деньги, он оплатил дальше, но не успел забрать у предыдущего звена — и теряет сумму. Попробуйте: <code>do pay node=n1 to=n5 amount=20</code>, затем остановите средний узел (<code>crash n3</code>) в момент платежа и подождите; см. метрику «потери посредников». Инвариант: суммарные средства каждого канала всегда сохраняются.</p>',
    legend: [{ c: 'c-orange', t: 'держит HTLC' }, { c: 'c-red', t: 'понёс потерю' }, { c: 'c-blue', t: 'свободен' }, { c: 'c-gray', t: 'отказал' }],
    params: [
      { id: 'cap', label: 'Ёмкость канала', type: 'number', def: 100, min: 2, max: 100000, hint: 'делится поровну между концами; учитывается при запуске' },
      { id: 'delta', label: 'Запас delta, мс', type: 'number', def: 4000, min: 600, max: 60000, hint: 'на сколько срок HTLC каждого следующего звена короче предыдущего: время, которое посредник может быть недоступен' },
      { id: 'base', label: 'Базовый срок, мс', type: 'number', def: 3000, min: 100, max: 120000, hint: 'минимальный срок последнего звена' },
      { id: 'auto', label: 'Случайные платежи', type: 'bool', def: true, hint: 'узлы сами платят друг другу' },
      { id: 'every', label: 'Период платежей, мс', type: 'number', def: 3500, min: 200, max: 120000, hint: '' },
      { id: 'maxAmt', label: 'Макс. сумма платежа', type: 'number', def: 15, min: 1, max: 100000, hint: '' },
    ],
    actions: [{ id: 'pay', label: 'Заплатить', args: [{ id: 'node', label: 'Плательщик', type: 'node' }, { id: 'to', label: 'Получатель', type: 'node' }, { id: 'amount', label: 'Сумма', type: 'number', def: 10, min: 1, max: 100000 }], run(sim, a) { const n = sim.byId[a.node || sim.nodes[0].id]; if (!n || !n.up) return { text: 'узел недоступен' }; return startPay(sim.ctx(n), a.to || sim.nodes[sim.nodes.length - 1].id, a.amount === undefined ? 10 : a.amount); } }],
    init(node, sim) {
      const g = gl(sim), half = Math.floor(sim.params.cap / 2), ch = {};
      for (const l of sim.links) { const peer = l.a === node.id ? l.b : l.b === node.id ? l.a : null; if (peer && !ch[peer]) { ch[peer] = { bal: half, out: {} }; g.cap[ckey(node.id, peer)] = 2 * half; } }
      return { ch, inn: {}, lost: 0, lostAt: -1e9, downs: [], lastRecover: -1, paid: 0, received: 0 };
    },
    onStart(ctx) { ctx.timer('watch', 400); if (ctx.params.auto) ctx.timer('auto', ctx.rng.int(300, ctx.params.every)); },
    onCrash(ctx) { ctx.st.downs.push([ctx.now, null]); },
    onRecover(ctx) { const d = ctx.st.downs[ctx.st.downs.length - 1]; if (d && d[1] == null) d[1] = ctx.now; ctx.st.lastRecover = ctx.now; ctx.timer('watch', 50); if (ctx.params.auto) ctx.timer('auto', ctx.rng.int(300, ctx.params.every)); },
    onTimer(ctx, name) {
      const g = gl(ctx.sim), st = ctx.st;
      if (name === 'auto') {
        if (ctx.params.auto && ctx.peers.length) { const dst = ctx.rng.pick(ctx.peers.filter(x => x !== ctx.id)), maxA = Math.max(1, Math.min(ctx.params.maxAmt, Math.floor(ctx.params.cap / 2))); startPay(ctx, dst, ctx.rng.int(1, maxA)); }
        if (ctx.params.auto) ctx.timer('auto', ctx.rng.int(Math.round(ctx.params.every / 2), Math.round(ctx.params.every * 1.5))); return;
      }
      // watch: «следим за цепочкой» — возвращаем просроченное, подхватываем раскрытые секреты
      for (const peer in st.ch) for (const pid of Object.keys(st.ch[peer].out)) {
        const e = g.ledger[hkey(pid, ctx.id, peer)]; if (!e) { delete st.ch[peer].out[pid]; continue; }
        if (e.state === 'claimed') { delete st.ch[peer].out[pid]; if (st.inn[pid] && !st.inn[pid].done) claimUp(ctx, pid, e.pre); }
        else if (e.state === 'refunded') delete st.ch[peer].out[pid];
        else if (ctx.now >= e.exp) { refund(ctx, pid, peer, 'истёк срок'); failUp(ctx, pid, 'timeout'); }
      }
      ctx.timer('watch', 400);
    },
    onMessage(ctx, m) {
      const sim = ctx.sim, g = gl(sim), st = ctx.st, b = m.body;
      if (m.type === 'add') {
        const key = hkey(b.pid, m.from, ctx.id), e = g.ledger[key]; if (!e || e.state !== 'pending') return;
        const downKey = b.idx < b.route.length - 1 ? hkey(b.pid, ctx.id, b.route[b.idx + 1]) : null;
        st.inn[b.pid] = { from: m.from, amt: b.amt, h: b.h, exp: e.exp, done: false, down: downKey };
        if (b.idx === b.route.length - 1) {   // я получатель: секрет знаю только я
          const r = g.secret[b.pid]; if (!r || ND.sha256(r) !== b.h) { st.inn[b.pid].done = true; tx(ctx, m.from, 'fail', { pid: b.pid, reason: 'неизвестный хеш' }); return; }
          if (ctx.now < e.exp) { e.state = 'claimed'; e.pre = r; e.claimedAt = ctx.now; st.ch[m.from].bal += e.amt; st.inn[b.pid].done = true; st.received += e.amt; ctx.mark('получатель: забрал ' + e.amt + ' и раскрыл секрет платежа #' + b.pid, 'c-green'); tx(ctx, m.from, 'fulfill', { pid: b.pid, r }); }
          return;
        }
        if (e.exp - ctx.now < ctx.params.delta / 2) { failUp(ctx, b.pid, 'мало времени'); return; }
        if (!lockAndSend(ctx, b.pid, b.h, b.amt, b.route, b.idx, b.exps)) { ctx.mark('не могу передать платёж #' + b.pid + ' дальше (нет ликвидности или канала)', 'c-orange'); failUp(ctx, b.pid, 'нет ликвидности'); }
      } else if (m.type === 'fulfill') {
        const e = g.ledger[hkey(b.pid, ctx.id, m.from)]; if (!e || ND.sha256(b.r) !== (g.pays[b.pid] || {}).h) return;
        if (st.ch[m.from] && st.ch[m.from].out[b.pid] !== undefined) delete st.ch[m.from].out[b.pid];
        if (st.inn[b.pid]) claimUp(ctx, b.pid, b.r); else { st.paid += e.amt; ctx.mark('платёж #' + b.pid + ' исполнен: заплачено ' + e.amt, 'c-green'); }
      } else if (m.type === 'fail') {
        const e = g.ledger[hkey(b.pid, ctx.id, m.from)]; if (!e) return;
        refund(ctx, b.pid, m.from, b.reason); if (st.inn[b.pid]) failUp(ctx, b.pid, b.reason); else ctx.mark('платёж #' + b.pid + ' не прошёл: ' + b.reason, 'c-orange');
      }
    },
    describe(m) {
      const b = m.body;
      return m.type === 'add' ? m.from + ' предлагает ' + m.to + ' HTLC: ' + b.amt + ' за секрет с хешем ' + b.h.slice(0, 8) + ', срок до ' + ND.fmtT(b.exps[b.idx - 1]) + ' (платёж #' + b.pid + ')' : m.type === 'fulfill' ? m.from + ' сообщает ' + m.to + ' секрет платежа #' + b.pid + ' — теперь ' + m.to + ' может забрать свои деньги у предыдущего звена' : m.from + ' отклоняет HTLC платежа #' + b.pid + ' (' + b.reason + ')';
    },
    label(m) { return m.type === 'add' ? '⚡' + m.body.amt : m.type === 'fulfill' ? 'секрет' : 'отказ'; },
    badge(n) { return n.st ? Object.values(n.st.ch).reduce((a, c) => a + c.bal, 0) + ' ₿' : ''; },
    nodeClass(n, sim) { return !n.up ? 'c-gray' : (n.st.lost > 0 && sim && sim.now - n.st.lostAt < 8000) ? 'c-red' : Object.values(n.st.ch).some(c => Object.keys(c.out).length) ? 'c-orange' : 'c-blue'; },
    inspector(n, sim) {
      const g = gl(sim), rows = Object.keys(n.st.ch).map(p => { const c = n.st.ch[p], locked = Object.values(c.out).reduce((a, x) => a + x, 0), peerBal = sim.byId[p].st.ch[n.id].bal; return '<tr><td>' + ND.esc(sim.byId[p].name) + '</td><td>' + c.bal + '</td><td>' + (locked || '—') + '</td><td>' + peerBal + '</td></tr>'; }).join('');
      const inn = Object.keys(n.st.inn).filter(p => !n.st.inn[p].done);
      return '<h4>Каналы</h4><table class="tbl"><tr><th>сосед</th><th>мой баланс</th><th>заблокировано мной</th><th>баланс соседа</th></tr>' + rows + '</table><p class="mt sm">Всего на каналах: <b>' + Object.values(n.st.ch).reduce((a, c) => a + c.bal, 0) + '</b>. Отправлено платежей (исполнено): ' + n.st.paid + ', получено: ' + n.st.received + (n.st.lost ? ', <b style="color:var(--er)">потеряно: ' + n.st.lost + '</b>' : '') + '.</p>' + (inn.length ? '<h4>Ожидают раскрытия секрета</h4><p class="mono">' + inn.map(p => '#' + p + ' (' + n.st.inn[p].amt + ')').join(', ') + '</p>' : '');
    },
    metrics(sim) {
      const g = gl(sim); let ok = 0, fail = 0, fly = 0, part = 0;
      for (const pid in g.pays) { const ks = Object.keys(g.ledger).filter(k => k.startsWith(pid + ':')), st = ks.map(k => g.ledger[k].state); if (g.pays[pid].dead) fail++; else if (!ks.length || st.includes('pending')) fly++; else if (st.every(s => s === 'claimed')) ok++; else if (st.every(s => s === 'refunded')) fail++; else part++; }
      const total = sim.nodes.reduce((a, n) => a + Object.values(n.st.ch).reduce((x, c) => x + c.bal, 0), 0) + Object.values(g.ledger).filter(e => e.state === 'pending').reduce((a, e) => a + e.amt, 0);
      return [{ label: 'платежей: начато / исполнено / возвращено / в пути', value: g.started + ' / ' + ok + ' / ' + fail + ' / ' + fly }, { label: 'частично исполнено (потеря посредника)', value: part }, { label: 'потери посредников (отказ дольше delta)', value: g.lossOk + g.lossBad + (g.lossBad ? ' (из них без отказа узла: ' + g.lossBad + ')' : '') }, { label: 'средства сети (должно быть ' + Object.values(g.cap).reduce((a, x) => a + x, 0) + ')', value: total }];
    },
    invariants(sim) {
      const g = gl(sim); let bad = [];
      for (const key in g.cap) { const [a, b] = key.split('|'), na = sim.byId[a], nb = sim.byId[b]; if (!na || !nb || !na.st.ch[b]) continue; const pend = Object.values(g.ledger).filter(e => e.state === 'pending' && ((e.from === a && e.to === b) || (e.from === b && e.to === a))).reduce((s, e) => s + e.amt, 0); if (na.st.ch[b].bal + nb.st.ch[a].bal + pend !== g.cap[key]) bad.push(na.name + '–' + nb.name); }
      return [{ id: 'conserve', ok: !bad.length, text: 'Деньги в каждом канале сохраняются: балансы + заблокированное = ёмкости' + (bad.length ? ' (нарушено: ' + bad.join(', ') + ')' : '') }, { id: 'honest', ok: g.lossBad === 0, text: 'Посредник теряет деньги только если сам был недоступен дольше запаса delta' }];
    },
    defaultScheme() { return ND.makeScheme({ proto: 'htlc', n: 5, topo: 'line', lat: 60, jit: 20, title: 'Каналы: цепочка из 5 узлов' }); },
  });
  const mk = (n, topo, title, params) => () => { const s = ND.makeScheme({ proto: 'htlc', n, topo, lat: 60, jit: 20, title }); if (params) s.params = params; return s; };
  ND.reg.templates.push(
    { id: 'ln-line5', proto: 'htlc', title: 'Каналы: цепочка из 5 узлов', desc: 'Платёж N1→N5 идёт через трёх посредников; секрет раскрывается с конца.', build: mk(5, 'line', 'Каналы: цепочка из 5 узлов', { auto: false }) },
    { id: 'ln-ring6', proto: 'htlc', title: 'Каналы: кольцо из 6 узлов, случайные платежи', desc: 'Платежи идут по кратчайшему пути; ликвидность каналов смещается, часть платежей возвращается.', build: mk(6, 'ring', 'Каналы: кольцо из 6 узлов') },
    { id: 'ln-risk', proto: 'htlc', title: 'Каналы: риск посредника (малый запас delta)', desc: 'delta = 1 с: остановите посредника сразу после платежа — он потеряет деньги.', build: mk(4, 'line', 'Каналы: риск посредника', { auto: false, delta: 1000, base: 1000 }) });
})(typeof window !== 'undefined' ? window : globalThis);
