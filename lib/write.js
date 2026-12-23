
import { escapeXml } from "./xml.js";
import { MM_PER_PIXEL } from "./image.js";
import { IDENTITY,                                                                                                       } from "./model.js";

export const num = (n        )         => {
  if (!Number.isFinite(n)) throw new Error(`not a finite number: ${n}`);
  const s = (Math.round(n * 1e6) / 1e6).toFixed(6).replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
};
const attr = (name        , value                 ) => ` ${name}="${typeof value === "number" ? num(value) : escapeXml(value)}"`;
const xform = (m         = IDENTITY) => `<XForm>${m.map(num).join(" ")}</XForm>`;

const layerName = (i        ) => (i === 30 ? "T1" : i === 31 ? "T2" : `C${String(i).padStart(2, "0")}`);
const settings = (v                                         , pad        ) =>
  v.filter(([, x]) => x !== undefined).map(([k, x]) => `${pad}    <${k}${attr("Value", x )}/>\n`).join("");
const flag = (b                     ) => (b === undefined ? undefined : b ? 1 : 0);

function cutSetting(l       , pad        )         {
  if (!Number.isInteger(l.index) || l.index < 0 || l.index > 31) throw new Error(`layer index must be 0-31, got ${l.index}`);
  const tool = l.index >= 30;
  const type = l.type ?? (tool ? "Tool" : "Cut");
  if ((type === "Tool") !== tool) throw new Error(`layer ${l.index}: only layers 30 and 31 are type "Tool"`);
  const body = settings([
    ["index", l.index], ["name", l.name ?? layerName(l.index)], ["priority", l.priority],
    ["speed", l.speed], ["maxPower", l.maxPower], ["maxPower2", l.maxPower2], ["minPower", l.minPower],
    ["numPasses", l.numPasses], ["interval", l.interval], ["doOutput", flag(l.output)], ["hide", flag(l.hidden)],
  ], pad);
  return `${pad}<CutSetting${attr("type", type)}>\n${body}${pad}</CutSetting>\n`;
}

function imageCutSetting(l            , pad        )         {
  if (!Number.isInteger(l.index) || l.index < 0 || l.index > 29) throw new Error(`image layer index must be 0-29, got ${l.index}`);
  const body = settings([
    ["index", l.index], ["name", l.name ?? layerName(l.index)], ["priority", l.priority],
    ["speed", l.speed], ["maxPower", l.maxPower], ["minPower", l.minPower], ["numPasses", l.numPasses],
    ["interval", l.interval], ["dpi", l.dpi], ["ditherMode", l.dither], ["negative", flag(l.negative)],
  ], pad);
  return `${pad}<CutSetting_Img type="Image">\n${body}${pad}</CutSetting_Img>\n`;
}

function vertList(p      )         {
  const needC0 = new Set(p.segments.filter((s) => s.kind === "bezier").map((s) => s.from));
  const needC1 = new Set(p.segments.filter((s) => s.kind === "bezier").map((s) => s.to));
  return p.vertices.map((v, i) => {
    let s = `V${num(v.x)} ${num(v.y)}`;
    if (needC0.has(i)) { const c = v.c0 ?? v; s += `c0x${num(c.x)}c0y${num(c.y)}`; }
    if (needC1.has(i)) { const c = v.c1 ?? v; s += `c1x${num(c.x)}c1y${num(c.y)}`; }
    return s;
  }).join("");
}

function fontString(t      )         {
  const family = t.font ?? "Arial";
  if (family.includes(",")) throw new Error(`font family can't contain a comma: ${family}`);
  if (t.shx) return family.replace(/\.shx$/i, "");
  return `${family},-1,4096,5,${t.bold ? 700 : 400},${t.italic ? 1 : 0},0,0,0,0`;
}

                                                                                   

function bitmap(s        , pad        , ctx     , extra        )         {
  if (!(s.pixelWidth > 0 && s.pixelHeight > 0)) throw new Error("a bitmap needs its pixel size (pixelWidth, pixelHeight)");
  const data = s.data.replace(/^data:[^,]*,/, "");
  if (!/^[A-Za-z0-9+/]+=*$/.test(data)) throw new Error("bitmap data must be base64 (PNG or JPEG)");
  let hash = ctx.hashes.get(data);
  if (hash === undefined) ctx.hashes.set(data, (hash = ctx.hashes.size));
  const first = !ctx.written.has(hash);
  ctx.written.add(hash);
  const a = s.adjust ?? {};
  const [m0, m1, m2, m3, m4, m5] = s.transform ?? IDENTITY;
  return `${pad}<Shape Type="Bitmap"${attr("CutIndex", s.layer)}${extra}${attr("W", s.pixelWidth * MM_PER_PIXEL)}${attr("H", s.pixelHeight * MM_PER_PIXEL)}`
    + `${attr("Gamma", a.gamma ?? 1)}${attr("Contrast", a.contrast ?? 0)}${attr("Brightness", a.brightness ?? 0)}`
    + `${attr("EnhanceAmount", a.enhanceAmount ?? 0)}${attr("EnhanceRadius", a.enhanceRadius ?? 0)}${attr("EnhanceDenoise", a.enhanceDenoise ?? 0)}`
    + ` File=""${attr("SourceHash", hash)}${first ? ` Data="${data}"` : ""}>${xform([m0, m1, -m2, -m3, m4, m5])}</Shape>\n`;
}

function shape(s       , pad        , ctx     , extra = "")         {
  if (s.powerScale !== undefined) {
    if (!Number.isFinite(s.powerScale)) throw new Error(`powerScale must be a number, got ${s.powerScale}`);
    extra = attr("PowerScale", s.powerScale) + extra;
  }
  switch (s.type) {
    case "Rect":
      return `${pad}<Shape Type="Rect"${attr("CutIndex", s.layer)}${extra}${attr("W", s.width)}${attr("H", s.height)}${attr("Cr", s.cornerRadius ?? 0)}>${xform(s.transform)}</Shape>\n`;
    case "Ellipse":
      return `${pad}<Shape Type="Ellipse"${attr("CutIndex", s.layer)}${extra}${attr("Rx", s.rx)}${attr("Ry", s.ry)}>${xform(s.transform)}</Shape>\n`;
    case "Path": {
      if (!s.segments.length) throw new Error("path without segments");
      for (const g of s.segments) if (!s.vertices[g.from] || !s.vertices[g.to]) throw new Error(`segment ${g.from}-${g.to} refers past ${s.vertices.length} vertices`);
      const prims = s.segments.map((g) => `${g.kind === "bezier" ? "B" : "L"}${g.from} ${g.to}`).join("");
      return `${pad}<Shape Type="Path"${attr("CutIndex", s.layer)}${extra}>\n${pad}    ${xform(s.transform)}\n${pad}    <VertList>${vertList(s)}</VertList>\n${pad}    <PrimList>${prims}</PrimList>\n${pad}</Shape>\n`;
    }
    case "Text": {
      const ah = { left: 0, center: 1, right: 2 }[s.alignH ?? "left"];
      const av = { top: 0, middle: 1, baseline: 2 }[s.alignV ?? "baseline"];
      const str = escapeXml(s.text).replace(/\r?\n/g, "&#10;");
      return `${pad}<Shape Type="Text"${attr("CutIndex", s.layer)}${extra}${s.shx ? ' FontFlags="2"' : ""}${attr("Font", fontString(s))} Str="${str}"${attr("H", s.size)}`
        + `${attr("LS", s.letterSpacing ?? 0)}${attr("LnS", s.lineSpacing ?? 0)}${attr("Ah", ah)}${attr("Av", av)}${attr("Weld", s.weld ? 1 : 0)}`
        + `${s.bold ? ' Bold="1"' : ""}${s.italic ? ' Italic="1"' : ""} HasBackupPath="0">${xform(s.transform)}</Shape>\n`;
    }
    case "Bitmap": {
      if (!s.mask) return bitmap(s, pad, ctx, extra);
      if (s.mask.layer !== 30) throw new Error(`a bitmap's mask must be on layer 30 (T1), got ${s.mask.layer}`);
      const maskId = ctx.nextId++, bitmapId = ctx.nextId++;
      return `${pad}<Shape Type="Group">\n${pad}    ${xform()}\n${pad}    <Children>\n`
        + shape(s.mask, pad + "        ", ctx, ` ShapeID="${maskId}" UsedByID="${bitmapId}"`)
        + bitmap(s, pad + "        ", ctx, `${extra} ShapeID="${bitmapId}" MaskID="${maskId}"`)
        + `${pad}    </Children>\n${pad}</Shape>\n`;
    }
    case "Group":
      return `${pad}<Shape Type="Group"${extra}>\n${pad}    ${xform(s.transform)}\n${pad}    <Children>\n${s.children.map((c) => shape(c, pad + "        ", ctx)).join("")}${pad}    </Children>\n${pad}</Shape>\n`;
  }
}

export function toLbrn2(p         )         {
  const layers = new Map(p.layers.map((l) => [l.index, l]));
  const imageLayers = new Map((p.imageLayers ?? []).map((l) => [l.index, l]));
  const vectorUse = (s       )           =>
    s.type === "Group" ? s.children.flatMap(vectorUse) : s.type === "Bitmap" ? (s.mask ? [s.mask.layer] : []) : [s.layer];
  const imageUse = (s       )           => (s.type === "Group" ? s.children.flatMap(imageUse) : s.type === "Bitmap" ? [s.layer] : []);
  for (const i of p.shapes.flatMap(vectorUse)) if (!layers.has(i)) layers.set(i, { index: i });
  for (const i of p.shapes.flatMap(imageUse)) if (!imageLayers.has(i)) imageLayers.set(i, { index: i });
  const sorted =                              (m                ) => [...m.values()].sort((a, b) => a.index - b.index);
  const ctx      = { hashes: new Map(), written: new Set(), nextId: 0 };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<LightBurnProject${attr("AppVersion", p.appVersion ?? "2.2.02")} FormatVersion="1">\n`
    + sorted(layers).map((l) => cutSetting(l, "    ")).join("")
    + sorted(imageLayers).map((l) => imageCutSetting(l, "    ")).join("")
    + p.shapes.map((s) => shape(s, "    ", ctx)).join("")
    + `</LightBurnProject>\n`;
}
