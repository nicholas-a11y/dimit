// The picture for a style link's card: the example part dimensioned in the style, drawn by the
// page's own code. 4:3 and with no words of its own: forums (Discourse) and chat apps show it as
// a small thumbnail beside the link's title and description, so lines are thick enough to read
// there. Returns SVG text; the Worker turns it into a PNG.

import { DEFAULTS, UNITS, makeProject, boxOfShapes, union } from "../tool.js";
import { paperColour } from "../print.js";
import { LENGTHS, AUTO_LENGTHS } from "../styles.js";
import { readDrawing } from "../read.js";
import { exampleFor } from "../examples.js";
import { TB_DEFAULTS } from "../titleblock.js";
import { sansFace } from "../sans.js";

export const W = 600, H = 450;
const FONT = "Arimo"; // the Worker's font: Arial's widths, free to use
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const f = (v) => +v.toFixed(3);
const segD = (segs) => segs.map((g) => `M${f(g.a[0])} ${f(g.a[1])}` + (g.c0 ? `C${f(g.c0[0])} ${f(g.c0[1])} ${f(g.c1[0])} ${f(g.c1[1])} ${f(g.b[0])} ${f(g.b[1])}` : `L${f(g.b[0])} ${f(g.b[1])}`)).join("");

const parts = new Map(); // .lbrn2 text -> the drawing read from it

// A dimension's shapes as SVG (mm, y up), each part in its layer's colour; sw: line width in mm.
function shapesSvg(shapes, sw) {
  let out = "";
  const walk = (s, m) => {
    const t = mul(m, s.transform);
    if (s.type === "Group") return s.children.forEach((c) => walk(c, t));
    const col = "rgb(" + paperColour(s.layer ?? 0).map((v) => Math.round(v * 255)).join(",") + ")";
    if (s.type === "Path") {
      const P = (p) => [t[0] * p.x + t[2] * p.y + t[4], t[1] * p.x + t[3] * p.y + t[5]].map(f);
      const closed = s.segments.length > 2 && s.segments.at(-1).to === s.segments[0].from;
      const d = "M" + s.segments.map((g, i) => (i ? "" : P(s.vertices[g.from]).join(" ")) +
        (g.kind === "bezier" ? `C${P(s.vertices[g.from].c0).join(" ")} ${P(s.vertices[g.to].c1).join(" ")} ${P(s.vertices[g.to]).join(" ")}` : `L${P(s.vertices[g.to]).join(" ")}`)).join("") + (closed ? "Z" : "");
      const box = closed && s.segments.length === 4 && s.segments.every((g) => g.kind !== "bezier");
      out += `<path d="${d}" fill="${closed && !box ? col : "none"}" stroke="${col}" stroke-width="${f(sw)}" stroke-linejoin="round"/>`;
    } else if (s.type === "Text") {
      const tm = mul(t, [1, 0, 0, -1, 0, 0]).map((v) => +v.toFixed(4)), lines = s.text.split(/\r?\n/);
      out += `<text transform="matrix(${tm.join(" ")})" font-size="${s.size}" font-family="${FONT}" fill="${col}" text-anchor="${{ left: "start", center: "middle", right: "end" }[s.alignH ?? "left"]}">` +
        lines.map((l, i) => `<tspan x="0" y="${f(-(lines.length - 1 - i) * 1.115 * s.size)}">${esc(l)}</tspan>`).join("") + "</text>";
    }
  };
  shapes.forEach((s) => walk(s, [1, 0, 0, 1, 0, 0]));
  return out;
}

/** The card's SVG for a style (lengths in mm, as styles.js keeps them). */
export function cardSvg(style) {
  const ex = exampleFor(style);
  if (!parts.has(ex.file)) parts.set(ex.file, readDrawing(ex.file));
  const part = parts.get(ex.file);
  const U = UNITS[style.units] ?? 1, o = { ...DEFAULTS, ...style, dims: JSON.stringify(ex.dims), tb: JSON.stringify(TB_DEFAULTS) };
  for (const k of [...LENGTHS, ...AUTO_LENGTHS]) if (typeof style[k] === "number") o[k] = style[k] / U;
  // every text is drawn in Arimo here; Dimit Sans Filled would need its outlines, which the Worker doesn't load
  if (sansFace(o.font)?.filled) o.font = "Arial";
  let shapes = [];
  try { shapes = makeProject(o).shapes; } catch { /* a style that can't draw: the part alone */ }
  const b = union(part.box, shapes.length ? boxOfShapes(shapes) : null);
  // the drawing as large as fits, centred
  const m = 20, k = Math.min((W - 2 * m) / (b[2] - b[0]), (H - 2 * m) / (b[3] - b[1]));
  const ox = W / 2 - k * (b[0] + b[2]) / 2, oy = H / 2 + k * (b[1] + b[3]) / 2;
  const partPaths = part.items.map((it) => `<path d="${segD(it.segs)}" fill="none" stroke="#14110f" stroke-width="${f(6 / k)}" stroke-linejoin="round"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<rect width="${W}" height="${H}" fill="#ffffff"/>
<g transform="matrix(${f(k)} 0 0 ${f(-k)} ${f(ox)} ${f(oy)})">${partPaths}${shapesSvg(shapes, 4 / k)}</g>
</svg>`;
}
