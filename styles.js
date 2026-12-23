// Named dimension styles: built-in ones and the user's own (kept in this browser).
// A style holds the style fields with every length in mm, whatever units it shows.

import { UNITS, ARROW_STYLES, NUMBERS, FRACS, MARKS, SEPS, ZEROS, CENTRES, FITS, ROUNDS } from "./tool.js";

export const LENGTHS = ["textSize", "arrow", "gap", "extend", "offset", "centreSize", "dimExtend", "extFixed"];
// lengths that may be "" (automatic): the text gap (0.3 × the text size + 0.5 mm) and a leader's
// landing (the text size)
export const AUTO_LENGTHS = ["textGap", "landing"];
export const autoLength = (k, st) => (k === "textGap" ? 0.3 * st.textSize + 0.5 : st.textSize);
const OTHERS = ["units", "font", "textTurn", "textPos", "arrowStyle", "noteArrow", "sep", "zeros", "angleDecimals", "centre", "fit"];
export const STYLE_KEYS = [...OTHERS, "decimals", "round", "scale", "numbers", "frac", "mark", ...LENGTHS, ...AUTO_LENGTHS];

const inch = (v) => v * 25.4;
const base = {
  units: "mm", scale: 1, numbers: "decimal", frac: 16, mark: "", sep: ".", zeros: "", font: "Arial", decimals: 1, angleDecimals: 1,
  textTurn: "aligned", textPos: "above", arrowStyle: "arrow", textSize: 5, arrow: 3, gap: 2, extend: 2, offset: 5, centre: "mark", centreSize: 2.5, fit: "auto",
  textGap: "", landing: "", noteArrow: "", dimExtend: 0, extFixed: 0, round: 0,
};

export const BUILT_IN = [
  { id: "dimit", name: "Dimit", note: "mm, text along the line", style: base },
  // ISO 129-1 / ISO 3098: 3.5 mm text along the line, just above it; extension lines about 8 line
  // widths past the dimension line (2 mm); 30° filled arrowheads; decimal comma, no zeros that say nothing (12 / 12,5)
  { id: "iso", name: "ISO (decimal comma)", note: "mm, 12,5", style: { ...base, sep: ",", zeros: "trail", decimals: 2, angleDecimals: 1, textSize: 3.5, textGap: 1, arrowStyle: "arrow30", arrow: 3, gap: 1, extend: 2, offset: 8, centreSize: 1.5 } },
  // ASME Y14.5 / Y14.2: 3 mm text, level and in a break in the line; arrows 3:1; 1.5 mm gap,
  // 3 mm overshoot, first line 10 mm out; mm without trailing zeros (12 / 12.5)
  { id: "asme", name: "ASME (level text in the line)", note: "mm, 12.5", style: { ...base, zeros: "trail", decimals: 2, angleDecimals: 1, textSize: 3, textTurn: "h", textPos: "inline", gap: 1.5, extend: 3, offset: 10, centreSize: 1.5 } },
  // inch decimals as ASME writes them: no zero before the point (.500); 1/8" text and arrows,
  // 1/16" gap, 1/8" overshoot, first line 3/8" out
  { id: "inch", name: "Inches", note: "3 decimals, .500", style: { ...base, units: "in", zeros: "lead", decimals: 3, angleDecimals: 1, textSize: inch(0.125), arrow: inch(0.125), gap: inch(0.0625), extend: inch(0.125), offset: inch(0.375), centreSize: inch(0.09) } },
  // shop drawings: fractions with the inch mark, the same sizes as Inches
  { id: "wood", name: "Woodwork (fractions)", note: 'inches to 1/16"', style: { ...base, units: "in", numbers: "frac", frac: 16, mark: "sym", decimals: 0, angleDecimals: 0, textSize: inch(0.125), arrow: inch(0.125), gap: inch(0.0625), extend: inch(0.125), offset: inch(0.375), centreSize: inch(0.08) } },
  // metric building drawings: 45° ticks (ISO 129-1 allows oblique strokes), 3.5 mm text above the
  // line, whole mm, the dimension line run on past the extension lines
  { id: "ticks", name: "Ticks", note: "architect's ticks, whole mm", style: { ...base, arrowStyle: "tick", decimals: 0, angleDecimals: 0, textSize: 3.5, arrow: 3, dimExtend: 2 } },
  { id: "small", name: "Small, for engraving", note: "3 mm text, dots", style: { ...base, arrowStyle: "dot", textSize: 3, arrow: 1.2, gap: 1, extend: 1, offset: 4, decimals: 0, angleDecimals: 0, centreSize: 1 } },
  // architects' plans (US National CAD Standard): 1/8" ticks and text above the line, 1/16" gap,
  // 1/8" overshoot and run-on, extension lines of one length (clear of the drawing), feet and
  // inches to 1/16" (the finest the standard uses; plans of whole rooms often round to 1/4")
  { id: "arch", name: "Architectural", note: "ticks, ft-in to 1/16\"", style: { ...base, units: "in", numbers: "ftin", frac: 16, decimals: 0, angleDecimals: 0, arrowStyle: "tick", textSize: inch(0.125), arrow: inch(0.125), gap: inch(0.0625), extend: inch(0.125), offset: inch(0.375), centreSize: inch(0.06), textGap: inch(0.0625), dimExtend: inch(0.125), extFixed: inch(0.375) } },
  ...[["ho", "HO", 304.8 / 3.5, "1:87.1"], ["n", "N", 160, "1:160"], ["o", "O", 48, "1:48"]].map(([id, nm, scale, ratio]) => ({
    id, name: `${nm} model plans ${ratio}`, note: "scale feet and inches",
    style: { ...base, units: "in", numbers: "ftin", frac: 1, scale, decimals: 0, angleDecimals: 0, arrowStyle: "tick", textSize: inch(0.12), arrow: inch(0.08), gap: inch(0.04), extend: inch(0.06), offset: inch(0.2), centreSize: inch(0.06) },
  })),
];

const MINE_KEY = "dimit-my-styles";

/** The user's own styles: [{ id, name, style }]. */
export function loadMine() {
  try {
    const list = JSON.parse(localStorage.getItem(MINE_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((s) => s && typeof s.name === "string" && s.style).map((s) => ({ ...s, style: clean(s.style) })) : [];
  } catch { return []; }
}
export function saveMine(list) {
  try { localStorage.setItem(MINE_KEY, JSON.stringify(list.map(({ id, name, style }) => ({ id, name, style })))); } catch { /* not kept */ }
}

/** Keeps only known fields with sensible values; anything else takes the base style's value. */
export function clean(st) {
  const out = { ...base };
  if (UNITS[st?.units]) out.units = st.units;
  if (typeof st?.font === "string" && st.font.trim()) out.font = st.font.trim().slice(0, 60);
  if (Number.isInteger(st?.decimals) && st.decimals >= 0 && st.decimals <= 4) out.decimals = st.decimals;
  if (ROUNDS.includes(Number(st?.round))) out.round = Number(st.round);
  if (Number.isFinite(st?.scale) && st.scale >= 0.01 && st.scale <= 10000) out.scale = st.scale;
  if (out.units === "in" && NUMBERS.includes(st?.numbers)) out.numbers = st.numbers;
  if (FRACS.includes(st?.frac)) out.frac = st.frac;
  if (MARKS.includes(st?.mark)) out.mark = st.mark;
  if (SEPS.includes(st?.sep)) out.sep = st.sep;
  if (ZEROS.includes(st?.zeros)) out.zeros = st.zeros;
  // a style saved before angles had their own decimals: they showed the lengths' decimals
  const ad = st?.angleDecimals ?? (out.numbers === "decimal" ? st?.decimals : undefined);
  if (Number.isInteger(ad) && ad >= 0 && ad <= 4) out.angleDecimals = ad;
  if (CENTRES.includes(st?.centre)) out.centre = st.centre;
  if (FITS.includes(st?.fit)) out.fit = st.fit;
  if (st?.textTurn === "aligned" || st?.textTurn === "h") out.textTurn = st.textTurn;
  if (st?.textPos === "above" || st?.textPos === "inline") out.textPos = st.textPos;
  if (ARROW_STYLES[st?.arrowStyle]) out.arrowStyle = st.arrowStyle;
  if (st?.noteArrow === "" || ARROW_STYLES[st?.noteArrow]) out.noteArrow = st.noteArrow;
  for (const k of LENGTHS) if (Number.isFinite(st?.[k]) && st[k] >= 0 && st[k] <= 1000) out[k] = st[k];
  for (const k of AUTO_LENGTHS) if (st?.[k] === "" || (Number.isFinite(st?.[k]) && st[k] >= 0 && st[k] <= 100)) out[k] = st[k];
  return out;
}

/** Two styles are the same if every field matches (lengths within 0.003 mm, a 4-decimal inch).
 * A style missing a field has the base style's value (styles saved before the field existed).
 * Inch styles keep round inch lengths: the page and reading back keep 4 decimals of the units. */
// Fields the number format doesn't use don't count: decimals for fractions and feet-inches, the
// rounding for decimals, the mark for feet-inches (always ' and ").
export function sameStyle(a, b) {
  a = { ...base, ...a }; b = { ...base, ...b };
  const numbers = a.numbers ?? "decimal";
  if (numbers !== (b.numbers ?? "decimal")) return false;
  if (numbers === "decimal" ? Number(a.decimals) !== Number(b.decimals) || Number(a.round || 0) !== Number(b.round || 0) : Number(a.frac) !== Number(b.frac)) return false;
  if (numbers !== "ftin" && (a.mark ?? "") !== (b.mark ?? "")) return false;
  if (Math.abs(Number(a.scale ?? 1) - Number(b.scale ?? 1)) > 1e-6 * Number(a.scale ?? 1)) return false;
  // the mark's size counts only when there's a mark
  // an automatic length is the same as that length written out
  const auto = (st, k) => (st[k] === "" || st[k] == null ? autoLength(k, st) : Number(st[k]));
  return OTHERS.every((k) => String(a[k]) === String(b[k])) && LENGTHS.every((k) => (k === "centreSize" && !a.centre) || Math.abs(a[k] - b[k]) < 0.003)
    && AUTO_LENGTHS.every((k) => Math.abs(auto(a, k) - auto(b, k)) < 0.003);
}

/** Every style the list offers, built-in first. */
export const allStyles = (mine) => [...BUILT_IN.map((s) => ({ ...s, builtIn: true })), ...mine];

/** The first listed style equal to `st`, or null. */
export const findStyle = (mine, st) => allStyles(mine).find((s) => sameStyle(s.style, st)) ?? null;

export const newId = () => "my-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
