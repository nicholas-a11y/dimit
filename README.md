# Dimit: a LightBurn web tool

Adds CAD-style dimensions to a LightBurn drawing. Open a saved project, click the points to measure, then send the dimensions back to LightBurn. If you hold **Shift** while sending (or, in LightBurn 2.3, once you've ticked the tool's **Keep the file's coordinates** setting), they land exactly on the part, on their own layer.

**Use it at <https://dimit.digitools.nz>.** In LightBurn, add that address under **Web Tools > Manage User Tools**, then open it from the Web Tools menu.

## Use it

The toolbar, the snap bar and the main buttons are pictures with a short word, so the page can be used without reading English: grey is the part, black the dimension, red the snap point. Hover a button for its full name and keyboard shortcut.

- **Top row:** Open and Page on the left; **Title block**, **PDF**, **Send** and **Help** on the right.
- **Second row:** the dimension tools, **Undo** (while you're placing a dimension it takes back the last click), **Clear** (removes every dimension, after asking) and **Fit** (F).
- **Third row: the dimension style and layer.** **Style** picks a whole style: with the list focused, **↑** and **↓** (or the mouse wheel over it) try each one on your drawing and **Esc** puts back the one you had. **Edit styles…** opens the Style panel beside the drawing: units, font, text size, decimals, the text's direction and place, the arrowhead (arrow, 30° arrow as ISO draws it, dot, tick, short, open, thin or thinner arrow, or none; only arrows turn to point in from outside when a dimension is too short for them), arrow size, gap to the part, line overshoot and the offset of Overall size. Changes show on the drawing at once. **Layer** sets the dimensions' layer, and **Arrows** and **Text** can put arrowheads and text on layers of their own; the part and the dimensions show in their layers' colours, as in LightBurn (T1 orange by default). The detail is under **Styles** below.
- **Help** shows the steps as picture cards. **Open in its own window** shows the same steps on a page of their own (`help.html`).

1. In LightBurn, save the project. Drop the `.lbrn2` file anywhere on the tool, or click **Open**. The file's name shows in the browser tab. MillMage projects (`.mage`) open too. The page starts empty; to try it without a project, use **Click here to load a demo project** at the bottom of Help (or open the page with `#demo` at the end of its address).
   - **Dimensions sent earlier come back.** If the project has dimensions this tool sent before (and you saved it in LightBurn since), they open as dimensions again, not as part of the drawing: select, drag and edit them as if you'd just made them. The style row takes on their style. A dimension you changed in LightBurn since (moved one line of it, ungrouped it, edited its text there) can't be read back exactly, so it shows as drawing, and the status bar says how many.
   - **LightBurn 2.3: Send Design to Web Tool.** Instead of saving, press **Send Design to Web Tool** in the tool window's toolbar: the page gets the selected shapes (or the whole design) at once. It's quicker but brings shapes only: dimensions sent earlier don't come back as dimensions (the ones on the dimensions' tool layer, T1 or T2, are left out), groups come apart, and the project's notes and material don't reach the title block. Open the saved project when you need those. Other SVG files aren't read.
   - **Pages (LightBurn 2.2):** the tool shows one page at a time, starting with the page that was showing when you saved. Choose another from **Page** at the top; each page keeps its own dimensions (and undo), and Send and Save PDF use only the page showing. To keep the dimensions off your working page, duplicate the page in LightBurn, save, and dimension the copy. Before you send, show that page in LightBurn: the dimensions land on the page you're looking at.
2. Pick a dimension type, then click on the drawing:
   - **Horizontal (H), Vertical (V), Aligned (A):** click two points, then click where the dimension line goes. All three clicks snap (see **Snaps** below), so you can line a dimension up with another feature. **Or click a straight side** (it's highlighted as you hover it) to take both its points at once, then click where the dimension line goes. A side that runs into a rounded corner or a fillet is measured to the corner it would have without the rounding (the virtual sharp, where it and the next straight side meet, shown dashed with a cross): a rounded rectangle's top edge gives its full width. Where there's no straight side to meet (a slot's round end), it's measured to the farthest point of the curve. Tap **Alt** after clicking the side to measure the flat part only (tangent point to tangent point), and again to go back. A snap point wins over the side under it: near an end, a midpoint or a crossing you get that point, as before. Horizontal doesn't offer an upright side, nor Vertical a level one.
   - **Diameter (D), Radius (R):** click a circle or round hole (or on an arc: a fillet, a slot end, the curve of a C), then click where the label goes. A click outside the circle gives a leader with the text beside it. A click inside puts the dimension across the circle. On a circle too small for its arrows (under 2.5 arrow lengths across), one arrow points in at the edge from outside instead. Tap **Alt** once (press and let go) to swap: one arrow from outside on a large circle, arrows on the circle on a small one. Tap it before you click the label position, and the preview shows the swap. Later, select the dimension and tap **Alt** or click **Arrow outside** on its toolbar; a tap while you drag it works too. Hold **Shift** while you place or drag the label to turn the dimension in steps of 45° around the centre. For a diameter, keep holding **Shift** and bring the label back in: past halfway to the centre a red dashed ring appears and the line holds its angle (only the distance follows the pointer); you can let go of Shift now, and resting on the centre for a moment locks the dimension line across the circle where it is (the status line at the bottom says what resting there will do; a ring at the centre turns blue once locked), and the text then goes on a leader from the centre. Let go of Shift to move the leader freely, or hold it for steps of 45°. To unlock, rest the pointer on the centre again for a moment (after moving away from it, so a shaky hand doesn't unlock it). Dragging the label of such a diameter later works the same way. The label position snaps too.
   - **Angle (G):** click two straight lines, then click where the arc goes. The side you click on picks which of the four angles is measured (for example 45° or its supplement, 135°). Click across the corner from both lines for the angle the long way round: 270° outside a 90° corner. **A line's angle from horizontal or vertical:** click one line, then move into empty space and click there instead of on a second line. The corner is the end of the line you move towards. Move out from it sideways and the reference is horizontal; move up or down and it's vertical (it switches only once you're clearly past the diagonal, so it doesn't flicker there). Where you click picks which angle (for example 20° or 160°); the dimension's arc goes there, and the preview shows it before you click. A level line is measured from vertical (90°), an upright one from horizontal. **Click an arc** (a rounded corner, a fillet, part of a slot) for the angle it turns through, from its centre to its two ends, then click where the dimension's arc goes. Long arcs saved as several pieces count as one. The lines from its centre to its ends split the view in two: click on the arc's side for the arc's angle, or on the open side for the rest of the turn (a C shape's gap, or 270° outside a rounded corner). Either way the dimension sits centred on that side, at the distance you click. Arcs over 180° work too (a C shape's 320°); only an exact half circle has no angle. **Three points:** click an end or a corner (even where it meets a line), then the vertex, then the other end, then where the arc goes. All three snap, and for the vertex, hovering an arc snaps to its centre.
   - **Note (L):** click where the arrow points, then where the text goes, and type the note. Hold **Shift** while you place or drag either end to turn the leader in steps of 45°. **Shift+Enter** starts a new line; **Enter** finishes. Hold **Alt** for the first click to place text alone, with no leader: the click is where the text starts. Tick **Box round the text** in the editor to draw a box fitted to the text; a leader then meets the side of the box.
   - **Overall size (O):** click an outline: one letter of a text, a hole, the edge of a part, even inside a group. Click inside a shape, off its lines, for the outline around the pointer. Hold **Shift** for the whole object or group instead. The outline (or object) that will be sized is highlighted. Its width is added above it and its height on its left (only the width for a horizontal line, only the height for a vertical one), offset from the part by **Overall offset**, so both values read on the outside. Changing that field moves them, until you drag their line to a place of your own. Clicking an outline that already has them adds nothing (a deleted one comes back). **A turned part** is measured along its turn instead: a shape turned in LightBurn (a rectangle, an ellipse, a text, a path; the project keeps the turn with each shape) along its own axes, a text letter along its baseline, and any other part along the slant that more than half the length of its straight edges runs at (or square to it): the box shown turns with it, and the width and height are aligned dimensions (they don't follow Overall offset). Hover a straight edge to measure along that edge, for a part with no main direction, or to measure along a chamfer; a level or upright edge gives the usual width and height. Tap **Alt** to measure square to the page instead, even for a turned part (the box shown stays level); tap it again to go back. The status line says which is on.
   - While you place a dimension it's shown faded, so you can see the result before the last click. Scroll to zoom and drag to pan (with any button). **Esc** (or a right-click without dragging) cancels the current pick (press it again to go back to Select, and again to clear the selection; one more right-click then takes up the last tool again, as Rhino repeats the last command), **Ctrl+Z** undoes, **Ctrl+Y** redoes (on a Mac **⌘Z** and **⇧⌘Z**, and the page names the Mac keys there) and **F** fits the view.
3. **Change a dimension in Select mode (S, or Esc).** Hover over a dimension and click it. Handles appear, with a small **Edit text / Delete** toolbar beside it:
   - Drag a handle to move it: the end points (they snap), the dimension line or arc, or the text. Text moved past the end of a dimension line takes the line with it.
   - Double-click the dimension, press **Enter** or click **Edit text** to change its text. `<>` stands for the measured value, so `4× <> THRU` shows `4× Ø6.0 THRU`. Clear it (or leave just `<>`) to go back to the plain measurement. **Shift+Enter** gives a second line; **Esc** cancels the edit. For a linear or angle dimension the editor also sets the text's direction (**Aligned** with the line, **Horizontal**, or **Perp.**, across it) and place (**Above** the line or **Inline**, in a break in it), and for a linear one where text too wide for it goes (**Fit**: **Between** the extension lines, or **Out** past either end; the arrows show which), for that dimension alone; **Style** follows the style.
   - **Delete** removes it (Ctrl+Z brings it back).
   - A selected note also shows **Leader** and **Box**: they add or take away its leader and its box.
4. **Hold Shift and click Send to LightBurn** (top right). Keep holding Shift for a moment. In LightBurn, a click without Shift is refused, because the import would centre the dimensions on the bed. **LightBurn 2.3** can keep a file's coordinates without Shift: the first time you click Send without Shift, the page shows how to tick **Keep the file's coordinates** for this tool in **Web Tools > Manage Web Tools > Advanced**; once that's ticked, a plain click sends (Shift still works). The page knows 2.3 from LightBurn's browser and remembers the choice; LightBurn 2.2 and MillMage work as before. In an ordinary browser the button reads **Download .lbrn2**: it saves the file, which you then import in LightBurn with Shift held.
   - **Send only adds.** It never changes or removes anything already in LightBurn: a dimension you change here arrives as a new copy, on top of the old one.
   - **With dimensions from the file,** Send leaves out the ones that are already in LightBurn and unchanged: only new and changed ones are sent. A dimension you changed or deleted here is still in LightBurn in its old form: the status bar says how many, so you can delete the old ones there (they're groups on the dimensions' layer). Changing the style counts as changing all of them.
5. **PDF** saves a drawing to print or send: the part, its dimensions and, if Title block is on, the title block, at the largest standard scale that fits the page. Hover the button to see the page and scale. Without it, the drawing goes inside a plain frame on the paper size chosen in the Title block panel's PDF group (A4 by default), turned whichever way gives the larger scale. It's saved through a Save dialog where the browser has one (LightBurn, Chrome, Edge); otherwise it's downloaded. PDFs come in **Colour** (the part and the dimensions in their layers' colours, as LightBurn shows them; very light colours such as yellow are darkened to show on white paper; the frame and title block stay black) or **Black only** (for black-only printers, where colours print as faint greys). The ▾ beside PDF saves the other way in one click, and the PDF button saves that way from then on; the same choice, with the paper size, is in the Title block panel's PDF group, which works with the title block on or off. The choice is remembered.

### Snaps

The bar at the bottom works like Rhino's object snaps. A red square and a label show the snap a click will take. (**Alt** is **Option ⌥** on a Mac.) The **Snaps** switch at its left turns them all off or on; holding **Alt** flips them while you click (a free point when they are on, a snap when they are off). Your choices are remembered.

| Snap | Snaps to | On by default |
| --- | --- | --- |
| End | Ends of open lines and curves, and corners (any node next to a straight segment) | yes |
| Near | Any point on a line or curve. Used only when no other snap is in reach. | no |
| Mid | Midpoints of straight segments and of arcs | yes |
| Centre | Centres of circles, arcs, rectangles, polygons, stars and ellipses. Hovering a circle's or arc's outline also gives its centre, when no point is closer. | yes |
| Cross | Where two lines or curves cross (not where they simply join), and where they would cross if extended (see Tracking below) | yes |
| Perp. | Second point only: the foot of the perpendicular from the first point to a line or curve | yes |
| Tangent | Second point only: the tangent point from the first point to a circle, arc or curve | yes |
| Quad | 0°, 90°, 180° and 270° points of circles, ellipses and arcs (only those on the arc). In **Horizontal** and **Vertical** (and when dragging an end of one), also the leftmost and rightmost point (for Vertical, the lowest and highest) of any curve, where it turns back: a turned ellipse, a spline's bulge. Shown as **Extreme** | yes |
| Node | Smooth nodes where two Bezier segments meet (traced or imported curves) | no |

**Tracking:** rest the pointer on an end for a moment and a small blue cross marks it. Its line (or the tangent of its curve) now carries on past the end: where it would meet another tracked line, or a line or curve of the drawing, snaps as Cross, with the lines shown dashed. This also finds the sharp corner a rounded rectangle would have: rest on the ends of its two straight sides. A corner tracks both of its sides. The last three ends are kept; a pick or Esc clears them. **Horizontal and Vertical** also track the level (or upright) line through their first point, so the second point snaps as Cross wherever anything crosses that line: the far edge straight across from a hole, say. Dragging an end of such a dimension tracks the line through its other end. **Chains:** after the second point, click another point in line (a Cross on the dashed line, either side) instead of placing the dimension, and it joins the chain; add as many as you like. The next click elsewhere places them all on one dimension line, one dimension between each pair of neighbouring points, with arrows at every joint. Short pieces keep their arrows inside (down to 1.2 arrow lengths), a value that would overlap the one before it moves to a second row on the side away from the part, and the chain goes inline (with Text place Inline) only if every value fits on the line between its arrows; otherwise the whole chain sits above. Where two dimensions on one dimension line meet at the same point, the extension line there (and a tick or dot) is drawn once, so it's cut once; arrows at a joint point apart, so both stay. Move a piece off the line and it gets its own extension lines back. While a chain has more than two points, Esc or a right-click takes back the last one. **Aligned** works the same way once its two points are picked: the dashed line runs through both (on past either end), anything crossing it snaps as Cross, and further points on it join the chain. **Baseline:** tap Alt while placing a Horizontal, Vertical or Aligned dimension to measure every point from the first one picked instead: one dimension each, the nearest on the line you click and each further one a row out, away from the part (rows 2 text heights + 2 mm apart). Tap Alt again for a chain; the choice stays for the next ones. (With a rounded side picked, Alt first switches it between its corners and flat only.) The extension line at the first point is drawn once, by the row furthest out (the inner rows keep their arrowheads or ticks on it), so it's cut once; move a row away and it gets its own line back. With fixed-length extension lines (Architectural) each row keeps its own, as those don't reach the inner rows.

The nearest snap within 10 screen pixels wins. Arcs are recognised in Bezier segments that are circular (rounded rectangle corners, slots, fillets), and their centre and midpoint are exact. A circle written as many short straight lines (16 or more, evenly spaced or not, as DXF and SVG exports often do) counts as a circle, its size taken from the points farthest out; a hexagon or octagon stays a polygon.

**Text snaps like any shape, with no need to convert it to path.** The page uses the outline of the letters that LightBurn saves with each text. Text that has never been saved in LightBurn (from another program) has no outline: it isn't shown, and the status bar counts it.

The dimensions use the coordinates in the saved file. If you move the part after saving, save again and reopen it here.

### Title block (frame and title block)

Click **Title block** at the top. It turns the title block on and opens its panel beside the drawing; click the button again (or ✕) to close the panel, and use the panel's switch to turn the title block off. The button is lit while the title block is on. The page then shows a drawing frame at the page size you choose, with a title block in it, placed around the part at the largest standard scale that fits (10:1 … 1:1 … 1:100). The scale is written in the block.

- **Template:** Classic (bottom right), Strip (full width along the bottom) or Simple (small), each shown as a small picture.
- **Paper:** A4, A3 or Letter, landscape or portrait. The line under the paper buttons gives the scale that results.
- **Fields:** part name, material, thickness, quantity, scale, units, drawn by, date, revision, tolerance, file name, company, logo and notes. Untick a field to leave it out; the rest of its row closes up.
- **Filled in from the project:**
  - Part name and file name come from the file's name.
  - Notes are the project's notes (Window > Notes in LightBurn).
  - Material and thickness come from the layers assigned from the **Material Library**. The default is the cut layer that runs last. The drop-down lists every linked layer, and you can type over the name.
  - If no layer gives a thickness, the project's material height is used, when it's set.
  - These fields are marked "from file". You can change any of them.
- **Quantity** starts at 1 and **Date** at today. **Logo:** a PNG or JPEG under 1.5 MB, with a button to remove it.
- **Remembered for next time:** whether the title block is on, the template, paper, the fields you left out, company, logo, drawn by and tolerance. The Units field always shows the units the dimensions are in.
- **Also send it to LightBurn** adds the frame and title block to the file, as one more group on the dimensions' layer. The part keeps its true size, so at 1:2 the frame is twice the paper size. The frame may reach past the edge of your bed; it's on a tool layer, so it isn't cut.
- The logo shows on the page only. LightBurn only accepts images on C layers, and the frame is on a tool layer, so the logo isn't sent.

### Styles

The built-in styles are **ISO (decimal point)** (the page starts in it: ISO 129 as AS 1100 and BS 8888 write it, 3.5 mm text along the line and above it, 30° arrows, extension lines 2 mm off the part and 2 mm past the line, `12.5`, no trailing zeros), **ISO (decimal comma)** (ISO 129-1: 3.5 mm text along the line and just above it, 30° arrows, `12,5`, no zeros that say nothing), **ASME (mm)** (ASME Y14.5: 3 mm level text in a break in the line, `12.5`, no trailing zeros), **ASME (inches)** (ASME Y14.5 inch drawings: 1/8" level text in a break in the line, 3 decimals with no zero before the point, `.500`; a first visit starts in it when LightBurn's web tool entry asks for inches), **Woodwork (fractions)** (inches to 1/16", with ", the same sizes as ASME (inches)), **Ticks** (metric building drawings: 45° ticks, 3.5 mm text, whole mm, the dimension line running on past the extension lines), **Small, for engraving** (3 mm text, dots), **Architectural** (US plans: 1/8" ticks and text, the dimension line running on past the extension lines, extension lines of one length clear of the drawing, feet and inches to 1/16"; **Round to** 1/4" for whole rooms), and **HO**, **N** and **O model plans** (scale feet and inches at 1:87.1, 1:160 and 1:48, to the inch, with ticks). Built-in styles never change: change a field and the list shows, for example, **ISO (decimal point) (changed)**; **Save as new…** keeps it as a style of your own, under **My styles**, where you can rename, update or delete it. Your styles are kept in this browser. Opening a project with dimensions from this tool takes on their style; if it isn't one of the list, the list says **From this project**.

**Share…** gives a link to the style in the fields (name it first): anyone who opens it sees the style on the example part and can **Add to My styles** or **Just try it**. The link holds the style's settings only, nothing from your drawing; a link to a style you already have says so. Inside LightBurn or MillMage, a link you click opens your usual browser, which keeps its own styles: copy the link and use **Add from a link…** in the panel instead. A link made by a newer Dimit adds what this one knows and says what it left out. Posted in a forum (Discourse) or a chat app, the link shows a card: the style's name, what it is, and a small picture of the example part in the style.

At the top of the Style panel, **Example part** shows the example part with one of each kind of dimension in the style you're editing, and changes as you change it (as Rhino shows an annotation style). It's open while your drawing has no dimensions yet; before you open a project, the example is drawn large in the drawing area instead.

**Layer**, **Arrows** and **Text** are on the style row, not in the style: they go with the project.

**Scale all sizes**, at the bottom of the panel, makes every size in the style bigger or smaller at once (×½, ×¾, ×1½, ×2, or a factor you type): text, arrows, gaps, overshoot, run on, extension lines and offsets. The numbers the dimensions show don't change.

| Field | What it sets | Default | Range |
| --- | --- | --- | --- |
| Units | mm or inches for the numbers on the dimensions and for the style's lengths (see **Units** below) | mm | |
| Layer | The layer the dimensions (and a sent title block) go on: T1, T2 or C00–C29. The swatch shows its LightBurn colour. | T1 | |
| Arrows | The layer the arrowheads, dots and ticks go on: **Same** (the dimensions' layer) or a layer of their own. A C layer is sent as a Fill layer, so engraving fills the arrowheads; each dimension stays one group | Same | |
| Text | The layer the text goes on, the same way: on a Fill layer of its own it engraves filled while the lines are scored | Same | |
| Font | Any font name. LightBurn uses it if it's installed; otherwise LightBurn's default font. The PDF always uses Helvetica. | Arial | |
| Text size | Height of the text (the font size) | 5 mm | 0.5–100 mm |
| Text gap | Space between the text and the dimension line (or a diameter's line inside its circle). Empty: automatic, 0.3 × the text size + 0.5 mm (the field shows it) | automatic (2 mm) | 0–50 mm |
| Written as | Inches only: **Decimals** (`3.938`), **Fractions** (`3 15/16`) or **Feet and inches** (`24'-3 1/2"`; under a foot `0'-5"`) | Decimals | |
| Decimals | Decimal places on lengths (decimals only) | 1 | 0–4 |
| Round to | Decimal lengths rounded to a step in the shown units before they're written: 0.05, 0.1, 0.25, 0.5, 1, 5 or 10 (12.37 to 0.5 shows 12.5; with 1 decimal, 50 shows 50.0). Angles aren't rounded | off | |
| Angle decimals | Decimal places on angles (always decimal degrees) | 1 | 0–4 |
| Decimal mark | **Point** (`12.5`) or **Comma** (`12,5`), on lengths and angles | point | |
| Zeros | Zeros that say nothing left out: **Keep all** (`0.50`), **No leading zero** (`.50`, ASME inches), **No trailing zeros** (`0.5`, `12`: ASME and ISO mm), **Neither** (`.5`) | keep all | |
| Round to | Fractions and feet and inches: the nearest 1", 1/2" … 1/64" (fractions reduced: 8/16 shows as 1/2) | 1/16" | |
| Unit mark | After each number: none, `"` or ` in` for inches, ` mm` for mm. Feet and inches always show `'` and `"`. Plain ASCII marks, which every font has | none | |
| Model scale | The numbers show the full-size lengths the drawing stands for: full size (1:1), HO (1:87.1, 3.5 mm to the foot), N 1:160, O 1:48, S 1:64, OO 1:76.2 (4 mm to the foot), TT 1:120, Z 1:220, G 1:22.5, or Other… (1:0.01 to 1:10000; below 1, an enlarged drawing). Text size, arrows, gaps and offsets stay their real size on the material, and angles stay in degrees | 1:1 | |
| Text direction | Linear and angle dimensions' text: **Aligned** with the line, or **Horizontal** whatever the line's angle (level text moves clear of the line, on the side away from the part) | Aligned | |
| Text place | **Above** the line, or **Inline**: in the middle of the line, in a break in it. Aligned and Above is the ISO convention; Horizontal and Inline is ASME's | Above | |
| Too wide | Text wider than the space between the extension lines: **Move it outside** puts it just past the end on the right (or the top), with the dimension line running on under it, as a draughtsman would; **Keep it between** leaves it in the middle (an inline text then sits beside the line). A chain moves text out only at its two ends; between neighbours it keeps the second row. A dimension's own **Fit** in its text editor (Between, or Out past either end) overrides this; dragging the text puts it where you drop it | Move it outside | |
| Arrowhead | Arrow, dot, tick, short, open, thin, thinner or none (the picture beside it shows the choice) | arrow | |
| Arrow length | Length of an arrowhead (or the size of a dot or tick) | 3 mm | 0–50 mm |
| Gap | Space between the part and the start of the extension lines | 2 mm | 0–50 mm |
| Overshoot | How far extension lines go past the dimension line | 2 mm | 0–50 mm |
| Run on | How far the dimension line runs on past each extension line, as architectural drawings do (usually with ticks) | 0 | 0–50 mm |
| Ext. line length | Extension lines all this long, ending at the overshoot, so they stop clear of the drawing (architectural drawings). 0: from the gap to the part. One that would reach the part stops at the gap as usual. Read back from a project, the dimension's point is found on the part along its extension line | 0 | 0–100 mm |
| Note arrow | The arrowhead at the end of a note's leader: **As dimensions** (the Arrowhead above) or any of the others, e.g. a dot for a note pointing at a face | as dimensions | |
| Landing | The short level line a leader ends in, beside its text (notes, and diameters and radii outside). Empty: as long as the text is tall; 0: none, the leader ends at the text | automatic (5 mm) | 0–100 mm |
| Overall offset | Distance of **Size** dimensions from the part; a Size dimension you've dragged keeps its place | 5 mm | 0–1000 mm |
| Centre mark | On diameters and radii: **None**, **Cross** (a small cross at the centre), or **Cross and lines** (the cross's lines also run on across the circle and past it). Left out on a circle smaller than the cross | Cross | |
| Mark size | How far each arm of the cross reaches from the centre | 2.5 mm | 0–100 mm |

The ranges are given in mm; in inches they're the same lengths. Every field applies to all the dimensions at once, and the page remembers them for next time.

## What it makes

- Each dimension is a **group** of lines, arcs, closed arrowheads and editable text, so you can move or delete it as one in LightBurn.
- **A tag in its Power Scale.** Each group's Power Scale (Shape Properties) is set just under 100%, between 99.0001 and 99.3152, and a sent title block's to 99.9999. That number is how the tool finds its dimensions again in a saved project: it says only what the drawing can't show (the kind of dimension, the units and, for those with extension lines, the gap to the part); the rest is read from the lines and the text, including the number format, the model scale, the centre marks and where text that didn't fit went. On a tool layer (T1, the default) Power Scale does nothing; on a cut or engrave layer it's less than 1% below full power. Leave it as it is if you want the dimensions to open as dimensions again; changing it turns that one back into plain drawing.
- **Layer:** T1 by default, so dimensions are never cut or engraved unless you enable that layer. Any C-layer or T2 can be chosen.
- **Style:** text 5 mm Arial, 1 decimal, 3 mm arrows, a 2 mm gap to the part, 2 mm overshoot, Size dimensions 5 mm from the part, a centre cross on diameters and radii, and text that doesn't fit moved outside. All of these can be changed, and the page remembers your style.
- **Units:** mm or inches (`80.0`, `Ø8.0`, `R6.0`, or `3.150`, `Ø0.315`, `R0.236`; with a unit mark if you choose one), inches also as fractions (`3 15/16"`) or feet and inches (`24'-3"`), at full size or a model scale, and degrees for angles (`45.0°`). Choose with **Units** in the Style panel (**Edit styles…**), or pick a style that uses them. Switching converts the style's lengths (text size, arrow, gap, overshoot, offset) and sets 3 decimals for inches or 1 for mm. The drawing itself doesn't change: LightBurn files are always in mm.
  - The choice is remembered. A LightBurn project file doesn't say which units LightBurn shows, so on a first visit the tool starts in mm, unless the web tool entry's **User agent suffix** (Web Tools > Manage User Tools) contains `units=in`.

## Privacy

Your files never leave your computer. Everything happens in the page, in your browser: the project you open is read there, and the file you send goes straight from the page to LightBurn or MillMage (or to your Downloads folder in an ordinary browser). Only the page itself comes from the website. It uploads nothing, makes no other network requests, and has no analytics or cookies.

The browser remembers your style, your own styles, snap settings and title block (including its logo) on your computer, for next time. Clearing the site's data in your browser removes them.

## Files

| File | What it is |
| --- | --- |
| `index.html`, `app.js` | The page: loading, drawing, the snap bar, picking, hand-off. |
| `read.js` | Reads one page of a saved `.lbrn2` or MillMage `.mage` (by default the page that was showing; `pages` lists them) into geometry in project coordinates: rects, ellipses, polygons, stars, paths (lines, Beziers, shared lists), groups, text outlines and bitmap frames. Finds snap points, circles and arcs; `findSnap` picks the object snap under the pointer. Also reads the project's notes, material height and Material Library links (`info`). |
| `share.js` | Style links: packs a named style (what differs from the base settings in `styles.js`) into the code of a `/s/<code>` link and back, and describes a style in one line. |
| `svg.js` | Reads the SVG that LightBurn 2.3's Send Design to Web Tool hands the page (LightBurn's coordinates with y negated; layers as colours) into an equivalent `.lbrn2`, so `read.js` reads it like a saved project. |
| `recognise.js` | Finds the dimensions this tool sent in a saved project (by the tag in their groups' Power Scale), reads each one back from its lines and text, and keeps it only if drawing it again gives the same group within 0.01 mm. |
| `tool.js` | Turns the list of dimensions (the hidden `dims` field) into the `.lbrn2` file (`makeFile`), and gives each dimension's handles (`grips`, `moveGrip`). |
| `print.js` | The PDF sheet: places the part, the dimensions, the frame, the title block and the logo on the page at the sheet's scale. |
| `pdf.js` | A small vector PDF writer (one page; lines, Beziers, Helvetica text, JPEG images; no dependencies). |
| `icons.js` | The toolbar, snap, style and button pictures (line drawings on a 32 × 32 grid). |
| `favicon.svg`, `apple-touch-icon.png` | The page's icon: a part with a dimension above it, in the LightBurn tool layer's orange. |
| `help.js`, `help.html` | The step-by-step help: picture cards shown in the Help window and on a page of their own. |
| `styles.js` | The named styles: the built-in ones, the user's own (kept in the browser), and matching the fields to a style. |
| `titleblock.js` | The drawing sheet: page sizes, title block templates and fields, the scale, and the layout used by the page and the file. |
| `sample-part.js` | The demo part, loaded from the link in Help. |
| `lib/` | The library that writes and checks `.lbrn2` files. |
| `worker/index.js`, `worker/card.js` | The only server code: for a style link (`/s/<code>`), a small page with the card's title, description and picture for forums and chat apps, which then opens Dimit with the style offered; and the picture itself (`/s/<code>.png`), the example part drawn in the style by the page's own code. Nothing is stored: the style is in the link. |
| `worker/resvg/` | [resvg-wasm](https://github.com/yisibl/resvg-js) 2.6.2, which turns the card's SVG into a PNG (MPL-2.0, `LICENSE-MPL-2.0.txt`). |
| `worker/fonts/` | [Arimo](https://github.com/googlefonts/Arimo), the card's font (SIL Open Font License, `OFL.txt`). |
| `wrangler.jsonc`, `.assetsignore` | Hosting: Cloudflare serves the files that `.assetsignore` allows, at dimit.digitools.nz; the Worker runs first only for `/s/*`. |

## Develop

Serve the folder with any static web server (ES modules don't load from `file://`), for example `npx serve .`, and add its address in LightBurn under Web Tools > Manage User Tools. Only style links' cards need the Worker: `npx wrangler dev` serves the page and the Worker together.

Pushing to `main` deploys automatically with Cloudflare Workers Builds (deploy command `npx wrangler deploy`). A new page file must also be added to `.assetsignore`, or it won't be served.

## Device origin

A project saved for a laser whose origin isn't at the front left (back left, front right or back right) is shown mirrored in LightBurn, with its text upright. The page shows it the same way, and sends the dimensions so they land as you placed them, their text the right way up and on the right side of each line. LightBurn turns a project round when it opens it with a device whose origin is in another corner than the one it was saved for, so the file no longer matches what it shows: save the project in LightBurn first, then open it here. The page says so when it opens a project saved for such a device (it can't see which device LightBurn has selected).

## MillMage

MillMage 1.0 runs the tool from its Web Tools menu, as LightBurn does. Send works the same way: hold **Shift** so the dimensions keep their position (without it they're centred). They keep their layer (T1 by default, a tool layer in MillMage too) and aren't part of any operation, so they're never machined. MillMage imports at once, without asking Import or Open. MillMage keeps the tag too: save the project, open it here again, and the dimensions come back as dimensions.

The page can't tell which program it's running in, so the wording follows the project you open: a `.mage` file says MillMage, anything else (including the demo) says LightBurn. 3D relief models in a `.mage` aren't drawn.

## Not yet

- Arc length, ordinate and rotated dimensions; centre marks.
- Leaders with more than one bend.
- Tolerances, prefixes and suffixes as a style (use the text, e.g. `<> ±0.1`).
- Snapping to bitmap frames.
- Text that doesn't fit between short extension lines (the arrows flip outside, but the text stays centred).
- PDF text uses Helvetica, whatever the font setting; characters outside Western European (Windows-1252) print as `?`. Text from the part (LightBurn text outlines) prints as outlines.
- QR codes, barcodes and other special shapes are drawn from their saved outline when there is one; otherwise they're skipped and listed in the status bar.

## Licence

MIT. See [LICENSE](LICENSE). The files in `worker/resvg/` (MPL-2.0) and `worker/fonts/` (OFL-1.1) keep their own licences.
