// surface-terminal / braille-plots
// The engine's graph views as region-parameterised plots on a
// BrailleFramebuffer, plus a project-agnostic declarative scene renderer:
//
//   renderScene(fb, scene, state, ctx?) -> { targets, panels, title }
//
// A scene is a preset name ("finance", "surface3d:loss", ...), a single panel
// ({ type: "force", nodes, edges }), or { title, panels: [...] } where each
// panel has a `type` and optional `at: [col, row, w, h]` (cells, or fractions
// of the canvas when w and h are <= 1). Panel types: bento, surface3d, pulsar,
// lorenz, lissajous, ohlc, macd, depth, sankey, force, violin, radar, regress.
// Data-bearing types take custom data (candles, stages/flows, nodes/edges,
// groups, points, axes/values) or fall back to the engine's deterministic
// datasets (xorshift seed 0x5A17E9, or `seed`).
//
// Spatial targets (force nodes, sankey stages, the latest and hovered OHLC
// candle) come back as hit-map entries so --interactive can index them.

import { DEFAULT_STATE, clamp, clamp01, lerp } from "./braille-core.mjs";

export const SCENE_SCHEMA = "jai.surface-term.scene.v0";
export const PANEL_TYPES = ["bento", "surface3d", "pulsar", "lorenz", "lissajous", "ohlc", "macd", "depth", "sankey", "force", "violin", "radar", "regress"];
export const SURFACES = ["sinc", "loss", "saddle", "torus"];

// ---------------------------------------------------------------------------
// Deterministic datasets

/** The engine's xorshift32 PRNG, values in [0, 1) on a 1e5 grid. */
export function makeRng(seed = 0x5a17e9) {
  let s = seed | 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

function gauss(rng) {
  const u1 = Math.max(1e-6, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** SMA20, Bollinger (2 sigma) and MACD (12, 26, 9) over candles, in place. */
export function enrichCandles(arr) {
  let ema12 = arr[0]?.close ?? 0;
  let ema26 = ema12;
  let sig = 0;
  for (let i = 0; i < arr.length; i++) {
    const w0 = Math.max(0, i - 19);
    let sum = 0;
    for (let j = w0; j <= i; j++) sum += arr[j].close;
    const mean = sum / (i - w0 + 1);
    let sq = 0;
    for (let j = w0; j <= i; j++) sq += (arr[j].close - mean) ** 2;
    const sd = Math.max(0.8, Math.sqrt(sq / (i - w0 + 1)));
    ema12 = arr[i].close * (2 / 13) + ema12 * (11 / 13);
    ema26 = arr[i].close * (2 / 27) + ema26 * (25 / 27);
    const macd = ema12 - ema26;
    sig = macd * 0.2 + sig * 0.8;
    Object.assign(arr[i], { sma20: mean, std: sd, bbUp: mean + 2 * sd, bbLo: mean - 2 * sd, macd, sig, hist: macd - sig });
  }
  return arr;
}

function syntheticCandles(rng, count = 64, start = 142.5) {
  const arr = [];
  let price = start;
  for (let i = 0; i < count; i++) {
    const drift = Math.sin(i * 0.16) * 1.15 + (rng() - 0.48) * 3.1;
    const open = price;
    const close = Math.max(85, open + drift);
    const high = Math.max(open, close) + rng() * 2.6 + 0.35;
    const low = Math.min(open, close) - rng() * 2.5 - 0.35;
    const vol = Math.round(1400 + Math.abs(drift) * 620 + rng() * 800);
    price = close;
    arr.push({ open, high, low, close, vol });
  }
  return arr;
}

function syntheticScatter(rng, n = 120) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const x = clamp(0.06 + 0.88 * (i / (n - 1)) + gauss(rng) * 0.025, 0.04, 0.96);
    pts.push({ x, y: clamp(0.18 + 0.64 * x + gauss(rng) * 0.095, 0.05, 0.95) });
  }
  return pts;
}

let DEFAULTS = null;
/** The engine's datasets: one PRNG stream, candles first, then the scatter. */
export function defaultData() {
  if (DEFAULTS) return DEFAULTS;
  const rng = makeRng(0x5a17e9);
  const candles = enrichCandles(syntheticCandles(rng, 64));
  const points = syntheticScatter(rng, 120);
  DEFAULTS = {
    candles,
    points,
    nodes: [
      { id: "NEXUS", x: 0.5, y: 0.48, mass: 2.0 },
      { id: "INGRESS", x: 0.18, y: 0.3, mass: 1.1 },
      { id: "ROUTER", x: 0.33, y: 0.24, mass: 1.2 },
      { id: "MOD-A", x: 0.28, y: 0.72, mass: 1.0 },
      { id: "MOD-B", x: 0.5, y: 0.8, mass: 1.0 },
      { id: "MOD-C", x: 0.68, y: 0.24, mass: 1.0 },
      { id: "QUORUM", x: 0.74, y: 0.64, mass: 1.4 },
      { id: "GOV-IR", x: 0.86, y: 0.38, mass: 1.2 },
      { id: "LEDGER", x: 0.87, y: 0.76, mass: 1.0 },
      { id: "SHARD-0", x: 0.14, y: 0.62, mass: 0.9 },
    ],
    edges: [[1, 2], [2, 0], [1, 9], [9, 3], [3, 0], [4, 0], [0, 5], [0, 6], [5, 7], [6, 7], [6, 8], [4, 6], [2, 5]],
    stages: [
      [{ name: "CLI-STREAM", h: 0.54 }, { name: "API-BATCH", h: 0.36 }],
      [{ name: "RTR-ALPHA", h: 0.44 }, { name: "RTR-BETA", h: 0.44 }],
      [{ name: "MOD-45D", h: 0.3 }, { name: "MOD-CORE", h: 0.34 }, { name: "MOD-GOV", h: 0.24 }],
      [{ name: "VERIFIED", h: 0.74 }, { name: "QUARANTINE", h: 0.14 }],
    ],
    flows: [
      [0, 0, 0, 0.32, 0.55], [0, 0, 1, 0.16, 0.3], [0, 1, 0, 0.08, 0.25], [0, 1, 1, 0.24, 0.45],
      [1, 0, 0, 0.22, 0.58], [1, 0, 1, 0.18, 0.35], [1, 1, 1, 0.14, 0.45], [1, 1, 2, 0.22, 0.28],
      [2, 0, 0, 0.26, 0.6], [2, 1, 0, 0.28, 0.42], [2, 1, 1, 0.04, 0.22], [2, 2, 0, 0.14, 0.34], [2, 2, 1, 0.08, 0.25],
    ],
    groups: [
      { name: "SHARD-A", med: 0.36, q1: 0.26, q3: 0.47, lo: 0.11, hi: 0.68, skew: 0.0 },
      { name: "SHARD-B", med: 0.52, q1: 0.39, q3: 0.64, lo: 0.19, hi: 0.85, skew: 0.25 },
      { name: "QUORUM", med: 0.31, q1: 0.24, q3: 0.39, lo: 0.12, hi: 0.54, skew: -0.1 },
      { name: "EDGE-GW", med: 0.61, q1: 0.46, q3: 0.74, lo: 0.22, hi: 0.92, skew: 0.3 },
    ],
    axes: ["LAT", "TPUT", "QUOR", "VRAM", "DIFF", "AUTH", "MESH", "TAIL"],
    baseline: [0.78, 0.66, 0.88, 0.72, 0.84, 0.76, 0.69, 0.74],
    values: [0.92, 0.89, 0.97, 0.81, 0.95, 0.9, 0.86, 0.88],
  };
  return DEFAULTS;
}

// ---------------------------------------------------------------------------
// Data normalisation (custom JSON -> plot inputs)

const num = (v, name) => {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`scene: ${name} must be a number, got ${JSON.stringify(v)}`);
  return n;
};

/** Candles from [{open,high,low,close,vol}], [{o,h,l,c,v}], [[o,h,l,c,v]], or { seed, count }. */
export function normalizeCandles(p) {
  if (Array.isArray(p.candles)) {
    if (!p.candles.length) throw new Error("scene: ohlc.candles is empty");
    const arr = p.candles.map((c, i) => {
      const [o, h, l, cl, v] = Array.isArray(c) ? c : [c.open ?? c.o, c.high ?? c.h, c.low ?? c.l, c.close ?? c.c, c.vol ?? c.volume ?? c.v ?? 0];
      const open = num(o, `candles[${i}].open`);
      const close = num(cl, `candles[${i}].close`);
      return { open, high: Math.max(num(h, `candles[${i}].high`), open, close), low: Math.min(num(l, `candles[${i}].low`), open, close), close, vol: Number(v) || 0, t: c.t ?? c.time };
    });
    return enrichCandles(arr);
  }
  if (p.seed != null || p.count != null) return enrichCandles(syntheticCandles(makeRng(p.seed ?? 0x5a17e9), clamp(Math.round(p.count ?? 64), 2, 2000)));
  return defaultData().candles;
}

/** Force graph from nodes (strings or {id,label,mass,x,y,fixed}) and edges ([a,b] or {source,target}; ids or indexes). */
export function normalizeForce(p) {
  const d = defaultData();
  if (!p.nodes) return { nodes: d.nodes.map(n => ({ ...n })), edges: d.edges.map(e => [...e]) };
  const nodes = p.nodes.map((n, i) => {
    const o = typeof n === "string" ? { id: n } : { ...n };
    if (o.id == null) o.id = o.label ?? `N${i}`;
    o.id = String(o.id);
    return o;
  });
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const ref = (v, where) => {
    const i = typeof v === "number" ? v : index.get(String(v));
    if (i == null || i < 0 || i >= nodes.length) throw new Error(`scene: force edge ${where} refers to unknown node ${JSON.stringify(v)}`);
    return i;
  };
  const edges = (p.edges ?? []).map((e, k) => {
    const [a, b] = Array.isArray(e) ? e : [e.source ?? e.from, e.target ?? e.to];
    return [ref(a, `${k}.source`), ref(b, `${k}.target`)];
  });
  // Unplaced nodes start on a circle, hubs (by degree) nearer the centre.
  const degree = nodes.map((_, i) => edges.filter(e => e[0] === i || e[1] === i).length);
  const maxDeg = Math.max(1, ...degree);
  nodes.forEach((n, i) => {
    const ang = (i / nodes.length) * Math.PI * 2 - Math.PI / 2;
    const rad = 0.36 - 0.2 * (degree[i] / maxDeg);
    if (n.x == null) n.x = 0.5 + Math.cos(ang) * rad;
    if (n.y == null) n.y = 0.52 + Math.sin(ang) * rad * 0.9;
    n.mass ??= 1 + degree[i] / maxDeg;
  });
  return { nodes, edges };
}

/**
 * Sankey stages and flows. Stages: [[{name, h}|{name, value}|"name", ...], ...].
 * Flows: engine tuples [stage, src, dst, fraction, density], or objects
 * {source, target, value, density?} with node names (target in the next
 * stage) or [stage, index] pairs. Values are scaled so the fullest stage
 * fills the panel.
 */
export function normalizeSankey(p) {
  const d = defaultData();
  if (!p.stages) return { stages: d.stages.map(s => s.map(n => ({ ...n, value: n.h }))), flows: d.flows.map(f => ({ s: f[0], a: f[1], b: f[2], frac: f[3], density: f[4], value: f[3] })) };
  const stages = p.stages.map((st, s) => {
    if (!Array.isArray(st) || !st.length) throw new Error(`scene: sankey.stages[${s}] must be a non-empty array`);
    return st.map(n => (typeof n === "string" ? { name: n } : { ...n, name: String(n.name ?? n.id) }));
  });
  if (stages.length < 2) throw new Error("scene: sankey needs at least 2 stages");
  const find = (name, s) => stages[s]?.findIndex(n => n.name === String(name)) ?? -1;
  const flows = (p.flows ?? []).map((f, k) => {
    if (Array.isArray(f)) return { s: f[0], a: f[1], b: f[2], value: num(f[3], `flows[${k}][3]`), density: f[4] };
    const v = num(f.value ?? f.v ?? 1, `flows[${k}].value`);
    if (Array.isArray(f.source)) return { s: f.source[0], a: f.source[1], b: Array.isArray(f.target) ? f.target[1] : f.target, value: v, density: f.density };
    for (let s = 0; s < stages.length - 1; s++) {
      const a = find(f.source ?? f.from, s);
      const b = find(f.target ?? f.to, s + 1);
      if (a >= 0 && b >= 0) return { s, a, b, value: v, density: f.density };
    }
    throw new Error(`scene: sankey flow ${k} (${f.source ?? f.from} -> ${f.target ?? f.to}) does not join adjacent stages`);
  });
  for (const f of flows) {
    if (!stages[f.s]?.[f.a] || !stages[f.s + 1]?.[f.b]) throw new Error(`scene: sankey flow [${f.s}, ${f.a}, ${f.b}] is out of range`);
  }
  // Node values default to the larger of their in- and out-flow.
  stages.forEach((st, s) =>
    st.forEach((n, i) => {
      const out = flows.filter(f => f.s === s && f.a === i).reduce((t, f) => t + f.value, 0);
      const inn = flows.filter(f => f.s === s - 1 && f.b === i).reduce((t, f) => t + f.value, 0);
      n.value = n.h ?? n.value ?? Math.max(out, inn, 0);
    }),
  );
  const fractions = stages.every(st => st.every(n => n.h != null));
  const scale = fractions ? 1 : 0.9 / Math.max(1e-9, ...stages.map(st => st.reduce((t, n) => t + n.value, 0)));
  const maxFlow = Math.max(1e-9, ...flows.map(f => f.value));
  stages.forEach(st => st.forEach(n => (n.h = n.value * scale)));
  flows.forEach(f => {
    f.frac = fractions ? f.value : f.value * scale;
    f.density ??= 0.25 + 0.35 * (f.value / maxFlow);
  });
  return { stages, flows };
}

function quantile(sorted, q) {
  const at = (sorted.length - 1) * q;
  const lo = Math.floor(at);
  return sorted[lo] + (sorted[Math.min(sorted.length - 1, lo + 1)] - sorted[lo]) * (at - lo);
}

/** Violin groups: {name, med, q1, q3, lo, hi, skew} in 0..1, or {name, samples:[...]} (shared scale). */
export function normalizeViolins(p) {
  if (!p.groups) return defaultData().groups;
  const all = p.groups.flatMap(g => g.samples ?? []);
  const lo = all.length ? Math.min(...all) : 0;
  const span = all.length ? Math.max(1e-9, Math.max(...all) - lo) : 1;
  return p.groups.map((g, i) => {
    if (!g.samples) return { skew: 0, ...g, name: String(g.name ?? `G${i}`) };
    const s = g.samples.map(v => 0.04 + 0.92 * ((num(v, `groups[${i}].samples`) - lo) / span)).sort((a, b) => a - b);
    const med = quantile(s, 0.5);
    return { name: String(g.name ?? `G${i}`), med, q1: quantile(s, 0.25), q3: quantile(s, 0.75), lo: s[0], hi: s[s.length - 1], skew: clamp((quantile(s, 0.5) - (s[0] + s[s.length - 1]) / 2) * -2, -0.4, 0.4) };
  });
}

/** Regression points: [{x,y}] or [[x,y]] (scaled to 0..1), or { seed, n }. */
export function normalizePoints(p) {
  if (Array.isArray(p.points)) {
    const raw = p.points.map((q, i) => (Array.isArray(q) ? { x: num(q[0], `points[${i}][0]`), y: num(q[1], `points[${i}][1]`) } : { x: num(q.x, `points[${i}].x`), y: num(q.y, `points[${i}].y`) }));
    if (raw.length < 3) throw new Error("scene: regress needs at least 3 points");
    const sx = [Math.min(...raw.map(q => q.x)), Math.max(...raw.map(q => q.x))];
    const sy = [Math.min(...raw.map(q => q.y)), Math.max(...raw.map(q => q.y))];
    return raw.map(q => ({ x: 0.04 + 0.92 * ((q.x - sx[0]) / Math.max(1e-9, sx[1] - sx[0])), y: 0.05 + 0.9 * ((q.y - sy[0]) / Math.max(1e-9, sy[1] - sy[0])) }));
  }
  if (p.seed != null || p.n != null) return syntheticScatter(makeRng(p.seed ?? 0x5a17e9), clamp(Math.round(p.n ?? 120), 3, 5000));
  return defaultData().points;
}

function regression(pts) {
  const n = pts.length;
  const meanX = pts.reduce((t, q) => t + q.x, 0) / n;
  const meanY = pts.reduce((t, q) => t + q.y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (const q of pts) {
    sxx += (q.x - meanX) ** 2;
    sxy += (q.x - meanX) * (q.y - meanY);
  }
  const slope = sxy / Math.max(1e-6, sxx);
  const intercept = meanY - slope * meanX;
  const sse = pts.reduce((t, q) => t + (q.y - (intercept + slope * q.x)) ** 2, 0);
  return { n, meanX, sxx, slope, intercept, se: Math.sqrt(sse / Math.max(1, n - 2)) };
}

// ---------------------------------------------------------------------------
// Plot context: a panel's dot region, its cell rect, and text helpers.

function region(fb, cells, state, sim, key) {
  const [c, r, w, h] = cells;
  return {
    fb,
    state,
    sim,
    key,
    cells,
    // inner dot region (inside the frame, engine-style padding)
    x: (c + 1) * 2 + 2,
    y: (r + 1) * 4 + 2,
    w: Math.max(4, (w - 2) * 2 - 4),
    h: Math.max(4, (h - 2) * 4 - 4),
    clip: [(c + 1) * 2, (r + 1) * 4, (c + w - 1) * 2, (r + h - 1) * 4],
    // text stays inside the frame
    text(col, row, str, lum = 0.9) {
      const s = String(str);
      const len = [...s].length;
      const cc = clamp(Math.round(col), c + 1, Math.max(c + 1, c + w - 1 - len));
      const rr = clamp(Math.round(row), r + 1, r + h - 2);
      fb.putStr(cc, rr, s, lum, { bounds: [c + 1, c + w - 1] });
      return [cc, rr];
    },
  };
}

const live = state => 1 - (state.fillP ?? 1); // micro-pulse gain: 0 when locked

function project3D(x, y, z, yaw, pitch, cx, cy, scale) {
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const rx = x * cosY - y * sinY;
  const ry = x * sinY + y * cosY;
  const py = ry * sinP - z * cosP;
  const depth = ry * cosP + z * sinP;
  const persp = 1 / (1 + depth * 0.16);
  return { sx: cx + rx * scale * persp, sy: cy + py * scale * persp, depth };
}

export function surfaceZ(preset, u, v, phase) {
  if (preset === "loss") {
    const w1 = -0.92 * Math.exp(-((u + 0.45) ** 2 + (v + 0.35) ** 2) * 3.4);
    const w2 = -0.76 * Math.exp(-((u - 0.48) ** 2 + (v - 0.42) ** 2) * 4.2);
    const ridge = 0.42 * Math.exp(-(u * u + v * v) * 6.5);
    const bowl = 0.24 * (u * u + v * v);
    const ripple = 0.07 * Math.sin(u * 6 - phase * 1.8) * Math.cos(v * 6);
    return clamp(w1 + w2 + ridge + bowl + 0.35 + ripple, -1, 1);
  }
  if (preset === "saddle") {
    const ru = u * Math.cos(phase * 0.4) - v * Math.sin(phase * 0.4);
    const rv = u * Math.sin(phase * 0.4) + v * Math.cos(phase * 0.4);
    return clamp(0.78 * (ru * ru - rv * rv), -1, 1);
  }
  if (preset === "torus") {
    const rr = Math.hypot(u, v);
    const ang = Math.atan2(v, u);
    const ring = Math.exp(-(((rr - 0.58) / 0.24) ** 2));
    const twist = Math.cos(3 * ang - phase * 1.6 + rr * 4);
    return clamp(ring * (0.65 + 0.35 * twist) * 1.5 - 0.55, -1, 1);
  }
  const rad = Math.hypot(u, v) * 8.8 + 0.0001;
  return clamp((Math.sin(rad - phase * 2.4) / (1 + rad * 0.34)) * 1.15, -1, 1);
}

// ---------------------------------------------------------------------------
// Plots (each draws into P's dot region; returns optional targets)

function plotSurface3D(P, p) {
  const { fb, state } = P;
  const preset = SURFACES.includes(String(p.preset ?? "sinc").toLowerCase()) ? String(p.preset ?? "sinc").toLowerCase() : "sinc";
  const floor = p.floor ?? true;
  const cube = p.cube ?? true;
  const n = clamp(Math.round(p.grid ?? (P.w > 160 ? 22 : 14)), 4, 48);
  const cx = P.x + P.w * 0.5;
  const cy = P.y + P.h * (floor ? 0.47 : 0.52);
  const scale = Math.min(P.w, P.h) * (floor ? 0.34 : 0.38);
  const { yaw, pitch, phase } = state;
  if (cube) {
    const corners = [[-1, -1, -1.05], [1, -1, -1.05], [1, 1, -1.05], [-1, 1, -1.05], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map(q => project3D(q[0], q[1], q[2], yaw, pitch, cx, cy, scale));
    for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0], [0, 4], [1, 5], [2, 6], [3, 7]]) fb.drawDashedLine(corners[a].sx, corners[a].sy, corners[b].sx, corners[b].sy, 0.28, 4);
    P.text(corners[1].sx / 2, corners[1].sy / 4, "X", 0.78);
    P.text(corners[2].sx / 2, corners[2].sy / 4, "Y", 0.78);
    P.text(corners[4].sx / 2, corners[4].sy / 4, "Z", 0.88);
  }
  if (floor) {
    const steps = 26;
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps; j++) {
        const u = (i / steps) * 2 - 1;
        const v = (j / steps) * 2 - 1;
        const band = Math.abs((((surfaceZ(preset, u, v, phase) + 1) * 3.5) % 1) - 0.5);
        if (band < 0.13) {
          const fp = project3D(u, v, -1.05, yaw, pitch, cx, cy, scale);
          fb.fillBayer(fp.sx, fp.sy, 0.45, 0.34);
        }
      }
    }
  }
  const verts = new Array((n + 1) * (n + 1));
  for (let iu = 0; iu <= n; iu++) {
    for (let iv = 0; iv <= n; iv++) {
      const u = (iu / n) * 2 - 1;
      const v = (iv / n) * 2 - 1;
      const z = surfaceZ(preset, u, v, phase);
      verts[iu * (n + 1) + iv] = { ...project3D(u, v, z, yaw, pitch, cx, cy, scale), z };
    }
  }
  const quads = [];
  for (let iu = 0; iu < n; iu++) {
    for (let iv = 0; iv < n; iv++) {
      const a = verts[iu * (n + 1) + iv];
      const b = verts[(iu + 1) * (n + 1) + iv];
      const c = verts[(iu + 1) * (n + 1) + iv + 1];
      const d = verts[iu * (n + 1) + iv + 1];
      quads.push({ a, b, c, d, depth: (a.depth + b.depth + c.depth + d.depth) / 4, z: (a.z + b.z + c.z + d.z) / 4, slope: Math.hypot(b.z - a.z, d.z - a.z) * (n * 0.35) });
    }
  }
  // Back to front, with stable ties, so occlusion is deterministic.
  quads.forEach((q, i) => (q.i = i));
  quads.sort((q1, q2) => q2.depth - q1.depth || q1.i - q2.i);
  quads.forEach((q, k) => {
    const minX = Math.max(P.x, Math.floor(Math.min(q.a.sx, q.b.sx, q.c.sx, q.d.sx)));
    const maxX = Math.min(P.x + P.w - 1, Math.ceil(Math.max(q.a.sx, q.b.sx, q.c.sx, q.d.sx)));
    const minY = Math.max(P.y, Math.floor(Math.min(q.a.sy, q.b.sy, q.c.sy, q.d.sy)));
    const maxY = Math.min(P.y + P.h - 1, Math.ceil(Math.max(q.a.sy, q.b.sy, q.c.sy, q.d.sy)));
    const shade = clamp01(0.18 + (q.z + 1) * 0.28 + q.slope * 0.22);
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    fb.clearDotRect(minX + 1, minY + 1, maxX - 1, maxY - 1);
    for (let py = minY + 1; py <= maxY - 1; py++) {
      for (let px = minX + 1; px <= maxX - 1; px++) {
        if (Math.abs(px - midX) + Math.abs(py - midY) <= (maxX - minX + maxY - minY) * 0.45) fb.fillBayer(px, py, shade, 0.52);
      }
    }
    const wire = clamp(0.5 + (q.z + 1) * 0.25, 0.42, 1);
    fb.drawLine(q.a.sx, q.a.sy, q.b.sx, q.b.sy, wire);
    fb.drawLine(q.a.sx, q.a.sy, q.d.sx, q.d.sy, wire);
    if (k > quads.length - n * 2) {
      fb.drawLine(q.b.sx, q.b.sy, q.c.sx, q.c.sy, wire);
      fb.drawLine(q.d.sx, q.d.sy, q.c.sx, q.c.sy, wire);
    }
  });
}

function plotPulsar(P, p) {
  const { fb, state } = P;
  const ridges = clamp(Math.round(p.ridges ?? (P.h > 100 ? 22 : 12)), 1, 80);
  const top = 6;
  const usable = Math.max(16, P.h - top - 4);
  const step = usable / ridges;
  const amp = Math.min(26, step * 3.8);
  const phase = state.phase;
  for (let r = 0; r < ridges; r++) {
    const rn = r / Math.max(1, ridges - 1);
    const base = Math.round(P.y + top + r * step + amp * 0.55);
    let prevX = P.x;
    let prevY = base;
    for (let px = P.x; px < P.x + P.w; px++) {
      const u = ((px - P.x) / Math.max(1, P.w - 1)) * 2 - 1;
      const e1 = Math.exp(-(((u + 0.14 * Math.sin(r * 0.45 + phase * 0.9)) / 0.2) ** 2));
      const e2 = 0.62 * Math.exp(-(((u - 0.24 * Math.cos(r * 0.35 - phase * 0.7)) / 0.14) ** 2));
      const carrier = 0.55 + 0.45 * Math.cos(u * 20 - phase * 3.4 + r * 0.85);
      const noise = 0.08 * Math.sin(u * 43 + r * 3.1 + phase * 2);
      const signal = clamp01((e1 + e2) * carrier + noise * (1 - Math.abs(u) * 0.5));
      const y = Math.round(base - signal * amp);
      fb.clearDotRect(px, y + 1, px, Math.min(P.y + P.h - 1, base + 2));
      for (let fy = y + 1; fy <= Math.min(base, y + 5); fy++) fb.fillBayer(px, fy, signal * 0.65, 0.48);
      const lum = clamp(0.46 + rn * 0.54, 0.45, 1);
      if (px > P.x) fb.drawLine(prevX, prevY, px, y, lum);
      else fb.setDot(px, y, lum);
      prevX = px;
      prevY = y;
    }
  }
}

function plotOhlc(P, p) {
  const { fb, state } = P;
  const candles = normalizeCandles(p);
  const N = candles.length;
  const n = clamp(Math.round(p.count ?? Math.min(N, Math.max(8, Math.floor(P.w / 3.4)))), 1, N);
  const start = N - n;
  const hudRow = p.hud === false || P.cells[3] < 8 ? -1 : P.cells[1] + 1;
  const top = hudRow >= 0 ? Math.max(P.y, (hudRow + 1) * 4 + 2) : P.y;
  const H = P.y + P.h - top;
  let minP = Infinity;
  let maxP = -Infinity;
  for (let i = start; i < N; i++) {
    minP = Math.min(minP, candles[i].low, candles[i].bbLo);
    maxP = Math.max(maxP, candles[i].high, candles[i].bbUp);
  }
  const pad = (maxP - minP) * 0.08 || 1;
  minP -= pad;
  maxP += pad;
  const yOf = v => top + H - 2 - ((v - minP) / (maxP - minP)) * (H - 4);
  const stride = P.w / n;
  let prev = null;
  for (let k = 0; k < n; k++) {
    const cd = candles[start + k];
    const cx = Math.round(P.x + (k + 0.5) * stride);
    const up = Math.round(yOf(cd.bbUp));
    const lo = Math.round(yOf(cd.bbLo));
    const sma = Math.round(yOf(cd.sma20));
    const span = Math.max(1, Math.floor(stride * 0.5));
    for (let bx = cx - span; bx <= cx + span; bx++) for (let by = up; by <= lo; by++) fb.fillBayer(bx, by, 0.19, 0.3);
    if (prev) {
      fb.drawDashedLine(prev.x, prev.up, cx, up, 0.46, 3);
      fb.drawDashedLine(prev.x, prev.lo, cx, lo, 0.46, 3);
      fb.drawLine(prev.x, prev.sma, cx, sma, 0.72);
    }
    prev = { x: cx, up, lo, sma };
  }
  const hover = state.hover ? { x: state.hover[0] * 2 + 1, y: state.hover[1] * 4 + 2 } : null;
  let hoverK = -1;
  const boxes = [];
  for (let k = 0; k < n; k++) {
    const idx = start + k;
    const cd = candles[idx];
    // Live tick on the last candle while THINKING; zero once locked.
    const tick = idx === N - 1 ? Math.sin(state.phase * 3.8) * 1.35 * live(state) : 0;
    const close = cd.close + tick;
    const high = Math.max(cd.high, close);
    const low = Math.min(cd.low, close);
    const cx = Math.round(P.x + (k + 0.5) * stride);
    const yH = Math.round(yOf(high));
    const yL = Math.round(yOf(low));
    const yO = Math.round(yOf(cd.open));
    const yC = Math.round(yOf(close));
    const bull = close >= cd.open;
    const t0 = Math.min(yO, yC);
    const b0 = Math.max(yO, yC);
    fb.drawLine(cx, yH, cx, yL, bull ? 0.9 : 0.48);
    const hw = stride >= 3.2 ? 1 : 0;
    for (let by = t0; by <= Math.max(t0 + 1, b0); by++) {
      for (let bx = cx - hw; bx <= cx + hw; bx++) {
        if (bull) fb.writeDot(bx, by, 1);
        else fb.writeDot(bx, by, by === t0 || by === b0 || bx === cx - hw || bx === cx + hw ? 0.58 : 0.14);
      }
    }
    boxes.push({ k, idx, cx, yH, yL, close, high, low, cd });
    if (hover && Math.abs(hover.x - cx) <= stride * 0.55 && hover.y >= top && hover.y <= P.y + P.h + 40) hoverK = k;
  }
  if (hoverK >= 0) fb.drawDashedLine(boxes[hoverK].cx, top, boxes[hoverK].cx, top + H - 1, 0.65, 3);
  const shown = boxes[hoverK >= 0 ? hoverK : boxes.length - 1];
  if (hudRow >= 0) {
    const c = shown.cd;
    P.text(P.cells[0] + 2, hudRow, `O:${c.open.toFixed(2)}  H:${shown.high.toFixed(2)}  L:${shown.low.toFixed(2)}  C:${shown.close.toFixed(2)}  VOL:${c.vol}  2σ:±${(c.std * 2).toFixed(2)}`, 0.96);
  }
  if (p.axis ?? P.cells[2] >= 40) {
    const col = P.cells[0] + P.cells[2] - 9;
    P.text(col, top / 4 + 1, maxP.toFixed(1), 0.72);
    P.text(col, (top + H / 2) / 4, ((maxP + minP) / 2).toFixed(1), 0.72);
    P.text(col, (top + H) / 4 - 1, minP.toFixed(1), 0.72);
  }
  const target = (b, role, label) => ({
    role,
    name: `${label} C:${b.close.toFixed(2)}`,
    dots: [b.cx - 1, Math.round(yOf(b.high)), b.cx + 1, Math.round(yOf(b.low))],
    data: { index: b.idx, open: b.cd.open, high: b.high, low: b.low, close: b.close, vol: b.cd.vol, ...(b.cd.t != null ? { t: b.cd.t } : {}) },
  });
  const targets = [target(boxes[boxes.length - 1], "candle", "latest")];
  if (hoverK >= 0 && hoverK !== boxes.length - 1) targets.push({ ...target(boxes[hoverK], "candle", "hovered"), s: { selected: true } });
  return { targets, minP, maxP };
}

function plotMacd(P, p) {
  const { fb } = P;
  const candles = normalizeCandles(p);
  const N = candles.length;
  const zero = Math.round(P.y + P.h * 0.5);
  fb.drawDashedLine(P.x, zero, P.x + P.w, zero, 0.35, 3);
  const m = clamp(Math.round(p.count ?? Math.min(44, N)), 1, N);
  const start = N - m;
  let maxM = 0.5;
  for (let i = start; i < N; i++) maxM = Math.max(maxM, Math.abs(candles[i].macd), Math.abs(candles[i].sig), Math.abs(candles[i].hist) * 1.4);
  const stride = P.w / m;
  let prev = null;
  for (let k = 0; k < m; k++) {
    const d = candles[start + k];
    const cx = Math.round(P.x + (k + 0.5) * stride);
    const hy = Math.round(zero - (d.hist / maxM) * (P.h * 0.44));
    for (let py = Math.min(zero, hy); py <= Math.max(zero, hy); py++) fb.writeDot(cx, py, d.hist >= 0 ? 0.85 : 0.42);
    const my = Math.round(zero - (d.macd / maxM) * (P.h * 0.44));
    const sy = Math.round(zero - (d.sig / maxM) * (P.h * 0.44));
    if (prev) {
      fb.drawLine(prev.x, prev.my, cx, my, 1);
      fb.drawDashedLine(prev.x, prev.sy, cx, sy, 0.56, 3);
    }
    prev = { x: cx, my, sy };
  }
}

function plotDepth(P, p) {
  const { fb } = P;
  const bids = p.bids;
  const asks = p.asks;
  const mid = Math.round(P.x + P.w * 0.5);
  const bot = P.y + P.h - 1;
  fb.drawDashedLine(mid, P.y, mid, bot, 0.4, 3);
  // Engine curves: depth = dist^k1 * k2 + stepped(dist, steps) * k3
  const side = (dir, data, lum, level, fillLum, k1, k2, steps, k3) => {
    let prevY = bot;
    const half = Math.max(1, P.w * 0.5);
    const cum = data ? cumulative(data) : null;
    for (let px = mid + dir * 2; dir < 0 ? px >= P.x : px < P.x + P.w; px += dir) {
      const dist = Math.abs(px - mid) / half;
      const depth = cum ? cum(dist) : clamp01(Math.pow(dist, k1) * k2 + (Math.floor(dist * steps) / steps) * k3);
      const y = Math.round(bot - depth * (P.h - 2));
      fb.drawLine(px - dir, prevY, px, y, lum);
      for (let fy = y + 1; fy <= bot; fy++) fb.fillBayer(px, fy, level, fillLum);
      prevY = y;
    }
  };
  side(-1, bids, 0.96, 0.45, 0.56, 0.72, 0.75, 9, 0.22);
  side(1, asks, 0.74, 0.25, 0.38, 0.76, 0.72, 8, 0.25);
}

/** Cumulative depth from [size, ...] levels nearest-first, as f(dist 0..1) -> 0..1. */
function cumulative(levels) {
  const sizes = levels.map(v => Math.max(0, Number(Array.isArray(v) ? v[1] : v.size ?? v) || 0));
  const total = sizes.reduce((t, v) => t + v, 0) || 1;
  const cum = [];
  let run = 0;
  for (const s of sizes) cum.push((run += s) / total);
  return dist => cum[Math.min(cum.length - 1, Math.floor(dist * cum.length))] ?? 0;
}

function plotRadar(P, p) {
  const { fb, state } = P;
  const d = defaultData();
  const axes = (p.axes ?? d.axes.slice(0, clamp(Math.round(p.spokes ?? 8), 3, 8))).map(String);
  const k = axes.length;
  const values = p.values ?? d.values;
  const baseline = p.baseline ?? (p.values ? null : d.baseline);
  const cx = P.x + P.w * 0.5;
  const cy = P.y + P.h * 0.52;
  const maxR = Math.min(P.w, P.h) * 0.39;
  for (const ring of [0.34, 0.67, 1]) {
    for (let s = 0; s < k; s++) {
      const a0 = (s / k) * Math.PI * 2 - Math.PI / 2;
      const a1 = ((s + 1) / k) * Math.PI * 2 - Math.PI / 2;
      fb.drawDashedLine(cx + Math.cos(a0) * maxR * ring, cy + Math.sin(a0) * maxR * ring, cx + Math.cos(a1) * maxR * ring, cy + Math.sin(a1) * maxR * ring, 0.28, 3);
    }
  }
  const cand = [];
  const base = [];
  for (let s = 0; s < k; s++) {
    const ang = (s / k) * Math.PI * 2 - Math.PI / 2;
    fb.drawDashedLine(cx, cy, cx + Math.cos(ang) * maxR, cy + Math.sin(ang) * maxR, 0.28, 4);
    const pulse = 0.04 * Math.sin(state.phase * 2.4 + s) * live(state);
    const rc = maxR * clamp01(num(values[s % values.length], "radar.values") + pulse);
    cand.push([cx + Math.cos(ang) * rc, cy + Math.sin(ang) * rc]);
    if (baseline) {
      const rb = maxR * clamp01(num(baseline[s % baseline.length], "radar.baseline"));
      base.push([cx + Math.cos(ang) * rb, cy + Math.sin(ang) * rb]);
    }
    P.text((cx + Math.cos(ang) * (maxR + 7)) / 2 - 1, (cy + Math.sin(ang) * (maxR + 6)) / 4, axes[s], 0.82);
  }
  const minX = Math.max(P.x, Math.floor(cx - maxR));
  const maxX = Math.min(P.x + P.w - 1, Math.ceil(cx + maxR));
  const minY = Math.max(P.y, Math.floor(cy - maxR));
  const maxY = Math.min(P.y + P.h - 1, Math.ceil(cy + maxR));
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      let inside = false;
      for (let i = 0, j = cand.length - 1; i < cand.length; j = i++) {
        const [xi, yi] = cand[i];
        const [xj, yj] = cand[j];
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-6) + xi) inside = !inside;
      }
      if (inside) fb.fillBayer(px, py, 0.28, 0.44);
    }
  }
  if (base.length) {
    base.push(base[0]);
    for (let i = 1; i < base.length; i++) fb.drawDashedLine(base[i - 1][0], base[i - 1][1], base[i][0], base[i][1], 0.56, 3);
  }
  cand.push(cand[0]);
  fb.drawPolyline(cand, 1);
}

/** Lorenz trail as a pure function of phase (cached incrementally in `sim`). */
function lorenzTrail(phase, sim, key) {
  const want = Math.max(0, Math.round(phase * 120));
  let st = sim?.get(key);
  if (!st || st.steps > want) {
    let x = 0.1;
    let y = 0;
    let z = 0;
    const f = dt => {
      const dx = 10 * (y - x);
      const dy = x * (28 - z) - y;
      const dz = x * y - (8 / 3) * z;
      x += dx * dt;
      y += dy * dt;
      z += dz * dt;
    };
    for (let i = 0; i < 200; i++) f(0.008);
    const pts = [];
    for (let i = 0; i < 900; i++) {
      f(0.0075);
      pts.push([x, y, z]);
    }
    st = { pts, steps: 0 };
  }
  const pts = st.pts;
  let [x, y, z] = pts[pts.length - 1];
  for (; st.steps < want; st.steps++) {
    const dx = 10 * (y - x);
    const dy = x * (28 - z) - y;
    const dz = x * y - (8 / 3) * z;
    x += dx * 0.0065;
    y += dy * 0.0065;
    z += dz * 0.0065;
    pts.shift();
    pts.push([x, y, z]);
  }
  sim?.set(key, st);
  return pts;
}

function plotLorenz(P, p) {
  const { fb, state } = P;
  const pts = lorenzTrail(state.phase, P.sim, P.key + ":lorenz");
  const [c, r, w, h] = P.cells;
  const marginals = p.marginals ?? w >= 48;
  const mainW = marginals ? Math.floor(P.w * 0.66) : P.w;
  const cx = P.x + mainW * 0.5;
  const cy = P.y + P.h * 0.52;
  const sc = Math.min(mainW, P.h) * 0.38;
  for (let i = 1; i < pts.length; i++) {
    const a = project3D(pts[i - 1][0] / 24, pts[i - 1][1] / 24, (pts[i - 1][2] - 25) / 24, state.yaw, state.pitch, cx, cy, sc);
    const b = project3D(pts[i][0] / 24, pts[i][1] / 24, (pts[i][2] - 25) / 24, state.yaw, state.pitch, cx, cy, sc);
    fb.drawLine(a.sx, a.sy, b.sx, b.sy, clamp(0.18 + Math.pow(i / pts.length, 1.5) * 0.82, 0.18, 1));
  }
  if (!marginals) return;
  const sideCol = c + Math.floor(w * 0.7);
  const sideW = c + w - 1 - sideCol;
  const half = Math.floor((h - 3) / 2);
  if (sideW < 8 || half < 4) return;
  fb.drawCellFrame(sideCol, r + 1, sideW, half, "X-Z PROJECTION", 0.35);
  fb.drawCellFrame(sideCol, r + 1 + half, sideW, h - 2 - half, "Y-Z PROJECTION", 0.35);
  const sx = (sideCol + 1) * 2;
  const sw = (sideW - 2) * 2;
  const sh = (half - 2) * 4;
  for (let i = 1; i < pts.length; i += 2) {
    const q = pts[i];
    fb.setDot(sx + ((q[0] + 24) / 48) * sw, (r + 2) * 4 + (1 - q[2] / 52) * sh, 0.72);
    fb.setDot(sx + ((q[1] + 28) / 56) * sw, (r + 2 + half) * 4 + (1 - q[2] / 52) * sh, 0.72);
  }
}

function plotLissajous(P, p) {
  const { fb, state } = P;
  const ratios = (p.ratios ?? [[3, 2], [5, 4], [7, 4]]).map(q => (Array.isArray(q) ? q : String(q).split(":").map(Number)));
  const topH = Math.floor(P.h * 0.56);
  const slot = Math.floor(P.w / ratios.length);
  ratios.forEach(([fx, fy], k) => {
    const rcx = P.x + k * slot + slot * 0.5;
    const rcy = P.y + topH * 0.48;
    const rad = Math.min(slot, topH) * 0.38;
    let prev = null;
    for (let s = 0; s <= 220; s++) {
      const t = (s / 220) * Math.PI * 2;
      const q = [rcx + Math.sin(fx * t + state.phase * 1.4) * rad, rcy + Math.sin(fy * t) * rad];
      if (prev) fb.drawLine(prev[0], prev[1], q[0], q[1], 0.92);
      prev = q;
    }
    P.text(rcx / 2 - 2, (P.y + topH) / 4, `ω=${fx}:${fy}`, 0.84);
  });
  const y0 = P.y + topH + 6;
  const fh = P.y + P.h - y0;
  const bins = clamp(Math.round(p.bins ?? 32), 4, 128);
  const bs = Math.max(1, Math.floor(P.w / bins));
  for (let b = 0; b < bins; b++) {
    const harm = Math.exp(-(((b - 4) / 2.2) ** 2)) + 0.78 * Math.exp(-(((b - 11) / 2.6) ** 2)) + 0.52 * Math.exp(-(((b - 21) / 3.4) ** 2));
    const jit = 0.14 * Math.sin(state.phase * 4 + b * 0.9) * live(state);
    const barH = Math.round(clamp01(harm * 0.85 + 0.12 + jit) * fh);
    const bx = P.x + b * bs;
    for (let py = y0 + fh - barH; py < y0 + fh; py++) for (let px = bx; px < bx + Math.max(1, bs - 2); px++) fb.fillBayer(px, py, 0.45 + (1 - b / bins) * 0.5, 0.86);
  }
}

function plotSankey(P, p) {
  const { fb, state } = P;
  const { stages, flows } = normalizeSankey(p);
  const S = stages.length;
  const stageX = stages.map((_, s) => Math.round(P.x + 8 + (s * (P.w - 18)) / Math.max(1, S - 1)));
  const topY = P.y + 8;
  const avail = Math.max(8, P.h - 12);
  const boxes = stages.map((st, s) => {
    const gap = (avail * 0.1) / Math.max(1, st.length - 1);
    let cur = topY;
    return st.map(nd => {
      const nh = Math.max(2, Math.round(nd.h * avail * 0.88));
      const b = { name: nd.name, value: nd.value, x: stageX[s], y0: cur, y1: cur + nh, out: cur, in: cur, stage: s };
      cur += nh + gap;
      return b;
    });
  });
  flows.forEach((f, k) => {
    const src = boxes[f.s][f.a];
    const dst = boxes[f.s + 1][f.b];
    const thick = Math.max(3, Math.round(f.frac * avail * 0.88));
    const sy0 = src.out;
    const sy1 = Math.min(src.y1, sy0 + thick);
    src.out = sy1;
    const dy0 = dst.in;
    const dy1 = Math.min(dst.y1, dy0 + thick);
    dst.in = dy1;
    fb.drawCubicRibbon(src.x + 4, sy0, sy1, dst.x - 4, dy0, dy1, f.density, 0.84);
    if ((state.fillP ?? 1) < 0.99) {
      const t = (((state.phase * 0.55 + k * 0.19) % 1) + 1) % 1;
      const px = Math.round(lerp(src.x + 4, dst.x - 4, t));
      const py = Math.round(lerp((sy0 + sy1) / 2, (dy0 + dy1) / 2, t * t * (3 - 2 * t)));
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) fb.writeDot(px + dx, py + dy, 1);
    }
  });
  const targets = [];
  for (const st of boxes) {
    for (const nb of st) {
      for (let py = nb.y0; py <= nb.y1; py++) for (let px = nb.x - 3; px <= nb.x + 3; px++) fb.writeDot(px, py, 1);
      const len = [...nb.name].length;
      const col = nb.stage < S - 1 ? (nb.x + 6) / 2 : (nb.x - 6) / 2 - len;
      const at = P.text(col, (nb.y0 + nb.y1) / 8, nb.name, 0.96);
      targets.push({ role: "stage", name: nb.name, dots: [nb.x - 3, nb.y0, nb.x + 3, nb.y1], at, data: { stage: nb.stage, value: Number(nb.value.toFixed?.(4) ?? nb.value) } });
    }
  }
  return { targets };
}

function stepForce(nodes, edges, drag = -1) {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const dx = nodes[j].x - nodes[i].x;
      const dy = nodes[j].y - nodes[i].y;
      const rep = 0.00028 / Math.max(0.002, dx * dx + dy * dy);
      nodes[i].vx -= dx * rep;
      nodes[i].vy -= dy * rep;
      nodes[j].vx += dx * rep;
      nodes[j].vy += dy * rep;
    }
  }
  for (const [ia, ib] of edges) {
    const a = nodes[ia];
    const b = nodes[ib];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 0.01;
    const f = (dist - 0.24) * 0.018;
    a.vx += (dx / dist) * f;
    a.vy += (dy / dist) * f;
    b.vx -= (dx / dist) * f;
    b.vy -= (dy / dist) * f;
  }
  nodes.forEach((n, i) => {
    if (i === drag || n.fixed) {
      n.vx = 0;
      n.vy = 0;
      return;
    }
    n.vx = (n.vx + (0.5 - n.x) * 0.0012) * 0.84;
    n.vy = (n.vy + (0.52 - n.y) * 0.0012) * 0.84;
    n.x = clamp(n.x + n.vx, 0.08, 0.92);
    n.y = clamp(n.y + n.vy, 0.14, 0.88);
  });
}

/**
 * Force layout. Without a live `sim`, positions are settled from the initial
 * layout for `steps` iterations (default 180): a pure function of the input.
 * With a sim (live mode) the layout persists and steps once per frame while
 * the lifecycle is moving.
 */
function forceLayout(P, p) {
  const { nodes: init, edges } = normalizeForce(p);
  const key = `${P.key}:force:${JSON.stringify([init.map(n => [n.id, n.x, n.y, n.fixed]), edges])}`;
  let st = P.sim?.get(key);
  if (!st) {
    const nodes = init.map(n => ({ ...n, vx: 0, vy: 0 }));
    const steps = clamp(Math.round(p.steps ?? 180), 0, 5000);
    for (let s = 0; s < steps; s++) stepForce(nodes, edges);
    st = { nodes, edges };
    P.sim?.set(key, st);
  } else if ((P.state.velScale ?? 0) > 0.001) stepForce(st.nodes, st.edges);
  return st;
}

function plotForce(P, p) {
  const { fb, state } = P;
  const { nodes, edges } = forceLayout(P, p);
  const X = n => P.x + n.x * P.w;
  const Y = n => P.y + n.y * P.h;
  edges.forEach(([ia, ib], e) => {
    const x0 = X(nodes[ia]);
    const y0 = Y(nodes[ia]);
    const x2 = X(nodes[ib]);
    const y2 = Y(nodes[ib]);
    const mx = (x0 + x2) / 2 - (y2 - y0) * 0.14;
    const my = (y0 + y2) / 2 + (x2 - x0) * 0.14;
    let px = x0;
    let py = y0;
    for (let s = 1; s <= 24; s++) {
      const t = s / 24;
      const it = 1 - t;
      const qx = it * it * x0 + 2 * it * t * mx + t * t * x2;
      const qy = it * it * y0 + 2 * it * t * my + t * t * y2;
      fb.drawLine(px, py, qx, qy, 0.48);
      px = qx;
      py = qy;
    }
    if ((state.fillP ?? 1) < 0.99) {
      const t = (((state.phase * 0.75 + e * 0.23) % 1) + 1) % 1;
      const it = 1 - t;
      const kx = it * it * x0 + 2 * it * t * mx + t * t * x2;
      const ky = it * it * y0 + 2 * it * t * my + t * t * y2;
      fb.writeDot(kx, ky, 1);
      fb.writeDot(kx + 1, ky, 1);
      fb.writeDot(kx, ky + 1, 1);
    }
  });
  const big = Math.min(P.w, P.h) >= 80;
  const degree = nodes.map((_, i) => edges.filter(e => e[0] === i || e[1] === i).length);
  const targets = [];
  nodes.forEach((nd, i) => {
    const nx = Math.round(X(nd));
    const ny = Math.round(Y(nd));
    const rad = (i === 0 || nd.hub) && big ? 7 : big ? 5 : 3;
    fb.clearDotRect(nx - rad, ny - rad, nx + rad, ny + rad);
    for (let a = 0; a < 24; a++) {
      const a0 = (a / 24) * Math.PI * 2;
      const a1 = ((a + 1) / 24) * Math.PI * 2;
      fb.drawLine(nx + Math.cos(a0) * rad, ny + Math.sin(a0) * rad, nx + Math.cos(a1) * rad, ny + Math.sin(a1) * rad, 1);
    }
    const label = String(nd.label ?? nd.id);
    const at = P.text(nx / 2 - Math.floor([...label].length / 2), (ny - rad - 3) / 4, label, 1);
    targets.push({ role: "node", name: label, dots: [nx - rad, ny - rad, nx + rad, ny + rad], at, data: { id: nd.id, degree: degree[i], x: Number(nd.x.toFixed(4)), y: Number(nd.y.toFixed(4)) } });
  });
  return { targets };
}

function plotViolin(P, p) {
  const { fb } = P;
  const groups = normalizeViolins(p);
  const top = P.y + 4;
  const bot = P.y + P.h - 6;
  const span = bot - top;
  const slot = P.w / groups.length;
  groups.forEach((g, k) => {
    const cx = Math.round(P.x + (k + 0.5) * slot);
    const hw = Math.max(2, Math.floor(slot * 0.38));
    for (let py = top; py <= bot; py++) {
      const val = 1 - (py - top) / span;
      if (val < g.lo || val > g.hi) continue;
      const z1 = (val - g.med) / 0.14;
      const z2 = (val - (g.med + (g.skew ?? 0) * 0.4)) / 0.1;
      const kde = clamp01(0.72 * Math.exp(-0.5 * z1 * z1) + 0.38 * Math.exp(-0.5 * z2 * z2));
      const w = Math.round(kde * hw);
      for (let dx = -w; dx <= w; dx++) fb.fillBayer(cx + dx, py, 0.3 + kde * 0.45, 0.52);
      fb.setDot(cx - w, py, 0.9);
      fb.setDot(cx + w, py, 0.9);
    }
    const y = v => Math.round(bot - v * span);
    fb.drawLine(cx, y(g.hi), cx, y(g.lo), 0.78);
    fb.drawLine(cx - 2, y(g.hi), cx + 2, y(g.hi), 0.78);
    fb.drawLine(cx - 2, y(g.lo), cx + 2, y(g.lo), 0.78);
    for (let py = y(g.q3); py <= y(g.q1); py++) {
      fb.writeDot(cx - 1, py, 0.95);
      fb.writeDot(cx, py, 0.2);
      fb.writeDot(cx + 1, py, 0.95);
    }
    for (let dx = -2; dx <= 2; dx++) {
      fb.writeDot(cx + dx, y(g.med), 1);
      fb.writeDot(cx + dx, y(g.med) - 1, 1);
    }
    P.text(cx / 2 - Math.floor(g.name.length / 2), P.cells[1] + P.cells[3] - 2, g.name, 0.88);
  });
}

function plotRegress(P, p) {
  const { fb } = P;
  const pts = normalizePoints(p);
  const st = regression(pts);
  const x0 = P.x + 2;
  const y0 = P.y + 2;
  const w = P.w - 4;
  const h = P.h - 8;
  fb.drawLine(x0, y0, x0, y0 + h, 0.45);
  fb.drawLine(x0, y0 + h, x0 + w, y0 + h, 0.45);
  let prev = null;
  for (let s = 0; s <= 40; s++) {
    const xv = s / 40;
    const yHat = st.intercept + st.slope * xv;
    const ci = 2.6 * st.se * Math.sqrt(1 / st.n + (xv - st.meanX) ** 2 / Math.max(1e-9, st.sxx));
    const px = Math.round(x0 + xv * w);
    const fit = Math.round(y0 + h - clamp01(yHat) * h);
    const up = Math.round(y0 + h - clamp01(yHat + ci * 2.2) * h);
    const lo = Math.round(y0 + h - clamp01(yHat - ci * 2.2) * h);
    for (let fy = up; fy <= lo; fy++) fb.fillBayer(px, fy, 0.24, 0.36);
    if (prev) {
      fb.drawDashedLine(prev.x, prev.up, px, up, 0.56, 3);
      fb.drawDashedLine(prev.x, prev.lo, px, lo, 0.56, 3);
      fb.drawLine(prev.x, prev.fit, px, fit, 1);
    }
    prev = { x: px, fit, up, lo };
  }
  for (const q of pts) fb.writeDot(Math.round(x0 + q.x * w), Math.round(y0 + h - q.y * h), 0.96);
  P.text(P.cells[0] + 2, P.cells[1] + P.cells[3] - 2, `OLS: y = ${st.slope.toFixed(2)}x + ${st.intercept.toFixed(2)}  (SE=${st.se.toFixed(3)}, n=${st.n})`, 0.78);
}

const PLOTS = {
  surface3d: plotSurface3D,
  pulsar: plotPulsar,
  lorenz: plotLorenz,
  lissajous: plotLissajous,
  ohlc: plotOhlc,
  macd: plotMacd,
  depth: plotDepth,
  sankey: plotSankey,
  force: plotForce,
  violin: plotViolin,
  radar: plotRadar,
  regress: plotRegress,
};

const DEFAULT_TITLES = {
  surface3d: p => `SURFACE3D::${String(p.preset ?? "sinc").toUpperCase()}`,
  pulsar: () => "PULSAR HORIZON JOYPLOT",
  lorenz: () => "LORENZ ATTRACTOR (σ=10 ρ=28 β=8/3)",
  lissajous: () => "LISSAJOUS PHASE MATRIX + FFT",
  ohlc: () => "OHLC + SMA20 + BAYER BOLLINGER (2σ)",
  macd: () => "MACD (12,26,9) HISTOGRAM",
  depth: () => "CUMULATIVE BID / ASK DEPTH",
  sankey: () => "ALLUVIAL FLOW",
  force: () => "SPRING-PHYSICS TOPOLOGY",
  violin: () => "MIRRORED VIOLIN KDE + IQR",
  radar: () => "POLAR RADAR",
  regress: () => "SCATTER + OLS & 95% CI",
};

// ---------------------------------------------------------------------------
// Presets: the engine's six views (and sub-modes) as panel layouts.

const BENTO = [
  { type: "surface3d", preset: "sinc", grid: 14, floor: false, cube: false, title: "01 // 3D SINC INTERFERENCE MESH", at: [0, 0, 0.5, 0.5] },
  { type: "ohlc", count: 32, hud: false, axis: false, title: "02 // OHLC + BAYER BOLLINGER (2σ)", at: [0.5, 0, 0.5, 0.5] },
  { type: "pulsar", ridges: 12, title: "03 // PULSAR HORIZON JOYPLOT", at: [0, 0.5, 0.5, 0.5] },
  { type: "radar", spokes: 6, title: "04 // 6-AXIS GOVERNANCE RADAR", at: [0.5, 0.5, 0.5, 0.5] },
];

export const PRESETS = {
  bento: () => ({ panels: BENTO }),
  ...Object.fromEntries(SURFACES.map(s => [s, () => ({ panels: [{ type: "surface3d", preset: s, grid: 22, title: `JAI::TERMINAL::SURFACE3D::${s.toUpperCase()}` }] })])),
  pulsar: () => ({ panels: [{ type: "pulsar", ridges: 22, title: "JAI::TERMINAL::SPECTRAL::PULSAR" }] }),
  lorenz: () => ({ panels: [{ type: "lorenz", title: "JAI::TERMINAL::SPECTRAL::LORENZ" }] }),
  lissajous: () => ({ panels: [{ type: "lissajous", title: "JAI::TERMINAL::SPECTRAL::LISSAJOUS" }] }),
  finance: () => ({
    panels: [
      { type: "ohlc", title: "JAI::TERMINAL::FINANCE // OHLC + SMA20 + BAYER BOLLINGER (2σ)", at: [0, 0, 1, 0.64] },
      { type: "macd", title: "MACD (12,26,9) HISTOGRAM", at: [0, 0.64, 0.54, 0.36] },
      { type: "depth", title: "CUMULATIVE BID / ASK DEPTH BOOK", at: [0.54, 0.64, 0.46, 0.36] },
    ],
  }),
  ohlc: () => ({ panels: [{ type: "ohlc", title: "JAI::TERMINAL::OHLC" }] }),
  sankey: () => ({ panels: [{ type: "sankey", title: "JAI::TERMINAL::TOPOLOGY::SANKEY" }] }),
  force: () => ({ panels: [{ type: "force", title: "JAI::TERMINAL::TOPOLOGY::FORCE" }] }),
  violin: () => ({ panels: [{ type: "violin", title: "JAI::STATS // MIRRORED VIOLIN KDE + IQR" }] }),
  radar: () => ({
    panels: [
      { type: "violin", title: "JAI::STATS // MIRRORED VIOLIN KDE + IQR", at: [0, 0, 0.5, 1] },
      { type: "radar", title: "8-SPOKE POLAR RADAR (BASELINE vs CANDIDATE)", at: [0.5, 0, 0.5, 1] },
    ],
  }),
  regress: () => ({
    panels: [
      { type: "violin", title: "JAI::STATS // MIRRORED VIOLIN KDE + IQR", at: [0, 0, 0.5, 1] },
      { type: "regress", title: "120-PT SCATTER + OLS REGRESSION & 95% CI", at: [0.5, 0, 0.5, 1] },
    ],
  }),
};
const ALIASES = { overview: "bento", surface3d: "sinc", spectral: "pulsar", topology: "sankey", stats: "radar" };
export const PRESET_NAMES = [...Object.keys(PRESETS), ...Object.keys(ALIASES)].sort();

/** "finance", "SURFACE3D::LOSS", "::FORCE", "topology:force" -> preset key. */
export function presetKey(name) {
  const parts = String(name).toLowerCase().replace(/^:+/, "").split(/:+/).filter(Boolean);
  const last = parts[parts.length - 1];
  const key = PRESETS[last] ? last : ALIASES[last] ?? (parts[0] && (PRESETS[parts[0]] ? parts[0] : ALIASES[parts[0]]));
  if (!key || !PRESETS[key]) throw new Error(`unknown scene preset "${name}" (try ${PRESET_NAMES.join(", ")})`);
  return key;
}

const DATA_KEYS = ["candles", "seed", "count", "nodes", "edges", "steps", "stages", "flows", "groups", "points", "n", "axes", "values", "baseline", "bids", "asks", "ratios", "bins", "ridges"];

/** Any accepted scene form -> { title, panels: [...] }. */
export function normalizeScene(scene) {
  if (scene == null) throw new Error("scene: empty");
  if (typeof scene === "string") return { ...PRESETS[presetKey(scene)]() };
  if (typeof scene !== "object" || Array.isArray(scene)) throw new Error("scene: expected a preset name or an object");
  let out;
  if (scene.preset) {
    out = PRESETS[presetKey(scene.preset)]();
    // Top-level data overrides flow into every preset panel that can take them.
    const data = Object.fromEntries(DATA_KEYS.filter(k => scene[k] !== undefined).map(k => [k, scene[k]]));
    out = { ...out, panels: out.panels.map(pn => ({ ...pn, ...data })) };
  } else if (Array.isArray(scene.panels)) out = { panels: scene.panels };
  else if (scene.type) out = { panels: [{ ...scene, title: scene.panelTitle ?? scene.title }] };
  else throw new Error("scene: needs `preset`, `type`, or `panels`");
  out.panels.forEach((pn, i) => {
    if (!PANEL_TYPES.includes(pn?.type)) throw new Error(`scene: panels[${i}].type must be one of ${PANEL_TYPES.join(", ")} (got ${JSON.stringify(pn?.type)})`);
  });
  return { title: scene.title ?? out.title, panels: out.panels };
}

/** [x, y, w, h] in cells or fractions (w, h <= 1) of [c0, r0, W, H] -> whole cells, edges snapped. */
function toCellsRect([x, y, w, h], [c0, r0, W, H]) {
  if (w <= 1 && h <= 1) {
    const x1 = Math.round((x + w) * W);
    const y1 = Math.round((y + h) * H);
    x = Math.round(x * W);
    y = Math.round(y * H);
    w = x1 - x;
    h = y1 - y;
  }
  return [c0 + x, r0 + y, Math.max(0, Math.min(w, W - x)), Math.max(0, Math.min(h, H - y))];
}

/**
 * Place panels: those with `at` go where they say; the rest tile (near-square
 * grid) the tallest band of rows no placed panel touches (the whole rect if
 * none has `at`).
 */
function layoutPanels(panels, rect) {
  const [c0, r0, W, H] = rect;
  const fixed = panels.map(pn => (pn.at ? toCellsRect(pn.at, rect) : null));
  const auto = panels.filter(pn => !pn.at);
  let band = [r0, H];
  if (auto.length && fixed.some(Boolean)) {
    const used = new Uint8Array(H);
    for (const f of fixed) if (f) for (let r = Math.max(0, f[1] - r0); r < Math.min(H, f[1] - r0 + f[3]); r++) used[r] = 1;
    let best = [r0, 0];
    for (let r = 0; r < H; ) {
      if (used[r]) {
        r++;
        continue;
      }
      let e = r;
      while (e < H && !used[e]) e++;
      if (e - r > best[1]) best = [r0 + r, e - r];
      r = e;
    }
    band = best;
  }
  const gc = Math.max(1, Math.ceil(Math.sqrt(auto.length)));
  const gr = Math.max(1, Math.ceil(auto.length / gc));
  let k = 0;
  return panels.map((pn, i) => {
    if (fixed[i]) return { panel: pn, cells: fixed[i] };
    const cells = toCellsRect([(k % gc) / gc, Math.floor(k / gc) / gr, 1 / gc, 1 / gr], [c0, band[0], W, band[1]]);
    k++;
    return { panel: pn, cells };
  });
}

/**
 * Render a scene into `fb`.
 * @param {import("./braille-core.mjs").BrailleFramebuffer} fb
 * @param {string|object} scene  preset name or scene object
 * @param {object} [state]       { phase, fillP, yaw, pitch, hover:[col,row], velScale }
 * @param {object} [ctx]         { rect: [col,row,w,h] (default whole canvas), sim: Map (live mode) }
 * @returns {{ title: string|undefined, panels: object[], targets: object[], notes: string[] }}
 */
export function renderScene(fb, scene, state = {}, ctx = {}) {
  const sc = normalizeScene(scene);
  const st = { ...DEFAULT_STATE, ...state };
  const rect = ctx.rect ?? [0, 0, fb.cols, fb.rows];
  const notes = [];
  const panels = [];
  const targets = [];
  const savedClip = fb.clip;
  // A titled multi-panel scene gets a header row; a single panel carries the title in its frame.
  const header = sc.title && sc.panels.length > 1 && rect[3] >= 12;
  const body = header ? [rect[0], rect[1] + 1, rect[2], rect[3] - 1] : rect;
  const placed = layoutPanels(sc.panels, body);
  placed.forEach(({ panel, cells }, k) => {
    const [c, r, w, h] = cells;
    if (panel.type === "bento") {
      const inner = renderScene(fb, { panels: BENTO }, st, { ...ctx, rect: cells });
      panels.push(...inner.panels);
      targets.push(...inner.targets);
      return;
    }
    if (w < 8 || h < 5) {
      notes.push(`panel ${k} (${panel.type}) needs at least 8x5 cells, got ${w}x${h}`);
      return;
    }
    const title = panel.title ?? (sc.panels.length === 1 && sc.title ? sc.title : DEFAULT_TITLES[panel.type](panel));
    fb.drawCellFrame(c, r, w, h, title, 0.42);
    const P = region(fb, cells, st, ctx.sim, `${ctx.key ?? ""}${k}`);
    fb.clip = P.clip;
    let res;
    try {
      res = PLOTS[panel.type](P, panel) ?? {};
    } finally {
      fb.clip = savedClip;
    }
    panels.push({ type: panel.type, title, cells });
    for (const t of res.targets ?? []) {
      const [x0, y0, x1, y1] = t.dots;
      const bc0 = clamp(Math.floor(Math.min(x0, x1) / 2), c, c + w - 1);
      const bc1 = clamp(Math.floor(Math.max(x0, x1) / 2), c, c + w - 1);
      const br0 = clamp(Math.floor(Math.min(y0, y1) / 4), r, r + h - 1);
      const br1 = clamp(Math.floor(Math.max(y0, y1) / 4), r, r + h - 1);
      targets.push({
        role: t.role,
        name: t.name,
        tag: `scene:${panel.type}`,
        s: t.s ?? {},
        box: [bc0, br0, bc1 - bc0 + 1, br1 - br0 + 1],
        at: t.at ?? [bc0, br0],
        vis: true,
        occ: 0,
        scene: panel.type,
        panel: k,
        data: t.data,
      });
    }
  });
  if (header) fb.putStr(rect[0] + 1, rect[1], sc.title, 0.98, { bounds: [rect[0], rect[0] + rect[2]] });
  return { title: sc.title, panels, targets, notes };
}
