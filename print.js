// The printable sheet as a PDF: the part, its dimensions and the title block, at the sheet's scale.
// With the title block off, the drawing goes on whichever orientation of the chosen page size
// gives the larger scale, inside a plain frame.

import { PdfPage } from "./pdf.js";
import { LAYER_COLOURS, boxOfShapes, dimensionShapes, union } from "./tool.js";
import { shxShape } from "./shx.js";
import { sansShape } from "./sans.js";
import { FIELDS, PAGES, layoutSheet, sheetShapes } from "./titleblock.js";

const LINE = { part: 0.35, text: 0.18, dims: 0.18, sheet: 0.25, frame: 0.5 };
const mul = (m, k) => [m[0] * k[0] + m[2] * k[1], m[1] * k[0] + m[3] * k[1], m[0] * k[2] + m[2] * k[3], m[1] * k[2] + m[3] * k[3], m[0] * k[4] + m[2] * k[5] + m[4], m[1] * k[4] + m[3] * k[5] + m[5]];
// A layer's colour for paper: as LightBurn shows it, but light colours (yellow, light cyan, light
// grey) darkened until they read on white.
export function paperColour(layer) {
  const hex = LAYER_COLOURS[layer] ?? "#000000", c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const Y = 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const k = Y > 0.3 ? (0.3 / Y) ** (1 / 2.2) : 1;
  return c.map((v) => v * k);
}
const at = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** The sheet settings used for printing, from the options' title block. */
export function printSheet(tb, box) {
  if (tb.on) return { tb, layout: layoutSheet(tb, box) };
  // no title block: a frame only, on the orientation that gives the larger scale
  const base = PAGES[tb.page] ? tb.page.replace(/[LP]$/, "") : "A4";
  const bare = (page) => ({ ...tb, on: true, page, hide: FIELDS.map((f) => f.key), logo: false, values: {} });
  const [l, p] = [bare(base + "L"), bare(base + "P")];
  const sl = layoutSheet(l, box), sp = layoutSheet(p, box);
  return sp.scale > sl.scale ? { tb: p, layout: sp } : { tb: l, layout: sl };
}

/**
 * The PDF's bytes.
 *   options: the tool's options (as makeProject takes them)
 *   drawing: readDrawing()'s result, or null
 *   logo:    { bytes, wpx, hpx } (a JPEG) or null
 *   colour:  true: the part and the dimensions in their layers' colours; false: all black
 * Returns { bytes, layout } (layout: the sheet, for the scale and page). Throws on bad options or
 * when there is nothing to print.
 */
export function makePdf(options, drawing, logo = null, { colour = false } = {}) {
  const { o, dimShapes } = dimensionShapes(options);
  const box = union(drawing?.box ?? null, boxOfShapes(dimShapes));
  if (!box) throw new Error("Open a project or add a dimension first.");
  const { tb, layout: L } = printSheet(o.tb, box);
  const sheet = sheetShapes(tb, box, o.layer, o.font).shapes;
  // world (drawing mm) -> paper mm
  const M = [L.scale, 0, 0, L.scale, -L.origin[0] * L.scale, -L.origin[1] * L.scale];
  const pg = new PdfPage(L.W, L.H);
  const seg = (s, m) => ({ a: at(m, ...s.a), b: at(m, ...s.b), ...(s.c0 ? { c0: at(m, ...s.c0), c1: at(m, ...s.c1) } : {}) });

  // tool.js shapes (groups, paths, text) -> PDF
  // onLayer: called with each path's or text's layer before it's drawn (dimensions: their colour)
  const shape = (s, m, onLayer) => {
    const t = mul(m, s.transform);
    if (s.type === "Group") return s.children.forEach((c) => shape(c, t, onLayer));
    onLayer?.(s.layer);
    if (s.type === "Path") {
      const v = s.vertices;
      const segs = s.segments.map((g) => ({
        a: at(t, v[g.from].x, v[g.from].y), b: at(t, v[g.to].x, v[g.to].y),
        ...(g.kind === "bezier" ? { c0: at(t, v[g.from].c0.x, v[g.from].c0.y), c1: at(t, v[g.to].c1.x, v[g.to].c1.y) } : {}),
      }));
      const closed = s.segments.length > 2 && s.segments.at(-1).to === s.segments[0].from;
      // arrowheads and dots are filled; a note's box (four straight sides) is an outline
      pg.path(segs, { fill: closed && !(s.segments.length === 4 && s.segments.every((g) => g.kind !== "bezier")) });
    } else if (s.type === "Text" && (sansShape(s) || shxShape(s))) {
      // Dimit Sans, or a checked SHX font: its strokes, as LightBurn draws them
      const T = sansShape(s) ?? shxShape(s);
      pg.path(T.strokes.flatMap((st) => st.slice(1).map((p, i) => ({ a: at(t, ...st[i]), b: at(t, ...p) }))), { fill: !!T.filled });
    } else if (s.type === "Text") pg.text(s.text, s.size, t, s.alignH ?? "left");
  };

  // the drawing, clipped to the frame (at the smallest scale a big part can still overflow it)
  const [fx0, fy0, fx1, fy1] = L.frame;
  pg.save().clip(fx0, fy0, fx1, fy1);
  for (const it of drawing?.items ?? []) {
    const text = [...it.segs.filter((s) => s.text), ...it.texts];
    if (colour) {
      // one path per layer, in that layer's colour (a group can hold several)
      const byLayer = (list) => list.reduce((m, s) => m.set(s.layer, [...(m.get(s.layer) ?? []), s]), new Map());
      for (const [l, list] of byLayer(it.segs.filter((s) => !s.text))) pg.style(LINE.part, paperColour(l)).path(list.map((s) => seg(s, M)));
      for (const [l, list] of byLayer(text)) pg.style(LINE.text, paperColour(l)).path(list.map((s) => seg(s, M)));
      continue;
    }
    pg.style(LINE.part).path(it.segs.filter((s) => !s.text).map((s) => seg(s, M)));
    if (text.length) pg.style(LINE.text, 0.4).path(text.map((s) => seg(s, M)));
  }
  // each in its layer's colour (arrowheads and text may have layers of their own)
  let last = null;
  const dimLayer = (l) => { if (l !== last) pg.style(LINE.dims, colour ? paperColour(l ?? o.layer) : 0); last = l; };
  dimLayer(o.layer);
  for (const s of dimShapes) shape(s, M, dimLayer);
  pg.restore();

  // frame and title block
  pg.style(LINE.sheet);
  for (const s of sheet) shape(s, M);
  pg.style(LINE.frame).path([{ a: [fx0, fy0], b: [fx1, fy0] }, { a: [fx1, fy0], b: [fx1, fy1] }, { a: [fx1, fy1], b: [fx0, fy1] }, { a: [fx0, fy1], b: [fx0, fy0] }], { close: true });
  if (L.logo && logo) {
    const k = Math.min(L.logo.w / logo.wpx, L.logo.h / logo.hpx), w = logo.wpx * k, h = logo.hpx * k;
    pg.jpeg(logo.bytes, logo.wpx, logo.hpx, L.logo.x + (L.logo.w - w) / 2, L.logo.y + (L.logo.h - h) / 2, w, h);
  }
  return { bytes: pg.toBytes(tb.values?.part || ""), layout: L };
}
