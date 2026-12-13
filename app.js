// The page: load a saved LightBurn project, pick dimensions on it, hand the dimensions to LightBurn.
// The file itself is made by tool.js (makeFile), from the form's fields; the list of dimensions is
// the hidden "dims" field, so the starter's contract (DEFAULTS <-> form fields, #send) still holds.

import { DEFAULTS, FILE_NAME, makeFile, makeProject, label } from "./tool.js";
import { readDrawing, findSnap, SNAP_KINDS, nearestCircle, nearestItem } from "./read.js";
import { samplePartFile } from "./sample-part.js";

const $ = (id) => document.getElementById(id);
const form = $("options"), svg = $("canvas"), statusEl = $("status");
const inLightBurn = /QtWebEngine/.test(navigator.userAgent); // LightBurn's built-in browser
const SVGNS = "http://www.w3.org/2000/svg";
const NAMES = { h: "Horizontal", v: "Vertical", a: "Aligned", d: "Diameter", r: "Radius", o: "Overall size" };
const PROMPTS = {
  h: ["Click the first point.", "Click the second point.", "Click where the dimension line goes."],
  v: ["Click the first point.", "Click the second point.", "Click where the dimension line goes."],
  a: ["Click the first point.", "Click the second point.", "Click where the dimension line goes."],
  d: ["Click a circle.", "Click where the label goes."],
  r: ["Click a circle.", "Click where the label goes."],
  o: ["Click a part: its width and height are added."],
};

// ---------- form ----------

const layerSel = form.elements.layer;
for (const [v, t] of [[30, "T1 (tool layer)"], [31, "T2 (tool layer)"], ...Array.from({ length: 30 }, (_, i) => [i, `C${String(i).padStart(2, "0")}`])])
  layerSel.append(new Option(t, v));
const STYLE_KEY = "dimit-style";
const saved = (() => { try { return JSON.parse(localStorage.getItem(STYLE_KEY) ?? "{}"); } catch { return {}; } })();
for (const [k, v] of Object.entries({ ...DEFAULTS, ...saved, dims: DEFAULTS.dims })) {
  const el = form.elements[k];
  if (el) el.type === "checkbox" ? (el.checked = v) : (el.value = v);
}
const read = () => Object.fromEntries([...form.elements].filter((e) => e.name).map((e) =>
  [e.name, e.type === "checkbox" ? e.checked : e.type === "number" || e.name === "layer" ? Number(e.value) : e.value]));
form.addEventListener("submit", (e) => e.preventDefault());
form.addEventListener("input", (e) => {
  if (e.target.name !== "dims") {
    const { dims, ...style } = read();
    localStorage.setItem(STYLE_KEY, JSON.stringify(style));
  }
  renderDims();
});

// ---------- object snaps (like Rhino's Osnap bar) ----------
// Page settings, not file settings: kept in localStorage, outside the form.

const SNAP_LABELS = { end: "End", near: "Near", mid: "Mid", cen: "Cen", int: "Int", perp: "Perp", tan: "Tan", quad: "Quad", knot: "Knot" };
const SNAP_TIPS = {
  end: "Ends of open lines and curves, and corners",
  near: "Any point on a line or curve (only when no other snap is close)",
  mid: "Midpoints of straight segments and arcs",
  cen: "Centres of circles, arcs, rectangles, polygons and ellipses. Hover on a circle's outline to snap to its centre.",
  int: "Where two lines or curves cross",
  perp: "Second point: perpendicular from the first point to a line or curve",
  tan: "Second point: tangent from the first point to a circle or curve",
  quad: "Quadrant points (0°, 90°, 180°, 270°) of circles, arcs and ellipses",
  knot: "Smooth nodes between two curve segments",
};
const SNAP_KEY = "dimit-snaps";
const snapOn = (() => {
  const dflt = { end: true, near: false, mid: true, cen: true, int: true, perp: true, tan: true, quad: true, knot: false, disable: false };
  try { return { ...dflt, ...JSON.parse(localStorage.getItem(SNAP_KEY) ?? "{}") }; } catch { return dflt; }
})();
let altHeld = false; // Alt suspends the snaps while held (as in Rhino)
const snapsActive = () => !snapOn.disable !== altHeld;
const activeKinds = () => (snapsActive() ? SNAP_KINDS.filter((k) => snapOn[k]) : []);
{
  const bar = $("snapbar");
  for (const k of [...SNAP_KINDS, "disable"]) {
    const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: snapOn[k], id: "snap-" + k });
    const lab = Object.assign(document.createElement("label"), { title: SNAP_TIPS[k] ?? "Turn all snaps off (or hold Alt)" });
    lab.append(box, k === "disable" ? "Disable" : SNAP_LABELS[k]);
    if (k === "disable") lab.className = "disable";
    box.addEventListener("change", () => {
      snapOn[k] = box.checked;
      localStorage.setItem(SNAP_KEY, JSON.stringify(snapOn));
      bar.classList.toggle("off", snapOn.disable);
      refreshSnap();
    });
    bar.append(lab);
  }
  bar.classList.toggle("off", snapOn.disable);
}

// ---------- state ----------

let drawing = null;          // readDrawing() result
let dims = [];               // committed dimensions (tool.js format)
let mode = "h";
let picks = [];              // points (or a circle) picked so far for the dimension being made
let hover = null;            // pointer position in mm
let snap = null;             // object snap under the pointer: { p, kind }
let view = null;             // { x, y, w, h }: the SVG viewBox (y is flipped: v = -y)

const setStatus = (msg, error = false) => { statusEl.textContent = msg; statusEl.classList.toggle("error", error); };
const syncDims = () => { form.elements.dims.value = JSON.stringify(dims); };

// ---------- SVG scaffolding ----------

const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent?.append(e);
  return e;
};
const world = el("g", { transform: "scale(1,-1)" }, svg);
const gDrawing = el("g", {}, world), gDims = el("g", {}, world), gOverlay = el("g", {}, world);
const pxToMm = () => (view ? view.w / Math.max(svg.clientWidth, 1) : 1);

function setView(v) {
  view = v;
  svg.setAttribute("viewBox", `${v.x} ${v.y} ${v.w} ${v.h}`);
  renderOverlay();
}
function fit() {
  const boxes = [];
  if (drawing?.box) boxes.push(drawing.box);
  const p = safeProject();
  if (p) { const b = boxOfShapes(p.shapes); if (b) boxes.push(b); }
  if (!boxes.length) boxes.push([0, 0, 100, 100]);
  const x0 = Math.min(...boxes.map((b) => b[0])), y0 = Math.min(...boxes.map((b) => b[1]));
  const x1 = Math.max(...boxes.map((b) => b[2])), y1 = Math.max(...boxes.map((b) => b[3]));
  const pad = Math.max(x1 - x0, y1 - y0) * 0.08 + 2;
  let w = x1 - x0 + 2 * pad, h = y1 - y0 + 2 * pad;
  const aspect = svg.clientWidth / Math.max(svg.clientHeight, 1) || 1;
  if (w / h < aspect) w = h * aspect; else h = w / aspect;
  setView({ x: (x0 + x1) / 2 - w / 2, y: -(y0 + y1) / 2 - h / 2, w, h });
}
function toWorld(ev) {
  const pt = svg.createSVGPoint();
  pt.x = ev.clientX; pt.y = ev.clientY;
  const p = pt.matrixTransform(world.getScreenCTM().inverse());
  return [p.x, p.y];
}

// ---------- drawing ----------

const PALETTE = ["#000", "#00f", "#d00", "#080", "#a80", "#f60", "#0aa", "#c0c"];
const colour = (layer) => (layer >= 30 ? "#999" : PALETTE[layer % PALETTE.length]);
const segPath = (segs) => segs.map((s) => `M${s.a[0]} ${s.a[1]}` + (s.c0 ? `C${s.c0[0]} ${s.c0[1]} ${s.c1[0]} ${s.c1[1]} ${s.b[0]} ${s.b[1]}` : `L${s.b[0]} ${s.b[1]}`)).join("");

function renderDrawing() {
  gDrawing.replaceChildren();
  if (!drawing) return;
  for (const it of drawing.items) {
    const byLayer = new Map();
    for (const s of it.segs) (byLayer.get(s.layer) ?? byLayer.set(s.layer, []).get(s.layer)).push(s);
    for (const [layer, segs] of byLayer)
      el("path", { d: segPath(segs), fill: "none", stroke: colour(layer), "stroke-width": 1.2, "vector-effect": "non-scaling-stroke" }, gDrawing);
    if (it.texts.length)
      el("path", { d: segPath(it.texts), fill: "none", stroke: "#aaa", "stroke-width": 1, "vector-effect": "non-scaling-stroke" }, gDrawing);
  }
}

// tool.js shapes -> SVG (lines, closed arrowheads, text)
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
function drawShape(s, m, parent, stroke) {
  const t = mul(m, s.transform);
  if (s.type === "Group") { for (const c of s.children) drawShape(c, t, parent, stroke); return; }
  if (s.type === "Path") {
    const v = s.vertices.map((p) => [t[0] * p.x + t[2] * p.y + t[4], t[1] * p.x + t[3] * p.y + t[5]]);
    const closed = s.segments.length > 2 && s.segments.at(-1).to === s.segments[0].from;
    const d = "M" + s.segments.map((g, i) => (i ? "" : `${v[g.from][0]} ${v[g.from][1]}`) + `L${v[g.to][0]} ${v[g.to][1]}`).join("") + (closed ? "Z" : "");
    el("path", { d, fill: closed ? stroke : "none", stroke, "stroke-width": 1, "vector-effect": "non-scaling-stroke" }, parent);
  } else if (s.type === "Text") {
    const tm = mul(t, [1, 0, 0, -1, 0, 0]);
    const e = el("text", {
      transform: `matrix(${tm.join(" ")})`, "font-size": s.size, "font-family": s.font ?? "Arial", fill: stroke,
      "text-anchor": { left: "start", center: "middle", right: "end" }[s.alignH ?? "left"], "dominant-baseline": "alphabetic",
    }, parent);
    e.textContent = s.text;
  }
}
function boxOfShapes(shapes) {
  const pts = [];
  const walk = (s, m) => {
    const t = mul(m, s.transform);
    if (s.type === "Group") s.children.forEach((c) => walk(c, t));
    else if (s.type === "Path") for (const p of s.vertices) pts.push([t[0] * p.x + t[2] * p.y + t[4], t[1] * p.x + t[3] * p.y + t[5]]);
    else if (s.type === "Text") pts.push([t[4], t[5]]);
  };
  shapes.forEach((s) => walk(s, [1, 0, 0, 1, 0, 0]));
  if (!pts.length) return null;
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
}
function safeProject(extra = []) {
  try { return makeProject({ ...read(), dims: [...dims, ...extra] }); } catch { return null; }
}

// The point a click would pick: the snap if there is one, else the pointer.
const aim = () => snap?.p ?? hover;
// Does the next click pick a point (so snaps apply)? Not when it picks a circle or a part.
const picksPoint = () => "hva".includes(mode) || ("dr".includes(mode) && picks.length === 1);

function pending() {
  if (!hover) return null;
  if ("hva".includes(mode) && picks.length === 2) return { type: mode, p1: picks[0], p2: picks[1], at: aim() };
  if ("dr".includes(mode) && picks.length === 1) return { type: mode, c: picks[0].c, r: picks[0].r, at: aim() };
  return null;
}

function renderDims() {
  gDims.replaceChildren();
  let p;
  try { p = makeProject(read()); } catch (err) { setStatus(err.message, true); return; }
  for (const s of p.shapes) drawShape(s, [1, 0, 0, 1, 0, 0], gDims, "#1a6be0");
  const pend = pending();
  if (pend) { const q = safeProject([pend]); if (q) drawShape(q.shapes.at(-1), [1, 0, 0, 1, 0, 0], gDims, "#e07b00"); }
  renderList();
}

function renderOverlay() {
  gOverlay.replaceChildren();
  const k = pxToMm();
  const mark = (p, colourName, size = 5) => el("rect", { x: p[0] - size * k, y: p[1] - size * k, width: 2 * size * k, height: 2 * size * k, fill: "none", stroke: colourName, "stroke-width": 1.5, "vector-effect": "non-scaling-stroke" }, gOverlay);
  if ("hva".includes(mode)) {
    for (const p of picks) mark(p, "#e07b00", 3);
    if (picks.length === 1 && hover) {
      const to = aim();
      el("line", { x1: picks[0][0], y1: picks[0][1], x2: to[0], y2: to[1], stroke: "#e07b00", "stroke-dasharray": "4 3", "stroke-width": 1, "vector-effect": "non-scaling-stroke" }, gOverlay);
    }
  }
  if (snap) {
    mark(snap.p, "#d00");
    // the snap's name beside the marker, upright (the world group is flipped in y)
    const t = el("text", { x: snap.p[0] + 8 * k, y: -(snap.p[1] + 8 * k), transform: "scale(1,-1)", "font-size": 12 * k, fill: "#d00", "font-family": "system-ui, sans-serif" }, gOverlay);
    t.textContent = SNAP_LABELS[snap.kind];
  }
  if ("dr".includes(mode) && hover && drawing) {
    const c = picks[0] ?? nearestCircle(drawing, hover, 10 * k);
    if (c) el("circle", { cx: c.c[0], cy: c.c[1], r: c.r, fill: "none", stroke: "#e07b00", "stroke-width": 3, opacity: 0.6, "vector-effect": "non-scaling-stroke" }, gOverlay);
  }
  if (mode === "o" && hover && drawing) {
    const it = nearestItem(drawing, hover, 10 * k);
    if (it) el("rect", { x: it.box[0], y: it.box[1], width: it.box[2] - it.box[0], height: it.box[3] - it.box[1], fill: "rgba(224,123,0,.08)", stroke: "#e07b00", "stroke-dasharray": "4 3", "stroke-width": 1, "vector-effect": "non-scaling-stroke" }, gOverlay);
  }
}

function renderList() {
  const list = $("list");
  list.replaceChildren();
  const decimals = Number(form.elements.decimals.value) || 0;
  dims.forEach((d, i) => {
    const li = document.createElement("li");
    li.append(`${i + 1}. ${NAMES[d.type]}  ${safeLabel(d, decimals)}`);
    const x = Object.assign(document.createElement("button"), { type: "button", textContent: "×", title: "Remove" });
    x.addEventListener("click", () => { dims.splice(i, 1); changed(); });
    li.append(x);
    list.append(li);
  });
  $("count").textContent = dims.length;
}
const safeLabel = (d, decimals) => { try { return label(d, Math.min(Math.max(Math.round(decimals), 0), 4)); } catch { return ""; } };

function changed() { syncDims(); renderDims(); renderOverlay(); }
function prompt() { setStatus(`${NAMES[mode]}: ${PROMPTS[mode][Math.min(picks.length, PROMPTS[mode].length - 1)]}`); }

// ---------- modes and picking ----------

function setMode(m) {
  mode = m; picks = [];
  for (const b of document.querySelectorAll("button.mode")) b.setAttribute("aria-pressed", String(b.dataset.mode === m));
  prompt(); refreshSnap();
}
for (const b of document.querySelectorAll("button.mode")) b.addEventListener("click", () => setMode(b.dataset.mode));

function click(p) {
  const k = pxToMm();
  updateSnap(p);
  if (picksPoint()) p = snap?.p ?? p;
  if ("hva".includes(mode)) {
    const q = p;
    if (picks.length < 2) {
      if (picks.length === 1 && Math.hypot(q[0] - picks[0][0], q[1] - picks[0][1]) < 1e-6) return setStatus("That's the same point. Click a different one.", true);
      if (picks.length === 1 && mode !== "a") {
        const along = mode === "h" ? Math.abs(q[0] - picks[0][0]) : Math.abs(q[1] - picks[0][1]);
        if (along < 1e-6) return setStatus(`Those points are level, so the ${NAMES[mode].toLowerCase()} distance is 0. Pick another point, or use Aligned.`, true);
      }
      picks.push([...q]);
    } else {
      dims.push({ type: mode, p1: picks[0], p2: picks[1], at: [...p] });
      picks = [];
      changed();
    }
  } else if ("dr".includes(mode)) {
    if (!picks.length) {
      const c = drawing && nearestCircle(drawing, p, 10 * k);
      if (!c) return setStatus("No circle there. Click on (or inside) a round hole or circle.", true);
      picks.push(c);
    } else {
      dims.push({ type: mode, c: picks[0].c, r: picks[0].r, at: [...p] });
      picks = [];
      changed();
    }
  } else if (mode === "o") {
    const it = drawing && nearestItem(drawing, p, 10 * k);
    if (!it) return setStatus("No part there. Click on a shape's outline.", true);
    const off = Number(form.elements.offset.value) || 0;
    const [x0, y0, x1, y1] = it.box;
    dims.push({ type: "h", p1: [x0, y0], p2: [x1, y0], at: [(x0 + x1) / 2, y0 - off] });
    dims.push({ type: "v", p1: [x0, y0], p2: [x0, y1], at: [x0 - off, (y0 + y1) / 2] });
    changed();
  }
  prompt(); refreshSnap();
}

function updateSnap(p) {
  const on = activeKinds();
  snap = drawing && p && picksPoint() && on.length
    ? findSnap(drawing, p, 10 * pxToMm(), { on, from: "hva".includes(mode) && picks.length === 1 ? picks[0] : null })
    : null;
}
function refreshSnap() { updateSnap(hover); renderDims(); renderOverlay(); }

// pointer: a click picks, a drag pans, the wheel zooms
let down = null;
svg.addEventListener("pointerdown", (e) => {
  down = { x: e.clientX, y: e.clientY, view: { ...view }, panning: e.button !== 0, button: e.button };
  svg.setPointerCapture(e.pointerId);
  if (e.button === 1) e.preventDefault();
});
svg.addEventListener("pointermove", (e) => {
  if (down) {
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (!down.panning && Math.hypot(dx, dy) > 4) down.panning = true;
    if (down.panning) { const k = pxToMm(); setView({ ...down.view, x: down.view.x - dx * k, y: down.view.y - dy * k }); return; }
  }
  hover = toWorld(e);
  altHeld = e.altKey;
  updateSnap(hover);
  renderDims(); renderOverlay();
});
svg.addEventListener("pointerup", (e) => {
  if (down && !down.panning && down.button === 0) click(toWorld(e));
  down = null;
});
svg.addEventListener("pointerleave", () => { hover = null; snap = null; renderDims(); renderOverlay(); });
svg.addEventListener("contextmenu", (e) => e.preventDefault());
svg.addEventListener("wheel", (e) => {
  e.preventDefault();
  const [x, y] = toWorld(e), f = Math.exp(e.deltaY * 0.0015), vy = -y;
  setView({ x: x - (x - view.x) * f, y: vy - (vy - view.y) * f, w: view.w * f, h: view.h * f });
}, { passive: false });
new ResizeObserver(() => { if (view) { const a = svg.clientWidth / Math.max(svg.clientHeight, 1); setView({ ...view, h: view.w / a }); } }).observe(svg);

function undo() { if (picks.length) picks.pop(); else if (dims.length) { dims.pop(); syncDims(); } prompt(); refreshSnap(); }
$("undo").addEventListener("click", undo);
$("clear").addEventListener("click", () => { if (!dims.length || confirm("Remove all dimensions?")) { dims = []; picks = []; changed(); prompt(); } });
$("fit").addEventListener("click", fit);
for (const type of ["keydown", "keyup"]) document.addEventListener(type, (e) => {
  if (e.key !== "Alt" || altHeld === (type === "keydown")) return;
  e.preventDefault(); // keep the browser's menu bar from taking focus
  altHeld = type === "keydown"; refreshSnap();
});
window.addEventListener("blur", () => { if (altHeld) { altHeld = false; refreshSnap(); } });
document.addEventListener("keydown", (e) => {
  if (e.target.closest?.("input, select, textarea")) return;
  if (e.key === "Escape") { picks = []; prompt(); refreshSnap(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
  else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    const k = e.key.toLowerCase();
    if (NAMES[k]) setMode(k); else if (k === "f") fit();
  }
});

// ---------- loading a project ----------

function load(text, name) {
  let d;
  try { d = readDrawing(text); } catch (err) { setStatus(`${name}: ${err.message}`, true); return; }
  if (!d.items.length) { setStatus(`${name}: no shapes found.`, true); return; }
  drawing = d; dims = []; picks = [];
  $("fileName").textContent = name;
  renderDrawing(); syncDims(); fit(); renderDims();
  const notes = [];
  const sk = Object.entries(d.skipped).map(([t, n]) => `${n} × ${t}`);
  if (sk.length) notes.push(`not shown: ${sk.join(", ")}`);
  if (d.mirrored) notes.push("this project is mirrored (MirrorX/MirrorY): check that the dimensions line up");
  setStatus(`Loaded ${name}: ${d.items.length} shapes${notes.length ? "; " + notes.join("; ") : ""}. ${PROMPTS[mode][0]}`, notes.length > 0);
}
async function loadFile(f) {
  if (!f) return;
  if (!/\.lbrn2$/i.test(f.name)) return setStatus(`${f.name}: please use a LightBurn project (.lbrn2). Save it in LightBurn first.`, true);
  load(await f.text(), f.name);
}
$("openBtn").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", (e) => { loadFile(e.target.files[0]); e.target.value = ""; });
let dragDepth = 0;
window.addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth++; $("drop").classList.add("on"); });
window.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("drop").classList.remove("on"); } });
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => { e.preventDefault(); dragDepth = 0; $("drop").classList.remove("on"); loadFile(e.dataTransfer.files[0]); });

// ---------- hand-off ----------
// In LightBurn's browser a download goes to LightBurn and is imported; with Shift held it keeps
// its coordinates. Elsewhere it is saved as a file.

function handOff(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/octet-stream" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
if (!inLightBurn) {
  $("send").textContent = "Download .lbrn2";
  $("sendHint").innerHTML = "Import the file in LightBurn with <b>Shift</b> held, so the dimensions keep their position.";
}
$("send").addEventListener("click", (e) => {
  // A real click without Shift would centre the dimensions on the bed: refuse it. Clicks from a
  // script (isTrusted false, e.g. automated tests) aren't checked.
  if (inLightBurn && e.isTrusted && !e.shiftKey) return setStatus("Hold Shift while you click Send (and keep holding it for a moment), so the dimensions land on your drawing.", true);
  try {
    handOff(FILE_NAME, makeFile(read()));
    setStatus(inLightBurn ? `Sent ${dims.length} dimension${dims.length === 1 ? "" : "s"} to LightBurn.` : "Downloaded. Import it in LightBurn with Shift held.");
  } catch (err) { setStatus(String(err.message ?? err), true); }
});

// ---------- start: the example part with a few dimensions ----------

dims = JSON.parse(DEFAULTS.dims);
drawing = readDrawing(samplePartFile());
$("fileName").textContent = "Example part. Open your own saved project to start.";
renderDrawing(); syncDims(); renderDims(); setMode("h");
requestAnimationFrame(fit);
setStatus("Ready. Open a saved LightBurn project (or drop it here), or try the example.");
