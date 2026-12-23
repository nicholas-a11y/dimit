// Reads back the dimensions this tool sent to LightBurn, from a saved project, so they can be
// selected and edited again. No DOM, so it also runs in Node.
//
//   const r = recognise(drawing, options);   // drawing from readDrawing(), options as the form's
//   r.dims     the dimensions found, in tool.js's format
//   r.style    { units, gap, textSize, font, layer, arrowStyle, arrow, extend, decimals, scale,
//              numbers, frac, mark, sep, zeros, angleDecimals, centre, centreSize, fit, textTurn,
//              textPos } as read from them (lengths in mm; a field is missing when no dimension
//              showed it). The number format and the model scale come from the texts: the one that
//              makes the most of them.
//   r.items    indexes of drawing.items that are these dimensions (and a sent title block): leave
//              them out of the part's drawing
//   r.failed   tagged groups that no longer match a dimension (changed in LightBurn): left as drawing
//
// Each dimension's group carries a tag in its Power Scale (tool.js tagFor): the kind, the units and
// the gap to the part. The rest is read from its lines and text, in the order tool.js draws them:
// for each kind, which shapes come first, then the arrowheads, then the text. A group only counts
// when drawing the dimension read from it gives the group again, shape for shape, within 0.01 mm.

import { BUILT_IN } from "./styles.js";
import { ROUNDS, DEFAULTS, TURNS, POSITIONS, UNITS, ARROW_STYLES, FRACS, SCALES, ZEROS, textGoesOut, checkOptions, dimShapes, readTag, gapCode, value, measure, withTextWidth, followEdge, LINE, PAD } from "./tool.js";

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mulv = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const len = (a) => Math.hypot(a[0], a[1]);
const unit = (a) => { const l = len(a); return l ? [a[0] / l, a[1] / l] : [1, 0]; };
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const near = (a, b, tol = TOL) => len(sub(a, b)) <= tol;
const polar = (c, r, a) => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
const norm = (a) => { a %= 2 * Math.PI; if (a <= -Math.PI) a += 2 * Math.PI; else if (a > Math.PI) a -= 2 * Math.PI; return a; };
const TOL = 0.01; // mm

// ---------- the shapes of a group, by what they look like ----------

// A path member -> { kind, pts } with kind line2 (one line), open3 (two lines), closed3 (a
// triangle), rect4 (a closed four-sided outline: a note's box), dot (a closed circle of Beziers), arc (open Beziers), or other.
function shapeOf(m) {
  const s = m.segs, n = s.length;
  if (!n) return { kind: "other" };
  const lines = s.every((g) => !g.c0), closed = near(s[0].a, s[n - 1].b, 1e-6);
  const joined = s.every((g, i) => i === 0 || near(s[i - 1].b, g.a, 1e-6));
  if (!joined) return { kind: "other" };
  const pts = [s[0].a, ...s.map((g) => g.b)];
  if (lines && n === 1) return { kind: "line2", pts };
  if (lines && n === 2 && !closed) return { kind: "open3", pts };
  if (lines && n === 3 && closed) return { kind: "closed3", pts: pts.slice(0, 3) };
  if (lines && n === 4 && closed) return { kind: "rect4", pts: pts.slice(0, 4) };
  if (!lines && closed && s.every((g) => g.c0)) return { kind: "dot", pts };
  if (!lines && !closed && s.every((g) => g.c0)) return { kind: "arc", pts, segs: s };
  return { kind: "other" };
}

// An arrowhead -> { style, L, tip } (L its size in mm), or null. A line can only be a tick.
function headOf(sh) {
  if (sh.kind === "closed3") {
    const v = sh.pts;
    let best = null;
    for (let i = 0; i < 3; i++) { // the base is the side opposite the tip: the shortest side
      const a = v[(i + 1) % 3], b = v[(i + 2) % 3], base = len(sub(a, b));
      if (!best || base < best.base) best = { tip: v[i], base, length: len(sub(v[i], mid(a, b))) };
    }
    const ratio = best.base / 2 / best.length;
    let style = null, err = Infinity;
    for (const s of ["arrow", "arrow30", "short", "thin", "thinner"]) {
      const [, l, h] = ARROW_STYLES[s], e = Math.abs(ratio - h / l) / (h / l);
      if (e < err) { err = e; style = s; }
    }
    if (err > 0.05) return null;
    return { style, L: best.length / ARROW_STYLES[style][1], tip: best.tip };
  }
  if (sh.kind === "open3") {
    const [a, tip, b] = sh.pts, [, l, h] = ARROW_STYLES.open;
    const length = len(sub(tip, mid(a, b)));
    if (length < 1e-9 || Math.abs(len(sub(a, b)) / 2 / length - h / l) > 0.05 * (h / l)) return null;
    return { style: "open", L: length / l, tip };
  }
  if (sh.kind === "dot") {
    const ends = sh.pts.slice(0, -1), c = mulv(ends.reduce(add, [0, 0]), 1 / ends.length);
    return { style: "dot", L: 5 * len(sub(ends[0], c)), tip: c };
  }
  if (sh.kind === "line2") return { style: "tick", L: len(sub(sh.pts[1], sh.pts[0])), tip: mid(sh.pts[0], sh.pts[1]) };
  return null;
}

// A leader: [start, at, landing end] (open3), its landing level and of any length; or, with no
// landing, just [start, at] (line2, either way round). Returns [start, at, landing length] readings.
function leaderEnds(sh) {
  if (sh.kind === "line2") return [[sh.pts[0], sh.pts[1], 0], [sh.pts[1], sh.pts[0], 0]];
  if (sh.kind !== "open3") return [];
  const [a, b, c] = sh.pts, landing = (e) => Math.abs(e[1] - b[1]) < 1e-4 && Math.abs(e[0] - b[0]) > 1e-4;
  const out = [];
  if (landing(c)) out.push([a, b, Math.abs(c[0] - b[0])]);
  if (landing(a)) out.push([c, b, Math.abs(a[0] - b[0])]);
  return out;
}

// The circle through three points, or null.
function circleThrough(p, q, r) {
  const d = 2 * (p[0] * (q[1] - r[1]) + q[0] * (r[1] - p[1]) + r[0] * (p[1] - q[1]));
  if (Math.abs(d) < 1e-12) return null;
  const s = (a) => a[0] * a[0] + a[1] * a[1];
  const c = [(s(p) * (q[1] - r[1]) + s(q) * (r[1] - p[1]) + s(r) * (p[1] - q[1])) / d, (s(p) * (r[0] - q[0]) + s(q) * (p[0] - r[0]) + s(r) * (q[0] - p[0])) / d];
  return { c, r: len(sub(p, c)) };
}
const bez = (g, t) => {
  const u = 1 - t;
  return [0, 1].map((k) => u * u * u * g.a[k] + 3 * u * u * t * g.c0[k] + 3 * u * t * t * g.c1[k] + t * t * t * g.b[k]);
};

// A diameter's or radius's centre mark, drawn first: a level and an upright line of the same length
// crossing at their middles, then (lines) four more along them from twice the arm outwards. Returns
// the readings to try: [{ n: shapes it takes, centre, c, size }].
function centreMarkOf(shapes) {
  const [a, b] = shapes;
  if (a?.kind !== "line2" || b?.kind !== "line2") return [];
  const [a0, a1] = a.pts, [b0, b1] = b.pts;
  if (Math.abs(a0[1] - a1[1]) > 1e-3 || Math.abs(b0[0] - b1[0]) > 1e-3) return [];
  const c = mid(a0, a1), size = len(sub(a1, a0)) / 2;
  if (!near(c, mid(b0, b1), 1e-3) || Math.abs(len(sub(b1, b0)) / 2 - size) > 1e-3 || size < 1e-6) return [];
  let lines = 0;
  for (const L of shapes.slice(2, 6)) {
    if (L?.kind !== "line2") break;
    const [p, q] = L.pts;
    const level = Math.abs(p[1] - c[1]) < 1e-3 && Math.abs(q[1] - c[1]) < 1e-3, upright = Math.abs(p[0] - c[0]) < 1e-3 && Math.abs(q[0] - c[0]) < 1e-3;
    if (!(level || upright) || Math.abs(Math.min(len(sub(p, c)), len(sub(q, c))) - 2 * size) > 1e-3) break;
    lines++;
  }
  const mark = { n: 2, centre: "mark", c, size };
  return lines === 4 ? [{ ...mark, n: 6, centre: "lines" }, mark] : [mark];
}

// ---------- the dimension read from a group: candidates per kind ----------

// pre: the shapes before the arrowheads; tips: the arrowheads' tips in drawing order.
function linearCandidates(tag, pre, tips, S, offset, snaps = []) {
  if (!pre.length || pre.some((p) => p.kind !== "line2")) return [];
  const [D0, D1] = pre[pre.length - 1].pts, dl = unit(sub(D1, D0));
  const exts = pre.slice(0, -1);
  if (exts.length > 2) return [];
  const foot = (p) => add(D0, mulv(dl, dot(sub(p, D0), dl)));
  const ext = exts.map(({ pts: [a, b] }) => {
    const da = len(sub(a, foot(a))), db = len(sub(b, foot(b)));
    const [E, St] = da < db ? [a, b] : [b, a]; // E: the end past the dimension line
    const F = foot(E), back = unit(sub(St, E));
    // a fixed-length extension line stops short of the part: the nearest snap point further along
    let far = null, ft = Infinity;
    for (const q of snaps) {
      const v = sub(q, St), t = dot(v, back);
      if (t > tag.gap + TOL && t < ft && Math.abs(cross(v, back)) < 1e-3) { ft = t; far = q; }
    }
    const p = sub(St, mulv(unit(sub(E, St)), tag.gap)), atPart = snaps.some((q) => near(q, p));
    return { F, p, far, atPart, length: len(sub(E, St)), extend: len(sub(E, F)) };
  });
  // Only when the line doesn't start from a point of the drawing (then that is its point), and is as
  // long as a known setting (the page's or a built-in style's): a line to a point in space, such as
  // a rounded corner's virtual sharp, looks just the same.
  const short = ext.filter((e) => e.far && !e.atPart);
  const fixed = short.length ? (S.fixedLengths ?? []).find((L) => short.every((e) => Math.abs(e.length - L) < 1e-3)) ?? 0 : 0;
  const orders = [];
  if (tips.length === 2) orders.push([tips[0], tips[1]]);
  else if (ext.length === 2) orders.push([ext[0].F, ext[1].F]);
  else orders.push([D0, D1], [D1, D0]);
  // One extension line: either that end's point is on the dimension line, or the line was left out
  // (a chain's shared one, `skip`): then the point is taken as far out as the other end's, and
  // recognise() swaps in the neighbour's real point. Or (a baseline's, `covered`) another dimension's
  // extension line runs over it, past this one's line: the arrowhead, tick or dot stays.
  const ways = ext.length === 1 ? [false, "skip", "covered"] : [false];
  // how far the dimension line runs on past its ends (dimExtend): the page's own, none, or the
  // shorter overshoot (moved text lengthens one side), as it is or less the run-on for arrows outside
  const runOns = (q1, q2) => {
    if (len(sub(q2, q1)) < 1e-9) return [undefined];
    const w = unit(sub(q2, q1)), t0 = dot(sub(D0, q1), w), t1 = dot(sub(D1, q1), w), span = len(sub(q2, q1));
    const over = Math.min(-Math.min(t0, t1), Math.max(t0, t1) - span), out = Math.max(2 * (S.arrow ?? S.arrowNow ?? 0), 1);
    return [...new Set([S.dimExtendNow ?? 0, 0, ...[over, over - out].filter((x) => x > -1e-4).map((x) => Math.max(0, Math.round(x * 1e4) / 1e4))])];
  };
  const measured = tips.length === 2 || ext.length === 2;
  return orders.flatMap(([q1, q2]) => (measured ? runOns(q1, q2) : [undefined]).flatMap((dimExtend) => [...(fixed ? [true] : []), false].flatMap((fix) => ways.map((skipped) => {
    const ps = [q1, q2];
    let skip;
    for (const e of ext) {
      const i = len(sub(e.F, q1)) <= len(sub(e.F, q2)) ? 0 : 1;
      const p = fix && e.far && !e.atPart ? e.far : e.p;
      ps[i] = p;
      if (skipped) ps[1 - i] = add(ps[1 - i], sub(p, e.F)), skip = 2 - i;
    }
    const at = mid(q1, q2), d = { type: tag.type, p1: ps[0], p2: ps[1], at, extend: ext[0]?.extend, dimExtend };
    if (fix) d.extFixed = Math.round(fixed * 1e4) / 1e4;
    else if (ext.some((e) => e.atPart)) d.extFixed = 0; // an extension line from the part: not fixed
    if (skip) d[skipped] = skip;
    if (tag.edge) { // the part is on the side of the line its extension lines start from
      const i = tag.type === "h" ? 1 : 0, from = (ps[0][i] + ps[1][i]) / 2;
      d.edge = at[i] + (from > at[i] ? offset : -offset);
    }
    return d;
  }))));
}

function circularCandidates(tag, pre, tips, S, circles, text, markC = null) {
  if (markC) circles = [...circles, ...[...tips, ...pre.flatMap((p) => p.pts)].map((q) => ({ c: markC, r: len(sub(q, markC)) })).filter((C) => C.r > 1e-6)];
  if (tag.across) return acrossCandidates(tag, pre, tips, circles, S);
  if (pre.length !== 1) return [];
  const P = pre[0], out = [], leaders = []; // (a single line is tried inside first)
  const one = tag.one ? { one: true } : {};
  const add_ = (c, r, at) => { if (r > 1e-6 && at) out.push({ type: tag.type, c, r, at, ...one }); };
  // the radius the text shows (Ø16.00 -> 8, at the model scale), for when the circle itself isn't
  // in the drawing; the scale isn't known yet for the first dimensions read, which get a second try
  const sym = tag.type === "d" ? "Ø" : "R", at0 = text.str.indexOf(sym);
  const shown = at0 < 0 ? NaN : numberIn(text.str.slice(at0 + 1));
  const rText = Number.isFinite(shown) && shown > 0 ? shown * UNITS[tag.units] / (S.scale ?? 1) / (tag.type === "d" ? 2 : 1) : null;
  const lead = P.kind === "open3" || P.kind === "line2"; // (no landing: one line, like a diameter inside)
  if (lead) { // outside: leader to `at`, then the landing
    for (const [S0, at, landing] of leaderEnds(P)) {
      const w = unit(sub(at, S0)), add_ = (c, r, at) => { if (r > 1e-6 && at) leaders.push({ type: tag.type, c, r, at, landing, ...one }); };
      if (tips.length === 2) add_(mid(tips[0], tips[1]), len(sub(tips[0], tips[1])) / 2, at);
      if (tips.length && tag.type === "r") add_(S0, len(sub(tips[0], S0)), at);
      if (rText) {
        add_(sub(S0, mulv(w, rText)), rText, at); // the start is on the circle: one arrow in from outside
        add_(tag.type === "d" ? add(S0, mulv(w, rText)) : S0, rText, at); // from the far edge (diameter) or the centre (radius)
      }
      for (const C of circles) { // the start is on the circle (diameter, or one arrow from outside) or its centre (radius)
        if (Math.abs(len(sub(S0, C.c)) - C.r) < TOL || near(S0, C.c)) add_(C.c, C.r, at);
      }
    }
  }
  if (P.kind === "line2") { // inside: across the circle (diameter) or from its centre (radius)
    const [L0, L1] = P.pts;
    if (tag.type === "d") {
      const c = mid(L0, L1), r = tips.length === 2 ? len(sub(tips[0], tips[1])) / 2 : len(sub(L1, L0)) / 2;
      const edge = tips[0] ?? L1;
      add_(c, r, add(c, mulv(unit(sub(edge, c)), r / 2)));
    } else {
      for (const [c, e] of [[L0, L1], [L1, L0]]) {
        const edge = tips[0] ?? e, r = len(sub(edge, c));
        add_(c, r, add(c, mulv(unit(sub(edge, c)), r / 2)));
      }
    }
  }
  return [...out, ...leaders];
}

// A diameter across the circle with its text on a leader from the centre: the dimension line, then
// the leader (centre, `at`, shoulder). The line's angle is kept from 0 to 180 (both ends look the same).
function acrossCandidates(tag, pre, tips, circles, S) {
  if (pre.length !== 2 || pre[0].kind !== "line2") return [];
  return leaderEnds(pre[1]).flatMap(([c, at, landing]) => acrossOne(tag, pre[0], tips, circles, S, c, at, landing));
}
function acrossOne(tag, line, tips, circles, S, c, at, landing) {
  const [L0, L1] = line.pts;
  const rs = [];
  if (tips.length === 2) rs.push(len(sub(tips[0], tips[1])) / 2);
  for (const C of circles) if (near(C.c, c)) rs.push(C.r);
  rs.push(len(sub(L1, L0)) / 2);
  // no arrowheads and the line runs on past the edges (a small circle, or arrows swapped)
  if (!tips.length && S.arrowNow) rs.push(len(sub(L1, L0)) / 2 - Math.max(2 * S.arrowNow, 1));
  let a = Math.atan2(L1[1] - L0[1], L1[0] - L0[0]) * 180 / Math.PI;
  a = ((a % 180) + 180) % 180;
  if (a > 180 - 1e-9) a = 0;
  const across = Math.round(a * 1e6) / 1e6;
  // each also rounded: the file's precision can tip a circle right at the arrows' limit to the other side
  return [...rs, ...rs.map((r) => Math.round(r * 1e4) / 1e4)].filter((r) => r > 1e-6).map((r) => ({ type: "d", c, r, at, across, landing, ...(tag.one ? { one: true } : {}) }));
}

function angularCandidates(tag, pre, tips, S) {
  const arcSh = pre[pre.length - 1];
  if (!arcSh || arcSh.kind !== "arc") return [];
  const exts = pre.slice(0, -1);
  if (exts.length > 2 || exts.some((p) => p.kind !== "line2")) return [];
  const g0 = arcSh.segs[0], start = g0.a, end = arcSh.segs[arcSh.segs.length - 1].b;
  const circ = circleThrough(start, bez(g0, 0.5), end) ?? circleThrough(start, bez(g0, 0.5), g0.b);
  if (!circ) return [];
  const { c, r: R } = circ;
  const [e1, e2] = tips.length === 2 ? tips : [start, end];
  const a1 = Math.atan2(e1[1] - c[1], e1[0] - c[0]), a2 = Math.atan2(e2[1] - c[1], e2[0] - c[0]);
  const sweep = norm(a2 - a1), at = polar(c, R, a1 + sweep / 2);
  // Each side's line, along the ray from the vertex, as long as its extension line says: a list of
  // [line, overshoot] readings (an extension line that ends on the arc can point either way).
  const lineFor = (s) => {
    for (const { pts: [a, b] } of exts) {
      if (Math.abs(cross(unit(sub(b, a)), s)) > 1e-3 || Math.abs(cross(sub(a, c), s)) > TOL) continue; // the centre comes from a Bezier: a little off
      const ta = dot(sub(a, c), s), tb = dot(sub(b, c), s), lo = Math.min(ta, tb), hi = Math.max(ta, tb);
      // (LightBurn saves in single precision: about 1e-5 mm here, so "at the vertex" allows 1e-4)
      const ways = [], E = 1e-4;
      if (hi >= R - E) { // outwards, from the line's end (or the vertex) past the arc
        ways.push([lo < E ? [sub(c, s), c] : [c, add(c, mulv(s, lo - tag.gap))], hi - R]);
      }
      if (lo <= R + E) { // inwards, from the line's start back to the arc (or the vertex)
        const tmin = hi + tag.gap;
        ways.push([[add(c, mulv(s, tmin)), add(c, mulv(s, tmin + 1))], lo > E ? R - lo : undefined]);
      }
      return ways;
    }
    return [[[c, add(c, mulv(s, R))], undefined]]; // the arc meets the line itself: no extension line
  };
  const out = [];
  for (const [l1, x1] of lineFor(unit(sub(e1, c)))) for (const [l2, x2] of lineFor(unit(sub(e2, c)))) {
    if (x1 !== undefined && x2 !== undefined && Math.abs(x1 - x2) > 1e-4) continue; // one overshoot for both
    const extend = x1 ?? x2;
    out.push({ type: "g", l1, l2, at, extend }, { type: "g", l1: l2, l2: l1, at, extend });
    // the long way round (reflex): its arc's middle is across the vertex
    const far = polar(c, R, a1 + sweep / 2 + Math.PI);
    out.push({ type: "g", l1, l2, at: far, extend, reflex: true }, { type: "g", l1: l2, l2: l1, at: far, extend, reflex: true });
  }
  return out;
}

// Inline text breaks the dimension line (or arc) in two: read the two pieces as one.
function inlineCandidates(tag, pre, tips, S, offset) {
  if (!"hvag".includes(tag.type) || pre.length < 2) return [];
  const [x, y] = pre.slice(-2), rest = pre.slice(0, -2);
  let whole;
  if (tag.type === "g") {
    if (x.kind !== "arc" || y.kind !== "arc") return [];
    whole = { kind: "arc", pts: [...x.pts, ...y.pts], segs: [...x.segs, ...y.segs] };
  } else {
    if (x.kind !== "line2" || y.kind !== "line2") return [];
    const [a, b] = x.pts, [c, e] = y.pts, w = unit(sub(e, a));
    if ([b, c].some((p) => Math.abs(cross(sub(p, a), w)) > 1e-4) || dot(sub(c, b), w) < 0) return [];
    whole = { kind: "line2", pts: [a, e] };
  }
  const cands = tag.type === "g" ? angularCandidates(tag, [...rest, whole], tips, S) : linearCandidates(tag, [...rest, whole], tips, S, offset);
  return cands.map((d) => ({ ...d, inline: true }));
}

// A note. Plain with a leader: the leader's bend is `at`. Text only: `at` is where its lines start,
// level with their middle. Boxed: `at` is on the side of the box (where the leader meets it), and
// the text's width comes from the box (the page measured it when it was sent).
function leaderCandidates(tag, pre, tips, S, text) {
  if (!tag.box && !tag.text) {
    if (pre.length !== 1) return [];
    return leaderEnds(pre[0]).map(([p, at, landing]) => ({ type: "l", p, at, txt: text.str, landing }));
  }
  const h = S.textSize, n = text.str.split(/\r?\n/).length;
  const atY = text.m[5] + 0.36 * h + ((n - 1) * LINE * h) / 2;
  if (!tag.box) return pre.length ? [] : [{ type: "l", at: [text.m[4], atY], txt: text.str }];
  const want = tag.text ? ["rect4"] : ["line2", "rect4"];
  if (pre.length !== want.length || pre.some((s, i) => s.kind !== want[i])) return [];
  const r = pre[pre.length - 1].pts, xs = r.map((q) => q[0]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), inkW = x1 - x0 - 2 * PAD * h;
  if (tag.text) return [{ type: "l", at: [x0, atY], txt: text.str, box: true, inkW }];
  const ends = pre[0].pts, out = [];
  for (const [p, at] of [[ends[0], ends[1]], [ends[1], ends[0]]]) {
    if (Math.abs(at[0] - x0) < TOL || Math.abs(at[0] - x1) < TOL) out.push({ type: "l", p, at, txt: text.str, box: true, inkW });
  }
  return out;
}

// ---------- checking a candidate: draw it and compare ----------

const ALIGN_H = { left: 0, center: 1, right: 2 }, ALIGN_V = { top: 0, middle: 1, baseline: 2 };
const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

// A drawn shape (lib model) in the form readDrawing gives a group's members.
function asMember(s) {
  if (s.type === "Text") {
    return { type: "Text", layer: s.layer, str: s.text, size: s.size, font: s.font ?? "", ah: ALIGN_H[s.alignH ?? "left"], av: ALIGN_V[s.alignV ?? "baseline"], m: s.transform };
  }
  const t = s.transform ?? [1, 0, 0, 1, 0, 0], P = (v) => apply(t, [v.x, v.y]);
  return {
    type: "Path", layer: s.layer,
    segs: s.segments.map((g) => {
      const a = s.vertices[g.from], b = s.vertices[g.to], seg = { a: P(a), b: P(b) };
      if (g.kind === "bezier") { seg.c0 = P(a.c0 ?? a); seg.c1 = P(b.c1 ?? b); }
      return seg;
    }),
  };
}
const sameSeg = (x, y) =>
  !!x.c0 === !!y.c0 && (
    (near(x.a, y.a) && near(x.b, y.b) && (!x.c0 || (near(x.c0, y.c0) && near(x.c1, y.c1)))) ||
    (near(x.a, y.b) && near(x.b, y.a) && (!x.c0 || (near(x.c0, y.c1) && near(x.c1, y.c0)))));
function sameMember(x, y) {
  if (x.type !== y.type || x.layer !== y.layer) return false;
  if (x.type === "Text") {
    return x.str === y.str && Math.abs(x.size - y.size) < 1e-3 && x.font.toLowerCase() === y.font.toLowerCase() && x.ah === y.ah && x.av === y.av
      && x.m.slice(0, 4).every((v, i) => Math.abs(v - y.m[i]) < 1e-4) && near(x.m.slice(4), y.m.slice(4));
  }
  if (x.segs.length !== y.segs.length) return false;
  const used = new Set();
  return x.segs.every((s) => { const j = y.segs.findIndex((t, k) => !used.has(k) && sameSeg(s, t)); if (j < 0) return false; used.add(j); return true; });
}
function sameGroup(drawn, members) {
  if (drawn.length !== members.length) return false;
  const used = new Set();
  return drawn.every((s) => { const j = members.findIndex((m, k) => !used.has(k) && sameMember(s, m)); if (j < 0) return false; used.add(j); return true; });
}

// The text: the measurement, text with the measurement in it (<>), or text of its own. Returns
// { txt, decimals, scale, numbers, frac, mark }: the number format that gives the text (fields
// undefined when the text doesn't show them). The tag says only mm or inches: the rest (decimals,
// fractions or feet-inches, the unit mark and the model scale) is found by making the text again.
// `prefer` (the style so far) is tried first, as short texts fit several formats.
const fmtSame = (x, f) => x.numbers === f.numbers && x.decimals === f.decimals && x.mark === f.mark && x.zeros === f.zeros && x.sep === f.sep;
function textOf(d, str, units, prefer = {}) {
  if (d.type === "l") return { txt: str };
  if (d.type === "g") return angleTextOf(d, str, prefer);
  const fmts = numberFormats(units, prefer, str);
  const scales = d.type === "g" ? [1] : scalesFor(str, measure(d) / UNITS[units], prefer.scale);
  const tidy = (f, scale) => ({ ...f, scale });
  const all = [];
  // Decimal lengths may be rounded to a step: a text that fits as it is fits every step that gives
  // the same (they count for each); one that fits only rounded is tried with the steps after.
  const rounds = (f, scale) => f.numbers === "decimal" ? ROUNDS.filter((r) => str === value(d, { ...f, units, scale, round: r })).map((r) => ({ ...tidy(f, scale), round: r })) : [];
  for (const scale of scales) for (const f of fmts) if (str === value(d, { ...f, units, scale })) all.push({ ...tidy(f, scale), round: f.numbers === "decimal" ? 0 : undefined }, ...rounds(f, scale));
  // rounded only: at the page's scale or full size, the steps whose rounding gives the text's number
  // (an odd scale can also make the text unrounded, so this is always tried)
  const shown = numberIn(str), m = measure(d) / UNITS[units];
  if (Number.isFinite(shown)) for (const scale of new Set([prefer.scale ?? 1, 1])) for (const r of ROUNDS) {
    if (Math.abs(Math.round((m * scale) / r) * r - shown) > 1e-6 * (1 + shown)) continue;
    for (const f of fmts) if (f.numbers === "decimal" && str === value(d, { ...f, units, scale, round: r }) && !all.some((x) => x.scale === scale && x.round === r && fmtSame(x, f))) all.push({ ...tidy(f, scale), round: r });
  }
  if (all.length) {
    const own = all.find((f) => (f.round ?? 0) === (prefer.round ?? 0)) ?? all[0];
    return { ...own, all };
  }
  // (text around the number: rounded as the style so far says)
  for (const scale of scales) for (const f of fmts) {
    const round = f.numbers === "decimal" ? prefer.round ?? 0 : undefined, v = value(d, { ...f, units, scale, round });
    if (str.includes(v)) return { txt: str.replaceAll(v, "<>"), ...tidy(f, scale), round };
  }
  return { txt: str };
}
// An angle's text: its decimals, with the decimal mark and zeros the style has so far first.
function angleTextOf(d, str, p) {
  const seps = sepsFor(str, p), zs = zerosFor(str, p);
  // every number of decimals that gives the text (45° with zeros left out fits them all)
  for (const zeros of zs) for (const sep of seps) {
    const all = [0, 1, 2, 3, 4].filter((n) => str === value(d, { angleDecimals: n, zeros, sep }));
    if (all.length) return { angleDecimals: all.includes(p.angleDecimals) ? p.angleDecimals : all[0], zeros, sep, angleAll: all };
  }
  for (const n of [4, 3, 2, 1, 0]) { const f = { angleDecimals: n, zeros: p.zeros ?? "", sep: seps[0] }, v = value(d, f); if (str.includes(v)) return { txt: str.replaceAll(v, "<>"), ...f }; }
  return { txt: str };
}
// The decimal marks a text could have: the one it shows, or (none shown) the style's first.
function sepsFor(str, p) {
  if (/\d,\d/.test(str)) return [","];
  if (/\d\.\d|(^|[^\d])\.\d/.test(str)) return ["."];
  return p.sep === "," ? [",", "."] : [".", ","];
}
// The ways of leaving out zeros a text could have, the style's first: a zero shown at the end
// (12.50) or the start (0.5) wasn't left out.
function zerosFor(str, p) {
  const trail = /\d[.,]\d*0(\D|$)/.test(str), lead = /(^|[^\d])0[.,]\d/.test(str);
  const ok = ZEROS.filter((z) => !(trail && (z === "trail" || z === "both")) && !(lead && (z === "lead" || z === "both")));
  return [...ok.filter((z) => z === (p.zeros ?? "")), ...ok.filter((z) => z !== (p.zeros ?? ""))];
}
// Every number format for the units, the preferred one first. Decimals: most first for the
// "includes" search (12.50 also contains 12.5). Zeros left out only where the text could show it.
function numberFormats(units, p, str = "") {
  const out = [], seps = sepsFor(str, p), zs = zerosFor(str, p);
  for (let n = 4; n >= 0; n--) for (const mark of units === "mm" ? ["", "sym"] : ["", "sym", "word"]) for (const zeros of zs) for (const sep of seps) out.push({ numbers: "decimal", decimals: n, mark, zeros, sep });
  if (units === "in") {
    for (const frac of FRACS) for (const mark of ["sym", "", "word"]) out.push({ numbers: "frac", frac, mark });
    for (const frac of FRACS) out.push({ numbers: "ftin", frac, mark: "" });
  }
  const same = (f) => f.numbers === (p.numbers ?? "decimal") && (f.numbers === "decimal" ? f.decimals === p.decimals && f.zeros === (p.zeros ?? "") && f.sep === (p.sep ?? ".") : f.frac === p.frac) && (f.numbers === "ftin" || f.mark === (p.mark ?? ""));
  return [...out.filter(same), ...out.filter((f) => !same(f))];
}
// The model scales worth trying for a text: the preferred one, full size, the named scales, and
// the ratio of the text's number to the length (rounded), when that's near them.
// The first number in a text, in its units: 24'-3 1/2" -> 291.5, 3 15/16 -> 3.9375, 12.5 -> 12.5.
function numberIn(str) {
  let v = NaN, q;
  if ((q = /(\d+)'-(\d+)(?: (\d+)\/(\d+))?"/.exec(str))) v = 12 * +q[1] + +q[2] + (q[3] ? q[3] / q[4] : 0);
  else if ((q = /(\d+)'-(\d+)\/(\d+)"/.exec(str))) v = 12 * +q[1] + q[2] / q[3];
  else if ((q = /(\d+) (\d+)\/(\d+)/.exec(str))) v = +q[1] + q[2] / q[3];
  else if ((q = /(\d+)\/(\d+)/.exec(str))) v = q[1] / q[2];
  else if ((q = /\d*[.,]?\d+/.exec(str))) v = +q[0].replace(",", ".");
  return v;
}
function scalesFor(str, m, prefer) {
  const v = numberIn(str);
  const r = v / m, list = [prefer, 1, ...SCALES.map(([, s]) => s)];
  if (Number.isFinite(r) && r > 0) list.push(Math.round(r), +r.toPrecision(3), +r.toPrecision(4));
  const near = (s) => !Number.isFinite(r) || r <= 0 || Math.abs(s - r) <= 0.25 * r + 0.5 / Math.max(m, 1e-9);
  return [...new Set(list.filter((s) => Number.isFinite(s) && s >= 0.01 && s <= 10000 && near(s)))];
}

// ---------- the whole project ----------

// A chain draws each joint's extension line (and tick) once: the piece after it leaves its own out
// (`skip`, see shareJoints). Such an end reads back on its dimension line (or, skipped, as far out as
// its other end): take the real point from the piece on the same dimension line whose extension line
// ends at the same place. `skip` itself isn't kept: the page works it out again from the list.
function sharedEnds(dims) {
  const lin = dims.filter((d) => "hva".includes(d.type));
  const geo = (d) => { // the dimension line through `at`, along the measured direction
    const u = d.type === "h" ? [1, 0] : d.type === "v" ? [0, 1] : unit(sub(d.p2, d.p1));
    const foot = (p) => add(d.at, mulv(u, dot(sub(p, d.at), u)));
    return { u, foot, off: (p) => len(sub(p, foot(p))) };
  };
  for (const d of lin) {
    const g = geo(d);
    for (const k of [1, 2]) {
      const p = d[`p${k}`];
      if (d.skip !== k && g.off(p) > 1e-4) continue;
      const F = g.foot(p);
      let real;
      lin.some((e) => e !== d && [1, 2].some((j) => {
        const q = e[`p${j}`], h = geo(e);
        if (e.skip === j || h.off(q) <= 1e-4 || Math.abs(g.u[0] * h.u[1] - g.u[1] * h.u[0]) > 1e-3) return false;
        return len(sub(h.foot(q), F)) < 0.01 && (real = q);
      }));
      if (!real) continue;
      d[`p${k}`] = real;
    }
  }
  for (const d of lin) delete d.skip;
  // a baseline's end under another dimension's extension line (read as covered, or as a point on its
  // own dimension line, which draws the same): that line's point, from the one whose end there is
  // drawn (the row furthest out)
  for (const d of lin) {
    const g = geo(d), n = [-g.u[1], g.u[0]];
    for (const k of [1, 2]) {
      if (!(d.covered & k) && g.off(d[`p${k}`]) > 1e-4) continue;
      const F = g.foot(d[`p${k}`]);
      let real;
      lin.some((e) => e !== d && Math.abs(g.u[0] * geo(e).u[1] - g.u[1] * geo(e).u[0]) <= 1e-3 && [1, 2].some((j) => {
        if (e.covered & j) return false;
        const q = e[`p${j}`], mine = dot(sub(F, q), n), theirs = dot(sub(geo(e).foot(q), q), n);
        return Math.abs(dot(sub(F, q), g.u)) < 0.01 && mine * theirs > 0 && Math.abs(theirs) > Math.abs(mine) && (real = q);
      }));
      if (real) d[`p${k}`] = real;
    }
  }
  for (const d of lin) delete d.covered;
}

// the length settings, kept in mm while reading
const GAP_SET = Symbol("text gap set by a first reading");
const LENGTHS_MM = ["textSize", "arrow", "gap", "extend", "centreSize", "textGap", "landing", "dimExtend", "extFixed"];

export function recognise(drawing, options = {}) {
  const result = { dims: [], style: {}, items: new Set(), failed: 0 };
  const units0 = UNITS[options.units ?? DEFAULTS.units] ? options.units ?? DEFAULTS.units : "mm";
  let cur;
  try { cur = checkOptions({ ...options, dims: "[]" }); } catch { cur = checkOptions({ dims: "[]" }); }
  const offset = Number(options.offset ?? DEFAULTS.offset) * UNITS[units0];
  // the page's text gap is automatic (follows the text size): read each dimension with its own
  const autoGap = String(options.textGap ?? DEFAULTS.textGap ?? "") === "" && !options[GAP_SET];
  const circles = drawing.items.flatMap((i) => i.circles ?? []);
  // the drawing's snap points (not the dimensions'): where extension lines that stop short point to
  const tagIdx = new Set((drawing.tagged ?? []).map((g) => g.index));
  const fixedLengths = [cur.extFixed, ...BUILT_IN.map((b) => b.style.extFixed ?? 0)].filter((L) => L > 0);
  const snapPts = drawing.items.filter((i) => !tagIdx.has(i.index)).flatMap((i) => (i.snaps ?? []).map((q) => q.p));

  // Number formats: each length lists every format and scale that makes its text (2 1/2" is the
  // same at 1/8" and 1/16"); the one that fits the most lengths becomes the style, the page's own
  // first on a tie, then 1/16". Angles show only the decimals.
  const FMT_KEYS = ["decimals", "scale", "numbers", "frac", "mark", "sep", "zeros", "round", "angleDecimals", "angleAll"];
  const fmtCount = new Map(); // key -> { f, n }
  const dec = (f) => f.numbers === "decimal";
  const fmtKey = (f) => JSON.stringify([f.numbers, dec(f) ? f.decimals : f.frac, f.numbers === "ftin" ? "" : f.mark, +Number(f.scale).toPrecision(9), dec(f) ? f.zeros ?? "" : "", dec(f) ? f.sep ?? "." : "", dec(f) ? f.round ?? 0 : 0]);
  const angleCount = new Map(); // angle decimals -> n; and the first angle's decimal mark and zeros
  let angleFmt = null;
  const ownKey = fmtKey(cur);
  // Ties: the page's own format, then a named scale (or full size), the coarsest rounding (a finer
  // one would show fractions somewhere), the roundest scale.
  const named = (s) => s === 1 || SCALES.some(([, v]) => Math.abs(v - s) < 1e-9 * v);
  const digits = (s) => String(+Number(s).toPrecision(9)).replace(/[.-]|^0+/g, "").replace(/0+$/, "").length;
  // (then the page's decimal mark, no zeros left out, fewest decimals)
  const rankOf = (e) => [e.n, fmtKey(e.f) === ownKey ? 1 : 0, named(e.f.scale) ? 1 : 0, dec(e.f) ? 0 : -e.f.frac, -digits(e.f.scale),
    dec(e.f) && e.f.sep !== cur.sep ? 0 : 1, dec(e.f) && e.f.zeros ? 0 : 1, dec(e.f) && e.f.round ? 0 : 1, dec(e.f) ? -e.f.decimals : 0];
  const better = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };
  const numberStyle = () => {
    let best = null, rank = null;
    for (const e of fmtCount.values()) { const r = rankOf(e); if (!best || better(r, rank)) { best = e; rank = r; } }
    return best?.f ?? null;
  };
  const prefer = () => ({ ...cur, ...result.style, ...(numberStyle() ?? {}) });
  const kept = [], retry = [];
  const sizeOf = new Map(); // dimension -> its text size (mm), as read
  // text gap votes: gap -> dimensions whose text sits at it; and those that show the page's own
  const votes = new Map();
  let gapVote = null, gapAgree = 0;
  const vote = (found) => {
    if (found && found.gapShows && !found.d.to) gapAgree++;
    else if (gapVote !== null && (!found || found.d.to)) { const k = +gapVote.toFixed(6); votes.set(k, (votes.get(k) ?? 0) + 1); }
  };
  const keep = (g, tag, found) => {
    const { fmts, ...S } = found.S;
    kept.push([g.index, found.d]); result.items.add(g.index); sizeOf.set(found.d, S.textSize);
    for (const f of fmts ?? []) { const k = fmtKey(f), e = fmtCount.get(k); if (e) e.n++; else fmtCount.set(k, { f, n: 1 }); }
    if (found.d.type === "g" && Number.isInteger(S.angleDecimals)) {
      for (const n of S.angleAll ?? [S.angleDecimals]) angleCount.set(n, (angleCount.get(n) ?? 0) + 1);
      angleFmt ??= { sep: S.sep, zeros: S.zeros };
    }
    for (const [k, v] of Object.entries(S)) if (v !== undefined && !(k === "gap" && tag.noGap) && !FMT_KEYS.includes(k)) result.style[k] ??= v;
  };
  for (const g of drawing.tagged ?? []) {
    const tag = readTag(g.powerScale);
    if (!tag) continue; // a Power Scale someone set: ordinary drawing
    if (tag.sheet) { result.items.add(g.index); continue; }
    // the tag keeps the gap to 0.1 mm; the page's own gap, if it rounds the same, is the exact one
    // kinds without extension lines carry no gap (it doesn't show): draw with the page's own
    if (tag.gap === undefined) tag.gap = cur.gap, tag.noGap = true;
    else if (gapCode(cur.gap) === gapCode(tag.gap)) tag.gap = cur.gap;
    gapVote = null;
    const found = readOne(g, tag);
    if (found) keep(g, tag, found);
    else retry.push([g, tag]);
    vote(found);
  }
  // A dimension read before the others showed the scale (a radius whose circle isn't in the
  // drawing is measured from its text) gets a second try with it.
  for (const [g, tag] of retry) {
    const found = numberStyle() && readOne(g, tag);
    if (found) keep(g, tag, found); else result.failed++;
  }
  // Another text gap: read everything again with it, when more dimensions show it than show the
  // page's own, and either two or more do or one does and couldn't be read otherwise (a single moved
  // text is just that).
  if (!options[GAP_SET]) {
    let best = null;
    for (const [g, n] of votes) if (!best || n > best[1]) best = [g, n];
    if (best && best[1] > gapAgree && (best[1] >= 2 || result.failed > 0)) {
      const again = recognise(drawing, { ...options, textGap: best[0] / UNITS[units0], [GAP_SET]: true });
      if (again.dims.length >= result.dims.length) { again.style.textGap = best[0]; tidyStyleOf(again.style, cur); return again; }
    }
  }
  result.dims = kept.sort((a, b) => a[0] - b[0]).map(([, d]) => d);
  // The text size: the most usual becomes the style (the page's own on a tie, then the first);
  // a dimension with another keeps it as its own (size, mm).
  {
    const n = new Map(), key = (v) => +v.toFixed(4);
    for (const d of result.dims) { const s = sizeOf.get(d); if (s !== undefined) n.set(key(s), (n.get(key(s)) ?? 0) + 1); }
    const own = key(cur.textSize);
    const best = [...n].sort((a, b) => b[1] - a[1] || (b[0] === own) - (a[0] === own))[0]?.[0];
    if (best !== undefined) {
      const ts = [...sizeOf.values()].find((s) => key(s) === best);
      result.style.textSize = ts;
      for (const d of result.dims) { const s = sizeOf.get(d); if (s !== undefined && key(s) !== best) d.size = s; }
    }
  }
  const nf = numberStyle();
  if (nf) {
    Object.assign(result.style, { numbers: nf.numbers, scale: nf.scale });
    if (nf.numbers === "decimal") Object.assign(result.style, { decimals: nf.decimals, sep: nf.sep, zeros: nf.zeros, round: nf.round ?? 0 }); else result.style.frac = nf.frac;
    if (nf.numbers !== "ftin") result.style.mark = nf.mark;
  }
  if (angleCount.size) { // the most usual (the page's own on a tie, then fewer)
    result.style.angleDecimals = [...angleCount].sort((a, b) => b[1] - a[1] || (b[0] === cur.angleDecimals) - (a[0] === cur.angleDecimals) || a[0] - b[0])[0][0];
    if (!nf || nf.numbers !== "decimal") Object.assign(result.style, angleFmt);
  }
  // The text's turn and place: the most usual becomes the style; the others stay on their dimension.
  const most = (k, allowed) => {
    const n = {};
    for (const d of result.dims) if (allowed.includes(d[k])) n[d[k]] = (n[d[k]] ?? 0) + 1;
    const own = cur[k === "turn" ? "textTurn" : "textPos"];
    return Object.keys(n).sort((a, b) => n[b] - n[a] || (b === own) - (a === own))[0];
  };
  const turn = most("turn", ["aligned", "h"]), pos = most("pos", POSITIONS);
  if (turn) result.style.textTurn = turn;
  if (pos) result.style.textPos = pos;
  for (const d of result.dims) {
    if (d.turn !== undefined && d.turn === (turn ?? cur.textTurn)) delete d.turn;
    if (d.pos !== undefined && d.pos === (pos ?? cur.textPos)) delete d.pos;
  }
  fitStyle();
  sharedEnds(result.dims);
  tidyStyle();
  return result;

  // Settings that follow others: a text gap of 0.3 × the text size + 0.5 and a landing as long as
  // the text is tall are the automatic ones (""); a note's arrowhead like the dimensions' is "".
  // A project of notes only: their arrowhead is the style's.
  function tidyStyle() { tidyStyleOf(result.style, cur); }

  // Text too wide for its dimension: outside by itself (fit auto) or kept between (inside). Read
  // back, such a dimension says which: kept between is out 0, past the end auto picks is out as
  // auto would draw it. All one way: that's the style, and the overrides go.
  function fitStyle() {
    const lin = result.dims.filter((d) => "hva".includes(d.type));
    if (!lin.length) return;
    let o;
    try {
      const st = { ...cur, ...result.style }, U = UNITS[st.units] ?? 1;
      o = checkOptions({ ...options, ...st, dims: "[]", fit: "auto", ...Object.fromEntries(LENGTHS_MM.map((k) => [k, st[k] / U])), offset: offset / U, scale: st.scale });
    } catch { return; }
    const shapesOf = (d) => { try { return JSON.stringify(dimShapes(o, d)); } catch { return null; } };
    const plain = (d) => { const { out: _o, ...e } = d; return e; };
    const kept = lin.filter((d) => d.out === 0 && textGoesOut(o, plain(d)));
    const auto = lin.filter((d) => d.out === undefined ? textGoesOut(o, d) : d.out > 0 && shapesOf(d) === shapesOf(plain(d)));
    if (kept.length && !auto.length) { result.style.fit = "inside"; for (const d of lin) if (d.out === 0) delete d.out; }
    else if (auto.length && !kept.length) { result.style.fit = "auto"; for (const d of auto) delete d.out; }
    for (const d of lin) if (d.out === 0 && !textGoesOut(o, plain(d))) delete d.out; // fits anyway
  }

  function readOne(g, tag) {
    const ms = g.members, text = ms[ms.length - 1];
    if (!text || text.type !== "Text" || ms.slice(0, -1).some((m) => m.type !== "Path")) return null;
    // the lines on the dimensions' layer, the arrowheads and the text each on one layer (maybe their own)
    const all = ms.slice(0, -1).map((m) => ({ ...shapeOf(m), layer: m.layer }));
    let frozen = null;
    const counts = tag.text ? [0] : { h: [2, 1, 0], v: [2, 1, 0], a: [2, 1, 0], d: [2, 1, 0], r: [2, 1, 0], g: [2, 0], l: [1, 0] }[tag.type];
    // a diameter or radius may start with its centre mark; without one, either the style has none
    // or the circle is too small for it (tried in that order: the second says the style has none)
    const marks = "dr".includes(tag.type) ? [...centreMarkOf(all), { n: 0 }, { n: 0, centre: "" }] : [{ n: 0 }];
    for (const mk of marks) for (const k of counts) {
      const shapes = all.slice(mk.n);
      if (k > shapes.length) continue;
      const heads = shapes.slice(shapes.length - k).map(headOf);
      if (heads.some((h) => !h) || heads.some((h) => h.style !== heads[0]?.style || Math.abs(h.L - heads[0].L) > 1e-3)) continue;
      const pre = shapes.slice(0, shapes.length - k), tips = heads.map((h) => h.tip);
      const lines = [...all.slice(0, mk.n), ...pre], layer = lines[0]?.layer, hl = shapes[shapes.length - 1]?.layer;
      if (lines.some((x) => x.layer !== layer) || shapes.slice(shapes.length - k).some((x) => x.layer !== hl)) continue;
      const own = (l) => (l === (layer ?? prefer().layer) ? -1 : l);
      // a note's arrowhead is its own setting (noteArrow); a text-only note has none
      // so is a diameter's, radius's or angle's (roundArrow)
      const note = tag.type === "l", round = "drg".includes(tag.type), head = k ? heads[0].style : "none";
      const S = {
        units: tag.units, gap: tag.gap, textSize: text.size, font: text.font, layer, arrowStyle: note || round ? undefined : head, noteArrow: note && !tag.text ? head : undefined, roundArrow: round ? head : undefined,
        arrow: k ? heads[0].L : undefined, centre: mk.centre, centreSize: mk.size, arrowLayer: k ? own(hl) : undefined, textLayer: own(text.layer),
      };
      const cands = tag.type === "l" ? leaderCandidates(tag, pre, tips, S, text)
        : tag.type === "g" ? angularCandidates(tag, pre, tips, S)
        : tag.type === "d" || tag.type === "r" ? circularCandidates(tag, pre, tips, { ...S, arrowNow: cur.arrow, scale: numberStyle()?.scale ?? cur.scale }, circles, text, mk.c)
        : linearCandidates(tag, pre, tips, { ...S, arrowNow: cur.arrow, dimExtendNow: cur.dimExtend, fixedLengths }, offset, snapPts);
      // the text can be turned and inline: try each (the page's own style first, as some look
      // alike), preferring one that needs no move (`to`)
      const hvag = "hvag".includes(tag.type);
      const turns = [cur.textTurn, ...TURNS.filter((x) => x !== cur.textTurn)];
      for (const d0 of [...cands, ...inlineCandidates(tag, pre, tips, S, offset)]) {
        const { inline, ...c } = d0;
        const ways = !hvag ? [c] : (inline ? ["inline"] : [cur.textPos, ...POSITIONS.filter((x) => x !== cur.textPos)])
          .flatMap((pos) => turns.map((turn) => ({ ...c, turn, pos })));
        let moved = null;
        // arrows kept inside a short dimension (a chain's piece) look different: try that too; then
        // text that doesn't fit kept between the lines (out 0) or put past either end (out 1, 2)
        const lin = "hva".includes(tag.type), base = [...ways, ...(lin ? ways.map((w) => ({ ...w, inside: true })) : [])];
        for (const list of [base, lin ? [0, 1, 2].flatMap((out) => base.map((w) => ({ ...w, out }))) : []]) {
          for (const w of list) {
            const found = tryOne(w, S, text, ms);
            if (found && !found.d.to) { moved = found; break; }
            moved ??= found;
          }
          if (moved && !moved.d.to) break;
        }
        if (!moved) continue;
        // A candidate whose text is the live measurement (or has it in it, <>) is the one; one that
        // only fits by keeping the text as it is (another radius, its text frozen) waits until no
        // candidate shows the measurement.
        const t = moved.d.txt;
        if (moved.d.type === "l" || t === undefined || t.includes("<>")) return moved;
        frozen ??= moved;
      }
    }
    return frozen;
  }

  // Draw candidate d with the style read so far (the current options where the group doesn't
  // show a value), placing its text where the file has it, and compare with the group.
  function tryOne(cand, S0, text, members) {
    const { extend, inkW, landing, dimExtend, extFixed, ...d0 } = cand;
    const U = UNITS[S0.units];
    // lengths as the form shows them: 4 decimals in the dimension's units (read from the drawing,
    // they carry rounding that could tip "room for the arrows inside" the other way)
    const round = (v) => v === undefined ? undefined : Math.round((v / U) * 1e4) / 1e4 * U;
    const S = { ...S0, arrow: round(S0.arrow), extend: round(extend), centreSize: round(S0.centreSize) };
    const P = prefer(), t = textOf(d0, text.str, S.units, P);
    let d = { ...d0 };
    if (t.txt !== undefined) d.txt = t.txt;
    let o, args; // a candidate whose lengths are out of range isn't the one
    try {
      o = checkOptions(args = {
        ...options, dims: "[]", units: S.units, layer: S.layer ?? P.layer, font: S.font, arrowStyle: S.arrowStyle ?? P.arrowStyle, noteArrow: S.noteArrow ?? P.noteArrow, roundArrow: S.roundArrow ?? P.roundArrow,
        arrowLayer: S.arrowLayer ?? P.arrowLayer, textLayer: S.textLayer ?? P.textLayer,
        textGap: autoGap ? "" : P.textGap / U, landing: (landing ?? P.landing) / U, dimExtend: (dimExtend ?? P.dimExtend) / U, extFixed: (extFixed ?? P.extFixed) / U,
        decimals: t.decimals ?? P.decimals, scale: t.scale ?? P.scale,
        numbers: S.units === "in" ? t.numbers ?? P.numbers : "decimal", frac: t.frac ?? P.frac, mark: t.mark ?? P.mark,
        sep: t.sep ?? P.sep, zeros: t.zeros ?? P.zeros, round: t.round ?? (t.numbers && t.numbers !== "decimal" ? 0 : P.round), angleDecimals: t.angleDecimals ?? P.angleDecimals,
        centre: S.centre ?? P.centre, centreSize: (S.centreSize ?? P.centreSize) / U, fit: P.fit,
        textSize: S.textSize / U, gap: S.gap / U,
        arrow: (S.arrow ?? cur.arrow) / U, extend: (S.extend ?? cur.extend) / U, offset: offset / U,
      });
    } catch { return null; }
    Object.assign(d, followEdge(d, offset));
    const draw = (o_, d_) => inkW === undefined ? dimShapes(o_, d_) : withTextWidth(inkW, () => dimShapes(o_, d_));
    const textAt = (sh) => sh.find((x) => x.type === "Text").transform.slice(4);
    // the text drawn with another text gap (and not moved)
    const withGap = (g) => { const oo = checkOptions({ ...args, textGap: g / U }), base = { ...d }; delete base.to; const sh = draw(oo, base); return { oo, base, sh, p: textAt(sh) }; };
    let drawn, gapShows = false, landingShows = landing !== undefined;
    try {
      drawn = draw(o, d);
      // The text may have been dragged off its usual place (`to`): move it to where the file has it.
      // Less than the tolerance is LightBurn's rounding (it keeps coordinates as 32-bit floats), not
      // a drag: a `to`, however small, would run the dimension line on under wide text.
      if ("hvag".includes(d.type)) {
        for (let i = 0; i < 40; i++) { // the text turns as it moves: this settles slowly near a small arc
          const tx = drawn.find((s) => s.type === "Text");
          const off = sub(text.m.slice(4), tx.transform.slice(4));
          if (len(off) < (d.to ? 1e-6 : TOL / 2)) break;
          d.to = add(d.to ?? [0, 0], off);
          drawn = dimShapes(o, d);
        }
        if (d.to && len(d.to) < TOL / 2) { delete d.to; drawn = dimShapes(o, d); }
      }
      // Text off its place along the way the text gap moves it (moved by hand, or drawn with another
      // gap): a vote for that gap (see recognise's end), if the whole group then draws the same.
      if (d.type !== "l") {
        const A = withGap(o.textGap), B = withGap(o.textGap + 1), v = sub(B.p, A.p);
        gapShows = len(v) > 1e-6;
        if (landing !== undefined) landingShows = JSON.stringify(draw(checkOptions({ ...args, landing: (o.landing + 1) / U }), d)) !== JSON.stringify(drawn);
        if (gapShows && gapVote === null && (d.to || !sameGroup(drawn.map(asMember), members))) {
          const off = sub(text.m.slice(4), A.p);
          if (Math.abs(cross(off, unit(v))) < 1e-3) {
            const g = Math.round((o.textGap + dot(off, v) / dot(v, v)) / U * 1e4) / 1e4 * U;
            const C = g >= 0 && g <= 50 ? withGap(g) : null;
            if (C && sameGroup(C.sh.map(asMember), members)) gapVote = g;
          }
        }
      }
    } catch { return null; }
    if (!sameGroup(drawn.map(asMember), members)) return null;
    // a centre mark's size only says something when the mark is drawn
    return { d, gapShows, S: { ...S, textGap: gapShows && !d.to ? o.textGap : undefined, landing: landingShows ? landing : undefined, dimExtend, extFixed, centreSize: S.centre ? S.centreSize : undefined, decimals: t.decimals, scale: t.scale, numbers: t.numbers, frac: t.frac, mark: t.mark, sep: t.sep, zeros: t.zeros, round: t.round, angleDecimals: t.angleDecimals, angleAll: t.angleAll, fmts: t.all } };
  }
}

// Settings that follow others: a text gap of 0.3 × the text size + 0.5 and a landing as long as
// the text is tall are the automatic ones (""); a note's arrowhead like the dimensions' is "".
// A project of notes only: their arrowhead is the style's.
function tidyStyleOf(st, cur) {
  const ts = st.textSize ?? cur.textSize;
  if (typeof st.textGap === "number" && Math.abs(st.textGap - (0.3 * ts + 0.5)) < 1e-3) st.textGap = "";
  if (typeof st.landing === "number" && Math.abs(st.landing - ts) < 1e-3) st.landing = "";
  if (st.noteArrow !== undefined && st.arrowStyle === undefined) { st.arrowStyle = st.noteArrow; st.noteArrow = ""; }
  if (st.noteArrow !== undefined && st.noteArrow === st.arrowStyle) st.noteArrow = "";
  if (st.roundArrow !== undefined && st.arrowStyle === undefined) { st.arrowStyle = st.roundArrow; st.roundArrow = ""; }
  if (st.roundArrow !== undefined && st.roundArrow === st.arrowStyle) st.roundArrow = "";
}
