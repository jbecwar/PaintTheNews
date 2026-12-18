'use strict';
/* DOM-shim smoke test: runs the real browser UI code (initUI + event flow)
 * under a minimal fake DOM/canvas to catch wiring errors without a browser. */
const assert = require('assert');

// ---- Minimal canvas 2D context stub ----
function makeCtx() {
  const noop = () => {};
  return new Proxy({}, {
    get(t, prop) {
      if (prop === 'canvas') return null;
      // properties that get set (fillStyle etc.) just store; methods are noops
      return typeof prop === 'string' ? (t[prop] !== undefined ? t[prop] : noop) : undefined;
    },
    set(t, prop, val) { t[prop] = val; return true; },
  });
}

// ---- Minimal element stub ----
let idCounter = 0;
function makeEl(tag, id) {
  const el = {
    tagName: (tag || 'div').toUpperCase(),
    id: id || ('el' + (idCounter++)),
    children: [],
    style: {},
    dataset: {},
    _classes: new Set(),
    value: '',
    title: '',
    disabled: false,
    _listeners: {},
    get classList() {
      const self = this;
      return {
        add: c => self._classes.add(c),
        remove: c => self._classes.delete(c),
        contains: c => self._classes.has(c),
      };
    },
    set className(v) { this._classes = new Set(String(v).split(/\s+/).filter(Boolean)); },
    get className() { return [...this._classes].join(' '); },
    set textContent(v) { this._text = v; },
    get textContent() { return this._text || ''; },
    set innerHTML(v) { this._html = v; this.children = []; },
    get innerHTML() { return this._html || ''; },
    appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
    removeChild(c) { this.children = this.children.filter(x => x !== c); return c; },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    dispatch(type, ev) { (this._listeners[type] || []).forEach(fn => fn(ev || {})); },
    getBoundingClientRect() { return { left: 0, top: 0, right: 800, bottom: 480, width: 800, height: 480 }; },
    getContext() { return makeCtx(); },
    focus() {},
    querySelector() { return makeEl('div'); },
  };
  return el;
}

// ---- document / window stubs ----
const byId = {};
global.document = {
  readyState: 'complete',
  getElementById(id) { return byId[id] || (byId[id] = makeEl(id === 'map' ? 'canvas' : 'div', id)); },
  createElement(tag) { return makeEl(tag); },
  addEventListener() {},
  body: makeEl('body'),
};
global.window = global;
global.requestAnimationFrame = fn => setTimeout(fn, 0);
// Node already has setTimeout/clearTimeout.

// ---- Load the game (document is defined => initUI runs) ----
const G = require('./browser/game.js');

let passed = 0, failed = 0;
function ok(name, fn) {
  try { fn(); passed++; console.log('  ok -', name); }
  catch (e) { failed++; console.error('  FAIL -', name, '\n    ', e && e.stack ? e.stack.split('\n')[0] : e); process.exitCode = 1; }
}

ok('initUI ran without throwing (boot + newGame)', () => {
  // If initUI threw, require() above would have thrown. Reaching here = success.
  assert(G.getUnits().length > 0);
});

ok('canvas got sized to map dimensions', () => {
  const canvas = byId['map'];
  assert.strictEqual(canvas.width, G.CANVAS_W);
  assert.strictEqual(canvas.height, G.CANVAS_H);
});

ok('build buttons were created for all 5 unit types', () => {
  const buildBox = byId['buildbtns'];
  assert.strictEqual(buildBox.children.length, 5);
});

ok('log received boot message', () => {
  const log = byId['log'];
  assert(log.children.length >= 1);
});

ok('clicking a friendly unit selects it (no crash)', () => {
  const canvas = byId['map'];
  // Click on the hex centre of a known player unit; invert the canvas scaling
  // so tileFromEvent() maps the click back to that exact hex.
  const u = G.getUnits().find(x => x.side === 'P');
  const c = G.hexCenter(u.x, u.y);
  const rect = canvas.getBoundingClientRect();
  const ev = { clientX: c.x * rect.width / canvas.width, clientY: c.y * rect.height / canvas.height };
  canvas.dispatch('click', ev);
  assert(G.getSelected());
});

ok('End Turn button runs the AI turn flow without crashing', () => {
  const btnEnd = byId['btn-end'];
  btnEnd.dispatch('click', {});
});

ok('New Game button resets state without crashing', () => {
  byId['newgame'].dispatch('click', {});
  assert(G.getUnits().filter(u => u.side === 'P').length === 6);
});

setTimeout(() => {
  console.log(`\n${passed} DOM smoke tests passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}, 600);