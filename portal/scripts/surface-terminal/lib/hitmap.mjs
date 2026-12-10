// surface-terminal / hitmap
// Interactive targets on the canvas: an indexed table ([1], [2], ...) with
// cell boxes, role, label and state, and an overlay that tags every visible
// target on a rendered frame. Pure: works on rasterize() output.

import { displayWidth } from "./cells.mjs";

const TAG = { fg: [15, 23, 42], bg: [251, 191, 36] }; // amber
const TAG_DISABLED = { fg: [15, 23, 42], bg: [100, 116, 139] }; // slate
const TAG_FOCUS = { fg: [15, 23, 42], bg: [34, 211, 238] }; // cyan
const TAG_SELECTED = { fg: [255, 255, 255], bg: [192, 38, 211] }; // fuchsia

const FLAGS = ["disabled", "focus", "checked", "pressed", "selected", "expanded"];

/** State flags of a hit-map entry as short words, e.g. ["disabled", "focus"]. */
export function flags(e) {
  const out = [];
  for (const k of FLAGS) {
    if (k === "expanded" && e.s?.expanded === false) out.push("collapsed");
    else if (e.s?.[k]) out.push(k);
  }
  if (e.pin) out.push(e.pin);
  if (e.why) out.push(e.why);
  else if (e.occ > 0) out.push(`${Math.round(e.occ * 100)}% covered`);
  return out;
}

/**
 * Tag every visible target on a copy of `frame`: "[n]" at the start of its
 * label (black on amber; slate when disabled, cyan when focused). The selected
 * target (by index) is tagged in fuchsia and its cell box is outlined by
 * inverting its colors. Tags never overlap: a clashing tag moves right.
 */
export function applyOverlay(frame, hitmap, { selected = null } = {}) {
  const out = frame.clone();
  const { cols, rows } = out;
  const used = new Uint8Array(cols * rows);
  for (const e of hitmap) {
    if (!e.vis || !e.at) continue;
    const label = `[${e.i}]`;
    const w = label.length;
    const [c0, r] = e.at;
    if (r < 0 || r >= rows) continue;
    let c = Math.max(0, Math.min(c0, cols - w));
    const free = at => {
      for (let k = 0; k < w; k++) if (used[r * cols + at + k]) return false;
      return true;
    };
    let tries = 0;
    while (!free(c) && c + w < cols && tries++ < cols) c++;
    const style = e.i === selected ? TAG_SELECTED : e.s?.disabled ? TAG_DISABLED : e.s?.focus ? TAG_FOCUS : TAG;
    // A wide glyph cut in half by the tag would leave a dangling continuation.
    if (out.ch[r * cols + c] === "" && c > 0) out.ch[r * cols + c - 1] = " ";
    for (let k = 0; k < w; k++) {
      const i = r * cols + c + k;
      out.set(i, label[k], style.fg, style.bg, 1);
      used[i] = 1;
    }
    const after = r * cols + c + w;
    if (c + w < cols && out.ch[after] === "") out.ch[after] = " ";
  }
  const sel = selected != null ? hitmap.find(e => e.i === selected && e.box) : null;
  if (sel) {
    const [bx, by, bw, bh] = sel.box;
    for (let r = Math.max(0, by); r < Math.min(rows, by + bh); r++) {
      for (let c = Math.max(0, bx); c < Math.min(cols, bx + bw); c++) {
        const i = r * cols + c;
        if (used[i]) continue;
        const fg = out.fgAt(i);
        const bg = out.bgAt(i);
        out.set(i, out.ch[i], bg, fg, out.attr[i]);
      }
    }
  }
  return out;
}

function pad(s, n) {
  const w = displayWidth(s);
  return w >= n ? s : s + " ".repeat(n - w);
}

function clip(s, n) {
  if (displayWidth(s) <= n) return s;
  let out = "";
  for (const ch of s) {
    if (displayWidth(out + ch) > n - 1) break;
    out += ch;
  }
  return out + "…";
}

/**
 * The hit-map as a fixed-width table, one target per line:
 *   [ 1] link      "Operator"             col 2  row 1   8x1   focus
 * Coordinates are 0-based canvas cells. Off-canvas and clipped targets are
 * listed with their reason unless `visibleOnly`.
 */
export function formatHitmap(hitmap, { visibleOnly = false, nameWidth = 28 } = {}) {
  const list = visibleOnly ? hitmap.filter(e => e.vis) : hitmap;
  const iw = String(hitmap.reduce((m, e) => Math.max(m, e.i), 0)).length;
  const lines = list.map(e => {
    const idx = `[${String(e.i).padStart(iw)}]`;
    const role = pad(clip(e.role || e.tag, 10), 10);
    const name = pad(clip(JSON.stringify(e.name ?? ""), nameWidth + 2), nameWidth + 2);
    const where = e.box ? `${pad(`col ${e.box[0]}`, 7)} ${pad(`row ${e.box[1]}`, 7)} ${pad(`${e.box[2]}x${e.box[3]}`, 6)}` : pad("-", 22);
    const extra = flags(e);
    const value = e.value != null && e.value !== e.name ? ` value=${JSON.stringify(e.value)}` : "";
    return `${idx} ${role} ${name} ${where}${extra.length ? " " + extra.join(",") : ""}${value}`.replace(/\s+$/, "");
  });
  const visible = hitmap.filter(e => e.vis).length;
  lines.push(`${visible}/${hitmap.length} targets visible`);
  return lines.join("\n") + "\n";
}

/** One-line description of a target for a status bar. */
export function describeTarget(e) {
  if (!e) return "no target";
  const where = e.box ? `@${e.box[0]},${e.box[1]} ${e.box[2]}x${e.box[3]}` : "";
  const f = flags(e);
  return `[${e.i}] ${e.role} ${JSON.stringify(e.name ?? "")} ${where}${f.length ? " " + f.join(",") : ""}${e.href ? " → " + e.href : ""}`;
}
