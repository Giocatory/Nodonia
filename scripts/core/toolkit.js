/* Нодония — инженерный набор без DOM:
   ND.calc     — формулы (кворумы, доступность, двойная трата, орфаны, коллизии, PoW, Меркл, пропускная способность, gossip, Bloom, консистентное хеширование);
   ND.advisor  — подбор протокола по требованиям;
   ND.zip      — упаковщик ZIP (без сжатия, без зависимостей);
   ND.exporter — пакет «Реализация»: схема, отчёт, регрессионный тест, руководство и справочник сообщений. */
(function (G) {
  'use strict';
  const ND = G.ND;

  /* ============================ формулы ============================ */
  const lnC = (n, k) => { let s = 0; for (let i = 1; i <= k; i++) s += Math.log(n - k + i) - Math.log(i); return s; };   // ln C(n,k)
  const calc = {
    /** отказоустойчивость кластера из n узлов */
    quorum(n) { n = Math.max(1, Math.floor(n)); return { n, majority: Math.floor(n / 2) + 1, crashF: Math.floor((n - 1) / 2), byzF: Math.floor((n - 1) / 3), byzQuorum: 2 * Math.floor((n - 1) / 3) + 1 }; },
    /** минимальное число узлов для f отказов: crash → 2f+1, byz → 3f+1 */
    minNodes(f, model) { f = Math.max(0, Math.floor(f)); return model === 'byz' ? 3 * f + 1 : 2 * f + 1; },
    /** доступность в «девятках»: допустимый простой в секундах за год */
    downtime(a) { return Math.max(0, 1 - a) * 365.25 * 86400; },
    nines(a) { return a >= 1 ? Infinity : -Math.log10(1 - a); },
    /** k независимых реплик, достаточно любой одной */
    parallel(a, k) { return 1 - Math.pow(1 - a, k); },
    /** вся цепочка из последовательных компонентов */
    series(list) { return list.reduce((x, y) => x * y, 1); },
    /** система работает, пока живы не меньше q из n узлов (каждый доступен с вероятностью a) */
    atLeast(a, n, q) { if (a <= 0) return q <= 0 ? 1 : 0; if (a >= 1) return 1; let s = 0; for (let k = q; k <= n; k++) s += Math.exp(lnC(n, k) + k * Math.log(a) + (n - k) * Math.log(1 - a)); return Math.min(1, s); },
    /** Накамото (2008, §11): вероятность, что атакующий с долей q догонит цепочку после z подтверждений */
    doubleSpend(q, z) {
      const p = 1 - q; if (q >= p) return 1; if (q <= 0) return 0;
      const lambda = z * (q / p); let sum = 1, pois = Math.exp(-lambda);
      for (let k = 0; k <= z; k++) { if (k > 0) pois *= lambda / k; sum -= pois * (1 - Math.pow(q / p, z - k)); }
      return Math.max(0, Math.min(1, sum));
    },
    /** сколько подтверждений нужно, чтобы вероятность успеха атаки стала меньше eps */
    confirmationsFor(q, eps) { if (q >= 0.5) return Infinity; for (let z = 0; z < 2000; z++) if (calc.doubleSpend(q, z) < eps) return z; return Infinity; },
    /** доля орфанов: блок устаревает, если за время распространения d кто-то нашёл другой (интервал T) */
    orphanRate(T, d) { return T > 0 ? -Math.expm1(-Math.max(0, d) / T) : 1; },
    /** парадокс дней рождения: вероятность коллизии среди n значений при b-битном хеше (приближение) */
    birthday(n, bits) { return -Math.expm1(-n * (n - 1) / 2 / Math.pow(2, bits)); },
    /** сколько значений нужно для вероятности коллизии p */
    birthdayN(p, bits) { return Math.sqrt(-2 * Math.pow(2, bits) * Math.log1p(-p)); },
    /** PoW: ожидаемое время (с) для d ведущих нулевых бит при хешрейте H (хешей/с) */
    powTime(H, bits) { return Math.pow(2, bits) / H; },
    merkle(n) { n = Math.max(1, Math.floor(n)); const h = n === 1 ? 0 : Math.ceil(Math.log2(n)); return { height: h, proofHashes: h, proofBytes: 32 * h, fullBytes: 32 * n }; },
    /** TPS блокчейна: блок blockBytes, транзакция txBytes, интервал блоков interval (с) */
    tps(blockBytes, txBytes, interval) { return Math.floor(blockBytes / txBytes) / interval; },
    storagePerYear(tps, txBytes) { return tps * txBytes * 365.25 * 86400; },
    /** закон Литтла: L = λ·W */
    little(lambda, W) { return lambda * W; },
    /** раунды gossip до заражения всех (Питтел: log2 N + ln N) и сообщений всего при fanout f */
    gossipRounds(n) { return n <= 1 ? 0 : Math.log2(n) + Math.log(n); },
    /** Bloom: ложноположительная вероятность и оптимальные параметры */
    bloomFp(n, m, k) { return Math.pow(1 - Math.exp(-k * n / m), k); },
    bloomFor(n, p) { const m = Math.ceil(-n * Math.log(p) / (Math.LN2 * Math.LN2)); return { m, k: Math.max(1, Math.round(m / n * Math.LN2)), bitsPerItem: m / n, bytes: Math.ceil(m / 8) }; },
    /** консистентное хеширование: доля ключей, переезжающих при добавлении узла, и разброс нагрузки с v виртуальными узлами */
    consistentHash(keys, nodes, vnodes) { return { moved: keys / (nodes + 1), movedShare: 1 / (nodes + 1), loadStdShare: 1 / Math.sqrt(Math.max(1, vnodes)) }; },
    /** формат величин */
    fmtDur(s) { if (!isFinite(s)) return '∞'; if (s < 1) return (s * 1000).toFixed(1) + ' мс'; if (s < 120) return s.toFixed(1) + ' с'; if (s < 7200) return (s / 60).toFixed(1) + ' мин'; if (s < 172800) return (s / 3600).toFixed(1) + ' ч'; if (s < 63115200) return (s / 86400).toFixed(1) + ' сут'; return (s / 31557600).toExponential(2).replace('e+', '·10^') + ' лет'; },
    fmtBytes(b) { const u = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ', 'ПБ']; let i = 0; while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; } return b.toFixed(b < 10 && i ? 2 : 1) + ' ' + u[i]; },
    fmtP(p) { return p === 0 ? '0' : p < 1e-6 ? p.toExponential(2) : p < 0.01 ? (p * 100).toFixed(4) + '%' : (p * 100).toFixed(2) + '%'; },
  };

  /* ============================ подбор протокола ============================ */
  const BASE = {   // цель → [протокол, вес, почему]
    log: [['tendermint', 3, 'журнал блоков для известного набора валидаторов, устойчивый к злонамеренным узлам'], ['raft', 5, 'понятный консенсус для реплицированного журнала с лидером'], ['paxos', 3, 'классика; Multi-Paxos даёт тот же результат, но сложнее в реализации'], ['pbft', 3, 'журнал, устойчивый к злонамеренным узлам'], ['streamlog', 3, 'журнал-брокер (Kafka-подобный) с репликами ISR']],
    agree: [['paxos', 5, 'эталонный алгоритм согласования одного значения'], ['raft', 4, 'то же с лидером и более простой моделью'], ['pbft', 3, 'согласование при византийских узлах'], ['avalanche', 3, 'вероятностное согласование опросом выборок']],
    pay: [['htlc', 5, 'мгновенные платежи вне цепочки через посредников на хеш-замках (Lightning)'], ['twopc', 2, 'атомарность между сервисами, но с доверенным координатором']],
    lock: [['mutex', 4, 'распределённая взаимная блокировка без координатора (малые N)'], ['raft', 4, 'блокировка/аренда поверх консенсуса — как в etcd и ZooKeeper']],
    spread: [['gossip', 5, 'эпидемическая рассылка: масштабируется и переживает отказы'], ['crdt', 3, 'если вместе с данными нужна сходимость без конфликтов']],
    state: [['crdt', 5, 'реплики пишут независимо и сходятся автоматически'], ['quorum', 4, 'настраиваемая согласованность N/R/W (как Dynamo/Cassandra)'], ['gossip', 3, 'доставка обновлений между репликами']],
    txn: [['twopc', 5, 'атомарная фиксация между несколькими участниками'], ['raft', 2, 'консенсус внутри каждого участника, чтобы не терять координатора']],
    leader: [['raft', 5, 'лидер с гарантиями безопасности (терм и кворум)'], ['bully', 3, 'простой выбор по приоритету (без защиты от разделения)'], ['ring', 2, 'выбор по кольцу']],
    ledger: [['pow', 4, 'открытая сеть без доверия, безопасность — в вычислительной мощности'], ['pos', 4, 'открытая сеть, безопасность — в залоге'], ['pbft', 4, 'закрытый консорциум известных участников'], ['tendermint', 4, 'сеть валидаторов с детерминированной финальностью каждого блока'], ['avalanche', 3, 'открытая сеть с быстрой вероятностной финальностью']],
    snapshot: [['snapshot', 5, 'согласованный срез состояния без остановки системы']],
    lookup: [['kademlia', 5, 'поиск за O(log N) шагов в сети, где никто не знает всех узлов'], ['gossip', 2, 'если важна рассылка новостей, а не поиск по ключу']],
  };
  const TAG = { raft: { closed: 1, strong: 1, crash: 1, small: 1, medium: 1 }, paxos: { closed: 1, strong: 1, crash: 1, small: 1, medium: 1 }, pbft: { closed: 1, strong: 1, byz: 1, small: 1 }, streamlog: { closed: 1, strong: 1, crash: 1, medium: 1 }, mutex: { closed: 1, strong: 1, small: 1 }, gossip: { eventual: 1, crash: 1, medium: 1, large: 1, open: 1 }, crdt: { eventual: 1, crash: 1, medium: 1, large: 1, open: 1 }, quorum: { eventual: 1, strong: 1, crash: 1, medium: 1, large: 1, closed: 1 }, twopc: { closed: 1, strong: 1, small: 1 }, bully: { closed: 1, crash: 1, small: 1 }, ring: { closed: 1, crash: 1, small: 1 }, pow: { open: 1, byz: 1, large: 1, medium: 1, eventual: 1 }, pos: { open: 1, byz: 1, large: 1, medium: 1, strong: 1 }, avalanche: { open: 1, byz: 1, large: 1, medium: 1, eventual: 1 }, snapshot: { closed: 1, small: 1, medium: 1, crash: 1 }, tendermint: { closed: 1, byz: 1, strong: 1, small: 1, medium: 1 }, htlc: { open: 1, byz: 1, eventual: 1, medium: 1, large: 1 }, kademlia: { open: 1, crash: 1, eventual: 1, medium: 1, large: 1 } };
  const CAVEAT = { raft: 'не терпит византийских узлов; запись идёт через одного лидера', paxos: 'только отказы-остановки; реализация сложна', pbft: 'сообщений O(N²): практичен до десятков узлов', streamlog: 'гарантии зависят от min.insync.replicas', mutex: 'зависание при отказе любого узла; 2(N−1) сообщений на вход', gossip: 'гарантия вероятностная, задержка растёт как log N', crdt: 'ограничен типами данных, у которых есть слияние; нужна сборка «надгробий»', quorum: 'при R+W ≤ N возможны устаревшие чтения', twopc: 'блокируется при отказе координатора', bully: 'при разделении сети появляются несколько лидеров', ring: 'при разделении сети появляются несколько лидеров', pow: 'энергозатраты, вероятностная финальность, низкая пропускная способность', pos: 'нужна защита от long-range-атак и слэшинг', avalanche: 'гарантии вероятностные; нужна защита от Sybil (стейк/идентичность)', snapshot: 'нужны надёжные FIFO-каналы', tendermint: 'сообщений O(N²); при отказе более трети валидаторов останавливается', htlc: 'нужна ликвидность по маршруту; посредник должен быть доступен в окно delta', kademlia: 'нет строгой согласованности; нужна защита от Sybil- и eclipse-атак' };
  const advisor = {
    GOALS: { log: 'реплицированный журнал / хранилище', agree: 'согласовать одно значение', lock: 'взаимная блокировка / аренда', spread: 'разослать данные всем', state: 'общее состояние (согласованность в итоге)', txn: 'атомарная транзакция между сервисами', leader: 'выбрать лидера', ledger: 'реестр / блокчейн', pay: 'быстрые платежи поверх блокчейна', snapshot: 'снимок глобального состояния', lookup: 'найти данные или узел в большой P2P-сети' },
    /** a: {goal, faults:'crash'|'byz', membership:'closed'|'open', consistency:'strong'|'eventual', scale:'small'|'medium'|'large'} */
    recommend(a) {
      const list = BASE[a.goal] || [], out = [];
      for (const [proto, w, why] of list) {
        const t = TAG[proto] || {}; let s = w, notes = [];
        if (a.faults === 'byz') { if (t.byz) { s += 2; notes.push('выдерживает византийские (злонамеренные) узлы'); } else { s -= 3; notes.push('НЕ рассчитан на злонамеренные узлы'); } }
        if (a.faults === 'crash' && t.crash) s += 1;
        if (a.membership === 'open') { if (t.open) { s += 2; notes.push('подходит для открытого состава участников'); } else { s -= 2; notes.push('требует известного закрытого состава'); } }
        if (a.membership === 'closed' && t.closed) s += 1;
        if (a.consistency === 'strong') { if (t.strong) s += 1; else { s -= 1; notes.push('согласованность не строгая, а «в итоге»'); } }
        if (a.consistency === 'eventual' && t.eventual) s += 1;
        if (a.scale && t[a.scale]) s += 1; else if (a.scale) { s -= 1; notes.push('плохо масштабируется до выбранного размера'); }
        out.push({ proto, score: s, why, notes, caveat: CAVEAT[proto] || '' });
      }
      return out.sort((x, y) => y.score - x.score);
    },
  };

  /* ============================ ZIP (store) ============================ */
  const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
  const crc32 = u8 => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zip(files) {
    const enc = new TextEncoder(), parts = [], central = []; let off = 0;
    const d = new Date(), dosT = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosD = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const f of files) {
      const name = enc.encode(f.name), data = typeof f.text === 'string' ? enc.encode(f.text) : f.data, crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30)); lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true); lh.setUint16(10, dosT, true); lh.setUint16(12, dosD, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46)); ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, dosT, true); ch.setUint16(14, dosD, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
      central.push(new Uint8Array(ch.buffer), name); off += 30 + name.length + data.length;
    }
    const csize = central.reduce((a, b) => a + b.length, 0), end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, csize, true); end.setUint32(16, off, true);
    const all = parts.concat(central, [new Uint8Array(end.buffer)]), out = new Uint8Array(all.reduce((a, b) => a + b.length, 0)); let p = 0; for (const x of all) { out.set(x, p); p += x.length; }
    return out;
  }

  /* ============================ пакет «Реализация» ============================ */
  const CHECK = {
    raft: ['Журнал, currentTerm и votedFor сохранять на диск (fsync) ДО ответа на RPC — иначе возможна двойная голосовалка после перезапуска', 'Смена состава кластера — по одному узлу за раз или через joint consensus; нельзя менять состав «одним махом»', 'Pre-Vote и CheckQuorum: изолированный узел не должен срывать выборы и поднимать терм', 'Линеаризуемые чтения: ReadIndex (проверка лидерства кворумом) или lease с оговорками про дрейф часов', 'Снимки состояния и сжатие журнала; ограничение размера AppendEntries и бэкпрешер', 'Таймаут выборов — рандомизированный, не меньше нескольких RTT; heartbeat ≪ election timeout'],
    paxos: ['promised и accepted значения сохранять в постоянной памяти до ответа', 'Для последовательности решений — Multi-Paxos с устойчивым лидером; уникальные номера предложений (round, node id)', 'Изменение состава — как команда самого консенсуса (reconfiguration)', 'Обработка дублей и повторов: операции идемпотентны'],
    pbft: ['Аутентификация сообщений (подписи или MAC-векторы), защита от повторов (номера и просмотры)', 'Контрольные точки и сборка мусора журнала; view-change с растущим таймаутом', 'N ≥ 3f+1, причём узлы — в независимых доменах отказа, иначе f «византийских» узлов коррелируют', 'Сообщений O(N²) на запрос: оцените пропускную способность сети и батчинг'],
    twopc: ['Координатор пишет решение в устойчивый журнал ДО рассылки; участники — «готов» до ответа', 'Участник в состоянии «готов» блокируется до решения: нужен протокол восстановления и таймауты оператора', 'Рассмотрите Paxos Commit или сагу, если блокировка недопустима', 'Идемпотентные commit/abort'],
    quorum: ['Выберите R, W, N: при R+W>N чтения видят последнюю успешную запись', 'Нужны версионирование (векторные часы/метки) и read repair', 'Anti-entropy (деревья Меркла) для фонового выравнивания реплик', 'Hinted handoff для кратких отказов; sloppy quorum ослабляет гарантии'],
    gossip: ['Выбор соседей — случайная выборка (peer sampling), а не фиксированный список', 'Anti-entropy с дайджестами; ограничьте fanout и размер сообщений', 'Обнаружение отказов — отдельным механизмом (SWIM/phi-accrual)', 'Подпись/аутентификация источников, иначе слух можно подделать'],
    crdt: ['Для op-based CRDT нужна причинная доставка; для state-based — идемпотентное слияние', 'Сборка «надгробий» и метаданных (vector clocks) — иначе состояние растёт бесконечно', 'Определите семантику конфликтов (add-wins/remove-wins) под предметную область'],
    pow: ['Подстройка сложности, ограничение размера блока, правило «самой тяжёлой» цепочки', 'Число подтверждений выбирать по риску (см. калькулятор двойной траты)', 'Защита от eclipse- и Sybil-атак на уровне P2P: разнообразие соединений'],
    pos: ['Слэшинг за двойное подписание, ключи валидаторов в HSM, защита от long-range (weak subjectivity)', 'Случайность выбора лидера — проверяемая (VRF/RANDAO), устойчивая к манипуляциям', 'Правила финальности и разветвления (fork choice) согласуйте с моделью сети'],
    avalanche: ['Параметры (k, α, β) подбирайте анализом вероятности ошибки, не «на глаз»', 'Нужна защита от Sybil: выборка по стейку или допуск по идентичности', 'Опрос случайных узлов предполагает доступность большинства сети: учтите разделения'],
    mutex: ['Блокировка с арендой (lease) и fencing-токены, иначе «зависший» владелец нарушит безопасность после просрочки', 'При отказе узла живость теряется: нужен детектор отказов или членство с исключением', 'Для больших N используйте консенсус-блокировки (etcd/ZooKeeper)'],
    tendermint: ['Ключи валидаторов — в HSM; защита от двойного подписания (слэшинг или сторожевая служба)', 'Таймауты растут с номером раунда; синхронизация отстающих по доказательствам коммита (blocksync)', 'Детерминированное исполнение блоков и хеш состояния в заголовке; смена набора валидаторов — через сами блоки с отложенным применением', 'Валидаторов размещайте в независимых доменах отказа: коррелированные отказы нарушают допущение f < N/3'],
    htlc: ['Запас delta подбирайте по худшему времени недоступности посредника и задержкам подтверждений в цепочке; слишком малый запас — потеря средств', 'Следите за ончейн-состоянием HTLC (watchtower): раскрытый секрет нужно использовать до истечения срока предыдущего звена', 'Учитывайте ликвидность каналов и комиссии маршрутизации; пробуйте несколько маршрутов', 'Храните секреты и состояние каналов устойчиво: потеря последнего состояния канала опасна'],
    kademlia: ['Идентификатор узла получайте из ключа или сертификата, а не по выбору самого узла — иначе Sybil-атака позволит занять нужную область пространства', 'Периодически обновляйте корзины (refresh) и переопубликовывайте значения: узлы приходят и уходят', 'Ограничьте число контактов из одной подсети и храните «старые» контакты предпочтительнее новых (защита от eclipse)', 'Поиск идёт итеративно с параллелизмом α и таймаутами; считайте молчащий узел отказавшим только временно'],
    snapshot: ['Каналы должны быть надёжными и упорядоченными (FIFO): TCP или собственные номера/подтверждения', 'Снимок применим для контрольных точек, обнаружения тупиков и потерянных токенов', 'Храните состояние каналов вместе со снимком — иначе восстановление потеряет сообщения «в пути»'],
    streamlog: ['min.insync.replicas и acks=all для долговечности; идемпотентные производители', 'Чистое избрание лидера против «грязного» (потеря данных против доступности)', 'Ретенция и компактация журнала; управление смещениями потребителей'],
    bully: ['Лидер — узел с наибольшим приоритетом среди живых; при разделении сети возможны два лидера — используйте кворум или fencing', 'Ограничьте частоту выборов (flapping)'],
    ring: ['Как у Bully: нужен защитный механизм против двух лидеров при разделении сети'],
  };
  const GENERAL = ['Шифрование и взаимная аутентификация между узлами (mTLS), ротация ключей', 'Версионирование протокола сообщений и плавные обновления (rolling upgrade)', 'Метрики и трассировка: задержки, длины очередей, роль узла, число перевыборов; алерты по инвариантам', 'Ограничения: размер сообщения, глубина очередей, таймауты запросов, бэкпрешер', 'Тесты на отказы (chaos) и проверка линеаризуемости на реальных трассах (Jepsen-подобный подход); регрессионный тест из этого пакета — только модель', 'Безопасность не должна зависеть от синхронизации часов; часы допустимы лишь для живости и аренд'];
  const exporter = {
    bundle(scheme, report) {
      const sc = ND.cleanScheme(ND.clone(scheme)), def = ND.reg.protocols[sc.proto], r = report || null, sp = ND.verify.spec(sc), ft = ND.verify.tolerance(sc.proto, sc.nodes.length), topo = r ? r.topology : ND.verify.topology(sc);
      const adj = {}; for (const l of sc.links) { (adj[l.a] = adj[l.a] || []).push(l.b); (adj[l.b] = adj[l.b] || []).push(l.a); }
      const rtt = Math.round(2 * (topo.latDiameter + topo.jitMax)), L = [];
      L.push('# Руководство по реализации: ' + sc.title, '', 'Сгенерировано Нодонией ' + ND.version + '. Основа — **учебная эталонная модель** протокола «' + (def ? def.title : sc.proto) + '», проверенная в симуляторе. Это спецификация и список требований, а не готовый продакшн-код.', '');
      L.push('## 1. Что проверено', '', r ? 'Вердикт проверки: **' + ({ pass: 'пройдена', warn: 'есть замечания', fail: 'найдены нарушения' })[r.verdict] + '** (успешно ' + r.summary.pass + ', замечаний ' + r.summary.warn + ', ошибок ' + r.summary.fail + '). Подробности — в `REPORT.md`. Регрессионный тест — `network.test.js`.' : 'Проверка не запускалась: выполните «Проверить сеть», чтобы получить отчёт.', '');
      L.push('## 2. Параметры развёртывания', '', '| Параметр | Значение |', '|---|---|', '| Узлов | ' + sc.nodes.length + ' |', '| Допустимо отказов | ' + ft.crash + (ft.byz ? ' (византийских: ' + ft.byz + ')' : '') + ' |', '| Кворум | ' + ft.quorum + ' |', '| Оценка RTT по сети | ≈ ' + rtt + ' мс (диаметр ' + Math.round(topo.latDiameter) + ' мс + джиттер) |');
      for (const k of Object.keys(sc.params)) L.push('| ' + k + ' | ' + sc.params[k] + ' |');
      L.push('', '> Таймауты в реальной сети подбирайте по измеренному RTT, а не по учебным значениям симулятора.', '');
      L.push('## 3. Узлы и связи', '', '| Узел | Имя | Соседи | Настройки |', '|---|---|---|---|');
      for (const n of sc.nodes) L.push('| ' + n.id + ' | ' + n.name + ' | ' + (adj[n.id] || []).join(', ') + ' | ' + (Object.keys(n.cfg).length ? '`' + JSON.stringify(n.cfg) + '`' : '—') + ' |');
      L.push('', '## 4. Сообщения протокола (по трассе эталонной реализации)', '', '| Тип | Поля | Отправлено за прогон | Пример |', '|---|---|---|---|');
      for (const m of sp.messages) L.push('| `' + m.type + '` | ' + (m.fields.join(', ') || '—') + ' | ' + m.count + ' | ' + String(m.example || '').replace(/\|/g, '\\|') + ' |');
      L.push('', '## 5. Состояние узла', '', Object.keys(sp.state).length ? Object.keys(sp.state).map(k => '- `' + k + '` — ' + sp.state[k]).join('\n') : '—', '');
      L.push('## 6. Что обязательно учесть в продакшне', '', '**Для протокола:**', '', (CHECK[sc.proto] || ['—']).map(x => '- ' + x).join('\n'), '', '**Для любой распределённой системы:**', '', GENERAL.map(x => '- ' + x).join('\n'), '');
      L.push('## 7. Эталонные обработчики', '', 'Файл `reference-handlers.js` содержит код обработчиков эталонной модели. Контракт среды (`ctx`): `send(to,type,body)`, `bcast`, `timer(name,ms)`, `cancel(name)`, `now`, `rng`, `log`, `peers`, `neighbors`, `st` (состояние узла), `cfg`, `params`. Для реальной сети реализуйте эти функции поверх своего транспорта (TCP/QUIC), таймеров и устойчивого хранилища.', '');
      const fnSrc = f => { const s = f.toString(); return /^(async\s+)?function\b|^\(|^[A-Za-z_$][\w$]*\s*=>|^async\s*[(\w]/.test(s) && !/^[A-Za-z_$][\w$]*\s*\([^)]*\)\s*\{/.test(s) ? s : 'function ' + s; };   // методы-сокращения: «name(a) {…}» → «function name(a) {…}»
      const handlers = ['init', 'onStart', 'onRecover', 'onTimer', 'onMessage'].filter(k => def && typeof def[k] === 'function').map(k => '/* ===== ' + k + ' ===== */\nconst ' + k + ' = ' + fnSrc(def[k]) + ';').join('\n\n');
      const files = [
        { name: 'network.scheme.json', text: JSON.stringify(sc, null, 2) + '\n' },
        { name: 'IMPLEMENTATION.md', text: L.join('\n') + '\n' },
        { name: 'network.test.js', text: ND.verify.testSource(sc, r) },
        { name: 'reference-handlers.js', text: '/* Эталонные обработчики протокола «' + (def ? def.title : sc.proto) + '» (учебная модель Нодонии ' + ND.version + ', лицензия проекта — AGPL-3.0-or-later). Не предназначены для продакшна без доработки. */\n/* eslint-disable */\n' + handlers + '\n' },
      ];
      if (r) files.splice(1, 0, { name: 'REPORT.md', text: ND.verify.toMarkdown(r) });
      files.push({ name: 'README.txt', text: 'Пакет «Реализация» сети «' + sc.title + '»\n\nnetwork.scheme.json — схема (откройте в Нодонии: Файл → Открыть)\nREPORT.md — отчёт проверки\nIMPLEMENTATION.md — руководство по реализации\nnetwork.test.js — регрессионный тест (положите в tests/ проекта Нодонии)\nreference-handlers.js — код обработчиков эталонной модели\n' });
      return files;
    },
  };

  ND.calc = calc; ND.advisor = advisor; ND.zip = zip; ND.crc32 = crc32; ND.exporter = exporter;
})(typeof window !== 'undefined' ? window : globalThis);
