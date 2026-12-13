// The example part the page shows before the user opens their own project.
// An 80 x 50 mm plate (x 60-140, y 75-125) with rounded corners, an 8 mm hole at (75, 110), a 12 mm
// hole at (125, 90), a triangle cut-out, and a 4 mm hole inside a moved group (ends up at (100, 85)).

import { circle, group, polyline, project, rect, translate } from "./lib/build.js";
import { toLbrn2 } from "./lib/write.js";

export function samplePartFile() {
  const p = project();
  p.shapes.push(
    rect({ layer: 0, x: 100, y: 100, width: 80, height: 50, cornerRadius: 3 }),
    circle({ layer: 0, x: 75, y: 110, r: 4 }),
    circle({ layer: 0, x: 125, y: 90, r: 6 }),
    polyline({ layer: 0, points: [[95, 95], [115, 95], [115, 115]], closed: true }),
    group([circle({ layer: 0, x: 80, y: 85, r: 2 })], translate(20, 0)),
  );
  return toLbrn2(p);
}
