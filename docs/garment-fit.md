# Garment measurements

A cutter reads the evaluated model and its body. Supply only the measurements
the character can provide. The [dress form](../scripts/clothing-cards/form.mjs)
shows a minimal example without character packages.

## Tapes

Put the waist and hip measurements on `model.tapes.waist` and
`model.tapes.hips`. Each tape has a circumference in centimetres (`cm`)
and ordered surface samples. A sample `[i,j,k,a,b,c]` describes the point
`a × positions[i] + b × positions[j] + c × positions[k]`, where each index
selects an XYZ vertex in metres. Use indices into the evaluated surface.

Measure the circumference on the shaped body. The same anchors follow the
pose. The cutter averages their heights in the fitting pose, while a
waistband uses their rest positions for pressure. The warm-up jacket and
track trousers use hip circumference for clearance.

## Head

Each engine maps [its own mesh](../src/epic/head-landmarks.js) to vertex
indices on `body.landmarks`. Pass them to `headFrame(positions,body.landmarks)`.
Left and right are the wearer's.
The cheeks define the lateral axis. The chin and forehead orient the frame.
Glasses also use the nose bridge and the eye, cheekbone, ear and hinge
on each side.

```js
const {forehead,chin,noseBridge,left,right}=body.landmarks
const {cheek,eyeOuter,cheekbone,earTop,hinge}=left
```

For the beanie supply a joint named `head` and `body.headRanges`, a list of
half-open vertex intervals `[start,end)` covering the crown and hat band.
Keep these bindings and tapes plain so fitting and motion workers can
receive them by structured clone.

## Garments with their own skin

A `projectGarment` may carry its own bone weights. It then moves by those
weights instead of by the nearest body surface.

The geometry is `version: 3` with exactly one part, a `skin` record and an
optional `wearer` record. `skin` names joints, their bind positions and the
weights of each vertex. It may name body vertices which the cloth covers.
They are not drawn while every region is opaque and none uses a sheer fabric
(sheer knit, silk hosiery or lace). Where the author sank the cloth into skin
which it covers, that skin shows once the cloth is made transparent. `wearer`
is the body its author made it on. With it the garment is refitted to a
character with the same vertices and skeleton. A wearer without a skin is
refused, and so is version 2. Version 1 is stored as before.

The refit moves cloth with the skin around it. Beside skin of another part of
the body, such as a wide skirt by the hands, cloth follows the nearest skin of
its own part. With none of that in reach, or far from all skin, it follows its
joints: it moves by the average movement of the skin on them, shifted, not
turned. Cloth farther than about 10 cm from the skin follows its joints more
than the skin near it. A narrow skirt can still fold or bunch visibly below the
hips on a body of another build, where the cloth passes from the skin of the
trunk to that of the thighs. Check such a garment on the target body.

A character which lacks a joint, or has another vertex count or skeleton than
the wearer, leaves the layer out and the panel names the reason.

The `wearer` record is the shape of a body. A `.garment.json` with one cannot
be saved, and the website keeps no outfit with one. Community presets take
neither record. Hide a garment with its own skin weights before exporting a
model. Visible weighted garments prevent model export.

The refit clears the skin in the rest pose only. A posed garment follows its
joints and nothing collides it with the body, so skin can show in wide poses
and layers can cross. The fitting room neither poses nor refits these
garments.

Humanoit 1.5.0 and older cannot open a project with such a garment.

## Missing data

Call `garmentSupport(body,model,item,engine)` before fitting a layer.
It returns a status and a reason. A missing package or mismatched project
uses the same response as foot contact. A missing measurement makes the
affected piece unsupported. The editor leaves the saved layer intact and
can still fit the other pieces.

Run `node --test tests/platform/garment-fit.test.mjs` to compare cuts after
reordering the dress form's vertices and joints and splitting its head.
