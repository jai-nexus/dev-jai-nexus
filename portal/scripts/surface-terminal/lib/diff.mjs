// surface-terminal / diff
// Deterministic structural diff of two rendered frames (normally `cells`
// mode). Pure Node, no browser. Compares
//   - cells: added / removed / replaced glyphs, box-drawing changes, color and
//     attribute shifts, grouped into rectangular regions;
//   - labels (what each source text became on the canvas): added, removed,
//     moved, recolored, and the legibility regressions below;
//   - collisions: runs truncated by a neighboring run.
// Braille sub-pixel cells (U+2801..U+28FF) count as "dots" changes, never as
// text, so a moving plot does not read as added/removed text.
// Legibility regressions: a label newly truncated ("…"), newly hidden
// (dropped or covered by an overlay), newly below 3:1 contrast, or a new
// collision. `surface-term diff` exits non-zero on them.

import { dist, mix } from "./cells.mjs";

export const DIFF_SCHEMA = "jai.surface-term.diff.v0";
export const FAIL_ON = ["legibility", "any", "none"];
export const LOW_CONTRAST = 3;
const COLOR_SHIFT = 24; // summed channel distance that counts as a color change
const REGRESSIONS = new Set(["truncated", "dropped", "covered", "lowContrast", "collision"]);

const HL = {
  added: { fg: [220, 252, 231], bg: [21, 128, 61] },
  removed: { fg: [254, 202, 202], bg: [153, 27, 27] },
  replaced: { fg: [254, 243, 199], bg: [180, 83, 9] },
  line: { fg: [191, 219, 254], bg: [29, 78, 216] },
  dots: { fg: [204, 251, 241], bg: [15, 118, 110] },
  regression: { fg: [255, 255, 255], bg: [225, 29, 72] },
  style: [126, 34, 206],
};

function kindOf(ch) {
  if (ch === " " || ch === "▀" || ch === "" || ch === "\u2800" || ch == null) return "blank";
  const cp = ch.codePointAt(0);
  if (cp >= 0x2500 && cp <= 0x257f) return "line";
  if (cp > 0x2800 && cp <= 0x28ff) return "dots"; // Braille sub-pixels (--mode braille, scenes)
  return "text";
}

/** Key labels by text plus occurrence, in reading order. */
function keyed(labels) {
  const seen = new Map();
  const out = new Map();
  for (const l of [...labels].sort((a, b) => a.row - b.row || a.col - b.col)) {
    const n = seen.get(l.t) ?? 0;
    seen.set(l.t, n + 1);
    out.set(`${l.t}\u0000${n}`, l);
  }
  return out;
}

function hexDist(a, b) {
  if (!a || !b) return 0;
  const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  return dist(p(a), p(b));
}

/** Group changed cells into connected regions (8-neighborhood). */
function regionsOf(changed, cols, rows) {
  const seen = new Uint8Array(cols * rows);
  const out = [];
  for (let s = 0; s < cols * rows; s++) {
    if (!changed[s] || seen[s]) continue;
    const stack = [s];
    seen[s] = 1;
    let c0 = cols;
    let c1 = -1;
    let r0 = rows;
    let r1 = -1;
    const kinds = {};
    let count = 0;
    while (stack.length) {
      const i = stack.pop();
      const r = Math.floor(i / cols);
      const c = i % cols;
      count++;
      kinds[changed[i]] = (kinds[changed[i]] ?? 0) + 1;
      c0 = Math.min(c0, c);
      c1 = Math.max(c1, c);
      r0 = Math.min(r0, r);
      r1 = Math.max(r1, r);
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue;
          const j = rr * cols + cc;
          if (changed[j] && !seen[j]) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
    }
    out.push({ box: [c0, r0, c1 - c0 + 1, r1 - r0 + 1], cells: count, kinds });
  }
  return out.sort((a, b) => b.cells - a.cells || a.box[1] - b.box[1] || a.box[0] - b.box[0]);
}

/**
 * Compare two renders. Each side is { frame, labels?, collisions? } as returned
 * by rasterize() or frameFromJson().
 */
export function diffFrames(a, b, { maxRegions = 12 } = {}) {
  const fa = a.frame;
  const fb = b.frame;
  const cols = Math.min(fa.cols, fb.cols);
  const rows = Math.min(fa.rows, fb.rows);
  const CHANGE = ["", "added", "removed", "replaced", "line", "style", "dots"];
  const changed = new Uint8Array(fb.cols * fb.rows); // index into CHANGE, on B's grid
  const cells = { compared: cols * rows, changed: 0, added: 0, removed: 0, replaced: 0, line: 0, style: 0, dots: 0 };
  const overlay = fb.clone();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const ia = r * fa.cols + c;
      const ib = r * fb.cols + c;
      const ka = kindOf(fa.ch[ia]);
      const kb = kindOf(fb.ch[ib]);
      let k = "";
      const pa = ka === "blank" || ka === "dots";
      const pb = kb === "blank" || kb === "dots";
      if (fa.ch[ia] !== fb.ch[ib] && !(ka === "blank" && kb === "blank")) {
        if (pa && pb) k = "dots"; // sub-pixel change only
        else if (ka === "line" || kb === "line") k = ka === "text" || kb === "text" ? (kb === "text" ? "added" : "removed") : "line";
        else if (pa) k = "added";
        else if (pb) k = "removed";
        else k = "replaced";
      } else {
        const fgShift = kb === "text" || kb === "line" || fb.ch[ib] === "▀" ? dist(fa.fgAt(ia), fb.fgAt(ib)) > COLOR_SHIFT : false;
        const bgShift = dist(fa.bgAt(ia), fb.bgAt(ib)) > COLOR_SHIFT;
        if (fgShift || bgShift || fa.attr[ia] !== fb.attr[ib]) k = "style";
      }
      if (!k) continue;
      changed[ib] = CHANGE.indexOf(k);
      cells.changed++;
      cells[k]++;
      if (k === "removed") overlay.set(ib, fa.ch[ia] === "" ? " " : fa.ch[ia], HL.removed.fg, HL.removed.bg, 4);
      else if (k === "style") overlay.set(ib, fb.ch[ib], fb.fgAt(ib), mix(fb.bgAt(ib), HL.style, 0.55), fb.attr[ib] | 2);
      else overlay.set(ib, fb.ch[ib], HL[k].fg, HL[k].bg, fb.attr[ib]);
    }
  }
  const regionList = regionsOf(changed, fb.cols, fb.rows).map(rg => ({
    ...rg,
    kinds: Object.fromEntries(Object.entries(rg.kinds).map(([k, v]) => [CHANGE[k], v])),
  }));

  // ---- labels ---------------------------------------------------------------
  const la = keyed(a.labels ?? []);
  const lb = keyed(b.labels ?? []);
  const labels = [];
  const at = l => (l ? { row: l.row, col: l.col, shown: l.shown, ...(l.trunc ? { cause: l.cause } : {}), ...(l.cr != null ? { cr: l.cr } : {}) } : undefined);
  const push = (kind, t, A, B, extra = {}) => labels.push({ kind, t, ...(A ? { a: at(A) } : {}), ...(B ? { b: at(B) } : {}), ...extra });
  for (const [key, A] of la) {
    const B = lb.get(key);
    const t = A.t;
    if (!B) {
      push("removed", t, A, null);
      continue;
    }
    if (A.w > 0 && B.w === 0) push(B.occ ? "covered" : "dropped", t, A, B, B.occ ? {} : { cause: B.cause ?? "layout" });
    else if (A.w === 0 && B.w > 0) push("restored", t, A, B);
    else if (B.w > 0) {
      if (B.trunc && (!A.trunc || B.w < A.w)) push("truncated", t, A, B);
      else if (A.trunc && !B.trunc) push("untruncated", t, A, B);
      if ((B.occ ?? 0) > (A.occ ?? 0) && B.w < A.w) push("covered", t, A, B);
      if (B.cr != null && B.cr < LOW_CONTRAST && !(A.cr != null && A.cr < LOW_CONTRAST)) push("lowContrast", t, A, B);
      if (A.row !== B.row || A.col !== B.col) push("moved", t, A, B);
      if (hexDist(A.fg, B.fg) > COLOR_SHIFT || hexDist(A.bg, B.bg) > COLOR_SHIFT) push("recolored", t, A, B, { from: [A.fg, A.bg], to: [B.fg, B.bg] });
    }
  }
  for (const [key, B] of lb) if (!la.has(key)) push("added", B.t, null, B);

  // ---- collisions -------------------------------------------------------------
  const ck = c => `${c.a}\u0000${c.b}`;
  const before = new Set((a.collisions ?? []).map(ck));
  const newCollisions = (b.collisions ?? []).filter(c => !before.has(ck(c)));

  // ---- regressions ----------------------------------------------------------
  const regressions = [
    ...labels.filter(l => REGRESSIONS.has(l.kind)),
    ...newCollisions.map(c => ({ kind: "collision", t: c.a, with: c.b, b: { row: c.row, col: c.col } })),
  ];
  const mark = (row, col, w = 1) => {
    for (let c = col; c < col + w; c++) {
      if (row < 0 || row >= fb.rows || c < 0 || c >= fb.cols) continue;
      const i = row * fb.cols + c;
      overlay.set(i, fb.ch[i] === "" ? " " : fb.ch[i], HL.regression.fg, HL.regression.bg, 1);
    }
  };
  for (const g of regressions) {
    const B = g.b;
    if (!B) continue;
    if (g.kind === "truncated" && B.shown) mark(B.row, B.col + [...B.shown].length - 1);
    else if (g.kind === "collision") mark(B.row, B.col);
    else if (g.kind === "lowContrast" && B.shown) mark(B.row, B.col, Math.min(2, [...B.shown].length));
    else if (g.kind === "dropped" || g.kind === "covered") mark(B.row, B.col);
  }

  const count = kind => labels.filter(l => l.kind === kind).length;
  return {
    schema: DIFF_SCHEMA,
    size: { a: [fa.cols, fa.rows], b: [fb.cols, fb.rows] },
    cells,
    regions: regionList.slice(0, maxRegions),
    regionCount: regionList.length,
    labels,
    summary: Object.fromEntries(["added", "removed", "moved", "recolored", "restored", "untruncated"].map(k => [k, count(k)])),
    collisions: newCollisions,
    regressions,
    overlay,
  };
}

/** Exit status for a diff under a --fail-on policy: 0 pass, 1 fail. */
export function verdict(diff, failOn = "legibility") {
  if (!FAIL_ON.includes(failOn)) throw new Error(`--fail-on must be one of ${FAIL_ON.join(", ")}`);
  if (failOn === "none") return 0;
  if (failOn === "any") return diff.cells.changed > 0 || diff.labels.length > 0 || diff.size.a.join() !== diff.size.b.join() ? 1 : 0;
  return diff.regressions.length > 0 ? 1 : 0;
}

const q = s => JSON.stringify(s.length > 48 ? s.slice(0, 47) + "…" : s);

/** Compact, deterministic text report. */
export function formatReport(diff, { a = "A", b = "B", failOn = "legibility" } = {}) {
  const lines = [];
  const { cells } = diff;
  lines.push(`surface diff · ${a} → ${b} · ${diff.size.a.join("x")} → ${diff.size.b.join("x")}`);
  if (diff.size.a.join() !== diff.size.b.join()) lines.push(`  canvas size changed; cells compared on the ${diff.cells.compared}-cell overlap`);
  lines.push(
    `cells    ${cells.changed}/${cells.compared} changed · +${cells.added} text · -${cells.removed} text · ~${cells.replaced} replaced · ${cells.line} line · ${cells.style} color/attr${cells.dots ? ` · ${cells.dots} dots` : ""}`,
  );
  lines.push(`regions  ${diff.regionCount}${diff.regionCount > diff.regions.length ? ` (largest ${diff.regions.length} shown)` : ""}`);
  for (const rg of diff.regions) {
    const [c, r, w, h] = rg.box;
    const kinds = Object.entries(rg.kinds).map(([k, v]) => `${k} ${v}`).join(", ");
    lines.push(`  col ${c}..${c + w - 1} row ${r}..${r + h - 1} · ${rg.cells} cells (${kinds})`);
  }
  const s = diff.summary;
  lines.push(`labels   +${s.added} added · -${s.removed} removed · ${s.moved} moved · ${s.recolored} recolored · ${s.restored} restored · ${s.untruncated} untruncated`);
  for (const l of diff.labels) {
    if (l.kind === "moved" || l.kind === "recolored" || REGRESSIONS.has(l.kind)) continue;
    const pos = l.b ?? l.a;
    lines.push(`  ${l.kind.padEnd(11)} ${q(l.t)} row ${pos.row} col ${pos.col}`);
  }
  lines.push(`regressions ${diff.regressions.length}`);
  for (const g of diff.regressions) {
    const B = g.b ?? {};
    let detail = "";
    if (g.kind === "truncated") detail = `→ ${q(B.shown)}${B.cause ? ` (${B.cause})` : ""}`;
    else if (g.kind === "lowContrast") detail = `${B.cr}:1${g.a?.cr != null ? ` (was ${g.a.cr}:1)` : ""}`;
    else if (g.kind === "collision") detail = `with ${q(g.with)}`;
    else if (g.kind === "dropped") detail = `(${g.cause ?? "layout"})`;
    else if (g.kind === "covered") detail = `shown ${q(B.shown ?? "")}`;
    lines.push(`  ${g.kind.padEnd(11)} ${q(g.t)} row ${B.row} col ${B.col} ${detail}`.replace(/\s+$/, ""));
  }
  const code = verdict(diff, failOn);
  lines.push(`verdict  ${code ? "FAIL" : "PASS"} (fail-on ${failOn})`);
  return lines.join("\n") + "\n";
}

/** The diff without the overlay frame, for JSON output. */
export function diffToJson(diff) {
  const { overlay, ...rest } = diff;
  return rest;
}
