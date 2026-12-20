// LightBurn 2.3's "Send Design to Web Tool" button hands the page its design (the selection, or
// everything) as design.svg. That SVG keeps LightBurn's coordinates with y negated: each shape has
// transform="matrix(a,b,c,d,e,f)" with a negative determinant, and a point drawn at (x, y) is
// LightBurn's (x, -y). Layers come only as stroke (or fill) colours; tool layers T1 and T2 are there
// with display:none; text comes as outlines; groups are flattened; nothing else (no PowerScale) is kept.
//
// lightBurnSvgToProject() turns such an SVG into an equivalent .lbrn2 (Rect, Ellipse and Path
// shapes at LightBurn's coordinates), so the page reads it like a saved project.

import { parseXml } from "./lib/xml.js";
import { LAYER_COLOURS } from "./tool.js";

const SHAPES = new Set(["rect", "circle", "ellipse", "path", "line", "polyline", "polygon"]);
const num = (s) => Number.parseFloat(s);
const fmt = (v) => String(Math.round(v * 1e6) / 1e6);
// m after n, both [a, b, c, d, e, f] as in SVG and in .lbrn2 XForm
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const FLIP = [1, 0, 0, -1, 0, 0]; // SVG user space -> LightBurn: y negated
const ID = [1, 0, 0, 1, 0, 0];

// "matrix(...)" and "translate(...)" (what LightBurn writes); anything else gives null.
function transformOf(s) {
  if (!s) return ID;
  let m = ID;
  for (const t of s.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const v = t[2].split(/[\s,]+/).filter(Boolean).map(num);
    if (t[1] === "matrix" && v.length === 6) m = mul(m, v);
    else if (t[1] === "translate") m = mul(m, [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0]);
    else if (t[1] === "scale") m = mul(m, [v[0], 0, 0, v[1] ?? v[0], 0, 0]);
    else return null;
  }
  return m;
}

const styleOf = (node) => {
  const st = {};
  for (const part of (node.attrs.style ?? "").split(";")) {
    const i = part.indexOf(":");
    if (i > 0) st[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  for (const k of ["stroke", "fill", "display"]) if (node.attrs[k] && !st[k]) st[k] = node.attrs[k];
  return st;
};

const PALETTE = LAYER_COLOURS.map((c) => c.toLowerCase());
// The layer whose colour this is (stroke, else fill), or -1.
function layerOfStyle(st) {
  const c = [st.stroke, st.fill].find((v) => v && v !== "none");
  return c ? PALETTE.indexOf(c.toLowerCase()) : -1;
}

/** True if `text` looks like LightBurn's SVG export: size in mm, every shape flipped in y. */
export function isLightBurnSvg(text) {
  let root;
  try { root = parseXml(text).children.find((c) => c.tag === "svg"); } catch { return false; }
  if (!root || !/mm$/.test(root.attrs.width ?? "") || !/mm$/.test(root.attrs.height ?? "") || !root.attrs.viewBox) return false;
  let shapes = 0, flipped = 0;
  const walk = (n, m) => {
    const t = transformOf(n.attrs.transform);
    if (!t) return;
    const mm = mul(m, t);
    if (SHAPES.has(n.tag)) { shapes++; if (mm[0] * mm[3] - mm[1] * mm[2] < 0) flipped++; }
    for (const c of n.children) walk(c, mm);
  };
  walk(root, ID);
  return shapes > 0 && flipped === shapes;
}

// Path data as absolute commands: [["M", x, y], ["L", x, y], ["C", x1, y1, x2, y2, x, y], ["Z"]].
// Q becomes C; arcs (A) aren't read and are reported.
function pathCommands(d) {
  const toks = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const out = [];
  let i = 0, cmd = "", x = 0, y = 0, sx = 0, sy = 0, arcs = 0;
  const n = () => num(toks[i++]);
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === "Z") { out.push(["Z"]); x = sx; y = sy; continue; }
    if (C === "M") { x = ox + n(); y = oy + n(); sx = x; sy = y; out.push(["M", x, y]); cmd = rel ? "l" : "L"; continue; }
    if (C === "L") { x = ox + n(); y = oy + n(); out.push(["L", x, y]); continue; }
    if (C === "H") { x = ox + n(); out.push(["L", x, y]); continue; }
    if (C === "V") { y = oy + n(); out.push(["L", x, y]); continue; }
    if (C === "C") { const a = [ox + n(), oy + n(), ox + n(), oy + n(), ox + n(), oy + n()]; out.push(["C", ...a]); x = a[4]; y = a[5]; continue; }
    if (C === "Q") {
      const qx = ox + n(), qy = oy + n(), ex = ox + n(), ey = oy + n();
      out.push(["C", x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey]);
      x = ex; y = ey; continue;
    }
    if (C === "A") { for (let k = 0; k < 5; k++) n(); x = ox + n(); y = oy + n(); out.push(["L", x, y]); arcs++; continue; }
    i++; // unknown token: skip it
  }
  return { cmds: out, arcs };
}

// One .lbrn2 Path from absolute commands, its points mapped by `m` (SVG -> LightBurn).
function pathShape(cmds, m, layer) {
  const P = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const verts = [], prims = [];
  const add = (p) => verts.push({ p }) - 1;
  const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
  let start = -1, cur = -1;
  for (let k = 0; k < cmds.length; k++) {
    const c = cmds[k], closing = cmds[k + 1]?.[0] === "Z";
    if (c[0] === "M") { start = cur = add(P(c[1], c[2])); continue; }
    if (c[0] === "Z") { if (cur !== start && start >= 0) { prims.push(`L${cur} ${start}`); cur = start; } continue; }
    if (cur < 0) start = cur = add(P(0, 0));
    const end = P(c[c.length - 2], c[c.length - 1]);
    const j = closing && same(end, verts[start].p) ? start : add(end);
    if (c[0] === "L") prims.push(`L${cur} ${j}`);
    else { verts[cur].c0 = P(c[1], c[2]); verts[j].c1 = P(c[3], c[4]); prims.push(`B${cur} ${j}`); }
    cur = j;
  }
  if (!prims.length) return "";
  const vl = verts.map((v) => `V${fmt(v.p[0])} ${fmt(v.p[1])}` + (v.c0 ? `c0x${fmt(v.c0[0])}c0y${fmt(v.c0[1])}` : "") + (v.c1 ? `c1x${fmt(v.c1[0])}c1y${fmt(v.c1[1])}` : "")).join("");
  return `<Shape Type="Path" CutIndex="${layer}"><XForm>1 0 0 1 0 0</XForm><VertList>${vl}</VertList><PrimList>${prims.join("")}</PrimList></Shape>`;
}

/**
 * LightBurn's SVG (Send Design to Web Tool) as .lbrn2 text.
 * `skipLayer`: shapes on this layer are left out (the page's dimension layer: earlier dimensions).
 * Returns { lbrn2, shapes, skippedOnLayer, unknownColour, notRead }.
 */
export function lightBurnSvgToProject(text, { skipLayer = -1 } = {}) {
  const root = parseXml(text).children.find((c) => c.tag === "svg");
  if (!root) throw new Error("This isn't an SVG file.");
  const out = [];
  let skippedOnLayer = 0, unknownColour = 0, notRead = 0;
  const walk = (node, parent) => {
    const t = transformOf(node.attrs.transform);
    if (!t) { notRead++; return; }
    const m = mul(parent, t);
    if (node.tag === "g" || node.tag === "svg") { for (const c of node.children) walk(c, m); return; }
    if (!SHAPES.has(node.tag)) { if (node.tag === "image") notRead++; return; }
    const st = styleOf(node);
    let layer = layerOfStyle(st);
    if (layer < 0) { unknownColour++; layer = 0; }
    if (layer === skipLayer) { skippedOnLayer++; return; }
    const L = mul(FLIP, m); // element space -> LightBurn
    const xf = (cx, cy) => { const k = mul(L, [1, 0, 0, 1, cx, cy]); return k.map(fmt).join(" "); };
    const a = (k) => num(node.attrs[k] ?? 0) || 0;
    switch (node.tag) {
      case "rect": {
        const w = a("width"), h = a("height");
        if (!(w > 0 && h > 0)) return;
        out.push(`<Shape Type="Rect" CutIndex="${layer}" W="${fmt(w)}" H="${fmt(h)}" Cr="${fmt(Math.min(a("rx") || a("ry"), w / 2, h / 2))}"><XForm>${xf(a("x") + w / 2, a("y") + h / 2)}</XForm></Shape>`);
        return;
      }
      case "circle": case "ellipse": {
        const rx = node.tag === "circle" ? a("r") : a("rx"), ry = node.tag === "circle" ? a("r") : a("ry");
        if (!(rx > 0 && ry > 0)) return;
        out.push(`<Shape Type="Ellipse" CutIndex="${layer}" Rx="${fmt(rx)}" Ry="${fmt(ry)}"><XForm>${xf(a("cx"), a("cy"))}</XForm></Shape>`);
        return;
      }
      case "line": {
        out.push(pathShape([["M", a("x1"), a("y1")], ["L", a("x2"), a("y2")]], L, layer));
        return;
      }
      case "polyline": case "polygon": {
        const v = (node.attrs.points ?? "").split(/[\s,]+/).filter(Boolean).map(num);
        const cmds = [];
        for (let k = 0; k + 1 < v.length; k += 2) cmds.push([k ? "L" : "M", v[k], v[k + 1]]);
        if (node.tag === "polygon") cmds.push(["Z"]);
        out.push(pathShape(cmds, L, layer));
        return;
      }
      case "path": {
        const { cmds, arcs } = pathCommands(node.attrs.d ?? "");
        if (arcs) notRead++;
        // one Path per subpath, so each outline is its own shape, as LightBurn's own paths are read
        let part = [];
        for (const c of cmds) {
          if (c[0] === "M" && part.length) { out.push(pathShape(part, L, layer)); part = []; }
          part.push(c);
        }
        out.push(pathShape(part, L, layer));
        return;
      }
    }
  };
  walk(root, ID);
  const shapes = out.filter(Boolean);
  const lbrn2 = `<?xml version="1.0" encoding="UTF-8"?>\n<LightBurnProject AppVersion="2.3.00" FormatVersion="1" MaterialHeight="0" MirrorX="False" MirrorY="False">\n${shapes.join("\n")}\n</LightBurnProject>\n`;
  return { lbrn2, shapes: shapes.length, skippedOnLayer, unknownColour, notRead };
}
