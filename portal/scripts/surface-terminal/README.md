# surface-terminal (exploration prototype)

Render any dev.jai.nexus-like web surface onto a fixed **character-cell canvas**
(64x64, 124x124, 200x60, the current terminal, ...) and show it in a terminal.

> **Status: `JAI::EXPLORATION` prototype.** No motion backs this directory. It is
> read-only tooling: it loads and reads pages; it never clicks, submits, or
> writes. It grants no authority and is not a governed operator surface.
> Promoting it (e.g. into `portal/src` or an operator route) needs a motion.

## Quick start

```bash
# a live surface (local portal shown; any http(s)/file URL or .html works)
node portal/scripts/surface-terminal/surface-term.mjs http://localhost:3000/operator/design-system \
  --cookie "next-auth.session-token=<your session cookie>"

# pick the canvas
... --size 64            # 64x64
... --size 124x124       # default
... --size 200x60
... --size term          # fill the current terminal

# live: re-capture every 3s, diff-redraw only changed rows
... --size term --watch  # keys: j/k scroll, space/b page, g/G, m mode, f fit, r, q

# compare canvases side by side (HTML sheet)
... --sizes 32,64,124,200x60 --format html --out sheet.html

# capture once, render anywhere later (no browser needed to render)
... --format ir --out surface.ir.json
node portal/scripts/surface-terminal/surface-term.mjs surface.ir.json --size 64 --format text

# every actionable control, indexed: overlay tags + table (agents read the table)
... --interactive                    # [1], [2], ... on the frame, table below it
... --format hitmap --focus '#q'     # table only; focus an element first
... --watch                          # i toggles tags, Tab / Shift-Tab inspect targets

# structural diff of two captures or frames (pure Node, no browser)
node portal/scripts/surface-terminal/surface-term.mjs diff before.ir.json after.ir.json
pnpm -C portal surface:diff before.ir.json after.ir.json --format json --fail-on legibility

# braille: DOM text + <canvas>/<svg>/<img> and data-jai-scene islands as 2x4 sub-pixel dots
... --mode braille --interactive

# headless scenes (no browser): presets, JSON files, inline JSON, or stdin
pnpm -C portal surface:scene finance --size 120x40
pnpm -C portal surface:scene ci-graph.json --format evidence     # {frame_utf8, sha256}, locked
my-exporter | pnpm -C portal surface:scene - --watch             # NDJSON: one scene per line
```

`pnpm -C portal surface:term <source> [options]` is the same command.
Capture needs Playwright with Chromium (`SURFACE_TERM_CHROMIUM` overrides the
browser path). Rendering a saved `.ir.json` needs only Node.

Portal pages sit behind NextAuth: pass your own browser session cookie with
`--cookie`. The tool does not mint or bypass sessions.

## The canvas model

The canvas is `cols x rows` character cells. Cells are 1:2 (w:h), like terminal
cells, so one cell stands for `cw x 2cw` CSS px of the surface.

| Choice | Options | Meaning |
|---|---|---|
| `--size` | `N`, `COLSxROWS`, `term` | canvas in cells (8x4 .. 1000x1000) |
| layout strategy | default **reflow** / `--viewport <px>` **scale** | reflow: the surface is laid out at `cols x 8` px, so every canvas gets a native layout (64 cols: 512px mobile layout; 200 cols: 1600px desktop). Scale: one fixed layout (e.g. 1280px) projected onto any canvas. |
| `--fit` | `width` (default), `contain`, `none` | width: layout width fills the canvas, scroll vertically with `--scroll`. contain: the whole page fits (overview/minimap). none: 1 captured cell = 1 canvas cell, cropped. |
| `--mode` | `hybrid` (default), `cells`, `pixels`, `braille` | see below |
| `--rhythm` | `snap` (default), `linear` | how page px map to rows; see *Row rhythm* |

Any IR can be rendered onto any canvas size; `meta.scale` reports CSS px per
cell relative to the capture (`> 1` shrinks, `< 1` enlarges).

## Pipeline

```
source ──capture (Playwright)──▶ Surface IR ──rasterize (pure)──▶ Frame + labels + hit-map ──encode──▶ ansi | ansi256 | text | html | frame
                                   (.ir.json)                      cols x rows                  ├─ hitmap: overlay tags, target table
                                                                                                 └─ diff: two frames → report + highlight
```

- **capture** (`lib/capture.mjs`) lays the page out at the canvas width and,
  with **cellify** (default), forces text into a monospace font whose advance is
  exactly one cell and whose line height is exactly one cell. Text then lands on
  the grid without drift while boxes, borders and spacing keep the surface's own
  layout (`--no-cellify` keeps proportional fonts). It walks the DOM (incl. open
  shadow roots) into boxes (fill, per-side borders, Tailwind rings, radius),
  text runs (color, weight, `text-transform`), form-control values, clip rects
  (`overflow`), media, and interactive targets. Hybrid mode also screenshots
  the page with text and pinned layers hidden and box-averages it (majority
  color for flat UI, mean for images).
  - **Paint order.** The walk builds the CSS stacking tree (CSS 2 Appendix E:
    a context's background, negative-z children, in-flow blocks, inlines,
    z-auto/0 positioned descendants in tree order, positive z; contexts from
    position+z-index, flex/grid items with z-index, opacity, transforms,
    filters, `isolation`, `contain`, ...) plus the top layer (`:modal`,
    `:popover-open`, with `::backdrop`) and stamps every box, text and target
    with its paint order `o`.
  - **Pins.** `position: fixed` and top-layer elements are pinned to the
    viewport; `position: sticky` records its `top` offset and the bottom of its
    containing block. Pinned items carry `p` (pin index).
  - **Pseudo-elements and markers.** Before the walk, `::before`/`::after` with
    visible content are materialized as hidden-from-AT `<st-pseudo>` elements
    (strings, `attr()`, `counter()`/`counters()` with simulated counters,
    `open-quote`/`close-quote`, `url()`/gradients as media boxes), so they get
    real boxes and text. List markers are synthesized from list semantics
    (`::marker` content, string `list-style-type`, disc/circle/square, decimal,
    roman, alpha, `start`, `value`, `reversed`) and flagged `m: 1`.
  - **Targets.** `a[href]`, `button`, `input` (not hidden), `select`,
    `textarea`, `summary`, `[tabindex]`, `contenteditable`, and ARIA widget
    roles that are rendered, with role, accessible name, and state (disabled,
    focus, checked, pressed, selected, expanded), indexed `1..n` in document
    order. `--focus <selector>` focuses an element before capture.
- **rasterize** (`lib/raster.mjs`) is deterministic. Layers: background at
  half-cell resolution (screenshot or DOM fills, in paint order; pinned layers
  are painted from the DOM in hybrid mode) → **occlusion** (per cell, the
  highest opaque box whose area covers the cell centre; later translucent
  boxes tint what they cover) → text runs, split around occluders, then laid
  out per row (collision nudging between different source lines, a
  forward/backward pass, clip + `…` truncation) → borders as merged
  box-drawing glyphs, hidden under later opaque boxes except the box's own
  descendants → media placeholders. Cells without a glyph become `▀` (fg = top
  half, bg = bottom half) where the halves differ; half-row chip overhangs are
  absorbed so badges stay exactly one row. Alongside the frame it returns a
  **label report** (per source text: what was shown, where, truncation cause
  `clip | edge | neighbor`, occluded cells, final colors and WCAG contrast),
  **collisions** (runs truncated by a neighbor) and the **hit-map** (targets
  projected to cell boxes with visibility and covered fraction).
- **encode** (`lib/encode.mjs`): truecolor ANSI, xterm-256, plain text (good
  for diffs and chat context), a self-contained HTML preview, a row-level diff
  for live mode, and `--format frame` (`jai.surface-term.frame.v0`: cells,
  colors, attributes, labels, collisions, hit-map as JSON).
- **hitmap** (`lib/hitmap.mjs`): `--interactive` tags each visible target with
  `[n]` at the start of its label (amber; slate when disabled, cyan when
  focused, fuchsia when inspected); `--format hitmap` prints the table:

  ```
  [ 4] button     "Save draft"                   col 2   row 2   12x1
  [ 5] button     "Ratify"                       col 15  row 2   8x1    disabled
  [ 8] textbox    "Search"                       col 9   row 4   23x2   focus
  [17] button     "Covered action"               col 2   row 19  16x3   occluded
  16/17 targets visible
  ```
- **diff** (`lib/diff.mjs`, `surface-term diff A B`): compares two renders cell
  by cell (added / removed / replaced glyphs, box-drawing changes, color and
  attribute shifts, grouped into regions) and label by label (added, removed,
  moved, recolored). **Legibility regressions**: a label newly truncated,
  newly hidden (dropped, or covered by an overlay), newly under 3:1 contrast,
  or a new collision. Output: the B frame with changes highlighted (green
  added, struck-through red removed, amber replaced, blue lines, purple
  restyled, rose regressions) plus a compact report; `--format json` for
  machines. Exit codes: `0` pass, `1` fail under `--fail-on legibility`
  (default) / `any` / `none`, `2` usage error. Inputs are saved IR (rendered in
  `cells` mode at their capture size unless `--mode` / `--size` say otherwise)
  or saved frames.

| Mode | Background | Text / borders | Needs screenshot |
|---|---|---|---|
| hybrid | screenshot (text hidden) | DOM | yes |
| cells | DOM fills only | DOM | no, fully deterministic |
| pixels | screenshot as seen | none (half-block thumbnail) | yes |
| braille | DOM fills; media and scene islands as Braille dots | DOM | per-media pixels only (no page raster) |

### Row rhythm

Layouts rarely use multiples of the row height, so a linear px → row map adds
a blank row after every few lines (a 20px line pitch on 16px rows gives gaps
of `1 1 2 1 1 1 2 ...`). The default `snap` rhythm builds a monotone,
piecewise-linear map anchored on text-line tops: the first line lands on the
nearest row; every later line advances from the previous line's row by
`max(1, round(gap / row))` whole rows, or by 2 when a drawn horizontal rule
sits in a gap of at least 1.2 rows, so dividers keep a row of their own. Gaps
under 0.75 rows (a layout denser than the canvas) stay fractional. Boxes,
borders, the raster and targets use the same map, so everything stays aligned.
A 20px pitch then renders `1 1 1 ...`, 24px `2 2 2 ...`, and sub-pixel jitter
or whole-page offsets under half a pixel change nothing. Fixed elements use a
separate viewport map (bottom-anchored bars stay on the canvas bottom whatever
its height); sticky elements shift by `clamp(top − natural row, 0, limit)`.

## Braille world (pass 3)

`standalone/jai-terminal-subpixel-engine.html` is the uploaded browser engine,
preserved verbatim (open it in a browser; it loads Tailwind and fonts from
CDNs, the CLI never does). Its zero-DOM core is extracted into two pure
modules that the CLI, the fusion compositor and the tests share.

### Method (`braille-core.mjs`)

- **Dual buffer.** `BrailleFramebuffer(cols, rows)` holds `dotLum`, a
  `Float32Array` of `dotW x dotH = (cols*2) x (rows*4)` sub-pixels (a 1:2 cell
  makes each dot square), and a text layer `cellText` / `cellTextLum` with one
  crisp glyph per cell. A cell with text hides its dots; otherwise it shows
  `U+2800 + mask`, where dot `(dx, dy)` sets `BRAILLE_BITS[dy][dx]`
  (`0x01 0x08 / 0x02 0x10 / 0x04 0x20 / 0x40 0x80`) when its luminance > 0.12.
- **Shading** is 4x4 ordered dithering: a dot is lit at intensity `level` when
  `level > (BAYER4[(y&3)*4 + (x&3)] + 0.5) / 16`, so `level*16` of every tile
  light up, monotonically. Lines are Bresenham (solid or dashed), Sankey
  ribbons are smoothstep S-curves with Bayer fill, and **occlusion** is
  back-to-front `clearDotRect` (3D quads, pulsar horizons, node rings).
- **Text runs.** `putStr` records a run per label (source text, cells written,
  truncation by panel bounds) and which run owns each cell, so scene text gets
  the same label report as DOM text. Panel frames are `┌─┐│└┘` with an inset
  title.
- **Lifecycle** (engine timings): `THINKING` (fillP 0, full speed) → `stop()`
  → `FILLING` (280 ms, quintic ease-out, velocity → 0) → `STANDBY` (fillP 1,
  phase and orbit frozen) → `think()` → `WAKING` (200 ms smoothstep). Live
  micro-pulses — the ticking last candle `sin(3.8φ)·1.35·(1−fillP)`, radar
  pulse, FFT jitter, Sankey and graph packets — all scale with `1 − fillP`.
- **Evidence lock.** At `fillP = 1` a frame is a pure function of
  `(scene, size, phase, yaw, pitch, hover)`:
  `evidence(fb) → { frame_utf8, sha256 }`, with
  `sha256 = SHA-256("JAI-SURFACE-FRAME-v1\0" + frame_utf8)` and `frame_utf8`
  the rows joined by `\n`. One-shot renders (`--scene`, `--mode braille`) are
  locked by default; `--fill <0..1>` and `--phase` render other states.

### Scenes (`braille-plots.mjs`, `jai.surface-term.scene.v0`)

`renderScene(fb, scene, state, { rect, sim }) → { title, panels, targets, notes }`
draws into any cell rect, so the same scene fills a terminal, a canvas region,
or a DOM island. A scene is one of:

```jsonc
"finance"                                   // a preset (aliases: "SURFACE3D::LOSS", "::FORCE", "overview", ...)
{ "preset": "radar", "values": [ ... ] }    // a preset with data overrides for its panels
{ "type": "force", "nodes": [...], "edges": [...] }            // one panel
{ "title": "CI", "panels": [ { "type": "sankey", "at": [0, 0, 1, 0.5], ... }, { "type": "ohlc", ... } ] }
```

`at` is `[col, row, w, h]` in cells, or fractions of the canvas when `w, h ≤ 1`;
panels without `at` tile the tallest band the placed panels leave free. Panel
types and their data (everything optional; defaults are the engine's
deterministic datasets, xorshift seed `0x5A17E9`):

| type | data |
|---|---|
| `bento` | the 4-quadrant overview (sinc mesh, OHLC, pulsar, 6-axis radar) |
| `surface3d` | `preset: sinc\|loss\|saddle\|torus`, `grid`, `floor`, `cube` (yaw/pitch from state) |
| `pulsar` | `ridges` |
| `lorenz` | `marginals` (X-Z / Y-Z frames); trail is a pure function of phase |
| `lissajous` | `ratios: ["3:2", ...]`, `bins` (FFT) |
| `ohlc` | `candles: [[o,h,l,c,v], {o,h,l,c,v}, {open,high,low,close,vol,t}]` or `{ seed, count }`; `count` shown, `hud`, `axis`. SMA20, Bollinger 2σ and MACD are derived |
| `macd`, `depth` | same candles; `depth` takes `bids` / `asks` level sizes (nearest first) |
| `sankey` | `stages: [["name" \| {name, value\|h}], ...]`, `flows: [{source, target, value, density?}]` by name (adjacent stages) or engine tuples `[stage, src, dst, value, density]` |
| `force` | `nodes: ["id" \| {id, label, x, y, mass, fixed, hub}]`, `edges: [[a, b] \| {source, target}]` by id or index; `steps` (layout settle, default 180) |
| `violin` | `groups: [{name, med, q1, q3, lo, hi, skew} \| {name, samples: [...]}]` |
| `radar` | `axes`, `values`, `baseline` (0..1) |
| `regress` | `points: [[x, y] \| {x, y}]` (any scale) or `{ seed, n }`; OLS line + 95% CI |

Presets: `bento`, `sinc`, `loss`, `saddle`, `torus`, `pulsar`, `lorenz`,
`lissajous`, `finance` (OHLC + MACD + depth), `ohlc`, `sankey`, `force`,
`violin`, `radar` (violin + radar), `regress` (violin + regression).

**Spatial targets.** Force nodes (`node`), Sankey stages (`stage`), the latest
OHLC candle and — with `--hover col,row` — the hovered candle (`candle`,
selected) come back as hit-map entries with a cell box, an anchor and `data`
(node degree and position; stage index and value; candle OHLCV).

### Fusion (`lib/braille-fuse.mjs`, `--mode braille`)

The DOM is rasterized in `cells` mode (typography, stacking-context borders and
rules, pseudo-element content and list markers, all in paint order) onto the
text layer; media go to the dot layer:

- `<canvas>`, `<svg>`, `<img>`, video, iframes and CSS `url()` backgrounds:
  capture (`dots: true`) screenshots the page once and samples each media box
  at dot pitch (`cell.w/2 x cell.h/4` px) into a luma grid plus a tint (mean
  color of the bright half on dark pages, the dark half on light ones). Ink is
  polarity-adjusted luma stretched from the median (the media's own
  background → 0) to the 98th percentile (→ 1), then Bayer-dithered.
- `<div data-jai-scene='…'>` (JSON or a preset name): captured as an opaque
  media box (its children are not walked) and rendered by `renderScene` into
  the island's cell rect, in the island's CSS `color`.

Composite, per cell: DOM ink (text, rules, borders) always wins; a later media
box erases earlier dots under it; cells covered by a later-painted opaque DOM
box lose their dots (the same paint-order occlusion as text); otherwise a lit
cell shows scene text or its Braille glyph, colored `mix(bg, tint, 0.25 +
0.75·lum)` on the DOM background. The label report gains scene labels
(`scene: true`), and the **hit-map is unified**: DOM targets keep `[1]..[N]`,
scene targets follow as `[N+1]..` with `tag: "scene:<type>"` and occlusion from
covering boxes. `--interactive`, `--format hitmap`, Tab in `--watch` and
`describeTarget` treat both kinds alike.

### Diff on locked frames

`surface-term diff` accepts scene `.json` files (rendered locked at `120x40` or
`--size`), saved frames, and IR (`--mode braille` renders the fusion). Braille
cells (`U+2801..U+28FF`) are a separate **`dots`** change kind, never text, so
a moved ribbon or re-laid graph is `dots` changes while a removed node or stage
is a removed label. A locked recapture of `fixtures/braille.html` diffs to 0
cells.

### Integration spec

- **Any repo / CI / telemetry → terminal.** Emit a scene JSON (above) and run
  `surface-term --scene file.json` (ANSI, `--format text|html|frame|hitmap|evidence`)
  or pipe NDJSON into `--scene - --watch`; each line replaces the scene. A
  scene file under `--watch` reloads on change. Examples: a CI DAG as `force`
  (jobs as nodes, `needs:` as edges), job outcomes as `sankey`
  (`queued → runner → passed|failed`), latency samples as `violin`, a price or
  metric stream as `ohlc` candles.
- **Web surfaces.** Mark a chart region with `data-jai-scene` to get an exact,
  hashable terminal rendering of the same data next to the DOM text; other
  canvases and SVGs are sampled as pixels.
- **Evidence.** `--format evidence` prints
  `{ source, cols, rows, state, locked, frame_utf8, sha256 }`. In `--watch`,
  `space` resolves the lifecycle to STANDBY and `e` locks and hashes the
  current state (printed again on exit); because the live force layout keeps
  integrating, a live lock records that moment, while one-shot renders are the
  reproducible ones.
- **Live keys** (`--scene … --watch`): `space` stop/think · `←/→` yaw ·
  `↑/↓` pitch · `o` auto-orbit · `l` lock · `e` lock + hash · `i` targets ·
  `Tab`/`Shift-Tab` inspect · `q` quit. Keys come from `/dev/tty` when stdin
  carries scene data. `--mode braille` also joins the `m` cycle of DOM
  `--watch` (islands render locked there).

## Surface IR (`jai.surface-term.ir.v1`)

```jsonc
{
  "schema": "jai.surface-term.ir.v1",
  "source": "http://…", "title": "…", "status": 200, "capturedAt": "…",
  "viewport": { "width": 992, "height": 1984 },   // layout CSS px
  "cell": { "w": 8, "h": 16 },                    // CSS px per captured cell
  "cellify": true,
  "page": { "width": 992, "height": 8939, "bg": [2, 6, 23], "vh": 1984 },
  "clips": [[x, y, w, h]],
  "pins": [{ "k": "fixed", "r": [x, y, w, h] }, { "k": "sticky", "r": [x, y, w, h], "top": 24, "lim": 6922 }],
  "boxes": [{ "r": [x, y, w, h], "c": -1, "bg": [r, g, b, a], "b": [top, right, bottom, left], "rad": 4,
              "k": "media?", "n": [nodeId, lastDescendantId], "o": 17, "p": 0,
              // media only, --mode braille: island scene, or sampled pixels at dot pitch
              "scene": "<data-jai-scene value>", "dots": { "w": 80, "h": 48, "data": "<base64 luma>" }, "tint": [r, g, b] }],
  "texts": [{ "r": [x, y, w, h], "t": "READ-ONLY", "fg": [r, g, b, a], "b": 1, "u": 1, "c": -1,
              "n": nodeId, "o": 18, "p": 0, "m": 1 }],
  "targets": [{ "i": 1, "r": [x, y, w, h], "c": -1, "n": [id, end], "o": 12, "role": "button",
                "name": "Save draft", "tag": "button", "type": "…", "href": "…", "value": "…",
                "s": { "disabled": true, "focus": true, "checked": true, "pressed": true, "expanded": false },
                "tab": 0, "p": 0 }],
  "stats": { "stackingContexts": 9, "topLayer": 1, "pins": 2, "pseudo": 16, "pseudoSkipped": 0, "markers": 14 },
  "raster": { "kind": "chrome|full", "pinsHidden": true, "w": 124, "h": 1118, "sw": 8, "sh": 8, "data": "<base64 rgb>" },
  "dots": { "pitch": [4, 4], "media": 2 }          // --mode braille captures
}
```

Each border side is `[widthPx, rgba, style]` or `null`. `c` indexes `clips`
(`-1` = unclipped; fixed layers reset clipping). `o` is the CSS paint order,
`p` the pin index, `n` the DOM node (range) used to exempt a box's own
descendants from occluding its border, `m` marks list markers. Coordinates are
document CSS px at scroll 0. v0 captures (no `o`) still render, with the v0
behavior: text above every box, no occlusion.

## Validation

```bash
pnpm -C portal test:surface-term      # all three files below
node --test portal/scripts/surface-terminal/surface-term.test.mjs          # pure, no browser
node --test portal/scripts/surface-terminal/braille.test.mjs               # pure, no browser
node --test portal/scripts/surface-terminal/surface-term.capture.test.mjs  # fixtures; skips without Chromium
```

`surface-term.test.mjs` (33 tests, hand-built IR) covers canvas parsing, glyph
merging, display width, a golden frame, any-size rendering, fit modes, run
layout, clipping, chip fringe snapping, raster modes, encoders, and for pass 2:
occlusion by later opaque boxes, negative z-index, v0 compatibility,
translucent tints, sticky and fixed pins (incl. bottom-anchored bars and
hybrid DOM-painted pins), border occlusion vs. own descendants, snap vs.
linear rhythm, jitter stability, divider rows, label truncation causes and
collisions, diff verdicts (truncated, low contrast, covered, collision, moved),
diff highlight cells, frame JSON round-trip, the `diff` CLI exit codes, hit-map
boxes/anchors/states/occlusion, overlay tags and the target table.

`braille.test.mjs` (16 tests) covers the Braille world: `BRAILLE_BITS`
encoding of all 8 dots and the 0.12 threshold, `BAYER4` (a permutation; `k/16`
dots per tile, monotone), lines/occlusion/frames, the lifecycle timings, the
evidence hash definition, `fillP = 1` stability (locked ohlc, finance, sankey,
force, radar, regress and violin frames are identical across phases; unlocked
ones move; every preset is deterministic), custom `force` / `sankey` / `ohlc`
ingestion and their errors, scene forms and panel layout, `--mode braille`
compositing on hand-built IR (DOM text over canvas dots, island frame and
nodes, dots erased under an opaque box, no `░` placeholders), unified hit-map
indexing and overlay tags, media-ink polarity, `dots` diffs on locked frames,
and the `--scene` CLI (presets, files, stdin NDJSON, evidence, errors, scene
diff exit codes).

`surface-term.capture.test.mjs` (7 tests) captures the fixtures in
`fixtures/` — `stacking.html` (sticky header, popover, z-layers, negative
z-index, `?modal=1`, `?dialog=1` top layer), `pseudo.html` (breadcrumb
separators, badges, `attr()`, counters, nested `counters()`, list styles,
`::marker`, quotes, decorative and `url()` pseudo-elements), `rhythm.html`
(20px and 24px line pitch, divided rows, offset columns) and
`interactive.html` (links, buttons, form controls, ARIA roles, `tabindex`,
hidden and covered controls) and `braille.html` (a `<canvas>` sine plot under
an opaque badge, an `<svg>`, a `data-jai-scene` force island, a button) — and
checks the rendered frames, including a locked braille recapture diffing to 0.

Manual runs against the local portal (`/operator/design-system`, `/grid`,
`/council-prototype`, `/live-dashboard`, `/login`) and the repo's static
`index.html` at 64x64 and 124x124: 0.4–1.1s per capture, 7–62 targets per
surface, and a recapture of each diffs to 0 changed cells and 0 regressions.

## Known limits

- Occlusion is per cell centre and needs fill alpha ≥ 0.85; a box covering
  less than half a cell does not hide text. Rounded corners, `clip-path`,
  transforms and shadows are not modelled (the hybrid raster still shows them).
- Stacking follows CSS 2 Appendix E closely but not exactly: floats paint with
  in-flow blocks, inline-level stacking contexts are not split per line box,
  and `transform`ed rects are their axis-aligned bounds.
- Snap rhythm is one global page map: a rule in one column can add a row for
  the whole width, and columns offset by a fraction of a row interleave.
- Fixed and sticky pins are resolved at scroll 0; elements that change on
  scroll (JS headers, `IntersectionObserver`) are captured as they were then.
  Nested pins use the innermost one.
- Pseudo-elements: `content: element()`, `::first-letter`/`::first-line`,
  `::placeholder` styling, and pseudo-elements on void elements are skipped;
  SVG text is not captured as text.
- Overlay tags cover the first 3–4 cells of each label; the table keeps the
  full names.
- `diff` matches labels by text and occurrence order, so duplicated labels that
  swap places read as moves. Live sources must be saved first (`--format ir`).
- Small canvases with `--viewport` (scale > ~2) truncate most text; use reflow
  or `--mode pixels` for minimaps.
- Live mode re-captures the whole page per tick; there is no DOM-mutation
  streaming yet.
- Braille media are sampled once per capture from a static screenshot:
  animated canvases freeze at capture time, and a media box's sampled pixels
  include any DOM text drawn over it (that text is drawn crisply anyway).
  Media ink is relative to the media's own median, so a flat-colored image
  renders as an outline-free blank; transforms and rounded clips are not
  modelled.
- Scene islands use whole cells: an island narrower than 8x5 cells is skipped
  with a note. Scene text is one glyph per cell (wide CJK labels overflow).
- Force layouts settle for a fixed number of steps (default 180) from the
  given or circular initial positions; large graphs (> ~200 nodes) are slow
  (O(n²) repulsion per step) and crowd their labels.

## Options considered (exploration notes)

| Option | Fidelity | Text | Portability | Verdict |
|---|---|---|---|---|
| A. Screenshot → half-blocks only | high color, any surface | unreadable below ~4px/cell | needs browser each time | kept as `pixels` mode |
| B. DOM → cells only | structural | exact with cellify | IR renders anywhere | kept as `cells` mode |
| C. Screenshot backgrounds + DOM text/borders | high | exact | IR carries a small raster | **default (`hybrid`)** |
| D. Declarative surface spec rendered natively | exact | exact | needs every surface re-described | deferred: IR already serves as a spec |

**Bounded recommendation.** If this graduates, frame a motion around the IR as
the contract: (1) a canvas-profile schema under `.nexus/context/` (sizes, fit,
mode, cell aspect) so surfaces can declare the canvases they must meet; (2)
`surface-term` snapshots in `text` format as deterministic, diffable operator
surface evidence (VERIFIER-friendly, chat-context-friendly); (3) live mode over
DOM mutation events instead of full re-capture.

Pass 2 adds the pieces (2) and the "must remain legible at 64x64" checks
need: paint order, pins, a stable row rhythm, a label report with contrast,
`surface-term diff` with a legibility verdict, and an indexed hit-map an agent
can act on by number. A motion would still decide whether `diff` becomes a
VERIFIER gate and which canvases a surface must meet.

Pass 3 adds the Braille world: a 2x4 sub-pixel layer for media and declarative
scenes, a lifecycle with a `fillP = 1` evidence lock and a domain-separated
SHA-256, and headless scene ingestion, so non-DOM evidence (CI graphs,
telemetry, market data) renders through the same canvas, hit-map and diff. A
motion would decide whether scene JSON becomes a contract under
`.nexus/context/` and whether locked frame hashes count as VERIFIER evidence.

Deferred ideas: Sixel/Kitty graphics for the pixels layer, hover state
capture, scrolling to off-canvas targets from live mode, and
`surfaces/chat-context/` export of 124x124 text snapshots.
