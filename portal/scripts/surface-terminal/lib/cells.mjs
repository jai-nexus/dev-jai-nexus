// surface-terminal / cells
// Pure primitives shared by the rasterizer and encoders: colors, display
// width, and the box-drawing glyph tables. No I/O, no browser.

/** @typedef {[number, number, number]} RGB */
/** @typedef {[number, number, number, number]} RGBA */

export const DEFAULT_BG = /** @type {RGB} */ ([2, 6, 23]); // slate-950, the dev.jai.nexus page base

/** Composite an RGBA color over an opaque RGB color. */
export function over(rgba, base) {
  if (!rgba) return base;
  const a = rgba.length > 3 ? rgba[3] : 1;
  if (a >= 1) return [rgba[0], rgba[1], rgba[2]];
  return [
    Math.round(rgba[0] * a + base[0] * (1 - a)),
    Math.round(rgba[1] * a + base[1] * (1 - a)),
    Math.round(rgba[2] * a + base[2] * (1 - a)),
  ];
}

export function mix(a, b, t = 0.5) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

export function dist(a, b) {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
}

export function sameRgb(a, b) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** WCAG 2 relative luminance and contrast ratio. */
export function luminance(rgb) {
  const f = v => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
}

export function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function hex(rgb) {
  return "#" + rgb.map(v => v.toString(16).padStart(2, "0")).join("");
}

const CUBE = [0, 95, 135, 175, 215, 255];

/** Nearest xterm-256 palette index (6x6x6 cube or the 24-step gray ramp). */
export function xterm256(rgb) {
  const q = v => (v < 48 ? 0 : v < 115 ? 1 : Math.min(5, Math.floor((v - 35) / 40)));
  const [r, g, b] = rgb.map(q);
  const cube = [CUBE[r], CUBE[g], CUBE[b]];
  const avg = Math.round((rgb[0] + rgb[1] + rgb[2]) / 3);
  const gi = Math.max(0, Math.min(23, Math.round((avg - 8) / 10)));
  const gray = 8 + gi * 10;
  return dist(rgb, [gray, gray, gray]) < dist(rgb, cube) ? 232 + gi : 16 + 36 * r + 6 * g + b;
}

// ---------------------------------------------------------------------------
// Display width (a compact wcwidth: enough for UI text, emoji, and CJK)

const WIDE = [
  [0x1100, 0x115f], [0x231a, 0x231b], [0x2329, 0x232a], [0x23e9, 0x23ec], [0x23f0, 0x23f0],
  [0x23f3, 0x23f3], [0x25fd, 0x25fe], [0x2614, 0x2615], [0x2648, 0x2653], [0x267f, 0x267f],
  [0x2693, 0x2693], [0x26a1, 0x26a1], [0x26aa, 0x26ab], [0x26bd, 0x26be], [0x26c4, 0x26c5],
  [0x26ce, 0x26ce], [0x26d4, 0x26d4], [0x26ea, 0x26ea], [0x26f2, 0x26f3], [0x26f5, 0x26f5],
  [0x26fa, 0x26fa], [0x26fd, 0x26fd], [0x2705, 0x2705], [0x270a, 0x270b], [0x2728, 0x2728],
  [0x274c, 0x274c], [0x274e, 0x274e], [0x2753, 0x2755], [0x2757, 0x2757], [0x2795, 0x2797],
  [0x27b0, 0x27b0], [0x27bf, 0x27bf], [0x2b1b, 0x2b1c], [0x2b50, 0x2b50], [0x2b55, 0x2b55],
  [0x2e80, 0x303e], [0x3041, 0x33ff], [0x3400, 0x4dbf], [0x4e00, 0x9fff], [0xa000, 0xa4cf],
  [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe30, 0xfe4f], [0xff00, 0xff60], [0xffe0, 0xffe6],
  [0x1f300, 0x1f64f], [0x1f680, 0x1f6ff], [0x1f900, 0x1f9ff], [0x1fa70, 0x1faff], [0x20000, 0x3fffd],
];

function inRanges(cp, ranges) {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cp < ranges[mid][0]) hi = mid - 1;
    else if (cp > ranges[mid][1]) lo = mid + 1;
    else return true;
  }
  return false;
}

/** 0 for combining/zero-width, 2 for wide, 1 otherwise. */
export function charWidth(cp) {
  if (cp === 0x200b || cp === 0x200c || cp === 0x200d || cp === 0xfeff) return 0;
  if ((cp >= 0x0300 && cp <= 0x036f) || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x20d0 && cp <= 0x20ff)) return 0;
  if (cp < 0x1100) return 1;
  return inRanges(cp, WIDE) ? 2 : 1;
}

/**
 * Split text into terminal cells: [{ ch, w }] where combining marks are folded
 * into the preceding cell and control characters are dropped.
 */
export function toCells(text) {
  const out = [];
  for (const ch of String(text).normalize("NFC")) {
    const cp = ch.codePointAt(0);
    if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) continue;
    const w = charWidth(cp);
    if (w === 0) {
      if (out.length) out[out.length - 1].ch += ch;
      continue;
    }
    out.push({ ch: cp === 0xa0 ? " " : ch, w });
  }
  return out;
}

export function displayWidth(text) {
  return toCells(text).reduce((n, c) => n + c.w, 0);
}

// ---------------------------------------------------------------------------
// Box drawing. A cell's line mask uses U=1, D=2, L=4, R=8.

export const U = 1;
export const D = 2;
export const L = 4;
export const R = 8;

const LIGHT = " ╵╷│╴┘┐┤╶└┌├─┴┬┼";
const HEAVY = " ╹╻┃╸┛┓┫╺┗┏┣━┻┳╋";
const DOUBLE = " ║║║═╝╗╣═╚╔╠═╩╦╬";
const ROUND = { 5: "╯", 6: "╮", 9: "╰", 10: "╭" };

/**
 * Glyph for a merged line mask.
 * @param {number} mask
 * @param {{ heavy?: boolean, double?: boolean, dashed?: boolean, round?: boolean }} style
 */
export function lineGlyph(mask, style = {}) {
  if (!mask) return " ";
  if (style.double) return DOUBLE[mask];
  if (style.heavy) return HEAVY[mask];
  if (style.dashed && mask === (U | D)) return "┆";
  if (style.dashed && mask === (L | R)) return "┄";
  if (style.round && ROUND[mask]) return ROUND[mask];
  return LIGHT[mask];
}
