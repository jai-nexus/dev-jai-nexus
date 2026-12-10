// node --test portal/scripts/surface-terminal/
// Covers the pure core (raster + encode + cells). Capture needs a browser and
// is exercised manually; see README.md.

import test from "node:test";
import assert from "node:assert/strict";
import { D, L, R, U, displayWidth, lineGlyph, toCells, xterm256 } from "./lib/cells.mjs";
import { parseSize, rasterize } from "./lib/raster.mjs";
import { diffAnsi, encode, toAnsi, toText } from "./lib/encode.mjs";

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
  const contain = rasterize(tall, { cols: 20, rows: 8, fit: "contain" });
  assert.equal(contain.meta.scale, 4);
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
