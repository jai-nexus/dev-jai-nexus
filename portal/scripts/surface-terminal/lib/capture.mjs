// surface-terminal / capture
// Any web surface -> Surface IR (schema jai.surface-term.ir.v0).
//
// The browser lays the surface out at a width tied to the target canvas
// (cols x cell width). With "cellify" on (the default), every text node is
// forced to a monospace font whose advance is exactly one cell wide and whose
// line height is exactly one cell tall, so text lands on the cell grid without
// drift; boxes, borders, and spacing keep the surface's own layout. The IR is
// geometry plus colors and is the portable hand-off to the pure rasterizer.

import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";

export const IR_SCHEMA = "jai.surface-term.ir.v0";
export const MONO_STACK = `"DejaVu Sans Mono", "JetBrains Mono", Menlo, Consolas, "Liberation Mono", monospace`;
export const DEFAULT_HIDE = ["nextjs-portal"]; // Next.js dev overlay

const STABILIZE_CSS = `*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; scroll-behavior: auto !important; }`;
const HIDE_TEXT_CSS = `* { -webkit-text-fill-color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; }
input::placeholder, textarea::placeholder { -webkit-text-fill-color: transparent !important; color: transparent !important; }`;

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
  try {
    if (opts.cookies?.length && /^https?:/.test(url)) {
      const origin = new URL(url).origin;
      await context.addCookies(opts.cookies.map(([name, value]) => ({ name, value, url: origin })));
    }
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: "load", timeout: opts.timeout ?? 60000 });
    await page.addStyleTag({ content: STABILIZE_CSS + "\n" + hide.map(s => `${s} { display: none !important; }`).join("\n") });
    if (cellify) await applyCellify(page, geo.cell);
    await page.evaluate(() => document.fonts?.ready);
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
      boxes: dom.boxes,
      texts: dom.texts,
      raster: null,
    };
    if (opts.raster) {
      if (opts.raster === "chrome") await page.addStyleTag({ content: HIDE_TEXT_CSS });
      const png = await page.screenshot({
        clip: { x: 0, y: 0, width: dom.page.width, height: dom.page.height },
        animations: "disabled",
        caret: "hide",
      });
      ir.raster = { kind: opts.raster, ...(await downsample(context, png, geo.cell.w, geo.cell.h / 2)) };
    }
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

// ---------------------------------------------------------------------------
// Runs inside the page. Must be self-contained (it is serialized by Playwright).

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
  const hideSel = hide.length ? hide.join(",") : null;
  const boxes = [];
  const texts = [];
  const clips = [];
  const range = document.createRange();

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

  function pushRuns(frags, style, clip) {
    let run = null;
    const flush = () => {
      if (run) texts.push({ r: [r2(run.x), r2(run.y), r2(run.w), r2(run.h)], t: run.t, ...style, c: clip });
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

  function textNode(node, cs, clip, o) {
    const data = node.data;
    if (!/\S/.test(data)) return;
    const fg = fade(rgba(cs.webkitTextFillColor) || rgba(cs.color), o);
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
    pushRuns(frags, style, clip);
  }

  function control(el, cs, r, clip, o) {
    const tag = el.localName;
    const type = (el.type || "").toLowerCase();
    let fg = fade(rgba(cs.color), o);
    let lines = null;
    if (tag === "input") {
      if (type === "checkbox") lines = [el.checked ? "[x]" : "[ ]"];
      else if (type === "radio") lines = [el.checked ? "(•)" : "( )"];
      else if (["hidden", "file", "range", "color", "image"].includes(type)) lines = null;
      else if (["submit", "button", "reset"].includes(type)) lines = [el.value || (type === "submit" ? "Submit" : "")];
      else if (el.value) lines = [type === "password" ? "•".repeat(el.value.length) : el.value];
      else if (el.placeholder) {
        lines = [el.placeholder];
        fg = fade(rgba(getComputedStyle(el, "::placeholder").color), o) || fg;
      }
    } else if (tag === "textarea") {
      if (el.value) lines = el.value.split("\n");
      else if (el.placeholder) {
        lines = el.placeholder.split("\n");
        fg = fade(rgba(getComputedStyle(el, "::placeholder").color), o) || fg;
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
      texts.push({ r: [r2(x), r2(y), r2(Math.max(1, box ? r[2] : r[2] - 2 * padL)), r2(lh)], t, fg, c: clip });
    });
  }

  function visit(el, clip, op) {
    const tag = el.localName;
    if (SKIP.has(tag)) return;
    if (hideSel && el.matches(hideSel)) return;
    const cs = getComputedStyle(el);
    if (cs.display === "none") return;
    const o = op * (cs.opacity === "" ? 1 : Number(cs.opacity));
    if (o < 0.02) return;
    const visible = cs.visibility === "visible";
    const r = rectOf(el);
    const media = MEDIA.has(tag);
    if (visible && r[2] > 0 && r[3] > 0 && cs.display !== "contents" && r[1] < maxHeight) {
      const bg = fade(rgba(cs.backgroundColor) || gradientColor(cs.backgroundImage), o);
      const sides = ["Top", "Right", "Bottom", "Left"].map(S => {
        const w = parseFloat(cs[`border${S}Width`]) || 0;
        const st = cs[`border${S}Style`];
        if (w <= 0 || st === "none" || st === "hidden") return null;
        const c = fade(rgba(cs[`border${S}Color`]), o);
        return c ? [r2(w), c, st] : null;
      });
      let b = sides.some(Boolean) ? sides : null;
      if (!b) {
        const ring = ringOf(cs.boxShadow);
        if (ring) {
          const rc = [ring[0], fade(ring[1], o), ring[2]];
          b = [rc, rc, rc, rc];
        }
      }
      const isMedia = media || (cs.backgroundImage || "").includes("url(");
      if (bg || b || isMedia) {
        const box = { r: r.map(r2), c: clip, bg, b, rad: Math.round(parseFloat(cs.borderTopLeftRadius) || 0) };
        if (isMedia) {
          box.k = "media";
          box.fg = fade(rgba(cs.color), o);
        }
        boxes.push(box);
      }
      if (tag === "input" || tag === "textarea" || tag === "select") control(el, cs, r, clip, o);
    }
    if (media || tag === "input" || tag === "textarea" || tag === "select") return;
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
    for (const node of childrenOf(el)) {
      if (node.nodeType === 3) {
        if (!visible) continue;
        const pcs = node.parentElement && node.parentElement !== el ? getComputedStyle(node.parentElement) : cs;
        textNode(node, pcs, childClip, o);
      } else if (node.nodeType === 1) visit(node, childClip, o);
    }
  }

  visit(de, -1, 1);

  const docW = Math.max(de.scrollWidth, body ? body.scrollWidth : 0, window.innerWidth);
  const docH = Math.min(maxHeight, Math.max(de.scrollHeight, body ? body.scrollHeight : 0, window.innerHeight));
  let bg = rgba(getComputedStyle(de).backgroundColor) || (body && rgba(getComputedStyle(body).backgroundColor));
  if (!bg) bg = [255, 255, 255, 1];
  const a = bg[3];
  const pageBg = [0, 1, 2].map(i => Math.round(bg[i] * a + 255 * (1 - a)));
  return {
    title: document.title,
    page: { width: docW, height: docH, bg: pageBg },
    clips,
    boxes,
    texts,
  };
}
