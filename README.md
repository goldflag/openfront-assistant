# OpenFront Assistant

A local [Tampermonkey](https://www.tampermonkey.net/) userscript for [openfront.io](https://openfront.io) that turns the game client's own data into a tactical HUD:

- SAM coverage, missile saturation and reload countdown for the point under your cursor
- incoming-nuke check, attack odds and weakest-nearby-target markers
- placement scoring while you position a building or aim a nuke
- overlays for enemy SAM coverage, range rings, trade traffic and safe landing beaches
- one-key actions: send warships to intercept a transport, bulk-upgrade a missile silo, and a lead marker for nuking moving transports

It is unofficial, runs entirely in your browser, sends no data anywhere, and only changes what *you* see (plus two hotkeys that emit the same build/move commands as clicking the UI).

**Files:** [`sam-coverage.user.js`](sam-coverage.user.js) (the mod) · [`test.mjs`](test.mjs) (dependency-free smoke tests) · [`README.md`](README.md)

---

## Install

### Chrome / Edge / Brave

1. Install **Tampermonkey** from the Chrome Web Store and pin it to the toolbar.
2. Open `chrome://extensions` → **Details** on Tampermonkey → enable **Allow User Scripts**. If you can't find the toggle, turn on **Developer mode** (top right of `chrome://extensions`) first, then reopen Details. Recent Chrome will not run userscripts without this.
   - Also enable **Allow access to file URLs** if you want to install by opening the downloaded `.user.js` file from disk.
3. Add the script — either way:
   - **One-click:** open <https://raw.githubusercontent.com/goldflag/openfront-assistant/main/sam-coverage.user.js> in Chrome with Tampermonkey installed; Tampermonkey shows its install page → click **Install**. (Tampermonkey checks this URL for updates automatically via `@updateURL`.)
   - **Manual:** Tampermonkey icon → **Create a new script…** → select all, replace with the contents of `sam-coverage.user.js` → **Cmd/Ctrl+S**.
4. Reload your openfront.io tab and join a game. The Tampermonkey icon should show a small `1`.

### Safari

Install the *Userscripts* extension from the App Store, enable it for `openfront.io`, add a new script there and paste `sam-coverage.user.js`.

### Updating

- Installed from the raw URL: Tampermonkey checks for updates on its own schedule (or Tampermonkey dashboard → script → check for updates).
- Pasted manually: open the script in Tampermonkey, replace all text with the new `sam-coverage.user.js`, **Cmd/Ctrl+S**, reload the game tab.

### First run

Join a match (ideally one where the SAM Launcher modifier is not disabled) and move the mouse over the map. The badge follows your cursor wherever the game is active; the enemy range rings are on by default.

---

## How to use it

### The cursor badge

```
  3  SAMS COVERING · betray         ← launchers whose range circle contains your cursor
  ● 2 enemy  ● 1 allied  ● 1 yours  ← who owns them (allied = ally or teammate)
  4 of 6 missiles ready             ← launchers × level = total missiles; reloading slots subtracted
  next reload in 4.2s               ← time until the next reloading slot frees up
  A covering SAM just fired · …     ← a covering SAM launched within the last second
  Incoming: 2 nukes · covered       ← hostile nukes landing on you / under your SAM net
  Attack: risky · need ~65% vs …    ← attack odds for the enemy tile under the cursor
  SAM: +15.4k new area · covers 2 … ← placement coach for the active build ghost
  Weak: Green Tribe · 8.00k trp …   ← softest nearby non-friendly player
  Sent 2 warships to intercept · …  ← feedback from Alt+X / Alt+U
  Heatmap ■1 ■2 ■3+  Landing ■safe ■covered ← legend for the overlays currently on
```

Only the relevant rows appear, so the badge is usually 2–4 lines tall. `Shift` held turns the title into `· betray` (see below).

| Row | Shown when | What it tells you |
| --- | --- | --- |
| **Top count** | always in game | How many SAM Launchers cover the point under your cursor. Red = at least one enemy, green = friendly only, grey = none. |
| **Chips** | coverage > 0, not spectating | Enemy / allied / yours split. |
| **Missiles ready** | coverage > 0 | `ready = Σ(level − reloading slots)`. This is the saturation picture: a level-3 launcher holds 3 missiles, not 1. |
| **Next reload** | any covering SAM is reloading | Countdown to the next free launch slot (`queue[0] + SAMCooldown() − ticks`). When nothing is ready it reads `next missile ready in …`. |
| **SAM just fired** | a covering SAM launched ≤ 1 s ago | A launcher only fires when a nuke is in the air, so something is being intercepted nearby. |
| **Incoming** | hostile nukes land on you/allies or under your SAM net | `covered` = at least one friendly SAM covers the landing tile with a ready missile; `covered, reloading` = covered only by reloading SAMs; `no SAM cover` = none. |
| **Attack** | hovering an enemy-owned tile | `likely win` (your troops × attack % ≥ 1.1 × effective defense), `close fight` (≥ 0.7×), `risky` (needs a higher ratio). The second part gives the % you'd need and the defense it compared against; `(posts)` means defender defense posts (5× defense within 30 tiles) were counted. It uses the attack ratio on your control panel slider. |
| **Coach** | a build ghost is active | Per-structure placement score for the hovered tile — see [Placement coach](#placement-coach). |
| **Weak** | a non-friendly player is within 160 tiles | Top target by `(troops+1000) × (1+posts) × (1+distance/100)`; same target is marked `#1` on the map. |
| **Action** | for ~3.5 s after `Alt+X` / `Alt+U` | What was sent, or why it couldn't be (no transport under cursor, no warships, not enough gold, …). |

Click-through: the badge ignores the pointer entirely, so you can still click the map underneath it.

### Hotkeys

Hold **Alt** (Option on macOS) and press the letter. Hotkeys are ignored while typing in an input, and their key-up is swallowed so the game's plain-letter actions don't fire.

| Keys | Action |
| --- | --- |
| `Alt + H` | Toggle the **enemy SAM coverage heatmap** (yellow = 1, orange = 2, red = 3+ covering enemy SAMs). Off by default. |
| `Alt + R` | Toggle **always-visible enemy range rings**. On by default. |
| `Alt + T` | Toggle **trade-traffic heat** (gold cells, recent enemy trade-ship traffic) and dashed gold rings around hostile trade ships in view. Off by default. |
| `Alt + W` | Toggle **weakest-nearby-target markers** (gold dashed rings + `#1 name · troops · distance`). On by default. |
| `Alt + L` | Toggle **safe landing zones**: enemy coastal cells are shaded green where no enemy SAM covers the cell and no enemy defense post is in range, red otherwise. Off by default. |
| `Alt + X` | While hovering an enemy **Transport** (it gets a cyan ring and `Alt+X intercept` label): send your nearest 1–2 warships to intercept it. A cyan marker shows where they are headed. |
| `Alt + U` | While hovering one of your **Missile Silos**: bulk-upgrade it by up to 50 levels (as far as your gold allows, 1M gold per level). Press again to go past 50. |
| Hold `Shift` | **Betray preview**: allied/teammate SAMs are counted as hostile in the badge, rings, heatmap and landing zones. |

All five toggles remember their state per browser (`localStorage`).

---

### Common situations

**I'm about to nuke a tile.**
Hover the target. Read the top count and the chips: if enemy launchers cover it, look at `X of Y missiles ready`. If you can throw more nukes at once than there are ready missiles, you'll saturate the net. The reload countdown tells you how long until the next slot frees up if you'd rather wait. Press `Alt+H` to see how deep into the SAM belt the target sits, and hold `Shift` if the target belongs to an ally you're about to betray (their SAMs will engage your nuke once the alliance breaks).

**I'm nuking a moving transport.**
Start placing an Atom or Hydrogen bomb (the ghost follows the cursor). Move the cursor near an enemy transport: a cyan dashed circle + crosshair appears at the **lead point** (where the transport will be when a nuke aimed there lands) with a label like `LEAD +4t`, and a dashed line connects the boat to it. Click the lead marker. With `Hydrogen Bomb` the cyan circle is its full 100-tile blast radius. If no friendly silo exists, only the blast estimate is shown.

**A nuke is heading for me.**
The `Incoming` row appears as soon as a hostile nuke targets your or allied land, or lands under your SAM net: `covered` / `covered, reloading` / `no SAM cover` and how many of the incoming are covered right now. `Alt+R` rings show which of your/allied SAMs are ready (solid) vs reloading (dashed).

**Who should I attack early?**
The `Weak:` row names the softest nearby player (few troops, few defense posts, close), and the gold `#1…#3` markers on the map show where they are. Hover a border tile of theirs: the `Attack:` row tells you whether your current attack ratio wins, or the % you need. Tile up your slider, or use a larger push.

**I'm placing a building.**

<a id="placement-coach"></a>
With a structure ghost active, hover a tile and read the coach row:

| Ghost | Coach row | Map effect |
| --- | --- | --- |
| SAM Launcher | `SAM: +15.4k new area · covers 2 structures` (area outside existing friendly SAM coverage, plus your silos/ports/cities/factories it would newly protect; `fully overlapped — no gain` if nothing new) | Newly covered area is shaded green inside a dashed green range circle |
| Defense Post | `Post: +N frontier tiles defended` (your border tiles in range 30 not already covered by your other posts) | – |
| Missile Silo | `Silo: under 2 friendly SAMs · enemy ~40 tiles` (or `NOT under SAM cover`) | – |
| Port | `Port: M trade ships within 60 · N foreign ports within 100` | – |
| City / Factory | `City: ~12 tiles from border` (amber when closer than 20) | – |
| Atom / Hydrogen Bomb | `Nuke (r30): ~640 enemy · ~120 yours in blast` (green if more enemy than your own tiles, amber if not) | Lead marker for transports (above) |
| Transport | `Landing: 1 enemy SAM · 1 defense post` (green when the landing tile is clear) | – |

**I want to land boats somewhere safe.**
Press `Alt+L`: enemy coastal cells light up green where no enemy SAM reaches and no enemy defense post sits within 30 tiles, red otherwise. Use it to pick a landing beach; with a Transport ghost active the coach gives the same verdict for the hovered tile.

**I want to pirate trade.**
Press `Alt+T`: gold cells are cells where enemy trade ships have recently passed (16-tile cells, density fades in a few seconds), and every hostile trade ship currently in view gets a dashed gold ring. Move a warship to the brightest lane.

**An enemy transport is crossing my waters.**
Hover it — a cyan ring and `Alt+X intercept` label confirm it's targeted. Press `Alt+X`: your nearest 1–2 warships are ordered to the transport's planned position ~4 seconds ahead (or its landing tile if no plan is known), and a cyan `intercept` marker marks the spot for a few seconds. The action row confirms with `Sent 2 warships to intercept · boat there in ~4.0s`.

**I want more than 50 nukes in one salvo.**
A Missile Silo holds as many missiles as its level. The UI caps one upgrade action at 50 levels (`MAX_UPGRADE_AMOUNT`), but there is no level cap. Hover your silo and press `Alt+U` once per 50 levels: level 100 after two presses = 100 missiles = 100 nukes launchable at once. Each level costs 1M gold; nukes still cost their own price when fired. The action row shows exactly how many levels were bought and what it cost.

**A SAM is upgrading.**
A label appears above it (`L1→L2 4.2s`, green = yours, yellow = allied, red = enemy), and its range circle grows in real time so coverage counts stay accurate during the upgrade.

---

### What the overlays mean

| Overlay | How to enable | Colours / marks |
| --- | --- | --- |
| Enemy range rings | `Alt+R` (default on) | Solid red ring = ready launcher. Dashed dim red = all its missiles are reloading. Bright, thick red = this SAM is covering your cursor. While `Shift` is held, allied rings join in. Drawn under the game's HUD. |
| SAM heatmap | `Alt+H` | Cells at least ~12 px; yellow = 1, orange = 2, red = 3+ covering enemy SAMs. |
| Trade traffic | `Alt+T` | Gold cells = recent enemy trade-ship traffic; dashed gold circles = hostile trade ships in view. |
| Weak targets | `Alt+W` (default on) | Dashed gold rings with `#rank name · troops · distance` labels for up to 3 players. |
| Safe landing zones | `Alt+L` | Green enemy coast cells = undefended (no enemy SAM, no enemy defense post within 30 tiles); red = defended. |
| SAM placement gain | automatic while placing a SAM Launcher | Green shaded cells = area the new SAM would add beyond existing friendly coverage; dashed green circle = its range. |
| Upgrade timers | automatic | `L1→L2 4.2s` above upgrading SAMs. |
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

---

## Tweaking

The constants are at the top of `sam-coverage.user.js`. Edit in Tampermonkey, **Cmd/Ctrl+S**, reload the game tab.

| Constant | Default | Meaning |
| --- | --- | --- |
| `OFFSET_X` / `OFFSET_Y` | 18 / 20 | badge offset from the cursor (px) |
| `EDGE_MARGIN` | 8 | keep-out distance from viewport edges (px) |
| `REFRESH_MS` | 100 | how often the badge re-checks while the cursor is still |
| `HEATMAP_KEY`, `RINGS_KEY`, `TRADE_KEY`, `WEAK_KEY`, `LANDING_KEY`, `INTERCEPT_KEY`, `SILO_KEY` | H, R, T, W, L, X, U | physical key codes toggled with Alt |
| `WEAK_RADIUS` / `WEAK_COUNT` | 160 / 3 | weak-target search radius in tiles, number of targets |
| `INTERCEPT_LEAD_TICKS` / `INTERCEPT_MAX_WARSHIPS` | 40 / 2 | intercept aim-ahead time, max warships sent |
| `LEAD_SEARCH_RADIUS` | 90 | transport must be this close (tiles) to the cursor for a nuke-lead marker |
| `SILO_LEVEL_COST` / `SILO_BULK_MAX` | 1000000 / 50 | silo gold per level, max levels per `Alt+U` press |
| `TRADE_HEAT_CELL` / `TRADE_HEAT_DECAY` | 16 / 0.985 | trade heat cell size (tiles) and per-tick decay |
| `LAUNCH_ALERT_TICKS` | 10 | how long the "SAM just fired" alert stays up |

Toggles are stored in `localStorage` under `samCoverage.heatmap`, `samCoverage.rings`, `samCoverage.tradeHeat`, `samCoverage.weakMarkers`, `samCoverage.landingZones` (`"1"` / `"0"`). Clear them to reset to defaults.

---

## Troubleshooting

- **Nothing appears.** Reload the tab after installing/updating; check the Tampermonkey icon shows `1` on openfront.io; confirm **Allow User Scripts** is on in `chrome://extensions` → Tampermonkey → Details.
- **The badge always shows 0 for SAMs.** The lobby has SAM Launchers disabled as a modifier, or no SAM is in range — try `Alt+H`/`Alt+R` to see where SAMs actually are.
- **`Alt+X` or `Alt+U` says "command unavailable".** The script discovers the game's internal intent classes from the EventBus listener list; a game update changed something. Open DevTools (F12 → Console) — the script only logs `[SAM Coverage] …` on failure.
- **An overlay is misaligned after a game update.** The script reads `document.querySelector("control-panel").game` / `.uiState` / `.eventBus` and `window.__webglView.renderer.camera`. If the game renames these, the badge hides or the overlay disappears rather than throwing.
- **Does it work in replays?** Partly: coverage, missiles, upgrade timers and the SAM overlays work, but there is no "my player", so chips, attack, weak targets, incoming nukes, trade rings, landing zones and actions are hidden or inactive.

---

## How it works / Development

- **State:** `control-panel.game` is the client GameView (`unitStates()`, `players()`, `ownerID()`, `motionPlans()`, `config()`). SAM launchers live in `unitStates()` as `unitType: "SAM Launcher"` records (position, level, owner, `samUpgrade*`, `missileTimerQueue`). Everything is cached per game tick, which also keeps the script cheap while the game runs at 10 Hz.
- **Coordinates:** the overlay is a fixed 2D canvas under the HUD; the world→screen mapping comes from `window.__webglView.renderer.camera.worldToScreen` (only the origin and scale are needed).
- **Intents:** `Alt+X` and `Alt+U` find the `MoveWarshipIntentEvent` / `SendUpgradeStructureIntentEvent` constructors by probing the keys of the EventBus's listener `Map`, then `eventBus.emit(new Ctor(...))` — the same events the game's own UI emits.
- **Tests:** `node test.mjs` (Node 22+, no dependencies). It loads the userscript into a VM with a fake DOM, 2D canvas, camera, game, players, motion plans and EventBus, and exercises coverage, saturation, countdowns, incoming nukes, upgrade timers, attack estimates, weak targets, every coach mode, overlays, hotkeys, intercept and mega-silo actions, Shift-betray and fullscreen handling.

### Files

- `sam-coverage.user.js` — the userscript (header `@updateURL`/`@downloadURL` point at this repo's `main` branch)
- `test.mjs` — smoke tests
- `README.md` — this file

### License

MIT — see [LICENSE](LICENSE).

### Disclaimer

Unofficial and not endorsed by OpenFront. Client-side information overlays are in the same grey area as other OpenFront userscripts and helper tools — use at your own discretion.

---

## Credits

Built as a local mod for [OpenFrontIO](https://github.com/openfrontio/OpenFrontIO) (AGPL-3.0). Hook techniques (DOM HUD properties, `__webglView`, EventBus constructor discovery) follow the community userscript ecosystem (e.g. OpenFront Helper, Openfront Tactical Suitcase). Not affiliated with or endorsed by OpenFront.io.
