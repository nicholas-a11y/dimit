// The page: load a saved LightBurn project, pick dimensions on it, edit them, hand them to LightBurn.
// The file itself is made by tool.js (makeFile), from the form's fields; the list of dimensions is
// the hidden "dims" field, so the starter's contract (DEFAULTS <-> form fields, #send) still holds.

import { DEFAULTS, FILE_NAME, makeFile, makeProject, grips, moveGrip, crossing } from "./tool.js";
import { readDrawing, findSnap, SNAP_KINDS, nearestCircle, nearestItem, nearestLine } from "./read.js";
import { samplePartFile } from "./sample-part.js";

const $ = (id) => document.getElementById(id);
const form = $("options"), svg = $("canvas"), statusEl = $("status"), wrap = $("canvasWrap");
const inLightBurn = /QtWebEngine/.test(navigator.userAgent); // LightBurn's built-in browser
const SVGNS = "http://www.w3.org/2000/svg";
const NAMES = { s: "Select", h: "Horizontal", v: "Vertical", a: "Aligned", g: "Angle", d: "Diameter", r: "Radius", l: "Leader", o: "Overall size" };
const LINEAR = ["Click the first point.", "Click the second point.", "Click where the dimension line goes."];
const PROMPTS = {
  s: ["Click a dimension to select it. Drag its handles to move it; double-click (or Enter) to change its text; Delete removes it."],
  h: LINEAR, v: LINEAR, a: LINEAR,
  d: ["Click a circle.", "Click where the label goes."],
  r: ["Click a circle.", "Click where the label goes."],
  l: ["Click where the arrow points.", "Click where the text goes."],
  o: ["Click a part: its width and height are added."],
};
const ANGLE_LINES = ["Click a line (or a point, for a three-point angle).", "Click the second line.", "Click where the arc goes. Its side picks which angle is measured."];
const ANGLE_POINTS = [ANGLE_LINES[0], "Click the first point the angle is measured to.", "Click the second point.", ANGLE_LINES[2]];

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
  renderDims(); renderOverlay();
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
let mode = "s";
let picks = [];              // what was picked so far for the dimension being made: points, { line }, or a circle
let hover = null;            // pointer position in mm
let snap = null;             // object snap under the pointer: { p, kind }
let hoverLine = null;        // Angle: the line under the pointer, [a, b]
let view = null;             // { x, y, w, h }: the SVG viewBox (y is flipped: v = -y)
let sel = -1;                // selected dimension
let hot = -1;                // dimension under the pointer (Select)
let drag = null;             // dragging a handle: { i, keys, snap, moved }
let editing = null;          // the text editor: { i, orig } for a dimension, { leader } for a new leader
let history = [], future = []; // undo / redo: earlier and later dims, as JSON

const setStatus = (msg, error = false) => { statusEl.textContent = msg; statusEl.classList.toggle("error", error); };
const syncDims = () => { form.elements.dims.value = JSON.stringify(dims); };
const tol = () => 10 * pxToMm();

// ---------- SVG scaffolding ----------

const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent?.append(e);
  return e;
};
const world = el("g", { transform: "scale(1,-1)" }, svg);
const gDrawing = el("g", { "pointer-events": "none" }, world), gDims = el("g", {}, world), gOverlay = el("g", { "pointer-events": "none" }, world);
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
// a point in mm -> pixels inside the canvas box
function toScreen(p) {
  const pt = svg.createSVGPoint();
  pt.x = p[0]; pt.y = p[1];
  const q = pt.matrixTransform(world.getScreenCTM()), r = wrap.getBoundingClientRect();
  return [q.x - r.left, q.y - r.top];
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

// tool.js shapes -> SVG (lines, Beziers, closed arrowheads, text). `hit`: add wide invisible
// strokes so the pointer finds the dimension easily.
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
function drawShape(s, m, parent, stroke, width = 1, hit = false) {
  const t = mul(m, s.transform);
  if (s.type === "Group") { for (const c of s.children) drawShape(c, t, parent, stroke, width, hit); return; }
  if (s.type === "Path") {
    const v = s.vertices.map((p) => [t[0] * p.x + t[2] * p.y + t[4], t[1] * p.x + t[3] * p.y + t[5]]);
    const tc = (c) => [t[0] * c.x + t[2] * c.y + t[4], t[1] * c.x + t[3] * c.y + t[5]];
    const closed = s.segments.length > 2 && s.segments.at(-1).to === s.segments[0].from;
    const d = "M" + s.segments.map((g, i) => (i ? "" : `${v[g.from][0]} ${v[g.from][1]}`) +
      (g.kind === "bezier" ? `C${tc(s.vertices[g.from].c0).join(" ")} ${tc(s.vertices[g.to].c1).join(" ")} ${v[g.to].join(" ")}` : `L${v[g.to][0]} ${v[g.to][1]}`)).join("") + (closed ? "Z" : "");
    el("path", { d, fill: closed ? stroke : "none", stroke, "stroke-width": width, "vector-effect": "non-scaling-stroke" }, parent);
    if (hit) el("path", { d, fill: "none", stroke: "transparent", "stroke-width": 12, "vector-effect": "non-scaling-stroke", "pointer-events": "stroke" }, parent);
  } else if (s.type === "Text") {
    // LightBurn puts the last line's baseline on the origin; earlier lines are above it
    const tm = mul(t, [1, 0, 0, -1, 0, 0]), lines = s.text.split(/\r?\n/);
    const e = el("text", {
      transform: `matrix(${tm.join(" ")})`, "font-size": s.size, "font-family": s.font ?? "Arial", fill: stroke,
      "text-anchor": { left: "start", center: "middle", right: "end" }[s.alignH ?? "left"], "dominant-baseline": "alphabetic",
      "pointer-events": hit ? "bounding-box" : "none",
    }, parent);
    lines.forEach((ln, i) => {
      const ts = el("tspan", { x: 0, y: -(lines.length - 1 - i) * 1.115 * s.size }, e);
      ts.textContent = ln || " ";
    });
  }
}
function boxOfShapes(shapes) {
  const pts = [];
  const walk = (s, m) => {
    const t = mul(m, s.transform);
    if (s.type === "Group") s.children.forEach((c) => walk(c, t));
    else if (s.type === "Path") for (const p of s.vertices) pts.push([t[0] * p.x + t[2] * p.y + t[4], t[1] * p.x + t[3] * p.y + t[5]]);
    else if (s.type === "Text") { // roughly: Arial is about 0.55 × the size wide per character
      const lines = s.text.split(/\r?\n/), w = 0.55 * s.size * Math.max(...lines.map((l) => l.length)), h = 1.115 * s.size * lines.length;
      for (const [x, y] of [[-w, 0], [w, 0], [-w, h], [w, h]]) pts.push([t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]]);
    }
  };
  shapes.forEach((s) => walk(s, [1, 0, 0, 1, 0, 0]));
  if (!pts.length) return null;
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
}
function safeProject(extra = []) {
  try { return makeProject({ ...read(), dims: [...dims, ...extra] }); } catch { return null; }
}
const valid = (list) => { try { makeProject({ ...read(), dims: list }); return true; } catch { return false; } };

// The point a click would pick: the snap if there is one, else the pointer.
const aim = () => snap?.p ?? hover;
const angleByPoints = () => mode === "g" && picks.length > 0 && !picks[0].line;
// Does the next click pick a point (so snaps apply)? Not when it picks a circle, a part or a line.
function picksPoint() {
  if (drag) return drag.snap;
  if ("hval".includes(mode)) return true;
  if ("dr".includes(mode)) return picks.length === 1;
  if (mode === "g") return picks.length === 0 ? !hoverLine : angleByPoints() || picks.length === 2;
  return false;
}

function pending() {
  if (!hover) return null;
  const at = aim();
  if ("hva".includes(mode) && picks.length === 2) return { type: mode, p1: picks[0], p2: picks[1], at };
  if ("dr".includes(mode) && picks.length === 1) return { type: mode, c: picks[0].c, r: picks[0].r, at };
  if (mode === "g" && !angleByPoints() && picks.length === 2) return { type: "g", l1: picks[0].line, l2: picks[1].line, at };
  if (mode === "g" && angleByPoints() && picks.length === 3) return { type: "g", l1: [picks[0], picks[1]], l2: [picks[0], picks[2]], at };
  if (mode === "l" && picks.length === 1) return { type: "l", p: picks[0], at, txt: "Text" };
  return null;
}

function renderDims() {
  gDims.replaceChildren();
  let p;
  try { p = makeProject(read()); } catch (err) { setStatus(err.message, true); return; }
  p.shapes.forEach((s, i) => {
    const g = el("g", { "data-i": i, class: "dim" }, gDims);
    drawShape(s, [1, 0, 0, 1, 0, 0], g, i === sel ? "#d81b60" : "#1a6be0", i === hot || i === sel ? 2 : 1, mode === "s");
  });
  const pend = editing?.leader ?? pending();
  if (pend) { const q = safeProject([pend]); if (q) drawShape(q.shapes.at(-1), [1, 0, 0, 1, 0, 0], gDims, "#e07b00"); }
}

function renderOverlay() {
  gOverlay.replaceChildren();
  const k = pxToMm();
  const mark = (p, colourName, size = 5, fill = "none") => el("rect", { x: p[0] - size * k, y: p[1] - size * k, width: 2 * size * k, height: 2 * size * k, fill, stroke: colourName, "stroke-width": 1.5, "vector-effect": "non-scaling-stroke" }, gOverlay);
  const dash = (a, b) => el("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: "#e07b00", "stroke-dasharray": "4 3", "stroke-width": 1, "vector-effect": "non-scaling-stroke" }, gOverlay);
  const thick = (l) => el("line", { x1: l[0][0], y1: l[0][1], x2: l[1][0], y2: l[1][1], stroke: "#e07b00", "stroke-width": 4, opacity: 0.6, "stroke-linecap": "round", "vector-effect": "non-scaling-stroke" }, gOverlay);
  if ("hval".includes(mode)) {
    for (const p of picks) mark(p, "#e07b00", 3);
    if (picks.length === 1 && hover && mode !== "l") dash(picks[0], aim());
  }
  if (mode === "g") {
    for (const p of picks) if (p.line) thick(p.line); else mark(p, "#e07b00", 3);
    if (hoverLine && !angleByPoints() && picks.length < 2) thick(hoverLine);
    if (angleByPoints() && hover && picks.length < 3) dash(picks[0], aim());
    if (angleByPoints() && picks.length >= 2) dash(picks[0], picks[1]);
  }
  if (sel >= 0 && mode === "s" && !editing) {
    try { for (const g of grips(read(), sel)) mark(g.p, "#d81b60", 4, "#fff"); } catch { /* invalid style: nothing to show */ }
  }
  if (snap) {
    mark(snap.p, "#d00");
    // the snap's name beside the marker, upright (the world group is flipped in y)
    const t = el("text", { x: snap.p[0] + 8 * k, y: -(snap.p[1] + 8 * k), transform: "scale(1,-1)", "font-size": 12 * k, fill: "#d00", "font-family": "system-ui, sans-serif" }, gOverlay);
    t.textContent = SNAP_LABELS[snap.kind];
  }
  if ("dr".includes(mode) && hover && drawing) {
    const c = picks[0] ?? nearestCircle(drawing, hover, tol());
    if (c) el("circle", { cx: c.c[0], cy: c.c[1], r: c.r, fill: "none", stroke: "#e07b00", "stroke-width": 3, opacity: 0.6, "vector-effect": "non-scaling-stroke" }, gOverlay);
  }
  if (mode === "o" && hover && drawing) {
    const it = nearestItem(drawing, hover, tol());
    if (it) el("rect", { x: it.box[0], y: it.box[1], width: it.box[2] - it.box[0], height: it.box[3] - it.box[1], fill: "rgba(224,123,0,.08)", stroke: "#e07b00", "stroke-dasharray": "4 3", "stroke-width": 1, "vector-effect": "non-scaling-stroke" }, gOverlay);
  }
  placeToolbar();
}

// ---------- the selected dimension: toolbar, text editor ----------

const toolbar = $("seltools"), editor = $("editor"), editBox = $("editText");
function placeToolbar() {
  const g = sel >= 0 && mode === "s" && !editing && !drag && gDims.querySelector(`[data-i="${sel}"]`);
  toolbar.hidden = !g;
  if (!g) return;
  const r = g.getBoundingClientRect(), w = wrap.getBoundingClientRect();
  const x = Math.min(Math.max(r.right - w.left + 6, 4), w.width - toolbar.offsetWidth - 4);
  const y = Math.min(Math.max(r.top - w.top - toolbar.offsetHeight - 6, 4), w.height - toolbar.offsetHeight - 4);
  toolbar.style.left = `${x}px`; toolbar.style.top = `${y}px`;
}
function select(i) {
  sel = i;
  renderDims(); renderOverlay();
  if (i >= 0) setStatus(`Selected: ${NAMES[dims[i].type]}. Drag a handle to move it; double-click or Enter to change its text; Delete removes it.`);
  else prompt();
}
function removeSelected() {
  if (sel < 0) return;
  const next = dims.filter((_, j) => j !== sel);
  sel = -1; hot = -1;
  commit(next);
  setStatus("Dimension removed. Ctrl+Z brings it back.");
}
$("selEdit").addEventListener("click", () => openEditor(sel));
$("selDelete").addEventListener("click", removeSelected);

// The editor sits over the dimension's text. For a measured dimension it starts as "<>", which
// stands for the measurement. Enter applies, Shift+Enter starts a new line, Esc cancels.
function openEditor(i, leader = null) {
  if (i < 0 && !leader) return;
  const d = leader ?? dims[i];
  editing = leader ? { leader } : { i, orig: structuredClone(d) };
  const g = leader ? null : gDims.querySelector(`[data-i="${i}"] text`);
  const w = wrap.getBoundingClientRect();
  let x, y;
  if (g) { const r = g.getBoundingClientRect(); x = r.left - w.left; y = r.bottom - w.top + 4; }
  else [x, y] = toScreen(leader.at).map((v, j) => v + (j ? 10 : 6));
  editBox.value = leader ? "" : d.txt ?? "<>";
  $("editHint").textContent = leader
    ? "Type the leader's text. Enter applies, Shift+Enter starts a new line, Esc cancels."
    : "<> is the measured value; type around it (e.g. 4× <> THRU) or replace it. Enter applies, Shift+Enter: new line, Esc cancels.";
  editor.hidden = false;
  editor.style.left = `${Math.min(Math.max(x, 4), w.width - editor.offsetWidth - 4)}px`;
  editor.style.top = `${Math.min(Math.max(y, 4), w.height - editor.offsetHeight - 4)}px`;
  editBox.focus(); editBox.select();
  renderDims(); renderOverlay();
}
function closeEditor(apply) {
  if (!editing) return;
  const ed = editing; editing = null; editor.hidden = true;
  const txt = editBox.value.replace(/\s+$/, "");
  if (ed.leader) {
    if (apply && txt.trim()) { commit([...dims, { ...ed.leader, txt }]); setStatus("Leader added."); }
    else { renderDims(); renderOverlay(); prompt(); }
    return;
  }
  dims[ed.i] = ed.orig; // undo the live preview, then commit properly
  if (apply) {
    const d = structuredClone(ed.orig);
    if (txt.trim() && txt !== "<>") d.txt = txt; else if (d.type === "l") return changed(); else delete d.txt;
    if (JSON.stringify(d) !== JSON.stringify(ed.orig)) commit(dims.map((x, j) => (j === ed.i ? d : x)));
    else changed();
  } else changed();
}
editBox.addEventListener("input", () => {
  if (!editing) return;
  const txt = editBox.value;
  if (editing.leader) editing.leader.txt = txt.trim() ? txt : "Text";
  else {
    const d = structuredClone(editing.orig);
    if (txt.trim() && txt !== "<>") d.txt = txt; else if (d.type !== "l") delete d.txt;
    dims[editing.i] = d; syncDims();
  }
  renderDims();
});
editBox.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); closeEditor(true); }
  else if (e.key === "Escape") { e.preventDefault(); closeEditor(false); }
  e.stopPropagation();
});
editBox.addEventListener("blur", () => closeEditor(true));

// ---------- changes and undo ----------

function changed() { syncDims(); renderDims(); renderOverlay(); }
function commit(next) {
  history.push(JSON.stringify(dims)); future = [];
  if (history.length > 200) history.shift();
  dims = next;
  if (sel >= dims.length) sel = -1;
  changed();
}
function undo() {
  if (picks.length) { picks.pop(); prompt(); refreshSnap(); return; }
  if (!history.length) return setStatus("Nothing to undo.");
  future.push(JSON.stringify(dims)); dims = JSON.parse(history.pop());
  if (sel >= dims.length) sel = -1;
  changed(); setStatus("Undone. Ctrl+Y redoes.");
}
function redo() {
  if (!future.length) return setStatus("Nothing to redo.");
  history.push(JSON.stringify(dims)); dims = JSON.parse(future.pop());
  if (sel >= dims.length) sel = -1;
  changed(); setStatus("Redone.");
}

function prompt() {
  const list = mode === "g" ? (angleByPoints() ? ANGLE_POINTS : ANGLE_LINES) : PROMPTS[mode];
  setStatus(`${NAMES[mode]}: ${list[Math.min(picks.length, list.length - 1)]}${mode === "s" ? "" : " Esc: back to Select."}`);
}

// ---------- modes and picking ----------

function setMode(m) {
  if (editing) closeEditor(true);
  mode = m; picks = []; hot = -1;
  if (m !== "s") sel = -1;
  for (const b of document.querySelectorAll("button.mode")) b.setAttribute("aria-pressed", String(b.dataset.mode === m));
  svg.style.cursor = m === "s" ? "default" : "crosshair";
  prompt(); refreshSnap();
}
for (const b of document.querySelectorAll("button.mode")) b.addEventListener("click", () => setMode(b.dataset.mode));

const samePoint = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;

function click(p) {
  updateSnap(p);
  if (picksPoint()) p = [...(snap?.p ?? p)];
  if ("hva".includes(mode)) {
    if (picks.length < 2) {
      if (picks.length === 1 && samePoint(p, picks[0])) return setStatus("That's the same point. Click a different one.", true);
      if (picks.length === 1 && mode !== "a") {
        const along = mode === "h" ? Math.abs(p[0] - picks[0][0]) : Math.abs(p[1] - picks[0][1]);
        if (along < 1e-6) return setStatus(`Those points are level, so the ${NAMES[mode].toLowerCase()} distance is 0. Pick another point, or use Aligned.`, true);
      }
      picks.push(p);
    } else {
      const d = { type: mode, p1: picks[0], p2: picks[1], at: p };
      picks = [];
      commit([...dims, d]);
    }
  } else if ("dr".includes(mode)) {
    if (!picks.length) {
      const c = drawing && nearestCircle(drawing, p, tol());
      if (!c) return setStatus("No circle there. Click on (or inside) a round hole or circle.", true);
      picks.push(c);
    } else {
      const d = { type: mode, c: picks[0].c, r: picks[0].r, at: p };
      picks = [];
      commit([...dims, d]);
    }
  } else if (mode === "g") {
    if (!picks.length) {
      const line = drawing && nearestLine(drawing, p, tol());
      picks.push(line ? { line } : p);
    } else if (!angleByPoints() && picks.length === 1) {
      const line = drawing && nearestLine(drawing, p, tol());
      if (!line) return setStatus("No straight line there. Click a straight edge.", true);
      if (!crossing(picks[0].line, line)) return setStatus("Those lines are parallel, so they make no angle. Click another line.", true);
      picks.push({ line });
    } else if (angleByPoints() && picks.length < 3) {
      if (picks.some((q) => samePoint(q, p))) return setStatus("That point was picked already. Click a different one.", true);
      if (picks.length === 2 && !crossing([picks[0], picks[1]], [picks[0], p])) return setStatus("That point is in line with the others, so there's no angle. Click another point.", true);
      picks.push(p);
    } else {
      const d = angleByPoints()
        ? { type: "g", l1: [picks[0], picks[1]], l2: [picks[0], picks[2]], at: p }
        : { type: "g", l1: picks[0].line, l2: picks[1].line, at: p };
      picks = [];
      commit([...dims, d]);
    }
  } else if (mode === "l") {
    if (!picks.length) picks.push(p);
    else {
      const leader = { type: "l", p: picks[0], at: p, txt: "Text" };
      picks = [];
      snap = null;
      openEditor(-1, leader);
      return;
    }
  } else if (mode === "o") {
    const it = drawing && nearestItem(drawing, p, tol());
    if (!it) return setStatus("No part there. Click on a shape's outline.", true);
    const off = Number(form.elements.offset.value) || 0;
    const [x0, y0, x1, y1] = it.box;
    commit([...dims,
      { type: "h", p1: [x0, y0], p2: [x1, y0], at: [(x0 + x1) / 2, y0 - off] },
      { type: "v", p1: [x0, y0], p2: [x0, y1], at: [x0 - off, (y0 + y1) / 2] }]);
  }
  prompt(); refreshSnap();
}

function updateSnap(p) {
  hoverLine = mode === "g" && p && drawing && picks.length < 2 && !angleByPoints() && !drag ? nearestLine(drawing, p, tol()) : null;
  const on = activeKinds();
  const from = drag ? null : ("hva".includes(mode) && picks.length === 1) || (angleByPoints() && picks.length < 3) ? picks[0] : null;
  snap = drawing && p && picksPoint() && on.length ? findSnap(drawing, p, tol(), { on, from }) : null;
}
function refreshSnap() { updateSnap(hover); renderDims(); renderOverlay(); }

// The dimension under the pointer (Select), from the SVG's own hit test.
function dimAt(e) {
  const t = document.elementFromPoint(e.clientX, e.clientY)?.closest?.("[data-i]");
  return t && gDims.contains(t) ? Number(t.dataset.i) : -1;
}
// The handle of the selected dimension under the pointer.
function gripAt(p) {
  if (sel < 0) return null;
  let best = null, bestD = 7 * pxToMm();
  try {
    for (const g of grips(read(), sel)) { const d = Math.hypot(g.p[0] - p[0], g.p[1] - p[1]); if (d <= bestD) { bestD = d; best = g; } }
  } catch { return null; }
  return best;
}

// pointer: a click picks (or selects), a drag pans (or moves a handle), the wheel zooms
let down = null;
svg.addEventListener("pointerdown", (e) => {
  if (editing) return;
  down = { x: e.clientX, y: e.clientY, view: { ...view }, panning: e.button !== 0, button: e.button };
  svg.setPointerCapture(e.pointerId);
  if (e.button === 1) e.preventDefault();
  if (e.button === 0 && mode === "s") {
    const g = gripAt(toWorld(e));
    if (g) { drag = { i: sel, keys: g.keys, snap: g.snap, moved: false, before: JSON.stringify(dims) }; down = null; }
  }
});
svg.addEventListener("pointermove", (e) => {
  altHeld = e.altKey;
  if (drag) {
    hover = toWorld(e);
    updateSnap(hover);
    const p = drag.snap ? aim() : hover;
    try {
      const d = moveGrip(read(), drag.i, drag.keys, p), next = dims.map((x, j) => (j === drag.i ? d : x));
      if (valid(next)) { dims = next; drag.moved = true; syncDims(); }
    } catch { /* keep the last good position */ }
    renderDims(); renderOverlay();
    return;
  }
  if (down) {
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (!down.panning && Math.hypot(dx, dy) > 4) down.panning = true;
    if (down.panning) { const k = pxToMm(); setView({ ...down.view, x: down.view.x - dx * k, y: down.view.y - dy * k }); return; }
  }
  hover = toWorld(e);
  if (mode === "s" && !editing) {
    const h = gripAt(hover) ? sel : dimAt(e);
    svg.style.cursor = gripAt(hover) ? "move" : h >= 0 ? "pointer" : "default";
    if (h !== hot) { hot = h; renderDims(); }
    renderOverlay();
    return;
  }
  updateSnap(hover);
  renderDims(); renderOverlay();
});
// Double-clicks are found here, not with "dblclick": every click redraws the dimensions, so the
// browser sees two different elements and sends no dblclick.
let lastTap = null;
function tap(e, i) {
  const now = performance.now(), dbl = lastTap && now - lastTap.t < 450 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 6 && lastTap.i === i;
  lastTap = dbl ? null : { t: now, x: e.clientX, y: e.clientY, i };
  if (dbl && i >= 0) { sel = i; openEditor(i); } else select(i);
}
svg.addEventListener("pointerup", (e) => {
  if (drag) {
    const d = drag; drag = null; snap = null;
    if (d.moved) { history.push(d.before); future = []; lastTap = null; changed(); }
    else tap(e, d.i); // pressed a handle without moving: a click on the dimension
    return;
  }
  if (down && !down.panning && down.button === 0) {
    if (mode === "s") tap(e, dimAt(e));
    else click(toWorld(e));
  }
  down = null;
});
svg.addEventListener("pointerleave", () => { if (drag) return; hover = null; snap = null; hoverLine = null; if (hot >= 0) hot = -1; renderDims(); renderOverlay(); });
svg.addEventListener("contextmenu", (e) => e.preventDefault());
svg.addEventListener("wheel", (e) => {
  e.preventDefault();
  const [x, y] = toWorld(e), f = Math.exp(e.deltaY * 0.0015), vy = -y;
  setView({ x: x - (x - view.x) * f, y: vy - (vy - view.y) * f, w: view.w * f, h: view.h * f });
}, { passive: false });
new ResizeObserver(() => { if (view) { const a = svg.clientWidth / Math.max(svg.clientHeight, 1); setView({ ...view, h: view.w / a }); } }).observe(svg);

$("undo").addEventListener("click", undo);
$("clear").addEventListener("click", () => { if (dims.length && confirm("Remove all dimensions?")) { picks = []; sel = -1; commit([]); prompt(); } });
$("fit").addEventListener("click", fit);
for (const type of ["keydown", "keyup"]) document.addEventListener(type, (e) => {
  if (e.key !== "Alt" || altHeld === (type === "keydown")) return;
  e.preventDefault(); // keep the browser's menu bar from taking focus
  altHeld = type === "keydown"; refreshSnap();
});
window.addEventListener("blur", () => { if (altHeld) { altHeld = false; refreshSnap(); } });
document.addEventListener("keydown", (e) => {
  if (e.target.closest?.("input, select, textarea")) return;
  const key = e.key.toLowerCase();
  if (e.key === "Escape") {
    if (picks.length) { picks = []; prompt(); refreshSnap(); }
    else if (mode !== "s") setMode("s");
    else select(-1);
  } else if ((e.ctrlKey || e.metaKey) && key === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if ((e.ctrlKey || e.metaKey) && key === "y") { e.preventDefault(); redo(); }
  else if ((e.key === "Delete" || e.key === "Backspace") && mode === "s" && sel >= 0) { e.preventDefault(); removeSelected(); }
  else if (e.key === "Enter" && mode === "s" && sel >= 0) { e.preventDefault(); openEditor(sel); }
  else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    if (NAMES[key]) setMode(key); else if (key === "f") fit();
  }
});

// ---------- loading a project ----------

function load(text, name) {
  let d;
  try { d = readDrawing(text); } catch (err) { setStatus(`${name}: ${err.message}`, true); return; }
  if (!d.items.length) { setStatus(`${name}: no shapes found.`, true); return; }
  if (editing) closeEditor(false);
  drawing = d; dims = []; picks = []; sel = -1; hot = -1; history = []; future = [];
  $("fileName").textContent = name;
  renderDrawing(); syncDims(); fit(); renderDims();
  const notes = [];
  const sk = Object.entries(d.skipped).map(([t, n]) => `${n} × ${t}`);
  if (sk.length) notes.push(`not shown: ${sk.join(", ")}`);
  if (d.mirrored) notes.push("this project is mirrored (MirrorX/MirrorY): check that the dimensions line up");
  setStatus(`Loaded ${name}: ${d.items.length} shapes${notes.length ? "; " + notes.join("; ") : ""}. Choose a dimension type above.`, notes.length > 0);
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
renderDrawing(); syncDims(); renderDims(); setMode("s");
requestAnimationFrame(fit);
setStatus("Ready. Open a saved LightBurn project (or drop it here), or try the example. Pick a dimension type above, or click a dimension to edit it.");
