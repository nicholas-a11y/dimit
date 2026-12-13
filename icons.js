// The page's icons: small line drawings on a 32 × 32 grid, so the tools read without words.
// Grey (p) is the part, black (s, f) the dimension, red (r, rf) a snap point.

const C = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

export const ICONS = {
  open: { s: ["M4 9h8l3 3h13v14H4z", "M16 14v8", "M12.5 18.5L16 22l3.5-3.5"] },
  example: { p: ["M5 11h22v15H5z"], s: [C(11, 18.5, 2.5), C(21, 18.5, 3.5), "M5 6h22", "M5 4v4", "M27 4v4"], f: ["M5 6l3.5-2v4z", "M27 6l-3.5-2v4z"] },
  s: { s: ["M9 5v19l5-5 4 8.5 3.2-1.5-4-8.4h7z"] },
  h: { p: ["M7 19h18v8H7z"], s: ["M7 7v12", "M25 7v12", "M7 12h18"], f: ["M7 12l4.5-2.5v5z", "M25 12l-4.5-2.5v5z"] },
  v: { p: ["M19 7h8v18h-8z"], s: ["M7 7h12", "M7 25h12", "M12 7v18"], f: ["M12 7l-2.5 4.5h5z", "M12 25l-2.5-4.5h5z"] },
  a: { p: ["M10 27L27 10v17z"], s: ["M10 27L4 21", "M27 10l-6-6", "M6 23L23 6"], f: ["M6 23l4.4-1.3-3.1-3.1z", "M23 6l-4.4 1.3 3.1 3.1z"] },
  g: { s: ["M5 26h23", "M5 26L21 8", "M19 26a14 14 0 0 0-4.7-10.5"], f: [C(5, 26, 1.8)] },
  d: { p: [C(16, 16, 10)], s: ["M9.6 22.4L22.4 9.6"], f: ["M8.9 23.1l4.4-1.3-3.1-3.1z", "M23.1 8.9l-4.4 1.3 3.1 3.1z"] },
  r: { p: [C(16, 16, 10)], s: ["M16 16L22.4 9.6"], f: ["M23.1 8.9l-4.4 1.3 3.1 3.1z", C(16, 16, 1.8)] },
  l: { p: ["M3 22h9v7H3z"], s: ["M7.5 24.5L16 12h12", "M18 7.5h10"], f: ["M7 25.3l1.3-5.1 3.6 2.4z"] },
  o: { p: ["M10 12h17v15H10z"], s: ["M10 7h17", "M10 4v6", "M27 4v6", "M5 12v15", "M3 12h5", "M3 27h5"], f: ["M10 7l3.5-2v4z", "M27 7l-3.5-2v4z", "M5 12l-2 3.5h4z", "M5 27l-2-3.5h4z"] },
  undo: { s: ["M10 12h10a7 7 0 0 1 0 14h-8", "M14 7l-5 5 5 5"] },
  clear: { s: ["M6 9h20", "M13 9V6h6v3", "M9 9l1.5 17h11L23 9", "M14 13.5v8", "M18 13.5v8"] },
  fit: { p: ["M11 12h10v8H11z"], s: ["M5 11V5h6", "M21 5h6v6", "M27 21v6h-6", "M11 27H5v-6"] },
  page: { p: ["M17 11V6.5h9l1.5 4.5"], s: ["M3 27V11h2.5V5.5h10.5l1.5 5.5H29v16z"] },
  send: { p: ["M17 7h11v18H17z"], s: ["M3 16h14", "M12.5 11.5L17 16l-4.5 4.5"] },
  pdf: { s: ["M8 4h11l6 6v18H8z", "M19 4v6h6", "M16.5 13v9", "M13 18.5l3.5 3.5 3.5-3.5"] },
  titleblock: { p: ["M17 20h10v7H17z"], s: ["M5 5h22v22H5z", "M17 20h10", "M17 20v7", "M22 20v7"] },
};

export const SNAP_ICONS = {
  end: { p: ["M5 26L23 8"], rf: ["M20 5h6v6h-6z"] },
  near: { p: ["M5 26L27 6"], r: ["M10.5 17.5l5 5", "M15.5 17.5l-5 5"] },
  mid: { p: ["M4 26L28 6"], rf: ["M16 11.5l4.5 7.5h-9z"] },
  cen: { p: [C(16, 16, 11)], r: ["M12 16h8", "M16 12v8"] },
  int: { p: ["M5 5l22 22", "M27 5L5 27"], r: ["M12.5 12.5h7v7h-7z"] },
  perp: { p: ["M4 25h24"], r: ["M16 25V6", "M16 20h5v5"] },
  tan: { p: [C(16, 19, 9)], r: ["M3 10h26"], rf: [C(16, 10, 2.4)] },
  quad: { p: [C(16, 16, 10)], rf: ["M16 3.5l2.5 2.5-2.5 2.5-2.5-2.5z", "M28.5 16l-2.5 2.5-2.5-2.5 2.5-2.5z", "M16 28.5l-2.5-2.5 2.5-2.5 2.5 2.5z", "M3.5 16l2.5-2.5 2.5 2.5-2.5 2.5z"] },
  knot: { p: ["M4 25C8 5 24 5 28 25"], rf: ["M2 23h4v4H2z", "M26 23h4v4h-4z", "M14 8h4v4h-4z"] },
  disable: { p: ["M11 16h10v10H11z"], r: [C(16, 16, 12), "M7.5 7.5l17 17"] },
};

const NS = "http://www.w3.org/2000/svg";

/** An <svg> element for icon `name` (from ICONS, or SNAP_ICONS with `snap`), `size` px square. */
export function icon(name, size = 32, { snap = false } = {}) {
  const def = (snap ? SNAP_ICONS : ICONS)[name];
  const svg = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: "0 0 32 32", fill: "none", stroke: "currentColor",
    "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "icon" })) svg.setAttribute(k, v);
  const add = (list, attrs) => {
    for (const d of list ?? []) {
      const p = document.createElementNS(NS, "path");
      p.setAttribute("d", d);
      for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v);
      svg.append(p);
    }
  };
  if (!def) return svg;
  if (snap) {
    add(def.p, { stroke: "#8a96a3" });
    add(def.r, { stroke: "#d63031" });
    add(def.rf, { fill: "#d63031", stroke: "none" });
  } else {
    add(def.p, { fill: "currentColor", "fill-opacity": "0.1", "stroke-opacity": "0.45" });
    add(def.s, {});
    add(def.f, { fill: "currentColor", stroke: "none" });
  }
  return svg;
}
