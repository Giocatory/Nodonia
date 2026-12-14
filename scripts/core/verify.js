/* Нодония — проверка спроектированной сети. Без DOM, детерминированно (всё воспроизводимо по seed).
   topology()  — структура: связность, диаметр, точки отказа, вершинная связность;
   tolerance() — сколько сбоев допускает семейство протоколов при данном числе узлов;
   run()       — сценарные проверки в симуляторе: без отказов, изоляция узла, разделение, падения, хаос-тест, детерминизм;
   toMarkdown() / testSource() / spec() — отчёт, регрессионный тест и описание протокола для реализации. */
(function (G) {
  'use strict';
  const ND = G.ND;

  /* ---------------- топология ---------------- */
  function topology(sc) {
    const ids = sc.nodes.map(n => n.id), idx = {}; ids.forEach((id, i) => { idx[id] = i; });
    const n = ids.length, adj = ids.map(() => []), links = sc.links.filter(l => idx[l.a] != null && idx[l.b] != null && l.a !== l.b);
    for (const l of links) { adj[idx[l.a]].push({ to: idx[l.b], lat: l.lat, loss: l.loss || 0 }); adj[idx[l.b]].push({ to: idx[l.a], lat: l.lat, loss: l.loss || 0 }); }
    function components(removedNodes, removedEdge) {          // число компонент связности без указанных узлов / одного канала
      const seen = new Uint8Array(n); let c = 0;
      for (let s = 0; s < n; s++) {
        if (seen[s] || (removedNodes && removedNodes.has(s))) continue;
        c++; const st = [s]; seen[s] = 1;
        while (st.length) { const u = st.pop(); for (const e of adj[u]) { if (seen[e.to] || (removedNodes && removedNodes.has(e.to))) continue; if (removedEdge && ((u === removedEdge[0] && e.to === removedEdge[1]) || (u === removedEdge[1] && e.to === removedEdge[0]))) continue; seen[e.to] = 1; st.push(e.to); } }
      }
      return c;
    }
    const base = components(null, null), deg = adj.map(a => a.length);
    // кратчайшие пути (по задержке и по числу прыжков)
    let latD = 0, hopD = 0, connected = base === 1;
    for (let s = 0; s < n; s++) {
      const dist = new Array(n).fill(Infinity), hop = new Array(n).fill(Infinity), done = new Uint8Array(n); dist[s] = 0; hop[s] = 0;
      for (let k = 0; k < n; k++) { let u = -1; for (let i = 0; i < n; i++) if (!done[i] && (u < 0 || dist[i] < dist[u])) u = i; if (u < 0 || dist[u] === Infinity) break; done[u] = 1; for (const e of adj[u]) if (dist[u] + e.lat < dist[e.to]) { dist[e.to] = dist[u] + e.lat; hop[e.to] = hop[u] + 1; } }
      for (let i = 0; i < n; i++) if (dist[i] !== Infinity) { latD = Math.max(latD, dist[i]); hopD = Math.max(hopD, hop[i]); }
    }
    const articulation = [], bridges = [];
    if (n > 2) for (let i = 0; i < n; i++) if (components(new Set([i]), null) > base) articulation.push(ids[i]);
    if (links.length <= 600) for (const l of links) if (components(null, [idx[l.a], idx[l.b]]) > base) bridges.push([l.a, l.b]);
    // вершинная связность: наименьшее число узлов, удаление которых разрывает сеть (ищем размеры 1..3)
    let kappa = { value: n - 1, atLeast: false };
    if (!connected) kappa = { value: 0, atLeast: false };
    else if (n > 1) {
      const maxS = n <= 40 ? 3 : 2; let found = 0;
      outer: for (let s = 1; s <= Math.min(maxS, n - 2); s++) {
        const pick = (start, left, set) => { if (!left) return components(set, null) > 1; for (let i = start; i < n; i++) { set.add(i); const r = pick(i + 1, left - 1, set); set.delete(i); if (r) return true; } return false; };
        if (pick(0, s, new Set())) { found = s; break outer; }
      }
      kappa = found ? { value: found, atLeast: false } : (n - 1 <= maxS ? { value: n - 1, atLeast: false } : { value: maxS + 1, atLeast: true });
    }
    const lat = links.map(l => l.lat), loss = links.map(l => l.loss || 0), jit = links.map(l => l.jit || 0);
    const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
    return { n, m: links.length, components: base, connected, degMin: n ? Math.min(...deg) : 0, degMax: n ? Math.max(...deg) : 0, degAvg: avg(deg), density: n > 1 ? links.length / (n * (n - 1) / 2) : 1, hopDiameter: hopD, latDiameter: latD, latAvg: avg(lat), jitMax: jit.length ? Math.max(...jit) : 0, lossAvg: avg(loss), articulation: articulation.map(id => (sc.nodes.find(x => x.id === id) || {}).name || id), bridges, kappa };
  }

  /* ---------------- отказоустойчивость по семействам протоколов ---------------- */
  const maj = n => Math.floor(n / 2) + 1;
  function tolerance(proto, n) {
    const f = Math.floor((n - 1) / 2), fb = Math.floor((n - 1) / 3);
    const T = {
      raft: { model: 'crash', crash: f, byz: 0, quorum: maj(n), minN: 3, odd: true, text: 'большинство: система живёт, пока работает ' + maj(n) + ' из ' + n + ' узлов' },
      paxos: { model: 'crash', crash: f, byz: 0, quorum: maj(n), minN: 3, odd: true, text: 'большинство акцепторов' },
      streamlog: { model: 'crash', crash: f, byz: 0, quorum: maj(n), minN: 3, odd: true, text: 'реплика-лидер + кворум ISR' },
      quorum: { model: 'crash', crash: f, byz: 0, quorum: maj(n), minN: 3, odd: false, text: 'зависит от R и W: при R+W>N чтения видят последнюю запись' },
      tendermint: { model: 'byzantine', crash: fb, byz: fb, quorum: Math.floor(2 * n / 3) + 1, minN: 4, odd: false, text: 'N ≥ 3f+1; фиксация при голосах строго больше 2/3; допускает f < N/3 византийских валидаторов' },
      pbft: { model: 'byzantine', crash: fb, byz: fb, quorum: 2 * fb + 1, minN: 4, odd: false, text: 'N ≥ 3f+1; кворум 2f+1; допускает f византийских узлов' },
      twopc: { model: 'blocking', crash: 0, byz: 0, quorum: n, minN: 2, odd: false, text: 'отказ координатора блокирует участников (неограниченное ожидание)' },
      mutex: { model: 'blocking', crash: 0, byz: 0, quorum: n, minN: 2, odd: false, text: 'безопасность всегда; живость — только пока отвечают все' },
      snapshot: { model: 'blocking', crash: 0, byz: 0, quorum: n, minN: 2, odd: false, text: 'снимок завершается, когда ответили все каналы' },
      gossip: { model: 'epidemic', crash: Math.max(0, n - 1), byz: 0, quorum: 1, minN: 2, odd: false, text: 'вероятностная доставка: переживает отказ почти любого числа узлов, пока сеть связна' },
      crdt: { model: 'epidemic', crash: Math.max(0, n - 1), byz: 0, quorum: 1, minN: 2, odd: false, text: 'AP-система: реплики работают независимо и сходятся' },
      bully: { model: 'crash', crash: Math.max(0, n - 1), byz: 0, quorum: 1, minN: 2, odd: false, text: 'лидер — живой узел с наибольшим приоритетом; при разделении лидеров несколько' },
      ring: { model: 'crash', crash: Math.max(0, n - 1), byz: 0, quorum: 1, minN: 2, odd: false, text: 'как Bully: выбирает по кольцу; при разделении лидеров несколько' },
      avalanche: { model: 'probabilistic', crash: Math.floor(n / 4), byz: Math.floor(n / 5), quorum: 0, minN: 5, odd: false, text: 'вероятностно: допустимая доля врагов определяется порогами (k, α, β)' },
      kademlia: { model: 'crash', crash: Math.max(0, n - 1), byz: 0, quorum: 1, minN: 3, odd: false, text: 'маршрутизация переживает потерю большинства узлов (корзины хранят запасные контакты); значение хранится на k ближайших узлах и доступно, пока жива хотя бы одна реплика' },
      htlc: { model: 'crash', crash: Math.max(0, n - 1), byz: 0, quorum: 1, minN: 2, odd: false, text: 'каналы независимы, платёж атомарен благодаря хеш-замкам; посредник должен быть доступен хотя бы раз за запас delta, иначе теряет сумму' },
      pow: { model: 'probabilistic', crash: Math.max(0, n - 1), byz: 0, quorum: 0, minN: 3, odd: false, text: 'безопасность, пока честные майнеры имеют >50% вычислительной мощности' },
      pos: { model: 'probabilistic', crash: Math.floor(n / 3), byz: Math.floor(n / 3), quorum: 0, minN: 4, odd: false, text: 'финальность, пока честные валидаторы держат >2/3 доли' },
    };
    return T[proto] || { model: 'n/a', crash: 0, byz: 0, quorum: 0, minN: 1, odd: false, text: 'нет модели отказов (учебный/измерительный протокол)' };
  }

  /* таймауты: [параметр, во сколько раз должен превышать RTT, название] */
  const TIMEOUTS = { raft: [['electionMin', 3, 'Election timeout']], pbft: [['viewTimeout', 4, 'View-change timeout']], twopc: [['timeout', 3, 'Таймаут участника']], election: [['watch', 3, 'Таймаут наблюдения за лидером']], failure: [['timeoutMs', 3, 'Таймаут детектора отказов']], kademlia: [['timeout', 3, 'Таймаут ответа DHT']], tendermint: [['timeoutPropose', 4, 'Таймаут предложения']] };

  /* ---------------- сценарные проверки ---------------- */
  const tick = () => new Promise(r => setTimeout(r, 0));
  const logKey = s => ND.sha256(s.log.map(e => e.t + '|' + e.k + '|' + (e.text || '')).join('\n') + JSON.stringify(s.stats));
  function problems(sim) { return [].concat(sim.violations.map(v => v.text), sim.errors.map(e => 'ошибка: ' + e.message), sim.halted ? ['остановка: ' + sim.halted] : []); }
  function fresh(sc, setup) { const sim = new ND.Sim(ND.cleanScheme(ND.clone(sc))); sim.start(); if (setup) setup(sim); return sim; }
  function defaultActs(sim) { const a = (sim.def.actions || [])[0]; if (a) { const args = {}; for (const x of a.args || []) args[x.id] = x.type === 'node' ? sim.nodes[0].id : (x.def != null ? x.def : 'v1'); sim.act('client', { id: a.id, args }); } }

  async function run(scheme, o) {
    o = Object.assign({ seconds: 40, chaosRuns: 12, budgetMs: 20000, onStep: null }, o);
    const prevStrict = ND.Sim.strict; ND.Sim.strict = false;
    try {
      const sc = ND.cleanScheme(ND.clone(scheme)), def = ND.reg.protocols[sc.proto], checks = [], T = Date.now(), H = o.seconds * 1000, n = sc.nodes.length;
      const add = (id, title, status, detail, extra) => { checks.push(Object.assign({ id, title, status, detail }, extra || {})); };
      const step = async name => { if (o.onStep) o.onStep(name, checks.length); await tick(); };
      const topo = topology(sc), ft = tolerance(sc.proto, n), ids = sc.nodes.map(x => x.id);

      await step('структура сети');
      add('connected', 'Сеть связна', topo.connected ? 'pass' : 'fail', topo.connected ? 'все ' + n + ' узлов достижимы друг из друга' : 'компонент связности: ' + topo.components + ' — часть узлов не может общаться с остальными');
      add('spof', 'Нет единых точек отказа', !topo.connected ? 'info' : (topo.articulation.length || topo.bridges.length) ? 'warn' : 'pass',
        !topo.connected ? 'сначала восстановите связность' : (topo.articulation.length || topo.bridges.length) ? (topo.articulation.length ? 'потеря узла (' + topo.articulation.join(', ') + ') разорвёт сеть. ' : '') + (topo.bridges.length ? 'единственные каналы между частями сети: ' + topo.bridges.map(b => b.join('–')).join(', ') : '') : 'ни один узел и ни один канал в одиночку не разрывает сеть');
      const needK = ft.crash + 1;
      add('kappa', 'Связность выдерживает заявленные отказы', !topo.connected || ft.model === 'n/a' ? 'info' : topo.kappa.value >= needK || topo.kappa.atLeast ? 'pass' : 'warn',
        'вершинная связность κ ' + (topo.kappa.atLeast ? '≥ ' : '= ') + topo.kappa.value + '; протоколу при N=' + n + ' достаточно допускать ' + ft.crash + ' отказ(ов) — для этого сеть должна оставаться связной, а это требует κ ≥ ' + needK + (topo.kappa.value >= needK || topo.kappa.atLeast ? '' : '. Добавьте каналы между узлами'));
      add('size', 'Число узлов подходит протоколу', ft.model === 'n/a' ? 'info' : n < ft.minN ? 'fail' : (ft.odd && n % 2 === 0) ? 'warn' : 'pass',
        'N = ' + n + '; ' + ft.text + (ft.model === 'n/a' ? '' : '. Допустимо отказов: ' + ft.crash + (ft.byz ? ', византийских: ' + ft.byz : '')) + (n < ft.minN ? '. Минимум для протокола: ' + ft.minN : (ft.odd && n % 2 === 0) ? '. Чётное N не добавляет отказоустойчивости по сравнению с N−1 — лучше нечётное' : ''));
      const rtt = 2 * (topo.latDiameter + topo.jitMax), tmo = TIMEOUTS[sc.proto];
      if (tmo && topo.connected) for (const [pid, k, label] of tmo) {
        const v = sc.params[pid]; if (v == null) continue;
        add('timeout-' + pid, label + ' согласован с задержками сети', v < rtt ? 'fail' : v < k * rtt ? 'warn' : 'pass', label + ' = ' + v + ' мс; кругового пути (RTT) по сети ≈ ' + Math.round(rtt) + ' мс. ' + (v < rtt ? 'Таймаут меньше RTT: ложные срабатывания гарантированы' : v < k * rtt ? 'Рекомендуется не меньше ' + k + '×RTT ≈ ' + Math.round(k * rtt) + ' мс, иначе под нагрузкой возможны лишние выборы' : 'запас достаточный (рекомендуется ≥ ' + k + '×RTT)'));
      }
      if (topo.lossAvg > 0.2) add('loss', 'Потери пакетов', 'warn', 'средняя потеря на канале ' + Math.round(topo.lossAvg * 100) + '% — протоколы без повторов будут работать плохо');

      await step('работа без отказов');
      const base1 = fresh(sc, defaultActs); base1.runUntil(H, 400000);
      const p0 = problems(base1), sent = base1.stats.sent;
      const stats = { sent, delivered: base1.stats.delivered, dropped: base1.stats.dropped, events: base1.evCount, perNodeSec: +(sent / Math.max(1, n) / (H / 1000)).toFixed(2) };
      let protoMetrics = []; try { protoMetrics = def && def.metrics ? def.metrics(base1).map(m => ({ label: m.label, value: String(m.value) })) : []; } catch (e) { }
      add('baseline', 'Работа без отказов (' + o.seconds + ' с)', p0.length ? 'fail' : sent === 0 ? 'warn' : 'pass', p0.length ? 'нарушено: ' + p0.join('; ') : sent === 0 ? 'за время прогона не отправлено ни одного сообщения' : 'инварианты выполняются; сообщений отправлено ' + sent + ', доставлено ' + base1.stats.delivered + ', потеряно ' + base1.stats.dropped);

      await step('изоляция узла');
      const iso = [], isoBad = [];
      for (const id of ids.slice(0, 8)) { const s = fresh(sc, defaultActs); s.runUntil(5000, 200000); s.act('partition', { groups: [[id], ids.filter(x => x !== id)] }); s.runUntil(s.now + 10000, 200000); s.act('healall', {}); s.runUntil(s.now + 15000, 200000); iso.push(id); const p = problems(s); if (p.length) isoBad.push(id + ': ' + p[0]); }
      add('isolation', 'Изоляция одного узла и возвращение', isoBad.length ? 'fail' : 'pass', isoBad.length ? 'нарушено при изоляции — ' + isoBad.join('; ') : 'проверено узлов: ' + iso.length + ' (отрезать на 10 с, затем вернуть)');

      await step('разделение сети');
      const splits = [[Math.floor(n / 2)], n >= 4 ? [n % 2 ? Math.ceil(n / 2) : n / 2 - 1] : []].filter(a => a.length && a[0] >= 1 && a[0] < n), splitBad = [];
      for (const [k] of splits) { const s = fresh(sc, defaultActs); s.runUntil(5000, 200000); s.act('partition', { groups: [ids.slice(0, k), ids.slice(k)] }); s.runUntil(s.now + 15000, 200000); const mid = problems(s); s.act('healall', {}); s.runUntil(s.now + 20000, 200000); const p = problems(s); if (p.length) splitBad.push(k + '|' + (n - k) + ': ' + p[0]); void mid; }
      add('split', 'Разделение сети пополам и слияние', splitBad.length ? 'fail' : 'pass', splitBad.length ? 'нарушено — ' + splitBad.join('; ') : 'варианты ' + splits.map(s => s[0] + '|' + (n - s[0])).join(', ') + ': инварианты выполняются и после слияния');

      await step('падения и перезапуски');
      const crashBad = [];
      for (const id of ids.slice(0, 6)) { const s = fresh(sc, defaultActs); s.runUntil(5000, 200000); s.act('crash', { node: id }); s.runUntil(s.now + 10000, 200000); s.act('recover', { node: id }); s.runUntil(s.now + 15000, 200000); const p = problems(s); if (p.length) crashBad.push(id + ': ' + p[0]); }
      add('crash', 'Падение и перезапуск каждого узла', crashBad.length ? 'fail' : 'pass', crashBad.length ? 'нарушено — ' + crashBad.join('; ') : 'проверено узлов: ' + Math.min(6, n));
      if (ft.crash >= 2 && n >= 5) {
        const s = fresh(sc, defaultActs); s.runUntil(5000, 200000); for (const id of ids.slice(0, ft.crash)) s.act('crash', { node: id }); s.runUntil(s.now + 20000, 300000); const p = problems(s);
        add('max-crash', 'Одновременный отказ ' + ft.crash + ' узлов (предел)', p.length ? 'fail' : 'pass', p.length ? 'нарушено: ' + p.join('; ') : 'протокол остаётся безопасным при отказе максимума допустимых узлов');
      }

      await step('хаос-тест');
      const ch = ND.chaos.run(sc, { runs: o.chaosRuns, seconds: 40, budgetMs: Math.max(3000, o.budgetMs - (Date.now() - T)) });
      add('chaos', 'Хаос-тест: случайные отказы (' + ch.done + ' прогонов)', ch.failed.length ? 'fail' : ch.done < o.chaosRuns ? 'warn' : 'pass', ch.failed.length ? 'нарушения в ' + ch.failed.length + ' из ' + ch.done + ' прогонов; seed: ' + ch.failed.slice(0, 5).map(f => f.seed).join(', ') + '. Первое: ' + [].concat(ch.failed[0].violations, ch.failed[0].errors)[0] : ch.done < o.chaosRuns ? 'выполнено ' + ch.done + ' из ' + o.chaosRuns + ' (лимит времени) — нарушений нет' : 'нарушений инвариантов и ошибок не найдено', { seeds: ch.failed.map(f => f.seed) });

      await step('детерминизм');
      const a = fresh(sc, s => { defaultActs(s); }); a.runUntil(8000, 200000); a.act('crash', { node: ids[0] }); a.runUntil(20000, 200000);
      const b = fresh(sc, s => { defaultActs(s); }); b.runUntil(8000, 200000); b.act('crash', { node: ids[0] }); b.runUntil(20000, 200000);
      const re = ND.Sim.replay(ND.cleanScheme(ND.clone(sc)), a.hist, a.evCount);
      const same = logKey(a) === logKey(b), replayOk = logKey(a) === logKey(re);
      add('determinism', 'Воспроизводимость (seed + действия)', same && replayOk ? 'pass' : 'fail', same && replayOk ? 'два прогона и replay дают побитово одинаковый журнал: любой найденный сбой можно повторить по seed' : 'прогоны расходятся — результаты нельзя воспроизвести');

      const summary = { pass: 0, warn: 0, fail: 0, info: 0 }; checks.forEach(c => { summary[c.status]++; });
      return { app: 'nodonia', version: ND.version, time: new Date().toISOString(), title: sc.title, proto: sc.proto, protoTitle: def ? def.title : sc.proto, n, seed: sc.seed, params: sc.params, topology: topo, tolerance: ft, stats, protoMetrics, checks, summary, verdict: summary.fail ? 'fail' : summary.warn ? 'warn' : 'pass', ms: Date.now() - T };
    } finally { ND.Sim.strict = prevStrict; }
  }

  /* ---------------- отчёт ---------------- */
  const ICON = { pass: '✅', warn: '⚠️', fail: '❌', info: 'ℹ️' };
  function toMarkdown(r) {
    const t = r.topology, L = [];
    L.push('# Отчёт проверки сети: ' + r.title, '', '*Нодония ' + r.version + ', ' + r.time + '*', '');
    L.push('**Протокол:** ' + r.protoTitle + '  ', '**Узлов:** ' + r.n + '  ', '**Seed:** ' + r.seed + '  ', '**Вердикт:** ' + ({ pass: '✅ проверки пройдены', warn: '⚠️ есть замечания', fail: '❌ найдены нарушения' })[r.verdict] + ' (успешно ' + r.summary.pass + ', замечаний ' + r.summary.warn + ', ошибок ' + r.summary.fail + ')', '');
    L.push('## Результаты', '', '| | Проверка | Подробности |', '|---|---|---|');
    for (const c of r.checks) L.push('| ' + ICON[c.status] + ' | ' + c.title + ' | ' + String(c.detail).replace(/\|/g, '\\|') + ' |');
    L.push('', '## Топология', '', '- узлов: ' + t.n + ', каналов: ' + t.m + ', плотность: ' + Math.round(t.density * 100) + '%', '- степень узла: от ' + t.degMin + ' до ' + t.degMax + ' (среднее ' + t.degAvg.toFixed(1) + ')', '- диаметр: ' + t.hopDiameter + ' прыжков, ' + Math.round(t.latDiameter) + ' мс', '- вершинная связность κ ' + (t.kappa.atLeast ? '≥ ' : '= ') + t.kappa.value, '- средняя потеря на канале: ' + (t.lossAvg * 100).toFixed(1) + '%');
    L.push('', '## Модель отказов', '', '- модель: ' + r.tolerance.model, '- допустимо падений: ' + r.tolerance.crash + (r.tolerance.byz ? ', византийских: ' + r.tolerance.byz : ''), '- кворум: ' + r.tolerance.quorum, '- ' + r.tolerance.text);
    const seeds = r.checks.filter(c => c.seeds && c.seeds.length); if (seeds.length) L.push('', '## Воспроизведение', '', 'Нарушения найдены при seed: ' + seeds[0].seeds.join(', ') + '. Откройте схему, задайте seed командой `seed N` и повторите: `chaos`.');
    L.push('', '> Проверка выполнена на учебной модели симулятора: она находит ошибки проектирования (кворумы, таймауты, топологию, нарушения инвариантов), но не заменяет тестирование реализации под реальной нагрузкой.');
    return L.join('\n') + '\n';
  }

  /* регрессионный тест для проекта Нодонии: фиксирует проверенные свойства схемы */
  function testSource(scheme, r) {
    const sc = ND.cleanScheme(ND.clone(scheme));
    return '/* Сгенерировано Нодонией ' + ND.version + ' для сети «' + String(sc.title).replace(/\*\//g, '') + '». Положите файл в tests/ проекта и запустите: npm test */\n\'use strict\';\nconst test = require(\'node:test\'), assert = require(\'node:assert\');\nconst ND = require(\'./load\')();\nconst SCHEME = ' + JSON.stringify(sc, null, 1) + ';\nconst fresh = () => { const s = new ND.Sim(ND.cleanScheme(JSON.parse(JSON.stringify(SCHEME)))); s.start(); return s; };\nconst bad = s => [].concat(s.violations.map(v => v.text), s.errors.map(e => e.message));\n\ntest(\'без отказов: инварианты выполняются\', () => { const s = fresh(); s.runUntil(40000, 400000); assert.deepStrictEqual(bad(s), []); });\n' +
      'test(\'разделение сети и слияние\', () => { const s = fresh(), ids = SCHEME.nodes.map(n => n.id), k = Math.floor(ids.length / 2); s.runUntil(5000); s.act(\'partition\', { groups: [ids.slice(0, k), ids.slice(k)] }); s.runUntil(s.now + 15000); s.act(\'healall\', {}); s.runUntil(s.now + 20000); assert.deepStrictEqual(bad(s), []); });\ntest(\'хаос-тест: 30 прогонов\', { timeout: 120000 }, () => { const r = ND.chaos.run(ND.cleanScheme(SCHEME), { runs: 30, seconds: 40, budgetMs: 100000 }); assert.strictEqual(r.failed.length, 0, JSON.stringify(r.failed[0])); });\ntest(\'детерминизм: тот же seed — тот же журнал\', () => { const run = () => { const s = fresh(); s.runUntil(15000); return ND.sha256(s.log.map(e => e.t + e.k + (e.text || \'\')).join()); }; assert.strictEqual(run(), run()); });\n';
  }

  /* спецификация для реализации: сообщения и состояние берутся из реального прогона эталонной реализации */
  function spec(scheme) {
    const prev = ND.Sim.strict; ND.Sim.strict = false;
    try {
      const sc = ND.cleanScheme(ND.clone(scheme)), def = ND.reg.protocols[sc.proto], sim = fresh(sc, defaultActs), ids = sc.nodes.map(x => x.id);
      sim.runUntil(15000, 200000); if (ids.length > 2) { sim.act('crash', { node: ids[ids.length - 1] }); sim.runUntil(sim.now + 8000, 200000); sim.act('recover', { node: ids[ids.length - 1] }); sim.runUntil(sim.now + 8000, 200000); }
      const msgs = {};
      for (const e of sim.log) if (e.k === 'send' && !msgs[e.type]) msgs[e.type] = { type: e.type, fields: e.body && typeof e.body === 'object' ? Object.keys(e.body).map(k => k + ': ' + (Array.isArray(e.body[k]) ? 'массив' : typeof e.body[k])) : [], example: e.text };
      const count = sim.stats.byType || {}, state = {};
      for (const k of Object.keys(sim.nodes[0].st || {})) { const v = sim.nodes[0].st[k]; state[k] = Array.isArray(v) ? 'массив' : v === null ? 'null/значение' : typeof v === 'object' ? 'словарь' : typeof v; }
      return { messages: Object.values(msgs).map(m => Object.assign(m, { count: count[m.type] || 0 })).sort((a, b) => b.count - a.count), state, timers: [...new Set(sim.log.filter(e => e.k === 'timer').map(e => e.name || e.timer).filter(Boolean))], title: def ? def.title : sc.proto };
    } finally { ND.Sim.strict = prev; }
  }

  /* ---------------- сравнение двух отчётов ---------------- */
  const VERD = { pass: 'пройдена', warn: 'есть замечания', fail: 'нарушения' }, ORD = { pass: 0, info: 0, warn: 1, fail: 2 }, STAT = { pass: 'успешно', warn: 'замечание', fail: 'ошибка', info: 'справка' };
  function compare(A, B) {
    const rows = [], low = (a, b) => a < b ? 'a' : a > b ? 'b' : null, high = (a, b) => a > b ? 'a' : a < b ? 'b' : null;
    const row = (group, label, a, b, better) => rows.push({ group, label, a: String(a), b: String(b), better: better || null });
    row('Итог', 'Вердикт проверки', VERD[A.verdict], VERD[B.verdict], low(ORD[A.verdict], ORD[B.verdict]));
    row('Итог', 'Ошибок', A.summary.fail, B.summary.fail, low(A.summary.fail, B.summary.fail)); row('Итог', 'Замечаний', A.summary.warn, B.summary.warn, low(A.summary.warn, B.summary.warn));
    const ta = A.topology, tb = B.topology;
    row('Структура', 'Узлов', A.n, B.n); row('Структура', 'Каналов', ta.m, tb.m); row('Структура', 'Диаметр, мс', Math.round(ta.latDiameter), Math.round(tb.latDiameter), low(ta.latDiameter, tb.latDiameter));
    row('Структура', 'Диаметр, прыжков', ta.hopDiameter, tb.hopDiameter, low(ta.hopDiameter, tb.hopDiameter));
    row('Структура', 'Связность κ', (ta.kappa.atLeast ? '≥ ' : '') + ta.kappa.value, (tb.kappa.atLeast ? '≥ ' : '') + tb.kappa.value, high(ta.kappa.value, tb.kappa.value));
    row('Структура', 'Единых точек отказа (узлов)', ta.articulation.length, tb.articulation.length, low(ta.articulation.length, tb.articulation.length));
    row('Отказоустойчивость', 'Допустимо падений', A.tolerance.crash, B.tolerance.crash, high(A.tolerance.crash, B.tolerance.crash));
    row('Отказоустойчивость', 'Допустимо византийских', A.tolerance.byz, B.tolerance.byz, high(A.tolerance.byz, B.tolerance.byz));
    if (A.stats && B.stats) {
      row('Нагрузка (без отказов)', 'Сообщений на узел в секунду', A.stats.perNodeSec, B.stats.perNodeSec, low(A.stats.perNodeSec, B.stats.perNodeSec));
      const da = A.stats.sent ? A.stats.dropped / A.stats.sent : 0, db = B.stats.sent ? B.stats.dropped / B.stats.sent : 0;
      row('Нагрузка (без отказов)', 'Потеряно сообщений, %', (da * 100).toFixed(1), (db * 100).toFixed(1), low(da, db));
    }
    const ids = []; for (const c of A.checks.concat(B.checks)) if (!ids.includes(c.id)) ids.push(c.id);
    for (const id of ids) { const ca = A.checks.find(c => c.id === id), cb = B.checks.find(c => c.id === id); row('Проверки', (ca || cb).title, ca ? STAT[ca.status] : '—', cb ? STAT[cb.status] : '—', ca && cb ? low(ORD[ca.status], ORD[cb.status]) : null); }
    const ma = A.protoMetrics || [], mb = B.protoMetrics || []; if (A.proto === B.proto) for (const m of ma) { const o = mb.find(x => x.label === m.label); if (o) row('Метрики протокола', m.label, m.value, o.value); }
    const aw = rows.filter(r => r.better === 'a').length, bw = rows.filter(r => r.better === 'b').length;
    return { rows, aWins: aw, bWins: bw, summary: aw === bw ? 'Варианты равноценны по сравниваемым показателям' : (aw > bw ? 'Вариант A лучше' : 'Вариант B лучше') + ' (' + Math.max(aw, bw) + ' против ' + Math.min(aw, bw) + ' показателей)' };
  }
  function compareMarkdown(A, B, c, nameA, nameB) {
    const L = ['# Сравнение сетей', '', '**A:** ' + nameA + '  ', '**B:** ' + nameB + '  ', '', '**' + c.summary + '**', '', '| Показатель | A | B | |', '|---|---|---|---|']; let g = '';
    for (const r of c.rows) { if (r.group !== g) { g = r.group; L.push('| **' + g + '** | | | |'); } L.push('| ' + r.label + ' | ' + r.a + ' | ' + r.b + ' | ' + (r.better === 'a' ? '← лучше A' : r.better === 'b' ? 'лучше B →' : '') + ' |'); }
    return L.join('\n') + '\n';
  }
  ND.verify = { topology, tolerance, run, toMarkdown, testSource, spec, compare, compareMarkdown, TIMEOUTS };
})(typeof window !== 'undefined' ? window : globalThis);
