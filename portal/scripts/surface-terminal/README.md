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
| `--mode` | `hybrid` (default), `cells`, `pixels` | see below |

Any IR can be rendered onto any canvas size; `meta.scale` reports CSS px per
cell relative to the capture (`> 1` shrinks, `< 1` enlarges).

## Pipeline

```
source ──capture (Playwright)──▶ Surface IR ──rasterize (pure)──▶ Frame ──encode──▶ ansi | ansi256 | text | html
                                   (.ir.json)                      cols x rows         diff (live mode)
```

- **capture** (`lib/capture.mjs`) lays the page out at the canvas width and,
  with **cellify** (default), forces text into a monospace font whose advance is
  exactly one cell and whose line height is exactly one cell. Text then lands on
  the grid without drift while boxes, borders and spacing keep the surface's own
  layout (`--no-cellify` keeps proportional fonts). It walks the DOM (incl. open
  shadow roots) into boxes (fill, per-side borders, Tailwind rings, radius),
  text runs (color, weight, `text-transform`), form-control values, clip rects
  (`overflow`), and media. Hybrid mode also screenshots the page with text made
  transparent and box-averages it (majority color for flat UI, mean for images).
- **rasterize** (`lib/raster.mjs`) is deterministic. Layers: background at
  half-cell resolution (screenshot or DOM fills) → text runs (row collision
  nudging, a forward/backward pass per row, clip + `…` truncation) → borders as
  merged box-drawing glyphs (junctions, rounded/heavy/double/dashed; edges step
  off rows that hold text) → media placeholders. Cells without a glyph become
  `▀` (fg = top half, bg = bottom half) where the halves differ; half-row chip
  overhangs are absorbed so badges stay exactly one row.
- **encode** (`lib/encode.mjs`): truecolor ANSI, xterm-256, plain text (good
  for diffs and chat context), a self-contained HTML preview, and a row-level
  diff for live mode.

| Mode | Background | Text / borders | Needs screenshot |
|---|---|---|---|
| hybrid | screenshot (text hidden) | DOM | yes |
| cells | DOM fills only | DOM | no, fully deterministic |
| pixels | screenshot as seen | none (half-block thumbnail) | yes |

## Surface IR (`jai.surface-term.ir.v0`)

```jsonc
{
  "schema": "jai.surface-term.ir.v0",
  "source": "http://…", "title": "…", "status": 200, "capturedAt": "…",
  "viewport": { "width": 992, "height": 1984 },   // layout CSS px
  "cell": { "w": 8, "h": 16 },                    // CSS px per captured cell
  "cellify": true,
  "page": { "width": 992, "height": 8939, "bg": [2, 6, 23] },
  "clips": [[x, y, w, h]],
  "boxes": [{ "r": [x, y, w, h], "c": -1, "bg": [r, g, b, a], "b": [top, right, bottom, left], "rad": 4, "k": "media?" }],
  "texts": [{ "r": [x, y, w, h], "t": "READ-ONLY", "fg": [r, g, b, a], "b": 1, "u": 1, "c": -1 }],
  "raster": { "kind": "chrome|full", "w": 124, "h": 1118, "sw": 8, "sh": 8, "data": "<base64 rgb>" }
}
```

Each border side is `[widthPx, rgba, style]` or `null`. `c` indexes `clips`
(`-1` = unclipped). Coordinates are document CSS px.

## Validation

```bash
node --test portal/scripts/surface-terminal/surface-term.test.mjs
```

Covers canvas parsing, glyph merging, display width, a golden frame, any-size
rendering, fit modes, run layout, clipping, chip fringe snapping, raster modes,
and encoders. Capture was exercised manually against the local portal
(`/operator/design-system`, `/grid`, `/council-prototype`, `/live-dashboard`,
`/control-plane`, `/login`) and the repo's static `index.html`: 0.4–1.1s per
capture, 124x124 frame from IR in well under 100ms.

## Known limits

- Vertical spacing is quantized to rows: margins that are not multiples of a
  row height add or drop a blank row here and there.
- Paint order is DOM order (`z-index`, stacking contexts are ignored);
  absolutely positioned overlays may paint under siblings.
- `::before`/`::after` content, list markers, and SVG text are not captured as
  text (they still show up in the hybrid/pixels screenshot layer).
- Small canvases with `--viewport` (scale > ~2) truncate most text; use reflow
  or `--mode pixels` for minimaps.
- Live mode re-captures the whole page per tick; there is no DOM-mutation
  streaming yet.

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

Deferred ideas: per-surface canvas requirements checks ("must remain legible at
64x64"), Sixel/Kitty graphics for the pixels layer, keyboard focus/hover
inspection in live mode, and `surfaces/chat-context/` export of 124x124 text
snapshots.
