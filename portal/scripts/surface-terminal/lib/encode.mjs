// surface-terminal / encode
// Frame -> bytes. Encoders never change the frame; they only serialize it.

import { hex, xterm256 } from "./cells.mjs";
import { Frame } from "./raster.mjs";

export const FORMATS = ["ansi", "ansi256", "text", "html"];
export const FRAME_SCHEMA = "jai.surface-term.frame.v0";

const ESC = "\x1b[";

function sgr(frame, i, depth) {
  const fg = frame.fgAt(i);
  const bg = frame.bgAt(i);
  const a = frame.attr[i];
  const parts = ["0"];
  if (a & 1) parts.push("1");
  if (a & 2) parts.push("4");
  if (a & 4) parts.push("9");
  if (depth === 256) parts.push(`38;5;${xterm256(fg)}`, `48;5;${xterm256(bg)}`);
  else parts.push(`38;2;${fg.join(";")}`, `48;2;${bg.join(";")}`);
  return `${ESC}${parts.join(";")}m`;
}

/** One row of ANSI, emitting SGR only when the style changes. */
export function ansiRow(frame, r, depth = 24, maxCols = frame.cols) {
  let out = "";
  let last = "";
  for (let c = 0; c < Math.min(frame.cols, maxCols); c++) {
    const i = r * frame.cols + c;
    if (frame.ch[i] === "") continue; // right half of a wide glyph
    const style = sgr(frame, i, depth);
    if (style !== last) {
      out += style;
      last = style;
    }
    out += frame.ch[i];
  }
  return out + `${ESC}0m`;
}

export function toAnsi(frame, { depth = 24 } = {}) {
  const lines = [];
  for (let r = 0; r < frame.rows; r++) lines.push(ansiRow(frame, r, depth));
  return lines.join("\n") + "\n";
}

/** Plain text: glyphs only. Half-block color cells become spaces. */
export function toText(frame) {
  const lines = [];
  for (let r = 0; r < frame.rows; r++) {
    let line = "";
    for (let c = 0; c < frame.cols; c++) {
      const ch = frame.ch[r * frame.cols + c];
      line += ch === "▀" ? " " : ch;
    }
    lines.push(line.replace(/\s+$/, ""));
  }
  return lines.join("\n") + "\n";
}

function esc(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Self-contained HTML preview: a <pre> of styled spans, one line per row. */
export function toHtmlPre(frame, { fontPx = 10 } = {}) {
  // Block glyphs (▀) fill ~1.17em in common monospace fonts; match the row to it.
  const lh = Math.round(fontPx * 1.17 * 100) / 100;
  const rows = [];
  for (let r = 0; r < frame.rows; r++) {
    let line = "";
    let run = "";
    let key = "";
    const flush = () => {
      if (!run) return;
      const [fg, bg, a] = key.split("|");
      const weight = Number(a) & 1 ? "font-weight:700;" : "";
      const deco = [Number(a) & 2 ? "underline" : "", Number(a) & 4 ? "line-through" : ""].filter(Boolean).join(" ");
      const under = deco ? `text-decoration:${deco};` : "";
      line += `<span style="color:${fg};background:${bg};${weight}${under}display:inline-block;height:100%;vertical-align:top">${esc(run)}</span>`;
      run = "";
    };
    for (let c = 0; c < frame.cols; c++) {
      const i = r * frame.cols + c;
      if (frame.ch[i] === "") continue;
      const k = `${hex(frame.fgAt(i))}|${hex(frame.bgAt(i))}|${frame.attr[i]}`;
      if (k !== key) {
        flush();
        key = k;
      }
      run += frame.ch[i];
    }
    flush();
    rows.push(`<div style="height:${lh}px">${line}</div>`);
  }
  return `<pre class="surface-term" style="margin:0;font:${fontPx}px/${lh}px 'DejaVu Sans Mono','JetBrains Mono',Menlo,Consolas,monospace;letter-spacing:0;display:inline-block">${rows.join("")}</pre>`;
}

export function toHtml(frame, { title = "surface-terminal", caption = "", fontPx = 10 } = {}) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{margin:0;padding:16px;background:#0b0f19;color:#94a3b8;font:12px system-ui,sans-serif}figcaption{margin:0 0 8px;white-space:pre-wrap;font-family:ui-monospace,monospace}</style>
</head><body><figure style="margin:0"><figcaption>${esc(caption)}</figcaption>
${toHtmlPre(frame, { fontPx })}
</figure></body></html>
`;
}

export function encode(frame, format, opts = {}) {
  switch (format) {
    case "ansi":
      return toAnsi(frame);
    case "ansi256":
      return toAnsi(frame, { depth: 256 });
    case "text":
      return toText(frame);
    case "html":
      return toHtml(frame, opts);
    default:
      throw new Error(`unknown format "${format}" (expected one of ${FORMATS.join(", ")})`);
  }
}

/**
 * Minimal redraw between two frames of the same size: rewrites only rows
 * that changed, clipped to the visible terminal area.
 */
export function diffAnsi(prev, next, { depth = 24, maxRows = next.rows, maxCols = next.cols, top = 1 } = {}) {
  let out = "";
  for (let r = 0; r < Math.min(next.rows, maxRows); r++) {
    if (prev && prev.cols === next.cols && prev.rows === next.rows && rowEqual(prev, next, r)) continue;
    out += `${ESC}${top + r};1H` + ansiRow(next, r, depth, maxCols) + `${ESC}K`;
  }
  return out;
}

function rowEqual(a, b, r) {
  const s = r * a.cols;
  for (let i = s; i < s + a.cols; i++) {
    if (a.ch[i] !== b.ch[i] || a.attr[i] !== b.attr[i]) return false;
    for (let k = 0; k < 3; k++) {
      if (a.fg[i * 3 + k] !== b.fg[i * 3 + k] || a.bg[i * 3 + k] !== b.bg[i * 3 + k]) return false;
    }
  }
  return true;
}

/**
 * A rendered frame as JSON (schema jai.surface-term.frame.v0): cells, colors,
 * attributes, plus the label report, collisions and hit-map from rasterize().
 * This is what `surface-term diff` compares when no IR is at hand.
 */
export function frameToJson(result, { source = "", title = "" } = {}) {
  const { frame, meta = {}, labels = [], collisions = [], hitmap = [] } = result;
  return {
    schema: FRAME_SCHEMA,
    source,
    title,
    cols: frame.cols,
    rows: frame.rows,
    meta,
    ch: frame.ch,
    fg: Buffer.from(frame.fg).toString("base64"),
    bg: Buffer.from(frame.bg).toString("base64"),
    attr: Buffer.from(frame.attr).toString("base64"),
    labels,
    collisions,
    hitmap,
  };
}

export function frameFromJson(obj) {
  if (obj?.schema !== FRAME_SCHEMA) throw new Error(`expected schema ${FRAME_SCHEMA}, got ${obj?.schema}`);
  const frame = new Frame(obj.cols, obj.rows);
  if (obj.ch.length !== obj.cols * obj.rows) throw new Error("frame: cell count does not match cols x rows");
  frame.ch = obj.ch.slice();
  frame.fg.set(Buffer.from(obj.fg, "base64"));
  frame.bg.set(Buffer.from(obj.bg, "base64"));
  frame.attr.set(Buffer.from(obj.attr, "base64"));
  return { frame, meta: obj.meta ?? {}, labels: obj.labels ?? [], collisions: obj.collisions ?? [], hitmap: obj.hitmap ?? [], source: obj.source, title: obj.title };
}
