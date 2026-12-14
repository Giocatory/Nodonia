/* Загрузка DOM-независимой части Нодонии в Node для тестов. */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FILES = ['core/util', 'core/sim', 'core/scheme', 'core/console', 'core/chaos', 'core/verify', 'core/toolkit', 'core/ecdsa',
  'proto/gossip', 'proto/raft', 'proto/election', 'proto/paxos', 'proto/twopc', 'proto/pbft', 'proto/quorum', 'proto/crdt', 'proto/clocks', 'proto/failure', 'proto/pow', 'proto/pos', 'proto/services', 'proto/streamlog', 'proto/extra', 'proto/kademlia', 'proto/htlc', 'proto/tendermint',
  'chain/merkle', 'chain/wallet', 'chain/ledger', 'chain/vm',
  'content/help', 'content/glossary', 'content/atlas', 'content/quiz', 'content/labs-proto', 'content/labs-chain', 'content/labs-arch', 'content/labs-chain2', 'content/labs-dht', 'content/labs-extra', 'content/tasks', 'content/templates'];
module.exports = function load() {
  globalThis.window = undefined;
  if (!globalThis.ND || !globalThis.ND.Sim) for (const f of FILES) vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'scripts', f + '.js'), 'utf8'), { filename: f });
  globalThis.ND.Sim.strict = true;   // в тестах ошибки протоколов не глотаются
  return globalThis.ND;
};
module.exports.ROOT = ROOT; module.exports.FILES = FILES;
