// surface-terminal / raster
// Surface IR -> fixed character-cell frame (default 124 x 124).
// Pure and deterministic: the same IR and options always yield the same frame.
//
// Coordinates
//   x: linear, CSS px / cell width.
//   y: a monotone page-px -> row map. "snap" rhythm (default) anchors every
//      text line top to a whole row and rounds each line-to-line gap on its
//      own, so fractional pixel gaps never insert or swallow blank rows;
//      "linear" is plain px / cell height. Fixed elements use a separate
//      viewport map and ignore scroll; sticky ones shift within their limit.
//
// Paint (IR v1 carries a CSS paint order `o` on every box, text and target)
//   1. background at half-cell resolution (cols x rows*2): the captured chrome
//      raster (hybrid/pixels) or DOM box fills in paint order (cells). Pinned
//      layers are hidden in chrome rasters and painted from the DOM instead.
//   2. occlusion: per cell, the highest opaque box covering the cell centre.
//      Text, borders and media under a later-painted opaque box are dropped;
//      later translucent boxes tint what they cover.
//   3. text runs, split around occluders, then placed on the grid with
//      collision and clip handling; every source text yields a label record.
//   4. borders and rules as merged box-drawing lines (never over text).
//   5. media placeholders, interactive targets projected to a hit-map.
// Cells with no glyph become "▀" (fg = top half, bg = bottom half) when the two
// halves differ, which doubles the vertical resolution of the background.

import { DEFAULT_BG, L, R, U, D, contrast, dist, hex, lineGlyph, mix, over, toCells } from "./cells.mjs";

export const DEFAULT_COLS = 124;
export const DEFAULT_ROWS = 124;
export const MODES = ["hybrid", "cells", "pixels"];
// width:   scale the captured layout width onto the canvas width; scroll vertically
// contain: scale the whole page into the canvas (overview / minimap)
// none:    one captured cell per canvas cell; crop
export const FITS = ["width", "contain", "none"];
export const RHYTHMS = ["snap", "linear"];

/**
 * Parse a canvas size: "124" (square), "64x32", or { cols, rows }.
 * @returns {{ cols: number, rows: number }}
 */
export function parseSize(size) {
  if (size && typeof size === "object") return { cols: size.cols, rows: size.rows };
  const m = /^\s*(\d+)\s*(?:[x×*]\s*(\d+))?\s*$/i.exec(String(size ?? ""));
  if (!m) throw new Error(`invalid canvas size "${size}" (use N or COLSxROWS, e.g. 64 or 124x124)`);
  const cols = Number(m[1]);
  const rows = Number(m[2] ?? m[1]);
  if (cols < 8 || rows < 4 || cols > 1000 || rows > 1000) throw new Error(`canvas size ${cols}x${rows} out of range (8x4 .. 1000x1000)`);
  return { cols, rows };
}

const CONT = Object.freeze({ cont: true }); // right half of a wide glyph
const HALF_THRESHOLD = 10; // min color distance before a cell splits into "▀"
const OPAQUE = 0.85; // fill alpha at or above which a box hides what it covers
const TINT = 0.04; // fill alpha below which a box does not tint what it covers

/** A rendered frame: parallel arrays, one entry per cell. */
export class Frame {
  constructor(cols, rows) {
    this.cols = cols;
    this.rows = rows;
    this.ch = new Array(cols * rows).fill(" ");
    this.fg = new Uint8Array(cols * rows * 3);
    this.bg = new Uint8Array(cols * rows * 3);
    this.attr = new Uint8Array(cols * rows); // 1 bold, 2 underline, 4 strike
  }

  set(i, ch, fg, bg, attr = 0) {
    this.ch[i] = ch;
    this.fg.set(fg, i * 3);
    this.bg.set(bg, i * 3);
    this.attr[i] = attr;
  }

  fgAt(i) {
    return [this.fg[i * 3], this.fg[i * 3 + 1], this.fg[i * 3 + 2]];
  }

  bgAt(i) {
    return [this.bg[i * 3], this.bg[i * 3 + 1], this.bg[i * 3 + 2]];
  }

  clone() {
    const f = new Frame(this.cols, this.rows);
    f.ch = this.ch.slice();
    f.fg.set(this.fg);
    f.bg.set(this.bg);
    f.attr.set(this.attr);
    return f;
  }
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function intersect(a, b) {
  if (!b) return a;
  const x = Math.max(a[0], b[0]);
  const y = Math.max(a[1], b[1]);
  const r = Math.min(a[0] + a[2], b[0] + b[2]);
  const bt = Math.min(a[1] + a[3], b[1] + b[3]);
  return r > x && bt > y ? [x, y, r - x, bt - y] : null;
}

/** Is `f` (a half-cell) a blend between `away` and the adjacent text cell's bg `toward`? */
function isFringe(f, away, toward) {
  const d = [toward[0] - away[0], toward[1] - away[1], toward[2] - away[2]];
  const len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  if (len2 < 9) return false;
  const v = [f[0] - away[0], f[1] - away[1], f[2] - away[2]];
  const t = (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / len2;
  if (t < 0.1 || t > 1.15) return false;
  const res = Math.hypot(v[0] - t * d[0], v[1] - t * d[1], v[2] - t * d[2]);
  return res < 14;
}

// ---------------------------------------------------------------------------
// Row rhythm

/**
 * Build a monotone page-px -> row map.
 *
 * snap: text line tops (clustered within 3px) are anchors. The first anchor
 * lands on round(y/ch); each later anchor advances from the previous line's
 * row by max(1, round(gap/ch)) whole rows, or by 2 when a visible horizontal
 * rule sits in a gap of at least 1.2 rows, so dividers keep a row of their
 * own. Gaps under 0.75 rows (layouts denser than the canvas) stay fractional.
 * Between anchors the map is linear; outside them it has slope 1/ch.
 *
 * @param {{y:number,h:number}[]} lines  text line boxes in page px
 * @param {number} ch                    CSS px per row
 * @param {{rhythm?: "snap"|"linear", edges?: {y:number,w:number}[], minEdge?: number}} [opts]
 * @returns {{ f: (y:number)=>number, inv: (r:number)=>number, anchors: [number, number][] }}
 */
export function rowMap(lines, ch, { rhythm = "snap", edges = [], minEdge = 0 } = {}) {
  if (rhythm === "linear" || !lines.length) return { f: y => y / ch, inv: r => r * ch, anchors: [] };
  const sorted = lines.filter(l => Number.isFinite(l.y)).sort((a, b) => a.y - b.y);
  const clusters = [];
  for (const l of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && l.y - last.y <= 3) last.h = Math.max(last.h, l.y + l.h - last.y);
    else clusters.push({ y: l.y, h: l.h });
  }
  const ruleYs = edges.filter(e => e.w >= minEdge).map(e => e.y).sort((a, b) => a - b);
  const ruleBetween = (a, b) => {
    let lo = 0;
    let hi = ruleYs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ruleYs[mid] <= a) lo = mid + 1;
      else hi = mid;
    }
    return lo < ruleYs.length && ruleYs[lo] < b;
  };
  const ys = [];
  const rs = [];
  let prev = null;
  let prevR = 0;
  for (const c of clusters) {
    let r;
    if (!prev) {
      r = Math.round(c.y / ch);
      if (r >= 1 && c.y > 0) {
        ys.push(0);
        rs.push(0);
      }
    } else {
      const g = (c.y - prev.y) / ch;
      if (g < 0.75) r = prevR + g;
      else {
        let step = Math.max(1, Math.round(g));
        if (step < 2 && g >= 1.2 && ruleBetween(prev.y + prev.h * 0.75, c.y + 2)) step = 2;
        r = Math.floor(prevR + 0.5) + step;
      }
    }
    ys.push(c.y);
    rs.push(r);
    prev = c;
    prevR = r;
  }
  const n = ys.length;
  const seg = (xs, v) => {
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] <= v) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  const f = y => {
    if (y <= ys[0]) return rs[0] + (y - ys[0]) / ch;
    if (y >= ys[n - 1]) return rs[n - 1] + (y - ys[n - 1]) / ch;
    const k = seg(ys, y);
    return rs[k] + ((y - ys[k]) * (rs[k + 1] - rs[k])) / (ys[k + 1] - ys[k]);
  };
  const inv = r => {
    if (r <= rs[0]) return ys[0] + (r - rs[0]) * ch;
    if (r >= rs[n - 1]) return ys[n - 1] + (r - rs[n - 1]) * ch;
    const k = seg(rs, r);
    return ys[k] + ((r - rs[k]) * (ys[k + 1] - ys[k])) / (rs[k + 1] - rs[k]);
  };
  return { f, inv, anchors: ys.map((y, i) => [y, rs[i]]) };
}

// ---------------------------------------------------------------------------
// Text layout

/**
 * Lay out the text runs that share one row.
 * Forward pass: each run starts at its geometric column or just after the
 * previous run, whichever is later (text expands when cells are wider than
 * glyphs). Backward pass: runs pushed past their right bound are pulled back
 * toward their geometric starts. Whatever still overlaps is truncated with "…".
 * Each run gets `res`: where it landed and, if cut, why (neighbor/clip/edge).
 */
function placeRow(row, glyph, cols, edge) {
  const n = row.length;
  const sep = row.map((run, i) => (i > 0 && run.xPx - row[i - 1].endPx >= 2 ? 1 : 0));
  const pos = new Array(n);
  for (let i = 0; i < n; i++) {
    pos[i] = Math.max(0, row[i].col, i > 0 ? pos[i - 1] + row[i - 1].width + sep[i] : 0);
  }
  for (let i = n - 1; i >= 0; i--) {
    const bound = Math.min(row[i].right, i + 1 < n ? pos[i + 1] - sep[i + 1] : Infinity);
    if (pos[i] + row[i].width > bound) pos[i] = Math.max(Math.max(0, row[i].col), bound - row[i].width);
  }
  for (let i = 0; i < n; i++) {
    const run = row[i];
    const start = i > 0 ? Math.max(pos[i], pos[i - 1] + row[i - 1].width + sep[i]) : pos[i];
    pos[i] = start;
    const nextBound = i + 1 < n ? Math.max(start + 1, pos[i + 1] - sep[i + 1]) : Infinity;
    const limit = Math.min(run.right, nextBound);
    const cause = nextBound < run.right ? "neighbor" : run.right >= edge ? "edge" : "clip";
    const next = cause === "neighbor" ? row[i + 1] : null;
    if (start >= limit) {
      run.res = { start, placed: 0, trunc: true, cause, next };
      row[i].width = 0;
      continue;
    }
    let at = start;
    let k = 0;
    for (; k < run.cells.length; k++) {
      const cell = run.cells[k];
      if (at + cell.w > limit) break;
      const idx = run.row * cols + at;
      glyph[idx] = { ch: cell.ch, fg: run.fg, attr: run.attr, half: run.half, o: run.o, run };
      if (cell.w === 2) glyph[idx + 1] = CONT;
      at += cell.w;
    }
    const trunc = k < run.cells.length;
    if (trunc && at > start) {
      let last = at - 1;
      if (glyph[run.row * cols + last] === CONT) {
        glyph[run.row * cols + last] = null;
        last -= 1;
      }
      glyph[run.row * cols + last] = { ...glyph[run.row * cols + last], ch: "…" };
    }
    run.res = { start, placed: k, trunc, cause: trunc ? cause : null, next: trunc ? next : null };
    row[i].width = at - start;
  }
}

function decodeRaster(raster) {
  if (!raster) return null;
  const data = raster.data instanceof Uint8Array ? raster.data : new Uint8Array(Buffer.from(raster.data, "base64"));
  return { ...raster, data };
}

/**
 * @param {object} ir    Surface IR (schema jai.surface-term.ir.v0 or v1)
 * @param {object} [opts]
 * @param {number} [opts.cols]
 * @param {number} [opts.rows]
 * @param {"hybrid"|"cells"|"pixels"} [opts.mode]
 * @param {"width"|"contain"|"none"} [opts.fit]
 * @param {"snap"|"linear"} [opts.rhythm]
 * @param {number} [opts.scroll] first page row shown (fit=width|none)
 * @returns {{ frame: Frame, meta: object, labels: object[], hitmap: object[], collisions: object[] }}
 */
export function rasterize(ir, opts = {}) {
  const cols = opts.cols ?? DEFAULT_COLS;
  const rows = opts.rows ?? DEFAULT_ROWS;
  const raster = decodeRaster(ir.raster);
  let mode = opts.mode ?? (raster ? "hybrid" : "cells");
  const notes = [];
  if (mode !== "cells" && !raster) {
    notes.push(`IR has no raster; ${mode} fell back to cells`);
    mode = "cells";
  } else if (mode === "pixels" && raster.kind !== "full") {
    notes.push("pixels mode on a chrome-only raster: text is not visible in the pixels");
  } else if (mode === "hybrid" && raster.kind === "full") {
    notes.push("hybrid mode on a full raster: text pixels may tint cell backgrounds");
  }
  const fit = opts.fit ?? "width";
  const rhythm = mode === "pixels" ? "linear" : opts.rhythm ?? "snap";
  if (!RHYTHMS.includes(rhythm)) throw new Error(`rhythm must be one of ${RHYTHMS.join(", ")}`);

  const boxes = ir.boxes ?? [];
  const texts = ir.texts ?? [];
  const pins = ir.pins ?? [];
  // IR v0 has no paint order: keep the v0 behavior (text over every box, no occlusion).
  const ordered = boxes.every(b => b.o != null) && texts.every(t => t.o != null);
  const ordOf = (x, i, base) => (ordered ? x.o : base + i);
  const pinned = p => p != null && p >= 0 && pins[p] != null;
  const pinKind = p => (pinned(p) ? pins[p].k : null);

  const cw0 = ir.cell.w;
  const ch0 = ir.cell.h;
  const pageW = ir.page.width;
  const pageH = ir.page.height;
  const layoutW = ir.viewport?.width ?? pageW;
  const vh = ir.page.vh ?? ir.viewport?.height ?? rows * ch0;
  const pageBg = ir.page.bg ?? DEFAULT_BG;

  // Row-map inputs: text line boxes and visible horizontal rules, per layer.
  // In contain fit nothing is pinned: fixed items sit at their page positions.
  const contain = fit === "contain";
  const inViewportLayer = p => !contain && pinKind(p) === "fixed";
  const pageLines = [];
  const vpLines = [];
  for (const t of texts) (inViewportLayer(t.p) ? vpLines : pageLines).push({ y: t.r[1], h: t.r[3] });
  // CSS px per canvas cell = captured cell size x scale. Any capture can be
  // drawn onto any canvas size; scale > 1 shrinks the surface, < 1 enlarges it.
  const widthScale = layoutW / (cols * cw0);
  // Rules that will be drawn as lines: dividers (top/bottom borders without a
  // full frame), framed boxes tall enough to keep their frame, thin fills.
  // Small framed controls (buttons, inputs, badges) become chips, not lines.
  const pageEdges = [];
  const vpEdges = [];
  for (const b of boxes) {
    if (b.k === "media") continue;
    const list = inViewportLayer(b.p) ? vpEdges : pageEdges;
    const [, y, w, h] = b.r;
    const sides = b.b ? b.b.filter(Boolean).length : 0;
    if (sides && (sides < 3 || h >= 2.5 * ch0 * widthScale)) {
      if (b.b[0]) list.push({ y, w });
      if (b.b[2]) list.push({ y: y + h, w });
    }
    if (b.bg && h <= 2.5 && w > 0) list.push({ y: y + h / 2, w });
  }
  let scale = fit === "none" ? 1 : contain ? Math.max(widthScale, pageH / (rows * ch0)) : widthScale;
  const maps = s => {
    const ch = ch0 * s;
    const cfg = { rhythm, minEdge: 2 * cw0 * s };
    return { M: rowMap(pageLines, ch, { ...cfg, edges: pageEdges }), V: rowMap(vpLines, ch, { ...cfg, edges: vpEdges }) };
  };
  let { M, V } = maps(scale);
  if (contain) {
    // Snapped rows can make the page taller than linear; shrink until it fits.
    for (let k = 0; k < 6 && M.f(pageH) > rows + 1e-6; k++) {
      scale *= M.f(pageH) / rows;
      ({ M, V } = maps(scale));
    }
  }
  const cw = cw0 * scale;
  const ch = ch0 * scale;
  const usedCols = Math.min(cols, Math.ceil(Math.min(pageW, fit === "none" ? pageW : layoutW) / cw - 1e-6));
  const offCol = contain ? Math.floor((cols - usedCols) / 2) : 0;
  const edgeCol = Math.min(offCol + usedCols, cols);
  const pageRows = Math.ceil(M.f(pageH) - 1e-6);
  const maxScroll = Math.max(0, pageRows - rows);
  const scroll = contain ? 0 : clamp(Math.round(opts.scroll ?? 0), 0, maxScroll);
  const X = px => px / cw + offCol;
  const clipOf = idx => (idx != null && idx >= 0 ? ir.clips?.[idx] ?? null : null);

  // y -> canvas row, per pin layer.
  const yCache = new Map();
  const yOf = p => {
    const key = pinned(p) && !contain ? p : -1;
    if (yCache.has(key)) return yCache.get(key);
    let fn;
    if (key === -1) fn = y => M.f(y) - scroll;
    else {
      const pin = pins[key];
      if (pin.k === "fixed") {
        const bottom = pin.r[1] > 0.5 && pin.r[1] + pin.r[3] >= vh - 0.5;
        const vb = V.f(vh);
        fn = bottom ? y => rows - (vb - V.f(y)) : y => V.f(y);
      } else {
        const natural = M.f(pin.r[1]) - scroll;
        let d = pin.top == null ? 0 : Math.max(0, pin.top / ch - natural);
        if (pin.lim != null) d = Math.min(d, Math.max(0, M.f(pin.lim) - M.f(pin.r[1] + pin.r[3])));
        fn = y => M.f(y) - scroll + d;
      }
    }
    yCache.set(key, fn);
    return fn;
  };
  // Canvas-space rectangle [x0, y0, x1, y1] (fractional cells) of a page rect.
  const rectOf = (r, p) => {
    const Y = yOf(p);
    return [X(r[0]), Y(r[1]), X(r[0] + r[2]), Y(r[1] + r[3])];
  };

  // ---- 1. background at half-cell resolution -----------------------------
  const H = rows * 2;
  const bg = new Uint8Array(cols * H * 3);
  for (let i = 0; i < cols * H; i++) bg.set(pageBg, i * 3);
  const bgAt = (c, h) => {
    const k = (h * cols + c) * 3;
    return [bg[k], bg[k + 1], bg[k + 2]];
  };
  const lineCells = []; // thin filled elements (h-px dividers) become lines

  const paintBox = box => {
    const vis = intersect(box.r, clipOf(box.c));
    if (!vis) return;
    let fill = box.bg;
    if (box.k === "media") fill = null;
    const [cx0, cy0, cx1, cy1] = rectOf(vis, box.p);
    if (!fill) {
      const side = (box.b ?? []).find(Boolean);
      const small = cy1 - cy0 < 3 || cx1 - cx0 < 3;
      if (side && small) fill = [side[1][0], side[1][1], side[1][2], 0.35 * (side[1][3] ?? 1)];
    }
    if (!fill) return;
    const hx0 = Math.round(cx0);
    const hx1 = Math.round(cx1);
    const hy0 = Math.round(cy0 * 2);
    const hy1 = Math.round(cy1 * 2);
    // Hairlines stay lines however the row map stretches them.
    const hair = box.r[3] <= 2.5 || vis[3] <= 2.5;
    const vhair = box.r[2] <= 2.5 || vis[2] <= 2.5;
    if ((hy1 - hy0 < 1 || hair) && hx1 - hx0 >= 2) {
      lineCells.push({ dir: "h", row: Math.floor((cy0 + cy1) / 2), a: hx0, b: hx1 - 1, color: fill, box });
      return;
    }
    if ((hx1 - hx0 < 1 || vhair) && hy1 - hy0 >= 2) {
      lineCells.push({ dir: "v", col: Math.floor((cx0 + cx1) / 2), a: Math.floor(hy0 / 2), b: Math.ceil(hy1 / 2) - 1, color: fill, box });
      return;
    }
    for (let h = Math.max(0, hy0); h < Math.min(H, hy1); h++) {
      for (let c = Math.max(0, hx0); c < Math.min(cols, hx1); c++) {
        bg.set(over(fill, bgAt(c, h)), (h * cols + c) * 3);
      }
    }
  };

  // Hybrid: the chrome raster leaves pinned layers out; paint them from the DOM.
  const domPins = mode === "hybrid" && raster?.pinsHidden === true;
  if (mode === "cells") {
    for (const box of boxes) paintBox(box);
  } else {
    sampleRaster(raster, bg, { cols, H, usedCols, offCol, scale, cw0, ch0, inv: r => M.inv(r + scroll) });
    if (domPins) for (const box of boxes) if (pinned(box.p)) paintBox(box);
  }

  // ---- 2. occlusion --------------------------------------------------------
  const n = cols * rows;
  const occO = new Float64Array(n).fill(-Infinity); // paint order of the top opaque box
  const occBox = new Int32Array(n).fill(-1);
  const tints = new Array(n).fill(null); // translucent boxes: [{ o, c }]
  if (ordered && mode !== "pixels") {
    boxes.forEach((box, bi) => {
      const vis = intersect(box.r, clipOf(box.c));
      if (!vis) return;
      const media = box.k === "media";
      const a = box.bg ? box.bg[3] ?? 1 : 0;
      if (!media && a < TINT) return;
      const [x0, y0, x1, y1] = rectOf(vis, box.p);
      // Cells whose centre the box covers.
      const c0 = Math.max(0, Math.ceil(x0 - 0.5));
      const c1 = Math.min(cols, Math.ceil(x1 - 0.5));
      const r0 = Math.max(0, Math.ceil(y0 - 0.5));
      const r1 = Math.min(rows, Math.ceil(y1 - 0.5));
      for (let r = r0; r < r1; r++) {
        for (let c = c0; c < c1; c++) {
          const i = r * cols + c;
          if (media || a >= OPAQUE) {
            if (box.o >= occO[i]) {
              occO[i] = box.o;
              occBox[i] = bi;
            }
          } else (tints[i] ??= []).push({ o: box.o, c: box.bg });
        }
      }
    });
  }
  const within = (inner, outer) => inner?.n && outer?.n && inner.n[0] > outer.n[0] && inner.n[0] <= outer.n[1];
  // Is cell i hidden from something painted at order o (node range `self`, if any)?
  const hidden = (i, o, self) => occO[i] > o && !(self && within(boxes[occBox[i]], self));

  const frame = new Frame(cols, rows);
  const glyph = new Array(n).fill(null);
  const lmask = new Uint8Array(n);
  const lcolor = new Array(n).fill(null);
  const lstyle = new Array(n).fill(null);
  const lorder = new Float64Array(n).fill(-Infinity);
  const labelsByText = new Map();
  const collisions = [];

  if (mode !== "pixels") {
    // ---- 3. text ---------------------------------------------------------
    const runs = [];
    texts.forEach((t, ti) => {
      const clip = clipOf(t.c);
      const [x, y, w, h] = t.r;
      const cy = y + h / 2;
      if (clip && (cy < clip[1] || cy > clip[1] + clip[3])) return;
      const Y = yOf(t.p);
      const top = Y(y);
      const bot = Y(y + h);
      const rowF = Y(cy);
      const row = Math.floor(rowF);
      if (row < 0 || row >= rows) return;
      let cells = toCells(t.t);
      if (!cells.length) return;
      let left = x;
      if (clip && x < clip[0]) {
        if (x + w <= clip[0]) return;
        cells = cells.slice(Math.round(((clip[0] - x) / w) * cells.length));
        left = clip[0];
      }
      const o = ordOf(t, ti, boxes.length);
      const lab = { i: ti, t: t.t, n: t.n, m: t.m ? 1 : 0, o, row, col: Math.round(X(left)), occ: 0, cells: cells.reduce((s, c) => s + c.w, 0), nudged: false, segs: [] };
      labelsByText.set(ti, lab);
      const ovTop = Math.max(0, Math.min(bot, row + 0.5) - Math.max(top, row));
      const ovBot = Math.max(0, Math.min(bot, row + 1) - Math.max(top, row + 0.5));
      const base = {
        rowF,
        row,
        yPx: y,
        fg: t.fg,
        attr: (t.b ? 1 : 0) | (t.u ? 2 : 0),
        half: ovBot > ovTop ? 1 : 0,
        o,
        lab,
        right: Math.min(Math.round(X(Math.min(x + w + cw * 64, clip ? clip[0] + clip[2] : Infinity))), edgeCol),
      };
      // Split the run around cells hidden by later opaque boxes (popovers, sticky
      // headers, modals), so hidden text neither shows nor pushes its neighbors.
      const span = x + w - left;
      const total = lab.cells;
      let off = 0;
      let seg = null;
      const flush = endPx => {
        if (!seg) return;
        seg.endPx = endPx;
        seg.width = seg.cells.reduce((s, c) => s + c.w, 0);
        runs.push(seg);
        lab.segs.push(seg);
        seg = null;
      };
      for (const cell of cells) {
        const px = left + (off / total) * span;
        const gc = Math.round(X(px));
        const covered = gc >= 0 && gc < cols && hidden(row * cols + gc, o);
        if (covered) {
          lab.occ += cell.w;
          flush(px);
        } else {
          seg ??= { ...base, col: gc, xPx: px, cells: [] };
          seg.cells.push(cell);
        }
        off += cell.w;
      }
      flush(x + w);
    });

    // Different source lines that land on the same row: nudge to a free neighbor
    // row. Runs from the same source line stay put; if they overlap, that is a
    // real overflow collision, resolved (and reported) by placeRow.
    runs.sort((a, b) => a.rowF - b.rowF || a.col - b.col);
    const taken = new Map();
    const clash = (row, a, b, y) => (taken.get(row) ?? []).some(s => s[0] < b && a < s[1] && Math.abs(s[2] - y) > 3);
    for (const run of runs) {
      const a = run.col;
      const b = run.col + Math.max(1, Math.min(run.width, Math.round(X(run.endPx)) - run.col));
      if (clash(run.row, a, b, run.yPx)) {
        if (run.row + 1 < rows && !clash(run.row + 1, a, b, run.yPx)) run.row += 1;
        else if (run.row > 0 && !clash(run.row - 1, a, b, run.yPx)) run.row -= 1;
        if (run.row !== run.lab.row) run.lab.nudged = true;
      }
      if (!taken.has(run.row)) taken.set(run.row, []);
      taken.get(run.row).push([a, b, run.yPx]);
    }

    runs.sort((a, b) => a.row - b.row || a.col - b.col || a.xPx - b.xPx);
    for (let i = 0; i < runs.length; ) {
      let j = i;
      while (j < runs.length && runs[j].row === runs[i].row) j++;
      placeRow(runs.slice(i, j), glyph, cols, edgeCol);
      i = j;
    }

    // Placement can still shift glyphs under an occluder: drop those cells.
    for (let i = 0; i < n; i++) {
      const g = glyph[i];
      if (!g || g === CONT || !hidden(i, g.o)) continue;
      g.run.lab.occ += 1;
      glyph[i] = null;
      if (i + 1 < n && glyph[i + 1] === CONT) glyph[i + 1] = null;
    }

    // ---- 4. borders and rules ------------------------------------------------
    const textAt = (c, r) => r >= 0 && r < rows && c >= 0 && c < cols && glyph[r * cols + c] !== null;
    const rowHasText = (r, a, b) => {
      for (let c = a; c <= b; c++) if (textAt(c, r)) return true;
      return false;
    };
    const mark = (c, r, bits, color, style, box) => {
      if (c < 0 || c >= cols || r < 0 || r >= rows || textAt(c, r)) return;
      const i = r * cols + c;
      const o = box.o ?? -Infinity;
      if (ordered && hidden(i, o, box)) return;
      lmask[i] |= bits;
      lcolor[i] = color;
      lorder[i] = Math.max(lorder[i], o);
      const s = lstyle[i];
      lstyle[i] = s ? { ...s, heavy: s.heavy || style.heavy, double: s.double || style.double } : style;
    };

    for (const line of lineCells) {
      if (line.dir === "h" && !rowHasText(line.row, line.a, line.b)) {
        for (let c = line.a; c <= line.b; c++) mark(c, line.row, L | R, line.color, {}, line.box);
      } else if (line.dir === "v") {
        for (let r = line.a; r <= line.b; r++) mark(line.col, r, U | D, line.color, {}, line.box);
      }
    }

    for (const box of boxes) {
      if (!box.b || box.k === "media") continue;
      const vis = intersect(box.r, clipOf(box.c));
      if (!vis) continue;
      const [bt, br, bb, bl] = box.b.map((s, i) => {
        if (!s) return null;
        const cut = [vis[1] > box.r[1] + 0.5, vis[0] + vis[2] < box.r[0] + box.r[2] - 0.5, vis[1] + vis[3] < box.r[1] + box.r[3] - 0.5, vis[0] > box.r[0] + 0.5][i];
        return cut ? null : s;
      });
      const [cx0, cy0, cx1, cy1] = rectOf(vis, box.p);
      const x0 = Math.round(cx0);
      const x1 = Math.round(cx1) - 1;
      const y0 = Math.round(cy0);
      const y1 = Math.round(cy1) - 1;
      const wc = x1 - x0 + 1;
      const hr = y1 - y0 + 1;
      const sides = [bt, br, bb, bl].filter(Boolean).length;
      // Small framed elements (badges, inputs, buttons) read better as tinted chips.
      if (sides >= 3 && (hr < 3 || wc < 4)) continue;
      const style = s => ({ heavy: s[0] >= 2.5, double: s[2] === "double", dashed: s[2] === "dashed" || s[2] === "dotted" });
      let top = bt && wc >= 2 ? y0 : null;
      let bottom = bb && wc >= 2 ? y1 : null;
      if (top !== null && rowHasText(top, x0, x1)) top = !rowHasText(top - 1, x0, x1) && top - 1 >= 0 ? top - 1 : null;
      if (bottom !== null && rowHasText(bottom, x0, x1)) bottom = !rowHasText(bottom + 1, x0, x1) && bottom + 1 < rows ? bottom + 1 : null;
      const hasL = bl && hr >= 1;
      const hasR = br && hr >= 1 && wc >= 2;
      const vTop = top ?? y0;
      const vBottom = bottom ?? y1;
      const round = box.rad >= 4;
      if (top !== null) {
        for (let c = x0; c <= x1; c++) {
          const bits = (c > x0 || !hasL ? L : 0) | (c < x1 || !hasR ? R : 0) | ((c === x0 && hasL) || (c === x1 && hasR) ? D : 0);
          mark(c, top, bits, bt[1], { ...style(bt), round: round && (c === x0 || c === x1) }, box);
        }
      }
      if (bottom !== null) {
        for (let c = x0; c <= x1; c++) {
          const bits = (c > x0 || !hasL ? L : 0) | (c < x1 || !hasR ? R : 0) | ((c === x0 && hasL) || (c === x1 && hasR) ? U : 0);
          mark(c, bottom, bits, bb[1], { ...style(bb), round: round && (c === x0 || c === x1) }, box);
        }
      }
      for (const [side, col] of [[hasL ? bl : null, x0], [hasR ? br : null, x1]]) {
        if (!side) continue;
        for (let r = vTop; r <= vBottom; r++) {
          const bits = (r > vTop || top === null ? U : 0) | (r < vBottom || bottom === null ? D : 0);
          mark(col, r, bits, side[1], { ...style(side), round: round && (r === vTop || r === vBottom) }, box);
        }
      }
    }

    // ---- 5. media placeholders (cells mode; pinned media in hybrid) -------------
    // (--mode braille draws media as sub-pixel dots instead: mediaGlyphs false)
    for (const box of boxes) {
      if (box.k !== "media" || opts.mediaGlyphs === false) continue;
      if (mode !== "cells" && !(domPins && pinned(box.p))) continue;
      const vis = intersect(box.r, clipOf(box.c));
      if (!vis) continue;
      const [cx0, cy0, cx1, cy1] = rectOf(vis, box.p);
      const x0 = Math.floor(cx0);
      const x1 = Math.max(x0 + 1, Math.ceil(cx1));
      const y0 = Math.floor(cy0);
      const y1 = Math.max(y0 + 1, Math.ceil(cy1));
      const color = box.fg ?? [148, 163, 184, 1];
      const small = (x1 - x0) * (y1 - y0) <= 3;
      for (let r = Math.max(0, y0); r < Math.min(rows, y1); r++) {
        for (let c = Math.max(0, x0); c < Math.min(cols, x1); c++) {
          const i = r * cols + c;
          if (glyph[i] !== null || lmask[i]) continue;
          if (ordered && occO[i] > box.o) continue;
          if (small && c !== Math.floor((x0 + x1 - 1) / 2)) continue;
          glyph[i] = { ch: small ? "◆" : "░", fg: small ? color : [color[0], color[1], color[2], 0.45], attr: 0, half: 0, o: box.o ?? -Infinity, run: null };
        }
      }
    }
  }

  // ---- composite ------------------------------------------------------------
  const isText = i => glyph[i] !== null && glyph[i] !== CONT && !lmask[i];
  const tinted = (i, o, color) => {
    const list = tints[i];
    if (!list) return color;
    let out = color;
    for (const t of list) if (t.o > o) out = over(t.c, out);
    return out;
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      let top = bgAt(c, r * 2);
      let bot = bgAt(c, r * 2 + 1);
      // Fringe suppression: a half-cell that only continues the chip/row of an
      // adjacent text row is absorbed, so 1-row chips stay exactly 1 row tall.
      if (mode !== "pixels" && glyph[i] === null && !lmask[i] && dist(top, bot) > HALF_THRESHOLD) {
        const textBg = (j, rr) => bgAt(c, rr * 2 + glyph[j].half);
        // The text row is a chip only if its background ends within a row beyond it.
        const ends = (h, step, b) => [h, h + step].some(k => k < 0 || k >= H || dist(bgAt(c, k), b) > HALF_THRESHOLD);
        // Nearest text glyph within +-2 columns (covers chip padding cells).
        const near = rr => {
          if (rr < 0 || rr >= rows) return null;
          for (const dc of [0, -1, 1, -2, 2]) {
            const cc = c + dc;
            if (cc >= 0 && cc < cols && isText(rr * cols + cc)) return textBg(rr * cols + cc, rr);
          }
          return null;
        };
        const below = near(r + 1);
        const above = near(r - 1);
        if (below && isFringe(bot, top, below) && ends((r + 2) * 2, 1, below)) bot = top;
        else if (above && isFringe(top, bot, above) && ends((r - 1) * 2 - 1, -1, above)) top = bot;
      }
      const split = dist(top, bot) > HALF_THRESHOLD;
      const g = glyph[i];
      if (g === CONT) {
        frame.set(i, "", frame.fgAt(i - 1), frame.bgAt(i - 1), frame.attr[i - 1]);
      } else if (g) {
        const base = split ? (g.half ? bot : top) : top;
        frame.set(i, g.ch, tinted(i, g.o, over(g.fg, base)), base, g.attr);
      } else if (lmask[i]) {
        const base = split ? mix(top, bot) : top;
        frame.set(i, lineGlyph(lmask[i], lstyle[i] ?? {}), tinted(i, lorder[i], over(lcolor[i], base)), base, 0);
      } else if (split) {
        frame.set(i, "▀", top, bot, 0);
      } else {
        frame.set(i, " ", top, top, 0);
      }
    }
  }

  // ---- labels: what each source text became on the canvas --------------------
  const shownBy = new Map();
  for (let i = 0; i < n; i++) {
    const g = glyph[i];
    if (!g || g === CONT || !g.run) continue;
    const lab = g.run.lab;
    let s = shownBy.get(lab);
    if (!s) shownBy.set(lab, (s = { text: "", idx: [] }));
    s.text += g.ch;
    s.idx.push(i);
  }
  const labels = [];
  for (const lab of [...labelsByText.values()].sort((a, b) => a.row - b.row || a.col - b.col || a.i - b.i)) {
    const s = shownBy.get(lab);
    const cut = lab.segs.find(seg => seg.res?.trunc);
    const rec = {
      i: lab.i,
      t: lab.t,
      shown: s ? s.text : "",
      row: s ? Math.floor(s.idx[0] / cols) : lab.row,
      col: s ? s.idx[0] % cols : lab.col,
      w: s ? s.idx.length : 0,
      cells: lab.cells,
    };
    if (lab.m) rec.m = 1;
    if (cut) {
      rec.trunc = true;
      rec.cause = cut.res.cause;
    }
    if (lab.nudged) rec.nudged = true;
    if (lab.occ) rec.occ = lab.occ;
    if (s) {
      let cr = Infinity;
      for (const i of s.idx) {
        if (/^\s$/.test(frame.ch[i])) continue;
        cr = Math.min(cr, contrast(frame.fgAt(i), frame.bgAt(i)));
      }
      rec.fg = hex(frame.fgAt(s.idx[0]));
      rec.bg = hex(frame.bgAt(s.idx[0]));
      if (Number.isFinite(cr)) rec.cr = Math.round(cr * 100) / 100;
    }
    labels.push(rec);
    lab.rec = rec;
  }
  for (const lab of labelsByText.values()) {
    for (const seg of lab.segs) {
      const next = seg.res?.next;
      if (seg.res?.trunc && next && next.lab !== lab) {
        collisions.push({ row: seg.row, col: seg.res.start, a: lab.rec.t, b: next.lab.rec.t });
      }
    }
  }
  collisions.sort((a, b) => a.row - b.row || a.col - b.col);

  // ---- hit-map: interactive targets projected onto the grid -------------------
  const hitmap = [];
  for (const t of ir.targets ?? []) {
    const e = { i: t.i, role: t.role, name: t.name, tag: t.tag };
    if (t.type) e.type = t.type;
    if (t.href != null) e.href = t.href;
    if (t.value != null) e.value = t.value;
    e.s = t.s ?? {};
    if (pinned(t.p)) e.pin = pins[t.p].k;
    const vis = intersect(t.r, clipOf(t.c));
    if (!vis) {
      hitmap.push({ ...e, box: null, at: null, vis: false, occ: 0, why: "clipped" });
      continue;
    }
    // Cells whose centre the target covers (as for occlusion); at least one.
    const [cx0, cy0, cx1, cy1] = rectOf(vis, t.p);
    let c0 = Math.ceil(cx0 - 0.5) + 0; // + 0: no negative zero in the output
    let c1 = Math.ceil(cx1 - 0.5) + 0;
    if (c1 <= c0) c1 = (c0 = Math.floor((cx0 + cx1) / 2)) + 1;
    let r0 = Math.ceil(cy0 - 0.5) + 0;
    let r1 = Math.ceil(cy1 - 0.5) + 0;
    if (r1 <= r0) r1 = (r0 = Math.floor((cy0 + cy1) / 2)) + 1;
    const box = [c0, r0, c1 - c0, r1 - r0];
    const a0 = Math.max(0, c0);
    const a1 = Math.min(cols, c1);
    const b0 = Math.max(0, r0);
    const b1 = Math.min(rows, r1);
    if (a1 <= a0 || b1 <= b0) {
      hitmap.push({ ...e, box, at: null, vis: false, occ: 0, why: "offscreen" });
      continue;
    }
    let covered = 0;
    if (ordered) {
      for (let r = b0; r < b1; r++) for (let c = a0; c < a1; c++) if (hidden(r * cols + c, t.o, t)) covered++;
    }
    const occ = Math.round((covered / ((a1 - a0) * (b1 - b0))) * 100) / 100;
    // Tag anchor: the first visible glyph of the target's own label, else its corner.
    let at = [a0, b0];
    if (t.n) {
      const own = labels.find(l => l.w > 0 && l.row >= b0 && l.row < b1 && labelsByText.get(l.i)?.n >= t.n[0] && labelsByText.get(l.i)?.n <= t.n[1]);
      if (own) at = [own.col, own.row];
    }
    const rec = { ...e, box, at, vis: occ < 1, occ };
    if (occ >= 1) rec.why = "occluded";
    hitmap.push(rec);
  }

  const stats = {
    labels: labels.length,
    truncated: labels.filter(l => l.trunc).length,
    hidden: labels.filter(l => l.w === 0).length,
    occluded: labels.filter(l => l.occ).length,
    collisions: collisions.length,
    targets: hitmap.length,
    targetsVisible: hitmap.filter(h => h.vis).length,
  };
  // DOM ink per cell (text, wide-glyph halves, rules, media placeholders):
  // what a compositor (lib/braille-fuse.mjs) must not draw over.
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (glyph[i] !== null || lmask[i]) ink[i] = 1;
  return {
    frame,
    meta: { mode, fit, rhythm, scale: Number(scale.toFixed(3)), scroll, maxScroll, pageRows, cols, rows, ordered, stats, notes },
    labels,
    hitmap,
    collisions,
    // Projection for compositors: page rect (+ pin) -> fractional canvas cells,
    // and "is cell i covered by an opaque box painted after order o".
    geom: {
      ink,
      project: (r, p) => rectOf(r, p),
      visible: (r, c) => intersect(r, clipOf(c)),
      hidden: (i, o, self) => ordered && hidden(i, o, self),
    },
  };
}

/**
 * Sample a captured raster into the half-cell background buffer. Half-cells
 * spanning about one sample take the nearest sample (no blended fringes);
 * larger ones area-average. `inv` maps a canvas row (fractional) to page px.
 */
function sampleRaster(raster, bg, { cols, H, usedCols, offCol, scale, cw0, ch0, inv }) {
  const sw = raster.sw;
  const sh = raster.sh;
  const xSpan = (scale * cw0) / sw;
  for (let h = 0; h < H; h++) {
    const ya = inv(h / 2) / sh;
    const yb = inv((h + 1) / 2) / sh;
    for (let c = offCol; c < offCol + usedCols; c++) {
      const xa = (c - offCol) * xSpan;
      const xb = xa + xSpan;
      let rgb = null;
      if (yb - ya <= 1.5 && xb - xa <= 1.5) {
        const y = Math.floor((ya + yb) / 2);
        const x = Math.floor((xa + xb) / 2);
        if (y >= 0 && y < raster.h && x >= 0 && x < raster.w) {
          const k = (y * raster.w + x) * 3;
          rgb = [raster.data[k], raster.data[k + 1], raster.data[k + 2]];
        }
      } else {
        let r = 0;
        let g = 0;
        let b = 0;
        let wsum = 0;
        for (let y = Math.floor(ya); y < Math.ceil(yb); y++) {
          if (y < 0 || y >= raster.h) continue;
          const wy = Math.min(yb, y + 1) - Math.max(ya, y);
          for (let x = Math.floor(xa); x < Math.ceil(xb); x++) {
            if (x < 0 || x >= raster.w) continue;
            const w = wy * (Math.min(xb, x + 1) - Math.max(xa, x));
            const k = (y * raster.w + x) * 3;
            r += raster.data[k] * w;
            g += raster.data[k + 1] * w;
            b += raster.data[k + 2] * w;
            wsum += w;
          }
        }
        if (wsum > 0) rgb = [Math.round(r / wsum), Math.round(g / wsum), Math.round(b / wsum)];
      }
      if (rgb) bg.set(rgb, (h * cols + c) * 3);
    }
  }
}
