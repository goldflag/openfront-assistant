// ==UserScript==
// @name         OpenFront Assistant
// @namespace    local.openfront.assistant
// @version      5.0.0
// @description  OpenFront tactical helper with an in-game toolbar: SAM coverage with saturation + reload countdown, enemy SAM heatmap, enemy range rings, incoming-nuke check, attack estimator, weakest nearby targets, placement coach, trade-traffic heat, landing zones, port/factory profit labels, transport intercept & nuke-lead markers, mega-silo upgrades, and a built/captured/destroyed/lost tally.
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
  const PROFITS_KEY = "KeyP"; // port & factory profitability labels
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
    tradeShip: "rgba(255, 209, 102, 0.9)",
    landSafe: "rgba(86, 211, 100, 0.32)",
    landRisky: "rgba(255, 92, 92, 0.34)",
    cyan: "rgba(90, 200, 255, 0.95)",
    cyanSoft: "rgba(90, 200, 255, 0.7)",
    cyanFill: "rgba(90, 200, 255, 0.1)",
    labelOutline: "rgba(0, 0, 0, 0.75)",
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
  const LAUNCH_ALERT_TICKS = 10; // "covering SAM just fired" stays up for ~1 s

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
      min-width: 132px;
      max-width: 300px;
      padding: 8px 11px 9px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(10, 13, 20, 0.9);
      box-shadow: 0 6px 22px rgba(0, 0, 0, 0.45);
      color: #e6edf3;
      font: 600 12px/1.3 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      white-space: nowrap;
      user-select: none;
      -webkit-user-select: none;
    }
    .top { display: flex; align-items: baseline; gap: 7px; }
    .num { font-size: 24px; font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums; }
    .num[data-state="none"] { color: #8b949e; }
    .num[data-state="friendly"] { color: #56d364; }
    .num[data-state="enemy"] { color: #ff6b6b; }
    .title { font-size: 10.5px; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; color: #9aa4b2; }
    .row { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 6px; }
    .row[hidden] { display: none; }
    .wrap { white-space: normal; }
    .chip { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; }
    .chip[hidden] { display: none; }
    .dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
    .chip.enemy { color: #ff8b8b; }
    .chip.enemy .dot { background: #ff5c5c; }
    .chip.allied { color: #e3c55f; }
    .chip.allied .dot { background: #e3b341; }
    .chip.self { color: #7ee787; }
    .chip.self .dot { background: #3fb950; }
    .status { color: #8b949e; font-weight: 600; }
    .status[data-state="ok"] { color: #7ee787; }
    .status[data-state="partial"] { color: #e3b341; }
    .reload { color: #e3b341; font-weight: 600; }
    .fired { color: #ffb86b; font-weight: 700; }
    .incoming { color: #8b949e; font-weight: 700; }
    .incoming[data-state="ok"] { color: #7ee787; }
    .incoming[data-state="partial"] { color: #e3b341; }
    .incoming[data-state="danger"] { color: #ff8b8b; }
    .attack { font-weight: 700; color: #e6edf3; }
    .attack[data-state="ok"] { color: #7ee787; }
    .attack[data-state="partial"] { color: #e3b341; }
    .attack[data-state="danger"] { color: #ff8b8b; }
    .coach { font-weight: 600; color: #a5d6ff; }
    .coach[data-state="ok"] { color: #7ee787; }
    .coach[data-state="warn"] { color: #e3b341; }
    .weak { font-weight: 600; color: #ffd166; }
    .action { font-weight: 600; color: #a5d6ff; }
    .action[data-state="ok"] { color: #7ee787; }
    .action[data-state="warn"] { color: #e3b341; }
    .legend { align-items: center; gap: 5px 10px; color: #9aa4b2; font-weight: 600; }
    .legend .grp { display: inline-flex; align-items: center; gap: 5px; }
    .legend .grp[hidden] { display: none; }
    .legend .lbl { margin-right: 2px; }
    .legend .sw { width: 9px; height: 9px; border-radius: 2px; display: inline-block; }
    .legend .s1 { background: rgba(255, 214, 102, 0.75); }
    .legend .s2 { background: rgba(255, 138, 76, 0.85); }
    .legend .s3 { background: rgba(255, 77, 79, 0.95); }
    .legend .st { background: rgba(255, 190, 70, 0.85); }
    .legend .sl { background: rgba(86, 211, 100, 0.85); }
    .legend .sr { background: rgba(255, 92, 92, 0.85); }
    .legend .sh { background: #56d364; }
    .legend .sm { background: #e3c55d; }
    .legend .sn { background: #8b949e; }
  `;
  shadow.appendChild(style);

  const card = document.createElement("div");
  card.className = "card";

  const top = document.createElement("div");
  top.className = "top";
  const numEl = document.createElement("span");
  numEl.className = "num";
  numEl.textContent = "0";
  numEl.dataset.state = "none";
  const titleEl = document.createElement("span");
  titleEl.className = "title";
  titleEl.textContent = "SAMs covering";
  top.appendChild(numEl);
  top.appendChild(titleEl);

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

  const breakdownEl = document.createElement("div");
  breakdownEl.className = "row";
  breakdownEl.hidden = true;
  breakdownEl.appendChild(enemyChip.chip);
  breakdownEl.appendChild(alliedChip.chip);
  breakdownEl.appendChild(selfChip.chip);

  function makeRow(cls) {
    const el = document.createElement("div");
    el.className = "row " + cls;
    el.hidden = true;
    return el;
  }
  const statusEl = makeRow("status");
  const reloadEl = makeRow("reload");
  const firedEl = makeRow("fired");
  const incomingEl = makeRow("incoming");
  const attackEl = makeRow("attack wrap");
  const coachEl = makeRow("coach wrap");
  const weakEl = makeRow("weak wrap");
  const actionEl = makeRow("action wrap");

  // Legend row: SAM heat swatches + trade-traffic swatch, each shown only while
  // its overlay is enabled.
  const legendEl = document.createElement("div");
  legendEl.className = "row legend";
  const legendSam = document.createElement("span");
  legendSam.className = "grp";
  const legendLbl = document.createElement("span");
  legendLbl.className = "lbl";
  legendLbl.textContent = "Heatmap";
  legendSam.appendChild(legendLbl);
  for (let i = 1; i <= 3; i++) {
    const sw = document.createElement("span");
    sw.className = "sw s" + i;
    const label = document.createElement("span");
    label.textContent = i === 3 ? "3+" : String(i);
    legendSam.appendChild(sw);
    legendSam.appendChild(label);
  }
  const legendTrade = document.createElement("span");
  legendTrade.className = "grp";
  const tradeSw = document.createElement("span");
  tradeSw.className = "sw st";
  const tradeLbl = document.createElement("span");
  tradeLbl.textContent = "Trade traffic";
  legendTrade.appendChild(tradeSw);
  legendTrade.appendChild(tradeLbl);
  const legendLanding = document.createElement("span");
  legendLanding.className = "grp";
  const landLbl = document.createElement("span");
  landLbl.className = "lbl";
  landLbl.textContent = "Landing";
  const landSafeSw = document.createElement("span");
  landSafeSw.className = "sw sl";
  const landSafeLbl = document.createElement("span");
  landSafeLbl.textContent = "safe";
  const landRiskySw = document.createElement("span");
  landRiskySw.className = "sw sr";
  const landRiskyLbl = document.createElement("span");
  landRiskyLbl.textContent = "covered";
  legendLanding.appendChild(landLbl);
  legendLanding.appendChild(landSafeSw);
  legendLanding.appendChild(landSafeLbl);
  legendLanding.appendChild(landRiskySw);
  legendLanding.appendChild(landRiskyLbl);
  const legendProfits = document.createElement("span");
  legendProfits.className = "grp";
  const profitsLbl = document.createElement("span");
  profitsLbl.className = "lbl";
  profitsLbl.textContent = "Profits";
  const profitsHighSw = document.createElement("span");
  profitsHighSw.className = "sw sh";
  const profitsHighLbl = document.createElement("span");
  profitsHighLbl.textContent = "≥150k/m";
  const profitsMidSw = document.createElement("span");
  profitsMidSw.className = "sw sm";
  const profitsMidLbl = document.createElement("span");
  profitsMidLbl.textContent = "some";
  const profitsZeroSw = document.createElement("span");
  profitsZeroSw.className = "sw sn";
  const profitsZeroLbl = document.createElement("span");
  profitsZeroLbl.textContent = "0";
  legendProfits.appendChild(profitsLbl);
  legendProfits.appendChild(profitsHighSw);
  legendProfits.appendChild(profitsHighLbl);
  legendProfits.appendChild(profitsMidSw);
  legendProfits.appendChild(profitsMidLbl);
  legendProfits.appendChild(profitsZeroSw);
  legendProfits.appendChild(profitsZeroLbl);
  legendEl.appendChild(legendSam);
  legendEl.appendChild(legendTrade);
  legendEl.appendChild(legendLanding);
  legendEl.appendChild(legendProfits);

  card.appendChild(top);
  card.appendChild(breakdownEl);
  card.appendChild(statusEl);
  card.appendChild(reloadEl);
  card.appendChild(firedEl);
  card.appendChild(incomingEl);
  card.appendChild(attackEl);
  card.appendChild(coachEl);
  card.appendChild(weakEl);
  card.appendChild(actionEl);
  card.appendChild(legendEl);
  shadow.appendChild(card);

  function updateLegend() {
    legendSam.hidden = !heatmapOn;
    legendTrade.hidden = !tradeHeatOn;
    legendLanding.hidden = !landingOn;
    legendProfits.hidden = !profitsOn;
    legendEl.hidden = !heatmapOn && !tradeHeatOn && !landingOn && !profitsOn;
  }
  updateLegend();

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
  trayHost.style.left = "8px";
  trayHost.style.top = "38%";
  trayHost.style.transform = "translateY(-50%)";
  trayHost.style.zIndex = "150";
  trayHost.style.pointerEvents = "auto";

  const trayShadow = trayHost.attachShadow({ mode: "open" });
  const trayStyle = document.createElement("style");
  trayStyle.textContent = `
    .tray {
      box-sizing: border-box;
      width: 158px;
      padding: 6px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(10, 13, 20, 0.88);
      box-shadow: 0 6px 22px rgba(0, 0, 0, 0.4);
      color: #e6edf3;
      font: 600 11px/1.3 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      user-select: none;
      -webkit-user-select: none;
    }
    button {
      box-sizing: border-box;
      font: inherit;
      color: inherit;
      cursor: pointer;
      margin: 0;
    }
    .head {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 3px 6px;
      border: 1px solid transparent;
      border-radius: 6px;
      background: transparent;
      font-size: 10px;
      font-weight: 800;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #9aa4b2;
    }
    .head:hover { background: rgba(255, 255, 255, 0.06); }
    .head .chev { font-size: 10px; }
    .body { display: flex; flex-direction: column; gap: 3px; margin-top: 4px; }
    .body[hidden] { display: none; }
    .btn {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      width: 100%;
      padding: 4px 6px;
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.035);
      text-align: left;
    }
    .btn:hover { background: rgba(255, 255, 255, 0.1); }
    .btn[data-on="1"] {
      background: rgba(88, 166, 255, 0.22);
      border-color: rgba(88, 166, 255, 0.65);
      color: #ffffff;
    }
    .btn kbd {
      font: 600 9px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      color: #8b949e;
      white-space: nowrap;
    }
    .btn[data-on="1"] kbd { color: #c9e3ff; }
    .alert {
      padding: 4px 6px;
      border-radius: 6px;
      background: rgba(255, 138, 76, 0.18);
      border: 1px solid rgba(255, 138, 76, 0.5);
      font-weight: 700;
      text-align: center;
    }
    .alert[hidden] { display: none; }
    .alert[data-state="ok"] { background: rgba(86, 211, 100, 0.16); border-color: rgba(86, 211, 100, 0.5); color: #7ee787; }
    .alert[data-state="partial"] { color: #e3b341; }
    .alert[data-state="danger"] { color: #ff8b8b; }
    .tally { margin-top: 6px; padding-top: 5px; border-top: 1px solid rgba(255, 255, 255, 0.1); }
    .tally-title { font-size: 10px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #9aa4b2; margin-bottom: 4px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 6px; }
    .stat { display: flex; align-items: baseline; justify-content: space-between; padding: 2px 5px; border-radius: 5px; background: rgba(255, 255, 255, 0.035); }
    .stat .num { font-weight: 800; font-variant-numeric: tabular-nums; }
    .stat.built .num { color: #7ee787; }
    .stat.captured .num { color: #79c0ff; }
    .stat.destroyed .num { color: #ffa657; }
    .stat.lost .num { color: #ff8b8b; }
    .stat .lbl { color: #9aa4b2; font-size: 10px; font-weight: 600; }
    .trade { margin-top: 4px; color: #9aa4b2; font-size: 10px; }
    .trade b { color: #ffd166; font-variant-numeric: tabular-nums; }
  `;
  trayShadow.appendChild(trayStyle);

  const tray = document.createElement("div");
  tray.className = "tray";
  const trayHead = document.createElement("button");
  trayHead.className = "head";
  trayHead.type = "button";
  trayHead.title = "Collapse / expand";
  const trayTitle = document.createElement("span");
  trayTitle.textContent = "Assistant";
  const trayChevron = document.createElement("span");
  trayChevron.className = "chev";
  trayHead.appendChild(trayTitle);
  trayHead.appendChild(trayChevron);

  const trayBody = document.createElement("div");
  trayBody.className = "body";

  const trayAlert = document.createElement("div");
  trayAlert.className = "alert";
  trayAlert.hidden = true;

  let trayOpen = readFlag(STORE_TRAY_OPEN, true);

  function makeTrayButton(id, label, keyText, onClick) {
    const btn = document.createElement("button");
    btn.className = "btn";
    btn.type = "button";
    btn.dataset.act = id;
    btn.title = label + (keyText ? " (" + keyText + ")" : "");
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = label;
    btn.appendChild(name);
    if (keyText) {
      const k = document.createElement("kbd");
      k.textContent = keyText;
      btn.appendChild(k);
    }
    btn.addEventListener("click", function (e) {
      if (e && typeof e.preventDefault === "function") e.preventDefault();
      if (e && typeof e.stopPropagation === "function") e.stopPropagation();
      onClick();
      if (typeof btn.blur === "function") btn.blur();
    });
    return btn;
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
    updateLegend();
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
  const btnIntercept = makeTrayButton("intercept", "Intercept boat", "Alt+X", function () {
    doInterceptTransport();
    requestUpdate();
  });
  const btnSilo = makeTrayButton("silo", "Silo +50", "Alt+U", function () {
    doMegaSilo();
    requestUpdate();
  });

  // Tally block: buildings built / captured / destroyed / lost + trade ships.
  const trayTally = document.createElement("div");
  trayTally.className = "tally";
  const tallyTitle = document.createElement("div");
  tallyTitle.className = "tally-title";
  tallyTitle.textContent = "Tally";
  const tallyGrid = document.createElement("div");
  tallyGrid.className = "grid";
  function makeStat(cls, label) {
    const stat = document.createElement("div");
    stat.className = "stat " + cls;
    const lbl = document.createElement("span");
    lbl.className = "lbl";
    lbl.textContent = label;
    const num = document.createElement("span");
    num.className = "num";
    num.textContent = "0";
    stat.appendChild(lbl);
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
  const tradeText1 = document.createElement("span");
  tradeText1.textContent = "Trade ships: ";
  const tradeCapNum = document.createElement("b");
  tradeCapNum.textContent = "0";
  const tradeText2 = document.createElement("span");
  tradeText2.textContent = " captured · ";
  const tradeLostNum = document.createElement("b");
  tradeLostNum.textContent = "0";
  const tradeText3 = document.createElement("span");
  tradeText3.textContent = " lost";
  tallyTrade.appendChild(tradeText1);
  tallyTrade.appendChild(tradeCapNum);
  tallyTrade.appendChild(tradeText2);
  tallyTrade.appendChild(tradeLostNum);
  tallyTrade.appendChild(tradeText3);
  trayTally.appendChild(tallyTitle);
  trayTally.appendChild(tallyGrid);
  trayTally.appendChild(tallyTrade);

  const trayButtons = [
    btnRings,
    btnHeat,
    btnTrade,
    btnWeak,
    btnLanding,
    btnProfits,
    btnBetray,
    btnIntercept,
    btnSilo,
  ];
  trayBody.appendChild(trayAlert);
  for (let i = 0; i < trayButtons.length; i++) trayBody.appendChild(trayButtons[i]);
  trayBody.appendChild(trayTally);
  tray.appendChild(trayHead);
  tray.appendChild(trayBody);
  trayShadow.appendChild(tray);

  trayHead.addEventListener("click", function (e) {
    if (e && typeof e.preventDefault === "function") e.preventDefault();
    if (e && typeof e.stopPropagation === "function") e.stopPropagation();
    trayOpen = !trayOpen;
    writeFlag(STORE_TRAY_OPEN, trayOpen);
    syncTray();
    if (typeof trayHead.blur === "function") trayHead.blur();
  });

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
  }

  function syncTray() {
    trayBody.hidden = !trayOpen;
    trayChevron.textContent = trayOpen ? "▾" : "▸";
    btnRings.dataset.on = ringsOn ? "1" : "0";
    btnHeat.dataset.on = heatmapOn ? "1" : "0";
    btnTrade.dataset.on = tradeHeatOn ? "1" : "0";
    btnWeak.dataset.on = weakMarkersOn ? "1" : "0";
    btnLanding.dataset.on = landingOn ? "1" : "0";
    btnProfits.dataset.on = profitsOn ? "1" : "0";
    btnBetray.dataset.on = betrayPinned ? "1" : "0";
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
      if (!trayAlert.hidden) trayAlert.hidden = true;
      return;
    }
    trayAlert.dataset.state = state;
    if (trayAlert.textContent !== text) trayAlert.textContent = text;
    trayAlert.hidden = false;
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
    let recentLaunch = false;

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
      }
      if (s.lastLaunchAt != null) {
        const age = cache.tick - s.lastLaunchAt;
        if (age >= 0 && age <= LAUNCH_ALERT_TICKS) recentLaunch = true;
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
      spectating: !cache.me,
      betray: !!betray && allied < total,
      recentLaunch: recentLaunch,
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
  // Economy: port & factory profitability, measured from client-visible flows.
  //
  // Ports earn trade gold when a trade ship arrives at its destination: the
  // engine pays tradeShipGold to BOTH the source port's owner and the
  // destination port's owner (both land in PlayerView.tradeGold()). We watch
  // each trade ship from spawn (its source port tile) to arrival and split each
  // player's observed tradeGold() delta across that tick's arrivals. Captured
  // ships pay piracy gold instead and are not credited to ports.
  //
  // Factories earn train gold: a factory's station spawns trains, and every
  // stop at a City/Port station pays trainGold(relation, stopsVisited) to the
  // train owner and to the station's owner. We mirror that formula (the
  // EngineConfig constants, without any lobby gold multiplier) and attribute
  // the payout to the factory that spawned the train and to the port it
  // stopped at.
  //
  // Each structure keeps a rolling 30 s window of payouts; the overlay label
  // shows that window as gold/min.
  // ---------------------------------------------------------------------------
  const PROFIT_WINDOW_MS = 30000;
  const PROFIT_HIGH_RATE = 150000; // gold/min at which the label turns green
  const economy = {
    game: null,
    ports: new Map(), // port id -> { id, x, y, ownerID, level, income, total }
    factories: new Map(),
    ships: new Map(), // trade ship id -> { srcPortId, dstPortId, origOwnerID, ownerID, x, y, captured }
    trains: new Map(), // engine id -> { factoryId, ownerID, lastStationId, stopsVisited }
    tradeGold: new Map(), // player smallID -> last observed tradeGold()
    lastTick: -1,
  };

  function resetEconomy(game) {
    economy.game = game;
    economy.ports.clear();
    economy.factories.clear();
    economy.ships.clear();
    economy.trains.clear();
    economy.tradeGold.clear();
    economy.lastTick = -1;
  }

  function addProfitIncome(entry, gold, tickNow, windowTicks) {
    if (!entry || !(gold > 0)) return;
    const cutoff = tickNow - windowTicks;
    while (entry.income.length > 0 && entry.income[0].tick <= cutoff) {
      entry.income.shift();
    }
    entry.income.push({ tick: tickNow, gold: gold });
    entry.total += gold;
  }

  function profitRatePerMin(entry, tickNow, msPerTickVal) {
    const windowTicks = Math.max(1, Math.round(PROFIT_WINDOW_MS / msPerTickVal));
    const cutoff = tickNow - windowTicks;
    while (entry.income.length > 0 && entry.income[0].tick <= cutoff) {
      entry.income.shift();
    }
    let sum = 0;
    for (let i = 0; i < entry.income.length; i++) sum += entry.income[i].gold;
    return (sum * 60000) / PROFIT_WINDOW_MS;
  }

  function fmtProfitRate(rate) {
    if (!(rate > 0)) return "0/min";
    return "+" + fmtAmount(rate) + "/min";
  }

  function profitColor(rate) {
    if (!(rate > 0)) return "#8b949e";
    if (rate >= PROFIT_HIGH_RATE) return "#56d364";
    return "#e3c55d";
  }

  // Mirrors EngineConfig.trainGold without the lobby gold multiplier.
  function trainGoldEstimate(relation, stopsVisited) {
    const cities = Math.max(0, stopsVisited - 9);
    const base = relation === "ally" ? 35000 : relation === "self" ? 10000 : 25000;
    return Math.max(5000, base - cities * 5000);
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

  function updateEconomy(game, cache, intel) {
    if (economy.game !== game) resetEconomy(game);
    if (!cache.me) return;
    const tickNow = cache.tick;
    if (tickNow === economy.lastTick) return;
    economy.lastTick = tickNow;
    const width = intel.width;
    const windowTicks = Math.max(1, Math.round(PROFIT_WINDOW_MS / cache.msPerTick));

    // 1. Keep the port/factory registries in sync with what exists now.
    function syncEntries(map, list) {
      const seen = new Set();
      for (let i = 0; i < list.length; i++) {
        const u = list[i];
        let e = map.get(u.id);
        if (!e) {
          e = {
            id: u.id,
            x: u.x,
            y: u.y,
            ownerID: u.ownerID,
            level: 1,
            income: [],
            total: 0,
          };
          map.set(u.id, e);
        }
        e.x = u.x;
        e.y = u.y;
        e.ownerID = u.ownerID;
        e.level = u.level > 0 ? u.level : 1;
        seen.add(u.id);
      }
      for (const id of Array.from(map.keys())) {
        if (!seen.has(id)) map.delete(id);
      }
    }
    syncEntries(economy.ports, intel.ports);
    syncEntries(economy.factories, intel.factories);

    const states = game.unitStates();
    if (!states || typeof states.values !== "function") return;

    // 2. Trade ships: remember source port at spawn, capture, and destination;
    //    arrivals are attributed in step 3 from tradeGold() deltas.
    const arrivals = [];
    const activeShips = new Set();
    const handledInactiveShips = new Set();
    for (const u of states.values()) {
      if (!u || u.unitType !== "Trade Ship") continue;
      if (!u.isActive) {
        const s = economy.ships.get(u.id);
        if (!s) continue;
        handledInactiveShips.add(u.id);
        economy.ships.delete(u.id);
        if (s.captured) continue; // captured ships pay piracy gold, not port trade
        const dst = s.dstPortId != null ? economy.ports.get(s.dstPortId) : null;
        if (!dst) continue;
        const x = u.pos % width;
        const y = Math.floor(u.pos / width);
        if (Math.hypot(dst.x + 0.5 - x, dst.y + 0.5 - y) > 3) continue;
        const src = s.srcPortId != null ? economy.ports.get(s.srcPortId) : null;
        arrivals.push({ src: src, dst: dst });
        continue;
      }
      activeShips.add(u.id);
      const x = u.pos % width;
      const y = Math.floor(u.pos / width);
      let s = economy.ships.get(u.id);
      if (!s) {
        // New ship: it was built on its source port tile.
        let srcPortId = null;
        for (const p of economy.ports.values()) {
          if (p.x === x && p.y === y) {
            srcPortId = p.id;
            break;
          }
        }
        if (srcPortId === null) {
          let best = 3;
          for (const p of economy.ports.values()) {
            if (p.ownerID !== u.ownerID) continue;
            const d = Math.max(Math.abs(p.x - x), Math.abs(p.y - y));
            if (d < best) {
              best = d;
              srcPortId = p.id;
            }
          }
        }
        economy.ships.set(u.id, {
          srcPortId: srcPortId,
          dstPortId: u.targetUnitId != null ? u.targetUnitId : null,
          origOwnerID: u.ownerID,
          ownerID: u.ownerID,
          x: x,
          y: y,
          captured: false,
        });
      } else {
        if (u.targetUnitId != null && u.targetUnitId !== s.dstPortId) {
          s.dstPortId = u.targetUnitId;
        }
        if (u.ownerID !== s.ownerID) {
          s.ownerID = u.ownerID;
          s.captured = true;
        }
        s.x = x;
        s.y = y;
      }
    }
    for (const id of Array.from(economy.ships.keys())) {
      if (!activeShips.has(id) && !handledInactiveShips.has(id)) {
        economy.ships.delete(id); // vanished from the snapshot entirely
      }
    }

    // 3. tradeGold() deltas → arrival payouts.
    let players = [];
    try {
      players = typeof game.players === "function" ? game.players() || [] : [];
    } catch (_) {
      players = [];
    }
    const tradeDelta = new Map();
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      try {
        if (!p || typeof p.smallID !== "function") continue;
        const sid = p.smallID();
        const cur =
          Number(typeof p.tradeGold === "function" ? p.tradeGold() : 0) || 0;
        const prev = economy.tradeGold.has(sid) ? economy.tradeGold.get(sid) : cur;
        economy.tradeGold.set(sid, cur);
        const d = cur - prev;
        if (d > 0) tradeDelta.set(sid, d);
      } catch (_) {
        /* skip */
      }
    }
    if (arrivals.length > 0) {
      // Split each player's tradeGold delta across the arrivals that touched it.
      const involve = new Map();
      for (let i = 0; i < arrivals.length; i++) {
        const ids = new Set();
        if (arrivals[i].src) ids.add(arrivals[i].src.ownerID);
        if (arrivals[i].dst) ids.add(arrivals[i].dst.ownerID);
        for (const sid of ids) involve.set(sid, (involve.get(sid) || 0) + 1);
      }
      for (let i = 0; i < arrivals.length; i++) {
        const a = arrivals[i];
        const ids = new Set();
        if (a.src) ids.add(a.src.ownerID);
        if (a.dst) ids.add(a.dst.ownerID);
        let g = 0;
        let n = 0;
        for (const sid of ids) {
          const d = tradeDelta.get(sid) || 0;
          const c = involve.get(sid) || 1;
          if (d > 0) {
            g += d / c;
            n++;
          }
        }
        if (n > 0) g /= n;
        addProfitIncome(a.src, g, tickNow, windowTicks);
        if (a.dst && a.dst !== a.src) {
          addProfitIncome(a.dst, g, tickNow, windowTicks);
        }
      }
    }

    // 4. Trains: a stop is an engine within 3 tiles of a City/Port/Factory
    //    station. City/Port stops pay train gold to the spawning factory and
    //    to the station.
    const activeTrains = new Set();
    for (const u of states.values()) {
      if (!u || u.unitType !== "Train" || !u.isActive) continue;
      if (u.trainType !== 0) continue; // Engine only (1 = tail engine, 2 = car)
      activeTrains.add(u.id);
      const x = u.pos % width;
      const y = Math.floor(u.pos / width);

      let t = economy.trains.get(u.id);
      if (!t) {
        let factoryId = null;
        for (const f of economy.factories.values()) {
          if (f.ownerID === u.ownerID && f.x === x && f.y === y) {
            factoryId = f.id;
            break;
          }
        }
        if (factoryId === null) {
          let best = 4;
          for (const f of economy.factories.values()) {
            if (f.ownerID !== u.ownerID) continue;
            const d = Math.max(Math.abs(f.x - x), Math.abs(f.y - y));
            if (d < best) {
              best = d;
              factoryId = f.id;
            }
          }
        }
        t = {
          factoryId: factoryId,
          ownerID: u.ownerID,
          lastStationId: null,
          stopsVisited: 0,
        };
        economy.trains.set(u.id, t);
      }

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

      let trainOwner = null;
      let stationOwner = null;
      try {
        trainOwner = game.playerBySmallID(u.ownerID);
        stationOwner = game.playerBySmallID(station.ownerID);
      } catch (_) {
        trainOwner = null;
      }
      if (
        !trainOwner ||
        typeof trainOwner.isPlayer !== "function" ||
        !trainOwner.isPlayer() ||
        !stationOwner ||
        typeof stationOwner.isPlayer !== "function" ||
        !stationOwner.isPlayer()
      ) {
        continue;
      }
      const g = trainGoldEstimate(
        trainRelation(trainOwner, stationOwner),
        t.stopsVisited,
      );
      t.stopsVisited++;
      const factoryEntry =
        t.factoryId != null ? economy.factories.get(t.factoryId) : null;
      if (factoryEntry) addProfitIncome(factoryEntry, g, tickNow, windowTicks);
      if (station.type === "Port") {
        const portEntry = economy.ports.get(station.id);
        if (portEntry) addProfitIncome(portEntry, g, tickNow, windowTicks);
      }
    }
    for (const id of Array.from(economy.trains.keys())) {
      if (!activeTrains.has(id)) economy.trains.delete(id);
    }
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
      return { text: "SAM: fully overlapped — no gain", state: "warn" };
    }
    return {
      text:
        "SAM: +" +
        fmtAmount(newArea) +
        " new area" +
        (newStructures > 0
          ? " · covers " + newStructures + " structure" + (newStructures === 1 ? "" : "s")
          : ""),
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
    let text =
      cover > 0
        ? "Silo: under " + cover + " friendly SAM" + (cover === 1 ? "" : "s")
        : "Silo: NOT under SAM cover";
    if (enemyDist !== null) text += " · enemy ~" + enemyDist + " tiles";
    return { text: text, state: cover > 0 ? "ok" : "warn" };
  }

  function evaluatePortPlacement(game, cache, intel, tx, ty) {
    let ships = 0;
    for (let i = 0; i < intel.tradeShips.length; i++) {
      const s = intel.tradeShips[i];
      const dx = s.x - tx;
      const dy = s.y - ty;
      if (dx * dx + dy * dy <= 60 * 60) ships++;
    }
    let foreignPorts = 0;
    for (let i = 0; i < intel.ports.length; i++) {
      const p = intel.ports[i];
      if (p.ownerID === cache.myId) continue;
      const dx = p.x - tx;
      const dy = p.y - ty;
      if (dx * dx + dy * dy <= 100 * 100) foreignPorts++;
    }
    return {
      text:
        "Port: " +
        ships +
        " trade ships within 60 · " +
        foreignPorts +
        " foreign ports within 100",
      state: "info",
    };
  }

  function evaluateCityPlacement(game, cache, intel, ghost, tx, ty) {
    const border = nearestBorderDistance(game, cache, tx, ty, intel.width, intel.height, 80);
    const text =
      ghost +
      ": " +
      (border === null
        ? "deep inland (80+ tiles from border)"
        : "~" + border + " tiles from border");
    return { text: text, state: border === null || border >= 20 ? "ok" : "warn" };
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
          "Nuke (r" +
          r +
          "): no enemy tiles in blast" +
          (mine > 0 ? " · ~" + fmtAmount(mine) + " of yours" : ""),
        state: "warn",
      };
    }
    return {
      text:
        "Nuke (r" +
        r +
        "): ~" +
        fmtAmount(enemy) +
        " enemy · ~" +
        fmtAmount(mine) +
        " yours in blast",
      state: enemy > mine ? "ok" : "warn",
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
    return {
      text:
        "Landing: " +
        enemySams +
        " enemy SAM" +
        (enemySams === 1 ? "" : "s") +
        " · " +
        posts +
        " defense post" +
        (posts === 1 ? "" : "s"),
      state: enemySams === 0 && posts === 0 ? "ok" : "warn",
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
    const transport = nearestEnemyTransport(game, cache, intel, world.x, world.y, 8);
    if (!transport) {
      setAction("Intercept: no enemy transport under cursor", "warn", tickNow);
      return;
    }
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
    if (!world) {
      setAction("Silo: hover one of your missile silos", "warn", tickNow);
      return;
    }
    let best = null;
    let bestD2 = 10 * 10;
    for (let i = 0; i < intel.silos.length; i++) {
      const s = intel.silos[i];
      if (s.ownerID !== cache.myId || s.building) continue;
      const dx = s.x - world.x;
      const dy = s.y - world.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = s;
      }
    }
    if (!best) {
      setAction("Silo: hover one of your missile silos", "warn", tickNow);
      return;
    }
    let gold = 0;
    try {
      gold = Number(cache.me.gold());
    } catch (_) {
      gold = 0;
    }
    const affordable = Math.floor(Math.max(0, gold) / SILO_LEVEL_COST);
    const amount = Math.min(SILO_BULK_MAX, affordable);
    if (amount < 1) {
      setAction(
        "Silo: need at least " + fmtAmount(SILO_LEVEL_COST) + " gold",
        "warn",
        tickNow,
      );
      return;
    }
    const bus = getEventBus();
    const intents = discoverIntents(bus);
    if (!bus || !intents.upgrade) {
      setAction("Silo: upgrade command unavailable", "warn", tickNow);
      return;
    }
    if (!emitIntent(bus, intents.upgrade, [best.id, "Missile Silo", amount])) {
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
  // Rendering the badge
  // ---------------------------------------------------------------------------
  function renderCoverage(cov) {
    numEl.textContent = String(cov.total);
    numEl.dataset.state =
      cov.total === 0 ? "none" : cov.enemy > 0 ? "enemy" : "friendly";
    titleEl.textContent =
      (cov.total === 1 ? "SAM covering" : "SAMs covering") +
      (cov.betray ? " · betray" : "");

    const showSides = !cov.spectating && cov.total > 0;
    enemyChip.chip.hidden = !(showSides && cov.enemy > 0);
    enemyChip.text.textContent = cov.enemy + " enemy";
    alliedChip.chip.hidden = !(showSides && cov.allied > 0);
    alliedChip.text.textContent = cov.allied + " allied";
    selfChip.chip.hidden = !(showSides && cov.self > 0);
    selfChip.text.textContent = cov.self + " yours";
    breakdownEl.hidden =
      enemyChip.chip.hidden && alliedChip.chip.hidden && selfChip.chip.hidden;

    if (cov.total === 0) {
      statusEl.hidden = true;
      statusEl.textContent = "";
      statusEl.dataset.state = "none";
      reloadEl.hidden = true;
      reloadEl.textContent = "";
      firedEl.hidden = true;
      firedEl.textContent = "";
      return;
    }

    statusEl.hidden = false;
    if (cov.readyMissiles === cov.capacity) {
      statusEl.textContent =
        cov.capacity === 1
          ? "1 missile ready"
          : "all " + cov.capacity + " missiles ready";
      statusEl.dataset.state = "ok";
    } else {
      statusEl.textContent =
        cov.readyMissiles +
        " of " +
        cov.capacity +
        (cov.capacity === 1 ? " missile ready" : " missiles ready");
      statusEl.dataset.state = "partial";
    }

    if (cov.nextReloadSec != null) {
      reloadEl.hidden = false;
      reloadEl.textContent =
        (cov.readyMissiles === 0 ? "next missile ready in " : "next reload in ") +
        Math.max(0, cov.nextReloadSec).toFixed(1) +
        "s";
    } else {
      reloadEl.hidden = true;
      reloadEl.textContent = "";
    }

    if (cov.recentLaunch) {
      firedEl.hidden = false;
      firedEl.textContent = "A covering SAM just fired · nuke in the air";
    } else {
      firedEl.hidden = true;
      firedEl.textContent = "";
    }
  }

  function renderIncoming(inc) {
    if (!inc || inc.total === 0) {
      incomingEl.hidden = true;
      incomingEl.textContent = "";
      incomingEl.dataset.state = "none";
      return;
    }
    const n = inc.total;
    const noun = n === 1 ? "nuke" : "nukes";
    incomingEl.hidden = false;
    if (inc.readyCovered === n) {
      incomingEl.textContent = "Incoming: " + n + " " + noun + " · covered";
      incomingEl.dataset.state = "ok";
    } else if (inc.readyCovered === 0) {
      if (inc.covered === 0) {
        incomingEl.textContent =
          "Incoming: " + n + " " + noun + " · no SAM cover";
        incomingEl.dataset.state = "danger";
      } else {
        incomingEl.textContent =
          "Incoming: " + n + " " + noun + " · covered, reloading";
        incomingEl.dataset.state = "partial";
      }
    } else {
      incomingEl.textContent =
        "Incoming: " +
        n +
        " " +
        noun +
        " · " +
        inc.readyCovered +
        " of " +
        n +
        " covered now";
      incomingEl.dataset.state = "partial";
    }
  }

  function renderSimple(el, info) {
    if (!info) {
      el.hidden = true;
      el.textContent = "";
      el.dataset.state = "none";
      return;
    }
    el.hidden = false;
    el.textContent = info.text;
    el.dataset.state = info.state || "info";
  }

  function renderAction(tickNow) {
    if (!action) {
      actionEl.hidden = true;
      return;
    }
    if (tickNow >= action.untilTick) {
      action = null;
      actionEl.hidden = true;
      actionEl.textContent = "";
      return;
    }
    actionEl.hidden = false;
    actionEl.textContent = action.text;
    actionEl.dataset.state = action.state || "info";
  }

  // ---------------------------------------------------------------------------
  // Overlay drawing
  // ---------------------------------------------------------------------------
  let lastOverlaySig = "";
  let overlayCleared = true;

  function clearOverlay() {
    if (!overlayCtx) return;
    overlayCtx.setTransform(1, 0, 0, 1, 0, 0);
    overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
  }

  function setDash(ctx, dash) {
    if (typeof ctx.setLineDash === "function") ctx.setLineDash(dash || []);
  }

  function drawLabel(ctx, text, x, y, color) {
    ctx.font = "600 11px ui-sans-serif, system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.lineWidth = 3;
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
        const alpha = Math.min(0.5, 0.1 + v * 0.45);
        const x0 = Math.round(origin.x + cx * cell * scale);
        const x1 = Math.round(origin.x + (cx + 1) * cell * scale);
        const y0 = Math.round(origin.y + cy * cell * scale);
        const y1 = Math.round(origin.y + (cy + 1) * cell * scale);
        ctx.fillStyle = "rgba(255, 190, 70, " + alpha.toFixed(3) + ")";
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

  // Port / factory profitability labels: rolling gold/min over the last 30 s.
  function drawProfits(ctx, cache, origin, scale, cssW, cssH) {
    const tickNow = cache.tick;
    let drawn = 0;
    function drawEntry(entry, kind) {
      if (drawn >= 60) return;
      const sx = origin.x + entry.x * scale;
      const sy = origin.y + entry.y * scale;
      if (sx < -90 || sy < -40 || sx > cssW + 90 || sy > cssH + 30) return;
      const rate = profitRatePerMin(entry, tickNow, cache.msPerTick);
      drawLabel(
        ctx,
        kind + " L" + entry.level + " · " + fmtProfitRate(rate),
        sx,
        sy - 18,
        profitColor(rate),
      );
      drawn++;
    }
    for (const e of economy.ports.values()) drawEntry(e, "Port");
    for (const e of economy.factories.values()) drawEntry(e, "Factory");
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
    setDash(ctx, [3, 3]);
    ctx.stroke();
    setDash(ctx, null);
  }

  function drawTransportHover(ctx, transport, origin, scale) {
    const sx = origin.x + transport.x * scale;
    const sy = origin.y + transport.y * scale;
    ctx.beginPath();
    ctx.arc(sx, sy, 12, 0, Math.PI * 2);
    ctx.strokeStyle = COLORS.cyan;
    ctx.lineWidth = 2;
    ctx.stroke();
    drawLabel(ctx, "Alt+X intercept", sx, sy - 18, "#7ad7ff");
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
    if (pointer.inside) {
      cursor = worldUnderPointer(camera, pointer.x, pointer.y);
    }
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
      (profitsOn ? 128 : 0);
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
      drawProfits(overlayCtx, cache, origin, scale, cssW, cssH);
    }

    // Hovered enemy transport: ring + "[Alt+X] intercept" label.
    const hoverTransport = nearestEnemyTransport(
      game,
      cache,
      intel,
      cursor ? cursor.x : NaN,
      cursor ? cursor.y : NaN,
      8,
    );
    if (hoverTransport) {
      drawTransportHover(overlayCtx, hoverTransport, origin, scale);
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
  const pointer = { x: 0, y: 0, inside: false };
  // Last cursor position over the map itself (not over our toolbar), so the
  // toolbar's action buttons still target the tile you were hovering.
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
      const ghost = getGhostStructure();
      const actionPending = action !== null && cache.tick < action.untilTick;
      if (TOOLTIP_ONLY_WHILE_AIMING && !ghost && !actionPending) {
        // Nothing to aim: no cursor tooltip, and nothing to re-render until the
        // next action/ghost/pointer move.
        setHostVisible(false);
        return;
      }
      const intel = collectIntel(game, cache);
      const cov = coverageAt(cache, world.x, world.y, shiftDown || betrayPinned);
      const incoming = collectIncomingNukes(game, cache);
      const tileX = Math.floor(world.x);
      const tileY = Math.floor(world.y);
      const attack = evaluateAttack(game, cache, intel, tileX, tileY);
      let coach = ghost
        ? evaluatePlacement(game, cache, intel, ghost, tileX, tileY)
        : null;
      if (coach && NUKE_GHOSTS.has(ghost) && cache.me) {
        const lt = nearestEnemyTransport(
          game,
          cache,
          intel,
          world.x,
          world.y,
          LEAD_SEARCH_RADIUS,
        );
        const lead = lt ? computeNukeLead(game, cache, intel, lt, ghost) : null;
        if (lead) {
          const ahead = Math.hypot(lead.x - lt.x, lead.y - lt.y);
          coach = {
            text: coach.text + " · lead +" + Math.round(ahead) + "t for transport",
            state: coach.state,
          };
        }
      }
      const topTarget =
        cov.spectating || intel.targets.length === 0 ? null : intel.targets[0];
      const weak = topTarget
        ? {
            text:
              "Weak: " +
              truncate(topTarget.name, 20) +
              " · " +
              fmtAmount(topTarget.troops) +
              " trp · " +
              fmtAmount(topTarget.tiles) +
              " tiles · " +
              Math.round(topTarget.dist) +
              "t away",
          }
        : null;

      mountHost();
      setHostVisible(true);
      renderCoverage(cov);
      renderIncoming(incoming);
      renderSimple(attackEl, attack);
      renderSimple(coachEl, coach);
      renderSimple(weakEl, weak);
      renderAction(cache.tick);
      place(pointer.x, pointer.y);
    } catch (err) {
      setHostVisible(false);
      if (err !== lastError) {
        lastError = err;
        console.warn("[OpenFront Assistant] update failed:", err);
      }
    }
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
      if (e.target !== trayHost) {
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
