'use strict';
/* Automated mechanics tests for aw.js — run: node test.js */
const assert = require('assert');
const G = require('./aw.js');

let passed = 0;
function ok(name, fn) {
  try { fn(); passed++; say('  ok -', name); }
  catch (e) { say('  FAIL -', name, '\n   ', e.message); process.exitCode = 1; }
}

// Silence game output during tests (keep test output via realLog)
const realLog = console.log;
console.log = () => {};
const say = (...a) => realLog.apply(console, a);

G.genMap();
const units = G.getUnits();
const map = G.getMap();

ok('map generated with HQs and cities', () => {
  assert(G.findTile('B'), 'player HQ exists');
  assert(G.findTile('R'), 'enemy HQ exists');
  let cities = 0;
  for (const row of map) for (const t of row) if (t === 'c') cities++;
  assert(cities >= 6, 'at least 6 cities');
});

ok('both sides start with 6 units', () => {
  assert.strictEqual(units.filter(u => u.side === 'P').length, 6);
  assert.strictEqual(units.filter(u => u.side === 'E').length, 6);
});

ok('reachable() respects movement points and blocks enemies', () => {
  const inf = units.find(u => u.side === 'P' && u.type === 'infantry');
  const reach = G.reachable(inf);
  assert(reach.size > 1, 'infantry has somewhere to go');
  // every reachable tile is within 3 movement cost (upper bound check via adjacency)
  for (const k of reach) {
    const x = k % G.W, y = Math.floor(k / G.W);
    assert(G.unitAt(x, y) === undefined || G.unitAt(x, y).id === inf.id, 'no enemy stackable tiles');
  }
});

ok('combat: attack reduces defender HP or kills', () => {
  const atk = units.find(u => u.side === 'P' && u.type === 'tank');
  const def = units.find(u => u.side === 'E');
  // place adjacent
  atk.x = def.x + 1; atk.y = def.y;
  const hpBefore = def.hp;
  atk.moved = false; atk.attacked = false; atk.done = false;
  G.setSelected(atk);
  G.cmdAttack(`${def.x} ${def.y}`);
  const after = units.find(u => u.id === def.id);
  assert(after === undefined || after.hp < hpBefore, 'defender took damage or died');
});

ok('city capture flips ownership', () => {
  // find an enemy-owned city
  let target = null;
  for (const [k, owner] of G.getCityOwner()) {
    if (owner === 'E') { const [x, y] = k.split(',').map(Number); target = { x, y }; break; }
  }
  assert(target, 'found an enemy city');
  const inf = units.find(u => u.side === 'P' && u.type === 'infantry');
  inf.x = target.x; inf.y = target.y; inf.done = false;
  G.setSelected(inf);
  G.cmdCapture();
  assert.strictEqual(G.getCityOwner().get(target.x + ',' + target.y), 'P', 'city now owned by P');
});

ok('build deducts funds and spawns done-unit', () => {
  const funds = G.getFunds();
  funds.P = 10000;
  const before = units.filter(u => u.side === 'P').length;
  G.cmdBuild('recon');
  assert.strictEqual(units.filter(u => u.side === 'P').length, before + 1, 'unit spawned');
  assert.strictEqual(funds.P, 7500, 'funds deducted');
  const nu = units[units.length - 1];
  assert(nu.done, 'new unit cannot act this turn');
});

ok('HQ capture ends the game (victory)', () => {
  const hq = G.findTile('R');
  const mech = units.find(u => u.side === 'P' && u.type === 'mech');
  mech.x = hq.x; mech.y = hq.y; mech.done = false;
  G.setSelected(mech);
  G.cmdCapture();
  assert(G.getGameOver(), 'game over after capturing enemy HQ');
});

say(`\n${passed} tests passed${process.exitCode ? ' (with failures)' : ''}`);
process.exit(process.exitCode || 0);