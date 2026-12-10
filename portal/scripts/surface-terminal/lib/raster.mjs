// surface-terminal / raster
// Surface IR -> fixed character-cell frame (default 124 x 124).
// Pure and deterministic: the same IR and options always yield the same frame.
//
// Layers, bottom to top:
//   1. background at half-cell resolution (cols x rows*2), from either the
//      captured chrome raster (hybrid/pixels) or DOM box fills (cells)
//   2. text runs, placed on the cell grid with collision and clip handling
//   3. borders and rules as merged box-drawing lines (never over text)
//   4. media placeholders (cells mode only)
// Cells with no glyph become "▀" (fg = top half, bg = bottom half) when the two
// halves differ, which doubles the vertical resolution of the background.

import { D, DEFAULT_BG, L, R, U, dist, lineGlyph, mix, over, toCells } from "./cells.mjs";

export const DEFAULT_COLS = 124;
export const DEFAULT_ROWS = 124;
export const MODES = ["hybrid", "cells", "pixels"];
// width:   scale the captured layout width onto the canvas width; scroll vertically
// contain: scale the whole page into the canvas (overview / minimap)
// none:    one captured cell per canvas cell; crop
export const FITS = ["width", "contain", "none"];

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

/** A rendered frame: parallel arrays, one entry per cell. */
export class Frame {
  constructor(cols, rows) {
    this.cols = cols;
    this.rows = rows;
    this.ch = new Array(cols * rows).fill(" ");
    this.fg = new Uint8Array(cols * rows * 3);
    this.bg = new Uint8Array(cols * rows * 3);
    this.attr = new Uint8Array(cols * rows); // 1 bold, 2 underline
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

/**
 * Lay out the text runs that share one row.
 * Forward pass: each run starts at its geometric column or just after the
 * previous run, whichever is later (text expands when cells are wider than
 * glyphs). Backward pass: runs pushed past their right bound are pulled back
 * toward their geometric starts. Whatever still overlaps is truncated with "…".
 */
function placeRow(row, glyph, cols) {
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
    const limit = Math.min(run.right, i + 1 < n ? Math.max(start + 1, pos[i + 1] - sep[i + 1]) : Infinity);
    if (start >= limit) {
      row[i].width = 0;
      continue;
    }
    let at = start;
    let k = 0;
    for (; k < run.cells.length; k++) {
      const cell = run.cells[k];
      if (at + cell.w > limit) break;
      const idx = run.row * cols + at;
      glyph[idx] = { ch: cell.ch, fg: run.fg, attr: run.attr, half: run.rowF - Math.floor(run.rowF) >= 0.5 ? 1 : 0 };
      if (cell.w === 2) glyph[idx + 1] = CONT;
      at += cell.w;
    }
    if (k < run.cells.length && at > start) {
      let last = at - 1;
      if (glyph[run.row * cols + last] === CONT) {
        glyph[run.row * cols + last] = null;
        last -= 1;
      }
      glyph[run.row * cols + last] = { ...glyph[run.row * cols + last], ch: "…" };
    }
    row[i].width = at - start;
  }
}

function decodeRaster(raster) {
  if (!raster) return null;
  const data = raster.data instanceof Uint8Array ? raster.data : new Uint8Array(Buffer.from(raster.data, "base64"));
  return { ...raster, data };
}

/**
 * @param {object} ir    Surface IR (schema jai.surface-term.ir.v0)
 * @param {object} [opts]
 * @param {number} [opts.cols]
 * @param {number} [opts.rows]
 * @param {"hybrid"|"cells"|"pixels"} [opts.mode]
 * @param {"width"|"contain"} [opts.fit]
 * @param {number} [opts.scroll] first page row shown (fit=width)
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

  const cw0 = ir.cell.w;
  const ch0 = ir.cell.h;
  const pageW = ir.page.width;
  const pageH = ir.page.height;
  const layoutW = ir.viewport?.width ?? pageW;
  const pageBg = ir.page.bg ?? DEFAULT_BG;

  // CSS px per canvas cell = captured cell size x scale. Any capture can be
  // drawn onto any canvas size; scale > 1 shrinks the surface, < 1 enlarges it.
  const widthScale = layoutW / (cols * cw0);
  const scale = fit === "none" ? 1 : fit === "contain" ? Math.max(widthScale, pageH / (rows * ch0)) : widthScale;
  const cw = cw0 * scale;
  const ch = ch0 * scale;
  const usedCols = Math.min(cols, Math.ceil(Math.min(pageW, fit === "none" ? pageW : layoutW) / cw - 1e-6));
  const offCol = fit === "contain" ? Math.floor((cols - usedCols) / 2) : 0;
  const pageRows = Math.ceil(pageH / ch - 1e-6);
  const maxScroll = Math.max(0, pageRows - rows);
  const scroll = fit === "contain" ? 0 : clamp(Math.round(opts.scroll ?? 0), 0, maxScroll);
  const oy = scroll * ch;
  const X = px => px / cw + offCol;
  const Y = py => (py - oy) / ch;
  const clipOf = idx => (idx != null && idx >= 0 ? ir.clips[idx] : null);

  // ---- 1. background at half-cell resolution -----------------------------
  const H = rows * 2;
  const bg = new Uint8Array(cols * H * 3);
  for (let i = 0; i < cols * H; i++) bg.set(pageBg, i * 3);
  const bgAt = (c, h) => {
    const k = (h * cols + c) * 3;
    return [bg[k], bg[k + 1], bg[k + 2]];
  };
  const lineCells = []; // thin filled elements (h-px dividers) become lines

  if (mode === "cells") {
    for (const box of ir.boxes) {
      const vis = intersect(box.r, clipOf(box.c));
      if (!vis) continue;
      let fill = box.bg;
      if (box.k === "media") fill = null;
      if (!fill) {
        const side = (box.b ?? []).find(Boolean);
        const small = Y(vis[1] + vis[3]) - Y(vis[1]) < 3 || X(vis[0] + vis[2]) - X(vis[0]) < 3;
        if (side && small) fill = [side[1][0], side[1][1], side[1][2], 0.35 * (side[1][3] ?? 1)];
      }
      if (!fill) continue;
      const hx0 = Math.round(X(vis[0]));
      const hx1 = Math.round(X(vis[0] + vis[2]));
      const hy0 = Math.round(Y(vis[1]) * 2);
      const hy1 = Math.round(Y(vis[1] + vis[3]) * 2);
      if (hy1 - hy0 < 1 && hx1 - hx0 >= 2) {
        lineCells.push({ dir: "h", row: Math.floor(Y(vis[1] + vis[3] / 2)), a: hx0, b: hx1 - 1, color: fill });
        continue;
      }
      if (hx1 - hx0 < 1 && hy1 - hy0 >= 2) {
        lineCells.push({ dir: "v", col: Math.floor(X(vis[0] + vis[2] / 2)), a: Math.floor(hy0 / 2), b: Math.ceil(hy1 / 2) - 1, color: fill });
        continue;
      }
      for (let h = Math.max(0, hy0); h < Math.min(H, hy1); h++) {
        for (let c = Math.max(0, hx0); c < Math.min(cols, hx1); c++) {
          bg.set(over(fill, bgAt(c, h)), (h * cols + c) * 3);
        }
      }
    }
  } else {
    // Area-average the raster (samples are cw0 x ch0/2 px) into half-cells.
    const sw = raster.sw;
    const sh = raster.sh;
    const sy0 = oy / sh;
    const span = scale; // samples per half-cell along each axis
    for (let h = 0; h < H; h++) {
      const ya = sy0 + h * span * (ch0 / 2 / sh);
      const yb = ya + span * (ch0 / 2 / sh);
      for (let c = offCol; c < offCol + usedCols; c++) {
        const xa = (c - offCol) * span * (cw0 / sw);
        const xb = xa + span * (cw0 / sw);
        let r = 0, g = 0, b = 0, wsum = 0;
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
        if (wsum > 0) bg.set([Math.round(r / wsum), Math.round(g / wsum), Math.round(b / wsum)], (h * cols + c) * 3);
      }
    }
  }

  const frame = new Frame(cols, rows);
  const n = cols * rows;
  const glyph = new Array(n).fill(null);
  const lmask = new Uint8Array(n);
  const lcolor = new Array(n).fill(null);
  const lstyle = new Array(n).fill(null);

  if (mode !== "pixels") {
    // ---- 2. text ---------------------------------------------------------
    const runs = [];
    for (const t of ir.texts) {
      const clip = clipOf(t.c);
      const [x, y, w, h] = t.r;
      const cy = y + h / 2;
      if (clip && (cy < clip[1] || cy > clip[1] + clip[3])) continue;
      const rowF = Y(cy);
      if (rowF < 0 || rowF >= rows) continue;
      let cells = toCells(t.t);
      if (!cells.length) continue;
      let left = x;
      if (clip && x < clip[0]) {
        if (x + w <= clip[0]) continue;
        cells = cells.slice(Math.round(((clip[0] - x) / w) * cells.length));
        left = clip[0];
      }
      const rightPx = Math.min(x + w + cw * 64, clip ? clip[0] + clip[2] : Infinity);
      runs.push({
        rowF,
        row: Math.floor(rowF),
        col: Math.round(X(left)),
        xPx: left,
        endPx: x + w,
        right: Math.min(Math.round(X(rightPx)), offCol + usedCols, cols),
        cells,
        width: cells.reduce((s, c) => s + c.w, 0),
        fg: t.fg,
        attr: (t.b ? 1 : 0) | (t.u ? 2 : 0),
      });
    }

    // Different source lines that land on the same row: nudge to a free neighbor row.
    runs.sort((a, b) => a.rowF - b.rowF || a.col - b.col);
    const taken = new Map();
    const clash = (row, a, b) => (taken.get(row) ?? []).some(s => s[0] < b && a < s[1]);
    for (const run of runs) {
      const a = run.col;
      const b = run.col + Math.max(1, Math.min(run.width, Math.round(X(run.endPx)) - run.col));
      if (clash(run.row, a, b)) {
        if (run.row + 1 < rows && !clash(run.row + 1, a, b)) run.row += 1;
        else if (run.row > 0 && !clash(run.row - 1, a, b)) run.row -= 1;
      }
      if (!taken.has(run.row)) taken.set(run.row, []);
      taken.get(run.row).push([a, b]);
    }

    runs.sort((a, b) => a.row - b.row || a.col - b.col || a.xPx - b.xPx);
    for (let i = 0; i < runs.length; ) {
      let j = i;
      while (j < runs.length && runs[j].row === runs[i].row) j++;
      placeRow(runs.slice(i, j), glyph, cols);
      i = j;
    }

    // ---- 3. borders and rules ------------------------------------------------
    const textAt = (c, r) => r >= 0 && r < rows && c >= 0 && c < cols && glyph[r * cols + c] !== null;
    const rowHasText = (r, a, b) => {
      for (let c = a; c <= b; c++) if (textAt(c, r)) return true;
      return false;
    };
    const mark = (c, r, bits, color, style) => {
      if (c < 0 || c >= cols || r < 0 || r >= rows || textAt(c, r)) return;
      const i = r * cols + c;
      lmask[i] |= bits;
      lcolor[i] = color;
      const s = lstyle[i];
      lstyle[i] = s ? { ...s, heavy: s.heavy || style.heavy, double: s.double || style.double } : style;
    };

    for (const line of lineCells) {
      if (line.dir === "h" && !rowHasText(line.row, line.a, line.b)) {
        for (let c = line.a; c <= line.b; c++) mark(c, line.row, L | R, line.color, {});
      } else if (line.dir === "v") {
        for (let r = line.a; r <= line.b; r++) mark(line.col, r, U | D, line.color, {});
      }
    }

    for (const box of ir.boxes) {
      if (!box.b || box.k === "media") continue;
      const vis = intersect(box.r, clipOf(box.c));
      if (!vis) continue;
      const [bt, br, bb, bl] = box.b.map((s, i) => {
        if (!s) return null;
        const cut = [vis[1] > box.r[1] + 0.5, vis[0] + vis[2] < box.r[0] + box.r[2] - 0.5, vis[1] + vis[3] < box.r[1] + box.r[3] - 0.5, vis[0] > box.r[0] + 0.5][i];
        return cut ? null : s;
      });
      const x0 = Math.round(X(vis[0]));
      const x1 = Math.round(X(vis[0] + vis[2])) - 1;
      let y0 = Math.round(Y(vis[1]));
      let y1 = Math.round(Y(vis[1] + vis[3])) - 1;
      const wc = x1 - x0 + 1;
      const hr = y1 - y0 + 1;
      const sides = [bt, br, bb, bl].filter(Boolean).length;
      const full = sides >= 3;
      // Small framed elements (badges, inputs, buttons) read better as tinted chips.
      if (full && (hr < 3 || wc < 4)) continue;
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
          mark(c, top, bits, bt[1], { ...style(bt), round: round && (c === x0 || c === x1) });
        }
      }
      if (bottom !== null) {
        for (let c = x0; c <= x1; c++) {
          const bits = (c > x0 || !hasL ? L : 0) | (c < x1 || !hasR ? R : 0) | ((c === x0 && hasL) || (c === x1 && hasR) ? U : 0);
          mark(c, bottom, bits, bb[1], { ...style(bb), round: round && (c === x0 || c === x1) });
        }
      }
      for (const [side, col] of [[hasL ? bl : null, x0], [hasR ? br : null, x1]]) {
        if (!side) continue;
        for (let r = vTop; r <= vBottom; r++) {
          const bits = (r > vTop || top === null ? U : 0) | (r < vBottom || bottom === null ? D : 0);
          mark(col, r, bits, side[1], { ...style(side), round: round && (r === vTop || r === vBottom) });
        }
      }
      y0 = vTop;
      y1 = vBottom;
    }

    // ---- 4. media placeholders (cells mode) --------------------------------
    if (mode === "cells") {
      for (const box of ir.boxes) {
        if (box.k !== "media") continue;
        const vis = intersect(box.r, clipOf(box.c));
        if (!vis) continue;
        const x0 = Math.floor(X(vis[0]));
        const x1 = Math.max(x0 + 1, Math.ceil(X(vis[0] + vis[2])));
        const y0 = Math.floor(Y(vis[1]));
        const y1 = Math.max(y0 + 1, Math.ceil(Y(vis[1] + vis[3])));
        const color = box.fg ?? [148, 163, 184, 1];
        const small = (x1 - x0) * (y1 - y0) <= 3;
        for (let r = Math.max(0, y0); r < Math.min(rows, y1); r++) {
          for (let c = Math.max(0, x0); c < Math.min(cols, x1); c++) {
            const i = r * cols + c;
            if (glyph[i] !== null || lmask[i]) continue;
            if (small && c !== Math.floor((x0 + x1 - 1) / 2)) continue;
            glyph[i] = { ch: small ? "◆" : "░", fg: small ? color : [color[0], color[1], color[2], 0.45], attr: 0, half: 0 };
          }
        }
      }
    }
  }

  // ---- composite ------------------------------------------------------------
  const isText = i => glyph[i] !== null && glyph[i] !== CONT && !lmask[i];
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
        frame.set(i, g.ch, over(g.fg, base), base, g.attr);
      } else if (lmask[i]) {
        const base = split ? mix(top, bot) : top;
        frame.set(i, lineGlyph(lmask[i], lstyle[i] ?? {}), over(lcolor[i], base), base, 0);
      } else if (split) {
        frame.set(i, "▀", top, bot, 0);
      } else {
        frame.set(i, " ", top, top, 0);
      }
    }
  }

  return {
    frame,
    meta: { mode, fit, scale: Number(scale.toFixed(3)), scroll, maxScroll, pageRows, cols, rows, notes },
  };
}
