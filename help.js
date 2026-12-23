// Step-by-step help: pictures first, few words. Shown in the page's Help window and on help.html.

import { icon } from "./icons.js";

// Key names as the keyboard shows them: a Mac has ⌘ and Option where Windows and Linux have Ctrl
// and Alt (the page accepts both either way). LightBurn's browser on a Mac says Macintosh too.
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);
export const KEYS = isMac ? { undo: "⌘Z", redo: "⇧⌘Z", alt: "Option ⌥" } : { undo: "Ctrl+Z", redo: "Ctrl+Y", alt: "Alt" };

// Each card: two or three short sentences. The status line at the bottom of the page says what each
// click does as you go, and the README on GitHub has every detail.
export const STEPS = [
  { title: "Open your project", icons: ["open"],
    text: "Save your project in LightBurn, then drop the file here or click Open. In LightBurn 2.3 you can also press Send Design to Web Tool." },
  { title: "Pick a tool", icons: ["h", "v", "a", "g", "d", "r", "l", "o"],
    text: "Horizontal, vertical, aligned, angle, diameter, radius, note or overall size." },
  { title: "Click points", icons: [["end", 1], ["mid", 1], ["cen", 1]],
    text: "Clicks snap to the drawing where the red mark shows. Click a straight side to take both its ends at once." },
  { title: "Follow the hints", icons: ["help"],
    text: "The line at the bottom of the page tells you what to click next. It also says what Alt, Shift and Esc do at that moment." },
  { title: "Place it", icons: ["a"],
    text: "Click where the dimension goes. The faded preview shows it before you click." },
  { title: "Change it", icons: ["s", "undo"],
    text: `Select a dimension to drag it, or double-click it to edit its text. Delete removes it, ${KEYS.undo} undoes. A right-click steps back like Esc, and with nothing selected it takes up the last tool again.` },
  { title: "Style", icons: ["layer", "font", "textSize", "arrow"],
    text: "Pick a style on the third row: ↑ and ↓, or the mouse wheel over the list, try each one on your drawing; Esc goes back. Edit styles… changes the units (fractions, feet and inches, a model scale such as HO, a decimal comma), text, arrows, leaders and centre marks, picks fonts (Add SHX fonts… for single-line SHX fonts from LightBurn's SHX Font Path), scales every size at once, loads an example part to try them on, saves styles of your own, and shares them as links (Share…, Add from a link…). Arrows and Text beside Layer put arrowheads and text on layers of their own (Fill, to engrave them filled)." },
  { title: "Title block", icons: ["sheet"],
    text: "Adds a frame and a title block, at a scale. Fill it in on the panel that opens." },
  { title: "Send", icons: ["send", "pdf"],
    text: "Send puts the dimensions in LightBurn: the button says how. Send only adds, so after changing a dimension, delete its old copy there. PDF saves the drawing to print." },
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
