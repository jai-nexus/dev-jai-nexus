// surface-terminal / braille-core
// Headless sub-pixel Braille framebuffer, extracted from
// standalone/jai-terminal-subpixel-engine.html (the browser engine keeps its
// own copy; this one has no DOM and no globals).
//
// Two layers per frame, like the engine:
//   dotLum      Float32Array, (cols*2) x (rows*4) sub-pixels, luminance 0..1.
//               A terminal cell is 1:2, so each Braille dot is square.
//   cellText    one crisp glyph per cell (labels, frames, DOM text) with its
//   cellTextLum luminance. A cell with text hides its dots.
// Shading uses 4x4 ordered (Bayer) dithering; occlusion is clearDotRect.
//
// Lifecycle (THINKING -> FILLING -> STANDBY -> WAKING) follows the engine:
// fillP = 1 (STANDBY) zeroes every live micro-pulse (ticking candle, radar
// pulse, FFT jitter, travelling packets) and freezes phase, so a locked frame
// is a pure function of (scene, size, phase, yaw, pitch). evidence() hashes it:
//   sha256 = SHA-256("JAI-SURFACE-FRAME-v1\0" + frame_utf8)

import { createHash } from "node:crypto";

/** BRAILLE_BITS[dy 0..3][dx 0..1]: the bit of each dot in U+2800 + mask. */
export const BRAILLE_BITS = Object.freeze([
  Object.freeze([0x01, 0x08]),
  Object.freeze([0x02, 0x10]),
  Object.freeze([0x04, 0x20]),
  Object.freeze([0x40, 0x80]),
]);

/** Canonical 4x4 Bayer threshold matrix (0..15), row-major. */
export const BAYER4 = Object.freeze([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]);

/** A dot counts as lit in Unicode output above this luminance (engine value). */
export const DOT_ON = 0.12;
export const FRAME_DOMAIN = "JAI-SURFACE-FRAME-v1\0";

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** Is the dot at (x, y) lit by ordered dithering at intensity `level` (0..1)? */
export function bayerOn(x, y, level) {
  if (level <= 0.02) return false;
  return level > (BAYER4[((y & 3) << 2) | (x & 3)] + 0.5) / 16;
}

export class BrailleFramebuffer {
  constructor(cols, rows) {
    if (!(cols >= 1 && rows >= 1)) throw new Error(`invalid braille canvas ${cols}x${rows}`);
    this.cols = cols;
    this.rows = rows;
    this.dotW = cols * 2;
    this.dotH = rows * 4;
    this.dotLum = new Float32Array(this.dotW * this.dotH);
    this.cellText = new Array(cols * rows).fill("");
    this.cellTextLum = new Float32Array(cols * rows);
    // Which text run owns each cell (-1: none), so labels can report what survived.
    this.cellOwner = new Int32Array(cols * rows).fill(-1);
    this.runs = [];
    // Optional dot clip [x0, y0, x1, y1) in dots; drawing outside is dropped.
    this.clip = null;
  }

  clear() {
    this.dotLum.fill(0);
    this.cellText.fill("");
    this.cellTextLum.fill(0);
    this.cellOwner.fill(-1);
    this.runs = [];
  }

  inside(ix, iy) {
    if (ix < 0 || ix >= this.dotW || iy < 0 || iy >= this.dotH) return false;
    const k = this.clip;
    return !k || (ix >= k[0] && ix < k[2] && iy >= k[1] && iy < k[3]);
  }

  /** Brighten a dot (max blend). */
  setDot(x, y, lum) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (!this.inside(ix, iy)) return;
    const i = iy * this.dotW + ix;
    if (lum > this.dotLum[i]) this.dotLum[i] = lum;
  }

  /** Overwrite a dot (bodies, pillars, packets). */
  writeDot(x, y, lum) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (!this.inside(ix, iy)) return;
    this.dotLum[iy * this.dotW + ix] = lum;
  }

  /** Erase an inclusive dot rectangle: back-to-front occlusion. */
  clearDotRect(x0, y0, x1, y1) {
    const sx = clamp(Math.floor(Math.min(x0, x1)), 0, this.dotW - 1);
    const ex = clamp(Math.ceil(Math.max(x0, x1)), 0, this.dotW - 1);
    const sy = clamp(Math.floor(Math.min(y0, y1)), 0, this.dotH - 1);
    const ey = clamp(Math.ceil(Math.max(y0, y1)), 0, this.dotH - 1);
    for (let py = sy; py <= ey; py++) {
      for (let px = sx; px <= ex; px++) if (this.inside(px, py)) this.dotLum[py * this.dotW + px] = 0;
    }
  }

  /** Ordered-dither a dot at intensity `level`; lit dots get `lum` (or a level-derived default). */
  fillBayer(x, y, level, lum) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (!this.inside(ix, iy) || !bayerOn(ix, iy, level)) return;
    const out = lum !== undefined ? lum : clamp(0.28 + level * 0.68, 0.22, 0.96);
    const i = iy * this.dotW + ix;
    if (out > this.dotLum[i]) this.dotLum[i] = out;
  }

  /** Bresenham line (inclusive). */
  drawLine(x0, y0, x1, y1, lum) {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const sx = ix0 < ix1 ? 1 : -1;
    const dy = -Math.abs(iy1 - iy0);
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx + dy;
    for (let guard = 0; guard < 4096; guard++) {
      this.setDot(ix0, iy0, lum);
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        ix0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        iy0 += sy;
      }
    }
  }

  /** Bresenham line lit for ~55% of every `period` steps. */
  drawDashedLine(x0, y0, x1, y1, lum, period = 4) {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const sx = ix0 < ix1 ? 1 : -1;
    const dy = -Math.abs(iy1 - iy0);
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx + dy;
    const on = Math.ceil(period * 0.55);
    for (let step = 0; step < 4096; step++) {
      if (step % period < on) this.setDot(ix0, iy0, lum);
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        ix0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        iy0 += sy;
      }
    }
  }

  drawPolyline(points, lum) {
    for (let i = 1; i < points.length; i++) this.drawLine(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1], lum);
  }

  /** Sankey ribbon: smoothstep S-curve between two vertical spans, Bayer-filled, edged. */
  drawCubicRibbon(x0, y0Top, y0Bot, x1, y1Top, y1Bot, level, edgeLum = 0.92) {
    const sx = Math.round(Math.min(x0, x1));
    const ex = Math.round(Math.max(x0, x1));
    const span = Math.max(1, ex - sx);
    let prevTop = Math.round(y0Top);
    let prevBot = Math.round(y0Bot);
    for (let px = sx; px <= ex; px++) {
      const t = clamp01((px - sx) / span);
      const s = t * t * (3 - 2 * t);
      const top = Math.round(lerp(y0Top, y1Top, s));
      const bot = Math.round(lerp(y0Bot, y1Bot, s));
      for (let py = Math.min(top, bot) + 1; py < Math.max(top, bot); py++) this.fillBayer(px, py, level);
      this.drawLine(px - 1, prevTop, px, top, edgeLum);
      this.drawLine(px - 1, prevBot, px, bot, edgeLum);
      prevTop = top;
      prevBot = bot;
    }
  }

  /**
   * Write a string into the text layer, one glyph per cell (code points).
   * Records a text run (for labels and diff) unless `label: false`.
   * `bounds` [c0, c1) limits columns (panel clipping).
   */
  putStr(col, row, str, lum = 1, { label = true, bounds = null } = {}) {
    if (str == null || str === "" || row < 0 || row >= this.rows) return;
    const glyphs = [...String(str)];
    const lo = Math.max(0, bounds ? bounds[0] : 0);
    const hi = Math.min(this.cols, bounds ? bounds[1] : this.cols);
    const id = label ? this.runs.length : -1;
    let written = 0;
    let first = -1;
    for (let k = 0; k < glyphs.length; k++) {
      const c = col + k;
      if (c < lo || c >= hi) continue;
      const i = row * this.cols + c;
      this.cellText[i] = glyphs[k];
      this.cellTextLum[i] = lum;
      this.cellOwner[i] = id;
      if (first < 0) first = c;
      written++;
    }
    if (label) this.runs.push({ t: glyphs.join("").trim(), raw: glyphs, row, col, first, written, trunc: written < glyphs.length, lum });
  }

  /** Box-drawing panel frame with an inset title (engine style). */
  drawCellFrame(col, row, w, h, title, borderLum = 0.42) {
    if (w < 3 || h < 3) return;
    const rEnd = row + h - 1;
    const cEnd = col + w - 1;
    const plain = { label: false };
    this.putStr(col, row, "┌" + "─".repeat(w - 2) + "┐", borderLum, plain);
    for (let r = row + 1; r < rEnd; r++) {
      this.putStr(col, r, "│", borderLum, plain);
      this.putStr(cEnd, r, "│", borderLum, plain);
    }
    this.putStr(col, rEnd, "└" + "─".repeat(w - 2) + "┘", borderLum, plain);
    if (title && w > 6) {
      // " TITLE " inset (engine style); only the title itself is a label run,
      // clipped (and reported truncated) where the frame is too narrow.
      const inset = [...` ${title} `].slice(0, w - 4);
      this.putStr(col + 2, row, inset.join(""), 0.98, plain);
      this.putStr(col + 3, row, String(title), 0.98, { bounds: [col + 3, col + 3 + Math.max(0, inset.length - 1)] });
    }
  }

  /** Braille mask (0..255) of a cell from its 2x4 dots. */
  cellMask(c, r, threshold = DOT_ON) {
    let mask = 0;
    const x = c * 2;
    for (let dy = 0; dy < 4; dy++) {
      const o = (r * 4 + dy) * this.dotW + x;
      if (this.dotLum[o] > threshold) mask |= BRAILLE_BITS[dy][0];
      if (this.dotLum[o + 1] > threshold) mask |= BRAILLE_BITS[dy][1];
    }
    return mask;
  }

  /** Brightest dot of a cell (its display luminance). */
  cellLum(c, r) {
    let m = 0;
    const x = c * 2;
    for (let dy = 0; dy < 4; dy++) {
      const o = (r * 4 + dy) * this.dotW + x;
      m = Math.max(m, this.dotLum[o], this.dotLum[o + 1]);
    }
    return m;
  }

  /** The glyph of a cell: its text, else U+2800 + dot mask. */
  glyphAt(c, r) {
    const t = this.cellText[r * this.cols + c];
    return t || String.fromCodePoint(0x2800 + this.cellMask(c, r));
  }

  /** The frame as UTF-8 text, rows joined by "\n" (the engine's <pre> output). */
  toUnicodeString() {
    const lines = new Array(this.rows);
    for (let r = 0; r < this.rows; r++) {
      let s = "";
      for (let c = 0; c < this.cols; c++) s += this.glyphAt(c, r);
      lines[r] = s;
    }
    return lines.join("\n");
  }

  /** Grayscale ANSI: truecolor (default) or xterm-256 gray ramp, on black. */
  toAnsiString({ depth = 24 } = {}) {
    const lines = [];
    for (let r = 0; r < this.rows; r++) {
      let s = "";
      let last = -1;
      for (let c = 0; c < this.cols; c++) {
        const i = r * this.cols + c;
        const lum = this.cellText[i] ? this.cellTextLum[i] : this.cellLum(c, r);
        const v = Math.round(clamp01(lum) * 255);
        if (v !== last) {
          s += depth === 256 ? `\x1b[38;5;${gray256(v)};48;5;16m` : `\x1b[38;2;${v};${v};${v};48;2;0;0;0m`;
          last = v;
        }
        s += this.glyphAt(c, r);
      }
      lines.push(s + "\x1b[0m");
    }
    return lines.join("\n") + "\n";
  }
}

function gray256(v) {
  if (v < 4) return 16;
  if (v > 246) return 231;
  return 232 + Math.min(23, Math.round((v - 8) / 10));
}

/** SHA-256 over the framed domain string and the UTF-8 frame. */
export function frameSha256(frameUtf8) {
  return createHash("sha256").update(FRAME_DOMAIN + frameUtf8, "utf8").digest("hex");
}

/** Evidence for a rendered framebuffer (or a ready UTF-8 frame string). */
export function evidence(fbOrText) {
  const frame_utf8 = typeof fbOrText === "string" ? fbOrText : fbOrText.toUnicodeString();
  return { frame_utf8, sha256: frameSha256(frame_utf8) };
}

// ---------------------------------------------------------------------------
// Lifecycle

export const DEFAULT_STATE = Object.freeze({ lifecycle: "STANDBY", fillP: 1, phase: 0, yaw: 0.68, pitch: 0.48 });

/** A render state with the evidence lock applied: STANDBY, fillP = 1. */
export function lockedState(state = {}) {
  return { ...DEFAULT_STATE, ...state, lifecycle: "STANDBY", fillP: 1 };
}

export function isLocked(state) {
  return state?.fillP === 1;
}

/**
 * The engine's animation envelope, driven by explicit time (ms) so it can be
 * stepped deterministically. THINKING animates at full speed; stop() resolves
 * with a 280ms quintic ease-out into STANDBY (fillP 0 -> 1, velocity -> 0);
 * think() wakes over 200ms with smoothstep.
 */
export class Lifecycle {
  constructor({ speed = 1, resolveMs = 280, wakeMs = 200, autoOrbit = true, lifecycle = "THINKING", phase = 0, yaw = 0.68, pitch = 0.48 } = {}) {
    Object.assign(this, { speed, resolveMs, wakeMs, autoOrbit, lifecycle, phase, yaw, pitch });
    this.fillP = lifecycle === "STANDBY" ? 1 : 0;
    this.transStart = 0;
    this.velScale = lifecycle === "STANDBY" ? 0 : 1;
  }

  stop(nowMs) {
    if (this.lifecycle === "THINKING" || this.lifecycle === "WAKING") {
      this.lifecycle = "FILLING";
      this.transStart = nowMs;
    }
  }

  think(nowMs) {
    if (this.lifecycle === "STANDBY" || this.lifecycle === "FILLING") {
      this.lifecycle = "WAKING";
      this.transStart = nowMs;
    }
  }

  /** Lock immediately (evidence capture). */
  lock() {
    this.lifecycle = "STANDBY";
    this.fillP = 1;
    this.velScale = 0;
  }

  /** Advance to `nowMs` after `dtMs`; returns the render state. */
  tick(dtMs, nowMs) {
    const dt = Math.min(0.064, Math.max(0, dtMs / 1000));
    if (this.lifecycle === "THINKING") {
      this.fillP = 0;
      this.velScale = 1;
    } else if (this.lifecycle === "FILLING") {
      const p = clamp01((nowMs - this.transStart) / this.resolveMs);
      this.fillP = 1 - Math.pow(1 - p, 5);
      this.velScale = (1 - p) * (1 - p);
      if (p >= 1) this.lock();
    } else if (this.lifecycle === "STANDBY") {
      this.fillP = 1;
      this.velScale = 0;
    } else if (this.lifecycle === "WAKING") {
      const p = clamp01((nowMs - this.transStart) / this.wakeMs);
      const e = p * p * (3 - 2 * p);
      this.fillP = 1 - e;
      this.velScale = e;
      if (p >= 1) {
        this.lifecycle = "THINKING";
        this.fillP = 0;
        this.velScale = 1;
      }
    }
    const dPhase = dt * this.speed * this.velScale;
    this.phase += dPhase;
    if (this.autoOrbit && this.velScale > 0.001) this.yaw += dPhase * 0.42;
    return this.state();
  }

  state() {
    return { lifecycle: this.lifecycle, fillP: this.fillP, phase: this.phase, yaw: this.yaw, pitch: this.pitch, velScale: this.velScale };
  }
}
