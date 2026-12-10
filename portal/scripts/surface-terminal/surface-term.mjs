#!/usr/bin/env node
// surface-term: render any dev.jai.nexus-like web surface onto a fixed
// character-cell canvas (64x64, 124x124, 200x60, ...) in the terminal.
//
//   capture (Playwright, optional) -> Surface IR -> rasterize (pure) -> encode
//
// EXPLORATION PROTOTYPE. Read-only: it loads and reads pages, it never
// submits forms or clicks. Not a governed surface; see README.md.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { IR_SCHEMAS, capture, launchBrowser } from "./lib/capture.mjs";
import { DEFAULT_COLS, DEFAULT_ROWS, FITS, MODES, RHYTHMS, parseSize, rasterize } from "./lib/raster.mjs";
import { FORMATS, FRAME_SCHEMA, diffAnsi, encode, frameFromJson, frameToJson, toAnsi, toHtml, toHtmlPre, toText } from "./lib/encode.mjs";
import { FAIL_ON, diffFrames, diffToJson, formatReport, verdict } from "./lib/diff.mjs";
import { applyOverlay, describeTarget, formatHitmap } from "./lib/hitmap.mjs";

const OUT_FORMATS = [...FORMATS, "ir", "frame", "hitmap"];
const DIFF_FORMATS = ["ansi", "ansi256", "text", "json", "html"];

const HELP = `surface-term — render a web surface onto a character-cell canvas

Usage
  surface-term <source> [options]
  surface-term diff <A> <B> [options]        (also: --diff <A> <B>)

  <source>  http(s)/file URL, an .html file, or a saved capture (.ir.json)
  <A> <B>   saved captures (.ir.json, rendered here) or frames (--format frame)

Canvas
  --size <N|COLSxROWS|term>   canvas in cells: 64, 124x124, 200x60, term (default ${DEFAULT_COLS}x${DEFAULT_ROWS})
  --fit width|contain|none     width: surface width fills the canvas, scroll down (default)
                               contain: whole page fits the canvas (overview)
                               none: one captured cell per canvas cell, cropped
  --scroll <row>               first surface row shown (fit=width)
  --mode hybrid|cells|pixels   hybrid: screenshot backgrounds + DOM text/borders (default)
                               cells: DOM only, no screenshot, fully deterministic
                               pixels: half-block thumbnail of the screenshot
  --rhythm snap|linear         snap: each text line on a whole row, gaps rounded per line (default)
                               linear: rows = page px / cell height

Capture
  --viewport <px>      fix the layout width in CSS px (scale strategy: one layout, any canvas).
                       Default: cols*8, i.e. the surface reflows to each canvas width.
  --no-cellify         keep proportional fonts (geometry-faithful, text may truncate)
  --cookie name=value  send a cookie (repeatable)
  --header "K: V"      send a request header (repeatable)
  --hide <selector>    leave matching elements out (repeatable)
  --wait <ms>          settle time after load (default 250)
  --color-scheme dark|light   (default dark)
  --focus <selector>   focus an element before capture (focus state shows in the hit-map)

Output
  --format ansi|ansi256|text|html|ir|frame|hitmap   (default ansi)
                       ir: the capture, for re-rendering; frame: the rendered grid with
                       labels and hit-map, for diff; hitmap: the interactive target table
  --interactive        tag every visible control with its index: [1], [2], ...
  --select <n>         with --interactive: highlight target n
  --sizes <list>       render several canvas sizes side by side, e.g. 32,64,124,200x60
                       (reflows per size; with --viewport or an .ir.json, scales one layout)
  --out <file>         write to a file instead of stdout
  --status             print a one-line status after the frame
  --watch [ms]         live mode: re-capture every ms (default 3000)
                       keys: j/k ↓/↑ scroll, space/b page, g/G top/bottom,
                             m mode, f fit, i hit-map overlay, Tab/Shift-Tab next/prev
                             target, r re-capture, q quit

Diff
  --fail-on legibility|any|none   exit 1 on legibility regressions (default), on any
                                  change, or never; exit 2 on usage errors
  --format ansi|ansi256|text|json|html   ansi: highlighted B frame + report (default);
                                  text: report only; json: machine-readable
  IR inputs render in cells mode unless --mode is given, at their capture size
  unless --size is given.
`;

function parseArgs(argv) {
  const o = { cookies: [], headers: {}, hide: [] };
  const take = (i, flag) => {
    if (i + 1 >= argv.length) throw new Error(`${flag} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case "-h":
      case "--help":
        o.help = true;
        break;
      case "--size":
        o.size = take(i++, a);
        break;
      case "--sizes":
        o.sizes = take(i++, a).split(",").map(s => s.trim()).filter(Boolean);
        break;
      case "--fit":
        o.fit = take(i++, a);
        break;
      case "--scroll":
        o.scroll = Number(take(i++, a));
        break;
      case "--mode":
        o.mode = take(i++, a);
        break;
      case "--rhythm":
        o.rhythm = take(i++, a);
        break;
      case "--interactive":
        o.interactive = true;
        break;
      case "--select":
        o.select = Number(take(i++, a));
        break;
      case "--focus":
        o.focus = take(i++, a);
        break;
      case "--diff":
        o.diff = [take(i++, a), take(i++, a)];
        break;
      case "--fail-on":
        o.failOn = take(i++, a);
        break;
      case "--viewport":
        o.viewport = Number(take(i++, a));
        break;
      case "--no-cellify":
        o.cellify = false;
        break;
      case "--cellify":
        o.cellify = true;
        break;
      case "--cookie": {
        const v = take(i++, a);
        const k = v.indexOf("=");
        if (k < 1) throw new Error("--cookie expects name=value");
        o.cookies.push([v.slice(0, k), v.slice(k + 1)]);
        break;
      }
      case "--header": {
        const v = take(i++, a);
        const k = v.indexOf(":");
        if (k < 1) throw new Error('--header expects "Name: value"');
        o.headers[v.slice(0, k).trim()] = v.slice(k + 1).trim();
        break;
      }
      case "--hide":
        o.hide.push(take(i++, a));
        break;
      case "--wait":
        o.waitMs = Number(take(i++, a));
        break;
      case "--color-scheme":
        o.colorScheme = take(i++, a);
        break;
      case "--format":
        o.format = take(i++, a);
        break;
      case "--out":
        o.out = take(i++, a);
        break;
      case "--status":
        o.status = true;
        break;
      case "--watch":
        o.watch = 3000;
        if (argv[i + 1] && /^\d+$/.test(argv[i + 1])) o.watch = Number(argv[++i]);
        break;
      default:
        if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
        if (i === 0 && a === "diff") {
          o.diff = [];
          break;
        }
        if (o.diff && o.diff.length < 2) {
          o.diff.push(a);
          break;
        }
        if (o.source) throw new Error(`unexpected argument ${a}`);
        o.source = a;
    }
  }
  if (o.diff && o.diff.length !== 2) throw new Error("diff needs two inputs: diff <A> <B>");
  if (o.rhythm && !RHYTHMS.includes(o.rhythm)) throw new Error(`--rhythm must be one of ${RHYTHMS.join(", ")}`);
  if (o.failOn && !FAIL_ON.includes(o.failOn)) throw new Error(`--fail-on must be one of ${FAIL_ON.join(", ")}`);
  if (o.diff && o.format && !DIFF_FORMATS.includes(o.format)) throw new Error(`diff --format must be one of ${DIFF_FORMATS.join(", ")}`);
  if (o.mode && !MODES.includes(o.mode)) throw new Error(`--mode must be one of ${MODES.join(", ")}`);
  if (o.fit && !FITS.includes(o.fit)) throw new Error(`--fit must be one of ${FITS.join(", ")}`);
  if (!o.diff && o.format && !OUT_FORMATS.includes(o.format)) throw new Error(`--format must be one of ${OUT_FORMATS.join(", ")}`);
  return o;
}

function resolveSize(spec) {
  if (spec === "term") {
    const cols = process.stdout.columns || DEFAULT_COLS;
    const rows = Math.max(4, (process.stdout.rows || DEFAULT_ROWS + 1) - 1);
    return { cols, rows };
  }
  return parseSize(spec ?? `${DEFAULT_COLS}x${DEFAULT_ROWS}`);
}

function rasterKind(mode) {
  if (mode === "cells") return null;
  return mode === "pixels" ? "full" : "chrome";
}

function readIr(file) {
  const ir = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!IR_SCHEMAS.includes(ir.schema)) throw new Error(`${file}: expected schema ${IR_SCHEMAS.join(" or ")}, got ${ir.schema}`);
  return ir;
}

function statusLine(ir, meta, extra = "") {
  const where = meta.fit === "width" ? `rows ${meta.scroll}-${Math.min(meta.pageRows, meta.scroll + meta.rows)}/${meta.pageRows}` : `scale ${meta.scale}x`;
  const notes = meta.notes.length ? ` · ${meta.notes.join("; ")}` : "";
  return `surface-term · ${ir.title || ir.source} · ${meta.cols}x${meta.rows} · ${meta.mode}/${meta.fit} · ${where}${extra}${notes}`;
}

function sheet(irFor, sizes, opts, format) {
  return Promise.all(sizes.map(async spec => {
    const size = parseSize(spec);
    const ir = await irFor(size);
    const result = rasterize(ir, renderOpts(opts, size));
    const frame = opts.interactive ? applyOverlay(result.frame, result.hitmap, { selected: opts.select }) : result.frame;
    return { size, frame, meta: result.meta, ir };
  })).then(renders => sheetOut(renders, format));
}

function sheetOut(renders, format) {
  const ir = renders[0].ir;
  if (format === "html") {
    const cells = renders
      .map(({ frame, meta, ir }) => `<figure><figcaption>${meta.cols}x${meta.rows} · ${meta.mode}/${meta.fit} · layout ${ir.viewport.width}px · scale ${meta.scale}x</figcaption>${toHtmlPre(frame, { fontPx: 8 })}</figure>`)
      .join("\n");
    return `<!doctype html><html><head><meta charset="utf-8"><title>surface-term sheet</title>
<style>body{margin:0;padding:16px;background:#0b0f19;color:#94a3b8;font:12px system-ui,sans-serif}
main{display:flex;flex-wrap:wrap;gap:24px;align-items:flex-start}figure{margin:0}figcaption{margin:0 0 6px}</style>
</head><body><p>${(ir.title || ir.source).replace(/</g, "&lt;")}</p><main>
${cells}
</main></body></html>
`;
  }
  return renders
    .map(({ frame, meta, ir }) => {
      const body = format === "text" ? toText(frame) : encode(frame, format);
      return `── ${meta.cols}x${meta.rows} · ${meta.mode}/${meta.fit} · layout ${ir.viewport.width}px · scale ${meta.scale}x\n${body}`;
    })
    .join("\n");
}

function renderOpts(opts, size, over = {}) {
  return { ...size, mode: opts.mode, fit: opts.fit, scroll: opts.scroll, rhythm: opts.rhythm, ...over };
}

function captureOpts(opts, size, browser) {
  return {
    size,
    viewport: opts.viewport,
    cellify: opts.cellify ?? opts.mode !== "pixels",
    raster: rasterKind(opts.mode ?? "hybrid"),
    cookies: opts.cookies,
    headers: opts.headers,
    hide: opts.hide,
    waitMs: opts.waitMs,
    colorScheme: opts.colorScheme,
    focus: opts.focus,
    browser,
  };
}

async function once(opts) {
  const size = resolveSize(opts.size);
  const fromIr = opts.source.endsWith(".json");
  const format = opts.format ?? "ansi";
  if (opts.sizes && ["frame", "hitmap"].includes(format)) throw new Error(`--format ${format} renders one canvas; drop --sizes`);
  if (opts.sizes && format !== "ir") {
    // Layout strategy: a saved IR or an explicit --viewport is one layout
    // scaled onto every canvas; otherwise each canvas reflows the surface.
    let out;
    if (fromIr) {
      const ir = readIr(opts.source);
      out = await sheet(() => ir, opts.sizes, opts, format);
    } else if (opts.viewport) {
      const ir = await capture(opts.source, captureOpts(opts, size));
      out = await sheet(() => ir, opts.sizes, opts, format);
    } else {
      const browser = await launchBrowser();
      try {
        out = await sheet(s => capture(opts.source, captureOpts(opts, s, browser)), opts.sizes, opts, format);
      } finally {
        await browser.close();
      }
    }
    if (opts.out) fs.writeFileSync(opts.out, out);
    else process.stdout.write(out);
    return;
  }
  const ir = fromIr ? readIr(opts.source) : await capture(opts.source, captureOpts(opts, size));
  let out;
  if (format === "ir") {
    out = JSON.stringify(ir) + "\n";
  } else {
    const result = rasterize(ir, renderOpts(opts, size));
    const { meta, hitmap } = result;
    if (format === "frame") out = JSON.stringify(frameToJson(result, { source: ir.source, title: ir.title })) + "\n";
    else if (format === "hitmap") out = formatHitmap(hitmap);
    else {
      const frame = opts.interactive ? applyOverlay(result.frame, hitmap, { selected: opts.select }) : result.frame;
      out = encode(frame, format, { title: ir.title, caption: statusLine(ir, meta) });
      if (opts.interactive && format !== "html") out += formatHitmap(hitmap, { visibleOnly: true });
    }
    if (opts.status && format !== "html") out += statusLine(ir, meta) + "\n";
  }
  if (opts.out) fs.writeFileSync(opts.out, out);
  else process.stdout.write(out);
}

function usage(message) {
  const err = new Error(message);
  err.usage = true;
  return err;
}

/** Canvas size a capture was taken for (its reflow width and viewport rows). */
function captureSize(ir) {
  return parseSize({
    cols: clampInt(Math.round(ir.viewport.width / ir.cell.w), 8, 1000),
    rows: clampInt(Math.round(ir.viewport.height / ir.cell.h), 4, 1000),
  });
}

function clampInt(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function loadDiffSide(file, opts) {
  if (!/\.json$/i.test(file)) throw usage(`diff compares saved files, not live sources: save ${file} first with --format ir or --format frame`);
  let obj;
  try {
    obj = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw usage(`${file}: ${err.message}`);
  }
  if (obj.schema === FRAME_SCHEMA) return frameFromJson(obj);
  if (IR_SCHEMAS.includes(obj.schema)) {
    const size = opts.size ? resolveSize(opts.size) : captureSize(obj);
    return rasterize(obj, renderOpts({ ...opts, mode: opts.mode ?? "cells" }, size));
  }
  throw usage(`${file}: expected schema ${FRAME_SCHEMA} or ${IR_SCHEMAS.join(" / ")}, got ${obj.schema}`);
}

async function runDiff(opts) {
  const [fileA, fileB] = opts.diff;
  const a = loadDiffSide(fileA, opts);
  const b = loadDiffSide(fileB, opts);
  const failOn = opts.failOn ?? "legibility";
  const diff = diffFrames(a, b);
  const names = { a: path.basename(fileA), b: path.basename(fileB), failOn };
  const code = verdict(diff, failOn);
  const format = opts.format ?? "ansi";
  let out;
  if (format === "json") out = JSON.stringify({ a: fileA, b: fileB, failOn, verdict: code ? "fail" : "pass", ...diffToJson(diff) }, null, 2) + "\n";
  else if (format === "text") out = formatReport(diff, names);
  else if (format === "html") out = toHtml(diff.overlay, { title: "surface diff", caption: formatReport(diff, names) });
  else out = toAnsi(diff.overlay, { depth: format === "ansi256" ? 256 : 24 }) + formatReport(diff, names);
  if (opts.out) fs.writeFileSync(opts.out, out);
  else process.stdout.write(out);
  return code;
}

async function watch(opts) {
  if (!process.stdout.isTTY || !process.stdin.isTTY) throw new Error("--watch needs an interactive terminal");
  if (opts.source.endsWith(".json")) throw new Error("--watch needs a live source, not a saved IR");
  const browser = await launchBrowser();
  const state = { mode: opts.mode ?? "hybrid", fit: opts.fit ?? "width", scroll: opts.scroll ?? 0, ir: null, prev: null, busy: false, ms: 0, error: "", interactive: !!opts.interactive, sel: opts.select ?? null, hitmap: [] };
  const out = process.stdout;
  let size = resolveSize(opts.size);

  const draw = () => {
    if (!state.ir) return;
    const result = rasterize(state.ir, renderOpts(opts, size, { mode: state.mode, fit: state.fit, scroll: state.scroll }));
    const { meta } = result;
    state.scroll = meta.scroll;
    state.hitmap = result.hitmap;
    const visible = result.hitmap.filter(e => e.vis);
    if (state.sel != null && !visible.some(e => e.i === state.sel)) state.sel = null;
    const frame = state.interactive ? applyOverlay(result.frame, result.hitmap, { selected: state.sel }) : result.frame;
    const termRows = Math.max(1, (out.rows || 25) - 1);
    out.write(diffAnsi(state.prev, frame, { maxRows: termRows, maxCols: out.columns || frame.cols }));
    state.prev = frame;
    // The inspected target leads the line so narrow terminals still show it.
    const lead = state.sel != null ? `${describeTarget(visible.find(e => e.i === state.sel))} · ` : "";
    const hit = !state.interactive ? " · i targets" : state.sel != null ? "" : ` · ${visible.length}/${result.hitmap.length} targets · Tab inspect`;
    const line = lead + statusLine(state.ir, meta, ` · capture ${state.ms}ms${state.error ? " · " + state.error : ""}${hit} · q quit`);
    out.write(`\x1b[${termRows + 1};1H\x1b[0;7m${line.slice(0, (out.columns || 80) - 1)}\x1b[0m\x1b[K`);
  };

  const recapture = async () => {
    if (state.busy) return;
    state.busy = true;
    try {
      const t = Date.now();
      state.ir = await capture(opts.source, captureOpts({ ...opts, mode: state.mode }, size, browser));
      state.ms = Date.now() - t;
      state.error = "";
    } catch (err) {
      state.error = String(err.message || err).split("\n")[0];
    } finally {
      state.busy = false;
    }
    draw();
  };

  let timer = null;
  const quit = async code => {
    clearInterval(timer);
    out.write("\x1b[0m\x1b[?25h\x1b[?1049l");
    process.stdin.setRawMode(false);
    await browser.close().catch(() => {});
    process.exit(code);
  };

  out.write("\x1b[?1049h\x1b[?25l\x1b[2J");
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on("data", key => {
    const k = key.toString();
    const page = Math.max(1, size.rows - 2);
    if (k === "q" || k === "\x03") return void quit(0);
    if (k === "j" || k === "\x1b[B") state.scroll += 1;
    else if (k === "k" || k === "\x1b[A") state.scroll = Math.max(0, state.scroll - 1);
    else if (k === " " || k === "\x1b[6~") state.scroll += page;
    else if (k === "b" || k === "\x1b[5~") state.scroll = Math.max(0, state.scroll - page);
    else if (k === "g") state.scroll = 0;
    else if (k === "G") state.scroll = Number.MAX_SAFE_INTEGER;
    else if (k === "f") state.fit = FITS[(FITS.indexOf(state.fit) + 1) % FITS.length];
    else if (k === "i") {
      state.interactive = !state.interactive;
      if (!state.interactive) state.sel = null;
    } else if (k === "\t" || k === "\x1b[Z") {
      // Cycle through the targets visible on the canvas, in index order.
      const visible = state.hitmap.filter(e => e.vis).map(e => e.i);
      if (visible.length) {
        state.interactive = true;
        const at = visible.indexOf(state.sel);
        const step = k === "\t" ? 1 : -1;
        state.sel = at < 0 ? (step > 0 ? visible[0] : visible[visible.length - 1]) : visible[(at + step + visible.length) % visible.length];
      }
    } else if (k === "\x1b") {
      state.sel = null;
    }
    else if (k === "m") {
      const before = rasterKind(state.mode);
      state.mode = MODES[(MODES.indexOf(state.mode) + 1) % MODES.length];
      if (rasterKind(state.mode) !== before) return void recapture();
    } else if (k === "r") return void recapture();
    draw();
  });
  out.on("resize", () => {
    state.prev = null;
    out.write("\x1b[2J");
    if (opts.size === "term") {
      size = resolveSize("term");
      return void recapture();
    }
    draw();
  });
  process.on("SIGTERM", () => quit(0));

  await recapture();
  timer = setInterval(recapture, opts.watch);
}

export async function main(argv = process.argv.slice(2)) {
  const diffing = argv[0] === "diff" || argv.includes("--diff");
  let opts;
  try {
    opts = parseArgs(argv);
    if (opts.diff) return await runDiff(opts);
  } catch (err) {
    if (diffing && (err.usage || !opts)) {
      process.stderr.write(`surface-term diff: ${err.message || err}\n`);
      return 2;
    }
    throw err;
  }
  if (opts.help || !opts.source) {
    process.stdout.write(HELP);
    return opts.help ? 0 : 1;
  }
  if (opts.watch) await watch(opts);
  else await once(opts);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    code => {
      if (code) process.exitCode = code;
    },
    err => {
      process.stderr.write(`surface-term: ${err.message || err}\n`);
      process.exitCode = 1;
    },
  );
}
