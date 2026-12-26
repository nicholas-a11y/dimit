// The page: load a saved LightBurn project, pick dimensions on it, edit them, hand them to LightBurn.
// The file itself is made by tool.js (makeFile), from the form's fields; the list of dimensions is
// the hidden "dims" field, so the starter's contract (DEFAULTS <-> form fields, #send) still holds.

import { DEFAULTS, LAYER_COLOURS, ARROW_STYLES, UNITS, FILE_NAME, makeFile, makeProject, grips, moveGrip, crossing, angleRay, arrowOutside, label, shareJoints, boxOfShapes, sheetFor, union, setTextMeasure, SHX_SCALE, isShx, SCALES, NUMBERS, FRACS, MARKS, SEPS, ZEROS, CENTRES, FITS } from "./tool.js";
import { readDrawing, outlines, flatten, findSnap, trackLines, SNAP_KINDS, nearestCircle, nearestItem, nearestOutline, nearestLine, nearestArc, sideAt, mainDirection, frameDirection, edgeDirection, boxAlong, defaultMaterialLayer } from "./read.js";
import { recognise } from "./recognise.js";
import { lightBurnSvgToProject, isLightBurnSvg } from "./svg.js";
import { FIELDS, PAGES, TEMPLATES, TB_DEFAULTS, scaleLabel } from "./titleblock.js";
import { BUILT_IN, STYLE_KEYS, LENGTHS, AUTO_LENGTHS, autoLength, loadMine, saveMine, clean, sameStyle, allStyles, findStyle, newId } from "./styles.js";
import { samplePartFile } from "./sample-part.js";
import { exampleFor } from "./examples.js";
import { packStyle, unpackStyle, codeIn, describeStyle } from "./share.js";
import { makePdf, printSheet } from "./print.js";
import { icon } from "./icons.js";
import { addShx, shxDrawable, shxShape, shxText, shxRecommended } from "./shx.js";
import { SANS, isSans, sansShape, sansText, sansFace, sansName, sansUseFilled, sansFilledReady } from "./sans.js";
// Dimit Sans's filled outlines are a file of their own, loaded the first time they're needed
let filledLoad = null;
const ensureFilled = () => filledLoad ??= import("./sans-filled.js").then((m) => { sansUseFilled(m.FILLED); redrawText(); }, () => { filledLoad = null; });
import { renderSteps, STEP_CSS, KEYS } from "./help.js";

const $ = (id) => document.getElementById(id);
const form = $("options"), svg = $("canvas"), statusEl = $("status"), wrap = $("canvasWrap");
const inLightBurn = /QtWebEngine/.test(navigator.userAgent); // LightBurn's built-in browser
// LightBurn 2.3 names itself in the user agent ("… Safari/537.36 LightBurn/2.3.00 <suffix>"); 2.2 and
// MillMage don't. 2.3 has a per-tool setting, Keep the file's coordinates, that imports as if Shift
// were held. The page can't see that setting, so the user confirms it once (kept in localStorage).
const lbVersion = (() => {
  const m = /\bLightBurn\/(\d+)\.(\d+)\.(\d+)(\S*)/.exec(navigator.userAgent);
  return m ? { major: +m[1], minor: +m[2], text: `${m[1]}.${m[2]}.${m[3]}${m[4]}` } : null;
})();
const lb23 = inLightBurn && !!lbVersion && (lbVersion.major > 2 || (lbVersion.major === 2 && lbVersion.minor >= 3));
const KEEP_KEY = "dimit.keepCoords";
let keepCoords = lb23 && (() => { try { return localStorage.getItem(KEEP_KEY) === "1"; } catch { return false; } })();
const SVGNS = "http://www.w3.org/2000/svg";
const NAMES = { s: "Select", h: "Horizontal", v: "Vertical", a: "Aligned", g: "Angle", d: "Diameter", r: "Radius", l: "Note", o: "Overall size" };
const LINEAR = [`Click a straight side (to its corners, past any rounding), or the first point (hold ${KEYS.ctrl} for a point on a side: Near, Perpendicular, Tangent).`, "Click the second point.", "Click where the dimension line goes."];
const CHAIN = [LINEAR[0], LINEAR[1], "Click where the dimension line goes, or click another point in line (a Cross on the dashed line) to add it to the chain."];
// Horizontal and Vertical: any snap point joins (its own extension line runs to it); placing over one needs Alt held
const CHAIN_HV = [LINEAR[0], LINEAR[1], `Click where the dimension line goes, or click more points to add them (at any height: each gets its own extension line; hold ${KEYS.alt} to place the line over a point).`];
const PROMPTS = {
  s: ["Click a dimension to select it, or drag a window round several (Shift+click adds one, Ctrl+click adds or takes one away). Drag its handles to move it; double-click (or Enter) to change its text; Delete removes it. Pan: right-drag or Space+drag."],
  h: CHAIN_HV, v: CHAIN_HV, a: CHAIN,
  d: [`Click a circle. Tap ${KEYS.alt} to swap the arrows: one pointing in from outside, or arrows on the circle.`, "Click where the label goes (hold Shift for steps of 45°; with Shift, come back to the centre to lock the line across the circle)."],
  r: [`Click a circle. Tap ${KEYS.alt} to swap the arrows: one pointing in from outside, or arrows on the circle.`, "Click where the label goes (hold Shift for steps of 45°)."],
  l: ["Click where the arrow points, or hold Alt and click where text alone goes.", "Click where the text goes (hold Shift for steps of 45°)."],
  o: ["Click an outline (one letter, a hole, a part's edge): its width and height are added, along its turn if it's turned (hover a straight edge to measure along that one). To size several together, drag a window round them or Shift+click each, then click."],
};
const ANGLE_LINES = ["Click a line, an arc, or a point (three points: an end, the vertex, the other end).", "Click the second line, or click empty space for its angle from horizontal or vertical: the corner is the end you move towards; move out sideways for horizontal, up or down for vertical (where you click picks which angle). Hold Shift to keep the angle shown while you move further out.", "Click where the arc goes. Its side picks which angle is measured; across the vertex, the angle the long way round (over 180°). Hold Shift to keep the angle shown while you move further out."];
const ANGLE_POINTS = [ANGLE_LINES[0], "Click the vertex: the corner, or an arc's centre.", "Click the other end.", ANGLE_LINES[2]];
const ANGLE_ARC = [ANGLE_LINES[0], "Click where the dimension goes: on the arc's side, the arc's angle; on the open side, the rest of the turn. Hold Shift to keep the angle shown while you move further out."];

// ---------- form ----------

const layerSel = form.elements.layer;
const LAYER_NAMES = [[30, "T1 (tool layer)"], [31, "T2 (tool layer)"], ...Array.from({ length: 30 }, (_, i) => [i, `C${String(i).padStart(2, "0")}`])];
for (const [v, t] of LAYER_NAMES) layerSel.append(new Option(t, v));
// arrowheads and text: the dimensions' layer, or one of their own
for (const name of ["arrowLayer", "textLayer"]) {
  form.elements[name].append(new Option("Same", -1), ...LAYER_NAMES.map(([v, t]) => new Option(t.replace(" (tool layer)", ""), v)));
}
for (const [k, [label]] of Object.entries(ARROW_STYLES)) { form.elements.arrowStyle.append(new Option(label, k)); form.elements.noteArrow.append(new Option(label, k)); form.elements.roundArrow.append(new Option(label, k)); }
// The automatic text gap and landing show their length in the empty field.
const showAutoLengths = () => {
  const ts = Number(form.elements.textSize.value) || 0, U = UNITS[form.elements.units.value] ?? 1;
  for (const k of AUTO_LENGTHS) form.elements[k].placeholder = `auto (${+(autoLength(k, { textSize: ts * U }) / U).toFixed(U === 1 ? 2 : 3)})`;
};
const showArrowPic = () => $("arrowPic").replaceChildren(icon("head-" + form.elements.arrowStyle.value, 26));
// LightBurn lines text up by its ink, so a note's box is sized from the inked width of its text,
// measured here in the same font.
{
  const ctx = document.createElement("canvas").getContext("2d");
  if (ctx) setTextMeasure((font, size, str) => {
    if (isSans(font)) return sansText(str, size, "left", font).width; // Dimit's own font: its letters are known
    const shx = isShx(font) ? shxText(font, str, size * SHX_SCALE) : null; // a checked SHX font: its own strokes
    if (shx) return shx.width;
    ctx.font = `100px "${font}", Arial, sans-serif`;
    const m = ctx.measureText(str);
    return Math.max(0, (m.actualBoundingBoxLeft ?? 0) + (m.actualBoundingBoxRight ?? 0)) / 100 * size;
  });
}
const STYLE_KEY = "dimit-style";
const saved = (() => { try { return JSON.parse(localStorage.getItem(STYLE_KEY) ?? "{}"); } catch { return {}; } })();
// saved before angles had their own decimals: they showed the lengths' decimals
if (saved.angleDecimals === undefined && Number.isInteger(Number(saved.decimals)) && (saved.numbers ?? "decimal") === "decimal") saved.angleDecimals = Number(saved.decimals);
for (const [k, v] of Object.entries({ ...DEFAULTS, ...saved, dims: DEFAULTS.dims, mirror: "" })) {
  const el = form.elements[k];
  if (el) el.type === "checkbox" ? (el.checked = v) : (el.value = v);
}
// (an empty text gap or landing stays empty: automatic)
// fontTry: a font being tried from the Font list (hovered, or reached with ↑/↓), shown on the drawing until the list closes
let fontTry = null;
const read = () => {
  const o = Object.fromEntries([...form.elements].filter((e) => e.name).map((e) =>
    [e.name, e.type === "checkbox" ? e.checked : AUTO_LENGTHS.includes(e.name) && e.value === "" ? "" : e.type === "number" || /^(layer|arrowLayer|textLayer)$/.test(e.name) ? Number(e.value) : e.value]));
  if (fontTry) o.font = fontTry;
  return o;
};
if (!ARROW_STYLES[form.elements.arrowStyle.value]) form.elements.arrowStyle.value = DEFAULTS.arrowStyle;
// Units: the user's own choice once they've made one; before that, a "units=in" (or "units=mm")
// in the user agent suffix of LightBurn's web tool entry; otherwise mm. A project file doesn't say
// which units LightBurn shows, so it can't be read from there.
{
  const ua = /\bunits=(mm|in|inch|inches)\b/i.exec(navigator.userAgent)?.[1].toLowerCase();
  if (!UNITS[saved.units] && ua) form.elements.units.value = ua === "mm" ? "mm" : "in";
  if (!UNITS[form.elements.units.value]) form.elements.units.value = "mm";
}
let units = form.elements.units.value;
// Switching units converts the style's lengths, and suggests 3 decimals for inches, 1 for mm.
// A field the user hasn't touched since keeps its exact length, so mm -> in -> mm gives 3 again.
const exact = {};
function changeUnits(to) {
  for (const name of [...LENGTHS, ...AUTO_LENGTHS]) {
    const e = form.elements[name], v = Number(e.value);
    if (e.value === "" || !Number.isFinite(v)) continue;
    const mm = exact[name]?.shown === e.value ? exact[name].mm : v * UNITS[units];
    e.value = String(+(mm / UNITS[to]).toFixed(to === "in" ? 4 : 2));
    exact[name] = { shown: e.value, mm };
  }
  form.elements.decimals.value = to === "in" ? 3 : 1;
  units = to;
}
const showUnits = () => { $("unitLabel").textContent = units; for (const u of document.querySelectorAll("#stylePanel .u")) u.textContent = units; if (control?.units) control.units.textContent = units; };
showArrowPic();
form.addEventListener("submit", (e) => e.preventDefault());
// The style fields sit in the Style panel, outside the form element (they belong to it through
// their form attribute), so their input events are caught on the panel too.
function onFormInput(e) {
  if (!e.target.name) return;
  if (e.target.name === "units") { changeUnits(e.target.value); showUnits(); }
  if (["units", "numbers", "scale", "centre"].includes(e.target.name)) showNumberFields();
  if (e.target.name !== "dims" && e.target.name !== "tb") {
    const { dims, tb, mirror, ...style } = read();
    localStorage.setItem(STYLE_KEY, JSON.stringify(style));
  }
  if (e.target.name === "arrowStyle") showArrowPic();
  if (e.target.name === "textSize" || e.target.name === "units") showAutoLengths();
  renderDims(); renderOverlay();
  if (STYLE_KEYS.includes(e.target.name)) showStyle();
}
form.addEventListener("input", onFormInput);
$("stylePanel").addEventListener("input", onFormInput);

// The number format's fields: only those the format uses show. Fractions and feet-inches are for
// inches; feet-inches always shows ' and ". The measurement scale is picked from the named scales, or
// typed (Other…).
const scalePick = $("scalePick");
scalePick.append(new Option("Full size (1:1)", "1"), ...SCALES.map(([n, v]) => new Option(`${n} 1:${+v.toFixed(1)}`, String(v))), new Option("Other…", "other"));
let scaleTyping = false; // Other… chosen: keep the typed scale's field open even when it matches a name
function showNumberFields() {
  const f = form.elements, inch = f.units.value === "in";
  if (!inch && f.numbers.value !== "decimal") f.numbers.value = "decimal";
  const nb = f.numbers.value;
  $("numbersRow").hidden = !inch;
  $("decimalsRow").hidden = nb !== "decimal";
  $("roundRow").hidden = nb !== "decimal";
  $("fracRow").hidden = nb === "decimal";
  $("centreSizeRow").hidden = !f.centre.value;
  $("markRow").hidden = nb === "ftin";
  f.mark.options[1].textContent = inch ? '"' : "mm";
  f.mark.options[2].hidden = !inch;
  if (!inch && f.mark.value === "word") f.mark.value = "sym";
  const sc = Number(f.scale.value) || 1;
  const named = [...scalePick.options].find((o) => o.value !== "other" && Math.abs(Number(o.value) - sc) <= 1e-6 * sc);
  if (!scaleTyping) scalePick.value = named ? named.value : "other";
  $("scaleOther").hidden = scalePick.value !== "other";
}
scalePick.addEventListener("change", () => {
  const f = form.elements;
  scaleTyping = scalePick.value === "other";
  if (scaleTyping) { $("scaleOther").hidden = false; f.scale.focus(); f.scale.select(); return; }
  f.scale.value = scalePick.value;
  onFormInput({ target: f.scale });
});
showNumberFields();
showAutoLengths();

// Scale all sizes: every length of the style times k (an automatic one follows the text size).
// The exact lengths behind the fields are scaled too, so ×2 then ×½ gives them back.
function scaleAll(k) {
  if (!(k > 0) || !Number.isFinite(k)) return;
  const U = UNITS[units];
  for (const name of [...LENGTHS, ...AUTO_LENGTHS]) {
    const e = form.elements[name];
    if (e.value === "" || !Number.isFinite(Number(e.value))) continue;
    const mm = (exact[name]?.shown === e.value ? exact[name].mm : Number(e.value) * U) * k;
    e.value = String(+(mm / U).toFixed(4));
    exact[name] = { shown: e.value, mm };
  }
  onFormInput({ target: form.elements.textSize });
  setStatus(`Every size in the style × ${+k.toFixed(4)}. Undo: scale by ${+(1 / k).toFixed(4)}.`);
}
for (const b of document.querySelectorAll(".scaleAll [data-k]")) b.addEventListener("click", () => scaleAll(Number(b.dataset.k)));
$("scaleAllGo").addEventListener("click", () => scaleAll(Number($("scaleAllK").value)));
$("scaleAllK").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); scaleAll(Number($("scaleAllK").value)); } });

// ---------- named styles ----------
// The Style list on the style row picks a whole style; the Style panel (Edit styles…) holds every
// field and the user's own styles. ↑/↓ on the list try each style on the drawing; Esc goes back.
const PICK_KEY = "dimit-style-pick";
let myStyles = loadMine();
let picked = (() => { try { return localStorage.getItem(PICK_KEY); } catch { return null; } })();
let customLabel = "Custom"; // what the list says when the fields match no style and none was picked
const setPicked = (id) => { picked = id; try { id ? localStorage.setItem(PICK_KEY, id) : localStorage.removeItem(PICK_KEY); } catch { /* not kept */ } };

/** The style in the fields, lengths in mm. */
function currentStyle() {
  const r = read(), U = UNITS[r.units] ?? 1, st = {};
  for (const k of STYLE_KEYS) st[k] = r[k];
  st.frac = Number(r.frac); st.scale = Number(r.scale) || 1; st.round = Number(r.round) || 0;
  for (const k of LENGTHS) {
    const e = form.elements[k];
    st[k] = exact[k]?.shown === e.value ? exact[k].mm : (Number(e.value) || 0) * U;
  }
  for (const k of AUTO_LENGTHS) {
    const e = form.elements[k];
    st[k] = e.value === "" ? "" : exact[k]?.shown === e.value ? exact[k].mm : (Number(e.value) || 0) * U;
  }
  return st;
}
// The style shown as chosen: the picked one while the fields still match it, else the first equal
// one. `from` is the picked style the fields no longer match ("… (changed)").
function activeStyle() {
  const cur = currentStyle(), all = allStyles(myStyles), p = all.find((s) => s.id === picked);
  if (p && sameStyle(p.style, cur)) return { active: p, from: null };
  const active = findStyle(myStyles, cur);
  return { active, from: active ? null : p ?? null };
}
function applyStyle(st) {
  adoptStyle(st);
  // an untouched example takes the new style's own example (part and dimensions)
  if (trial && !history.length) { openExample(true); showStyle(); return; }
  renderDims(); renderOverlay(); showStyle();
}
const styleSel = $("styleSel");
function showStyle() {
  const { active, from } = activeStyle();
  const group = (name, list) => {
    const g = document.createElement("optgroup"); g.label = name;
    for (const s of list) g.append(Object.assign(new Option(s.name, s.id), { title: s.note ?? "" }));
    return g;
  };
  styleSel.replaceChildren(
    ...(active ? [] : [new Option(from ? `${from.name} (changed)` : customLabel, "")]),
    group("Built in", BUILT_IN),
    ...(myStyles.length ? [group("My styles", myStyles)] : []),
  );
  styleSel.value = active ? active.id : "";
  // The panel names the style its settings and buttons are for (picked on the style bar)
  const now = active ?? from, kind = now && myStyles.some((s) => s.id === now.id) ? "My style" : now ? "Built-in style" : "";
  $("styleNow").replaceChildren(
    ...(now ? [`${kind}: `, Object.assign(document.createElement("b"), { textContent: now.name + (from ? " (changed)" : "") })] : [Object.assign(document.createElement("b"), { textContent: customLabel })]),
    ...(now?.note ? [Object.assign(document.createElement("small"), { textContent: now.note })] : []),
  );
  const mine = myStyles.find((s) => s.id === (active ?? from)?.id);
  $("styleUpdate").hidden = !(from && mine);
  if (from && mine) $("styleUpdate").textContent = `Update “${mine.name}”`;
  $("styleRename").hidden = $("styleDelete").hidden = !mine;
  $("styleHint").textContent = from && !mine
    ? `You changed ${from.name}. Built-in styles stay as they are: Save as new keeps your changes as a style of your own.`
    : "Changes show on your drawing as you make them. A dimension with its own text direction or place keeps it.";
}
function pickStyle(id) {
  const s = allStyles(myStyles).find((x) => x.id === id);
  if (!s) return;
  setPicked(id); applyStyle(s.style);
}
let beforeTry = null; // { style, picked } when the list got focus, for Esc
styleSel.addEventListener("focus", () => { beforeTry = { style: currentStyle(), picked }; });
styleSel.addEventListener("change", () => { if (styleSel.value) pickStyle(styleSel.value); });
styleSel.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !beforeTry) return;
  e.preventDefault();
  setPicked(beforeTry.picked); applyStyle(beforeTry.style);
  setStatus("Style put back.");
});
// The wheel over the closed list steps through the styles, as ↑ and ↓ do (browsers don't).
// A trackpad sends many small steps: one style per 50 px of scrolling.
let wheelRest = 0;
styleSel.addEventListener("wheel", (e) => {
  if (e.ctrlKey || styleSel.disabled) return;
  e.preventDefault();
  wheelRest += e.deltaMode ? Math.sign(e.deltaY) * 50 : e.deltaY;
  if (Math.abs(wheelRest) < 50) return;
  const step = Math.sign(wheelRest); wheelRest = 0;
  const ids = [...styleSel.options].map((o) => o.value).filter(Boolean);
  const i = ids.indexOf(styleSel.value), next = ids[i < 0 ? (step > 0 ? 0 : ids.length - 1) : i + step];
  if (next && next !== styleSel.value) { styleSel.value = next; pickStyle(next); }
}, { passive: false });

// Save as new, rename: one name field, opened under the buttons.
let naming = null; // "new" | "rename"
function askName(kind) {
  naming = kind;
  const { active, from } = activeStyle(), s = active ?? from;
  $("styleNameRow").hidden = false;
  $("styleName").value = kind === "rename" ? s?.name ?? "" : s ? `${s.name} (mine)` : "My style";
  $("styleName").focus(); $("styleName").select();
}
function endName() { naming = null; $("styleNameRow").hidden = true; }
function saveName() {
  const name = $("styleName").value.trim().slice(0, 60);
  if (!name) return $("styleName").focus();
  if (naming === "new") {
    const s = { id: newId(), name, style: clean(currentStyle()) };
    myStyles = [...myStyles, s]; setPicked(s.id);
  } else {
    const { active, from } = activeStyle(), id = (active ?? from)?.id;
    myStyles = myStyles.map((s) => (s.id === id ? { ...s, name } : s));
  }
  saveMine(myStyles); endName(); showStyle();
}
$("styleSave").addEventListener("click", () => askName("new"));
$("styleRename").addEventListener("click", () => askName("rename"));
$("styleNameOk").addEventListener("click", saveName);
$("styleNameCancel").addEventListener("click", endName);
$("styleName").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); saveName(); }
  else if (e.key === "Escape") { e.preventDefault(); endName(); }
});
$("styleUpdate").addEventListener("click", () => {
  const { from } = activeStyle();
  if (!from) return;
  myStyles = myStyles.map((s) => (s.id === from.id ? { ...s, style: clean(currentStyle()) } : s));
  saveMine(myStyles); showStyle();
});
// Delete asks once more on the button itself (a browser confirm() may not show in LightBurn).
let deleteArmed = 0;
$("styleDelete").addEventListener("click", () => {
  const b = $("styleDelete"), { active, from } = activeStyle(), id = (active ?? from)?.id;
  if (Date.now() - deleteArmed > 3000) {
    deleteArmed = Date.now(); b.textContent = "Click again to delete";
    setTimeout(() => { b.textContent = "Delete"; }, 3000);
    return;
  }
  deleteArmed = 0; b.textContent = "Delete";
  myStyles = myStyles.filter((s) => s.id !== id); saveMine(myStyles);
  if (picked === id) setPicked(null);
  showStyle();
});
// ---------- sharing styles ----------
// Share… makes a link to the style in the fields; Add from a link takes one (LightBurn's and
// MillMage's browsers keep their own styles, apart from the user's usual browser). Opening a link,
// or adding one, shows the style on the example part and asks.
const SHARE_BASE = /^https?:$/.test(location.protocol) ? location.origin : "https://dimit.digitools.nz";
function nameForShare() {
  const { active, from } = activeStyle();
  return active?.name ?? (from ? `${from.name} (changed)` : customLabel === "Custom" ? "My style" : customLabel);
}
async function updateShareLink() {
  const name = $("shareName").value.trim() || "My style";
  $("shareLink").value = `${SHARE_BASE}/s/${await packStyle(name, clean(currentStyle()))}`;
}
async function showShare() {
  endName(); $("linkRow").hidden = true;
  $("shareRow").hidden = false; $("shareName").value = nameForShare();
  $("shareHint").textContent = "Anyone who opens the link can add this style to their Dimit. It holds the style's settings only, nothing from your drawing.";
  await updateShareLink();
  $("shareLink").focus(); $("shareLink").select();
}
$("styleShare").addEventListener("click", showShare);
$("shareName").addEventListener("input", updateShareLink);
$("shareClose").addEventListener("click", () => { $("shareRow").hidden = true; });
$("shareCopy").addEventListener("click", async () => {
  const link = $("shareLink").value;
  let done = false;
  try { await navigator.clipboard.writeText(link); done = true; } catch { /* not allowed here: copy the selection */ }
  if (!done) { $("shareLink").focus(); $("shareLink").select(); try { done = document.execCommand("copy"); } catch { done = false; } }
  $("shareHint").textContent = done ? "Copied. Paste it in a forum post or a message." : "Couldn't copy here: the link is selected, press Ctrl+C.";
});
$("styleFromLink").addEventListener("click", () => {
  $("shareRow").hidden = true; endName();
  $("linkRow").hidden = false; $("linkIn").value = ""; $("linkIn").focus();
});
$("linkCancel").addEventListener("click", () => { $("linkRow").hidden = true; });
const addFromLink = () => {
  const code = codeIn($("linkIn").value);
  if (!code) { setStatus("That isn't a style link: it should look like https://dimit.digitools.nz/s/…", true); $("linkIn").focus(); return; }
  offerStyle(code);
};
$("linkAdd").addEventListener("click", addFromLink);
$("linkIn").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); addFromLink(); } else if (e.key === "Escape") { e.preventDefault(); $("linkRow").hidden = true; }
});
// A style (lengths in mm) as the form's options: lengths in the style's units.
function optionsFor(st) {
  const U = UNITS[st.units] ?? 1, o = { ...read(), ...st };
  for (const k of [...LENGTHS, ...AUTO_LENGTHS]) if (typeof st[k] === "number") o[k] = st[k] / U;
  return o;
}
let offered = null; // { name, style, same }: the style the dialog asks about
async function offerStyle(code) {
  let got;
  try { got = await unpackStyle(code); } catch (err) { setStatus(err.message, true); return; }
  const same = allStyles(myStyles).find((s) => sameStyle(s.style, got.style)) ?? null;
  offered = { ...got, same };
  $("addStyleTitle").textContent = same ? "You have this style" : "Add this style?";
  $("addStyleName").textContent = got.name;
  $("addStyleDesc").textContent = describeStyle(got.style);
  const notes = [];
  if (same) notes.push(`It's the same as “${same.name}”, which you already have.`);
  if (got.unknown.length || got.newer) notes.push(`It was made with a newer Dimit: ${got.unknown.length ? `${got.unknown.length} setting${got.unknown.length === 1 ? "" : "s"} it has (${got.unknown.join(", ")}) ${got.unknown.length === 1 ? "isn't" : "aren't"} here yet, and` : ""} the rest is as shared. Reload the page for the newest Dimit.`);
  $("addStyleNote").hidden = !notes.length;
  $("addStyleNote").textContent = notes.join(" ");
  $("addStyleOk").textContent = same ? `Use “${same.name}”` : "Add to My styles";
  $("addStyleTry").hidden = !!same;
  $("addStyleDlg").showModal();
  $("addStylePreview").replaceChildren();
  // a Dimit Sans Filled style needs its outlines first (they load only when wanted)
  if (sansFace(got.style.font)?.filled && !sansFilledReady()) await ensureFilled();
  if (offered?.style === got.style) drawExample($("addStylePreview"), got.style);
}
const uniqueName = (name) => {
  if (!allStyles(myStyles).some((s) => s.name === name)) return name;
  for (let i = 2; ; i++) if (!allStyles(myStyles).some((s) => s.name === `${name} (${i})`)) return `${name} (${i})`;
};
$("addStyleOk").addEventListener("click", () => {
  const o = offered;
  $("addStyleDlg").close(); $("linkRow").hidden = true;
  if (!o) return;
  if (o.same) { pickStyle(o.same.id); setStatus(`Style: ${o.same.name}.`); return; }
  const s = { id: newId(), name: uniqueName(o.name), style: o.style };
  myStyles = [...myStyles, s]; saveMine(myStyles);
  setPicked(s.id); applyStyle(s.style);
  setStatus(`Added “${s.name}” to My styles, and it's the style now.`);
});
$("addStyleTry").addEventListener("click", () => {
  const o = offered;
  $("addStyleDlg").close(); $("linkRow").hidden = true;
  if (!o) return;
  setPicked(null); customLabel = `${o.name} (from a link)`; applyStyle(o.style);
  setStatus(`Trying “${o.name}”: Save as new in Edit styles… keeps it.`);
});
$("addStyleCancel").addEventListener("click", () => $("addStyleDlg").close());

function showStylePanel(open) {
  $("stylePanel").hidden = !open;
  $("styleBtn").setAttribute("aria-expanded", String(open));
  if (open && !$("sheetPanel").hidden) showSheetPanel(false);
  if (open && !drawing) openExample(true);
  if (!open) endTrial();
}
$("styleBtn").addEventListener("click", () => showStylePanel($("stylePanel").hidden));
$("styleClose").addEventListener("click", () => showStylePanel(false));
showStyle();

// ---------- object snaps (like Rhino's Osnap bar) ----------
// Page settings, not file settings: kept in localStorage, outside the form.

const SNAP_LABELS = { end: "End", near: "Near", mid: "Mid", cen: "Centre", int: "Cross", perp: "Perp.", tan: "Tangent", quad: "Quad", knot: "Node", ext: "Extreme" }; // ext: found with Quad
const SNAP_TIPS = {
  end: "Ends of open lines and curves, and corners",
  near: "Any point on a line or curve (only when no other snap is close)",
  mid: "Midpoints of straight segments and arcs",
  cen: "Centres of circles, arcs, rectangles, polygons and ellipses. Hover on a circle's outline to snap to its centre.",
  int: "Where two lines or curves cross, or would cross if extended: rest on each end for a moment first",
  perp: "Second point: perpendicular from the first point to a line or curve",
  tan: "Second point: tangent from the first point to a circle or curve",
  quad: "Quadrant points (0°, 90°, 180°, 270°) of circles, arcs and ellipses. In Horizontal and Vertical, also the leftmost and rightmost (lowest and highest) point of any curve",
  knot: "Smooth nodes between two curve segments",
};
const SNAP_KEY = "dimit-snaps";
const snapOn = (() => {
  const dflt = { end: true, near: false, mid: true, cen: true, int: true, perp: true, tan: true, quad: true, knot: false, disable: false };
  try { return { ...dflt, ...JSON.parse(localStorage.getItem(SNAP_KEY) ?? "{}") }; } catch { return dflt; }
})();
let shiftHeld = false;
let ctrlHeld = false; // Ctrl (⌘ on a Mac) held: Horizontal, Vertical, Aligned take a point, never a whole side
let sizeWhole = false; // Size: the whole object or group, not one outline (a tap of Alt steps to it)
const sizeTarget = (p) => (drawing && p ? (sizeWhole ? nearestItem : nearestOutline)(drawing, p, tol()) : null);
let altHeld = false; // Alt suspends the snaps while held (as in Rhino)
let lastTool = null; // the last dimension tool used: a right-click in an idle Select takes it up again
let swapNext = false; // a tap of Alt: the diameter or radius being placed has its arrows swapped
let altTap = null; // when Alt went down, while nothing else has happened since (a tap, not a hold)
const snapsActive = () => !snapOn.disable !== altHeld;
const activeKinds = () => (snapsActive() ? SNAP_KINDS.filter((k) => snapOn[k]) : []);
{
  const bar = $("snapbar");
  // the master switch first: snaps on or off (stored as "disable"); Alt flips it while held
  const sw = Object.assign(document.createElement("label"), { className: "switch", id: "snapsSwitch", title: `Turn all snaps on or off. Holding ${KEYS.alt} flips them while you click.` });
  const box = Object.assign(document.createElement("input"), { type: "checkbox", id: "snapsOn", checked: !snapOn.disable });
  box.setAttribute("aria-label", "Snaps");
  sw.append(box, "Snaps");
  box.addEventListener("change", () => {
    snapOn.disable = !box.checked;
    localStorage.setItem(SNAP_KEY, JSON.stringify(snapOn));
    bar.classList.toggle("off", snapOn.disable);
    box.blur();
    refreshSnap();
  });
  bar.append(sw);
  // one toggle button per snap: a picture of the point it finds, and a short word
  for (const k of SNAP_KINDS) {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "snap", id: "snap-" + k, title: SNAP_TIPS[k] });
    b.setAttribute("aria-pressed", String(snapOn[k]));
    b.append(icon(k, 26, { snap: true }), SNAP_LABELS[k]);
    b.addEventListener("click", () => {
      snapOn[k] = !snapOn[k];
      b.setAttribute("aria-pressed", String(snapOn[k]));
      localStorage.setItem(SNAP_KEY, JSON.stringify(snapOn));
      bar.classList.toggle("off", snapOn.disable);
      b.blur();
      refreshSnap();
    });
    bar.append(b);
  }
  bar.classList.toggle("off", snapOn.disable);
}
// Tooltips that name keys, in this keyboard's names
$("undo").title = `Undo (${KEYS.undo}); redo with ${KEYS.redo}`;
$("snapbar").title = `Object snaps: what clicked points snap to. Hold ${KEYS.alt} to suspend them.`;
// Pictures on the toolbars, the style fields and the panels.
const ICON_SIZE = (e) => e.classList.contains("tool") ? 32 : e.classList.contains("fld") ? 22 : e.classList.contains("iconBtn") ? 20 : e.classList.contains("grip") ? 22 : e.id === "send" ? 30 : 24;
for (const e of document.querySelectorAll("[data-icon]")) e.prepend(icon(e.dataset.icon, ICON_SIZE(e)));

// ---------- the style bar: dragged by its grip, docked on any side or floating ----------

// Each field's name, shown when the bar is a column (docked left or right, or floating).
for (const f of form.querySelectorAll(".fld")) {
  const c = f.querySelector("input, select");
  const nm = document.createElement("span");
  nm.className = "nm"; nm.textContent = c.getAttribute("aria-label");
  f.firstElementChild.after(nm);
}
// The style bar could be dragged to a side or left floating. Off since it holds only Style, Edit
// styles… and Layer (the rest is in the Style panel): the grip is hidden and the bar stays on top.
// The code and a saved position are kept: true brings it all back.
const BAR_DOCKS = false;
const BAR_KEY = "dimit-stylebar";
const DOCKS = ["top", "bottom", "left", "right", "float"];
const grip = $("optGrip"), dockHint = $("dockHint");
let barAt = { dock: "top", x: 0, y: 0 };
function keepOnScreen() {
  if (barAt.dock !== "float") return;
  const r = form.getBoundingClientRect();
  barAt.x = Math.round(Math.max(4, Math.min(barAt.x, innerWidth - r.width - 4)));
  barAt.y = Math.round(Math.max(4, Math.min(barAt.y, innerHeight - r.height - 4)));
  form.style.left = barAt.x + "px"; form.style.top = barAt.y + "px";
}
function dockBar(dock, x = barAt.x, y = barAt.y, remember = true) {
  barAt = { dock: DOCKS.includes(dock) ? dock : "top", x, y };
  const main = document.querySelector("main");
  if (barAt.dock === "top") $("tools").after(form);
  else if (barAt.dock === "bottom") document.querySelector("footer").prepend(form);
  else if (barAt.dock === "left") main.prepend(form);
  else if (barAt.dock === "right") wrap.after(form);
  else document.body.append(form);
  for (const d of DOCKS) form.classList.toggle("dock-" + d, d === barAt.dock);
  form.style.left = form.style.top = "";
  keepOnScreen();
  if (remember) try { localStorage.setItem(BAR_KEY, JSON.stringify(barAt)); } catch { /* not kept */ }
}
// Where a drop at (x, y) docks: near the top or bottom of the drawing area, near its left or right edge, or else floating.
function dropTarget(x, y) {
  const top = document.querySelector("header").getBoundingClientRect().bottom;
  const bottom = document.querySelector("footer").getBoundingClientRect().top;
  const EDGE = 56;
  if (y < top + EDGE) return { dock: "top", rect: [0, top - 6, innerWidth, 44] };
  if (y > bottom - EDGE) return { dock: "bottom", rect: [0, bottom - 38, innerWidth, 44] };
  if (x < EDGE) return { dock: "left", rect: [0, top, 270, bottom - top] };
  if (x > innerWidth - EDGE) return { dock: "right", rect: [innerWidth - 270, top, 270, bottom - top] };
  return { dock: "float" };
}
let barDrag = null;
grip.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  const r = form.getBoundingClientRect();
  barDrag = { x0: e.clientX, y0: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, moving: false };
  e.preventDefault();
});
addEventListener("pointermove", (e) => {
  if (!barDrag) return;
  if (!barDrag.moving) {
    if (Math.hypot(e.clientX - barDrag.x0, e.clientY - barDrag.y0) < 5) return;
    barDrag.moving = true;
    dockBar("float", 0, 0, false);
    // Hold it by the grip: the grip sits at the top of the floating column.
    const g = grip.getBoundingClientRect(), f = form.getBoundingClientRect();
    barDrag.dx = g.left - f.left + g.width / 2; barDrag.dy = g.top - f.top + g.height / 2;
    form.classList.add("dragging");
  }
  barAt.x = e.clientX - barDrag.dx; barAt.y = e.clientY - barDrag.dy;
  form.style.left = barAt.x + "px"; form.style.top = barAt.y + "px";
  const t = dropTarget(e.clientX, e.clientY);
  dockHint.hidden = !t.rect;
  if (t.rect) Object.assign(dockHint.style, { left: t.rect[0] + "px", top: t.rect[1] + "px", width: t.rect[2] + "px", height: t.rect[3] + "px" });
});
function endBarDrag(e) {
  if (!barDrag) return;
  const was = barDrag; barDrag = null;
  if (!was.moving) return;
  form.classList.remove("dragging");
  dockHint.hidden = true;
  dockBar(e.type === "pointercancel" ? "top" : dropTarget(e.clientX, e.clientY).dock);
}
addEventListener("pointerup", endBarDrag);
addEventListener("pointercancel", endBarDrag);
grip.addEventListener("dblclick", () => dockBar("top"));
grip.addEventListener("keydown", (e) => {
  const d = { ArrowUp: "top", ArrowDown: "bottom", ArrowLeft: "left", ArrowRight: "right" }[e.key];
  if (d) { e.preventDefault(); dockBar(d); grip.focus(); }
});
addEventListener("resize", keepOnScreen);
{
  let st = {};
  try { st = JSON.parse(localStorage.getItem(BAR_KEY) ?? "{}"); } catch { /* start on top */ }
  grip.hidden = !BAR_DOCKS;
  if (BAR_DOCKS && st.dock && st.dock !== "top") dockBar(st.dock, Number(st.x) || 0, Number(st.y) || 0, false);
}

// ---------- state ----------

let drawing = null;          // readDrawing() result
let trial = false;           // drawing is the example part the Style panel opened (openExample(true))
let dims = [];               // committed dimensions (tool.js format)
let mode = "s";
let picks = [];              // what was picked so far for the dimension being made: points, { line }, or a circle
let hover = null;            // pointer position in mm
let snap = null;             // object snap under the pointer: { p, kind }
let hoverLine = null;        // Angle: the line under the pointer, [a, b]
let hoverArc = null;         // Angle: the arc under the pointer (nearestArc), when no line is
let hoverSide = null;        // Horizontal, Vertical, Aligned: the straight side under the pointer (sideAt)
let sidePick = null;         // the side the two points came from: { side, flat, a, b } (a, b: picks[0], picks[1])
// Tracking, like Rhino's: pause on an end and its line's continuation can be crossed with another's
let tracked = [], trackedFor = null; // [{ p, lines }], newest last, for the drawing trackedFor
let dwell = null, dwellAt = null;    // the timer that adds the end under the pointer
const TRACK_MAX = 3, DWELL_MS = 250;
const trackList = () => (trackedFor === drawing ? tracked : []);
function forgetTracks() { tracked = []; clearTimeout(dwell); dwell = dwellAt = null; }
function addTrack(p) {
  if (trackedFor !== drawing) { tracked = []; trackedFor = drawing; }
  if (tracked.some((t) => t.p[0] === p[0] && t.p[1] === p[1])) return;
  const lines = trackLines(drawing, p);
  if (!lines.length) return;
  tracked = [...tracked, { p, lines }].slice(-TRACK_MAX);
  updateSnap(hover); renderOverlay();
}
let view = null;             // { x, y, w, h }: the SVG viewBox (y is flipped: v = -y)
let sel = -1;                // selected dimension
let group = [];              // several dimensions selected (two or more; sel is then -1)
const chosen = () => (group.length ? group : sel >= 0 ? [sel] : []);
let sizeSet = [];            // Overall size: outlines (or whole shapes) picked to be sized together
let spaceHeld = false;       // Space held over the drawing: a left-drag pans
let down = null;             // the pointer pressed on the drawing (pointerdown to pointerup)
let winBox = null;           // the selection window being dragged: { a, b } in mm, cross: right to left
let hot = -1;                // dimension under the pointer (Select)
let drag = null;             // dragging a handle: { i, keys, snap, moved }
let editing = null;          // the text editor: { i, orig } for a dimension, { leader } for a new leader
let history = [], future = []; // undo / redo: earlier and later dims, as JSON

const setStatus = (msg, error = false) => { statusEl.textContent = msg; statusEl.classList.toggle("error", error); };
// a chain's joints drawn once (worked out from the whole list, so moving a piece off undoes it)
const syncDims = () => { form.elements.dims.value = JSON.stringify(shareJoints(dims)); };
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
  const sh = safeSheet();
  if (sh) { const L = sh.layout, a = L.toWorld([0, 0]), b = L.toWorld([L.W, L.H]); boxes.push([a[0], a[1], b[0], b[1]]); }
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

// Shapes and dimensions show in their layer's colour, as in LightBurn.
const colour = (layer) => LAYER_COLOURS[layer] ?? "#999";
const dimColour = () => colour(Number(form.elements.layer.value));
const byLayer = (s) => colour(s.layer ?? Number(form.elements.layer.value));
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
// stroke: a colour, or a function of the shape (a dimension's parts in their own layers' colours)
function drawShape(s, m, parent, stroke0, width = 1, hit = false) {
  const t = mul(m, s.transform);
  if (s.type === "Group") { for (const c of s.children) drawShape(c, t, parent, stroke0, width, hit); return; }
  const stroke = typeof stroke0 === "function" ? stroke0(s) : stroke0;
  if (s.type === "Path") {
    const v = s.vertices.map((p) => [t[0] * p.x + t[2] * p.y + t[4], t[1] * p.x + t[3] * p.y + t[5]]);
    const tc = (c) => [t[0] * c.x + t[2] * c.y + t[4], t[1] * c.x + t[3] * c.y + t[5]];
    const closed = s.segments.length > 2 && s.segments.at(-1).to === s.segments[0].from;
    // arrowheads and dots are filled; a note's box (four straight sides) is an outline
    const filled = closed && !(s.segments.length === 4 && s.segments.every((g) => g.kind !== "bezier"));
    const d = "M" + s.segments.map((g, i) => (i ? "" : `${v[g.from][0]} ${v[g.from][1]}`) +
      (g.kind === "bezier" ? `C${tc(s.vertices[g.from].c0).join(" ")} ${tc(s.vertices[g.to].c1).join(" ")} ${v[g.to].join(" ")}` : `L${v[g.to][0]} ${v[g.to][1]}`)).join("") + (closed ? "Z" : "");
    el("path", { d, fill: filled ? stroke : "none", stroke, "stroke-width": width, "vector-effect": "non-scaling-stroke" }, parent);
    if (hit) el("path", { d, fill: "none", stroke: "transparent", "stroke-width": 12, "vector-effect": "non-scaling-stroke", "pointer-events": "stroke" }, parent);
  } else if (s.type === "Text" && (sansShape(s) || shxShape(s))) {
    // Dimit Sans, or a checked SHX font: its strokes, as LightBurn draws them
    const P = (p) => [t[0] * p[0] + t[2] * p[1] + t[4], t[1] * p[0] + t[3] * p[1] + t[5]];
    const T = sansShape(s) ?? shxShape(s), d = T.strokes.map((st) => "M" + st.map((p) => P(p).join(" ")).join("L") + (T.filled ? "Z" : "")).join("");
    // a filled face: its outlines filled (holes by even-odd), no line round them
    if (d && T.filled) el("path", { d, fill: stroke, "fill-rule": "evenodd", stroke: "none", "pointer-events": hit ? "bounding-box" : "none" }, parent);
    else if (d) el("path", { d, fill: "none", stroke, "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round", "vector-effect": "non-scaling-stroke", "pointer-events": hit ? "bounding-box" : "none" }, parent);
  } else if (s.type === "Text") {
    // LightBurn puts the last line's baseline on the origin; earlier lines are above it
    const tm = mul(t, [1, 0, 0, -1, 0, 0]), lines = s.text.split(/\r?\n/);
    const e = el("text", {
      transform: `matrix(${tm.join(" ")})`, "font-size": s.shx ? s.size / SHX_SCALE : s.size, "font-family": s.shx ? "Arial, sans-serif" : `"${s.font ?? "Arial"}", Arial, sans-serif`, fill: stroke,
      "text-anchor": { left: "start", center: "middle", right: "end" }[s.alignH ?? "left"], "dominant-baseline": "alphabetic",
      "pointer-events": hit ? "bounding-box" : "none",
    }, parent);
    lines.forEach((ln, i) => {
      const ts = el("tspan", { x: 0, y: -(lines.length - 1 - i) * 1.115 * s.size }, e);
      ts.textContent = ln || " ";
    });
  }
}
function safeProject(extra = []) {
  try { return makeProject({ ...read(), dims: shareJoints([...dims, ...extra]) }); } catch { return null; }
}
const valid = (list) => { try { makeProject({ ...read(), dims: list }); return true; } catch { return false; } };

// The point a click would pick: the snap if there is one, else the pointer.
const aim = () => snap?.p ?? hover;
// Shift held: a diameter's or radius's label goes out from the centre (a note's leader from its
// other end) at a multiple of 45°, at the pointer's distance.
function step45(c, p) {
  if (!shiftHeld || !p) return p;
  const v = [p[0] - c[0], p[1] - c[1]], r = Math.hypot(v[0], v[1]), a = Math.round(Math.atan2(v[1], v[0]) / (Math.PI / 4)) * (Math.PI / 4);
  return r < 1e-9 ? p : [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
}

// A diameter's leader from the centre: with Shift held, bringing the label back in to the centre
// locks the dimension line where it is (across the circle); the text then follows the pointer on a
// leader from the centre (free, or in 45° steps with Shift). Resting back on the centre unlocks it.
// Against jitter: the centre counts again only after the pointer has been well away from it, and
// unlocking needs the pointer to stay on it for a moment.
let lockAcross = null; // the locked line's angle (0-180), or null
let lastAcross = 0; // the line's angle where the label last was, outside the centre
let lastDir = 0; // the same as a direction from the centre (radians), to hold while offering to lock
let armed = false; // been well away from the centre since the last lock or unlock
let unlockTimer = null; // the timer that unlocks, while the pointer rests on the centre
let centreAt = null; // { c, p }: the circle's centre and the pointer, for the timer
let offerLock = false; // Shift held and the pointer more than halfway in: resting on the centre locks
const CENTRE_PX = 12, AWAY_PX = 30, UNLOCK_MS = 250;
const to180 = (deg) => { const a = ((deg % 180) + 180) % 180; return a > 180 - 1e-9 ? 0 : Math.round(a * 1e6) / 1e6; };
const centreDist = () => centreAt ? Math.hypot(centreAt.p[0] - centreAt.c[0], centreAt.p[1] - centreAt.c[1]) / pxToMm() : Infinity;
function resetAcross(d = null) {
  lockAcross = d?.type === "d" && d.across !== undefined ? d.across : null;
  lastDir = d ? Math.atan2(d.at[1] - d.c[1], d.at[0] - d.c[0]) : 0;
  lastAcross = d ? (d.across ?? to180(lastDir * 180 / Math.PI)) : 0;
  armed = false; centreAt = null; offerLock = false;
  clearTimeout(unlockTimer); unlockTimer = null;
}
// Follow the pointer p (not the snap: the Centre snap would pull it in from further out) for a
// diameter on circle (c, r). With Shift held and the pointer more than halfway in from the edge,
// the ring offers to lock (Shift can then be let go) and resting on the centre locks. Locked, resting there again unlocks, after the pointer has been
// away. The status line says what resting there would do.
function trackCentre(c, r, p) {
  if (!p) return;
  centreAt = { c, p, r };
  const dist = Math.hypot(p[0] - c[0], p[1] - c[1]);
  if (lockAcross === null) {
    const was = offerLock;
    if (shiftHeld && dist < r / 2) offerLock = true;
    else if (dist > Math.max(r, AWAY_PX * pxToMm())) offerLock = false; // once offered, Shift can be let go
    if (offerLock && !was) setStatus("Diameter: rest on the centre to lock the dimension line (you can let go of Shift); the text then goes on a leader from the centre.");
    else if (!offerLock && was) prompt();
  }
  const on = centreDist() < CENTRE_PX;
  if (centreDist() > AWAY_PX && !on) armed = true;
  if (!on || !armed || (lockAcross === null && !offerLock)) {
    if (!on) {
      clearTimeout(unlockTimer); unlockTimer = null;
      // the line's angle follows the pointer until the ring shows; then it's held, to lock at
      if (lockAcross === null && !offerLock) { const q = step45(c, p); lastDir = Math.atan2(q[1] - c[1], q[0] - c[0]); lastAcross = to180(lastDir * 180 / Math.PI); }
    }
    return;
  }
  if (unlockTimer) return;
  unlockTimer = setTimeout(() => {
    unlockTimer = null;
    if (centreDist() >= CENTRE_PX) return;
    if (lockAcross === null) {
      if (!offerLock) return;
      lockAcross = lastAcross; armed = false;
      setStatus("Diameter: locked. The text goes on a leader from the centre (Shift: steps of 45°). To unlock, move away and rest on the centre again.");
    } else {
      lockAcross = null; armed = false; offerLock = false;
      setStatus("Diameter: unlocked. Click where the label goes (Shift: steps of 45°; Shift and rest on the centre to lock).");
    }
    renderDims(); renderOverlay();
  }, UNLOCK_MS);
}
// Where a diameter's or radius's label goes for pointer p: in 45° steps with Shift; while the ring
// offers to lock, along the held angle (only the distance follows the pointer).
function labelAt(type, c, p) {
  if (type === "d" && offerLock && lockAcross === null) {
    const dist = Math.hypot(p[0] - c[0], p[1] - c[1]);
    return [c[0] + dist * Math.cos(lastDir), c[1] + dist * Math.sin(lastDir)];
  }
  return step45(c, p);
}
// The diameter or radius with its label towards p, locked across if it is.
function circleDim(type, c, r, p, rest = {}) {
  const d = { type, c, r, at: labelAt(type, c, p), ...rest };
  delete d.across;
  if (type === "d" && lockAcross !== null) d.across = lockAcross;
  return d;
}
const angleByPoints = () => mode === "g" && Array.isArray(picks[0]); // three points: end, vertex, end
// The angle dimension the picks so far make, placed at `at`; null until they are enough.
function angleDim(at, horizontal = false) {
  const [a, b, c] = picks;
  if (a?.line && !b && horizontal) return angleFromLevel(a, at);
  if (a?.arc) {
    // The lines to its ends split the view in two: on the arc's side, the arc's angle; on the open
    // side, the rest of the turn. Placed over the middle of that side, at the click's distance.
    const { c, a: e, sweep } = a.arc, R = (at && Math.hypot(at[0] - c[0], at[1] - c[1])) || a.arc.r;
    const a0 = Math.atan2(e[1] - c[1], e[0] - c[0]), TAU = 2 * Math.PI;
    const t = at && R > 1e-9 ? ((Math.sign(sweep) * (Math.atan2(at[1] - c[1], at[0] - c[0]) - a0)) % TAU + TAU) % TAU : 0;
    const onArc = t <= Math.abs(sweep), m = a0 + sweep / 2 + (onArc ? 0 : Math.PI);
    const long = onArc ? Math.abs(sweep) > Math.PI : Math.abs(sweep) < Math.PI;
    return { type: "g", l1: [c, a.arc.a], l2: [c, a.arc.b], at: [c[0] + R * Math.cos(m), c[1] + R * Math.sin(m)], ...(long ? { reflex: true } : {}) };
  }
  const d = a?.line ? (b ? { type: "g", l1: a.line, l2: b.line, at } : null) : c ? { type: "g", l1: [b, a], l2: [b, c], at } : null;
  return d && at && opposite(d) ? { ...d, reflex: true } : d;
}
// Shift held while placing an angle keeps the one shown when it went down (which angle, which
// side, the reference axis); the pointer then sets only how far from the vertex the arc sits, and
// lines it passes over aren't offered as a second line.
let angleHeld = null; // { d, first, n }: the angle held, for these picks
const angleHolding = () => shiftHeld && !!angleHeld && angleHeld.first === picks[0] && angleHeld.n === picks.length;
function holdAngle(d, at) {
  if (!at || !shiftHeld) { angleHeld = null; return d; }
  if (!angleHolding()) { angleHeld = d ? { d, first: picks[0], n: picks.length } : null; return d; }
  const h = angleHeld.d, v = crossing(h.l1, h.l2);
  if (!v) return d;
  const ux = h.at[0] - v[0], uy = h.at[1] - v[1], ul = Math.hypot(ux, uy);
  if (!(ul > 1e-9)) return d;
  const r = Math.max(Math.hypot(at[0] - v[0], at[1] - v[1]), 1e-3);
  return { ...h, at: [v[0] + ux / ul * r, v[1] + uy / ul * r] };
}
// One line's angle from horizontal or vertical. The vertex is the end of the line nearer the
// pointer (where the line was clicked, without one); the reference is the axis nearer the direction
// from the vertex to the pointer (sideways: horizontal; up or down: vertical), never the one the
// line runs along; `at` picks which of the angles. Each choice changes only once the pointer is
// clearly past the halfway mark (axisHold), so it doesn't flicker there. null for no line length.
let axisHold = null; // { line, v, axis }: the last choice for this line
function angleFromLevel(a, at) {
  const [e0, e1] = a.line, len = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]);
  if (!(len > 1e-9)) return null;
  const held = axisHold?.line === a.line ? axisHold : null;
  const near = at ?? a.p ?? e0, d = (q) => Math.hypot(q[0] - near[0], q[1] - near[1]);
  let v = d(e0) <= d(e1) ? e0 : e1;
  if (held && v !== held.v && Math.abs(d(e0) - d(e1)) < 0.05 * len) v = held.v; // near halfway: keep the corner
  const other = v === e0 ? e1 : e0;
  const lx = Math.abs(other[0] - v[0]), ly = Math.abs(other[1] - v[1]);
  // the direction to the pointer, in degrees from horizontal (0-90)
  const dx = at ? at[0] - v[0] : 0, dy = at ? at[1] - v[1] : 0;
  const deg = at && Math.hypot(dx, dy) > 1e-9 ? Math.atan2(Math.abs(dy), Math.abs(dx)) * 180 / Math.PI : null;
  let axis = deg === null ? held?.axis ?? "h" : held?.axis === "v" ? (deg < 35 ? "h" : "v") : held?.axis === "h" ? (deg > 55 ? "v" : "h") : deg > 45 ? "v" : "h";
  if (axis === "h" && ly < 1e-9 * Math.max(1, lx)) axis = "v"; // a level line: from vertical
  if (axis === "v" && lx < 1e-9 * Math.max(1, ly)) axis = "h"; // an upright one: from horizontal
  axisHold = { line: a.line, v, axis };
  const sg = (x) => (Math.abs(x) > 1e-9 ? Math.sign(x) : 1);
  const s = axis === "h" ? [sg(dx), 0] : [0, sg(dy)];
  // as it reads back from the file: the reference on the far side of the vertex, so the extension
  // line starts at the vertex itself
  return { type: "g", l1: [v, other], l2: [[v[0] - s[0], v[1] - s[1]], v], at: at ?? [v[0] + s[0], v[1] + s[1]] };
}
const levelNext = () => mode === "g" && picks.length === 1 && !!picks[0].line && (!hoverLine || angleHolding());
// Is `at` across the vertex from both lines (each on one side of it)? There the angle is the
// long way round: 270° outside a 90° corner.
function opposite(d) {
  const v = crossing(d.l1, d.l2), r1 = angleRay(d.l1, v), r2 = angleRay(d.l2, v);
  if (!r1 || !r2) return false;
  const ang = (u) => Math.atan2(u[1], u[0]), norm = (x) => Math.atan2(Math.sin(x), Math.cos(x));
  const a1 = ang([-r1[0], -r1[1]]), sw = norm(ang([-r2[0], -r2[1]]) - a1), rel = norm(ang([d.at[0] - v[0], d.at[1] - v[1]]) - a1);
  return sw >= 0 ? rel > 0 && rel < sw : rel < 0 && rel > sw;
}
// Angle's first click: an end or crossing under the pointer starts three points, even on a line.
const CORNER = ["end", "int", "knot"];
// Does the next click pick a point (so snaps apply)? Not when it picks a circle, a part or a line.
function picksPoint() {
  if (drag) return drag.snap;
  if ("hva".includes(mode) && !picks.length && hoverSide) return false; // a click takes the side
  if ("hval".includes(mode)) return true;
  if ("dr".includes(mode)) return picks.length === 1;
  if (mode === "g") return picks.length === 0 ? !hoverLine && !hoverArc : angleByPoints() || !!angleDim(null);
  return false;
}

// The direction Size measures a part along (degrees, -45 to 45): the straight edge under the
// pointer, else the turn its shapes were given in LightBurn (kept in their XForm: ellipses, text,
// paths), else the direction most of its straight edges run in; 0 is square to the page.
// A tap of Alt (sizeSquare) measures square to the page whatever the part's turn, until tapped again.
let sizeSquare = false;
const sizeAngle = (it, p) => (sizeSquare ? 0 : (p ? edgeDirection(it.segs, p, tol()) : null) ?? (frameDirection(it.segs) || mainDirection(it.segs)));

// Overall size of a part: its width and height (only the width for a horizontal line, only the
// height for a vertical one). edge: the line follows the Overall offset field until it's dragged.
// A part turned on the page (deg) gets aligned dimensions along and across its edges instead.
function sizeDims(it, deg = 0) {
  const off = (Number(form.elements.offset.value) || 0) * UNITS[units];
  if (deg) {
    const [u0, v0, u1, v1] = boxAlong(it.segs, deg), r = (deg * Math.PI) / 180, c = Math.cos(r), sn = Math.sin(r);
    const P = (u, v) => [u * c - v * sn, u * sn + v * c], out = [];
    if (u1 - u0 > 1e-6) out.push({ type: "a", p1: P(u0, v1), p2: P(u1, v1), at: P((u0 + u1) / 2, v1 + off) });
    if (v1 - v0 > 1e-6) out.push({ type: "a", p1: P(u0, v0), p2: P(u0, v1), at: P(u0 - off, (v0 + v1) / 2) });
    return out;
  }
  const [x0, y0, x1, y1] = it.box, out = [];
  // the width above the part and the height on its left, so both values read on the outside
  if (x1 - x0 > 1e-6) out.push({ type: "h", p1: [x0, y1], p2: [x1, y1], at: [(x0 + x1) / 2, y1 + off], edge: y1 });
  if (y1 - y0 > 1e-6) out.push({ type: "v", p1: [x0, y0], p2: [x0, y1], at: [x0 - off, (y0 + y1) / 2], edge: x0 });
  return out;
}

// Already on the page: the same kind of dimension between the same two points (either way round),
// wherever its line was moved to. Size leaves these out, so clicking an outline again adds nothing.
const near2 = (a, b) => Math.abs(a[0] - b[0]) < 1e-4 && Math.abs(a[1] - b[1]) < 1e-4;
const alreadyThere = (d) => dims.some((e) => e.type === d.type && e.p1 && ((near2(e.p1, d.p1) && near2(e.p2, d.p2)) || (near2(e.p1, d.p2) && near2(e.p2, d.p1))));
const newSizeDims = (it, p) => sizeDims(it, sizeAngle(it, p)).filter((d) => !alreadyThere(d));
// The outlines (or shapes) picked with a window or Shift+click, as one part.
const sizeGroup = () => (sizeSet.length ? { segs: sizeSet.flatMap((o) => o.segs), box: sizeSet.map((o) => o.box).reduce(union) } : null);
// A tap of Alt steps through the ways Size can measure: the outline along its turn, square to the
// page, then the whole object or group each way. Ways that give what's shown now are skipped.
const SIZE_WAYS = [[false, false], [true, false], [false, true], [true, true]]; // [square, whole]
function sizeLook(sq, wh) {
  const was = [sizeSquare, sizeWhole];
  [sizeSquare, sizeWhole] = [sq, wh];
  try {
    const it = sizeGroup() ?? sizeTarget(hover);
    return it ? JSON.stringify([it.box, sizeAngle(it, sizeSet.length ? null : hover)]) : null;
  } finally { [sizeSquare, sizeWhole] = was; }
}
function nextSizeWay() {
  const now = SIZE_WAYS.findIndex(([q, w]) => q === sizeSquare && w === sizeWhole), shown = sizeLook(sizeSquare, sizeWhole);
  for (let k = 1; k <= 4; k++) {
    const [q, w] = SIZE_WAYS[(now + k) % 4];
    if (k === 4 || !shown || sizeLook(q, w) !== shown) { [sizeSquare, sizeWhole] = [q, w]; break; }
  }
  prompt(); refreshSnap();
}
function addSize(it, p) {
  sizeSet = [];
  const all = sizeDims(it, sizeAngle(it, p)), add = all.filter((d) => !alreadyThere(d));
  if (!all.length) return setStatus("That part is a single point, so it has no size.", true);
  if (!add.length) return setStatus(`That already has its ${all.length > 1 ? "width and height" : all[0].type === "v" ? "height" : "width"}. Click another outline. ${backHint()}`, true);
  commit([...dims, ...add]);
  prompt(); refreshSnap();
}

/** The dimension (or, for Size, dimensions) the next click would add, to show faded. */
function pending() {
  if (!hover) return null;
  if (mode === "o" && sizeSet.length) { const g = sizeGroup(); return newSizeDims(g, null); }
  if (mode === "o") { const it = sizeTarget(hover); return it ? newSizeDims(it, hover) : null; }
  const at = aim();
  if ("hva".includes(mode) && picks.length >= 2) return chainPoint() || inChain() ? null : chainDims(at);
  if ("dr".includes(mode) && picks.length === 1) return circleDim(mode, picks[0].c, picks[0].r, at, swapNext ? { one: true } : {});
  if (mode === "g") return holdAngle(angleDim(at, levelNext()), at);
  if (mode === "l" && picks.length === 1) return { type: "l", p: picks[0], at: step45(picks[0], at), txt: "Text" };
  if (mode === "l" && !picks.length && altHeld) return { type: "l", at, txt: "Text" };
  return null;
}

// The example part for a style (examples.js), dimensioned as drawings in that style usually are:
// the picture in the Add style dialog; the Style panel opens it on an empty page (openExample(true)).
const exampleParts = new Map(); // .lbrn2 text -> the drawing read from it
const examplePart = (file) => { if (!exampleParts.has(file)) exampleParts.set(file, readDrawing(file)); return exampleParts.get(file); };
// The example for the style st (lengths in mm), into an SVG.
function drawExample(pv, st) {
  const ex = exampleFor(st), previewPart = examplePart(ex.file);
  let p;
  try { p = makeProject({ ...optionsFor(st), dims: JSON.stringify(ex.dims), tb: JSON.stringify(TB_DEFAULTS) }); } catch (err) { console.warn("style preview:", err.message); return; }
  pv.replaceChildren();
  const g = el("g", { transform: "scale(1,-1)" }, pv);
  for (const it of previewPart.items) el("path", { d: segPath(it.segs), fill: "none", stroke: colour(0), "stroke-width": 1, "vector-effect": "non-scaling-stroke" }, g);
  for (const sh of p.shapes) drawShape(sh, [1, 0, 0, 1, 0, 0], g, byLayer);
  const b = union(previewPart.box, boxOfShapes(p.shapes)), m = 3;
  pv.setAttribute("viewBox", `${b[0] - m} ${-b[3] - m} ${b[2] - b[0] + 2 * m} ${b[3] - b[1] + 2 * m}`);
}

function renderDims() {
  gDims.replaceChildren();
  renderSheet();
  let p;
  try { p = makeProject(read()); } catch (err) { setStatus(err.message, true); return; }
  pdfHint(p.shapes.slice(0, dims.length));
  p.shapes.slice(0, dims.length).forEach((s, i) => {
    const g = el("g", { "data-i": i, class: "dim" }, gDims);
    const on = i === sel || group.includes(i);
    drawShape(s, [1, 0, 0, 1, 0, 0], g, on ? "#d81b60" : byLayer, i === hot || on ? 2 : 1, mode === "s");
  });
  $("layerSwatch").style.background = dimColour();
  for (const k of ["arrowLayer", "textLayer"]) { const v = Number(form.elements[k].value); $(k + "Swatch").style.background = colour(v >= 0 ? v : Number(form.elements.layer.value)); }
  const pend = editing?.leader ?? pending();
  const pends = pend ? [].concat(pend) : [];
  if (pends.length) {
    const q = safeProject(pends), g = el("g", { opacity: 0.55 }, gDims);
    if (q) for (const sh of q.shapes.slice(dims.length, dims.length + pends.length)) drawShape(sh, [1, 0, 0, 1, 0, 0], g, byLayer);
  }
}

function renderOverlay() {
  gOverlay.replaceChildren();
  const k = pxToMm();
  const mark = (p, colourName, size = 5, fill = "none") => el("rect", { x: p[0] - size * k, y: p[1] - size * k, width: 2 * size * k, height: 2 * size * k, fill, stroke: colourName, "stroke-width": 1.5, "vector-effect": "non-scaling-stroke" }, gOverlay);
  const dash = (a, b) => el("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: "#e07b00", "stroke-dasharray": "4 3", "stroke-width": 1, "vector-effect": "non-scaling-stroke" }, gOverlay);
  const thick = (l) => el("line", { x1: l[0][0], y1: l[0][1], x2: l[1][0], y2: l[1][1], stroke: "#e07b00", "stroke-width": 4, opacity: 0.6, "stroke-linecap": "round", "vector-effect": "non-scaling-stroke" }, gOverlay);
  if ("hva".includes(mode)) { // a side: highlighted, its virtual corners dashed in, each with a cross
    const sp = pickedSide(), s = sp ? sp.side : !picks.length ? hoverSide : null;
    if (s) {
      thick(s.line);
      if (!sp?.flat) s.ends.forEach((p, i) => {
        if (s.kinds[i] === "end") return;
        for (const v of s.via[i]) dash(v, p);
        const c = 5 * k;
        el("path", { d: `M${p[0] - c} ${p[1] - c}L${p[0] + c} ${p[1] + c}M${p[0] - c} ${p[1] + c}L${p[0] + c} ${p[1] - c}`, stroke: "#e07b00", "stroke-width": 1.5, "vector-effect": "non-scaling-stroke" }, gOverlay);
      });
    }
  }
  if ("hval".includes(mode)) {
    for (const p of picks) mark(p, "#e07b00", 3);
    if (picks.length === 1 && hover && mode !== "l") dash(picks[0], aim());
    const next = chainPoint();
    if (next) { // the point that would join the chain: dashed along from the nearest point (in line
      // with it if one is), then across to it when it's at another height
      const u = chainDir(), along = (q) => q[0] * u[0] + q[1] * u[1];
      const on = picks.filter((q) => inLine(q, next, u)), pool = on.length ? on : picks;
      const from = pool.reduce((a, b) => (Math.abs(along(b) - along(next)) < Math.abs(along(a) - along(next)) ? b : a));
      const t = along(next) - along(from), foot = [from[0] + u[0] * t, from[1] + u[1] * t];
      dash(from, foot); if (!on.length) dash(foot, next);
      mark(next, "#e07b00", 5);
    }
  }
  if (mode === "g") {
    const arc = (a) => {
      const big = Math.abs(a.sweep) > Math.PI ? 1 : 0, cw = a.sweep > 0 ? 1 : 0;
      el("path", { d: `M${a.a[0]} ${a.a[1]}A${a.r} ${a.r} 0 ${big} ${cw} ${a.b[0]} ${a.b[1]}`, fill: "none", stroke: "#e07b00", "stroke-width": 4, opacity: 0.6, "stroke-linecap": "round", "vector-effect": "non-scaling-stroke" }, gOverlay);
      dash(a.c, a.a); dash(a.c, a.b); mark(a.c, "#e07b00", 3);
    };
    for (const p of picks) if (p.line) thick(p.line); else if (p.arc) arc(p.arc); else mark(p, "#e07b00", 3);
    if (hoverLine && picks.length < 2 && !angleByPoints() && !(picks.length && angleHolding())) thick(hoverLine);
    if (hoverArc && !picks.length) arc(hoverArc);
    if (angleByPoints()) {
      const v = picks[1] ?? aim(); // the vertex, or where it will be
      if (hover && picks.length < 3) dash(picks.at(-1), aim());
      if (picks.length >= 2) dash(v, picks[0]);
      if (picks.length === 3) dash(v, picks[2]);
    }
  }
  if (sel >= 0 && mode === "s" && !editing) {
    try { for (const g of grips(read(), sel)) mark(g.p, "#d81b60", 4, "#fff"); } catch { /* invalid style: nothing to show */ }
  }
  for (const t of trackList()) { // tracked ends: a small cross
    const c = 5 * k;
    el("path", { d: `M${t.p[0] - c} ${t.p[1]}h${2 * c}M${t.p[0]} ${t.p[1] - c}v${2 * c}`, stroke: "#1565c0", "stroke-width": 1.5, "vector-effect": "non-scaling-stroke" }, gOverlay);
  }
  for (const l of snap?.lines ?? []) { // the tracking lines that meet at the snap, a little past it
    const s = (snap.p[0] - l.p[0]) * l.d[0] + (snap.p[1] - l.p[1]) * l.d[1], far = s + Math.sign(s || 1) * 40 * k;
    el("line", { x1: l.p[0], y1: l.p[1], x2: l.p[0] + far * l.d[0], y2: l.p[1] + far * l.d[1], stroke: "#1565c0", "stroke-dasharray": "5 4", "stroke-width": 1, opacity: 0.8, "vector-effect": "non-scaling-stroke" }, gOverlay);
  }
  if (snap) {
    mark(snap.p, "#d00");
    // the snap's name beside the marker, upright (the world group is flipped in y)
    const t = el("text", { x: snap.p[0] + 8 * k, y: -(snap.p[1] + 8 * k), transform: "scale(1,-1)", "font-size": 12 * k, fill: "#d00", "font-family": "system-ui, sans-serif" }, gOverlay);
    t.textContent = SNAP_LABELS[snap.kind];
  }
  // a diameter's centre, with Shift held past halfway, or once locked: where to rest to lock or
  // unlock (the status line says which)
  const dd = mode === "d" && picks.length === 1 ? picks[0] : drag && dims[drag.i]?.type === "d" && drag.keys.includes("at") ? dims[drag.i] : null;
  if (dd && hover && (lockAcross !== null || offerLock)) {
    const locked = lockAcross !== null, colour = locked ? "#1a6be0" : "#d00";
    el("circle", { cx: dd.c[0], cy: dd.c[1], r: CENTRE_PX * k, fill: locked ? "rgba(26,107,224,.15)" : "none", stroke: colour, "stroke-width": 1, "stroke-dasharray": "3 2", "vector-effect": "non-scaling-stroke" }, gOverlay);
  }
  if ("dr".includes(mode) && hover && drawing) {
    const c = picks[0] ?? nearestCircle(drawing, hover, tol());
    if (c) el("circle", { cx: c.c[0], cy: c.c[1], r: c.r, fill: "none", stroke: "#e07b00", "stroke-width": 3, opacity: 0.6, "vector-effect": "non-scaling-stroke" }, gOverlay);
  }
  if (mode === "o" && drawing && (hover || sizeSet.length)) {
    const it = sizeGroup() ?? sizeTarget(hover);
    const m = 4 * k; // a margin, so a straight line's flat box still shows
    const deg = it ? sizeAngle(it, sizeSet.length ? null : hover) : 0;
    if (sizeSet.length && shiftHeld && hover) { const h = sizeTarget(hover); if (h) el("path", { d: segPath(h.segs), fill: "none", stroke: "#e07b00", "stroke-width": 1.5, "stroke-dasharray": "3 2", "vector-effect": "non-scaling-stroke" }, gOverlay); }
    if (it && !deg) el("rect", { x: it.box[0] - m, y: it.box[1] - m, width: it.box[2] - it.box[0] + 2 * m, height: it.box[3] - it.box[1] + 2 * m, fill: "rgba(224,123,0,.08)", stroke: "#e07b00", "stroke-dasharray": "4 3", "stroke-width": 1, "vector-effect": "non-scaling-stroke" }, gOverlay);
    if (it && deg) { // the box turned with the part
      const [u0, v0, u1, v1] = boxAlong(it.segs, deg), r = (deg * Math.PI) / 180, c = Math.cos(r), sn = Math.sin(r);
      const pts = [[u0 - m, v0 - m], [u1 + m, v0 - m], [u1 + m, v1 + m], [u0 - m, v1 + m]].map(([u, v]) => `${u * c - v * sn},${u * sn + v * c}`).join(" ");
      el("polygon", { points: pts, fill: "rgba(224,123,0,.08)", stroke: "#e07b00", "stroke-dasharray": "4 3", "stroke-width": 1, "vector-effect": "non-scaling-stroke" }, gOverlay);
    }
    if (it?.segs.length) el("path", { d: segPath(it.segs), fill: "none", stroke: "#e07b00", "stroke-width": 2.5, opacity: 0.7, "vector-effect": "non-scaling-stroke" }, gOverlay);
  }
  if (winBox) { // the selection window: solid takes what's inside, dashed also what it touches
    const [x0, x1] = [winBox.a[0], winBox.b[0]].sort((p, q) => p - q), [y0, y1] = [winBox.a[1], winBox.b[1]].sort((p, q) => p - q);
    el("rect", { x: x0, y: y0, width: x1 - x0, height: y1 - y0, fill: winBox.cross ? "rgba(30,160,60,.08)" : "rgba(26,107,224,.08)", stroke: winBox.cross ? "#1e9e3c" : "#1a6be0", "stroke-dasharray": winBox.cross ? "5 3" : "none", "stroke-width": 1, "vector-effect": "non-scaling-stroke" }, gOverlay);
  }
  placeToolbar();
}

// ---------- the selected dimension: toolbar, text editor ----------

const toolbar = $("seltools"), editor = $("editor"), editBox = $("editText"), editSize = $("editSize");
// A dimension's own text size (size, in mm) as the Size fields show it: in the style's units, empty
// for the style's own.
const styleTextSize = () => (Number(form.elements.textSize.value) || 0) * UNITS[units];
const sizeShown = (d) => (d.size === undefined ? "" : String(+(d.size / UNITS[units]).toFixed(units === "in" ? 4 : 3)));
function sizeLabels() {
  for (const e of document.querySelectorAll(".sizeUnit")) e.textContent = units === "in" ? "in" : "mm";
  for (const e of document.querySelectorAll(".sizeIn")) e.placeholder = `Style: ${+form.elements.textSize.value || ""}`;
}
// d with the size typed in field (empty, or the style's own: none of its own); kept in 0.5-100 mm.
function withSize(d, field) {
  const v = Number(field.value);
  if (field.value.trim() === "" || !(v > 0)) { delete d.size; return d; }
  const mm = Math.min(100, Math.max(0.5, v * UNITS[units]));
  if (Math.abs(mm - styleTextSize()) < 1e-6) delete d.size; else d.size = +mm.toFixed(6);
  return d;
}
let placeOpen = false; // the toolbar's Text… rows, for several dimensions at once
const OWN = ["size", "turn", "pos", "out"]; // a dimension's own text settings, over the style's
function placeToolbar() {
  const c = chosen(), gs = mode === "s" && !editing && !drag && !down?.moving ? c.map((i) => gDims.querySelector(`[data-i="${i}"]`)).filter(Boolean) : [];
  toolbar.hidden = !gs.length;
  if (!gs.length) return;
  const many = c.length > 1, ds = c.map((i) => dims[i]);
  $("selEdit").hidden = many;
  $("selCount").hidden = !many; $("selCount").textContent = `${c.length} selected`;
  // notes: Leader and Box switch their leader and their box on and off
  const note = ds.every((d) => d.type === "l");
  $("selLeader").hidden = $("selBox").hidden = !note;
  // diameters and radii: Arrow outside swaps their arrows (as a tap of Alt does)
  const round = ds.every((d) => "dr".includes(d.type));
  $("selArrows").hidden = !round;
  if (round) try { const o = read(); $("selArrows").setAttribute("aria-pressed", String(ds.every((d) => arrowOutside(o, d)))); } catch { /* a bad style field */ }
  if (note) { $("selLeader").setAttribute("aria-pressed", String(ds.every((d) => !!d.p))); $("selBox").setAttribute("aria-pressed", String(ds.every((d) => !!d.box))); }
  // several: Text… sets the text's direction, place and fit for all of them; Use the style clears that
  const texty = many;
  $("selText").hidden = !texty;
  $("selText").setAttribute("aria-expanded", String(texty && placeOpen));
  $("selPlace").hidden = !(texty && placeOpen);
  if (texty && placeOpen) showGroupPlace(ds);
  $("selPlain").hidden = !(many && ds.some((d) => OWN.some((k) => d[k] !== undefined)));
  const rs = gs.map((g) => g.getBoundingClientRect()), w = wrap.getBoundingClientRect();
  const r = { right: Math.max(...rs.map((q) => q.right)), top: Math.min(...rs.map((q) => q.top)) };
  const x = Math.min(Math.max(r.right - w.left + 6, 4), w.width - toolbar.offsetWidth - 4);
  const y = Math.min(Math.max(r.top - w.top - toolbar.offsetHeight - 6, 4), w.height - toolbar.offsetHeight - 4);
  toolbar.style.left = `${x}px`; toolbar.style.top = `${y}px`;
}
function select(i) {
  sel = i; group = []; placeOpen = false;
  renderDims(); renderOverlay();
  if (i >= 0) setStatus(`Selected: ${NAMES[dims[i].type]}. Drag a handle to move it; double-click or Enter to change its text; Delete removes it.${"dr".includes(dims[i].type) ? ` Tap ${KEYS.alt} to swap the arrows.` : ""} ${backHint()}`);
  else prompt();
}
// Several dimensions selected: by a window, Shift+click (adds) or Ctrl+click (adds or takes away).
function selectMany(list) {
  const u = [...new Set(list)].filter((i) => i >= 0 && i < dims.length).sort((p, q) => p - q);
  if (u.length < 2) return select(u.length ? u[0] : -1);
  group = u; sel = -1; hot = -1; placeOpen = false;
  renderDims(); renderOverlay();
  setStatus(`${u.length} dimensions selected. Drag one of them to move them all; the toolbar changes them together; Delete removes them. ${backHint()}`);
}
function removeSelected() {
  const c = chosen();
  if (!c.length) return;
  const next = dims.filter((_, j) => !c.includes(j));
  sel = -1; hot = -1; group = [];
  commit(next);
  setStatus(c.length === 1 ? `Dimension removed. ${KEYS.undo} brings it back.` : `${c.length} dimensions removed. ${KEYS.undo} brings them back.`);
}
// Every selected dimension that f gives a new version of (f returns null to leave one), as one undo step.
function changeChosen(f) {
  const c = chosen();
  const next = dims.map((d, j) => (c.includes(j) ? f(structuredClone(d)) ?? d : d));
  if (JSON.stringify(next) !== JSON.stringify(dims)) commit(next);
}
// Text… for several: each row's button is lit when all the dimensions it applies to have that setting.
function showGroupPlace(ds) {
  const f = form.elements, rows = { turn: f.textTurn.value, pos: f.textPos.value };
  sizeLabels();
  const gs = $("groupSize"), same = ds.every((d) => d.size === ds[0].size);
  if (document.activeElement !== gs) gs.value = same ? sizeShown(ds[0]) : "";
  if (!same) gs.placeholder = "Mixed";
  for (const b of $("selPlace").querySelectorAll("[data-gturn], [data-gpos], [data-gout]")) {
    const key = b.dataset.gturn ? "turn" : b.dataset.gpos ? "pos" : "out", v = b.dataset.gturn ?? b.dataset.gpos ?? b.dataset.gout;
    const fits = ds.filter((d) => (key === "out" ? "hva" : "hvag").includes(d.type));
    b.closest(".editRow").hidden = !fits.length;
    const own = (d) => (d[key] === undefined || (key !== "out" && d[key] === rows[key]) ? "style" : String(d[key]));
    b.setAttribute("aria-pressed", String(fits.length > 0 && fits.every((d) => own(d) === v)));
    b.hidden = key !== "out" && v === rows[key]; // the same as Style
    if (v === "style") b.textContent = key === "out" ? "Style" : `Style: ${STYLE_NAMES[rows[key]]}`;
  }
}
$("selText").addEventListener("click", () => { placeOpen = !placeOpen; placeToolbar(); });
$("selPlace").addEventListener("click", (e) => {
  const b = e.target.closest("[data-gturn], [data-gpos], [data-gout]");
  if (!b) return;
  const key = b.dataset.gturn ? "turn" : b.dataset.gpos ? "pos" : "out", v = b.dataset.gturn ?? b.dataset.gpos ?? b.dataset.gout;
  changeChosen((d) => {
    if (!(key === "out" ? "hva" : "hvag").includes(d.type)) return null;
    if (v === "style") delete d[key]; else d[key] = key === "out" ? Number(v) : v;
    return d;
  });
});
$("selPlain").addEventListener("click", () => {
  changeChosen((d) => { for (const k of OWN) delete d[k]; return d; });
  setStatus(`Text size, direction, place and fit follow the style again. ${KEYS.undo} undoes.`);
});
// Size for several: applied with Enter or on leaving the field
const groupSize = $("groupSize");
const applyGroupSize = () => { changeChosen((d) => withSize(d, groupSize)); };
groupSize.addEventListener("change", applyGroupSize);
groupSize.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); applyGroupSize(); }
  e.stopPropagation(); // Delete and Backspace edit the field, not the selection
});
$("selEdit").addEventListener("click", () => openEditor(sel));
// A note's leader off leaves the text where it is; back on, the arrow starts below and to the left
// of the text, ready to be dragged where it should point.
// Several notes: on for all unless all have it, then off for all.
function toggleNote(key) {
  const ds = chosen().map((i) => dims[i]);
  if (!ds.length || ds.some((d) => d.type !== "l")) return;
  const on = !ds.every((d) => (key === "box" ? d.box : d.p));
  changeChosen((d) => {
    if (key === "box") { if (on) d.box = true; else delete d.box; }
    // Leader off keeps the arrow point (pWas), so turning it back on puts it where it was.
    else if (!on && d.p) { d.pWas = d.p; delete d.p; }
    else if (on && !d.p) { const h = read().textSize * UNITS[units]; d.p = d.pWas ?? [d.at[0] - 3 * h, d.at[1] - 3 * h]; delete d.pWas; }
    return d;
  });
}
$("selLeader").addEventListener("click", () => toggleNote("leader"));
$("selBox").addEventListener("click", () => toggleNote("box"));
$("selDelete").addEventListener("click", removeSelected);
$("selArrows").addEventListener("click", swapArrows);

// The editor sits over the dimension's text. For a measured dimension it starts as "<>", which
// stands for the measurement. Enter applies, Shift+Enter starts a new line, Esc cancels.
function openEditor(i, leader = null) {
  if (i < 0 && !leader) return;
  const d = leader ?? dims[i];
  editing = leader ? { leader } : { i, orig: structuredClone(d) };
  const w = wrap.getBoundingClientRect();
  editBox.value = leader ? "" : d.txt ?? "<>";
  editSize.value = sizeShown(d); sizeLabels();
  $("boxWrap").hidden = d.type !== "l";
  boxChk.checked = !!d.box;
  $("placeWrap").hidden = !!leader || !"hvag".includes(d.type);
  $("fitRow").hidden = !"hva".includes(d.type);
  if (!leader) { editing.turn = d.turn ?? "style"; editing.pos = d.pos ?? "style"; editing.out = d.out === undefined ? "style" : String(d.out); showPlace(); }
  $("editHint").textContent = d.type === "l"
    ? "Type the note's text. Enter applies, Shift+Enter starts a new line, Esc cancels."
    : "<> is the measured value; type around it (e.g. 4× <> THRU) or replace it. Enter applies, Shift+Enter: new line, Esc cancels.";
  editor.hidden = false;
  if (leader) {
    const [x, y] = toScreen(leader.at).map((v, j) => v + (j ? 10 : 6));
    editor.style.left = `${Math.min(Math.max(x, 4), w.width - editor.offsetWidth - 4)}px`;
    editor.style.top = `${Math.min(Math.max(y, 4), w.height - editor.offsetHeight - 4)}px`;
  }
  editBox.focus(); editBox.select();
  renderDims(); renderOverlay();
  placeEditor(true);
  requestAnimationFrame(() => placeEditor()); // the text's final place, once the page has redrawn
}
// The editor never covers the text it edits: below the text, else above, right or left of it. It
// stays put while the text moves or grows, unless the text comes under it.
function placeEditor(fresh = false) {
  if (!editing || editing.leader) return;
  const texts = [...gDims.querySelectorAll(`[data-i="${editing.i}"] text`)];
  if (!texts.length) return;
  const w = wrap.getBoundingClientRect(), rs = texts.map((t) => t.getBoundingClientRect());
  const t = { l: Math.min(...rs.map((r) => r.left)) - w.left, t: Math.min(...rs.map((r) => r.top)) - w.top, r: Math.max(...rs.map((r) => r.right)) - w.left, b: Math.max(...rs.map((r) => r.bottom)) - w.top };
  const ew = editor.offsetWidth, eh = editor.offsetHeight, m = 6;
  const over = (x, y) => x < t.r + 2 && x + ew > t.l - 2 && y < t.b + 2 && y + eh > t.t - 2;
  if (!fresh && !over(editor.offsetLeft, editor.offsetTop)) return;
  const clampX = (x) => Math.min(Math.max(x, 4), w.width - ew - 4), clampY = (y) => Math.min(Math.max(y, 4), w.height - eh - 4);
  const tries = [[clampX(t.l), t.b + m], [clampX(t.l), t.t - m - eh], [t.r + m, clampY(t.t)], [t.l - m - ew, clampY(t.t)]];
  const fits = ([x, y]) => x >= 4 && y >= 4 && x + ew <= w.width - 4 && y + eh <= w.height - 4 && !over(x, y);
  const [x, y] = tries.find(fits) ?? tries.map(([x, y]) => [clampX(x), clampY(y)]).find(([x, y]) => !over(x, y)) ?? [clampX(t.l), clampY(t.b + m)];
  editor.style.left = `${x}px`; editor.style.top = `${y}px`;
}
function closeEditor(apply) {
  if (!editing) return;
  const ed = editing; editing = null; editor.hidden = true;
  const txt = editBox.value.replace(/\s+$/, "");
  if (ed.leader) {
    if (apply && txt.trim()) { commit([...dims, withSize({ ...ed.leader, txt }, editSize)]); setStatus("Note added."); }
    else { renderDims(); renderOverlay(); prompt(); }
    return;
  }
  dims[ed.i] = ed.orig; // undo the live preview, then commit properly
  if (apply) {
    const d = editedFrom(ed.orig, txt, ed);
    if (JSON.stringify(d) !== JSON.stringify(ed.orig)) commit(dims.map((x, j) => (j === ed.i ? d : x)));
    else changed();
  } else changed();
}
// The dimension being edited with the editor's text, and for a note its Box. A note keeps its text
// when the box is emptied; a dimension goes back to its measurement.
function editedFrom(orig, txt, ed = editing) {
  const d = withSize(structuredClone(orig), editSize);
  if (txt.trim() && txt !== "<>") d.txt = txt; else if (d.type !== "l") delete d.txt;
  if (d.type === "l") { if (boxChk.checked) d.box = true; else delete d.box; }
  if ("hvag".includes(d.type) && ed?.turn) {
    if (ed.turn === "style") delete d.turn; else d.turn = ed.turn;
    if (ed.pos === "style") delete d.pos; else d.pos = ed.pos;
    if ("hva".includes(d.type)) { if (ed.out === "style") delete d.out; else d.out = Number(ed.out); }
  }
  return d;
}
// The text's turn and place in the editor: "style" follows the style bar (named on the button).
const STYLE_NAMES = { aligned: "Aligned", h: "Horizontal", above: "Above", inline: "Inline" };
// "Style" names what the style row gives; the other buttons are only the choices that differ from it
// (a dimension's own setting that matches the row is the same as Style).
function showPlace() {
  const f = form.elements;
  // Fit: "Between" is the style's own when it keeps text between; the outside buttons point to the
  // end they mean (p1's end, p2's end), as the dimension lies on screen
  const d = dims[editing.i], fit = f.fit.value;
  if (editing.out === "0" && fit === "inside") editing.out = "style";
  for (const b of editor.querySelectorAll("[data-out]")) {
    const v = b.dataset.out;
    b.setAttribute("aria-pressed", v === editing.out);
    b.hidden = v === "0" && fit === "inside";
    if (v === "style") { b.textContent = `Style: ${fit === "auto" ? "Out if too wide" : "Between"}`; b.title = "Follow the style (Edit styles…, Too wide)"; }
    if ((v === "1" || v === "2") && d?.p1) {
      const u = d.type === "h" ? [Math.sign(d.p2[0] - d.p1[0]) || 1, 0] : d.type === "v" ? [0, Math.sign(d.p2[1] - d.p1[1]) || 1] : [d.p2[0] - d.p1[0], d.p2[1] - d.p1[1]];
      const w = v === "1" ? [-u[0], -u[1]] : u; // towards that end, y up
      const arrow = Math.abs(w[0]) >= Math.abs(w[1]) ? (w[0] > 0 ? "→" : "←") : (w[1] > 0 ? "↑" : "↓");
      b.textContent = `Out ${arrow}`; b.title = "Outside, past this end, with the dimension line run on under it";
    }
  }
  for (const [key, row] of [["turn", f.textTurn.value], ["pos", f.textPos.value]]) {
    if (editing[key] === row) editing[key] = "style";
    const own = editing[key];
    for (const b of editor.querySelectorAll(`[data-${key}]`)) {
      const v = b.dataset[key];
      b.setAttribute("aria-pressed", v === own);
      b.hidden = v === row;
      if (v === "style") {
        b.textContent = `Style: ${STYLE_NAMES[row]}`;
        b.title = `Follow the style row (now ${STYLE_NAMES[row]}): changes with it`;
      }
    }
  }
}
editor.addEventListener("click", (e) => {
  const b = e.target.closest("[data-turn], [data-pos], [data-out]");
  if (!b || !editing || editing.leader) return;
  if (b.dataset.turn) editing.turn = b.dataset.turn; else if (b.dataset.pos) editing.pos = b.dataset.pos; else editing.out = b.dataset.out;
  showPlace();
  dims[editing.i] = editedFrom(editing.orig, editBox.value); syncDims();
  renderDims(); renderOverlay(); placeEditor();
});
const boxChk = $("editBoxChk");
// The size fields' own ▲▼ (and ↑/↓): the style's lengths and a dimension's text size. 10% larger or
// smaller each time, to two significant figures (a browser's spin button adds 1: a whole inch in
// inches). An empty field starts from what it stands for (the style's text size, or an automatic
// gap or landing); one at 0 goes up to about a tenth of the text size, and back down to 0. In inches
// the steps land on 64ths, so sizes stay fractions (1/8" up is 9/64", not 0.14).
const SPIN_LIMITS = { textSize: [0.5, 100], textGap: [0, 50], arrow: [0, 50], gap: [0, 50], extend: [0, 50], extFixed: [0, 100], dimExtend: [0, 50], centreSize: [0, 100], landing: [0, 100], offset: [0, 1000] };
function spinSize(input, dir) {
  const U = UNITS[units], t = Number(form.elements.textSize.value) || 1, k = input.name || "textSize";
  const [lo, hi] = (SPIN_LIMITS[k] ?? [0.5, 100]).map((mm) => mm / U);
  const inch = units === "in";
  const sig2 = (n) => {
    if (inch) return { n: Math.round(n * 64) / 64, q: 1 / 64 };
    const q = 10 ** (Math.floor(Math.log10(n)) - 1); return { n: Math.round(n / q) * q, q };
  };
  // ~10% of the text size: one figure, or the nearest 64th (at least 1/64")
  const first = inch ? Math.max(1, Math.round(t / 10 * 64)) / 64 : (() => { const q = 10 ** Math.floor(Math.log10(t / 10)); return Math.round(t / 10 / q) * q; })();
  let v = Number(input.value);
  if (input.value === "") v = input.classList.contains("sizeIn") ? t : AUTO_LENGTHS.includes(k) ? autoLength(k, { textSize: t * U }) / U : 0;
  let n;
  if (v <= 0) n = dir > 0 ? first : 0;
  else if (dir < 0 && lo === 0 && v <= first * 1.05) n = 0;
  else {
    const r = sig2(dir > 0 ? v * 1.1 : v / 1.1);
    n = r.n;
    if (dir > 0 ? n <= v : n >= v) n = v + dir * r.q;
  }
  n = Math.min(hi, Math.max(lo, n));
  input.value = String(+n.toFixed(6));
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}
const SPIN_FIELDS = ".sizeIn, " + Object.keys(SPIN_LIMITS).map((k) => "#" + k).join(", ");
for (const input of document.querySelectorAll(SPIN_FIELDS)) {
  const spin = document.createElement("span");
  spin.className = "sizeSpin";
  spin.innerHTML = '<button type="button" tabindex="-1" aria-label="10% larger" title="10% larger (↑)">▲</button><button type="button" tabindex="-1" aria-label="10% smaller" title="10% smaller (↓)">▼</button>';
  input.after(spin);
  spin.addEventListener("mousedown", (e) => e.preventDefault()); // the field keeps the focus
  spin.children[0].addEventListener("click", () => spinSize(input, 1));
  spin.children[1].addEventListener("click", () => spinSize(input, -1));
  input.addEventListener("keydown", (e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); spinSize(input, e.key === "ArrowUp" ? 1 : -1); } });
}
editSize.addEventListener("input", () => {
  if (!editing) return;
  if (editing.leader) withSize(editing.leader, editSize);
  else { dims[editing.i] = editedFrom(editing.orig, editBox.value); syncDims(); }
  renderDims(); placeEditor();
});
editSize.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); closeEditor(true); }
  else if (e.key === "Escape") { e.preventDefault(); closeEditor(false); }
  e.stopPropagation();
});
editBox.addEventListener("input", () => {
  if (!editing) return;
  const txt = editBox.value;
  if (editing.leader) editing.leader.txt = txt.trim() ? txt : "Text";
  else { dims[editing.i] = editedFrom(editing.orig, txt); syncDims(); }
  renderDims(); placeEditor();
});
boxChk.addEventListener("change", () => {
  if (!editing) return;
  if (editing.leader) { if (boxChk.checked) editing.leader.box = true; else delete editing.leader.box; }
  else { dims[editing.i] = editedFrom(editing.orig, editBox.value); syncDims(); }
  renderDims();
});
// Clicking the editor's own controls keeps the text box focused, so the editor stays open.
editor.addEventListener("mousedown", (e) => { if (e.target !== editBox && e.target !== editSize) e.preventDefault(); });
editBox.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); closeEditor(true); }
  else if (e.key === "Escape") { e.preventDefault(); closeEditor(false); }
  e.stopPropagation();
});
for (const el of [editBox, boxChk, editSize]) el.addEventListener("blur", (e) => { if (!editor.contains(e.relatedTarget)) closeEditor(true); });
boxChk.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); closeEditor(true); }
  else if (e.key === "Escape") { e.preventDefault(); closeEditor(false); }
  e.stopPropagation();
});

// ---------- title block ----------
// The settings that make up the user's template (which template, page, hidden fields, company,
// logo, drawn by, units, tolerance) are kept between visits. Part name, file, material, thickness
// and notes come from each opened project; the user can change any of them.

const TB_KEY = "dimit-titleblock";
const KEEP = ["company", "drawnBy", "tolerance"];
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
let tb, logoData = null, fromFile = {}, materials = [];
{
  let st = {};
  try { st = JSON.parse(localStorage.getItem(TB_KEY) ?? "{}"); } catch { /* start fresh */ }
  logoData = typeof st.logoData === "string" ? st.logoData : null;
  tb = {
    ...TB_DEFAULTS, on: !!st.on, send: !!st.send,
    template: TEMPLATES[st.template] ? st.template : TB_DEFAULTS.template, page: PAGES[st.page] ? st.page : TB_DEFAULTS.page,
    hide: Array.isArray(st.hide) ? st.hide.filter((k) => FIELDS.some((f) => f.key === k)) : [],
    values: { ...TB_DEFAULTS.values, date: today(), ...Object.fromEntries(KEEP.filter((k) => typeof st.values?.[k] === "string").map((k) => [k, st.values[k]])) },
  };
}
function syncTb(save = true) {
  tb.box = drawing?.box ?? null;
  tb.logo = !!logoData;
  form.elements.tb.value = JSON.stringify(tb);
  if (save) {
    const values = Object.fromEntries(KEEP.map((k) => [k, tb.values[k] ?? ""]));
    try { localStorage.setItem(TB_KEY, JSON.stringify({ on: tb.on, send: tb.send, template: tb.template, page: tb.page, hide: tb.hide, values, logoData })); }
    catch { setStatus("The logo is too large to remember for next time; it's used for now.", true); }
  }
}
const safeSheet = () => { try { return sheetFor(read()); } catch { return null; } };

// The sheet in the preview: paper edge, frame, title block and logo, in grey, not clickable.
const gSheet = el("g", { "pointer-events": "none" });
world.insertBefore(gSheet, gDims);
function renderSheet() {
  gSheet.replaceChildren();
  const sh = tb.on ? safeSheet() : null;
  $("tbScale").textContent = sh ? `Scale ${scaleLabel(sh.layout.scale)} (the largest standard scale that fits ${PAGES[tb.page].name}).` : pdfScaleHint();
  if (!sh) return;
  const L = sh.layout, a = L.toWorld([0, 0]), b = L.toWorld([L.W, L.H]);
  el("rect", { x: a[0], y: a[1], width: b[0] - a[0], height: b[1] - a[1], fill: "none", stroke: "#bbb", "stroke-dasharray": "6 4", "stroke-width": 1, "vector-effect": "non-scaling-stroke" }, gSheet);
  for (const s of sh.shapes) drawShape(s, [1, 0, 0, 1, 0, 0], gSheet, tb.send ? "#555" : "#888");
  if (L.logo && logoData) {
    const p = L.toWorld([L.logo.x, L.logo.y]), q = L.toWorld([L.logo.x + L.logo.w, L.logo.y + L.logo.h]);
    el("image", { href: logoData, x: p[0], y: -q[1], width: q[0] - p[0], height: q[1] - p[1], transform: "scale(1,-1)", preserveAspectRatio: "xMidYMid meet" }, gSheet);
  }
}

// The panel: hidden in a closed <details>, and every control disabled until "Use a title block".
const tbFields = $("tbFields");
const control = {};
for (const f of FIELDS) {
  const row = document.createElement("div");
  row.className = "tbrow";
  const show = Object.assign(document.createElement("input"), { type: "checkbox", title: `Show ${f.label.toLowerCase()} in the title block` });
  show.checked = !tb.hide.includes(f.key);
  show.addEventListener("change", () => {
    tb.hide = show.checked ? tb.hide.filter((k) => k !== f.key) : [...tb.hide, f.key];
    row.classList.toggle("off", !show.checked);
    tbChanged();
  });
  const lab = Object.assign(document.createElement("label"), { textContent: f.label });
  const badge = Object.assign(document.createElement("span"), { className: "fromfile", textContent: "from file", hidden: true });
  lab.append(badge);
  row.append(show, lab);
  let input;
  if (f.key === "scale") input = Object.assign(document.createElement("span"), { className: "hint", textContent: "automatic" });
  else if (f.key === "units") input = Object.assign(document.createElement("span"), { className: "hint", textContent: units, title: "Set with Units at the start of the style row" });
  else if (f.key === "logo") {
    input = document.createElement("span");
    const pick = Object.assign(document.createElement("input"), { type: "file", accept: "image/png,image/jpeg", hidden: true });
    const btn = Object.assign(document.createElement("button"), { type: "button", textContent: "Choose…" });
    const del = Object.assign(document.createElement("button"), { type: "button", textContent: "Remove" });
    btn.addEventListener("click", () => pick.click());
    del.addEventListener("click", () => { logoData = null; tbChanged(); });
    pick.addEventListener("change", () => {
      const file = pick.files[0]; pick.value = "";
      if (!file) return;
      if (file.size > 1.5e6) return setStatus("Please use a logo under 1.5 MB (PNG or JPEG).", true);
      const r = new FileReader();
      r.onload = () => { logoData = r.result; tbChanged(); };
      r.readAsDataURL(file);
    });
    input.append(btn, " ", del, pick);
  } else if (f.key === "material") {
    input = document.createElement("span");
    input.className = "stack";
    const sel = Object.assign(document.createElement("select"), { id: "tbMaterialPick", title: "Materials of the project's layers (from the Material Library)" });
    const txt = Object.assign(document.createElement("input"), { id: "tbMaterial" });
    sel.addEventListener("change", () => {
      const m = materials[Number(sel.value)];
      if (!m) return;
      tb.values.material = m.material; txt.value = m.material;
      if (m.thickness) { tb.values.thickness = `${m.thickness} mm`; control.thickness.value = tb.values.thickness; }
      tbChanged();
    });
    txt.addEventListener("input", () => { tb.values.material = txt.value; badge.hidden = true; tbChanged(); });
    input.append(sel, txt);
  } else {
    input = document.createElement(f.key === "notes" ? "textarea" : "input");
    if (f.key === "notes") input.rows = 3;
    input.addEventListener("input", () => { tb.values[f.key] = input.value; badge.hidden = true; tbChanged(); });
  }
  control[f.key] = input;
  control[f.key + "Badge"] = badge;
  row.append(input);
  row.classList.toggle("off", !show.checked);
  tbFields.append(row);
}
// Templates as small pictures of the sheet; paper as a size and an orientation.
const THUMB = { classic: "M30 31h33v14H30z", strip: "M1 35h62v10H1z", simple: "M43 36h20v9H43z" };
for (const [k, t] of Object.entries(TEMPLATES)) {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "choice", title: t.name });
  b.dataset.template = k;
  b.innerHTML = `<svg width="64" height="46" viewBox="0 0 64 46" aria-hidden="true"><rect x="1" y="1" width="62" height="44" fill="#fff" stroke="#888"/><path d="${THUMB[k] ?? ""}" fill="#c9d1da" stroke="#888"/><rect x="20" y="9" width="18" height="12" fill="none" stroke="#1f2933"/></svg>`;
  b.append(t.name.replace(/ \(.*\)$/, ""));
  b.addEventListener("click", () => { tb.template = k; fillTbPanel(); tbChanged(); });
  $("tbTemplates").append(b);
}
const paperSize = (p) => p.slice(0, -1), paperOrient = (p) => p.slice(-1);
for (const size of [...new Set(Object.keys(PAGES).map(paperSize))]) {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "pill", textContent: size, title: PAGES[size + "L"].name.replace(/ landscape$/, "") });
  b.dataset.size = size;
  b.addEventListener("click", () => setPaper(size + paperOrient(tb.page)));
  $("tbSizes").append(b);
}
for (const b of document.querySelectorAll(".pill.orient")) b.addEventListener("click", () => setPaper(paperSize(tb.page) + b.dataset.orient));
function setPaper(p) { if (!PAGES[p]) return; tb.page = p; fillTbPanel(); tbChanged(); fit(); }
function fillTbPanel() {
  $("tbOn").checked = tb.on; $("tbSend").checked = tb.send;
  $("tbOnLabel").textContent = tb.on ? "On" : "Off";
  $("sheetBtn").setAttribute("aria-pressed", tb.on);
  for (const b of $("tbTemplates").children) b.setAttribute("aria-pressed", b.dataset.template === tb.template);
  for (const b of $("tbSizes").children) b.setAttribute("aria-pressed", b.dataset.size === paperSize(tb.page));
  for (const b of document.querySelectorAll(".pill.orient")) b.setAttribute("aria-pressed", b.dataset.orient === paperOrient(tb.page));
  $("tbSet").disabled = !tb.on;
  for (const f of FIELDS) {
    const c = control[f.key];
    if (f.key === "material") $("tbMaterial").value = tb.values.material ?? "";
    else if (c instanceof HTMLInputElement || c instanceof HTMLTextAreaElement) c.value = tb.values[f.key] ?? "";
    control[f.key + "Badge"].hidden = !fromFile[f.key];
  }
  const pick = $("tbMaterialPick");
  pick.replaceChildren(new Option(materials.length ? "From the project's layers…" : "No Material Library layers in this project", ""));
  materials.forEach((m, i) => pick.append(new Option(m.label, i)));
  pick.disabled = !materials.length;
}
function tbChanged() { syncTb(); renderDims(); renderOverlay(); }
function setSheet(on) {
  tb.on = on; fillTbPanel();
  tbChanged();
  if (tb.on) fit();
}
$("tbOn").addEventListener("change", () => setSheet($("tbOn").checked));
// One button: it opens the Sheet panel and turns the sheet on; the panel's switch turns it off.
function showSheetPanel(open) {
  $("sheetPanel").hidden = !open;
  if (open && !$("stylePanel").hidden) showStylePanel(false);
  $("sheetBtn").setAttribute("aria-expanded", open);
}
$("sheetBtn").addEventListener("click", () => {
  if (!$("sheetPanel").hidden) return showSheetPanel(false);
  showSheetPanel(true);
  if (!tb.on) setSheet(true);
});
$("sheetClose").addEventListener("click", () => showSheetPanel(false));
$("tbSend").addEventListener("change", () => { tb.send = $("tbSend").checked; tbChanged(); });

// Fill the per-drawing fields from a project: file name, notes, material and thickness.
function tbFromProject(d, name) {
  const info = d.info ?? { notes: "", materialHeight: null, layers: [] };
  const layerName = (i) => (i === 30 ? "T1" : i === 31 ? "T2" : `C${String(i).padStart(2, "0")}`);
  materials = info.layers.filter((l) => l.link).map((l) => ({
    material: l.link.material, thickness: l.link.thickness,
    label: `${layerName(l.index)}${l.name && l.name !== layerName(l.index) ? ` ${l.name}` : ""}: ${l.link.material}${l.link.thickness ? ` ${l.link.thickness} mm` : ""} (${l.link.desc})`,
  }));
  const def = defaultMaterialLayer(info);
  const thickness = def?.link.thickness ?? info.materialHeight;
  const part = name.replace(/\.(lbrn2?|mage)$/i, "");
  Object.assign(tb.values, { part, file: name, notes: info.notes, material: def?.link.material ?? "", thickness: thickness ? `${thickness} mm` : "", date: today() });
  fromFile = { part: true, file: true, notes: !!info.notes, material: !!def, thickness: !!thickness };
  fillTbPanel(); syncTb();
}

// ---------- changes and undo ----------

function changed() { syncDims(); renderDims(); renderOverlay(); }
function commit(next) {
  history.push(JSON.stringify(dims)); future = [];
  if (history.length > 200) history.shift();
  dims = next;
  if (sel >= dims.length) sel = -1;
  group = group.filter((i) => i < dims.length); if (group.length < 2) group = [];
  changed();
}
function undo() {
  if (picks.length) { picks.pop(); prompt(); refreshSnap(); return; }
  if (!history.length) return setStatus("Nothing to undo.");
  future.push(JSON.stringify(dims)); dims = JSON.parse(history.pop());
  if (sel >= dims.length) sel = -1;
  group = group.filter((i) => i < dims.length); if (group.length < 2) group = [];
  changed(); setStatus(`Undone. ${KEYS.redo} redoes.`);
}
function redo() {
  if (!future.length) return setStatus("Nothing to redo.");
  history.push(JSON.stringify(dims)); dims = JSON.parse(future.pop());
  if (sel >= dims.length) sel = -1;
  group = group.filter((i) => i < dims.length); if (group.length < 2) group = [];
  changed(); setStatus("Redone.");
}

function prompt() {
  const list = mode === "g" ? (angleByPoints() ? ANGLE_POINTS : picks[0]?.arc ? ANGLE_ARC : ANGLE_LINES) : PROMPTS[mode];
  let text = list[Math.min(picks.length, list.length - 1)];
  // a diameter or radius, its circle picked: which arrows it gets, and what a tap of Alt does
  if ("dr".includes(mode) && picks.length === 1) {
    let out = null; try { out = arrowOutside(read(), { r: picks[0].r, one: swapNext }); } catch { /* a bad style field */ }
    if (out !== null) text += ` Arrows: ${out ? "one pointing in from outside" : "on the circle"} (tap ${KEYS.alt} for ${out ? "arrows on the circle" : "one from outside"}).`;
  }
  if (mode === "o") {
    if (sizeSet.length) text = `${sizeSet.length} picked: click (or Enter) to add their overall size. Shift+click adds or takes away one; Shift+window adds more.`;
    text += ` Now: ${sizeWhole ? "whole objects" : "outlines"}, ${sizeSquare ? "square to the page" : "along their turn"} (tap ${KEYS.alt} for the next way).`;
  }
  // a side picked with rounded ends: to its corners or flat, and what a tap of Alt does
  const sp = pickedSide();
  if ("hva".includes(mode) && picks.length >= 2 && !(sp && picks.length === 2 && rounded(sp.side)))
    text += baseline ? ` Baseline: each dimension from the first point, a row each (tap ${KEYS.alt} for a chain).` : ` ${mode === "a" ? "Points in line make" : "More points make"} a chain (tap ${KEYS.alt} for baseline: each from the first point).`;
  if (sp && picks.length === 2 && rounded(sp.side)) text += sp.flat ? ` Flat only: between the side's tangent points (tap ${KEYS.alt} to measure to its corners).` : ` To the side's corners, past its rounding (tap ${KEYS.alt} for flat only).`;
  setStatus(`${NAMES[mode]}: ${text} ${backHint()}`.trimEnd());
}

// A tap of Alt swaps a diameter's or radius's arrows: the one being placed, dragged or selected.
function altTapped() {
  if (drag) {
    const d = dims[drag.i];
    if (!"dr".includes(d?.type)) return;
    drag.one = !drag.one;
    const e = { ...d }; if (drag.one) e.one = true; else delete e.one;
    dims = dims.map((x, j) => (j === drag.i ? e : x)); drag.moved = true; syncDims();
    renderDims(); renderOverlay();
  } else if ("hva".includes(mode)) {
    const sp = pickedSide();
    if (picks.length === 2 && sp && rounded(sp.side)) toggleSideFlat();
    else { baseline = !baseline; prompt(); renderDims(); renderOverlay(); }
  } else if (mode === "o") {
    nextSizeWay();
  } else if ("dr".includes(mode)) {
    swapNext = !swapNext; prompt(); renderDims(); renderOverlay();
  } else if (mode === "s" && !editing && chosen().length && chosen().every((i) => "dr".includes(dims[i].type))) swapArrows();
}
function swapArrows() {
  const ds = chosen().map((i) => dims[i]);
  if (!ds.length || ds.some((d) => !"dr".includes(d.type))) return;
  let o; try { o = read(); } catch { return; }
  // one: swap it; several: all arrows outside unless they all are, then all on the circle
  const out = ds.length === 1 ? !arrowOutside(o, ds[0]) : !ds.every((d) => arrowOutside(o, d));
  changeChosen((d) => { if (arrowOutside(o, d) !== out) { if (d.one) delete d.one; else d.one = true; } return d; });
  setStatus(`Arrows ${ds.length > 1 ? "set" : "swapped"}: ${out ? "pointing in from outside" : "on the circle"}. Tap ${KEYS.alt} again to swap back.`);
}

// ---------- modes and picking ----------

function setMode(m) {
  if (editing) closeEditor(true);
  mode = m; picks = []; sidePick = null; hoverSide = null; hot = -1; swapNext = false; resetAcross(); forgetTracks();
  if (m !== "s") lastTool = m;
  if (m !== "s") { sel = -1; group = []; }
  sizeSet = [];
  for (const b of document.querySelectorAll("button.mode")) b.setAttribute("aria-pressed", String(b.dataset.mode === m));
  svg.style.cursor = m === "s" ? "default" : "crosshair";
  prompt(); refreshSnap();
}
for (const b of document.querySelectorAll("button.mode")) b.addEventListener("click", () => setMode(b.dataset.mode));

const samePoint = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;

function click(p) {
  updateSnap(p);
  if (picksPoint()) p = [...(snap?.p ?? p)];
  forgetTracks(); // tracking lines are for one pick
  if ("hva".includes(mode)) {
    if (!picks.length && hoverSide) { // a side: both its points at once
      const pts = sideSpan(hoverSide, false);
      picks = pts; sidePick = { side: hoverSide, flat: false, a: pts[0], b: pts[1] };
      prompt(); refreshSnap();
      return;
    }
    if (picks.length < 2) {
      if (picks.length === 1 && samePoint(p, picks[0])) return setStatus("That's the same point. Click a different one.", true);
      if (picks.length === 1 && mode !== "a") {
        const along = mode === "h" ? Math.abs(p[0] - picks[0][0]) : Math.abs(p[1] - picks[0][1]);
        if (along < 1e-6) return setStatus(`Those points are level, so the ${NAMES[mode].toLowerCase()} distance is 0. Pick another point, or use Aligned.`, true);
      }
      picks.push(p);
    } else if (inChain()) {
      return setStatus(`${NAMES[mode]}: that point is in the chain already. Click the next point${mode === "a" ? " in line" : ""}, or where the dimension line goes. ${backHint()}`);
    } else if (chainPoint()) {
      picks.push(chainPoint());
      prompt(); renderDims(); renderOverlay();
      return;
    } else {
      const add = chainDims(p);
      picks = [];
      commit([...dims, ...add]);
    }
  } else if ("dr".includes(mode)) {
    if (!picks.length) {
      const c = drawing && nearestCircle(drawing, p, tol());
      if (!c) return setStatus("No circle there. Click on (or inside) a round hole or circle, or on an arc.", true);
      picks.push(c); resetAcross();
    } else {
      if (lockAcross !== null && centreDist() < CENTRE_PX) return setStatus("Move off the centre to place the text.", true);
      const d = circleDim(mode, picks[0].c, picks[0].r, p, swapNext ? { one: true } : {}); // a tap of Alt: arrows swapped
      swapNext = false; resetAcross();
      picks = [];
      commit([...dims, d]);
    }
  } else if (mode === "g") {
    if (!picks.length) {
      if (hoverArc) {
        const s = Math.abs(hoverArc.sweep) * 180 / Math.PI;
        if (Math.abs(s - 180) < 0.001) return setStatus("That arc is a half circle (180°): its ends and centre are in line, so it has no angle to dimension.", true);
        picks.push({ arc: hoverArc });
      } else picks.push(hoverLine ? { line: hoverLine, p } : p);
    } else if (picks[0].line && picks.length === 1) {
      const line = !angleHolding() && drawing && nearestLine(drawing, p, tol());
      if (!line) { // empty space (or an angle held with Shift): the first line's angle from horizontal or vertical
        const d = holdAngle(angleFromLevel(picks[0], p), p);
        if (!d) return setStatus("That line has no length. Click another line.", true);
        axisHold = null;
        picks = [];
        commit([...dims, d]);
        prompt(); refreshSnap();
        return;
      }
      if (!crossing(picks[0].line, line)) return setStatus("Those lines are parallel, so they make no angle. Click another line.", true);
      picks.push({ line });
    } else if (angleByPoints() && picks.length < 3) {
      if (picks.some((q) => samePoint(q, p))) return setStatus("That point was picked already. Click a different one.", true);
      if (picks.length === 2 && !crossing([picks[1], picks[0]], [picks[1], p])) return setStatus("That point is in line with the others, so there's no angle. Click another point.", true);
      picks.push(p);
    } else {
      const d = holdAngle(angleDim(p), p);
      picks = [];
      commit([...dims, d]);
    }
  } else if (mode === "l") {
    if (!picks.length && altHeld) { snap = null; openEditor(-1, { type: "l", at: p, txt: "Text" }); return; } // Alt: text only
    if (!picks.length) picks.push(p);
    else {
      const leader = { type: "l", p: picks[0], at: step45(picks[0], p), txt: "Text" };
      picks = [];
      snap = null;
      openEditor(-1, leader);
      return;
    }
  } else if (mode === "o") {
    const it = sizeTarget(p);
    if (shiftHeld) { // Shift+click: one more outline to size together, or one less
      if (!it) return setStatus("No part there. Shift+click on a shape's outline to add it.", true);
      const k = sizeSet.indexOf(it);
      if (k >= 0) sizeSet.splice(k, 1); else sizeSet.push(it);
    } else if (sizeSet.length) {
      if (it && !sizeSet.includes(it)) sizeSet.push(it);
      return addSize(sizeGroup(), null);
    } else {
      if (!it) return setStatus("No part there. Click on a shape's outline, or drag a window round several.", true);
      return addSize(it, p);
    }
  }
  prompt(); refreshSnap();
}

// A chain of Horizontal (or Vertical) dimensions: once two points are picked, a snap in line with
// a picked one (on its level line, for Horizontal) is another point of the chain, not where the
// dimension line goes. Null when the pointer isn't on such a point.
// The direction a chain runs in: level, upright, or (Aligned) from the first point to the second.
function chainDir() {
  if (mode === "h") return [1, 0];
  if (mode === "v") return [0, 1];
  const dx = picks[1][0] - picks[0][0], dy = picks[1][1] - picks[0][1], l = Math.hypot(dx, dy);
  return [dx / l, dy / l];
}
// Is q on the line through r along u?
// (within 0.01 mm: coordinates saved for turned or moved shapes are rounded)
const inLine = (r, q, u) => Math.abs((q[0] - r[0]) * u[1] - (q[1] - r[1]) * u[0]) < 0.01;
function chainPoint() {
  if (!"hva".includes(mode) || picks.length < 2 || drag) return null;
  const u = chainDir(), along = (r) => r[0] * u[0] + r[1] * u[1];
  // Aligned: on the line through them all. Horizontal and Vertical: any point of its own (an end, a
  // centre, a crossing...: only its x, or y, counts; its extension line runs to it), or anything in
  // line with a picked point (a Near or a Cross on its level line too)
  const ok = (q, kind) => q && (mode === "a" ? inLine(picks[0], q, u) : !ON_LINE.includes(kind) || picks.some((r) => inLine(r, q, u)))
    && !picks.some((r) => Math.abs(along(r) - along(q)) < 0.01); // no length to a picked point
  if (ok(snap?.p, snap?.kind)) return snap.p;
  // on a circle whose centre would do: that centre, whichever snap on the circle won the pointer
  const c = hover && drawing && activeKinds().includes("cen") ? nearestCircle(drawing, hover, tol()) : null;
  return c && ok(c.c, "cen") ? c.c : null;
}
// Is the pointer on a point the chain has already (clicking it again does nothing)?
const inChain = () => "hva".includes(mode) && picks.length >= 2 && !drag && snap && picks.some((r) => samePoint(r, snap.p));
// The chain's dimensions, between neighbouring points (in order along it), all on one line at `at`.
// A short piece keeps its arrows inside (outside, they would run into its neighbours' arrows)
// down to 1.2 arrow lengths; a text too wide for its piece that would touch the text
// before it goes to a second row (away from the part), alternately, so neighbours don't overlap.
function chainDims(at) {
  if (picks.length === 2) return [{ type: mode, p1: picks[0], p2: picks[1], at }];
  if (baseline) return baselineDims(at);
  const u = chainDir(), n = [-u[1], u[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  const pts = [...picks].sort((a, b) => dot(a, u) - dot(b, u));
  const f = form.elements, U = UNITS[units], h = (Number(f.textSize.value) || 0) * U, arrow = (Number(f.arrow.value) || 0) * U;
  // the text's "up" (it reads along the line, turned to be readable)
  let deg = Math.atan2(u[1], u[0]) * 180 / Math.PI;
  if (deg > 90.001) deg -= 180; else if (deg <= -89.999) deg += 180;
  const up = [-Math.sin(deg * Math.PI / 180), Math.cos(deg * Math.PI / 180)];
  const pieces = pts.slice(1).map((b, k) => {
    const a = pts[k], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], span = dot([b[0] - a[0], b[1] - a[1]], u);
    let d;
    if (mode !== "a") d = { type: mode, p1: a, p2: b, at: mode === "h" ? [m[0], at[1]] : [at[0], m[1]] };
    else {
      const off = dot([at[0] - a[0], at[1] - a[1]], n); // the same line for every piece
      d = { type: mode, p1: a, p2: b, at: [m[0] + n[0] * off, m[1] + n[1] * off] };
    }
    const w = 0.6 * h * Math.max(...label(d, { decimals: Number(f.decimals.value) || 0, units, scale: Number(f.scale.value) || 1, numbers: f.numbers.value, frac: Number(f.frac.value), mark: f.mark.value }).split("\n").map((l) => l.length));
    return { d, a, m, span, w };
  });
  // one layout for the whole chain: inline only if every piece's text fits in its line between
  // its two arrows; otherwise all above the line
  const inline = f.textPos.value === "inline" && pieces.every((q) => q.span >= q.w + 1 + 2 * arrow);
  let last = null; // the previous piece's text: [from, to] along the chain, and its row
  return pieces.map(({ d, a, m, span, w }, k) => {
    if (f.textPos.value === "inline" && !inline) d.pos = "above";
    if (span < 2.5 * arrow && span >= 1.2 * arrow) d.inside = true;
    if (inline) return d;
    // Text too wide for its piece: at either end of the chain it goes outside, past that end (fit
    // auto); between neighbours it stays, on a second row if it would touch the text before it.
    if (f.fit.value === "auto" && w + 1 > span) {
      if (k === 0 || k === pieces.length - 1) { d.out = k === 0 ? 1 : 2; last = null; return d; }
      d.out = 0;
    }
    const c = dot(m, u), mine = [c - w / 2 - 0.5, c + w / 2 + 0.5];
    const row = last && last.row === 0 && mine[0] < last.span[1] ? 1 : 0;
    if (row) { // the second row goes away from the part: further out, or across the dimension line
      // (the part is on the side of the points' mean: they may be at different heights)
      const away = dot(at, up) > pts.reduce((t, q) => t + dot(q, up), 0) / pts.length, k = away ? 1.15 * h : -(1.32 * h + 1);
      d.to = [up[0] * k, up[1] * k];
    }
    last = { span: mine, row };
    return d;
  });
}
// ---------- the Font field ----------
// Suggestions: fonts nearly every Windows and Mac computer has, or (after List my fonts…) this
// computer's own, kept in localStorage. LightBurn asks for the permission each time it starts, so
// the list is kept and only asked for again when the button is pressed again. A font the computer
// that opens the file doesn't have is replaced by LightBurn's default font, without a word.
const COMMON_FONTS = ["Arial", "Arial Narrow", "Calibri", "Cambria", "Candara", "Consolas", "Courier New", "Georgia", "Segoe UI", "Tahoma", "Times New Roman", "Trebuchet MS", "Verdana"];
const FONTS_KEY = "dimit-fonts";
let myFonts = (() => { try { const l = JSON.parse(localStorage.getItem(FONTS_KEY) ?? "null"); return Array.isArray(l) ? l.filter((x) => typeof x === "string") : null; } catch { return null; } })();
// The list is the page's own (LightBurn's browser doesn't show a <datalist>): ▾ or a click opens it,
// typing filters it, ↑/↓ Enter Esc; each name is shown in its own font.
const fontIn = form.elements.font, fontMenu = $("fontMenu");
let fontShown = [], fontActive = -1, fontPicking = false;
// SHX fonts (Add SHX fonts…): the .shx files picked, named "ISO.shx"; only their names are read.
const SHX_KEY = "dimit-shx";
let myShx = (() => { try { const l = JSON.parse(localStorage.getItem(SHX_KEY) ?? "[]"); return Array.isArray(l) ? l.filter((x) => typeof x === "string") : []; } catch { return []; } })();
// Dimit Sans (Dimit's own) first, then the computer's fonts and the SHX fonts
const fontsAll = () => [SANS, ...[...(myFonts?.length ? myFonts : COMMON_FONTS), ...myShx].filter((f) => !f.includes(",") && !isSans(f)).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))];
function openFontMenu(filtered) {
  const q = filtered ? fontIn.value.trim().toLowerCase() : "", all = fontsAll();
  const hit = q ? all.filter((f) => f.toLowerCase().includes(q)) : all;
  fontShown = q ? [...hit.filter((f) => f.toLowerCase().startsWith(q)), ...hit.filter((f) => !f.toLowerCase().startsWith(q))] : hit;
  fontMenu.replaceChildren(...(fontShown.length ? fontShown.map((f, i) => {
    const d = document.createElement("div");
    d.id = `fontOpt${i}`; d.setAttribute("role", "option"); d.dataset.f = f;
    const nm = Object.assign(document.createElement("span"), { className: "nm", textContent: f });
    const rec = shxRecommended(f) ? Object.assign(document.createElement("span"), { className: "rec", textContent: "★" }) : null;
    if (rec) d.title = "Recommended: LightBurn draws °, ± and Ø correctly in this SHX font";
    // a sample in the font itself; an SHX font can't be shown here
    const smp = Object.assign(document.createElement("span"), { className: "smp", textContent: isShx(f) ? "SHX" : "Ø12.5" });
    if (isSans(f)) smp.replaceChildren(shxSample(f));
    else if (!isShx(f)) smp.style.fontFamily = `"${f}", Arial, sans-serif`;
    else if (shxDrawable(f)) smp.replaceChildren(shxSample(f));
    d.append(...(rec ? [nm, rec, smp] : [nm, smp]));
    return d;
  }) : [Object.assign(document.createElement("div"), { className: "none", textContent: "No font of that name in the list: it's used as typed." })]));
  fontActive = fontShown.findIndex((f) => f.toLowerCase() === fontIn.value.trim().toLowerCase());
  fontMenu.hidden = false; fontIn.setAttribute("aria-expanded", "true");
  markFont();
}
// A small picture of "12.5" in Dimit Sans or a checked SHX font, for the list.
function shxSample(f) {
  const T = isSans(f) ? sansText("Ø12.5", 10 / 0.72) : shxText(f, "12.5", 10), xs = T.strokes.flat().map((p) => p[0]), w = Math.max(10, Math.max(...xs, 0) + 1);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `-0.5 -11 ${w} 14`); svg.setAttribute("height", "14"); svg.setAttribute("width", String(Math.round(w * 1.4)));
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", T.strokes.map((st) => "M" + st.map(([x, y]) => `${x} ${-y}`).join("L")).join(""));
  p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", "1"); p.setAttribute("stroke-linecap", "round");
  svg.append(p);
  return svg;
}
// Show the drawing in font f for now (null: the field's own font again).
function tryFont(f) {
  if (f && f.includes(",")) f = null;
  if (f === fontTry) return;
  fontTry = f;
  redrawText();
}
function closeFontMenu() { tryFont(null); fontMenu.hidden = true; fontIn.setAttribute("aria-expanded", "false"); fontIn.removeAttribute("aria-activedescendant"); fontActive = -1; }
function markFont() {
  [...fontMenu.children].forEach((c, i) => c.setAttribute("aria-selected", String(i === fontActive)));
  const c = fontActive >= 0 ? fontMenu.children[fontActive] : null;
  if (c) { c.scrollIntoView({ block: "nearest" }); fontIn.setAttribute("aria-activedescendant", c.id); } else fontIn.removeAttribute("aria-activedescendant");
  tryFont(fontActive >= 0 ? fontShown[fontActive] : null);
}
function pickFont(f) {
  fontTry = null;
  fontPicking = true; fontIn.value = f; fontIn.dispatchEvent(new Event("input", { bubbles: true })); fontPicking = false;
  closeFontMenu();
}
$("fontOpen").addEventListener("click", () => { if (fontMenu.hidden) { openFontMenu(false); fontIn.focus(); } else closeFontMenu(); });
fontIn.addEventListener("click", () => { if (fontMenu.hidden) openFontMenu(false); });
fontIn.addEventListener("input", () => { if (!fontPicking) openFontMenu(true); });
fontIn.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== fontIn) closeFontMenu(); }, 0));
fontIn.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (fontMenu.hidden) return openFontMenu(false);
    if (!fontShown.length) return;
    fontActive = e.key === "ArrowDown" ? Math.min(fontShown.length - 1, fontActive + 1) : Math.max(0, fontActive - 1);
    markFont();
  } else if (e.key === "Enter" && !fontMenu.hidden) {
    e.preventDefault();
    if (fontActive >= 0) pickFont(fontShown[fontActive]); else closeFontMenu();
  } else if (e.key === "Escape" && !fontMenu.hidden) { e.preventDefault(); closeFontMenu(); }
});
fontMenu.addEventListener("mousedown", (e) => e.preventDefault()); // keep the field's focus
fontMenu.addEventListener("mouseover", (e) => { const d = e.target.closest("[data-f]"); if (d) tryFont(d.dataset.f); });
fontMenu.addEventListener("mouseleave", () => tryFont(fontActive >= 0 ? fontShown[fontActive] : null));
fontMenu.addEventListener("click", (e) => { const d = e.target.closest("[data-f]"); if (d) pickFont(d.dataset.f); });
function fillFonts() {
  if (!fontMenu.hidden) openFontMenu(false);
  showFontNote();
}
// Dimit Sans's face (weight, Narrow, Italic) is part of its font name: "Dimit Sans Bold Italic".
function showSansRow() {
  const f = sansFace(form.elements.font.value);
  $("sansRow").hidden = !f;
  if (!f) return;
  if (f.filled) ensureFilled();
  $("sansFilled").checked = f.filled; $("sansWeight").value = f.weight; $("sansNarrow").checked = f.narrow; $("sansItalic").checked = f.italic;
}
for (const id of ["sansFilled", "sansWeight", "sansNarrow", "sansItalic"]) $(id).addEventListener("change", () => {
  closeFontMenu(); // (a font tried from the list would show instead)
  fontIn.value = sansName({ filled: $("sansFilled").checked, weight: $("sansWeight").value, narrow: $("sansNarrow").checked, italic: $("sansItalic").checked });
  fontPicking = true;
  for (const t of ["input", "change"]) fontIn.dispatchEvent(new Event(t, { bubbles: true }));
  fontPicking = false;
});
function showFontNote() {
  showSansRow();
  const f = form.elements.font.value.trim(), note = $("fontNote");
  const lower = (l) => (l ?? []).some((x) => x.toLowerCase() === f.toLowerCase());
  let text = "";
  if (f.includes(",")) text = "A font name can't contain a comma.";
  else if (sansFace(f)?.filled) text = "Dimit Sans Filled: the letters are closed outlines. Put the text on a Fill layer (Text, under the dimensions' layer in the style) to engrave them filled; on a tool layer they only show.";
  else if (isSans(f)) text = "Dimit's own single-line font: the text is written as paths, so it looks the same in LightBurn, MillMage and the PDF with no font to install. LightBurn can't edit it as text: edit it here.";
  else if (isShx(f) && shxDrawable(f)) text = `An SHX (single-line) font, drawn here as LightBurn draws it from the SHX Font Path in its settings.`;
  else if (isShx(f) && shxRecommended(f) && lower(myShx)) text = `An SHX (single-line) font: LightBurn draws it from the SHX Font Path in its settings. This version of the file isn't one Dimit can draw exactly, so it's shown in Arial here.`;
  else if (isShx(f)) text = lower(myShx)
    ? `An SHX (single-line) font: LightBurn draws it from the SHX Font Path in its settings. This one isn't among the fonts Dimit can draw exactly, so it's shown in Arial here; LightBurn's letters are the same height, but may be wider.`
    : `An SHX font: LightBurn needs ${f} in the SHX Font Path in its settings, or it uses its default font. It's shown in Arial here.`;
  else if (f && myFonts?.length && !lower(myFonts)) text = `${f} isn't one of this computer's fonts: LightBurn will use its default font.`;
  else if (f && !lower(COMMON_FONTS)) text = `Not every computer has ${f}: where it's missing, LightBurn uses its default font.`;
  // other SHX fonts lose °, ± or Ø in LightBurn: say so, but leave the choice
  if (isShx(f) && !f.includes(",") && !shxRecommended(f)) text += ` LightBurn draws °, ± and Ø wrongly or not at all in most SHX fonts (Ø8 can come out as 8): txt.shx and monotxt.shx are recommended.`;
  note.textContent = text; note.hidden = !text;
}
$("fontLoad").addEventListener("click", async () => {
  if (typeof window.queryLocalFonts !== "function") return setStatus("This browser can't list its fonts (Edge, Chrome and LightBurn can). Type a font name instead.", true);
  // Once turned down (No, or the question closed), it isn't asked again: LightBurn 2.2 until it
  // restarts; 2.3 keeps the answer in the tool's browser folder (permissions.json); Edge and Chrome
  // until it's allowed in the site's settings.
  const refused = inLightBurn && lb23
    ? `Font access was turned down (No, or the question was closed), and ${appName()} keeps that answer. To be asked again: close ${appName()}, open the folder %APPDATA%\\LightBurn\\QtWebEngine\\, then the folder named after this web tool (Beta_, RC_ or Release_ and its name), and in permissions.json change "LocalFontsAccess": … false to true. Or type a font name.`
    : inLightBurn
    ? `Font access was turned down (No, or the question was closed), and ${appName()} won't ask again until it restarts. Close ${appName()}, open it again, press List my fonts… and answer Yes. Or type a font name.`
    : "Font access is blocked for this site. Allow Fonts in the site's settings (the icon left of the address), then press List my fonts… again. Or type a font name.";
  let state = "prompt";
  try { state = (await navigator.permissions.query({ name: "local-fonts" })).state; } catch { /* not known: just ask */ }
  if (state === "denied") return setStatus(refused, true);
  setStatus(inLightBurn ? `Asking for this computer's fonts: answer Yes in ${appName()}'s Permission Request.` : "Asking for this computer's fonts…");
  let fonts = [];
  try { fonts = await window.queryLocalFonts(); } catch (err) { return setStatus(`The fonts couldn't be listed (${err.message}). Type a font name instead.`, true); }
  const families = [...new Set(fonts.map((x) => x.family))].filter((f) => f && !f.includes(",")).sort((a, b) => a.localeCompare(b));
  if (!families.length) return setStatus(refused, true);
  myFonts = families;
  try { localStorage.setItem(FONTS_KEY, JSON.stringify(families)); } catch { /* not kept */ }
  fillFonts();
  setStatus(`${families.length} fonts listed: pick one from the Font list (or type to find it). They're kept for next time.`);
  openFontMenu(false); fontIn.focus();
});
$("shxLoad").addEventListener("click", () => $("shxFiles").click());
// The files of the picked SHX fonts that can be drawn here (shx.js: checked against LightBurn) are
// kept (base64, a few kB each) so the drawing shows them after a reload too.
const SHX_DATA_KEY = "dimit-shx-data";
const toB64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
const redrawText = () => { for (const f of [renderDims, renderOverlay, renderSheet]) { try { f(); } catch { /* not shown yet */ } } };
(async () => {
  let kept = {};
  try { kept = JSON.parse(localStorage.getItem(SHX_DATA_KEY) ?? "{}") ?? {}; } catch { /* none */ }
  for (const [name, b64] of Object.entries(kept)) { try { await addShx(name, fromB64(b64)); } catch { /* damaged: skip */ } }
  if (Object.keys(kept).length) { redrawText(); fillFonts(); }
})();
$("shxFiles").addEventListener("change", async (e) => {
  const files = [...e.target.files].filter((x) => isShx(x.name) && !x.name.includes(","));
  e.target.value = "";
  if (!files.length) return setStatus("No .shx files were picked. Pick the font files in the folder set as SHX Font Path in LightBurn's settings (txt.shx and monotxt.shx are recommended).", true);
  const name = (x) => x.name.replace(/\.shx$/i, "") + ".shx", data = {};
  let drawn = 0;
  for (const x of files) {
    try {
      const bytes = new Uint8Array(await x.arrayBuffer());
      if (await addShx(name(x), bytes)) { data[name(x)] = toB64(bytes); drawn++; }
    } catch { /* not a font this page reads: listed, shown in Arial */ }
  }
  myShx = [...new Set(files.map(name))].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  try { localStorage.setItem(SHX_KEY, JSON.stringify(myShx)); localStorage.setItem(SHX_DATA_KEY, JSON.stringify(data)); } catch { /* not kept */ }
  fillFonts(); redrawText();
  const n = myShx.length;
  setStatus(`${n} SHX font${n > 1 ? "s" : ""} added to the Font list, kept for next time${drawn ? `; ${drawn === n ? "all" : drawn} drawn here as LightBurn draws ${drawn === 1 ? "it" : "them"}${drawn < n ? ", the others in Arial" : ""}` : ", shown here in Arial"}. LightBurn draws them only if they're in the SHX Font Path in its settings.${myShx.some(shxRecommended) ? "" : " txt.shx and monotxt.shx are recommended: in most other SHX fonts LightBurn draws °, ± and Ø wrongly or not at all."}`);
  openFontMenu(false); fontIn.focus();
});
form.elements.font.addEventListener("input", showFontNote);
fillFonts();

// Baseline (a tap of Alt while picking points in line): every dimension from the first point picked,
// the nearest on the line clicked and each further one a row further out, away from the part.
let baseline = false;
function baselineDims(at) {
  const u = chainDir(), n = [-u[1], u[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  const base = picks[0], along = (q) => dot([q[0] - base[0], q[1] - base[1]], u);
  const others = picks.slice(1).sort((a, b) => Math.abs(along(a)) - Math.abs(along(b)));
  const f = form.elements, U = UNITS[units], h = (Number(f.textSize.value) || 0) * U, arrow = (Number(f.arrow.value) || 0) * U;
  // rows just clear of each other's text: above the line, its gap + height + half a height to spare
  // (ASME Y14.5 asks 6 mm at least, about this for 3 mm text; AutoCAD's default is 1.5 heights);
  // the same for text in the line (1.5 heights alone would be under ASME's minimum)
  const gapIn = f.textGap.value.trim(), gap = gapIn === "" ? autoLength("textGap", { textSize: h }) : (Number(gapIn) || 0) * U;
  const step = 1.5 * h + gap, off0 = dot([at[0] - base[0], at[1] - base[1]], n);
  const mid = picks.reduce((s, q) => s + dot(q, n), 0) / picks.length; // the part is this side
  const s = dot(at, n) >= mid ? 1 : -1;
  return others.map((q, k) => {
    const off = off0 + s * k * step, m = [(base[0] + q[0]) / 2, (base[1] + q[1]) / 2];
    const line = [m[0] + n[0] * (off - dot([m[0] - base[0], m[1] - base[1]], n)), m[1] + n[1] * (off - dot([m[0] - base[0], m[1] - base[1]], n))];
    const d = { type: mode, p1: base, p2: q, at: mode === "h" ? [m[0], line[1]] : mode === "v" ? [line[0], m[1]] : line };
    // Text too wide for its row goes past the base, where no further row's extension line crosses
    // it (they all stand on the other side), unless points lie on both sides of the base and one is in
    // the way: then past the far end if that's clear, else the automatic side.
    const span = Math.abs(along(q)), sg = Math.sign(along(q)) || 1;
    const w = 0.6 * h * Math.max(...label(d, { decimals: Number(f.decimals.value) || 0, units, scale: Number(f.scale.value) || 1, numbers: f.numbers.value, frac: Number(f.frac.value), mark: f.mark.value }).split("\n").map((l) => l.length));
    if (f.fit.value === "auto" && w + 1 > span) {
      const reach = 2 * arrow + 1 + w, later = others.slice(k + 1).map(along);
      const clear = (from, dir) => !later.some((a) => (a - from) * dir > 0 && (a - from) * dir < reach);
      if (clear(0, -sg)) d.out = 1; else if (clear(along(q), sg)) d.out = 2;
    }
    return d; // each row has its line to itself: a short one's arrows go outside, as on any dimension
  });
}
// Horizontal and Vertical: the level (or upright) line through the first point is tracked, so
// whatever crosses it snaps as Cross; dragging an end of one tracks the line through its other end.
function levelTrack() {
  const dir = (t) => (t === "h" ? [1, 0] : [0, 1]);
  if (mode === "a" && picks.length >= 2 && !drag) return [{ p: picks[0], d: chainDir() }]; // the line through both
  if ("hv".includes(mode) && picks.length && !drag) { // one line through each picked point (not repeated)
    const i = mode === "h" ? 1 : 0, out = [];
    for (const q of picks) if (!out.some((t) => Math.abs(t.p[i] - q[i]) < 1e-6)) out.push({ p: q, d: dir(mode) });
    return out;
  }
  const d = drag && dims[drag.i];
  if (d && "hv".includes(d.type) && drag.keys?.length === 1 && ["p1", "p2"].includes(drag.keys[0])) return [{ p: d[drag.keys[0] === "p1" ? "p2" : "p1"], d: dir(d.type) }];
  return [];
}
// Horizontal, Vertical, Aligned: the straight side a first click would take, or null. A snap that
// is a point of its own (an end, a midpoint, a crossing, a centre...) wins over the side under it;
// a side too short to tell from its snaps, or with no length this way (an upright side for
// Horizontal), isn't offered.
const ON_LINE = ["near", "perp", "tan"];
function sideUnder(p, on) {
  if (ctrlHeld) return null; // a point on the side instead (Near, Perpendicular, Tangent)
  const kinds = on.filter((k) => !ON_LINE.includes(k));
  if (kinds.length && findSnap(drawing, p, tol(), { on: kinds, tracks: trackList().flatMap((t) => t.lines) })) return null;
  const s = sideAt(drawing, p, tol());
  if (!s || Math.hypot(s.line[1][0] - s.line[0][0], s.line[1][1] - s.line[0][1]) < 3 * tol()) return null;
  return sideSpan(s, false) ? s : null;
}
// A side's two points (to its corners, or flat: tangent point to tangent point), or null if they
// have no length in this tool's direction.
function sideSpan(s, flat) {
  const [a, b] = flat ? s.line : s.ends;
  const along = mode === "h" ? Math.abs(b[0] - a[0]) : mode === "v" ? Math.abs(b[1] - a[1]) : Math.hypot(b[0] - a[0], b[1] - a[1]);
  return along > 1e-6 ? [[...a], [...b]] : null;
}
const rounded = (s) => s.kinds.some((k) => k !== "end");
// The side the picked points came from, while they still are its two points.
const pickedSide = () => (sidePick && picks.length >= 2 && picks[0] === sidePick.a && picks[1] === sidePick.b ? sidePick : null);
function toggleSideFlat() {
  const sp = pickedSide();
  if (!sp || picks.length !== 2 || !rounded(sp.side)) return false;
  const pts = sideSpan(sp.side, !sp.flat);
  if (!pts) { setStatus("Flat only, that side has no length this way.", true); return true; }
  picks = pts; sidePick = { ...sp, flat: !sp.flat, a: pts[0], b: pts[1] };
  prompt(); refreshSnap();
  return true;
}

function updateSnap(p) {
  const on = activeKinds();
  const first = mode === "g" && p && drawing && !picks.length && !drag;
  const corner = first && on.some((k) => CORNER.includes(k)) && findSnap(drawing, p, tol(), { on: on.filter((k) => CORNER.includes(k)) });
  hoverLine = mode === "g" && p && drawing && !corner && !drag && (first || (picks.length === 1 && picks[0].line)) ? nearestLine(drawing, p, tol()) : null;
  hoverArc = first && !corner && !hoverLine ? nearestArc(drawing, p, tol()) : null;
  hoverSide = "hva".includes(mode) && p && drawing && !picks.length && !drag ? sideUnder(p, on) : null;
  const from = drag ? null : ("hva".includes(mode) && picks.length === 1) || (angleByPoints() && picks.length < 3) ? picks.at(-1) : null;
  // Horizontal and Vertical (placing, or dragging an end of one): a curve's leftmost and rightmost
  // (lowest and highest) points snap too
  const dd = drag && dims[drag.i], kind = dd ? (drag.keys?.length === 1 && ["p1", "p2"].includes(drag.keys[0]) ? dd.type : null) : mode;
  const extreme = kind === "h" ? 0 : kind === "v" ? 1 : null;
  // a chain (two points picked): where its dashed line crosses the drawing is always offered, Cross
  // switched on or not, as that's how Aligned finds its next point (Alt held still turns snaps off)
  const trackCross = "hva".includes(mode) && picks.length >= 2 && !drag && snapsActive();
  snap = drawing && p && picksPoint() && (on.length || trackCross) ? findSnap(drawing, p, tol(), { on, from, extreme, trackCross, tracks: [...trackList().flatMap((t) => t.lines), ...levelTrack()] }) : null;
  // Angle's vertex: on an arc, its centre (not its midpoint or a point on it), unless at a corner
  if (angleByPoints() && picks.length === 1 && !drag && on.includes("cen") && !CORNER.includes(snap?.kind)) {
    const arc = nearestArc(drawing, p, tol());
    if (arc) snap = { p: arc.c, kind: "cen" };
  }
  // resting on an end for a moment starts tracking from it
  const at = snap?.kind === "end" ? snap.p : null;
  if (at !== dwellAt) {
    clearTimeout(dwell); dwellAt = at;
    dwell = at && setTimeout(() => { if (dwellAt === at) addTrack(at); }, DWELL_MS);
  }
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

// pointer: a click picks (or selects), the wheel zooms. A left-drag moves a handle or the selected
// dimensions, or draws a selection window (Select, Overall size); a right-drag or Space+left-drag
// pans.
svg.addEventListener("pointerdown", (e) => {
  if (editing) return;
  const pan = e.button === 0 && spaceHeld;
  down = { x: e.clientX, y: e.clientY, view: { ...view }, panning: pan, button: e.button }; // right: a pan once it moves
  svg.setPointerCapture(e.pointerId);
  if (pan) { e.preventDefault(); if (spaceHeld) svg.style.cursor = "grabbing"; return; }
  if (e.button === 0 && mode === "s") {
    const g = gripAt(toWorld(e));
    if (g) { drag = { i: sel, keys: g.keys, snap: g.snap, moved: false, before: JSON.stringify(dims), one: dims[sel].one === true }; down = null; resetAcross(dims[sel].type === "d" ? dims[sel] : null); return; }
    // pressed on a selected dimension: a drag moves all the selected ones
    const i = dimAt(e);
    if (i >= 0 && chosen().includes(i) && !e.shiftKey && !e.ctrlKey && !e.metaKey) down.move = { at: toWorld(e), before: JSON.stringify(dims) };
  }
});
// The selected dimensions moved by the pointer's travel: each one's place (its line, arc, label or
// note text), not what it measures.
function moveChosen(e) {
  const m = down.move, p = toWorld(e), dx = p[0] - m.at[0], dy = p[1] - m.at[1], c = chosen();
  const next = JSON.parse(m.before).map((d, j) => {
    if (!c.includes(j) || !d.at) return d;
    const e2 = { ...d, at: [d.at[0] + dx, d.at[1] + dy] };
    delete e2.edge; // placed by hand now: no longer follows the offset
    return e2;
  });
  if (valid(next)) { dims = next; syncDims(); }
  renderDims(); renderOverlay();
}
// What a window takes: fully inside it, or (dragged right to left) anything it touches too.
function segCrossesRect(a, b, r) { // Liang-Barsky: does segment a-b meet rectangle r = [x0, y0, x1, y1]?
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - r[0]], [dx, r[2] - a[0]], [-dy, a[1] - r[1]], [dy, r[3] - a[1]]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}
const boxInside = (b, r) => b[0] >= r[0] && b[2] <= r[2] && b[1] >= r[1] && b[3] <= r[3];
const boxMeets = (b, r) => b[0] <= r[2] && b[2] >= r[0] && b[1] <= r[3] && b[3] >= r[1];
function windowRect(e) { // in mm: [x0, y0, x1, y1]
  const a = toWorld({ clientX: down.x, clientY: down.y }), b = toWorld(e);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}
function outlinesInWindow(r, cross) {
  if (!drawing) return [];
  const all = sizeWhole ? drawing.items : drawing.items.flatMap((it) => outlines(it));
  return all.filter((o) => boxInside(o.box, r) || (cross && boxMeets(o.box, r) && [...o.segs, ...(o.texts ?? [])].some((s) => {
    const pts = flatten(s, 12);
    return pts.some((p, i) => i > 0 && segCrossesRect(pts[i - 1], p, r));
  })));
}
// Dimensions, by what's drawn on screen: inside = the whole group in the window; touching = a text's
// box or a point along a line in it.
function dimsInWindow(e, cross) {
  const R = [Math.min(down.x, e.clientX), Math.min(down.y, e.clientY), Math.max(down.x, e.clientX), Math.max(down.y, e.clientY)], out = [];
  for (const g of gDims.querySelectorAll(":scope > [data-i]")) {
    const q = g.getBoundingClientRect();
    if (!q.width && !q.height) continue;
    const box = [q.left, q.top, q.right, q.bottom];
    let hit = boxInside(box, R);
    if (!hit && cross && boxMeets(box, R)) hit = [...g.querySelectorAll("*")].some((n) => {
      if (n.tagName === "text" || n.tagName === "tspan") { const t = n.getBoundingClientRect(); return boxMeets([t.left, t.top, t.right, t.bottom], R); }
      if (typeof n.getTotalLength !== "function") return false;
      let len; try { len = n.getTotalLength(); } catch { return false; }
      const m = n.getScreenCTM(); if (!m) return false;
      const steps = Math.max(2, Math.min(400, Math.ceil(len / (2 * pxToMm())))), pts = [];
      for (let s = 0; s <= steps; s++) { const p = n.getPointAtLength((len * s) / steps), sp = new DOMPoint(p.x, p.y).matrixTransform(m); pts.push([sp.x, sp.y]); }
      return pts.some((p, i) => i > 0 && segCrossesRect(pts[i - 1], p, R));
    });
    if (hit) out.push(Number(g.dataset.i));
  }
  return out;
}
function finishWindow(e) {
  const cross = e.clientX < down.x, add = e.shiftKey || e.ctrlKey || e.metaKey;
  if (mode === "s") {
    const hits = dimsInWindow(e, cross);
    selectMany(add ? [...chosen(), ...hits] : hits);
    if (!hits.length && !add) setStatus(`No dimensions in the window${cross ? "" : " (drag right to left to take what it touches too)"}. ${backHint()}`);
  } else {
    const hits = outlinesInWindow(windowRect(e), cross);
    sizeSet = add ? [...new Set([...sizeSet, ...hits])] : hits;
    prompt(); refreshSnap();
    if (!sizeSet.length) setStatus(`Nothing in the window${cross ? "" : " (drag right to left to take what it touches too)"}. ${backHint()}`);
  }
}
svg.addEventListener("pointermove", (e) => {
  altHeld = e.altKey; shiftHeld = e.shiftKey; ctrlHeld = e.ctrlKey || e.metaKey;
  if (drag) {
    hover = toWorld(e);
    updateSnap(hover);
    const was = dims[drag.i];
    // Shift: a diameter or radius turns about its centre, a note's leader about its other end
    const to = drag.snap ? aim() : hover, one = drag.keys.length === 1 ? drag.keys[0] : null;
    if (was.type === "d" && drag.keys.includes("at")) trackCentre(was.c, was.r, hover);
    const p = "dr".includes(was.type) && drag.keys.includes("at") ? labelAt(was.type, was.c, to)
      : was.type === "l" && was.p && one === "at" ? step45(was.p, to)
      : was.type === "l" && one === "p" ? step45(was.at, to) : to;
    try {
      const d = moveGrip(read(), drag.i, drag.keys, p);
      // a diameter or radius keeps its arrows (a tap of Alt while dragging swaps them)
      if ("dr".includes(d.type)) { if (drag.one) d.one = true; else delete d.one; }
      if (d.type === "d" && drag.keys.includes("at")) { if (lockAcross !== null) d.across = lockAcross; else delete d.across; }
      const next = dims.map((x, j) => (j === drag.i ? d : x));
      if (valid(next)) { dims = next; drag.moved = true; syncDims(); }
    } catch { /* keep the last good position */ }
    renderDims(); renderOverlay();
    return;
  }
  if (down) {
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (!down.panning && !down.moving && !down.window && !down.dragged && Math.hypot(dx, dy) > 4) {
      if (down.button === 2) down.panning = true;
      else if (down.button === 0 && down.move) down.moving = true;
      else if (down.button === 0 && "so".includes(mode)) down.window = true;
      else down.dragged = true; // a left-drag in the other tools: nothing (and no click)
    }
    if (down.panning) { const k = pxToMm(); setView({ ...down.view, x: down.view.x - dx * k, y: down.view.y - dy * k }); return; }
    if (down.moving) { moveChosen(e); return; }
    if (down.window) { winBox = { a: toWorld({ clientX: down.x, clientY: down.y }), b: toWorld(e), cross: e.clientX < down.x }; renderOverlay(); return; }
  }
  hover = toWorld(e);
  if (spaceHeld) svg.style.cursor = "grab";
  if (mode === "s" && !editing) {
    const g = gripAt(hover), h = g ? sel : dimAt(e);
    if (!spaceHeld) svg.style.cursor = g || (h >= 0 && chosen().includes(h)) ? "move" : h >= 0 ? "pointer" : "default";
    if (h !== hot) { hot = h; renderDims(); }
    renderOverlay();
    return;
  }
  updateSnap(hover);
  if (mode === "d" && picks.length === 1) trackCentre(picks[0].c, picks[0].r, hover);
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
// One step back, as Esc (or a right-click) does: tracked points, then the picks, then the tool
// (back to Select), then the selection. A right-click past that, in Select with nothing
// selected, takes up the last tool again (as Rhino repeats the last command).
// What Esc and a right-click would do now, for the end of the hint.
function backHint() {
  if (trackList().length) return "Esc or right-click: forget the tracked points.";
  if (mode === "o" && sizeSet.length) return "Esc or right-click: let go of the picked outlines.";
  if ("hva".includes(mode) && picks.length > 2) return "Esc or right-click: take back the last point of the chain.";
  if (picks.length) return "Esc or right-click: start this one again.";
  if (mode !== "s") return "Esc or right-click: back to Select.";
  if (sel >= 0 || group.length) return "Esc or right-click: deselect.";
  return lastTool ? `Right-click: ${NAMES[lastTool]} again.` : "";
}
function escapeStep(right = false) {
  if (trackList().length) { forgetTracks(); refreshSnap(); }
  else if (mode === "o" && sizeSet.length) { sizeSet = []; prompt(); refreshSnap(); }
  else if ("hva".includes(mode) && picks.length > 2) { picks.pop(); prompt(); refreshSnap(); }
  else if (picks.length) { picks = []; swapNext = false; resetAcross(); prompt(); refreshSnap(); }
  else if (mode !== "s") setMode("s");
  else if (sel >= 0 || group.length || !right || !lastTool) select(-1);
  else setMode(lastTool);
}
svg.addEventListener("pointerup", (e) => {
  if (drag) {
    const d = drag; drag = null; snap = null; resetAcross();
    if (d.moved) { history.push(d.before); future = []; lastTap = null; changed(); }
    else tap(e, d.i); // pressed a handle without moving: a click on the dimension
    return;
  }
  if (down?.moving) {
    const before = down.move.before; down = null;
    if (JSON.stringify(dims) !== before) { history.push(before); future = []; lastTap = null; }
    changed();
    return;
  }
  if (down?.window) { finishWindow(e); down = null; winBox = null; renderOverlay(); return; }
  if (down?.panning && spaceHeld) svg.style.cursor = "grab";
  if (down && !down.panning && !down.dragged && down.button === 0) {
    if (mode === "s") {
      const i = dimAt(e), c = chosen();
      // Shift+click adds a dimension to the selection, Ctrl+click adds it or takes it away
      if (i >= 0 && (e.ctrlKey || e.metaKey)) selectMany(c.includes(i) ? c.filter((j) => j !== i) : [...c, i]);
      else if (i >= 0 && e.shiftKey) selectMany([...c, i]);
      else tap(e, i);
    } else click(toWorld(e));
  }
  // a right-click without dragging: one step back, as Esc (a right-drag pans)
  if (down && !down.panning && down.button === 2 && !editing) escapeStep(true);
  down = null;
});
svg.addEventListener("pointerleave", () => { if (drag) return; hover = null; snap = null; hoverLine = null; hoverArc = null; hoverSide = null; if (hot >= 0) hot = -1; renderDims(); renderOverlay(); });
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
  // Space held with the pointer over the drawing: a left-drag pans (as in LightBurn and most editors)
  if (e.key === " " && !e.target.closest?.("input, select, textarea") && (hover || spaceHeld)) {
    e.preventDefault();
    const on = type === "keydown";
    if (spaceHeld !== on) { spaceHeld = on; svg.style.cursor = on ? "grab" : mode === "s" ? "default" : "crosshair"; }
    return;
  }
  if (e.key === "Shift" && shiftHeld !== (type === "keydown")) {
    shiftHeld = type === "keydown";
    if (mode === "o") refreshSnap();
    else if (mode === "g" && picks.length) { angleHeld = null; renderDims(); renderOverlay(); } // held from now, or let go
    else if ("drl".includes(mode) && picks.length === 1) { // the 45° steps (and the centre ring) show at once
      if (mode === "d") trackCentre(picks[0].c, picks[0].r, hover);
      renderDims(); renderOverlay();
    }
  }
  if ((e.key === "Control" || e.key === "Meta") && ctrlHeld !== (type === "keydown")) {
    ctrlHeld = type === "keydown";
    if ("hva".includes(mode) && !picks.length) refreshSnap(); // the side's highlight goes, or comes back, at once
  }
  // Alt pressed and let go with nothing in between, within half a second: a tap (held, it suspends the snaps)
  if (e.key !== "Alt") altTap = null;
  else if (type === "keydown" && !e.repeat) altTap = performance.now();
  else if (type === "keyup") {
    const tapped = altTap !== null && performance.now() - altTap < 500 && !e.target.closest?.("input, select, textarea");
    altTap = null;
    if (tapped) altTapped();
  }
  if (e.key !== "Alt" || altHeld === (type === "keydown")) return;
  e.preventDefault(); // keep the browser's menu bar from taking focus
  altHeld = type === "keydown"; refreshSnap();
});
document.addEventListener("pointerdown", () => { altTap = null; }, true);
document.addEventListener("wheel", () => { altTap = null; }, true);
window.addEventListener("blur", () => { altTap = null; shiftHeld = false; ctrlHeld = false; if (spaceHeld) { spaceHeld = false; svg.style.cursor = mode === "s" ? "default" : "crosshair"; } if (altHeld) { altHeld = false; refreshSnap(); } });
document.addEventListener("keydown", (e) => {
  if (e.target.closest?.("input, select, textarea") || $("help").open || $("keepDlg").open || $("addStyleDlg").open) return;
  const key = e.key.toLowerCase();
  if (e.key === "Escape") escapeStep();
  else if ((e.ctrlKey || e.metaKey) && key === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if ((e.ctrlKey || e.metaKey) && key === "y") { e.preventDefault(); redo(); }
  else if ((e.key === "Delete" || e.key === "Backspace") && mode === "s" && chosen().length) { e.preventDefault(); removeSelected(); }
  else if ((e.ctrlKey || e.metaKey) && key === "a" && mode === "s") { e.preventDefault(); selectMany(dims.map((_, i) => i)); }
  else if (e.key === "Enter" && mode === "o" && sizeSet.length) { e.preventDefault(); addSize(sizeGroup(), null); }
  else if (e.key === "Enter" && mode === "s" && sel >= 0) { e.preventDefault(); openEditor(sel); }
  else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    if (NAMES[key]) setMode(key); else if (key === "f") fit();
  }
});

// ---------- loading a project ----------

let loaded = null; // { text, name } of the open project, to read another of its pages
let pageDims = new Map(); // page index -> { dims, history, future, fileDims } of the pages not showing
// The dimensions read back from the file (this tool's, sent earlier) are already in LightBurn:
// Send leaves them out unless they've changed. keys: each one as JSON; style: the style then.
let fileDims = { keys: new Set(), style: "" };
const dimKey = ({ pWas: _w, ...d }) => JSON.stringify(d);
const styleKey = () => { const { dims: _d, tb: _t, mirror: _m, ...st } = read(); return JSON.stringify(st); };

// Take on the style of the dimensions read from a file (lengths in mm, as recognise() gives them).
// Returns true if the style changed.
function adoptStyle(st) {
  const before = styleKey(), f = form.elements;
  if (UNITS[st.units] && st.units !== units) { f.units.value = st.units; changeUnits(st.units); showUnits(); }
  const U = UNITS[units];
  const length = (name, mm) => {
    if (!Number.isFinite(mm)) return;
    f[name].value = String(+(mm / U).toFixed(4));
    exact[name] = { shown: f[name].value, mm };
  };
  for (const k of LENGTHS) length(k, st[k]);
  for (const k of AUTO_LENGTHS) if (st[k] === "") { f[k].value = ""; delete exact[k]; } else length(k, st[k]);
  if (st.noteArrow === "" || ARROW_STYLES[st.noteArrow]) f.noteArrow.value = st.noteArrow;
  if (st.roundArrow === "" || ARROW_STYLES[st.roundArrow]) f.roundArrow.value = st.roundArrow;
  for (const k of ["arrowLayer", "textLayer"]) if (Number.isInteger(st[k])) f[k].value = st[k];
  if (st.font) { f.font.value = st.font; showFontNote(); }
  if (Number.isInteger(st.layer)) f.layer.value = st.layer;
  if (ARROW_STYLES[st.arrowStyle]) f.arrowStyle.value = st.arrowStyle;
  if (st.textTurn) f.textTurn.value = st.textTurn;
  if (st.textPos) f.textPos.value = st.textPos;
  if (Number.isInteger(st.decimals)) f.decimals.value = st.decimals;
  if (st.round !== undefined && [...f.round.options].some((o) => Number(o.value) === Number(st.round))) f.round.value = String(Number(st.round));
  if (Number.isFinite(st.scale) && st.scale > 0) { f.scale.value = String(st.scale); scaleTyping = false; }
  if (NUMBERS.includes(st.numbers)) f.numbers.value = st.numbers;
  if (FRACS.includes(Number(st.frac))) f.frac.value = String(st.frac);
  if (MARKS.includes(st.mark)) f.mark.value = st.mark;
  if (SEPS.includes(st.sep)) f.sep.value = st.sep;
  if (ZEROS.includes(st.zeros)) f.zeros.value = st.zeros;
  if (Number.isInteger(st.angleDecimals)) f.angleDecimals.value = st.angleDecimals;
  if (CENTRES.includes(st.centre)) f.centre.value = st.centre;
  if (FITS.includes(st.fit)) f.fit.value = st.fit;
  showNumberFields();
  showArrowPic();
  showAutoLengths();
  const { dims: _d, tb: _t, mirror: _m, ...style } = read();
  localStorage.setItem(STYLE_KEY, JSON.stringify(style));
  return styleKey() !== before;
}

// The page picker, shown only for a project with more than one page.
function showPages(d) {
  const sel = $("page");
  sel.replaceChildren(...d.pages.map((p) => Object.assign(document.createElement("option"), {
    value: p.index, textContent: `${p.name}${p.shapes ? "" : " (empty)"}`,
  })));
  sel.value = d.page;
  $("pageWrap").hidden = d.pages.length < 2;
}
const pageNote = (d) => d.pages.length < 2 ? "" :
  ` Page "${d.pages[d.page].name}": in ${appName()}, show this page before you send.`;

function load(text, name, page, svg = null) {
  // dimensions in Dimit Sans Filled are read with its outlines: load them first
  if (!sansFilledReady() && text.includes('PowerScale="99.')) { ensureFilled().then(() => load(text, name, page, svg)); return; }
  let d;
  try { d = readDrawing(text, page); } catch (err) { setStatus(`${name}: ${err.message}`, true); return; }
  const other = page === undefined && !d.items.length && d.pages.find((p) => p.shapes);
  if (other) d = readDrawing(text, other.index); // the saved page is empty: start on one that isn't
  if (!d.items.length && d.pages.length < 2) { setStatus(`${name}: no shapes found.`, true); return; }
  if (editing) closeEditor(false);
  const switching = page !== undefined;
  // this tool's dimensions in the file: out of the part's drawing, and editable again
  const fromTool = recognise(d, read());
  if (fromTool.items.size) {
    d.items = d.items.filter((it) => !fromTool.items.has(it.index));
    d.box = d.items.length ? [Math.min(...d.items.map((i) => i.box[0])), Math.min(...d.items.map((i) => i.box[1])), Math.max(...d.items.map((i) => i.box[2])), Math.max(...d.items.map((i) => i.box[3]))] : null;
  }
  // each page keeps its own dimensions and undo history
  if (switching && drawing) pageDims.set(drawing.page, { dims, history, future, fileDims });
  else pageDims = new Map();
  const kept = pageDims.get(d.page);
  let restyled = false;
  if (kept) ({ dims, history, future, fileDims } = kept);
  else {
    dims = fromTool.dims; history = []; future = [];
    if (dims.length) { restyled = adoptStyle(fromTool.style); customLabel = "From this project"; showStyle(); }
    fileDims = { keys: new Set(shareJoints(dims).map(dimKey)), style: styleKey() };
  }
  loaded = { text, name, svg }; trial = false; showTrial();
  drawing = d; picks = []; sel = -1; hot = -1; drag = null;
  form.elements.mirror.value = d.mirror; // sent mirrored back, if the project is
  document.title = `${name}: Dimit`;
  $("empty").hidden = true;
  showPages(d);
  showAppName();
  if (!switching) tbFromProject(d, name);
  renderDrawing(); syncDims(); fit(); renderDims();
  if (!d.items.length && !dims.length) { setStatus(`${name}: page "${d.pages[d.page].name}" has no shapes.`, true); return; }
  const notes = [];
  const n = (k, one, many = one + "s") => `${k} ${k === 1 ? one : many}`;
  const back = !kept && dims.length ? ` Found ${n(dims.length, "dimension")} sent from this tool earlier: select them to change them${restyled ? "; the style is set from them" : ""}. Send only adds to ${appName()}: a changed dimension arrives as a new copy, so delete the old one there.` : "";
  if (fromTool.failed) notes.push(`${n(fromTool.failed, "dimension")} from this tool changed in ${appName()} since, shown as drawing`);
  const sk = Object.entries(d.skipped).map(([t, n]) => `${n} × ${t}`);
  if (sk.length) notes.push(`not shown: ${sk.join(", ")}`);
  const found = [d.info.notes && "notes", defaultMaterialLayer(d.info) && "material"].filter(Boolean);
  const tbNote = found.length && tb.on ? ` Title block: ${found.join(" and ")} taken from the project.` : "";
  // A project saved for a device with its origin on the right or at the back, opened in LightBurn
  // with a device that has another origin, is turned round there to look the same: this file's
  // coordinates no longer match, and dimensions would land mirrored. The page can't see the device.
  const corner = !svg && { x: "front right", y: "back left", xy: "back right" }[d.mirror]; // an SVG is as LightBurn shows it now
  const mirrorNote = corner ? ` This project was saved for ${d.device || "a device"} with its origin at the ${corner}. If ${appName()} has a device with another origin selected now, it turned the drawing round when it opened it: save it in ${appName()} first, then open it here again.` : "";
  // From Send Design to Web Tool: the shapes only, as SVG. Earlier dimensions, groups and the project's notes aren't in it.
  const lay = Number(form.elements.layer.value);
  const svgNote = svg ? ` From ${appName()}'s Send Design (SVG): shapes only.${svg.skippedOnLayer ? ` Left out ${n(svg.skippedOnLayer, "shape")} on ${lay === 30 ? "T1" : "T2"}, the dimension layer (earlier dimensions can't be edited from an SVG).` : ""}${svg.unknownColour ? ` ${n(svg.unknownColour, "shape")} in a colour that isn't a layer's put on C00.` : ""}${svg.notRead ? ` ${n(svg.notRead, "shape")} not read.` : ""} To change dimensions sent earlier, open the saved project here instead.` : "";
  setStatus(`Loaded ${name}: ${d.items.length} shapes${notes.length ? "; " + notes.join("; ") : ""}.${svgNote || back || " Choose a dimension type above."}${pageNote(d)}${tbNote}${mirrorNote}`, notes.length > 0 || !!corner);
}
$("page").addEventListener("change", (e) => { if (loaded) load(loaded.text, loaded.name, Number(e.target.value), loaded.svg); e.target.blur(); });
async function loadFile(f) {
  if (!f) return;
  if (/\.svg$/i.test(f.name) || f.type === "image/svg+xml") return loadSvg(await f.text(), f.name);
  if (!/\.(lbrn2|mage)$/i.test(f.name)) return setStatus(`${f.name}: please use a LightBurn (.lbrn2) or MillMage (.mage) project. Save it there first.`, true);
  load(await f.text(), f.name);
}
// LightBurn 2.3's Send Design to Web Tool drops design.svg on the page.
function loadSvg(text, name) {
  if (!isLightBurnSvg(text)) return setStatus(`${name}: this SVG isn't from ${appName()}'s Send Design to Web Tool. Open the .lbrn2 or .mage project instead.`, true);
  // the dimensions' layers (arrowheads and text may have their own), tool layers only: never the part's
  const f = form.elements, lay = Number(f.layer.value), own = (v) => (Number(v) >= 0 ? Number(v) : lay);
  const svg = lightBurnSvgToProject(text, { skipLayer: [lay, own(f.arrowLayer.value), own(f.textLayer.value)].filter((l) => l >= 30) });
  load(svg.lbrn2, name, undefined, svg);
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
// Which program the user is in can't be told from the page (LightBurn's and MillMage's browsers
// report the same user agent), so the wording follows the project they opened: a .mage file means
// MillMage. Before one is opened (the example part), it says LightBurn.
const appName = () => (loaded && drawing?.app) || "LightBurn";
function showAppName() {
  const app = appName();
  for (const e of document.querySelectorAll(".appName")) e.textContent = app;
  if (inLightBurn) {
    $("sendLabel").textContent = `Send to ${app}`;
    $("sendHint").textContent = keepCoords ? "Click to send" : "Hold Shift ⇧ and click";
    $("send").title = keepCoords
      ? `Send the dimensions. ${app} keeps their position (Keep the file's coordinates is ticked for this tool). Shift+click works too.`
      : "Hold Shift while you click Send, and keep holding it for a moment: the dimensions then land exactly on your drawing instead of in the middle of the bed.";
  } else {
    $("sendLabel").textContent = "Download .lbrn2";
    $("sendHint").textContent = `Import it in ${app} with Shift ⇧`;
    $("send").title = `Import the file in ${app} with Shift held, so the dimensions keep their position.`;
  }
}
showAppName();
function setKeepCoords(on) {
  keepCoords = on;
  try { localStorage.setItem(KEEP_KEY, on ? "1" : "0"); } catch {}
  $("keepCoords").checked = on;
  showAppName();
}
if (lb23) {
  $("keepRow").hidden = false;
  $("keepCoords").checked = keepCoords;
  $("keepVersion").textContent = `LightBurn ${lbVersion.text}`;
  $("keepCoords").addEventListener("change", (e) => setKeepCoords(e.target.checked));
}
let keepFirstSend = false; // the first send after confirming says what to do if it landed centred
$("keepLater").addEventListener("click", () => {
  $("keepDlg").close();
  setStatus("Hold Shift while you click Send (and keep holding it for a moment), so the dimensions land on your drawing.");
});
$("keepDone").addEventListener("click", () => { $("keepDlg").close(); setKeepCoords(true); keepFirstSend = true; send(); });
$("send").addEventListener("click", (e) => {
  if (trial) return setStatus("This is the example part: nothing on it is sent. Open your own project to send dimensions.", true);
  // A real click without Shift would centre the dimensions on the bed: refuse it, unless the user
  // has said LightBurn 2.3 keeps this tool's coordinates. Clicks from a script (isTrusted false,
  // e.g. automated tests) aren't checked.
  if (inLightBurn && e.isTrusted && !e.shiftKey && !keepCoords) {
    if (lb23) return $("keepDlg").showModal();
    return setStatus("Hold Shift while you click Send (and keep holding it for a moment), so the dimensions land on your drawing.", true);
  }
  send(e.shiftKey);
});
function send(shift = false) {
  try {
    // Dimensions read from the file are already in LightBurn: send only new and changed ones.
    // The list comes from the form's dims field (the page keeps it in step with its own list).
    const opts = read(), listed = JSON.parse(opts.dims || "[]");
    let send = listed, stale = 0;
    if (fileDims.keys.size) {
      const restyled = styleKey() !== fileDims.style, now = new Set(listed.map(dimKey));
      send = restyled ? listed : listed.filter((d) => !fileDims.keys.has(dimKey(d)));
      stale = restyled ? fileDims.keys.size : [...fileDims.keys].filter((k) => !now.has(k)).length;
    }
    const s1 = (k) => k === 1 ? "" : "s";
    const old = stale ? ` ${stale} dimension${s1(stale)} already in ${appName()} ${stale === 1 ? "was" : "were"} changed or deleted here. Send only adds, so the old ${stale === 1 ? "one is" : "ones are"} still there: delete ${stale === 1 ? "it" : "them"} in ${appName()}.` : "";
    if (fileDims.keys.size && !send.length && !(tb.on && tb.send)) {
      return setStatus(stale ? `Nothing to send.${old}` : `Nothing new to send: ${fileDims.keys.size === 1 ? "the dimension is" : `all ${fileDims.keys.size} dimensions are`} already in ${appName()}.`, !!stale);
    }
    handOff(FILE_NAME, makeFile({ ...opts, dims: JSON.stringify(send) }));
    if (fileDims.keys.size) fileDims = { keys: new Set(listed.map(dimKey)), style: styleKey() };
    const firstKeep = keepFirstSend && !shift ? ` If they landed in the middle of the view instead, Keep the file's coordinates isn't ticked for this tool: tick it in Manage Web Tools > Advanced, or turn off "Send without Shift" in Help.` : "";
    keepFirstSend = false;
    setStatus((inLightBurn ? `Sent ${send.length} dimension${s1(send.length)} to ${appName()}.` : `Downloaded. Import it in ${appName()} with Shift held.`) + old + firstKeep, !!old);
  } catch (err) { setStatus(String(err.message ?? err), true); }
}

// ---------- PDF ----------
// The sheet: part, dimensions and (if on) the title block, at the largest standard scale that fits.

// Colour (the layers' colours, as in LightBurn) or black only, from the menu beside PDF; remembered.
const PDF_KEY = "dimit.pdfColour";
let pdfColour = (() => { try { return localStorage.getItem(PDF_KEY) !== "0"; } catch { return true; } })();
let pdfShapes = [];
// Without the title block: the page and scale the PDF will use (turned whichever way gives the larger scale).
function pdfScaleHint() {
  const box = union(drawing?.box ?? null, boxOfShapes(pdfShapes));
  if (!box) return "";
  try { const sh = printSheet({ ...TB_DEFAULTS, ...tb }, box); return `Without the title block: ${PAGES[sh.tb.page].name}, scale ${scaleLabel(sh.layout.scale)}.`; } catch { return ""; }
}

function pdfHint(dimShapes = pdfShapes) {
  pdfShapes = dimShapes;
  if (!tb.on) $("tbScale").textContent = pdfScaleHint();
  const box = union(drawing?.box ?? null, boxOfShapes(dimShapes));
  const pdfTip = `Save a PDF of the part and its dimensions at scale, ${pdfColour ? "in the layers' colours" : "in black only"} (▾ for the other)`;
  if (!box) { $("pdf").title = pdfTip; return; }
  let sh;
  try { sh = printSheet({ ...TB_DEFAULTS, ...tb }, box); } catch { $("pdf").title = pdfTip; return; }
  $("pdf").title = `${pdfTip}: ${PAGES[sh.tb.page].name}, ${scaleLabel(sh.layout.scale)}, ${tb.on ? "with the title block" : "no title block (turn on Title block for one)"}.`;
}

// The logo as a JPEG (white behind transparency), at most 1200 px on its longer side.
async function logoJpeg() {
  if (!tb.on || !logoData || tb.hide.includes("logo")) return null;
  const img = new Image();
  img.src = logoData;
  await img.decode();
  const k = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(img.naturalWidth * k)), height: Math.max(1, Math.round(img.naturalHeight * k)) });
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.92));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), wpx: c.width, hpx: c.height };
}

const pdfName = () => {
  const base = (tb.on && tb.values.part?.trim()) || loaded?.name.replace(/\.(lbrn2|mage)$/i, "") || "drawing";
  return base.replace(/[\\/:*?"<>|\r\n]+/g, "-").slice(0, 100) + ".pdf";
};

// In LightBurn's browser a download is handed to LightBurn (which would import the PDF), so the
// file is saved through the Save dialog there; other browsers download it if they have no dialog.
const pdfMenu = $("pdfMenu"), pdfMore = $("pdfMore"), pdfSplit = pdfMenu.parentElement;
pdfSplit.append(Object.assign(document.createElement("span"), { className: "swatch" }));
function showPdfColour() {
  pdfSplit.dataset.colour = pdfColour ? "1" : "0";
  for (const b of pdfMenu.querySelectorAll("[data-pdf-colour]")) b.setAttribute("aria-checked", String((b.dataset.pdfColour === "1") === pdfColour));
  for (const b of document.querySelectorAll("[data-print]")) b.setAttribute("aria-pressed", String((b.dataset.print === "1") === pdfColour));
  pdfHint();
}
function pdfMenuOpen(open) {
  pdfMenu.hidden = !open; pdfMore.setAttribute("aria-expanded", String(open));
  if (open) pdfMenu.querySelector("[aria-checked=true]").focus();
}
showPdfColour();
pdfMore.addEventListener("click", () => pdfMenuOpen(pdfMenu.hidden));
function setPdfColour(on) {
  pdfColour = on;
  try { localStorage.setItem(PDF_KEY, on ? "1" : "0"); } catch { /* not kept */ }
  showPdfColour();
}
// a menu item saves at once, and the PDF button saves that way from then on
for (const b of pdfMenu.querySelectorAll("[data-pdf-colour]")) b.addEventListener("click", () => { setPdfColour(b.dataset.pdfColour === "1"); pdfMenuOpen(false); savePdf(); });
// the same setting in the Title block panel
for (const b of document.querySelectorAll("[data-print]")) b.addEventListener("click", () => setPdfColour(b.dataset.print === "1"));
document.addEventListener("pointerdown", (e) => { if (!pdfMenu.hidden && !pdfSplit.contains(e.target)) pdfMenuOpen(false); });
pdfMenu.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.stopPropagation(); pdfMenuOpen(false); pdfMore.focus(); }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const items = [...pdfMenu.querySelectorAll("button")], i = items.indexOf(document.activeElement);
    items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus();
  }
});

$("pdf").addEventListener("click", () => savePdf());
async function savePdf() {
  try {
    const { bytes } = makePdf(read(), drawing, await logoJpeg(), { colour: pdfColour });
    const name = pdfName();
    if (window.showSaveFilePicker) {
      let h;
      try { h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }] }); }
      catch (err) { if (err.name === "AbortError") return; throw err; }
      const w = await h.createWritable();
      await w.write(bytes); await w.close();
      setStatus(`Saved ${h.name}.`);
    } else if (inLightBurn) {
      setStatus(`This version of ${appName()} can't save files from a web tool. Open this page in a browser to save the PDF.`, true);
    } else {
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: name });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setStatus(`Downloaded ${name}.`);
    }
  } catch (err) { setStatus(String(err.message ?? err), true); }
}

// ---------- the demo: the example part with a few dimensions, from the link in Help ----------

// asTrial: opened by the Style panel on an empty page, to try the style on. Nothing done on it is
// kept: closing the panel goes back to the empty page, opening a project replaces it without asking,
// Send refuses, and the title block isn't filled in from it.
function showTrial() { $("styleTrial").hidden = !trial; }
function openExample(asTrial = false) {
  if (editing) closeEditor(false);
  trial = asTrial; showTrial();
  loaded = null; pageDims = new Map(); fileDims = { keys: new Set(), style: "" };
  const ex = asTrial ? exampleFor(currentStyle()) : null;
  dims = asTrial ? ex.dims : JSON.parse(DEFAULTS.dims); history = []; future = [];
  picks = []; sel = -1; hot = -1; drag = null;
  drawing = readDrawing(asTrial ? ex.file : samplePartFile());
  form.elements.mirror.value = drawing.mirror;
  document.title = asTrial ? "Example: Dimit" : "Demo: Dimit";
  $("empty").hidden = true;
  showPages(drawing); showAppName();
  if (!asTrial) tbFromProject(drawing, "Example part.lbrn2");
  renderDrawing(); syncDims(); renderDims(); setMode("s");
  requestAnimationFrame(fit);
  setStatus(asTrial
    ? "The example part, in this style: add, drag or edit dimensions to try it. Nothing here is kept."
    : "Demo project loaded. Pick a dimension type above, or click a dimension to edit it. Open your own saved project to start.");
}
// Back to the empty page when the Style panel closes on the example part.
function endTrial() {
  if (!trial) return;
  if (editing) closeEditor(false);
  trial = false; showTrial();
  drawing = null; dims = []; history = []; future = []; pageDims = new Map();
  picks = []; sel = -1; hot = -1; drag = null;
  form.elements.mirror.value = "";
  document.title = "Dimit";
  $("empty").hidden = false; $("pageWrap").hidden = true;
  renderDrawing(); syncDims(); renderDims(); setMode("s"); fit();
  setStatus(`Open a saved ${appName()} project, or drop it here. Pick a dimension type above.`);
}

// The demo project, from Help's link or the Style panel's (asks first if there's work to lose)
$("demoLink").addEventListener("click", (e) => {
  e.preventDefault();
  const work = loaded && (dims.length || [...pageDims.values()].some((p) => p.dims.length));
  if (work && !confirm("Replace this project and its dimensions with the demo project?")) return;
  $("help").close();
  openExample();
});
// a style link: dimit.digitools.nz/s/<code> comes here as #s=<code> (the site sends it on)
{
  const code = /^#s=/.test(location.hash) ? codeIn(location.hash) : null;
  if (code) { window.history.replaceState(null, "", location.pathname + location.search); offerStyle(code); }
}
// A first visit (no style kept yet) starts in ASME (mm), or in ASME (inches) when LightBurn's
// web tool entry asks for inches.
if (!Object.keys(saved).length && !picked) {
  const first = form.elements.units.value === "in" ? BUILT_IN.find((b) => b.id === "inch") : BUILT_IN.find((b) => b.id === "asme");
  setPicked(first.id); adoptStyle(first.style); showStyle();
}
// help.html's link comes here as #demo
if (location.hash === "#demo") { window.history.replaceState(null, "", location.pathname + location.search); openExample(); }
else {
  syncDims(); renderDims(); setMode("s");
  setStatus(`Open a saved ${appName()} project, or drop it here. Pick a dimension type above.`);
}

// ---------- help ----------
// Step cards with pictures; help.html shows the same steps in a tab of their own.

document.head.append(Object.assign(document.createElement("style"), { textContent: STEP_CSS }));
$("helpBtn").addEventListener("click", () => {
  if (!$("helpSteps").childElementCount) renderSteps($("helpSteps"));
  $("help").showModal();
});
$("helpClose").addEventListener("click", () => $("help").close());
$("help").addEventListener("click", (e) => { // a click on the backdrop, outside the window
  const r = $("help").getBoundingClientRect();
  if (e.target === $("help") && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) $("help").close();
});
