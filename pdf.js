// A small vector PDF writer: one page, lines and cubic Beziers, Helvetica text, JPEG images.
// Coordinates are millimetres with y up (as in LightBurn), from the page's lower left corner.
// Text uses the standard Helvetica font, which every PDF reader has, so nothing is embedded;
// characters outside Windows-1252 print as "?".

const PT = 72 / 25.4; // points per mm

// Helvetica advance widths (1/1000 em) for character codes 32-126, then a few others.
const WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const EXTRA = { 0xb0: 400, 0xb1: 584, 0xd7: 584, 0xd8: 778, 0xf8: 611, 0xb5: 556, 0xb2: 333, 0xb3: 333, 0xb7: 278, 0x96: 556, 0x97: 1000, 0x95: 350, 0x80: 556 };
// Unicode characters with a Windows-1252 code below 0xA0
const CP1252 = { "€": 0x80, "‚": 0x82, "„": 0x84, "…": 0x85, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "™": 0x99 };

const code = (ch) => {
  const c = ch.codePointAt(0);
  if ((c >= 32 && c < 127) || (c >= 0xa0 && c <= 0xff)) return c;
  return CP1252[ch] ?? 63; // "?"
};
const width = (c) => (c >= 32 && c < 127 ? WIDTHS[c - 32] : EXTRA[c] ?? 556);

/** Width of one line of text in mm, at font size `size` mm. */
export const textWidth = (str, size) => [...str].reduce((w, ch) => w + width(code(ch)), 0) * size / 1000;

const n = (v) => {
  const s = (Math.round(v * 1000) / 1000).toString();
  return s === "-0" ? "0" : s;
};
const pdfString = (str) => "(" + [...str].map((ch) => {
  const c = code(ch);
  if (c === 40 || c === 41 || c === 92) return "\\" + ch;
  return c < 127 ? String.fromCharCode(c) : "\\" + c.toString(8).padStart(3, "0");
}).join("") + ")";

export class PdfPage {
  /** A page `w` by `h` mm. */
  constructor(w, h) {
    this.w = w; this.h = h;
    this.ops = [`${PT.toFixed(8)} 0 0 ${PT.toFixed(8)} 0 0 cm`, "1 J 1 j"];
    this.images = [];
  }
  /** Line width (mm) and colour for what follows: a grey (0 black, 1 white) or [r, g, b] (0-1). */
  style(lineWidth, colour = 0) {
    const c = Array.isArray(colour) ? colour.map(n).join(" ") : n(colour), [S, F] = Array.isArray(colour) ? ["RG", "rg"] : ["G", "g"];
    this.ops.push(`${n(lineWidth)} w ${c} ${S} ${c} ${F}`); return this;
  }
  save() { this.ops.push("q"); return this; }
  restore() { this.ops.push("Q"); return this; }
  /** Clip what follows (until restore) to a rectangle. */
  clip(x0, y0, x1, y1) { this.ops.push(`${n(x0)} ${n(y0)} ${n(x1 - x0)} ${n(y1 - y0)} re W n`); return this; }
  /**
   * Draw segments [{ a, b, c0?, c1? }] (points [x, y]; c0/c1 make a cubic Bezier). Consecutive
   * segments that join are one subpath. `fill`: fill closed shapes instead of stroking.
   */
  path(segs, { fill = false, close = false } = {}) {
    if (!segs.length) return this;
    let d = "", end = null;
    for (const s of segs) {
      if (!end || Math.abs(end[0] - s.a[0]) > 1e-6 || Math.abs(end[1] - s.a[1]) > 1e-6) d += `${n(s.a[0])} ${n(s.a[1])} m `;
      d += s.c0 ? `${n(s.c0[0])} ${n(s.c0[1])} ${n(s.c1[0])} ${n(s.c1[1])} ${n(s.b[0])} ${n(s.b[1])} c ` : `${n(s.b[0])} ${n(s.b[1])} l `;
      end = s.b;
    }
    this.ops.push(d + (fill ? "h f" : close ? "h S" : "S"));
    return this;
  }
  /**
   * Text: `size` mm high (em), `m` a transform [a b c d e f] placing the text's origin (on the last
   * line's baseline, like LightBurn); `align` left, center or right. Lines split on "\n" go upward.
   */
  text(str, size, m, align = "left", lineSpacing = 1.115) {
    const lines = String(str).split(/\r?\n/);
    lines.forEach((ln, i) => {
      if (!ln) return;
      const dx = align === "center" ? -textWidth(ln, size) / 2 : align === "right" ? -textWidth(ln, size) : 0;
      const dy = (lines.length - 1 - i) * lineSpacing * size;
      const e = m[0] * dx + m[2] * dy + m[4], f = m[1] * dx + m[3] * dy + m[5];
      this.ops.push(`BT /F1 ${n(size)} Tf ${n(m[0])} ${n(m[1])} ${n(m[2])} ${n(m[3])} ${n(e)} ${n(f)} Tm ${pdfString(ln)} Tj ET`);
    });
    return this;
  }
  /** A JPEG (bytes, pixel size wpx x hpx) in the box x, y, w, h (mm), upright. */
  jpeg(bytes, wpx, hpx, x, y, w, h) {
    const name = `Im${this.images.length + 1}`;
    this.images.push({ name, bytes, wpx, hpx });
    this.ops.push(`q ${n(w)} 0 0 ${n(h)} ${n(x)} ${n(y)} cm /${name} Do Q`);
    return this;
  }

  /** The PDF file's bytes. */
  toBytes(title = "") {
    const parts = [], offsets = [];
    let length = 0;
    const put = (x) => { const b = typeof x === "string" ? latin1(x) : x; parts.push(b); length += b.length; };
    const obj = (i, body) => { offsets[i] = length; put(`${i} 0 obj\n`); for (const b of [].concat(body)) put(b); put("\nendobj\n"); };
    const content = this.ops.join("\n");
    const imgIds = this.images.map((_, i) => 6 + i);
    put("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");
    obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
    obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
    const xo = this.images.map((im, i) => `/${im.name} ${imgIds[i]} 0 R`).join(" ");
    obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(this.w * PT)} ${n(this.h * PT)}] ` +
      `/Resources << /Font << /F1 4 0 R >>${xo ? ` /XObject << ${xo} >>` : ""} >> /Contents 5 0 R >>`);
    obj(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    obj(5, [`<< /Length ${content.length} >>\nstream\n`, content, "\nendstream"]);
    this.images.forEach((im, i) => obj(imgIds[i], [
      `<< /Type /XObject /Subtype /Image /Width ${im.wpx} /Height ${im.hpx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`,
      im.bytes, "\nendstream"]));
    const infoId = 6 + this.images.length;
    obj(infoId, `<< /Producer (Dimension it)${title ? ` /Title ${pdfString(title)}` : ""} >>`);
    const xref = length, count = infoId + 1;
    put(`xref\n0 ${count}\n0000000000 65535 f \n` + offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join(""));
    put(`trailer\n<< /Size ${count} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(length);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
}

function latin1(s) {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
  return b;
}
