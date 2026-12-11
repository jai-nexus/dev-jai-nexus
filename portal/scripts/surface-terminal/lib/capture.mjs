// surface-terminal / capture
// Any web surface -> Surface IR (schema jai.surface-term.ir.v1).
//
// The browser lays the surface out at a width tied to the target canvas
// (cols x cell width). With "cellify" on (the default), every text node is
// forced to a monospace font whose advance is exactly one cell wide and whose
// line height is exactly one cell tall, so text lands on the cell grid without
// drift; boxes, borders, and spacing keep the surface's own layout.
//
// Pass 2 adds, all inside the page:
//   - CSS paint order: a stacking-context tree flattened in spec order; every
//     box, text run, and target carries a paint order `o`
//   - fixed/sticky/top-layer pins, so overlays stay put when the canvas scrolls
//   - ::before/::after materialization (strings, attr(), counter(s), quotes,
//     url()) and synthesized ::marker text for list items
//   - an interactive hit-map: actionable targets with role, name, and state
//
// Capture is read-only toward the surface's data: it may focus an element
// (--focus) and mutates only its own presentation (styles, generated spans).

import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";

export const IR_SCHEMA = "jai.surface-term.ir.v1";
export const IR_SCHEMAS = ["jai.surface-term.ir.v0", IR_SCHEMA];
export const MONO_STACK = `"DejaVu Sans Mono", "JetBrains Mono", Menlo, Consolas, "Liberation Mono", monospace`;
export const DEFAULT_HIDE = ["nextjs-portal"]; // Next.js dev overlay

const STABILIZE_CSS = `*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; scroll-behavior: auto !important; }`;
const HIDE_TEXT_CSS = `* { -webkit-text-fill-color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; }
input::placeholder, textarea::placeholder { -webkit-text-fill-color: transparent !important; color: transparent !important; }`;
// Pinned layers (fixed, sticky, top layer) are painted from the DOM at their
// pinned position, so the chrome raster must not bake them in at scroll 0.
const HIDE_PINNED_CSS = `[data-st-pin] { visibility: hidden !important; } [data-st-pin]::backdrop { background: transparent !important; }`;

export async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {}
  try {
    return createRequire(import.meta.url)("playwright");
  } catch {}
  throw new Error(
    "surface-term: capturing a live surface needs Playwright (pnpm add -D playwright && pnpm exec playwright install chromium). " +
      "Rendering a saved .ir.json does not.",
  );
}

export async function launchBrowser() {
  const { chromium } = await loadPlaywright();
  const executablePath = process.env.SURFACE_TERM_CHROMIUM || undefined;
  return chromium.launch({ executablePath });
}

export function resolveSource(source) {
  if (/^(https?|file|data):/i.test(source)) return source;
  return pathToFileURL(path.resolve(source)).href;
}

/** Canvas size -> capture geometry. Cells are 1:2 (w:h), like terminal cells. */
export function captureGeometry({ cols, rows }, viewport) {
  const width = Math.round(viewport ?? cols * 8);
  const w = width / cols;
  return { viewport: { width, height: Math.round(rows * w * 2) }, cell: { w, h: w * 2 } };
}

/**
 * @param {string} source URL or file path
 * @param {object} opts
 * @param {{cols:number, rows:number}} opts.size   target canvas (sets layout width)
 * @param {number} [opts.viewport]   layout width in CSS px (default cols * 8)
 * @param {boolean} [opts.cellify]   default true
 * @param {"chrome"|"full"|null} [opts.raster] chrome = text hidden; full = as seen
 * @param {Array<[string,string]>} [opts.cookies]
 * @param {Record<string,string>} [opts.headers]
 * @param {string[]} [opts.hide]
 * @param {string} [opts.focus]      CSS selector to focus before capture
 * @param {number} [opts.waitMs]
 * @param {number} [opts.maxHeight] CSS px cap on captured page height
 * @param {"dark"|"light"} [opts.colorScheme]
 * @param {import("playwright").Browser} [opts.browser] reuse an open browser
 */
export async function capture(source, opts) {
  const url = resolveSource(source);
  const geo = captureGeometry(opts.size, opts.viewport);
  const cellify = opts.cellify !== false;
  const hide = [...DEFAULT_HIDE, ...(opts.hide ?? [])];
  const maxHeight = opts.maxHeight ?? 16384;
  const browser = opts.browser ?? (await launchBrowser());
  const context = await browser.newContext({
    viewport: geo.viewport,
    deviceScaleFactor: 1,
    colorScheme: opts.colorScheme ?? "dark",
    extraHTTPHeaders: opts.headers ?? {},
  });
  const started = Date.now();
  const notes = [];
  try {
    if (opts.cookies?.length && /^https?:/.test(url)) {
      const origin = new URL(url).origin;
      await context.addCookies(opts.cookies.map(([name, value]) => ({ name, value, url: origin })));
    }
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: "load", timeout: opts.timeout ?? 60000 });
    await page.addStyleTag({ content: STABILIZE_CSS + "\n" + hide.map(s => `${s} { display: none !important; }`).join("\n") });
    await page.evaluate(() => document.fonts?.ready);
    const pseudo = await page.evaluate(materializePseudo);
    if (cellify) await applyCellify(page, geo.cell);
    await page.evaluate(() => document.fonts?.ready);
    if (opts.focus) {
      try {
        await page.locator(opts.focus).first().focus({ timeout: 2000 });
      } catch {
        notes.push(`focus target not found: ${opts.focus}`);
      }
    }
    await page.waitForTimeout(opts.waitMs ?? 250);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

    const dom = await page.evaluate(collectSurface, { hide, cellW: geo.cell.w, maxHeight });
    const ir = {
      schema: IR_SCHEMA,
      source: url,
      title: dom.title,
      status: response?.status() ?? null,
      capturedAt: new Date().toISOString(),
      viewport: geo.viewport,
      cell: geo.cell,
      cellify,
      page: dom.page,
      clips: dom.clips,
      pins: dom.pins,
      boxes: dom.boxes,
      texts: dom.texts,
      targets: dom.targets,
      stats: { ...dom.stats, pseudo: pseudo.count, pseudoSkipped: pseudo.skipped },
      raster: null,
    };
    if (opts.raster) {
      // chrome rasters drop text and pinned layers (both are drawn from the DOM);
      // full rasters stay as seen.
      if (opts.raster === "chrome") await page.addStyleTag({ content: HIDE_TEXT_CSS + "\n" + HIDE_PINNED_CSS });
      const png = await page.screenshot({
        clip: { x: 0, y: 0, width: dom.page.width, height: dom.page.height },
        animations: "disabled",
        caret: "hide",
      });
      ir.raster = { kind: opts.raster, pinsHidden: opts.raster === "chrome", ...(await downsample(context, png, geo.cell.w, geo.cell.h / 2)) };
    }
    if (opts.dots) {
      // --mode braille: each media box's own pixels at Braille dot pitch
      // (cell.w / 2 x cell.h / 4 px), as luma, plus its mean color.
      const media = ir.boxes.filter(b => b.k === "media" && b.scene == null && b.r[2] >= 1 && b.r[3] >= 1);
      if (media.length) {
        const png = await page.screenshot({
          clip: { x: 0, y: 0, width: dom.page.width, height: dom.page.height },
          animations: "disabled",
          caret: "hide",
        });
        const grids = await sampleDots(context, png, media.map(b => b.r), geo.cell.w / 2, geo.cell.h / 4);
        const [pr, pg, pb] = dom.page.bg;
        const darkPage = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb < 128;
        media.forEach((b, k) => {
          if (!grids[k]) return;
          b.dots = { w: grids[k].w, h: grids[k].h, data: grids[k].data };
          b.tint = darkPage ? grids[k].tintHi : grids[k].tintLo;
        });
      }
      ir.dots = { pitch: [geo.cell.w / 2, geo.cell.h / 4], media: media.length };
    }
    if (notes.length) ir.notes = notes;
    ir.captureMs = Date.now() - started;
    return ir;
  } finally {
    await context.close();
    if (!opts.browser) await browser.close();
  }
}

/** Force text onto the cell grid: 1 glyph advance = 1 cell, 1 line = 1 cell. */
async function applyCellify(page, cell) {
  const advance = await page.evaluate(font => {
    const s = document.createElement("span");
    s.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:100px ${font};letter-spacing:0`;
    s.textContent = "M".repeat(50);
    document.body.appendChild(s);
    const w = s.getBoundingClientRect().width / 50 / 100;
    s.remove();
    return w;
  }, MONO_STACK);
  const fontPx = Math.min(cell.w / advance, cell.h * 0.95);
  const spacing = cell.w - advance * fontPx;
  await page.addStyleTag({
    content: `:where(body, body *):not(svg):not(svg *) {
  font-family: ${MONO_STACK} !important; font-size: ${fontPx.toFixed(3)}px !important;
  line-height: ${cell.h}px !important; letter-spacing: ${spacing.toFixed(3)}px !important;
  word-spacing: 0 !important; font-style: normal !important;
}`,
  });
}

/** Box-average a PNG into samples of sw x sh CSS px, in a blank page. */
async function downsample(context, png, sw, sh) {
  const page = await context.newPage();
  try {
    return await page.evaluate(
      async ({ b64, sw, sh }) => {
        const img = new Image();
        img.src = "data:image/png;base64," + b64;
        await img.decode();
        const W = img.naturalWidth;
        const H = img.naturalHeight;
        const canvas = document.createElement("canvas");
        canvas.width = W;
        canvas.height = H;
        const g = canvas.getContext("2d", { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, W, H).data;
        const w = Math.ceil(W / sw - 1e-6);
        const h = Math.ceil(H / sh - 1e-6);
        const out = new Uint8Array(w * h * 3);
        for (let sy = 0; sy < h; sy++) {
          const y0 = Math.round(sy * sh);
          const y1 = Math.min(H, Math.max(y0 + 1, Math.round((sy + 1) * sh)));
          for (let sx = 0; sx < w; sx++) {
            const x0 = Math.round(sx * sw);
            const x1 = Math.min(W, Math.max(x0 + 1, Math.round((sx + 1) * sw)));
            // Flat UI regions: majority color (crisp edges). Busy regions
            // (images, gradients): mean color.
            let r = 0, gg = 0, b = 0, n = 0;
            const keys = [];
            const counts = [];
            let busy = false;
            for (let y = y0; y < y1; y++) {
              for (let x = x0; x < x1; x++) {
                const k = (y * W + x) * 4;
                r += d[k];
                gg += d[k + 1];
                b += d[k + 2];
                n++;
                if (busy) continue;
                const key = (d[k] << 16) | (d[k + 1] << 8) | d[k + 2];
                const at = keys.indexOf(key);
                if (at >= 0) counts[at]++;
                else if (keys.length < 6) {
                  keys.push(key);
                  counts.push(1);
                } else busy = true;
              }
            }
            const o = (sy * w + sx) * 3;
            let best = -1;
            if (!busy) {
              best = 0;
              for (let q = 1; q < keys.length; q++) if (counts[q] > counts[best]) best = q;
            }
            if (best >= 0 && counts[best] * 2 >= n) {
              out[o] = keys[best] >> 16;
              out[o + 1] = (keys[best] >> 8) & 255;
              out[o + 2] = keys[best] & 255;
            } else {
              out[o] = Math.round(r / n);
              out[o + 1] = Math.round(gg / n);
              out[o + 2] = Math.round(b / n);
            }
          }
        }
        let bin = "";
        for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
        return { w, h, sw, sh, data: btoa(bin) };
      },
      { b64: png.toString("base64"), sw, sh },
    );
  } finally {
    await page.close();
  }
}

/**
 * Sample page-px rects of a screenshot into luma grids at (dw x dh) px per dot.
 * Each grid: { w, h, data: base64 luma bytes, tintHi, tintLo }: the mean
 * colors of the brighter and darker halves (the "ink" on dark / light pages).
 */
async function sampleDots(context, png, rects, dw, dh) {
  const page = await context.newPage();
  try {
    return await page.evaluate(
      async ({ b64, rects, dw, dh }) => {
        const img = new Image();
        img.src = "data:image/png;base64," + b64;
        await img.decode();
        const W = img.naturalWidth;
        const H = img.naturalHeight;
        const canvas = document.createElement("canvas");
        canvas.width = W;
        canvas.height = H;
        const g = canvas.getContext("2d", { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, W, H).data;
        return rects.map(([rx, ry, rw, rh]) => {
          const w = Math.max(1, Math.round(rw / dw));
          const h = Math.max(1, Math.round(rh / dh));
          const out = new Uint8Array(w * h);
          const rgb = [];
          for (let sy = 0; sy < h; sy++) {
            const y0 = Math.max(0, Math.floor(ry + (sy * rh) / h));
            const y1 = Math.min(H, Math.max(y0 + 1, Math.floor(ry + ((sy + 1) * rh) / h)));
            for (let sx = 0; sx < w; sx++) {
              const x0 = Math.max(0, Math.floor(rx + (sx * rw) / w));
              const x1 = Math.min(W, Math.max(x0 + 1, Math.floor(rx + ((sx + 1) * rw) / w)));
              let r = 0, gg = 0, b = 0, n = 0;
              for (let y = y0; y < y1; y++) {
                for (let x = x0; x < x1; x++) {
                  const k = (y * W + x) * 4;
                  r += d[k];
                  gg += d[k + 1];
                  b += d[k + 2];
                  n++;
                }
              }
              if (!n) continue;
              r /= n;
              gg /= n;
              b /= n;
              out[sy * w + sx] = Math.round(0.2126 * r + 0.7152 * gg + 0.0722 * b);
              rgb.push([r, gg, b, out[sy * w + sx]]);
            }
          }
          rgb.sort((p, q) => p[3] - q[3]);
          const mean = list => [0, 1, 2].map(c => Math.round(list.reduce((t, p) => t + p[c], 0) / Math.max(1, list.length)));
          const half = Math.floor(rgb.length / 2);
          let bin = "";
          for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
          return { w, h, data: btoa(bin), tintHi: mean(rgb.slice(half)), tintLo: mean(rgb.slice(0, Math.max(1, half))) };
        });
      },
      { b64: png.toString("base64"), rects, dw, dh },
    );
  } finally {
    await page.close();
  }
}

// ---------------------------------------------------------------------------
// In-page passes. Each must be self-contained (Playwright serializes them).

/**
 * Turn ::before / ::after with generated content into real (hidden-attributed)
 * <st-pseudo> elements so the DOM walk sees their text and boxes in place.
 * Counters are simulated in document order (counter-reset/-set/-increment on
 * elements and pseudo-elements, scoped per CSS Lists 3); `list-item` uses the
 * HTML list numbering. The originals are suppressed with content: none.
 */
function materializePseudo() {
  const VOID = new Set(["input", "img", "br", "hr", "meta", "link", "area", "base", "col", "embed", "source", "track", "wbr", "textarea", "select", "iframe", "video", "audio", "canvas", "object", "script", "style", "template", "head", "title", "svg"]);
  const SKIP_PROP = /^(content|counter-(reset|set|increment)|transition.*|animation.*|will-change)$/;
  const SIZE_PROP = /^(width|height|inline-size|block-size)$/;
  const counters = new Map();
  let quoteDepth = 0;
  const found = [];
  let skipped = 0;

  const stack = n => {
    if (!counters.has(n)) counters.set(n, []);
    return counters.get(n);
  };
  function parseList(str, def) {
    if (!str || str === "none") return [];
    const t = str.trim().split(/\s+/);
    const out = [];
    for (let i = 0; i < t.length; i++) {
      const name = t[i];
      if (/^-?\d+$/.test(name)) continue;
      const v = i + 1 < t.length && /^-?\d+$/.test(t[i + 1]) ? Number(t[i + 1]) : def;
      out.push([name, v]);
    }
    return out;
  }
  function applyCounters(cs, scope) {
    for (const [n, v] of parseList(cs.counterReset, 0)) {
      if (n === "list-item") continue;
      stack(n).push({ v });
      scope.push(n);
    }
    for (const [n, v] of parseList(cs.counterSet, 0)) {
      if (n === "list-item") continue;
      const s = stack(n);
      if (!s.length) {
        s.push({ v: 0 });
        scope.push(n);
      }
      s[s.length - 1].v = v;
    }
    for (const [n, v] of parseList(cs.counterIncrement, 1)) {
      if (n === "list-item") continue;
      const s = stack(n);
      if (!s.length) {
        s.push({ v: 0 });
        scope.push(n);
      }
      s[s.length - 1].v += v;
    }
  }

  const listCache = new Map();
  function listValue(li) {
    const parent = li.parentElement;
    if (!parent) return 1;
    if (!listCache.has(parent)) {
      const items = [...parent.children].filter(c => getComputedStyle(c).display === "list-item");
      const ol = parent.localName === "ol";
      const rev = ol && parent.reversed;
      let v = ol && parent.hasAttribute("start") ? parent.start : rev ? items.length : 1;
      const map = new Map();
      for (const it of items) {
        if (it.hasAttribute("value") && /^-?\d+$/.test(it.getAttribute("value").trim())) v = Number(it.getAttribute("value"));
        map.set(it, v);
        v += rev ? -1 : 1;
      }
      listCache.set(parent, map);
    }
    return listCache.get(parent).get(li) ?? 1;
  }

  function roman(n, upper) {
    if (n <= 0 || n >= 4000) return String(n);
    const t = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
    let s = "";
    for (const [v, r] of t) while (n >= v) {
      s += r;
      n -= v;
    }
    return upper ? s.toUpperCase() : s;
  }
  function alpha(n, upper) {
    if (n <= 0) return String(n);
    let s = "";
    while (n > 0) {
      n--;
      s = String.fromCharCode(97 + (n % 26)) + s;
      n = Math.floor(n / 26);
    }
    return upper ? s.toUpperCase() : s;
  }
  function fmt(n, style) {
    switch ((style || "decimal").trim()) {
      case "decimal-leading-zero": return (n < 10 && n >= 0 ? "0" : "") + n;
      case "lower-roman": return roman(n, false);
      case "upper-roman": return roman(n, true);
      case "lower-alpha": case "lower-latin": return alpha(n, false);
      case "upper-alpha": case "upper-latin": return alpha(n, true);
      case "disc": return "•";
      case "circle": return "◦";
      case "square": return "▪";
      case "none": return "";
      default: return String(n);
    }
  }
  function unescapeCss(s) {
    return s.replace(/\\([0-9a-fA-F]{1,6})\s?|\\(.)/g, (_, h, c) => (h ? String.fromCodePoint(parseInt(h, 16)) : c === "\n" ? "" : c));
  }
  function quotePair(cs, level) {
    const q = cs.quotes;
    if (q && q !== "auto" && q !== "none") {
      const parts = (q.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g) || []).map(p => unescapeCss(p.slice(1, -1)));
      const pairs = [];
      for (let i = 0; i + 1 < parts.length; i += 2) pairs.push([parts[i], parts[i + 1]]);
      if (pairs.length) return pairs[Math.min(level, pairs.length - 1)];
    }
    if (q === "none") return ["", ""];
    return level % 2 === 0 ? ["“", "”"] : ["‘", "’"];
  }
  function resolve(content, cs, host) {
    const tokens = content.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|counters?\([^)]*\)|attr\([^)]*\)|url\((?:"[^"]*"|'[^']*'|[^)]*)\)|[a-z-]+-gradient\([^)]*(?:\([^)]*\)[^)]*)*\)|(?:no-)?(?:open|close)-quote|\S+/g) || [];
    let text = "";
    let media = false;
    for (const tok of tokens) {
      if (tok[0] === '"' || tok[0] === "'") text += unescapeCss(tok.slice(1, -1));
      else if (tok.startsWith("counters(")) {
        const args = tok.slice(9, -1).match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^,\s]+/g) || [];
        const name = args[0];
        const sep = args[1] ? unescapeCss(args[1].replace(/^["']|["']$/g, "")) : ".";
        const vals = name === "list-item" ? [listValue(host.closest("li") || host)] : stack(name).map(c => c.v);
        text += (vals.length ? vals : [0]).map(v => fmt(v, args[2])).join(sep);
      } else if (tok.startsWith("counter(")) {
        const [name, style] = tok.slice(8, -1).split(",").map(s => s.trim());
        const s = name === "list-item" ? null : stack(name);
        const v = name === "list-item" ? listValue(host.closest("li") || host) : s.length ? s[s.length - 1].v : 0;
        text += fmt(v, style);
      } else if (tok.startsWith("attr(")) {
        const name = tok.slice(5, -1).trim().split(/\s+/)[0];
        text += host.getAttribute(name) ?? "";
      } else if (tok.startsWith("url(") || tok.includes("gradient(")) media = true;
      else if (tok === "open-quote") text += quotePair(cs, quoteDepth++)[0];
      else if (tok === "close-quote") text += quotePair(cs, Math.max(0, --quoteDepth))[1];
      else if (tok === "no-open-quote") quoteDepth++;
      else if (tok === "no-close-quote") quoteDepth = Math.max(0, quoteDepth - 1);
    }
    return { text, media };
  }
  const visibleBox = pcs =>
    (pcs.backgroundColor && !/rgba\(0, 0, 0, 0\)|transparent/.test(pcs.backgroundColor)) ||
    pcs.backgroundImage !== "none" ||
    ["Top", "Right", "Bottom", "Left"].some(s => parseFloat(pcs[`border${s}Width`]) > 0 && pcs[`border${s}Style`] !== "none");

  function pseudo(host, which, scope) {
    const pcs = getComputedStyle(host, which);
    if (!pcs.content || pcs.content === "none" || pcs.content === "normal" || pcs.display === "none") return;
    applyCounters(pcs, scope);
    if (VOID.has(host.localName)) {
      skipped++;
      return;
    }
    const { text, media } = resolve(pcs.content, pcs, host);
    if (!text && !media && !visibleBox(pcs)) return; // layout-only (clearfix) pseudo: leave it alone
    // Computed styles are live: snapshot before any mutation.
    const snap = [];
    for (const prop of pcs) snap.push([prop, pcs.getPropertyValue(prop)]);
    found.push({ host, which, text, media, snap, display: pcs.display, position: pcs.position, width: pcs.width, height: pcs.height });
  }

  function walk(el, scope) {
    const cs = getComputedStyle(el);
    if (cs.display === "none") return;
    applyCounters(cs, scope);
    const inner = [];
    pseudo(el, "::before", inner);
    for (const child of el.children) walk(child, inner);
    pseudo(el, "::after", inner);
    for (const n of inner) stack(n).pop();
  }
  walk(document.documentElement, []);

  // Mutate only after every pseudo has been resolved against the original page.
  for (const f of found) {
    const span = document.createElement("st-pseudo");
    span.setAttribute("hidden", ""); // keeps :not([hidden]) sibling selectors (space-y, divide-y) unaffected
    span.setAttribute("data-st-pseudo", f.which.slice(2));
    const positioned = f.position === "absolute" || f.position === "fixed";
    for (const [prop, value] of f.snap) {
      if (SKIP_PROP.test(prop)) continue;
      if (SIZE_PROP.test(prop) && f.text && !positioned) continue;
      span.style.setProperty(prop, value);
    }
    span.style.setProperty("display", f.display, "important");
    if (f.media) {
      span.setAttribute("data-st-media", "");
      if (f.display === "inline") span.style.setProperty("display", "inline-block", "important");
      if (f.width === "auto") span.style.setProperty("width", "16px");
      if (f.height === "auto") span.style.setProperty("height", "16px");
    }
    if (f.text) span.textContent = f.text;
    if (f.which === "::before") f.host.insertBefore(span, f.host.firstChild);
    else f.host.appendChild(span);
    f.host.setAttribute(f.which === "::before" ? "data-st-pb" : "data-st-pa", "");
  }
  const style = document.createElement("style");
  style.textContent = "[data-st-pb]::before, [data-st-pa]::after { content: none !important; }";
  document.head.appendChild(style);
  return { count: found.length, skipped };
}

function collectSurface({ hide, cellW, maxHeight }) {
  const sx = window.scrollX;
  const sy = window.scrollY;
  const de = document.documentElement;
  const body = document.body;
  const r2 = v => Math.round(v * 100) / 100;

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  const cache = new Map();
  function rgba(str) {
    if (!str || str === "transparent" || str === "none") return null;
    if (cache.has(str)) return cache.get(str);
    g.fillStyle = "#010203";
    g.fillStyle = str;
    let v = null;
    if (g.fillStyle !== "#010203" || /^rgba?\(\s*1,\s*2,\s*3\s*[,)]/.test(str)) {
      g.clearRect(0, 0, 1, 1);
      g.fillRect(0, 0, 1, 1);
      const d = g.getImageData(0, 0, 1, 1).data;
      v = d[3] === 0 ? null : [d[0], d[1], d[2], Math.round((d[3] / 255) * 1000) / 1000];
    }
    cache.set(str, v);
    return v;
  }
  const fade = (c, o) => (c && o < 1 ? [c[0], c[1], c[2], Math.round(c[3] * o * 1000) / 1000] : c);
  const COLOR_RE = /(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^()]*\)|#[0-9a-fA-F]{3,8}\b/g;

  function gradientColor(bi) {
    if (!bi || !bi.includes("gradient")) return null;
    const cs = (bi.match(COLOR_RE) || []).map(rgba).filter(Boolean);
    if (!cs.length) return null;
    const sum = cs.reduce((a, c) => [a[0] + c[0], a[1] + c[1], a[2] + c[2], a[3] + c[3]], [0, 0, 0, 0]);
    return [Math.round(sum[0] / cs.length), Math.round(sum[1] / cs.length), Math.round(sum[2] / cs.length), r2(sum[3] / cs.length)];
  }

  // Tailwind rings and hairline outlines are box-shadows with only a spread.
  function ringOf(bs) {
    if (!bs || bs === "none") return null;
    const parts = [];
    let depth = 0;
    let cur = "";
    for (const ch of bs) {
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      if (ch === "," && depth === 0) {
        parts.push(cur);
        cur = "";
      } else cur += ch;
    }
    parts.push(cur);
    let ring = null;
    for (const p of parts) {
      const color = rgba((p.match(COLOR_RE) || [])[0]);
      const lens = (p.replace(COLOR_RE, "").match(/-?[\d.]+px/g) || []).map(parseFloat);
      if (color && lens.length >= 4 && lens[0] === 0 && lens[1] === 0 && lens[2] === 0 && lens[3] > 0) ring = [r2(lens[3]), color, "solid"];
    }
    return ring;
  }

  const SKIP = new Set(["head", "script", "style", "noscript", "template", "meta", "link", "title"]);
  const MEDIA = new Set(["img", "svg", "canvas", "video", "picture", "iframe", "object", "embed"]);
  const CONTROL = new Set(["input", "textarea", "select"]);
  const INTERACTIVE =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex], [contenteditable=""], [contenteditable="true"], ' +
    ["button", "link", "checkbox", "radio", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "switch", "option", "combobox", "textbox", "searchbox", "slider", "spinbutton", "treeitem"]
      .map(r => `[role="${r}"]`)
      .join(", ");
  const hideSel = hide.length ? hide.join(",") : null;
  const boxes = [];
  const texts = [];
  const clips = [];
  const pins = [];
  const targets = [];
  const range = document.createRange();
  const stats = { stackingContexts: 1, topLayer: 0, markers: 0, pins: 0 };

  // ---- stacking-context tree (CSS 2.1 Appendix E, simplified) -------------
  // A group paints: self -> negative-z child contexts -> in-flow block
  // backgrounds -> inline content -> z-auto/z-0 positioned descendants and
  // contexts (tree order) -> positive-z contexts. "pseudo" groups are
  // positioned z-index:auto elements: painted atomically in their parent
  // context's z-0 layer, but their positioned descendants are hoisted.
  const group = (kind, z, tree) => ({ kind, z, tree, self: [], blocks: [], inlines: [], neg: [], flow: [], pos: [] });
  const root = group("sc", 0, 0);
  const topLayer = [];
  let seq = 0;

  function createsContext(el, cs, parentDisplay) {
    const p = cs.position;
    if (p === "fixed" || p === "sticky") return true;
    if ((p === "absolute" || p === "relative") && cs.zIndex !== "auto") return true;
    if (cs.zIndex !== "auto" && /flex|grid/.test(parentDisplay)) return true;
    if (Number(cs.opacity) < 1) return true;
    if (cs.transform !== "none" || cs.filter !== "none" || cs.perspective !== "none" || cs.clipPath !== "none") return true;
    if ((cs.backdropFilter && cs.backdropFilter !== "none") || (cs.maskImage && cs.maskImage !== "none") || (cs.webkitMaskImage && cs.webkitMaskImage !== "none")) return true;
    if (cs.mixBlendMode !== "normal" || cs.isolation === "isolate") return true;
    if (/transform|opacity|filter|perspective|clip-path|mask/.test(cs.willChange || "")) return true;
    if (/paint|layout|strict|content/.test(cs.contain || "")) return true;
    if (cs.containerType && cs.containerType !== "normal") return true;
    return false;
  }
  const inTopLayer = el => {
    try {
      return el.matches(":modal") || el.matches(":popover-open") || el === document.fullscreenElement;
    } catch {
      return false;
    }
  };

  function rectOf(el) {
    const r = el.getBoundingClientRect();
    return [r.left + sx, r.top + sy, r.width, r.height];
  }

  function intersect(a, b) {
    const x = Math.max(a[0], b[0]);
    const y = Math.max(a[1], b[1]);
    const rr = Math.min(a[0] + a[2], b[0] + b[2]);
    const bb = Math.min(a[1] + a[3], b[1] + b[3]);
    return [x, y, Math.max(0, rr - x), Math.max(0, bb - y)];
  }

  function childrenOf(el) {
    if (el.shadowRoot) return el.shadowRoot.childNodes;
    if (el.localName === "slot") {
      const a = el.assignedNodes({ flatten: true });
      return a.length ? a : el.childNodes;
    }
    return el.childNodes;
  }

  function transform(t, tt, first) {
    if (tt === "uppercase") return t.toUpperCase();
    if (tt === "lowercase") return t.toLowerCase();
    if (tt === "capitalize" && first) return t.charAt(0).toUpperCase() + t.slice(1);
    return t;
  }

  function pushRuns(frags, style, ctx, list, nid) {
    let run = null;
    const flush = () => {
      if (!run) return;
      const t = { r: [r2(run.x), r2(run.y), r2(run.w), r2(run.h)], t: run.t, ...style, c: ctx.clip, n: nid };
      if (ctx.pin >= 0) t.p = ctx.pin;
      texts.push(t);
      list.push(t);
      run = null;
    };
    for (const f of frags) {
      if (f.y > maxHeight) break;
      const gap = run ? f.x - (run.x + run.w) : 0;
      if (run && Math.abs(f.y - run.y) < 2 && gap > -1 && gap < cellW * 2.5) {
        run.t += " ".repeat(gap < 1 ? 0 : Math.max(1, Math.round(gap / cellW))) + f.t;
        run.w = f.x + f.w - run.x;
        run.h = Math.max(run.h, f.h);
      } else {
        flush();
        run = { ...f };
      }
    }
    flush();
  }

  function textNode(node, cs, ctx, list, nid) {
    const data = node.data;
    if (!/\S/.test(data)) return;
    const fg = fade(rgba(cs.webkitTextFillColor) || rgba(cs.color), ctx.op);
    if (!fg) return;
    const style = { fg };
    if (Number(cs.fontWeight) >= 600) style.b = 1;
    if ((cs.textDecorationLine || "").includes("underline")) style.u = 1;
    const tt = cs.textTransform;
    const frags = [];
    const re = /\S+/g;
    let m;
    while ((m = re.exec(data))) {
      const word = transform(m[0], tt, m.index === 0 || /\s/.test(data[m.index - 1]));
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      const rects = range.getClientRects();
      if (!rects.length) continue;
      if (rects.length === 1) {
        const rc = rects[0];
        if (rc.width > 0 || rc.height > 0) frags.push({ x: rc.left + sx, y: rc.top + sy, w: rc.width, h: rc.height, t: word });
        continue;
      }
      // A word broken across lines: place it character by character.
      let cur = null;
      for (let i = 0; i < m[0].length; ) {
        const cp = m[0].codePointAt(i);
        const len = cp > 0xffff ? 2 : 1;
        range.setStart(node, m.index + i);
        range.setEnd(node, m.index + i + len);
        const rc = range.getBoundingClientRect();
        const ch = word.slice(i, i + len);
        i += len;
        if (rc.width === 0 && rc.height === 0) continue;
        if (cur && Math.abs(rc.top + sy - cur.y) < 2) {
          cur.t += ch;
          cur.w = rc.right + sx - cur.x;
        } else {
          if (cur) frags.push(cur);
          cur = { x: rc.left + sx, y: rc.top + sy, w: rc.width, h: rc.height, t: ch };
        }
      }
      if (cur) frags.push(cur);
    }
    pushRuns(frags, style, ctx, list, nid);
  }

  function control(el, cs, r, ctx, list, nid) {
    const tag = el.localName;
    const type = (el.type || "").toLowerCase();
    let fg = fade(rgba(cs.color), ctx.op);
    let lines = null;
    if (tag === "input") {
      if (type === "checkbox") lines = [el.checked ? "[x]" : "[ ]"];
      else if (type === "radio") lines = [el.checked ? "(•)" : "( )"];
      else if (["hidden", "file", "range", "color", "image"].includes(type)) lines = null;
      else if (["submit", "button", "reset"].includes(type)) lines = [el.value || (type === "submit" ? "Submit" : "")];
      else if (el.value) lines = [type === "password" ? "•".repeat(el.value.length) : el.value];
      else if (el.placeholder) {
        lines = [el.placeholder];
        fg = fade(rgba(getComputedStyle(el, "::placeholder").color), ctx.op) || fg;
      }
    } else if (tag === "textarea") {
      if (el.value) lines = el.value.split("\n");
      else if (el.placeholder) {
        lines = el.placeholder.split("\n");
        fg = fade(rgba(getComputedStyle(el, "::placeholder").color), ctx.op) || fg;
      }
    } else if (tag === "select") {
      const opt = el.selectedOptions && el.selectedOptions[0];
      lines = [(opt ? opt.textContent.trim() : "") + " ▾"];
    }
    if (!lines || !fg) return;
    const padL = (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0);
    const padT = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.paddingTop) || 0);
    const lh = parseFloat(cs.lineHeight) || cellW * 2;
    const box = type === "checkbox" || type === "radio";
    const maxLines = tag === "textarea" ? Math.max(1, Math.floor((r[3] - 2 * padT) / lh)) : 1;
    lines.slice(0, maxLines).forEach((t, i) => {
      if (!t.trim()) return;
      const y = tag === "textarea" ? r[1] + padT + i * lh : r[1] + (r[3] - lh) / 2;
      const x = box ? r[0] : r[0] + padL;
      const run = { r: [r2(x), r2(y), r2(Math.max(1, box ? r[2] : r[2] - 2 * padL)), r2(lh)], t, fg, c: ctx.clip, n: nid };
      if (ctx.pin >= 0) run.p = ctx.pin;
      texts.push(run);
      list.push(run);
    });
  }

  // ---- list markers (::marker) ------------------------------------------------
  const listCache = new Map();
  function listValue(li) {
    const parent = li.parentElement;
    if (!parent) return 1;
    if (!listCache.has(parent)) {
      const items = [...parent.children].filter(c => getComputedStyle(c).display === "list-item");
      const ol = parent.localName === "ol";
      const rev = ol && parent.reversed;
      let v = ol && parent.hasAttribute("start") ? parent.start : rev ? items.length : 1;
      const map = new Map();
      for (const it of items) {
        if (it.hasAttribute("value") && /^-?\d+$/.test(it.getAttribute("value").trim())) v = Number(it.getAttribute("value"));
        map.set(it, v);
        v += rev ? -1 : 1;
      }
      listCache.set(parent, map);
    }
    return listCache.get(parent).get(li) ?? 1;
  }
  function roman(n, upper) {
    if (n <= 0 || n >= 4000) return String(n);
    const t = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
    let s = "";
    for (const [v, rr] of t) while (n >= v) {
      s += rr;
      n -= v;
    }
    return upper ? s.toUpperCase() : s;
  }
  function alpha(n, upper) {
    if (n <= 0) return String(n);
    let s = "";
    while (n > 0) {
      n--;
      s = String.fromCharCode(97 + (n % 26)) + s;
      n = Math.floor(n / 26);
    }
    return upper ? s.toUpperCase() : s;
  }
  const BULLET = { disc: "•", circle: "◦", square: "▪", "disclosure-open": "▾", "disclosure-closed": "▸" };
  function markerText(li, cs) {
    const mcs = getComputedStyle(li, "::marker");
    const c = mcs.content;
    if (c && c !== "normal" && c !== "none") {
      const parts = c.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|counter\([^)]*\)/g) || [];
      return { text: parts.map(p => (p[0] === '"' || p[0] === "'" ? p.slice(1, -1).replace(/\\([0-9a-fA-F]{1,6})\s?|\\(.)/g, (_, h, ch) => (h ? String.fromCodePoint(parseInt(h, 16)) : ch)) : String(listValue(li)))).join(""), mcs };
    }
    if (c === "none") return null;
    const type = cs.listStyleType;
    if (cs.listStyleImage && cs.listStyleImage !== "none") return { text: "• ", mcs };
    if (!type || type === "none") return null;
    if (type[0] === '"' || type[0] === "'") return { text: type.slice(1, -1), mcs };
    if (BULLET[type]) return { text: BULLET[type] + " ", mcs };
    const v = listValue(li);
    const s =
      type === "lower-roman" ? roman(v, false) :
      type === "upper-roman" ? roman(v, true) :
      type === "lower-alpha" || type === "lower-latin" ? alpha(v, false) :
      type === "upper-alpha" || type === "upper-latin" ? alpha(v, true) :
      type === "decimal-leading-zero" ? (v < 10 && v >= 0 ? "0" : "") + v :
      String(v);
    return { text: s + ". ", mcs };
  }
  function marker(li, cs, r, ctx, list, nid) {
    const m = markerText(li, cs);
    if (!m || !m.text.trim()) return;
    const fg = fade(rgba(m.mcs.color) || rgba(cs.color), ctx.op);
    if (!fg) return;
    range.selectNodeContents(li);
    const first = [...range.getClientRects()].find(rc => rc.width > 0 && rc.height > 0);
    const lineTop = first ? first.top + sy : r[1];
    const lineH = first ? first.height : parseFloat(cs.lineHeight) || cellW * 2;
    g.font = m.mcs.font || cs.font;
    const ls = parseFloat(cs.letterSpacing) || 0;
    const width = g.measureText(m.text).width + ls * [...m.text].length;
    const inside = cs.listStylePosition === "inside";
    const end = inside && first ? first.left + sx : r[0];
    const run = { r: [r2(end - width), r2(lineTop), r2(width), r2(lineH)], t: m.text.trimEnd(), fg, c: ctx.clip, n: nid, m: 1 };
    if (Number(m.mcs.fontWeight) >= 600) run.b = 1;
    if (ctx.pin >= 0) run.p = ctx.pin;
    texts.push(run);
    list.push(run);
    stats.markers++;
  }

  // ---- interactive targets ------------------------------------------------------
  function implicitRole(el) {
    const tag = el.localName;
    const type = (el.type || "").toLowerCase();
    if (tag === "a") return "link";
    if (tag === "button" || tag === "summary") return "button";
    if (tag === "select") return el.multiple || el.size > 1 ? "listbox" : "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "input") {
      if (type === "checkbox" || type === "radio") return type;
      if (type === "range") return "slider";
      if (type === "number") return "spinbutton";
      if (type === "search") return "searchbox";
      if (["submit", "button", "reset", "image"].includes(type)) return "button";
      return "textbox";
    }
    if (el.isContentEditable) return "textbox";
    return "generic";
  }
  function accName(el) {
    const clean = s => (s || "").replace(/\s+/g, " ").trim();
    const al = clean(el.getAttribute("aria-label"));
    if (al) return al;
    const lb = el.getAttribute("aria-labelledby");
    if (lb) {
      const t = clean(lb.split(/\s+/).map(id => document.getElementById(id)?.textContent || "").join(" "));
      if (t) return t;
    }
    const tag = el.localName;
    const type = (el.type || "").toLowerCase();
    if (CONTROL.has(tag)) {
      if (el.labels && el.labels.length) {
        const t = clean([...el.labels].map(l => l.textContent).join(" "));
        if (t) return t;
      }
      if (tag === "input" && ["submit", "button", "reset"].includes(type)) return el.value || type;
      if (el.placeholder) return clean(el.placeholder);
      if (el.title) return clean(el.title);
      if (tag === "select") return clean(el.selectedOptions?.[0]?.textContent);
      return "";
    }
    const t = clean(el.innerText || el.textContent);
    if (t) return t.length > 80 ? t.slice(0, 79) + "…" : t;
    if (el.title) return clean(el.title);
    const img = el.querySelector("img[alt]");
    return img ? clean(img.alt) : "";
  }
  function target(el, r, ctx, list, id) {
    const tag = el.localName;
    const t = { r: r.map(r2), c: ctx.clip, n: [id, id], role: el.getAttribute("role") || implicitRole(el), name: accName(el), tag };
    if (ctx.pin >= 0) t.p = ctx.pin;
    if (tag === "input") t.type = (el.type || "text").toLowerCase();
    if (tag === "a") t.href = el.getAttribute("href");
    if (CONTROL.has(tag) && t.type !== "password" && el.value) t.value = String(el.value).slice(0, 80);
    const state = {};
    if (el.disabled === true || el.getAttribute("aria-disabled") === "true" || (CONTROL.has(tag) || tag === "button" ? !!el.closest("fieldset[disabled]") : false)) state.disabled = true;
    if (el === document.activeElement && el !== body) state.focus = true;
    if (el.checked === true || el.getAttribute("aria-checked") === "true") state.checked = true;
    if (el.getAttribute("aria-pressed") === "true") state.pressed = true;
    if (el.getAttribute("aria-selected") === "true") state.selected = true;
    const exp = el.getAttribute("aria-expanded");
    if (exp) state.expanded = exp === "true";
    if (tag === "summary" && el.parentElement?.localName === "details") state.expanded = el.parentElement.open;
    if (el.tabIndex >= 0) t.tab = el.tabIndex;
    if (Object.keys(state).length) t.s = state;
    targets.push(t);
    list.push(t);
    return t;
  }

  // ---- the walk ------------------------------------------------------------------
  function visit(el, ctx) {
    const tag = el.localName;
    if (SKIP.has(tag)) return;
    if (hideSel && el.matches(hideSel)) return;
    const cs = getComputedStyle(el);
    if (cs.display === "none") return;
    const op = ctx.op * (cs.opacity === "" ? 1 : Number(cs.opacity));
    if (op < 0.02) return;
    const id = ++seq;
    const visible = cs.visibility === "visible";
    const r = rectOf(el);
    // data-jai-scene islands are opaque media rendered by the Braille scene engine.
    const scene = el.getAttribute("data-jai-scene");
    const media = MEDIA.has(tag) || el.hasAttribute("data-st-media") || scene != null;
    const position = cs.position;

    // Stacking: which paint group does this element (and its subtree) join?
    let grp = null;
    const top = el !== de && inTopLayer(el);
    if (el === de) grp = root;
    else if (top) {
      grp = group("sc", 0, id);
      stats.topLayer++;
    } else if (createsContext(el, cs, ctx.parentDisplay)) {
      const z = cs.zIndex === "auto" ? 0 : parseInt(cs.zIndex, 10) || 0;
      grp = group("sc", z, id);
      (z < 0 ? ctx.sc.neg : z > 0 ? ctx.sc.pos : ctx.sc.flow).push(grp);
      stats.stackingContexts++;
    } else if (position !== "static") {
      grp = group("pseudo", 0, id);
      ctx.sc.flow.push(grp);
    }

    // Pins: fixed and top-layer elements stay in the viewport; sticky ones
    // stick within their containing block. Fixed escapes ancestor clips.
    let pin = ctx.pin;
    let clip = ctx.clip;
    if (position === "fixed" || top) {
      pins.push({ k: "fixed", r: r.map(r2) });
      pin = pins.length - 1;
      clip = -1;
      el.setAttribute("data-st-pin", "");
    } else if (position === "sticky") {
      const t = parseFloat(cs.top);
      const parent = el.parentElement;
      let lim = null;
      if (parent) {
        const pr = rectOf(parent);
        const pcs = getComputedStyle(parent);
        lim = pr[1] + pr[3] - (parseFloat(pcs.paddingBottom) || 0) - (parseFloat(pcs.borderBottomWidth) || 0);
      }
      pins.push({ k: "sticky", r: r.map(r2), top: Number.isNaN(t) ? null : r2(t), lim: lim === null ? null : r2(lim) });
      pin = pins.length - 1;
      el.setAttribute("data-st-pin", "");
    }
    if (top) {
      // ::backdrop sits directly under the top-layer element, over everything else.
      const bd = fade(rgba(getComputedStyle(el, "::backdrop").backgroundColor), 1);
      if (bd) {
        const bdg = group("sc", 0, id);
        pins.push({ k: "fixed", r: [0, 0, window.innerWidth, window.innerHeight] });
        const box = { r: [sx, sy, window.innerWidth, window.innerHeight], c: -1, bg: bd, b: null, rad: 0, n: [id, id], p: pins.length - 1 };
        boxes.push(box);
        bdg.self.push(box);
        topLayer.push(bdg);
      }
      topLayer.push(grp);
    }
    if (pin !== ctx.pin) stats.pins++;
    const here = { ...ctx, pin, clip, op };
    const selfList = grp ? grp.self : ctx.owner.blocks;
    const inlineList = grp ? grp.inlines : ctx.owner.inlines;

    let box = null;
    if (visible && r[2] > 0 && r[3] > 0 && cs.display !== "contents" && r[1] < maxHeight) {
      const bg = fade(rgba(cs.backgroundColor) || gradientColor(cs.backgroundImage), op);
      const sides = ["Top", "Right", "Bottom", "Left"].map(S => {
        const w = parseFloat(cs[`border${S}Width`]) || 0;
        const st = cs[`border${S}Style`];
        if (w <= 0 || st === "none" || st === "hidden") return null;
        const c = fade(rgba(cs[`border${S}Color`]), op);
        return c ? [r2(w), c, st] : null;
      });
      let b = sides.some(Boolean) ? sides : null;
      if (!b) {
        const ring = ringOf(cs.boxShadow);
        if (ring) {
          const rc = [ring[0], fade(ring[1], op), ring[2]];
          b = [rc, rc, rc, rc];
        }
      }
      const isMedia = media || (cs.backgroundImage || "").includes("url(");
      if (bg || b || isMedia) {
        box = { r: r.map(r2), c: clip, bg, b, rad: Math.round(parseFloat(cs.borderTopLeftRadius) || 0), n: [id, id] };
        if (pin >= 0) box.p = pin;
        if (isMedia) {
          box.k = "media";
          box.fg = fade(rgba(cs.color), op);
          if (scene != null) box.scene = scene;
        }
        boxes.push(box);
        (isMedia && !grp ? inlineList : selfList).push(box);
      }
      if (el.matches(INTERACTIVE)) target(el, r, here, selfList, id);
      if (CONTROL.has(tag)) control(el, cs, r, here, inlineList, id);
      if (cs.display === "list-item") marker(el, cs, r, here, inlineList, id);
    }
    if (media || CONTROL.has(tag)) {
      if (box) box.n[1] = seq;
      for (let i = targets.length - 1; i >= 0 && targets[i].n[0] >= id; i--) if (targets[i].n[0] === id) targets[i].n[1] = seq;
      return;
    }
    let childClip = clip;
    if ((cs.overflowX !== "visible" || cs.overflowY !== "visible") && cs.display !== "contents") {
      const bl = parseFloat(cs.borderLeftWidth) || 0;
      const bt = parseFloat(cs.borderTopWidth) || 0;
      const br = parseFloat(cs.borderRightWidth) || 0;
      const bb = parseFloat(cs.borderBottomWidth) || 0;
      let c = [r[0] + bl, r[1] + bt, Math.max(0, r[2] - bl - br), Math.max(0, r[3] - bt - bb)];
      if (clip >= 0) c = intersect(c, clips[clip]);
      clips.push(c.map(r2));
      childClip = clips.length - 1;
    }
    const childCtx = {
      sc: grp && grp.kind === "sc" ? grp : ctx.sc,
      owner: grp ?? ctx.owner,
      clip: childClip,
      op,
      pin,
      parentDisplay: cs.display,
    };
    for (const node of childrenOf(el)) {
      if (node.nodeType === 3) {
        if (!visible) continue;
        const pcs = node.parentElement && node.parentElement !== el ? getComputedStyle(node.parentElement) : cs;
        textNode(node, pcs, childCtx, inlineList, id);
      } else if (node.nodeType === 1) visit(node, childCtx);
    }
    if (box) box.n[1] = seq;
    for (let i = targets.length - 1; i >= 0 && targets[i].n[0] >= id; i--) if (targets[i].n[0] === id) targets[i].n[1] = seq;
  }

  visit(de, { sc: root, owner: root, clip: -1, op: 1, pin: -1, parentDisplay: "block" });

  // ---- flatten the stacking tree into paint order -----------------------------
  let ord = 0;
  const byZ = (a, b) => a.z - b.z || a.tree - b.tree;
  const byTree = (a, b) => a.tree - b.tree;
  function emit(gp) {
    for (const it of gp.self) it.o = ord++;
    gp.neg.sort(byZ).forEach(emit);
    for (const it of gp.blocks) it.o = ord++;
    for (const it of gp.inlines) it.o = ord++;
    gp.flow.sort(byTree).forEach(emit);
    gp.pos.sort(byZ).forEach(emit);
  }
  emit(root);
  topLayer.forEach(emit);
  boxes.sort((a, b) => a.o - b.o);
  texts.sort((a, b) => a.o - b.o);
  targets.forEach((t, i) => (t.i = i + 1));

  const docW = Math.max(de.scrollWidth, body ? body.scrollWidth : 0, window.innerWidth);
  const docH = Math.min(maxHeight, Math.max(de.scrollHeight, body ? body.scrollHeight : 0, window.innerHeight));
  let bg = rgba(getComputedStyle(de).backgroundColor) || (body && rgba(getComputedStyle(body).backgroundColor));
  if (!bg) bg = [255, 255, 255, 1];
  const a = bg[3];
  const pageBg = [0, 1, 2].map(i => Math.round(bg[i] * a + 255 * (1 - a)));
  return {
    title: document.title,
    page: { width: docW, height: docH, bg: pageBg, vh: window.innerHeight },
    clips,
    pins,
    boxes,
    texts,
    targets,
    stats,
  };
}
