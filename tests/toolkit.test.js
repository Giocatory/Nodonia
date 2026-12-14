'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const ND = require('./load')(), C = ND.calc, near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, a + ' ≠ ' + b);

test('двойная трата: значения из whitepaper Накамото', () => {
  near(C.doubleSpend(0.1, 5), 0.0009137, 1e-7); near(C.doubleSpend(0.3, 5), 0.1773523, 1e-7); near(C.doubleSpend(0.1, 0), 1); assert.strictEqual(C.doubleSpend(0.5, 10), 1); assert.strictEqual(C.doubleSpend(0, 3), 0);
  const table = { 0.10: 5, 0.15: 8, 0.20: 11, 0.25: 15, 0.30: 24, 0.35: 41, 0.40: 89, 0.45: 340 };   // число подтверждений для P < 0,1%
  for (const q in table) assert.strictEqual(C.confirmationsFor(+q, 0.001), table[q], 'q=' + q);
});
test('кворумы и минимальные размеры', () => {
  assert.deepStrictEqual(C.quorum(5), { n: 5, majority: 3, crashF: 2, byzF: 1, byzQuorum: 3 }); assert.strictEqual(C.quorum(7).byzF, 2);
  assert.strictEqual(C.minNodes(2, 'crash'), 5); assert.strictEqual(C.minNodes(2, 'byz'), 7); assert.strictEqual(C.minNodes(0, 'byz'), 1);
});
test('доступность', () => {
  near(C.atLeast(0.99, 3, 2), 0.999702, 1e-9); near(C.parallel(0.9, 2), 0.99); near(C.series([0.99, 0.99]), 0.9801); near(C.downtime(0.999) / 3600, 8.766, 1e-3); near(C.nines(0.999), 3, 1e-9); assert.strictEqual(C.atLeast(1, 5, 5), 1);
});
test('хеши, Bloom, Меркл, gossip, орфаны', () => {
  near(C.birthday(23, Math.log2(365)), 0.5, 5e-4); assert.ok(C.birthday(1, 64) === 0); near(C.birthdayN(0.5, 64) / 5.06e9, 1, 0.01);
  const b = C.bloomFor(1e6, 0.01); near(b.bitsPerItem, 9.585, 1e-3); assert.strictEqual(b.k, 7); near(C.bloomFp(1e6, b.m, 7), 0.01004, 1e-4); near(C.bloomFp(1e6, 1e7, 7), 0.0082, 2e-4);   // 10 бит/элемент и k=7 → 0,82%
  assert.deepStrictEqual(C.merkle(1000), { height: 10, proofHashes: 10, proofBytes: 320, fullBytes: 32000 }); assert.strictEqual(C.merkle(1).height, 0);
  near(C.gossipRounds(1000), 16.88, 0.01); near(C.orphanRate(600, 10), 0.01653, 1e-4); near(C.powTime(1e6, 20), 1.048576, 1e-6); near(C.tps(1e6, 250, 600), 6.667, 1e-3);
});
test('подбор протокола: византийские узлы исключают Raft, открытая сеть — PoW/PoS/Avalanche', () => {
  const a = ND.advisor.recommend({ goal: 'log', faults: 'byz', membership: 'closed', consistency: 'strong', scale: 'small' }); assert.ok(['pbft', 'tendermint'].includes(a[0].proto), 'для византийских узлов — PBFT или Tendermint, а не ' + a[0].proto); assert.ok(!a.slice(0, 2).some(x => x.proto === 'raft'));
  const b = ND.advisor.recommend({ goal: 'ledger', faults: 'byz', membership: 'open', consistency: 'eventual', scale: 'large' }); assert.ok(['pow', 'pos', 'avalanche'].includes(b[0].proto));
  const c = ND.advisor.recommend({ goal: 'log', faults: 'crash', membership: 'closed', consistency: 'strong', scale: 'small' }); assert.strictEqual(c[0].proto, 'raft');
  assert.strictEqual(ND.advisor.recommend({ goal: 'txn', faults: 'crash', membership: 'closed', consistency: 'strong', scale: 'small' })[0].proto, 'twopc');
});
test('ZIP: проверяется независимым распаковщиком (python zipfile), включая UTF-8 имена', () => {
  const files = [{ name: 'a.txt', text: 'привет' }, { name: 'папка/b.json', text: '{"x":1}' }, { name: 'пусто.txt', text: '' }];
  const f = path.join(os.tmpdir(), 'nodonia-test-' + process.pid + '.zip'); fs.writeFileSync(f, ND.zip(files));
  const r = cp.spawnSync('python3', ['-c', 'import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint(z.read("a.txt").decode()+"|"+",".join(z.namelist()))', f], { encoding: 'utf8' });
  fs.unlinkSync(f); if (r.error) return;   // нет python — пропускаем
  assert.strictEqual(r.status, 0, r.stderr); assert.strictEqual(r.stdout.trim(), 'привет|a.txt,папка/b.json,пусто.txt');
  assert.strictEqual(ND.crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
});

const ring = n => ({ nodes: Array.from({ length: n }, (_, i) => ({ id: 'n' + i, name: 'N' + i })), links: Array.from({ length: n }, (_, i) => ({ a: 'n' + i, b: 'n' + (i + 1) % n, lat: 10 })) });
test('топология: кольцо, цепочка, звезда, полный граф', () => {
  let t = ND.verify.topology(ring(6)); assert.strictEqual(t.connected, true); assert.strictEqual(t.articulation.length, 0); assert.strictEqual(t.kappa.value, 2); assert.strictEqual(t.hopDiameter, 3);
  const path4 = { nodes: ring(4).nodes, links: [{ a: 'n0', b: 'n1', lat: 5 }, { a: 'n1', b: 'n2', lat: 5 }, { a: 'n2', b: 'n3', lat: 5 }] };
  t = ND.verify.topology(path4); assert.deepStrictEqual(t.articulation, ['N1', 'N2']); assert.strictEqual(t.bridges.length, 3); assert.strictEqual(t.latDiameter, 15); assert.strictEqual(t.kappa.value, 1);
  const star = { nodes: ring(5).nodes, links: [1, 2, 3, 4].map(i => ({ a: 'n0', b: 'n' + i, lat: 1 })) }; assert.deepStrictEqual(ND.verify.topology(star).articulation, ['N0']);
  const full = ND.makeScheme({ proto: 'raft', n: 5, topo: 'full', lat: 10 }); t = ND.verify.topology(full); assert.strictEqual(t.density, 1); assert.ok(t.kappa.atLeast && t.kappa.value === 4);
  t = ND.verify.topology({ nodes: ring(4).nodes, links: [{ a: 'n0', b: 'n1', lat: 1 }, { a: 'n2', b: 'n3', lat: 1 }] }); assert.strictEqual(t.connected, false); assert.strictEqual(t.components, 2);
});
const tpl = id => ND.reg.templates.find(t => t.id === id).build(), status = (r, id) => (r.checks.find(c => c.id === id) || {}).status;
test('проверка: здоровый Raft-кластер не имеет ошибок', { timeout: 120000 }, async () => {
  const r = await ND.verify.run(tpl('raft-5'), { chaosRuns: 4 }); assert.strictEqual(r.summary.fail, 0, JSON.stringify(r.checks.filter(c => c.status === 'fail'))); assert.strictEqual(status(r, 'determinism'), 'pass'); assert.ok(r.checks.length >= 9);
});
test('проверка находит проектные ошибки: разорванная сеть, мало узлов PBFT, чётный Raft, цепочка', { timeout: 120000 }, async () => {
  const broken = tpl('raft-5'); broken.links = broken.links.filter(l => !(['n1', 'n2'].includes(l.a) && ['n3', 'n4', 'n5'].includes(l.b)) && !(['n1', 'n2'].includes(l.b) && ['n3', 'n4', 'n5'].includes(l.a)));
  assert.strictEqual(status(await ND.verify.run(broken, { chaosRuns: 1 }), 'connected'), 'fail');
  const pb = ND.makeScheme({ proto: 'pbft', n: 3, topo: 'full', lat: 40 }); assert.strictEqual(status(await ND.verify.run(pb, { chaosRuns: 1 }), 'size'), 'fail');
  const even = ND.makeScheme({ proto: 'raft', n: 4, topo: 'full', lat: 40 }); assert.strictEqual(status(await ND.verify.run(even, { chaosRuns: 1 }), 'size'), 'warn');
  const chain = ND.makeScheme({ proto: 'raft', n: 5, topo: 'line', lat: 40 }); const rc = await ND.verify.run(chain, { chaosRuns: 1 }); assert.strictEqual(status(rc, 'spof'), 'warn'); assert.ok(['warn', 'fail'].includes(status(rc, 'kappa')) || status(rc, 'kappa') === 'warn');
  const slow = tpl('raft-5'); slow.params = { electionMin: 100, electionMax: 200, heartbeat: 50 }; slow.links.forEach(l => { l.lat = 400; }); assert.strictEqual(status(await ND.verify.run(slow, { chaosRuns: 1 }), 'timeout-electionMin'), 'fail');
});
test('проверка ловит нарушение инварианта: «наивный» снимок', { timeout: 120000 }, async () => { const r = await ND.verify.run(tpl('snap-naive'), { chaosRuns: 2 }); assert.strictEqual(r.verdict, 'fail'); assert.strictEqual(status(r, 'baseline'), 'fail'); });
test('пакет «Реализация»: файлы, синтаксис сгенерированного кода, spec из трассы', { timeout: 180000 }, async () => {
  const sc = tpl('raft-3'), r = await ND.verify.run(sc, { chaosRuns: 2 }), files = ND.exporter.bundle(sc, r), names = files.map(f => f.name);
  for (const n of ['network.scheme.json', 'REPORT.md', 'IMPLEMENTATION.md', 'network.test.js', 'reference-handlers.js', 'README.txt']) assert.ok(names.includes(n), n);
  const by = n => files.find(f => f.name === n).text; new (require('vm').Script)(by('network.test.js')); new (require('vm').Script)(by('reference-handlers.js'));
  assert.ok(/AppendEntries|AE/.test(by('IMPLEMENTATION.md'))); assert.ok(by('IMPLEMENTATION.md').includes('fsync')); assert.ok(by('REPORT.md').includes('Вердикт'));
  assert.deepStrictEqual(ND.cleanScheme(JSON.parse(by('network.scheme.json'))).nodes.map(n => n.id), sc.nodes.map(n => n.id));
  // сгенерированный тест действительно запускается и проходит
  const tf = path.join(__dirname, '_generated.test.js'); fs.writeFileSync(tf, by('network.test.js'));
  try { const p = cp.spawnSync(process.execPath, ['--test', tf], { encoding: 'utf8', timeout: 150000 }); assert.strictEqual(p.status, 0, p.stdout.slice(-600)); } finally { fs.unlinkSync(tf); }
});
