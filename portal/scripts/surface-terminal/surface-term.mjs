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
import { IR_SCHEMA, capture, launchBrowser } from "./lib/capture.mjs";
import { DEFAULT_COLS, DEFAULT_ROWS, FITS, MODES, parseSize, rasterize } from "./lib/raster.mjs";
import { FORMATS, diffAnsi, encode, toHtmlPre, toText } from "./lib/encode.mjs";

const HELP = `surface-term — render a web surface onto a character-cell canvas

Usage
  surface-term <source> [options]

  <source>  http(s)/file URL, an .html file, or a saved capture (.ir.json)

Canvas
  --size <N|COLSxROWS|term>   canvas in cells: 64, 124x124, 200x60, term (default ${DEFAULT_COLS}x${DEFAULT_ROWS})
  --fit width|contain|none     width: surface width fills the canvas, scroll down (default)
                               contain: whole page fits the canvas (overview)
                               none: one captured cell per canvas cell, cropped
  --scroll <row>               first surface row shown (fit=width)
  --mode hybrid|cells|pixels   hybrid: screenshot backgrounds + DOM text/borders (default)
                               cells: DOM only, no screenshot, fully deterministic
                               pixels: half-block thumbnail of the screenshot

Capture
  --viewport <px>      fix the layout width in CSS px (scale strategy: one layout, any canvas).
                       Default: cols*8, i.e. the surface reflows to each canvas width.
  --no-cellify         keep proportional fonts (geometry-faithful, text may truncate)
  --cookie name=value  send a cookie (repeatable)
  --header "K: V"      send a request header (repeatable)
  --hide <selector>    leave matching elements out (repeatable)
  --wait <ms>          settle time after load (default 250)
  --color-scheme dark|light   (default dark)

Output
  --format ansi|ansi256|text|html|ir   (default ansi; ir saves the capture for re-rendering)
  --sizes <list>       render several canvas sizes side by side, e.g. 32,64,124,200x60
                       (reflows per size; with --viewport or an .ir.json, scales one layout)
  --out <file>         write to a file instead of stdout
  --status             print a one-line status after the frame
  --watch [ms]         live mode: re-capture every ms (default 3000)
                       keys: j/k ↓/↑ scroll, space/b page, g/G top/bottom,
                             m mode, f fit, r re-capture, q quit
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
        if (o.source) throw new Error(`unexpected argument ${a}`);
        o.source = a;
    }
  }
  if (o.mode && !MODES.includes(o.mode)) throw new Error(`--mode must be one of ${MODES.join(", ")}`);
  if (o.fit && !FITS.includes(o.fit)) throw new Error(`--fit must be one of ${FITS.join(", ")}`);
  if (o.format && ![...FORMATS, "ir"].includes(o.format)) throw new Error(`--format must be one of ${[...FORMATS, "ir"].join(", ")}`);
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
  if (ir.schema !== IR_SCHEMA) throw new Error(`${file}: expected schema ${IR_SCHEMA}, got ${ir.schema}`);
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
    const { frame, meta } = rasterize(ir, { ...size, mode: opts.mode, fit: opts.fit, scroll: opts.scroll });
    return { size, frame, meta, ir };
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
    browser,
  };
}

async function once(opts) {
  const size = resolveSize(opts.size);
  const fromIr = opts.source.endsWith(".json");
  const format = opts.format ?? "ansi";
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
    const { frame, meta } = rasterize(ir, { ...size, mode: opts.mode, fit: opts.fit, scroll: opts.scroll });
    out = encode(frame, format, { title: ir.title, caption: statusLine(ir, meta) });
    if (opts.status && format !== "html") out += statusLine(ir, meta) + "\n";
  }
  if (opts.out) fs.writeFileSync(opts.out, out);
  else process.stdout.write(out);
}

async function watch(opts) {
  if (!process.stdout.isTTY || !process.stdin.isTTY) throw new Error("--watch needs an interactive terminal");
  if (opts.source.endsWith(".json")) throw new Error("--watch needs a live source, not a saved IR");
  const browser = await launchBrowser();
  const state = { mode: opts.mode ?? "hybrid", fit: opts.fit ?? "width", scroll: opts.scroll ?? 0, ir: null, prev: null, busy: false, ms: 0, error: "" };
  const out = process.stdout;
  let size = resolveSize(opts.size);

  const draw = () => {
    if (!state.ir) return;
    const { frame, meta } = rasterize(state.ir, { ...size, mode: state.mode, fit: state.fit, scroll: state.scroll });
    state.scroll = meta.scroll;
    const termRows = Math.max(1, (out.rows || 25) - 1);
    out.write(diffAnsi(state.prev, frame, { maxRows: termRows, maxCols: out.columns || frame.cols }));
    state.prev = frame;
    const line = statusLine(state.ir, meta, ` · capture ${state.ms}ms${state.error ? " · " + state.error : ""} · q quit`);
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
  const opts = parseArgs(argv);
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
