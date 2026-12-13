// The drawing sheet: a frame at a paper size and a title block, laid out around the part. No DOM,
// so the page's preview, the file sent to LightBurn and a printout all use the same geometry.
//
// Paper coordinates are mm on the paper, (0, 0) at the lower left, y up. The sheet is placed in the
// drawing at a scale: a point p on the paper is at origin + p / scale in the drawing, so the part
// keeps its true size and the frame and title block grow (at 1:2 they are twice the paper size).

import { polyline, text } from "./lib/build.js";

export const PAGES = {
  A4L: { w: 297, h: 210, name: "A4 landscape" }, A4P: { w: 210, h: 297, name: "A4 portrait" },
  A3L: { w: 420, h: 297, name: "A3 landscape" }, A3P: { w: 297, h: 420, name: "A3 portrait" },
  LetterL: { w: 279.4, h: 215.9, name: "Letter landscape" }, LetterP: { w: 215.9, h: 279.4, name: "Letter portrait" },
};

// The fields a title block can show, in the order the page lists them.
export const FIELDS = [
  { key: "part", label: "Part name" },
  { key: "material", label: "Material" },
  { key: "thickness", label: "Thickness" },
  { key: "qty", label: "Quantity" },
  { key: "scale", label: "Scale" },        // worked out: the largest standard scale that fits
  { key: "units", label: "Units" },
  { key: "drawnBy", label: "Drawn by" },
  { key: "date", label: "Date" },
  { key: "rev", label: "Revision" },
  { key: "tolerance", label: "Tolerance" },
  { key: "file", label: "File" },
  { key: "company", label: "Company" },
  { key: "logo", label: "Logo" },
  { key: "notes", label: "Notes" },
];
const LABEL = Object.fromEntries(FIELDS.map((f) => [f.key, f.label]));

// Templates: rows from top to bottom, each a list of [field, width weight]. A row's height is in
// paper mm; "auto" grows with the text (notes). Hidden fields drop out and the rest of their row
// shares the width; a row left empty disappears. width: block width in mm, or "full".
export const TEMPLATES = {
  classic: {
    name: "Classic (bottom right)", width: 180,
    rows: [
      { h: "auto", cells: [["notes", 1]] },
      { h: 14, cells: [["logo", 30], ["company", 60], ["part", 90]] },
      { h: 9, cells: [["material", 70], ["thickness", 30], ["qty", 25], ["scale", 25], ["units", 30]] },
      { h: 9, cells: [["drawnBy", 45], ["date", 40], ["rev", 25], ["tolerance", 70]] },
      { h: 8, cells: [["file", 1]] },
    ],
  },
  strip: {
    name: "Strip (full width)", width: "full",
    rows: [
      { h: "auto", cells: [["notes", 1]] },
      { h: 13, cells: [["logo", 25], ["part", 70], ["material", 50], ["thickness", 22], ["qty", 16], ["scale", 18], ["units", 15], ["rev", 15]] },
      { h: 8, cells: [["company", 50], ["drawnBy", 35], ["date", 30], ["tolerance", 45], ["file", 70]] },
    ],
  },
  simple: {
    name: "Simple (small)", width: 100,
    rows: [
      { h: "auto", cells: [["notes", 1]] },
      { h: 10, cells: [["logo", 25], ["company", 75]] },
      { h: 12, cells: [["part", 1]] },
      { h: 8, cells: [["material", 65], ["thickness", 35]] },
      { h: 8, cells: [["scale", 30], ["units", 25], ["date", 45]] },
    ],
  },
};
const BIG = new Set(["part"]);

export const TB_DEFAULTS = {
  on: false,          // use a title block at all
  send: false,        // also send the frame and title block to LightBurn
  template: "classic",
  page: "A4L",
  hide: [],           // fields the user took out
  logo: false,        // whether there is a logo (the image itself stays in the page)
  values: { units: "mm", qty: "1" },
  box: null,          // the part's extent [x0, y0, x1, y1] in the drawing, from the page
};

// Standard scales, largest first (paper mm per drawing mm).
export const SCALES = [10, 5, 2, 1, 1 / 2, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100];
export const scaleLabel = (s) => (s >= 1 ? `${Math.round(s)}:1` : `1:${Math.round(1 / s)}`);

const MARGIN = 10, PAD = 8, LABEL_SIZE = 1.8, CAP = 0.72, LINE = 1.115, CHAR_W = 0.55;
const linesOf = (s) => String(s ?? "").split(/\r?\n/);

/** Check and complete a title block setting (an object or its JSON). Throws on nonsense. */
export function checkTitleBlock(tb) {
  if (typeof tb === "string") {
    try { tb = JSON.parse(tb || "{}"); } catch { throw new Error("the title block settings aren't valid JSON"); }
  }
  if (!tb || typeof tb !== "object") throw new Error("the title block settings must be an object");
  const o = { ...TB_DEFAULTS, ...tb, values: { ...TB_DEFAULTS.values, ...(tb.values ?? {}) } };
  if (!TEMPLATES[o.template]) throw new Error(`unknown title block template ${JSON.stringify(o.template)}`);
  if (!PAGES[o.page]) throw new Error(`unknown page size ${JSON.stringify(o.page)}`);
  if (!Array.isArray(o.hide)) throw new Error("hide must be a list of fields");
  if (o.box !== null && !(Array.isArray(o.box) && o.box.length === 4 && o.box.every(Number.isFinite))) throw new Error("box must be [x0, y0, x1, y1]");
  for (const [k, v] of Object.entries(o.values)) if (typeof v !== "string" || v.length > 2000) throw new Error(`title block ${k} must be text`);
  return o;
}

/**
 * Lay out the sheet around `box` (the extent of the part and its dimensions, in the drawing).
 * Returns { W, H, scale, origin, toWorld, frame, lines, cells, logo } in paper mm.
 *   cells: [{ key, label, value, x, y, w, h, size }]  (text to write; size is the value's font size)
 *   lines: [[a, b], ...]                           (frame and title block rules)
 *   logo:  { x, y, w, h } or null                  (where the logo goes)
 */
export function layoutSheet(tbIn, box) {
  const tb = checkTitleBlock(tbIn);
  const { w: W, h: H } = PAGES[tb.page], tpl = TEMPLATES[tb.template];
  const hidden = new Set(tb.hide), values = tb.values;
  const shown = (k) => !hidden.has(k) && (k !== "logo" || tb.logo) && (k !== "notes" || (values.notes ?? "").trim());
  const inner = [MARGIN, MARGIN, W - MARGIN, H - MARGIN];
  const bw = tpl.width === "full" ? inner[2] - inner[0] : Math.min(tpl.width, inner[2] - inner[0]);

  // rows, bottom-up from the frame's lower right corner
  const rows = tpl.rows.map((r) => ({ ...r, cells: r.cells.filter(([k]) => shown(k)) })).filter((r) => r.cells.length);
  const heights = rows.map((r) => (r.h === "auto" ? Math.max(9, 4 + LABEL_SIZE + linesOf(values.notes).length * LINE * 2.8) : r.h));
  const blockH = heights.reduce((a, b) => a + b, 0);

  // scale: the largest standard one at which the drawing fits above the block
  const area = [inner[0], inner[1] + blockH, inner[2], inner[3]];
  const aw = area[2] - area[0] - 2 * PAD, ah = area[3] - area[1] - 2 * PAD;
  const bx = box ?? [0, 0, 0, 0], dw = Math.max(bx[2] - bx[0], 1e-6), dh = Math.max(bx[3] - bx[1], 1e-6);
  const scale = SCALES.find((s) => dw * s <= aw && dh * s <= ah) ?? SCALES.at(-1);
  const cp = [(area[0] + area[2]) / 2, (area[1] + area[3]) / 2], cw = [(bx[0] + bx[2]) / 2, (bx[1] + bx[3]) / 2];
  const origin = [cw[0] - cp[0] / scale, cw[1] - cp[1] / scale];
  const toWorld = (p) => [origin[0] + p[0] / scale, origin[1] + p[1] / scale];

  const lines = [];
  const rect = (x0, y0, x1, y1) => lines.push([[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]);
  rect(...inner);
  const cells = [];
  let logo = null;
  if (rows.length) {
    const x0 = inner[2] - bw;
    rect(x0, inner[1], inner[2], inner[1] + blockH);
    let top = inner[1] + blockH;
    rows.forEach((r, i) => {
      const h = heights[i], y = top - h;
      if (i) lines.push([[x0, top], [inner[2], top]]);
      const total = r.cells.reduce((a, [, wt]) => a + wt, 0);
      let x = x0;
      r.cells.forEach(([key, wt], j) => {
        const w = (bw * wt) / total;
        if (j) lines.push([[x, y], [x, top]]);
        if (key === "logo") logo = { x: x + 1.5, y: y + 1.5, w: w - 3, h: h - 3 };
        else {
          const value = key === "scale" ? scaleLabel(scale) : values[key] ?? "";
          const ls = linesOf(value), n = ls.length;
          let size = BIG.has(key) ? 5 : 3.2;
          const longest = Math.max(1, ...ls.map((l) => l.length));
          size = Math.min(size, (w - 2.4) / (CHAR_W * longest), (h - 3 - LABEL_SIZE * CAP - 1) / (CAP + (n - 1) * LINE));
          cells.push({ key, label: LABEL[key], value, x, y, w, h, size: Math.max(size, 1) });
        }
        x += w;
      });
      top = y;
    });
  }
  return { W, H, scale, origin, toWorld, frame: inner, lines, cells, logo, blockH };
}

/** The sheet as LightBurn shapes in drawing coordinates: frame and title block lines and text. */
export function sheetShapes(tbIn, box, layerIndex, font) {
  const L = layoutSheet(tbIn, box), k = 1 / L.scale, P = L.toWorld;
  const shapes = L.lines.map(([a, b]) => polyline({ layer: layerIndex, points: [P(a), P(b)] }));
  for (const c of L.cells) {
    const lp = P([c.x + 1.2, c.y + c.h - 1.2 - LABEL_SIZE * CAP]);
    shapes.push(text({ layer: layerIndex, x: lp[0], y: lp[1], text: c.label, size: LABEL_SIZE * k, font, alignH: "left", alignV: "baseline" }));
    if (c.value.trim()) {
      const vp = P([c.x + 1.2, c.y + 1.8]);
      shapes.push(text({ layer: layerIndex, x: vp[0], y: vp[1], text: c.value, size: c.size * k, font, alignH: "left", alignV: "baseline" }));
    }
  }
  return { layout: L, shapes };
}
