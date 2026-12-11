// node --test portal/scripts/surface-terminal/braille.test.mjs
// Pure tests for the Braille world: braille-core (encoding, Bayer dithering,
// lifecycle, evidence lock), braille-plots (scene ingestion and targets),
// lib/braille-fuse (DOM + dots compositing, unified hit-map) and the
// --scene CLI. No browser.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BAYER4, BRAILLE_BITS, BrailleFramebuffer, FRAME_DOMAIN, Lifecycle, bayerOn, evidence, frameSha256, lockedState } from "./braille-core.mjs";
import { PRESETS, normalizeScene, normalizeSankey, presetKey, renderScene } from "./braille-plots.mjs";
import { frameEvidence, mediaInk, rasterizeBraille, renderSceneFrame } from "./lib/braille-fuse.mjs";
import { rasterize } from "./lib/raster.mjs";
import { toText } from "./lib/encode.mjs";
import { diffFrames, verdict } from "./lib/diff.mjs";
import { applyOverlay, formatHitmap } from "./lib/hitmap.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, "surface-term.mjs");
const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", input });
const sha = (scene, state, size = [80, 28]) => renderSceneFrame(scene, { cols: size[0], rows: size[1], state }).evidence.sha256;
const isDots = ch => ch.codePointAt(0) > 0x2800 && ch.codePointAt(0) <= 0x28ff;

// ---------------------------------------------------------------------------
// braille-core

test("BRAILLE_BITS: each of the 8 dots maps to its Unicode bit; a full cell is U+28FF", () => {
  const seen = new Set();
  for (let dy = 0; dy < 4; dy++) {
    for (let dx = 0; dx < 2; dx++) {
      const fb = new BrailleFramebuffer(1, 1);
      fb.writeDot(dx, dy, 1);
      const cp = fb.glyphAt(0, 0).codePointAt(0);
      assert.equal(cp, 0x2800 + BRAILLE_BITS[dy][dx]);
      seen.add(BRAILLE_BITS[dy][dx]);
    }
  }
  assert.equal(seen.size, 8);
  assert.deepEqual([...seen].sort((a, b) => a - b), [1, 2, 4, 8, 16, 32, 64, 128]);
  // dots 1-2-3-7 left column, 4-5-6-8 right column (ISO 11548-1)
  const fb = new BrailleFramebuffer(2, 1);
  for (let y = 0; y < 4; y++) fb.writeDot(0, y, 1);
  for (let y = 0; y < 4; y++) for (let x = 2; x < 4; x++) fb.writeDot(x, y, 1);
  assert.equal(fb.toUnicodeString(), "\u2847\u28ff");
  // dots at or below the 0.12 threshold stay off; text hides dots
  fb.clear();
  fb.writeDot(0, 0, 0.12);
  fb.writeDot(1, 0, 0.13);
  assert.equal(fb.glyphAt(0, 0), "\u2808");
  fb.putStr(0, 0, "A");
  assert.equal(fb.toUnicodeString(), "A\u2800");
});

test("BAYER4: ordered dithering lights level*16 of every 4x4 tile, monotonically", () => {
  assert.deepEqual([...BAYER4].sort((a, b) => a - b), [...Array(16).keys()]);
  let prev = new Set();
  for (let k = 0; k <= 16; k++) {
    const level = k / 16;
    const on = new Set();
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) if (bayerOn(x, y, level)) on.add(y * 4 + x);
    assert.equal(on.size, k <= 0 ? 0 : k, `level ${k}/16`);
    for (const i of prev) assert.ok(on.has(i), "a dot lit at a lower level stays lit");
    // tiles repeat every 4 dots
    assert.equal(bayerOn(5, 6, level), bayerOn(1, 2, level));
    prev = on;
  }
  assert.equal(bayerOn(0, 0, 0.02), false, "levels <= 0.02 never light");
  const fb = new BrailleFramebuffer(2, 1);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) fb.fillBayer(x, y, 0.5);
  let lit = 0;
  for (const v of fb.dotLum) if (v > 0.12) lit++;
  assert.equal(lit, 8);
  assert.ok(Math.abs(fb.dotLum.find(v => v > 0) - (0.28 + 0.5 * 0.68)) < 1e-6, "default dot luminance follows the engine");
});

test("lines, occlusion and frames: Bresenham endpoints, clearDotRect, drawCellFrame titles", () => {
  const fb = new BrailleFramebuffer(10, 4);
  fb.drawLine(0, 0, 19, 15, 1);
  assert.ok(fb.dotLum[0] === 1 && fb.dotLum[15 * fb.dotW + 19] === 1);
  fb.clearDotRect(0, 0, 9, 7);
  assert.equal(fb.cellMask(0, 0) | fb.cellMask(4, 1), 0);
  assert.ok(fb.cellMask(9, 3) > 0);
  fb.clear();
  fb.drawCellFrame(0, 0, 10, 4, "PANEL TITLE");
  const rows = fb.toUnicodeString().split("\n");
  assert.equal(rows[0], "┌─ PANEL─┐", "titles are clipped to the frame");
  assert.equal(rows[3], "└────────┘");
  assert.equal(fb.runs.length, 1, "borders are not labels; the title is");
  assert.equal(fb.runs[0].t, "PANEL TITLE", "the run keeps its source text");
  assert.equal(fb.runs[0].written, 5);
  assert.equal(fb.runs[0].trunc, true, "and reports the clip");
});

test("lifecycle: stop() resolves in 280ms to STANDBY (fillP 1, phase frozen); think() wakes in 200ms", () => {
  const life = new Lifecycle({ speed: 1, autoOrbit: true });
  let t = 0;
  for (let k = 0; k < 10; k++) life.tick(16, (t += 16));
  assert.equal(life.lifecycle, "THINKING");
  assert.ok(life.phase > 0.1);
  const yaw0 = life.yaw;
  assert.ok(yaw0 > 0.68, "auto-orbit turns while thinking");
  life.stop(t);
  life.tick(16, (t += 16));
  assert.equal(life.lifecycle, "FILLING");
  assert.ok(life.fillP > 0 && life.fillP < 1);
  for (let k = 0; k < 20; k++) life.tick(16, (t += 16));
  assert.equal(life.lifecycle, "STANDBY");
  assert.equal(life.fillP, 1);
  const frozen = life.state();
  for (let k = 0; k < 10; k++) life.tick(16, (t += 16));
  assert.equal(life.phase, frozen.phase);
  assert.equal(life.yaw, frozen.yaw);
  life.think(t);
  life.tick(16, (t += 16));
  assert.equal(life.lifecycle, "WAKING");
  for (let k = 0; k < 15; k++) life.tick(16, (t += 16));
  assert.equal(life.lifecycle, "THINKING");
  assert.equal(life.fillP, 0);
  assert.deepEqual(lockedState({ phase: 3 }), { lifecycle: "STANDBY", fillP: 1, phase: 3, yaw: 0.68, pitch: 0.48 });
});

test("evidence: sha256 = SHA-256('JAI-SURFACE-FRAME-v1\\0' + frame_utf8)", () => {
  const fb = new BrailleFramebuffer(4, 2);
  fb.drawLine(0, 0, 7, 7, 1);
  const ev = evidence(fb);
  assert.equal(FRAME_DOMAIN, "JAI-SURFACE-FRAME-v1\u0000");
  assert.equal(ev.frame_utf8, fb.toUnicodeString());
  assert.equal(ev.sha256, createHash("sha256").update("JAI-SURFACE-FRAME-v1\u0000" + ev.frame_utf8, "utf8").digest("hex"));
  assert.equal(frameSha256(ev.frame_utf8), ev.sha256);
  assert.notEqual(ev.sha256, createHash("sha256").update(ev.frame_utf8, "utf8").digest("hex"), "the domain prefix is part of the hash");
});

// ---------------------------------------------------------------------------
// fillP = 1 evidence lock

test("fillP = 1 locks every live micro-pulse: ohlc/sankey/force/radar/lissajous frames are phase-independent", () => {
  for (const scene of ["ohlc", "finance", "sankey", "force", "radar", "regress", "violin"]) {
    const a = sha(scene, lockedState({ phase: 0 }));
    const b = sha(scene, lockedState({ phase: 1.7 }));
    const c = sha(scene, lockedState({ phase: 42.25 }));
    assert.equal(a, b, `${scene} locked frame changed with phase`);
    assert.equal(a, c, `${scene} locked frame changed with phase`);
  }
  // FFT jitter is zero when locked; the Lissajous curves themselves are phase art.
  const live = st => renderSceneFrame("lissajous", { cols: 80, rows: 28, state: st }).frame.ch;
  assert.notDeepEqual(live({ fillP: 0, phase: 0.3 }), live({ fillP: 0, phase: 0.31 }));
});

test("fillP < 1 animates: the live candle ticks, packets travel; a locked frame is byte-stable across renders", () => {
  assert.notEqual(sha("ohlc", { fillP: 0, lifecycle: "THINKING", phase: 0.2 }), sha("ohlc", { fillP: 0, lifecycle: "THINKING", phase: 0.6 }));
  assert.notEqual(sha("sankey", { fillP: 0, lifecycle: "THINKING", phase: 0.2 }), sha("sankey", lockedState({ phase: 0.2 })));
  assert.notEqual(sha("force", { fillP: 0, lifecycle: "THINKING", phase: 0.2 }), sha("force", lockedState({ phase: 0.2 })));
  for (const name of Object.keys(PRESETS)) {
    const st = lockedState({ phase: 0.9 });
    assert.equal(sha(name, st), sha(name, st), `${name} is not deterministic`);
  }
  // frame text and the framebuffer agree, so either side can be hashed
  const res = renderSceneFrame("bento", { cols: 90, rows: 30, state: lockedState() });
  assert.equal(frameEvidence(res.frame).sha256, res.evidence.sha256);
});

// ---------------------------------------------------------------------------
// scene ingestion

test("custom force topology: ids, edges by name or index, pinned nodes, one target per node", () => {
  const scene = {
    type: "force",
    title: "REPO GRAPH",
    nodes: [{ id: "api", x: 0.2, y: 0.5, fixed: true }, "web", { id: "db", label: "postgres" }, "queue"],
    edges: [["api", "web"], { source: "api", target: "db" }, [0, 3]],
  };
  const res = renderSceneFrame(scene, { cols: 80, rows: 26, state: lockedState() });
  assert.deepEqual(res.hitmap.map(e => [e.i, e.role, e.name]), [[1, "node", "api"], [2, "node", "web"], [3, "node", "postgres"], [4, "node", "queue"]]);
  const api = res.hitmap[0];
  assert.deepEqual([api.data.x, api.data.y], [0.2, 0.5], "fixed nodes keep their position");
  assert.equal(api.data.degree, 3);
  const text = toText(res.frame);
  for (const name of ["REPO GRAPH", "api", "web", "postgres", "queue"]) assert.ok(text.includes(name), name);
  for (const e of res.hitmap) assert.ok(e.box[2] >= 1 && e.box[3] >= 1 && e.vis);
  assert.throws(() => renderSceneFrame({ type: "force", nodes: ["a"], edges: [["a", "b"]] }, { cols: 40, rows: 12 }), /unknown node "b"/);
});

test("custom sankey: named stages and flows; values scale to the panel; bad flows are rejected", () => {
  const scene = {
    type: "sankey",
    stages: [["ingest", "batch"], ["router"], ["verified", "quarantine"]],
    flows: [
      { source: "ingest", target: "router", value: 60 },
      { source: "batch", target: "router", value: 40 },
      { source: "router", target: "verified", value: 90 },
      { source: "router", target: "quarantine", value: 10 },
    ],
  };
  const { stages, flows } = normalizeSankey(scene);
  assert.deepEqual(stages.map(s => s.map(n => n.value)), [[60, 40], [100], [90, 10]]);
  assert.ok(Math.abs(stages[1][0].h - 0.9) < 1e-9, "the fullest stage fills 90% of the height");
  assert.deepEqual(flows.map(f => [f.s, f.a, f.b]), [[0, 0, 0], [0, 1, 0], [1, 0, 0], [1, 0, 1]]);
  const res = renderSceneFrame(scene, { cols: 90, rows: 24, state: lockedState() });
  assert.deepEqual(res.hitmap.map(e => e.name), ["ingest", "batch", "router", "verified", "quarantine"]);
  assert.deepEqual(res.hitmap.map(e => e.data.stage), [0, 0, 1, 2, 2]);
  assert.ok(res.hitmap.find(e => e.name === "verified").box[3] > res.hitmap.find(e => e.name === "quarantine").box[3]);
  assert.throws(() => normalizeSankey({ stages: [["a"], ["b"], ["c"]], flows: [{ source: "a", target: "c" }] }), /adjacent stages/);
});

test("custom ohlc: candle arrays and objects, HUD from the data, latest + hovered candle targets, seeded synthesis", () => {
  const candles = [[100, 104, 99, 103, 10], { o: 103, h: 106, l: 101, c: 102, v: 12 }, { open: 102, high: 103, low: 95, close: 96.5, vol: 30, t: "T3" }];
  const res = renderSceneFrame({ type: "ohlc", candles }, { cols: 80, rows: 20, state: lockedState() });
  assert.match(toText(res.frame), /O:102\.00 {2}H:103\.00 {2}L:95\.00 {2}C:96\.50 {2}VOL:30/);
  assert.equal(res.hitmap.length, 1);
  assert.deepEqual(res.hitmap[0].data, { index: 2, open: 102, high: 103, low: 95, close: 96.5, vol: 30, t: "T3" });
  // hover the first candle: crosshair + HUD switch + a second (selected) target
  const first = renderSceneFrame({ type: "ohlc", candles }, { cols: 80, rows: 20, state: lockedState({ hover: [14, 10] }) });
  assert.match(toText(first.frame), /C:103\.00/);
  assert.equal(first.hitmap.length, 2);
  assert.equal(first.hitmap[1].name, "hovered C:103.00");
  assert.equal(first.hitmap[1].s.selected, true);
  // { seed, count }: deterministic, seed-dependent
  const a = sha({ type: "ohlc", seed: 7, count: 40 }, lockedState());
  assert.equal(a, sha({ type: "ohlc", seed: 7, count: 40 }, lockedState()));
  assert.notEqual(a, sha({ type: "ohlc", seed: 8, count: 40 }, lockedState()));
  assert.throws(() => renderSceneFrame({ type: "ohlc", candles: [[1, 2, "x", 1]] }, { cols: 40, rows: 12 }), /candles\[0\]\.low must be a number/);
});

test("scene forms: presets, aliases, single panels, panel layouts with `at`, and errors", () => {
  assert.equal(presetKey("SURFACE3D::LOSS"), "loss");
  assert.equal(presetKey("JAI::TERMINAL::TOPOLOGY::FORCE"), "force");
  assert.equal(presetKey("overview"), "bento");
  assert.throws(() => presetKey("nope"), /unknown scene preset/);
  assert.equal(normalizeScene("finance").panels.length, 3);
  assert.equal(normalizeScene({ preset: "radar", values: [0.5, 0.5, 0.5] }).panels[1].values.length, 3);
  assert.throws(() => normalizeScene({ panels: [{ type: "pie" }] }), /panels\[0\]\.type must be one of/);
  const fb = new BrailleFramebuffer(60, 20);
  const out = renderScene(fb, { title: "MIX", panels: [{ type: "violin" }, { type: "radar", at: [0, 0.5, 1, 0.5] }] }, lockedState());
  assert.equal(out.panels.length, 2);
  const [v, r] = out.panels;
  assert.ok(v.cells[1] + v.cells[3] <= r.cells[1], "auto panels tile the band the fixed panel leaves free");
  assert.equal(fb.toUnicodeString().split("\n")[0].trim().replace(/\u2800/g, ""), "MIX");
  for (const t of ["surface3d", "pulsar", "lorenz", "lissajous", "macd", "depth", "bento"]) {
    assert.doesNotThrow(() => renderSceneFrame({ type: t }, { cols: 60, rows: 20 }), t);
  }
});

// ---------------------------------------------------------------------------
// --mode braille: DOM + dots

function brailleIr() {
  const dw = 20;
  const dh = 16;
  const luma = Buffer.alloc(dw * dh);
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) luma[y * dw + x] = Math.abs(x - y * 1.25) < 1.2 ? 240 : 20;
  return {
    schema: "jai.surface-term.ir.v1",
    source: "fixture",
    title: "braille",
    viewport: { width: 320, height: 192 },
    cell: { w: 8, h: 16 },
    cellify: true,
    page: { width: 320, height: 192, bg: [2, 6, 23] },
    clips: [],
    pins: [],
    boxes: [
      { r: [8, 32, 80, 64], c: -1, bg: null, b: null, rad: 0, n: [2, 2], o: 1, k: "media", fg: [125, 211, 252, 1], tint: [125, 211, 252], dots: { w: dw, h: dh, data: luma.toString("base64") } },
      {
        r: [104, 16, 200, 160], c: -1, bg: null, b: null, rad: 0, n: [3, 3], o: 2, k: "media", fg: [134, 239, 172, 1],
        scene: JSON.stringify({ type: "force", title: "MESH", nodes: ["A", "B", "C"], edges: [["A", "B"], ["B", "C"]] }),
      },
      { r: [240, 112, 64, 48], c: -1, bg: [30, 41, 59, 1], b: null, rad: 0, n: [9, 9], o: 5 },
    ],
    texts: [
      { r: [8, 0, 72, 16], t: "TELEMETRY", fg: [241, 245, 249, 1], c: -1, o: 3, n: [4, 4] },
      { r: [40, 64, 40, 16], t: "OVER", fg: [241, 245, 249, 1], c: -1, o: 6, n: [8, 8] },
    ],
    targets: [{ i: 1, role: "button", name: "Run", tag: "button", r: [8, 160, 48, 16], c: -1, o: 4, n: [5, 5] }],
    raster: null,
  };
}

test("--mode braille composites DOM text over canvas dots and scene islands; opaque boxes erase dots", () => {
  const ir = brailleIr();
  const res = rasterizeBraille(ir, { cols: 40, rows: 12 });
  const rows = toText(res.frame).split("\n");
  assert.equal(res.meta.mode, "braille");
  assert.deepEqual(res.meta.braille, { media: 1, islands: 1, placeholders: 0, litCells: res.meta.braille.litCells, sceneTargets: 3 });
  assert.match(rows[0], /TELEMETRY/);
  // canvas: a diagonal stroke as dots in cols 1..10, rows 2..5, DOM text "OVER" intact on top
  const canvasCells = [];
  for (let r = 2; r < 6; r++) for (let c = 1; c < 11; c++) canvasCells.push(res.frame.ch[r * 40 + c]);
  assert.ok(canvasCells.filter(isDots).length >= 8, "the stroke is drawn in Braille");
  assert.equal(rows[4].slice(5, 9), "OVER", "DOM ink wins over dots");
  // the stroke is tinted with the media's own color on the DOM background
  const lit = res.frame.ch.findIndex(isDots);
  assert.deepEqual(res.frame.bgAt(lit), [2, 6, 23]);
  assert.ok(res.frame.fgAt(lit)[2] > res.frame.fgAt(lit)[0], "sky-tinted dots");
  // island: frame and title, nodes labelled
  assert.match(rows[1], /┌─ MESH ─+┐/);
  // the opaque box (cols 30..37, rows 7..9) is free of dots and island text
  for (let r = 7; r < 10; r++) for (let c = 30; c < 38; c++) assert.ok(!isDots(res.frame.ch[r * 40 + c]) && !/[│┘─]/.test(res.frame.ch[r * 40 + c]), `cell ${c},${r}`);
  // cells mode on the same IR keeps the old placeholders; braille drops them
  assert.match(toText(rasterize(ir, { cols: 40, rows: 12, mode: "cells" }).frame), /░/);
  assert.doesNotMatch(rows.join("\n"), /░/);
  // deterministic and hashable
  assert.equal(frameEvidence(res.frame).sha256, frameEvidence(rasterizeBraille(ir, { cols: 40, rows: 12 }).frame).sha256);
});

test("unified hit-map: DOM targets [1..N], then scene targets [N+1..]; overlay tags and table cover both", () => {
  const res = rasterizeBraille(brailleIr(), { cols: 40, rows: 12 });
  assert.deepEqual(res.hitmap.map(e => [e.i, e.role, e.name]), [[1, "button", "Run"], [2, "node", "A"], [3, "node", "B"], [4, "node", "C"]]);
  for (const e of res.hitmap.slice(1)) {
    assert.equal(e.tag, "scene:force");
    assert.ok(e.box[0] >= 13 && e.box[0] + e.box[2] <= 38, "scene targets sit inside the island");
  }
  const tagged = toText(applyOverlay(res.frame, res.hitmap, { selected: 3 }));
  for (const n of [1, 2, 3, 4]) assert.ok(tagged.includes(`[${n}]`), `tag [${n}]`);
  const table = formatHitmap(res.hitmap);
  assert.match(table, /\[4\] node {7}"C"/);
  assert.match(table, /4\/4 targets visible/);
  // scene labels are reported next to DOM labels
  assert.ok(res.labels.some(l => l.t === "TELEMETRY" && !l.scene));
  assert.ok(res.labels.some(l => l.t === "MESH" && l.scene && l.w === 4));
  // a scene node under an opaque box is reported covered
  const ir = brailleIr();
  ir.boxes.push({ r: [104, 16, 200, 160], c: -1, bg: [15, 23, 42, 1], b: null, rad: 0, n: [10, 10], o: 7 });
  const hidden = rasterizeBraille(ir, { cols: 40, rows: 12 });
  assert.ok(hidden.hitmap.slice(1).every(e => !e.vis && e.why === "occluded"));
});

test("media ink follows page polarity and drops flat fills", () => {
  const data = Buffer.from([20, 20, 20, 20, 20, 20, 200, 240]).toString("base64");
  const dark = mediaInk({ w: 4, h: 2, data }, true);
  assert.equal(dark.v[0], 0);
  assert.equal(dark.v[7], 1);
  assert.ok(dark.v[6] > 0.5);
  const light = mediaInk({ w: 4, h: 2, data: Buffer.from([235, 235, 235, 235, 235, 235, 55, 15]).toString("base64") }, false);
  assert.equal(light.v[0], 0);
  assert.equal(light.v[7], 1);
});

// ---------------------------------------------------------------------------
// diff on locked frames

test("surface:diff on locked Braille frames: identical locks pass; data changes are dots, not text", () => {
  const st = lockedState();
  const size = { cols: 80, rows: 24, state: st };
  const a = renderSceneFrame("sankey", size);
  const same = diffFrames(a, renderSceneFrame("sankey", { ...size, state: lockedState({ phase: 9 }) }));
  assert.equal(same.cells.changed, 0);
  assert.equal(verdict(same, "any"), 0);
  // move flow volume: ribbons change, every label stays
  const custom = { type: "sankey", stages: [["a", "b"], ["c", "d"]], flows: [[0, 0, 0, 0.3], [0, 1, 1, 0.3]] };
  const changed = structuredClone(custom);
  changed.flows[0][3] = 0.15;
  const d = diffFrames(renderSceneFrame(custom, size), renderSceneFrame(changed, size));
  assert.ok(d.cells.dots > 0);
  assert.equal(d.regressions.length, 0);
  assert.equal(verdict(d), 0);
  assert.equal(verdict(d, "any"), 1);
  // dropping a node removes its label
  const fewer = renderSceneFrame({ type: "force", nodes: ["x", "y"], edges: [["x", "y"]] }, size);
  const more = renderSceneFrame({ type: "force", nodes: ["x", "y", "z"], edges: [["x", "y"], ["y", "z"]] }, size);
  assert.ok(diffFrames(more, fewer).labels.some(l => l.kind === "removed" && l.t === "z"));
});

// ---------------------------------------------------------------------------
// CLI: --scene (headless, no Playwright)

test("CLI --scene: presets, files and stdin render without a browser; evidence is locked and stable", () => {
  const ev1 = run(["--scene", "force", "--size", "64x20", "--format", "evidence"]);
  assert.equal(ev1.status, 0, ev1.stderr);
  const e1 = JSON.parse(ev1.stdout);
  assert.equal(e1.locked, true);
  assert.equal(e1.state.fillP, 1);
  assert.equal(e1.sha256, frameSha256(e1.frame_utf8));
  const e2 = JSON.parse(run(["--scene", "force", "--size", "64x20", "--format", "evidence", "--phase", "5"]).stdout);
  assert.equal(e2.sha256, e1.sha256, "locked force frames ignore phase");
  const live = JSON.parse(run(["--scene", "force", "--size", "64x20", "--format", "evidence", "--fill", "0", "--phase", "0.4"]).stdout);
  assert.notEqual(live.sha256, e1.sha256);
  assert.equal(live.locked, false);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "braille-"));
  const file = path.join(dir, "ci.scene.json");
  fs.writeFileSync(file, JSON.stringify({ type: "sankey", stages: [["src"], ["dst"]], flows: [{ source: "src", target: "dst", value: 1 }] }));
  const hm = run(["--scene", file, "--size", "60x16", "--format", "hitmap"]);
  assert.equal(hm.status, 0, hm.stderr);
  assert.match(hm.stdout, /\[1\] stage +"src"/);
  // stdin NDJSON: the last line wins
  const nd = [JSON.stringify({ type: "force", nodes: ["one"] }), JSON.stringify({ type: "force", nodes: ["two", "three"], edges: [["two", "three"]] })].join("\n");
  const viaStdin = run(["--scene", "-", "--size", "60x16", "--format", "hitmap"], nd);
  assert.equal(viaStdin.status, 0, viaStdin.stderr);
  assert.match(viaStdin.stdout, /"two"[\s\S]*"three"/);
  assert.doesNotMatch(viaStdin.stdout, /"one"/);
  const txt = run(["--scene", "finance", "--size", "70x24", "--format", "text", "--interactive"]);
  assert.match(txt.stdout, /\[1\]/);
  assert.match(txt.stdout, /candle +"latest C:/);
  const bad = run(["--scene", "nope"]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /unknown scene preset "nope"/);

  // diff two scene files: locked frames; a removed node is a label change
  const a = path.join(dir, "a.json");
  const b = path.join(dir, "b.json");
  fs.writeFileSync(a, JSON.stringify({ type: "force", nodes: ["x", "y", "z"], edges: [["x", "y"], ["y", "z"]] }));
  fs.writeFileSync(b, JSON.stringify({ type: "force", nodes: ["x", "y", "z"], edges: [["x", "y"], ["y", "z"]] }));
  const same = run(["diff", a, b, "--fail-on", "any", "--format", "text", "--size", "60x18"]);
  assert.equal(same.status, 0, same.stdout + same.stderr);
  fs.writeFileSync(b, JSON.stringify({ type: "force", nodes: ["x", "y"], edges: [["x", "y"]] }));
  const changed = run(["diff", a, b, "--fail-on", "any", "--format", "json", "--size", "60x18"]);
  assert.equal(changed.status, 1);
  const report = JSON.parse(changed.stdout);
  assert.ok(report.cells.dots > 0);
  assert.ok(report.labels.some(l => l.kind === "removed" && l.t === "z"));
  fs.rmSync(dir, { recursive: true, force: true });
});
