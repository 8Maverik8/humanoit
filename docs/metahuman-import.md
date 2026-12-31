# Import a MetaHuman character

Humanoit opens the body, face, hair and clothing of an editable MetaHuman Character package (`.mhpkg`) as a new project. If you cancel the import, your current project stays open. Humanoit does not bundle MetaHuman packages.

## What you need

- Your own `.mhpkg` file of one editable character. The limit is 1 GiB when your browser reports at least 8 GB of device memory. Otherwise it is 256 MB, including when your browser does not report device memory. Assembled characters, clothing packages and packages with several characters are refused.
- Body, face and map data must be uncompressed. The editor cannot decode Oodle blocks. If it encounters compressed data while importing, it stops before opening a project.
- Use a file you have permission to import. Review the [asset notices](../LICENSES.md#local-inputs) before sharing the result.

## Import

1. Choose **Import file** in the menu and pick the `.mhpkg` file.
2. For a package with maps, Companion may ask for the map layout in a window titled **Open older project**. If you decline, or the maps cannot be converted, the character opens without them.
3. The character opens as a new project. Its hairstyle is then added, which **Skip hair** leaves out, and its clothing is fitted and put on, which **Skip clothing** leaves out. A short summary says what was carried over and what was not. **Cancel** works until the character starts to open.

## What is carried over

| Part | How |
| --- | --- |
| Body | From the body state of the file. The surface and joints are kept. For a character with its own body controls, new controls are estimated from the surface. |
| Face | From the face state of the file, with its detail strength, head scale and surface relief. The head can differ from Creator by a few millimetres. Humanoit calculates the neck transition. |
| Eyes | Each eye keeps its own settings, drawn with Humanoit's iris and sclera maps. Turning off **Custom sclera tint** lets the tint follow the skin. If the file supplies a tint without a switch, Humanoit uses that tint. |
| Maps | The color and normal maps of the face and body which the file holds. On Humanoit's own body they are converted to its layout at 4096 pixels, which makes the project file larger. |
| Clothing | Up to 16 items which are stored in the file, with up to 12 maps in all. Each garment keeps its own skin weights and the look of its author. One **Undo** takes all of them off. |
| Hair | The strands of the selected hairstyle, with their authored lengths and widths, when the hairstyle, its binding and the head it was made on are all stored in the file. They are placed on the head of the character and move with its skin. Up to 200,000 strands and about 4.19 million points, guide strands counted among the points; a larger hairstyle is left out, not thinned. |

Clothing must be present in the package and uncompressed. When the package contains several instances, Humanoit fits only the outfit of a unique `DefaultInstance`. Without a unique default, export a package with a single instance. Clothing that refers only to external library files is unavailable. The [garment limits](garment-fit.md#stored-maps-and-the-look-of-the-author) apply. Save a project to keep the outfit. Hide or remove these layers before model export.

The hairstyle follows the same choice of instance as the clothing, and its data must be uncompressed too. A hairstyle from Epic's own content is only a reference and is not in the file. A hairstyle is also left out when more than one is selected, when a variation of it is selected, when the selection cannot be read completely, when its head file holds several meshes, or when at least half of its strands start more than 2 mm from the head it was made on. Strands which start further out, as in a ponytail, are imported, and the summary gives the number of those more than 5 mm away. Closing the window while the hair is added leaves out the clothing too.

Imported hair has one color for all strands. Set it with **Color** under **Imported strands** in **Hair**. Brows keep their own color, set under **Brows & lashes**. The color and material of the package, hair cards, guide strands and physics settings are not used. There are no gloss controls for it, and spot and point lamps do not light it, as with Humanoit's own hair. **Remove** in **Hair** takes it off. A model cannot be exported while **Show hair** is on and no headwear covers the imported hair: turn off **Show hair**, remove the hair, or save the project. The **Anime face rig** hides imported hair on screen but does not lift this limit. No model file contains the strands, and an assembly of a project with imported hair has no editable project in it. The project keeps the hair with its package origin for the export notice; check the rights before sharing.

The importer skips brows, lashes, beard, makeup, and the mouth and skin materials. A body without a finished color map keeps Humanoit's own body skin, whose tone can differ from the face.

The project keeps the converted body, face, maps and clothing. Check the rights to clothing and maps before sharing the project. Body and face attachments retain their package origin for export notices, even if the editor converted the map layout. A later fit keeps the origin on the face unless you fit a new head, and on the body when you keep its mesh or joints. A kept mesh includes the face, so the body then also takes the origin of the face. The project does not keep the `.mhpkg` file or the summary. Keep your original file if you want to import it again.
