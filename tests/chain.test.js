'use strict';
const test = require('node:test'), assert = require('node:assert'); const ND = require('./load')(), L = ND.ledger;
const miner = ND.wallet.create('m');
const mine = (c, mut) => { const b = c.template(miner.addr, [], {}); if (mut) mut(b); b.merkle = L.blockMerkle(b.txs); b.nonce = 0; L.mine(b, 1e6); return b; };
test('честный блок принимается', () => { const c = new L.Chain({ bits: 4 }); assert.strictEqual(c.addBlock(mine(c)).status, 'extended'); assert.strictEqual(c.balanceOf(miner.addr), 50); });
test('coinbase с отрицательными/дробными/NaN выходами отвергается (инфляция)', () => {
  for (const outs of [[{ addr: miner.addr, amt: 1e6 }, { addr: miner.addr, amt: -999950 }], [{ addr: miner.addr, amt: 0.5 }], [{ addr: miner.addr, amt: NaN }], [{ addr: miner.addr, amt: '5' }]]) {
    const c = new L.Chain({ bits: 4 }); const r = c.addBlock(mine(c, b => { b.txs[0].outs = outs; b.txs[0].id = L.utxo.txId(b.txs[0]); }));
    assert.strictEqual(r.status, 'invalid'); assert.strictEqual(c.balanceOf(miner.addr), 0);
  }
});
test('двойная трата: второй платёж с тем же входом отвергается mempool', () => {
  const a = ND.wallet.create('a'), b = ND.wallet.create('b'), c = new L.Chain({ bits: 4, alloc: { [a.addr]: 100 } }), pool = new L.Mempool(c);
  assert.ok(pool.add(L.utxo.pay(c.state, a, b.addr, 60, 1)).ok);
  const r = pool.add(L.utxo.pay(c.state, a, b.addr, 50, 1, { memo: 'second' })); assert.ok(!r.ok); assert.strictEqual(r.code, 'conflict');
});
test('подмена суммы после подписи обнаруживается', () => {
  const a = ND.wallet.create('a'), c = new L.Chain({ bits: 4, alloc: { [a.addr]: 100 } }), tx = L.utxo.pay(c.state, a, 'x', 10, 0);
  tx.outs[0].amt = 90; assert.strictEqual(L.utxo.validate(tx, c.state).code, 'id');
});
test('реорганизация: более длинная ветка вытесняет основную', () => {
  const c = new L.Chain({ bits: 4 }), g = c.tip, b1 = mine(c); c.addBlock(b1);
  const alt = c.template('other', [], { parent: g }); alt.merkle = L.blockMerkle(alt.txs); L.mine(alt, 1e6); assert.strictEqual(c.addBlock(alt).status, 'sidechain');
  const alt2 = c.template('other', [], { parent: alt.hash }); L.mine(alt2, 1e6); assert.strictEqual(c.addBlock(alt2).status, 'reorg'); assert.strictEqual(c.tip, alt2.hash);
});
test('Меркл: доказательства включения для нечётного числа листьев', () => {
  const items = ['a', 'b', 'c', 'd', 'e'], root = ND.merkle.root(items);
  items.forEach((it, i) => assert.ok(ND.merkle.verify(it, ND.merkle.proof(items, i), root).ok));
  assert.ok(!ND.merkle.verify('zzz', ND.merkle.proof(items, 0), root).ok);
});
