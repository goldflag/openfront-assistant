// ==UserScript==
// @name         OpenFront Assistant
// @namespace    local.openfront.assistant
// @version      6.1.0
// @description  OpenFront tactical helper with an in-game toolbar: SAM coverage with saturation + reload countdown, enemy SAM heatmap, enemy range rings, incoming-nuke check, attack estimator, weakest nearby targets, placement coach, trade-traffic heat, landing zones, port/factory upgrade advice, transport intercept & nuke-lead markers, mega-silo upgrades, and a built/captured/destroyed/lost tally.
// @homepageURL  https://github.com/goldflag/openfront-assistant
// @supportURL   https://github.com/goldflag/openfront-assistant/issues
// @updateURL    https://raw.githubusercontent.com/goldflag/openfront-assistant/main/openfront-assistant.user.js
// @downloadURL  https://raw.githubusercontent.com/goldflag/openfront-assistant/main/openfront-assistant.user.js
// @match        https://openfront.io/*
// @match        https://*.openfront.io/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // Config — tweak these if you like
  // ---------------------------------------------------------------------------
  const OFFSET_X = 18; // badge: px right of the cursor
  const OFFSET_Y = 20; // badge: px below the cursor
  const EDGE_MARGIN = 8; // badge: keep-out distance from the viewport edges
  const REFRESH_MS = 100; // badge refresh while the cursor is still (game ticks ~10 Hz)
  // The cursor badge is noisy while you're just playing, so it only shows while
  // you are aiming a nuke, placing a building (a build ghost is active), or for
  // a moment after an action (Alt+X / Alt+U / toolbar buttons).
  const TOOLTIP_ONLY_WHILE_AIMING = true;

  // Hotkeys (Alt / Option + letter; physical key codes so macOS Option+letter works)
  const HEATMAP_KEY = "KeyH"; // enemy SAM coverage heatmap
  const RINGS_KEY = "KeyR"; // always-visible enemy range rings
  const TRADE_KEY = "KeyT"; // trade-traffic heat + enemy trade-ship rings
  const WEAK_KEY = "KeyW"; // weakest nearby target markers
  const LANDING_KEY = "KeyL"; // safe landing-zone shading on enemy coasts
  const PROFITS_KEY = "KeyP"; // port & factory upgrade advice
  const INTERCEPT_KEY = "KeyX"; // send nearest warships to intercept hovered enemy transport
  const SILO_KEY = "KeyU"; // bulk-upgrade hovered missile silo (+ up to 50 levels)

  const STORE_HEATMAP = "openfrontAssistant.heatmap";
  const STORE_RINGS = "openfrontAssistant.rings";
  const STORE_TRADE = "openfrontAssistant.tradeHeat";
  const STORE_WEAK = "openfrontAssistant.weakMarkers";
  const STORE_LANDING = "openfrontAssistant.landingZones";
  const STORE_PROFITS = "openfrontAssistant.profits";
  const STORE_BETRAY = "openfrontAssistant.betrayPinned";
  const STORE_TRAY_OPEN = "openfrontAssistant.trayOpen";
  const STORE_TALLY_OPEN = "openfrontAssistant.tallyOpen";
  const STORE_TRAY_POS = "openfrontAssistant.trayPos"; // "x,y" once dragged

  const RING_READY = "rgba(255, 92, 92, 0.5)";
  const RING_RELOADING = "rgba(255, 92, 92, 0.3)";
  const RING_ACTIVE = "rgba(255, 107, 107, 0.95)";
  // Heatmap bucket fills for 1, 2 and 3+ covering enemy SAMs.
  const HEAT_FILLS = [
    "rgba(255, 214, 102, 0.24)",
    "rgba(255, 138, 76, 0.34)",
    "rgba(255, 77, 79, 0.44)",
  ];
  const COLORS = {
    ghostFill: "rgba(86, 211, 100, 0.25)",
    ghostRing: "rgba(126, 231, 135, 0.8)",
    weak: "rgba(255, 209, 102, 0.9)",
    weakText: "#ffd166",
    tradeShip: "rgba(211, 170, 255, 0.95)",
    landSafe: "rgba(86, 211, 100, 0.32)",
    landRisky: "rgba(255, 92, 92, 0.34)",
    landHatch: "rgba(255, 170, 170, 0.95)",
    cyan: "rgba(90, 200, 255, 0.95)",
    cyanSoft: "rgba(90, 200, 255, 0.7)",
    cyanFill: "rgba(90, 200, 255, 0.1)",
    labelOutline: "rgba(0, 0, 0, 0.75)",
    goldBest: "#6ee787",
    goldSome: "#ffd866",
    goldNone: "#c3cad2",
    goldLost: "#ff9c94",
  };

  const NUKE_TYPES = new Set([
    "Atom Bomb",
    "Hydrogen Bomb",
    "MIRV",
    "MIRV Warhead",
  ]);
  const NUKE_GHOSTS = new Set(["Atom Bomb", "Hydrogen Bomb"]);
  const FALLBACK_NUKE_RADIUS = {
    "Atom Bomb": 30,
    "Hydrogen Bomb": 100,
    "MIRV Warhead": 18,
  };
  // Structures a SAM launcher is worth covering (own, any state).
  const COVER_STRUCTURE_TYPES = new Set([
    "Missile Silo",
    "Port",
    "City",
    "Factory",
  ]);
  const STRUCTURE_TYPES = new Set([
    "City",
    "Port",
    "Factory",
    "Defense Post",
    "SAM Launcher",
    "Missile Silo",
  ]);

  const TRADE_HEAT_CELL = 16; // tiles per trade-heat cell
  const TRADE_HEAT_DECAY = 0.985; // per game tick (~4.6 s half-life at 10 Hz)
  const WEAK_RADIUS = 160; // tiles: only consider players whose name is within this of ours
  const WEAK_COUNT = 3; // max weak targets tracked/marked
  const INTERCEPT_LEAD_TICKS = 40; // aim this far ahead along the transport's path
  const INTERCEPT_MAX_WARSHIPS = 2;
  const LEAD_SEARCH_RADIUS = 90; // tiles from cursor to look for a transport to lead
  const SILO_LEVEL_COST = 1_000_000; // missile silo cost per level (EngineConfig)
  const SILO_BULK_MAX = 50; // MAX_UPGRADE_AMOUNT: levels per upgrade intent
  const LAUNCH_ALERT_TICKS = 10; // "just fired" stays up for ~1 s

  const TRAY_WIDTH = 208; // toolbar width (px)
  const TRAY_MARGIN = 8; // toolbar: keep-out distance from the viewport edges
  const BOAT_HOVER_RADIUS = 8; // tiles: this close to a transport counts as hovering it
  const SILO_HOVER_RADIUS = 10; // tiles: same for your missile silos
  const HOVER_DWELL_MS = 150; // hover this long to switch a toolbar action's target
  const SILO_CONFIRM_MS = 4000; // the second "Upgrade silo" click must come within this
  const DOUBLE_CLICK_MS = 400; // ...but not this soon: that's an accidental double-click

  // For local development, add match lines such as:
  // @match        http://localhost:3000/*
  // @match        http://localhost:9000/*

  // Old flag is kept for cross-version duplicate protection (older installs check it).
  if (window.__openfrontAssistant || window.__openfrontSamCoverage) return;
  window.__openfrontAssistant = true;
  window.__openfrontSamCoverage = true;

  // ---------------------------------------------------------------------------
  // Persisted toggles
  // ---------------------------------------------------------------------------
  function readFlag(key, fallback) {
    try {
      const store = window.localStorage;
      const v = store ? store.getItem(key) : null;
      if (v === "1") return true;
      if (v === "0") return false;
    } catch (_) {
      /* storage can be blocked; fall through to the default */
    }
    return fallback;
  }

  function writeFlag(key, value) {
    try {
      const store = window.localStorage;
      if (store) store.setItem(key, value ? "1" : "0");
    } catch (_) {
      /* ignore */
    }
  }

  // Everything starts off; turn overlays on from the toolbar or with hotkeys.
  let heatmapOn = readFlag(STORE_HEATMAP, false);
  let ringsOn = readFlag(STORE_RINGS, false);
  let tradeHeatOn = readFlag(STORE_TRADE, false);
  let weakMarkersOn = readFlag(STORE_WEAK, false);
  let landingOn = readFlag(STORE_LANDING, false);
  let profitsOn = readFlag(STORE_PROFITS, false);
  let betrayPinned = readFlag(STORE_BETRAY, false);
  // True while Shift is held: allied SAMs are counted as hostile ("what if I
  // betray them?" preview). The toolbar's Betray button pins the same mode.
  let shiftDown = false;

  // ---------------------------------------------------------------------------
  // HUD (Shadow DOM so the game's CSS can't touch it)
  // ---------------------------------------------------------------------------
  const host = document.createElement("div");
  host.id = "openfront-assistant-badge";
  host.style.position = "fixed";
  host.style.left = "0";
  host.style.top = "0";
  host.style.zIndex = "2147483647";
  host.style.pointerEvents = "none";
  host.style.display = "none";
  host.style.willChange = "transform";

  const shadow = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = `
    .card {
      box-sizing: border-box;
      width: max-content;
      max-width: 280px;
      padding: 8px 11px 9px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(10, 13, 20, 0.9);
      box-shadow: 0 6px 22px rgba(0, 0, 0, 0.45);
      color: #b3bdc9;
      font: 500 11.5px/1.35 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      font-variant-numeric: tabular-nums;
      user-select: none;
      -webkit-user-select: none;
    }
    .verdict { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 700; line-height: 1.25; color: #e6edf3; }
    .verdict[data-state="ok"] { color: #7ee787; }
    .verdict[data-state="partial"], .verdict[data-state="warn"] { color: #e3b341; }
    .verdict[data-state="danger"] { color: #ff8b8b; }
    .tag { flex: none; padding: 0 5px; border: 1px solid rgba(227, 179, 65, 0.55); border-radius: 4px; font-size: 10px; font-weight: 600; line-height: 1.5; color: #e3b341; }
    .tag[hidden] { display: none; }
    /* Supporting lines stay neutral; only a problem gets a colour. */
    .row { margin-top: 4px; }
    .row[hidden] { display: none; }
    .row[data-state="partial"], .row[data-state="warn"] { color: #e3b341; }
    .row[data-state="danger"] { color: #ff8b8b; }
    .action { font-weight: 600; }
    .action[data-state="ok"] { color: #7ee787; }
    .sides { display: flex; flex-wrap: wrap; gap: 2px 9px; }
    .chip { display: inline-flex; align-items: center; gap: 5px; }
    .chip[hidden] { display: none; }
    .dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
    .chip.enemy .dot { background: #ff5c5c; }
    .chip.allied .dot { background: #e3b341; }
    .chip.self .dot { background: #3fb950; }
  `;
  shadow.appendChild(style);

  const card = document.createElement("div");
  card.className = "card";

  // One verdict for what the player is doing, then a few supporting lines.
  const verdictEl = document.createElement("div");
  verdictEl.className = "verdict";
  const verdictText = document.createElement("span");
  verdictText.className = "vtext";
  const betrayTag = document.createElement("span");
  betrayTag.className = "tag";
  betrayTag.textContent = "Betray preview";
  betrayTag.hidden = true;
  verdictEl.appendChild(verdictText);
  verdictEl.appendChild(betrayTag);

  function makeChip(cls) {
    const chip = document.createElement("span");
    chip.className = "chip " + cls;
    chip.hidden = true;
    const dot = document.createElement("span");
    dot.className = "dot";
    const text = document.createElement("span");
    chip.appendChild(dot);
    chip.appendChild(text);
    return { chip, text };
  }
  const enemyChip = makeChip("enemy");
  const alliedChip = makeChip("allied");
  const selfChip = makeChip("self");

  function makeRow(cls) {
    const el = document.createElement("div");
    el.className = "row " + cls;
    el.hidden = true;
    return el;
  }
  const sidesEl = makeRow("sides");
  const sidesLbl = document.createElement("span");
  sidesLbl.textContent = "SAMs here:";
  sidesEl.appendChild(sidesLbl);
  sidesEl.appendChild(enemyChip.chip);
  sidesEl.appendChild(alliedChip.chip);
  sidesEl.appendChild(selfChip.chip);
  const missilesEl = makeRow("missiles");
  const detailEl = makeRow("detail");
  const attackEl = makeRow("attack");
  const weakEl = makeRow("weak");
  const actionEl = makeRow("action");

  card.appendChild(verdictEl);
  card.appendChild(sidesEl);
  card.appendChild(missilesEl);
  card.appendChild(detailEl);
  card.appendChild(attackEl);
  card.appendChild(weakEl);
  card.appendChild(actionEl);
  shadow.appendChild(card);

  // ---------------------------------------------------------------------------
  // Map overlay canvas (heatmap + rings + markers), under the game's HUD
  // ---------------------------------------------------------------------------
  const overlay = document.createElement("canvas");
  overlay.id = "openfront-assistant-overlay";
  overlay.style.position = "fixed";
  overlay.style.left = "0";
  overlay.style.top = "0";
  overlay.style.width = "100%";
  overlay.style.height = "100%";
  overlay.style.pointerEvents = "none";
  overlay.style.zIndex = "5";
  overlay.width = 1;
  overlay.height = 1;

  let overlayCtx = null;
  try {
    overlayCtx = overlay.getContext ? overlay.getContext("2d") : null;
  } catch (_) {
    overlayCtx = null;
  }

  // ---------------------------------------------------------------------------
  // In-game toolbar + tally (always-visible clickable UI, so hotkeys are optional)
  // ---------------------------------------------------------------------------
  const trayHost = document.createElement("div");
  trayHost.id = "openfront-assistant-tray";
  trayHost.style.position = "fixed";
  trayHost.style.left = TRAY_MARGIN + "px";
  trayHost.style.top = TRAY_MARGIN + "px";
  trayHost.style.zIndex = "150";
  trayHost.style.pointerEvents = "auto";

  const trayShadow = trayHost.attachShadow({ mode: "open" });
  const trayStyle = document.createElement("style");
  trayStyle.textContent = `
    .tray {
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      width: ${TRAY_WIDTH}px;
      max-height: calc(100vh - ${TRAY_MARGIN * 2}px);
      padding: 6px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(10, 13, 20, 0.9);
      box-shadow: 0 6px 22px rgba(0, 0, 0, 0.4);
      color: #e6edf3;
      font: 600 11px/14px ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      font-variant-numeric: tabular-nums;
      user-select: none;
      -webkit-user-select: none;
    }
    button {
      box-sizing: border-box;
      font: inherit;
      color: inherit;
      cursor: pointer;
      margin: 0;
      text-align: left;
      transition: background-color 120ms ease-out, border-color 120ms ease-out;
    }
    button:focus-visible { outline: 2px solid #58a6ff; outline-offset: 1px; }

    .head, .tally-head {
      display: flex;
      align-items: center;
      gap: 7px;
      width: 100%;
      padding: 3px 7px;
      border: 0;
      border-radius: 6px;
      background: transparent;
    }
    .head { flex: none; cursor: grab; touch-action: none; font-size: 12px; font-weight: 700; }
    .tray[data-dragging="1"] .head { cursor: grabbing; }
    .head:hover, .tally-head:hover { background: rgba(255, 255, 255, 0.07); }
    .grip { flex: none; width: 6px; height: 10px; background: radial-gradient(circle, #8b949e 1px, transparent 1.2px) 0 0 / 3px 3.33px; }
    .count { padding: 0 6px; border-radius: 8px; background: rgba(88, 166, 255, 0.24); color: #c9e3ff; font-size: 10px; font-weight: 600; line-height: 1.6; }
    .count[hidden] { display: none; }
    .chev { flex: none; width: 5px; height: 5px; margin: 0 2px 0 auto; border: solid #9aa4b2; border-width: 0 1.5px 1.5px 0; transform: rotate(-45deg); transition: transform 120ms ease-out; }
    [data-open="1"] > .chev { transform: translateY(-1px) rotate(45deg); }

    .alert {
      flex: none;
      margin-top: 4px;
      padding: 4px 7px;
      border-radius: 6px;
      border: 1px solid rgba(227, 179, 65, 0.55);
      background: rgba(227, 179, 65, 0.16);
      color: #f0c75e;
      font-weight: 700;
    }
    .alert[hidden] { display: none; }
    .alert[data-state="ok"] { background: rgba(86, 211, 100, 0.16); border-color: rgba(86, 211, 100, 0.5); color: #7ee787; }
    .alert[data-state="danger"] { background: rgba(255, 92, 92, 0.2); border-color: rgba(255, 92, 92, 0.65); color: #ffa3a3; }

    .body {
      display: flex;
      flex-direction: column;
      gap: 1px;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: rgba(255, 255, 255, 0.25) transparent;
    }
    .body[hidden] { display: none; }
    .body > * { flex: none; }
    .group { padding: 5px 7px 0; color: #9aa4b2; font-size: 10px; font-weight: 600; }

    .btn {
      width: 100%;
      padding: 2px 6px;
      border: 1px solid transparent;
      border-radius: 6px;
      background: transparent;
    }
    .btn:hover { background: rgba(255, 255, 255, 0.09); }
    .btn[data-on="1"] { background: rgba(88, 166, 255, 0.2); border-color: rgba(88, 166, 255, 0.6); color: #ffffff; }
    .btn[data-on="1"]:hover { background: rgba(88, 166, 255, 0.3); }
    .line { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; }
    kbd { font: 500 9.5px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #8b949e; white-space: nowrap; }
    .btn[data-on="1"] kbd { color: #c9e3ff; }

    /* Map key for an overlay, shown under its button while it is on. */
    .key { display: flex; align-items: center; gap: 4px; color: #c5d5e6; font-size: 10px; font-weight: 500; white-space: nowrap; }
    .key[hidden] { display: none; }
    .key span + .sw { margin-left: 5px; }
    .sw { box-sizing: border-box; flex: none; width: 9px; height: 9px; border-radius: 2px; }
    .sw.ring { border-radius: 50%; border: 1.5px solid; }
    .sw.dash { border-style: dashed; }
    .sw.sam { border-color: #ff6b6b; }
    .sw.h1 { background: #d9b857; }
    .sw.h2 { background: #f08548; }
    .sw.h3 { background: #ff4d4f; }
    .sw.traffic { background: #b77bff; }
    .sw.ship { border-color: #d3aaff; }
    .sw.safe { background: #56d364; }
    .sw.risky { background: repeating-linear-gradient(135deg, #ff8080 0 1.5px, #6d2f35 1.5px 3.2px); }

    .econ { padding: 2px 7px 3px; color: #9aa4b2; font-size: 10px; font-weight: 500; }
    .econ[hidden] { display: none; }
    .econ-row { display: flex; justify-content: space-between; gap: 6px; color: #e6edf3; font-size: 11px; font-weight: 600; line-height: 16px; }
    .econ .gain { color: #9aa4b2; }
    .econ .gain[data-known="1"] { color: #6ee787; font-weight: 700; }
    .econ .loss { color: #ff9c94; font-weight: 700; }

    /* Actions do something in the game, so they don't look like toggles. */
    .btn.act { margin-top: 2px; padding: 2px 6px; border-color: rgba(255, 255, 255, 0.2); background: rgba(255, 255, 255, 0.07); }
    .btn.act:hover { background: rgba(255, 255, 255, 0.14); }
    .detail { overflow: hidden; color: #b3bdc9; font-size: 10px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
    .btn.act[data-state="off"] { border-color: rgba(255, 255, 255, 0.09); background: transparent; color: #8b949e; cursor: default; }
    .btn.act[data-state="off"] .detail { color: #8b949e; }
    .btn.act[data-state="armed"] { border-color: #e3b341; background: rgba(227, 179, 65, 0.2); }
    .btn.act[data-state="armed"] .detail { color: #ffd98a; font-weight: 700; }

    .tally { margin-top: 5px; padding-top: 3px; border-top: 1px solid rgba(255, 255, 255, 0.1); }
    .tally-head { color: #9aa4b2; font-size: 10px; }
    .tally-body { padding: 2px 0 1px; }
    .tally-body[hidden] { display: none; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 4px; }
    .stat { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; padding: 1px 7px; border-radius: 5px; background: rgba(255, 255, 255, 0.045); }
    .stat .num { font-weight: 700; }
    .stat.built .num { color: #7ee787; }
    .stat.captured .num { color: #79c0ff; }
    .stat.destroyed .num { color: #ffa657; }
    .stat.lost .num { color: #ff8b8b; }
    .stat .lbl { color: #9aa4b2; font-size: 10px; font-weight: 500; }
    .trade { padding: 2px 7px 0; color: #9aa4b2; font-size: 10px; font-weight: 500; white-space: nowrap; }
    .trade b { color: #e6edf3; }

    @media (prefers-reduced-motion: reduce) {
      button, .chev { transition: none; }
    }
  `;
  trayShadow.appendChild(trayStyle);

  function stopClick(e) {
    if (e && typeof e.preventDefault === "function") e.preventDefault();
    if (e && typeof e.stopPropagation === "function") e.stopPropagation();
  }
  function makeSpan(cls, text) {
    const el = document.createElement("span");
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  }

  const tray = document.createElement("div");
  tray.className = "tray";
  const trayHead = document.createElement("button");
  trayHead.className = "head";
  trayHead.type = "button";
  trayHead.title = "Click to collapse or expand, drag to move";
  const trayCount = makeSpan("count");
  trayCount.hidden = true;
  trayHead.appendChild(makeSpan("grip"));
  trayHead.appendChild(makeSpan("", "Assistant"));
  trayHead.appendChild(trayCount);
  trayHead.appendChild(makeSpan("chev"));

  // Outside the collapsible body: a nuke warning has to show either way.
  const trayAlert = document.createElement("div");
  trayAlert.className = "alert";
  trayAlert.hidden = true;

  const trayBody = document.createElement("div");
  trayBody.className = "body";

  let trayOpen = readFlag(STORE_TRAY_OPEN, true);
  let tallyOpen = readFlag(STORE_TALLY_OPEN, true);

  function makeTrayButton(id, label, keyText, onClick) {
    const btn = document.createElement("button");
    btn.className = "btn";
    btn.type = "button";
    btn.dataset.act = id;
    btn.title = label + (keyText ? " (" + keyText + ")" : "");
    const line = document.createElement("div");
    line.className = "line";
    line.appendChild(makeSpan("name", label));
    if (keyText) {
      const k = document.createElement("kbd");
      k.textContent = keyText;
      line.appendChild(k);
    }
    btn.appendChild(line);
    btn.addEventListener("click", function (e) {
      stopClick(e);
      onClick();
      if (typeof btn.blur === "function") btn.blur();
    });
    return btn;
  }

  // Adds an overlay's map key to its button: [swatch class, label] pairs.
  function addKey(btn, id, entries) {
    const key = document.createElement("div");
    key.className = "key";
    key.dataset.key = id;
    key.hidden = true;
    for (let i = 0; i < entries.length; i++) {
      key.appendChild(makeSpan("sw " + entries[i][0]));
      key.appendChild(makeSpan("", entries[i][1]));
    }
    btn.appendChild(key);
    return key;
  }

  // Action buttons carry a second line naming their target and cost, or what
  // is missing. "off" is only a look: a disabled button would let the click
  // through to the game.
  function makeActionButton(id, label, keyText, onClick) {
    const btn = makeTrayButton(id, label, keyText, onClick);
    btn.className = "btn act";
    const detail = document.createElement("div");
    detail.className = "detail";
    btn.appendChild(detail);
    return { btn: btn, detail: detail };
  }
  function setActionButton(ui, state, text) {
    if (ui.btn.dataset.state !== state) {
      ui.btn.dataset.state = state;
      ui.btn.setAttribute("aria-disabled", state === "off" ? "true" : "false");
    }
    if (ui.detail.textContent !== text) ui.detail.textContent = text;
  }

  function toggleHeatmap() {
    heatmapOn = !heatmapOn;
    writeFlag(STORE_HEATMAP, heatmapOn);
    afterToggleChange();
  }
  function toggleRings() {
    ringsOn = !ringsOn;
    writeFlag(STORE_RINGS, ringsOn);
    afterToggleChange();
  }
  function toggleTradeHeat() {
    tradeHeatOn = !tradeHeatOn;
    writeFlag(STORE_TRADE, tradeHeatOn);
    afterToggleChange();
  }
  function toggleWeak() {
    weakMarkersOn = !weakMarkersOn;
    writeFlag(STORE_WEAK, weakMarkersOn);
    afterToggleChange();
  }
  function toggleLanding() {
    landingOn = !landingOn;
    writeFlag(STORE_LANDING, landingOn);
    afterToggleChange();
  }
  function toggleProfits() {
    profitsOn = !profitsOn;
    writeFlag(STORE_PROFITS, profitsOn);
    afterToggleChange();
  }
  function toggleBetray() {
    betrayPinned = !betrayPinned;
    writeFlag(STORE_BETRAY, betrayPinned);
    afterToggleChange();
  }
  function afterToggleChange() {
    syncTray();
    requestUpdate();
  }

  const btnRings = makeTrayButton("rings", "SAM rings", "Alt+R", toggleRings);
  const btnHeat = makeTrayButton("heatmap", "SAM heat", "Alt+H", toggleHeatmap);
  const btnTrade = makeTrayButton("trade", "Trade heat", "Alt+T", toggleTradeHeat);
  const btnWeak = makeTrayButton("weak", "Weak targets", "Alt+W", toggleWeak);
  const btnLanding = makeTrayButton("landing", "Landings", "Alt+L", toggleLanding);
  const btnProfits = makeTrayButton("profits", "Ports & factories", "Alt+P", toggleProfits);
  const btnBetray = makeTrayButton("betray", "Betray preview", "Shift", toggleBetray);
  btnBetray.title = "Betray preview: count allied SAMs as enemy (or hold Shift)";
  const actIntercept = makeActionButton("intercept", "Intercept boat", "Alt+X", clickIntercept);
  const actSilo = makeActionButton("silo", "Upgrade silo", "Alt+U", clickSilo);

  const keyRings = addKey(btnRings, "rings", [
    ["ring sam", "ready"],
    ["ring sam dash", "reloading"],
  ]);
  const keyHeat = addKey(btnHeat, "heatmap", [
    ["h1", "1"],
    ["h2", "2"],
    ["h3", "3+ SAMs"],
  ]);
  const keyTrade = addKey(btnTrade, "trade", [
    ["traffic", "traffic"],
    ["ring ship", "enemy ship"],
  ]);
  const keyLanding = addKey(btnLanding, "landing", [
    ["safe", "undefended"],
    ["risky", "defended"],
  ]);

  // Ports & factories has an answer instead of a key: what to upgrade next.
  function makeEconRow() {
    const row = document.createElement("div");
    row.className = "econ-row";
    const name = makeSpan("", "");
    const value = makeSpan("gain", "");
    row.appendChild(name);
    row.appendChild(value);
    return { row: row, name: name, value: value };
  }
  function setEconRow(ui, name, value) {
    if (ui.name.textContent !== name) ui.name.textContent = name;
    if (ui.value.textContent === value) return;
    ui.value.textContent = value;
    ui.value.dataset.known = value.charAt(0) === "+" ? "1" : "0";
  }
  const econBox = document.createElement("div");
  econBox.className = "econ";
  econBox.dataset.key = "profits";
  econBox.hidden = true;
  econBox.title =
    "Ports and factories cost the same to upgrade, so the bigger number is the better buy";
  const econPort = makeEconRow();
  const econFactory = makeEconRow();
  const econKey = document.createElement("div");
  econKey.appendChild(makeSpan("loss", "−"));
  econKey.appendChild(makeSpan("", " lost to captured ships"));
  econBox.appendChild(makeSpan("", "Next level adds, gold per minute"));
  econBox.appendChild(econPort.row);
  econBox.appendChild(econFactory.row);
  econBox.appendChild(econKey);

  // Every toggle with its state, for the buttons and the collapsed count.
  const TOGGLES = [
    { btn: btnRings, key: keyRings, on: () => ringsOn },
    { btn: btnHeat, key: keyHeat, on: () => heatmapOn },
    { btn: btnBetray, key: null, on: () => betrayPinned },
    { btn: btnWeak, key: null, on: () => weakMarkersOn },
    { btn: btnLanding, key: keyLanding, on: () => landingOn },
    { btn: btnTrade, key: keyTrade, on: () => tradeHeatOn },
    { btn: btnProfits, key: econBox, on: () => profitsOn },
  ];

  // Tally block: buildings built / captured / destroyed / lost + trade ships.
  const trayTally = document.createElement("div");
  trayTally.className = "tally";
  const tallyHead = document.createElement("button");
  tallyHead.className = "tally-head";
  tallyHead.type = "button";
  tallyHead.dataset.act = "tally";
  tallyHead.title = "Show or hide the tally";
  tallyHead.appendChild(makeSpan("", "Tally"));
  tallyHead.appendChild(makeSpan("chev"));
  const tallyBody = document.createElement("div");
  tallyBody.className = "tally-body";
  const tallyGrid = document.createElement("div");
  tallyGrid.className = "grid";
  function makeStat(cls, label) {
    const stat = document.createElement("div");
    stat.className = "stat " + cls;
    const num = makeSpan("num", "0");
    stat.appendChild(makeSpan("lbl", label));
    stat.appendChild(num);
    tallyGrid.appendChild(stat);
    return { stat: stat, num: num };
  }
  const statBuilt = makeStat("built", "Built");
  const statCaptured = makeStat("captured", "Captured");
  const statDestroyed = makeStat("destroyed", "Destroyed");
  const statLost = makeStat("lost", "Lost");
  const tallyTrade = document.createElement("div");
  tallyTrade.className = "trade";
  const tradeCapNum = document.createElement("b");
  tradeCapNum.textContent = "0";
  const tradeLostNum = document.createElement("b");
  tradeLostNum.textContent = "0";
  tallyTrade.appendChild(makeSpan("", "Trade ships: "));
  tallyTrade.appendChild(tradeCapNum);
  tallyTrade.appendChild(makeSpan("", " captured · "));
  tallyTrade.appendChild(tradeLostNum);
  tallyTrade.appendChild(makeSpan("", " lost"));
  tallyBody.appendChild(tallyGrid);
  tallyBody.appendChild(tallyTrade);
  trayTally.appendChild(tallyHead);
  trayTally.appendChild(tallyBody);

  function addGroup(label, buttons) {
    const title = document.createElement("div");
    title.className = "group";
    title.textContent = label;
    trayBody.appendChild(title);
    for (let i = 0; i < buttons.length; i++) trayBody.appendChild(buttons[i]);
  }
  addGroup("Enemy SAMs", [btnRings, btnHeat, btnBetray]);
  addGroup("Attack", [btnWeak, btnLanding]);
  addGroup("Economy", [btnTrade, btnProfits, econBox]);
  addGroup("Actions", [actIntercept.btn, actSilo.btn]);
  trayBody.appendChild(trayTally);
  tray.appendChild(trayHead);
  tray.appendChild(trayAlert);
  tray.appendChild(trayBody);
  trayShadow.appendChild(tray);

  tallyHead.addEventListener("click", function (e) {
    stopClick(e);
    tallyOpen = !tallyOpen;
    writeFlag(STORE_TALLY_OPEN, tallyOpen);
    syncTray();
    if (typeof tallyHead.blur === "function") tallyHead.blur();
  });

  // --- Position: where the player dragged it, else clear of the leaderboard ---
  let trayPos = readTrayPos(); // null until the toolbar has been dragged
  const trayAt = { x: -1, y: -1 }; // where it is drawn now

  function readTrayPos() {
    try {
      const raw = window.localStorage ? window.localStorage.getItem(STORE_TRAY_POS) : null;
      const parts = raw ? raw.split(",") : [];
      const x = parseFloat(parts[0]);
      const y = parseFloat(parts[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) return { x: x, y: y };
    } catch (_) {
      /* fall through to the automatic position */
    }
    return null;
  }

  // The game draws its leaderboard over us in the top-left corner, so sit under
  // it, or beside it when there is no room below.
  function autoTrayPos(h) {
    const x = TRAY_MARGIN;
    const y = Math.max(TRAY_MARGIN, Math.round(window.innerHeight * 0.38 - 190));
    const board = document.querySelector("game-left-sidebar aside");
    const box =
      board && typeof board.getBoundingClientRect === "function"
        ? board.getBoundingClientRect()
        : null;
    if (!box || !(box.right > x) || !(box.bottom > y - TRAY_MARGIN)) {
      return { x: x, y: y };
    }
    const below = Math.round(box.bottom) + TRAY_MARGIN;
    // Leave room for an alert, so its arrival can't flip the toolbar's side.
    const need = Math.max(h, trayOpen ? 440 : 80);
    if (below + need <= window.innerHeight - TRAY_MARGIN) return { x: x, y: below };
    return { x: Math.round(box.right) + TRAY_MARGIN, y: y };
  }

  function placeTray() {
    const w = tray.offsetWidth || TRAY_WIDTH;
    const h = tray.offsetHeight || 0;
    const want = trayPos || autoTrayPos(h);
    const maxX = Math.max(TRAY_MARGIN, window.innerWidth - w - TRAY_MARGIN);
    const maxY = Math.max(TRAY_MARGIN, window.innerHeight - h - TRAY_MARGIN);
    const x = Math.round(Math.min(maxX, Math.max(TRAY_MARGIN, want.x)));
    const y = Math.round(Math.min(maxY, Math.max(TRAY_MARGIN, want.y)));
    if (x === trayAt.x && y === trayAt.y) return;
    trayAt.x = x;
    trayAt.y = y;
    trayHost.style.left = x + "px";
    trayHost.style.top = y + "px";
  }

  let trayDrag = null; // { sx, sy, ox, oy, moved } while the header is held
  let swallowHeadClick = false; // the click that ends a drag must not collapse

  trayHead.addEventListener("pointerdown", function (e) {
    swallowHeadClick = false;
    if (e.button) return;
    trayDrag = {
      sx: e.clientX,
      sy: e.clientY,
      ox: trayAt.x,
      oy: trayAt.y,
      moved: false,
    };
    try {
      trayHead.setPointerCapture(e.pointerId);
    } catch (_) {
      /* dragging still works while the pointer stays on the header */
    }
  });
  trayHead.addEventListener("pointermove", function (e) {
    if (!trayDrag) return;
    const dx = e.clientX - trayDrag.sx;
    const dy = e.clientY - trayDrag.sy;
    if (!trayDrag.moved && Math.hypot(dx, dy) < 5) return;
    trayDrag.moved = true;
    tray.dataset.dragging = "1";
    trayPos = { x: trayDrag.ox + dx, y: trayDrag.oy + dy };
    placeTray();
  });
  function endTrayDrag() {
    if (!trayDrag) return;
    const moved = trayDrag.moved;
    trayDrag = null;
    if (!moved) return;
    swallowHeadClick = true;
    tray.dataset.dragging = "0";
    trayPos = { x: trayAt.x, y: trayAt.y };
    try {
      const store = window.localStorage;
      if (store) store.setItem(STORE_TRAY_POS, trayPos.x + "," + trayPos.y);
    } catch (_) {
      /* ignore */
    }
  }
  trayHead.addEventListener("pointerup", endTrayDrag);
  trayHead.addEventListener("pointercancel", endTrayDrag);
  trayHead.addEventListener("click", function (e) {
    stopClick(e);
    // detail 0 is a keyboard click, which never ends a drag.
    const swallow = swallowHeadClick && e.detail !== 0;
    swallowHeadClick = false;
    if (swallow) return;
    trayOpen = !trayOpen;
    writeFlag(STORE_TRAY_OPEN, trayOpen);
    syncTray();
    if (typeof trayHead.blur === "function") trayHead.blur();
  });
  window.addEventListener("resize", placeTray);

  // Keep the game's pointer/click handlers from reacting to tray interactions.
  const stopTrayEvent = function (e) {
    if (e && typeof e.stopPropagation === "function") e.stopPropagation();
  };
  const TRAY_EVENTS = [
    "pointerdown",
    "pointerup",
    "mousedown",
    "mouseup",
    "click",
    "dblclick",
    "wheel",
    "contextmenu",
  ];
  for (let i = 0; i < TRAY_EVENTS.length; i++) {
    trayHost.addEventListener(TRAY_EVENTS[i], stopTrayEvent);
  }

  let trayVisible = true;
  function setTrayVisible(visible) {
    if (trayVisible === visible) return;
    trayVisible = visible;
    trayHost.style.display = visible ? "block" : "none";
    if (visible) placeTray();
  }

  function syncTray() {
    let onCount = 0;
    for (let i = 0; i < TOGGLES.length; i++) {
      const t = TOGGLES[i];
      const on = t.on();
      if (on) onCount++;
      t.btn.dataset.on = on ? "1" : "0";
      t.btn.setAttribute("aria-pressed", on ? "true" : "false");
      if (t.key) t.key.hidden = !on;
    }
    trayBody.hidden = !trayOpen;
    trayHead.dataset.open = trayOpen ? "1" : "0";
    trayHead.setAttribute("aria-expanded", trayOpen ? "true" : "false");
    trayCount.textContent = onCount + " on";
    trayCount.hidden = trayOpen || onCount === 0;
    tallyBody.hidden = !tallyOpen;
    tallyHead.dataset.open = tallyOpen ? "1" : "0";
    tallyHead.setAttribute("aria-expanded", tallyOpen ? "true" : "false");
    placeTray();
  }
  syncTray();

  function updateTrayAlert(inc) {
    let text = "";
    let state = "partial";
    if (inc && inc.total > 0) {
      const n = inc.total;
      if (inc.readyCovered === n) {
        state = "ok";
        text = "Incoming: " + n + " · covered";
      } else if (inc.covered === 0) {
        state = "danger";
        text = "Incoming: " + n + " · no SAM cover";
      } else if (inc.readyCovered === 0) {
        state = "partial";
        text = "Incoming: " + n + " · covered, reloading";
      } else {
        state = "partial";
        text = "Incoming: " + n + " · " + inc.readyCovered + " covered now";
      }
    }
    if (text === "") {
      if (!trayAlert.hidden) {
        trayAlert.hidden = true;
        placeTray();
      }
      return;
    }
    trayAlert.dataset.state = state;
    if (trayAlert.textContent !== text) trayAlert.textContent = text;
    if (trayAlert.hidden) {
      trayAlert.hidden = false;
      placeTray();
    }
  }

  function mountHost() {
    const parent = document.fullscreenElement || document.documentElement;
    if (overlay.parentNode !== parent) parent.appendChild(overlay);
    if (trayHost.parentNode !== parent) parent.appendChild(trayHost);
    if (host.parentNode !== parent) parent.appendChild(host);
  }
  mountHost();

  let hostVisible = false;
  function setHostVisible(visible) {
    if (hostVisible === visible) return;
    hostVisible = visible;
    host.style.display = visible ? "block" : "none";
  }

  function place(cursorX, cursorY) {
    // offsetWidth/Height are 0 while hidden; read them after setHostVisible(true).
    const w = card.offsetWidth || 150;
    const h = card.offsetHeight || 64;
    let x = cursorX + OFFSET_X;
    let y = cursorY + OFFSET_Y;
    if (pointer.overTray) {
      // Don't cover the button that was just clicked.
      const right = trayAt.x + TRAY_WIDTH + TRAY_MARGIN;
      x = right + w > window.innerWidth - EDGE_MARGIN ? trayAt.x - w - TRAY_MARGIN : right;
      y = cursorY - Math.round(h / 2);
    }
    if (x + w > window.innerWidth - EDGE_MARGIN) x = cursorX - w - OFFSET_X;
    if (y + h > window.innerHeight - EDGE_MARGIN) y = cursorY - h - OFFSET_Y;
    x = Math.max(EDGE_MARGIN, x);
    y = Math.max(EDGE_MARGIN, y);
    host.style.transform =
      "translate3d(" + Math.round(x) + "px, " + Math.round(y) + "px, 0)";
  }

  // ---------------------------------------------------------------------------
  // Reading the live game
  //
  // OpenFront has no mod API. These are the same hooks community userscripts
  // use: the Lit HUD elements carry a public `.game` / `.uiState` / `.eventBus`
  // property, and ClientGameRunner exports the WebGL MapRenderer as
  // window.__webglView for debugging. Everything below is optional-chained so a
  // game update can only hide the badge, not break the page.
  // ---------------------------------------------------------------------------
  function getPanel() {
    return document.querySelector("control-panel");
  }

  function getGame() {
    const panel = getPanel();
    let game = panel ? panel.game : null;
    if (!game) {
      const events = document.querySelector("events-display");
      game = events ? events.game : null;
    }
    if (
      !game ||
      typeof game.unitStates !== "function" ||
      typeof game.width !== "function"
    ) {
      return null;
    }
    return game;
  }

  function getCamera() {
    const view = window.__webglView;
    const camera = view && view.renderer && view.renderer.camera;
    return camera &&
      typeof camera.screenToWorld === "function" &&
      typeof camera.worldToScreen === "function"
      ? camera
      : null;
  }

  function getUiState() {
    const panel = getPanel();
    return panel && panel.uiState ? panel.uiState : null;
  }

  function getGhostStructure() {
    const ui = getUiState();
    const g = ui ? ui.ghostStructure : null;
    return typeof g === "string" && g.length > 0 ? g : null;
  }

  function getAttackRatio() {
    const ui = getUiState();
    const r = ui ? Number(ui.attackRatio) : NaN;
    return Number.isFinite(r) && r > 0 && r <= 1 ? r : 0.2;
  }

  function canvasOffset() {
    let left = 0;
    let top = 0;
    const canvas = document.getElementById("webgl-debug-canvas");
    if (canvas && typeof canvas.getBoundingClientRect === "function") {
      const rect = canvas.getBoundingClientRect();
      left = rect.left || 0;
      top = rect.top || 0;
    }
    return { left: left, top: top };
  }

  function worldUnderPointer(camera, cursorX, cursorY) {
    const off = canvasOffset();
    const world = camera.screenToWorld(cursorX - off.left, cursorY - off.top);
    if (!world || !Number.isFinite(world.x) || !Number.isFinite(world.y)) {
      return null;
    }
    return world;
  }

  function gameTick(game) {
    return typeof game.ticks === "function" ? Number(game.ticks()) || 0 : 0;
  }

  function configNumber(config, name, fallback) {
    try {
      if (config && typeof config[name] === "function") {
        const v = Number(config[name]());
        if (Number.isFinite(v)) return v;
      }
    } catch (_) {
      /* fall through */
    }
    return fallback;
  }

  function ownerIdAt(game, x, y) {
    try {
      const w = game.width();
      const h = game.height();
      if (x < 0 || y < 0 || x >= w || y >= h) return 0;
      const ref = y * w + x;
      if (typeof game.ownerID === "function") {
        const id = game.ownerID(ref);
        return typeof id === "number" ? id : 0;
      }
      if (typeof game.owner === "function") {
        const o = game.owner(ref);
        return o &&
          typeof o.isPlayer === "function" &&
          o.isPlayer() &&
          typeof o.smallID === "function"
          ? o.smallID()
          : 0;
      }
    } catch (_) {
      /* ignore */
    }
    return 0;
  }

  function isOwnerFriendly(game, cache, ownerID) {
    if (!cache.me || !ownerID) return false;
    if (ownerID === cache.myId) return true;
    try {
      const o = game.playerBySmallID(ownerID);
      return !!(
        o &&
        typeof o.isPlayer === "function" &&
        o.isPlayer() &&
        typeof cache.me.isFriendly === "function" &&
        cache.me.isFriendly(o)
      );
    } catch (_) {
      return false;
    }
  }

  function isEnemyOwner(game, cache, ownerID) {
    if (!cache.me || !ownerID) return false;
    if (ownerID === cache.myId) return false;
    return !isOwnerFriendly(game, cache, ownerID);
  }

  // ---------------------------------------------------------------------------
  // Small formatting helpers
  // ---------------------------------------------------------------------------
  function fmtAmount(n) {
    n = Math.max(0, Math.round(Number(n) || 0));
    if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (n >= 1e4) return (n / 1e3).toFixed(1) + "k";
    if (n >= 1e3) return (n / 1e3).toFixed(2) + "k";
    return String(n);
  }

  // fmtAmount without trailing zeros: "12M", not "12.00M".
  function fmtShort(n) {
    return fmtAmount(n).replace(/\.0+(?=[kMB]$)/, "");
  }

  function truncate(text, maxLen) {
    text = String(text);
    return text.length > maxLen ? text.slice(0, maxLen - 1) + "…" : text;
  }

  // ---------------------------------------------------------------------------
  // Building the SAM list (cached per game tick)
  // ---------------------------------------------------------------------------
  const samCache = {
    game: null,
    tick: -1,
    stamp: 0,
    sams: [],
    me: null,
    myId: null,
    msPerTick: 100,
    width: 0,
    height: 0,
  };
  const MAX_SAM_RANGE = 150;
  const SAM_RANGE_DIVISOR = 480;
  const SAM_RANGE_OFFSET = 5;

  function baseRange(config, level) {
    if (config && typeof config.samRange === "function") {
      const r = config.samRange(level);
      if (Number.isFinite(r)) return r;
    }
    // Fallback mirror of Config.samRange(level), used only if config() is gone.
    return MAX_SAM_RANGE - SAM_RANGE_DIVISOR / (level + SAM_RANGE_OFFSET);
  }

  function samCooldownTicks(config) {
    return configNumber(config, "SAMCooldown", 90) || 90;
  }

  function msPerTick(config) {
    return configNumber(config, "msPerTick", 100) || 100;
  }

  function nukeOuterRadius(config, type) {
    try {
      if (config && typeof config.nukeMagnitudes === "function") {
        const m = config.nukeMagnitudes(type);
        if (m && Number.isFinite(m.outer)) return m.outer;
      }
    } catch (_) {
      /* fall through */
    }
    return FALLBACK_NUKE_RADIUS[type] || 0;
  }

  function collectSams(game) {
    const tick = gameTick(game);
    if (samCache.game === game && samCache.tick === tick) return samCache;

    const config = typeof game.config === "function" ? game.config() : null;
    const cooldown = samCooldownTicks(config);
    const tickMs = msPerTick(config);
    const width = game.width();
    const me = typeof game.myPlayer === "function" ? game.myPlayer() : null;
    const myId = me && typeof me.smallID === "function" ? me.smallID() : null;

    const sideCache = new Map();
    function sideOf(ownerID) {
      const cached = sideCache.get(ownerID);
      if (cached !== undefined) return cached;
      let side = "enemy";
      if (me) {
        if (ownerID === myId) {
          side = "self";
        } else {
          let owner = null;
          try {
            owner = game.playerBySmallID(ownerID);
          } catch (_) {
            owner = null;
          }
          if (
            owner &&
            typeof owner.isPlayer === "function" &&
            owner.isPlayer() &&
            typeof me.isFriendly === "function" &&
            me.isFriendly(owner)
          ) {
            // isFriendly covers both teammates and allies.
            side = "allied";
          }
        }
      }
      sideCache.set(ownerID, side);
      return side;
    }

    const sams = [];
    const states = game.unitStates();

    if (states && typeof states.values === "function") {
      for (const u of states.values()) {
        if (!u || u.unitType !== "SAM Launcher") continue;
        if (!u.isActive || u.underConstruction) continue;

        const level = u.level > 0 ? u.level : 1;
        const x = u.pos % width;
        const y = Math.floor(u.pos / width);

        // Mirror EngineConfig.dynamicSamRange: the radius grows while an
        // upgrade is in progress and reaches the target level's range at the end.
        let range = baseRange(config, level);
        let upgrading = false;
        let upgradeTo = level;
        let upgradeRemainSec = 0;
        if (u.samUpgradeStartTick != null && u.samUpgradeTargetLevel != null) {
          const duration = u.samUpgradeDuration || 0;
          if (duration > 0) {
            const elapsed = tick - u.samUpgradeStartTick;
            const targetRange = baseRange(config, u.samUpgradeTargetLevel);
            if (elapsed >= duration) {
              range = targetRange;
            } else if (elapsed > 0) {
              const startRange =
                u.samUpgradeStartRange != null
                  ? u.samUpgradeStartRange
                  : baseRange(config, level);
              range =
                startRange + ((targetRange - startRange) * elapsed) / duration;
              upgrading = true;
              upgradeTo = u.samUpgradeTargetLevel;
              upgradeRemainSec = ((duration - elapsed) * tickMs) / 1000;
            }
          }
        }

        // A launcher holds `level` missiles. Each entry in missileTimerQueue is
        // a launch whose slot is reloading; the front entry frees its slot at
        // queue[0] + SAMCooldown ticks (UnitImpl.isInCooldown /
        // SAMLauncherExecution.reloadMissile).
        const queue = Array.isArray(u.missileTimerQueue)
          ? u.missileTimerQueue
          : [];
        const busy = Math.min(queue.length, level);

        sams.push({
          x: x,
          y: y,
          range: range,
          range2: range * range,
          ownerID: u.ownerID,
          side: sideOf(u.ownerID),
          level: level,
          readyMissiles: Math.max(0, level - busy),
          nextReloadAt: queue.length > 0 ? queue[0] + cooldown : null,
          // queue is chronological (launch pushes, reload shifts), so the back
          // entry is the most recent launch.
          lastLaunchAt: queue.length > 0 ? queue[queue.length - 1] : null,
          upgrading: upgrading,
          upgradeTo: upgradeTo,
          upgradeRemainSec: upgradeRemainSec,
        });
      }
    }

    samCache.game = game;
    samCache.tick = tick;
    samCache.stamp++;
    samCache.sams = sams;
    samCache.me = me;
    samCache.myId = myId;
    samCache.msPerTick = tickMs;
    samCache.width = width;
    samCache.height = game.height();
    return samCache;
  }

  // ---------------------------------------------------------------------------
  // Coverage test for one world point: launchers, sides, missile saturation and
  // when the next reloading slot frees up. With `betray` held, allied SAMs count
  // as hostile.
  // ---------------------------------------------------------------------------
  function coverageAt(cache, mx, my, betray) {
    let total = 0;
    let enemy = 0;
    let allied = 0;
    let self = 0;
    let capacity = 0;
    let readyMissiles = 0;
    let nextReloadTicks = null;
    let enemyCapacity = 0;
    let enemyReady = 0;
    let enemyReloadTicks = null;
    let enemyFired = false;

    for (const s of cache.sams) {
      const dx = s.x - mx;
      const dy = s.y - my;
      if (dx * dx + dy * dy > s.range2) continue;
      total++;
      const side = betray && s.side === "allied" ? "enemy" : s.side;
      if (side === "enemy") enemy++;
      else if (side === "allied") allied++;
      else if (side === "self") self++;
      capacity += s.level;
      readyMissiles += s.readyMissiles;
      if (s.nextReloadAt != null) {
        const remain = Math.max(0, s.nextReloadAt - cache.tick);
        if (nextReloadTicks === null || remain < nextReloadTicks) {
          nextReloadTicks = remain;
        }
        if (side === "enemy" && (enemyReloadTicks === null || remain < enemyReloadTicks)) {
          enemyReloadTicks = remain;
        }
      }
      if (side !== "enemy") continue;
      enemyCapacity += s.level;
      enemyReady += s.readyMissiles;
      if (s.lastLaunchAt != null) {
        const age = cache.tick - s.lastLaunchAt;
        if (age >= 0 && age <= LAUNCH_ALERT_TICKS) enemyFired = true;
      }
    }

    return {
      total: total,
      enemy: enemy,
      allied: allied,
      self: self,
      capacity: capacity,
      readyMissiles: readyMissiles,
      nextReloadSec:
        nextReloadTicks === null
          ? null
          : (nextReloadTicks * cache.msPerTick) / 1000,
      enemyCapacity: enemyCapacity,
      enemyReady: enemyReady,
      enemyReloadSec:
        enemyReloadTicks === null
          ? null
          : (enemyReloadTicks * cache.msPerTick) / 1000,
      enemyFired: enemyFired,
      spectating: !cache.me,
      betray: !!betray && allied < total,
    };
  }

  // ---------------------------------------------------------------------------
  // Incoming nukes: hostile nukes whose landing tile is ours/allied, or is
  // covered by our (or allied) SAM net. Mirrors the nuke telegraph filter:
  // active, targetTile set, done waiting at the silo.
  // ---------------------------------------------------------------------------
  const incomingCache = { game: null, tick: -1, summary: null };

  function collectIncomingNukes(game, cache) {
    if (!cache.me) return null;
    if (incomingCache.game === game && incomingCache.tick === cache.tick) {
      return incomingCache.summary;
    }

    const width = game.width();
    const me = cache.me;
    const myId = cache.myId;
    let total = 0;
    let covered = 0;
    let readyCovered = 0;

    const states = game.unitStates();
    if (states && typeof states.values === "function") {
      for (const u of states.values()) {
        if (!u || !u.isActive || u.targetTile == null || u.waitTicks > 0) {
          continue;
        }
        if (!NUKE_TYPES.has(u.unitType)) continue;
        if (u.ownerID === myId) continue;

        // Skip nukes launched by teammates/allies.
        let ownerFriendly = false;
        try {
          const owner = game.playerBySmallID(u.ownerID);
          ownerFriendly = !!(
            owner &&
            typeof owner.isPlayer === "function" &&
            owner.isPlayer() &&
            typeof me.isFriendly === "function" &&
            me.isFriendly(owner)
          );
        } catch (_) {
          ownerFriendly = false;
        }
        if (ownerFriendly) continue;

        const tx = u.targetTile % width;
        const ty = Math.floor(u.targetTile / width);

        // Does the nuke land on our or a friendly player's tile?
        let targetFriendly = false;
        try {
          const tileOwner =
            typeof game.owner === "function" ? game.owner(u.targetTile) : null;
          if (
            tileOwner &&
            typeof tileOwner.isPlayer === "function" &&
            tileOwner.isPlayer()
          ) {
            const sid =
              typeof tileOwner.smallID === "function"
                ? tileOwner.smallID()
                : -1;
            targetFriendly =
              sid === myId ||
              (typeof me.isFriendly === "function" && me.isFriendly(tileOwner));
          }
        } catch (_) {
          targetFriendly = false;
        }

        // Friendly SAMs (ours / teammates' / allies') whose range covers the
        // landing tile.
        let hasCover = false;
        let hasReadyCover = false;
        for (const s of cache.sams) {
          if (s.side !== "self" && s.side !== "allied") continue;
          const dx = s.x - tx;
          const dy = s.y - ty;
          if (dx * dx + dy * dy > s.range2) continue;
          hasCover = true;
          if (s.readyMissiles > 0) hasReadyCover = true;
        }

        if (!targetFriendly && !hasCover) continue;
        total++;
        if (hasCover) covered++;
        if (hasReadyCover) readyCovered++;
      }
    }

    const summary = { total: total, covered: covered, readyCovered: readyCovered };
    incomingCache.game = game;
    incomingCache.tick = cache.tick;
    incomingCache.summary = summary;
    return summary;
  }

  // ---------------------------------------------------------------------------
  // World intel (cached per tick): structures, ships, transports, trade-heat
  // accumulation, and the weakest nearby players.
  // ---------------------------------------------------------------------------
  const intelCache = { game: null, tick: -1, stamp: -1, data: null };
  const tradeHeat = {
    game: null,
    cell: TRADE_HEAT_CELL,
    cols: 0,
    rows: 0,
    data: null,
    max: 0,
  };

  function planPositionAt(plan, transport, atTick, width) {
    if (plan && plan.path && plan.path.length > 0) {
      const stepTicks = Math.max(1, plan.ticksPerStep || 1);
      const dt = atTick - plan.startTick;
      const idx =
        dt <= 0
          ? 0
          : Math.min(plan.path.length - 1, Math.floor(dt / stepTicks));
      const ref = plan.path[idx];
      const x = ref % width;
      return { x: x, y: (ref - x) / width };
    }
    if (transport.targetTile != null) {
      const x = transport.targetTile % width;
      return { x: x, y: (transport.targetTile - x) / width };
    }
    return { x: transport.x, y: transport.y };
  }

  function accumulateTradeHeat(game, tradeShips, cache) {
    const width = game.width();
    const height = game.height();
    const cell = TRADE_HEAT_CELL;
    const cols = Math.max(1, Math.ceil(width / cell));
    const rows = Math.max(1, Math.ceil(height / cell));
    if (
      tradeHeat.game !== game ||
      tradeHeat.cols !== cols ||
      tradeHeat.rows !== rows ||
      !tradeHeat.data
    ) {
      tradeHeat.game = game;
      tradeHeat.cols = cols;
      tradeHeat.rows = rows;
      tradeHeat.data = new Float32Array(cols * rows);
      tradeHeat.max = 0;
    }
    const data = tradeHeat.data;
    for (let i = 0; i < data.length; i++) data[i] *= TRADE_HEAT_DECAY;
    if (cache.me) {
      for (let i = 0; i < tradeShips.length; i++) {
        const s = tradeShips[i];
        if (!isEnemyOwner(game, cache, s.ownerID)) continue;
        const cx = Math.max(0, Math.min(cols - 1, Math.floor(s.x / cell)));
        const cy = Math.max(0, Math.min(rows - 1, Math.floor(s.y / cell)));
        data[cy * cols + cx] += 1;
      }
    }
    let max = 0;
    for (let i = 0; i < data.length; i++) if (data[i] > max) max = data[i];
    tradeHeat.max = max;
  }

  function collectIntel(game, cache) {
    if (
      intelCache.game === game &&
      intelCache.tick === cache.tick &&
      intelCache.stamp === cache.stamp
    ) {
      return intelCache.data;
    }

    const width = game.width();
    const height = game.height();
    const me = cache.me;
    const myId = cache.myId;

    const posts = [];
    const silos = [];
    const ports = [];
    const factories = [];
    const stations = [];
    const tradeShips = [];
    const transports = [];
    const warships = [];
    const ownStructures = [];
    const centers = new Map(); // ownerID -> {sx, sy, n}

    const states = game.unitStates();
    if (states && typeof states.values === "function") {
      for (const u of states.values()) {
        if (!u || !u.isActive) continue;
        const t = u.unitType;
        const isStructure = STRUCTURE_TYPES.has(t);
        if (
          !isStructure &&
          t !== "Trade Ship" &&
          t !== "Transport" &&
          t !== "Warship"
        ) {
          continue;
        }
        const x = u.pos % width;
        const y = (u.pos - x) / width;

        if (isStructure) {
          let c = centers.get(u.ownerID);
          if (!c) {
            c = { sx: 0, sy: 0, n: 0 };
            centers.set(u.ownerID, c);
          }
          c.sx += x;
          c.sy += y;
          c.n++;
          if (u.ownerID === myId && COVER_STRUCTURE_TYPES.has(t)) {
            ownStructures.push({ x: x, y: y, type: t });
          }
        }

        if (t === "Defense Post") {
          if (!u.underConstruction) posts.push({ x: x, y: y, ownerID: u.ownerID });
        } else if (t === "Missile Silo") {
          const level = u.level > 0 ? u.level : 1;
          const queue = Array.isArray(u.missileTimerQueue)
            ? u.missileTimerQueue
            : [];
          silos.push({
            id: u.id,
            x: x,
            y: y,
            ownerID: u.ownerID,
            level: level,
            building: !!u.underConstruction,
            ready: !u.underConstruction && queue.length < level,
          });
        } else if (t === "Port") {
          const level = u.level > 0 ? u.level : 1;
          if (!u.underConstruction) {
            ports.push({ id: u.id, x: x, y: y, ownerID: u.ownerID, level: level });
          }
          if (u.hasTrainStation) {
            stations.push({ id: u.id, x: x, y: y, type: t, ownerID: u.ownerID });
          }
        } else if (t === "City") {
          if (u.hasTrainStation) {
            stations.push({ id: u.id, x: x, y: y, type: t, ownerID: u.ownerID });
          }
        } else if (t === "Factory") {
          const level = u.level > 0 ? u.level : 1;
          if (!u.underConstruction) {
            factories.push({
              id: u.id,
              x: x,
              y: y,
              ownerID: u.ownerID,
              level: level,
            });
          }
          if (u.hasTrainStation) {
            stations.push({ id: u.id, x: x, y: y, type: t, ownerID: u.ownerID });
          }
        } else if (t === "Trade Ship") {
          tradeShips.push({ id: u.id, x: x, y: y, ownerID: u.ownerID });
        } else if (t === "Transport") {
          transports.push({
            id: u.id,
            x: x,
            y: y,
            ownerID: u.ownerID,
            targetTile: u.targetTile != null ? u.targetTile : null,
          });
        } else if (t === "Warship") {
          if (u.ownerID === myId) warships.push({ id: u.id, x: x, y: y });
        }
      }
    }

    // My anchor for "nearby": my name location, else my structures' centroid.
    let myCenter = null;
    if (me) {
      if (typeof me.nameLocation === "function") {
        try {
          const loc = me.nameLocation();
          if (loc && Number.isFinite(loc.x) && Number.isFinite(loc.y)) {
            myCenter = { x: loc.x, y: loc.y };
          }
        } catch (_) {
          /* ignore */
        }
      }
      if (!myCenter) {
        const c = centers.get(myId);
        if (c && c.n > 0) myCenter = { x: c.sx / c.n, y: c.sy / c.n };
      }
    }

    // Weakest nearby non-friendly players: low troops, few defense posts,
    // small/close. Score lower = softer target.
    const targets = [];
    if (me && myCenter) {
      const postCount = new Map();
      for (let i = 0; i < posts.length; i++) {
        postCount.set(posts[i].ownerID, (postCount.get(posts[i].ownerID) || 0) + 1);
      }
      let list = [];
      try {
        list =
          typeof game.players === "function"
            ? game.players() || []
            : typeof game.playerViews === "function"
              ? game.playerViews() || []
              : [];
      } catch (_) {
        list = [];
      }
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        try {
          if (!p || p === me) continue;
          if (typeof p.isPlayer === "function" && !p.isPlayer()) continue;
          if (typeof p.isAlive === "function" && !p.isAlive()) continue;
          if (typeof p.hasSpawned === "function" && !p.hasSpawned()) continue;
          const sid = p.smallID();
          if (sid === myId) continue;
          if (typeof me.isFriendly === "function" && me.isFriendly(p)) continue;
          const tiles = Number(p.numTilesOwned()) || 0;
          if (tiles <= 0) continue;
          let loc = null;
          if (typeof p.nameLocation === "function") {
            const l = p.nameLocation();
            if (l && Number.isFinite(l.x) && Number.isFinite(l.y)) {
              loc = { x: l.x, y: l.y };
            }
          }
          if (!loc) {
            const c = centers.get(sid);
            if (c && c.n > 0) loc = { x: c.sx / c.n, y: c.sy / c.n };
          }
          if (!loc) continue;
          const dist = Math.hypot(loc.x - myCenter.x, loc.y - myCenter.y);
          if (dist > WEAK_RADIUS) continue;
          const troops = Number(p.troops()) || 0;
          const ownerPosts = postCount.get(sid) || 0;
          const score = (troops + 1000) * (1 + ownerPosts) * (1 + dist / 100);
          const name =
            typeof p.displayName === "function"
              ? String(p.displayName())
              : typeof p.name === "function"
                ? String(p.name())
                : "?";
          targets.push({
            id: sid,
            name: name,
            x: loc.x,
            y: loc.y,
            troops: troops,
            tiles: tiles,
            posts: ownerPosts,
            dist: dist,
            score: score,
          });
        } catch (_) {
          /* skip malformed player */
        }
      }
      targets.sort(function (a, b) {
        return a.score - b.score;
      });
      if (targets.length > WEAK_COUNT) targets.length = WEAK_COUNT;
    }

    accumulateTradeHeat(game, tradeShips, cache);

    const data = {
      posts: posts,
      silos: silos,
      ports: ports,
      tradeShips: tradeShips,
      transports: transports,
      warships: warships,
      ownStructures: ownStructures,
      myCenter: myCenter,
      targets: targets,
      factories: factories,
      stations: stations,
      width: width,
      height: height,
    };
    updateTally(game, cache, data);
    updateEconomy(game, cache, data);
    intelCache.game = game;
    intelCache.tick = cache.tick;
    intelCache.stamp = cache.stamp;
    intelCache.data = data;
    return data;
  }

  // ---------------------------------------------------------------------------
  // Tally: buildings built / captured / destroyed / lost and trade ships
  // captured / lost, reconstructed from unit-state changes once per tick.
  //
  // - Built: one of your structures finishes construction (structures already
  //   standing when the script loads count once as built).
  // - Captured: an active structure changes owner from someone else to you.
  // - Lost: one of your structures changes owner away from you, or disappears.
  // - Destroyed: an enemy structure disappears on a tile you now own (e.g. a
  //   Defense Post razed when you take the tile) or within the blast radius of
  //   one of your nukes that just landed. Destruction by other players can't be
  //   attributed from the client, so only clear credit to you is counted.
  // - Trade ships: ownership changes on an active Trade Ship (captured by you /
  //   captured from you); a ship of yours that vanishes away from its
  //   destination port is counted as lost, arriving is not.
  // ---------------------------------------------------------------------------
  const tally = {
    game: null,
    units: new Map(), // id -> { type, ownerID, complete } for structures & trade ships
    nukes: new Map(), // my in-flight nuke id -> { x, y, r }
    impacts: [], // my recent nuke detonations: { x, y, r, tick }
    built: 0,
    captured: 0,
    destroyed: 0,
    lost: 0,
    tradeCaptured: 0,
    tradeLost: 0,
    byType: {},
  };
  let lastTallySig = "";

  function tallyType(type) {
    let t = tally.byType[type];
    if (!t) {
      t = { built: 0, captured: 0, destroyed: 0, lost: 0 };
      tally.byType[type] = t;
    }
    return t;
  }

  function renderTally(force) {
    const sig = [
      tally.built,
      tally.captured,
      tally.destroyed,
      tally.lost,
      tally.tradeCaptured,
      tally.tradeLost,
    ].join(",");
    if (!force && sig === lastTallySig) return;
    lastTallySig = sig;
    statBuilt.num.textContent = String(tally.built);
    statCaptured.num.textContent = String(tally.captured);
    statDestroyed.num.textContent = String(tally.destroyed);
    statLost.num.textContent = String(tally.lost);
    tradeCapNum.textContent = String(tally.tradeCaptured);
    tradeLostNum.textContent = String(tally.tradeLost);

    // Hover tooltip with the per-type breakdown.
    const labels = ["Built", "Captured", "Destroyed", "Lost"];
    const keys = ["built", "captured", "destroyed", "lost"];
    const parts = [];
    for (let k = 0; k < keys.length; k++) {
      const segs = [];
      for (const type in tally.byType) {
        const v = tally.byType[type][keys[k]];
        if (v > 0) segs.push(type + " " + v);
      }
      if (segs.length > 0) parts.push(labels[k] + ": " + segs.join(", "));
    }
    const tip = parts.length
      ? parts.join("\n")
      : "Buildings you saw built, captured, destroyed or lost";
    statBuilt.stat.title = tip;
    statCaptured.stat.title = tip;
    statDestroyed.stat.title = tip;
    statLost.stat.title = tip;
  }

  function resetTally(game) {
    tally.game = game;
    tally.units.clear();
    tally.nukes.clear();
    tally.impacts.length = 0;
    tally.built = 0;
    tally.captured = 0;
    tally.destroyed = 0;
    tally.lost = 0;
    tally.tradeCaptured = 0;
    tally.tradeLost = 0;
    tally.byType = {};
    renderTally(true);
  }

  function updateTally(game, cache, intel) {
    if (tally.game !== game) resetTally(game);
    if (!cache.me) return;
    const myId = cache.myId;
    const tickNow = cache.tick;
    const width = intel.width;
    const height = intel.height;
    const config = typeof game.config === "function" ? game.config() : null;
    const states = game.unitStates();
    if (!states || typeof states.values !== "function") return;

    const portById = new Map();
    for (let i = 0; i < intel.ports.length; i++) {
      portById.set(intel.ports[i].id, intel.ports[i]);
    }

    // 1. My nukes: remember in-flight ones; when one goes inactive its target
    //    tile becomes a recent impact area for destruction credit.
    const nukesSeen = new Set();
    for (const u of states.values()) {
      if (!u || !u.isActive || u.ownerID !== myId) continue;
      if (!NUKE_TYPES.has(u.unitType) || u.targetTile == null) continue;
      const x = u.targetTile % width;
      const y = Math.floor(u.targetTile / width);
      nukesSeen.add(u.id);
      tally.nukes.set(u.id, {
        x: x,
        y: y,
        r: nukeOuterRadius(config, u.unitType),
      });
    }
    if (tally.nukes.size > 0) {
      for (const entry of Array.from(tally.nukes.entries())) {
        if (nukesSeen.has(entry[0])) continue;
        tally.nukes.delete(entry[0]);
        tally.impacts.push({
          x: entry[1].x,
          y: entry[1].y,
          r: entry[1].r,
          tick: tickNow,
        });
      }
    }
    if (tally.impacts.length > 0) {
      tally.impacts = tally.impacts.filter(function (imp) {
        return tickNow - imp.tick <= 3;
      });
    }

    // 2. Structures and trade ships.
    for (const u of states.values()) {
      if (!u) continue;
      const type = u.unitType;

      if (type === "Trade Ship") {
        const prevT = tally.units.get(u.id);
        if (!u.isActive) {
          if (prevT) {
            if (prevT.ownerID === myId) {
              // Vanished while ours: arriving at the destination port is not a
              // loss, anything else (destroyed, route cancelled) is.
              const tx = u.pos % width;
              const ty = Math.floor(u.pos / width);
              const port =
                u.targetUnitId != null ? portById.get(u.targetUnitId) : null;
              const arrived =
                port &&
                Math.hypot(port.x + 0.5 - tx, port.y + 0.5 - ty) <= 3;
              if (!arrived) tally.tradeLost++;
            }
            tally.units.delete(u.id);
          }
          continue;
        }
        if (!prevT) {
          tally.units.set(u.id, { type: type, ownerID: u.ownerID });
        } else if (prevT.ownerID !== u.ownerID) {
          if (u.ownerID === myId) tally.tradeCaptured++;
          else if (prevT.ownerID === myId) tally.tradeLost++;
          prevT.ownerID = u.ownerID;
        }
        continue;
      }

      if (!STRUCTURE_TYPES.has(type)) continue;
      const prev = tally.units.get(u.id);

      if (!u.isActive) {
        if (prev) {
          if (prev.ownerID === myId) {
            tally.lost++;
            tallyType(type).lost++;
          } else {
            const ex = u.pos % width;
            const ey = Math.floor(u.pos / width);
            let credit = ownerIdAt(game, ex, ey) === myId;
            if (!credit) {
              for (let i = 0; i < tally.impacts.length; i++) {
                const imp = tally.impacts[i];
                const dx = ex - imp.x;
                const dy = ey - imp.y;
                if (dx * dx + dy * dy <= imp.r * imp.r) {
                  credit = true;
                  break;
                }
              }
            }
            if (credit) {
              tally.destroyed++;
              tallyType(type).destroyed++;
            }
          }
          tally.units.delete(u.id);
        }
        continue;
      }

      const complete = !u.underConstruction;
      if (!prev) {
        tally.units.set(u.id, {
          type: type,
          ownerID: u.ownerID,
          complete: complete,
        });
        if (u.ownerID === myId && complete) {
          tally.built++;
          tallyType(type).built++;
        }
      } else {
        if (prev.ownerID !== u.ownerID) {
          if (u.ownerID === myId) {
            tally.captured++;
            tallyType(type).captured++;
          } else if (prev.ownerID === myId) {
            tally.lost++;
            tallyType(type).lost++;
          }
          prev.ownerID = u.ownerID;
        }
        if (!prev.complete && complete) {
          if (u.ownerID === myId) {
            tally.built++;
            tallyType(type).built++;
          }
          prev.complete = true;
        }
        prev.type = type;
      }
    }

    renderTally(false);
  }

  // ---------------------------------------------------------------------------
  // Economy: what the next level of your ports and factories would add, and
  // which ports are losing trade ships.
  //
  // What a structure earns mostly repeats its level, which the map already
  // shows, so the overlay answers "where do I spend next?" instead:
  //
  //  - Ports: a trade ship pays its source and its destination port the same
  //    amount, set by the length of its route. We follow every ship and average
  //    what your ports' ships really brought in; the engine's launch odds then
  //    say how many more ships one more level sends out. Ships that come to you
  //    scale with your port's level.
  //  - Factories: every City/Port stop pays the train's owner. We average the
  //    gold per finished train of each factory and scale it the same way.
  //  - Losses: a captured ship pays neither of its ports, so its payout is
  //    booked as lost at whichever of the two is yours.
  //
  // Payouts are worked out from the engine's formulas and scaled to your real
  // tradeGold() / trainGold() totals, which absorbs lobby gold multipliers and
  // rebalances. Averages fade over ECON_FADE_MS, long enough to ride out the
  // luck of single ships.
  // ---------------------------------------------------------------------------
  const ECON_FADE_MS = 150000; // averaging time of the income figures
  const ECON_WARMUP_MS = 90000; // watch this long before showing a figure
  const ECON_GAP_TICKS = 50; // missed more than this (hidden tab): start over
  const LOSS_WINDOW_MS = 120000; // captured ships count as current this long
  const LOSS_MIN_SHIPS = 2; // one capture is bad luck, two are a pirate
  const PORT_STANDOUT = 1.3; // name a port that beats the typical one by this

  const economy = {
    game: null,
    lastTick: -1,
    ports: new Map(), // your ports: id -> entry (see newPort)
    factories: new Map(), // your factories: id -> entry (see newFactory)
    ships: new Map(), // trade ship id -> { src, dst, orig, owner, len, endTick, dstX, dstY, captured, booked, seen }
    trains: new Map(), // engine id -> { factory, ownerID, lastStationId, stops, gold }
    trade: { last: null, est: 0, real: 0 }, // your tradeGold(): estimated vs real
    train: { last: null, est: 0, real: 0 },
    shipCount: 0,
    trainCount: 0,
    visitShare: 0, // part of other players' port choices that is already yours
    bestPortId: null,
  };

  function resetEconomy(game) {
    economy.game = game;
    economy.lastTick = -1;
    economy.ports.clear();
    economy.factories.clear();
    economy.ships.clear();
    economy.trains.clear();
    economy.trade = { last: null, est: 0, real: 0 };
    economy.train = { last: null, est: 0, real: 0 };
    economy.bestPortId = null;
  }

  // --- Engine formulas (EngineConfig) ---
  function sigmoid(x, rate, mid) {
    return 1 / (1 + Math.exp(-rate * (x - mid)));
  }

  // Gold a trade ship pays each of its two ports: next to nothing on routes
  // well under 300 tiles, then a steep climb.
  function tradeShipPay(dist) {
    return 75000 / (1 + Math.exp(-0.03 * (dist - 300))) + 50 * dist;
  }

  // Gold for one train stop, without the lobby gold multiplier.
  function trainGoldEstimate(relation, stopsVisited) {
    const cities = Math.max(0, stopsVisited - 9);
    const base = relation === "ally" ? 35000 : relation === "self" ? 10000 : 25000;
    return Math.max(5000, base - cities * 5000);
  }

  // A player's first few levels spawn faster.
  function smallEconomyBoost(levels) {
    if (levels <= 0) return 1;
    return 1 + (0.5 * Math.min(1, Math.max(0, (6 - levels) / 5))) / levels;
  }

  // Trade ships one port launches per tick. Each level rolls once per 10 ticks,
  // with odds that grow with every miss, and one check launches one ship at
  // most, so stacking levels on a single port slowly pays less.
  function launchesPerTick(level, ownLevels, shipsAtSea) {
    const saturation = Math.max(
      1 - sigmoid(shipsAtSea, Math.LN2 / 50, 330),
      0.25 * (1 - sigmoid(shipsAtSea, Math.LN2 / 100, 800)),
    );
    const boost = smallEconomyBoost(ownLevels);
    const rolls = Math.sqrt((Math.PI / 2) * (100 / (boost * boost * saturation)));
    return 1 / (10 * (rolls / level + 0.5));
  }

  // Trains one factory sends per tick; every level you own slows all of them.
  function trainsPerTick(level, ownLevels, trainUnits) {
    const saturation = Math.max(
      1 - sigmoid(trainUnits, Math.LN2 / 100, 560),
      0.25 * (1 - sigmoid(trainUnits, Math.LN2 / 150, 900)),
    );
    const rate =
      ((ownLevels + 20) * 165) / 21 / (saturation * smallEconomyBoost(ownLevels));
    return 1 / (Math.max(1, rate) / level + 10);
  }

  function trainRelation(a, b) {
    if (!a || !b) return "other";
    try {
      if (a === b || a.smallID() === b.smallID()) return "self";
      if (typeof a.isOnSameTeam === "function" && a.isOnSameTeam(b)) return "team";
      if (typeof a.isAlliedWith === "function" && a.isAlliedWith(b)) return "ally";
    } catch (_) {
      /* fall through */
    }
    return "other";
  }

  // --- Tracking ---
  // since: first tick we watched it. Ships are booked when they launch, for what
  // their route will pay, and taken off again if they never arrive: waiting for
  // arrivals would count the short, badly paid routes first.
  function newPort(u, since) {
    return {
      id: u.id,
      x: u.x,
      y: u.y,
      level: u.level,
      since: since,
      levelTicks: 0, // levels x ticks watched
      expected: 0, // ships the launch odds predict
      sent: 0, // ships it launched
      out: 0, // gold those bring in
      in: 0, // gold from ships sent to it
      losses: [], // { tick, gold, shipId }
    };
  }

  function newFactory(u, since) {
    return {
      id: u.id,
      x: u.x,
      y: u.y,
      level: u.level,
      since: since,
      expected: 0,
      sent: 0,
      done: 0,
      gold: 0,
      seen: 0, // finished trains, never faded
      idle: 0, // trains the odds predicted since the last one left
    };
  }

  function syncOwned(map, list, myId, make, since) {
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
      const u = list[i];
      if (u.ownerID !== myId) continue;
      seen.add(u.id);
      const e = map.get(u.id);
      if (e) e.level = u.level;
      else map.set(u.id, make(u, since));
    }
    for (const id of Array.from(map.keys())) if (!seen.has(id)) map.delete(id);
  }

  function sumLevels(map) {
    let n = 0;
    for (const e of map.values()) n += e.level;
    return n;
  }

  // Closest entry within `reach` tiles (square distance) of a tile.
  function entryAt(map, x, y, reach) {
    let best = null;
    let bestD = reach + 1;
    for (const e of map.values()) {
      const d = Math.max(Math.abs(e.x - x), Math.abs(e.y - y));
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  // What this player earned since the last look, or 0.
  function goldDelta(flow, player, getter) {
    let cur = NaN;
    try {
      cur = typeof player[getter] === "function" ? Number(player[getter]()) : NaN;
    } catch (_) {
      cur = NaN;
    }
    if (!Number.isFinite(cur)) return 0;
    const d = flow.last === null ? 0 : cur - flow.last;
    flow.last = cur;
    return d > 0 ? d : 0;
  }

  // Real gold per estimated gold; leans on 1 until a few payouts are in.
  function goldScale(flow) {
    return (flow.real + 50000) / (flow.est + 50000);
  }

  // fresh: we also saw the previous ticks, so an unknown ship just launched.
  function trackShips(game, states, width, cache, fresh) {
    const tickNow = cache.tick;
    const myId = cache.myId;
    const plans = getPlans(game);
    let active = 0;

    // The ship won't pay after all.
    function unbook(s) {
      if (s.booked < 0) return;
      const pay =
        tradeShipPay(s.len) * Math.exp(((s.booked - tickNow) * cache.msPerTick) / ECON_FADE_MS);
      const src = economy.ports.get(s.src);
      const dst = economy.ports.get(s.dst);
      if (src) src.out = Math.max(0, src.out - pay);
      if (dst) dst.in = Math.max(0, dst.in - pay);
      s.booked = -1;
    }
    function finish(s, arrived) {
      if (s.captured) return;
      if (!arrived) unbook(s);
      else if (economy.ports.has(s.src) || economy.ports.has(s.dst)) {
        economy.trade.est += tradeShipPay(s.len);
      }
    }

    for (const u of states.values()) {
      if (!u || u.unitType !== "Trade Ship") continue;
      const x = u.pos % width;
      const y = Math.floor(u.pos / width);
      let s = economy.ships.get(u.id);
      if (!u.isActive) {
        if (!s) continue;
        economy.ships.delete(u.id);
        finish(s, Math.hypot(s.dstX - x, s.dstY - y) <= 3);
        continue;
      }
      active++;
      if (!s) {
        const plan = plans ? plans.get(u.id) : null;
        const steps = plan && plan.path ? plan.path.length : 0;
        const end = steps > 0 ? plan.path[steps - 1] : null;
        const start = steps > 0 ? plan.path[0] : u.pos;
        const src =
          u.ownerID === myId
            ? entryAt(economy.ports, start % width, Math.floor(start / width), 3)
            : null;
        const dst = economy.ports.get(u.targetUnitId);
        const target = dst ? null : states.get(u.targetUnitId);
        const goal = end !== null ? end : target ? target.pos : null;
        s = {
          src: src ? src.id : null,
          dst: u.targetUnitId != null ? u.targetUnitId : null,
          orig: u.ownerID,
          owner: u.ownerID,
          len: steps,
          endTick: steps > 0 ? plan.startTick + (steps - 1) * (plan.ticksPerStep || 1) : 0,
          dstX: dst ? dst.x : goal !== null ? goal % width : x,
          dstY: dst ? dst.y : goal !== null ? Math.floor(goal / width) : y,
          captured: false,
          booked: -1, // tick its pay was booked at your ports
          seen: 0,
        };
        // No route published: ships move in 4 directions, plus some detour.
        if (steps === 0) s.len = 1.15 * (Math.abs(s.dstX - x) + Math.abs(s.dstY - y));
        if (fresh && (src || dst)) {
          s.booked = tickNow;
          if (src) {
            src.sent++;
            src.out += tradeShipPay(s.len);
          }
          if (dst) dst.in += tradeShipPay(s.len);
        }
        economy.ships.set(u.id, s);
      } else if (u.ownerID !== s.owner) {
        s.owner = u.ownerID;
        if (!s.captured) {
          s.captured = true;
          unbook(s);
          if (u.ownerID !== myId) {
            const loss = { tick: tickNow, gold: tradeShipPay(s.len), shipId: u.id };
            const ids = [s.src, s.dst];
            for (let i = 0; i < 2; i++) {
              const p = economy.ports.get(ids[i]);
              if (p) p.losses.push(loss);
            }
          }
        } else if (u.ownerID === s.orig) {
          // Taken back: its owner still gets the payout, the other port doesn't.
          const p = economy.ports.get(s.src);
          if (p) p.losses = p.losses.filter((l) => l.shipId !== u.id);
        }
      }
      s.seen = tickNow;
    }
    // Gone without us catching its last tick: it arrived if it was due.
    for (const [id, s] of Array.from(economy.ships)) {
      if (s.seen === tickNow) continue;
      economy.ships.delete(id);
      finish(s, s.endTick > 0 && tickNow >= s.endTick - 1);
    }
    economy.shipCount = active;
  }

  function trackTrains(game, states, intel, width, tickNow, myId) {
    let count = 0;
    for (const u of states.values()) {
      if (!u || u.unitType !== "Train" || !u.isActive) continue;
      count++;
      if (u.trainType !== 0) continue; // Engine only (1 = tail engine, 2 = car)
      const x = u.pos % width;
      const y = Math.floor(u.pos / width);
      const mine = u.ownerID === myId;

      let t = economy.trains.get(u.id);
      if (!t) {
        const f = mine ? entryAt(economy.factories, x, y, 3) : null;
        if (f) {
          f.sent++;
          f.idle = 0;
        }
        t = { factory: f ? f.id : null, lastStationId: null, stops: 0, gold: 0, seen: 0 };
        economy.trains.set(u.id, t);
      }
      t.seen = tickNow;

      let station = null;
      for (let i = 0; i < intel.stations.length; i++) {
        const st = intel.stations[i];
        if (Math.abs(st.x - x) <= 3 && Math.abs(st.y - y) <= 3) {
          station = st;
          break;
        }
      }
      if (!station) {
        t.lastStationId = null;
        continue;
      }
      if (station.id === t.lastStationId) continue;
      t.lastStationId = station.id;
      if (station.type !== "City" && station.type !== "Port") continue;
      let relation = "other";
      try {
        relation = trainRelation(
          game.playerBySmallID(u.ownerID),
          game.playerBySmallID(station.ownerID),
        );
      } catch (_) {
        relation = "other";
      }
      const gold = trainGoldEstimate(relation, t.stops);
      t.stops++;
      t.gold += gold;
      if (mine || station.ownerID === myId) economy.train.est += gold;
    }
    for (const [id, t] of Array.from(economy.trains)) {
      if (t.seen === tickNow) continue;
      economy.trains.delete(id);
      const f = economy.factories.get(t.factory);
      if (!f) continue;
      f.done++;
      f.seen++;
      f.gold += t.gold;
    }
    economy.trainCount = count;
  }

  function updateEconomy(game, cache, intel) {
    if (economy.game !== game) resetEconomy(game);
    if (!cache.me) return;
    const tickNow = cache.tick;
    if (tickNow === economy.lastTick) return;
    const states = game.unitStates();
    if (!states || typeof states.values !== "function") return;

    const first = economy.lastTick < 0;
    let dt = first ? 0 : tickNow - economy.lastTick;
    if (dt < 0 || dt > ECON_GAP_TICKS) {
      // Ships and trains came and went unseen: keep the averages, drop the rest.
      economy.ships.clear();
      economy.trains.clear();
      economy.trade.last = null;
      economy.train.last = null;
      dt = 0;
    }
    economy.lastTick = tickNow;

    syncOwned(economy.ports, intel.ports, cache.myId, newPort, tickNow);
    syncOwned(economy.factories, intel.factories, cache.myId, newFactory, tickNow);

    // Other players' ships pick among all ports that aren't their own.
    const owners = new Set();
    let mine = 0;
    let theirs = 0;
    for (let i = 0; i < intel.ports.length; i++) {
      const p = intel.ports[i];
      if (p.ownerID === cache.myId) {
        mine += p.level;
      } else {
        theirs += p.level;
        owners.add(p.ownerID);
      }
    }
    economy.visitShare =
      mine > 0 ? mine / (mine + theirs * (1 - 1 / Math.max(1, owners.size))) : 0;

    // Fade every running sum, then add this step's exposure.
    const fade = Math.exp((-dt * cache.msPerTick) / ECON_FADE_MS);
    const portLevels = sumLevels(economy.ports);
    const lossCutoff = tickNow - LOSS_WINDOW_MS / cache.msPerTick;
    for (const p of economy.ports.values()) {
      p.levelTicks *= fade;
      p.expected *= fade;
      p.sent *= fade;
      p.out *= fade;
      p.in *= fade;
      if (tickNow > p.since) {
        p.levelTicks += p.level * dt;
        p.expected += launchesPerTick(p.level, portLevels, economy.shipCount) * dt;
      }
      while (p.losses.length > 0 && p.losses[0].tick <= lossCutoff) p.losses.shift();
    }
    const factoryLevels = sumLevels(economy.factories);
    for (const f of economy.factories.values()) {
      const trains = trainsPerTick(f.level, factoryLevels, economy.trainCount) * dt;
      f.expected = f.expected * fade + trains;
      f.sent *= fade;
      f.done *= fade;
      f.gold *= fade;
      f.idle += trains;
    }
    economy.trade.est *= fade;
    economy.trade.real = economy.trade.real * fade + goldDelta(economy.trade, cache.me, "tradeGold");
    economy.train.est *= fade;
    economy.train.real = economy.train.real * fade + goldDelta(economy.train, cache.me, "trainGold");

    trackShips(game, states, intel.width, cache, dt > 0);
    trackTrains(game, states, intel, intel.width, tickNow, cache.myId);
    if (economy.trade.last === null) economy.trade.real = economy.trade.est;
    if (economy.train.last === null) economy.train.real = economy.train.est;
  }

  // --- What to show ---
  // Gold per minute lost at a port to captured ships, 0 below two of them.
  function portLoss(p) {
    if (p.losses.length < LOSS_MIN_SHIPS) return 0;
    let sum = 0;
    for (let i = 0; i < p.losses.length; i++) sum += p.losses[i].gold;
    return (sum * goldScale(economy.trade) * 60000) / LOSS_WINDOW_MS;
  }

  // Gold/min one more level adds at each of your ports. null while measuring.
  function portGains(cache) {
    const ports = Array.from(economy.ports.values());
    if (ports.length === 0) return null;
    const warm = ECON_WARMUP_MS / cache.msPerTick;
    const levels = sumLevels(economy.ports);
    const sea = economy.shipCount;
    let out = 0;
    let inn = 0;
    let levelTicks = 0;
    let sent = 0;
    let expected = 0;
    let age = 0;
    for (const p of ports) {
      out += p.out;
      inn += p.in;
      levelTicks += p.levelTicks;
      sent += p.sent;
      expected += p.expected;
      age = Math.max(age, cache.tick - p.since);
    }
    if (age < warm || !(levelTicks > 0)) return null;

    // Single ports lean on the average of all of them until they have a few
    // ships of their own to show.
    const outPay = sent > 0 ? out / sent : 0;
    const inPay = inn / levelTicks;
    const odds = (sent + 10) / (expected + 10); // launches seen vs. predicted
    const perMin = (goldScale(economy.trade) * 60000) / cache.msPerTick;
    const pay = ports.map((p) => (p.out + outPay * 8) / (p.sent + 8));
    let spill = 0; // the start-up boost fades a little with every level
    const drag = ports.map((p, i) => {
      const d =
        pay[i] *
        (launchesPerTick(p.level, levels + 1, sea) - launchesPerTick(p.level, levels, sea));
      spill += d;
      return d;
    });
    const list = ports.map((p, i) => {
      const own =
        pay[i] *
        (launchesPerTick(p.level + 1, levels + 1, sea) - launchesPerTick(p.level, levels, sea));
      // A new level also draws some visitors away from your own other levels.
      const visits =
        ((p.in + inPay * 900) / (p.levelTicks + 900)) * (1 - economy.visitShare);
      return {
        entry: p,
        gain: Math.max(
          0,
          (((p.sent + odds * 10) / (p.expected + 10)) * own + odds * (spill - drag[i]) + visits) *
            perMin,
        ),
      };
    });

    const sorted = list.map((g) => g.gain).sort((a, b) => a - b);
    const typical = sorted[Math.floor((sorted.length - 1) / 2)];
    // Name one port only when it clearly beats the rest, and stick with it
    // unless another one pulls ahead.
    let best = null;
    for (const g of list) {
      if (cache.tick - g.entry.since < warm * 2) continue;
      if (portLoss(g.entry) > 0) continue; // protect it before growing it
      const edge = g.entry.id === economy.bestPortId ? 1.1 : 1;
      if (!best || g.gain * edge > best.gain * best.edge) {
        best = { entry: g.entry, gain: g.gain, edge: edge };
      }
    }
    if (best && (list.length < 2 || best.gain * best.edge < typical * PORT_STANDOUT)) {
      best = null;
    }
    economy.bestPortId = best ? best.entry.id : null;
    // drag: what one more port level costs the ports you already have.
    return { typical: typical, best: best, drag: odds * spill * perMin };
  }

  // Gold/min one more level adds at each of your factories. Factories still
  // being measured are left out; one that never sends a train reads 0.
  function factoryGains(cache) {
    const levels = sumLevels(economy.factories);
    const units = economy.trainCount;
    const known = [];
    let sent = 0;
    let expected = 0;
    for (const f of economy.factories.values()) {
      const dead = f.idle >= 5; // no city or port on its rails
      if (f.seen < 2 && !dead) continue;
      if (!dead) {
        sent += f.sent;
        expected += f.expected;
      }
      known.push({ entry: f, pay: dead ? 0 : f.gold / f.done, gain: 0 });
    }
    const odds = (sent + 5) / (expected + 5);
    const perMin = (goldScale(economy.train) * 60000) / cache.msPerTick;
    let spill = 0;
    for (const k of known) {
      const l = k.entry.level;
      k.drag = k.pay * (trainsPerTick(l, levels + 1, units) - trainsPerTick(l, levels, units));
      spill += k.drag;
    }
    for (const k of known) {
      const l = k.entry.level;
      const own =
        k.pay * (trainsPerTick(l + 1, levels + 1, units) - trainsPerTick(l, levels, units));
      k.gain = Math.max(0, odds * (own + spill - k.drag) * perMin);
    }
    return known.sort((a, b) => b.gain - a.gain);
  }

  // Four characters at most: 1.2M, 197k.
  function fmtGold(n) {
    if (n >= 9.95e6) return Math.round(n / 1e6) + "M";
    if (n >= 999500) return (n / 1e6).toFixed(1).replace(".0", "") + "M";
    if (n >= 500) return Math.round(n / 1e3) + "k";
    return "0";
  }
  function fmtGain(n) {
    const t = fmtGold(n);
    return t === "0" ? t : "+" + t;
  }

  // Both, worked out once per tick.
  const econView = { game: null, tick: -1, ports: null, factories: [] };
  function economyView(cache) {
    if (econView.game !== economy.game || econView.tick !== cache.tick) {
      econView.game = economy.game;
      econView.tick = cache.tick;
      econView.ports = portGains(cache);
      econView.factories = factoryGains(cache);
    }
    return econView;
  }

  // The toolbar's answer to "what do I upgrade next?".
  function syncEconomyRows(cache) {
    if (!profitsOn) return;
    const measuring = "measuring…";
    if (!cache.me) {
      setEconRow(econPort, "Any port", "");
      setEconRow(econFactory, "Best factory", "");
      return;
    }
    const ports = economyView(cache).ports;
    if (economy.ports.size === 0) setEconRow(econPort, "Ports", "none yet");
    else if (!ports) setEconRow(econPort, "Any port", measuring);
    else if (ports.best) setEconRow(econPort, "Best port", fmtGain(ports.best.gain));
    else setEconRow(econPort, economy.ports.size > 1 ? "Any port" : "Your port", fmtGain(ports.typical));

    const factories = economyView(cache).factories;
    if (economy.factories.size === 0) setEconRow(econFactory, "Factories", "none yet");
    else if (factories.length === 0) setEconRow(econFactory, "Best factory", measuring);
    else setEconRow(econFactory, "Best factory", fmtGain(factories[0].gain));
  }

  // --- Where to build a port ---
  // Coarse grid of the map's water, to measure routes around land.
  const seaGrid = { game: null, cell: 0, cols: 0, rows: 0, water: null, dist: null, queue: null };

  function buildSeaGrid(game, width, height) {
    const cell = Math.max(2, Math.ceil(Math.sqrt((width * height) / 40000)));
    const cols = Math.ceil(width / cell);
    const rows = Math.ceil(height / cell);
    const isWater =
      typeof game.isWater === "function"
        ? (ref) => game.isWater(ref)
        : (ref) => !game.isLand(ref);
    const water = new Uint8Array(cols * rows);
    const step = Math.max(1, Math.floor(cell / 4));
    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) {
        let wet = 0;
        let all = 0;
        for (let y = cy * cell; y < Math.min(height, (cy + 1) * cell); y += step) {
          for (let x = cx * cell; x < Math.min(width, (cx + 1) * cell); x += step) {
            all++;
            if (isWater(y * width + x)) wet++;
          }
        }
        if (wet * 4 >= all) water[cy * cols + cx] = 1;
      }
    }
    seaGrid.game = game;
    seaGrid.cell = cell;
    seaGrid.cols = cols;
    seaGrid.rows = rows;
    seaGrid.water = water;
    seaGrid.dist = new Int32Array(cols * rows);
    seaGrid.queue = new Int32Array(cols * rows);
  }

  // Closest water cell to a tile, within ~3 cells; -1 if there is none.
  function waterCellNear(x, y) {
    const { cols, rows, cell, water } = seaGrid;
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    for (let r = 0; r <= 3; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          if (water[ny * cols + nx]) return ny * cols + nx;
        }
      }
    }
    return -1;
  }

  // Fills seaGrid.dist with cells travelled from (x, y); -1 = out of reach.
  function measureSea(x, y) {
    const { cols, rows, water, dist, queue } = seaGrid;
    dist.fill(-1);
    const start = waterCellNear(x, y);
    if (start < 0) return false;
    let head = 0;
    let tail = 0;
    dist[start] = 0;
    queue[tail++] = start;
    while (head < tail) {
      const c = queue[head++];
      const cx = c % cols;
      const d = dist[c] + 1;
      if (cx > 0 && water[c - 1] && dist[c - 1] < 0) (dist[c - 1] = d), (queue[tail++] = c - 1);
      if (cx < cols - 1 && water[c + 1] && dist[c + 1] < 0) (dist[c + 1] = d), (queue[tail++] = c + 1);
      if (c >= cols && water[c - cols] && dist[c - cols] < 0) (dist[c - cols] = d), (queue[tail++] = c - cols);
      if (c < cols * (rows - 1) && water[c + cols] && dist[c + cols] < 0) (dist[c + cols] = d), (queue[tail++] = c + cols);
    }
    return true;
  }

  const manhattan = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

  function portTrade(game) {
    const cache = new Map();
    // [can trade, friendly] for two player ids.
    return function (a, b) {
      const key = a < b ? a * 65536 + b : b * 65536 + a;
      let v = cache.get(key);
      if (v) return v;
      v = [a !== b, false];
      try {
        const pa = game.playerBySmallID(a);
        const pb = game.playerBySmallID(b);
        if (typeof pa.hasEmbargo === "function" && pa.hasEmbargo(pb)) v[0] = false;
        if (typeof pa.isFriendly === "function" && pa.isFriendly(pb)) v[1] = true;
      } catch (_) {
        /* treat as neutral */
      }
      cache.set(key, v);
      return v;
    };
  }

  // How the engine weighs trading partners for one port: by level, once more if
  // it is among the closest third, once more if friendly, and neither bonus
  // under 300 tiles.
  function partnerWeights(port, ports, trade) {
    const partners = [];
    for (let i = 0; i < ports.length; i++) {
      const q = ports[i];
      if (q.ownerID === port.ownerID || !trade(port.ownerID, q.ownerID)[0]) continue;
      partners.push({ port: q, d: manhattan(port, q), weight: 0 });
    }
    partners.sort((a, b) => a.d - b.d);
    const close = Math.min(partners.length, Math.max(4, partners.length / 3));
    let total = 0;
    for (let i = 0; i < partners.length; i++) {
      const p = partners[i];
      let m = 1;
      if (p.d >= 300) {
        if (i < close) m++;
        if (trade(port.ownerID, p.port.ownerID)[1]) m++;
      }
      p.weight = p.port.level * m;
      total += p.weight;
    }
    return {
      partners: partners,
      total: total,
      closeDist: partners.length > 0 ? partners[Math.max(0, Math.ceil(close) - 1)].d : Infinity,
    };
  }

  // Trade gold/min the formulas give a port at `spot`, or null if no water is
  // near. `ports` must not contain the spot itself.
  function predictPortIncome(spot, ports, trade, levelsOf, weightsOf, ticksPerMin) {
    if (!measureSea(spot.x, spot.y)) return null;
    const { dist, cell } = seaGrid;
    const reach = [];
    for (let i = 0; i < ports.length; i++) {
      const c = waterCellNear(ports[i].x, ports[i].y);
      if (c >= 0 && dist[c] >= 0) reach.push({ port: ports[i], pay: tradeShipPay(dist[c] * cell) });
    }
    const pays = new Map(reach.map((r) => [r.port, r.pay]));
    const mine = partnerWeights(spot, reach.map((r) => r.port), trade);
    if (mine.total === 0) return { out: 0, visits: 0, partners: 0 };
    const sea = economy.shipCount;
    let out = 0;
    let visits = 0;
    for (const p of mine.partners) {
      const pay = pays.get(p.port);
      out += (p.weight / mine.total) * pay;
      const theirs = weightsOf(p.port);
      let m = 1;
      if (p.d >= 300) {
        if (p.d <= theirs.closeDist) m++;
        if (trade(spot.ownerID, p.port.ownerID)[1]) m++;
      }
      const w = spot.level * m;
      visits +=
        launchesPerTick(p.port.level, levelsOf(p.port.ownerID), sea) *
        (w / (spot.exists ? theirs.total : theirs.total + w)) *
        pay;
    }
    out *= launchesPerTick(spot.level, levelsOf(spot.ownerID) + spot.level, sea);
    return {
      out: out * ticksPerMin,
      visits: visits * ticksPerMin,
      partners: mine.partners.length,
    };
  }

  const portPlan = { game: null, tick: -1, trade: null, levels: null, weights: null, ports: null, scale: 1, spots: null };

  // Everything about the other ports that doesn't depend on the cursor, redone
  // every few seconds while a port is being placed.
  function preparePortPlan(game, cache, intel) {
    if (seaGrid.game !== game) buildSeaGrid(game, intel.width, intel.height);
    if (portPlan.game === game && cache.tick >= portPlan.tick && cache.tick - portPlan.tick < 50) return;
    const ticksPerMin = 60000 / cache.msPerTick;
    portPlan.game = game;
    portPlan.tick = cache.tick;
    portPlan.ports = intel.ports;
    portPlan.trade = portTrade(game);
    portPlan.spots = new Map();
    const levels = new Map();
    for (const p of intel.ports) levels.set(p.ownerID, (levels.get(p.ownerID) || 0) + p.level);
    portPlan.levels = (id) => levels.get(id) || 0;
    const weights = new Map();
    portPlan.weights = function (p) {
      let w = weights.get(p);
      if (!w) weights.set(p, (w = partnerWeights(p, intel.ports, portPlan.trade)));
      return w;
    };
    // Check the formulas against what up to four of your ports really earn.
    let real = 0;
    let guess = 0;
    const known = Array.from(economy.ports.values())
      .filter((p) => cache.tick - p.since >= ECON_WARMUP_MS / cache.msPerTick)
      .sort((a, b) => b.levelTicks - a.levelTicks)
      .slice(0, 4);
    for (const p of known) {
      const spot = { x: p.x, y: p.y, level: p.level, ownerID: cache.myId, exists: true };
      const others = intel.ports.filter((q) => q.id !== p.id);
      const levelsOf = (id) => portPlan.levels(id) - (id === cache.myId ? p.level : 0);
      const g = predictPortIncome(spot, others, portPlan.trade, levelsOf, portPlan.weights, ticksPerMin);
      if (!g) continue;
      guess += g.out + g.visits;
      real += (((p.out + p.in) * p.level) / Math.max(1, p.levelTicks)) * ticksPerMin;
    }
    const scale = goldScale(economy.trade);
    portPlan.scale =
      guess > 0 && real > 0 ? scale * Math.min(3, Math.max(0.2, real / guess)) : scale;
  }

  function evaluatePortPlacement(game, cache, intel, tx, ty) {
    preparePortPlan(game, cache, intel);
    const cellKey = Math.floor(ty / seaGrid.cell) * seaGrid.cols + Math.floor(tx / seaGrid.cell);
    let g = portPlan.spots.get(cellKey);
    if (g === undefined) {
      g = predictPortIncome(
        { x: tx, y: ty, level: 1, ownerID: cache.myId },
        portPlan.ports,
        portPlan.trade,
        portPlan.levels,
        portPlan.weights,
        60000 / cache.msPerTick,
      );
      portPlan.spots.set(cellKey, g);
    }
    if (!g) return { text: "Port: no water here", detail: "", state: "warn" };
    if (g.partners === 0) {
      return {
        text: "Port: nobody to trade with",
        detail: "No foreign port can be reached by sea",
        state: "warn",
      };
    }
    // A new port also takes some trade from the ones you have.
    const gains = economyView(cache).ports;
    const gold = Math.max(
      0,
      (g.out + g.visits * (1 - economy.visitShare)) * portPlan.scale + (gains ? gains.drag : 0),
    );
    const text = "Port here: " + fmtGain(gold) + "/min";
    if (!gains) {
      return { text: text, detail: "Trades with " + plural(g.partners, "foreign port"), state: "info" };
    }
    const upgrade = gains.best ? gains.best.gain : gains.typical;
    const better = gold >= upgrade * 0.95;
    return {
      text: text,
      detail: (better ? "Upgrading a port adds " : "Upgrading a port adds more: ") + fmtGain(upgrade),
      state: better ? "ok" : "warn",
    };
  }

  // ---------------------------------------------------------------------------
  // Attack success estimate for an enemy tile under the cursor.
  // Effective defense = defender troops x (1 + 4 x post-covered fraction),
  // because defense posts multiply defense by 5 and slow capture by 3 within
  // 30 tiles. You need ~10% more than that to win comfortably.
  // ---------------------------------------------------------------------------
  function defensePostCoverage(game, intel, defenderId, tx, ty, postRange) {
    const defPosts = [];
    for (let i = 0; i < intel.posts.length; i++) {
      if (intel.posts[i].ownerID === defenderId) defPosts.push(intel.posts[i]);
    }
    if (defPosts.length === 0) return 0;
    const width = intel.width;
    const height = intel.height;
    const r2 = postRange * postRange;
    const step = 5;
    let defTiles = 0;
    let covered = 0;
    for (let dy = -postRange; dy <= postRange; dy += step) {
      for (let dx = -postRange; dx <= postRange; dx += step) {
        if (dx * dx + dy * dy > r2) continue;
        const sx = tx + dx;
        const sy = ty + dy;
        if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
        if (ownerIdAt(game, sx, sy) !== defenderId) continue;
        defTiles++;
        for (let i = 0; i < defPosts.length; i++) {
          const px = defPosts[i].x - sx;
          const py = defPosts[i].y - sy;
          if (px * px + py * py <= r2) {
            covered++;
            break;
          }
        }
      }
    }
    return defTiles > 0 ? covered / defTiles : 0;
  }

  function evaluateAttack(game, cache, intel, tx, ty) {
    const me = cache.me;
    if (!me) return null;
    if (tx < 0 || ty < 0 || tx >= intel.width || ty >= intel.height) return null;
    const ownerID = ownerIdAt(game, tx, ty);
    if (!ownerID || ownerID === cache.myId) return null;
    let defender = null;
    try {
      defender = game.playerBySmallID(ownerID);
    } catch (_) {
      defender = null;
    }
    if (
      !defender ||
      typeof defender.isPlayer !== "function" ||
      !defender.isPlayer()
    ) {
      return null;
    }
    if (typeof me.isFriendly === "function" && me.isFriendly(defender)) {
      return null;
    }

    const myTroops = Number(me.troops()) || 0;
    if (myTroops <= 0) return null;
    const defTroops =
      typeof defender.troops === "function" ? Number(defender.troops()) || 0 : 0;
    const config = typeof game.config === "function" ? game.config() : null;
    const postRange = configNumber(config, "defensePostRange", 30);
    const postBonus = configNumber(config, "defensePostDefenseBonus", 5);
    const coverage = defensePostCoverage(game, intel, ownerID, tx, ty, postRange);
    const effDefense = defTroops * (1 + (postBonus - 1) * coverage);
    const need = effDefense * 1.1;
    const ratio = getAttackRatio();
    const sending = myTroops * ratio;

    let verdict;
    let state;
    if (sending >= need) {
      verdict = "likely win";
      state = "ok";
    } else if (sending >= need * 0.7) {
      verdict = "close fight";
      state = "partial";
    } else {
      verdict = "risky";
      state = "danger";
    }

    let text;
    if (state === "ok") {
      text =
        "Attack: likely win · " +
        Math.round(ratio * 100) +
        "% (~" +
        fmtAmount(sending) +
        ") vs ~" +
        fmtAmount(effDefense) +
        " def";
    } else {
      const needRatio = Math.max(
        1,
        Math.min(100, Math.ceil((need / myTroops) * 100)),
      );
      text =
        "Attack: " +
        verdict +
        " · need ~" +
        needRatio +
        "% vs ~" +
        fmtAmount(effDefense) +
        " def" +
        (coverage > 0.05 ? " (posts)" : "");
    }
    return { text: text, state: state };
  }

  // ---------------------------------------------------------------------------
  // Placement coach: score for the hovered tile while a structure/nuke ghost is
  // active (uiState.ghostStructure).
  // ---------------------------------------------------------------------------
  function friendlySams(cache) {
    const out = [];
    for (let i = 0; i < cache.sams.length; i++) {
      const s = cache.sams[i];
      if (s.side === "self" || s.side === "allied") out.push(s);
    }
    return out;
  }

  function countFriendlyCover(cache, x, y) {
    let n = 0;
    for (let i = 0; i < cache.sams.length; i++) {
      const s = cache.sams[i];
      if (s.side !== "self" && s.side !== "allied") continue;
      const dx = s.x - x;
      const dy = s.y - y;
      if (dx * dx + dy * dy <= s.range2) n++;
    }
    return n;
  }

  function evaluateSamPlacement(game, cache, intel, tx, ty) {
    const config = typeof game.config === "function" ? game.config() : null;
    const range = baseRange(config, 1);
    const range2 = range * range;
    const width = intel.width;
    const height = intel.height;
    const friendly = friendlySams(cache);
    const step = 2;
    let newArea = 0;
    const y0 = Math.max(0, ty - Math.ceil(range));
    const y1 = Math.min(height - 1, ty + Math.ceil(range));
    const x0 = Math.max(0, tx - Math.ceil(range));
    const x1 = Math.min(width - 1, tx + Math.ceil(range));
    for (let y = y0 - (y0 % step); y <= y1; y += step) {
      for (let x = x0 - (x0 % step); x <= x1; x += step) {
        const dx = x - tx;
        const dy = y - ty;
        if (dx * dx + dy * dy > range2) continue;
        let covered = false;
        for (let i = 0; i < friendly.length; i++) {
          const ax = friendly[i].x - x;
          const ay = friendly[i].y - y;
          if (ax * ax + ay * ay <= friendly[i].range2) {
            covered = true;
            break;
          }
        }
        if (!covered) newArea += step * step;
      }
    }
    let newStructures = 0;
    for (let i = 0; i < intel.ownStructures.length; i++) {
      const st = intel.ownStructures[i];
      const dx = st.x - tx;
      const dy = st.y - ty;
      if (dx * dx + dy * dy > range2) continue;
      let covered = false;
      for (let j = 0; j < friendly.length; j++) {
        const ax = friendly[j].x - st.x;
        const ay = friendly[j].y - st.y;
        if (ax * ax + ay * ay <= friendly[j].range2) {
          covered = true;
          break;
        }
      }
      if (!covered) newStructures++;
    }
    if (newArea === 0 && newStructures === 0) {
      return {
        text: "SAM: no new coverage",
        detail: "Friendly SAMs already cover this area",
        state: "warn",
      };
    }
    return {
      text: "SAM: +" + fmtAmount(newArea) + " new area",
      detail:
        newStructures > 0
          ? "Newly protects " + plural(newStructures, "structure")
          : "",
      state: "info",
    };
  }

  function evaluatePostPlacement(game, cache, intel, tx, ty) {
    const config = typeof game.config === "function" ? game.config() : null;
    const r = configNumber(config, "defensePostRange", 30);
    const r2 = r * r;
    const width = intel.width;
    const height = intel.height;
    const myId = cache.myId;
    const ownPosts = [];
    for (let i = 0; i < intel.posts.length; i++) {
      if (intel.posts[i].ownerID === myId) ownPosts.push(intel.posts[i]);
    }
    let count = 0;
    const y0 = Math.max(0, ty - r);
    const y1 = Math.min(height - 1, ty + r);
    const x0 = Math.max(0, tx - r);
    const x1 = Math.min(width - 1, tx + r);
    for (let y = y0; y <= y1; y++) {
      const dy = y - ty;
      for (let x = x0; x <= x1; x++) {
        const dx = x - tx;
        if (dx * dx + dy * dy > r2) continue;
        if (ownerIdAt(game, x, y) !== myId) continue;
        const frontier =
          (x > 0 && ownerIdAt(game, x - 1, y) !== myId) ||
          (x < width - 1 && ownerIdAt(game, x + 1, y) !== myId) ||
          (y > 0 && ownerIdAt(game, x, y - 1) !== myId) ||
          (y < height - 1 && ownerIdAt(game, x, y + 1) !== myId);
        if (!frontier) continue;
        let covered = false;
        for (let i = 0; i < ownPosts.length; i++) {
          const px = ownPosts[i].x - x;
          const py = ownPosts[i].y - y;
          if (px * px + py * py <= r2) {
            covered = true;
            break;
          }
        }
        if (!covered) count++;
      }
    }
    if (count === 0) {
      return { text: "Post: no uncovered frontier in range", state: "warn" };
    }
    return {
      text: "Post: +" + fmtAmount(count) + " frontier tiles defended",
      state: "ok",
    };
  }

  function nearestEnemyDistance(game, cache, tx, ty, mapW, mapH) {
    if (!cache.me) return null;
    for (let r = 8; r <= 160; r += 4) {
      for (let k = 0; k < 16; k++) {
        const a = (Math.PI * 2 * k) / 16;
        const x = Math.round(tx + Math.cos(a) * r);
        const y = Math.round(ty + Math.sin(a) * r);
        if (x < 0 || y < 0 || x >= mapW || y >= mapH) continue;
        const id = ownerIdAt(game, x, y);
        if (!id || id === cache.myId) continue;
        if (isEnemyOwner(game, cache, id)) return r;
      }
    }
    return null;
  }

  function nearestBorderDistance(game, cache, tx, ty, mapW, mapH, maxR) {
    for (let r = 2; r <= maxR; r += 2) {
      for (let k = 0; k < 8; k++) {
        const a = (Math.PI * 2 * k) / 8;
        const x = Math.round(tx + Math.cos(a) * r);
        const y = Math.round(ty + Math.sin(a) * r);
        if (x < 0 || y < 0 || x >= mapW || y >= mapH) continue;
        if (ownerIdAt(game, x, y) !== cache.myId) return r;
      }
    }
    return null;
  }

  function evaluateSiloPlacement(game, cache, intel, tx, ty) {
    const cover = countFriendlyCover(cache, tx, ty);
    const enemyDist = nearestEnemyDistance(game, cache, tx, ty, intel.width, intel.height);
    return {
      text: cover > 0 ? "Silo: under " + plural(cover, "friendly SAM") : "Silo: no SAM cover",
      detail: enemyDist === null ? "" : "Nearest enemy ~" + enemyDist + " tiles away",
      state: cover > 0 ? "ok" : "warn",
    };
  }

  function evaluateCityPlacement(game, cache, intel, ghost, tx, ty) {
    const border = nearestBorderDistance(game, cache, tx, ty, intel.width, intel.height, 80);
    const safe = border === null || border >= 20;
    return {
      text: ghost + (safe ? ": safely inland" : ": close to border"),
      detail: (border === null ? "80+" : "~" + border) + " tiles from border",
      state: safe ? "ok" : "warn",
    };
  }

  function evaluateNukePlacement(game, cache, intel, ghost, tx, ty) {
    const config = typeof game.config === "function" ? game.config() : null;
    const r = nukeOuterRadius(config, ghost);
    if (!(r > 0)) return null;
    const step = r > 40 ? 4 : 2;
    const r2 = r * r;
    let mine = 0;
    let enemy = 0;
    const y0 = Math.max(0, ty - r);
    const y1 = Math.min(intel.height - 1, ty + r);
    const x0 = Math.max(0, tx - r);
    const x1 = Math.min(intel.width - 1, tx + r);
    for (let y = y0; y <= y1; y += step) {
      const dy = y - ty;
      for (let x = x0; x <= x1; x += step) {
        const dx = x - tx;
        if (dx * dx + dy * dy > r2) continue;
        const id = ownerIdAt(game, x, y);
        if (!id) continue;
        if (id === cache.myId) mine++;
        else if (isEnemyOwner(game, cache, id)) enemy++;
      }
    }
    mine *= step * step;
    enemy *= step * step;
    if (enemy === 0) {
      return {
        text:
          "Blast: no enemy tiles" +
          (mine > 0 ? " · ~" + fmtAmount(mine) + " yours" : ""),
        state: "warn",
      };
    }
    return {
      text:
        "Blast: ~" + fmtAmount(enemy) + " enemy tiles · ~" + fmtAmount(mine) + " yours",
      state: enemy > mine ? "info" : "warn",
    };
  }

  // While placing a transport: how defended the landing tile is.
  function evaluateLandingPlacement(game, cache, intel, tx, ty) {
    let enemySams = 0;
    for (let i = 0; i < cache.sams.length; i++) {
      const s = cache.sams[i];
      if (s.side !== "enemy") continue;
      const dx = s.x - tx;
      const dy = s.y - ty;
      if (dx * dx + dy * dy <= s.range2) enemySams++;
    }
    const config = typeof game.config === "function" ? game.config() : null;
    const postRange = configNumber(config, "defensePostRange", 30);
    const r2 = postRange * postRange;
    let posts = 0;
    for (let i = 0; i < intel.posts.length; i++) {
      const p = intel.posts[i];
      if (!isEnemyOwner(game, cache, p.ownerID)) continue;
      const dx = p.x - tx;
      const dy = p.y - ty;
      if (dx * dx + dy * dy <= r2) posts++;
    }
    const clear = enemySams === 0 && posts === 0;
    return {
      text: clear ? "Landing: undefended" : "Landing: defended",
      detail: clear
        ? "No enemy SAM or defense post in range"
        : plural(enemySams, "enemy SAM") + " · " + plural(posts, "defense post"),
      state: clear ? "ok" : "warn",
    };
  }

  function evaluatePlacement(game, cache, intel, ghost, tx, ty) {
    if (!cache.me) return null;
    if (tx < 0 || ty < 0 || tx >= intel.width || ty >= intel.height) return null;
    switch (ghost) {
      case "SAM Launcher":
        return evaluateSamPlacement(game, cache, intel, tx, ty);
      case "Defense Post":
        return evaluatePostPlacement(game, cache, intel, tx, ty);
      case "Missile Silo":
        return evaluateSiloPlacement(game, cache, intel, tx, ty);
      case "Port":
        return evaluatePortPlacement(game, cache, intel, tx, ty);
      case "Transport":
        return evaluateLandingPlacement(game, cache, intel, tx, ty);
      case "City":
      case "Factory":
        return evaluateCityPlacement(game, cache, intel, ghost, tx, ty);
      case "Atom Bomb":
      case "Hydrogen Bomb":
        return evaluateNukePlacement(game, cache, intel, ghost, tx, ty);
      default:
        return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Transports, warship intercept, nuke leading
  // ---------------------------------------------------------------------------
  function getPlans(game) {
    try {
      return typeof game.motionPlans === "function" ? game.motionPlans() : null;
    } catch (_) {
      return null;
    }
  }

  function nearestEnemyTransport(game, cache, intel, wx, wy, maxDist) {
    let best = null;
    let bestD2 = maxDist * maxDist;
    for (let i = 0; i < intel.transports.length; i++) {
      const t = intel.transports[i];
      if (!isEnemyOwner(game, cache, t.ownerID)) continue;
      const dx = t.x - wx;
      const dy = t.y - wy;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = t;
      }
    }
    return best;
  }

  // Where to park a warship so it meets the transport: the transport's planned
  // position INTERCEPT_LEAD_TICKS ahead (or its landing tile if closer/unknown).
  function planInterceptTile(plan, transport, nowTick, width) {
    const stepTicks = plan ? Math.max(1, plan.ticksPerStep || 1) : 1;
    if (plan && plan.path && plan.path.length > 0) {
      const endTick = plan.startTick + (plan.path.length - 1) * stepTicks;
      const atTick = Math.min(endTick, nowTick + INTERCEPT_LEAD_TICKS);
      const dt = Math.max(0, atTick - plan.startTick);
      const idx = Math.min(plan.path.length - 1, Math.floor(dt / stepTicks));
      const ref = plan.path[idx];
      const x = ref % width;
      return {
        x: x,
        y: (ref - x) / width,
        ref: ref,
        atTick: plan.startTick + idx * stepTicks,
      };
    }
    if (transport.targetTile != null) {
      const x = transport.targetTile % width;
      return {
        x: x,
        y: (transport.targetTile - x) / width,
        ref: transport.targetTile,
        atTick: nowTick + INTERCEPT_LEAD_TICKS,
      };
    }
    const x = Math.round(transport.x);
    const y = Math.round(transport.y);
    return { x: x, y: y, ref: y * width + x, atTick: nowTick + INTERCEPT_LEAD_TICKS };
  }

  // Where a nuke fired from our nearest ready silo should aim so it lands on
  // the transport: a fixed point of boatPos(tick + manhattanDist(silo, aim) /
  // nukeSpeed). Same flight-time estimate the engine's silo picker uses.
  function computeNukeLead(game, cache, intel, transport, ghost) {
    const config = typeof game.config === "function" ? game.config() : null;
    let nukeSpeed = 0;
    try {
      if (config && typeof config.nukeSpeed === "function") {
        nukeSpeed = Number(config.nukeSpeed(ghost)) || 0;
      }
    } catch (_) {
      nukeSpeed = 0;
    }
    if (!(nukeSpeed > 0)) return null;

    let silo = null;
    let bestD2 = Infinity;
    let anySilo = null;
    let anyD2 = Infinity;
    for (let i = 0; i < intel.silos.length; i++) {
      const s = intel.silos[i];
      if (s.ownerID !== cache.myId || s.building) continue;
      const dx = s.x - transport.x;
      const dy = s.y - transport.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < anyD2) {
        anyD2 = d2;
        anySilo = s;
      }
      if (s.ready && d2 < bestD2) {
        bestD2 = d2;
        silo = s;
      }
    }
    if (!silo) silo = anySilo;
    if (!silo) return null;

    const plans = getPlans(game);
    const plan = plans ? plans.get(transport.id) : null;
    const width = intel.width;
    const tickNow = cache.tick;
    let target = { x: transport.x, y: transport.y };
    for (let iter = 0; iter < 4; iter++) {
      const flight =
        (Math.abs(silo.x - target.x) + Math.abs(silo.y - target.y)) / nukeSpeed;
      const pos = planPositionAt(plan, transport, tickNow + flight, width);
      if (Math.abs(pos.x - target.x) < 0.01 && Math.abs(pos.y - target.y) < 0.01) {
        target = pos;
        break;
      }
      target = pos;
    }
    const flightTicks =
      (Math.abs(silo.x - target.x) + Math.abs(silo.y - target.y)) / nukeSpeed;
    return { x: target.x, y: target.y, flightTicks: flightTicks, silo: silo };
  }

  // ---------------------------------------------------------------------------
  // Sending intents through the game's EventBus
  //
  // The client's intent event classes are not exported globally, but every one
  // of them is a constructor key of the EventBus's listener Map. Probe those
  // constructors with known argument shapes to find the ones we need, then emit
  // real event instances on the bus (the same trick community helper scripts
  // use for attack/boat/spawn intents).
  // ---------------------------------------------------------------------------
  let cachedBus = null;
  let cachedIntents = null;

  function getEventBus() {
    const panel = getPanel();
    if (panel && panel.eventBus) return panel.eventBus;
    const events = document.querySelector("events-display");
    if (events && events.eventBus) return events.eventBus;
    return null;
  }

  function listenersMapOf(bus) {
    if (!bus) return null;
    try {
      if (bus.listeners && typeof bus.listeners.keys === "function") {
        return bus.listeners;
      }
      const keys = Object.keys(bus);
      for (let i = 0; i < keys.length; i++) {
        const v = bus[keys[i]];
        if (v && typeof v.keys === "function" && typeof v.get === "function") {
          return v;
        }
      }
    } catch (_) {
      /* ignore */
    }
    return null;
  }

  function discoverIntents(bus) {
    if (
      cachedBus === bus &&
      cachedIntents &&
      cachedIntents.upgrade &&
      cachedIntents.moveWarship
    ) {
      return cachedIntents;
    }
    const intents = { upgrade: null, moveWarship: null };
    const map = listenersMapOf(bus);
    if (map && typeof map.keys === "function") {
      for (const Ctor of map.keys()) {
        if (typeof Ctor !== "function") continue;
        if (!intents.upgrade) {
          try {
            const e = new Ctor(1234567, "Missile Silo", 50);
            if (
              e &&
              e.unitId === 1234567 &&
              e.unitType === "Missile Silo" &&
              e.amount === 50
            ) {
              intents.upgrade = Ctor;
            }
          } catch (_) {
            /* not this one */
          }
        }
        if (!intents.moveWarship) {
          try {
            const e = new Ctor([123, 456], 789);
            if (e && Array.isArray(e.unitIds) && e.unitIds[0] === 123 && e.tile === 789) {
              intents.moveWarship = Ctor;
            }
          } catch (_) {
            /* not this one */
          }
        }
        if (intents.upgrade && intents.moveWarship) break;
      }
    }
    cachedBus = bus;
    cachedIntents = intents;
    return intents;
  }

  function emitIntent(bus, Ctor, args) {
    if (!bus || typeof bus.emit !== "function" || typeof Ctor !== "function") {
      return false;
    }
    try {
      bus.emit(new Ctor(...args));
      return true;
    } catch (err) {
      console.warn("[OpenFront Assistant] intent failed:", err);
      return false;
    }
  }

  // Transient feedback row + overlay marker.
  let action = null; // { text, state, untilTick }
  let interceptMarker = null; // { x, y, untilTick }

  function setAction(text, state, tickNow) {
    action = { text: text, state: state, untilTick: tickNow + 35 };
  }

  // --- Remembered targets for the toolbar's action buttons -------------------
  // Getting from a boat or silo to the toolbar drags the cursor across other
  // tiles, so remember the last one hovered instead of the last tile.
  const boatSlot = { id: null, candId: null, candAt: 0 };
  const siloSlot = { id: null, candId: null, candAt: 0 };
  let slotsGame = null;
  let siloArm = null; // { id, level, amount, at } after a first "Upgrade silo" click

  // Once something is remembered, another one has to be hovered for a moment
  // to replace it; merely crossing it on the way to the toolbar doesn't.
  function noteHover(slot, id) {
    if (id === null || id === slot.id) {
      slot.candId = null;
      return;
    }
    if (slot.id === null) {
      slot.id = id;
      return;
    }
    const now = Date.now();
    if (slot.candId !== id) {
      slot.candId = id;
      slot.candAt = now;
    } else if (now - slot.candAt >= HOVER_DWELL_MS) {
      slot.id = id;
      slot.candId = null;
    }
  }

  function rememberedBoat(game, cache, intel) {
    for (let i = 0; i < intel.transports.length; i++) {
      const t = intel.transports[i];
      if (t.id === boatSlot.id) {
        if (isEnemyOwner(game, cache, t.ownerID)) return t;
        break;
      }
    }
    boatSlot.id = null; // landed, sunk, or no longer hostile
    return null;
  }

  function rememberedSilo(cache, intel) {
    for (let i = 0; i < intel.silos.length; i++) {
      const s = intel.silos[i];
      if (s.id === siloSlot.id) {
        if (s.ownerID === cache.myId && !s.building) return s;
        break;
      }
    }
    siloSlot.id = null; // destroyed or captured
    return null;
  }

  // `cursor` is the map position under the pointer, or null while it is off the
  // map (outside the window or over the toolbar).
  function trackHover(game, cache, intel, cursor) {
    if (slotsGame !== game) {
      slotsGame = game;
      boatSlot.id = boatSlot.candId = null;
      siloSlot.id = siloSlot.candId = null;
      siloArm = null;
    }
    if (cursor) {
      const boat = nearestEnemyTransport(game, cache, intel, cursor.x, cursor.y, BOAT_HOVER_RADIUS);
      noteHover(boatSlot, boat ? boat.id : null);
      const silo = nearestOwnSilo(cache, intel, cursor.x, cursor.y);
      noteHover(siloSlot, silo ? silo.id : null);
    }
  }

  function nearestOwnSilo(cache, intel, wx, wy) {
    let best = null;
    let bestD2 = SILO_HOVER_RADIUS * SILO_HOVER_RADIUS;
    for (let i = 0; i < intel.silos.length; i++) {
      const s = intel.silos[i];
      if (s.ownerID !== cache.myId || s.building) continue;
      const dx = s.x - wx;
      const dy = s.y - wy;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = s;
      }
    }
    return best;
  }

  // Levels one upgrade action would buy with the gold on hand.
  function siloUpgradeAmount(cache) {
    let gold = 0;
    try {
      gold = Number(cache.me.gold());
    } catch (_) {
      gold = 0;
    }
    return Math.min(SILO_BULK_MAX, Math.floor(Math.max(0, gold) / SILO_LEVEL_COST));
  }

  function siloArmed(silo, amount) {
    return (
      siloArm !== null &&
      siloArm.id === silo.id &&
      siloArm.level === silo.level &&
      amount >= siloArm.amount &&
      Date.now() - siloArm.at < SILO_CONFIRM_MS
    );
  }

  // Keep the action buttons' target line current.
  function syncActions(game, cache, intel) {
    if (!cache.me) {
      siloArm = null;
      setActionButton(actIntercept, "off", "Not in a live game");
      setActionButton(actSilo, "off", "Not in a live game");
      return;
    }

    const boat = rememberedBoat(game, cache, intel);
    if (!boat) {
      setActionButton(actIntercept, "off", "Hover an enemy boat first");
    } else if (intel.warships.length === 0) {
      setActionButton(actIntercept, "off", "No warships available");
    } else {
      setActionButton(actIntercept, "ready", "Boat from " + playerName(game, boat.ownerID));
    }

    const silo = rememberedSilo(cache, intel);
    const amount = silo ? siloUpgradeAmount(cache) : 0;
    if (!silo) {
      siloArm = null;
      setActionButton(actSilo, "off", "Hover one of your silos first");
    } else if (amount < 1) {
      siloArm = null;
      setActionButton(actSilo, "off", "Needs " + fmtShort(SILO_LEVEL_COST) + " gold");
    } else if (siloArmed(silo, amount)) {
      setActionButton(
        actSilo,
        "armed",
        "Click again to spend " + fmtShort(siloArm.amount * SILO_LEVEL_COST) + " gold",
      );
    } else {
      siloArm = null;
      setActionButton(
        actSilo,
        "ready",
        "L" + silo.level + " → L" + (silo.level + amount) + " · " +
          fmtShort(amount * SILO_LEVEL_COST) + " gold",
      );
    }
  }

  function playerName(game, ownerID) {
    try {
      const p = game.playerBySmallID(ownerID);
      const name =
        typeof p.displayName === "function" ? p.displayName() : p.name();
      if (name) return String(name);
    } catch (_) {
      /* fall through */
    }
    return "an enemy";
  }

  function clickIntercept() {
    const game = getGame();
    if (!game) return;
    const cache = collectSams(game);
    const intel = collectIntel(game, cache);
    const boat = cache.me ? rememberedBoat(game, cache, intel) : null;
    // With nothing to do the button already says why.
    if (boat && intel.warships.length > 0) interceptBoat(game, cache, intel, boat);
    syncActions(game, cache, intel);
    requestUpdate();
  }

  // The first click shows the price and arms the button; the second, on the
  // same silo at the same level, buys exactly what was shown.
  function clickSilo() {
    const game = getGame();
    if (!game) return;
    const cache = collectSams(game);
    const intel = collectIntel(game, cache);
    const silo = cache.me ? rememberedSilo(cache, intel) : null;
    const amount = silo ? siloUpgradeAmount(cache) : 0;
    if (silo && amount >= 1) {
      if (!siloArmed(silo, amount)) {
        siloArm = { id: silo.id, level: silo.level, amount: amount, at: Date.now() };
      } else if (Date.now() - siloArm.at >= DOUBLE_CLICK_MS) {
        const buy = siloArm.amount;
        siloArm = null;
        upgradeSilo(silo, buy, cache.tick);
      }
    }
    syncActions(game, cache, intel);
    requestUpdate();
  }

  // Alt+X: intercept the transport under the cursor.
  function doInterceptTransport() {
    const game = getGame();
    const camera = getCamera();
    if (!game || !camera) return;
    const tickNow = gameTick(game);
    const cache = collectSams(game);
    const intel = collectIntel(game, cache);
    if (!cache.me) {
      setAction("Intercept: not in a live game", "warn", tickNow);
      return;
    }
    const world = mapPointer.has
      ? worldUnderPointer(camera, mapPointer.x, mapPointer.y)
      : null;
    if (!world) {
      setAction("Intercept: hover an enemy transport first", "warn", tickNow);
      return;
    }
    const transport = nearestEnemyTransport(
      game,
      cache,
      intel,
      world.x,
      world.y,
      BOAT_HOVER_RADIUS,
    );
    if (!transport) {
      setAction("Intercept: no enemy transport under cursor", "warn", tickNow);
      return;
    }
    interceptBoat(game, cache, intel, transport);
  }

  function interceptBoat(game, cache, intel, transport) {
    const tickNow = cache.tick;
    const warships = intel.warships.slice();
    warships.sort(function (a, b) {
      const adx = a.x - transport.x;
      const ady = a.y - transport.y;
      const bdx = b.x - transport.x;
      const bdy = b.y - transport.y;
      return adx * adx + ady * ady - (bdx * bdx + bdy * bdy);
    });
    if (warships.length === 0) {
      setAction("Intercept: no warships available", "warn", tickNow);
      return;
    }
    const picked = warships.slice(0, INTERCEPT_MAX_WARSHIPS);
    const ids = picked.map(function (w) {
      return w.id;
    });
    const plans = getPlans(game);
    const plan = plans ? plans.get(transport.id) : null;
    const target = planInterceptTile(plan, transport, tickNow, intel.width);
    const bus = getEventBus();
    const intents = discoverIntents(bus);
    if (!bus || !intents.moveWarship) {
      setAction("Intercept: move command unavailable", "warn", tickNow);
      return;
    }
    if (!emitIntent(bus, intents.moveWarship, [ids, target.ref])) {
      setAction("Intercept: failed to send", "warn", tickNow);
      return;
    }
    interceptMarker = { x: target.x, y: target.y, untilTick: tickNow + 35 };
    const secs = Math.max(
      0,
      ((target.atTick - tickNow) * cache.msPerTick) / 1000,
    );
    setAction(
      "Sent " +
        picked.length +
        " warship" +
        (picked.length === 1 ? "" : "s") +
        " to intercept · boat there in ~" +
        secs.toFixed(1) +
        "s",
      "ok",
      tickNow,
    );
  }

  // Alt+U: bulk-upgrade the silo under the cursor.
  function doMegaSilo() {
    const game = getGame();
    const camera = getCamera();
    if (!game || !camera) return;
    const tickNow = gameTick(game);
    const cache = collectSams(game);
    const intel = collectIntel(game, cache);
    if (!cache.me) {
      setAction("Silo: not in a live game", "warn", tickNow);
      return;
    }
    const world = mapPointer.has
      ? worldUnderPointer(camera, mapPointer.x, mapPointer.y)
      : null;
    const silo = world ? nearestOwnSilo(cache, intel, world.x, world.y) : null;
    if (!silo) {
      setAction("Silo: hover one of your missile silos", "warn", tickNow);
      return;
    }
    const amount = siloUpgradeAmount(cache);
    if (amount < 1) {
      setAction(
        "Silo: need at least " + fmtAmount(SILO_LEVEL_COST) + " gold",
        "warn",
        tickNow,
      );
      return;
    }
    upgradeSilo(silo, amount, tickNow);
  }

  function upgradeSilo(silo, amount, tickNow) {
    const bus = getEventBus();
    const intents = discoverIntents(bus);
    if (!bus || !intents.upgrade) {
      setAction("Silo: upgrade command unavailable", "warn", tickNow);
      return;
    }
    if (!emitIntent(bus, intents.upgrade, [silo.id, "Missile Silo", amount])) {
      setAction("Silo: failed to send", "warn", tickNow);
      return;
    }
    setAction(
      "Silo +" +
        amount +
        " level" +
        (amount === 1 ? "" : "s") +
        " (-" +
        fmtAmount(amount * SILO_LEVEL_COST) +
        " gold)",
      "ok",
      tickNow,
    );
  }

  // ---------------------------------------------------------------------------
  // Rendering the badge: one verdict for what the player is doing, then the few
  // lines that back it up.
  // ---------------------------------------------------------------------------
  function plural(n, word) {
    return n + " " + word + (n === 1 ? "" : "s");
  }

  // Will a nuke dropped here get through? Only enemy launchers count: SAMs
  // ignore nukes from their owner, teammates and allies. A missile stops one
  // Atom or Hydrogen Bomb, but only a single warhead of a MIRV.
  function nukeVerdict(ghost, cov) {
    if (cov.enemy === 0) return { text: "Clear: no enemy SAM here", state: "ok" };
    if (cov.enemyReady === 0) {
      return {
        text:
          cov.enemyReloadSec === null
            ? "Open: SAMs reloading"
            : "Open: next SAM ready in " + cov.enemyReloadSec.toFixed(1) + "s",
        state: "partial",
      };
    }
    if (ghost === "MIRV") {
      return {
        text: "SAMs can stop " + plural(cov.enemyReady, "warhead"),
        state: "partial",
      };
    }
    return {
      text:
        "Blocked: " +
        (cov.enemyReady < cov.enemyCapacity
          ? cov.enemyReady + " of " + plural(cov.enemyCapacity, "missile")
          : plural(cov.enemyReady, "missile")) +
        " ready",
      state: "danger",
    };
  }

  function nukeMissileLine(ghost, cov) {
    if (cov.enemy === 0) return null;
    const parts = [];
    if (cov.enemyReady === 0) {
      parts.push("All " + plural(cov.enemyCapacity, "missile") + " used");
    } else {
      parts.push(
        ghost === "MIRV"
          ? cov.enemyReady + " of " + plural(cov.enemyCapacity, "missile") + " ready"
          : "Send " + (cov.enemyReady + 1) + "+ at once",
      );
      if (cov.enemyReloadSec !== null) {
        parts.push("next reload in " + cov.enemyReloadSec.toFixed(1) + "s");
      }
    }
    if (cov.enemyFired) parts.push("just fired");
    return { text: parts.join(" · ") };
  }

  function coverVerdict(cov) {
    if (cov.total === 0) return { text: "No SAM covers this tile" };
    return {
      text: plural(cov.total, "SAM") + (cov.total === 1 ? " covers" : " cover") + " this tile",
      state: cov.enemy > 0 && !cov.spectating ? "danger" : "info",
    };
  }

  function coverMissileLine(cov) {
    if (cov.total === 0) return null;
    return {
      text:
        cov.readyMissiles +
        " of " +
        plural(cov.capacity, "missile") +
        " ready" +
        (cov.nextReloadSec === null
          ? ""
          : " · next reload in " + cov.nextReloadSec.toFixed(1) + "s"),
    };
  }

  function renderSides(cov) {
    const show = !!cov && !cov.spectating && cov.total > 0;
    enemyChip.chip.hidden = !(show && cov.enemy > 0);
    alliedChip.chip.hidden = !(show && cov.allied > 0);
    selfChip.chip.hidden = !(show && cov.self > 0);
    if (show) {
      enemyChip.text.textContent = cov.enemy + " enemy";
      alliedChip.text.textContent = cov.allied + " allied";
      selfChip.text.textContent = cov.self + " yours";
    }
    sidesEl.hidden = !show;
  }

  function renderRow(el, info) {
    el.hidden = !info;
    el.textContent = info ? info.text : "";
    el.dataset.state = (info && info.state) || "info";
  }

  // view: { verdict, betray, cov, missiles, detail, attack, weak, action }
  function renderBadge(view) {
    verdictText.textContent = view.verdict.text;
    verdictEl.dataset.state = view.verdict.state || "info";
    betrayTag.hidden = !view.betray;
    renderSides(view.cov);
    renderRow(missilesEl, view.missiles);
    renderRow(detailEl, view.detail);
    renderRow(attackEl, view.attack);
    renderRow(weakEl, view.weak);
    renderRow(actionEl, view.action);
  }

  // ---------------------------------------------------------------------------
  // Overlay drawing
  // ---------------------------------------------------------------------------
  let lastOverlaySig = "";
  let overlayCleared = true;
  let lastAutoPlace = 0;

  function clearOverlay() {
    if (!overlayCtx) return;
    overlayCtx.setTransform(1, 0, 0, 1, 0, 0);
    overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
  }

  function setDash(ctx, dash) {
    if (typeof ctx.setLineDash === "function") ctx.setLineDash(dash || []);
  }

  function drawLabel(ctx, text, x, y, color, font) {
    ctx.font = (font || "600 11px") + " ui-sans-serif, system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.lineWidth = 3;
    ctx.lineJoin = "round"; // mitred outlines grow spikes on sharp letters
    ctx.strokeStyle = COLORS.labelOutline;
    if (typeof ctx.strokeText === "function") ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    if (typeof ctx.fillText === "function") ctx.fillText(text, x, y);
  }

  function drawHeatmap(ctx, cache, betray, mapW, mapH, origin, scale, cssW, cssH) {
    // Keep cells at least ~12 CSS px; step in powers of two tiles.
    let step = 1;
    while (step * scale < 12 && step < 64) step *= 2;

    const worldLeft = (0 - origin.x) / scale;
    const worldTop = (0 - origin.y) / scale;
    const worldRight = (cssW - origin.x) / scale;
    const worldBottom = (cssH - origin.y) / scale;

    const startX = Math.floor(Math.max(0, worldLeft) / step) * step;
    const startY = Math.floor(Math.max(0, worldTop) / step) * step;
    const endX = Math.min(mapW, Math.ceil(worldRight / step) * step);
    const endY = Math.min(mapH, Math.ceil(worldBottom / step) * step);
    if (endX <= startX || endY <= startY) return;

    const cols = Math.ceil((endX - startX) / step);
    const rows = Math.ceil((endY - startY) / step);
    const counts = new Uint8Array(cols * rows);
    let maxCount = 0;

    // Stamp each covering SAM into the cells whose centre lies inside its range.
    for (let i = 0; i < cache.sams.length; i++) {
      const s = cache.sams[i];
      if (!(s.side === "enemy" || (betray && s.side === "allied"))) continue;
      const r = s.range;
      let ix0 = Math.floor((s.x - r - startX) / step - 0.5);
      let ix1 = Math.floor((s.x + r - startX) / step - 0.5) + 1;
      let iy0 = Math.floor((s.y - r - startY) / step - 0.5);
      let iy1 = Math.floor((s.y + r - startY) / step - 0.5) + 1;
      if (ix0 < 0) ix0 = 0;
      if (iy0 < 0) iy0 = 0;
      if (ix1 > cols) ix1 = cols;
      if (iy1 > rows) iy1 = rows;
      for (let iy = iy0; iy < iy1; iy++) {
        const cy = startY + iy * step + step / 2;
        const dy = cy - s.y;
        const dy2 = dy * dy;
        if (dy2 > s.range2) continue;
        const rowBase = iy * cols;
        for (let ix = ix0; ix < ix1; ix++) {
          const cx = startX + ix * step + step / 2;
          const dx = cx - s.x;
          if (dx * dx + dy2 <= s.range2) {
            const idx = rowBase + ix;
            if (counts[idx] < 3) counts[idx]++;
            if (counts[idx] > maxCount) maxCount = counts[idx];
          }
        }
      }
    }
    if (maxCount === 0) return;

    for (let bucket = 1; bucket <= 3; bucket++) {
      ctx.beginPath();
      let any = false;
      for (let iy = 0; iy < rows; iy++) {
        for (let ix = 0; ix < cols; ix++) {
          if (counts[iy * cols + ix] !== bucket) continue;
          const wx = startX + ix * step;
          const wy = startY + iy * step;
          const x0 = Math.round(origin.x + wx * scale);
          const x1 = Math.round(origin.x + (wx + step) * scale);
          const y0 = Math.round(origin.y + wy * scale);
          const y1 = Math.round(origin.y + (wy + step) * scale);
          ctx.rect(x0, y0, x1 - x0, y1 - y0);
          any = true;
        }
      }
      if (any) {
        ctx.fillStyle = HEAT_FILLS[bucket - 1];
        ctx.fill();
      }
    }
  }

  function drawTradeHeat(ctx, game, origin, scale, cssW, cssH) {
    const th = tradeHeat;
    if (!th.data || th.game !== game || th.max <= 0.05) return;
    const cell = th.cell;
    const norm = Math.max(2, th.max);
    const minCx = Math.max(0, Math.floor((0 - origin.x) / scale / cell));
    const maxCx = Math.min(th.cols - 1, Math.floor((cssW - origin.x) / scale / cell));
    const minCy = Math.max(0, Math.floor((0 - origin.y) / scale / cell));
    const maxCy = Math.min(th.rows - 1, Math.floor((cssH - origin.y) / scale / cell));
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const v = th.data[cy * th.cols + cx] / norm;
        if (v < 0.06) continue;
        const alpha = Math.min(0.67, 0.22 + v * 0.45);
        const x0 = Math.round(origin.x + cx * cell * scale);
        const x1 = Math.round(origin.x + (cx + 1) * cell * scale);
        const y0 = Math.round(origin.y + cy * cell * scale);
        const y1 = Math.round(origin.y + (cy + 1) * cell * scale);
        ctx.fillStyle = "rgba(168, 98, 255, " + alpha.toFixed(3) + ")";
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      }
    }
  }

  // Safe landing zones: shade enemy coastal cells green when no enemy SAM
  // covers the cell centre and no enemy defense post is in range, red otherwise.
  function drawLandingZones(ctx, game, cache, intel, origin, scale, cssW, cssH) {
    if (!cache.me) return;
    if (typeof game.isLand !== "function" || typeof game.isOcean !== "function") {
      return;
    }
    const width = intel.width;
    const height = intel.height;
    let step = 1;
    while (step * scale < 7 && step < 32) step *= 2;
    const wl = (0 - origin.x) / scale;
    const wt = (0 - origin.y) / scale;
    const wr = (cssW - origin.x) / scale;
    const wb = (cssH - origin.y) / scale;
    const startX = Math.floor(Math.max(0, wl) / step) * step;
    const startY = Math.floor(Math.max(0, wt) / step) * step;
    const endX = Math.min(width, Math.ceil(wr / step) * step);
    const endY = Math.min(height, Math.ceil(wb / step) * step);
    if (endX <= startX || endY <= startY) return;

    const config = typeof game.config === "function" ? game.config() : null;
    const postRange = configNumber(config, "defensePostRange", 30);
    const postR2 = postRange * postRange;
    const enemySams = [];
    for (let i = 0; i < cache.sams.length; i++) {
      if (cache.sams[i].side === "enemy") enemySams.push(cache.sams[i]);
    }
    const enemyPosts = [];
    for (let i = 0; i < intel.posts.length; i++) {
      if (isEnemyOwner(game, cache, intel.posts[i].ownerID)) {
        enemyPosts.push(intel.posts[i]);
      }
    }

    const safe = [];
    const risky = [];
    const half = step >> 1;
    const probes = [
      [step, 0],
      [-step, 0],
      [0, step],
      [0, -step],
      [half, half],
      [half, -half],
      [-half, half],
      [-half, -half],
    ];
    for (let y = startY; y < endY; y += step) {
      const cy = y + half;
      if (cy >= height) continue;
      for (let x = startX; x < endX; x += step) {
        const cx = x + half;
        if (cx >= width) continue;
        const ownerID = ownerIdAt(game, cx, cy);
        if (!isEnemyOwner(game, cache, ownerID)) continue;
        const ref = cy * width + cx;
        if (!game.isLand(ref)) continue;
        // Coast check: the cell centre is land; look one cell away in the
        // 8 directions for ocean.
        let coast = false;
        for (let k = 0; k < probes.length; k++) {
          const px = cx + probes[k][0];
          const py = cy + probes[k][1];
          if (px < 0 || py < 0 || px >= width || py >= height) continue;
          if (game.isOcean(py * width + px)) {
            coast = true;
            break;
          }
        }
        if (!coast) continue;

        let defended = false;
        for (let i = 0; i < enemySams.length; i++) {
          const s = enemySams[i];
          const dx = s.x - cx;
          const dy = s.y - cy;
          if (dx * dx + dy * dy <= s.range2) {
            defended = true;
            break;
          }
        }
        if (!defended) {
          for (let i = 0; i < enemyPosts.length; i++) {
            const p = enemyPosts[i];
            const dx = p.x - cx;
            const dy = p.y - cy;
            if (dx * dx + dy * dy <= postR2) {
              defended = true;
              break;
            }
          }
        }
        const sx0 = Math.round(origin.x + x * scale);
        const sx1 = Math.round(origin.x + (x + step) * scale);
        const sy0 = Math.round(origin.y + y * scale);
        const sy1 = Math.round(origin.y + (y + step) * scale);
        (defended ? risky : safe).push([sx0, sy0, sx1 - sx0, sy1 - sy0]);
      }
    }

    if (safe.length > 0) {
      ctx.beginPath();
      for (let i = 0; i < safe.length; i++) {
        ctx.rect(safe[i][0], safe[i][1], safe[i][2], safe[i][3]);
      }
      ctx.fillStyle = COLORS.landSafe;
      ctx.fill();
    }
    if (risky.length > 0) {
      ctx.beginPath();
      for (let i = 0; i < risky.length; i++) {
        ctx.rect(risky[i][0], risky[i][1], risky[i][2], risky[i][3]);
      }
      ctx.fillStyle = COLORS.landRisky;
      ctx.fill();
      // Hatch defended cells so they don't differ from safe ones by hue alone.
      ctx.beginPath();
      for (let i = 0; i < risky.length; i++) {
        const c = risky[i];
        ctx.moveTo(c[0], c[1] + c[3]);
        ctx.lineTo(c[0] + c[2], c[1]);
      }
      ctx.strokeStyle = COLORS.landHatch;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
  }

  function drawEnemyRings(ctx, cache, cursor, betray, origin, scale, cssW, cssH) {
    const solid = [];
    const reloading = [];
    const active = [];

    for (let i = 0; i < cache.sams.length; i++) {
      const s = cache.sams[i];
      if (!(s.side === "enemy" || (betray && s.side === "allied"))) continue;
      const sx = origin.x + s.x * scale;
      const sy = origin.y + s.y * scale;
      const sr = s.range * scale;
      if (sx + sr < 0 || sx - sr > cssW || sy + sr < 0 || sy - sr > cssH) {
        continue;
      }
      const containsCursor =
        cursor &&
        (s.x - cursor.x) * (s.x - cursor.x) +
          (s.y - cursor.y) * (s.y - cursor.y) <=
          s.range2;
      if (containsCursor) active.push([sx, sy, sr]);
      else if (s.readyMissiles === 0) reloading.push([sx, sy, sr]);
      else solid.push([sx, sy, sr]);
    }

    function strokeRings(list, color, width, dash) {
      if (list.length === 0) return;
      ctx.beginPath();
      for (let i = 0; i < list.length; i++) {
        const sx = list[i][0];
        const sy = list[i][1];
        const sr = list[i][2];
        ctx.moveTo(sx + sr, sy);
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      setDash(ctx, dash);
      ctx.stroke();
    }

    strokeRings(solid, RING_READY, 1.25, null);
    strokeRings(reloading, RING_RELOADING, 1.25, [4, 5]);
    strokeRings(active, RING_ACTIVE, 2.25, null);
    setDash(ctx, null);
  }

  // While placing a SAM Launcher: shade the area its circle would add beyond
  // existing friendly SAM coverage, and outline the candidate circle.
  function drawSamGhost(ctx, game, cache, cursor, origin, scale, cssW, cssH) {
    const config = typeof game.config === "function" ? game.config() : null;
    const range = baseRange(config, 1);
    const range2 = range * range;
    const cx = Math.floor(cursor.x);
    const cy = Math.floor(cursor.y);
    const width = cache.width;
    const height = cache.height;
    if (cx < 0 || cy < 0 || cx >= width || cy >= height) return;
    const friendly = friendlySams(cache);

    let step = 1;
    while (step * scale < 8 && step < 8) step *= 2;
    const worldLeft = (0 - origin.x) / scale;
    const worldTop = (0 - origin.y) / scale;
    const worldRight = (cssW - origin.x) / scale;
    const worldBottom = (cssH - origin.y) / scale;
    const loX = Math.max(0, Math.floor(Math.max(worldLeft, cx - range) / step) * step);
    const hiX = Math.min(width, Math.ceil(Math.min(worldRight, cx + range + 1) / step) * step);
    const loY = Math.max(0, Math.floor(Math.max(worldTop, cy - range) / step) * step);
    const hiY = Math.min(height, Math.ceil(Math.min(worldBottom, cy + range + 1) / step) * step);

    ctx.beginPath();
    let any = false;
    for (let y = loY; y < hiY; y += step) {
      for (let x = loX; x < hiX; x += step) {
        const px = x + step / 2;
        const py = y + step / 2;
        const dx = px - cx;
        const dy = py - cy;
        if (dx * dx + dy * dy > range2) continue;
        let covered = false;
        for (let i = 0; i < friendly.length; i++) {
          const ax = friendly[i].x - px;
          const ay = friendly[i].y - py;
          if (ax * ax + ay * ay <= friendly[i].range2) {
            covered = true;
            break;
          }
        }
        if (covered) continue;
        const sx0 = Math.round(origin.x + x * scale);
        const sx1 = Math.round(origin.x + (x + step) * scale);
        const sy0 = Math.round(origin.y + y * scale);
        const sy1 = Math.round(origin.y + (y + step) * scale);
        ctx.rect(sx0, sy0, sx1 - sx0, sy1 - sy0);
        any = true;
      }
    }
    if (any) {
      ctx.fillStyle = COLORS.ghostFill;
      ctx.fill();
    }

    const sx = origin.x + cx * scale;
    const sy = origin.y + cy * scale;
    const sr = range * scale;
    ctx.beginPath();
    ctx.moveTo(sx + sr, sy);
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.strokeStyle = COLORS.ghostRing;
    ctx.lineWidth = 1.5;
    setDash(ctx, [6, 5]);
    ctx.stroke();
    setDash(ctx, null);
  }

  // Remaining time / target level above every upgrading SAM launcher.
  function drawUpgradeTimers(ctx, cache, origin, scale, cssW, cssH) {
    for (let i = 0; i < cache.sams.length; i++) {
      const s = cache.sams[i];
      if (!s.upgrading) continue;
      const sx = origin.x + s.x * scale;
      const sy = origin.y + s.y * scale;
      if (sx < -40 || sy < -20 || sx > cssW + 40 || sy > cssH + 40) continue;
      const color =
        s.side === "self"
          ? "#7ee787"
          : s.side === "allied"
            ? "#e3c55d"
            : "#ff8b8b";
      drawLabel(
        ctx,
        "L" + s.level + "→L" + s.upgradeTo + " " + s.upgradeRemainSec.toFixed(1) + "s",
        sx,
        sy - 16,
        color,
      );
    }
  }

  // Radius of the game's port and factory icons in CSS px (StructurePass). At
  // DOTS_ZOOM and below, in device px per tile, the game draws them as dots.
  const DOTS_ZOOM = 1.2;
  function structureIcon(scale, dpr) {
    const zoom = scale * dpr;
    const dots = zoom <= DOTS_ZOOM;
    const size = dots ? 0.3 : zoom >= 7 ? zoom / 7 : Math.min(1, zoom / 3);
    return { radius: (29 * size) / dpr, dots: dots };
  }

  // Gold/min under your ports and factories, only where there is something to
  // do: ports losing ships (red), a port worth upgrading over the others, and
  // what one more level adds at each factory. The game draws the level number
  // above the icon, so these go below it.
  function drawEconomy(ctx, cache, origin, scale, dpr, cssW, cssH) {
    const icon = structureIcon(scale, Math.min(dpr, 2)); // the game caps it at 2
    const view = economyView(cache);
    const taken = [];
    // Labels never overlap: the first one placed wins. True if it was drawn.
    function put(entry, text, color) {
      const x = origin.x + (entry.x + 0.5) * scale;
      const y = origin.y + (entry.y + 0.5) * scale + icon.radius + 13;
      if (x < -20 || y < -10 || x > cssW + 20 || y > cssH + 20) return false;
      const half = text.length * 4 + 2;
      for (let i = 0; i < taken.length; i++) {
        const t = taken[i];
        if (Math.abs(t.x - x) < t.half + half && Math.abs(t.y - y) < 14) return false;
      }
      taken.push({ x: x, y: y, half: half });
      drawLabel(ctx, text, x, y, color, "700 13px");
      return true;
    }

    // The toolbar names this port, so its number must not be the one that gives way.
    const best = view.ports && view.ports.best;
    if (best) put(best.entry, fmtGain(best.gain), COLORS.goldBest);

    const losing = [];
    for (const p of economy.ports.values()) {
      const loss = portLoss(p);
      if (loss >= 500) losing.push({ entry: p, loss: loss });
    }
    losing.sort((a, b) => b.loss - a.loss);
    for (const l of losing) put(l.entry, "−" + fmtGold(l.loss), COLORS.goldLost);

    const top = view.factories.length > 0 ? view.factories[0].gain : 0;
    let shown = 0;
    for (const f of view.factories) {
      if (icon.dots && (shown >= 3 || f.gain <= 0)) break;
      const color =
        f.gain >= top * 0.75 && f.gain > 0
          ? COLORS.goldBest
          : f.gain >= top * 0.25 && f.gain > 0
            ? COLORS.goldSome
            : COLORS.goldNone;
      if (put(f.entry, fmtGain(f.gain), color)) shown++;
    }
  }

  function drawWeakMarkers(ctx, intel, origin, scale, cssW, cssH) {
    const targets = intel.targets;
    if (!targets || targets.length === 0) return;
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      const sx = origin.x + t.x * scale;
      const sy = origin.y + t.y * scale;
      if (sx < -60 || sy < -50 || sx > cssW + 60 || sy > cssH + 40) continue;
      ctx.beginPath();
      ctx.arc(sx, sy, 16, 0, Math.PI * 2);
      ctx.strokeStyle = COLORS.weak;
      ctx.lineWidth = 2;
      setDash(ctx, [5, 4]);
      ctx.stroke();
      setDash(ctx, null);
      const label =
        "#" +
        (i + 1) +
        " " +
        truncate(t.name, 18) +
        " · " +
        fmtAmount(t.troops) +
        " · " +
        Math.round(t.dist) +
        "t";
      drawLabel(ctx, label, sx, sy - 22, COLORS.weakText);
    }
  }

  function drawTradeShips(ctx, game, cache, intel, origin, scale, cssW, cssH) {
    if (!cache.me) return;
    const pts = [];
    for (let i = 0; i < intel.tradeShips.length && pts.length < 80; i++) {
      const s = intel.tradeShips[i];
      if (!isEnemyOwner(game, cache, s.ownerID)) continue;
      const sx = origin.x + s.x * scale;
      const sy = origin.y + s.y * scale;
      if (sx < -20 || sy < -20 || sx > cssW + 20 || sy > cssH + 20) continue;
      pts.push([sx, sy]);
    }
    if (pts.length === 0) return;
    const r = 10;
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      ctx.moveTo(pts[i][0] + r, pts[i][1]);
      ctx.arc(pts[i][0], pts[i][1], r, 0, Math.PI * 2);
    }
    ctx.strokeStyle = COLORS.tradeShip;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Cyan ring on the unit an action would apply to.
  function drawActionTarget(ctx, unit, label, origin, scale) {
    const sx = origin.x + unit.x * scale;
    const sy = origin.y + unit.y * scale;
    ctx.beginPath();
    ctx.arc(sx, sy, 12, 0, Math.PI * 2);
    ctx.strokeStyle = COLORS.cyan;
    ctx.lineWidth = 2;
    ctx.stroke();
    drawLabel(ctx, label, sx, sy - 18, "#7ad7ff");
  }

  function drawLeadMarker(ctx, game, cache, transport, lead, ghost, origin, scale) {
    const config = typeof game.config === "function" ? game.config() : null;
    const outer = nukeOuterRadius(config, ghost);
    const bx = origin.x + transport.x * scale;
    const by = origin.y + transport.y * scale;
    const lx = origin.x + lead.x * scale;
    const ly = origin.y + lead.y * scale;
    const r = Math.max(3, outer * scale);

    // Transport -> lead line
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(lx, ly);
    ctx.strokeStyle = COLORS.cyanSoft;
    ctx.lineWidth = 1.25;
    setDash(ctx, [4, 4]);
    ctx.stroke();

    // Blast circle at the aim point
    ctx.beginPath();
    ctx.arc(lx, ly, r, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.cyanFill;
    ctx.fill();
    ctx.strokeStyle = COLORS.cyan;
    ctx.lineWidth = 1.5;
    setDash(ctx, [6, 4]);
    ctx.stroke();
    setDash(ctx, null);

    // Crosshair
    ctx.beginPath();
    ctx.moveTo(lx - 6, ly);
    ctx.lineTo(lx + 6, ly);
    ctx.moveTo(lx, ly - 6);
    ctx.lineTo(lx, ly + 6);
    ctx.strokeStyle = COLORS.cyan;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const ahead = Math.hypot(lead.x - transport.x, lead.y - transport.y);
    drawLabel(
      ctx,
      "LEAD +" + Math.round(ahead) + "t",
      lx,
      ly - Math.min(r, 40) - 6,
      "#7ad7ff",
    );
  }

  function drawInterceptMarker(ctx, tickNow, origin, scale) {
    if (!interceptMarker || tickNow >= interceptMarker.untilTick) return;
    const sx = origin.x + interceptMarker.x * scale;
    const sy = origin.y + interceptMarker.y * scale;
    const r = 14;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.strokeStyle = COLORS.cyan;
    ctx.lineWidth = 2;
    setDash(ctx, [4, 3]);
    ctx.stroke();
    setDash(ctx, null);
    ctx.beginPath();
    ctx.moveTo(sx - 8, sy);
    ctx.lineTo(sx + 8, sy);
    ctx.moveTo(sx, sy - 8);
    ctx.lineTo(sx, sy + 8);
    ctx.strokeStyle = COLORS.cyan;
    ctx.lineWidth = 2;
    ctx.stroke();
    drawLabel(ctx, "intercept", sx, sy - 20, "#7ad7ff");
  }

  function drawOverlay() {
    if (!overlayCtx) return;

    const game = getGame();
    const camera = getCamera();
    if (!game || !camera) {
      updateTrayAlert(null);
      setTrayVisible(false);
      if (!overlayCleared) {
        clearOverlay();
        overlayCleared = true;
        lastOverlaySig = "";
      }
      return;
    }

    setTrayVisible(true);
    // Until it has been dragged somewhere, keep the toolbar clear of the
    // leaderboard as that opens and grows, but never move it under the pointer.
    if (!trayPos && !pointer.overTray && Date.now() - lastAutoPlace >= 500) {
      lastAutoPlace = Date.now();
      placeTray();
    }
    let origin = null;
    let scale = 0;
    try {
      const off = canvasOffset();
      const o = camera.worldToScreen(0, 0);
      const u = camera.worldToScreen(1, 0);
      if (
        o &&
        u &&
        Number.isFinite(o.x) &&
        Number.isFinite(o.y) &&
        Number.isFinite(u.x)
      ) {
        origin = { x: o.x + off.left, y: o.y + off.top };
        scale = u.x - o.x;
      }
    } catch (_) {
      origin = null;
    }
    if (!origin || !(scale > 0) || !Number.isFinite(scale)) {
      if (!overlayCleared) {
        clearOverlay();
        overlayCleared = true;
        lastOverlaySig = "";
      }
      return;
    }

    const cssW = window.innerWidth;
    const cssH = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    const wantW = Math.max(1, Math.round(cssW * dpr));
    const wantH = Math.max(1, Math.round(cssH * dpr));
    if (overlay.width !== wantW || overlay.height !== wantH) {
      overlay.width = wantW;
      overlay.height = wantH;
      lastOverlaySig = "";
    }

    const cache = collectSams(game);
    const intel = collectIntel(game, cache);
    const tickNow = cache.tick;
    updateTrayAlert(collectIncomingNukes(game, cache));
    if (action && tickNow >= action.untilTick) action = null;
    if (interceptMarker && tickNow >= interceptMarker.untilTick) {
      interceptMarker = null;
    }

    let cursor = null;
    if (pointer.inside && !pointer.overTray) {
      cursor = worldUnderPointer(camera, pointer.x, pointer.y);
    }
    trackHover(game, cache, intel, cursor);
    syncActions(game, cache, intel);
    syncEconomyRows(cache);
    const ghost = getGhostStructure();
    const betray = shiftDown || betrayPinned;

    // Redraw only when something visible changed: game tick (SAMs, ships,
    // reloads, markers), camera, viewport, toggles, ghost, cursor, Shift.
    const flags =
      (ringsOn ? 1 : 0) |
      (heatmapOn ? 2 : 0) |
      (tradeHeatOn ? 4 : 0) |
      (weakMarkersOn ? 8 : 0) |
      (betray ? 16 : 0) |
      (interceptMarker ? 32 : 0) |
      (landingOn ? 64 : 0) |
      (profitsOn ? 128 : 0) |
      (pointer.overTray ? 256 : 0);
    const sig = [
      cache.stamp,
      Math.round(origin.x * 10),
      Math.round(origin.y * 10),
      Math.round(scale * 10000),
      cssW,
      cssH,
      dpr,
      flags,
      ghost || "-",
      cursor ? Math.round(cursor.x * 10) + ":" + Math.round(cursor.y * 10) : "-",
    ].join("|");
    if (sig === lastOverlaySig) return;
    lastOverlaySig = sig;
    overlayCleared = false;

    overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    overlayCtx.clearRect(0, 0, cssW, cssH);

    if (tradeHeatOn) {
      drawTradeHeat(overlayCtx, game, origin, scale, cssW, cssH);
    }
    if (landingOn) {
      drawLandingZones(overlayCtx, game, cache, intel, origin, scale, cssW, cssH);
    }
    if (heatmapOn) {
      drawHeatmap(
        overlayCtx,
        cache,
        betray,
        intel.width,
        intel.height,
        origin,
        scale,
        cssW,
        cssH,
      );
    }
    if (ghost === "SAM Launcher" && cursor) {
      drawSamGhost(overlayCtx, game, cache, cursor, origin, scale, cssW, cssH);
    }
    if (ringsOn) {
      drawEnemyRings(overlayCtx, cache, cursor, betray, origin, scale, cssW, cssH);
    }
    if (weakMarkersOn) {
      drawWeakMarkers(overlayCtx, intel, origin, scale, cssW, cssH);
    }
    drawUpgradeTimers(overlayCtx, cache, origin, scale, cssW, cssH);
    if (tradeHeatOn) {
      drawTradeShips(overlayCtx, game, cache, intel, origin, scale, cssW, cssH);
    }
    if (profitsOn) {
      drawEconomy(overlayCtx, cache, origin, scale, dpr, cssW, cssH);
    }

    // Hovered enemy transport: ring + "[Alt+X] intercept" label.
    const hoverTransport = nearestEnemyTransport(
      game,
      cache,
      intel,
      cursor ? cursor.x : NaN,
      cursor ? cursor.y : NaN,
      BOAT_HOVER_RADIUS,
    );
    if (hoverTransport) {
      drawActionTarget(overlayCtx, hoverTransport, "Alt+X intercept", origin, scale);
    }

    // On the toolbar, show which boat and silo its action buttons will act on.
    if (pointer.overTray && cache.me) {
      const boat = rememberedBoat(game, cache, intel);
      if (boat) drawActionTarget(overlayCtx, boat, "Intercept boat", origin, scale);
      const silo = rememberedSilo(cache, intel);
      if (silo) drawActionTarget(overlayCtx, silo, "Upgrade silo", origin, scale);
    }

    // While aiming an Atom / Hydrogen bomb, mark where to aim at a transport
    // near the cursor so the nuke lands where the boat will be.
    if (cursor && cache.me && NUKE_GHOSTS.has(ghost)) {
      const leadTransport = nearestEnemyTransport(
        game,
        cache,
        intel,
        cursor.x,
        cursor.y,
        LEAD_SEARCH_RADIUS,
      );
      if (leadTransport) {
        const lead = computeNukeLead(game, cache, intel, leadTransport, ghost);
        if (lead) {
          drawLeadMarker(
            overlayCtx,
            game,
            cache,
            leadTransport,
            lead,
            ghost,
            origin,
            scale,
          );
        }
      }
    }

    drawInterceptMarker(overlayCtx, tickNow, origin, scale);
  }

  function overlayFrame() {
    requestAnimationFrame(overlayFrame);
    drawOverlay();
  }
  requestAnimationFrame(overlayFrame);

  // ---------------------------------------------------------------------------
  // Pointer tracking + badge update loop
  // ---------------------------------------------------------------------------
  const pointer = { x: 0, y: 0, inside: false, overTray: false };
  // Last cursor position over the map itself (not over our toolbar), which is
  // what the action hotkeys apply to.
  const mapPointer = { x: 0, y: 0, has: false };
  let rafId = 0;
  let lastError = null;

  function update() {
    try {
      const game = getGame();
      if (!game || !pointer.inside) {
        setHostVisible(false);
        return;
      }
      const camera = getCamera();
      const world = camera
        ? worldUnderPointer(camera, pointer.x, pointer.y)
        : null;
      if (!world) {
        setHostVisible(false);
        return;
      }

      const cache = collectSams(game);
      const actionNow = action !== null && cache.tick < action.untilTick ? action : null;
      // Over the toolbar there is no tile to judge, only action feedback.
      const ghost = pointer.overTray ? null : getGhostStructure();
      const hovering = !pointer.overTray && !TOOLTIP_ONLY_WHILE_AIMING;
      if (!ghost && !hovering) {
        if (!actionNow) {
          // Nothing to aim: no cursor tooltip, and nothing to re-render until
          // the next action/ghost/pointer move.
          setHostVisible(false);
          return;
        }
        mountHost();
        setHostVisible(true);
        renderBadge({ verdict: actionNow });
        place(pointer.x, pointer.y);
        return;
      }

      const view = buildView(game, cache, ghost, world);
      view.action = actionNow;
      mountHost();
      setHostVisible(true);
      renderBadge(view);
      place(pointer.x, pointer.y);
    } catch (err) {
      setHostVisible(false);
      if (err !== lastError) {
        lastError = err;
        console.warn("[OpenFront Assistant] update failed:", err);
      }
    }
  }

  // What the badge says about a tile, by what the player is about to do there.
  function buildView(game, cache, ghost, world) {
    const intel = collectIntel(game, cache);
    const cov = coverageAt(cache, world.x, world.y, shiftDown || betrayPinned);
    const tileX = Math.floor(world.x);
    const tileY = Math.floor(world.y);
    const coach = ghost
      ? evaluatePlacement(game, cache, intel, ghost, tileX, tileY)
      : null;
    const view = { cov: cov, betray: cov.betray };

    if (NUKE_TYPES.has(ghost)) {
      view.verdict = nukeVerdict(ghost, cov);
      view.missiles = nukeMissileLine(ghost, cov);
      view.detail = coach;
      // The verdict covers enemy launchers and yours never fire at your own
      // nuke, but an ally's would if you broke the alliance.
      if (cov.allied === 0) view.cov = null;
    } else if (coach) {
      view.verdict = coach;
      view.detail = coach.detail ? { text: coach.detail } : null;
    } else {
      view.verdict = coverVerdict(cov);
      view.missiles = coverMissileLine(cov);
    }

    // Who to fight only matters when attacking, not when placing a building.
    if (!coach || NUKE_TYPES.has(ghost) || ghost === "Transport") {
      view.attack = evaluateAttack(game, cache, intel, tileX, tileY);
      const target = weakMarkersOn && !cov.spectating ? intel.targets[0] : null;
      if (target) {
        view.weak = {
          text:
            "Weakest: " +
            truncate(target.name, 20) +
            " · " +
            fmtAmount(target.troops) +
            " troops",
        };
      }
    }
    return view;
  }

  function requestUpdate() {
    if (rafId) return;
    rafId = requestAnimationFrame(function () {
      rafId = 0;
      update();
    });
  }

  window.addEventListener(
    "pointermove",
    function (e) {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.inside = true;
      // Events from inside the toolbar's shadow DOM are retargeted to trayHost
      // here on window, so a move over the toolbar keeps the last map position.
      pointer.overTray = e.target === trayHost;
      if (!pointer.overTray) {
        siloArm = null; // leaving the toolbar cancels a pending confirmation
        mapPointer.x = e.clientX;
        mapPointer.y = e.clientY;
        mapPointer.has = true;
      }
      const shift = !!e.shiftKey;
      if (shift !== shiftDown) {
        shiftDown = shift;
      }
      requestUpdate();
    },
    { passive: true, capture: true },
  );

  function pointerLeft() {
    if (!pointer.inside) return;
    pointer.inside = false;
    requestUpdate();
  }

  document.documentElement.addEventListener("pointerleave", pointerLeft, {
    passive: true,
  });
  window.addEventListener("blur", pointerLeft);
  document.addEventListener("fullscreenchange", function () {
    mountHost();
    requestUpdate();
  });

  // Keep counts fresh while the cursor sits still: SAMs finish building,
  // upgrades progress, missiles reload, alliances and nukes change.
  setInterval(function () {
    if (pointer.inside) requestUpdate();
  }, REFRESH_MS);

  // ---------------------------------------------------------------------------
  // Hotkeys (Alt/Options + letter): H heatmap, R rings, T trade heat, W weak
  // markers, X intercept transport, U upgrade hovered silo.
  // Shift (held) = betray preview: allied SAMs count as hostile.
  // ---------------------------------------------------------------------------
  function isEditableTarget(target) {
    if (!target || typeof target !== "object") return false;
    const tag = target.tagName ? String(target.tagName).toUpperCase() : "";
    return (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      target.isContentEditable === true
    );
  }

  function isShiftEvent(e) {
    return (
      e.key === "Shift" || e.code === "ShiftLeft" || e.code === "ShiftRight"
    );
  }

  function isOurHotkey(code) {
    return (
      code === HEATMAP_KEY ||
      code === RINGS_KEY ||
      code === TRADE_KEY ||
      code === WEAK_KEY ||
      code === LANDING_KEY ||
      code === PROFITS_KEY ||
      code === INTERCEPT_KEY ||
      code === SILO_KEY
    );
  }

  // Keys whose keydown we consumed, so their keyup (which the game also
  // listens for: H is prevent-stacking, R is quick chat / reset graphics, ...)
  // can be swallowed too. Without this, releasing Alt before the letter would
  // let the game treat the keyup as a plain key press.
  const swallowedKeyUps = new Set();

  window.addEventListener(
    "keydown",
    function (e) {
      if (isShiftEvent(e)) {
        if (!shiftDown) {
          shiftDown = true;
          requestUpdate();
        }
        return;
      }
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (!isOurHotkey(e.code)) return;
      if (isEditableTarget(e.target)) return;
      if (typeof e.preventDefault === "function") e.preventDefault();
      if (typeof e.stopImmediatePropagation === "function") {
        e.stopImmediatePropagation();
      } else if (typeof e.stopPropagation === "function") {
        e.stopPropagation();
      }
      swallowedKeyUps.add(e.code);
      if (e.repeat) return;

      switch (e.code) {
        case HEATMAP_KEY:
          toggleHeatmap();
          break;
        case RINGS_KEY:
          toggleRings();
          break;
        case TRADE_KEY:
          toggleTradeHeat();
          break;
        case WEAK_KEY:
          toggleWeak();
          break;
        case LANDING_KEY:
          toggleLanding();
          break;
        case PROFITS_KEY:
          toggleProfits();
          break;
        case INTERCEPT_KEY:
          doInterceptTransport();
          requestUpdate();
          break;
        case SILO_KEY:
          doMegaSilo();
          requestUpdate();
          break;
      }
    },
    { capture: true },
  );

  window.addEventListener(
    "keyup",
    function (e) {
      if (isShiftEvent(e)) {
        if (shiftDown) {
          shiftDown = false;
          requestUpdate();
        }
        return;
      }
      if (!swallowedKeyUps.has(e.code)) return;
      swallowedKeyUps.delete(e.code);
      if (typeof e.preventDefault === "function") e.preventDefault();
      if (typeof e.stopImmediatePropagation === "function") {
        e.stopImmediatePropagation();
      } else if (typeof e.stopPropagation === "function") {
        e.stopPropagation();
      }
    },
    { capture: true },
  );
})();
