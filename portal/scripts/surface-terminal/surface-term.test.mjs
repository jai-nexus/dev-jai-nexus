// node --test portal/scripts/surface-terminal/surface-term.test.mjs
// Covers the pure core (raster + encode + diff + hitmap + cells) on hand-built
// IR. Browser-backed capture checks live in surface-term.capture.test.mjs.

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { D, L, R, U, contrast, displayWidth, lineGlyph, toCells, xterm256 } from "./lib/cells.mjs";
import { parseSize, rasterize, rowMap } from "./lib/raster.mjs";
import { diffAnsi, encode, frameFromJson, frameToJson, toAnsi, toText } from "./lib/encode.mjs";
import { diffFrames, formatReport, verdict } from "./lib/diff.mjs";
import { applyOverlay, formatHitmap } from "./lib/hitmap.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const side = [1, [30, 41, 59, 1], "solid"];
const sky = [1, [7, 89, 133, 1], "solid"];

function fixture(extra = {}) {
  return {
    schema: "jai.surface-term.ir.v0",
    source: "fixture",
    title: "fixture",
    viewport: { width: 160, height: 128 },
    cell: { w: 8, h: 16 },
    cellify: true,
    page: { width: 160, height: 128, bg: [2, 6, 23] },
    clips: [],
    boxes: [
      { r: [8, 16, 144, 96], c: -1, bg: [15, 23, 42, 1], b: [side, side, side, side], rad: 6 },
      // a 22px chip straddling two rows: must render as exactly one row
      { r: [16, 58, 72, 22], c: -1, bg: [8, 47, 73, 1], b: [sky, sky, sky, sky], rad: 4 },
    ],
    texts: [
      { r: [16, 32, 64, 16], t: "OPERATOR", fg: [241, 245, 249, 1], b: 1, c: -1 },
      { r: [112, 32, 32, 16], t: "SYN1", fg: [148, 163, 184, 1], c: -1 },
      { r: [24, 63, 56, 16], t: "PRIMARY", fg: [125, 211, 252, 1], c: -1 },
      { r: [16, 80, 40, 16], t: "ROLE", fg: [100, 116, 139, 1], c: -1 },
    ],
    raster: null,
    ...extra,
  };
}

const GOLDEN = [
  "",
  " ╭────────────────╮",
  " │OPERATOR    SYN1│",
  " │                │",
  " │ PRIMARY        │",
  " │ROLE            │",
  " ╰────────────────╯",
  "",
  "",
].join("\n");

test("parseSize accepts square, COLSxROWS, and objects; rejects junk", () => {
  assert.deepEqual(parseSize("124"), { cols: 124, rows: 124 });
  assert.deepEqual(parseSize("64x64"), { cols: 64, rows: 64 });
  assert.deepEqual(parseSize("200×60"), { cols: 200, rows: 60 });
  assert.deepEqual(parseSize({ cols: 32, rows: 16 }), { cols: 32, rows: 16 });
  assert.throws(() => parseSize("big"), /invalid canvas size/);
  assert.throws(() => parseSize("2x2"), /out of range/);
});

test("box-drawing masks merge into junctions, corners, and styles", () => {
  assert.equal(lineGlyph(U | D | R), "├");
  assert.equal(lineGlyph(U | D | L | R), "┼");
  assert.equal(lineGlyph(D | R, { round: true }), "╭");
  assert.equal(lineGlyph(U | D, { heavy: true }), "┃");
  assert.equal(lineGlyph(L | R, { dashed: true }), "┄");
  assert.equal(lineGlyph(D | L, { double: true }), "╗");
});

test("display width handles wide, combining, and control characters", () => {
  assert.equal(displayWidth("READ-ONLY"), 9);
  assert.equal(displayWidth("運用"), 4);
  assert.equal(toCells("é").length, 1);
  assert.equal(displayWidth("a\u0007b"), 2);
});

test("xterm256 maps pure colors into the cube and grays onto the ramp", () => {
  assert.equal(xterm256([255, 0, 0]), 196);
  assert.equal(xterm256([128, 128, 128]), 244);
});

test("cells mode renders the fixture frame (golden)", () => {
  const { frame, meta } = rasterize(fixture(), { cols: 20, rows: 8, mode: "cells" });
  assert.equal(toText(frame), GOLDEN);
  assert.equal(meta.mode, "cells");
  assert.equal(meta.scale, 1);
});

test("a straddling chip is snapped to exactly the row of its text", () => {
  const { frame } = rasterize(fixture(), { cols: 20, rows: 8, mode: "cells" });
  const chip = [8, 47, 73];
  const rowIsChip = r => [3, 4, 5, 6, 7, 8].some(c => frame.bgAt(r * 20 + c).join() === chip.join() || frame.fgAt(r * 20 + c).join() === chip.join() && frame.ch[r * 20 + c] === "▀");
  assert.equal(rowIsChip(4), true);
  assert.equal(rowIsChip(3), false);
  assert.equal(rowIsChip(5), false);
});

test("rendering is deterministic", () => {
  const a = toAnsi(rasterize(fixture(), { cols: 20, rows: 8 }).frame);
  const b = toAnsi(rasterize(fixture(), { cols: 20, rows: 8 }).frame);
  assert.equal(a, b);
});

test("one capture renders onto any canvas size", () => {
  for (const [cols, rows] of [[10, 4], [20, 8], [64, 64], [124, 124], [200, 60]]) {
    const { frame, meta } = rasterize(fixture(), { cols, rows, mode: "cells" });
    assert.equal(frame.cols, cols);
    assert.equal(frame.rows, rows);
    assert.equal(frame.ch.length, cols * rows);
    assert.equal(meta.scale, Number((160 / (cols * 8)).toFixed(3)));
  }
  const small = toText(rasterize(fixture(), { cols: 10, rows: 4, mode: "cells" }).frame);
  assert.match(small, /OPER…/);
});

test("fit=contain scales the whole page into the canvas; fit=none crops", () => {
  const tall = fixture({ page: { width: 160, height: 512, bg: [2, 6, 23] } });
  const linear = rasterize(tall, { cols: 20, rows: 8, fit: "contain", rhythm: "linear" });
  assert.equal(linear.meta.scale, 4);
  assert.equal(linear.meta.maxScroll, 0);
  // Snapped rows may need a little more room; contain still fits the whole page.
  const contain = rasterize(tall, { cols: 20, rows: 8, fit: "contain" });
  assert.ok(contain.meta.scale >= 4 && contain.meta.pageRows <= 8);
  assert.equal(contain.meta.maxScroll, 0);
  const width = rasterize(tall, { cols: 20, rows: 8, fit: "width", scroll: 999 });
  assert.equal(width.meta.scroll, width.meta.maxScroll);
  const none = rasterize(fixture(), { cols: 10, rows: 4, fit: "none" });
  assert.equal(none.meta.scale, 1);
});

test("adjacent runs keep their text instead of truncating each other", () => {
  const ir = fixture({
    boxes: [],
    texts: [
      { r: [36, 0, 16, 16], t: "RO", fg: [255, 255, 255, 1], c: -1 },
      { r: [56, 0, 80, 16], t: "TOPOLOGY", fg: [255, 255, 255, 1], c: -1 },
    ],
  });
  const line = toText(rasterize(ir, { cols: 20, rows: 1, mode: "cells" }).frame).split("\n")[0];
  assert.match(line, /RO TOPOLOGY/);
});

test("clip rects truncate overflowing text with an ellipsis", () => {
  const ir = fixture({
    boxes: [],
    clips: [[0, 0, 48, 16]],
    texts: [{ r: [0, 0, 96, 16], t: "OVERFLOWING", fg: [255, 255, 255, 1], c: 0 }],
  });
  const line = toText(rasterize(ir, { cols: 20, rows: 1, mode: "cells" }).frame).split("\n")[0];
  assert.equal(line, "OVERF…");
});

test("hybrid and pixels modes read the raster; cells is used without one", () => {
  const w = 20;
  const h = 16;
  const data = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(y < 8 ? [200, 30, 30] : [30, 30, 200], (y * w + x) * 3);
  const raster = { kind: "full", w, h, sw: 8, sh: 8, data: data.toString("base64") };
  const px = rasterize(fixture({ raster }), { cols: 20, rows: 8, mode: "pixels" });
  assert.equal(px.meta.mode, "pixels");
  assert.ok(px.frame.ch.every(c => c === " " || c === "▀"));
  assert.deepEqual(px.frame.bgAt(0), [200, 30, 30]);
  const hy = rasterize(fixture({ raster: { ...raster, kind: "chrome" } }), { cols: 20, rows: 8, mode: "hybrid" });
  assert.match(toText(hy.frame), /OPERATOR/);
  const fallback = rasterize(fixture(), { cols: 20, rows: 8, mode: "hybrid" });
  assert.equal(fallback.meta.mode, "cells");
  assert.equal(fallback.meta.notes.length, 1);
});

test("encoders: ansi carries truecolor, ansi256 palette, diff rewrites only changed rows", () => {
  const a = rasterize(fixture(), { cols: 20, rows: 8 }).frame;
  assert.match(encode(a, "ansi"), /\x1b\[0;1;38;2;241;245;249;48;2;15;23;42m/);
  assert.match(encode(a, "ansi256"), /38;5;\d+;48;5;\d+m/);
  assert.match(encode(a, "html"), /<pre class="surface-term"/);
  assert.equal(diffAnsi(a, a), "");
  const moved = fixture();
  moved.texts[3] = { ...moved.texts[3], t: "SLOT" };
  const b = rasterize(moved, { cols: 20, rows: 8 }).frame;
  const diff = diffAnsi(a, b);
  assert.equal((diff.match(/\x1b\[\d+;1H/g) ?? []).length, 1);
  assert.match(diff, /\x1b\[6;1H/);
});

// ---------------------------------------------------------------------------
// Pass 2: paint order, pins, rhythm, labels, diff, hit-map

const WHITE = [241, 245, 249, 1];
const lines = frame => toText(frame).split("\n");

/** A v1 IR: every box/text/target carries a paint order `o`. */
function ir1({ width = 160, height = 128, vh = 128, boxes = [], texts = [], targets = [], pins = [], clips = [], raster = null } = {}) {
  return {
    schema: "jai.surface-term.ir.v1",
    source: "fixture",
    title: "fixture",
    viewport: { width, height: vh },
    cell: { w: 8, h: 16 },
    cellify: true,
    page: { width, height, bg: [2, 6, 23], vh },
    clips,
    pins,
    boxes,
    texts,
    targets,
    raster,
  };
}

const box = (r, o, extra = {}) => ({ r, c: -1, bg: [15, 23, 42, 1], b: null, rad: 0, n: [o, o], o, ...extra });
const text = (r, t, o, extra = {}) => ({ r, t, fg: WHITE, c: -1, n: o, o, ...extra });

test("paint order: a later opaque box hides the text under it; the rest stays", () => {
  const ir = ir1({
    boxes: [box([48, 0, 64, 16], 5, { bg: [12, 74, 110, 1] })],
    texts: [text([0, 0, 160, 16], "A".repeat(20), 1), text([56, 0, 24, 16], "POP", 6)],
  });
  const { frame, labels } = rasterize(ir, { cols: 20, rows: 4, mode: "cells" });
  const row = lines(frame)[0];
  assert.equal(row.slice(0, 6), "AAAAAA");
  assert.equal(row.slice(7, 10), "POP");
  assert.equal(row.slice(14), "AAAAAA");
  assert.equal(row.slice(10, 14), "    ");
  const para = labels.find(l => l.t.startsWith("AAA"));
  assert.equal(para.occ, 8);
  assert.equal(para.shown, "A".repeat(12));
});

test("paint order: text with a negative z-index under its parent background is hidden", () => {
  const ir = ir1({
    boxes: [box([0, 0, 160, 32], 2)],
    texts: [text([0, 0, 64, 16], "HIDDEN", 1), text([0, 16, 64, 16], "SHOWN", 3)],
  });
  const { frame, labels } = rasterize(ir, { cols: 20, rows: 4, mode: "cells" });
  assert.doesNotMatch(toText(frame), /HIDDEN/);
  assert.match(toText(frame), /SHOWN/);
  const hidden = labels.find(l => l.t === "HIDDEN");
  assert.equal(hidden.w, 0);
  assert.ok(hidden.occ > 0);
});

test("IR v0 (no paint order) keeps text above every box", () => {
  const v0 = fixture({ boxes: [{ r: [0, 0, 160, 16], c: -1, bg: [12, 74, 110, 1], b: null, rad: 0 }], texts: [{ r: [0, 0, 48, 16], t: "ABOVE", fg: WHITE, c: -1 }] });
  const { frame, meta } = rasterize(v0, { cols: 20, rows: 2, mode: "cells" });
  assert.equal(meta.ordered, false);
  assert.match(lines(frame)[0], /^ABOVE/);
});

test("a translucent overlay tints the text it covers but keeps it", () => {
  const plain = ir1({ texts: [text([0, 16, 64, 16], "DIMMED", 1)] });
  const dimmed = ir1({ boxes: [box([0, 0, 160, 128], 10, { bg: [0, 0, 0, 0.6] })], texts: [text([0, 16, 64, 16], "DIMMED", 1)] });
  const a = rasterize(plain, { cols: 20, rows: 8, mode: "cells" });
  const b = rasterize(dimmed, { cols: 20, rows: 8, mode: "cells" });
  assert.match(lines(b.frame)[1], /DIMMED/);
  const i = 1 * 20 + 0;
  assert.ok(b.frame.fgAt(i)[0] < a.frame.fgAt(i)[0] * 0.6);
  assert.ok(b.labels[0].cr < a.labels[0].cr);
});

function stickyIr() {
  const texts = [text([0, 0, 32, 16], "HEAD", 51, { p: 0 })];
  for (let k = 1; k < 40; k++) texts.push(text([0, 16 * k, 24, 16], `L${String(k).padStart(2, "0")}`, k));
  return ir1({
    height: 640,
    pins: [{ k: "sticky", r: [0, 0, 160, 16], top: 0, lim: 320 }],
    boxes: [box([0, 0, 160, 16], 50, { p: 0 })],
    texts,
  });
}

test("sticky pins stay at the top while scrolling, until their limit", () => {
  const at = scroll => rasterize(stickyIr(), { cols: 20, rows: 8, mode: "cells", scroll });
  assert.equal(lines(at(0).frame)[0], "HEAD");
  const mid = at(10);
  assert.equal(lines(mid.frame)[0], "HEAD");
  assert.equal(lines(mid.frame)[1], "L11");
  assert.ok(mid.labels.find(l => l.t === "L10").occ > 0);
  // Past the limit (containing block ends at 320px) the header scrolls away.
  assert.equal(lines(at(30).frame)[0], "L30");
});

test("fixed pins ignore scroll; bottom-anchored bars stay on the canvas bottom", () => {
  const texts = [text([0, 112, 24, 16], "BAR", 60, { p: 0 })];
  for (let k = 0; k < 40; k++) texts.push(text([40, 16 * k, 24, 16], `L${String(k).padStart(2, "0")}`, k));
  const ir = ir1({ height: 640, vh: 128, pins: [{ k: "fixed", r: [0, 112, 160, 16] }], boxes: [box([0, 112, 160, 16], 59, { p: 0 })], texts });
  for (const [rows, scroll] of [[8, 0], [8, 12], [12, 5]]) {
    const f = lines(rasterize(ir, { cols: 20, rows, mode: "cells", scroll }).frame);
    assert.match(f[rows - 1], /^BAR/, `rows ${rows} scroll ${scroll}`);
    assert.equal(f.filter(l => l.startsWith("BAR")).length, 1);
  }
  // contain: no pinning, the bar sits at its page position (row 7 of 40)
  const contain = rasterize(ir, { cols: 20, rows: 40, mode: "cells", fit: "contain" });
  assert.match(lines(contain.frame)[7], /^BAR/);
});

test("hybrid paints pinned layers from the DOM over a raster that left them out", () => {
  const w = 20;
  const h = 16;
  const data = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) data.set([120, 20, 20], i * 3);
  const raster = { kind: "chrome", pinsHidden: true, w, h, sw: 8, sh: 8, data: data.toString("base64") };
  const ir = stickyIr();
  ir.page.height = 128;
  const hy = rasterize({ ...ir, raster }, { cols: 20, rows: 8, mode: "hybrid" });
  assert.deepEqual(hy.frame.bgAt(5), [15, 23, 42]); // header box from the DOM
  assert.deepEqual(hy.frame.bgAt(3 * 20 + 5), [120, 20, 20]); // raster elsewhere
  const legacy = rasterize({ ...ir, raster: { ...raster, pinsHidden: undefined } }, { cols: 20, rows: 8, mode: "hybrid" });
  assert.deepEqual(legacy.frame.bgAt(5), [120, 20, 20]);
});

test("borders under a later opaque box are hidden, but never by the box's own children", () => {
  const side = [1, [148, 163, 184, 1], "solid"];
  const card = { r: [0, 0, 160, 80], c: -1, bg: null, b: [side, side, side, side], rad: 0, n: [1, 3], o: 1 };
  const child = { ...box([4, 16, 152, 48], 2), n: [2, 2] };
  const own = rasterize(ir1({ boxes: [card, child] }), { cols: 20, rows: 6, mode: "cells" });
  assert.ok(lines(own.frame).slice(1, 4).every(l => l.startsWith("│") && l.endsWith("│")));
  const cover = { ...box([0, 0, 80, 80], 10), n: [9, 9] };
  const covered = rasterize(ir1({ boxes: [card, child, cover] }), { cols: 20, rows: 6, mode: "cells" });
  const f = lines(covered.frame);
  assert.ok(f.slice(1, 4).every(l => !l.startsWith("│") && l.endsWith("│")));
});

test("snap rhythm: fractional line pitch gives uniform rows; linear does not", () => {
  const gaps = (pitch, rhythm) => {
    const texts = [];
    for (let k = 0; k < 12; k++) texts.push(text([0, 4 + pitch * k, 48, 15], `LINE${k}`, k + 1));
    const { labels } = rasterize(ir1({ height: 400, texts }), { cols: 20, rows: 40, mode: "cells", rhythm });
    const rows = labels.map(l => l.row);
    return rows.slice(1).map((r, i) => r - rows[i]).join("");
  };
  assert.equal(gaps(20, "snap"), "11111111111");
  assert.equal(gaps(24, "snap"), "22222222222");
  assert.match(gaps(20, "linear"), /2/);
  assert.match(gaps(20, "linear"), /1/);
});

test("snap rhythm is stable under sub-pixel jitter and whole-page offsets", () => {
  const render = (shift, rhythm = "snap") => {
    const texts = [];
    for (let k = 0; k < 16; k++) {
      const jitter = ((k * 7919) % 11) / 10 - 0.5; // deterministic, within ±0.5px
      texts.push(text([0, 8 + 16 * k + jitter + shift, 48, 15], `ROW${k}`, k + 1));
    }
    return toText(rasterize(ir1({ width: 96, height: 320, texts }), { cols: 12, rows: 20, mode: "cells", rhythm }).frame);
  };
  const base = render(0);
  assert.equal(base.split("\n").filter(Boolean).length, 16);
  for (const shift of [0.3, 0.45, -0.4]) assert.equal(render(shift), base);
  // rowMap is monotone and invertible
  const M = rowMap([{ y: 10, h: 15 }, { y: 30, h: 15 }, { y: 47, h: 15 }], 16);
  for (const y of [0, 5, 10, 20, 30, 40, 47, 90]) assert.ok(Math.abs(M.inv(M.f(y)) - y) < 1e-9);
  assert.ok(M.f(11) > M.f(10) && M.f(31) > M.f(30));
});

test("snap rhythm gives a divider between lines a row of its own", () => {
  const boxes = [];
  const texts = [];
  for (let k = 0; k < 6; k++) {
    texts.push(text([0, 2 + 21 * k, 48, 15], `DIV${k}`, 2 * k + 1));
    boxes.push(box([0, 20 + 21 * k, 160, 1], 2 * k + 2, { bg: [51, 65, 85, 1] }));
  }
  const snap = lines(rasterize(ir1({ height: 200, boxes, texts }), { cols: 20, rows: 14, mode: "cells" }).frame);
  for (let k = 0; k < 5; k++) {
    assert.match(snap[2 * k], new RegExp(`^DIV${k}`));
    assert.match(snap[2 * k + 1], /^─+$/);
  }
});

test("labels record truncation causes and run collisions", () => {
  const ir = ir1({
    clips: [[0, 32, 40, 16]],
    texts: [text([64, 0, 72, 16], "LONGLABEL", 1), text([96, 0, 32, 16], "NEXT", 2), text([0, 32, 96, 16], "CLIPPEDTEXT", 3, { c: 0 })],
  });
  const { labels, collisions, meta } = rasterize(ir, { cols: 20, rows: 4, mode: "cells" });
  const long = labels.find(l => l.t === "LONGLABEL");
  assert.equal(long.trunc, true);
  assert.equal(long.cause, "neighbor");
  assert.match(long.shown, /…$/);
  assert.deepEqual(collisions.map(c => [c.a, c.b]), [["LONGLABEL", "NEXT"]]);
  const clipped = labels.find(l => l.t === "CLIPPEDTEXT");
  assert.equal(clipped.cause, "clip");
  assert.equal(meta.stats.truncated, 2);
  assert.ok(labels.every(l => l.cr > 10));
});

function diffPair(mutate, opts = { cols: 20, rows: 8, mode: "cells" }) {
  const a = rasterize(fixture(), opts);
  const irB = fixture();
  mutate(irB);
  return { a, b: rasterize(irB, opts) };
}

test("diff: identical renders pass; a newly truncated label fails legibility", () => {
  const same = diffPair(() => {});
  const d0 = diffFrames(same.a, same.b);
  assert.equal(d0.cells.changed, 0);
  assert.equal(d0.regressions.length, 0);
  assert.equal(verdict(d0, "legibility"), 0);
  assert.equal(verdict(d0, "any"), 0);
  const { a, b } = diffPair(ir => {
    ir.clips = [[0, 0, 48, 128]];
    ir.texts[0] = { ...ir.texts[0], c: 0 };
  });
  const d = diffFrames(a, b);
  const trunc = d.regressions.find(g => g.kind === "truncated");
  assert.equal(trunc.t, "OPERATOR");
  assert.equal(trunc.b.cause, "clip");
  assert.equal(verdict(d, "legibility"), 1);
  assert.equal(verdict(d, "none"), 0);
  assert.match(formatReport(d), /truncated\s+"OPERATOR"/);
  assert.match(formatReport(d), /verdict  FAIL/);
});

test("diff: low contrast, covered labels and new collisions are regressions; moves are not", () => {
  const { a, b } = diffPair(ir => {
    ir.texts[1] = { ...ir.texts[1], fg: [40, 50, 70, 1] }; // SYN1 nearly the panel color
    ir.texts[3] = { ...ir.texts[3], r: [16, 96, 40, 16] }; // ROLE moves down a row
  });
  const d = diffFrames(a, b);
  assert.deepEqual(d.regressions.map(g => [g.kind, g.t]), [["lowContrast", "SYN1"]]);
  assert.ok(d.labels.some(l => l.kind === "moved" && l.t === "ROLE"));
  const covered = rasterize(ir1({ boxes: [box([0, 0, 40, 16], 9)], texts: [text([0, 0, 64, 16], "COVERED", 1)] }), { cols: 20, rows: 2, mode: "cells" });
  const open = rasterize(ir1({ texts: [text([0, 0, 64, 16], "COVERED", 1)] }), { cols: 20, rows: 2, mode: "cells" });
  assert.deepEqual(diffFrames(open, covered).regressions.map(g => g.kind), ["covered"]);
  const crowd = rasterize(ir1({ texts: [text([64, 0, 72, 16], "CROWDEDLY", 1), text([96, 0, 32, 16], "PUSH", 2)] }), { cols: 20, rows: 2, mode: "cells" });
  const alone = rasterize(ir1({ texts: [text([0, 0, 72, 16], "CROWDEDLY", 1), text([96, 0, 32, 16], "PUSH", 2)] }), { cols: 20, rows: 2, mode: "cells" });
  assert.ok(diffFrames(alone, crowd).regressions.some(g => g.kind === "collision"));
  assert.equal(diffFrames(crowd, alone).regressions.length, 0);
});

test("diff overlay highlights added, removed and restyled cells", () => {
  const { a, b } = diffPair(ir => {
    ir.texts[3] = { ...ir.texts[3], t: "RO" }; // "LE" removed
    ir.texts.push({ r: [112, 80, 24, 16], t: "NEW", fg: WHITE, c: -1 });
  });
  const d = diffFrames(a, b);
  const at = (r, c) => r * 20 + c;
  const ov = d.overlay;
  assert.equal(ov.ch[at(5, 4)], "L");
  assert.equal(ov.attr[at(5, 4)] & 4, 4); // struck through
  assert.deepEqual(ov.bgAt(at(5, 14)), [21, 128, 61]); // "NEW" added
  assert.equal(d.cells.removed, 2);
  assert.equal(d.cells.added, 3);
  assert.match(toAnsi(ov), /\x1b\[0;9;/);
});

test("frame JSON round-trips and diffs like the IR it came from", () => {
  const r = rasterize(fixture(), { cols: 20, rows: 8, mode: "cells" });
  const back = frameFromJson(JSON.parse(JSON.stringify(frameToJson(r, { source: "fixture" }))));
  assert.equal(toAnsi(back.frame), toAnsi(r.frame));
  assert.deepEqual(back.labels, r.labels);
  assert.equal(diffFrames(r, back).cells.changed, 0);
});

test("surface-term diff CLI exits 0 / 1 / 2 and reports in text and json", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "surface-term-"));
  const cli = path.join(HERE, "surface-term.mjs");
  const a = path.join(dir, "a.ir.json");
  const b = path.join(dir, "b.ir.json");
  const bf = path.join(dir, "b.frame.json");
  fs.writeFileSync(a, JSON.stringify(fixture()));
  const truncated = fixture({ clips: [[0, 0, 48, 128]] });
  truncated.texts[0] = { ...truncated.texts[0], c: 0 };
  fs.writeFileSync(b, JSON.stringify(truncated));
  fs.writeFileSync(bf, JSON.stringify(frameToJson(rasterize(truncated, { cols: 20, rows: 8, mode: "cells" }))));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
  try {
    const same = run("diff", a, a, "--size", "20x8", "--format", "text");
    assert.equal(same.status, 0, same.stderr);
    assert.match(same.stdout, /verdict  PASS/);
    const bad = run("diff", a, b, "--size", "20x8", "--format", "text");
    assert.equal(bad.status, 1, bad.stderr);
    assert.match(bad.stdout, /truncated\s+"OPERATOR"/);
    const viaFrame = run("--diff", a, bf, "--size", "20x8", "--format", "json");
    assert.equal(viaFrame.status, 1, viaFrame.stderr);
    const json = JSON.parse(viaFrame.stdout);
    assert.equal(json.verdict, "fail");
    assert.equal(json.regressions[0].kind, "truncated");
    assert.equal(run("diff", a, b, "--size", "20x8", "--fail-on", "none", "--format", "text").status, 0);
    assert.equal(run("diff", a, "https://example.invalid/").status, 2);
    assert.equal(run("diff", a).status, 2);
    const ansi = run("diff", a, b, "--size", "20x8");
    assert.match(ansi.stdout, /\x1b\[0;1;38;2;255;255;255;48;2;225;29;72m/); // regression marker
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function targetsIr() {
  return ir1({
    width: 160,
    height: 256,
    clips: [[0, 96, 160, 16]],
    boxes: [box([0, 64, 160, 16], 20)],
    texts: [text([8, 16, 32, 16], "Save", 2), text([56, 16, 32, 16], "Docs", 4), text([8, 64, 40, 16], "Cover", 19), text([8, 32, 48, 16], "Ratify", 6)],
    targets: [
      { i: 1, r: [0, 16, 48, 16], c: -1, n: [1, 2], role: "button", name: "Save", tag: "button", s: { focus: true }, o: 1 },
      { i: 2, r: [56, 16, 32, 16], c: -1, n: [3, 4], role: "link", name: "Docs", tag: "a", href: "/docs", o: 3 },
      { i: 3, r: [0, 32, 64, 16], c: -1, n: [5, 6], role: "button", name: "Ratify", tag: "button", s: { disabled: true }, o: 5 },
      { i: 4, r: [0, 64, 64, 16], c: -1, n: [7, 8], role: "button", name: "Covered", tag: "button", o: 7 },
      { i: 5, r: [0, 120, 64, 16], c: 0, n: [9, 9], role: "button", name: "Clipped", tag: "button", o: 9 },
      { i: 6, r: [0, 224, 64, 16], c: -1, n: [10, 10], role: "link", name: "Below", tag: "a", o: 10 },
    ],
  });
}

test("hit-map: targets get cell boxes, label anchors, states and occlusion", () => {
  const { hitmap, meta } = rasterize(targetsIr(), { cols: 20, rows: 8, mode: "cells" });
  const by = i => hitmap.find(e => e.i === i);
  assert.deepEqual(by(1).box, [0, 1, 6, 1]);
  assert.deepEqual(by(1).at, [1, 1]);
  assert.equal(by(1).vis, true);
  assert.deepEqual(by(2).box, [7, 1, 4, 1]);
  assert.equal(by(2).href, "/docs");
  assert.equal(by(3).s.disabled, true);
  assert.equal(by(4).vis, false);
  assert.equal(by(4).why, "occluded");
  assert.equal(by(5).why, "clipped");
  assert.equal(by(6).why, "offscreen");
  assert.equal(meta.stats.targetsVisible, 3);
  const scrolled = rasterize(targetsIr(), { cols: 20, rows: 8, mode: "cells", scroll: 8 });
  assert.equal(scrolled.hitmap.find(e => e.i === 6).vis, true);
});

test("hit-map overlay tags visible targets by index; the table lists them all", () => {
  const r = rasterize(targetsIr(), { cols: 20, rows: 8, mode: "cells" });
  const ov = applyOverlay(r.frame, r.hitmap, { selected: 2 });
  const row = lines(ov)[1];
  assert.match(row, /^ \[1\]e  \[2\]s/);
  assert.deepEqual(ov.bgAt(1 * 20 + 1), [34, 211, 238]); // focused: cyan
  assert.deepEqual(ov.bgAt(1 * 20 + 7), [192, 38, 211]); // selected: fuchsia
  assert.deepEqual(ov.bgAt(2 * 20 + 1), [100, 116, 139]); // disabled: slate
  assert.doesNotMatch(toText(ov), /\[4\]/); // occluded: no tag
  assert.equal(toText(r.frame).includes("[1]"), false); // the frame itself is untouched
  const table = formatHitmap(r.hitmap);
  assert.match(table, /^\[1\] button\s+"Save"\s+col 0\s+row 1\s+6x1\s+focus$/m);
  assert.match(table, /\[4\] button\s+"Covered".*occluded/);
  assert.match(table, /\[6\] link\s+"Below"\s+col 0\s+row 14\s+8x1\s+offscreen/);
  assert.match(table, /3\/6 targets visible/);
});

test("contrast follows WCAG 2", () => {
  assert.equal(Math.round(contrast([0, 0, 0], [255, 255, 255])), 21);
  assert.equal(contrast([118, 118, 118], [255, 255, 255]).toFixed(1), "4.5");
});
