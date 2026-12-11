// surface-terminal / braille-fuse
// --mode braille: one canvas, two layers.
//
//   text layer   the DOM, rasterized in cells mode by lib/raster.mjs:
//                typography, stacking-context borders and rules, pseudo-element
//                content and list markers keep their crisp glyphs and colors.
//   dot layer    a BrailleFramebuffer (../braille-core.mjs) at 2x4 dots per
//                cell: <canvas>, <svg>, <img>, video and CSS background images
//                (their captured pixels, Bayer-dithered) and every
//                <div data-jai-scene="..."> island (rendered by
//                ../braille-plots.mjs into the island's cell rect).
//
// Composite rules, per cell:
//   1. DOM ink (text, rules, borders) always wins over dots.
//   2. A later-painted media box erases dots under it (back-to-front).
//   3. Cells covered by a later-painted opaque DOM box lose their dots.
//   4. Otherwise a lit cell shows its scene text or U+2800 + dot mask, colored
//      from the media's own tint (or the island's CSS color) by luminance, on
//      the DOM background.
// Targets: DOM targets keep [1]..[N]; scene targets (force nodes, sankey
// stages, OHLC candles) follow as [N+1]..; all share one hit-map.
//
// Also: renderSceneFrame() for headless --scene rendering (no DOM, no browser).

import { BrailleFramebuffer, DEFAULT_STATE, clamp01, evidence, frameSha256 } from "../braille-core.mjs";
import { renderScene } from "../braille-plots.mjs";
import { contrast, hex, mix } from "./cells.mjs";
import { Frame, rasterize } from "./raster.mjs";

export const SCENE_FG = [226, 232, 240]; // slate-200: the engine's phosphor white
export const SCENE_BG = [0, 0, 0];
const MEDIA_FALLBACK = [148, 163, 184]; // slate-400

/** Parse a data-jai-scene attribute (JSON or a preset name). */
export function parseSceneAttr(value) {
  const s = String(value ?? "").trim();
  if (!s) throw new Error("empty data-jai-scene");
  return s.startsWith("{") || s.startsWith("[") || s.startsWith('"') ? JSON.parse(s) : s;
}

/** The frame's glyphs as UTF-8 rows (wide-glyph halves skipped). */
export function frameUtf8(frame) {
  const lines = [];
  for (let r = 0; r < frame.rows; r++) {
    let s = "";
    for (let c = 0; c < frame.cols; c++) s += frame.ch[r * frame.cols + c];
    lines.push(s);
  }
  return lines.join("\n");
}

/** { frame_utf8, sha256 } for a Frame: SHA-256("JAI-SURFACE-FRAME-v1\0" + frame_utf8). */
export function frameEvidence(frame) {
  const frame_utf8 = frameUtf8(frame);
  return { frame_utf8, sha256: frameSha256(frame_utf8) };
}

/** Label records (as rasterize() reports them) for the text runs of a framebuffer. */
function runLabels(fb, frame, keep = () => true, extra = {}) {
  const shown = new Map();
  for (let i = 0; i < fb.cellOwner.length; i++) {
    const k = fb.cellOwner[i];
    if (k < 0 || !keep(i)) continue;
    let s = shown.get(k);
    if (!s) shown.set(k, (s = { text: "", idx: [] }));
    s.text += fb.cellText[i];
    s.idx.push(i);
  }
  const out = [];
  fb.runs.forEach((run, k) => {
    if (!run.t) return;
    const s = shown.get(k);
    const rec = { i: -1 - k, t: run.t, shown: s ? s.text.trim() : "", row: s ? Math.floor(s.idx[0] / fb.cols) : run.row, col: s ? s.idx[0] % fb.cols : run.col, w: s ? s.idx.length : 0, cells: run.raw.length, ...extra };
    if (s && s.idx.length < run.written) rec.occ = run.written - s.idx.length;
    if (run.trunc || (s && s.idx.length < run.raw.length && !rec.occ)) {
      rec.trunc = true;
      rec.cause = "clip";
    }
    if (s) {
      const i = s.idx[0];
      rec.fg = hex(frame.fgAt(i));
      rec.bg = hex(frame.bgAt(i));
      rec.cr = Math.round(contrast(frame.fgAt(i), frame.bgAt(i)) * 100) / 100;
    }
    out.push(rec);
  });
  return out;
}

/** Scene targets -> hit-map entries numbered from `start`. */
function sceneHitmap(targets, start, extra = () => ({})) {
  return targets.map((t, k) => ({ i: start + k, ...t, ...extra(t) }));
}

/**
 * Render a scene alone (no DOM): the headless --scene path.
 * @returns {{ frame, meta, labels, hitmap, collisions, fb, evidence, scene }}
 */
export function renderSceneFrame(scene, { cols, rows, state = DEFAULT_STATE, sim = null, fg = SCENE_FG, bg = SCENE_BG } = {}) {
  const fb = new BrailleFramebuffer(cols, rows);
  const st = { ...DEFAULT_STATE, ...state };
  const res = renderScene(fb, scene, st, { sim });
  const frame = new Frame(cols, rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const text = fb.cellText[i];
      const lum = text ? fb.cellTextLum[i] : fb.cellLum(c, r);
      frame.set(i, fb.glyphAt(c, r), mix(bg, fg, clamp01(lum)), bg, 0);
    }
  }
  const labels = runLabels(fb, frame);
  const hitmap = sceneHitmap(res.targets, 1);
  const ev = evidence(fb);
  return {
    frame,
    meta: {
      mode: "scene",
      cols,
      rows,
      title: res.title ?? res.panels[0]?.title ?? "",
      state: { lifecycle: st.lifecycle, fillP: st.fillP, phase: st.phase, yaw: st.yaw, pitch: st.pitch },
      locked: st.fillP === 1,
      panels: res.panels.map(p => ({ type: p.type, title: p.title, cells: p.cells })),
      stats: { labels: labels.length, truncated: labels.filter(l => l.trunc).length, targets: hitmap.length, targetsVisible: hitmap.length },
      sha256: ev.sha256,
      notes: res.notes,
    },
    labels,
    hitmap,
    collisions: [],
    fb,
    evidence: ev,
  };
}

/** Percentile of a sorted array. */
function pct(sorted, q) {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * q)))];
}

/**
 * Captured media pixels -> dot levels. `dots` is { w, h, data: base64 luma bytes }.
 * Polarity follows the page: on a dark page bright pixels are ink, on a light
 * page dark ones. The median (the media's own background) maps to 0, the 98th
 * percentile to 1, so flat fills vanish and strokes/edges carry the dots.
 */
export function mediaInk(dots, darkPage = true) {
  const raw = Buffer.from(dots.data, "base64");
  const v = new Float32Array(raw.length);
  for (let k = 0; k < raw.length; k++) v[k] = darkPage ? raw[k] / 255 : 1 - raw[k] / 255;
  const sorted = Float32Array.from(v).sort();
  let lo = pct(sorted, 0.5);
  let hi = pct(sorted, 0.98);
  if (hi - lo < 0.03) {
    // mostly flat: fall back to the full range
    lo = pct(sorted, 0.02);
    hi = Math.max(lo + 0.03, pct(sorted, 1));
  }
  const span = Math.max(0.06, hi - lo);
  for (let k = 0; k < v.length; k++) v[k] = clamp01((v[k] - lo) / span);
  return { w: dots.w, h: dots.h, v };
}

/**
 * --mode braille: DOM cells + sub-pixel media and scene islands.
 * @param {object} ir    Surface IR (v1; media boxes may carry `dots` and `scene`)
 * @param {object} opts  rasterize() options plus { state, sim }
 */
export function rasterizeBraille(ir, opts = {}) {
  const res = rasterize(ir, { ...opts, mode: "cells", mediaGlyphs: false });
  const { cols, rows } = res.meta;
  const n = cols * rows;
  const { geom } = res;
  const boxes = ir.boxes ?? [];
  const state = { ...DEFAULT_STATE, ...(opts.state ?? {}) };
  const fb = new BrailleFramebuffer(cols, rows);
  const owner = new Int32Array(n).fill(-1); // media box index per cell
  const tint = new Array(n).fill(null);
  const notes = [];
  const sceneTargets = [];
  const darkPage = luma(ir.page?.bg ?? [2, 6, 23]) < 0.5;
  let dotted = 0;
  let islands = 0;
  let placeholders = 0;

  boxes.forEach((box, bi) => {
    if (box.k !== "media") return;
    const vis = geom.visible(box.r, box.c);
    if (!vis) return;
    const [x0, y0, x1, y1] = geom.project(vis, box.p);
    // dot rect [dx0, dx1) x [dy0, dy1) and covering cells
    const dx0 = Math.max(0, Math.round(x0 * 2));
    const dx1 = Math.min(fb.dotW, Math.round(x1 * 2));
    const dy0 = Math.max(0, Math.round(y0 * 4));
    const dy1 = Math.min(fb.dotH, Math.round(y1 * 4));
    if (dx1 <= dx0 || dy1 <= dy0) return;
    const c0 = Math.floor(dx0 / 2);
    const c1 = Math.ceil(dx1 / 2);
    const r0 = Math.floor(dy0 / 4);
    const r1 = Math.ceil(dy1 / 4);
    // Media is opaque: erase what earlier media drew here (dots and scene text).
    fb.clearDotRect(dx0, dy0, dx1 - 1, dy1 - 1);
    for (let r = r0; r < r1; r++) {
      for (let c = c0; c < c1; c++) {
        const i = r * cols + c;
        fb.cellText[i] = "";
        fb.cellOwner[i] = -1;
      }
    }
    const color = box.scene != null ? rgbOf(box.fg) ?? SCENE_FG : box.tint ?? rgbOf(box.fg) ?? MEDIA_FALLBACK;
    if (box.scene != null) {
      // Scene island: rendered into its own (whole-cell) rect.
      const rect = [Math.round(x0), Math.round(y0), Math.max(1, Math.round(x1) - Math.round(x0)), Math.max(1, Math.round(y1) - Math.round(y0))];
      const clipped = [Math.max(0, rect[0]), Math.max(0, rect[1])];
      const cell = [clipped[0], clipped[1], Math.min(cols, rect[0] + rect[2]) - clipped[0], Math.min(rows, rect[1] + rect[3]) - clipped[1]];
      let scene;
      try {
        scene = parseSceneAttr(box.scene);
        const saved = fb.clip;
        fb.clip = [cell[0] * 2, cell[1] * 4, (cell[0] + cell[2]) * 2, (cell[1] + cell[3]) * 4];
        let out;
        try {
          out = renderScene(fb, scene, state, { rect: cell, sim: opts.sim, key: `b${bi}:` });
        } finally {
          fb.clip = saved;
        }
        islands++;
        notes.push(...out.notes.map(m => `scene island ${bi}: ${m}`));
        for (const t of out.targets) sceneTargets.push({ ...t, island: bi, _o: box.o, _box: box });
      } catch (err) {
        notes.push(`scene island ${bi}: ${err.message}`);
        fb.putStr(cell[0], cell[1], `[scene error: ${err.message}]`.slice(0, cell[2]), 0.9, { label: false });
      }
    } else if (box.dots?.data) {
      const ink = mediaInk(box.dots, darkPage);
      const W = dx1 - dx0;
      const H = dy1 - dy0;
      for (let dy = dy0; dy < dy1; dy++) {
        const sy = Math.min(ink.h - 1, Math.floor(((dy - dy0 + 0.5) / H) * ink.h));
        for (let dx = dx0; dx < dx1; dx++) {
          const sx = Math.min(ink.w - 1, Math.floor(((dx - dx0 + 0.5) / W) * ink.w));
          const level = ink.v[sy * ink.w + sx];
          if (level > 0.02) fb.fillBayer(dx, dy, level, clamp01(0.3 + level * 0.7));
        }
      }
      dotted++;
    } else {
      // No pixels captured (IR without --mode braille capture): a light halftone.
      for (let dy = dy0; dy < dy1; dy++) for (let dx = dx0; dx < dx1; dx++) fb.fillBayer(dx, dy, 0.16, 0.45);
      placeholders++;
    }
    for (let r = r0; r < r1; r++) {
      for (let c = c0; c < c1; c++) {
        const i = r * cols + c;
        owner[i] = bi;
        tint[i] = color;
      }
    }
  });

  // Later-painted opaque DOM boxes cover media (and their scene text).
  const covered = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const bi = owner[i];
    if (bi < 0 || !geom.hidden(i, boxes[bi].o ?? -Infinity, boxes[bi])) continue;
    covered[i] = 1;
    const c = i % cols;
    const r = Math.floor(i / cols);
    fb.clearDotRect(c * 2, r * 4, c * 2 + 1, r * 4 + 3);
    fb.cellText[i] = "";
  }

  // Composite onto the DOM frame.
  const frame = res.frame.clone();
  let lit = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (geom.ink[i]) continue;
      const text = fb.cellText[i];
      const mask = text ? 0 : fb.cellMask(c, r);
      if (!text && !mask) continue;
      // "▀" background cells: the dots sit on the mean of both halves.
      const bg = frame.ch[i] === "▀" ? mix(frame.fgAt(i), frame.bgAt(i)) : frame.bgAt(i);
      const lum = text ? fb.cellTextLum[i] : fb.cellLum(c, r);
      const color = tint[i] ?? SCENE_FG;
      frame.set(i, text || String.fromCodePoint(0x2800 + mask), mix(bg, color, clamp01(0.25 + 0.75 * lum)), bg, 0);
      lit++;
    }
  }

  // Labels: DOM labels, then scene text that survived (not under DOM ink or cover).
  const sceneLabels = runLabels(fb, frame, i => !geom.ink[i] && !covered[i], { scene: true });
  // Hit-map: DOM targets [1..N], then scene targets [N+1..].
  const base = res.hitmap.length;
  const hitmap = res.hitmap.concat(
    sceneHitmap(sceneTargets, base + 1, t => {
      const [bc, br, bw, bh] = t.box;
      let hid = 0;
      let all = 0;
      for (let r = Math.max(0, br); r < Math.min(rows, br + bh); r++) {
        for (let c = Math.max(0, bc); c < Math.min(cols, bc + bw); c++) {
          all++;
          if (covered[r * cols + c]) hid++;
        }
      }
      const occ = all ? Math.round((hid / all) * 100) / 100 : 0;
      return { vis: occ < 1, occ, ...(occ >= 1 ? { why: "occluded" } : {}) };
    }).map(({ _o, _box, ...e }) => e),
  );
  const labels = res.labels.concat(sceneLabels);
  const meta = {
    ...res.meta,
    mode: "braille",
    state: { lifecycle: state.lifecycle, fillP: state.fillP, phase: state.phase },
    locked: state.fillP === 1,
    braille: { media: dotted, islands, placeholders, litCells: lit, sceneTargets: sceneTargets.length },
    stats: { ...res.meta.stats, labels: labels.length, targets: hitmap.length, targetsVisible: hitmap.filter(h => h.vis).length },
    notes: [...res.meta.notes, ...notes],
  };
  return { frame, meta, labels, hitmap, collisions: res.collisions, fb };
}

function rgbOf(c) {
  return Array.isArray(c) && c.length >= 3 ? [c[0], c[1], c[2]] : null;
}

function luma(rgb) {
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
}
