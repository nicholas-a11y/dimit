// Step-by-step help: pictures first, few words. Shown in the page's Help window and on help.html.

import { icon } from "./icons.js";

export const STEPS = [
  { title: "Open your project", icons: ["open", "example"],
    text: "In LightBurn (or MillMage), save your project. Drop the .lbrn2 or .mage file on the page, or click Open. Example brings back the example part." },
  { title: "Pick a page", icons: ["page"],
    text: "A project with pages opens on the page that was showing. Pick another under Page. Each page keeps its own dimensions." },
  { title: "Pick a tool", icons: ["h", "v", "a", "g", "d", "r", "l", "o"],
    text: "Horizontal, vertical, aligned, angle, diameter, radius, note (an arrow with text) or overall size." },
  { title: "Click points", icons: [["end", 1], ["mid", 1], ["cen", 1]],
    text: "Points snap to the drawing: the red mark shows where. Choose snaps in the bottom bar, or turn them all off with its Snaps switch. Hold Alt to click without snapping." },
  { title: "Place it", icons: ["a"],
    text: "Two points, then click where the line goes. Angle: two lines (or three points), then the arc. Circle: click it, then the label. Size: click a part." },
  { title: "Change it", icons: ["s", "undo"],
    text: "Select, then drag the handles. Double-click (or Enter) edits the text, Delete removes it. Ctrl+Z undoes, Ctrl+Y redoes. Scroll to zoom, drag to pan." },
  { title: "Style", icons: ["layer", "font", "textSize", "arrow"],
    text: "The third row sets the layer, font, text size, decimals, arrows and gaps. Hover a field to see what it is." },
  { title: "Sheet", icons: ["sheet"],
    text: "Sheet adds a frame and a title block, for the PDF and (if you choose) for LightBurn. Fill it in on the panel that opens." },
  { title: "Send", icons: ["send", "pdf"],
    text: "Hold Shift and click Send, so the dimensions land on your drawing. PDF saves the part and its dimensions at scale, to print." },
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
