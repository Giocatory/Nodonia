'use strict';
const test = require('node:test'), assert = require('node:assert'); const ND = require('./load')();
test('SHA-256: векторы NIST', () => {
  assert.strictEqual(ND.sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.strictEqual(ND.sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.strictEqual(ND.sha256('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'), '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
});
test('HMAC-SHA256: RFC 4231, тест 2', () => {
  assert.strictEqual(ND.ecdsa.hmacSha256('Jefe', 'what do ya want for nothing?'), '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
});
test('secp256k1: открытые ключи для k=1,2,3', () => {
  const E = ND.ecdsa, k = n => n.toString(16).padStart(64, '0');
  assert.strictEqual(E.publicKey(k(1), true), '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
  assert.strictEqual(E.publicKey(k(2), true), '02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5');
  assert.strictEqual(E.publicKey(k(3), true), '02f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9');
});
test('ECDSA: подпись проверяется, подмена и чужой ключ — нет; low-S; детерминизм', () => {
  const E = ND.ecdsa, a = ND.wallet.create('a'), b = ND.wallet.create('b');
  const sig = E.sign('привет', a.priv);
  assert.ok(E.verify('привет', sig, a.pub)); assert.ok(!E.verify('привет!', sig, a.pub)); assert.ok(!E.verify('привет', sig, b.pub));
  assert.deepStrictEqual(sig, E.sign('привет', a.priv));
  assert.ok(BigInt('0x' + sig.s) <= E.N / 2n);
});
test('ECDSA: недопустимый ключ отвергается при подписи', () => {
  assert.throws(() => ND.ecdsa.signHash('0'.repeat(64), '0'));
  assert.throws(() => ND.ecdsa.signHash('0'.repeat(64), 'f'.repeat(64)));
});
