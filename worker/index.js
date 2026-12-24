// The site's Worker. Every path is the static page, except a style link:
//   /s/<code>      a small page with the style's card (title, description, picture) for forums and
//                  chat apps, which then opens Dimit with the style offered (/#s=<code>);
//   /s/<code>.png  the card's picture: the example part dimensioned in the style.
// The code is the style itself (share.js), so nothing is stored.

import { initWasm, Resvg } from "./resvg/index.mjs";
import resvgWasm from "./resvg/index_bg.wasm";
import font from "./fonts/Arimo.ttf";
import { unpackStyle, describeStyle } from "../share.js";
import { cardSvg, W, H } from "./card.js";

const LINK = /^\/s\/([A-Za-z0-9_-]{8,4000})(\.png)?$/;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ABOUT = "Open it to add the style to Dimit, the free dimensioning tool for LightBurn and MillMage.";

// Bump when the picture's drawing changes: it is in the picture's address and its cache key, so
// forums and the cache fetch the new one.
const CARD = 3;
let ready = null;
const fontBytes = new Uint8Array(font);

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), m = LINK.exec(url.pathname);
    if (!m) return env.ASSETS.fetch(req);
    const [, code, png] = m;
    let got = null;
    try { got = await unpackStyle(code); } catch { /* damaged: generic card, the page says what's wrong */ }
    return png ? picture(req, ctx, code, got) : cardPage(url, code, got);
  },
};

function cardPage(url, code, got) {
  const to = `/#s=${code}`, img = `${url.origin}/s/${code}.png?v=${CARD}`;
  const title = got ? `Dimit style: ${got.name}` : "Dimit style";
  const desc = got ? `${describeStyle(got.style)}. ${ABOUT}` : ABOUT;
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<link rel="icon" type="image/png" href="${esc(url.origin)}/apple-touch-icon.png">
<link rel="icon" type="image/svg+xml" href="${esc(url.origin)}/favicon.svg">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Dimit">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url.origin + url.pathname)}">
${got ? `<meta property="og:image" content="${esc(img)}">
<meta property="og:image:width" content="${W}">
<meta property="og:image:height" content="${H}">
<meta property="og:image:alt" content="${esc(`The example part dimensioned in the style ${got.name}`)}">
<meta name="twitter:card" content="summary">
<meta name="twitter:image" content="${esc(img)}">` : `<meta name="twitter:card" content="summary">`}
<meta http-equiv="refresh" content="0; url=${esc(to)}">
<script>location.replace(${JSON.stringify(to)});</script>
</head><body><p><a href="${esc(to)}">Open this style in Dimit</a></p></body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600" } });
}

async function picture(req, ctx, code, got) {
  if (!got) return new Response("Not a style link", { status: 404 });
  const cache = caches.default, key = new Request(new URL(`/s/${code}.png?v=${CARD}`, req.url).toString());
  const hit = await cache.match(key);
  if (hit) return hit;
  ready ??= initWasm(resvgWasm);
  await ready;
  const svg = cardSvg(got.style);
  const r = new Resvg(svg, { font: { fontBuffers: [fontBytes], defaultFontFamily: "Arimo", sansSerifFamily: "Arimo", loadSystemFonts: false } });
  const res = new Response(r.render().asPng(), { headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}
