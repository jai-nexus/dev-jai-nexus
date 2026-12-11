// node --test portal/scripts/surface-terminal/surface-term.capture.test.mjs
// Capture -> rasterize on the local fixtures in fixtures/. Needs Playwright with
// Chromium; every test is skipped when no browser can be launched.

import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { capture, launchBrowser } from "./lib/capture.mjs";
import { rasterize } from "./lib/raster.mjs";
import { toText } from "./lib/encode.mjs";
import { diffFrames } from "./lib/diff.mjs";
import { frameEvidence, rasterizeBraille } from "./lib/braille-fuse.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name, query = "") => pathToFileURL(path.join(HERE, "fixtures", name)).href + query;

let browser = null;
try {
  browser = await launchBrowser();
} catch {}
const skip = browser ? false : "Playwright/Chromium not available";
test.after(() => browser?.close());

const grab = (src, cols = 100, rows = 40, extra = {}) => capture(src, { size: { cols, rows }, raster: null, browser, ...extra });
const render = (ir, opts = {}) => rasterize(ir, { cols: ir.viewport.width / 8, rows: 40, mode: "cells", ...opts });

test("stacking: popovers, z-layers and negative z-index paint in CSS order", { skip }, async () => {
  const ir = await grab(fixture("stacking.html"));
  assert.equal(ir.schema, "jai.surface-term.ir.v1");
  assert.ok(ir.stats.stackingContexts >= 6);
  const { frame, labels } = render(ir);
  const text = toText(frame);
  assert.match(text, /POPOVER ABOVE TEXT/);
  assert.match(text, /HIGHER Z LAYER/);
  assert.doesNotMatch(text, /HIDDEN BEHIND PARENT/);
  assert.match(text, /VISIBLE PARENT TEXT/);
  const para = labels.find(l => l.t.startsWith("OCCLUDED-LEFT"));
  assert.ok(para.occ > 20 && para.w > 20, "paragraph is cut around the popover, not dropped");
  assert.ok(labels.find(l => l.t === "LOWER Z LAYER TEXT").occ > 0);
});

test("stacking: sticky header stays on top while scrolling; modal and dialog cover the page", { skip }, async () => {
  const ir = await grab(fixture("stacking.html"));
  const scrolled = toText(render(ir, { scroll: 60 }).frame).split("\n");
  assert.match(scrolled.slice(0, 2).join("\n"), /STICKY HEADER · OPERATOR/); // 8px padding: text on row 1
  assert.equal(scrolled.filter(l => l.includes("STICKY HEADER")).length, 1);
  const modal = await grab(fixture("stacking.html", "?modal=1"));
  const m = render(modal, { scroll: 30 });
  assert.match(toText(m.frame), /MODAL TITLE/);
  assert.match(toText(m.frame), /Confirm/);
  const dimmed = m.labels.find(l => /^ROW \d\d/.test(l.t) && l.w > 0);
  assert.ok(dimmed.cr < 4, "page text under the backdrop is dimmed");
  const dialog = await grab(fixture("stacking.html", "?dialog=1"));
  assert.equal(dialog.stats.topLayer, 1);
  const d = toText(render(dialog, { scroll: 10 }).frame);
  assert.match(d, /TOP LAYER DIALOG/);
  assert.doesNotMatch(d, /ROW \d\d/, "the opaque ::backdrop hides the page");
});

test("pseudo-elements and list markers render with no dropped prefixes", { skip }, async () => {
  const ir = await grab(fixture("pseudo.html"), 80, 48);
  assert.equal(ir.stats.markers, 14);
  assert.ok(ir.stats.pseudo >= 14);
  const text = toText(render(ir, { rows: 48 }).frame);
  for (const want of [
    "operator / registry / repos",
    "● LIVE",
    "DOCS ↗",
    "[FIXTURE] SYN-0001",
    "Step 1: Frame the problem",
    "Step 3: Challenge it",
    "1.1 Scope",
    "2 Method",
    "• disc item",
    "▪ square item",
    "3. third",
    "10. tenth",
    "11. eleventh",
    "II. roman two",
    "1. rev one",
    "▸ custom marker",
    "→ string marker",
    "“governed change”",
  ]) {
    assert.ok(text.includes(want), `missing ${JSON.stringify(want)}`);
  }
  assert.match(text, /\n {4,}no marker/);
});

test("row rhythm: line pitch stays uniform at every canvas width", { skip }, async () => {
  for (const cols of [64, 124]) {
    const ir = await grab(fixture("rhythm.html"), cols, 64);
    const { labels } = render(ir, { rows: 200 });
    const gaps = prefix => {
      const rows = labels.filter(l => l.t.startsWith(prefix)).map(l => l.row);
      return [...new Set(rows.slice(1).map((r, i) => r - rows[i]))];
    };
    assert.deepEqual(gaps("P20-"), [1], `P20 at ${cols}`);
    assert.deepEqual(gaps("P24-"), [2], `P24 at ${cols}`);
    assert.deepEqual(gaps("DIV-"), [2], `DIV at ${cols}`);
  }
});

test("interactive: targets are indexed with roles, names, states and occlusion", { skip }, async () => {
  const ir = await grab(fixture("interactive.html"), 80, 24, { focus: "textarea" });
  const names = ir.targets.map(t => t.name);
  assert.equal(ir.targets.length, 17);
  assert.deepEqual(ir.targets.map(t => t.i), names.map((_, k) => k + 1));
  assert.deepEqual(names.slice(0, 7), ["Operator", "Work", "Documentation", "Save draft", "Ratify", "Pinned", "Blocked link"]);
  const by = name => ir.targets.find(t => t.name === name);
  assert.equal(by("Ratify").s.disabled, true);
  assert.equal(by("Blocked link").s.disabled, true);
  assert.equal(by("Pinned").s.pressed, true);
  assert.equal(by("Include ratified").s.checked, true);
  assert.equal(by("More options").s.expanded, false);
  assert.equal(by("notes").s.focus, true);
  assert.equal(by("Search").s?.focus, undefined);
  assert.equal(by("Mode").role, "combobox");
  assert.ok(!names.includes("Gone") && !names.includes("Ghost")); // display:none, visibility:hidden
  const { hitmap } = render(ir, { rows: 24 });
  const covered = hitmap.find(e => e.name === "Covered action");
  assert.equal(covered.vis, false);
  assert.equal(covered.why, "occluded");
  assert.equal(hitmap.filter(e => e.vis).length, 16);
});

test("diff on two captures flags the labels a modal covers", { skip }, async () => {
  const a = render(await grab(fixture("stacking.html")), { scroll: 30 });
  const b = render(await grab(fixture("stacking.html", "?modal=1")), { scroll: 30 });
  const d = diffFrames(a, b);
  assert.ok(d.labels.some(l => l.kind === "added" && l.t === "MODAL TITLE"));
  assert.ok(d.regressions.some(g => g.kind === "covered"));
  assert.equal(diffFrames(a, a).regressions.length, 0);
});

test("--mode braille: canvas and svg pixels become dots, data-jai-scene islands render, DOM text and targets stay", { skip }, async () => {
  const ir = await grab(fixture("braille.html"), 100, 24, { dots: true });
  const media = ir.boxes.filter(b => b.k === "media");
  const island = media.find(b => b.scene != null);
  assert.ok(island, "the data-jai-scene element is captured as a scene island");
  assert.equal(JSON.parse(island.scene).type, "force");
  assert.equal(island.dots, undefined, "islands are rendered, not sampled");
  const canvas = media.find(b => b.dots && b.r[2] === 320);
  assert.deepEqual([canvas.dots.w, canvas.dots.h], [80, 48], "sampled at cell.w/2 x cell.h/4 px per dot");
  assert.ok(canvas.tint[2] > canvas.tint[0], "the stroke color (sky) is the tint on a dark page");
  assert.deepEqual(ir.dots.pitch, [4, 4]);

  const res = rasterizeBraille(ir, { cols: 100, rows: 24 });
  const rows = toText(res.frame).split("\n");
  const isDots = ch => ch.codePointAt(0) > 0x2800 && ch.codePointAt(0) <= 0x28ff;
  assert.match(rows.join("\n"), /TELEMETRY · BRAILLE FUSION/);
  assert.match(rows.join("\n"), /Caption under the plots\./);
  assert.doesNotMatch(rows.join("\n"), /fallback text never shown/);
  assert.match(rows.join("\n"), /┌─ MESH ─+┐/);
  // the sine wave: dots in every column band of the canvas outside the badge
  const [c0, r0] = [2, 2];
  let lit = 0;
  for (let r = r0; r < r0 + 12; r++) for (let c = c0; c < c0 + 40; c++) if (isDots(res.frame.ch[r * 100 + c])) lit++;
  assert.ok(lit > 40, `canvas stroke in Braille (${lit} cells)`);
  // the opaque badge erased the dots under it and kept its text
  const badge = rows.findIndex(l => l.includes("COVERED"));
  const bc = rows[badge].indexOf("COVERED");
  for (const r of [badge - 1, badge]) for (let c = bc - 1; c < bc + 9; c++) assert.ok(!isDots(res.frame.ch[r * 100 + c]), `badge cell ${c},${r}`);
  // unified hit-map: DOM button first, then the island's nodes
  assert.deepEqual(res.hitmap.map(e => e.name), ["Refresh", "EDGE", "CORE", "LEDGER"]);
  assert.deepEqual(res.hitmap.map(e => e.i), [1, 2, 3, 4]);
  assert.ok(res.hitmap.every(e => e.vis));
  // a recapture renders the same locked frame
  const again = rasterizeBraille(await grab(fixture("braille.html"), 100, 24, { dots: true }), { cols: 100, rows: 24 });
  assert.equal(frameEvidence(again.frame).sha256, frameEvidence(res.frame).sha256);
  assert.equal(diffFrames(res, again).cells.changed, 0);
});
