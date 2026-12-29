# Import a MetaHuman character

Humanoit opens the body, face and clothing of an editable MetaHuman Character package (`.mhpkg`) as a new project. The open project is not changed. Humanoit includes no Epic files.

## What you need

- Your own `.mhpkg` file of one editable character, up to 256 MB. Assembled characters, clothing packages and packages with several characters are refused.
- For compressed packages: the [Oodle library](packages.md#oodle-library) from your Unreal Engine installation, and the local dev server or a connected [Companion](companion.md#first-use) with its [permission](companion.md#permissions) to unpack.

## Import

1. Choose **Import file** in the menu and pick the `.mhpkg` file.
2. If Companion has not been allowed to unpack yet, choose **Allow unpacking**, then **Allow** on the Companion page. The same file is imported again.
3. For a package with maps, Companion may ask for the map layout in a window titled **Open older project**. If you decline, or the maps cannot be converted, the character opens without them.
4. The character opens as a new project. Its clothing is then fitted and put on, which **Skip clothing** leaves out. A short summary says what was carried over and what was not. **Cancel** works until the character starts to open.

## What is carried over

| Part | How |
| --- | --- |
| Body | From the body state of the file. The surface and joints are kept. For a character with its own body controls, new controls are estimated from the surface. |
| Face | From the face state of the file, with its detail strength, head scale and surface relief. The head can differ from Creator by a few millimetres. Humanoit calculates the neck transition. |
| Maps | The color and normal maps of the face and body which the file holds. On Humanoit's own body they are converted to its layout at 4096 pixels, which makes the project file larger. |
| Clothing | Up to 16 items which are stored in the file, with up to 12 maps in all. Each garment keeps its own skin weights and the look of its author. One **Undo** takes all of them off. |

Not carried over: hair, brows, lashes, beard, makeup, and the eye, mouth and skin materials. Epic's own clothing items are not in the file. A body without a finished color map keeps Humanoit's own body skin, whose tone can differ from the face.

The project keeps the converted body, face and maps, and the garments with their maps, so check their terms before you share it. It does not keep the `.mhpkg` file or the summary. Later versions of Humanoit can carry over more: import the file again to gain what they add.
