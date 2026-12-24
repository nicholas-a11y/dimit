// Read a saved LightBurn (.lbrn2) or MillMage (.mage) project into plain geometry in project coordinates (mm, y up),
// for drawing, snapping and measuring. No DOM, so it also runs in Node.
//
//   const d = readDrawing(text);
//   d.items    one per top-level shape (a group is one item):
//              { index, type, layer, segs, snaps, circles, box }
//   d.box      [x0, y0, x1, y1] around everything
//   d.skipped  { type: count } for shapes that can't be drawn
//   d.tagged   [{ index, powerScale, members }]: top-level groups with a Power Scale (see recognise.js)
//   d.info     { notes, materialHeight, layers: [{ index, name, type, priority, link }] }: what the
//              project says about itself. link: { material, thickness, desc } for a layer assigned
//              from the Material Library (thickness null when the entry has none), else null.
//
// segs: { a, b } lines and { a, c0, c1, b } cubic Beziers, points as [x, y].
// snaps: fixed snap points { p, kind }, kind as in Rhino's object snaps:
//   "end"   ends of open curves, and corners (vertices next to a straight segment)
//   "knot"  joins between two Bezier segments (smooth nodes)
//   "mid"   midpoints of lines and of arcs
//   "cen"   centres of circles, arcs, rects, polygons and ellipses
//   "quad"  quadrant points (0, 90, 180, 270 degrees) of circles, arcs and ellipses
// circles: { c, r } for circles (an Ellipse with equal radii, a closed all-Bezier path whose
// points all lie on one circle, or 16+ straight lines with their corners on one). arcs: { c, r, a0, sweep } for Bezier segments that are circular arcs.
// The snaps that depend on the pointer (near, int, perp, tan) are found by findSnap().
// Paths: VertList, PrimList (incl. LineClosed/LineOpen), and lists shared by VertID/PrimID.

import { parseXml, child, childrenOf } from "./lib/xml.js";
import { SHX_SCALE } from "./tool.js";
import { sansRead } from "./sans.js";

const IDENTITY = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [ // m after n
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const xformOf = (node) => {
  const x = child(node, "XForm");
  const v = x ? x.text.trim().split(/\s+/).map(Number) : [];
  return v.length === 6 && v.every(Number.isFinite) ? v : IDENTITY;
};
const num = (s) => Number.parseFloat(s);
const NUM = "(-?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?)";

/** VertList text -> [{ x, y, c0?, c1? }]. A lone "c0x1"/"c1x1" (no y) means no control point. */
export function parseVertList(s) {
  const out = [];
  for (const chunk of s.replace(/S/g, "").split("V")) {
    const m = new RegExp(`^\\s*${NUM}\\s+${NUM}(.*)$`, "s").exec(chunk);
    if (!m) continue;
    const v = { x: num(m[1]), y: num(m[2]) };
    for (const c of m[3].matchAll(new RegExp(`c([01])x${NUM}(?:c\\1y${NUM})?`, "g")))
      if (c[3] !== undefined) v["c" + c[1]] = { x: num(c[2]), y: num(c[3]) };
    out.push(v);
  }
  return out;
}

/** PrimList text -> [{ kind: "L" | "B", from, to }], given the vertex count. */
export function parsePrimList(s, n) {
  const t = s.trim();
  if (t === "LineClosed" || t === "LineOpen") {
    const segs = [];
    for (let i = 0; i + 1 < n; i++) segs.push({ kind: "L", from: i, to: i + 1 });
    if (t === "LineClosed" && n > 2) segs.push({ kind: "L", from: n - 1, to: 0 });
    return segs;
  }
  return [...t.matchAll(/([LB])(\d+)\s+(\d+)/g)].map((m) => ({ kind: m[1], from: +m[2], to: +m[3] }));
}

// Bezier helpers
const bez = (s, t) => {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * s.a[0] + b * s.c0[0] + c * s.c1[0] + d * s.b[0], a * s.a[1] + b * s.c0[1] + c * s.c1[1] + d * s.b[1]];
};
/** Points along a segment, start included, end excluded unless `last`. */
export function flatten(s, steps = 16) {
  if (!s.c0) return [s.a, s.b];
  const pts = [];
  for (let i = 0; i <= steps; i++) pts.push(bez(s, i / steps));
  return pts;
}

function boxOf(points) {
  if (!points.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}

// A circle drawn as a closed path of Beziers: every vertex and every curve midpoint lies on one circle.
// The centre of the circle through points (least squares: x² + y² + Dx + Ey + F = 0), or null.
function circleFit(pts) {
  const n = pts.length, mx = pts.reduce((t, p) => t + p[0], 0) / n, my = pts.reduce((t, p) => t + p[1], 0) / n;
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const [x, y] of pts) {
    const u = x - mx, v = y - my;
    suu += u * u; svv += v * v; suv += u * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-18) return null;
  const bu = (suuu + suvv) / 2, bv = (svvv + svuu) / 2;
  return [mx + (bu * svv - bv * suv) / det, my + (bv * suu - bu * suv) / det];
}
function circleFromPiece(piece) {
  if (piece.length < 2) return null;
  // a circle written as many short straight lines (as DXF and SVG exports often do): 16 or more,
  // going once round in steps of 30° or less, every corner on the circle (the spacing may be
  // uneven); fewer is a polygon the user drew
  if (piece.every((s) => !s.c0)) {
    if (piece.length < 16) return null;
    const pts = piece.map((s) => s.a), c = circleFit(pts);
    if (!c) return null;
    // an export puts its points on the circle or just inside it, never outside: the radius is the
    // farthest one's
    const ds = pts.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]));
    const r = Math.max(...ds);
    if (!(r > 0) || !ds.every((d) => r - d < Math.max(0.005 * r, 0.001))) return null;
    const steps = pts.map((p, i) => {
      const q = pts[(i + 1) % pts.length];
      let t = Math.atan2(q[1] - c[1], q[0] - c[0]) - Math.atan2(p[1] - c[1], p[0] - c[0]);
      return t > Math.PI ? t - 2 * Math.PI : t < -Math.PI ? t + 2 * Math.PI : t;
    });
    const sign = Math.sign(steps[0]), total = steps.reduce((t, x) => t + x, 0);
    if (!sign || !steps.every((t) => Math.sign(t) === sign && Math.abs(t) <= Math.PI / 6 + 1e-9) || Math.abs(Math.abs(total) - 2 * Math.PI) > 1e-6) return null;
    return { c, r };
  }
  if (!piece.every((s) => s.c0)) return null;
  const pts = piece.flatMap((s) => [s.a, bez(s, 0.5)]);
  const c = [pts.reduce((t, p) => t + p[0], 0) / pts.length, pts.reduce((t, p) => t + p[1], 0) / pts.length];
  const ds = pts.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]));
  const r = ds.reduce((t, d) => t + d, 0) / ds.length;
  return r > 0 && ds.every((d) => Math.abs(d - r) < Math.max(0.005 * r, 0.001)) ? { c, r } : null;
}

const near = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;

// Split segments into pieces (runs joined end to end); a piece is closed if it ends where it starts.
function pieces(segs) {
  const out = [];
  let cur = [];
  for (const s of segs) {
    if (cur.length && !near(cur.at(-1).b, s.a)) { out.push(cur); cur = []; }
    cur.push(s);
  }
  if (cur.length) out.push(cur);
  return out;
}

const TAU = 2 * Math.PI;
const angleOf = (c, p) => Math.atan2(p[1] - c[1], p[0] - c[0]);
/** Is angle t on the arc that starts at a0 and turns by sweep (radians, signed)? */
export function onArc(arc, t) {
  const d = arc.sweep >= 0 ? t - arc.a0 : arc.a0 - t;
  return ((d % TAU) + TAU) % TAU <= Math.abs(arc.sweep) + 1e-9;
}

// A Bezier segment that is a circular arc: the circle through its ends and midpoint also passes
// through its quarter points. Returns { c, r, a0, sweep } or null.
function arcOf(s) {
  if (!s.c0) return null;
  const [a, m, b] = [s.a, bez(s, 0.5), s.b];
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  const chord = Math.hypot(b[0] - a[0], b[1] - a[1]) || Math.hypot(m[0] - a[0], m[1] - a[1]);
  if (Math.abs(d) < 1e-9 * chord * chord) return null; // straight
  const sq = (p) => p[0] * p[0] + p[1] * p[1];
  let c = [(sq(a) * (m[1] - b[1]) + sq(m) * (b[1] - a[1]) + sq(b) * (a[1] - m[1])) / d,
    (sq(a) * (b[0] - m[0]) + sq(m) * (a[0] - b[0]) + sq(b) * (m[0] - a[0])) / d];
  // A Bezier only approximates an arc, but its end tangents are exact: where the normals at the
  // two ends meet is the true centre (unless they are parallel, as for a half circle).
  const ta = [s.c0[0] - a[0], s.c0[1] - a[1]], tb = [b[0] - s.c1[0], b[1] - s.c1[1]];
  const den = ta[0] * tb[1] - ta[1] * tb[0];
  if (Math.abs(den) > 1e-6 * Math.hypot(...ta) * Math.hypot(...tb)) {
    // a + u * (-ta.y, ta.x) = b + v * (-tb.y, tb.x)
    const u = ((b[0] - a[0]) * tb[0] + (b[1] - a[1]) * tb[1]) / den;
    const n = [a[0] - u * ta[1], a[1] + u * ta[0]];
    if (Math.hypot(n[0] - c[0], n[1] - c[1]) < 0.01 * Math.hypot(a[0] - c[0], a[1] - c[1])) c = n;
  }
  const r = Math.hypot(a[0] - c[0], a[1] - c[1]);
  if (!(r > 0) || r > 1000 * chord) return null; // all but straight
  if (![0.25, 0.75].every((t) => { const q = bez(s, t); return Math.abs(Math.hypot(q[0] - c[0], q[1] - c[1]) - r) < Math.max(0.002 * r, 0.001); })) return null;
  const a0 = angleOf(c, a), am = angleOf(c, m), ab = angleOf(c, b);
  // the sweep goes from a to b through m
  let half = ((am - a0) % TAU + TAU) % TAU; // a -> m counter-clockwise
  let sweep = ((ab - a0) % TAU + TAU) % TAU || TAU;
  if (half > sweep) sweep -= TAU; // m isn't on the counter-clockwise way: it turns clockwise
  return { c, r, a0, sweep, a, b }; // a, b: the end points
}

// Fixed snaps, circles and arcs of one shape's segments, appended to g.
function analyse(segs, g, findCircles = true) {
  for (const piece of pieces(segs)) {
    const closed = piece.length > 1 && near(piece[0].a, piece.at(-1).b);
    const kind = (s, t) => (!s || !t ? "end" : s.c0 && t.c0 ? "knot" : "end"); // vertex between s and t
    piece.forEach((s, i) => {
      const prev = i ? piece[i - 1] : closed ? piece.at(-1) : null;
      g.snaps.push({ p: s.a, kind: kind(prev, s) });
      if (!s.c0) g.snaps.push({ p: [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2], kind: "mid" });
    });
    if (!closed) g.snaps.push({ p: piece.at(-1).b, kind: "end" });
    const circle = findCircles && closed ? circleFromPiece(piece) : null;
    if (circle) { addCircle(g, circle); continue; }
    for (const s of piece) {
      const arc = arcOf(s);
      if (!arc) continue;
      g.arcs.push(arc);
      const am = arc.a0 + arc.sweep / 2;
      g.snaps.push({ p: arc.c, kind: "cen" }, { p: [arc.c[0] + arc.r * Math.cos(am), arc.c[1] + arc.r * Math.sin(am)], kind: "mid" });
      for (let k = 0; k < 4; k++)
        if (onArc(arc, (k * Math.PI) / 2)) g.snaps.push({ p: [arc.c[0] + arc.r * [1, 0, -1, 0][k], arc.c[1] + arc.r * [0, 1, 0, -1][k]], kind: "quad" });
    }
  }
}
function addCircle(g, c) {
  g.circles.push(c);
  g.snaps.push({ p: c.c, kind: "cen" });
  for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) g.snaps.push({ p: [c.c[0] + dx * c.r, c.c[1] + dy * c.r], kind: "quad" });
}
// One snap per kind and place.
function dedupe(snaps) {
  const seen = new Set();
  return snaps.filter((s) => {
    const key = `${s.kind} ${Math.round(s.p[0] * 1e5)} ${Math.round(s.p[1] * 1e5)}`;
    return !seen.has(key) && seen.add(key);
  });
}

/**
 * Read .lbrn2 text. Throws a readable message if it isn't a LightBurn project.
 * A project with pages (LightBurn 2.2+) keeps page 0 as its top-level shapes and every other page
 * as a top-level Group with SubType="Page". Only one page is read: `page` (an index into `pages`),
 * by default the page that was showing when the project was saved (CurrentPage).
 */
export function readDrawing(text, page) {
  let root;
  try { root = parseXml(text).children.find((c) => /^(LightBurn|MillMage)/.test(c.tag)); } catch (e) { throw new Error("This isn't a LightBurn or MillMage project file (the XML couldn't be read)."); }
  if (!root || !/^(LightBurn(Project|Shapes)|MillMageProject)$/.test(root.tag)) throw new Error("This isn't a LightBurn (.lbrn2) or MillMage (.mage) project file.");
  const app = root.tag === "MillMageProject" ? "MillMage" : "LightBurn";
  // A project for a device whose origin is on the right (MirrorX) or at the back (MirrorY) keeps its
  // coordinates but is shown mirrored, with its text drawn upright. It's read as it's shown: every
  // point mirrored by S, and each text's placement S·T·S (its anchor mirrored, its rotation negated
  // per mirrored axis), which is also how tool.js writes it back.
  const mirror = (root.attrs?.MirrorX === "True" ? "x" : "") + (root.attrs?.MirrorY === "True" ? "y" : "");
  const S = [mirror.includes("x") ? -1 : 1, 0, 0, mirror.includes("y") ? -1 : 1, 0, 0];

  const lists = new Map(); // VertID/PrimID -> parsed lists
  const skipped = {};
  const items = [];

  // Geometry of one shape, appended to `g` ({ segs, snaps, circles, arcs, texts }); texts holds
  // bitmap frames, which are drawn but not snapped to.
  function walk(node, m, g, layerOverride) {
    const type = node.attrs.Type;
    const t = mul(m, xformOf(node));
    const first = g.segs.length;
    try { walkShape(node, t, g, layerOverride, m); } finally {
      // a rotation done in LightBurn stays in the shape's XForm, so each segment remembers the
      // direction of its shape's own axes (degrees, as mainDirection; null when skewed)
      if (type !== "Group") { const f = frameAngle(t); for (let i = first; i < g.segs.length; i++) if (!("frame" in g.segs[i])) g.segs[i].frame = f; }
    }
  }
  function walkShape(node, t, g, layerOverride, m) {
    const type = node.attrs.Type;
    const layer = layerOverride ?? layerOf(node);
    const P = (x, y) => apply(t, [x, y]);
    switch (type) {
      case "Group": {
        const kids = child(node, "Children");
        for (const c of kids ? childrenOf(kids, "Shape") : []) walk(c, t, g);
        break;
      }
      case "Rect": {
        const first = g.segs.length;
        const w = num(node.attrs.W) / 2, h = num(node.attrs.H) / 2;
        const cr = Math.min(Math.max(num(node.attrs.Cr ?? 0) || 0, 0), w, h);
        const k = 0.5523 * cr;
        const corners = [[-w, -h], [w, -h], [w, h], [-w, h]];
        if (cr <= 0) for (let i = 0; i < 4; i++) g.segs.push({ a: P(...corners[i]), b: P(...corners[(i + 1) % 4]), layer });
        else {
          // straight sides with quarter-circle corners, counter-clockwise from the bottom edge
          const L = (x0, y0, x1, y1) => g.segs.push({ a: P(x0, y0), b: P(x1, y1), layer });
          const C = (x0, y0, ax, ay, bx, by, x1, y1) => g.segs.push({ a: P(x0, y0), c0: P(ax, ay), c1: P(bx, by), b: P(x1, y1), layer });
          L(-w + cr, -h, w - cr, -h); C(w - cr, -h, w - cr + k, -h, w, -h + cr - k, w, -h + cr);
          L(w, -h + cr, w, h - cr); C(w, h - cr, w, h - cr + k, w - cr + k, h, w - cr, h);
          L(w - cr, h, -w + cr, h); C(-w + cr, h, -w + cr - k, h, -w, h - cr + k, -w, h - cr);
          L(-w, h - cr, -w, -h + cr); C(-w, -h + cr, -w, -h + cr - k, -w + cr - k, -h, -w + cr, -h);
        }
        analyse(g.segs.slice(first), g);
        g.snaps.push({ p: P(0, 0), kind: "cen" });
        break;
      }
      case "Polygon": {
        // Saved without points: N corners on the ellipse Rx x Ry, corner k at angle
        // 90 + 180/N + k*360/N degrees, so one side is centred on +y (checked against LightBurn's Convert to Path).
        const rx = num(node.attrs.Rx), ry = num(node.attrs.Ry), n = Math.round(num(node.attrs.N));
        if (!(n >= 3 && rx > 0 && ry > 0)) { skipped.Polygon = (skipped.Polygon ?? 0) + 1; break; }
        const corners = Array.from({ length: n }, (_, i) => {
          const a = Math.PI / 2 + Math.PI / n + (i * 2 * Math.PI) / n;
          return [rx * Math.cos(a), ry * Math.sin(a)];
        });
        for (let i = 0; i < n; i++) {
          const a = corners[i], b = corners[(i + 1) % n];
          g.segs.push({ a: P(...a), b: P(...b), layer });
        }
        analyse(g.segs.slice(-n), g);
        g.snaps.push({ p: P(0, 0), kind: "cen" });
        break;
      }
      case "Star":
      case "DualStar": {
        // Saved without points. Star: 2N corners every 180/N degrees from -90, points (Rx, Ry) and
        // inner corners (Ra times that). DualStar: 4N corners every 90/N degrees, radius 1, Ra, Ra2,
        // Ra. Bu (bulge) 0 gives straight edges; otherwise each edge is a Bezier: at a tip, handles at
        // right angles to its radius, Bu x half the distance to the next tip; at an inner corner, 0.33
        // of the way to the facing handle end of the neighbouring tip (checked against Convert to Path).
        const dual = node.attrs.Type === "DualStar";
        const rx = num(node.attrs.Rx), ry = num(node.attrs.Ry), n = Math.round(num(node.attrs.N));
        const ra = num(node.attrs.Ra), ra2 = dual ? num(node.attrs.Ra2) : 0, bu = Number(node.attrs.Bu ?? 0) || 0;
        if (!(n >= 3 && rx > 0 && ry > 0 && ra >= 0 && ra2 >= 0)) { skipped[node.attrs.Type] = (skipped[node.attrs.Type] ?? 0) + 1; break; }
        const m = dual ? 4 * n : 2 * n;
        const f = (i) => (i % 2 ? ra : dual && i % 4 === 2 ? ra2 : 1);
        const V = Array.from({ length: m }, (_, i) => {
          const a = -Math.PI / 2 + (i * 2 * Math.PI) / m;
          return [f(i) * rx * Math.cos(a), f(i) * ry * Math.sin(a)];
        });
        const first = g.segs.length;
        if (!bu) for (let i = 0; i < m; i++) g.segs.push({ a: P(...V[i]), b: P(...V[(i + 1) % m]), layer });
        else {
          const c0 = V.map((v) => v), c1 = V.map((v) => v);
          for (let i = 0; i < m; i += 2) {
            const v = V[i], r = Math.hypot(...v), nx = V[(i + 2) % m];
            const L = (bu * Math.hypot(nx[0] - v[0], nx[1] - v[1])) / 2, t = r > 0 ? [-v[1] / r, v[0] / r] : [1, 0];
            c0[i] = [v[0] + t[0] * L, v[1] + t[1] * L]; c1[i] = [v[0] - t[0] * L, v[1] - t[1] * L];
          }
          const toward = (v, h) => [v[0] + 0.33 * (h[0] - v[0]), v[1] + 0.33 * (h[1] - v[1])];
          for (let i = 1; i < m; i += 2) { c1[i] = toward(V[i], c0[i - 1]); c0[i] = toward(V[i], c1[(i + 1) % m]); }
          for (let i = 0; i < m; i++) { const j = (i + 1) % m; g.segs.push({ a: P(...V[i]), c0: P(...c0[i]), c1: P(...c1[j]), b: P(...V[j]), layer }); }
        }
        analyse(g.segs.slice(first), g);
        g.snaps.push({ p: P(0, 0), kind: "cen" });
        break;
      }
      case "Ellipse": {
        const rx = num(node.attrs.Rx), ry = num(node.attrs.Ry), k = 0.5523;
        const C = (x0, y0, ax, ay, bx, by, x1, y1) => g.segs.push({ a: P(x0, y0), c0: P(ax, ay), c1: P(bx, by), b: P(x1, y1), layer });
        C(rx, 0, rx, k * ry, k * rx, ry, 0, ry); C(0, ry, -k * rx, ry, -rx, k * ry, -rx, 0);
        C(-rx, 0, -rx, -k * ry, -k * rx, -ry, 0, -ry); C(0, -ry, k * rx, -ry, rx, -k * ry, rx, 0);
        g.snaps.push({ p: P(0, 0), kind: "cen" });
        for (const [x, y] of [[rx, 0], [0, ry], [-rx, 0], [0, -ry]]) g.snaps.push({ p: P(x, y), kind: "quad" });
        // a circle if the radii are equal and the transform keeps it round (no skew or uneven scale),
        // within 1 part in 10,000: LightBurn leaves a circle in a scaled group with radii such as
        // 3.9999988 and 4.0000072
        const sx = Math.hypot(t[0], t[1]), sy = Math.hypot(t[2], t[3]), dot = t[0] * t[2] + t[1] * t[3];
        if (Math.abs(rx * sx - ry * sy) < 1e-4 * Math.max(rx * sx, ry * sy) && Math.abs(dot) < 1e-4 * sx * sy + 1e-12)
          addCircle(g, { c: P(0, 0), r: (rx * sx + ry * sy) / 2 });
        break;
      }
      case "Path": {
        const vid = node.attrs.VertID, pid = node.attrs.PrimID;
        const vl = child(node, "VertList"), pl = child(node, "PrimList");
        let verts = vl ? parseVertList(vl.text) : vid !== undefined ? lists.get("v" + vid) : undefined;
        if (vl && vid !== undefined) lists.set("v" + vid, verts);
        if (!verts) { skipped["Path (missing points)"] = (skipped["Path (missing points)"] ?? 0) + 1; break; }
        let prims = pl ? pl.text : pid !== undefined ? lists.get("p" + pid) : undefined;
        if (pl && pid !== undefined) lists.set("p" + pid, prims);
        const segs = parsePrimList(prims ?? "", verts.length).filter((s) => verts[s.from] && verts[s.to]);
        const world = segs.map((s) => {
          const a = verts[s.from], b = verts[s.to];
          const seg = { a: P(a.x, a.y), b: P(b.x, b.y), layer };
          if (s.kind === "B") { const c0 = a.c0 ?? a, c1 = b.c1 ?? b; seg.c0 = P(c0.x, c0.y); seg.c1 = P(c1.x, c1.y); }
          return seg;
        });
        g.segs.push(...world);
        analyse(world, g);
        break;
      }
      case "Text": {
        // LightBurn's saved outline (BackupPath), when there is one: snapped to like a path, as if
        // converted to path; its segments carry text: true (the PDF draws them thinner). Its XForm is
        // already in page coordinates (enclosing groups applied), so only the page's is added.
        const bp = child(node, "BackupPath");
        if (bp) {
          const first = g.segs.length;
          walk({ ...bp, attrs: { ...bp.attrs, Type: "Path" } }, pageXf, g, layer);
          for (const s of g.segs.slice(first)) s.text = true;
        } else skipped["Text without outline"] = (skipped["Text without outline"] ?? 0) + 1;
        break;
      }
      case "Bitmap": {
        const w = num(node.attrs.W) / 2, h = num(node.attrs.H) / 2;
        const c = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => P(x, y));
        for (let i = 0; i < 4; i++) g.texts.push({ a: c[i], b: c[(i + 1) % 4], layer });
        break;
      }
      default: {
        // Other shapes (Star, QR code, ...): use their saved outline if they have one.
        const bp = child(node, "BackupPath");
        if (bp) walk({ ...bp, attrs: { ...bp.attrs, Type: "Path" } }, m, g, layer);
        else skipped[type] = (skipped[type] ?? 0) + 1;
      }
    }
  }

  const top = childrenOf(root, "Shape");
  const isPage = (n) => n.attrs.Type === "Group" && n.attrs.SubType === "Page";
  const groups = top.filter(isPage);
  const pageShapes = [top.filter((n) => !isPage(n)), ...groups.map((g) => { const k = child(g, "Children"); return k ? childrenOf(k, "Shape") : []; })];
  const pages = pageShapes.map((list, i) => ({
    index: i, name: (i ? groups[i - 1].attrs.Name : root.attrs.Page0Name) || `Page ${i + 1}`, shapes: list.length,
  }));
  const current = Number(root.attrs.CurrentPage);
  const pick = Number.isInteger(page) ? page : Number.isInteger(current) ? current : 0;
  const pageIndex = pick >= 0 && pick < pages.length ? pick : 0;
  // a page group's own XForm is the identity, but apply it anyway
  const pageXf = mul(S, pageIndex ? xformOf(groups[pageIndex - 1]) : IDENTITY);

  // An SHX font (FontFlags="2") is named and sized as the tool names it: "ISO.shx", the size before
  // tool.js scaled it.
  const fontOf = (a) => a.FontFlags === "2"
    ? { size: num(a.H) / SHX_SCALE, font: String(a.Font ?? "") + ".shx" }
    : { size: num(a.H), font: String(a.Font ?? "").split(",")[0] };
  // Top-level groups with a Power Scale, member by member, for recognise.js: paths as segments,
  // text as its string, size, font, alignment and placement (all in project coordinates).
  const tagged = [];
  // A path's strokes in its own coordinates (runs of segments end to end), for reading letters.
  function localStrokes(node) {
    const vid = node.attrs.VertID, pid = node.attrs.PrimID, vl = child(node, "VertList"), pl = child(node, "PrimList");
    const verts = vl ? parseVertList(vl.text) : vid !== undefined ? lists.get("v" + vid) : undefined;
    if (vl && vid !== undefined) lists.set("v" + vid, verts);
    const prims = pl ? pl.text : pid !== undefined ? lists.get("p" + pid) : undefined;
    if (pl && pid !== undefined) lists.set("p" + pid, prims);
    if (!verts) return null;
    const out = [];
    let cur = null, end = -1;
    for (const g of parsePrimList(prims ?? "", verts.length)) {
      if (g.kind !== "L" || !verts[g.from] || !verts[g.to]) return null;
      if (!cur || g.from !== end) { cur = [[verts[g.from].x, verts[g.from].y]]; out.push(cur); }
      cur.push([verts[g.to].x, verts[g.to].y]); end = g.to;
    }
    return out;
  }
  // A group of Dimit Sans letters (tool.js writes each text so), read back as that text.
  function sansMember(c, t) {
    const kids = child(c, "Children"), paths = kids ? childrenOf(kids, "Shape") : [];
    if (!paths.length || paths.some((p) => p.attrs.Type !== "Path")) return null;
    // (in a mirrored project each letter's XForm carries the mirror: S undoes it)
    const letters = paths.map((p) => ({ strokes: localStrokes(p), m: mul(S, xformOf(p)) }));
    if (letters.some((l) => !l.strokes)) return null;
    const r = sansRead(letters), layers = new Set(paths.map(layerOf));
    if (!r || layers.size !== 1) return null;
    return { type: "Text", layer: [...layers][0], str: r.str, size: r.size, font: r.font, ah: { left: 0, center: 1, right: 2 }[r.align], av: 2, m: mul(mul(t, xformOf(c)), S) };
  }
  function members(node, m) {
    const t = mul(m, xformOf(node)), kids = child(node, "Children");
    return (kids ? childrenOf(kids, "Shape") : []).flatMap((c) => {
      const layer = layerOf(c);
      if (c.attrs.Type === "Text") {
        return [{ type: "Text", layer, str: c.attrs.Str ?? "", ...fontOf(c.attrs),
          ah: Number(c.attrs.Ah ?? 0), av: Number(c.attrs.Av ?? 0), m: mul(mul(t, xformOf(c)), S) }];
      }
      if (c.attrs.Type === "Group") { const txt = sansMember(c, t); if (txt) return [txt]; }
      if (c.attrs.Type !== "Path") return [{ type: c.attrs.Type }]; // not something this tool writes
      const g = { segs: [], snaps: [], circles: [], arcs: [], texts: [] };
      walk(c, t, g);
      return [{ type: "Path", layer, segs: g.segs }];
    });
  }

  pageShapes[pageIndex].forEach((node, index) => {
    const g = { segs: [], snaps: [], circles: [], arcs: [], texts: [] };
    walk(node, pageXf, g);
    if (node.attrs.Type === "Group" && node.attrs.PowerScale !== undefined) {
      try { tagged.push({ index, powerScale: num(node.attrs.PowerScale), members: members(node, pageXf) }); } catch { /* read as drawing only */ }
    }
    g.snaps = dedupe(g.snaps);
    const pts = [...g.segs, ...g.texts].flatMap((s) => flatten(s, 8));
    const box = boxOf(pts);
    if (!box) return;
    // the item's bounding box corners and centre are useful snap points for overall sizes
    items.push({ index, type: node.attrs.Type, layer: layerOf(node), ...g, box });
  });

  const box = boxOf(items.flatMap((i) => [[i.box[0], i.box[1]], [i.box[2], i.box[3]]]));
  return { app, items, box, skipped, mirror, device: root.attrs?.DeviceName ?? "", pages, page: pageIndex, info: projectInfo(root), tagged };
}

// A shape's layer number: CutIndex in LightBurn, LayerIndex in MillMage.
const layerOf = (node) => Number(node.attrs.CutIndex ?? node.attrs.LayerIndex ?? 0);

/** "Material/Thickness/Description" (a material name may contain "/") -> { material, thickness, desc }. */
export function parseLinkPath(s) {
  const m = /^(.*)\/(-?\d+(?:\.\d+)?)\/(.*)$/s.exec(s ?? "");
  if (!m || !m[1]) return null;
  const t = Number(m[2]);
  return { material: m[1], thickness: t > 0 ? t : null, desc: m[3] };
}

function projectInfo(root) {
  const val = (n, tag) => child(n, tag)?.attrs.Value;
  // LightBurn: <CutSetting> per layer; MillMage: <Layer> (no Material Library link)
  const layers = [...childrenOf(root, "CutSetting"), ...childrenOf(root, "Layer")].map((c) => ({
    index: Number(val(c, "index")), name: val(c, "name") ?? "", type: c.attrs.type ?? "",
    priority: Number(val(c, "priority") ?? val(c, "index")), link: parseLinkPath(val(c, "LinkPath")),
  })).filter((l) => Number.isInteger(l.index));
  const mh = Number(root.attrs?.MaterialHeight);
  return { notes: child(root, "Notes")?.attrs.Notes ?? "", materialHeight: mh > 0 ? mh : null, layers };
}

/**
 * The layer whose material a title block shows by default: the last cut layer (in output order)
 * that is linked to the Material Library, else the last linked layer of any kind; null if none.
 */
export function defaultMaterialLayer(info) {
  const order = [...info.layers].sort((a, b) => a.priority - b.priority || a.index - b.index);
  const linked = order.filter((l) => l.link);
  return linked.filter((l) => l.type === "Cut").at(-1) ?? linked.at(-1) ?? null;
}

// ---------- queries used by the page ----------

const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

/** Distance from p to a line segment a-b. */
export function distToSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return Math.sqrt(dist2(p, [a[0] + t * dx, a[1] + t * dy]));
}

/** Distance from p to the drawn outline of an item. */
export function distToItem(p, item) {
  let best = Infinity;
  for (const s of item.segs) {
    const pts = flatten(s, 12);
    for (let i = 0; i + 1 < pts.length; i++) best = Math.min(best, distToSegment(p, pts[i], pts[i + 1]));
  }
  return best;
}

export const SNAP_KINDS = ["end", "near", "mid", "cen", "int", "perp", "tan", "quad", "knot"];

const bezD = (s, t) => { // derivative of a cubic Bezier
  const u = 1 - t, a = 3 * u * u, b = 6 * u * t, c = 3 * t * t;
  return [a * (s.c0[0] - s.a[0]) + b * (s.c1[0] - s.c0[0]) + c * (s.b[0] - s.c1[0]),
    a * (s.c0[1] - s.a[1]) + b * (s.c1[1] - s.c0[1]) + c * (s.b[1] - s.c1[1])];
};
const fine = new WeakMap(); // segment -> finely flattened points, for near/int
const fineOf = (s) => fine.get(s) ?? fine.set(s, flatten(s, 64)).get(s);
const segBox = (s) => boxOf(s.c0 ? [s.a, s.b, s.c0, s.c1] : [s.a, s.b]); // the hull contains the curve
// Roots in [0, 1] of f along a Bezier: sign changes between samples, then bisection.
function roots(f) {
  const out = [], N = 48;
  let t0 = 0, f0 = f(0);
  for (let i = 1; i <= N; i++) {
    const t1 = i / N, f1 = f(t1);
    if (f0 === 0) out.push(t0);
    else if (f0 * f1 < 0) {
      let lo = t0, hi = t1, flo = f0;
      for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2, fm = f(mid); if (flo * fm <= 0) hi = mid; else { lo = mid; flo = fm; } }
      out.push((lo + hi) / 2);
    }
    t0 = t1; f0 = f1;
  }
  if (f0 === 0) out.push(1);
  return out;
}
function segIntersect(p, q, r, s) { // segments p-q and r-s
  const d = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]);
  if (Math.abs(d) < 1e-12) return null;
  const t = ((r[0] - p[0]) * (s[1] - r[1]) - (r[1] - p[1]) * (s[0] - r[0])) / d;
  const u = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])] : null;
}

/**
 * Tracking lines from an end point, like Rhino's: the straight continuations of the curves that end
 * at p, as [{ p, d }] (d a unit direction; a corner gives one per side). A curve continues along its
 * tangent there.
 */
export function trackLines(drawing, p) {
  const out = [];
  const add = (from, to) => {
    const dx = to[0] - from[0], dy = to[1] - from[1], l = Math.hypot(dx, dy);
    if (l < 1e-9) return false;
    const d = [dx / l, dy / l];
    if (!out.some((t) => Math.abs(t.d[0] * d[1] - t.d[1] * d[0]) < 1e-6)) out.push({ p, d });
    return true;
  };
  for (const it of drawing.items) {
    if (p[0] < it.box[0] - 1e-6 || p[0] > it.box[2] + 1e-6 || p[1] < it.box[1] - 1e-6 || p[1] > it.box[3] + 1e-6) continue;
    for (const s of it.segs) {
      if (dist2(s.a, p) < 1e-10) { if (!s.c0 || !add(s.a, s.c0)) add(s.a, s.c0 ? (dist2(s.c1, s.a) > 1e-18 ? s.c1 : s.b) : s.b); }
      if (dist2(s.b, p) < 1e-10) { if (!s.c0 || !add(s.c1, s.b)) add(s.c0 && dist2(s.c0, s.b) > 1e-18 ? s.c0 : s.a, s.b); }
    }
  }
  return out;
}

/**
 * The object snap for the pointer at p, like Rhino's: { p, kind } or null.
 *   on    the kinds that are switched on (a Set or array of SNAP_KINDS)
 *   from  the point picked before, for perp and tan (or null)
 *   tol   how far from p a snap may be (mm)
 *   tracks  tracking lines (from trackLines): with int on, where two of them cross, or one crosses
 *           a curve, is an "int" too; the snap then carries the lines it used as `lines`
 *   trackCross  offer those crossings even with int off (a chain's line: its points are found there)
 * The nearest point snap within tol wins (end, mid, cen, int, perp, tan, quad, knot). If there is
 * none, hovering on a circle or arc's outline snaps to its centre (cen); failing that, near.
 */
export function findSnap(drawing, p, tol, { on = SNAP_KINDS, from = null, tracks = [], extreme = null, trackCross = false } = {}) {
  on = new Set(on);
  let best = null, bestD = tol * (1 + 1e-9);
  // the first offer wins a tie (a corner that is also an arc's quadrant is reported as "end")
  const offer = (q, kind, d = Math.sqrt(dist2(p, q))) => { if (d < bestD) { bestD = d; best = { p: q, kind }; } };
  const items = drawing.items.filter((it) => !(p[0] < it.box[0] - tol || p[0] > it.box[2] + tol || p[1] < it.box[1] - tol || p[1] > it.box[3] + tol));
  // segments near p, for the snaps that depend on the curve under the pointer
  const segs = items.flatMap((it) => it.segs).filter((s) => { const b = segBox(s); return !(p[0] < b[0] - tol || p[0] > b[2] + tol || p[1] < b[1] - tol || p[1] > b[3] + tol); });

  for (const it of items) for (const s of it.snaps) if (on.has(s.kind)) offer(s.p, s.kind);
  if (on.has("int")) {
    // only the short pieces of each curve that pass within tol of p can cross there
    const nearP = (a, b) => !(Math.max(a[0], b[0]) < p[0] - tol || Math.min(a[0], b[0]) > p[0] + tol || Math.max(a[1], b[1]) < p[1] - tol || Math.min(a[1], b[1]) > p[1] + tol);
    const spans = segs.map((s) => { const f = fineOf(s), out = []; for (let i = 0; i + 1 < f.length; i++) if (nearP(f[i], f[i + 1])) out.push([f[i], f[i + 1]]); return out; });
    const atEnd = (s, x) => dist2(s.a, x) < 1e-8 || dist2(s.b, x) < 1e-8;
    for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++)
      for (const [a0, a1] of spans[i]) for (const [b0, b1] of spans[j]) {
        const x = segIntersect(a0, a1, b0, b1);
        // a join, where both segments end, is an "end", not an intersection
        if (x && !(atEnd(segs[i], x) && atEnd(segs[j], x))) offer(x, "int");
      }
  }
  if ((on.has("int") || trackCross) && tracks.length) {
    const cross = (a, b) => { // where two lines cross
      const det = a.d[0] * b.d[1] - a.d[1] * b.d[0];
      if (Math.abs(det) < 1e-9) return null;
      const t = ((b.p[0] - a.p[0]) * b.d[1] - (b.p[1] - a.p[1]) * b.d[0]) / det;
      return [a.p[0] + t * a.d[0], a.p[1] + t * a.d[1]];
    };
    const at = (q, lines) => { const d = Math.sqrt(dist2(p, q)); if (d < bestD) { bestD = d; best = { p: q, kind: "int", lines }; } };
    // a point where a tracking line starts is that end, not a new intersection
    const fresh = (q) => !tracks.some((t) => dist2(t.p, q) < 1e-10);
    for (let i = 0; i < tracks.length; i++) for (let j = i + 1; j < tracks.length; j++) {
      const x = cross(tracks[i], tracks[j]);
      if (x && fresh(x)) at(x, [tracks[i], tracks[j]]);
    }
    for (const t of tracks) {
      // the piece of the line near p, against the curves near p
      const s0 = (p[0] - t.p[0]) * t.d[0] + (p[1] - t.p[1]) * t.d[1];
      const a = [t.p[0] + (s0 - 2 * tol) * t.d[0], t.p[1] + (s0 - 2 * tol) * t.d[1]], b = [t.p[0] + (s0 + 2 * tol) * t.d[0], t.p[1] + (s0 + 2 * tol) * t.d[1]];
      for (const s of segs) { const f = fineOf(s); for (let i = 0; i + 1 < f.length; i++) { const x = segIntersect(a, b, f[i], f[i + 1]); if (x && fresh(x)) at(x, [t]); } }
    }
  }
  // extreme (0: x, 1: y), with Quad on: a curve's leftmost and rightmost points (or lowest and
  // highest) where it turns back inside a segment, as Horizontal (Vertical) measures to them
  if (extreme !== null && on.has("quad")) for (const s of segs) {
    if (!s.c0) continue;
    for (const t of roots((t) => bezD(s, t)[extreme])) if (t > 1e-4 && t < 1 - 1e-4) offer(bez(s, t), "ext");
  }
  if (from && (on.has("perp") || on.has("tan"))) for (const s of segs) {
    if (!s.c0) {
      if (!on.has("perp")) continue;
      const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], l = dx * dx + dy * dy;
      const t = l ? ((from[0] - s.a[0]) * dx + (from[1] - s.a[1]) * dy) / l : -1;
      if (t >= 0 && t <= 1) offer([s.a[0] + t * dx, s.a[1] + t * dy], "perp");
      continue;
    }
    const rel = (t) => { const q = bez(s, t); return [q[0] - from[0], q[1] - from[1]]; };
    if (on.has("perp")) for (const t of roots((t) => { const v = rel(t), d = bezD(s, t); return v[0] * d[0] + v[1] * d[1]; })) offer(bez(s, t), "perp");
    if (on.has("tan")) for (const t of roots((t) => { const v = rel(t), d = bezD(s, t); return v[0] * d[1] - v[1] * d[0]; })) {
      const q = bez(s, t);
      if (dist2(q, from) > 1e-8) offer(q, "tan");
    }
  }
 // Hovering on a circle or arc's outline gives its centre, unless a point above was in reach.
  if (!best && on.has("cen")) {
    bestD = tol;
    for (const it of items) for (const c of [...it.circles, ...it.arcs]) {
      const edge = Math.abs(Math.sqrt(dist2(p, c.c)) - c.r);
      if (edge <= bestD && (!("a0" in c) || onArc(c, angleOf(c.c, p)))) { bestD = edge; best = { p: c.c, kind: "cen" }; }
    }
  }
  if (!best && on.has("near")) {
    let nd = tol;
    for (const s of segs) {
      const pts = fineOf(s);
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
        const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
        const q = [a[0] + t * dx, a[1] + t * dy], d = Math.sqrt(dist2(p, q));
        if (d <= nd) { nd = d; best = { p: q, kind: "near" }; }
      }
    }
  }
  return best;
}

/**
 * The circle whose outline is nearest p (within tol), or that contains p; null if none. An arc
 * counts when p is on its outline: it gives { c, r } of its circle. The arcs of one shape that share
 * that circle count as one, and its size comes from the longest of them (a Bezier that is only part
 * of a quarter, such as at the tip of a C, gives a slightly different centre).
 */
export function nearestCircle(drawing, p, tol) {
  let best = null, bestD = Infinity;
  for (const it of drawing.items) {
    for (const c of it.circles) {
      const edge = Math.abs(Math.sqrt(dist2(p, c.c)) - c.r);
      const inside = Math.sqrt(dist2(p, c.c)) < c.r;
      const d = edge <= tol ? edge : inside ? tol + c.r : Infinity; // outline first, then smallest containing circle
      if (d < bestD) { bestD = d; best = c; }
    }
    for (const a of it.arcs) {
      const edge = Math.abs(Math.sqrt(dist2(p, a.c)) - a.r);
      if (edge > tol || edge >= bestD || !onArc(a, angleOf(a.c, p))) continue;
      const same = (b) => { const e = Math.max(0.005 * a.r, 0.01); return Math.abs(b.r - a.r) < e && Math.sqrt(dist2(b.c, a.c)) < e; };
      const longest = it.arcs.filter(same).reduce((x, y) => (Math.abs(y.sweep) > Math.abs(x.sweep) ? y : x), a);
      bestD = edge; best = { c: longest.c, r: longest.r };
    }
  }
  return best;
}

/**
 * The arc whose outline is nearest p (within tol), joined with the arcs of the same circle that run
 * on from it (a long arc is saved as several Bezier pieces): { c, r, sweep, a, b }, from end a to
 * end b, sweep in radians (signed). The centre is the longest piece's. null if none.
 */
export function nearestArc(drawing, p, tol) {
  let hit = null, item = null, bestD = tol;
  for (const it of drawing.items) for (const a of it.arcs) {
    const edge = Math.abs(Math.sqrt(dist2(p, a.c)) - a.r);
    if (edge <= bestD && onArc(a, angleOf(a.c, p))) { bestD = edge; hit = a; item = it; }
  }
  if (!hit) return null;
  const e = Math.max(0.005 * hit.r, 0.01);
  const same = (b) => Math.abs(b.r - hit.r) < e && Math.sqrt(dist2(b.c, hit.c)) < e && Math.sign(b.sweep) === Math.sign(hit.sweep);
  const close = (u, v) => dist2(u, v) < 1e-6;
  const run = [hit];
  let a = hit.a, b = hit.b, sweep = hit.sweep;
  for (let grown = true; grown && Math.abs(sweep) < TAU - 1e-6;) {
    grown = false;
    for (const q of item.arcs) {
      if (run.includes(q) || !same(q)) continue;
      if (close(q.a, b)) { b = q.b; sweep += q.sweep; run.push(q); grown = true; }
      else if (close(q.b, a)) { a = q.a; sweep += q.sweep; run.push(q); grown = true; }
    }
  }
  const longest = run.reduce((x, y) => (Math.abs(y.sweep) > Math.abs(x.sweep) ? y : x));
  return { c: longest.c, r: longest.r, sweep, a, b };
}

/** The straight segment nearest p (within tol), as [a, b]; null if none. */
export function nearestLine(drawing, p, tol) {
  let best = null, bestD = tol;
  for (const it of drawing.items) {
    if (p[0] < it.box[0] - tol || p[0] > it.box[2] + tol || p[1] < it.box[1] - tol || p[1] > it.box[3] + tol) continue;
    for (const s of it.segs) {
      if (s.c0 || dist2(s.a, s.b) < 1e-12) continue;
      const d = distToSegment(p, s.a, s.b);
      if (d <= bestD) { bestD = d; best = [s.a, s.b]; }
    }
  }
  return best;
}

/**
 * An item's outlines: its segments split into connected runs (segments that share end points),
 * each as { segs, box, closed }. One letter's edge, one hole, a plate's edge. Kept per item.
 */
const outlineCache = new WeakMap();
export function outlines(item) {
  if (outlineCache.has(item)) return outlineCache.get(item);
  const segs = item.segs, parent = segs.map((_, i) => i), ends = new Map();
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const key = (p) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)}`;
  segs.forEach((sg, i) => {
    for (const p of [sg.a, sg.b]) {
      const k = key(p);
      if (ends.has(k)) parent[find(i)] = find(ends.get(k)); else ends.set(k, i);
    }
  });
  const groups = new Map();
  segs.forEach((sg, i) => { const r = find(i); (groups.get(r) ?? groups.set(r, []).get(r)).push(sg); });
  const out = [...groups.values()].map((g) => {
    const box = boxOf(g.flatMap((sg) => flatten(sg, 8)));
    // closed when every end point is shared by an even number of segment ends
    const count = new Map();
    for (const sg of g) for (const p of [sg.a, sg.b]) count.set(key(p), (count.get(key(p)) ?? 0) + 1);
    return { segs: g, box, closed: [...count.values()].every((n) => n % 2 === 0) };
  }).filter((o) => o.box);
  outlineCache.set(item, out);
  return out;
}

// Is p inside the closed outline o (even-odd)?
function insideOutline(p, o) {
  if (p[0] < o.box[0] || p[0] > o.box[2] || p[1] < o.box[1] || p[1] > o.box[3]) return false;
  let inside = false;
  for (const sg of o.segs) {
    const pts = flatten(sg, 12);
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) inside = !inside;
    }
  }
  return inside;
}

/**
 * The outline nearest p (within tol), else the smallest closed outline around p, as { box, segs };
 * failing both, the item nearestItem gives. For sizing one letter, hole or edge of a group.
 */
export function nearestOutline(drawing, p, tol) {
  let best = null, bestD = tol;
  const area = (b) => (b[2] - b[0]) * (b[3] - b[1]);
  for (const it of drawing.items) {
    if (p[0] < it.box[0] - tol || p[0] > it.box[2] + tol || p[1] < it.box[1] - tol || p[1] > it.box[3] + tol) continue;
    for (const o of outlines(it)) {
      if (p[0] < o.box[0] - tol || p[0] > o.box[2] + tol || p[1] < o.box[1] - tol || p[1] > o.box[3] + tol) continue;
      const d = distToItem(p, o);
      if (d <= bestD) { bestD = d; best = o; }
    }
  }
  if (best) return best;
  const around = drawing.items.flatMap((it) => outlines(it)).filter((o) => o.closed && insideOutline(p, o));
  return around.sort((a, b) => area(a.box) - area(b.box))[0] ?? nearestItem(drawing, p, tol);
}

// ---------- a straight side and where it would end without its fillets ----------

const SIDE_JOIN = 1e-4; // end points this close are joined (as outlines() joins them)
const TANGENT = 0.02;   // sin of the angle within which a curve carries straight on from a side (~1.1°)
const unit = (v) => { const l = Math.hypot(v[0], v[1]); return l > 0 ? [v[0] / l, v[1] / l] : null; };

/**
 * One end of a side: walking on from end E (the side runs from F to E), past a run of curves that
 * starts tangent to the side (a fillet, a rounded corner, a slot's end), to the next straight side.
 * - kind "sharp": the virtual sharp, where the side and that next side, extended, meet;
 * - kind "extreme": no straight side to meet (parallel, as on a slot, or none): the farthest point
 *   of the run along the side, put on the side's line;
 * - kind "end": E itself (a plain corner, a curve that isn't tangent, a branch).
 * `via`: the points the virtual lines start from (E, and the next side's near end), to show them.
 */
function sideEnd(segs, side, E, F) {
  const u = unit([E[0] - F[0], E[1] - F[1]]), plain = { p: E, kind: "end", via: [] };
  if (!u) return plain;
  const at = (q, p) => Math.abs(q[0] - p[0]) < SIDE_JOIN && Math.abs(q[1] - p[1]) < SIDE_JOIN;
  // a segment turned to start at p
  const from = (q, p) => (at(q.a, p) ? q : { a: q.b, b: q.a, ...(q.c0 ? { c0: q.c1, c1: q.c0 } : {}) });
  const run = [];
  let cur = side, p = E, next = null;
  for (let i = 0; i < 256; i++) {
    const ns = segs.filter((q) => q !== cur && (at(q.a, p) || at(q.b, p)));
    if (ns.length !== 1) break; // the outline ends, or branches: nothing certain to follow
    if (ns[0] === side) break;  // round the whole outline back to the side
    const q = from(ns[0], p);
    if (!q.c0) { if (run.length) next = q; break; }
    if (!run.length) { // the curve must carry straight on from the side
      const t = unit([q.c0[0] - q.a[0], q.c0[1] - q.a[1]]) ?? unit([q.c1[0] - q.a[0], q.c1[1] - q.a[1]]);
      if (!t || t[0] * u[0] + t[1] * u[1] < 0 || Math.abs(t[0] * u[1] - t[1] * u[0]) > TANGENT) return plain;
    }
    run.push(q); cur = ns[0]; p = q.b;
  }
  if (!run.length) return plain;
  const pts = run.flatMap((q) => flatten(q, 16));
  const reach = Math.max(...pts.map((q) => Math.hypot(q[0] - E[0], q[1] - E[1])));
  if (next) {
    // E + t u = next.a + v w, w pointing from the next side back past its near end
    const w = unit([next.a[0] - next.b[0], next.a[1] - next.b[1]]);
    const den = w && u[0] * w[1] - u[1] * w[0];
    if (w && Math.abs(den) > 1e-6) {
      const dx = next.a[0] - E[0], dy = next.a[1] - E[1];
      const t = (dx * w[1] - dy * w[0]) / den, v = (dx * u[1] - dy * u[0]) / den;
      if (t > -1e-9 && v > -1e-9 && t <= 20 * reach) return { p: [E[0] + t * u[0], E[1] + t * u[1]], kind: "sharp", via: [E, next.a] };
    }
  }
  const t = Math.max(...pts.map((q) => (q[0] - E[0]) * u[0] + (q[1] - E[1]) * u[1]));
  return t > 1e-9 ? { p: [E[0] + t * u[0], E[1] + t * u[1]], kind: "extreme", via: [E] } : plain;
}

/**
 * The straight side nearest p (within tol; not a text's outline), as
 * { line: [a, b], ends: [pa, pb], kinds, via }: `ends` are where the side ends counting its
 * fillets (virtual sharps; see sideEnd), `line` its own ends (tangent point to tangent point).
 */
export function sideAt(drawing, p, tol) {
  let best = null, bestD = tol;
  for (const it of drawing.items) {
    if (p[0] < it.box[0] - tol || p[0] > it.box[2] + tol || p[1] < it.box[1] - tol || p[1] > it.box[3] + tol) continue;
    for (const s of it.segs) {
      if (s.c0 || s.text || dist2(s.a, s.b) < 1e-12) continue;
      const d = distToSegment(p, s.a, s.b);
      if (d <= bestD) { bestD = d; best = { it, s }; }
    }
  }
  if (!best) return null;
  const { it, s } = best;
  const segs = outlines(it).find((o) => o.segs.includes(s))?.segs ?? it.segs;
  const ea = sideEnd(segs, s, s.a, s.b), eb = sideEnd(segs, s, s.b, s.a);
  return { line: [s.a, s.b], ends: [ea.p, eb.p], kinds: [ea.kind, eb.kind], via: [ea.via, eb.via] };
}

// ---------- turned outlines: the direction most of their straight edges run in ----------

const fold90 = (a) => { a = ((a % 90) + 90) % 90; return a > 45 ? a - 90 : a; }; // degrees, into (-45, 45]
const DIR_TOL = 0.2; // degrees: edges this close count as one direction
/** The direction of a transform's x axis (as mainDirection), or null when its axes aren't square. */
function frameAngle(t) {
  const lx = Math.hypot(t[0], t[1]), ly = Math.hypot(t[2], t[3]);
  if (!(lx > 1e-12 && ly > 1e-12) || Math.abs(t[0] * t[2] + t[1] * t[3]) > 1e-4 * lx * ly) return null;
  const a = fold90((Math.atan2(t[1], t[0]) * 180) / Math.PI);
  return Math.abs(a) < 1e-3 ? 0 : a;
}

/**
 * The direction (as mainDirection) its shapes were turned to in LightBurn, when every segment of
 * segs comes from a shape turned the same way (within DIR_TOL), else null.
 */
export function frameDirection(segs) {
  let a = null;
  for (const sg of segs) {
    if (sg.frame == null) return null;
    if (a === null) a = sg.frame;
    else if (Math.abs(fold90(sg.frame - a)) > DIR_TOL) return null;
  }
  return a;
}

/**
 * The direction (degrees, -45 to 45, mod 90) that more than half the length of an outline's
 * straight edges runs in, or along at right angles to; 0 when that is square to the page. When
 * no direction has the majority (curves, mixed angles), `none` (0 unless given).
 */
export function mainDirection(segs, none = 0) {
  const lines = segs.filter((sg) => !sg.c0 && !sg.text).map((sg) => {
    const dx = sg.b[0] - sg.a[0], dy = sg.b[1] - sg.a[1];
    return { a: fold90((Math.atan2(dy, dx) * 180) / Math.PI), w: Math.hypot(dx, dy) };
  }).filter((l) => l.w > 1e-6);
  const total = lines.reduce((t, l) => t + l.w, 0);
  if (!total) return none;
  const near = (x, y) => Math.abs(fold90(x - y)) <= DIR_TOL;
  let best = 0, bestW = 0;
  for (const l of lines) {
    const w = lines.reduce((t, m) => t + (near(l.a, m.a) ? m.w : 0), 0);
    if (w > bestW + 1e-9) { bestW = w; best = l.a; }
  }
  if (bestW <= (total / 2) * (1 + 1e-9)) return none; // a tie isn't a majority, whatever the float noise
  // the length-weighted mean of the edges in that direction
  let sum = 0;
  for (const m of lines) if (near(best, m.a)) sum += m.w * (best + fold90(m.a - best));
  const a = fold90(sum / bestW);
  return Math.abs(a) < 1e-3 ? 0 : a;
}

/** The direction (as mainDirection) of the straight edge of segs within tol of p, or null. */
export function edgeDirection(segs, p, tol) {
  let best = null, bestD = tol;
  for (const sg of segs) {
    if (sg.c0 || sg.text) continue;
    const d = distToSegment(p, sg.a, sg.b);
    if (d <= bestD && Math.hypot(sg.b[0] - sg.a[0], sg.b[1] - sg.a[1]) > 1e-6) {
      bestD = d;
      const a = fold90((Math.atan2(sg.b[1] - sg.a[1], sg.b[0] - sg.a[0]) * 180) / Math.PI);
      best = Math.abs(a) < 1e-3 ? 0 : a;
    }
  }
  return best;
}

/** The box of segs in a frame turned by deg (u along deg, v at right angles): [u0, v0, u1, v1]. */
export function boxAlong(segs, deg) {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const pts = segs.flatMap((sg) => flatten(sg, sg.c0 ? 32 : 1)).map(([x, y]) => [x * c + y * s, -x * s + y * c]);
  return boxOf(pts);
}

/** The top-level item whose outline is nearest p (within tol), else the smallest whose box contains p. */
export function nearestItem(drawing, p, tol) {
  let best = null, bestD = tol;
  for (const it of drawing.items) {
    if (p[0] < it.box[0] - tol || p[0] > it.box[2] + tol || p[1] < it.box[1] - tol || p[1] > it.box[3] + tol) continue;
    const d = distToItem(p, it);
    if (d <= bestD) { bestD = d; best = it; }
  }
  if (best) return best;
  const area = (b) => (b[2] - b[0]) * (b[3] - b[1]);
  const inside = drawing.items.filter((it) => p[0] >= it.box[0] && p[0] <= it.box[2] && p[1] >= it.box[1] && p[1] <= it.box[3]);
  return inside.sort((a, b) => area(a.box) - area(b.box))[0] ?? null;
}
