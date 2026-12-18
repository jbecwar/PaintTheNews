'use strict';
/* =====================================================================
 * ADVANCED WARS — browser edition
 *
 * Top of the file: pure game logic (runs headless in Node for tests).
 * Bottom of the file: canvas/DOM UI (only initialised when a document
 * exists). Open index.html in a browser to play.
 * ===================================================================== */

/* ---------------- RNG ---------------- */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- Config ---------------- */
const W = 20, H = 12;
// Hex geometry — pointy-top hexes, odd rows shifted right by half a hex.
const HEX_R = 22;                              // circumradius (centre -> corner)
const HEX_S = Math.sqrt(3) * HEX_R;              // horizontal spacing between centres
const HEX_VSTEP = 1.5 * HEX_R;                   // vertical spacing between rows
const PAD = 10;
const CANVAS_W = Math.ceil((W + 0.5) * HEX_S) + PAD * 2;
const CANVAS_H = Math.ceil((H - 1) * HEX_VSTEP + 2 * HEX_R) + PAD * 2;

const TERRAIN = {
  '.': { name: 'Plains',   cost: { foot: 1, tire: 1, tread: 1 }, def: 1.00 },
  '+': { name: 'Road',     cost: { foot: 1, tire: 1, tread: 1 }, def: 1.00 },
  'f': { name: 'Forest',   cost: { foot: 1, tire: 2, tread: 1 }, def: 0.80 },
  '^': { name: 'Mountain', cost: { foot: 2, tire: 0, tread: 0 }, def: 0.70 },
  '~': { name: 'Sea',      cost: { foot: 0, tire: 0, tread: 0 }, def: 1.00 },
  'c': { name: 'City',     cost: { foot: 1, tire: 1, tread: 1 }, def: 1.00 },
  'B': { name: 'Your HQ',  cost: { foot: 1, tire: 1, tread: 1 }, def: 1.00 },
  'R': { name: 'Enemy HQ', cost: { foot: 1, tire: 1, tread: 1 }, def: 1.00 },
};

const UNITS = {
  infantry:  { type: 'infantry',  label: 'Infantry',  sym: 'I', cost: 1000, move: 3, moveType: 'foot',  range: 1, capturer: true,  desc: 'Cheap. Captures cities & HQ.' },
  mech:      { type: 'mech',      label: 'Mech',      sym: 'M', cost: 3000, move: 2, moveType: 'foot',  range: 1, capturer: true,  desc: 'Armored infantry. Captures.' },
  recon:     { type: 'recon',     label: 'Recon',     sym: 'R', cost: 2500, move: 8, moveType: 'tire',  range: 1, capturer: false, desc: 'Fast scout. Fragile.' },
  tank:      { type: 'tank',      label: 'Tank',      sym: 'T', cost: 7000, move: 6, moveType: 'tread', range: 1, capturer: false, desc: 'Heavy armor backbone.' },
  artillery: { type: 'artillery', label: 'Artillery', sym: 'A', cost: 6000, move: 5, moveType: 'tread', range: 2, capturer: false, desc: 'Range 2. Cannot move+fire.' },
};
const UNIT_ORDER = ['infantry', 'mech', 'recon', 'tank', 'artillery'];

// 16-bit style pixel sprites, one char per pixel of a 12-wide grid:
//   '.' transparent · 'k' outline · 'm' main (side colour) · 'l' light · 'd' dark · 'w' white
const SPRITES = {
  infantry: [
    '....kkkk....',
    '...kllllk...',
    '...kwwwwk...',
    '....kmmk....',
    '..kkmmmmkk..',
    '.kmmmmmmmmk.',
    '.kmmmmmmmmk.',
    '..kmmmmmmk..',
    '...kk..kk...',
    '...kk..kk...',
    '...kk..kk...',
    '..kkk..kkk..',
  ],
  mech: [
    '..kk....kk..',
    '.kllk..kllk.',
    '.kmmkwwkmmk.',
    '..kmmmmmmk..',
    '..kmmmmmmk..',
    '.kmmmmmmmmk.',
    '.kmmmmmmmmk.',
    '..kddmmddk..',
    '..kk....kk..',
    '..kk....kk..',
    '..kk....kk..',
    '.kkk....kkk.',
  ],
  recon: [
    '............',
    '............',
    '.....kk.....',
    '....kwwk....',
    '...kllllk...',
    '..kmmmmmmk..',
    '.kmmmmmmmmk.',
    '.kkkkkkkkkk.',
    '..kk....kk..',
    '..kk....kk..',
    '............',
    '............',
  ],
  tank: [
    '............',
    '............',
    '....kkkk....',
    '...kmmmmkkkk',
    '..kmmmmmmmmk',
    '.kmmmmmmmmmk',
    '.kmmmmmmmmmk',
    '.kkkkkkkkkk.',
    '..kkkkkkkk..',
    '..kkkkkkkk..',
    '............',
    '............',
  ],
  artillery: [
    '............',
    '....kkkkkkkk',
    '....kkkkkkkk',
    '...kmmk.....',
    '..kmmmmmk...',
    '.kmmmmmmmk..',
    '.kmmmmmmmk..',
    '.kkkkkkkkk..',
    '..kk...kk...',
    '..kk...kk...',
    '............',
    '............',
  ],
};
// Side palettes: outline / main / light / dark / white-accent
const SPRITE_PALETTES = {
  P: { k: '#0c2340', m: '#2e86de', l: '#8fc4f4', d: '#1a4f8c', w: '#ffffff' },
  E: { k: '#3d0d08', m: '#e05545', l: '#f5a08f', d: '#9c3226', w: '#ffffff' },
};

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

/* ---------------- State ---------------- */
let map = [];
let cityOwner = new Map();          // "x,y" -> 'P' | 'E'
let units = [];
let funds = { P: START_FUNDS, E: START_FUNDS };
let turn = 1;
let nextId = 1;
let selected = null;
let gameOver = false;
let rng = Math.random;

/* ---------------- Helpers ---------------- */
const keyOf = (x, y) => y * W + x;
const unitAt = (x, y) => units.find(u => u.x === x && u.y === y);
const sideUnits = side => units.filter(u => u.side === side);

// Hex helpers: odd-r offset coords (odd rows shifted right by half a hex).
function offsetToCube(x, y) {
  const q = x - ((y - (y & 1)) >> 1);
  return { q, r: y };
}
function hexDistance(x1, y1, x2, y2) {
  const a = offsetToCube(x1, y1), b = offsetToCube(x2, y2);
  return Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));
}
// The (up to 6) hex neighbours of an in-bounds cell, filtered to the map.
function hexNeighbors(x, y) {
  const odd = y & 1;
  // odd-r offset (odd rows shifted right by half a hex). Deltas verified against hexDistance.
  const cand = odd
    ? [[1, 0], [-1, 0], [0, -1], [1, -1], [0, 1], [1, 1]]
    : [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]];
  const out = [];
  for (const [dx, dy] of cand) {
    const nx = x + dx, ny = y + dy;
    if (inBounds(nx, ny)) out.push([nx, ny]);
  }
  return out;
}
// Pixel centre of hex (x,y) on the canvas.
function hexCenter(x, y) {
  return {
    x: (x + (y & 1) * 0.5) * HEX_S + HEX_S / 2 + PAD,
    y: y * HEX_VSTEP + HEX_R + PAD,
  };
}
// Canvas pixel -> hex cell (nearest centre), via cube rounding.
function pixelToHex(px, py) {
  const ox = HEX_S / 2 + PAD, oy = HEX_R + PAD; // where hex (0,0) sits
  const fq = (Math.sqrt(3) / 3 * (px - ox) - (py - oy) / 3) / HEX_R;
  const fr = (2 / 3 * (py - oy)) / HEX_R;
  let cx = fq, cz = fr, cy = -cx - cz;
  let rx = Math.round(cx), ry = Math.round(cy), rz = Math.round(cz);
  const dx = Math.abs(rx - cx), dy = Math.abs(ry - cy), dz = Math.abs(rz - cz);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (dy > dz) ry = -rx - rz;
  else rz = -rx - ry;
  const x = rx + ((rz - (rz & 1)) >> 1);
  return inBounds(x, rz) ? { x, y: rz } : null;
}
const inBounds = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
const sideName = s => (s === 'P' ? 'Blue' : 'Red');

function ownedCities(side) {
  let n = 0;
  for (const o of cityOwner.values()) if (o === side) n++;
  return n;
}

function findTile(ch) {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
    if (map[y][x] === ch) return { x, y };
  return null;
}

function spawnUnit(side, type, x, y) {
  units.push({
    id: nextId++, side, type, x, y,
    hp: 100, maxHp: 100,
    moved: false, attacked: false, done: false,
  });
}

/* ---------------- Map generation (symmetric, seeded) ---------------- */
function genMap(seed) {
  rng = mulberry32(seed >>> 0);
  const half = Math.ceil(W / 2);
  map = [];
  for (let y = 0; y < H; y++) {
    const row = new Array(W);
    for (let x = 0; x < half; x++) {
      const r = rng();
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
  const placedCities = [];
  for (const side of ['P', 'E']) {
    let placed = 0, guard = 0;
    while (placed < 4 && guard++ < 500) {
      const x = side === 'P' ? Math.floor(rng() * half) : half + Math.floor(rng() * (W - half));
      const y = side === 'P' ? Math.floor(H / 2) + Math.floor(rng() * (H - Math.floor(H / 2)))
                             : Math.floor(rng() * Math.floor(H / 2));
      const t = map[y][x];
      if (t === '.' || t === 'f' || t === '+') {
        if (!placedCities.some(c => c.x === x && c.y === y)) {
          map[y][x] = 'c';
          cityOwner.set(x + ',' + y, side);
          placedCities.push({ x, y });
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
        const d = hexDistance(x, y, hq.x, hq.y);
        if (d <= 4) spots.push({ x, y, d });
      }
    }
    spots.sort((a, b) => a.d - b.d || rng() - 0.5);
    for (const t of startList) {
      const spot = spots.find(s => !units.some(u => u.x === s.x && u.y === s.y));
      if (!spot) continue;
      spawnUnit(side, t, spot.x, spot.y);
    }
  }
}

/* ---------------- Movement (Dijkstra) ---------------- */
function reachable(u) {
  // Set of tile keys the unit can STOP on this turn.
  // Enemy units block; friendly units can be passed through but not stopped on.
  const dist = new Array(W * H).fill(Infinity);
  dist[keyOf(u.x, u.y)] = 0;
  const open = [[u.x, u.y, 0]];
  const mt = UNITS[u.type].moveType;
  const maxMove = UNITS[u.type].move;

  while (open.length) {
    open.sort((a, b) => a[2] - b[2]);
    const [x, y, d] = open.shift();
    if (d > dist[keyOf(x, y)]) continue;
    for (const [nx, ny] of hexNeighbors(x, y)) {
      const c = TERRAIN[map[ny][nx]].cost[mt];
      if (!c) continue; // impassable
      const occ = unitAt(nx, ny);
      if (occ && occ.side !== u.side) continue; // enemies block
      const nd = d + c;
      if (nd > maxMove) continue;
      if (nd < dist[keyOf(nx, ny)]) {
        dist[keyOf(nx, ny)] = nd;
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

/* ---------------- Pathfinding (used to animate moves) ---------------- */
// Cheapest route (list of [x,y] tiles) for a unit to travel from (sx,sy) to
// (tx,ty), using the same blocking rules as reachable(): enemy units block,
// friendly units may be passed through. Returns null if unreachable.
function findPath(sx, sy, tx, ty, moveType, side) {
  if (sx === tx && sy === ty) return [[sx, sy]];
  const dist = new Array(W * H).fill(Infinity);
  const prev = new Array(W * H).fill(-1);
  dist[keyOf(sx, sy)] = 0;
  const open = [[sx, sy, 0]];
  while (open.length) {
    open.sort((a, b) => a[2] - b[2]);
    const [x, y, d] = open.shift();
    if (d > dist[keyOf(x, y)]) continue;
    for (const [nx, ny] of hexNeighbors(x, y)) {
      const c = TERRAIN[map[ny][nx]].cost[moveType];
      if (!c) continue; // impassable
      const occ = unitAt(nx, ny);
      if (occ && occ.side !== side) continue; // enemies block
      const nd = d + c;
      if (nd < dist[keyOf(nx, ny)]) {
        dist[keyOf(nx, ny)] = nd;
        prev[keyOf(nx, ny)] = keyOf(x, y);
        open.push([nx, ny, nd]);
      }
    }
  }
  if (!isFinite(dist[keyOf(tx, ty)])) return null;
  const path = [];
  for (let k = keyOf(tx, ty); k !== -1; k = prev[k]) path.push([k % W, Math.floor(k / W)]);
  path.reverse();
  return path;
}

/* ---------------- Combat ---------------- */
function calcDamage(att, def) {
  const base = DMG[att.type][def.type];
  const terrainDef = TERRAIN[map[def.y][def.x]].def;
  const hpFactor = 0.5 + 0.5 * (att.hp / att.maxHp);
  return Math.max(1, Math.round(base * terrainDef * hpFactor));
}

function inAttackRange(att, def) {
  const d = hexDistance(att.x, att.y, def.x, def.y);
  return d >= 1 && d <= UNITS[att.type].range;
}

// Shared attack resolution (used by both player and AI).
function resolveAttack(att, def) {
  const dmg = calcDamage(att, def);
  const defFromHp = def.hp;
  def.hp -= dmg;
  addLog(`${sideName(att.side)} ${UNITS[att.type].label} hits ${sideName(def.side)} ${UNITS[def.type].label} for ${dmg} dmg.`, att.side);
  addFloater(def.x, def.y, '-' + dmg, att.side === 'P' ? '#ffd24a' : '#ff8a7a');
  combatFx({ kind: 'hit', x: def.x, y: def.y, fromX: att.x, fromY: att.y, side: att.side, unit: def, fromHp: defFromHp });
  att.attacked = true;
  att.done = true; // attacking ends activation

  if (def.hp <= 0) {
    units = units.filter(u => u !== def);
    addLog(`${sideName(def.side)} ${UNITS[def.type].label} destroyed!`, att.side);
    combatFx({ kind: 'kill', x: def.x, y: def.y, side: att.side, unit: def });
    if (selected === def) selected = null;
    return;
  }

  // Counterattack: melee defender strikes back at half damage
  if (def.type !== 'artillery' && hexDistance(def.x, def.y, att.x, att.y) <= UNITS[def.type].range) {
    const counter = Math.max(1, Math.round(calcDamage(def, att) * 0.5));
    const attFromHp = att.hp;
    att.hp -= counter;
    addLog(`${sideName(def.side)} ${UNITS[def.type].label} counters for ${counter} dmg.`, def.side);
    addFloater(att.x, att.y, '-' + counter, def.side === 'P' ? '#ffd24a' : '#ff8a7a');
    combatFx({ kind: 'hit', x: att.x, y: att.y, fromX: def.x, fromY: def.y, side: def.side, unit: att, fromHp: attFromHp });
    if (att.hp <= 0) {
      units = units.filter(u => u !== att);
      addLog(`${sideName(att.side)} ${UNITS[att.type].label} destroyed by counterattack!`, def.side);
      combatFx({ kind: 'kill', x: att.x, y: att.y, side: def.side, unit: att });
      if (selected === att) selected = null;
    }
  }
  checkVictory();
}

/* ---------------- Building ---------------- */
// Returns { ok, msg, x, y } — spawns a unit near the given side's HQ.
function buildUnit(side, type) {
  if (!UNITS[type]) return { ok: false, msg: 'Unknown unit type.' };
  if (sideUnits(side).length >= MAX_UNITS) return { ok: false, msg: 'Unit limit reached (15).' };
  const cost = UNITS[type].cost;
  if (funds[side] < cost) return { ok: false, msg: `Not enough funds ($${cost} needed).` };

  const hqChar = side === 'P' ? 'B' : 'R';
  const hq = findTile(hqChar);
  let spot = null;
  if (hq && !unitAt(hq.x, hq.y)) spot = hq;
  if (!spot && hq) {
    for (const [nx, ny] of hexNeighbors(hq.x, hq.y)) {
      if (passableTile(nx, ny) && !unitAt(nx, ny)) { spot = { x: nx, y: ny }; break; }
    }
  }
  if (!spot) {
    const y0 = side === 'P' ? Math.floor(H / 2) : 0;
    const y1 = side === 'P' ? H : Math.floor(H / 2);
    outer:
    for (let y = y0; y < y1; y++)
      for (let x = 0; x < W; x++)
        if (passableTile(x, y) && !unitAt(x, y)) { spot = { x, y }; break outer; }
  }
  if (!spot) return { ok: false, msg: 'No room to build.' };

  funds[side] -= cost;
  spawnUnit(side, type, spot.x, spot.y);
  const u = units[units.length - 1];
  u.done = true; // new units sit out the turn they're built
  return { ok: true, x: spot.x, y: spot.y, type };
}

function passableTile(x, y) {
  const c = TERRAIN[map[y][x]].cost;
  return c.foot > 0 || c.tire > 0 || c.tread > 0;
}

/* ---------------- Capture ---------------- */
// Capture the tile (x,y) for `side`. Returns 'hq' | 'city' | 'none'.
function captureTile(x, y, side) {
  const t = map[y][x];
  if (t === 'c') {
    const owner = cityOwner.get(x + ',' + y);
    if (owner === side) return 'none';
    cityOwner.set(x + ',' + y, side);
    return 'city';
  }
  // Only the opposing HQ can be captured for a win
  if ((side === 'P' && t === 'R') || (side === 'E' && t === 'B')) {
    gameOver = true;
    endGame(side === 'P');
    return 'hq';
  }
  return 'none';
}

/* ---------------- Turn flow ---------------- */
function startSideTurn(side) {
  for (const u of sideUnits(side)) { u.moved = false; u.attacked = false; u.done = false; }
  const income = ownedCities(side) * CITY_INCOME;
  funds[side] += income;
  // Heal +2 on friendly property
  for (const u of sideUnits(side)) {
    const t = map[u.y][u.x];
    const friendly = (side === 'P' && (t === 'B' || (t === 'c' && cityOwner.get(u.x + ',' + u.y) === 'P')))
                  || (side === 'E' && (t === 'R' || (t === 'c' && cityOwner.get(u.x + ',' + u.y) === 'E')));
    if (friendly && u.hp < u.maxHp) u.hp = Math.min(u.maxHp, u.hp + 2);
  }
  return income;
}

function checkVictory() {
  if (gameOver) return;
  const enemy = sideUnits('E');
  if (enemy.length === 0 && funds.E < UNITS.infantry.cost) {
    gameOver = true;
    endGame(true);
    return;
  }
  if (sideUnits('P').length === 0 && funds.P < UNITS.infantry.cost) {
    gameOver = true;
    endGame(false);
  }
}

/* ---------------- AI ---------------- */
function aiBuild() {
  const order = ['tank', 'artillery', 'mech', 'recon', 'infantry'];
  let guard = 0;
  while (guard++ < 10) {
    if (sideUnits('E').length >= MAX_UNITS) break;
    const affordable = order.filter(t => UNITS[t].cost <= funds.E);
    if (!affordable.length) break;
    affordable.sort((a, b) => UNITS[b].cost - UNITS[a].cost);
    const type = rng() < 0.8 ? affordable[0] : affordable[affordable.length - 1];
    const res = buildUnit('E', type);
    if (!res.ok) break;
    addLog(`Red builds ${UNITS[type].label} at (${res.x},${res.y}).`, 'E');
  }
}

// Decide (without mutating state) what unit u should do on its turn.
// Returns null if the unit is already done, otherwise an action descriptor:
//   { type: 'capture' } | { type: 'attack', tile, target } | { type: 'move', tile } | { type: 'wait' }
// Split from aiExecuteAction so the UI can animate the move before the strike lands.
function aiPlanAction(u) {
  if (u.done) return null;
  const def = UNITS[u.type];

  // 1) Capture: player HQ = instant loss; cities get stolen
  if (def.capturer) {
    const t = map[u.y][u.x];
    const owner = t === 'c' ? cityOwner.get(u.x + ',' + u.y) : null;
    if (t === 'B' || (t === 'c' && owner !== 'E')) return { type: 'capture' };
  }

  // 2) Best attack: consider every reachable tile, pick highest-value target
  const reach = reachable(u);
  const targets = sideUnits('P');
  let best = null;
  for (const k of reach) {
    const tx = k % W, ty = Math.floor(k / W);
    for (const tgt of targets) {
      const d = hexDistance(tx, ty, tgt.x, tgt.y);
      if (d < 1 || d > def.range) continue;
      const dmg = Math.max(1, Math.round(DMG[u.type][tgt.type] * TERRAIN[map[tgt.y][tgt.x]].def * (0.5 + 0.5 * u.hp / u.maxHp)));
      let score = dmg;
      if (tgt.hp <= dmg) score += 500;                          // kill bonus
      score -= hexDistance(tx, ty, u.x, u.y);           // slight preference to stay put
      if (!best || score > best.score) best = { score, tile: { x: tx, y: ty }, target: tgt };
    }
  }
  if (best) return { type: 'attack', tile: best.tile, target: best.target };

  // 3) No attack: move toward nearest player unit (or player HQ)
  let goal = null;
  if (targets.length) {
    let bd = Infinity;
    for (const t of targets) {
      const d = hexDistance(u.x, u.y, t.x, t.y);
      if (d < bd) { bd = d; goal = t; }
    }
  } else {
    goal = findTile('B');
  }
  if (!goal) return { type: 'wait' };

  let bestTile = null, bd = Infinity;
  for (const k of reach) {
    const tx = k % W, ty = Math.floor(k / W);
    const d = hexDistance(tx, ty, goal.x, goal.y);
    if (d < bd) { bd = d; bestTile = { x: tx, y: ty }; }
  }
  if (bestTile && (bestTile.x !== u.x || bestTile.y !== u.y)) return { type: 'move', tile: bestTile };
  return { type: 'wait' };
}

// Apply a previously planned action for unit u (see aiPlanAction).
function aiExecuteAction(u, action) {
  if (!action) return;
  const def = UNITS[u.type];

  if (action.type === 'capture') {
    const res = captureTile(u.x, u.y, 'E');
    if (res === 'hq') {
      u.done = true;
      addLog('Red captures your HQ!', 'E');
    } else if (res === 'city') {
      u.done = true;
      addLog(`Red ${def.label} captures a city at (${u.x},${u.y}).`, 'E');
    }
    return;
  }

  if (action.type === 'attack') {
    u.x = action.tile.x; u.y = action.tile.y;
    resolveAttack(u, action.target);
    u.moved = true; u.done = true;
    return;
  }

  if (action.type === 'move') {
    u.x = action.tile.x; u.y = action.tile.y;
    u.moved = true;
  }
}

// Single unit's whole action (plan + execute). Headless-friendly.
function aiActUnit(u) {
  aiExecuteAction(u, aiPlanAction(u));
}

// Everything except the per-unit loop, so the UI can drive that loop slowly.
function aiBeginTurn() {
  startSideTurn('E');
  aiBuild();
}

function aiTurn() {
  aiBeginTurn();

  for (const u of sideUnits('E')) {
    if (gameOver) break;
    aiActUnit(u);
  }

  checkVictory();
}

/* ---------------- Headless-safe UI hooks ----------------
 * The pure logic calls these; they are wired to real DOM functions inside
 * initUI() (browser only). In Node they stay null, so logic runs headless. */
const uiHooks = { addLog: null, floater: null, endGame: null, hint: null, combat: null };
function addLog(text, kind) { if (uiHooks.addLog) uiHooks.addLog(text, kind); }
function addFloater(x, y, text, color) { if (uiHooks.floater) uiHooks.floater(x, y, text, color); }
function endGame(won) { if (uiHooks.endGame) uiHooks.endGame(won); }
function showHint(text) { if (uiHooks.hint) uiHooks.hint(text); }
function combatFx(evt) { if (uiHooks.combat) uiHooks.combat(evt); }

/* ---------------- Node test exports ---------------- */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    genMap, reachable, unitAt, buildUnit, resolveAttack, aiTurn, aiBeginTurn, aiPlanAction, aiExecuteAction, aiActUnit, findPath, startSideTurn,
    checkVictory, findTile, spawnUnit, calcDamage, inAttackRange, ownedCities, captureTile,
    getUnits: () => units, getMap: () => map, getFunds: () => funds,
    getCityOwner: () => cityOwner, getSelected: () => selected,
    setSelected: u => { selected = u; },
    getGameOver: () => gameOver, getTurn: () => turn,
    setTurn: t => { turn = t; },
    W, H, UNITS, TERRAIN, DMG, SPRITES, SPRITE_PALETTES,
    CANVAS_W, CANVAS_H, HEX_R, HEX_S, HEX_VSTEP,
    hexDistance, hexNeighbors, hexCenter, pixelToHex, offsetToCube,
  };
}

/* =====================================================================
 * BROWSER UI
 * ===================================================================== */
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initUI);
  else initUI();
}

function initUI() {
  const canvas = document.getElementById('map');
  const ctx = canvas.getContext('2d');
  const mapWrap = document.getElementById('mapwrap');
  const tooltip = document.getElementById('tooltip');
  const overlay = document.getElementById('overlay');
  const overlayText = document.getElementById('overlaytext');
  const logEl = document.getElementById('log');
  const hintEl = document.getElementById('hint');
  const turnEl = document.getElementById('turn');
  const fundsEl = document.getElementById('funds');
  const incomeEl = document.getElementById('income');
  const phaseEl = document.getElementById('phase');
  const unitCard = document.getElementById('unitcard');
  const seedInput = document.getElementById('seed');

  const btnEnd = document.getElementById('btn-end');
  const btnCapture = document.getElementById('btn-capture');
  const btnWait = document.getElementById('btn-wait');
  const btnNew = document.getElementById('newgame');
  const buildBtns = {};
  const buildBox = document.getElementById('buildbtns');

  let selReach = new Set();   // reachable tiles for selected unit
  let hover = null;           // {x,y}
  let busy = false;           // input locked (AI turn / game over)
  let hintTimer = null;

  /* ----- Movement animation -----
   * Game state is always final the instant a move/attack happens; these bits
   * only control where units are *drawn* while the slide animation plays, so
   * nothing about the rules depends on the animation finishing. */
  const SLIDE_MS = 170;        // per hex while Red units slide during their turn
  const PLAYER_SLIDE_MS = 140; // per hex for the player's own move (non-blocking)
  const BEAT_MS = 320;         // pause after each Red unit finishes acting
  const visualPos = new Map(); // unitId -> {px, py} pixel override while sliding
  let animGen = 0;             // bumped by New Game to cancel in-flight animations
  let skipRequested = false;   // player pressed a key during Red's turn: fast-forward
  let focusUnit = null;        // unit currently acting (drawn with a gold ring)

  function drawPosOf(u) {
    const vp = visualPos.get(u.id);
    return vp ? { x: vp.px, y: vp.py } : hexCenter(u.x, u.y);
  }

  const sleep = ms => new Promise(res => setTimeout(res, ms));

  // Slide unit u along a list of hex tiles (purely visual). Resolves when the
  // slide ends, or immediately if cancelled / skipped.
  function slideUnitVisual(u, path, msPerHex) {
    return new Promise(resolve => {
      const gen = animGen;
      u._slideGen = (u._slideGen || 0) + 1;
      const myGen = u._slideGen;
      const cancelled = () => myGen !== u._slideGen || gen !== animGen;
      if (!path || path.length < 2 || skipRequested) {
        visualPos.delete(u.id);
        resolve();
        return;
      }
      const centers = path.map(([x, y]) => hexCenter(x, y));
      const legs = centers.length - 1;
      const dur = Math.max(1, legs * msPerHex);
      const t0 = performance.now();
      const tick = () => {
        if (cancelled()) { resolve(); return; }
        const t = skipRequested ? 1 : Math.min(1, (performance.now() - t0) / dur);
        const f = t * legs;
        const i = Math.min(legs - 1, Math.floor(f));
        const frac = f - i;
        const a = centers[i], b = centers[i + 1];
        visualPos.set(u.id, { px: a.x + (b.x - a.x) * frac, py: a.y + (b.y - a.y) * frac });
        draw();
        if (t < 1) requestAnimationFrame(tick);
        else {
          visualPos.delete(u.id);
          draw();
          resolve();
        }
      };
      requestAnimationFrame(tick);
    });
  }

  /* ----- Combat FX -----
   * Purely cosmetic layer above the rules: spark bursts, impact rings,
   * attack slashes, screen shake, hit flashes and "ghost" HP trails.
   * Everything is timestamp-based and self-expiring, so it can never
   * affect game state or leak between games. */
  const fxParts = [];   // sparks: {x, y, vx, vy, born, life, color, size}
  const fxRings = [];   // impact rings: {x, y, born, life, color, r1}
  const fxSlashes = []; // attack streaks: {x1, y1, x2, y2, born, life, color}
  let fxShakeUntil = 0; // screen-shake deadline (ms)
  let fxShakeMag = 0;   // current shake amplitude (px)
  let fxLoopId = null;   // active rAF loop handle (null = stopped)

  function spawnSparks(x, y, n, color, speed) {
    if (fxParts.length > 600) return; // hard cap: fast-forward can fire many attacks at once
    const now = performance.now();
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.35 + Math.random() * 0.85);
      fxParts.push({
        x, y,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        born: now, life: 320 + Math.random() * 330,
        color, size: 1.5 + Math.random() * 2,
      });
    }
  }

  function addShake(mag, ms) {
    const now = performance.now();
    fxShakeUntil = Math.max(fxShakeUntil, now + ms);
    fxShakeMag = Math.max(fxShakeMag, mag);
  }

  // Called by the shared combat logic (resolveAttack) via uiHooks.combat.
  function uiCombatFx(evt) {
    const now = performance.now();
    const c = hexCenter(evt.x, evt.y);
    if (evt.unit) {
      evt.unit._flashUntil = now + 200; // white flash + jitter on the struck unit
      if (evt.fromHp !== undefined) {
        const ghost = evt.unit._ghostHp;
        evt.unit._ghostHp = ghost === undefined ? evt.fromHp : Math.max(ghost, evt.fromHp);
      }
    }
    if (evt.kind === 'hit') {
      spawnSparks(c.x, c.y, 10, '#ffd24a', 2.4);
      spawnSparks(c.x, c.y, 6, '#ffffff', 1.5);
      fxRings.push({ x: c.x, y: c.y, born: now, life: 320, color: 'rgba(255,214,90,0.95)', r1: HEX_R * 1.25 });
      const a = hexCenter(evt.fromX, evt.fromY);
      fxSlashes.push({ x1: a.x, y1: a.y, x2: c.x, y2: c.y, born: now, life: 240, color: evt.side === 'P' ? '#bfe3ff' : '#ffb3a3' });
      addShake(2, 130);
    } else { // kill: explosion
      spawnSparks(c.x, c.y, 24, '#ff8a5a', 3.4);
      spawnSparks(c.x, c.y, 14, '#ffd24a', 2.6);
      spawnSparks(c.x, c.y, 8, '#ffffff', 1.8);
      fxRings.push({ x: c.x, y: c.y, born: now, life: 500, color: 'rgba(255,110,70,0.95)', r1: HEX_R * 2.0 });
      fxRings.push({ x: c.x, y: c.y, born: now, life: 360, color: 'rgba(255,255,255,0.9)', r1: HEX_R * 1.3 });
      addShake(5, 280);
    }
    ensureFxLoop();
  }

  function fxAnyActive(now) {
    if (fxParts.length || fxRings.length || fxSlashes.length) return true;
    if (now < fxShakeUntil) return true;
    for (const u of units) {
      if (u._ghostHp !== undefined && Math.abs(u._ghostHp - u.hp) >= 0.5) return true;
    }
    return false;
  }

  function fxTick() {
    const now = performance.now();
    if (now >= fxShakeUntil) fxShakeMag = 0;
    // move sparks
    for (let i = fxParts.length - 1; i >= 0; i--) {
      const p = fxParts[i];
      if (now - p.born >= p.life) { fxParts.splice(i, 1); continue; }
      p.x += p.vx; p.y += p.vy;
      p.vx *= 0.92; p.vy *= 0.92;
    }
    // expire rings / slashes
    for (let i = fxRings.length - 1; i >= 0; i--) if (now - fxRings[i].born >= fxRings[i].life) fxRings.splice(i, 1);
    for (let i = fxSlashes.length - 1; i >= 0; i--) if (now - fxSlashes[i].born >= fxSlashes[i].life) fxSlashes.splice(i, 1);
    // drain ghost-HP trails toward the real HP
    for (const u of units) {
      if (u._ghostHp === undefined) u._ghostHp = u.hp;
      else if (u._ghostHp !== u.hp) {
        u._ghostHp += (u.hp - u._ghostHp) * 0.15;
        if (Math.abs(u._ghostHp - u.hp) < 0.5) u._ghostHp = u.hp;
      }
    }
    draw();
    if (fxAnyActive(performance.now())) fxLoopId = requestAnimationFrame(fxTick);
    else { fxLoopId = null; draw(); }
  }

  function ensureFxLoop() {
    if (fxLoopId === null) fxLoopId = requestAnimationFrame(fxTick);
  }

  function drawFx(now) {
    // attack slashes: jittery streak from attacker to target
    for (const s of fxSlashes) {
      const t = Math.min(1, Math.max(0, (now - s.born) / s.life));
      if (t >= 1) continue;
      ctx.globalAlpha = 1 - t;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 1 + 2.5 * (1 - t);
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo((s.x1 + s.x2) / 2 + (Math.random() * 8 - 4), (s.y1 + s.y2) / 2 + (Math.random() * 8 - 4));
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
    }
    // impact rings: expanding circles that fade out
    for (const r of fxRings) {
      const t = Math.min(1, Math.max(0, (now - r.born) / r.life));
      if (t >= 1) continue;
      ctx.globalAlpha = (1 - t) * (1 - t);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 1.5 + 2.5 * (1 - t);
      ctx.beginPath();
      ctx.arc(r.x, r.y, 3 + (r.r1 - 3) * t, 0, Math.PI * 2);
      ctx.stroke();
    }
    // sparks
    for (const p of fxParts) {
      const t = Math.min(1, Math.max(0, (now - p.born) / p.life));
      ctx.globalAlpha = 1 - t;
      ctx.fillStyle = p.color;
      const s = p.size * (1 - t * 0.5);
      ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
  }

  function clearFx() {
    fxParts.length = 0;
    fxRings.length = 0;
    fxSlashes.length = 0;
    fxShakeUntil = 0;
    fxShakeMag = 0;
  }

  // Drive Red's turn one unit at a time: slide in, strike on arrival, brief
  // beat, next unit. Any key / click on the overlay fast-forwards the rest.
  async function runAiTurnAnimated() {
    busy = true;
    skipRequested = false;
    const gen = animGen;
    phaseEl.textContent = 'Red is moving…';
    overlayText.textContent = 'RED TURN';
    overlay.classList.remove('hidden');
    showHint('Press any key to skip Red’s turn');
    updateUI(); draw();

    aiBeginTurn(); // income, healing, Red builds
    const actors = sideUnits('E').filter(u => !u.done);

    for (let i = 0; i < actors.length; i++) {
      if (gen !== animGen) return; // New Game happened — abort silently
      if (gameOver) break;
      if (skipRequested) {
        // Fast-forward the rest of Red's turn instantly.
        while (i < actors.length) {
          if (gen !== animGen) return;
          if (gameOver) break;
          aiActUnit(actors[i++]);
        }
        break;
      }
      const u = actors[i];
      focusUnit = u;
      const plan = aiPlanAction(u);
      const from = { x: u.x, y: u.y };
      if (plan && plan.type === 'attack') {
        // Slide the attacker into position first, then let the strike land.
        const path = findPath(from.x, from.y, plan.tile.x, plan.tile.y, UNITS[u.type].moveType, u.side);
        await slideUnitVisual(u, path, SLIDE_MS);
        if (gen !== animGen) return; // New Game happened mid-slide
        aiExecuteAction(u, plan);
      } else {
        aiExecuteAction(u, plan);
        if (units.includes(u) && (u.x !== from.x || u.y !== from.y)) {
          const path = findPath(from.x, from.y, u.x, u.y, UNITS[u.type].moveType, u.side);
          await slideUnitVisual(u, path, SLIDE_MS);
        }
      }
      if (!skipRequested) await sleep(BEAT_MS);
      focusUnit = null;
    }
    focusUnit = null;
    finishAiTurn();
  }

  function finishAiTurn() {
    visualPos.clear();
    if (!gameOver) overlay.classList.add('hidden'); // keep the victory/defeat screen if the game ended
    busy = false;
    skipRequested = false;
    if (!gameOver) {
      turn++;
      const income = startSideTurn('P');
      addLog(`— Turn ${turn}: your move. Income +$${income} (total $${funds.P}) —`, 'sys');
      checkVictory();
    }
    phaseEl.textContent = gameOver ? 'Game over' : 'Your turn';
    updateUI(); draw();
  }

  /* ----- Build buttons ----- */
  for (const type of UNIT_ORDER) {
    const b = document.createElement('button');
    b.className = 'buildbtn';
    b.innerHTML = `<span class="bname">${UNITS[type].label}</span><span class="bcost">$${UNITS[type].cost}</span>`;
    b.title = UNITS[type].desc;
    b.addEventListener('click', () => {
      if (busy || gameOver) return;
      const res = buildUnit('P', type);
      if (!res.ok) { showHint(res.msg); return; }
      addLog(`Built ${UNITS[type].label} at (${res.x},${res.y}).`, 'P');
      updateUI(); draw();
    });
    buildBox.appendChild(b);
    buildBtns[type] = b;
  }

  /* ----- Canvas sizing ----- */
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;

  function tileFromEvent(e) {
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / rect.width;
    const sy = canvas.height / rect.height;
    return pixelToHex((e.clientX - rect.left) * sx, (e.clientY - rect.top) * sy);
  }

  /* ----- Input ----- */
  canvas.addEventListener('click', e => {
    if (busy || gameOver) return;
    const t = tileFromEvent(e);
    if (!t) return;
    const u = unitAt(t.x, t.y);

    if (u && u.side === 'P') { selectUnit(u); return; }

    if (selected) {
      if (u && u.side === 'E') { tryAttack(u); return; }
      if (!u) { tryMove(t.x, t.y); return; }
    }
    // Clicked empty/unreachable tile with nothing selected: just inspect
    if (!selected) { selectUnit(null); }
  });

  canvas.addEventListener('contextmenu', e => { e.preventDefault(); selectUnit(null); });

  canvas.addEventListener('mousemove', e => {
    const t = tileFromEvent(e);
    if (!t) { hover = null; tooltip.classList.add('hidden'); draw(); return; }
    if (!hover || hover.x !== t.x || hover.y !== t.y) { hover = t; draw(); }
    updateTooltip(e);
  });

  canvas.addEventListener('mouseleave', () => { hover = null; tooltip.classList.add('hidden'); draw(); });

  document.addEventListener('keydown', e => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (busy && !gameOver) { skipRequested = true; return; }
    if (e.key === 'Escape') selectUnit(null);
    else if (e.key === 'e' || e.key === 'E') btnEnd.click();
  });

  overlay.addEventListener('click', () => { if (busy) skipRequested = true; });

  btnEnd.addEventListener('click', endPlayerTurn);
  btnWait.addEventListener('click', () => {
    if (busy || gameOver || !selected) return;
    selected.done = true;
    showHint(`${UNITS[selected.type].label} waits.`);
    updateUI(); draw();
  });
  btnCapture.addEventListener('click', () => {
    if (busy || gameOver || !selected) return;
    playerCapture();
  });
  btnNew.addEventListener('click', newGame);

  /* ----- Player actions ----- */
  function selectUnit(u) {
    selected = u || null;
    selReach = selected ? reachable(selected) : new Set();
    updateUI(); draw();
    if (selected && !selected.done && !selected.moved) startPulse();
  }

  function tryMove(x, y) {
    if (!selected) return;
    if (selected.done || selected.moved) { showHint('That unit already moved this turn.'); return; }
    if (unitAt(x, y)) { showHint('Tile is occupied.'); return; }
    if (!selReach.has(keyOf(x, y))) { showHint('Out of movement range.'); return; }
    const from = { x: selected.x, y: selected.y };
    selected.x = x; selected.y = y;
    selected.moved = true;
    selReach = new Set(); // moved: no further moves this turn
    updateUI(); draw();
    // Visual slide (non-blocking — game state is already final).
    const path = findPath(from.x, from.y, x, y, UNITS[selected.type].moveType, selected.side);
    slideUnitVisual(selected, path, PLAYER_SLIDE_MS).catch(() => {});
  }

  function tryAttack(target) {
    if (!selected) return;
    if (selected.done || selected.attacked) { showHint('That unit already attacked.'); return; }
    if (selected.type === 'artillery' && selected.moved) { showHint('Artillery cannot fire after moving.'); return; }
    if (!inAttackRange(selected, target)) { showHint('Target out of range.'); return; }
    resolveAttack(selected, target);
    selReach = new Set();
    updateUI(); draw();
  }

  function playerCapture() {
    const u = selected;
    if (!u) return;
    if (!UNITS[u.type].capturer) { showHint(`${UNITS[u.type].label} cannot capture.`); return; }
    if (u.done) { showHint('That unit already acted.'); return; }
    const t = map[u.y][u.x];
    if (t !== 'c' && t !== 'R') { showHint('Nothing to capture here.'); return; }
    const res = captureTile(u.x, u.y, 'P');
    if (res === 'city') {
      u.done = true;
      addLog(`City captured at (${u.x},${u.y})! (+$${CITY_INCOME}/turn)`, 'P');
      updateUI(); draw();
    } else if (res === 'hq') {
      u.done = true;
      // endGame already triggered victory overlay via captureTile
    } else {
      showHint('You already own this city.');
    }
  }

  function endPlayerTurn() {
    if (busy || gameOver) return;
    selected = null;
    selReach = new Set();
    runAiTurnAnimated().catch(err => { console.error(err); finishAiTurn(); });
  }

  function newGame() {
    const seedText = String(seedInput.value || '').trim();
    const seed = /^\d+$/.test(seedText) ? parseInt(seedText, 10) : (Date.now() & 0xffffff);
    seedInput.value = seed;
    animGen++; // cancel any in-flight animations
    visualPos.clear();
    clearFx();
    focusUnit = null;
    skipRequested = false;
    units = [];
    cityOwner = new Map();
    funds = { P: START_FUNDS, E: START_FUNDS };
    turn = 1;
    nextId = 1;
    selected = null;
    gameOver = false;
    busy = false;
    selReach = new Set();
    logEl.innerHTML = '';
    overlay.classList.add('hidden');
    genMap(seed);
    const income = startSideTurn('P');
    addLog(`New game (seed ${seed}). Your turn — income +$${income}.`, 'sys');
    phaseEl.textContent = 'Your turn';
    updateUI(); draw();
  }

  /* ----- UI updates ----- */
  function updateUI() {
    turnEl.textContent = turn;
    fundsEl.textContent = '$' + funds.P;
    incomeEl.textContent = '$' + (ownedCities('P') * CITY_INCOME);

    for (const type of UNIT_ORDER) {
      const b = buildBtns[type];
      b.disabled = busy || gameOver || funds.P < UNITS[type].cost || sideUnits('P').length >= MAX_UNITS;
    }

    btnEnd.disabled = busy || gameOver;
    btnWait.disabled = busy || gameOver || !selected || selected.done;
    const capturable = selected && !selected.done && UNITS[selected.type].capturer &&
      (map[selected.y][selected.x] === 'R' ||
       (map[selected.y][selected.x] === 'c' && cityOwner.get(selected.x + ',' + selected.y) !== 'P'));
    btnCapture.disabled = busy || gameOver || !capturable;

    // Selected unit card
    if (selected) {
      unitCard.classList.remove('hidden');
      const u = selected;
      const def = UNITS[u.type];
      const status = u.done ? 'done' : (u.moved ? 'moved' : 'ready');
      unitCard.innerHTML = `
        <div class="uc-head">
          <canvas class="uc-icon" width="24" height="24"></canvas>
          <span class="uc-name">${def.label} <em>#${u.id}</em></span>
          <span class="uc-status ${status}">${status}</span>
        </div>
        <div class="hpbar"><div class="hpfill" style="width:${u.hp}%"></div><span>${u.hp}/100</span></div>
        <div class="uc-meta">move ${def.move} (${def.moveType}) · range ${def.range} · ${TERRAIN[map[u.y][u.x]].name}${UNITS[u.type].capturer ? ' · captures' : ''}</div>`;
      paintUnitIcon(unitCard.querySelector('canvas.uc-icon'), u.type, u.side);
    } else {
      unitCard.classList.add('hidden');
    }
  }

  function updateTooltip(e) {
    if (!hover) { tooltip.classList.add('hidden'); return; }
    const { x, y } = hover;
    const t = map[y][x];
    let html = `<b>${TERRAIN[t].name}</b> (${x},${y})`;
    const u = unitAt(x, y);
    if (u) {
      const def = UNITS[u.type];
      html += `<br>${sideName(u.side)} ${def.label} — HP ${u.hp}/100`;
      if (selected && selected.side === 'P' && u.side === 'E' && !selected.done && !selected.attacked) {
        const preview = selected.type === 'artillery' && selected.moved ? null : calcDamagePreview(selected, u);
        if (preview !== null) html += `<br><span class="dmg">Your ${UNITS[selected.type].label} would deal ~${preview}% dmg</span>`;
      }
    }
    tooltip.innerHTML = html;
    tooltip.classList.remove('hidden');
    const wrapRect = mapWrap.getBoundingClientRect();
    let tx = e.clientX - wrapRect.left + 14;
    let ty = e.clientY - wrapRect.top + 14;
    tooltip.style.left = tx + 'px';
    tooltip.style.top = ty + 'px';
    // keep inside wrap
    requestAnimationFrame(() => {
      const tr = tooltip.getBoundingClientRect();
      if (tr.right > wrapRect.right) tooltip.style.left = (tx - tr.width - 28) + 'px';
      if (tr.bottom > wrapRect.bottom) tooltip.style.top = (ty - tr.height - 28) + 'px';
    });
  }

  function calcDamagePreview(att, def) {
    if (!inAttackRange(att, def)) return null;
    return calcDamage(att, def);
  }

  function uiAddLog(text, kind) {
    const div = document.createElement('div');
    div.className = 'logline ' + (kind || '');
    div.textContent = text;
    logEl.appendChild(div);
    while (logEl.childElementCount > 200) logEl.removeChild(logEl.firstChild);
    logEl.scrollTop = logEl.scrollHeight;
  }

  function uiFloater(x, y, text, color) {
    const el = document.createElement('div');
    el.className = 'floater';
    el.textContent = text;
    el.style.color = color;
    const c = hexCenter(x, y);
    el.style.left = c.x + 'px';
    el.style.top = c.y + 'px';
    mapWrap.appendChild(el);
    setTimeout(() => el.remove(), 950);
  }

  function uiEndGame(won) {
    overlayText.textContent = won ? 'VICTORY!' : 'DEFEAT';
    overlayText.className = won ? 'win' : 'lose';
    overlay.classList.remove('hidden');
    phaseEl.textContent = won ? 'Victory!' : 'Defeat';
    addLog(won ? '*** VICTORY — the Red HQ is yours! ***' : '*** DEFEAT — your army is broken. ***', 'sys');
    updateUI(); draw();
  }

  function uiHint(text) {
    hintEl.textContent = text;
    hintEl.classList.add('show');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => hintEl.classList.remove('show'), 1800);
  }

  /* ----- Drawing ----- */
  const COLORS = {
    '.': '#8fbf5a',
    '+': '#d8cfa8',
    'f': '#3f7d3a',
    '^': '#a98963',
    '~': '#3f7fc1',
    'c': '#e6c766',
    'B': '#2e86de',
    'R': '#e05545',
  };

  function hexPath(cx, cy, r) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 180 * (60 * i - 90);
      const px = cx + r * Math.cos(a);
      const py = cy + r * Math.sin(a);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  // Pulsing movement-range glow; animates only while a unit with moves left is selected.
  let pulse = 0;
  let animId = null;
  function startPulse() {
    if (animId !== null) return;
    const tick = (t) => {
      pulse = 0.5 + 0.5 * Math.sin((t || 0) / 300);
      draw();
      if (selected && !selected.done && !selected.moved && !gameOver) {
        animId = requestAnimationFrame(tick);
      } else {
        animId = null;
        pulse = 0;
        draw();
      }
    };
    animId = requestAnimationFrame(tick);
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // screen shake (combat FX): offset the whole battlefield briefly
    const now = performance.now();
    const shaking = now < fxShakeUntil;
    if (shaking) {
      const k = Math.min(1, (fxShakeUntil - now) / 180);
      ctx.save();
      ctx.translate((Math.random() * 2 - 1) * fxShakeMag * k, (Math.random() * 2 - 1) * fxShakeMag * k);
    }

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        drawTile(x, y);
      }
    }

    // Movement range: strong pulsing cyan glow on every hex the unit can reach.
    if (selected && !selected.done && !selected.moved) {
      const a = 0.22 + 0.24 * pulse;
      ctx.fillStyle = `rgba(0,215,255,${a})`;
      ctx.strokeStyle = `rgba(170,246,255,${0.45 + 0.5 * pulse})`;
      ctx.lineWidth = 2;
      for (const k of selReach) {
        const x = k % W, y = Math.floor(k / W);
        if (x === selected.x && y === selected.y) continue;
        const c = hexCenter(x, y);
        hexPath(c.x, c.y, HEX_R);
        ctx.fill();
        ctx.stroke();
      }
    }

    // hover highlight
    if (hover) {
      const c = hexCenter(hover.x, hover.y);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 2;
      hexPath(c.x, c.y, HEX_R - 1);
      ctx.stroke();
    }

    // attackable enemies get a red ring when a unit is selected
    if (selected && !selected.done && !selected.attacked) {
      for (const u of sideUnits('E')) {
        if (inAttackRange(selected, u)) {
          const c = hexCenter(u.x, u.y);
          ctx.strokeStyle = '#ff5544';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(c.x, c.y, HEX_R * 0.72, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    // selection ring
    if (selected) {
      const c = drawPosOf(selected);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      hexPath(c.x, c.y, HEX_R - 1);
      ctx.stroke();
    }

    // gold ring around the unit currently acting (Red's turn)
    if (focusUnit && units.includes(focusUnit)) {
      const c = drawPosOf(focusUnit);
      ctx.strokeStyle = '#ffd24a';
      ctx.lineWidth = 3;
      hexPath(c.x, c.y, HEX_R - 1);
      ctx.stroke();
    }

    // units on top
    for (const u of units) drawUnit(u);

    // combat particles / rings / slashes above everything
    drawFx(now);

    if (shaking) ctx.restore();
  }

  function drawTile(x, y) {
    const t = map[y][x];
    const c = hexCenter(x, y);
    const cx = c.x, cy = c.y;
    const R = HEX_R;

    ctx.save();

    // hex body
    ctx.fillStyle = COLORS[t] || '#000';
    hexPath(cx, cy, R);
    ctx.fill();

    // subtle checker for readability
    if ((x + y) % 2 === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      hexPath(cx, cy, R);
      ctx.fill();
    }

    if (t === 'f') {
      // trees
      ctx.fillStyle = '#2c5e2a';
      for (const [ox, oy] of [[-9, 3], [0, -6], [9, 3]]) {
        ctx.beginPath();
        ctx.moveTo(cx + ox - 5, cy + oy + 4);
        ctx.lineTo(cx + ox, cy + oy - 5);
        ctx.lineTo(cx + ox + 5, cy + oy + 4);
        ctx.closePath();
        ctx.fill();
      }
    } else if (t === '^') {
      // mountain
      ctx.fillStyle = '#7d6547';
      ctx.beginPath();
      ctx.moveTo(cx - 13, cy + 9);
      ctx.lineTo(cx, cy - 11);
      ctx.lineTo(cx + 13, cy + 9);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#f4f0e6';
      ctx.beginPath();
      ctx.moveTo(cx - 5, cy - 3);
      ctx.lineTo(cx, cy - 11);
      ctx.lineTo(cx + 5, cy - 3);
      ctx.closePath();
      ctx.fill();
    } else if (t === '~') {
      // sea waves
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - 11, cy - 3);
      ctx.quadraticCurveTo(cx - 5, cy - 8, cx, cy - 3);
      ctx.quadraticCurveTo(cx + 5, cy + 2, cx + 11, cy - 3);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 11, cy + 6);
      ctx.quadraticCurveTo(cx - 5, cy + 1, cx, cy + 6);
      ctx.quadraticCurveTo(cx + 5, cy + 11, cx + 11, cy + 6);
      ctx.stroke();
    } else if (t === '+') {
      // road: dashed line across the hex
      ctx.strokeStyle = 'rgba(120,105,70,0.6)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(cx - HEX_S / 2, cy);
      ctx.lineTo(cx + HEX_S / 2, cy);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (t === 'c') {
      // city building
      const owner = cityOwner.get(x + ',' + y);
      ctx.fillStyle = owner === 'P' ? '#2e86de' : owner === 'E' ? '#e05545' : '#c9b25c';
      ctx.fillRect(cx - 9, cy - 3, 18, 13);
      ctx.beginPath();
      ctx.moveTo(cx - 11, cy - 3);
      ctx.lineTo(cx, cy - 12);
      ctx.lineTo(cx + 11, cy - 3);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillRect(cx - 6, cy + 1, 4, 5);
      ctx.fillRect(cx + 2, cy + 1, 4, 5);
    } else if (t === 'B' || t === 'R') {
      // HQ flag
      const col = t === 'B' ? '#1d5fa8' : '#a83226';
      ctx.fillStyle = col;
      ctx.fillRect(cx - 8, cy - 12, 3, 24);
      ctx.beginPath();
      ctx.moveTo(cx - 5, cy - 12);
      ctx.lineTo(cx + 12, cy - 7);
      ctx.lineTo(cx - 5, cy - 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.font = 'bold 10px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('HQ', cx, cy + 9);
    }

    // hex border
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = 1;
    hexPath(cx, cy, R);
    ctx.stroke();

    ctx.restore();
  }

  /* ----- Pixel sprite rendering (16-bit style) -----
   * Each sprite grid is pre-rendered once into a tiny offscreen canvas
   * (each grid pixel becomes a scale×scale block) and blitted with
   * drawImage — crisp, cheap, and shim-tolerant in the DOM tests. */
  const SPRITE_SCALE = 2;
  const spriteCache = new Map();

  function buildSpriteCanvas(rows, pal, forceWhite) {
    const h = rows.length, w = rows[0].length;
    const cv = document.createElement('canvas');
    cv.width = w * SPRITE_SCALE;
    cv.height = h * SPRITE_SCALE;
    const c = cv.getContext('2d');
    for (let y = 0; y < h; y++) {
      const row = rows[y];
      for (let x = 0; x < w; x++) {
        const ch = row[x];
        if (ch === '.') continue;
        c.fillStyle = forceWhite ? '#ffffff' : (pal[ch] || '#fff');
        c.fillRect(x * SPRITE_SCALE, y * SPRITE_SCALE, SPRITE_SCALE, SPRITE_SCALE);
      }
    }
    return cv;
  }

  function spriteFor(type, side, flash) {
    const key = type + ':' + side + (flash ? ':f' : '');
    let cv = spriteCache.get(key);
    if (!cv) {
      cv = buildSpriteCanvas(SPRITES[type], SPRITE_PALETTES[side], !!flash);
      spriteCache.set(key, cv);
    }
    return cv;
  }

  function paintUnitIcon(canvas, type, side) {
    if (!canvas || !canvas.getContext) return;
    const ic = canvas.getContext('2d');
    if (!ic || !ic.drawImage) return;
    ic.imageSmoothingEnabled = false;
    const spr = spriteFor(type, side, false);
    const w = canvas.width || spr.width, h = canvas.height || spr.height;
    ic.clearRect(0, 0, w, h);
    ic.drawImage(spr, Math.round((w - spr.width) / 2), Math.round((h - spr.height) / 2));
  }

  function drawUnit(u) {
    const c = drawPosOf(u);
    const now = performance.now();
    const flashing = u._flashUntil !== undefined && now < u._flashUntil;
    let cx = c.x, cy = c.y;
    if (flashing) { cx += Math.random() * 4 - 2; cy += Math.random() * 4 - 2; }

    const spr = spriteFor(u.type, u.side, flashing);

    ctx.save();
    if (u.done) ctx.globalAlpha = 0.45;
    ctx.drawImage(spr, Math.round(cx - spr.width / 2), Math.round(cy - spr.height / 2));
    ctx.restore();

    // HP bar — always visible so health changes are easy to spot.
    // A white "ghost" segment shows recently lost HP and drains away.
    const bw = 26;
    const bx = Math.round(cx) - bw / 2;
    const by = Math.round(cy) + spr.height / 2 + 3;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(bx, by, bw, 4);
    const ghost = u._ghostHp;
    if (ghost !== undefined && ghost > u.hp) {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillRect(bx + bw * (u.hp / u.maxHp), by, bw * ((ghost - u.hp) / u.maxHp), 4);
    }
    ctx.fillStyle = u.hp > 50 ? '#5ad45a' : u.hp > 25 ? '#e6c12e' : '#e05545';
    ctx.fillRect(bx, by, bw * (u.hp / u.maxHp), 4);
  }

  /* ----- Boot ----- */
  uiHooks.addLog = uiAddLog;
  uiHooks.floater = uiFloater;
  uiHooks.endGame = uiEndGame;
  uiHooks.hint = uiHint;
  uiHooks.combat = uiCombatFx;
  newGame();
}