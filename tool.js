// The tool itself: options in, .lbrn2 text out. No DOM, so it runs in Node too.
//
// A list of dimensions (options.dims, JSON) becomes lines, arrowheads and editable text, all in
// project coordinates, so that an import with Shift held puts them exactly on the user's drawing.
// Each dimension is its own group, to move or delete as one in LightBurn.
//
// Dimension kinds (points are [x, y] in mm, y up):
//   { type: "h" | "v" | "a", p1, p2, at }  horizontal, vertical or aligned distance from p1 to p2;
//                                          the dimension line passes through `at`
//   { type: "d" | "r", c, r, at }          diameter or radius of the circle (c, r); the leader
//                                          points towards `at` (outside the circle: text there)

import { group, layer, polyline, project, text } from "./lib/build.js";
import { toLbrn2 } from "./lib/write.js";
import { validate } from "./lib/validate.js";

export const FILE_NAME = "dimensions.lbrn2";

// An example: a few dimensions of the sample part in sample-part.js (the page starts with both).
export const SAMPLE_DIMS = [
  { type: "h", p1: [60, 75], p2: [140, 75], at: [100, 67] },
  { type: "v", p1: [60, 75], p2: [60, 125], at: [52, 100] },
  { type: "d", c: [75, 110], r: 4, at: [62, 134] },
  { type: "r", c: [125, 90], r: 6, at: [150, 70] },
  { type: "a", p1: [95, 95], p2: [115, 115], at: [96, 123] },
];

export const DEFAULTS = {
  layer: 30,        // T1: never cut or engraved unless the user enables it
  textSize: 3,      // mm (font size, as LightBurn's H)
  decimals: 1,
  font: "Arial",
  arrow: 2.5,       // arrowhead length, mm
  gap: 2,           // gap between the part and an extension line, mm
  extend: 1.5,      // how far extension lines run past the dimension line, mm
  offset: 8,        // distance of "overall size" dimensions from the part, mm (used by the page)
  dims: JSON.stringify(SAMPLE_DIMS),
};

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mulv = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const len = (a) => Math.hypot(a[0], a[1]);
const unit = (a) => { const l = len(a); return l ? [a[0] / l, a[1] / l] : [1, 0]; };
const perp = (a) => [-a[1], a[0]];
const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);

function check(o) {
  const n = (k, min, max) => {
    const v = Number(o[k]);
    if (!Number.isFinite(v) || v < min || v > max) throw new Error(`${k} must be a number from ${min} to ${max}`);
    return v;
  };
  const decimals = n("decimals", 0, 4);
  if (!Number.isInteger(decimals)) throw new Error("decimals must be a whole number from 0 to 4");
  const lay = n("layer", 0, 31);
  if (!Number.isInteger(lay)) throw new Error("layer must be 0-29 (C00-C29), 30 (T1) or 31 (T2)");
  let dims = o.dims;
  if (typeof dims === "string") {
    try { dims = JSON.parse(dims || "[]"); } catch { throw new Error("the dimension list isn't valid JSON"); }
  }
  if (!Array.isArray(dims)) throw new Error("the dimension list must be an array");
  dims.forEach((d, i) => {
    const bad = (why) => new Error(`dimension ${i + 1}: ${why}`);
    if (["h", "v", "a"].includes(d?.type)) {
      if (!isPoint(d.p1) || !isPoint(d.p2) || !isPoint(d.at)) throw bad("needs points p1, p2 and at");
      if (len(sub(d.p2, d.p1)) < 1e-9) throw bad("its two points are the same");
    } else if (["d", "r"].includes(d?.type)) {
      if (!isPoint(d.c) || !isPoint(d.at) || !(Number(d.r) > 0)) throw bad("needs a centre c, a radius r > 0 and a point at");
    } else throw bad(`unknown type ${JSON.stringify(d?.type)}`);
  });
  const font = String(o.font ?? "").trim();
  if (!font) throw new Error("font can't be empty");
  return {
    layer: lay, decimals, font, dims,
    textSize: n("textSize", 0.5, 100), arrow: n("arrow", 0, 50), gap: n("gap", 0, 50), extend: n("extend", 0, 50),
  };
}

/** The number shown for a value, e.g. 12.5 with 1 decimal. */
export const format = (v, decimals) => {
  const s = v.toFixed(decimals);
  return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s;
};

/** The value a dimension measures. */
export function measure(d) {
  if (d.type === "d") return 2 * d.r;
  if (d.type === "r") return d.r;
  const u = d.type === "h" ? [1, 0] : d.type === "v" ? [0, 1] : unit(sub(d.p2, d.p1));
  return Math.abs(dot(sub(d.p2, d.p1), u));
}

/** The label of a dimension: the value, with Ø or R for circles. */
export const label = (d, decimals) => (d.type === "d" ? "Ø" : d.type === "r" ? "R" : "") + format(measure(d), decimals);

// Text whose reading direction is `dir`, kept readable (never upside down), its baseline `lift` mm
// above the point p on the side the text's "up" points to. Capitals of size s: centred on p if lift
// is -0.36 s (LightBurn places Av="2" text by its baseline).
function label_(o, p, dir, str, lift, alignH = "center") {
  let a = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI;
  if (a > 90.001) a -= 180; else if (a <= -89.999) a += 180;
  const r = (a * Math.PI) / 180, up = [-Math.sin(r), Math.cos(r)];
  const q = add(p, mulv(up, lift));
  return text({ layer: o.layer, x: q[0], y: q[1], text: str, size: o.textSize, font: o.font, alignH, alignV: "baseline", rotation: Math.abs(a) < 1e-9 ? 0 : a });
}

// A filled-looking arrowhead: a closed triangle with its tip at `tip`, pointing along `dir`.
function arrowhead(o, tip, dir) {
  const back = mulv(dir, -o.arrow), side = mulv(perp(dir), o.arrow / 6);
  const b = add(tip, back);
  return polyline({ layer: o.layer, points: [tip, add(b, side), sub(b, side)], closed: true });
}
const line = (o, a, b) => polyline({ layer: o.layer, points: [a, b] });

function linear(o, d) {
  const u = d.type === "h" ? [1, 0] : d.type === "v" ? [0, 1] : unit(sub(d.p2, d.p1));
  const n = perp(u);
  // the dimension line through `at`, parallel to u; q1, q2 are the feet of p1, p2 on it
  const q1 = add(d.p1, mulv(n, dot(sub(d.at, d.p1), n)));
  const q2 = add(d.p2, mulv(n, dot(sub(d.at, d.p2), n)));
  const shapes = [];
  for (const [p, q] of [[d.p1, q1], [d.p2, q2]]) {
    const v = sub(q, p), l = len(v);
    if (l > o.gap + 1e-6) { const w = unit(v); shapes.push(line(o, add(p, mulv(w, o.gap)), add(q, mulv(w, o.extend)))); }
  }
  const span = len(sub(q2, q1)), w = span > 1e-9 ? unit(sub(q2, q1)) : u;
  if (span >= 2.5 * o.arrow) {
    // arrows inside, pointing out to the extension lines
    shapes.push(line(o, q1, q2), arrowhead(o, q1, mulv(w, -1)), arrowhead(o, q2, w));
  } else {
    // too short: arrows outside, pointing in
    const out = Math.max(2 * o.arrow, 1);
    shapes.push(line(o, add(q1, mulv(w, -out)), add(q2, mulv(w, out))), arrowhead(o, q1, w), arrowhead(o, q2, mulv(w, -1)));
  }
  shapes.push(label_(o, mulv(add(q1, q2), 0.5), w, label(d, o.decimals), 0.3 * o.textSize + 0.5));
  return shapes;
}

function circular(o, d) {
  const toAt = sub(d.at, d.c), dist = len(toAt);
  const w = dist > 1e-9 ? unit(toAt) : [1, 0];
  const edge = add(d.c, mulv(w, d.r)), str = label(d, o.decimals);
  const shapes = [];
  if (dist > d.r + 1e-6) {
    // outside: a leader from the edge (diameter: from the far edge, through the centre) out to `at`,
    // then a short horizontal shoulder with the text beside it
    const from = d.type === "d" ? add(d.c, mulv(w, -d.r)) : d.c;
    const side = d.at[0] >= d.c[0] ? 1 : -1, shoulder = add(d.at, [side * o.textSize, 0]);
    shapes.push(polyline({ layer: o.layer, points: [from, d.at, shoulder] }));
    shapes.push(arrowhead(o, edge, w));
    if (d.type === "d") shapes.push(arrowhead(o, add(d.c, mulv(w, -d.r)), mulv(w, -1)));
    shapes.push(text({ layer: o.layer, x: shoulder[0] + side * 0.5, y: shoulder[1] - 0.36 * o.textSize, text: str, size: o.textSize, font: o.font, alignH: side > 0 ? "left" : "right", alignV: "baseline" }));
  } else {
    // inside: across the circle (diameter) or from the centre (radius), text along the line
    const from = d.type === "d" ? add(d.c, mulv(w, -d.r)) : d.c;
    shapes.push(line(o, from, edge), arrowhead(o, edge, w));
    if (d.type === "d") shapes.push(arrowhead(o, from, mulv(w, -1)));
    shapes.push(label_(o, mulv(add(from, edge), 0.5), w, str, 0.3 * o.textSize + 0.5));
  }
  return shapes;
}

export function makeProject(options = {}) {
  const o = check({ ...DEFAULTS, ...options });
  const p = project();
  p.layers.push(layer(o.layer)); // Tool for T1/T2, Line otherwise (the writer picks); import keeps only the number
  for (const d of o.dims) p.shapes.push(group(d.type === "d" || d.type === "r" ? circular(o, d) : linear(o, d)));
  return p;
}

/** The file to hand over. Throws if there's nothing to send or it fails the static check. */
export function makeFile(options = {}) {
  const p = makeProject(options);
  if (!p.shapes.length) throw new Error("Add a dimension first.");
  const file = toLbrn2(p);
  const { errors } = validate(file);
  if (errors.length) throw new Error("generated file is invalid: " + errors.join("; "));
  return file;
}
