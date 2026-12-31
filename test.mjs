// Node smoke test for openfront-assistant.user.js — no dependencies.
// Run: node test.mjs
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const script = readFileSync(new URL("./openfront-assistant.user.js", import.meta.url), "utf8");

// --- Tiny fake DOM ---------------------------------------------------------
class FakeCtx {
  constructor() {
    this.strokes = [];
    this.fills = [];
    this.fillRects = [];
    this.texts = [];
    this.pathArcs = 0;
    this.pathRects = 0;
    this.pathLines = 0;
    this._dash = [];
    this.cleared = 0;
  }
  reset() {
    this.strokes = [];
    this.fills = [];
    this.fillRects = [];
    this.texts = [];
    this.pathArcs = 0;
    this.pathRects = 0;
    this.cleared++;
  }
  setTransform() {}
  clearRect() {
    this.reset();
  }
  beginPath() {
    this.pathLines = 0;
    this.pathArcs = 0;
    this.pathRects = 0;
  }
  moveTo() {}
  lineTo() {
    this.pathLines++;
  }
  arc() {
    this.pathArcs++;
  }
  rect() {
    this.pathRects++;
  }
  fill() {
    this.fills.push({ rects: this.pathRects, style: this.fillStyle });
  }
  stroke() {
    this.strokes.push({
      arcs: this.pathArcs,
      lines: this.pathLines,
      style: this.strokeStyle,
      width: this.lineWidth,
      dash: this._dash.slice(),
    });
  }
  fillRect(x, y, w, h) {
    this.fillRects.push({ x, y, w, h, style: this.fillStyle });
  }
  fillText(text, x, y) {
    this.texts.push({ text, x, y, kind: "fill", style: this.fillStyle });
  }
  strokeText(text, x, y) {
    this.texts.push({ text, x, y, kind: "stroke", style: this.strokeStyle });
  }
  setLineDash(d) {
    this._dash = d;
  }
  get totalArcs() {
    return this.strokes.reduce((n, s) => n + s.arcs, 0);
  }
  get totalRects() {
    return this.fills.reduce((n, f) => n + f.rects, 0);
  }
  labels() {
    return this.texts.filter((t) => t.kind === "fill").map((t) => t.text);
  }
  strokesByStyle(prefix) {
    return this.strokes.filter((s) => String(s.style).startsWith(prefix));
  }
}

class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this.dataset = {};
    this.className = "";
    this.hidden = false;
    this.textContent = "";
    this.id = "";
    this.listeners = {};
    this.attrs = {};
    this.width = 0;
    this.height = 0;
    this._ctx = null;
  }
  appendChild(child) {
    if (child.parentNode && child.parentNode.children) {
      const i = child.parentNode.children.indexOf(child);
      if (i >= 0) child.parentNode.children.splice(i, 1);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  // Fires this element's own listeners, like a pointer event on it would.
  fire(type, props = {}) {
    for (const fn of this.listeners[type] || []) {
      fn({ preventDefault() {}, stopPropagation() {}, target: this, ...props });
    }
  }
  click() {
    for (const fn of this.listeners.click || []) {
      fn({
        preventDefault() {},
        stopPropagation() {},
        currentTarget: this,
        target: this,
      });
    }
  }
  attachShadow() {
    this.shadowRoot = new Shadow();
    return this.shadowRoot;
  }
  getContext(kind) {
    if (kind !== "2d") return null;
    if (!this._ctx) this._ctx = new FakeCtx();
    return this._ctx;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0 };
  }
  get offsetWidth() {
    return this.className.split(" ").includes("card") ? 150 : 0;
  }
  get offsetHeight() {
    const cls = this.className.split(" ");
    return cls.includes("card") ? 64 : cls.includes("tray") ? trayHeight : 0;
  }
}
class Shadow {
  constructor() {
    this.children = [];
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
}

let trayHeight = 400;
let leaderboard = null; // the game's own top-left panel: { right, bottom }

const canvas = new El("canvas");
const doc = {
  documentElement: new El("html"),
  fullscreenElement: null,
  hidden: false,
  listeners: {},
  createElement: (tag) => new El(tag),
  querySelector: (sel) =>
    sel === "control-panel"
      ? panel
      : sel === "game-left-sidebar aside" && leaderboard
        ? { getBoundingClientRect: () => ({ left: 0, top: 0, ...leaderboard }) }
        : null,
  getElementById: (id) => (id === "webgl-debug-canvas" ? canvas : null),
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  },
};

// Camera: world (wx, wy) -> screen (100 + 2*wx, 50 + 2*wy)
const CAM = { ox: 100, oy: 50, scale: 2 };
const screenToWorld = (sx, sy) => ({
  x: (sx - CAM.ox) / CAM.scale,
  y: (sy - CAM.oy) / CAM.scale,
});
const worldToScreen = (wx, wy) => ({
  x: CAM.ox + wx * CAM.scale,
  y: CAM.oy + wy * CAM.scale,
});

const storageData = {};
const win = {
  innerWidth: 1200,
  innerHeight: 800,
  devicePixelRatio: 1,
  listeners: {},
  localStorage: {
    getItem: (k) => (k in storageData ? storageData[k] : null),
    setItem: (k, v) => {
      storageData[k] = String(v);
    },
  },
  __webglView: {
    renderer: { camera: { screenToWorld, worldToScreen } },
  },
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  },
};

// --- Fake intent event classes (probed by discoverIntents) ------------------
class FakeUpgradeIntent {
  constructor(unitId, unitType, amount = 1) {
    this.unitId = unitId;
    this.unitType = unitType;
    this.amount = amount;
  }
}
class FakeMoveWarshipIntent {
  constructor(unitIds, tile) {
    this.unitIds = unitIds;
    this.tile = tile;
  }
}
class FakeOtherIntent {
  constructor(a, b) {
    this.a = a;
    this.b = b;
  }
}
const emitted = [];
const bus = {
  listeners: new Map([
    [FakeUpgradeIntent, [() => {}]],
    [FakeOtherIntent, [() => {}]],
    [FakeMoveWarshipIntent, [() => {}]],
  ]),
  emit(e) {
    emitted.push(e);
  },
};

// --- Fake game -------------------------------------------------------------
const W = 200;
const players = new Map();
const friends = new Set([1, 3]);
function makePlayer(id, name) {
  const p = {
    _troops: 0,
    _tiles: 0,
    _gold: 0n,
    _tradeGold: 0,
    _alive: true,
    _spawned: true,
    _loc: null,
    smallID: () => id,
    displayName: () => name,
    name: () => name,
    troops: () => p._troops,
    numTilesOwned: () => p._tiles,
    gold: () => p._gold,
    tradeGold: () => p._tradeGold,
    isAlive: () => p._alive,
    hasSpawned: () => p._spawned,
    isPlayer: () => true,
    nameLocation: () => p._loc,
  };
  return p;
}
const me = makePlayer(1, "Me");
me.isFriendly = (other) => friends.has(other.smallID());
const p2 = makePlayer(2, "Crimson Horde");
const p3 = makePlayer(3, "Blue Ally");
const p4 = makePlayer(4, "Green Tribe");
const p5 = makePlayer(5, "Red Tribe");
for (const p of [me, p2, p3, p4, p5]) players.set(p.smallID(), p);
const playerList = [me, p2, p3, p4, p5];
const nobody = { isPlayer: () => false, smallID: () => 0 };

let myPlayerState = me;
let ownerOfTile = () => 1; // (x, y) => player id, 0 = unowned
let isLandAt = () => true; // (x, y) => boolean
let tick = 100;
const units = new Map();
const plans = new Map();
let nextId = 1;

const game = {
  ticks: () => tick,
  width: () => W,
  height: () => W,
  config: () => ({
    samRange: (level) => 150 - 480 / (level + 5),
    SAMCooldown: () => 90,
    msPerTick: () => 100,
    defensePostRange: () => 30,
    defensePostDefenseBonus: () => 5,
    nukeMagnitudes: (type) =>
      type === "Hydrogen Bomb"
        ? { inner: 80, outer: 100 }
        : type === "Atom Bomb"
          ? { inner: 12, outer: 30 }
          : { inner: 12, outer: 18 },
    nukeSpeed: (type) => (type === "MIRV" ? 15 : 10),
  }),
  unitStates: () => units,
  myPlayer: () => myPlayerState,
  players: () => playerList,
  playerBySmallID: (id) => players.get(id) || nobody,
  ownerID: (ref) => {
    const x = ref % W;
    const y = (ref - x) / W;
    return ownerOfTile(x, y);
  },
  owner: (ref) => {
    const x = ref % W;
    const y = (ref - x) / W;
    return players.get(ownerOfTile(x, y)) || nobody;
  },
  isLand: (ref) => isLandAt(ref % W, Math.floor(ref / W)),
  isOcean: (ref) => !isLandAt(ref % W, Math.floor(ref / W)),
  motionPlans: () => plans,
};
const panel = new El("control-panel");
panel.game = game;
panel.uiState = { ghostStructure: null, attackRatio: 0.2 };
panel.eventBus = bus;

function addUnit(unitType, opts = {}) {
  const u = {
    id: opts.id ?? nextId++,
    unitType,
    ownerID: opts.ownerID ?? 2,
    pos: (opts.y ?? 0) * W + (opts.x ?? 0),
    isActive: opts.active ?? true,
    underConstruction: opts.building ?? false,
    level: opts.level ?? 1,
    missileTimerQueue: opts.queue ?? [],
    targetTile: opts.targetTile ?? null,
    targetUnitId: opts.targetUnitId ?? null,
    trainType: opts.trainType ?? null,
    hasTrainStation: opts.hasTrainStation ?? false,
    waitTicks: opts.waitTicks ?? 0,
    samUpgradeStartTick: opts.upgrade?.startTick ?? null,
    samUpgradeStartRange: opts.upgrade?.startRange ?? null,
    samUpgradeTargetLevel: opts.upgrade?.targetLevel ?? null,
    samUpgradeDuration: opts.upgrade?.duration ?? null,
  };
  units.set(u.id, u);
  return u;
}
function addSam(opts = {}) {
  return addUnit("SAM Launcher", opts);
}
function addNuke(opts = {}) {
  return addUnit(opts.type ?? "Atom Bomb", {
    ...opts,
    targetTile: opts.targetX == null ? null : opts.targetX + opts.targetY * W,
  });
}
function addTransport(opts = {}) {
  return addUnit("Transport", opts);
}
function addWarship(opts = {}) {
  return addUnit("Warship", { ownerID: 1, ...opts });
}
function addTradeShip(opts = {}) {
  return addUnit("Trade Ship", opts);
}
function addSilo(opts = {}) {
  return addUnit("Missile Silo", { ownerID: 1, ...opts });
}
function addPost(opts = {}) {
  return addUnit("Defense Post", opts);
}
function addPort(opts = {}) {
  return addUnit("Port", opts);
}
function addCity(opts = {}) {
  return addUnit("City", opts);
}
function addFactory(opts = {}) {
  return addUnit("Factory", { ownerID: 1, hasTrainStation: true, ...opts });
}
function addTrain(opts = {}) {
  return addUnit("Train", {
    ownerID: 1,
    trainType: 0, // Engine
    ...opts,
  });
}
function setPlan(unit, { startTick, ticksPerStep, refs }) {
  plans.set(unit.id, {
    planId: (plans.get(unit.id)?.planId ?? 0) + 1,
    startTick,
    ticksPerStep,
    path: Uint32Array.from(refs),
  });
}
function ref(x, y) {
  return x + y * W;
}
function resetPlayers() {
  for (const p of playerList) {
    p._troops = 0;
    p._tiles = 0;
    p._gold = 0n;
    p._tradeGold = 0;
    p._alive = true;
    p._spawned = true;
    p._loc = null;
  }
  myPlayerState = me;
  panel.uiState.ghostStructure = null;
  panel.uiState.attackRatio = 0.2;
  plans.clear();
  emitted.length = 0;
}
function resetUnits(newTick = 100) {
  units.clear();
  tick = newTick;
  ownerOfTile = () => 1;
  isLandAt = () => true;
  resetPlayers();
}

// --- Load the userscript ---------------------------------------------------
let rafQueue = [];
let rafSeq = 0;
const intervals = [];
let clock = 1000000; // ms, for the script's Date.now()
const sandbox = {
  Date: { now: () => clock },
  window: win,
  document: doc,
  console,
  requestAnimationFrame: (cb) => {
    rafSeq++;
    rafQueue.push(cb);
    return rafSeq;
  },
  setInterval: (fn) => {
    intervals.push(fn);
    return intervals.length;
  },
};
win.window = win;
win.document = doc;
vm.createContext(sandbox);
vm.runInContext(script, sandbox, { filename: "openfront-assistant.user.js" });

function flushRaf() {
  const q = rafQueue;
  rafQueue = [];
  for (const cb of q) cb(0);
}
function flushFrames(n = 1) {
  for (let i = 0; i < n; i++) flushRaf();
}
function moveTo(sx, sy, extra = {}) {
  for (const fn of win.listeners.pointermove || []) {
    fn({ clientX: sx, clientY: sy, shiftKey: false, ...extra });
  }
  flushFrames(1);
}
function moveToWorld(wx, wy) {
  const p = worldToScreen(wx, wy);
  moveTo(p.x, p.y);
}
function refresh() {
  for (const fn of intervals) fn();
  flushFrames(1);
}
function bump() {
  tick += 1;
  refresh();
}
function leaveWindow() {
  for (const fn of doc.documentElement.listeners.pointerleave || []) fn({});
  flushFrames(1);
}
function key(code, extra = {}) {
  const event = {
    code,
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false,
    target: null,
    preventDefault() {},
    stopPropagation() {},
    ...extra,
  };
  for (const fn of win.listeners.keydown || []) fn(event);
  flushFrames(2);
}
function keyUp(code, extra = {}) {
  const event = {
    code,
    preventDefault() {},
    stopPropagation() {
      this.stopped = true;
    },
    ...extra,
  };
  for (const fn of win.listeners.keyup || []) fn(event);
  flushFrames(1);
  return event;
}
function pressShift() {
  for (const fn of win.listeners.keydown || []) {
    fn({
      key: "Shift",
      code: "ShiftLeft",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: true,
      target: null,
      preventDefault() {},
      stopPropagation() {},
    });
  }
  flushFrames(1);
}
function releaseShift() {
  keyUp("ShiftLeft", { key: "Shift" });
  flushFrames(1);
}
function findById(id) {
  const roots = [doc.documentElement];
  if (doc.fullscreenElement) roots.push(doc.fullscreenElement);
  for (const root of roots) {
    const hit = root.children.find((c) => c.id === id);
    if (hit) return hit;
  }
  return null;
}
function overlayCtx() {
  const c = findById("openfront-assistant-overlay");
  assert.ok(c, "overlay canvas is mounted");
  return c._ctx;
}
function hud() {
  const host = findById("openfront-assistant-badge");
  assert.ok(host, "host is mounted");
  const all = [];
  (function walk(node) {
    for (const c of node.children || []) {
      all.push(c);
      walk(c);
    }
  })(host.shadowRoot);
  const exact = (cls) => all.find((e) => e.className === cls);
  const chips = all
    .filter((e) => e.className.startsWith("chip "))
    .map((e) => ({
      side: e.className.slice(5),
      hidden: e.hidden,
      text: e.children[1]?.textContent,
    }));
  // A row reads as "" while hidden, so one comparison covers both.
  const row = (cls) => {
    const el = exact("row " + cls);
    return { hidden: el.hidden, text: el.hidden ? "" : el.textContent, state: el.dataset.state };
  };
  const verdict = exact("verdict");
  return {
    host,
    visible: host.style.display !== "none",
    transform: host.style.transform,
    verdict: verdict.children[0].textContent,
    state: verdict.dataset.state,
    betray: !exact("tag").hidden,
    sidesHidden: exact("row sides").hidden,
    missiles: row("missiles"),
    detail: row("detail"),
    attack: row("attack"),
    weak: row("weak"),
    action: row("action"),
    chips,
  };
}

function tray() {
  const host = findById("openfront-assistant-tray");
  assert.ok(host, "tray is mounted");
  const all = [];
  (function walk(node) {
    for (const c of node.children || []) {
      all.push(c);
      walk(c);
    }
  })(host.shadowRoot);
  const buttons = {};
  const stats = {};
  for (const el of all) {
    if (el.dataset && el.dataset.act) buttons[el.dataset.act] = el;
    if (el.className && el.className.startsWith("stat ")) {
      stats[el.className.split(" ")[1]] = {
        value: el.children[1]?.textContent,
        title: el.title,
      };
    }
  }
  const keys = all.filter((e) => e.dataset && e.dataset.key && !e.hidden).map((e) => e.dataset.key);
  const detail = (act) => {
    const el = buttons[act].children.find((c) => c.className === "detail");
    return { state: buttons[act].dataset.state, text: el.textContent };
  };
  const tradeBolds = all
    .filter((e) => e.tagName === "B")
    .map((e) => e.textContent);
  return {
    host,
    buttons,
    stats,
    tradeCaptured: tradeBolds[0],
    tradeLost: tradeBolds[1],
    alert: all.find((e) => e.className === "alert"),
    body: all.find((e) => e.className === "body"),
    head: all.find((e) => e.className === "head"),
    count: all.find((e) => e.className === "count"),
    tallyBody: all.find((e) => e.className === "tally-body"),
    keys, // overlays whose map key is showing
    detail,
  };
}
function clickTray(act) {
  const t = tray();
  const el = act === "head" ? t.head : t.buttons[act];
  assert.ok(el, "tray control exists: " + act);
  el.click();
  flushFrames(2);
}
function selectNukes() {
  panel.uiState.ghostStructure = "MIRV";
}

// ===========================================================================
// 0. Defaults: every overlay off, badge hidden unless aiming, toolbar all-off
// ===========================================================================
assert.equal(Object.keys(storageData).length, 0, "fresh install has no stored toggles");
resetUnits(90);
addSam({ x: 60, y: 50, ownerID: 2, level: 1 });
leaveWindow();
moveToWorld(50, 50);
const h0 = hud();
assert.equal(h0.visible, false, "cursor badge hidden while no nuke/building is selected");
const tr = tray();
for (const name of ["rings", "heatmap", "trade", "weak", "landing", "profits", "betray"]) {
  assert.equal(tr.buttons[name].dataset.on, "0", name + " is off by default");
  assert.equal(tr.buttons[name].dataset.act, name);
}
assert.equal(tr.body.hidden, false, "toolbar is open by default");
assert.equal(tr.alert.hidden, true);
assert.deepEqual(tr.keys, [], "no map keys while every overlay is off");
assert.deepEqual(
  ["built", "captured", "destroyed", "lost"].map((k) => tr.stats[k].value),
  ["0", "0", "0", "0"],
);
flushFrames(2);
const ctx0 = overlayCtx();
assert.equal(ctx0.totalArcs, 0, "no rings or markers by default");
assert.equal(ctx0.totalRects, 0, "no SAM heatmap by default");
assert.equal(ctx0.fillRects.length, 0, "no trade heat / landing shading by default");

// Selecting a nuke brings the cursor badge back; deselecting hides it again.
selectNukes();
moveToWorld(50, 50);
assert.equal(hud().visible, true, "badge shows while a nuke is selected");
assert.equal(hud().verdict, "SAMs can stop 1 warhead");
panel.uiState.ghostStructure = null;
moveToWorld(50, 50);
assert.equal(hud().visible, false, "badge hides again when the nuke is deselected");

// ===========================================================================
// 1. Mixed coverage: launchers, sides, missile saturation, reload countdown
// ===========================================================================
// Enemy L1 at (60,50): dist 10, range 70 → covers, 1/1 missile ready.
// Enemy L2 at (50,121): dist 71, range 81.43 → covers, 2/2 ready.
// Allied L1 at (20,50): dist 30 → covers, reloading (queue [100], L1), 0/1.
// Self L1 at (50,115): dist 65 → covers, 1/1 ready.
// Enemy L1 at (50,125): dist 75 > 70 → out of range.
// Enemy building at (50,50) and inactive ally at (50,50) → ignored.
resetUnits(100);
selectNukes();
addSam({ x: 60, y: 50, ownerID: 2, level: 1 });
addSam({ x: 50, y: 121, ownerID: 2, level: 2 });
addSam({ x: 20, y: 50, ownerID: 3, level: 1, queue: [100] });
addSam({ x: 50, y: 115, ownerID: 1, level: 1 });
addSam({ x: 50, y: 125, ownerID: 2, level: 1 });
addSam({ x: 50, y: 50, ownerID: 4, building: true });
addSam({ x: 50, y: 50, ownerID: 3, active: false });

leaveWindow();
moveToWorld(50, 50);
flushFrames(2);
assert.equal(overlayCtx().totalArcs, 0, "no enemy rings or weak markers until enabled");
let h = hud();
assert.equal(h.visible, true);
// Own and allied SAMs never fire at your nuke, so only the three enemy missiles
// count. Each one stops a single MIRV warhead.
assert.equal(h.verdict, "SAMs can stop 3 warheads");
assert.equal(h.state, "partial");
assert.equal(h.betray, false);
assert.equal(h.sidesHidden, false);
assert.deepEqual(
  h.chips.map((c) => [c.side, c.hidden, c.text]),
  [
    ["enemy", false, "2 enemy"],
    ["allied", false, "1 allied"],
    ["self", false, "1 yours"],
  ],
);
assert.equal(h.missiles.text, "3 of 3 missiles ready", "the ally's reload is not yours to exploit");
assert.equal(h.detail.hidden, true);
assert.equal(h.attack.hidden, true);
assert.equal(h.weak.hidden, true);
assert.equal(h.action.hidden, true);

// One missile does stop an Atom Bomb outright.
panel.uiState.ghostStructure = "Atom Bomb";
moveToWorld(50, 50);
h = hud();
assert.equal(h.verdict, "Blocked: 3 missiles ready");
assert.equal(h.state, "danger");
assert.equal(h.missiles.text, "Send 4+ at once");

// Stationary cursor: an enemy launch updates the badge on the next tick.
[...units.values()][1].missileTimerQueue = [101];
bump();
h = hud();
assert.equal(h.verdict, "Blocked: 2 of 3 missiles ready");
assert.equal(h.missiles.text, "Send 3+ at once · next reload in 9.0s · just fired");
units.forEach((u) => (u.missileTimerQueue.length = 0));
bump();
h = hud();
assert.equal(h.verdict, "Blocked: 3 missiles ready");
assert.equal(h.missiles.text, "Send 4+ at once");
selectNukes();

// Far corner → zero coverage, all rows hidden.
moveToWorld(0, 200);
h = hud();
assert.equal(h.verdict, "Clear: no enemy SAM here");
assert.equal(h.state, "ok");
assert.equal(h.sidesHidden, true);
assert.equal(h.missiles.hidden, true);

// ===========================================================================
// 2. Partially reloaded multi-missile launcher: saturation + countdown
// ===========================================================================
resetUnits(500);
selectNukes();
addSam({ x: 60, y: 50, ownerID: 2, level: 2, queue: [495] });
moveToWorld(50, 50);
h = hud();
assert.equal(h.verdict, "SAMs can stop 1 warhead");
// queue[0] 495 + cooldown 90 = 585; tick 500 → 85 ticks = 8.5s
assert.equal(h.missiles.text, "1 of 2 missiles ready · next reload in 8.5s · just fired");

// Both slots busy → nothing can stop a nuke until the next slot reloads.
units.clear();
addSam({ x: 60, y: 50, ownerID: 2, level: 2, queue: [500, 500] });
tick = 505;
moveToWorld(50, 50);
h = hud();
assert.equal(h.verdict, "Open: next SAM ready in 8.5s");
assert.equal(h.state, "partial");
assert.equal(h.missiles.text, "All 2 missiles used · just fired");

// Overdue reload (queue front older than cooldown) clamps to 0.0s.
units.clear();
addSam({ x: 60, y: 50, ownerID: 2, level: 1, queue: [0] });
tick = 500;
moveToWorld(50, 50);
h = hud();
assert.equal(h.verdict, "Open: next SAM ready in 0.0s");
assert.equal(h.missiles.text, "All 1 missile used", "a launch 500 ticks ago is not 'just fired'");

// ===========================================================================
// 2b. Upgrading SAM: growing radius + upgrade timer label above it
// ===========================================================================
resetUnits(550);
panel.uiState.ghostStructure = "Atom Bomb";
ownerOfTile = () => 1;
addSam({
  x: 50,
  y: 123, // 73 tiles from (50,50); out of range for L1 (70), in range once upgraded
  ownerID: 2,
  level: 1,
  upgrade: { startTick: 550, startRange: 70, targetLevel: 2, duration: 1000 },
});
moveToWorld(50, 50);
assert.equal(hud().verdict, "Clear: no enemy SAM here", "L1 range 70 does not reach 73 at upgrade start");
tick = 1000; // halfway: 70 + (81.43 - 70) * 0.45 = 75.14 → covers 73
refresh();
flushFrames(2);
h = hud();
assert.equal(h.verdict, "Blocked: 1 missile ready", "radius grows during the upgrade");
const ctx2 = overlayCtx();
assert.ok(ctx2.labels().includes("L1→L2 55.0s"), "upgrade timer label shows remaining time");
// Target reached at elapsed === duration: 81.43 covers 78 tiles, no timer.
units.forEach((u) => (u.pos = 50 + 78 * W + 50));
tick = 1550;
refresh();
flushFrames(2);
assert.equal(hud().verdict, "Blocked: 1 missile ready", "completed upgrade reaches the level-2 range");
assert.equal(overlayCtx().labels().includes("L1→L2 55.0s"), false, "timer label gone once upgraded");

// ===========================================================================
// 3. Incoming nuke check
// ===========================================================================
resetUnits(1000);
selectNukes();
// Tiles with y >= 50 are mine (player 1); y < 50 is enemy (player 2).
ownerOfTile = (x, y) => (y >= 50 ? 1 : 2);
moveToWorld(50, 50);
assert.equal(tray().alert.hidden, true, "no nukes in flight → hidden");

// Enemy SAM + own ready SAM + ally ready SAM around my tile (50,60).
addSam({ x: 55, y: 65, ownerID: 2, level: 1 }); // enemy, irrelevant for defense
addSam({ x: 60, y: 60, ownerID: 1, level: 1 }); // own, ready
addSam({ x: 40, y: 60, ownerID: 3, level: 1 }); // ally, ready
addNuke({ ownerID: 2, targetX: 50, targetY: 60 });
tick = 1001;
refresh();
let al = tray().alert;
assert.equal(al.hidden, false);
assert.equal(al.textContent, "Incoming: 1 · covered");
assert.equal(al.dataset.state, "ok");

// Own SAM reloading, ally out of range → covered but reloading.
units.forEach((u) => {
  if (u.unitType === "SAM Launcher" && u.ownerID === 1) u.missileTimerQueue = [1001];
});
const allySam = [...units.values()].find((u) => u.unitType === "SAM Launcher" && u.ownerID === 3);
allySam.pos = 5 + 5 * W; // (5,5): 71.1 tiles from (50,60) → out of range
tick = 1002;
refresh();
al = tray().alert;
assert.equal(al.textContent, "Incoming: 1 · covered, reloading");
assert.equal(al.dataset.state, "partial");

// No friendly SAM covers the landing tile → no SAM cover.
allySam.isActive = false;
const ownSam = [...units.values()].find((u) => u.unitType === "SAM Launcher" && u.ownerID === 1);
ownSam.pos = 190 + 190 * W; // (190,190), far away
tick = 1003;
refresh();
al = tray().alert;
assert.equal(al.textContent, "Incoming: 1 · no SAM cover");
assert.equal(al.dataset.state, "danger");

// Mixed: one nuke covered & ready, one covered but reloading.
resetUnits(2000);
selectNukes();
ownerOfTile = (x, y) => (y >= 50 ? 1 : 2);
addSam({ x: 60, y: 60, ownerID: 1, level: 1 }); // ready, covers my tile (50,60)
addSam({ x: 130, y: 20, ownerID: 1, level: 1 }); // covers enemy tile (130,30), not (50,60)
addNuke({ ownerID: 2, targetX: 50, targetY: 60 }); // lands on me → incoming
addNuke({ ownerID: 2, targetX: 130, targetY: 30 }); // enemy tile but under my SAM → incoming
moveToWorld(50, 50);
al = tray().alert;
assert.equal(al.textContent, "Incoming: 2 · covered");
assert.equal(al.dataset.state, "ok");

const second = [...units.values()].find(
  (u) => u.unitType === "SAM Launcher" && u.pos === 130 + 20 * W,
);
second.missileTimerQueue = [2000];
tick = 2001;
refresh();
al = tray().alert;
assert.equal(al.textContent, "Incoming: 2 · 1 covered now");
assert.equal(al.dataset.state, "partial");

// Filters: friendly-launched, waiting, inactive, and far enemy nukes ignored.
addNuke({ ownerID: 3, targetX: 50, targetY: 60 }); // ally's nuke → friendly
addNuke({ ownerID: 2, targetX: 50, targetY: 60, waitTicks: 4 }); // still at the silo
addNuke({ ownerID: 2, targetX: 50, targetY: 60, active: false }); // dead
addNuke({ ownerID: 4, targetX: 10, targetY: 10 }); // enemy land, no friendly SAM
tick = 2002;
refresh();
al = tray().alert;
assert.equal(al.textContent, "Incoming: 2 · 1 covered now");

// A MIRV carrier counts as one incoming nuke.
resetUnits(2100);
selectNukes();
ownerOfTile = (x, y) => (y >= 50 ? 1 : 2);
addNuke({ ownerID: 2, type: "MIRV", targetX: 50, targetY: 60 });
moveToWorld(50, 50);
al = tray().alert;
assert.equal(al.textContent, "Incoming: 1 · no SAM cover");

// Spectating: no incoming alert.
myPlayerState = null;
tick = 2101;
refresh();
assert.equal(tray().alert.hidden, true);
myPlayerState = me;

// ===========================================================================
// 4. Overlay: enemy rings + SAM heatmap + hotkeys
// ===========================================================================
resetUnits(3000);
ownerOfTile = () => 1;
addSam({ x: 60, y: 50, ownerID: 2, level: 1 }); // enemy, ready
addSam({ x: 150, y: 150, ownerID: 2, level: 2, queue: [3000, 3000] }); // enemy, reloading
addSam({ x: 50, y: 60, ownerID: 1, level: 1 }); // own
addSam({ x: 30, y: 50, ownerID: 3, level: 1 }); // ally

leaveWindow();
tick = 3001;
flushFrames(3);
let ctx = overlayCtx();
assert.equal(ctx.totalArcs, 0, "rings are off by default");
assert.equal(ctx.totalRects, 0, "no heatmap while heatmap is off");

// Alt+R turns the enemy rings on (default is off).
key("KeyR");
assert.equal(storageData["openfrontAssistant.rings"], "1");
flushFrames(2);
ctx = overlayCtx();
assert.equal(ctx.totalArcs, 2, "rings are drawn for enemy SAMs only");
assert.equal(ctx.totalRects, 0, "no heatmap while heatmap is off");
const solid = ctx.strokes.find((s) => s.arcs === 1 && s.dash.length === 0);
const dashed = ctx.strokes.find((s) => s.arcs === 1 && s.dash.length > 0);
assert.ok(solid, "ready enemy SAM gets a solid ring");
assert.ok(dashed, "reloading enemy SAM gets a dashed ring");
assert.equal(solid.width, 1.25);
assert.equal(dashed.width, 1.25);

// Hovering inside an enemy ring highlights it (bold solid stroke).
moveToWorld(65, 52);
flushFrames(2);
ctx = overlayCtx();
assert.equal(ctx.totalArcs, 2);
const active = ctx.strokes.find((s) => s.width === 2.25);
assert.ok(active, "the enemy ring containing the cursor is highlighted");
assert.equal(active.arcs, 1);
assert.equal(active.dash.length, 0);

// Alt+H turns the heatmap on → grid cells are filled, its map key appears.
assert.deepEqual(tray().keys, ["rings"]);
key("KeyH");
assert.equal(storageData["openfrontAssistant.heatmap"], "1");
assert.deepEqual(tray().keys, ["rings", "heatmap"], "each overlay that is on explains its colours");
flushFrames(2);
ctx = overlayCtx();
assert.ok(ctx.totalRects > 0, "heatmap cells are drawn");
assert.ok(ctx.fills.length >= 2, "overlapping rings produce more than one density bucket");
assert.ok(ctx.totalArcs > 0, "rings still drawn while heatmap is on");

// Alt+R turns the rings off; heatmap stays.
key("KeyR");
assert.equal(storageData["openfrontAssistant.rings"], "0");
flushFrames(2);
ctx = overlayCtx();
assert.equal(ctx.totalArcs, 0, "rings hidden after Alt+R");
assert.ok(ctx.totalRects > 0, "heatmap remains after rings are turned off");

// Alt+H turns the heatmap off → overlay is cleared and stays empty.
key("KeyH");
assert.equal(storageData["openfrontAssistant.heatmap"], "0");
assert.deepEqual(tray().keys, []);
flushFrames(2);
ctx = overlayCtx();
assert.equal(ctx.totalRects, 0);
assert.equal(ctx.totalArcs, 0);

// Alt+R turns the rings back on.
key("KeyR");
flushFrames(2);
ctx = overlayCtx();
assert.equal(ctx.totalArcs, 2);

// Hotkeys are ignored while typing, and when extra modifiers are held.
key("KeyH", { target: { tagName: "INPUT" } });
flushFrames(2);
assert.equal(overlayCtx().totalRects, 0, "Alt+H in a text field leaves the heatmap off");
key("KeyH", { shiftKey: true });
flushFrames(2);
assert.equal(overlayCtx().totalRects, 0, "Alt+Shift+H is not a toggle");

// The keyup of a consumed hotkey is swallowed too.
key("KeyH");
assert.equal(storageData["openfrontAssistant.heatmap"], "1");
const swallowed = keyUp("KeyH");
assert.equal(swallowed.stopped, true, "keyup of a consumed hotkey is swallowed");
key("KeyH");
assert.equal(storageData["openfrontAssistant.heatmap"], "0");

// ===========================================================================
// 5. Badge placement, lifecycle, fullscreen
// ===========================================================================
resetUnits(4000);
selectNukes();
addSam({ x: 60, y: 50, ownerID: 2, level: 1 }); // enemy, ready
addSam({ x: 150, y: 150, ownerID: 2, level: 2 }); // enemy, ready
moveTo(1190, 790);
h = hud();
assert.equal(h.visible, true);
assert.equal(
  h.transform,
  "translate3d(1022px, 706px, 0)",
  "badge flips left and above the cursor near the viewport edges",
);

// Pointer leaving the window hides the badge (rings keep drawing).
leaveWindow();
assert.equal(hud().visible, false, "badge hidden after the pointer leaves");
flushFrames(2);
assert.equal(overlayCtx().totalArcs, 2, "rings stay visible with no cursor");

// No game → badge hidden, toolbar hidden and overlay cleared.
panel.game = null;
moveTo(200, 150);
assert.equal(hud().visible, false, "badge hidden when no game is running");
flushFrames(2);
assert.equal(findById("openfront-assistant-tray").style.display, "none", "toolbar hidden when no game is running");
assert.equal(overlayCtx().totalArcs, 0, "overlay cleared when no game is running");
assert.equal(overlayCtx().totalRects, 0);
panel.game = game;
moveToWorld(50, 50);
assert.equal(hud().visible, true);
flushFrames(2);
assert.ok(overlayCtx().totalArcs > 0);
assert.equal(findById("openfront-assistant-tray").style.display, "block", "toolbar returns in game");

// Fullscreen: both the badge and the overlay move into the fullscreen element.
const fsEl = new El("div");
doc.fullscreenElement = fsEl;
for (const fn of doc.listeners.fullscreenchange || []) fn({});
assert.equal(hud().host.parentNode, fsEl);
assert.equal(findById("openfront-assistant-overlay").parentNode, fsEl);
doc.fullscreenElement = null;
for (const fn of doc.listeners.fullscreenchange || []) fn({});

// ===========================================================================
// 6. Attack success estimate
// ===========================================================================
resetUnits(5000);
selectNukes();
// Left of x=100 is mine, right is enemy (player 2).
ownerOfTile = (x) => (x < 100 ? 1 : 2);
me._troops = 100000;
me._loc = { x: 50, y: 60 };
p2._troops = 10000;
p2._tiles = 300;
moveToWorld(110, 60); // enemy tile
h = hud();
assert.equal(h.attack.hidden, false);
assert.equal(h.attack.text, "Attack: likely win · 20% (~20.0k) vs ~10.0k def");
assert.equal(h.attack.state, "ok");

// Lower attack ratio → risky, tells you the ratio you need.
panel.uiState.attackRatio = 0.05;
moveToWorld(110, 60);
h = hud();
assert.equal(h.attack.text, "Attack: risky · need ~11% vs ~10.0k def");
assert.equal(h.attack.state, "danger");

// "Close fight" band: sending 8k vs need 11k → 8000 >= 7700.
panel.uiState.attackRatio = 0.08;
moveToWorld(110, 60);
h = hud();
assert.equal(h.attack.text, "Attack: close fight · need ~11% vs ~10.0k def");
assert.equal(h.attack.state, "partial");

// A defender defense post near the hovered tile multiplies effective defense.
panel.uiState.attackRatio = 0.2;
addPost({ x: 115, y: 60, ownerID: 2 });
bump();
moveToWorld(110, 60);
h = hud();
assert.match(h.attack.text, /^Attack: risky · need ~\d+% vs ~[0-9.]+k def \(posts\)$/);
assert.equal(h.attack.state, "danger");

// Own tile and allied tile show no attack estimate.
moveToWorld(50, 60);
assert.equal(hud().attack.hidden, true);
ownerOfTile = (x) => (x < 100 ? 1 : x < 120 ? 3 : 2);
moveToWorld(110, 60); // owner 3 = ally
assert.equal(hud().attack.hidden, true);

// ===========================================================================
// 7. Weakest nearby target + markers
// ===========================================================================
resetUnits(6000);
selectNukes();
ownerOfTile = () => 1;
me._troops = 100000;
me._loc = { x: 50, y: 60 };
p2._troops = 50000;
p2._tiles = 500;
p2._loc = { x: 170, y: 60 };
p3._troops = 100;
p3._tiles = 50;
p3._loc = { x: 40, y: 60 }; // ally → excluded
p4._troops = 8000;
p4._tiles = 120;
p4._loc = { x: 80, y: 60 };
p5._troops = 30000;
p5._tiles = 400;
p5._loc = { x: 140, y: 60 };
addPost({ x: 138, y: 60, ownerID: 5 });
addPost({ x: 142, y: 62, ownerID: 5 });
addTradeShip({ x: 190, y: 190, ownerID: 4 }); // out of map? (190,190) is in map; unrelated

moveToWorld(50, 60); // my tile, no attack/coach rows
flushFrames(2);
assert.equal(hud().weak.hidden, true, "no weakest-target row while Weak targets is off");
ctx = overlayCtx();
assert.equal(
  ctx.labels().filter((t) => t.startsWith("#")).length,
  0,
  "weak markers are off by default",
);

// Alt+W turns the weak-target markers on.
key("KeyW");
assert.equal(storageData["openfrontAssistant.weakMarkers"], "1");
flushFrames(2);
assert.equal(hud().weak.text, "Weakest: Green Tribe · 8.00k troops");

// Overlay markers for the top 3 (all three are on-screen at this zoom).
ctx = overlayCtx();
const labels = ctx.labels();
assert.ok(labels.includes("#1 Green Tribe · 8.00k · 30t"), "weak target #1 labelled");
assert.ok(labels.includes("#2 Crimson Horde · 50.0k · 120t"), "weak target #2 labelled");
assert.ok(labels.includes("#3 Red Tribe · 30.0k · 90t"), "weak target #3 labelled");
assert.equal(labels.filter((t) => t.includes("Blue Ally")).length, 0, "allies are not weak targets");
const weakRings = ctx.strokesByStyle("rgba(255, 209, 102, 0.9)").filter((s) => s.dash.length > 0);
assert.equal(weakRings.length, 3, "three dashed gold rings mark the targets");
assert.equal(weakRings.reduce((n, s) => n + s.arcs, 0), 3);
assert.deepEqual(tray().keys, ["rings"], "weak markers label themselves, so they need no key");

// Alt+W hides the markers and the badge row together.
key("KeyW");
assert.equal(storageData["openfrontAssistant.weakMarkers"], "0");
ctx = overlayCtx();
assert.equal(
  ctx.labels().filter((t) => t.startsWith("#")).length,
  0,
  "no weak markers after Alt+W",
);
assert.equal(hud().weak.hidden, true);
key("KeyW");
flushFrames(2);
assert.equal(storageData["openfrontAssistant.weakMarkers"], "1");
assert.ok(overlayCtx().labels().includes("#1 Green Tribe · 8.00k · 30t"));

// ===========================================================================
// 8. Placement coach
// ===========================================================================
resetUnits(7000);
// x < 60 is mine, 60..79 is enemy player 2, 80+ is ally player 3.
ownerOfTile = (x) => (x < 60 ? 1 : x < 80 ? 2 : 3);
me._loc = { x: 30, y: 60 };
me._troops = 0; // keep the attack row out of these checks
moveToWorld(20.5, 60.5); // my tile (20,60)

// --- SAM Launcher ----------------------------------------------------------
panel.uiState.ghostStructure = "SAM Launcher";
moveToWorld(20.5, 60.5);
flushFrames(2);
h = hud();
assert.match(h.verdict, /^SAM: \+[0-9.]+k new area$/);
assert.equal(h.state, "info");
assert.equal(h.detail.hidden, true);
assert.equal(h.attack.hidden, true, "attack odds don't matter while placing a building");
assert.equal(h.weak.hidden, true, "nor does the weakest target");
ctx = overlayCtx();
const ghostFill = ctx.fills.find((f) => f.style === "rgba(86, 211, 100, 0.25)");
assert.ok(ghostFill && ghostFill.rects > 0, "marginal SAM coverage is shaded");
const ghostRing = ctx.strokes.find((s) => s.style === "rgba(126, 231, 135, 0.8)");
assert.ok(ghostRing && ghostRing.dash.length === 2, "candidate SAM circle is outlined dashed");

// Own silo inside the circle that is not yet under SAM cover → counted.
addSilo({ x: 25, y: 65, ownerID: 1 });
bump();
moveToWorld(20.5, 60.5);
h = hud();
assert.match(h.verdict, /^SAM: \+[0-9.]+k new area$/);
assert.equal(h.detail.text, "Newly protects 1 structure");

// Existing friendly SAM on the same tile → fully overlapped, no gain.
addSam({ x: 20, y: 60, ownerID: 1 });
bump();
moveToWorld(20.5, 60.5);
flushFrames(2);
h = hud();
assert.equal(h.verdict, "SAM: no new coverage");
assert.equal(h.detail.text, "Friendly SAMs already cover this area");
assert.equal(h.state, "warn");
ctx = overlayCtx();
assert.equal(
  ctx.fills.find((f) => f.style === "rgba(86, 211, 100, 0.25)"),
  undefined,
  "no green fill when the circle adds nothing",
);
assert.ok(ctx.strokes.some((s) => s.style === "rgba(126, 231, 135, 0.8)"));

// --- Defense Post ----------------------------------------------------------
units.clear();
panel.uiState.ghostStructure = "Defense Post";
tick = 7100;
moveToWorld(58.5, 60.5); // tile (58,60), 2 tiles from my border at x=59/60
h = hud();
assert.match(h.verdict, /^Post: \+[0-9.]+ frontier tiles defended$/);
assert.equal(h.state, "ok");
// Existing post covering the whole disc → nothing new to defend.
addPost({ x: 59, y: 60, ownerID: 1 });
bump();
moveToWorld(58.5, 60.5);
h = hud();
assert.equal(h.verdict, "Post: no uncovered frontier in range");
assert.equal(h.state, "warn");

// --- Missile Silo ----------------------------------------------------------
units.clear();
panel.uiState.ghostStructure = "Missile Silo";
tick = 7200;
moveToWorld(30.5, 60.5); // my tile (30,60)
h = hud();
assert.equal(h.verdict, "Silo: no SAM cover");
assert.match(h.detail.text, /^Nearest enemy ~\d+ tiles away$/);
assert.equal(h.state, "warn");
addSam({ x: 35, y: 60, ownerID: 1, level: 1 }); // covers (30,60)
bump();
moveToWorld(30.5, 60.5);
h = hud();
assert.equal(h.verdict, "Silo: under 1 friendly SAM");
assert.match(h.detail.text, /^Nearest enemy ~\d+ tiles away$/);
assert.equal(h.state, "ok");

// --- Port ------------------------------------------------------------------
units.clear();
panel.uiState.ghostStructure = "Port";
tick = 7300;
// Land in the west, sea in the east, and a lake inside the land.
isLandAt = (x, y) => x < 100 && !(x >= 20 && x < 40 && y >= 20 && y < 40);
// (Terrain is read once per game, on the first port placement: this one.)
addPort({ x: 198, y: 198, ownerID: 2 });
const portIncomeAt = (x, y) => {
  moveToWorld(x + 0.5, y + 0.5);
  h = hud();
  const m = /^Port here: \+(\d+)k\/min$/.exec(h.verdict);
  assert.ok(m, "income at the cursor, got: " + h.verdict);
  return Number(m[1]);
};
const farIncome = portIncomeAt(99, 4); // 293 tiles by sea
assert.equal(h.detail.text, "Trades with 1 foreign port");
assert.equal(h.state, "info", "nothing to compare it with before you own a port");
const nearIncome = portIncomeAt(99, 180); // 117 tiles by sea
assert.ok(farIncome > nearIncome * 3, `long routes pay more (${farIncome}k vs ${nearIncome}k)`);
moveToWorld(60.5, 100.5);
assert.equal(hud().verdict, "Port: no water here");
moveToWorld(39.5, 30.5);
assert.equal(hud().verdict, "Port: nobody to trade with", "a lake port reaches nobody");
assert.equal(hud().state, "warn");
me.hasEmbargo = (other) => other.smallID() === 2;
tick += 60; // partners are looked up again every 5 s
refresh();
moveToWorld(99.5, 4.5);
assert.equal(hud().verdict, "Port: nobody to trade with", "embargoed players don't trade");
delete me.hasEmbargo;
isLandAt = () => true;

// --- City / Factory --------------------------------------------------------
panel.uiState.ghostStructure = "City";
moveToWorld(20.5, 60.5);
h = hud();
assert.equal(h.verdict, "City: safely inland");
assert.equal(h.detail.text, "~40 tiles from border");
assert.equal(h.state, "ok");
moveToWorld(58.5, 60.5);
h = hud();
assert.equal(h.verdict, "City: close to border");
assert.equal(h.detail.text, "~2 tiles from border");
assert.equal(h.state, "warn");
panel.uiState.ghostStructure = "Factory";
moveToWorld(58.5, 60.5);
h = hud();
assert.equal(h.verdict, "Factory: close to border");
assert.equal(h.state, "warn");

// --- Transport landing check -----------------------------------------------
units.clear();
tick = 7350;
panel.uiState.ghostStructure = "Transport";
moveToWorld(70.5, 60.5); // enemy tile (70,60)
h = hud();
assert.equal(h.verdict, "Landing: undefended");
assert.equal(h.detail.text, "No enemy SAM or defense post in range");
assert.equal(h.state, "ok");
addSam({ x: 72, y: 62, ownerID: 2, level: 1 }); // covers (70,60)
addPost({ x: 71, y: 60, ownerID: 2 }); // within 30 of (70,60)
bump();
moveToWorld(70.5, 60.5);
h = hud();
assert.equal(h.verdict, "Landing: defended");
assert.equal(h.detail.text, "1 enemy SAM · 1 defense post");
assert.equal(h.state, "warn");

// --- Nuke blast estimator --------------------------------------------------
units.clear();
tick = 7400;
panel.uiState.ghostStructure = "Atom Bomb";
moveToWorld(70.5, 60.5); // enemy tile (70,60), 10 from my border, radius 30
h = hud();
assert.equal(h.verdict, "Clear: no enemy SAM here");
assert.match(h.detail.text, /^Blast: ~[0-9.]+k? enemy tiles · ~[0-9.]+k? yours$/);
assert.equal(h.detail.state, "info");
const atomBlast = h.detail.text;
// Close to the border the blast is mostly mine → warn.
moveToWorld(62.5, 60.5);
h = hud();
assert.match(h.detail.text, /^Blast: .* yours$/);
assert.equal(h.detail.state, "warn");
panel.uiState.ghostStructure = "Hydrogen Bomb";
moveToWorld(70.5, 60.5);
h = hud();
assert.match(h.detail.text, /^Blast: /);
assert.notEqual(h.detail.text, atomBlast, "a Hydrogen Bomb's larger blast is measured separately");

// --- No coach for other ghosts / when no ghost is active -------------------
panel.uiState.ghostStructure = "MIRV";
moveToWorld(70.5, 60.5);
assert.equal(hud().detail.hidden, true);
panel.uiState.ghostStructure = "Warship";
moveToWorld(70.5, 60.5);
assert.equal(hud().verdict, "No SAM covers this tile");
assert.equal(hud().detail.hidden, true);
panel.uiState.ghostStructure = null;
moveToWorld(70.5, 60.5);
flushFrames(2);
assert.equal(hud().visible, false);
ctx = overlayCtx();
assert.equal(ctx.fills.find((f) => f.style === "rgba(86, 211, 100, 0.25)"), undefined);

// ===========================================================================
// 9. Trade-traffic heat + enemy trade-ship rings
// ===========================================================================
resetUnits(8000);
ownerOfTile = () => 1;
me._loc = { x: 50, y: 60 };
addTradeShip({ x: 100, y: 100, ownerID: 2 });
addTradeShip({ x: 102, y: 101, ownerID: 2 });
addTradeShip({ x: 104, y: 99, ownerID: 2 });
addTradeShip({ x: 190, y: 190, ownerID: 2 });
addTradeShip({ x: 120, y: 100, ownerID: 1 }); // mine
addTradeShip({ x: 122, y: 100, ownerID: 3 }); // ally
moveToWorld(50, 60);
flushFrames(2);
ctx = overlayCtx();
assert.equal(ctx.fillRects.length, 0, "no trade heat while Alt+T mode is off");

key("KeyT");
assert.equal(storageData["openfrontAssistant.tradeHeat"], "1");
assert.deepEqual(tray().keys, ["rings", "trade"]);
flushFrames(2);
ctx = overlayCtx();
const tradeCells = ctx.fillRects.filter((f) => String(f.style).startsWith("rgba(168, 98, 255"));
assert.ok(tradeCells.length > 0, "trade heat cells are drawn in trade's own colour");
const TRADE_RING = "rgba(211, 170, 255, 0.95)";
const shipRings = ctx.strokesByStyle(TRADE_RING).find((s) => s.dash.length === 0);
assert.ok(shipRings && shipRings.arcs === 4, "4 hostile trade ships are ringed (own + ally excluded)");

key("KeyT");
assert.equal(storageData["openfrontAssistant.tradeHeat"], "0");
assert.deepEqual(tray().keys, ["rings"]);
flushFrames(2);
ctx = overlayCtx();
assert.equal(ctx.fillRects.length, 0);
assert.equal(ctx.strokesByStyle(TRADE_RING).length, 0);

// ===========================================================================
// 9b. Safe landing-zone overlay (Alt+L)
// ===========================================================================
resetUnits(8500);
// Rows 0..48 are enemy land (player 2), rows 49..59 are ocean (unowned),
// rows 60+ are my land (player 1).
ownerOfTile = (x, y) => (y < 49 ? 2 : y < 60 ? 0 : 1);
isLandAt = (x, y) => y < 49 || y >= 60;
me._loc = { x: 50, y: 70 };
moveToWorld(50, 70);
flushFrames(2);
assert.equal(overlayCtx().fills.filter((f) => f.style === "rgba(86, 211, 100, 0.32)").length, 0);

key("KeyL");
assert.equal(storageData["openfrontAssistant.landingZones"], "1");
assert.deepEqual(tray().keys, ["rings", "landing"]);
flushFrames(2);
ctx = overlayCtx();
const safeCells = ctx.fills.find((f) => f.style === "rgba(86, 211, 100, 0.32)");
assert.ok(safeCells && safeCells.rects > 0, "undefended enemy coast is shaded green");
assert.equal(
  ctx.fills.find((f) => f.style === "rgba(255, 92, 92, 0.34)"),
  undefined,
  "no red cells without enemy SAMs or posts",
);
const HATCH = "rgba(255, 170, 170, 0.95)";
assert.equal(ctx.strokesByStyle(HATCH).length, 0);

// An enemy SAM covering part of the coast turns those cells red.
addSam({ x: 100, y: 30, ownerID: 2, level: 1 });
bump();
moveToWorld(50, 70);
flushFrames(2);
ctx = overlayCtx();
const riskyCells = ctx.fills.find((f) => f.style === "rgba(255, 92, 92, 0.34)");
assert.ok(riskyCells && riskyCells.rects > 0, "SAM-covered coast is shaded red");
assert.equal(
  ctx.strokesByStyle(HATCH)[0].lines,
  riskyCells.rects,
  "every defended cell is hatched as well, so red vs green isn't the only cue",
);
assert.ok(
  ctx.fills.find((f) => f.style === "rgba(86, 211, 100, 0.32)")?.rects > 0,
  "uncovered coast stays green",
);

// My own coast is not part of the enemy landing overlay.
key("KeyL");
assert.equal(storageData["openfrontAssistant.landingZones"], "0");
assert.deepEqual(tray().keys, ["rings"]);
flushFrames(2);
ctx = overlayCtx();
assert.equal(ctx.fills.find((f) => f.style === "rgba(86, 211, 100, 0.32)"), undefined);
assert.equal(ctx.fills.find((f) => f.style === "rgba(255, 92, 92, 0.34)"), undefined);

// ===========================================================================
// 10. Hotkey: send warships to intercept the hovered enemy transport
// ===========================================================================
resetUnits(9000);
ownerOfTile = () => 1;
const transport = addTransport({ x: 50, y: 50, ownerID: 2 });
setPlan(transport, {
  startTick: 9000,
  ticksPerStep: 10,
  refs: Array.from({ length: 20 }, (_, i) => ref(50 + i, 50)),
});
const wFar = addWarship({ x: 100, y: 50 });
const wNearA = addWarship({ x: 40, y: 50 });
const wNearB = addWarship({ x: 60, y: 52 });
addWarship({ x: 30, y: 30, ownerID: 2 }); // enemy warship, ignored

moveToWorld(50, 50);
flushFrames(2);
ctx = overlayCtx();
let hoverStroke = ctx.strokes.find((s) => s.style === "rgba(90, 200, 255, 0.95)" && s.width === 2);
assert.ok(hoverStroke && hoverStroke.arcs === 1, "hovered transport gets a cyan ring");
assert.ok(ctx.labels().includes("Alt+X intercept"));

emitted.length = 0;
key("KeyX");
assert.equal(emitted.length, 1, "one move intent emitted");
assert.ok(emitted[0] instanceof FakeMoveWarshipIntent);
assert.deepEqual([...emitted[0].unitIds].sort(), [wNearA.id, wNearB.id].sort(), "two nearest warships picked");
// Plan: 10 ticks per step, 40 ticks ahead → index 4 → tile (54,50).
assert.equal(emitted[0].tile, ref(54, 50), "aims 40 ticks ahead along the transport path");
h = hud();
assert.equal(h.sidesHidden, true, "with nothing being aimed, only the feedback shows");
assert.equal(h.verdict, "Sent 2 warships to intercept · boat there in ~4.0s");
assert.equal(h.state, "ok");
flushFrames(2);
ctx = overlayCtx();
assert.ok(ctx.labels().includes("intercept"), "intercept point is marked on the map");

// Marker and message expire with game ticks (35 ticks later).
tick = 9036;
refresh();
flushFrames(2);
h = hud();
assert.equal(h.visible, false, "badge hides with the expired action when no ghost is selected");
ctx = overlayCtx();
assert.equal(ctx.labels().includes("intercept"), false, "intercept marker expires");

// No transport under the cursor.
moveToWorld(10, 10);
emitted.length = 0;
key("KeyX");
assert.equal(emitted.length, 0);
h = hud();
assert.equal(h.verdict, "Intercept: no enemy transport under cursor");
assert.equal(h.state, "warn");

// No warships available.
resetUnits(9100);
addTransport({ x: 50, y: 50, ownerID: 2, targetTile: ref(70, 50) });
moveToWorld(50, 50);
key("KeyX");
h = hud();
assert.equal(h.verdict, "Intercept: no warships available");
assert.equal(emitted.length, 0);

// Transport without a motion plan: fall back to its landing tile.
resetUnits(9200);
const t2 = addTransport({ x: 50, y: 50, ownerID: 2, targetTile: ref(70, 50) });
const w1 = addWarship({ x: 40, y: 50 });
moveToWorld(50, 50);
key("KeyX");
assert.equal(emitted.length, 1);
assert.equal(emitted[0].tile, ref(70, 50), "falls back to the transport's landing tile");
assert.deepEqual([...emitted[0].unitIds], [w1.id]);
h = hud();
assert.match(h.verdict, /^Sent 1 warship to intercept · boat there in ~4\.0s$/);

// ===========================================================================
// 11. Hotkey: mega-silo bulk upgrade (+ up to 50 levels per press)
// ===========================================================================
resetUnits(10000);
ownerOfTile = () => 1;
me._gold = 120000000n; // 120M
const mySilo = addSilo({ x: 30, y: 60, ownerID: 1, level: 50 });
addSilo({ x: 90, y: 60, ownerID: 1, level: 10 });
moveToWorld(30, 60);
key("KeyU");
assert.equal(emitted.length, 1);
assert.ok(emitted[0] instanceof FakeUpgradeIntent);
assert.equal(emitted[0].unitId, mySilo.id);
assert.equal(emitted[0].unitType, "Missile Silo");
assert.equal(emitted[0].amount, 50, "capped at MAX_UPGRADE_AMOUNT per press");
h = hud();
assert.equal(h.verdict, "Silo +50 levels (-50.00M gold)");
assert.equal(h.state, "ok");

// Gold-limited: 30M → 30 levels.
me._gold = 30000000n;
emitted.length = 0;
tick = 10010;
moveToWorld(30, 60);
key("KeyU");
assert.equal(emitted.length, 1);
assert.equal(emitted[0].amount, 30);
assert.equal(hud().verdict, "Silo +30 levels (-30.00M gold)");

// Not enough gold → nothing sent.
me._gold = 500000n;
emitted.length = 0;
tick = 10020;
moveToWorld(30, 60);
key("KeyU");
assert.equal(emitted.length, 0);
h = hud();
assert.equal(h.verdict, "Silo: need at least 1.00M gold");
assert.equal(h.state, "warn");

// Cursor away from any of my silos.
me._gold = 100000000n;
emitted.length = 0;
tick = 10030;
moveToWorld(150, 150);
key("KeyU");
assert.equal(emitted.length, 0);
assert.equal(hud().verdict, "Silo: hover one of your missile silos");

// Spectating.
myPlayerState = null;
tick = 10040;
moveToWorld(30, 60);
key("KeyU");
assert.equal(hud().verdict, "Silo: not in a live game");

// ===========================================================================
// 12. Nuke lead marker against a moving transport
// ===========================================================================
resetUnits(11000);
ownerOfTile = (x) => (x < 70 ? 1 : 2);
me._loc = { x: 40, y: 60 };
addSilo({ x: 40, y: 60, ownerID: 1, level: 3 }); // ready
const boat = addTransport({ x: 80, y: 60, ownerID: 2 });
setPlan(boat, {
  startTick: 11000,
  ticksPerStep: 1,
  refs: Array.from({ length: 30 }, (_, i) => ref(80 + i, 60)), // +1 tile per tick
});
panel.uiState.ghostStructure = "Atom Bomb";
moveToWorld(80, 60);
flushFrames(2);
h = hud();
// Silo (40,60) + boat 4 ticks ahead at (84,60): 44 tiles / 10 speed = 4.4 ticks → index 4.
assert.match(h.detail.text, /^Blast: ~[0-9.]+k? enemy tiles · ~[0-9.]+k? yours$/);
ctx = overlayCtx();
assert.ok(ctx.labels().includes("LEAD +4t"), "lead marker labelled 4 tiles ahead");
const leadStroke = ctx.strokes.find(
  (s) => s.style === "rgba(90, 200, 255, 0.95)" && s.dash.length === 2,
);
assert.ok(leadStroke, "lead blast circle drawn dashed cyan");
assert.ok(
  ctx.strokes.some((s) => s.style === "rgba(90, 200, 255, 0.7)"),
  "line from transport to lead point drawn",
);
// Without a nuke ghost there is no lead marker.
panel.uiState.ghostStructure = null;
moveToWorld(80, 60);
flushFrames(2);
ctx = overlayCtx();
assert.equal(ctx.labels().includes("LEAD +4t"), false);

// Hydrogen bomb works the same way with its 100-tile blast circle.
panel.uiState.ghostStructure = "Hydrogen Bomb";
moveToWorld(80, 60);
flushFrames(2);
assert.match(hud().detail.text, /^Blast: .*$/);

// No silo → no lead, just the blast estimate.
resetUnits(11100);
ownerOfTile = (x) => (x < 70 ? 1 : 2);
me._loc = { x: 40, y: 60 };
const boat2 = addTransport({ x: 80, y: 60, ownerID: 2 });
setPlan(boat2, {
  startTick: 11100,
  ticksPerStep: 1,
  refs: Array.from({ length: 30 }, (_, i) => ref(80 + i, 60)),
});
panel.uiState.ghostStructure = "Atom Bomb";
moveToWorld(80, 60);
flushFrames(2);
h = hud();
assert.match(h.detail.text, /^Blast: ~[0-9.]+k? enemy tiles · ~[0-9.]+k? yours$/);

// ===========================================================================
// 13. Shift = betray preview (allied SAMs count as hostile)
// ===========================================================================
resetUnits(12000);
selectNukes();
ownerOfTile = () => 1;
addSam({ x: 60, y: 50, ownerID: 2, level: 1 }); // enemy, ready
addSam({ x: 20, y: 50, ownerID: 3, level: 1 }); // ally, ready
addSam({ x: 50, y: 65, ownerID: 1, level: 1 }); // own, ready
moveToWorld(50, 50);
flushFrames(2);
h = hud();
assert.equal(h.verdict, "SAMs can stop 1 warhead");
assert.equal(h.betray, false);
assert.deepEqual(
  h.chips.map((c) => [c.side, c.hidden, c.text]),
  [
    ["enemy", false, "1 enemy"],
    ["allied", false, "1 allied"],
    ["self", false, "1 yours"],
  ],
);
ctx = overlayCtx();
assert.equal(ctx.totalArcs, 1, "rings: enemy only before Shift");

pressShift();
h = hud();
assert.equal(h.verdict, "SAMs can stop 2 warheads", "the ally's missile now counts against you");
assert.equal(h.betray, true);
assert.equal(h.sidesHidden, true, "the verdict already counts them as enemy");
flushFrames(2);
ctx = overlayCtx();
assert.equal(ctx.totalArcs, 2, "rings: allied SAM counts as hostile while Shift is held");
const bold = ctx.strokes.find((s) => s.width === 2.25);
assert.ok(bold && bold.arcs === 2, "both hostile rings covering the cursor are highlighted");

releaseShift();
h = hud();
assert.equal(h.betray, false);
assert.equal(h.sidesHidden, false, "an ally that could turn on you is worth listing");
flushFrames(2);
assert.equal(overlayCtx().totalArcs, 1, "rings return to enemy-only after Shift is released");

// Moving without Shift also clears the modifier.
pressShift();
moveToWorld(50, 50);
assert.equal(hud().betray, false);

// ===========================================================================
// 14. In-game toolbar: clickable toggles, betrayal pin, collapse, action buttons
// ===========================================================================
// State carried in from earlier sections: SAM rings ON, weak markers ON,
// heatmap / trade / landing / betray OFF.
resetUnits(13000);
ownerOfTile = () => 1;
addSam({ x: 60, y: 50, ownerID: 2, level: 1 }); // enemy
addSam({ x: 20, y: 50, ownerID: 3, level: 1 }); // ally
addSam({ x: 50, y: 65, ownerID: 1, level: 1 }); // own
selectNukes();
leaveWindow();
moveToWorld(50, 50);
flushFrames(2);
let t = tray();
assert.equal(t.buttons.rings.dataset.on, "1", "toolbar reflects ring state");
assert.equal(t.buttons.weak.dataset.on, "1");
assert.equal(t.buttons.heatmap.dataset.on, "0");
assert.equal(overlayCtx().totalArcs, 1, "enemy ring only");

// Clicking SAM rings turns them off and persists.
clickTray("rings");
assert.equal(storageData["openfrontAssistant.rings"], "0");
assert.equal(tray().buttons.rings.dataset.on, "0");
assert.equal(overlayCtx().totalArcs, 0, "rings hidden after toolbar click");

// Clicking SAM heat toggles the heatmap on and off.
clickTray("heatmap");
assert.equal(storageData["openfrontAssistant.heatmap"], "1");
assert.equal(tray().buttons.heatmap.dataset.on, "1");
assert.deepEqual(tray().keys, ["heatmap"]);
assert.ok(overlayCtx().totalRects > 0, "heatmap drawn after toolbar click");
clickTray("heatmap");
assert.equal(storageData["openfrontAssistant.heatmap"], "0");
assert.equal(tray().buttons.heatmap.dataset.on, "0");
assert.equal(overlayCtx().totalRects, 0);

// Trade heat toggle.
clickTray("trade");
assert.equal(storageData["openfrontAssistant.tradeHeat"], "1");
assert.deepEqual(tray().keys, ["trade"]);
clickTray("trade");
assert.equal(storageData["openfrontAssistant.tradeHeat"], "0");

// Landing toggle.
clickTray("landing");
assert.equal(storageData["openfrontAssistant.landingZones"], "1");
assert.deepEqual(tray().keys, ["landing"]);
clickTray("landing");
assert.equal(storageData["openfrontAssistant.landingZones"], "0");
assert.deepEqual(tray().keys, [], "map keys hide once their overlays are off");

// Weak markers toggle.
clickTray("weak");
assert.equal(storageData["openfrontAssistant.weakMarkers"], "0");
clickTray("weak");
assert.equal(storageData["openfrontAssistant.weakMarkers"], "1");

// Rings back on for the betray check.
clickTray("rings");
assert.equal(storageData["openfrontAssistant.rings"], "1");
flushFrames(2);
assert.equal(overlayCtx().totalArcs, 1);

// Betray button pins the Shift preview without holding Shift.
clickTray("betray");
assert.equal(storageData["openfrontAssistant.betrayPinned"], "1");
assert.equal(tray().buttons.betray.dataset.on, "1");
h = hud();
assert.equal(h.betray, true);
assert.equal(h.verdict, "SAMs can stop 2 warheads");
flushFrames(2);
assert.equal(overlayCtx().totalArcs, 2, "ally ring joins while betray is pinned");
clickTray("betray");
assert.equal(storageData["openfrontAssistant.betrayPinned"], "0");
assert.equal(hud().betray, false);
flushFrames(2);
assert.equal(overlayCtx().totalArcs, 1);

// Collapse / expand the toolbar.
clickTray("head");
assert.equal(tray().body.hidden, true, "toolbar collapses");
assert.equal(storageData["openfrontAssistant.trayOpen"], "0");
clickTray("head");
assert.equal(tray().body.hidden, false, "toolbar expands again");
assert.equal(storageData["openfrontAssistant.trayOpen"], "1");

// The toolbar's action buttons act on the last boat / silo hovered. The cursor
// has to cross other tiles to get there, so walk it the way a hand would.
plans.clear();
emitted.length = 0;
const trayHostEl = findById("openfront-assistant-tray");
let cursorAt = { x: 0, y: 0 };
function hoverWorld(wx, wy) {
  cursorAt = worldToScreen(wx, wy);
  moveTo(cursorAt.x, cursorAt.y);
}
function walkToTray(msPerStep = 16) {
  const to = { x: 216, y: 300 }; // right edge of the toolbar
  for (let i = 1; i <= 12; i++) {
    clock += msPerStep;
    moveTo(
      cursorAt.x + ((to.x - cursorAt.x) * i) / 12,
      cursorAt.y + ((to.y - cursorAt.y) * i) / 12,
    );
  }
  moveTo(200, 300, { target: trayHostEl });
  flushFrames(2);
}
assert.deepEqual(tray().detail("intercept"), { state: "off", text: "Hover an enemy boat first" });
assert.deepEqual(tray().detail("silo"), { state: "off", text: "Hover one of your silos first" });
clickTray("intercept");
clickTray("silo");
assert.equal(emitted.length, 0, "greyed-out actions send nothing");

// --- Intercept boat ---
const farBoat = addTransport({ x: 180, y: 90, ownerID: 2, targetTile: ref(110, 90) });
addTransport({ x: 100, y: 105, ownerID: 4, targetTile: ref(20, 20) }); // on the way to the toolbar
bump();
hoverWorld(180, 90);
assert.deepEqual(tray().detail("intercept"), { state: "off", text: "No warships available" });
const bw = addWarship({ x: 80, y: 90 });
bump();
assert.deepEqual(tray().detail("intercept"), { state: "ready", text: "Boat from Crimson Horde" });
walkToTray();
assert.equal(
  tray().detail("intercept").text,
  "Boat from Crimson Horde",
  "crossing another boat on the way does not steal the target",
);
assert.ok(overlayCtx().labels().includes("Intercept boat"), "the target is ringed while you're on the toolbar");
assert.equal(hud().visible, false, "no tile readout for whatever lies under the toolbar");
clickTray("intercept");
assert.equal(emitted.length, 1);
assert.ok(emitted[0] instanceof FakeMoveWarshipIntent);
assert.equal(emitted[0].tile, ref(110, 90), "sent to the hovered boat");
assert.deepEqual([...emitted[0].unitIds], [bw.id]);
h = hud();
assert.match(h.verdict, /^Sent 1 warship to intercept/);
assert.match(h.transform, /^translate3d\(224px, /, "feedback sits beside the toolbar, not over it");

// Resting on another boat does switch the target; a sunk one is forgotten.
hoverWorld(100, 105);
clock += 200;
flushFrames(1);
assert.equal(tray().detail("intercept").text, "Boat from Green Tribe");
units.forEach((u) => {
  if (u.unitType === "Transport" && u !== farBoat) u.isActive = false;
});
moveTo(200, 300, { target: trayHostEl });
bump();
assert.equal(tray().detail("intercept").state, "off", "the boat is gone, so is the target");

// --- Upgrade silo: shows the price, then asks for a second click ---
emitted.length = 0;
me._gold = 12500000n;
const bs = addSilo({ x: 150, y: 100, ownerID: 1, level: 3 });
addSilo({ x: 95, y: 115, ownerID: 1, level: 9 }); // on the way to the toolbar
bump();
hoverWorld(150, 100);
walkToTray();
assert.deepEqual(tray().detail("silo"), { state: "ready", text: "L3 → L15 · 12M gold" });
clickTray("silo");
assert.equal(emitted.length, 0, "one click never spends gold");
assert.deepEqual(tray().detail("silo"), { state: "armed", text: "Click again to spend 12M gold" });
clock += 150;
clickTray("silo");
assert.equal(emitted.length, 0, "an accidental double-click doesn't confirm");

// Gold keeps coming in, but the purchase stays what was shown.
me._gold = 14000000n;
clock += 500;
bump();
clickTray("silo");
assert.equal(emitted.length, 1);
assert.ok(emitted[0] instanceof FakeUpgradeIntent);
assert.equal(emitted[0].unitId, bs.id);
assert.equal(emitted[0].amount, 12, "buys exactly the confirmed amount");
assert.match(hud().verdict, /^Silo \+12 levels/);
assert.equal(tray().detail("silo").state, "ready", "each purchase needs its own confirmation");

// The confirmation lapses with time, on leaving, or when the silo changes.
emitted.length = 0;
clickTray("silo");
clock += 4000;
flushFrames(1);
assert.equal(tray().detail("silo").state, "ready", "lapses after 4 s");
clickTray("silo");
moveTo(400, 300);
moveTo(200, 300, { target: trayHostEl });
assert.equal(tray().detail("silo").state, "ready", "lapses when the cursor leaves the toolbar");
clickTray("silo");
clock += 500;
bs.level = 15;
bump();
clickTray("silo");
assert.equal(emitted.length, 0, "a changed silo has to be confirmed afresh");
assert.equal(tray().detail("silo").text, "Click again to spend 14M gold");
clock += 500;
me._gold = 500000n;
bump();
assert.deepEqual(tray().detail("silo"), { state: "off", text: "Needs 1M gold" });
clickTray("silo");
assert.equal(emitted.length, 0);

// ===========================================================================
// 14b. Toolbar chrome: collapsed state, tally, dragging, automatic position
// ===========================================================================
// Collapsed, the toolbar still says what is on and still warns about nukes.
assert.equal(tray().count.hidden, true, "open, the buttons already show what is on");
clickTray("head");
assert.equal(tray().count.hidden, false);
assert.equal(tray().count.textContent, "2 on");
const warned = addNuke({ ownerID: 2, targetX: 50, targetY: 60 });
bump();
assert.equal(tray().alert.hidden, false, "nuke alert shows with the toolbar collapsed");
assert.ok(!tray().body.children.includes(tray().alert), "it lives outside the part that collapses");
warned.isActive = false;
bump();
clickTray("head");

clickTray("tally");
assert.equal(tray().tallyBody.hidden, true);
assert.equal(storageData["openfrontAssistant.tallyOpen"], "0");
clickTray("tally");
assert.equal(tray().tallyBody.hidden, false);

const at = () => [trayHostEl.style.left, trayHostEl.style.top];
const settle = () => {
  clock += 1000;
  flushFrames(1);
};
moveTo(600, 300); // off the toolbar: it only repositions itself when nobody is using it
settle();
assert.deepEqual(at(), ["8px", "114px"]);
leaderboard = { right: 300, bottom: 240 };
settle();
assert.deepEqual(at(), ["8px", "248px"], "moves below the leaderboard");
leaderboard = { right: 300, bottom: 500 };
settle();
assert.deepEqual(at(), ["308px", "114px"], "moves beside it when there is no room below");
moveTo(320, 200, { target: trayHostEl });
leaderboard = null;
settle();
assert.deepEqual(at(), ["308px", "114px"], "never moves under the cursor");
moveTo(600, 300);
settle();
assert.deepEqual(at(), ["8px", "114px"]);

function dragHead(from, to) {
  const { head } = tray();
  head.fire("pointerdown", { button: 0, pointerId: 1, clientX: from[0], clientY: from[1] });
  head.fire("pointermove", { clientX: to[0], clientY: to[1] });
  head.fire("pointerup", {});
  head.fire("click", { detail: 1 });
}
dragHead([50, 120], [52, 121]);
assert.equal(tray().body.hidden, true, "a click with a slight wobble still collapses");
dragHead([50, 120], [50, 120]);
assert.equal(tray().body.hidden, false);
dragHead([50, 120], [450, 160]);
assert.deepEqual(at(), ["408px", "154px"]);
assert.equal(tray().body.hidden, false, "ending a drag doesn't collapse the toolbar");
assert.equal(storageData["openfrontAssistant.trayPos"], "408,154");
leaderboard = { right: 900, bottom: 700 };
settle();
assert.deepEqual(at(), ["408px", "154px"], "once dragged, it stays where you put it");
leaderboard = null;
dragHead([450, 160], [5000, 5000]);
assert.deepEqual(at(), ["984px", "392px"], "can't be dragged off-screen");
win.innerHeight = 420;
for (const fn of win.listeners.resize || []) fn({});
assert.deepEqual(at(), ["984px", "12px"], "a shorter window keeps the header reachable");
win.innerHeight = 800;
for (const fn of win.listeners.resize || []) fn({});
assert.deepEqual(at(), ["984px", "392px"], "and it returns when there is room again");
dragHead([1000, 400], [24, 122]);

// ===========================================================================
// 15. Tray incoming-nuke alert + toolbar action feedback without a ghost
// ===========================================================================
resetUnits(13100);
ownerOfTile = (x, y) => (y >= 50 ? 1 : 2);
addSam({ x: 60, y: 60, ownerID: 1, level: 1 }); // own, ready, covers (50,60)
addNuke({ ownerID: 2, targetX: 50, targetY: 60 });
leaveWindow();
tick = 13101;
flushFrames(2);
assert.equal(hud().visible, false, "no cursor badge with no ghost and no action");
al = tray().alert;
assert.equal(al.hidden, false, "tray shows the incoming-nuke alert");
assert.equal(al.textContent, "Incoming: 1 · covered");
assert.equal(al.dataset.state, "ok");

// No SAM cover → danger styling.
units.forEach((u) => {
  if (u.unitType === "SAM Launcher") u.pos = 190 + 190 * W;
});
bump();
al = tray().alert;
assert.equal(al.textContent, "Incoming: 1 · no SAM cover");
assert.equal(al.dataset.state, "danger");

// No incoming nukes → alert hidden.
units.forEach((u) => {
  if (u.unitType === "Atom Bomb") u.isActive = false;
});
bump();
assert.equal(tray().alert.hidden, true);

// Action feedback brings the badge up briefly even with no ghost selected.
resetUnits(13200);
ownerOfTile = () => 1;
addTransport({ x: 50, y: 50, ownerID: 2, targetTile: ref(70, 50) });
addWarship({ x: 40, y: 50 });
moveToWorld(50, 50);
assert.equal(hud().visible, false, "no tooltip without a ghost");
key("KeyX");
h = hud();
assert.equal(h.visible, true, "action feedback brings the badge up");
assert.match(h.verdict, /^Sent 1 warship to intercept/);
tick += 36;
refresh();
assert.equal(hud().visible, false, "badge hides again once the feedback expires");

// ===========================================================================
// 16. Tally: buildings built / captured / destroyed / lost, trade ships
// ===========================================================================
resetUnits(14000);
let enemyTiles = true;
ownerOfTile = (x, y) =>
  x === 100 && y === 90 ? (enemyTiles ? 2 : 1) : x >= 120 ? 2 : 1;
function counts() {
  const s = tray().stats;
  return {
    built: Number(s.built.value),
    captured: Number(s.captured.value),
    destroyed: Number(s.destroyed.value),
    lost: Number(s.lost.value),
  };
}
flushFrames(2);
const c0 = counts();
const tc0 = Number(tray().tradeCaptured);
const tl0 = Number(tray().tradeLost);

// --- Built: completes construction ---
const tsilo = addSilo({ x: 20, y: 70, ownerID: 1, building: true });
bump();
assert.equal(counts().built, c0.built, "under-construction building is not counted as built");
tsilo.underConstruction = false;
bump();
assert.equal(counts().built, c0.built + 1, "completed own structure counts as built");
addCity({ x: 25, y: 75, ownerID: 1 });
bump();
assert.equal(counts().built, c0.built + 2, "already-complete own structure counts once as built");
assert.match(tray().stats.built.title, /City 1\b/);
assert.match(tray().stats.built.title, /Missile Silo \d+/);
addCity({ x: 130, y: 70, ownerID: 2 });
bump();
assert.equal(counts().built, c0.built + 2, "other players' buildings are not your built count");

// --- Captured: an active structure changes owner to me ---
const enemyCity = addCity({ x: 100, y: 100, ownerID: 2 });
bump();
assert.equal(counts().captured, c0.captured, "not captured while still enemy-owned");
enemyCity.ownerID = 1;
bump();
assert.equal(counts().captured, c0.captured + 1, "owner change to me counts as captured");
assert.equal(counts().built, c0.built + 2, "a captured building is not counted as built twice");
assert.match(tray().stats.captured.title, /Captured: City 1/);

// --- Lost: one of mine changes owner away ---
tsilo.ownerID = 2;
bump();
assert.equal(counts().lost, c0.lost + 1, "own structure changing owner away counts as lost");

// --- Lost: one of mine disappears (destroyed while mine) ---
const myPort = addPort({ x: 30, y: 75, ownerID: 1 });
bump();
myPort.isActive = false;
bump();
assert.equal(counts().lost, c0.lost + 2, "own structure disappearing counts as lost");
assert.match(tray().stats.lost.title, /Lost: Missile Silo 1, Port 1/);

// --- Destroyed: enemy Defense Post razed on a tile that becomes mine ---
const epost = addPost({ x: 100, y: 90, ownerID: 2 });
bump();
assert.equal(counts().destroyed, c0.destroyed, "still standing → nothing destroyed");
enemyTiles = false; // tile is now mine
epost.isActive = false; // Defense Post deleted when the tile is captured
bump();
assert.equal(counts().destroyed, c0.destroyed + 1, "enemy post razed on my new tile is credited");
assert.equal(counts().lost, c0.lost + 2, "enemy losses don't count as mine");

// --- Enemy structure vanishing on enemy land with no nuke nearby: no credit ---
const farCity = addCity({ x: 150, y: 150, ownerID: 2 });
bump();
farCity.isActive = false;
bump();
assert.equal(counts().destroyed, c0.destroyed + 1, "unattributed enemy loss is not credited to me");

// --- Destroyed by my nuke: enemy structures inside the blast of a nuke that landed ---
const hnuke = addNuke({
  ownerID: 1,
  type: "Hydrogen Bomb",
  targetX: 130,
  targetY: 20,
  x: 20,
  y: 20,
});
const victim = addCity({ x: 132, y: 24, ownerID: 2 });
const outsider = addCity({ x: 195, y: 190, ownerID: 2 });
bump();
assert.equal(counts().destroyed, c0.destroyed + 1, "nuke still in flight → no credit yet");
hnuke.isActive = false; // lands
victim.isActive = false; // inside the 100-tile blast
outsider.isActive = false; // far outside the blast
bump();
assert.equal(counts().destroyed, c0.destroyed + 2, "only the enemy building inside my blast is credited");
assert.match(tray().stats.destroyed.title, /Destroyed: Defense Post 1, City 1/);

// --- Trade ships: captured / lost / arrived ---
const myPort2 = addPort({ x: 70, y: 70, ownerID: 1 });
bump();
assert.equal(Number(tray().tradeCaptured), tc0);
assert.equal(Number(tray().tradeLost), tl0);

const trader = addTradeShip({ x: 60, y: 70, ownerID: 2 });
trader.targetUnitId = myPort2.id;
bump();
assert.equal(Number(tray().tradeCaptured), tc0, "enemy trade ship is not captured yet");
trader.ownerID = 1; // captured by my warship
bump();
assert.equal(Number(tray().tradeCaptured), tc0 + 1, "ownership change to me counts as captured");

// Arriving at its destination port is not a loss.
trader.pos = ref(69, 70);
trader.isActive = false;
bump();
assert.equal(Number(tray().tradeLost), tl0, "arriving at the destination port is not a loss");
assert.equal(Number(tray().tradeCaptured), tc0 + 1);

// My trade ship captured by someone else → lost.
const trader2 = addTradeShip({ x: 40, y: 70, ownerID: 1 });
trader2.targetUnitId = myPort2.id;
bump();
trader2.ownerID = 3;
bump();
assert.equal(Number(tray().tradeLost), tl0 + 1, "my trade ship taken by another player counts as lost");

// My trade ship vanishing away from its port → lost.
const trader3 = addTradeShip({ x: 100, y: 100, ownerID: 1 });
trader3.targetUnitId = myPort2.id;
bump();
trader3.isActive = false;
bump();
assert.equal(Number(tray().tradeLost), tl0 + 2, "my trade ship vanishing away from its port counts as lost");
assert.equal(Number(tray().tradeCaptured), tc0 + 1);

// ===========================================================================
// 17. Ports & factories overlay (Alt+P / toolbar)
// ===========================================================================
panel.game = { ...game }; // a new match: nothing measured yet
resetUnits(15000);
me._loc = { x: 60, y: 60 };
const GOLD = { best: "#6ee787", some: "#ffd866", none: "#c3cad2", lost: "#ff9c94" };
// Gold labels on the map, as { text, x, y, style }.
const goldLabels = () =>
  overlayCtx().texts.filter((t) => t.kind === "fill" && /^([+−]\d|0$)/.test(t.text));
const goldTexts = () => goldLabels().map((t) => t.text);
function econRows() {
  const box = (function find(node) {
    for (const c of node.children || []) {
      if (c.className === "econ") return c;
      const hit = find(c);
      if (hit) return hit;
    }
    return null;
  })(findById("openfront-assistant-tray").shadowRoot);
  return box.children
    .filter((c) => c.className === "econ-row")
    .map((c) => c.children.map((x) => x.textContent).join(": "));
}
function runTicks(n, step = 10) {
  for (let i = 0; i < n; i += step) {
    tick += step;
    refresh();
  }
  flushFrames(2);
}
const kilo = (text) => {
  const m = /\+([\d.]+)([kM])$/.exec(text);
  assert.ok(m, "a gain, got: " + text);
  return Number(m[1]) * (m[2] === "M" ? 1000 : 1);
};
// A trade ship between two ports with a route of `len` tiles, launched now.
function launchTrade(from, to, len) {
  const ship = addTradeShip({ ownerID: from.ownerID, targetUnitId: to.id });
  ship.pos = from.pos;
  const refs = new Array(len).fill(from.pos);
  refs[len - 1] = to.pos;
  setPlan(ship, { startTick: tick, ticksPerStep: 1, refs });
  bump();
  return ship;
}

const ecoPort = addPort({ x: 60, y: 60, ownerID: 1 });
const ecoEnemy = addPort({ x: 100, y: 60, ownerID: 2 });
bump();
flushFrames(2);
assert.deepEqual(goldTexts(), [], "off by default");

key("KeyP");
assert.equal(storageData["openfrontAssistant.profits"], "1");
assert.equal(tray().buttons.profits.dataset.on, "1");
assert.deepEqual(tray().keys, ["rings", "profits"]);
flushFrames(2);
assert.deepEqual(econRows(), ["Any port: measuring…", "Factories: none yet"]);
assert.deepEqual(goldTexts(), [], "ports with nothing to act on stay blank");

// --- Losses: gold of captured ships per minute, from the second one on -----
// A 400-tile route pays 75000 / (1 + e^-3) + 50 * 400 = 91.4k. Two of those in
// two minutes are 91k a minute.
const lostA = launchTrade(ecoPort, ecoEnemy, 400);
lostA.ownerID = 4;
bump();
flushFrames(2);
assert.deepEqual(goldTexts(), [], "a single capture is bad luck");
const lostB = launchTrade(ecoEnemy, ecoPort, 400);
lostB.ownerID = 4;
bump();
flushFrames(2);
assert.deepEqual(goldTexts(), ["−91k"], "ships sailing to me count too, the enemy port stays blank");
const lossLabel = goldLabels()[0];
assert.equal(lossLabel.style, GOLD.lost);
const ecoAt = worldToScreen(60.5, 60.5);
assert.ok(Math.abs(lossLabel.x - ecoAt.x) < 1, "centred on the port");
assert.ok(lossLabel.y > ecoAt.y + 13, "below the icon: the game writes the level above it");

// Ships I capture myself are no loss.
const prize = launchTrade(ecoEnemy, ecoPort, 400);
prize.ownerID = 1;
bump();
flushFrames(2);
assert.deepEqual(goldTexts(), ["−91k"]);
// Taking my own ship back undoes its loss.
lostA.ownerID = 1;
bump();
flushFrames(2);
assert.deepEqual(goldTexts(), [], "one capture left");
lostA.ownerID = 4;
bump();
units.clear();
units.set(ecoPort.id, ecoPort);
units.set(ecoEnemy.id, ecoEnemy);

// --- Ports: what one more level adds ---------------------------------------
runTicks(1300);
assert.deepEqual(goldTexts(), [], "losses are forgotten after two minutes");
const routePay = { 120: 6338, 200: 13557, 400: 91443, 600: 104991 }; // the game's payouts
function trade(rounds, len, lobbyMultiplier = 1) {
  for (let i = 0; i < rounds; i++) {
    const ship = launchTrade(i % 2 ? ecoPort : ecoEnemy, i % 2 ? ecoEnemy : ecoPort, len);
    runTicks(50);
    ship.pos = units.get(ship.targetUnitId).pos;
    ship.isActive = false;
    me._tradeGold += routePay[len] * lobbyMultiplier;
    bump();
    units.delete(ship.id);
  }
}
trade(30, 200);
const shortGain = kilo(econRows()[0]);
assert.match(econRows()[0], /^Your port: \+\d+k$/);
assert.deepEqual(goldTexts(), [], "the number is in the toolbar, not on the port");
trade(60, 400);
const longGain = kilo(econRows()[0]);
assert.ok(longGain > shortGain * 4, `long routes make a level worth more (${longGain}k vs ${shortGain}k)`);

// The lobby pays double: the figures follow the real tradeGold() total.
trade(60, 400, 2);
const doubled = kilo(econRows()[0]) / longGain;
assert.ok(doubled > 1.6 && doubled < 2.1, `scaled to real income (x${doubled.toFixed(2)})`);

// Captured ships don't pay, so a pirated port is worth less.
const beforePirates = kilo(econRows()[0]);
for (let i = 0; i < 40; i++) {
  const ship = launchTrade(i % 2 ? ecoPort : ecoEnemy, i % 2 ? ecoEnemy : ecoPort, 400);
  ship.ownerID = 4;
  runTicks(50);
  units.delete(ship.id);
}
const pirated = kilo(econRows()[0]) / beforePirates;
assert.ok(pirated < 0.5, `captures lower the value of a level (x${pirated.toFixed(2)})`);

// A second port that does far better gets named, and marked on the map.
const ecoStar = addPort({ x: 60, y: 120, ownerID: 1 });
for (let i = 0; i < 60; i++) {
  const good = launchTrade(ecoStar, ecoEnemy, 600);
  const poor = launchTrade(ecoPort, ecoEnemy, 120);
  runTicks(40);
  for (const ship of [good, poor]) {
    ship.pos = ecoEnemy.pos;
    ship.isActive = false;
  }
  me._tradeGold += routePay[600] + routePay[120];
  bump();
  units.delete(good.id);
  units.delete(poor.id);
}
flushFrames(2);
assert.match(econRows()[0], /^Best port: \+/);
assert.equal(goldTexts().length, 1, "only the port that stands out is marked");
assert.equal("Best port: " + goldTexts()[0], econRows()[0]);
assert.equal(goldLabels()[0].style, GOLD.best);
assert.ok(goldLabels()[0].y > worldToScreen(60.5, 120.5).y);

// Once it loses ships it needs protection first: red, and no longer named.
const starRow = econRows()[0];
for (let i = 0; i < 2; i++) {
  const ship = launchTrade(ecoStar, ecoEnemy, 600);
  ship.ownerID = 4;
  bump();
  units.delete(ship.id);
}
bump();
flushFrames(2);
assert.match(econRows()[0], /^Any port: \+/);
assert.deepEqual(goldTexts().map((t) => t[0]), ["−"]);
runTicks(1210); // forgotten after two minutes
assert.match(econRows()[0], /^Best port: \+/, "was " + starRow);

// Placement compares a new port with that upgrade.
isLandAt = (x) => x < 100;
panel.uiState.ghostStructure = "Port";
moveToWorld(99.5, 60.5);
assert.match(hud().verdict, /^Port here: /);
assert.equal(hud().detail.text, "Upgrading a port adds more: " + goldTexts()[0]);
assert.equal(hud().state, "warn");
panel.uiState.ghostStructure = null;
isLandAt = () => true;

// --- Factories: what one more level adds, on each factory ------------------
panel.game = { ...game };
resetUnits(40000);
const cityA = addCity({ x: 70, y: 20, ownerID: 1, hasTrainStation: true });
const cityB = addCity({ x: 90, y: 20, ownerID: 1, hasTrainStation: true });
const facGood = addFactory({ x: 40, y: 40, level: 2 });
const facPoor = addFactory({ x: 40, y: 90 });
const facDead = addFactory({ x: 40, y: 140 });
addFactory({ x: 120, y: 120, ownerID: 2 });
bump();
flushFrames(2);
assert.deepEqual(econRows(), ["Ports: none yet", "Best factory: measuring…"]);
assert.deepEqual(goldTexts(), []);
function sendTrain(factory, stops, wait = 1) {
  const train = addTrain({ ownerID: factory.ownerID });
  train.pos = factory.pos;
  bump();
  for (let i = 0; i < stops; i++) {
    train.pos = (i % 2 ? cityB : cityA).pos;
    for (let k = 0; k <= wait; k++) bump(); // waiting at a station is one stop
  }
  units.delete(train.id);
  bump();
}
sendTrain(facGood, 6);
flushFrames(2);
assert.deepEqual(goldTexts(), [], "one train says little");
for (let i = 0; i < 14; i++) {
  sendTrain(facGood, 6);
  sendTrain(facPoor, 4);
  runTicks(60);
}
const facLabels = goldLabels();
assert.equal(facLabels.length, 3, "all three of mine, not the enemy's");
const facAt = (f) => {
  const p = worldToScreen((f.pos % W) + 0.5, Math.floor(f.pos / W) + 0.5);
  return facLabels.find((t) => Math.abs(t.x - p.x) < 1 && t.y > p.y && t.y < p.y + 60);
};
assert.equal(facAt(facGood).style, GOLD.best);
assert.equal(econRows()[1], "Best factory: " + facAt(facGood).text);
assert.equal(facAt(facPoor).style, GOLD.some);
assert.ok(kilo(facAt(facGood).text) > 1.3 * kilo(facAt(facPoor).text));
assert.equal(facAt(facDead).text, "0", "a factory that never sends a train");
assert.equal(facAt(facDead).style, GOLD.none);

// Trains that wait longer at each station don't earn more.
const facBefore = kilo(facAt(facGood).text);
for (let i = 0; i < 25; i++) {
  sendTrain(facGood, 6, 4);
  sendTrain(facPoor, 4, 4);
  runTicks(30);
}
const facAfter = kilo(econRows()[1]);
assert.ok(facAfter < facBefore * 1.3, `${facBefore}k, then ${facAfter}k`);

// Zoomed out to the game's dots, only the factories worth it keep a number.
CAM.scale = 1;
bump();
flushFrames(2);
assert.equal(goldTexts().includes("0"), false);
assert.ok(goldTexts().length >= 1 && goldTexts().length <= 3);
CAM.scale = 2;
bump();

// The toolbar button turns it all off and on again.
clickTray("profits");
assert.equal(storageData["openfrontAssistant.profits"], "0");
assert.equal(tray().buttons.profits.dataset.on, "0");
assert.deepEqual(tray().keys, ["rings"], "its readout goes with it");
assert.deepEqual(goldTexts(), []);
clickTray("profits");
assert.equal(storageData["openfrontAssistant.profits"], "1");
flushFrames(2);
assert.equal(goldTexts().length, 3, "it kept measuring");
key("KeyP");
assert.equal(storageData["openfrontAssistant.profits"], "0");
panel.game = game;

console.log("All SAM coverage userscript tests passed.");
