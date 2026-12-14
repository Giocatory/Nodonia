/* Нодония — BFT-консенсус в стиле Tendermint: высоты и раунды, лидер по ротации, голоса prevote / precommit,
   блокировка значения, таймауты со ступенчатым ростом, византийские узлы и догоняющая синхронизация по доказательствам коммита.
   Кворум — строго больше 2/3 валидаторов. Подпись моделируется реестром G.signed: «подписать» может только сам узел,
   поэтому византийский узел не может подделать чужой голос. */
(function (G) {
  'use strict';
  const ND = G.ND;
  const gt = sim => sim.G_tm || (sim.G_tm = { signed: {}, commits: {}, equiv: {}, blocks: 0, viewChanges: 0, rounds: 0 });
  const Q = n => Math.floor(2 * n / 3) + 1;
  const key = (h, r) => h + ':' + r;
  const proposerOf = (sim, h, r) => sim.nodes[(h + r) % sim.nodes.length].id;
  const cnt = o => Object.keys(o || {}).length;
  const byValue = (votes, v) => Object.values(votes || {}).filter(x => x === v).length;

  function sign(ctx, type, h, r, v) { const g = gt(ctx.sim), k = type + '|' + h + '|' + r + '|' + (v === null ? 'nil' : v); (g.signed[k] = g.signed[k] || {})[ctx.id] = 1; }
  function bcast(ctx, type, body) { for (const p of ctx.peers) ctx.send(p, type, body); deliver(ctx, ctx.id, type, body); }
  function vote(ctx, type, r, v) {
    const st = ctx.st, role = ctx.cfg.role; if (role === 'silent') return;
    const k = type + key(st.h, r); if (st.sent[k]) return; st.sent[k] = 1;
    if (role === 'equiv') { equivVote(ctx, type, r, v); return; }
    sign(ctx, type, st.h, r, v); st.my[type] = { h: st.h, r, v }; bcast(ctx, type, { h: st.h, r, v });   // запоминаем, чтобы повторно разослать (gossip голосов)
  }
  function equivVote(ctx, type, r, v) {   // византийский узел голосует каждому честному за то значение, которое тому «предложил» его сообщник
    const st = ctx.st, g = gt(ctx.sim), asg = g.equiv[key(st.h, r)];
    for (const p of ctx.peers) { const val = asg && asg[p] !== undefined ? asg[p] : v; sign(ctx, type, st.h, r, val); ctx.send(p, type, { h: st.h, r, v: val }); }
    deliver(ctx, ctx.id, type, { h: st.h, r, v });
  }
  function startRound(ctx, r) {
    const st = ctx.st, sim = ctx.sim, g = gt(sim); st.r = r; st.step = 'propose'; if (r > g.rounds) g.rounds = r;
    ctx.timer('tp:' + st.h + ':' + r, ctx.params.timeoutPropose + r * ctx.params.inc);
    if (proposerOf(sim, st.h, r) === ctx.id && ctx.cfg.role !== 'silent') {
      const v = st.valid !== null ? st.valid : 'Б' + st.h + '.' + r + '·' + ctx.sim.byId[ctx.id].name;
      if (ctx.cfg.role === 'equiv') {   // подлец предлагает разным узлам разные значения
        const asg = g.equiv[key(st.h, r)] = {}, others = ctx.peers.filter(p => ctx.sim.byId[p].cfg.role === 'honest');
        others.forEach((p, i) => { asg[p] = v + (i % 2 ? '′' : ''); });
        for (const p of ctx.peers) ctx.send(p, 'proposal', { h: st.h, r, v: asg[p] !== undefined ? asg[p] : v, vr: -1 });
        deliver(ctx, ctx.id, 'proposal', { h: st.h, r, v, vr: -1 });
      } else { ctx.mark('лидер высоты ' + st.h + ' раунда ' + r + ': предлагаю ' + v, 'c-gold'); st.my.proposal = { h: st.h, r, v, vr: st.validR }; bcast(ctx, 'proposal', st.my.proposal); }
    }
    check(ctx);
  }
  function commit(ctx, h, r, v) {
    const st = ctx.st, g = gt(ctx.sim); if (h !== st.h) return;
    st.chain.push({ h, r, v }); (g.commits[h] = g.commits[h] || {})[ctx.id] = v; if (st.chain.length > g.blocks) g.blocks = st.chain.length; if (r > 0) g.viewChanges++;
    ctx.mark('ЗАФИКСИРОВАЛ блок высоты ' + h + ' (раунд ' + r + '): ' + v, 'c-green');
    st.my = {}; for (const k of Object.keys(st.sent)) delete st.sent[k]; st.props = {}; st.pv = {}; st.pc = {}; st.skip = {}; st.tvSet = {}; st.tcSet = {};
    st.h = h + 1; st.locked = null; st.lockedR = -1; st.valid = null; st.validR = -1;
    startRound(ctx, 0);
    const fut = st.future.filter(m => m.body.h === st.h); st.future = st.future.filter(m => m.body.h > st.h); for (const m of fut) deliver(ctx, m.from, m.type, m.body);
  }
  function check(ctx) {   // условия Tendermint: смотрим накопленные предложения и голоса
    const st = ctx.st, sim = ctx.sim, n = sim.nodes.length, q = Q(n), h = st.h;
    for (let guard = 0; guard < 4; guard++) {
      // 1. фиксация: предложение + кворум precommit за значение в любом раунде
      for (const k of Object.keys(st.pc)) { const r = +k.split(':')[1], v = st.props[k]; if (v !== undefined && byValue(st.pc[k], v) >= q) { commit(ctx, h, r, v); return; } }
      const k = key(h, st.r), v = st.props[k];
      // 2. предложение + кворум prevote за v → блокировка и precommit v
      if (v !== undefined && (st.step === 'prevote' || st.step === 'precommit') && byValue(st.pv[k], v) >= q && !st.sent['pc' + k + 'v']) {
        st.sent['pc' + k + 'v'] = 1; st.locked = v; st.lockedR = st.r; st.valid = v; st.validR = st.r;
        if (st.step === 'prevote') { st.step = 'precommit'; vote(ctx, 'precommit', st.r, v); } continue;
      }
      // 3. кворум prevote «вообще» → запускаем ожидание
      if (st.step === 'prevote' && cnt(st.pv[k]) >= q && !st.tvSet[k]) { st.tvSet[k] = 1; ctx.timer('tv:' + h + ':' + st.r, ctx.params.timeoutVote + st.r * ctx.params.inc); }
      // 4. кворум precommit «вообще» → ожидание, затем новый раунд
      if (cnt(st.pc[k]) >= q && !st.tcSet[k]) { st.tcSet[k] = 1; ctx.timer('tc:' + h + ':' + st.r, ctx.params.timeoutVote + st.r * ctx.params.inc); }
      // 5. f+1 узлов уже в более позднем раунде → перепрыгиваем
      const f1 = Math.floor((n - 1) / 3) + 1; let best = -1;
      for (const rk in st.skip) { const rr = +rk; if (rr > st.r && cnt(st.skip[rk]) >= f1 && rr > best) best = rr; }
      if (best > st.r) { startRound(ctx, best); continue; }
      break;
    }
  }
  function deliver(ctx, from, type, b) {
    const st = ctx.st; if (!b || typeof b.h !== 'number') return;
    if (b.h > st.h) { if (st.future.length < 300) st.future.push({ from, type, body: b }); return; }
    if (b.h < st.h) return;
    const k = key(b.h, b.r);
    if (b.r > st.r) (st.skip[b.r] = st.skip[b.r] || {})[from] = 1;
    if (type === 'proposal') {
      if (from !== proposerOf(ctx.sim, b.h, b.r) || st.props[k] !== undefined) return; st.props[k] = b.v;
      if (b.r === st.r && st.step === 'propose' && ctx.cfg.role !== 'silent') {
        st.step = 'prevote'; vote(ctx, 'prevote', st.r, st.lockedR === -1 || st.locked === b.v ? b.v : null);
      }
    } else if (type === 'prevote') { (st.pv[k] = st.pv[k] || {})[from] = b.v; }
    else if (type === 'precommit') { (st.pc[k] = st.pc[k] || {})[from] = b.v; }
    check(ctx);
  }
  function verifyProof(ctx, h, r, v) {
    const g = gt(ctx.sim), set = g.signed['precommit|' + h + '|' + r + '|' + v] || {}; return Object.keys(set).filter(id => ctx.sim.byId[id]).length >= Q(ctx.sim.nodes.length);
  }

  ND.registerProtocol({
    id: 'tendermint', title: 'Tendermint (BFT, ротация лидера)', group: 'Консенсус', order: 60,
    short: 'Византийский консенсус для блокчейнов: лидер предлагает блок, валидаторы голосуют в два этапа, кворум — больше 2/3.',
    desc: '<p>Валидаторы фиксируют блоки по <b>высотам</b>; на каждой высоте — <b>раунды</b>. Лидер раунда (по ротации) предлагает блок. Дальше два голосования: <b>prevote</b> («блок годится») и <b>precommit</b> («готов зафиксировать»). Блок фиксируется, когда за него проголосовало <b>больше 2/3</b> валидаторов. Увидев кворум prevote, валидатор <b>блокируется</b> на значении и не проголосует за другое, пока не увидит более поздний кворум, — это и защищает от расхождения. Если лидер молчит или сеть тормозит, срабатывают <b>таймауты</b> и начинается следующий раунд с новым лидером.</p><p>Безопасность (никаких двух разных блоков на одной высоте) гарантирована при <b>f &lt; N/3</b> византийских узлах. Узлы-«подлецы» (настройка <i>роль</i>) предлагают разным узлам разные блоки и голосуют за оба. Попробуйте <b>tm-break</b>: двух подлецов из четырёх хватает, чтобы честные зафиксировали разное. Отстающие узлы догоняют по доказательству коммита (кворум подписей precommit).</p>',
    legend: [{ c: 'c-gold', t: 'лидер раунда' }, { c: 'c-blue', t: 'ждёт предложения' }, { c: 'c-teal', t: 'голосует prevote' }, { c: 'c-green', t: 'голосует precommit' }, { c: 'c-purple', t: 'византийский' }, { c: 'c-gray', t: 'отказал' }],
    params: [
      { id: 'timeoutPropose', label: 'Таймаут предложения, мс', type: 'number', def: 1500, min: 200, max: 60000, hint: 'сколько ждать лидера, прежде чем проголосовать nil; должен превышать задержки сети' },
      { id: 'timeoutVote', label: 'Таймаут голосования, мс', type: 'number', def: 800, min: 100, max: 60000, hint: 'сколько ждать после кворума «любых» голосов' },
      { id: 'inc', label: 'Рост таймаутов за раунд, мс', type: 'number', def: 400, min: 0, max: 20000, hint: 'таймауты растут с номером раунда: система подстраивается под медленную сеть' },
    ],
    nodeCfg: [{ id: 'role', label: 'Роль', type: 'select', def: 'honest', options: [{ v: 'honest', t: 'честный валидатор' }, { v: 'equiv', t: 'подлец: двойные предложения и голоса' }, { v: 'silent', t: 'молчит' }], hint: 'византийские узлы; допустимо меньше трети' }],
    init() { return { h: 1, r: 0, step: 'propose', locked: null, lockedR: -1, valid: null, validR: -1, props: {}, pv: {}, pc: {}, skip: {}, tvSet: {}, tcSet: {}, sent: {}, my: {}, future: [], chain: [] }; },
    onStart(ctx) { gt(ctx.sim); startRound(ctx, 0); ctx.timer('sync', 1200 + ctx.rng.int(0, 600)); },
    onRecover(ctx) { const st = ctx.st; st.future = []; startRound(ctx, st.r); ctx.timer('sync', 800); },   // состояние на диске, голоса уже отправленные повторно не шлются
    onTimer(ctx, name) {
      const st = ctx.st; if (ctx.cfg.role === 'silent') { ctx.timer('sync', 3000); return; }
      if (name === 'sync') {
        if (ctx.peers.length) ctx.send(ctx.rng.pick(ctx.peers), 'status', { h: st.h });
        // gossip голосов: повторно шлём свои предложение и голоса текущего раунда — их могли пропустить отключённые или отрезанные узлы
        if (ctx.cfg.role === 'honest') for (const t of ['proposal', 'prevote', 'precommit']) { const b = st.my[t]; if (b && b.h === st.h) for (const p of ctx.peers) ctx.send(p, t, b); }
        ctx.timer('sync', 1500); return;
      }
      const [kind, h, r] = name.split(':'), hh = +h, rr = +r; if (hh !== st.h || rr !== st.r) return;
      if (kind === 'tp' && st.step === 'propose') { st.step = 'prevote'; vote(ctx, 'prevote', st.r, null); check(ctx); }
      else if (kind === 'tv' && st.step === 'prevote') { st.step = 'precommit'; vote(ctx, 'precommit', st.r, null); check(ctx); }
      else if (kind === 'tc') startRound(ctx, st.r + 1);
    },
    onMessage(ctx, m) {
      const st = ctx.st, g = gt(ctx.sim), b = m.body;
      if (m.type === 'status') {
        if (b.h < st.h && ctx.cfg.role !== 'silent') { const list = st.chain.filter(c => c.h >= b.h).slice(0, 6).map(c => ({ h: c.h, r: c.r, v: c.v })); if (list.length) ctx.send(m.from, 'blocks', { list }); }
      } else if (m.type === 'blocks') {
        for (const c of b.list) if (c.h === st.h && verifyProof(ctx, c.h, c.r, c.v)) { ctx.mark('догнал по доказательству коммита: высота ' + c.h, 'c-teal'); commit(ctx, c.h, c.r, c.v); }
      } else if (ctx.cfg.role !== 'silent') deliver(ctx, m.from, m.type, b);
      void g;
    },
    describe(m) {
      const b = m.body, V = v => v === null ? 'nil' : v;
      return m.type === 'proposal' ? m.from + ' предлагает ' + m.to + ' блок «' + b.v + '» (высота ' + b.h + ', раунд ' + b.r + ')' : m.type === 'prevote' ? m.from + ' голосует prevote за ' + V(b.v) + ' (высота ' + b.h + ', раунд ' + b.r + ')' : m.type === 'precommit' ? m.from + ' голосует precommit за ' + V(b.v) + ' (высота ' + b.h + ', раунд ' + b.r + ')' : m.type === 'status' ? m.from + ' спрашивает ' + m.to + ': «какая у тебя высота?» (у него ' + b.h + ')' : m.from + ' присылает ' + m.to + ' зафиксированные блоки с доказательством: ' + b.list.map(x => x.h).join(', ');
    },
    label(m) { const b = m.body; return m.type === 'proposal' ? 'блок' : m.type === 'prevote' ? 'PV ' + (b.v === null ? '∅' : '✓') : m.type === 'precommit' ? 'PC ' + (b.v === null ? '∅' : '✓') : m.type === 'status' ? '?' : 'блоки'; },
    badge(n) { return n.st ? 'в' + n.st.h + ' р' + n.st.r : ''; },
    nodeClass(n, sim) { if (!n.up) return 'c-gray'; if (n.cfg.role !== 'honest') return 'c-purple'; if (proposerOf(sim, n.st.h, n.st.r) === n.id && n.st.step === 'propose') return 'c-gold'; return n.st.step === 'prevote' ? 'c-teal' : n.st.step === 'precommit' ? 'c-green' : 'c-blue'; },
    inspector(n, sim) {
      const s = n.st, k = key(s.h, s.r), tally = o => { const c = {}; for (const v of Object.values(o || {})) c[v === null ? 'nil' : v] = (c[v === null ? 'nil' : v] || 0) + 1; return Object.keys(c).map(x => ND.esc(x) + ': ' + c[x]).join(', ') || '—'; };
      return '<h4>Состояние</h4><table class="tbl"><tr><td>Роль</td><td>' + ND.esc(n.cfg.role) + '</td></tr><tr><td>Высота / раунд / шаг</td><td>' + s.h + ' / ' + s.r + ' / ' + s.step + '</td></tr><tr><td>Лидер раунда</td><td>' + ND.esc(sim.byId[proposerOf(sim, s.h, s.r)].name) + '</td></tr><tr><td>Предложение</td><td>' + ND.esc(s.props[k] === undefined ? '—' : s.props[k]) + '</td></tr><tr><td>Блокировка</td><td>' + (s.locked === null ? 'нет' : ND.esc(s.locked) + ' (раунд ' + s.lockedR + ')') + '</td></tr><tr><td>Prevote (кворум ' + Q(sim.nodes.length) + ')</td><td>' + tally(s.pv[k]) + '</td></tr><tr><td>Precommit</td><td>' + tally(s.pc[k]) + '</td></tr></table><h4>Цепочка (последние блоки)</h4><p class="mono">' + (s.chain.slice(-5).map(c => c.h + ':' + ND.esc(c.v)).join('<br>') || '—') + '</p>';
    },
    metrics(sim) {
      const g = gt(sim), hon = sim.nodes.filter(n => n.cfg.role === 'honest'), hs = hon.map(n => n.st.h - 1), n = sim.nodes.length, byz = n - hon.length, f = Math.floor((n - 1) / 3);
      return [{ label: 'зафиксировано блоков (макс. / мин. у честных)', value: (hs.length ? Math.max(...hs) : 0) + ' / ' + (hs.length ? Math.min(...hs) : 0) }, { label: 'раундов выше 0 (смены лидера)', value: g.viewChanges }, { label: 'византийских узлов', value: byz + ' из ' + n + (byz > f ? '  ⚠ больше допустимых f = ' + f : '  (допустимо ≤ ' + f + ')') }, { label: 'кворум', value: Q(n) + ' из ' + n }, { label: 'сообщений', value: sim.stats.sent }];
    },
    invariants(sim) {
      const g = gt(sim), forks = [];
      for (const h in g.commits) { const vals = new Set(); for (const id in g.commits[h]) if (sim.byId[id].cfg.role === 'honest') vals.add(g.commits[h][id]); if (vals.size > 1) forks.push(h + ': ' + [...vals].join(' ≠ ')); }
      return [{ id: 'agree', ok: !forks.length, text: 'Безопасность: честные валидаторы не фиксируют разные блоки на одной высоте' + (forks.length ? ' — РАСХОЖДЕНИЕ на высоте ' + forks.join('; ') : '') }];
    },
    defaultScheme() { return ND.makeScheme({ proto: 'tendermint', n: 4, topo: 'full', lat: 60, jit: 20, title: 'Tendermint: 4 валидатора' }); },
  });
  const mk = (n, o) => () => { const s = ND.makeScheme({ proto: 'tendermint', n, topo: 'full', lat: o.lat || 60, jit: o.jit || 20, loss: o.loss || 0, title: o.title }); s.nodes.forEach((x, i) => { x.cfg = { role: o.byz && o.byz.includes(i) ? (o.role || 'equiv') : 'honest' }; }); if (o.params) s.params = o.params; return s; };
  ND.reg.templates.push(
    { id: 'tm-4', proto: 'tendermint', title: 'Tendermint: 4 валидатора', desc: 'Лидеры сменяются каждую высоту; один отказ переживается (f = 1).', build: mk(4, { title: 'Tendermint: 4 валидатора' }) },
    { id: 'tm-7-byz', proto: 'tendermint', title: 'Tendermint: 7 валидаторов, 2 подлеца', desc: 'f = 2: подлецы с двойными предложениями и голосами безопасности не нарушают.', build: mk(7, { byz: [1, 4], title: 'Tendermint: 7 валидаторов, 2 подлеца' }) },
    { id: 'tm-silent', proto: 'tendermint', title: 'Tendermint: 7 валидаторов, 2 молчуна', desc: 'Раунды, где лидер молчит, заканчиваются таймаутом — смена лидера и продолжение.', build: mk(7, { byz: [0, 3], role: 'silent', title: 'Tendermint: 2 молчуна' }) },
    { id: 'tm-break', proto: 'tendermint', title: 'Tendermint: 4 валидатора, 2 подлеца (нарушение предела f)', desc: 'Больше трети византийских: честные могут зафиксировать разные блоки — безопасность нарушена.', build: mk(4, { byz: [0, 1], title: 'Tendermint: предел f нарушен' }) });
})(typeof window !== 'undefined' ? window : globalThis);
