// SHX fonts: the single-line fonts of AutoCAD, which LightBurn draws from its SHX Font Path. The page
// reads the .shx files the user picks, so it can draw their text as LightBurn will.
//
// A file is a text header ("AutoCAD-86 shapes 1.0", "… unifont 1.0", "… bigfont 1.0") ended by
// \r\n\x1a, then shape definitions. Each shape is a byte program for a pen: vectors (length in the
// high nibble, one of 16 directions in the low), pen up/down, scale, a position stack, displacements,
// arcs and subshapes. Shape 0 (or the unifont's header) holds the font's height above and below the
// baseline. Big fonts (Asian extensions, used beside a main font) are not read.

const DIRS = [[1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [-0.5, 1], [-1, 1], [-1, 0.5],
  [-1, 0], [-1, -0.5], [-1, -1], [-0.5, -1], [0, -1], [0.5, -1], [1, -1], [1, -0.5]];
const s8 = (v) => (v > 127 ? v - 256 : v);

/** Read an SHX file. Returns { kind, name, above, below, glyphs: Map(code → bytes) }; throws if it isn't one it can read. */
export function parseShx(data) {
  const b = data instanceof Uint8Array ? data : new Uint8Array(data);
  const u16 = (i) => b[i] | (b[i + 1] << 8), u32 = (i) => (u16(i) + u16(i + 2) * 65536);
  let i = 0;
  while (i < Math.min(b.length, 64) && b[i] !== 0x1a) i++;
  const head = String.fromCharCode(...b.subarray(0, i));
  if (b[i] !== 0x1a || !/^AutoCAD-86 /.test(head)) throw new Error("not an SHX font");
  i++;
  const kind = /unifont/.test(head) ? "unifont" : /bigfont/.test(head) ? "bigfont" : /shapes/.test(head) ? "shapes" : "";
  if (kind === "bigfont") throw new Error("a big font (Asian characters, used beside a main font) can't be shown here");
  if (!kind) throw new Error("not an SHX font");
  // a definition: its name, a zero, then the program
  const split = (def) => {
    let z = 0;
    while (z < def.length && def[z] !== 0) z++;
    return { name: String.fromCharCode(...def.subarray(0, z)), bytes: def.subarray(z + 1) };
  };
  const font = { kind, name: "", above: 0, below: 0, glyphs: new Map() };
  if (kind === "shapes") {
    const count = u16(i + 4);
    i += 6;
    const index = [];
    for (let k = 0; k < count; k++, i += 4) index.push([u16(i), u16(i + 2)]);
    for (const [num, len] of index) {
      const { name, bytes } = split(b.subarray(i, i + len));
      i += len;
      if (num === 0) Object.assign(font, { name, above: bytes[0], below: bytes[1] });
      else font.glyphs.set(num, bytes);
    }
  } else {
    i += 4; // number of shapes
    const len = u16(i);
    i += 2;
    const { name, bytes } = split(b.subarray(i, i + len));
    Object.assign(font, { name, above: bytes[0], below: bytes[1] });
    i += len;
    while (i + 4 <= b.length) {
      const num = u16(i), n = u16(i + 2);
      i += 4;
      if (n === 0 || i + n > b.length) break;
      font.glyphs.set(num, split(b.subarray(i, i + n)).bytes);
      i += n;
    }
  }
  if (!(font.above > 0)) throw new Error("not an SHX text font (no height)");
  return font;
}

// The shape for a character: LightBurn looks it up by its Unicode code point alone (so the older
// fonts' own numbers for °, ± and Ø, 127-129, aren't used), and draws nothing for one that's missing.
export function glyphFor(font, ch) {
  return font.glyphs.get(ch.codePointAt(0)) ?? null;
}

/**
 * Run one shape's program from pen position st (font units, scaled by st.scale), adding strokes
 * (arrays of [x, y]) to out. Arcs are drawn as short lines, at most 7.5° each.
 */
function run(font, bytes, st, out, depth = 0) {
  if (!bytes || depth > 8) return;
  const move = (dx, dy) => {
    const p = [st.x + dx * st.scale, st.y + dy * st.scale];
    if (st.pen) { if (!st.cur) out.push(st.cur = [[st.x, st.y]]); st.cur.push(p); }
    st.x = p[0]; st.y = p[1];
  };
  const arc = (cx, cy, r, a0, sweep) => {
    const steps = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 24)));
    for (let k = 1; k <= steps; k++) {
      const a = a0 + (sweep * k) / steps, p = [cx + r * Math.cos(a), cy + r * Math.sin(a)];
      if (st.pen) { if (!st.cur) out.push(st.cur = [[st.x, st.y]]); st.cur.push(p); }
      st.x = p[0]; st.y = p[1];
    }
  };
  const bulge = (dx, dy, bv) => {
    if (bv === 0) return move(dx, dy);
    const x0 = st.x, y0 = st.y, x1 = x0 + dx * st.scale, y1 = y0 + dy * st.scale;
    const theta = 4 * Math.atan(bv / 127), c = Math.hypot(x1 - x0, y1 - y0);
    if (c === 0) return;
    const r = c / (2 * Math.sin(Math.abs(theta) / 2)), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const h = r * Math.cos(theta / 2) * Math.sign(theta), nx = -(y1 - y0) / c, ny = (x1 - x0) / c;
    const cx = mx + nx * h, cy = my + ny * h;
    arc(cx, cy, r, Math.atan2(y0 - cy, x0 - cx), theta);
    st.x = x1; st.y = y1;
  };
  let i = 0, skip = false;
  while (i < bytes.length) {
    const c = bytes[i++], go = !skip;
    skip = false;
    if (c === 0) return;
    if (c === 1) { if (go) { st.pen = true; st.cur = null; } }
    else if (c === 2) { if (go) { st.pen = false; st.cur = null; } }
    else if (c === 3) { const f = bytes[i++]; if (go && f) st.scale /= f; }
    else if (c === 4) { const f = bytes[i++]; if (go) st.scale *= f; }
    else if (c === 5) { if (go) st.stack.push([st.x, st.y]); }
    else if (c === 6) { if (go && st.stack.length) { [st.x, st.y] = st.stack.pop(); st.cur = null; } }
    else if (c === 7) {
      let num;
      if (font.kind === "unifont") { num = (bytes[i] << 8) | bytes[i + 1]; i += 2; } else num = bytes[i++];
      if (go) { const keep = st.cur; run(font, font.glyphs.get(num), st, out, depth + 1); if (st.cur === keep && !st.pen) st.cur = null; }
    } else if (c === 8) { const dx = s8(bytes[i++]), dy = s8(bytes[i++]); if (go) move(dx, dy); }
    else if (c === 9) {
      for (;;) {
        const dx = s8(bytes[i++]), dy = s8(bytes[i++]);
        if ((dx === 0 && dy === 0) || i > bytes.length) break;
        if (go) move(dx, dy);
      }
    } else if (c === 10 || c === 11) {
      let r, o, so = 0, eo = 0;
      if (c === 10) { r = bytes[i++]; o = s8(bytes[i++]); }
      else { so = bytes[i++]; eo = bytes[i++]; r = bytes[i++] * 256 + bytes[i++]; o = s8(bytes[i++]); }
      if (!go) continue;
      // the top bit is the direction (set: clockwise), then the start octant and the span
      // (a span of 0 is a full circle in AutoCAD; LightBurn draws it only from octant 0)
      const ob = o & 0xff, dir = ob & 0x80 ? -1 : 1, oct = (ob >> 4) & 7, span0 = ob & 7, span = span0 || 8, q = Math.PI / 4;
      if (!span0 && !eo && !so && oct) continue;
      const R = r * st.scale;
      const start = oct * q + dir * (so / 256) * q;
      const end = eo ? (oct + dir * (span - 1)) * q + dir * (eo / 256) * q : (oct + dir * span) * q;
      const cx = st.x - R * Math.cos(start), cy = st.y - R * Math.sin(start);
      arc(cx, cy, R, start, end - start);
    } else if (c === 12) { const dx = s8(bytes[i++]), dy = s8(bytes[i++]), bv = s8(bytes[i++]); if (go) bulge(dx, dy, bv); }
    else if (c === 13) {
      for (;;) {
        const dx = s8(bytes[i++]), dy = s8(bytes[i++]);
        if ((dx === 0 && dy === 0) || i > bytes.length) break;
        const bv = s8(bytes[i++]);
        if (go) bulge(dx, dy, bv);
      }
    } else if (c === 14) skip = true; // the next command is for vertical text only
    else { const len = c >> 4, d = DIRS[c & 15]; if (go) move(d[0] * len, d[1] * len); }
  }
}

// LightBurn sizes an SHX font by its capital X: the X's ink, bottom to top, is the font size
// (checked against LightBurn 2.2.02's own outlines of 42 fonts). The font's baseline stays.
function unitsHigh(font) {
  if (font.xHeight === undefined) {
    const st = { x: 0, y: 0, scale: 1, pen: true, cur: null, stack: [] }, out = [];
    run(font, glyphFor(font, "X"), st, out);
    const ys = out.flat().map((p) => p[1]);
    font.xHeight = ys.length && Math.max(...ys) > Math.min(...ys) ? Math.max(...ys) - Math.min(...ys) : font.above;
  }
  return font.xHeight;
}

/**
 * One line of text at font size `size` mm (the X `size` tall), from (0, 0) on the baseline.
 * Returns { strokes: [[x, y], …][], advance } in mm.
 */
export function shxLine(font, str, size) {
  const k = size / unitsHigh(font);
  const st = { x: 0, y: 0, scale: k, pen: true, cur: null, stack: [] }, out = [];
  for (const ch of str) {
    const g = glyphFor(font, ch);
    st.pen = true; st.cur = null; st.stack = []; st.scale = k;
    const y0 = st.y;
    run(font, g, st, out);
    st.y = y0;
  }
  return { strokes: out, advance: st.x };
}

// ---------- fonts drawn here: only those checked against LightBurn ----------

// SHX fonts are written at 0.72 of the style's text size (tool.js): their X is the full size tall,
// an outline font's capitals about 0.72 of it.
export const SHX_SCALE = 0.72;

// Fonts whose every letter, digit and symbol this file draws as LightBurn 2.2.02 does, by the first
// 16 hex digits of the file's SHA-256, with LightBurn's line pitch (a multiple of the size). An SHX
// file that isn't here is written to LightBurn as usual but shown in Arial.
const CHECKED = {
  "179b2695d9bb2b29": 1.463, // BVFNTL, BVFONT
  "ef2723058a12aada": 1.43, // Cdm
  "61a42360a2df59a4": 1.386, // CDM_NC
  "2a8ba51f4b33e8eb": 1.3069, // CIBT____
  "54fa0331872416be": 1.4667, // CIMPLEX
  "7662bfc86c134d28": 1.3363, // COBT____
  "ff190ef49ddfdc96": 1.2833, // extslim2
  "5bb2466b3370d420": 1.4667, // gbeitc
  "3fd467258a1abe3c": 1.4705, // HAND
  "5faeddcc550e3c8b": 1.4667, // ISO
  "a59f085eae81d8cc": 1.4143, // ISO8
  "93dd855049d066a3": 1.4143, // ISO9
  "8865d412c05668c8": 1.4667, // KXT
  "fdfc9cd1a6e8379e": 1.4667, // monotxt
  "7bd22b7c425cc18d": 1.4667, // ROMANS8
  "dbe3e7f903e56e49": 1.7286, // SCRIPTS8
  "83fc2d06ea09881f": 1.4667, // simplex
  "2280abc0bc7b827c": 1.4667, // txt
};
// The SHX fonts Dimit recommends: of the 42 in a typical SHX folder, only these draw °, ± and Ø in
// LightBurn 2.2.02 (the ISO family keeps them at AutoCAD's old numbers 127-129, which LightBurn
// doesn't use: "Ø8" came out as "8", "¥8" or with a slash; simplex has no °). Checked by drawing
// "45° ±0.1 Ø8" in each in LightBurn, 2026-12-24. Any other SHX font can still be added and used.
export const SHX_RECOMMENDED = ["txt", "monotxt"];
export const shxRecommended = (name) => SHX_RECOMMENDED.includes(String(name ?? "").trim().replace(/\.shx$/i, "").toLowerCase());
const fonts = new Map(); // name without .shx, lower case -> { font, pitch }
const keyOf = (name) => String(name ?? "").trim().replace(/\.shx$/i, "").toLowerCase();

/** The first 16 hex digits of a file's SHA-256. */
export async function fingerprint(bytes) {
  const d = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  return [...d.subarray(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Make an SHX file's font drawable, if it's one of the checked fonts. Resolves to true if so. */
export async function addShx(name, bytes) {
  const pitch = CHECKED[await fingerprint(bytes)];
  if (!pitch) return false;
  fonts.set(keyOf(name), { font: parseShx(bytes), pitch });
  return true;
}
export const shxDrawable = (name) => fonts.has(keyOf(name));

/**
 * A text in a checked SHX font, as LightBurn draws it: `size` is the file's size (the X's height),
 * lines split on "\n", the last line's baseline on the origin and earlier ones above it, each line
 * aligned by its advance. Returns { strokes: [[x, y], …][], width (widest line's ink) } or null.
 */
export function shxText(name, str, size, align = "left") {
  const f = fonts.get(keyOf(name));
  if (!f) return null;
  const lines = String(str).split(/\r?\n/), strokes = [];
  let width = 0;
  lines.forEach((ln, i) => {
    const L = shxLine(f.font, ln, size), dy = (lines.length - 1 - i) * f.pitch * size;
    const dx = align === "center" ? -L.advance / 2 : align === "right" ? -L.advance : 0;
    const xs = L.strokes.flat().map((p) => p[0]);
    if (xs.length) width = Math.max(width, Math.max(...xs) - Math.min(...xs));
    for (const s of L.strokes) strokes.push(s.map(([x, y]) => [x + dx, y + dy]));
  });
  return { strokes, width };
}

/** shxText for a tool.js Text shape: either as sent (shx: true, the file's size) or as laid out ("ISO.shx"). */
export function shxShape(s) {
  if (s.shx) return shxText(s.font, s.text, s.size, s.alignH);
  if (/\.shx$/i.test(String(s.font ?? "").trim())) return shxText(s.font, s.text, s.size * SHX_SCALE, s.alignH);
  return null;
}
