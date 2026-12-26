// The tool itself: options in, .lbrn2 text out. No DOM, so it runs in Node too.
//
// A list of dimensions (options.dims, JSON) becomes lines, arcs, arrowheads and editable text, all
// in project coordinates, so that an import with Shift held puts them exactly on the user's drawing.
// Each dimension is its own group, to move or delete as one in LightBurn.
//
// Dimension kinds (points are [x, y] in mm, y up):
//   { type: "h" | "v" | "a", p1, p2, at }  horizontal, vertical or aligned distance from p1 to p2;
//                                          the dimension line passes through `at`
//   { type: "d" | "r", c, r, at }          diameter or radius of the circle (c, r); the leader
//                                          points towards `at` (outside the circle: text there);
//                                          one: true swaps the arrows: one pointing in from outside
//                                          where two would fit, two where they wouldn't
//                                          across (diameter only): the dimension line goes across
//                                          the circle at this angle (degrees, 0-180) and the text
//                                          sits on a leader from the centre out to `at`
//   { type: "g", l1: [a, b], l2: [a, b], at }
//                                          angle between the lines through l1 and l2; the arc
//                                          passes through `at`, in the one of the four angles
//                                          that contains it. Three points (vertex c, p1, p2):
//                                          l1 = [c, p1], l2 = [c, p2]. reflex: true measures
//                                          the angle the long way round (over 180°), from the
//                                          ray towards l1 to the ray towards l2 (each line on one
//                                          side of the vertex); `at` then only sets the radius.
//   { type: "l", p, at, txt, box }         note: an arrow at p, a leader to `at`, the text beside it.
//                                          No p: the text alone, starting at `at`. box: true puts
//                                          a box round the text (the leader then meets its side)
// Optional on every kind:
//   txt  the text instead of the measurement; "<>" in it stands for the measurement. Line breaks
//        make several lines.
//   to   [dx, dy]: the text moved by this much from its usual place (h, v, a, g)
//   inside  true: the arrows stay inside, however short the dimension (h, v, a; a chain's pieces)
//   out  where the text goes when it doesn't fit between the extension lines (h, v, a): 0 between them
//        anyway, 1 outside past p1's end, 2 past p2's end. Absent: options.fit ("auto" puts text too
//        wide for its dimension outside, past the end on the right, or the top; "inside" keeps it).
//   skip 1 or 2: leave out the extension line at p1 or p2 (h, v, a), and a tick or dot there: the
//        neighbouring piece of a chain draws the one they share. Set by shareJoints, not kept.
//   covered 1, 2 or 3 (both): leave out only the extension line at p1, p2 or both (h, v, a): a
//        parallel dimension from the same point, further out on the same side, draws one line over
//        it (baseline dimensions). Not with fixed-length extension lines. Set by shareJoints, not kept.
//   turn the text's turn (h, v, a, g): "aligned" along the dimension line, "h" level, "perp" across
//        the line (along the radius, for an angle). Absent: options.textTurn (aligned or h).
//   pos  "above" the line (level or across text is pushed clear of it, on the side away from the
//        part) or "inline", centred on the line in a break in it. Absent: options.textPos.
//   edge the part's edge (y for h, x for v), from Overall size: the dimension line then follows the
//        offset option, at edge - offset (below or left of the edge) or edge + offset (above or right,
//        whichever side the line is on). Dragging the line takes it off.
//
// options.tb (JSON, see titleblock.js): the title block. With on and send, the frame and title
// block are added as one more group, on the same layer, placed around the part (tb.box) and the
// dimensions at the largest standard scale that fits the page.

import { group, layer, multiply, pathFrom, polyline, project, text } from "./lib/build.js";
import { toLbrn2 } from "./lib/write.js";
import { validate } from "./lib/validate.js";
import { TB_DEFAULTS, checkTitleBlock, sheetShapes } from "./titleblock.js";
import { SHX_SCALE } from "./shx.js";
import { isSans, sansGroup, sansText, sansFace, sansFilledReady } from "./sans.js";

export const FILE_NAME = "dimensions.lbrn2";

// An example: a few dimensions of the sample part in sample-part.js (the page starts with both).
export const SAMPLE_DIMS = [
  { type: "h", p1: [60, 125], p2: [140, 125], at: [100, 130], edge: 125 },
  { type: "v", p1: [60, 75], p2: [60, 125], at: [55, 100], edge: 60 },
  { type: "d", c: [75, 110], r: 4, at: [80, 92] },
  { type: "r", c: [125, 90], r: 6, at: [150, 70] },
  { type: "a", p1: [95, 95], p2: [115, 115], at: [96, 123] },
  { type: "g", l1: [[95, 95], [115, 95]], l2: [[95, 95], [115, 115]], at: [109, 99] },
  { type: "l", p: [140, 118], at: [148, 128], txt: "Check and sand any rough edges" },
  { type: "h", p1: [70, 78], p2: [73, 78], at: [71.5, 69] },
];

// The colour LightBurn shows each layer in: C00-C29, then T1 and T2.
export const LAYER_COLOURS = [
  "#000000", "#0000FF", "#FF0000", "#00E000", "#D0D000", "#FF8000", "#00E0E0", "#FF00FF", "#B4B4B4", "#0000A0",
  "#A00000", "#00A000", "#A0A000", "#C08000", "#00A0FF", "#A000A0", "#808080", "#7D87B9", "#BB7784", "#4A6FE3",
  "#D33F6A", "#8CD78C", "#F0B98D", "#F6C4E1", "#FA9ED4", "#500A78", "#B45A00", "#004754", "#86FA88", "#FFDB66",
  "#F36926", "#0C96D9",
];

// Arrowheads, by name: [label, length as a share of the arrow size, half-width as a share of it].
// [label, length, half width] as parts of the arrow size. "arrow" is 3:1 (ASME); "arrow30" is the
// 30° filled arrowhead of ISO 129-1.
export const ARROW_STYLES = {
  arrow: ["Arrow", 1, 1 / 6], dot: ["Dot"], tick: ["Tick"], short: ["Short arrow", 0.6, 1 / 6],
  arrow30: ["30° arrow", 1, Math.tan(Math.PI / 12)],
  open: ["Open arrow", 1, 1 / 6], thin: ["Thin arrow", 1, 1 / 10], thinner: ["Thinner arrow", 1, 1 / 16], none: ["No arrow"],
};
// Arrows turn to point in from outside when there's no room between the ends; the others stay put.
const POINTED = new Set(["arrow", "arrow30", "short", "open", "thin", "thinner"]);
const roomInside = (o, length) => length >= 2.5 * o.arrow || !POINTED.has(o.arrowStyle);

// Units: the drawing is always mm; "in" shows the measurements in inches and takes the style's
// lengths (text size, arrow, gap, overshoot, offset) in inches too.
export const UNITS = { mm: 1, in: 25.4 };

export const TURNS = ["aligned", "h", "perp"], POSITIONS = ["above", "inline"];
export const DEFAULTS = {
  units: "mm",
  layer: 30,        // T1: never cut or engraved unless the user enables it
  textSize: 5,      // mm (font size, as LightBurn's H)
  decimals: 1,
  scale: 1,         // measurement scale: the numbers show lengths × scale (1:87.1 shows a 10 mm line as 871 mm)
  numbers: "decimal", // inches only: "decimal", "frac" (3 15/16) or "ftin" (feet and inches, 24'-3 1/2")
  frac: 16,         // fractions and feet-inches: round to 1/frac inch (1 = whole inches)
  mark: "",         // unit mark after the number: "" none, "sym" (" for inches, mm), "word" (in, mm)
  sep: ".",         // decimal mark: "." or ","
  zeros: "",        // zeros left out: "" none, "lead" (.5), "trail" (12, 12.5), "both"
  angleDecimals: 1,
  centre: "mark",   // centre mark on diameters and radii: "" none, "mark" (a cross), "lines" (and lines across)
  centreSize: 2.5,  // the cross's arm, from the centre, mm
  round: 0,         // decimal lengths rounded to this step in the shown units (0: not rounded), one of ROUNDS
  fit: "auto",      // text too wide for its dimension: "auto" goes outside, "inside" stays between
  textGap: "",      // between the text and the dimension line ("": 0.3 × text size + 0.5 mm)
  landing: "",      // the short level line a leader ends in, beside its text ("": the text size; 0: none)
  noteArrow: "",    // a note's arrowhead: "" as the dimensions', or one of ARROW_STYLES
  roundArrow: "",   // diameters', radii's and angles' arrowheads: "" as the dimensions' (tick styles: arrows, as drafting does)
  dimExtend: 0,     // linear: the dimension line runs on this far past each extension line, mm
  extFixed: 0,      // linear: extension lines this long, back from past the dimension line, mm (0: to the part)
  arrowLayer: -1,   // the arrowheads' layer (-1: the dimensions' layer)
  textLayer: -1,    // the text's layer (-1: the dimensions' layer)
  font: "Arial",
  arrow: 3,         // arrowhead length, mm (the size of a dot or tick)
  arrowStyle: "arrow", // one of ARROW_STYLES
  textTurn: "aligned", // dimension text along its line ("aligned") or always level ("h")
  textPos: "above",    // dimension text above its line, or "inline" in a break in it
  gap: 2,           // gap between the part and an extension line, mm
  extend: 2,        // how far extension lines run past the dimension line, mm
  offset: 5,        // distance of "overall size" dimensions from the part edge, mm
  mirror: "",       // the project's MirrorX/MirrorY ("", "x", "y" or "xy"): set from the opened project
  dims: JSON.stringify(SAMPLE_DIMS),
  tb: JSON.stringify(TB_DEFAULTS),
};

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mulv = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const len = (a) => Math.hypot(a[0], a[1]);
const unit = (a) => { const l = len(a); return l ? [a[0] / l, a[1] / l] : [1, 0]; };
const perp = (a) => [-a[1], a[0]];
const polar = (c, r, a) => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const isLine = (l) => Array.isArray(l) && l.length === 2 && l.every(isPoint) && len(sub(l[1], l[0])) > 1e-9;
// angle in (-π, π]
const norm = (a) => { a %= 2 * Math.PI; if (a <= -Math.PI) a += 2 * Math.PI; else if (a > Math.PI) a -= 2 * Math.PI; return a; };

// Capitals are about 0.72 × the font size tall (Arial); lines are 1.115 × the size apart.
const CAP = 0.72, LINE = 1.115, CHAR_W = 0.55;

/** Where the lines through l1 and l2 cross; null if they're parallel. */
export function crossing(l1, l2) {
  const d1 = sub(l1[1], l1[0]), d2 = sub(l2[1], l2[0]), den = cross(d1, d2);
  if (Math.abs(den) < 1e-9 * len(d1) * len(d2)) return null;
  return add(l1[0], mulv(d1, cross(sub(l2[0], l1[0]), d2) / den));
}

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
    } else if (d?.type === "g") {
      if (!isLine(d.l1) || !isLine(d.l2) || !isPoint(d.at)) throw bad("needs two lines l1 and l2 (each two different points) and a point at");
      if (!crossing(d.l1, d.l2)) throw bad("its two lines are parallel, so there's no angle");
    } else if (d?.type === "l") {
      if (!isPoint(d.at) || (d.p !== undefined && !isPoint(d.p))) throw bad("needs a point at (and p, where its arrow points, unless it's text only)");
      if (typeof d.txt !== "string" || !d.txt.trim()) throw bad("a note needs text");
    } else throw bad(`unknown type ${JSON.stringify(d?.type)}`);
    if (d.txt !== undefined && (typeof d.txt !== "string" || d.txt.length > 500)) throw bad("txt must be text (at most 500 characters)");
    if (d.to !== undefined && !isPoint(d.to)) throw bad("to must be a point [dx, dy]");
    if (d.one !== undefined && (!["d", "r"].includes(d.type) || typeof d.one !== "boolean")) throw bad("one must be true or false, on a diameter or radius");
    if (d.turn !== undefined && (!"hvag".includes(d.type) || !TURNS.includes(d.turn))) throw bad("turn must be aligned, h or perp, on a linear or angle dimension");
    if (d.pos !== undefined && (!"hvag".includes(d.type) || !POSITIONS.includes(d.pos))) throw bad("pos must be above or inline, on a linear or angle dimension");
    if (d.across !== undefined && (d.type !== "d" || typeof d.across !== "number" || !(d.across >= 0 && d.across < 180))) throw bad("across must be an angle from 0 to 180 (degrees), on a diameter");
    if (d.reflex !== undefined && (d.type !== "g" || typeof d.reflex !== "boolean")) throw bad("reflex must be true or false, on an angle");
    if (d.reflex && !(angleRay(d.l1, crossing(d.l1, d.l2)) && angleRay(d.l2, crossing(d.l1, d.l2)))) throw bad("reflex needs each line on one side of the vertex");
    if (d.box !== undefined && (d.type !== "l" || typeof d.box !== "boolean")) throw bad("box must be true or false, on a note");
    if (d.edge !== undefined && (!["h", "v"].includes(d.type) || !Number.isFinite(d.edge))) throw bad("edge must be a number, on a horizontal or vertical dimension");
    if (d.inside !== undefined && (d.inside !== true || !"hva".includes(d.type))) throw bad("inside must be true, on a linear dimension");
    if (d.skip !== undefined && (![1, 2].includes(d.skip) || !"hva".includes(d.type))) throw bad("skip must be 1 or 2, on a linear dimension");
    if (d.covered !== undefined && (![1, 2, 3].includes(d.covered) || !"hva".includes(d.type))) throw bad("covered must be 1, 2 or 3, on a linear dimension");
    if (d.out !== undefined && (![0, 1, 2].includes(d.out) || !"hva".includes(d.type))) throw bad("out must be 0, 1 or 2, on a linear dimension");
    if (d.size !== undefined && !(typeof d.size === "number" && d.size >= 0.5 && d.size <= 100)) throw bad("size (its own text size) must be from 0.5 to 100 mm");
  });
  const units = String(o.units ?? "mm");
  if (!UNITS[units]) throw new Error("units must be mm or in");
  const scale = Number(o.scale ?? 1);
  if (!Number.isFinite(scale) || scale < 0.01 || scale > 10000) throw new Error("scale must be a number from 0.01 to 10000 (1 is full size)");
  const numbers = String(o.numbers ?? "decimal");
  if (!NUMBERS.includes(numbers)) throw new Error("numbers must be decimal, frac or ftin");
  if (numbers !== "decimal" && units !== "in") throw new Error("fractions and feet-inches need units in");
  const frac = Number(o.frac ?? 16);
  if (!FRACS.includes(frac)) throw new Error(`frac must be one of ${FRACS.join(", ")}`);
  const mark = String(o.mark ?? "");
  if (!MARKS.includes(mark)) throw new Error('mark must be "", sym or word');
  const sep = String(o.sep ?? ".");
  if (!SEPS.includes(sep)) throw new Error('sep must be "." or ","');
  const zeros = String(o.zeros ?? "");
  if (!ZEROS.includes(zeros)) throw new Error('zeros must be "", lead, trail or both');
  const angleDecimals = n("angleDecimals", 0, 4);
  if (!Number.isInteger(angleDecimals)) throw new Error("angleDecimals must be a whole number from 0 to 4");
  const centre = String(o.centre ?? "");
  if (!CENTRES.includes(centre)) throw new Error('centre must be "", mark or lines');
  const round = Number(o.round ?? 0);
  if (round !== 0 && !ROUNDS.includes(round)) throw new Error(`round must be 0 or one of ${ROUNDS.join(", ")}`);
  const fit = String(o.fit ?? "auto");
  if (!FITS.includes(fit)) throw new Error("fit must be auto or inside");
  const noteArrow = String(o.noteArrow ?? "");
  if (noteArrow && !ARROW_STYLES[noteArrow]) throw new Error(`noteArrow must be "" or one of ${Object.keys(ARROW_STYLES).join(", ")}`);
  const roundArrow = String(o.roundArrow ?? "");
  if (roundArrow && !ARROW_STYLES[roundArrow]) throw new Error(`roundArrow must be "" or one of ${Object.keys(ARROW_STYLES).join(", ")}`);
  const sub_ = (k) => { const v = n(k, -1, 31); if (!Number.isInteger(v)) throw new Error(`${k} must be -1 (the dimensions' layer) or a layer 0-31`); return v; };
  const arrowLayer = sub_("arrowLayer"), textLayer = sub_("textLayer");
  // a length option in the chosen units, checked and returned in mm
  const mm = (k, min, max) => {
    const v = Number(o[k]) * UNITS[units], r = (x) => +(x / UNITS[units]).toFixed(4);
    if (!Number.isFinite(v) || v < min || v > max) throw new Error(`${k} must be a number from ${r(min)} to ${r(max)} ${units}`);
    return v;
  };
  const textSize = mm("textSize", 0.5, 100);
  // Overall size dimensions sit at the offset from the part's edge.
  const offset = mm("offset", 0, 1000);
  dims = dims.map((d) => followEdge(d, offset));
  const arrowStyle = String(o.arrowStyle ?? "arrow");
  if (!ARROW_STYLES[arrowStyle]) throw new Error(`arrowStyle must be one of ${Object.keys(ARROW_STYLES).join(", ")}`);
  const font = String(o.font ?? "").trim();
  if (!font) throw new Error("font can't be empty");
  if (font.includes(",")) throw new Error("A font name can't contain a comma");
  if (sansFace(font)?.filled && !sansFilledReady()) throw new Error("Dimit Sans Filled is still loading: try again in a moment");
  if (isShx(font) && !font.replace(/\.shx$/i, "").trim()) throw new Error("An SHX font needs its file name, e.g. ISO.shx");
  const tb = checkTitleBlock(o.tb ?? TB_DEFAULTS);
  tb.values = { ...tb.values, units }; // the title block always names the units the numbers are in
  const textTurn = String(o.textTurn ?? "aligned"), textPos = String(o.textPos ?? "above");
  if (!["aligned", "h"].includes(textTurn)) throw new Error("textTurn must be aligned or h");
  if (!POSITIONS.includes(textPos)) throw new Error("textPos must be above or inline");
  const mirror = String(o.mirror ?? "");
  if (!["", "x", "y", "xy"].includes(mirror)) throw new Error('mirror must be "", "x", "y" or "xy"');
  return {
    layer: lay, decimals, units, scale, numbers, frac, mark, sep, zeros, angleDecimals, centre, fit, round, noteArrow, roundArrow, arrowLayer, textLayer, font, dims, arrowStyle, textTurn, textPos, tb, mirror,
    autoGap: o.textGap === "" || o.textGap == null, autoLanding: o.landing === "" || o.landing == null,
    textGap: o.textGap === "" || o.textGap == null ? 0.3 * textSize + 0.5 : mm("textGap", 0, 50),
    landing: o.landing === "" || o.landing == null ? textSize : mm("landing", 0, 100), dimExtend: mm("dimExtend", 0, 50), extFixed: mm("extFixed", 0, 100),
    textSize, arrow: mm("arrow", 0, 50), gap: mm("gap", 0, 50), extend: mm("extend", 0, 50), centreSize: mm("centreSize", 0, 100),
  };
}

/** The number shown for a value, e.g. 12.5 with 1 decimal. */
export const format = (v, decimals) => {
  const s = v.toFixed(decimals);
  return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s;
};

/** The direction from the vertex c along line l, when l lies on one side of c (it may end at c);
 * null when l runs through c. */
export function angleRay(l, c) {
  if (!c) return null;
  const u = unit(sub(l[1], l[0])), ta = dot(sub(l[0], c), u), tb = dot(sub(l[1], c), u), e = 1e-9 * (1 + Math.abs(ta) + Math.abs(tb));
  if (Math.min(ta, tb) >= -e && Math.max(ta, tb) > e) return u;
  if (Math.max(ta, tb) <= e && Math.min(ta, tb) < -e) return mulv(u, -1);
  return null;
}

// The angle an angular dimension shows: the rays s1, s2 from the crossing c that bound the one of
// the four angles containing `at`, the start angle a1 and the signed sweep from s1 to s2.
function angleParts(d) {
  const c = crossing(d.l1, d.l2);
  const r1 = d.reflex && angleRay(d.l1, c), r2 = d.reflex && angleRay(d.l2, c);
  if (r1 && r2) { // the long way round, from r1 to r2
    const a1 = Math.atan2(r1[1], r1[0]), short = norm(Math.atan2(r2[1], r2[0]) - a1);
    return { c, s1: r1, s2: r2, a1, sweep: short - (short >= 0 ? 2 : -2) * Math.PI, R: len(sub(d.at, c)) };
  }
  const u1 = unit(sub(d.l1[1], d.l1[0])), u2 = unit(sub(d.l2[1], d.l2[0]));
  const w = sub(d.at, c), wa = Math.atan2(w[1], w[0]);
  let first = null;
  for (const s1 of [u1, mulv(u1, -1)]) for (const s2 of [u2, mulv(u2, -1)]) {
    const a1 = Math.atan2(s1[1], s1[0]), sweep = norm(Math.atan2(s2[1], s2[0]) - a1), rel = norm(wa - a1);
    const g = { c, s1, s2, a1, sweep, R: len(w) };
    first ??= g;
    if (sweep >= 0 ? rel >= -1e-9 && rel <= sweep + 1e-9 : rel <= 1e-9 && rel >= sweep - 1e-9) return g;
  }
  return first;
}

/** The value a dimension measures (degrees for an angle). */
export function measure(d) {
  if (d.type === "d") return 2 * d.r;
  if (d.type === "r") return d.r;
  if (d.type === "g") return (Math.abs(angleParts(d).sweep) * 180) / Math.PI;
  if (d.type === "l") return NaN;
  const u = d.type === "h" ? [1, 0] : d.type === "v" ? [0, 1] : unit(sub(d.p2, d.p1));
  return Math.abs(dot(sub(d.p2, d.p1), u));
}
/** Steps decimal lengths can be rounded to (in the shown units). */
export const ROUNDS = [0.05, 0.1, 0.25, 0.5, 1, 5, 10];

export const NUMBERS = ["decimal", "frac", "ftin"], FRACS = [1, 2, 4, 8, 16, 32, 64], MARKS = ["", "sym", "word"];
export const SEPS = [".", ","], ZEROS = ["", "lead", "trail", "both"], CENTRES = ["", "mark", "lines"], FITS = ["auto", "inside"];
/** A decimal number with the style's decimal mark and zeros left out: 0.50 -> .5 (both), 12,0 -> 12 (trail). */
export function decimalText(v, decimals, f = {}) {
  let s = format(v, decimals);
  if ((f.zeros === "trail" || f.zeros === "both") && s.includes(".")) s = s.replace(/\.?0+$/, "");
  if ((f.zeros === "lead" || f.zeros === "both") && /^-?0\.\d/.test(s)) s = s.replace("0.", ".");
  if (s === "" || s === "-") s = "0";
  return f.sep === "," ? s.replace(".", ",") : s;
}
// The model scales offered by name: the prototype length per model length. HO and OO are defined
// as 3.5 mm and 4 mm to the foot, so their ratios aren't round.
// (UK: OO 4 mm to the foot, N 1:148, O 7 mm to the foot, 2 mm finescale; NZ120 is TT's 1:120, NZ S is S)
export const SCALES = [["HO", 304.8 / 3.5], ["OO", 304.8 / 4], ["N", 160], ["N UK", 148], ["2mm", 304.8 / 2], ["TT", 120], ["S", 64], ["O", 48], ["O UK", 304.8 / 7], ["Gauge 1", 32], ["G", 22.5], ["Z", 220]];

// A whole number of 1/den: "3 15/16", "1/2", "4" (fractions reduced).
function fracText(n, den) {
  const whole = Math.floor(n / den);
  let r = n - whole * den, d = den;
  while (r && r % 2 === 0 && d % 2 === 0) { r /= 2; d /= 2; }
  return r ? (whole ? `${whole} ${r}/${d}` : `${r}/${d}`) : String(whole);
}
/** A length (in the units, already scaled) as the style shows it, with its unit mark. */
export function lengthText(v, f) {
  const units = f.units ?? "mm", numbers = units === "in" ? f.numbers ?? "decimal" : "decimal", den = f.frac ?? 16;
  if (numbers === "ftin") {
    let n = Math.round(v * den);
    const ft = Math.floor(n / (12 * den));
    n -= ft * 12 * den;
    return `${ft}'-${fracText(n, den)}"`;
  }
  const mark = !f.mark ? "" : units === "mm" ? " mm" : f.mark === "word" ? " in" : '"';
  // (rounded to a step first, when the style says: 12.37 to 0.5 is 12.5)
  const r = Number(f.round) || 0, dv = r > 0 ? Math.round(v / r) * r : v;
  return (numbers === "frac" ? fracText(Math.round(v * den), den) : decimalText(dv, f.decimals ?? 1, f)) + mark;
}
// The number format: { decimals, units, scale, numbers, frac, mark }; the old (decimals, units) works too.
const fmtOf = (f, units) => (typeof f === "object" && f ? f : { decimals: f, units });

/** The measurement as shown: the value (lengths in the style's units and scale, as decimals,
 * fractions or feet-inches), with Ø, R or °. Angles aren't scaled. Empty for a leader. */
export const value = (d, fmt, units = "mm") => {
  const f = fmtOf(fmt, units);
  if (d.type === "l") return "";
  if (d.type === "g") return decimalText(measure(d), f.angleDecimals ?? f.decimals ?? 1, f) + "°";
  return (d.type === "d" ? "Ø" : d.type === "r" ? "R" : "") + lengthText((measure(d) * (f.scale ?? 1)) / UNITS[f.units ?? "mm"], f);
};

/** An Overall size dimension (one with an edge) placed at the offset from its edge, on the side its
 * line is on (below or left when it's on the edge). Others are returned as they are. */
export function followEdge(d, offset) {
  if (d.edge === undefined) return d;
  const i = d.type === "h" ? 1 : 0, side = d.at[i] > d.edge ? 1 : -1, at = [...d.at];
  at[i] = d.edge + side * offset;
  return { ...d, at };
}

/** The text of a dimension: its own text (with <> replaced by the measurement), or the measurement. */
export const label = (d, fmt, units = "mm") =>
  typeof d.txt === "string" && d.txt !== "" ? d.txt.replaceAll("<>", value(d, fmt, units)) : value(d, fmt, units);

const linesOf = (str) => str.split(/\r?\n/);

// Text whose reading direction is `dir`, kept readable (never upside down), on the side of p that
// `away` points to (default: the text's "up"), `gap` mm clear of p. Several lines grow away from p.
// Returns the shape and the centre of the text block.
function label_(o, p, dir, str, gap, away = null) {
  let a = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI;
  if (a > 90.001) a -= 180; else if (a <= -89.999) a += 180;
  const r = (a * Math.PI) / 180, up = [-Math.sin(r), Math.cos(r)];
  const h = o.textSize, n = linesOf(str).length, block = CAP * h + (n - 1) * LINE * h;
  // LightBurn puts the last line's baseline on the origin (Av="2"); earlier lines go above it
  const below = away && dot(up, away) < 0;
  const lift = below ? -gap - block : gap;
  const q = add(p, mulv(up, lift));
  return {
    shape: text({ layer: TL(o), x: q[0], y: q[1], text: str, size: h, font: o.font, alignH: "center", alignV: "baseline", rotation: Math.abs(a) < 1e-9 ? 0 : a }),
    centre: add(q, mulv(up, block / 2)),
  };
}

// The layers of the arrowheads and of the text (their own, or the dimensions').
const AL = (o) => (o.arrowLayer >= 0 ? o.arrowLayer : o.layer), TL = (o) => (o.textLayer >= 0 ? o.textLayer : o.layer);
// A leader: the points to its bend, then the landing (left out when it has no length).
const leaderLine = (o, pts) => polyline({ layer: o.layer, points: len(sub(pts[pts.length - 1], pts[pts.length - 2])) < 1e-9 ? pts.slice(0, -1) : pts });

// Horizontal text beside the end of a landing (o.landing long), its lines centred on it vertically.
function sideText(o, at, side, str) {
  const h = o.textSize, n = linesOf(str).length;
  const shoulder = add(at, [side * o.landing, 0]);
  const y = shoulder[1] - 0.36 * h - ((n - 1) * LINE * h) / 2;
  return {
    shoulder,
    shape: text({ layer: TL(o), x: shoulder[0] + side * 0.5, y, text: str, size: h, font: o.font, alignH: side > 0 ? "left" : "right", alignV: "baseline" }),
  };
}
// (Dimit Sans is measured: its letters are known here)
const textWidth = (o, str) => isSans(o.font) ? Math.max(...linesOf(str).map((l) => sansText(l, o.textSize, "left", o.font).width))
  : CHAR_W * o.textSize * Math.max(...linesOf(str).map((l) => l.length));

// A dimension's text turned to read along `dir` (kept readable). Inline: centred on p. Otherwise
// pushed off p towards `away` until its whole box is `clear` mm from p (so horizontal or
// perpendicular text clears the dimension line on the side away from the part). Returns the shape,
// the centre, the reading direction ex, its "up" ey, and the block's width and height.
function placedText(o, p, dir, away, str, clear, inline = false) {
  let a = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI;
  if (a > 90.001) a -= 180; else if (a <= -89.999) a += 180;
  const r = (a * Math.PI) / 180, ex = [Math.cos(r), Math.sin(r)], ey = [-Math.sin(r), Math.cos(r)];
  const h = o.textSize, block = CAP * h + (linesOf(str).length - 1) * LINE * h, W = textWidth(o, str);
  const C = inline ? p : add(p, mulv(away, clear + Math.abs(dot(away, ex)) * W / 2 + Math.abs(dot(away, ey)) * block / 2));
  const q = sub(C, mulv(ey, block / 2)); // LightBurn's origin: the last line's baseline, centred
  return { shape: text({ layer: TL(o), x: q[0], y: q[1], text: str, size: h, font: o.font, alignH: "center", alignV: "baseline", rotation: Math.abs(a) < 1e-9 ? 0 : a }), centre: C, ex, ey, W, block };
}
// Inline text left out of a line of length L from s0 to s1: arrows go inside only if enough of the
// line is left to show between them.
function fitsBeside(o, L, s0, s1) {
  return !POINTED.has(o.arrowStyle) || Math.max(0, Math.min(L, s0)) + Math.max(0, L - Math.max(0, s1)) >= Math.max(2 * o.arrow, 1);
}
// Does a break of half-width h around s cover the point x?
const covers = (s, h, x) => s - h < x && x < s + h;
// Half the room a text block takes along direction w, with a little to spare.
const halfAlong = (t, w) => Math.abs(dot(w, t.ex)) * t.W / 2 + Math.abs(dot(w, t.ey)) * t.block / 2 + 0.5;
// A straight line from a to b (along w) with the stretch [s0, s1] (from a) left out, for inline text.
function brokenLine(o, a, b, w, s0, s1) {
  const L = dot(sub(b, a), w), out = [];
  if (s0 > 1e-6) out.push(line(o, a, add(a, mulv(w, Math.min(s0, L)))));
  if (s1 < L - 1e-6) out.push(line(o, add(a, mulv(w, Math.max(s1, 0))), b));
  return out;
}

// The inked width of one line of text, in mm, for a note's box. LightBurn aligns text by its ink,
// so the box follows the ink. The page measures it in a canvas (setTextMeasure); without one it's
// estimated. Reading a box back takes the width from the file (withTextWidth).
const estimateInk = (font, size, str) => isSans(font) ? sansText(str, size, "left", font).width : CHAR_W * size * str.length;
let inkWidth = estimateInk;
export function setTextMeasure(fn) { inkWidth = fn ?? estimateInk; }
export function withTextWidth(w, fn) {
  const keep = inkWidth;
  inkWidth = () => w;
  try { return fn(); } finally { inkWidth = keep; }
}

// The arrowhead at `tip`, pointing along `dir`, in the chosen style (null for none). Arrows are
// closed triangles (filled in the preview and the PDF); an open arrow is two lines; a dot is a
// closed circle; a tick is a 45° slash, the same way round at both ends.
function arrowhead(o, tip, dir, s = o.arrowStyle) {
  const L = o.arrow, layer = AL(o);
  if (s === "none" || L <= 0) return null;
  if (s === "dot") return pathFrom(layer, arcD(tip, L / 5, 0, 2 * Math.PI) + "Z");
  if (s === "tick") {
    const v = mulv(unit([dir[0] - dir[1], dir[0] + dir[1]]), L / 2);
    return polyline({ layer, points: [sub(tip, v), add(tip, v)] });
  }
  const [, len, half] = ARROW_STYLES[s];
  const b = add(tip, mulv(dir, -L * len)), side = mulv(perp(dir), L * half);
  return s === "open" ? polyline({ layer, points: [add(b, side), tip, sub(b, side)] })
    : polyline({ layer, points: [tip, add(b, side), sub(b, side)], closed: true });
}
const line = (o, a, b) => polyline({ layer: o.layer, points: [a, b] });

// An arc as cubic Beziers, at most 90° each.
const arc = (o, c, R, a0, sweep) => pathFrom(o.layer, arcD(c, R, a0, sweep));
function arcD(c, R, a0, sweep) {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-4)), step = sweep / n; // a hair over a quarter (up to 0.009°: LightBurn's rounding) is still one
  const k = (4 / 3) * Math.tan(step / 4) * R;
  let d = `M${polar(c, R, a0).join(" ")}`;
  for (let i = 0; i < n; i++) {
    const t0 = a0 + i * step, t1 = t0 + step;
    const p0 = polar(c, R, t0), p1 = polar(c, R, t1);
    const c0 = add(p0, mulv([-Math.sin(t0), Math.cos(t0)], k)), c1 = sub(p1, mulv([-Math.sin(t1), Math.cos(t1)], k));
    d += `C${c0.join(" ")} ${c1.join(" ")} ${p1.join(" ")}`;
  }
  return d;
}

// Text that doesn't fit goes past the end on the right (for an upright line, the top): 2 if the line
// from p1 to p2 runs that way, else 1.
const autoSide = (w) => (w[0] > 1e-9 || (Math.abs(w[0]) <= 1e-9 && w[1] > 0) ? 2 : 1);

// Each kind gives { shapes, grips }: grips are the handles the page lets the user drag,
// { key, p, snap } (snap: the handle takes object snaps). Key "text" moves the text (d.to).

function linear(o, d) {
  const u = d.type === "h" ? [1, 0] : d.type === "v" ? [0, 1] : unit(sub(d.p2, d.p1));
  const n = perp(u);
  // the dimension line through `at`, parallel to u; q1, q2 are the feet of p1, p2 on it
  const q1 = add(d.p1, mulv(n, dot(sub(d.at, d.p1), n)));
  const q2 = add(d.p2, mulv(n, dot(sub(d.at, d.p2), n)));
  const shapes = [];
  for (const [p, q, k] of [[d.p1, q1, 1], [d.p2, q2, 2]]) {
    if (d.skip === k) continue; // a chain's shared extension line: its neighbour draws it
    if (d.covered & k && !(o.extFixed > 0)) continue; // a baseline's: the row further out draws it
    const v = sub(q, p), l = len(v);
    if (l > o.gap + 1e-6) {
      // from the gap to the part, or (extFixed) that long back from its far end, if that's shorter
      const w = unit(v), from = o.extFixed > 0 ? Math.max(o.gap, l + o.extend - o.extFixed) : o.gap;
      shapes.push(line(o, add(p, mulv(w, from)), add(q, mulv(w, o.extend))));
    }
  }
  const span = len(sub(q2, q1)), w = span > 1e-9 ? unit(sub(q2, q1)) : u;
  const mid = mulv(add(q1, q2), 0.5), str = label(d, o);
  let anchor = d.to ? add(mid, d.to) : mid;
  const clear = o.textGap;
  // away from the part: the side of the dimension line its extension lines don't come from
  const side = dot(sub(d.at, mulv(add(d.p1, d.p2), 0.5)), n), away = mulv(n, side < 0 ? -1 : 1);
  const turn = d.turn ?? o.textTurn;
  const textAt = (inline) => turn === "aligned" && !inline ? { ...label_(o, anchor, w, str, clear), ex: w, ey: n, W: textWidth(o, str), block: 0 }
    : placedText(o, anchor, turn === "h" ? [1, 0] : turn === "perp" ? n : w, away, str, clear, inline);
  // inline text that would cover an end of the dimension (too wide for it) sits beside the line
  let inline = (d.pos ?? o.textPos) === "inline", t = textAt(inline);
  // Text too wide for the space between the extension lines goes outside, past one end (fit "auto",
  // or the dimension's own out, which also says which end): just past the arrow, with the dimension
  // line run on under it. Text that fits stays between, whatever out says, so a dimension made wider
  // by hand gets its text back. A dimension whose text was moved by hand (to) keeps it there.
  const arrowsIn = d.inside === true || roomInside(o, span);
  let shift = null;
  const outSide = d.to || 2 * halfAlong(t, w) <= span ? 0 : d.out ?? (o.fit === "auto" ? autoSide(w) : 0);
  if (outSide) {
    const half0 = halfAlong(t, w), past = (arrowsIn ? 1 : Math.max(2 * o.arrow, 1) + 0.5) + half0;
    shift = mulv(w, outSide === 2 ? span / 2 + past : -(span / 2 + past));
    anchor = add(mid, shift); t = textAt(inline);
  }
  if (inline && !shift) { const s = dot(sub(t.centre, q1), w), h = halfAlong(t, w); if (covers(s, h, 0) || covers(s, h, span)) t = textAt(inline = false); }
  // the line runs under moved text, if that is beyond an end; inline text sits in a break in it
  const s = dot(sub(t.centre, q1), w), half = halfAlong(t, w), moved = d.to || shift;
  const lo = moved ? Math.min(0, s - half) : 0, hi = moved ? Math.max(span, s + half) : span;
  // (dimExtend: on past each end, as architectural drawings do)
  const dimLine = (from0, to0) => {
    const from = from0 - o.dimExtend, to = to0 + o.dimExtend;
    return inline ? brokenLine(o, add(q1, mulv(w, from)), add(q1, mulv(w, to)), w, s - half - from, s + half - from)
      : [line(o, add(q1, mulv(w, from)), add(q1, mulv(w, to)))];
  };
  if (arrowsIn && (!inline || fitsBeside(o, span, s - half, s + half))) {
    // arrows inside, pointing out to the extension lines
    // a tick or dot at a shared joint is the neighbour's (the same mark); arrows point apart, so stay
    const own = (k) => d.skip !== k || POINTED.has(o.arrowStyle);
    shapes.push(...dimLine(lo, hi), ...(own(1) ? [arrowhead(o, q1, mulv(w, -1))] : []), ...(own(2) ? [arrowhead(o, q2, w)] : []));
  } else {
    // too short: arrows outside, pointing in
    const out = Math.max(2 * o.arrow, 1);
    shapes.push(...dimLine(Math.min(lo, -out), Math.max(hi, span + out)), arrowhead(o, q1, w), arrowhead(o, q2, mulv(w, -1)));
  }
  shapes.push(t.shape);
  return { shapes, grips: [{ key: "p1", p: d.p1, snap: true }, { key: "p2", p: d.p2, snap: true }, { key: "at", p: mid, snap: true }, { key: "text", p: t.centre, to: shift }] };
}

// The centre mark: a level and an upright line crossing at the centre, each arm centreSize long;
// "lines" also runs them on across the circle, from twice the arm out to an arm past the edge
// (only where there's room: a mark as wide as the circle is left out). Drawn first in the group.
export function centreMark(o, c, r) {
  const s = o.centreSize;
  if (!o.centre || !(s > 0) || s >= r) return [];
  const out = [line(o, [c[0] - s, c[1]], [c[0] + s, c[1]]), line(o, [c[0], c[1] - s], [c[0], c[1] + s])];
  if (o.centre === "lines" && r > 2 * s) {
    for (const u of [[1, 0], [-1, 0], [0, 1], [0, -1]]) out.push(line(o, add(c, mulv(u, 2 * s)), add(c, mulv(u, r + s))));
  }
  return out;
}

function circular(o, d) {
  const toAt = sub(d.at, d.c), dist = len(toAt);
  const w = dist > 1e-9 ? unit(toAt) : [1, 0];
  const edge = add(d.c, mulv(w, d.r)), str = label(d, o);
  const shapes = centreMark(o, d.c, d.r);
  // A small circle has no room for arrows on it (a diameter's two would overlap): one arrow points
  // in at the edge from outside instead. `one` swaps that choice.
  const small = !roomInside(o, 2 * d.r) !== (d.one === true);
  if (d.type === "d" && d.across !== undefined) {
    // across the circle at its own angle, arrows as inside; the text on a leader from the centre
    const a = d.across * Math.PI / 180, u = [Math.cos(a), Math.sin(a)];
    const from = add(d.c, mulv(u, -d.r)), to = add(d.c, mulv(u, d.r)), out = small ? Math.max(2 * o.arrow, 1) : 0;
    const t = sideText(o, d.at, d.at[0] >= d.c[0] ? 1 : -1, str);
    shapes.push(line(o, add(from, mulv(u, -out)), add(to, mulv(u, out))), leaderLine(o, [d.c, d.at, t.shoulder]));
    shapes.push(arrowhead(o, to, small ? mulv(u, -1) : u), arrowhead(o, from, small ? u : mulv(u, -1)), t.shape);
    return { shapes, grips: [{ key: "at", p: d.at, snap: true }] };
  }
  if (dist > d.r + 1e-6 && small) {
    const t = sideText(o, d.at, d.at[0] >= d.c[0] ? 1 : -1, str);
    shapes.push(leaderLine(o, [edge, d.at, t.shoulder]), arrowhead(o, edge, mulv(w, -1)), t.shape);
  } else if (dist > d.r + 1e-6) {
    // outside: a leader from the edge (diameter: from the far edge, through the centre) out to `at`,
    // then a short horizontal shoulder with the text beside it
    const from = d.type === "d" ? add(d.c, mulv(w, -d.r)) : d.c;
    const t = sideText(o, d.at, d.at[0] >= d.c[0] ? 1 : -1, str);
    shapes.push(leaderLine(o, [from, d.at, t.shoulder]));
    shapes.push(arrowhead(o, edge, w));
    if (d.type === "d") shapes.push(arrowhead(o, add(d.c, mulv(w, -d.r)), mulv(w, -1)));
    shapes.push(t.shape);
  } else {
    // inside: across the circle (diameter) or from the centre (radius), text along the line
    // (on a small circle the line runs on past the edges and the arrows point in from outside)
    const from = d.type === "d" ? add(d.c, mulv(w, -d.r)) : d.c;
    const out = small ? Math.max(2 * o.arrow, 1) : 0;
    shapes.push(line(o, d.type === "d" ? add(from, mulv(w, -out)) : from, add(edge, mulv(w, out))), arrowhead(o, edge, small ? mulv(w, -1) : w));
    if (d.type === "d") shapes.push(arrowhead(o, from, small ? w : mulv(w, -1)));
    shapes.push(label_(o, mulv(add(from, edge), 0.5), w, str, o.textGap).shape);
  }
  return { shapes, grips: [{ key: "at", p: d.at, snap: true }] };
}

function angular(o, d) {
  const { c, s1, s2, a1, sweep, R } = angleParts(d);
  const shapes = [], a2 = a1 + sweep, sg = sweep >= 0 ? 1 : -1;
  // extension lines, where the arc doesn't meet the line itself
  for (const [l, s] of [[d.l1, s1], [d.l2, s2]]) {
    const ta = dot(sub(l[0], c), s), tb = dot(sub(l[1], c), s);
    const tmin = Math.min(ta, tb), tmax = Math.max(ta, tb);
    if (R > tmax + o.gap + 1e-6) {
      const from = tmax > 1e-6 ? tmax + o.gap : 0; // a line that ends at the vertex: from the vertex itself
      shapes.push(line(o, add(c, mulv(s, from)), add(c, mulv(s, R + o.extend))));
    } else if (R < tmin - o.gap - 1e-6) {
      shapes.push(line(o, add(c, mulv(s, tmin - o.gap)), add(c, mulv(s, Math.max(R - o.extend, 0)))));
    }
  }
  const tan = (a) => mulv([-Math.sin(a), Math.cos(a)], sg); // direction of the sweep at angle a
  const e1 = polar(c, R, a1), e2 = polar(c, R, a2);
  const am = a1 + sweep / 2, mid = polar(c, R, am), str = label(d, o);
  const anchor = d.to ? add(mid, d.to) : mid;
  const ra = Math.atan2(anchor[1] - c[1], anchor[0] - c[0]), radial = [Math.cos(ra), Math.sin(ra)];
  const along = [-Math.sin(ra), Math.cos(ra)], clear = o.textGap;
  const turn = d.turn ?? o.textTurn;
  const textAt = (inline) => turn === "aligned" && !inline ? label_(o, anchor, along, str, clear, radial)
    : placedText(o, anchor, turn === "h" ? [1, 0] : turn === "perp" ? radial : along, radial, str, clear, inline);
  // inline text that would cover an end of the arc (too wide for it) sits beside the arc
  let inline = (d.pos ?? o.textPos) === "inline", t = textAt(inline);
  if (inline && R > 1e-9) {
    const tau = 2 * Math.PI, rel = ((((ra - a1) * sg) % tau) + tau) % tau, h = halfAlong(t, along) / R, n = Math.abs(sweep);
    if (covers(rel, h, 0) || covers(rel, h, n) || covers(rel - tau, h, 0) || h >= Math.PI) t = textAt(inline = false);
  }
  // inline text sits in a break in the arc, centred on the text's angle
  const arcOf = (from, sw) => {
    if (!inline || R < 1e-9) return [arc(o, c, R, from, sw)];
    const half = Math.min(halfAlong(t, along) / R, Math.PI);
    const tau = 2 * Math.PI, rel = ((((ra - from) * sg) % tau) + tau) % tau; // along the sweep from its start
    const g0 = rel - half, g1 = rel + half, n = Math.abs(sw), out = [];
    if (g0 > 1e-6) out.push(arc(o, c, R, from, Math.min(g0, n) * sg));
    if (g1 < n - 1e-6) out.push(arc(o, c, R, from + Math.max(g1, 0) * sg, (n - Math.max(g1, 0)) * sg));
    return g0 > n || g1 < 0 ? [arc(o, c, R, from, sw)] : out;
  };
  const fits = () => {
    if (!inline) return true;
    const tau = 2 * Math.PI, rel = ((((ra - a1) * sg) % tau) + tau) % tau, half = halfAlong(t, along) / R;
    return fitsBeside(o, R * Math.abs(sweep), R * (rel - half), R * (rel + half));
  };
  if (R > 1e-9 && roomInside(o, R * Math.abs(sweep)) && fits()) {
    shapes.push(...arcOf(a1, sweep), arrowhead(o, e1, mulv(tan(a1), -1)), arrowhead(o, e2, tan(a2)));
  } else if (R > 1e-9) {
    // too short: the arc runs on past both ends, arrows outside pointing in
    const out = Math.min(Math.max(2 * o.arrow, 1) / R, Math.PI / 2) * sg;
    shapes.push(...arcOf(a1 - out, sweep + 2 * out), arrowhead(o, e1, tan(a1)), arrowhead(o, e2, mulv(tan(a2), -1)));
  }
  shapes.push(t.shape);
  return {
    shapes,
    grips: [
      { key: "l1.0", p: d.l1[0], snap: true }, { key: "l1.1", p: d.l1[1], snap: true },
      { key: "l2.0", p: d.l2[0], snap: true }, { key: "l2.1", p: d.l2[1], snap: true },
      { key: "at", p: mid, snap: true }, { key: "text", p: t.centre },
    ],
  };
}

// A note's box sits this much (times the text size) clear of the ink; its bottom allows for
// descenders, so it's the same height whatever the letters.
const PAD = 0.4, DESC = 0.21;
function leader(o, d) {
  const str = label(d, o), h = o.textSize, lines = linesOf(str), n = lines.length;
  const side = d.p && d.at[0] < d.p[0] ? -1 : 1;
  const grips = [...(d.p ? [{ key: "p", p: d.p, snap: true }] : []), { key: "at", p: d.at, snap: true }];
  const arrow = () => d.p && len(sub(d.p, d.at)) > 1e-9 ? arrowhead(o, d.p, unit(sub(d.p, d.at)), o.noteArrow || o.arrowStyle) : null;
  const y = d.at[1] - 0.36 * h - ((n - 1) * LINE * h) / 2; // the last line's baseline, lines centred on at
  const words = (x, align) => text({ layer: TL(o), x, y, text: str, size: h, font: o.font, alignH: align, alignV: "baseline" });
  if (!d.box) {
    if (!d.p) return { shapes: [words(d.at[0], "left")], grips };
    const t = sideText(o, d.at, side, str);
    return { shapes: [leaderLine(o, [d.p, d.at, t.shoulder]), arrow(), t.shape], grips };
  }
  const pad = PAD * h, w = Math.max(...lines.map((l) => inkWidth(o.font, h, l)));
  const top = y + (n - 1) * LINE * h + CAP * h + pad, bottom = y - DESC * h - pad;
  const x0 = d.at[0], x1 = x0 + side * (w + 2 * pad);
  const box = polyline({ layer: o.layer, points: [[x0, bottom], [x1, bottom], [x1, top], [x0, top]], closed: true });
  // the arrowhead goes after the lines (reading back expects it there)
  return { shapes: [d.p ? line(o, d.p, d.at) : null, box, arrow(), words(x0 + side * pad, side > 0 ? "left" : "right")], grips };
}

const KINDS = { h: linear, v: linear, a: linear, d: circular, r: circular, g: angular, l: leader };
// A dimension with its own text size (size, mm) is drawn with that instead of the style's; an
// automatic text gap and landing follow it, as they follow the style's.
const sized = (o, d) => (d.size === undefined || Math.abs(d.size - o.textSize) < 1e-9 ? o
  : { ...o, textSize: d.size, textGap: o.autoGap ? 0.3 * d.size + 0.5 : o.textGap, landing: o.autoLanding ? d.size : o.landing });
// Diameters, radii and angles with their own arrowhead (roundArrow) are drawn with it throughout
// (room for arrows inside, arrows outside), as the dimensions' arrowhead is for the rest.
const kinded = (o, d) => (o.roundArrow && "drg".includes(d.type) ? { ...o, arrowStyle: o.roundArrow } : o);
const build = (o, d) => { const r = KINDS[d.type](sized(kinded(o, d), d), d); return { ...r, shapes: r.shapes.filter(Boolean) }; };

/**
 * The handles of dimension i: [{ keys, p, snap }]. Handles at the same place are merged, so that
 * dragging the vertex of a three-point angle moves both lines.
 */
export function grips(options, i) {
  const o = check({ ...DEFAULTS, ...options });
  const out = [];
  for (const g of build(o, o.dims[i]).grips) {
    const same = out.find((h) => h.snap === !!g.snap && len(sub(h.p, g.p)) < 1e-9);
    if (same) same.keys.push(g.key); else out.push({ keys: [g.key], p: g.p, snap: !!g.snap });
  }
  return out;
}

/** Would fit "auto" put linear dimension d's text outside (o: checked options)? */
export function textGoesOut(o, d) {
  if (!"hva".includes(d.type) || d.to || d.out !== undefined) return false;
  return !!build({ ...o, fit: "auto" }, d).grips.find((g) => g.key === "text").to;
}

/** Does a diameter or radius `d` draw one arrow pointing in from outside, rather than arrows on
 * the circle? A small circle does, unless `one` swaps it; a big one only with `one`. */
export function arrowOutside(options, d) {
  const o = check({ ...DEFAULTS, ...options, dims: "[]" });
  return !roomInside(kinded(o, { type: "d" }), 2 * d.r) !== (d.one === true);
}

/** Dimension i with handle `keys` (from grips) moved to p. Returns a new dimension. */
export function moveGrip(options, i, keys, p) {
  const o = check({ ...DEFAULTS, ...options });
  const d = structuredClone(o.dims[i]);
  for (const key of keys) {
    if (key === "text") {
      const g = build(o, o.dims[i]).grips.find((g) => g.key === "text");
      d.to = add(d.to ?? g.to ?? [0, 0], sub(p, g.p));
    } else if (key.includes(".")) {
      const [k, j] = key.split(".");
      d[k][Number(j)] = [...p];
    } else d[key] = [...p];
    if (key === "at") delete d.edge; // placed by hand now: no longer follows the offset
  }
  return d;
}

/** The extent [x0, y0, x1, y1] of shapes (text: estimated from its size), or null. */
export function boxOfShapes(shapes) {
  const pts = [];
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  const at = (t, x, y) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]];
  const walk = (s, m) => {
    const t = mul(m, s.transform);
    if (s.type === "Group") s.children.forEach((c) => walk(c, t));
    else if (s.type === "Path") for (const p of s.vertices) pts.push(at(t, p.x, p.y));
    else if (s.type === "Text") {
      const w = textWidth({ textSize: s.size }, s.text), h = LINE * s.size * linesOf(s.text).length;
      const x0 = s.alignH === "center" ? -w / 2 : s.alignH === "right" ? -w : 0;
      for (const [x, y] of [[x0, 0], [x0 + w, 0], [x0, h], [x0 + w, h]]) pts.push(at(t, x, y));
    }
  };
  shapes.forEach((s) => walk(s, [1, 0, 0, 1, 0, 0]));
  if (!pts.length) return null;
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
}
export const union = (a, b) => (!a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);

// ---------- the tag: which group is a dimension, and what its drawing doesn't show ----------
// Each dimension's group gets a Power Scale just under 100: 99 + N / 10000, N from 1 to 9999
// (LightBurn keeps PowerScale to 6 significant digits, so four decimals here, and drops any
// attribute it doesn't know). N says only what the lines and text can't: the kind (with its
// flags), the units and, for kinds with extension lines, the gap to the part. Everything else
// (points, text and where it was moved) is read back from the drawing.
// Under 1 % less power if the dimensions are ever on an output layer; nothing on a tool layer.
//   1-3132     kinds with extension lines: kind + 6 * (units + 2 * gap code)
//   3133-3152  kinds without: 3133 + kind + 10 * units
//   3153-9998  free, for kinds to come (one without the gap costs 2 codes, one with it 522)
//   9999       the sheet (frame and title block)
// h+edge: an Overall size width (follows Overall offset); one: arrows swapped; across: a diameter
// with its text on a leader from the centre; l: a note with a leader, t: text only; box: boxed.
const GAP_KINDS = ["h", "h+edge", "v", "v+edge", "a", "g"];
const PLAIN_KINDS = ["d", "d+one", "r", "r+one", "d+across", "d+across+one", "l", "l+box", "t", "t+box"];
const GAP_CODES = 261; // 0-20 mm in 0.1 mm steps, then to 50 mm in 0.5 mm steps
const PLAIN_AT = GAP_KINDS.length * 2 * GAP_CODES; // 3132
export const gapCode = (g) => g <= 20 ? Math.round(g * 10) : Math.min(260, 200 + Math.round((g - 20) * 2));
const gapOf = (c) => c <= 200 ? c / 10 : 20 + (c - 200) / 2;
/** The sheet's group (frame and title block) is tagged too, so it isn't read back as part of the drawing. */
export const SHEET_TAG = 9999;

const kindOf = (d) =>
  d.type === "h" || d.type === "v" ? d.type + (d.edge !== undefined ? "+edge" : "")
  : d.type === "d" ? "d" + (d.across !== undefined ? "+across" : "") + (d.one === true ? "+one" : "")
  : d.type === "r" ? "r" + (d.one === true ? "+one" : "")
  : d.type === "l" ? (d.p ? "l" : "t") + (d.box ? "+box" : "")
  : d.type;

/** The Power Scale that tags dimension d drawn with checked options o. */
export function tagFor(o, d) {
  const kind = kindOf(d), units = o.units === "in" ? 1 : 0;
  const g = GAP_KINDS.indexOf(kind);
  const n = g >= 0 ? 1 + g + GAP_KINDS.length * (units + 2 * gapCode(o.gap)) : PLAIN_AT + 1 + PLAIN_KINDS.indexOf(kind) + PLAIN_KINDS.length * units;
  return 99 + n / 10000;
}

/** A Power Scale read from a file -> { sheet: true }, or { type, edge, one, across, box, text,
 * units, gap (mm; only for kinds with extension lines) }, or null (not a tag, or a code this
 * version doesn't know). */
export function readTag(ps) {
  const v = Number(ps);
  if (!Number.isFinite(v) || v < 99.00005 || v > 99.99995) return null;
  const n = Math.round((v - 99) * 10000);
  if (Math.abs(99 + n / 10000 - v) > 2e-5) return null;
  if (n === SHEET_TAG) return { sheet: true };
  const k = n - 1;
  let kind, units, gap;
  if (k < PLAIN_AT) {
    kind = GAP_KINDS[k % GAP_KINDS.length];
    const rest = Math.floor(k / GAP_KINDS.length);
    units = rest % 2; gap = gapOf(Math.floor(rest / 2));
  } else if (k < PLAIN_AT + 2 * PLAIN_KINDS.length) {
    kind = PLAIN_KINDS[(k - PLAIN_AT) % PLAIN_KINDS.length];
    units = Math.floor((k - PLAIN_AT) / PLAIN_KINDS.length);
  } else return null;
  const [base, ...flags] = kind.split("+");
  return {
    type: base === "t" ? "l" : base, edge: flags.includes("edge"), one: flags.includes("one"), across: flags.includes("across"),
    box: flags.includes("box"), text: base === "t", units: units ? "in" : "mm", ...(gap !== undefined ? { gap } : {}),
  };
}

/**
 * Chains: where a linear dimension meets an earlier one on the same dimension line, at the same
 * point, it leaves out its own extension line there (and its tick or dot): drawn once, cut once.
 * Worked out afresh from the list, so a piece moved off the line gets its own back. Returns a copy
 * with `skip` set (at most one end each).
 */
export function shareJoints(dims) {
  const out = dims.map((d) => { if (!d || typeof d !== "object" || (d.skip === undefined && d.covered === undefined)) return d; const { skip: _s, covered: _c, ...e } = d; return e; });
  const ok = (d) => d && "hva".includes(d.type) && !d.edge && [d.p1, d.p2, d.at].every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite));
  const lineOf = (d) => { const u = d.type === "h" ? [1, 0] : d.type === "v" ? [0, 1] : unit(sub(d.p2, d.p1)), n = perp(u); return { u, c: dot(d.at, n), n }; };
  out.forEach((d, i) => {
    if (!ok(d)) return;
    const L = lineOf(d);
    for (const k of [1, 2]) {
      const p = d[`p${k}`];
      if (Math.abs(dot(sub(d.at, p), L.n)) < 1e-6) continue; // on its own line: no extension line
      const shared = out.slice(0, i).some((e) => {
        if (!ok(e)) return false;
        const M = lineOf(e);
        // in line as a chain takes it (points read from a file are in line to about 0.01 mm)
        if (Math.abs(L.u[0] * M.u[1] - L.u[1] * M.u[0]) > 1e-3 || Math.abs(M.c * dot(M.n, L.n) - L.c) > 0.01) return false;
        return [1, 2].some((j) => e.skip !== j && len(sub(e[`p${j}`], p)) < 1e-4);
      });
      if (shared) { out[i] = { ...d, skip: k }; return; }
    }
  });
  // Baselines: an extension line under another one. A parallel dimension from the same point whose
  // line is further out on the same side draws an extension line over this one's.
  out.forEach((d, i) => {
    if (!ok(d)) return;
    const L = lineOf(d);
    let covered = 0;
    for (const k of [1, 2]) {
      const p = d[`p${k}`], mine = dot(sub(d.at, p), L.n);
      if (d.skip === k || Math.abs(mine) < 1e-6) continue;
      if (out.some((e, j) => j !== i && ok(e) && Math.abs(L.u[0] * lineOf(e).u[1] - L.u[1] * lineOf(e).u[0]) <= 1e-3 && [1, 2].some((m) => {
        if (e.skip === m || len(sub(e[`p${m}`], p)) >= 1e-4) return false;
        const theirs = dot(sub(e.at, p), L.n);
        return theirs * mine > 0 && Math.abs(theirs) > Math.abs(mine) + 1e-4;
      }))) covered |= k;
    }
    if (covered) out[i] = { ...out[i], covered };
  });
  return out;
}

/** Options checked and in mm, as the drawing code uses them. Throws on bad options. */
export const checkOptions = (options = {}) => check({ ...DEFAULTS, ...options });
/** The shapes of dimension d with checked options o (see checkOptions). */
export const dimShapes = (o, d) => build(o, d).shapes;
export { CAP, LINE, PAD };

// The dimensions' groups, and the sheet around them and the part.
function build_(o) {
  const dimShapes = o.dims.map((d) => ({ ...group(build(o, d).shapes), powerScale: tagFor(o, d) }));
  const sheet = o.tb.on ? sheetShapes(o.tb, union(o.tb.box, boxOfShapes(dimShapes)) ?? [0, 0, 100, 100], o.layer, o.font) : null;
  return { dimShapes, sheet };
}

/** The sheet (frame and title block) for these options: { layout, shapes }, or null when off. */
export function sheetFor(options = {}) {
  return build_(check({ ...DEFAULTS, ...options })).sheet;
}

/** Checked options and the dimensions' shapes (one group each), for printing. Throws on bad options. */
export function dimensionShapes(options = {}) {
  const o = check({ ...DEFAULTS, ...options });
  return { o, dimShapes: o.dims.map((d) => group(build(o, d).shapes)) };
}

/**
 * The project: the dimensions (and sent title block) as the user sees them. With `inProject`, in the
 * opened project's own coordinates instead (mirrored for a project with MirrorX/MirrorY), as sent.
 */
export function makeProject(options = {}, { inProject = false } = {}) {
  const o = check({ ...DEFAULTS, ...options });
  const p = project();
  p.layers.push(layer(o.layer)); // Tool for T1/T2, Line otherwise (the writer picks); import keeps only the number
  // arrowheads and text on layers of their own: Fill (filled when engraved), or Tool for T1/T2
  for (const l of new Set([AL(o), TL(o)])) if (l !== o.layer) p.layers.push(layer(l, l >= 30 ? {} : { type: "Scan" }));
  const { dimShapes, sheet } = build_(o);
  p.shapes.push(...dimShapes);
  if (sheet && o.tb.send) p.shapes.push({ ...group(sheet.shapes), powerScale: 99 + SHEET_TAG / 10000 });
  // Dimit Sans as letter paths in the file (the page draws them as text: sans.js sansShape); before
  // mirroring, so a mirrored project's letters are mirrored back and show upright, as text does
  if (inProject) p.shapes = p.shapes.map(sansText_);
  if (inProject && o.mirror) p.shapes = p.shapes.map(mirrored(o.mirror));
  if (isShx(o.font)) p.shapes = p.shapes.map(shxText);
  return p;
}

// A project saved for a device whose origin is on the right (MirrorX) or at the back (MirrorY)
// keeps its coordinates but is shown mirrored, and LightBurn draws its text upright anyway. The
// dimensions are laid out as the user sees them; this turns them into the project's coordinates:
// shapes mirrored (S·T), each text at its mirrored anchor with its rotation negated per mirrored
// axis and the same alignment (S·T·S), and a group's own transform conjugated (S·G·S), which
// leaves the same rules for what's inside it.
const mirrored = (axes) => {
  const S = [axes.includes("x") ? -1 : 1, 0, 0, axes.includes("y") ? -1 : 1, 0, 0];
  const conj = (shape) => shape.type === "Group"
    ? { ...shape, transform: multiply(multiply(S, shape.transform), S), children: shape.children.map(conj) }
    : shape.type === "Text" ? { ...shape, transform: multiply(multiply(S, shape.transform), S) }
    : { ...shape, transform: multiply(S, shape.transform) };
  return conj;
};

// SHX (single-line) fonts come from the user's SHX folder in LightBurn's settings. The tool names
// one by its file name ("ISO.shx"); the file names it without ".shx", with FontFlags="2". Their
// capitals are the full font size tall, an outline font's about 0.72 of it, so the file's size is
// scaled to make the text the size it's drawn here. read.js undoes both.
export { SHX_SCALE };
export const isShx = (font) => /\.shx$/i.test(String(font ?? "").trim());
const shxText = (s) => s.type === "Group" ? { ...s, children: s.children.map(shxText) }
  : s.type === "Text" && isShx(s.font) ? { ...s, font: s.font.trim().replace(/\.shx$/i, ""), shx: true, size: s.size * SHX_SCALE }
  : s;

// Dimit Sans (sans.js) is written as paths: each text a group of letter paths, placed as the text.
const sansText_ = (s) => s.type === "Group" ? { ...s, children: s.children.map(sansText_) }
  : s.type === "Text" && isSans(s.font) ? sansGroup(s) : s;

/** The file to hand over. Throws if there's nothing to send or it fails the static check. */
export function makeFile(options = {}) {
  const p = makeProject(options, { inProject: true });
  if (!p.shapes.length) throw new Error("Add a dimension first (or turn on Send title block to LightBurn).");
  const file = toLbrn2(p);
  const { errors } = validate(file);
  if (errors.length) throw new Error("generated file is invalid: " + errors.join("; "));
  return file;
}
