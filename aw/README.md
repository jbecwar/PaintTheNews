# Advanced Wars-ish

A turn-based, grid-based wargame in the style of **Advance Wars**, with no dependencies. It ships in **two flavors that share the same rules**:

- **Browser edition** — a graphical HTML5 canvas game on a **hex map**. Click to move, click enemies to attack. *(recommended)*
- **Console edition** — the original plain-Node.js text game.

![style](https://img.shields.io/badge/style-Advance%20Wars-red)

## Run — Browser edition

Open the game in any modern browser — no build step, no server needed:

```bash
xdg-open browser/index.html        # Linux
open browser/index.html             # macOS
start browser/index.html            # Windows
```

…or double-click `browser/index.html`. Type a number in the **seed** box for a reproducible map, then hit **New Game**.

### Controls

| Action | How |
|--------|-----|
| Select a unit | Click it (your units are blue) |
| Move | Click a highlighted hex in the pulsing range |
| Attack | Click a red-ringed enemy in range |
| Capture | Select a capturer on a city/enemy HQ, press **Capture** |
| Wait | Press **Wait** to end a unit's activation |
| End turn | Press **End Turn** (or the `E` key) |
| Deselect | Right-click, or press `Esc` |
| Build | Click a **Build at HQ** button |

Moves are animated: during Red's turn each unit acts one at a time — it slides along its real path, a gold ring marks the unit currently acting, and attacks land when the attacker arrives. Press any key (or click the overlay) to fast-forward the rest of Red's turn.

Combat has impact feedback: struck units flash white and jitter, hits throw spark bursts, impact rings and a jagged attack slash, and kills explode with a screen shake. Every unit's HP bar is always visible, with a white "ghost" trail that shows HP lost in the last moment and drains away — so health changes are impossible to miss.

Units are drawn as hand-made 16-bit style pixel-art sprites (defined as character grids in `browser/game.js` and pre-rendered to offscreen canvases): a helmeted infantry, a broad-shouldered mech, a low recon jeep, a treaded tank and a long-barrel artillery piece — each tinted with its side's blue/red palette, with the same sprite shown on the selected-unit card.

The sidebar shows funds/income, the selected unit's card, build buttons, and a battle log. Hovering a tile shows a tooltip; hovering an enemy while a unit is selected previews the damage you'd deal.

### Hex map & movement range

The browser edition plays on a **hex map** (pointy-top hexagons; odd rows are offset by half a hex). Distance and adjacency are true hex metrics, so movement, attack range, and the AI all use hex neighbours. When you select a unit, **every hex it can reach pulses cyan**, so the movement range is impossible to miss.

## Run — Console edition

```bash
node aw.js          # random map each time
node aw.js 42       # reproducible map from a seed
```

## Goal

You are **Blue** (bottom of the map). Win by:

- Capturing the enemy **HQ** with an Infantry or Mech, or
- Destroying the entire Red army when they can't afford to rebuild.

## How it plays

- **Map** with plains, forests, mountains, sea, roads, cities, and two HQs. The browser edition uses a hex grid; the console edition a square grid. Maps are generated from a seed (left half mirrored to the right).
- **Economy**: each city you own generates $1000 income at the start of your turn. Spend it building units at your HQ.
- **Units**:

  | Unit    | Cost | Move | Notes |
  |---------|------|------|-------|
  | Infantry | $1000 | 3 | Captures cities/HQ. Cheap screen. |
  | Mech      | $3000 | 2 | Armored infantry. Captures. |
  | Recon     | $2500 | 8 | Fast scout, fragile. |
  | Tank      | $7000 | 6 | Heavy armor backbone. |
  | Artillery | $6000 | 5 | Range 2, **cannot move + fire**. |

- **Terrain matters**: forests cut incoming damage 20%, mountains 30% (and are impassable for vehicles). Movement costs differ by movement type (foot / tire / tread).
- **Combat**: attacker vs defender damage matrix, defenders counterattack melee attackers at half damage. Units heal +2 HP per turn on friendly property.
- **The Red AI** builds units, hunts for kills (prefers finishing blows), captures your cities, and marches on your HQ.

## Commands

| Command | Effect |
|---------|--------|
| `map` | Show the battlefield (· marks tiles your selected unit can reach) |
| `units` | List your units with HP and status |
| `sel <id>` or `sel <x>,<y>` | Select a unit |
| `go <x> <y>` | Move the selected unit |
| `atk <x> <y>` | Attack an enemy in range |
| `cap` | Capture the tile you're standing on |
| `wait` | Mark the selected unit done for this turn |
| `build <type>` | Build infantry / mech / recon / tank / artillery |
| `look <x> <y>` | Inspect a tile |
| `end` | End your turn |
| `help` / `quit` | Help / quit |

## Tests

```bash
node test.js               # console edition logic
node test-browser.js       # browser edition logic (headless)
node test-browser-dom.js   # browser edition UI wiring (DOM shim smoke test)
```

## Ideas for further development

- Fog of war (vision stats already exist on units)
- CO powers, day-to-day weather, air units + transports
- Multiple maps / campaigns