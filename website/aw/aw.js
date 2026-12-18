#!/usr/bin/env node
'use strict';
/*
 * ADVANCED WARS-ish console strategy game
 * ----------------------------------------
 * A turn-based, grid-based wargame inspired by Advance Wars.
 *
 *   node aw.js [seed]
 *
 * Win by capturing the enemy HQ or annihilating their army.
 * Cities generate income (1000/day each). Build units at your HQ.
 */

const readline = require('readline');

/* ============================== RNG ============================== */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const SEED = /^\d+$/.test(process.argv[2] || '')
  ? parseInt(process.argv[2], 10)
  : (Date.now() & 0xffffff);
const rnd = mulberry32(SEED);

/* ============================== Config ============================== */
const W = 20, H = 12;

// Terrain: cost per movement type (0 = impassable), def multiplier on incoming damage
const TERRAIN = {
  '.': { name: 'Plains',   cost: { foot: 1, tire: 1, tread: 1 }, def: 1.00, color: null },
  '+': { name: 'Road',     cost: { foot: 1, tire: 1, tread: 1 }, def: 1.00, color: '\x1b[90m' },
  'f': { name: 'Forest',   cost: { foot: 1, tire: 2, tread: 1 }, def: 0.80, color: '\x1b[32m' },
  '^': { name: 'Mountain', cost: { foot: 2, tire: 0, tread: 0 }, def: 0.70, color: '\x1b[33m' },
  '~': { name: 'Sea',      cost: { foot: 0, tire: 0, tread: 0 }, def: 1.00, color: '\x1b[34m' },
  'c': { name: 'City',     cost: { foot: 1, tire: 1, tread: 1 }, def: 1.00, color: null },
  'B': { name: 'Your HQ',  cost: { foot: 1, tire: 1, tread: 1 }, def: 1.00, color: null },
  'R': { name: 'Enemy HQ', cost: { foot: 1, tire: 1, tread: 1 }, def: 1.00, color: null },
};

const UNITS = {
  infantry:  { type: 'infantry',  label: 'Infantry',  sym: 'I', cost: 1000, move: 3, moveType: 'foot',  range: 1, capturer: true,  desc: 'Cheap. Captures cities/HQ.' },
  mech:      { type: 'mech',      label: 'Mech',      sym: 'M', cost: 3000, move: 2, moveType: 'foot',  range: 1, capturer: true,  desc: 'Armored infantry. Captures.' },
  recon:     { type: 'recon',     label: 'Recon',     sym: 'R', cost: 2500, move: 8, moveType: 'tire',  range: 1, capturer: false, desc: 'Fast scout. Fragile.' },
  tank:      { type: 'tank',      label: 'Tank',      sym: 'T', cost: 7000, move: 6, moveType: 'tread', range: 1, capturer: false, desc: 'Heavy armor backbone.' },
  artillery: { type: 'artillery', label: 'Artillery', sym: 'A', cost: 6000, move: 5, moveType: 'tread', range: 2, capturer: false, desc: 'Range 2. Cannot move+fire.' },
};
const UNIT_ORDER = ['infantry', 'mech', 'recon', 'tank', 'artillery'];

// Base damage matrix: DMG[attacker][defender] in percent
const DMG = {
  infantry:  { infantry: 55, mech: 40, recon: 45, tank: 12, artillery: 30 },
  mech:      { infantry: 75, mech: 60, recon: 70, tank: 60, artillery: 75 },
  recon:     { infantry: 35, mech: 20, recon: 30, tank:  8, artillery: 40 },
  tank:      { infantry: 80, mech: 75, recon: 85, tank: 55, artillery: 70 },
  artillery: { infantry: 65, mech: 60, recon: 75, tank: 45, artillery: 55 },
};

const CITY_INCOME = 1000;
const START_FUNDS = 3000;
const MAX_UNITS = 15;

/* ============================== State ============================== */
let map = [];                 // map[y][x] = terrain char
let cityOwner = new Map();    // "x,y" -> 'P' | 'E'
let units = [];               // unit objects
let funds = { P: START_FUNDS, E: START_FUNDS };
let turn = 1;
let nextId = 1;
let selected = null;           // selected player unit
let gameOver = false;
let aiLog = [];

/* ============================== Map gen ============================== */
function genMap() {
  const half = Math.ceil(W / 2);
  map = [];
  for (let y = 0; y < H; y++) {
    const row = new Array(W);
    for (let x = 0; x < half; x++) {
      const r = rnd();
      let t;
      if (r < 0.52) t = '.';
      else if (r < 0.72) t = 'f';
      else if (r < 0.82) t = '^';
      else if (r < 0.92) t = '~';
      else t = '+';
      row[x] = t;
      row[W - 1 - x] = t; // mirror for symmetry
    }
    map.push(row);
  }

  const pHQ = { x: 2, y: H - 3 };
  const eHQ = { x: W - 3, y: 2 };

  // Clear 3x3 areas around HQs to plains
  for (const hq of [pHQ, eHQ]) {
    for (let y = hq.y - 1; y <= hq.y + 1; y++)
      for (let x = hq.x - 1; x <= hq.x + 1; x++)
        if (y >= 0 && y < H && x >= 0 && x < W) map[y][x] = '.';
  }
  map[pHQ.y][pHQ.x] = 'B';
  map[eHQ.y][eHQ.x] = 'R';

  // Cities: 4 per side in their half
  const cities = [];
  for (const side of ['P', 'E']) {
    let placed = 0, guard = 0;
    while (placed < 4 && guard++ < 500) {
      const x = side === 'P' ? Math.floor(rnd() * half) : half + Math.floor(rnd() * (W - half));
      const y = side === 'P' ? Math.floor(H / 2) + Math.floor(rnd() * (H - Math.floor(H / 2)))
                             : Math.floor(rnd() * Math.floor(H / 2));
      const t = map[y][x];
      if (t === '.' || t === 'f' || t === '+') {
        if (!cities.some(c => c.x === x && c.y === y)) {
          map[y][x] = 'c';
          cityOwner.set(x + ',' + y, side);
          cities.push({ x, y });
          placed++;
        }
      }
    }
  }

  // Starting units near each HQ
  const startList = ['infantry', 'infantry', 'mech', 'recon', 'tank', 'artillery'];
  for (const side of ['P', 'E']) {
    const hq = side === 'P' ? pHQ : eHQ;
    const spots = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const t = map[y][x];
      if (t === '.' || t === 'f' || t === '+' || t === 'c') {
        const d = Math.abs(x - hq.x) + Math.abs(y - hq.y);
        if (d <= 4) spots.push({ x, y, d });
      }
    }
    spots.sort((a, b) => a.d - b.d || rnd() - 0.5);
    for (const t of startList) {
      const spot = spots.find(s => !units.some(u => u.x === s.x && u.y === s.y));
      if (!spot) continue;
      spawnUnit(side, t, spot.x, spot.y);
    }
  }
}

function spawnUnit(side, type, x, y) {
  const def = UNITS[type];
  units.push({
    id: nextId++, side, type,
    x, y, hp: 100, maxHp: 100,
    moved: false, attacked: false, done: false,
  });
}

/* ============================== Helpers ============================== */
const key = (x, y) => y * W + x;
const unitAt = (x, y) => units.find(u => u.x === x && u.y === y);
const sideUnits = side => units.filter(u => u.side === side);
const manhattan = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const inBounds = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
const passable = (x, y) => TERRAIN[map[y][x]].cost.foot > 0 ||
                            TERRAIN[map[y][x]].cost.tire > 0 ||
                            TERRAIN[map[y][x]].cost.tread > 0;

function ownedCities(side) {
  let n = 0;
  for (const o of cityOwner.values()) if (o === side) n++;
  return n;
}

/* ============================== Movement (Dijkstra) ============================== */
function reachable(u) {
  // Returns Set of keys reachable within movement points.
  // Enemy units block; friendly units can be passed through but not stopped on.
  const dist = new Array(W * H).fill(Infinity);
  dist[key(u.x, u.y)] = 0;
  const open = [[u.x, u.y, 0]];
  const mt = UNITS[u.type].moveType;
  const maxMove = UNITS[u.type].move;

  while (open.length) {
    open.sort((a, b) => a[2] - b[2]);
    const [x, y, d] = open.shift();
    if (d > dist[key(x, y)]) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (!inBounds(nx, ny)) continue;
      const c = TERRAIN[map[ny][nx]].cost[mt];
      if (!c) continue; // impassable
      const occ = unitAt(nx, ny);
      if (occ && occ.side !== u.side) continue; // enemies block
      const nd = d + c;
      if (nd > maxMove) continue;
      if (nd < dist[key(nx, ny)]) {
        dist[key(nx, ny)] = nd;
        open.push([nx, ny, nd]);
      }
    }
  }

  const result = new Set();
  for (let i = 0; i < W * H; i++) {
    if (dist[i] === Infinity) continue;
    const x = i % W, y = Math.floor(i / W);
    const occ = unitAt(x, y);
    if (!occ || occ.id === u.id) result.add(i); // can only stop on empty tiles (or home)
  }
  return result;
}

/* ============================== Combat ============================== */
function calcDamage(att, def) {
  const base = DMG[att.type][def.type];
  const terrainDef = TERRAIN[map[def.y][def.x]].def;
  const hpFactor = 0.5 + 0.5 * (att.hp / att.maxHp);
  return Math.max(1, Math.round(base * terrainDef * hpFactor));
}

function inAttackRange(att, def) {
  const d = manhattan(att, def);
  const range = UNITS[att.type].range;
  return d >= 1 && d <= range;
}

function doAttack(att, def, log) {
  const dmg = calcDamage(att, def);
  def.hp -= dmg;
  log.push(`${sideName(att.side)} ${UNITS[att.type].label} (#${att.id}) hits ${sideName(def.side)} ${UNITS[def.type].label} (#${def.id}) at (${def.x},${def.y}) for ${dmg} dmg.`);
  att.attacked = true;
  att.done = true; // attacking ends activation

  if (def.hp <= 0) {
    units = units.filter(u => u !== def);
    log.push(`${sideName(def.side)} ${UNITS[def.type].label} (#${def.id}) destroyed!`);
    if (selected === def) selected = null;
    return;
  }

  // Counterattack: melee defender strikes back if attacker is in range
  const defRange = UNITS[def.type].range;
  if (defRange >= 1 && manhattan(def, att) <= defRange && UNITS[def.type].type !== 'artillery') {
    const counter = Math.max(1, Math.round(calcDamage(def, att) * 0.5));
    att.hp -= counter;
    log.push(`${sideName(def.side)} ${UNITS[def.type].label} counters for ${counter} dmg.`);
    if (att.hp <= 0) {
      units = units.filter(u => u !== att);
      log.push(`${sideName(att.side)} ${UNITS[att.type].label} (#${att.id}) destroyed by counterattack!`);
      if (selected === att) selected = null;
    }
  }
}

function sideName(side) { return side === 'P' ? 'Blue' : 'Red'; }

/* ============================== Rendering ============================== */
const TTY = process.stdout.isTTY;
const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m',
  blue: '\x1b[34m', mag: '\x1b[35m', cyan: '\x1b[36m', white: '\x1b[37m',
};
function col(str, color, bold = false) {
  if (!TTY) return str;
  return (bold ? C.bold : '') + color + str + C.reset;
}

function renderMap() {
  const lines = [];
  // column ruler
  let ruler = '    ';
  for (let x = 0; x < W; x++) ruler += (x % 10);
  lines.push(col(ruler, C.dim));

  const reach = selected ? reachable(selected) : null;

  for (let y = 0; y < H; y++) {
    let row = String(y).padStart(2, ' ') + ' ';
    for (let x = 0; x < W; x++) {
      const t = map[y][x];
      const u = unitAt(x, y);
      let ch = t;
      let color = '';
      let bold = false;

      if (u) {
        ch = UNITS[u.type].sym;
        color = u.side === 'P' ? C.cyan : C.red;
        bold = true;
        if (u.done) color = u.side === 'P' ? '\x1b[36m' : '\x1b[31m';
      } else {
        const tc = TERRAIN[t].color;
        color = tc || '';
        if (t === 'c') {
          const owner = cityOwner.get(x + ',' + y);
          color = owner === 'P' ? C.cyan : owner === 'E' ? C.red : C.yellow;
        }
        if (t === 'B') { color = C.cyan; bold = true; }
        if (t === 'R') { color = C.red; bold = true; }
      }

      // faint marker on reachable tiles for the selected unit
      if (reach && reach.has(key(x, y)) && !u && TTY) {
        ch = t === '.' ? '·' : t;
        color = C.dim + (color || '');
      }

      row += col(ch, color, bold);
    }
    lines.push(row);
  }
  console.log(lines.join('\n'));
}

function renderUnits(side) {
  const list = sideUnits(side);
  if (!list.length) { console.log('  (none)'); return; }
  for (const u of list) {
    const def = UNITS[u.type];
    const status = u.done ? col('done', C.dim) : (u.moved ? col('moved', C.yellow) : col('ready', C.green));
    const selMark = (selected && selected.id === u.id) ? col(' <<', C.bold + C.white) : '';
    console.log(`  #${u.id} ${def.label.padEnd(9)} (${u.x},${u.y}) hp:${u.hp}/${u.maxHp} ${status}${selMark}`);
  }
}

function promptStr() {
  const selInfo = selected
    ? ` sel:#${selected.id} ${UNITS[selected.type].label} (${selected.x},${selected.y}) hp:${selected.hp}`
    : '';
  const fundsStr = col(`$${funds.P}`, funds.P >= 1000 ? C.green : C.yellow);
  return `T${turn} funds:${fundsStr}${col(selInfo, C.cyan)} > `;
}

/* ============================== Player commands ============================== */
function printHelp() {
  console.log(`
${col('COMMANDS', C.bold + C.yellow)}
  map              show the battlefield (· marks reachable tiles)
  units            list your units
  sel <id|x,y>     select one of your units
  go <x> <y>       move selected unit to a reachable tile
  atk <x> <y>      attack an enemy in range
  cap              capture the tile you stand on (city or enemy HQ)
  wait             mark selected unit as done for this turn
  build <type>     build a unit at your HQ  (infantry|mech|recon|tank|artillery)
  look <x> <y>     inspect terrain and units at a tile
  end              end your turn
  help             show this help
  quit             give up and exit

${col('RULES', C.bold + C.yellow)}
  - Win by capturing the red HQ or destroying the entire red army.
  - Infantry/Mech capture cities (income $${CITY_INCOME}/turn each) and the enemy HQ.
  - Forests (-20% dmg) and mountains (-30% dmg, infantry only) protect defenders.
  - Artillery fires at range 2 but cannot move and fire the same turn.
  - Defenders counterattack melee attackers (half damage).
  - Units heal +2 HP per turn while on a friendly city or HQ.
  - New units cannot act on the turn they are built.
`);
}

function cmdSelect(arg) {
  if (!arg) { console.log('Usage: sel <id> or sel <x>,<y>'); return; }
  if (/^\d+$/.test(arg)) {
    const u = units.find(u => u.id === parseInt(arg, 10) && u.side === 'P');
    if (!u) { console.log('No such unit.'); return; }
    selected = u;
    console.log(`Selected ${col(UNITS[u.type].label, C.cyan)} #${u.id} at (${u.x},${u.y}).`);
    return;
  }
  const m = arg.match(/^(\d+)[,\s]+(\d+)$/);
  if (!m) { console.log('Usage: sel <id> or sel <x>,<y>'); return; }
  const x = parseInt(m[1], 10), y = parseInt(m[2], 10);
  const u = unitAt(x, y);
  if (!u || u.side !== 'P') { console.log('No friendly unit there.'); return; }
  selected = u;
  console.log(`Selected ${col(UNITS[u.type].label, C.cyan)} #${u.id}.`);
}

function cmdMove(arg) {
  if (!selected) { console.log('Select a unit first (sel ...).'); return; }
  const m = arg.match(/^(\d+)[,\s]+(\d+)$/);
  if (!m) { console.log('Usage: go <x> <y>'); return; }
  const x = parseInt(m[1], 10), y = parseInt(m[2], 10);
  if (!inBounds(x, y)) { console.log('Out of bounds.'); return; }
  if (selected.done || selected.moved) { console.log('That unit already moved this turn.'); return; }
  if (unitAt(x, y)) { console.log('Tile is occupied.'); return; }
  if (!reachable(selected).has(key(x, y))) { console.log('Out of movement range.'); return; }

  selected.x = x; selected.y = y;
  selected.moved = true;
  console.log(`${UNITS[selected.type].label} moved to (${x},${y}).`);
}

function cmdAttack(arg) {
  if (!selected) { console.log('Select a unit first (sel ...).'); return; }
  const m = arg.match(/^(\d+)[,\s]+(\d+)$/);
  if (!m) { console.log('Usage: atk <x> <y>'); return; }
  const x = parseInt(m[1], 10), y = parseInt(m[2], 10);
  const target = unitAt(x, y);
  if (!target || target.side === 'P') { console.log('No enemy there.'); return; }
  if (selected.done || selected.attacked) { console.log('That unit already acted.'); return; }
  if (UNITS[selected.type].type === 'artillery' && selected.moved) {
    console.log('Artillery cannot fire after moving.'); return;
  }
  if (!inAttackRange(selected, target)) { console.log('Target out of range.'); return; }

  const log = [];
  doAttack(selected, target, log);
  for (const l of log) console.log(l);
  checkVictory();
}

function cmdCapture() {
  if (!selected) { console.log('Select a unit first (sel ...).'); return; }
  const u = selected;
  if (!UNITS[u.type].capturer) { console.log(`${UNITS[u.type].label} cannot capture.`); return; }
  if (u.done) { console.log('That unit already acted.'); return; }
  const t = map[u.y][u.x];
  if (t === 'c') {
    const owner = cityOwner.get(u.x + ',' + u.y);
    if (owner === 'P') { console.log('You already own this city.'); return; }
    cityOwner.set(u.x + ',' + u.y, 'P');
    u.done = true;
    console.log(col('City captured! (+$' + CITY_INCOME + '/turn)', C.green));
  } else if (t === 'R') {
    u.done = true;
    console.log(col('*** ENEMY HQ CAPTURED — VICTORY! ***', C.bold + C.green));
    gameOver = true;
  } else {
    console.log('Nothing to capture here.');
  }
}

function cmdBuild(arg) {
  const type = (arg || '').trim().toLowerCase();
  if (!UNITS[type]) { console.log('Usage: build ' + UNIT_ORDER.join('|')); return; }
  if (sideUnits('P').length >= MAX_UNITS) { console.log('Unit limit reached.'); return; }
  const cost = UNITS[type].cost;
  if (funds.P < cost) { console.log(`Not enough funds ($${cost} needed).`); return; }

  // Find spawn point: HQ tile, or adjacent empty passable tile, or anywhere in your half
  const hq = findTile('B');
  let spot = null;
  if (hq && !unitAt(hq.x, hq.y)) spot = hq;
  if (!spot && hq) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = hq.x + dx, ny = hq.y + dy;
      if (inBounds(nx, ny) && passable(nx, ny) && !unitAt(nx, ny)) { spot = { x: nx, y: ny }; break; }
    }
  }
  if (!spot) {
    for (let y = Math.floor(H / 2); y < H && !spot; y++)
      for (let x = 0; x < W && !spot; x++)
        if (passable(x, y) && !unitAt(x, y)) spot = { x, y };
  }
  if (!spot) { console.log('No room to build.'); return; }

  funds.P -= cost;
  spawnUnit('P', type, spot.x, spot.y);
  const u = units[units.length - 1];
  u.done = true; // new units sit out the turn they're built
  console.log(`Built ${col(UNITS[type].label, C.cyan)} at (${spot.x},${spot.y}). Funds: $${funds.P}`);
}

function findTile(ch) {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
    if (map[y][x] === ch) return { x, y };
  return null;
}

function cmdLook(arg) {
  const m = arg.match(/^(\d+)[,\s]+(\d+)$/);
  if (!m) { console.log('Usage: look <x> <y>'); return; }
  const x = parseInt(m[1], 10), y = parseInt(m[2], 10);
  if (!inBounds(x, y)) { console.log('Out of bounds.'); return; }
  const t = map[y][x];
  let info = `(${x},${y}) terrain: ${TERRAIN[t].name}`;
  if (t === 'c') info += `, owner: ${cityOwner.get(x + ',' + y) === 'P' ? 'Blue' : 'Red'}`;
  const u = unitAt(x, y);
  if (u) info += `, unit: ${sideName(u.side)} ${UNITS[u.type].label} #${u.id} hp:${u.hp}`;
  console.log(info);
}

function checkVictory() {
  if (gameOver) return;
  const enemy = sideUnits('E');
  if (enemy.length === 0 && funds.E < UNITS.infantry.cost) {
    console.log(col('*** ALL ENEMY UNITS DESTROYED — VICTORY! ***', C.bold + C.green));
    gameOver = true;
    return;
  }
  if (sideUnits('P').length === 0 && funds.P < UNITS.infantry.cost) {
    console.log(col('*** YOUR ARMY IS DESTROYED — DEFEAT ***', C.bold + C.red));
    gameOver = true;
  }
}

/* ============================== Turn flow ============================== */
function startSideTurn(side) {
  for (const u of sideUnits(side)) { u.moved = false; u.attacked = false; u.done = false; }
  // Income
  const income = ownedCities(side) * CITY_INCOME;
  funds[side] += income;
  // Heal on friendly property
  for (const u of sideUnits(side)) {
    const t = map[u.y][u.x];
    const friendlyProp = (side === 'P' && (t === 'B' || (t === 'c' && cityOwner.get(u.x + ',' + u.y) === 'P')))
                      || (side === 'E' && (t === 'R' || (t === 'c' && cityOwner.get(u.x + ',' + u.y) === 'E')));
    if (friendlyProp && u.hp < u.maxHp) u.hp = Math.min(u.maxHp, u.hp + 2);
  }
  return income;
}

/* ============================== AI ============================== */
function aiBuild() {
  const order = ['tank', 'artillery', 'mech', 'recon', 'infantry'];
  let guard = 0;
  while (guard++ < 10) {
    const mine = sideUnits('E');
    if (mine.length >= MAX_UNITS) break;
    const affordable = order.filter(t => UNITS[t].cost <= funds.E);
    if (!affordable.length) break;
    // Prefer the most expensive affordable unit, with some variety
    affordable.sort((a, b) => UNITS[b].cost - UNITS[a].cost);
    const type = rnd() < 0.8 ? affordable[0] : affordable[affordable.length - 1];
    funds.E -= UNITS[type].cost;
    const hq = findTile('R');
    let spot = null;
    if (hq && !unitAt(hq.x, hq.y)) spot = hq;
    if (!spot && hq) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = hq.x + dx, ny = hq.y + dy;
        if (inBounds(nx, ny) && passable(nx, ny) && !unitAt(nx, ny)) { spot = { x: nx, y: ny }; break; }
      }
    }
    if (!spot) {
      for (let y = 0; y < Math.floor(H / 2) && !spot; y++)
        for (let x = 0; x < W && !spot; x++)
          if (passable(x, y) && !unitAt(x, y)) spot = { x, y };
    }
    if (!spot) break;
    spawnUnit('E', type, spot.x, spot.y);
    const u = units[units.length - 1];
    u.done = true;
    aiLog.push(`Red builds ${UNITS[type].label} at (${spot.x},${spot.y}).`);
  }
}

function aiTurn() {
  aiLog = [];
  startSideTurn('E');
  aiBuild();

  const players = () => sideUnits('P');

  for (const u of sideUnits('E')) {
    if (u.done) continue;
    const def = UNITS[u.type];

    // 1) Capture: enemy HQ = instant loss for player; cities get stolen
    if (def.capturer && !u.done) {
      const t = map[u.y][u.x];
      if (t === 'B') {
        u.done = true;
        aiLog.push(col(`Red ${def.label} captures your HQ!`, C.bold + C.red));
        gameOver = true;
        continue;
      }
      if (t === 'c' && cityOwner.get(u.x + ',' + u.y) === 'P') {
        cityOwner.set(u.x + ',' + u.y, 'E');
        u.done = true;
        aiLog.push(`Red ${def.label} captures a city at (${u.x},${u.y}).`);
        continue;
      }
    }
    if (gameOver) break;

    // 2) Attack options: consider every reachable tile, find best target
    const reach = reachable(u);
    const targets = players();
    let best = null; // {score, tile:{x,y}, target}
    for (const k of reach) {
      const tx = k % W, ty = Math.floor(k / W);
      for (const tgt of targets) {
        const d = Math.abs(tx - tgt.x) + Math.abs(ty - tgt.y);
        if (d < 1 || d > def.range) continue;
        // simulate damage
        const dmg = Math.max(1, Math.round(DMG[u.type][tgt.type] * TERRAIN[map[tgt.y][tgt.x]].def * (0.5 + 0.5 * u.hp / u.maxHp)));
        let score = dmg;
        if (tgt.hp <= dmg) score += 500; // kill bonus
        score -= Math.abs(tx - u.x) + Math.abs(ty - u.y); // slight preference to stay put
        if (!best || score > best.score) best = { score, tile: { x: tx, y: ty }, target: tgt, dmg };
      }
    }

    if (best) {
      u.x = best.tile.x; u.y = best.tile.y;
      applyRealAttack(u, best.target);
      u.moved = true; u.done = true;
      continue;
    }

    // 3) No attack: move toward nearest player unit (or player HQ)
    const hqP = findTile('B');
    let goal = null;
    if (targets.length) {
      let bd = Infinity;
      for (const t of targets) {
        const d = Math.abs(u.x - t.x) + Math.abs(u.y - t.y);
        if (d < bd) { bd = d; goal = t; }
      }
    } else if (hqP) goal = hqP;
    if (!goal) continue;

    let bestTile = null, bd = Infinity;
    for (const k of reach) {
      const tx = k % W, ty = Math.floor(k / W);
      const d = Math.abs(tx - goal.x) + Math.abs(ty - goal.y);
      if (d < bd) { bd = d; bestTile = { x: tx, y: ty }; }
    }
    if (bestTile && (bestTile.x !== u.x || bestTile.y !== u.y)) {
      u.x = bestTile.x; u.y = bestTile.y;
      u.moved = true;
    }
  }

  checkVictory();
}

// Apply an attack between real unit objects (same logic as doAttack, side-aware)
function applyRealAttack(att, def) {
  const dmg = calcDamage(att, def);
  def.hp -= dmg;
  aiLog.push(`Red ${UNITS[att.type].label} (#${att.id}) hits Blue ${UNITS[def.type].label} (#${def.id}) at (${def.x},${def.y}) for ${dmg} dmg.`);
  att.attacked = true; att.done = true;

  if (def.hp <= 0) {
    units = units.filter(u => u !== def);
    aiLog.push(`Blue ${UNITS[def.type].label} (#${def.id}) destroyed!`);
    if (selected === def) selected = null;
    return;
  }
  const defRange = UNITS[def.type].range;
  if (def.type !== 'artillery' && manhattan(def, att) <= defRange) {
    const counter = Math.max(1, Math.round(calcDamage(def, att) * 0.5));
    att.hp -= counter;
    aiLog.push(`Blue ${UNITS[def.type].label} counters for ${counter} dmg.`);
    if (att.hp <= 0) {
      units = units.filter(u => u !== att);
      aiLog.push(`Red ${UNITS[att.type].label} (#${att.id}) destroyed by counterattack!`);
    }
  }
}

/* ============================== Main loop ============================== */
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: TTY });

// Robust line queue: works for interactive typing AND piped/scripted input.
const lineQueue = [];
let lineResolver = null;
rl.on('line', l => {
  if (lineResolver) { const r = lineResolver; lineResolver = null; r(l); }
  else lineQueue.push(l);
});
rl.on('close', () => {
  if (lineResolver) { const r = lineResolver; lineResolver = null; r(null); }
});
const ask = () => new Promise(res => {
  if (lineQueue.length) res(lineQueue.shift());
  else lineResolver = res;
});

function endPlayerTurn() {
  if (gameOver) return;
  selected = null;
  console.log(col(`\n--- End of turn ${turn} ---`, C.dim));
  aiTurn();
  for (const l of aiLog) console.log('  ' + l);
  if (gameOver) return;
  turn++;
  const income = startSideTurn('P');
  console.log(col(`\n=== TURN ${turn} — Blue (you) === income +$${income} (total $${funds.P})`, C.bold + C.cyan));
  checkVictory();
}

async function main() {
  genMap();
  console.log(col(`\n*** ADVANCED WARS-ish ***  seed:${SEED}  (seed arg for reproducible maps)\n`, C.bold + C.yellow));
  console.log('You are ', col('BLUE', C.cyan, true), 'at the bottom. Destroy ', col('RED', C.red, true), 'at the top.');
  console.log('Type ', col('help', C.bold), ' for commands.\n');
  renderMap();
  console.log(col(`\n=== TURN ${turn} — Blue (you) === funds:$${funds.P} cities:${ownedCities('P')}`, C.bold + C.cyan));

  for (;;) {
    process.stdout.write(promptStr());
    const raw = await ask();
    if (raw === null) break; // stdin closed
    const line = raw.trim();
    if (!line) continue;
    const [cmd, ...rest] = line.split(/\s+/);
    const arg = rest.join(' ');

    switch (cmd.toLowerCase()) {
      case 'help': case '?': printHelp(); break;
      case 'map': renderMap(); break;
      case 'units': renderUnits('P'); break;
      case 'sel': case 'select': cmdSelect(arg); break;
      case 'go': case 'move': cmdMove(arg); break;
      case 'atk': case 'attack': case 'fire': cmdAttack(arg); break;
      case 'cap': case 'capture': cmdCapture(); break;
      case 'wait':
        if (selected) { selected.done = true; console.log(`${UNITS[selected.type].label} waits.`); }
        else console.log('No unit selected.');
        break;
      case 'build': cmdBuild(arg); break;
      case 'look': cmdLook(arg); break;
      case 'end': case 'endturn': endPlayerTurn(); break;
      case 'quit': case 'q': case 'exit':
        console.log('Thanks for playing!');
        rl.close();
        return;
      default:
        console.log(`Unknown command: ${cmd}. Type 'help'.`);
    }

    if (gameOver) {
      // Game is over; only allow inspection commands and quit.
      if (/^(q|quit|exit)$/i.test(cmd)) { console.log('Thanks for playing!'); rl.close(); return; }
      console.log(col('Game over — type quit to exit, or inspect with map/units/look.', C.dim));
    }
  }
}

if (require.main === module) {
  main().catch(e => { console.error(e); process.exit(1); });
} else {
  // Test hook: allows requiring this module from automated tests.
  module.exports = {
    genMap, cmdSelect, cmdMove, cmdAttack, cmdCapture, cmdBuild, cmdLook,
    endPlayerTurn, checkVictory, reachable, unitAt, findTile, spawnUnit,
    getUnits: () => units, getMap: () => map, getFunds: () => funds,
    getCityOwner: () => cityOwner, getSelected: () => selected,
    setSelected: u => { selected = u; }, getGameOver: () => gameOver,
    getTurn: () => turn, UNITS, TERRAIN, W, H,
  };
}