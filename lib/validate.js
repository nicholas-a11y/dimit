
import rules from "./rules.json" with { type: "json" };
import { child, childrenOf, parseXml,              } from "./xml.js";
import { imageInfo, MM_PER_PIXEL,                } from "./image.js";

                                                                

                                                                                                                      
                                                                                                                              
const R = rules.elements                          ;

const NUM = /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;
function checkValue(v        , r          )                {
  switch (r.type) {
    case "int": if (!/^-?\d+$/.test(v)) return `"${v}" is not a whole number`; break;
    case "num": if (!NUM.test(v)) return `"${v}" is not a number`; break;
    case "bool01": if (v !== "0" && v !== "1") return `"${v}" must be 0 or 1`; break;
    case "boolTF": if (v !== "True" && v !== "False") return `"${v}" must be True or False`; break;
    case "enum": if (!r.values .includes(v)) return `"${v}" must be one of ${r.values .join(", ")}`; break;
    case "matrix": { const p = v.trim().split(/\s+/); if (p.length !== 6 || !p.every((x) => NUM.test(x))) return `"${v}" must be six numbers`; break; }
  }
  if ((r.type === "int" || r.type === "num") && NUM.test(v)) {
    if (r.min !== undefined && +v < r.min) return `${v} is below ${r.min}`;
    if (r.max !== undefined && +v > r.max) return `${v} is above ${r.max}`;
  }
  return null;
}

export function validate(src        )         {
  const errors           = [], warnings           = [];
  let doc         ;
  try { doc = parseXml(src); } catch (e) { return { errors: [`XML: ${(e         ).message}`], warnings }; }
  const root = doc.children[0];
  if (!root || root.tag !== "LightBurnProject" || doc.children.length !== 1) return { errors: ["root element must be a single <LightBurnProject>"], warnings };
  const at = (n         ) => `line ${n.line} <${n.tag}${n.attrs.Type ? ` Type="${n.attrs.Type}"` : ""}>`;

  function attrs(n         , rule                                      , known = new Set        ()) {
    for (const [k, r] of Object.entries(rule ?? {})) {
      known.add(k);
      const v = n.attrs[k];
      if (v === undefined) { if (r.required) errors.push(`${at(n)}: missing ${k}`); continue; }
      const bad = checkValue(v, r);
      if (bad) (r.soft ? warnings : errors).push(`${at(n)}: ${k} ${bad}`);
    }
    return known;
  }
  const unknownAttrs = (n         , known             ) => {
    for (const k of Object.keys(n.attrs)) if (!known.has(k)) warnings.push(`${at(n)}: attribute ${k} isn't covered by the manual`);
  };

  unknownAttrs(root, attrs(root, R.LightBurnProject.attrs));
  for (const c of root.children) if (!R.LightBurnProject.children .includes(c.tag)) warnings.push(`${at(c)}: element isn't covered by the manual`);
  const notesAt = root.children.findIndex((c) => c.tag === "Notes");
  if (notesAt >= 0) for (const c of root.children.slice(notesAt + 1)) if (c.tag === "Shape") errors.push(`${at(c)}: <Shape> after <Notes> is lost when the file is opened; put shapes before <Notes>`);

  const seen = { CutSetting: new Set        (), CutSetting_Img: new Set        () };
  for (const cs of [...childrenOf(root, "CutSetting"), ...childrenOf(root, "CutSetting_Img")]) {
    const rule = R[cs.tag];
    attrs(cs, rule.attrs);
    for (const [k, r] of Object.entries(rule.values )) {
      const el = child(cs, k);
      if (!el) { if (r.required) errors.push(`${at(cs)}: missing <${k} Value="..."/>`); continue; }
      const v = el.attrs.Value;
      if (v === undefined) { errors.push(`${at(el)}: missing Value`); continue; }
      const bad = checkValue(v, r);
      if (bad) (r.soft ? warnings : errors).push(`${at(el)}: ${bad}`);
    }
    for (const el of cs.children) {
      if (!(el.tag in rule.values )) warnings.push(`${at(el)}: layer setting isn't covered by the manual`);
      if (el.attrs.Value === undefined && !el.children.length) errors.push(`${at(el)}: missing Value`);
    }
    const idx = +(child(cs, "index")?.attrs.Value ?? NaN);
    const mine = seen[cs.tag                                   ];
    if (mine.has(idx)) errors.push(`${at(cs)}: layer index ${idx} defined twice`);
    mine.add(idx);
    if ((idx === 30 || idx === 31) !== (cs.attrs.type === "Tool") && cs.tag === "CutSetting")
      errors.push(`${at(cs)}: layers 30/31 (T1/T2) must be type="Tool", and only they can be`);
  }

  const vertIds = new Map                (), primIds = new Set        ();
  const images = new Map                          (), byShapeId = new Map                 ();
  const collect = (n         ) => {
    if (n.tag === "Shape" && n.attrs.Type === "Bitmap" && n.attrs.Data !== undefined) {
      const info = imageInfo(n.attrs.Data);
      if (!info) errors.push(`${at(n)}: Data is not a base64 PNG or JPEG`);
      if (n.attrs.SourceHash !== undefined && !images.has(n.attrs.SourceHash)) images.set(n.attrs.SourceHash, info);
    }
    if (n.tag === "Shape" && n.attrs.ShapeID !== undefined) {
      if (byShapeId.has(n.attrs.ShapeID)) errors.push(`${at(n)}: ShapeID ${n.attrs.ShapeID} is used twice`);
      byShapeId.set(n.attrs.ShapeID, n);
    }
    const vl = child(n, "VertList");
    if (vl && n.attrs.VertID !== undefined && !vertIds.has(n.attrs.VertID)) vertIds.set(n.attrs.VertID, countVerts(vl.text));
    if (child(n, "PrimList") && n.attrs.PrimID !== undefined) primIds.add(n.attrs.PrimID);
    for (const c of n.children) collect(c);
  };
  collect(root);

  function shape(s         ) {
    const known = attrs(s, R.Shape.attrs);
    const type = s.attrs.Type;
    const r = R[`Shape:${type}`];
    if (!r) { if (type) warnings.push(`${at(s)}: shape type isn't covered by the manual yet`); unknownAttrs(s, known); return; }
    attrs(s, r.attrs, known);
    unknownAttrs(s, known);
    if (type !== "Group" && s.attrs.CutIndex === undefined) errors.push(`${at(s)}: missing CutIndex`);
    const settingTag = type === "Bitmap" ? "CutSetting_Img" : "CutSetting";
    if (s.attrs.CutIndex !== undefined && type !== "Group" && !seen[settingTag].has(+s.attrs.CutIndex))
      warnings.push(`${at(s)}: CutIndex ${s.attrs.CutIndex} has no ${settingTag} (LightBurn uses its defaults)`);
    if (type === "Bitmap" && +s.attrs.CutIndex >= 30) errors.push(`${at(s)}: a bitmap goes on layers 0-29, not on T1/T2`);
    if (s.attrs.UsedByID !== undefined) {
      const user = byShapeId.get(s.attrs.UsedByID);
      if (s.attrs.CutIndex !== "30") errors.push(`${at(s)}: a mask shape (UsedByID) must be on layer 30 (T1)`);
      if (!user || user.attrs.MaskID !== s.attrs.ShapeID) errors.push(`${at(s)}: UsedByID ${s.attrs.UsedByID} isn't a bitmap with MaskID="${s.attrs.ShapeID}"`);
    }
    const xf = child(s, "XForm");
    if (!xf) errors.push(`${at(s)}: missing <XForm>`);
    else { const bad = checkValue(xf.text, { type: "matrix" }); if (bad) errors.push(`${at(xf)}: ${bad}`); }
    for (const c of s.children) if (r.children && !r.children.includes(c.tag)) warnings.push(`${at(c)}: element isn't covered by the manual`);
    if (type === "Path") path(s);
    if (type === "Group") {
      const kids = child(s, "Children");
      if (!kids) errors.push(`${at(s)}: missing <Children>`);
      else kids.children.forEach((c) => c.tag === "Shape" ? shape(c) : warnings.push(`${at(c)}: only <Shape> belongs in <Children>`));
    }
    if (type === "Bitmap") bitmap(s);
    if (type === "Text") {
      const fields = s.attrs.Font?.split(",").length ?? 10;
      const shx = s.attrs.FontFlags === "2";
      if (fields === 1 && !shx) warnings.push(`${at(s)}: Font is a bare family name without FontFlags="2" (that form is for SHX fonts; LightBurn replaces a name it doesn't find)`);
      else if (fields !== 1 && shx) errors.push(`${at(s)}: FontFlags="2" (SHX) needs the bare SHX file name in Font, without .shx`);
      else if (fields > 1 && fields < 10) errors.push(`${at(s)}: Font must be a 10-field Qt font string`);
      const bp = child(s, "BackupPath");
      if (s.attrs.HasBackupPath === "1" && !bp) errors.push(`${at(s)}: HasBackupPath="1" but no <BackupPath>`);
      if (bp) path(bp);
    }
  }

  function bitmap(s         ) {
    const a = s.attrs;
    let info                              ;
    if (a.Data !== undefined) info = imageInfo(a.Data);
    else if (a.SourceHash === undefined || !images.has(a.SourceHash)) { errors.push(`${at(s)}: no image: give it Data, or the SourceHash of a bitmap that has Data`); return; }
    else info = images.get(a.SourceHash);
    if (info && a.W !== undefined && a.H !== undefined) {
      const w = info.width * MM_PER_PIXEL, h = info.height * MM_PER_PIXEL;
      if (Math.abs(+a.W - w) > 0.01 || Math.abs(+a.H - h) > 0.01)
        warnings.push(`${at(s)}: W/H ${a.W} x ${a.H} aren't the image's native size ${+w.toFixed(6)} x ${+h.toFixed(6)} mm (${info.width} x ${info.height} px at 96 per inch); scale with the XForm instead`
          + (a.MaskID !== undefined ? ". LightBurn ignores the mask of a bitmap whose W/H aren't native" : ""));
    }
    if (a.MaskID !== undefined) {
      const mask = byShapeId.get(a.MaskID);
      if (a.ShapeID === undefined) errors.push(`${at(s)}: a bitmap with MaskID needs a ShapeID`);
      if (!mask) errors.push(`${at(s)}: MaskID ${a.MaskID} matches no ShapeID`);
      else if (mask.attrs.CutIndex !== "30" || mask.attrs.UsedByID !== a.ShapeID) errors.push(`${at(s)}: the mask (ShapeID ${a.MaskID}) must be on layer 30 (T1) with UsedByID="${a.ShapeID}"`);
    }
  }

  function path(s         ) {
    const vl = child(s, "VertList"), pl = child(s, "PrimList");
    let n                    ;
    if (vl) {
      const t = vl.text.trim();
      if (!validVerts(t)) errors.push(`${at(vl)}: not a valid vertex list`);
      n = countVerts(t);
    } else if (s.attrs.VertID === undefined) errors.push(`${at(s)}: needs a <VertList> or a VertID`);
    else if (!vertIds.has(s.attrs.VertID)) errors.push(`${at(s)}: VertID ${s.attrs.VertID} matches no VertList`);
    else n = vertIds.get(s.attrs.VertID);
    if (pl) {
      const t = pl.text.trim();
      if (!/^(LineClosed|LineOpen)$/.test(t)) {
        if (t.replace(/[LB]\d+ \d+/g, "") !== "") errors.push(`${at(pl)}: not a valid primitive list`);
        else if (n !== undefined) for (const m of t.matchAll(/[LB](\d+) (\d+)/g))
          if (+m[1] >= n || +m[2] >= n) { errors.push(`${at(pl)}: segment ${m[0]} refers past the ${n} vertices`); break; }
      }
    } else if (s.attrs.PrimID === undefined) errors.push(`${at(s)}: needs a <PrimList> or a PrimID`);
    else if (!primIds.has(s.attrs.PrimID)) errors.push(`${at(s)}: PrimID ${s.attrs.PrimID} matches no PrimList`);
  }

  for (const s of childrenOf(root, "Shape")) shape(s);
  return { errors, warnings };
}

function countVerts(t        ) { return (t.match(/V/g) ?? []).length; }

function validVerts(t        ) {
  const num = String.raw`-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?`;
  const tok = new RegExp(`V${num} ${num}|c[01][xy](?:${num})?|S`, "y"); // S: per-vertex flag seen in LightBurn files (meaning unverified)
  let i = 0;
  while (i < t.length) {
    tok.lastIndex = i;
    const m = tok.exec(t);
    if (!m) return false;
    i += m[0].length;
  }
  return true;
}
