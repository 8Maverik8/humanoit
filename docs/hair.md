# Edit and reuse a hairstyle

Open **Hair → Hairstyle**. The hairstyle you are wearing is on top, with **Remove** beside it. Below it are two sections, [**Presets**](#presets) and then **Hairstyles**, each with the number of its tiles in the title. **Hairstyles** lists every style, 12 tiles to a page: your saved and recent styles, workspace files, packages, the built-in cuts and MetaHuman hair. Each tile names its catalog, if it has one. Narrow the list with **All / Women / Men**, **Catalog** and **Length**. A style whose type is not set shows only under **All**; one whose length is not known stays under every choice. **Catalog** offers only the catalogs which have a style, and is hidden while there is just one. **Create new** opens the generation screen, and **Import** opens a `.hair`, `.locks.json`, OBJ, GLB or `.hgr` file. Choose a style to wear it. **Edit hairstyle** opens the strand controls. If the hair covers the screen while you work, hold <kbd>Alt</kbd> and drag to orbit.

The built-in **Short side part**, **Crew cut**, **Buzz cut** and **Slicked back** work on any starter without extra packages. These are procedural designs with no research-only hair dependency. With MCP, call `humanoit_list_hairstyles` and pass the current revision as `expected` to `humanoit_apply_hairstyle`. The four IDs are `preset:sidePart`, `preset:crew`, `preset:buzz` and `preset:slickBack`.

## Catalogs and types

A catalog is a group of your own. Built-in styles start in **Humanoit** and MetaHuman hair in **MetaHuman**. **Catalog and type** in the menu of a tile changes where a style belongs and whether it is offered under **Women** or **Men**. To change several, choose **Select**, mark the tiles and choose **Catalog and type**; **Done** ends the selection. Recent styles and workspace files cannot be marked. A new catalog exists as long as a style is in it. **Save to library** asks for the catalog and type too. For built-in and MetaHuman styles the change needs a Projects folder.

With a catalog other than **Humanoit** chosen, the button beside the filter deletes it. **Delete catalog** keeps every hairstyle. **Delete catalog and its hairstyles** also deletes your own saved styles which are in it and in view; projects keep their copies, and built-in styles are never deleted. The **MetaHuman** catalog can be deleted only while its styles are loaded. While the Projects folder has not been read yet, built-in styles keep their catalog and type and no catalog can be deleted.

## Presets

A preset keeps your own variant of a style, such as another length or color. Wear a style, change it, then choose **Save preset** and give it a name. The button is at the top of the **Presets** section, which also stands on the **Edit hairstyle** screen. In **Hair → Brows & lashes** the section has **Save brows** and **Save lashes**. The style itself is never changed. Presets belong to styles in the library. Imported strands, such as the hair, brows and lashes of an imported character or an `.hgr` file, are put into it by their first preset: they appear as a style in the catalog **Imported**, which any character can wear. For other hair which is not in the library, such as Recent styles, workspace files and hair imported or generated as a hairstyle, the button is dimmed and the line under it says why. Where **Save to library** is offered, choose it first. Presets need a [Projects folder](library.md#presets).

The **Presets** section shows the presets of every style as tiles, newest first, each with its name and the name of its style. Choose a tile to wear the style with its changes, in one step which Undo returns. A preset chosen on the **Edit hairstyle** screen keeps you there, except one of MetaHuman hair. **Undo**, **Redo** and **Reset** keep the edit screen too. **Hair → Brows & lashes** has one **Presets** section for both, and each tile says whether it is for brows or lashes. Once there are more presets than fit on a page, filters narrow the list as they do for the styles; a preset follows the catalog, type and length of its style.

The way back is the tile of the style: a click on the worn style puts its own look back, also while a preset of it is worn or after edits. It is one step which Undo returns, and nothing happens when nothing differs.

| Style | A preset keeps | A click on the worn style gives |
| --- | --- | --- |
| Your saved hairstyles and packages | the whole recipe and the color | the style as saved |
| Built-in cuts | the whole recipe and the color | the default recipe in the color you wear now. A preset which differs only in color keeps it |
| MetaHuman and imported hair | **Length**, **Density**, **Thickness** and **Color** | the length, density, thickness and color of the file |
| MetaHuman and imported brows and lashes | **Thickness** and **Color** | the thickness and color of the file |
| Built-in brows | color, density, fill, length and softness | the defaults, in the starting brow color |
| Built-in lashes | every lash setting | the defaults |

The menu of a preset has **Rename** and **Delete**. Deleting a preset does not change any character. Deleting a hairstyle deletes its presets too. A preset has the picture taken when it was saved; without one it shows the picture of its style, and its color beside it. A dimmed tile cannot be worn and says why when you point at it: its style is not installed, too heavy, not supported or no longer available. A preset whose style is gone can still be renamed or deleted. Built-in brows take no presets while **Face fidelity** is on. Built-in lash shapes share their settings, and a color or thickness you set on MetaHuman strands stays when you change the style, so sometimes no preset is marked as worn.

## Wear MetaHuman hair, brows and lashes

MetaHuman hairstyles are part of the library in **Hair → Hairstyle**; choose **Catalog → MetaHuman** to see only them. Brows and lashes are in **Hair → Brows & lashes**, in the **Brows** and **Lashes** sections, next to [**Presets**](#presets). Brows and Lashes are each the same library: the worn style on top and every style below as a tile with its picture. **Tiles per page** below a list sets 12, 24 or 48 tiles for the hair library, brows and lashes alike. Humanoit reads the files and pictures from your own Unreal Engine, so set up the [MetaHuman shared look](packages.md#metahuman-shared-look) first. Choose a tile to wear the style. It fits any open character with the standard head, and Undo returns the previous one. The hair, brows and lashes of your own character arrive with the [MetaHuman import](metahuman-import.md).

Brows and lashes have catalogs like hairstyles, without a type: **Catalog**, **Select** and deleting a catalog work the same way, within their own section, except that deleting a catalog there always keeps the styles. The natural brows and the built-in lash shapes start in **Humanoit**, MetaHuman strands in **MetaHuman** and imported ones in **Imported**. While MetaHuman lashes are worn, choosing a Humanoit shape or **None** takes them off in one step which Undo returns. A rigged character keeps its lash shape.

To take hair off, choose **No hair**, or **Remove** beside the worn hairstyle. **Remove** beside worn brow strands returns the natural brows, and beside lashes leaves none. Settings of the worn style are under **Adjust**: **Length** (20–100 %), **Density** (50–200 %), **Thickness** and **Color** of MetaHuman hair, and for brows and lashes **Thickness** and **Color**, or the settings of the built-in forms. At 100 % of both **Length** and **Density** the hairstyle is the original one. Near the point limit not all hairs are added, and the editor says so. A new style brings its own color and shine and drops the length and density you set, while a color or thickness you set yourself on that slot stays. A dimmed tile cannot be worn: **Too heavy** styles have more strands than the editor loads, and **Not supported** ones are made for another head mesh. If a file of a style is missing from your folder, choosing it tells you which one. After installing the files, reload the page. The **Anime face rig** hides these strands. With that face, hidden brow or lash strands are named in a card of their own, where **Remove** takes them off. To load an `.hgr` file of your own, choose **Import** above the library of the hairstyle, brows or lashes. Such strands count as Epic material, so [some exports](metahuman-import.md#export) are refused while they are worn.

## Convert a wig mesh into strands

Hair Studio runs the [AnyHair v1.3.0 solver](../public/hair-solver/NOTICE.txt) in the browser for mesh conversions. The solver works locally without a Companion installation. Existing solved hairstyles keep their stored curves and lock IDs. To compare a fresh solve, work on a copy. Solving again replaces the guides and their edits.

## Reconstruct guide curves from reference views

The [reference guide workflow](../skills/humanoit-hair/references/photo.md#reconstruct-a-reference-hairstyle) uses the source checkout and a separately built local GroomLab core. It produces an editable .hair file. Import it under **Hair → Hairstyle → Library**. The browser and Companion can use the resulting design without the native solver.

For a layered style, trace the fringe, side sweeps and ends separately in both views. Inspect the fitted shape against the actual head and clothing. A shoulder can push a curl away from its original path. Ask an assistant with project access to check the affected locks with `humanoit_measure_hair_guides`.

## Match a front and side photo

1. In **Edit**, choose **Strands** and open **Photo overlay**. Use **Open photo** to choose a JPEG, PNG or WebP. If two views share a picture, choose **Left half** or **Right half**. Each half remembers its own alignment.
2. Set the camera first. Choose **Align points**. Click two recognizable points in the photo and the corresponding two points on the model, in the same order. For a front view, try the outside corners of the eyes. Use points far enough apart to make the alignment stable.
3. Set opacity near 50%. Hide and show the photo to check the hairline. Check where each crest sits relative to the eyes, then the angle at which the hair turns toward the temple. A matching outline can still hide a different comb direction.
4. Choose **Save front**. Turn to the other view, align its photo and choose **Save profile**. Click **Front** or **Profile** to recall that camera and overlay. The refresh icon updates a slot and × clears it. The photo stays in the current editor session. It does not enter the project, thumbnail, export or generation service.

When generating from a portrait, **Use portrait colors** appears during review if the solver has enough color information. It starts off. Toggle it to compare the suggested hair and root colors before applying. Some results also include an accent. Strong colored lighting can resemble a dye or root transition. Review the result under your character’s lights. See [Companion setup](companion.md#optional-models-and-solvers) for the local solver.

To reuse an existing look, apply a library hairstyle with **Detailed strands** before choosing **Create new**. In the new portrait’s review, enable **Use current finish**. This copies global strand thickness, gloss, shading, tip fullness, hairline softness and colors. Combine it with **Use portrait colors** to prefer the new photo’s pigment and root pattern. The new cut keeps its own curves, trim and motion. Hand-painted locks and group selections belong to the original curves.

## Match the size of a cut

1. Pause motion. In **Edit**, use **Section → All** and **Lock group → All guides**. With a strand-only style you can take a **Blend saves → Snapshot** before editing.
2. Face forward and leave a margin around the crown, sides and tips. In **Hair silhouette**, choose **Show mask** to see the visible strand paths without lighting. **Save mask PNG** produces a white-on-black image at viewport size. It excludes the photo, brush overlays and strand thickness.
3. Hide the mask and show the aligned photo. Choose **Fit silhouette → Match front box**. Drag a rectangle around the target hair from the top left to the bottom right. Release to adjust width, crown height and hanging ends together. Press Esc to cancel. Undo reverses the entire adjustment. The box estimates overall size and leaves individual waves for you to shape.
4. Recall **Profile** and adjust **Back depth** and **Forehead clearance**. Use **Lower width**, **Extend ends** and **Ends forward** to position waves over the shoulders. Drag to preview. On release the editor fits the strands against the character and returns the slider to zero. Each move adjusts the current shape.

Use Section and Lock group to restrict changes. [Fit files](../skills/humanoit-hair/references/workflow.md#resize-a-saved-cut) apply several adjustments at once. To create a new cut, open an [original lock recipe](../skills/humanoit-hair/references/author.md) with **Library → Import**, inspect the preview and choose **Apply hairstyle**.

## Combine two versions

For strand-only hair, use **Blend saves → Snapshot** before editing or **Open .hair** to load another version with the same source strands and terms. Select a lock group or section. **Protect** keeps a second group unchanged, even when selections overlap. Set **Blend amount** toward the source and choose **Apply blend**. The default moves guide paths. **Include local finish** also blends local thickness, root offsets and tint strength. The current palette, pins and trim remain. Recheck the result in both views. Snapshots last for the session and Undo reverses a blend.

## Isolate a lock

Paint with **Select** to pick the visible hair. Use **Single guide** for one lock or adjust **Radius** and **Brush depth** to include neighbors. Hold <kbd>Shift</kbd> to add to a selection. **Remove** subtracts guides. Name the selection in **Lock groups** and choose **Save group**. **Show selected guides** draws the paths over the character.

The current **Section** and **Lock group** both restrict which guides a brush can affect. If the brush appears inactive, check the count. To edit the whole style again, choose **All** and **All guides**. Saved groups can overlap. Updating or deleting a group leaves earlier edits in place.

| Goal | Control | Gesture |
| --- | --- | --- |
| Lift a crest or correct a slope | Sculpt | Start over the area and drag. The influence falls off toward the edge of the circle. |
| Change a part | Part | Start on the part. Drag right to spread the two sides, left to bring them together, or up to lift both. The effect fades along the locks. |
| Redirect a lock | Shape | Start on a visible strand and trace toward the tip. Turn the head to adjust depth from another view. |
| Remove a few stray hairs | Cut | Use a small radius and shallow cut depth. Click or sweep over the strays. |
| Cut an edge | Scissors | Draw a line through the ends and release to cut at the marks. |

**Through layers** includes hidden locks under the Sculpt or Part circle. Select the intended group first. Press <kbd>Esc</kbd> before releasing to cancel a gesture. Shape edits stay attached at the roots. The preview moves the guides and the editor fits the followers against the character on release.

## Tune the selected fibers

In **Refine locks**, stage the settings and choose **Apply**. Only adjusted fields replace mixed values. Use the × button to discard the pending change. **Clear** removes refinements on those guides.

- **Local thickness** scales individual fibers relative to the global width. Use it to fill a sparse fringe without adding strands. In Hybrid this changes the fine hairs. Coverage cards keep their existing fill.
- **Gather** moves followers closer to their guide. Negative values spread them. **Soften bends** smooths tight corners. **Stagger tips** shortens the ends by varying amounts, limited to a fifth of each strand. Earlier scissor cuts remain in effect.
- **Roots** paints a length offset relative to **Finish → Root length**. Zero restores the global length. For a group, **Apply to selection** sets the offset with a repeatable variation. The fill also reaches hidden guides. Tint, Untint and Pin can fill a selection using **Strength**.
- In **Roots**, enable **Trace root line** to draw across the hair where the dark color should be halfway through its transition. Follow the photo from one temple to the other. Use **Brush depth** to reach additional layers. On release, each guide takes the median length from the visible fibers you crossed, up to 120 mm. The trace is one undo step. Press <kbd>Esc</kbd> during a stroke to cancel.
- **Detailed strands** enables the root color controls. **Root blend** governs the length of the color transition. In Strands, **Hairline softness** controls how quickly each fiber becomes visible above the scalp, **Self-shadow** controls the darkening between layers and **Tip fullness** keeps thickness farther down the lock.
- **Edit → Finish → Adaptive viewport** reduces the triangles drawn in **Strands**. It starts on for dense, detailed imports made of individual fibers. The editor keeps up to 498,000 hair triangles during motion or a turn, then refines a stationary view to at most 298,000. The count below the display controls covers hair alone. Turn this off to inspect the original detail. Brushes, simulation, photos, library portraits and exports retain their original data. Saving the hairstyle keeps your choice.

Use Undo for a single action. After reopening a file, **Reset edits** can remove a category of changes from the selected guides. For example, choose **Shape, Sculpt and Part** to restore their shape while keeping color, trimming and pins. Resetting the whole category removes all those strokes in the selection. A new source solve replaces the guide assignments. Save a copy before solving again.

## Check motion

In **Motion**, choose a section and run **Shake test**. If short strands slip across the face, try **Balance pins**. This adds support near the head while leaving the ends free and preserving stronger pins. **Rest** stops the test and turns off wind. Check the shoulders in profile after changing the length or clothing. Changes to shape, cuts and pins can require a new hair bake.

## Save and find a copy

| Destination | How to use it |
| --- | --- |
| Current project | Save the project to keep the editable style with this character. The project includes its imported curves. |
| Hair library | Choose **Back to library → Save to library** to keep a named copy for other projects. It is stored [in the Projects folder](library.md), or in this browser where there never was a folder. A style which is already in the library can be saved as a [preset](#presets) instead, also right on the **Edit hairstyle** screen. |
| Editable file | Choose **Bake → Save editable style** for a `.hair` file. With a MetaHuman character open, use **Import file** or drop the file onto the viewport. Use Undo to return to the previous style. Keep any included terms with the file. |
| Workspace library | Choose **Bake → Workspace copy · ZIP**. Extract the `.hair` and `.jpg` together into the **Hairstyles** subfolder of your projects folder. The preview uses a neutral mannequin. Keep the filenames paired, for example `Hairstyles/Waves.hair` and `Hairstyles/Waves.jpg`. |

The local editor reads **Projects/Hairstyles**. Reopen the library after adding the first file. In the web editor, go to **Hair → Hairstyle** and select **Choose Projects folder** below the library. Select the folder that holds your projects, one level above **Hairstyles**. If the browser remembers the folder but needs permission, select **Allow access**. Use **Refresh workspace hairstyles** after adding files, even if the connected folder was empty.

A standalone `.hair` also works. Its optional JPEG must be at most 512,000 bytes. The editor loads each archive when you select it. Editing the character or saving a library copy leaves the workspace file untouched. Styles carry the hair settings. The receiving project retains its own lights and camera.

Use a current editor for files with saved groups and newer brush operations. Keep private or restricted hairstyles and thumbnails in your own workspace and follow the terms of the source assets.

## Export facial hair

Enable **Face fidelity** in **Hair → Brows & lashes**. Under **Hair output**, choose the representation for your destination. Keep a project save for the editable styling, strokes and pose.

| Hair output | GLB | Face textures |
| --- | --- | --- |
| Strands | Skinned ribbons for exposed hairs | Root and projected shaft maps |
| Hybrid | Selected 3D strands, raised brow hairs and lashes over the baked skin | All root masks, plus maps and a skin composite for the remaining strands |
| Bake onto skin | Hair color and roughness on the skin, with lashes kept as geometry | Maps plus an optional skin composite |
| Strands + maps | Skinned ribbons over the regular skin material | Maps plus an optional skin composite |
| None | Facial hair omitted | Skin maps only |

Choose **Export → Face textures** separately to obtain the PNGs. **Hair group** filters that export. The GLB bake covers all active groups except lashes. Use the regular skin with ribbons, or hide matching geometry when using the composite. Shaved follicles can leave root marks even at zero length. Set density to zero to remove them. A bake loses silhouette and parallax, especially beyond the selected projection reach. Lash cards remain cards when selected. OBJ carries posed geometry without the atlas or animation.

**Portable** selects **Hybrid**. This keeps a sample of raised and long hairs across the face, with four-sided tapered shafts for the retained brows. Hand-drawn guides stay in 3D. Keep these meshes with the matching Hybrid composite. The composite only paints the other shafts. All follicles still contribute to the root maps, and the ambient shadow uses the full groom. Export the GLB and maps at the same pose and hair settings. For flat brows and beard, choose **Bake onto skin**.

### Ambient occlusion under facial hair

In Realistic shading, the exported GLB includes the soft shadow beneath exposed brows, beard, mustache and peach fuzz, even when you keep the strands. **Root shadow** controls each layer. The bake estimates how much ambient light reaches the skin from the length, thickness, density and opacity of the posed hairs. This shadow stays on the fitted skin when the lighting changes. The receiving renderer handles directional shadows.

For **Face textures**, choose one linear ambient occlusion map.

- **OcclusionGroom** includes skin occlusion and the selected facial hair. Use it with the regular skin maps and ribbons or with **BaseColorGroom** and **RoughnessGroom** for a static surface.
- **Occlusion** contains the skin alone. Choose it if your renderer calculates shadowing from the hairs.

Connect the chosen map to the material’s ambient occlusion input. Multiplying it into base color or combining both maps will darken the skin twice. In a GLB the combined visibility uses the red channel of the packed material texture. Shaving removes the shaft shadow. Follicle marks and **Five o’clock shadow** are separate pigment controls and can remain after shaving.

**Rigged model** uses the current pose as its bind with body joints. Choose **Animation rig** for facial joints and optional expression shapes, or **Game-ready GLB** for a reduced skeleton with facial blendshapes. The roots use the fitted skin weights, and the shapes rotate paths with their supporting triangles. GLB materials approximate the studio lighting. Enable antialiasing for fine ribbons.

For a portable animation, Humanoit fits up to four joints per strand against the selected clip, sampling up to 256 frames. Without a clip it reuses expression and body poses from rig fitting. The GLB root's `extras.faceHair.motionFit` reports the sample source, count and peak anchor errors in millimetres before and after fitting those weights.

The exported motion can also animate extra `FaceRoot_` morph targets on the affected hair meshes. The selected motion takes priority. With only an **Expression mix**, Humanoit fits that clip. Keep the signed animation weights with the original clip. Leave them at zero for another clip and for expressions driven by hand. Each mesh uses up to 64 such targets. Its `extras.faceHair.corrections` reports the first target index, channel count and remaining sampled error of the corrected roots in bind space. The ordinary skin fit remains approximate in players that discard these channels. Check attachment between sampled keys and on new motion.

### Reattach facial hair in Three.js

For close shots, use the files from one **Local assembly** with an animation rig. Keep the exported vertex order. After loading `animation.glb` with GLTFLoader, call `enableFullSkin(gltf.scene)` first for a multi-weight export. Then use the matching bindings from the same assembly.

```js
import {attachFaceHair} from './three/face-attachments.js'

const bindings = await fetch('./FaceHair/animation/bindings.json').then(r => r.json())
const hair = attachFaceHair(gltf.scene, bindings)
function frame(seconds) {
  mixer.update(seconds)
  hair.update()
  renderer.render(scene, camera)
}
```

The helper moves each strand or eyelash card column with its deformed face triangle and preserves the initial root offset. It also follows expression morphs. Hybrid brows use the center of the four-sided shaft. For **Bake onto skin**, use `attachFaceHair(gltf.scene)` without fetching a file. The GLB carries the separate lash bindings. The helper updates positions on the CPU every frame, so check the cost with dense facial hair. Call `hair.dispose()` to restore the original geometry.

### Move curves into a grooming tool

1. Choose **Export → Facial hair curves** for a ZIP in the current pose. For both posed and neutral curves, build an animation rig and choose **Local assembly** with **Strands**, **Strands + maps** or **Hybrid**. Pair `FaceHair/character/` with `character.glb` and `FaceHair/animation/` with `animation.glb`. If the assembly contains `character.humanoit`, extract it to reopen the editable shape.
2. Import `groom.abc` as static curves in metres, Y up and +Z forward. Each point's width is a diameter. Hide the matching GLB meshes before rendering the complete curve set. With **Hybrid**, also replace the skin composite with the plain skin maps from **Face textures** so the projected hairs disappear. A fully shaved export has a follicle report without an Alembic file.
3. Read `bindings.json` before welding or reordering the GLB vertices. Each layer has a curve range, a group ID, material roughness and a list of roots. Match `groom_id` to `groomId`. Keep the original `id` together with the layer name across edits. The group IDs match the projected maps. UVs use the face tile with a bottom-left origin.
4. For animation, use each root's three zero-based `indices` and `weights` on the **Fitted body** position accessor. Compute the weighted position each frame and carry the strand in the triangle's local frame, preserving its initial root offset. Repeated indices indicate an edge. Use the supplied skinned GLB directly if the receiving tool cannot bind curves.
5. If an importer drops the custom color fields, read `rgba.f32` in Alembic point order. Each point has four little-endian 32-bit floats for linear RGB and straight opacity. Use `firstPoint` and `pointsPerCurve` to locate each layer's samples.
