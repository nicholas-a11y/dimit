// Style links: a named style packed into a short code for a link (dimit.digitools.nz/s/<code>),
// and back. The code holds only what differs from the Dimit style, plus the name, deflated and in
// base64url. It carries nothing from a drawing. Plain JavaScript (no page), so the site's Worker
// uses it too, for the link's card.

import { BUILT_IN, STYLE_KEYS, clean } from "./styles.js";
import { ARROW_STYLES, SCALES } from "./tool.js";

const BASE = BUILT_IN[0].style;
const VERSION = 1;
const MAX_JSON = 20000; // characters: far more than any style

const toB64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
async function through(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/** The code for a style (lengths in mm, as styles.js keeps them) and its name. */
export async function packStyle(name, style) {
  const s = {};
  for (const k of STYLE_KEYS) {
    const v = style[k];
    if (v === undefined || JSON.stringify(v) === JSON.stringify(BASE[k])) continue;
    s[k] = typeof v === "number" ? +v.toPrecision(10) : v;
  }
  const json = JSON.stringify({ v: VERSION, n: String(name ?? "").trim().slice(0, 60), s });
  return toB64url(await through(new TextEncoder().encode(json), new CompressionStream("deflate-raw")));
}

/**
 * A code back to { name, style, unknown }: the style cleaned (anything unknown or out of range takes
 * the Dimit style's value), and the names of fields this version doesn't know (a link from a newer
 * Dimit). Throws on a damaged code.
 */
export async function unpackStyle(code) {
  let data;
  try {
    const bytes = await through(fromB64url(code), new DecompressionStream("deflate-raw"));
    if (bytes.length > MAX_JSON) throw new Error("too long");
    data = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("This style link is damaged or incomplete: copy the whole link and try again.");
  }
  if (!data || typeof data !== "object" || typeof data.s !== "object" || !data.s) throw new Error("This isn't a Dimit style link.");
  const unknown = Object.keys(data.s).filter((k) => !STYLE_KEYS.includes(k));
  const name = (typeof data.n === "string" && data.n.trim().slice(0, 60)) || "Shared style";
  return { name, style: clean({ ...BASE, ...data.s }), unknown, newer: Number(data.v) > VERSION };
}

/** The code in a pasted link (…/s/<code>, …#s=<code>) or a bare code; null if there's none. */
export function codeIn(text) {
  const t = String(text ?? "").trim();
  const m = /\/s\/([A-Za-z0-9_-]{8,})/.exec(t) ?? /[#&]s=([A-Za-z0-9_-]{8,})/.exec(t) ?? /^([A-Za-z0-9_-]{8,})$/.exec(t);
  return m ? m[1] : null;
}

/** One line saying what a style is: "feet and inches at 1:87.1, ticks, 3 mm text". */
export function describeStyle(st) {
  const inch = st.units === "in", len = (mm) => (inch ? `${+(mm / 25.4).toFixed(3)}"` : `${+mm.toFixed(2)} mm`);
  const sc = Number(st.scale) || 1, named = SCALES.find(([, v]) => Math.abs(v - sc) <= 1e-6 * v);
  const scale = sc === 1 ? "" : ` at 1:${+sc.toFixed(1)}${named ? ` (${named[0]})` : ""}`;
  const to = (f) => (Number(f) === 1 ? "to the inch" : `to 1/${f}"`);
  const numbers = !inch ? `mm, ${st.decimals} decimal${st.decimals === 1 ? "" : "s"}${st.sep === "," ? ", decimal comma" : ""}`
    : st.numbers === "ftin" ? `feet and inches ${to(st.frac)}` : st.numbers === "frac" ? `inch fractions ${to(st.frac)}` : `inches, ${st.decimals} decimals`;
  const round = st.numbers !== "frac" && st.numbers !== "ftin" && Number(st.round) > 0 ? `, rounded to ${st.round}` : "";
  const arrow = (ARROW_STYLES[st.arrowStyle]?.[0] ?? "Arrow").toLowerCase().replace(/^no arrow$/, "no arrowheads").replace(/^(\w+)$/, "$1s").replace(/ arrow$/, " arrows");
  return `${numbers}${round}${scale}, ${arrow}, ${len(st.textSize)} text`;
}
