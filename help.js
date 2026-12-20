// Step-by-step help: pictures first, few words. Shown in the page's Help window and on help.html.

import { icon } from "./icons.js";

// Key names as the keyboard shows them: a Mac has ⌘ and Option where Windows and Linux have Ctrl
// and Alt (the page accepts both either way). LightBurn's browser on a Mac says Macintosh too.
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);
export const KEYS = isMac ? { undo: "⌘Z", redo: "⇧⌘Z", alt: "Option ⌥" } : { undo: "Ctrl+Z", redo: "Ctrl+Y", alt: "Alt" };

export const STEPS = [
  { title: "Open your project", icons: ["open"],
    text: "Save your project in LightBurn. Drop the file here, or click Open. In LightBurn 2.3 you can instead press Send Design to Web Tool in this window: quicker, but shapes only (dimensions sent earlier can't be changed from it)." },
  { title: "Pick a tool", icons: ["h", "v", "a", "g", "d", "r", "l", "o"],
    text: "Horizontal, vertical, aligned, angle, diameter, radius, note or overall size." },
  { title: "Click points", icons: [["end", 1], ["mid", 1], ["cen", 1]],
    text: "Points snap to the drawing where the red mark shows." },
  { title: "Place it", icons: ["a"],
    text: "Click two points, or a straight side (to its corners, past any rounding; tap Alt for the flat only), then where the dimension goes (click more points on the dashed line first for a chain). For a circle, click it, then the label; tap Alt to swap the arrows (one from outside, or on the circle); hold Shift for steps of 45° (a note's leader too). For a diameter, Shift and back to the centre locks the line; the text then goes on a leader from the centre. For an angle from horizontal or vertical, click a line, then empty space: move towards an end, then sideways (horizontal) or up or down (vertical). For a note, hold Alt for text alone; tick Box for a box round it. For overall size, tap Alt to measure square to the page, even a turned part." },
  { title: "Change it", icons: ["s", "undo"],
    text: `Select a dimension to drag it. Double-click to edit its text, and turn it (Horizontal, Perp.) or put it Inline; the style row sets these for all. Delete removes it, ${KEYS.undo} undoes. Esc or a right-click steps back; in Select, a right-click takes up the last tool again.` },
  { title: "Style", icons: ["layer", "font", "textSize", "arrow"],
    text: "The third row sets the layer, text, decimals and arrows." },
  { title: "Title block", icons: ["sheet"],
    text: "Adds a frame and a title block, at a scale. Fill it in on the panel that opens." },
  { title: "Send", icons: ["send", "pdf"],
    text: "Hold Shift and click Send to put the dimensions on your drawing (in LightBurn 2.3, tick Keep the file's coordinates for this tool in Manage Web Tools > Advanced, and Shift isn't needed). Send only adds: after changing a dimension, delete its old copy in LightBurn. PDF saves the drawing to print, in colour or black only: the ▾ beside it switches (and saves), and so does the Title block panel." },
];

/** Fills `box` with one card per step. */
export function renderSteps(box) {
  box.replaceChildren(...STEPS.map((s, i) => {
    const card = document.createElement("section");
    card.className = "step";
    const h = document.createElement("h3");
    h.append(Object.assign(document.createElement("span"), { className: "n", textContent: i + 1 }), s.title);
    const pics = document.createElement("div");
    pics.className = "pics";
    for (const g of s.icons) pics.append(Array.isArray(g) ? icon(g[0], 44, { snap: true }) : icon(g, 44));
    card.append(h, pics, Object.assign(document.createElement("p"), { textContent: s.text }));
    return card;
  }));
}

export const STEP_CSS = `
  .steps { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 14px; }
  .step { border: 1px solid #d8dde3; border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; background: #fff; }
  .step h3 { margin: 0; font-size: 15px; display: flex; align-items: center; gap: 10px; }
  .step .n { width: 26px; height: 26px; border-radius: 13px; background: #1a6be0; color: #fff; font-size: 13px; display: inline-flex; align-items: center; justify-content: center; flex: none; }
  .step .pics { background: #f6f7f9; border-radius: 8px; min-height: 76px; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px; padding: 8px; color: #1f2933; }
  .step p { margin: 0; color: #3e4c59; line-height: 1.45; font-size: 13px; }
`;
