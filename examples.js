// The example part a style is shown on (the Style panel on an empty page, the Add style dialog,
// a style link's picture), dimensioned the way drawings in that style usually are:
// - mm styles (ISO, ASME): a bracket plate (three rounded corners, a chamfer, a bore, two holes),
//   every position measured from the left and bottom edges (the datums), rows nearest first,
//   the overall size outermost; the bore and the hole pair called out, the chamfer by a note.
//   ISO writes 2× Ø6.6 and 12 × 45°, ASME 2X Ø6.6 and 12 X 45°.
// - Inch decimals: the same plate in round inches (4.000 x 2.500).
// - Fractions and feet-inches: the plate as a board, 5 1/2 x 3 1/2.
// - Tick styles (Ticks, Architectural): continuous dimension strings with the overall outside,
//   as building drawings do.
// - Model scales: a gable wall with a door and a window, in scale feet, its width picked so the
//   wall is about 85 mm long at the scale.
// - Small text (engraving): the plate at half size, fewer dimensions.
// Each returns the part as .lbrn2 text and the dimensions (mm, the page's coordinates).

import { circle, pathFrom, project, rect } from "./lib/build.js";
import { toLbrn2 } from "./lib/write.js";
import { UNITS, lengthText, value } from "./tool.js";

const K = 0.5523; // a quarter circle as one Bezier
const AUTO_GAP = (t) => 0.3 * t + 0.5;

/** Which example a style (lengths in mm) is shown on. */
export function exampleKind(st) {
  if ((Number(st.scale) || 1) !== 1) return "model";
  if (st.units === "in") return st.numbers === "ftin" || st.numbers === "frac" ? "board" : "inch";
  return st.textSize <= 2.5 ? "small" : "metric";
}

// The plate's sizes in its own units (mm, or inches), and the unit's length in mm.
const PLATES = {
  metric: { U: 1, W: 100, H: 60, r: 6, ch: 12, hole: 6.6, inset: 12, bore: 24, bx: 45, by: 36 },
  ticks: { U: 1, W: 100, H: 60, r: 6, ch: 12, hole: 6, inset: 12, bore: 24, bx: 45, by: 36 },
  small: { U: 1, W: 50, H: 30, r: 3, ch: 6, hole: 3, inset: 6, bore: 12, bx: 22, by: 18 },
  inch: { U: 25.4, W: 4, H: 2.5, r: 0.25, ch: 0.5, hole: 0.266, inset: 0.5, bore: 1, bx: 1.75, by: 1.375 },
  board: { U: 25.4, W: 5.5, H: 3.5, r: 0.25, ch: 0.75, hole: 0.25, inset: 0.75, bore: 1.5, bx: 2.5, by: 1.75 },
};
const ORIGIN = [50, 50];

function platePart(p) {
  const { U, W, H, r, ch } = p, [ox, oy] = ORIGIN;
  const P = (x, y) => `${ox + x * U} ${oy + y * U}`;
  const d = `M${P(r, 0)} L${P(W - r, 0)} C${P(W - r + K * r, 0)} ${P(W, r - K * r)} ${P(W, r)} L${P(W, H - ch)} L${P(W - ch, H)} L${P(r, H)}` +
    ` C${P(r - K * r, H)} ${P(0, H - r + K * r)} ${P(0, H - r)} L${P(0, r)} C${P(0, r - K * r)} ${P(r - K * r, 0)} ${P(r, 0)} Z`;
  const pr = project();
  pr.shapes.push(
    pathFrom(0, d),
    circle({ layer: 0, x: ox + p.bx * U, y: oy + p.by * U, r: (p.bore / 2) * U }),
    circle({ layer: 0, x: ox + p.inset * U, y: oy + p.inset * U, r: (p.hole / 2) * U }),
    circle({ layer: 0, x: ox + (W - p.inset) * U, y: oy + p.inset * U, r: (p.hole / 2) * U }),
  );
  return toLbrn2(pr);
}

// rows of dimensions outside the part: the first `offset` from it, the next a text height and a
// half plus the text gap further out (as baselines are spaced)
function rowsFor(st) {
  const t = st.textSize, gap = typeof st.textGap === "number" ? st.textGap : AUTO_GAP(t);
  return { off: st.offset, step: 1.5 * t + gap };
}

// Arial's widths (em) of the characters dimension text uses; others about 0.6
const WIDE = { "'": 0.191, '"': 0.355, "-": 0.333, ".": 0.278, ",": 0.278, "/": 0.278, " ": 0.278 };
const textW = (str, size) => size * [...str].reduce((w, c) => w + (WIDE[c] ?? (/\d/.test(c) ? 0.556 : 0.6)), 0);

// A string of h or v dimensions through the points (sorted along it) on the line at `at` (y for h,
// x for v). A piece too short for its text joins the next (or, at the end, the one before), as a
// drafter leaves out what there's no room for. The arrows may go outside a short piece; the
// text has to fit.
function string(type, pts, at, st) {
  const i = type === "h" ? 0 : 1, dim = (a, b) => (type === "h" ? { type, p1: a, p2: b, at: [(a[0] + b[0]) / 2, at] } : { type, p1: a, p2: b, at: [at, (a[1] + b[1]) / 2] });
  const fits = (a, b) => Math.abs(b[i] - a[i]) >= textW(value(dim(a, b), st), st.textSize) + st.textSize;
  const kept = [pts[0]];
  for (let k = 1; k < pts.length; k++) {
    const last = k === pts.length - 1;
    if (fits(kept.at(-1), pts[k]) || last) kept.push(pts[k]);
  }
  while (kept.length > 2 && !fits(kept.at(-2), kept.at(-1))) kept.splice(-2, 1);
  return kept.slice(1).map((b, k) => dim(kept[k], b));
}

function plateDims(p, st, kind) {
  const { U, W, H, r, inset, bx, by } = p, [ox, oy] = ORIGIN;
  const P = (x, y) => [ox + x * U, oy + y * U];
  const { off, step } = rowsFor(st);
  const below = (n) => oy - off - n * step, left = (n) => ox - off - n * step, above = (n) => oy + H * U + off + n * step;
  const h = (a, b, y, more = {}) => ({ type: "h", p1: a, p2: b, at: [(a[0] + b[0]) / 2, y], ...more });
  const v = (a, b, x, more = {}) => ({ type: "v", p1: a, p2: b, at: [x, (a[1] + b[1]) / 2], ...more });
  const times = st.units === "in" || st.textTurn === "h" ? "X" : "×";
  const n = (k) => `${k}${times} <>`;
  const len = (v) => lengthText((v * U * (Number(st.scale) || 1)) / (UNITS[st.units] ?? 1), st);
  const O = P(0, 0), hole1 = P(inset, inset), hole2 = P(W - inset, inset), bore = P(bx, by);
  const strings = st.arrowStyle === "tick";
  const dims = [];
  if (kind === "small") {
    dims.push(h(hole1, hole2, below(0)), h(O, P(W, 0), below(1)), v(O, P(0, H), left(0)));
  } else if (strings) {
    // continuous strings: every feature along one line, the overall outside it
    dims.push(...string("h", [O, hole1, bore, hole2, P(W, 0)], below(0), st), h(O, P(W, 0), below(1)));
    dims.push(...string("v", [O, hole1, bore, P(0, H)], left(0), st), v(O, P(0, H), left(1)));
  } else {
    // from the datums (left and bottom edges): the hole pair's position and pitch, the overall;
    // heights nearest first; the bore's position from the left above the part
    dims.push(...string("h", [O, hole1, hole2], below(0), st), h(O, P(W, 0), below(1)));
    dims.push(v(O, hole1, left(0)), v(O, bore, left(1)), v(O, P(0, H), left(2)));
    dims.push(h(P(0, H), bore, above(0)));
  }
  // the bore, the hole pair by a leader to the right, a corner radius, the chamfer
  const br = (p.bore / 2) * U, hr = (p.hole / 2) * U, rr = r * U;
  const dir = (deg, k) => [Math.cos((deg * Math.PI) / 180) * k, Math.sin((deg * Math.PI) / 180) * k];
  // (on a leader out of the bore where its position's extension lines cross it)
  const lead = kind === "small" ? br * 0.35 : br + off + st.textSize;
  dims.push({ type: "d", c: bore, r: br, at: [bore[0] + dir(kind === "small" ? 35 : 40, lead)[0], bore[1] + dir(kind === "small" ? 35 : 40, lead)[1]] });
  dims.push({ type: "d", c: hole2, r: hr, at: [ox + W * U + off + 2 * st.textSize, hole2[1] + 2 * st.textSize], txt: n(2) });
  if (kind !== "small") {
    const c = P(r, H - r);
    dims.push({ type: "r", c, r: rr, at: [c[0] - off - 2 * st.textSize, above(1) + st.textSize], txt: n(3) });
    const mid = P(W - p.ch / 2, H - p.ch / 2);
    dims.push({ type: "l", p: mid, at: [mid[0] + off + st.textSize, above(0) + st.textSize], txt: `${len(p.ch)} ${times} 45°` });
  }
  return dims;
}

// The gable wall for model plans: width W ft, eaves 8 ft, a 6/12 roof, a 3 x 7 ft door and a
// 3 x 4 ft window (sill 3 ft), in scale feet.
function wall(st) {
  const scale = Number(st.scale) || 1, U = 304.8 / scale; // one scale foot in mm
  const W = Math.max(12, Math.round((85 / U) / 4) * 4), eave = 8, ridge = eave + W / 4;
  const door = [Math.round(W * 0.15), Math.round(W * 0.15) + 3], wc = Math.floor((door[1] + W) / 2) + 0.5, win = [wc - 1.5, wc + 1.5];
  const [ox, oy] = ORIGIN, P = (x, y) => [ox + x * U, oy + y * U];
  const pr = project();
  const pts = [P(0, 0), P(door[0], 0), P(door[0], 7), P(door[1], 7), P(door[1], 0), P(W, 0), P(W, eave), P(W / 2, ridge), P(0, eave)];
  pr.shapes.push(
    pathFrom(0, "M" + pts.map((q) => q.join(" ")).join(" L") + " Z"),
    rect({ layer: 0, x: ox + ((win[0] + win[1]) / 2) * U, y: oy + 5 * U, width: 3 * U, height: 4 * U }),
  );
  const { off, step } = rowsFor(st);
  const below = (n) => oy - off - n * step, left = (n) => ox - off - n * step, right = (n) => ox + W * U + off + n * step;
  const h = (a, b, y) => ({ type: "h", p1: a, p2: b, at: [(a[0] + b[0]) / 2, y] });
  const v = (a, b, x) => ({ type: "v", p1: a, p2: b, at: [x, (a[1] + b[1]) / 2] });
  const dims = string("h", [0, door[0], door[1], win[0], win[1], W].map((x) => P(x, 0)), below(0), st);
  dims.push(h(P(0, 0), P(W, 0), below(1)));
  dims.push(v(P(0, 0), P(0, eave), left(0)), v(P(0, 0), P(W / 2, ridge), left(1)));
  const wx = win[1];
  dims.push(...string("v", [P(W, 0), P(wx, 3), P(wx, 7)], right(0), st)); // sill and window
  // the roof's pitch at the left eave, from level
  const e = P(0, eave), arcR = Math.min(W / 3, 8) * U;
  dims.push({ type: "g", l1: [e, P(W / 2, ridge)], l2: [e, P(W / 4, eave)], at: [e[0] + arcR * Math.cos(0.23), e[1] + arcR * Math.sin(0.23)] });
  return { file: toLbrn2(pr), dims };
}

/** The example for a style (lengths in mm): { kind, file (.lbrn2 text), dims (mm) }. */
export function exampleFor(st) {
  const kind = exampleKind(st);
  if (kind === "model") return { kind, ...wall(st) };
  const p = PLATES[kind === "metric" && st.arrowStyle === "tick" ? "ticks" : kind];
  return { kind, file: platePart(p), dims: plateDims(p, st, kind) };
}
