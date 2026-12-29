# OpenFront Assistant

A local [Tampermonkey](https://www.tampermonkey.net/) userscript for [openfront.io](https://openfront.io) that turns the game client's own data into a tactical HUD:

- **in-game toolbar** (left side of the game, clickable — no hotkeys required) with every toggle, the two action buttons, an incoming-nuke alert and a **tally** of buildings built / captured / destroyed / lost and trade ships captured / lost
- SAM coverage, missile saturation and reload countdown for the point under your cursor — the cursor badge only appears while you are aiming a nuke or placing a building, so normal play stays clean
- incoming-nuke check, attack odds and weakest-nearby-target markers
- placement scoring while you position a building or aim a nuke
- optional overlays (all off by default) for enemy SAM coverage, range rings, trade traffic, safe landing beaches, and **port / factory profitability labels**
- one-key actions: send warships to intercept a transport, bulk-upgrade a missile silo, and a lead marker for nuking moving transports

It is unofficial, runs entirely in your browser, sends no data anywhere, and only changes what *you* see (plus two actions that emit the same build/move commands as clicking the UI).

**Files:** [`openfront-assistant.user.js`](openfront-assistant.user.js) (the mod) · [`test.mjs`](test.mjs) (dependency-free smoke tests) · [`README.md`](README.md)

---

## Install

### Chrome / Edge / Brave

1. Install **Tampermonkey** from the Chrome Web Store and pin it to the toolbar.
2. Open `chrome://extensions` → **Details** on Tampermonkey → enable **Allow User Scripts**. If you can't find the toggle, turn on **Developer mode** (top right of `chrome://extensions`) first, then reopen Details. Recent Chrome will not run userscripts without this.
   - Also enable **Allow access to file URLs** if you want to install by opening the downloaded `.user.js` file from disk.
3. Add the script — either way:
   - **One-click:** open <https://raw.githubusercontent.com/goldflag/openfront-assistant/main/openfront-assistant.user.js> in Chrome with Tampermonkey installed; Tampermonkey shows its install page → click **Install**. (Tampermonkey checks this URL for updates automatically via `@updateURL`.)
   - **Manual:** Tampermonkey icon → **Create a new script…** → select all, replace with the contents of `openfront-assistant.user.js` → **Cmd/Ctrl+S**.
4. Reload your openfront.io tab and join a game. The Tampermonkey icon should show a small `1`.

### Safari

Install the *Userscripts* extension from the App Store, enable it for `openfront.io`, add a new script there and paste `openfront-assistant.user.js`.

### Updating

- Installed from the raw URL: Tampermonkey checks for updates on its own schedule (or Tampermonkey dashboard → script → check for updates).
- Pasted manually: open the script in Tampermonkey, replace all text with the new `openfront-assistant.user.js`, **Cmd/Ctrl+S**, reload the game tab.

### First run

Join a match and look at the left edge of the screen: a small **Assistant** toolbar appears (shown only while a game is running). Everything starts **off** — no rings, no heatmap, no markers, and no cursor tooltip. Turn overlays on from the toolbar (or with the hotkeys below) and select a nuke (or any building) to bring up the cursor badge.

---

## How to use it

### The in-game toolbar

A compact panel sits on the left side of the screen while a match is running. Click its header to collapse or expand it, or drag the header to move it; the position is remembered. Until you drag it, it keeps clear of the game's leaderboard. Every button shows its hotkey on the right, so you never need to remember one.

| Group | Button | What clicking it does |
| --- | --- | --- |
| Enemy SAMs | **SAM rings** (`Alt+R`) | Enemy SAM range rings, always visible (solid = ready, dashed = reloading, bold = covering your cursor) |
| | **SAM heat** (`Alt+H`) | Enemy SAM coverage heatmap |
| | **Betray preview** (`Shift`) | Pins the betray preview on (same as holding Shift) |
| Attack | **Weak targets** (`Alt+W`) | Gold markers on the weakest nearby players |
| | **Landings** (`Alt+L`) | Safe landing zones on enemy coasts |
| Economy | **Trade heat** (`Alt+T`) | Trade-traffic heat + rings on hostile trade ships |
| | **Ports & factories** (`Alt+P`) | Gold/min labels above every port and factory in view (`Port L3 · +1.2M/min`), so you can see which ones actually make money |
| Actions | **Intercept boat** (`Alt+X`) | Sends your nearest 1–2 warships to intercept the last enemy transport you hovered over |
| | **Upgrade silo** (`Alt+U`) | Bulk-upgrades the last own Missile Silo you hovered over by up to 50 levels, after a second click to confirm |

- Every toggle is off by default. Active ones are highlighted blue and show the key to their map colours; states persist per browser.
- An **Incoming: N · …** alert appears under the header whenever hostile nukes are heading for you or are under your SAM net (green = covered, amber = covered but reloading / partly covered, red = no SAM cover). It shows even while the toolbar is collapsed, next to a count of the overlays that are on.
- **Intercept boat** and **Upgrade silo** remember the last boat and silo you *hovered*, so you can hover one, then move to the toolbar and click. Passing over another one on the way doesn't change the target; rest on it for a moment to switch. Each button names its target, and the target gets a cyan ring on the map while your cursor is on the toolbar. A greyed-out button says what it is missing.
- **Upgrade silo** shows what it will buy (`L3 → L15 · 12M gold`). The first click asks for confirmation, the second buys exactly that. The confirmation lapses after 4 seconds or when you leave the toolbar. The `Alt+U` hotkey still buys right away.
- Clicking the toolbar never reaches the game's input layer, so it won't place buildings or pan the map.

### The tally

The bottom of the toolbar keeps a live scorecard for you. Click its title to hide or show it:

```
TALLY
 [ Built  5 ] [ Captured 2 ]
 [ Destroyed 3 ] [ Lost  1 ]
 Trade ships: 4 captured · 2 lost
```

- **Built** — your structures (City, Port, Factory, Defense Post, SAM Launcher, Missile Silo) whose construction finished. Structures already standing when the script first sees a game (e.g. after a reload) count once as built.
- **Captured** — active structures you took from another player (they change owner to you).
- **Destroyed** — enemy structures destroyed with clear credit to you: a building razed on a tile you just took (e.g. their Defense Post) or an enemy building inside the blast of one of your nukes that just landed. Kills by other players can't be attributed from the client, so they aren't counted for you.
- **Lost** — your structures that changed owner to someone else, or disappeared (destroyed while yours).
- **Trade ships: N captured · M lost** — Trade Ships that changed owner to you (captured by your warships) / from you (taken by someone else, or vanished away from their destination port). A ship completing its trip at its destination port is an arrival, not a loss.

Hover any tally stat for a per-type breakdown (e.g. `Built: City 2, SAM Launcher 1`). The tally resets when a new game starts.

### The cursor badge

The badge follows your cursor **only while you are aiming a nuke (Atom Bomb / Hydrogen Bomb / MIRV), placing any building, or for a few seconds after an action** — during ordinary play it stays hidden. Select a nuke (or start placing a building) and the badge appears at your cursor; deselect and it disappears.

It leads with one verdict for what you are doing, then a few lines that back it up. Supporting lines are neutral unless they carry a warning.

```
  Blocked: 4 of 6 missiles ready         ← verdict: what enemy SAMs can do to a nuke here
  Send 5+ at once · next reload in 4.2s  ← how to get through, or how long to wait
  Blast: ~640 enemy tiles · ~120 yours   ← what the nuke would hit
  Attack: risky · need ~65% vs …         ← ground-attack odds for the tile under the cursor
```

**Verdict while aiming a nuke**

| Verdict | Meaning |
| --- | --- |
| `Clear: no enemy SAM here` | No enemy launcher's range covers the tile under your cursor. |
| `Blocked: 4 of 6 missiles ready` | Enemy missiles that could fire now, out of all the enemy missiles covering the tile (a level-3 launcher holds 3, not 1). Each stops one Atom or Hydrogen Bomb. |
| `SAMs can stop 4 warheads` | The same for a MIRV: SAMs shoot at its separate warheads, one missile each, so they thin it out rather than block it. |
| `Open: next SAM ready in 4.2s` | Every covering enemy missile is reloading (`queue[0] + SAMCooldown() − ticks`). |

Only enemy SAMs count, because SAMs ignore nukes from their owner, teammates and allies.

**Supporting lines**

| Line | Shown when | What it tells you |
| --- | --- | --- |
| **Missiles** | enemy SAMs cover the tile | How many nukes to send at once and when the next enemy missile reloads. `just fired` = a covering enemy SAM launched ≤ 1 s ago. |
| **SAMs here** | aiming a nuke where an allied SAM also covers, or placing a building | How many launchers cover the tile, split into enemy / allied / yours. An ally's SAM would engage your nuke if you broke the alliance. |
| **Blast** | Atom / Hydrogen Bomb | Enemy and own tiles in the blast; amber when it would hit more of yours. |
| **Attack** | hovering an enemy-owned tile, except while placing a building | `likely win` (your troops × attack % ≥ 1.1 × effective defense), `close fight` (≥ 0.7×), `risky` (needs a higher ratio). The second part gives the % you'd need and the defense it compared against; `(posts)` means defender defense posts (5× defense within 30 tiles) were counted. It uses the attack ratio on your control panel slider. |
| **Weakest** | **Weak targets** is on | The softest nearby player, by `(troops+1000) × (1+posts) × (1+distance/100)`; the same target is marked `#1` on the map. |
| **Action** | for ~3.5 s after `Alt+X` / `Alt+U` / the toolbar's action buttons | What was sent, or why it couldn't be (no transport under cursor, no warships, not enough gold, …). |

While you place a building the verdict comes from the [placement coach](#placement-coach) instead. A `Betray preview` tag shows while `Shift` is held or the preview is pinned.

Click-through: the badge ignores the pointer entirely, so you can still click the map underneath it.

### Hotkeys

Hold **Alt** (Option on macOS) and press the letter. Hotkeys are ignored while typing in an input, and their key-up is swallowed so the game's plain-letter actions don't fire.

| Keys | Action |
| --- | --- |
| `Alt + H` | Toggle the **enemy SAM coverage heatmap** (yellow = 1, orange = 2, red = 3+ covering enemy SAMs). Off by default. |
| `Alt + R` | Toggle **always-visible enemy range rings**. Off by default. |
| `Alt + T` | Toggle **trade-traffic heat** (violet cells, recent enemy trade-ship traffic) and violet rings around hostile trade ships in view. Off by default. |
| `Alt + W` | Toggle **weakest-nearby-target markers** (gold dashed rings + `#1 name · troops · distance`). Off by default. |
| `Alt + L` | Toggle **safe landing zones**: enemy coastal cells are shaded green where no enemy SAM covers the cell and no enemy defense post is in range, red otherwise. Off by default. |
| `Alt + P` | Toggle **port / factory profitability labels**: gold-per-minute over the last 30 s above each port and factory in view. Off by default. |
| `Alt + X` | While hovering an enemy **Transport** (it gets a cyan ring and `Alt+X intercept` label): send your nearest 1–2 warships to intercept it. A cyan marker shows where they are headed. |
| `Alt + U` | While hovering one of your **Missile Silos**: bulk-upgrade it by up to 50 levels (as far as your gold allows, 1M gold per level). Press again to go past 50. Unlike the toolbar button, this buys without asking. |
| Hold `Shift` | **Betray preview**: allied/teammate SAMs are counted as hostile in the badge, rings, heatmap and landing zones. (Or pin it with the toolbar's **Betray preview** button.) |

Every toggle is off on first install and remembered per browser (`localStorage`); the same toggles are on the toolbar, so hotkeys are optional.

---

### Common situations

**I'm about to nuke a tile.**
Select a nuke so you are aiming it (ghost follows the cursor) — the cursor badge appears. The verdict says whether enemy SAMs can stop it. If it says `Blocked`, the next line tells you how many nukes to throw at once to saturate the net, and how long until another enemy missile reloads. `Open` means every covering missile is reloading, so you have until the countdown ends. Turn on **SAM heat** (`Alt+H` or the toolbar) to see how deep into the SAM belt the target sits, and hold `Shift` (or pin **Betray preview**) if the target belongs to an ally you're about to betray — their SAMs will engage your nuke once the alliance breaks.

**I'm nuking a moving transport.**
Start placing an Atom or Hydrogen bomb (the ghost follows the cursor). Move the cursor near an enemy transport: a cyan dashed circle + crosshair appears at the **lead point** (where the transport will be when a nuke aimed there lands) with a label like `LEAD +4t`, and a dashed line connects the boat to it. Click the lead marker. With `Hydrogen Bomb` the cyan circle is its full 100-tile blast radius. If no friendly silo exists, only the blast estimate is shown.

**A nuke is heading for me.**
The toolbar's **Incoming: N · …** alert lights up as soon as a hostile nuke targets your or allied land (or lands under your SAM net): green = covered with a ready SAM, amber = covered but reloading / only some covered, red = no SAM cover. It shows even while the toolbar is collapsed.

**Who should I attack early?**
Turn on **Weak targets** (`Alt+W` or the toolbar): the gold `#1…#3` markers on the map show the softest nearby players (few troops, few defense posts, close), and the badge's `Weakest:` line names the first. Hover a border tile of theirs while aiming a nuke: the `Attack:` line tells you whether your current attack ratio wins, or the % you need. Tile up your slider, or use a larger push.

**I'm placing a building.**

<a id="placement-coach"></a>
With a structure ghost active, hover a tile and read the badge:

| Ghost | Verdict and detail | Map effect |
| --- | --- | --- |
| SAM Launcher | `SAM: +15.4k new area` / `Newly protects 2 structures` (area outside existing friendly SAM coverage, plus your silos/ports/cities/factories it would newly protect; `SAM: no new coverage` if nothing new) | Newly covered area is shaded green inside a dashed green range circle |
| Defense Post | `Post: +N frontier tiles defended` (your border tiles in range 30 not already covered by your other posts) | – |
| Missile Silo | `Silo: under 2 friendly SAMs` or `Silo: no SAM cover` / `Nearest enemy ~40 tiles away` | – |
| Port | `Port: 3 trade ships nearby` (within 60 tiles) / `2 foreign ports within 100 tiles` | – |
| City / Factory | `City: safely inland` or `City: close to border` (closer than 20 tiles, amber) / `~12 tiles from border` | – |
| Atom / Hydrogen Bomb | The nuke verdict above / `Blast: ~640 enemy tiles · ~120 yours` (amber if it hits more of yours) | Lead marker for transports (above) |
| Transport | `Landing: undefended` or `Landing: defended` / `1 enemy SAM · 1 defense post` | – |

**I want to see which ports and factories actually make money.**
Turn on **Ports & factories** (`Alt+P` or the toolbar). Every port and factory in view gets a label above it such as `Port L3 · +1.2M/min` or `Factory L2 · +340k/min` — the gold it brought its owner over the last 30 seconds, shown as gold per minute. Green ≥ 150k/min, yellow any income, grey 0. Use it to decide which ports to upgrade or protect, which foreign ports are worth capturing, and which factories have real train traffic; idle ones read `0/min`.

**I want to land boats somewhere safe.**
Turn on **Landings** (`Alt+L` or the toolbar): enemy coastal cells light up green where no enemy SAM reaches and no enemy defense post sits within 30 tiles, red with diagonal hatching otherwise. Use it to pick a landing beach; with a Transport ghost active the coach gives the same verdict for the hovered tile.

**I want to pirate trade.**
Turn on **Trade heat** (`Alt+T` or the toolbar): violet cells are where enemy trade ships have recently passed (16-tile cells, density fades in a few seconds), and every hostile trade ship currently in view gets a violet ring. Move a warship to the brightest lane.

**An enemy transport is crossing my waters.**
Hover it — a cyan ring and `Alt+X intercept` label confirm it's targeted. Press `Alt+X` (or click **Intercept boat** in the toolbar — the button remembers the last enemy boat you hovered): your nearest 1–2 warships are ordered to the transport's planned position ~4 seconds ahead (or its landing tile if no plan is known), and a cyan `intercept` marker marks the spot for a few seconds. The action row confirms with `Sent 2 warships to intercept · boat there in ~4.0s`.

**I want more than 50 nukes in one salvo.**
A Missile Silo holds as many missiles as its level. The UI caps one upgrade action at 50 levels (`MAX_UPGRADE_AMOUNT`), but there is no level cap. Hover your silo and press `Alt+U` (or use **Upgrade silo** in the toolbar) once per 50 levels: level 100 after two presses = 100 missiles = 100 nukes launchable at once. Each level costs 1M gold; nukes still cost their own price when fired. The action row shows exactly how many levels were bought and what it cost.

**A SAM is upgrading.**
A label appears above it (`L1→L2 4.2s`, green = yours, yellow = allied, red = enemy), and its range circle grows in real time so coverage counts stay accurate during the upgrade.

---

### What the overlays mean

| Overlay | How to enable | Colours / marks |
| --- | --- | --- |
| Enemy range rings | `Alt+R` or toolbar **SAM rings** (off by default) | Solid red ring = ready launcher. Dashed dim red = all its missiles are reloading. Bright, thick red = this SAM is covering your cursor. While `Shift` is held (or betray is pinned), allied rings join in. Drawn under the game's HUD. |
| SAM heatmap | `Alt+H` or toolbar **SAM heat** (off by default) | Cells at least ~12 px; yellow = 1, orange = 2, red = 3+ covering enemy SAMs. |
| Trade traffic | `Alt+T` or toolbar **Trade heat** (off by default) | Violet cells = recent enemy trade-ship traffic; violet rings = hostile trade ships in view. |
| Weak targets | `Alt+W` or toolbar **Weak targets** (off by default) | Dashed gold rings with `#rank name · troops · distance` labels for up to 3 players. |
| Safe landing zones | `Alt+L` or toolbar **Landings** (off by default) | Green enemy coast cells = undefended (no enemy SAM, no enemy defense post within 30 tiles); red with diagonal hatching = defended. |
| Port / factory profits | `Alt+P` or toolbar **Ports & factories** (off by default) | Label above each port/factory: `Port L2 · +120k/min`. Green = ≥ 150k/min, yellow = some income, grey = 0. Rolling 30 s window. |
| SAM placement gain | automatic while placing a SAM Launcher | Green shaded cells = area the new SAM would add beyond existing friendly coverage; dashed green circle = its range. |
| Upgrade timers | automatic | `L1→L2 4.2s` above upgrading SAMs. |
| Action targets | cursor on the toolbar | Cyan rings on the boat and silo the action buttons will act on. |
| Transport hover / intercept target | automatic / last `Alt+X` | Cyan ring + `Alt+X intercept` on the hovered transport; cyan dashed circle + crosshair `intercept` where the warships are sent. |
| Nuke lead marker | automatic while placing Atom/Hydrogen bomb near an enemy transport | Cyan dashed blast circle + crosshair at the aim point, dashed line from the boat, label `LEAD +Nt`. |

---

### What is exact vs. estimated

- **Exact (mirrors game code):** SAM ranges including upgrade growth, the coverage test, launcher levels / ready missiles / reload timing, upgrade timers, defense-post range (30) and bonus (5×), nuke blast radii and speeds, transport motion plans, silo cost and the 50-levels-per-action cap, incoming-nuke telegraph filter.
- **Estimates / advice:**
  - **Attack** — `sending = your troops × ratio`; `effective defense = defender troops × (1 + 4 × post-covered fraction around the hovered tile)`; likely win when `sending ≥ 1.1 × effective defense`, close fight from `0.7 ×` up. It does not model allies, reinforcements, or tile-by-tile combat.
  - **Incoming nukes & landing zones** check the landing tile only (not the whole flight path / SAM trajectory interception).
  - **Nuke lead** uses `manhattanDist(silo, aim) / nukeSpeed` (the same flight-time estimate the engine's own silo picker uses) and the transport's published motion plan.
  - **Warship intercept** aims at the transport's planned position 4 s ahead; warship travel time is not modelled.
  - **Weak target score** is `(troops + 1000) × (1 + defense posts) × (1 + distance/100)` among non-friendly players within 160 tiles of your name location, allies excluded.
  - **SAM placement gain** samples the level-1 range circle every 2 tiles and subtracts existing friendly coverage.
  - **Trade heat** is a decaying count of enemy trade ships per 16-tile cell (≈4.6 s half-life).
  - **Port profits:** a trade ship is followed from its spawn tile (its source port) to its destination port. When it arrives, each port owner's observed `tradeGold()` increase that tick is split across that tick's arrivals and credited to both ports (mirroring how the engine pays both). Captured ships (which pay piracy gold) are not credited. Rate = payouts in the last 30 s, scaled to gold/min.
  - **Factory profits:** a factory's trains are the ones first seen on its tile; every time an engine comes within 3 tiles of a City/Port station that it wasn't just at, the stop's `trainGold` is estimated from the engine formula (10k self / 25k team or other / 35k ally, −5k per city stop after the 9th, min 5k — before any lobby gold multiplier) and credited to the spawning factory and, for Port stops, to the port. Approximate: pass-bys, gold multipliers and trains whose source factory was already gone are not modelled exactly.
  - **Tally** is rebuilt from `unitStates()` ownership changes once per tick: built / captured / lost and trade-ship captures are exact owner transitions; **destroyed** is best-effort (enemy structure removed on a tile you now own, or inside the blast of one of your nukes that just disappeared); buildings already standing when the script first sees the game count once as built; an intercepted nuke still opens a 3-tick blast-credit window. Warships, transports and trains are not part of the building tally.

---

## Tweaking

The constants are at the top of `openfront-assistant.user.js`. Edit in Tampermonkey, **Cmd/Ctrl+S**, reload the game tab.

| Constant | Default | Meaning |
| --- | --- | --- |
| `OFFSET_X` / `OFFSET_Y` | 18 / 20 | badge offset from the cursor (px) |
| `EDGE_MARGIN` | 8 | keep-out distance from viewport edges (px) |
| `REFRESH_MS` | 100 | how often the badge re-checks while the cursor is still |
| `TOOLTIP_ONLY_WHILE_AIMING` | `true` | cursor badge only while a nuke/building ghost is active (or action feedback/alert is showing). Set `false` to always show the badge while hovering the map |
| `HEATMAP_KEY`, `RINGS_KEY`, `TRADE_KEY`, `WEAK_KEY`, `LANDING_KEY`, `PROFITS_KEY`, `INTERCEPT_KEY`, `SILO_KEY` | H, R, T, W, L, P, X, U | physical key codes toggled with Alt |
| `PROFIT_WINDOW_MS` / `PROFIT_HIGH_RATE` | 30000 / 150000 | profit-rate rolling window, gold/min at which labels turn green |
| `WEAK_RADIUS` / `WEAK_COUNT` | 160 / 3 | weak-target search radius in tiles, number of targets |
| `INTERCEPT_LEAD_TICKS` / `INTERCEPT_MAX_WARSHIPS` | 40 / 2 | intercept aim-ahead time, max warships sent |
| `LEAD_SEARCH_RADIUS` | 90 | transport must be this close (tiles) to the cursor for a nuke-lead marker |
| `SILO_LEVEL_COST` / `SILO_BULK_MAX` | 1000000 / 50 | silo gold per level, max levels per `Alt+U` press |
| `TRADE_HEAT_CELL` / `TRADE_HEAT_DECAY` | 16 / 0.985 | trade heat cell size (tiles) and per-tick decay |
| `LAUNCH_ALERT_TICKS` | 10 | how long `just fired` stays up |
| `HOVER_DWELL_MS` | 150 | how long to hover another boat/silo before the toolbar's actions switch to it |
| `SILO_CONFIRM_MS` | 4000 | how long the **Upgrade silo** confirmation waits for the second click |

`TOOLTIP_ONLY_WHILE_AIMING` lives at the top of the script too. Toggles and layout are stored in `localStorage` under `openfrontAssistant.heatmap`, `openfrontAssistant.rings`, `openfrontAssistant.tradeHeat`, `openfrontAssistant.weakMarkers`, `openfrontAssistant.landingZones`, `openfrontAssistant.profits`, `openfrontAssistant.betrayPinned`, `openfrontAssistant.trayOpen`, `openfrontAssistant.tallyOpen` (`"1"` / `"0"`) and `openfrontAssistant.trayPos` (`"x,y"`, set once you drag the toolbar). Every toggle defaults to off except `trayOpen` and `tallyOpen` (both start expanded). Clear the keys to reset to defaults.

---

## Troubleshooting

- **Nothing appears.** Reload the tab after installing/updating; check the Tampermonkey icon shows `1` on openfront.io; confirm **Allow User Scripts** is on in `chrome://extensions` → Tampermonkey → Details. In a match the **Assistant** toolbar should be on the left edge.
- **No tooltip while moving the mouse.** Expected: the cursor badge only appears while you're aiming a nuke or placing a building (or right after an action). The toolbar and overlays always work. Set `TOOLTIP_ONLY_WHILE_AIMING = false` at the top of the script if you want it everywhere again.
- **Everything looks empty after first install.** All overlays start off; switch them on from the toolbar or with the hotkeys.
- **The tally counts look off.** The tally starts tracking when the script loads (existing own buildings count once as built), resets on each new game, and only credits "destroyed" when the kill is clearly yours (tile you just took, or a building inside your nuke's blast).
- **The badge always says no enemy SAM.** The lobby has SAM Launchers disabled as a modifier, or no SAM is in range — try `Alt+H`/`Alt+R` to see where SAMs actually are.
- **`Alt+X` or `Alt+U` says "command unavailable".** The script discovers the game's internal intent classes from the EventBus listener list; a game update changed something. Open DevTools (F12 → Console) — the script only logs `[OpenFront Assistant] …` on failure.
- **An overlay is misaligned after a game update.** The script reads `document.querySelector("control-panel").game` / `.uiState` / `.eventBus` and `window.__webglView.renderer.camera`. If the game renames these, the badge hides or the overlay disappears rather than throwing.
- **Does it work in replays?** Partly: coverage, missiles, upgrade timers and the SAM overlays work, but there is no "my player", so chips, attack, weak targets, incoming nukes, trade rings, landing zones and actions are hidden or inactive.

---

## How it works / Development

- **State:** `control-panel.game` is the client GameView (`unitStates()`, `players()`, `ownerID()`, `motionPlans()`, `config()`). SAM launchers live in `unitStates()` as `unitType: "SAM Launcher"` records (position, level, owner, `samUpgrade*`, `missileTimerQueue`). Everything is cached per game tick, which also keeps the script cheap while the game runs at 10 Hz.
- **Coordinates:** the overlay is a fixed 2D canvas under the HUD; the world→screen mapping comes from `window.__webglView.renderer.camera.worldToScreen` (only the origin and scale are needed).
- **Intents:** `Alt+X` and `Alt+U` find the `MoveWarshipIntentEvent` / `SendUpgradeStructureIntentEvent` constructors by probing the keys of the EventBus's listener `Map`, then `eventBus.emit(new Ctor(...))` — the same events the game's own UI emits.
- **UI:** the toolbar and tally live in a Shadow DOM panel (`#openfront-assistant-tray`) on the left, below the game's HUD layers. Tally data comes from diffing `unitStates()` each tick (structure `ownerID` / `underConstruction` / `isActive` transitions, trade-ship `ownerID` transitions and destinations, and your own nukes' disappearance for blast credit).
- **Tests:** `node test.mjs` (Node 22+, no dependencies). It loads the userscript into a VM with a fake DOM, 2D canvas, camera, game, players, motion plans and EventBus, and exercises defaults, tooltip gating, the toolbar buttons, incoming alert, tally, port/factory profit tracking, coverage, saturation, countdowns, incoming nukes, upgrade timers, attack estimates, weak targets, every coach mode, overlays, hotkeys, intercept and mega-silo actions, Shift-betray and fullscreen handling.

### Files

- `openfront-assistant.user.js` — the userscript (header `@updateURL`/`@downloadURL` point at this repo's `main` branch)
- `test.mjs` — smoke tests
- `README.md` — this file

### License

MIT — see [LICENSE](LICENSE).

### Disclaimer

Unofficial and not endorsed by OpenFront. Client-side information overlays are in the same grey area as other OpenFront userscripts and helper tools — use at your own discretion.

---

## Credits

Built as a local mod for [OpenFrontIO](https://github.com/openfrontio/OpenFrontIO) (AGPL-3.0). Hook techniques (DOM HUD properties, `__webglView`, EventBus constructor discovery) follow the community userscript ecosystem (e.g. OpenFront Helper, Openfront Tactical Suitcase). Not affiliated with or endorsed by OpenFront.io.
