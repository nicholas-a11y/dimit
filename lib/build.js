
import { imageInfo } from "./image.js";
import { IDENTITY,                                                                                                                                                           } from "./model.js";

export const project = (appVersion = "2.2.02")          => ({ appVersion, layers: [], shapes: [] });

export const layer = (index        , settings                       = {})        => ({ index, ...settings });


export const multiply = (m2        , m1        )         => [
  m2[0] * m1[0] + m2[2] * m1[1], m2[1] * m1[0] + m2[3] * m1[1],
  m2[0] * m1[2] + m2[2] * m1[3], m2[1] * m1[2] + m2[3] * m1[3],
  m2[0] * m1[4] + m2[2] * m1[5] + m2[4], m2[1] * m1[4] + m2[3] * m1[5] + m2[5],
];
export const translate = (x        , y        )         => [1, 0, 0, 1, x, y];
export const scale = (sx        , sy = sx)         => [sx, 0, 0, sy, 0, 0];
export function rotate(degrees        , cx = 0, cy = 0)         {
  const t = (degrees * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  return [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
}
export const compose = (...ms          )         => ms.reduce((acc, m) => multiply(m, acc), IDENTITY);


                                                                             
const place = (o        )         => compose(rotate(o.rotation ?? 0), translate(o.x ?? 0, o.y ?? 0));

export const rect = (o                                                                   )       =>
  ({ type: "Rect", layer: o.layer, width: o.width, height: o.height, cornerRadius: o.cornerRadius ?? 0, transform: place(o) });

export const circle = (o                        )          =>
  ({ type: "Ellipse", layer: o.layer, rx: o.r, ry: o.r, transform: place(o) });

export const ellipse = (o                                     )          =>
  ({ type: "Ellipse", layer: o.layer, rx: o.rx, ry: o.ry, transform: place(o) });

export function polyline(o                                                                                     )       {
  const n = o.points.length;
  const segments = o.points.slice(0, o.closed ? n : n - 1).map((_, i) => ({ kind: "line"         , from: i, to: (i + 1) % n }));
  return { type: "Path", layer: o.layer, transform: o.transform ?? IDENTITY, vertices: o.points.map(([x, y]) => ({ x, y })), segments };
}

export function pathFrom(layerIndex        , d        , transform         = IDENTITY)       {
  const vertices           = [], segments                   = [];
  const nums = (s        ) => (s.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
  let start = -1, cur = -1;
  for (const [, cmd, args] of d.matchAll(/([MLCZ])([^MLCZ]*)/gi)) {
    const a = nums(args);
    switch (cmd.toUpperCase()) {
      case "M":
        for (let i = 0; i + 1 < a.length; i += 2) {
          vertices.push({ x: a[i], y: a[i + 1] });
          if (i === 0) start = cur = vertices.length - 1;
          else { segments.push({ kind: "line", from: cur, to: vertices.length - 1 }); cur = vertices.length - 1; }
        }
        break;
      case "L":
        for (let i = 0; i + 1 < a.length; i += 2) {
          vertices.push({ x: a[i], y: a[i + 1] });
          segments.push({ kind: "line", from: cur, to: vertices.length - 1 }); cur = vertices.length - 1;
        }
        break;
      case "C":
        for (let i = 0; i + 5 < a.length; i += 6) {
          vertices[cur].c0 = { x: a[i], y: a[i + 1] };
          vertices.push({ x: a[i + 4], y: a[i + 5], c1: { x: a[i + 2], y: a[i + 3] } });
          segments.push({ kind: "bezier", from: cur, to: vertices.length - 1 }); cur = vertices.length - 1;
        }
        break;
      case "Z": {
        if (cur === start) break;
        const last = vertices[cur], first = vertices[start];
        if (cur === vertices.length - 1 && Math.abs(last.x - first.x) < 1e-9 && Math.abs(last.y - first.y) < 1e-9) {
          if (last.c1) first.c1 = last.c1;
          segments[segments.length - 1].to = start;
          vertices.pop();
        } else segments.push({ kind: "line", from: cur, to: start });
        cur = start;
        break;
      }
    }
  }
  return { type: "Path", layer: layerIndex, transform, vertices, segments };
}

export const text = (o                                                     )       => {
  const { x, y, rotation, layer: l, ...rest } = o;
  return { type: "Text", layer: l, transform: place({ layer: l, x, y, rotation }), ...rest };
};

export const group = (children         , transform         = IDENTITY)        => ({ type: "Group", transform, children });

export function bitmap(o                                                                                                          )         {
  const data = o.data.replace(/^data:[^,]*,/, "");
  const info = imageInfo(data);
  if (!info) throw new Error("bitmap data is not a base64 PNG or JPEG");
  const nativeW = (info.width * 25.4) / 96, nativeH = (info.height * 25.4) / 96;
  const sx = o.width !== undefined ? o.width / nativeW : o.height !== undefined ? o.height / nativeH : 1;
  const sy = o.height !== undefined ? o.height / nativeH : sx;
  const b         = { type: "Bitmap", layer: o.layer, data, pixelWidth: info.width, pixelHeight: info.height,
    transform: compose(scale(sx, sy), place(o)) };
  if (o.adjust) b.adjust = o.adjust;
  if (o.mask) b.mask = o.mask;
  return b;
}
