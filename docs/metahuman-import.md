# Import a MetaHuman character

A `.mhpkg` file holds an editable MetaHuman character. Humanoit opens it as a new project with its body, face, skin, eyes, mouth, hair, brows, lashes and clothing. The open project is not changed. Humanoit includes no Epic files. It reads your package and, if you set it up, files from your own Unreal Engine.

## What you need

- Your own `.mhpkg` file of an editable character. Assembled characters, clothing packages, hair packages and packages with several characters are refused.
- The local dev server or a connected [Companion](companion.md#first-use), to unpack compressed packages and to read your shared look files.
- For compressed packages, the [Oodle library](packages.md#oodle-library) from your Unreal Engine installation.
- Optional: the [MetaHuman shared look](packages.md#metahuman-shared-look). It adds what all MetaHuman characters share: eye, mouth and skin materials and Epic's hairstyles, eyebrows and eyelashes.
- Memory: a package can be up to 1 GB. On a computer which reports less than 8 GB of memory the limit is 256 MB.

## Import

1. Choose **Import file** on the start screen or in the menu.
2. Choose the `.mhpkg` file. The window **Import MetaHuman** shows the progress. **Cancel** stops the reading and creates nothing.
3. The character opens, then its hair is added. **Skip hair** leaves the character without the imported hair.
4. Then its clothing is put on. **Skip clothing** leaves the character without the imported garments.

## What is brought over

| Part | How |
| --- | --- |
| Body | From the body state of the file. The surface and joints are kept. For a character with its own body controls, new controls are estimated from the surface. |
| Face | From the face state of the file, with its detail, head scale and surface relief settings. The head can differ from Creator by a few millimetres. Humanoit calculates the neck transition. |
| Skin | The color and normal maps of the face and body. With the shared look: roughness, specular, micro relief, color shading, reflections, and a body color made from the skin tone where the file has no body map. Without it, Humanoit's own skin effects are used. |
| Eyes | The eye settings of the file. With the shared look also the iris, sclera and veins maps and the eye shell. |
| Mouth | With the shared look, the teeth, gums and tongue maps. Without it, Humanoit's own mouth. |
| Hair, brows, lashes | The styles the character wears, as editable strands. They come from the package or from your shared look folder. |

Not brought over: beard, mustache, makeup, freckles and accents, material overrides, the file's own teeth and gum settings, DNA, hair cards, low levels of detail, hair guides and hair physics.

## Clothing

The garments of the file are put on after the hair. **Skip clothing** leaves them off.

- **Clothing** lists them one by one. You can hide or remove each one.
- They are taken as made for this body. They are not fitted to other bodies.
- They follow the joints. There is no cloth simulation.
- A small gap at the armhole is possible with raised arms.
- While such a garment is in the wardrobe, even hidden, these exports are refused: GLB, OBJ, animation, game package, assembly and voice takes. Saving the `.humanoit` project still works. To export a model, remove the garment.

## Imported character

The window **Imported character** opens after an import. Open it again with **Imported character** in the menu.

- **Can be used on other characters** lists the worn hair, brows and lashes. Turn on **Add** and choose **Add to library** to keep them for other characters. They go to the catalog **Imported**, and you can move them with [**Catalog and type**](hair.md#catalogs-and-types). This needs a Projects folder. Styles from your shared look folder show **In library** already.
- **This character has** shows the parts which were applied.
- **In the file, not added yet** lists parts which the file names and the character did not get.

## What the project stores

The project holds the converted body and face, the texture maps, the hair strands with the head shape they are fitted to, the shape, skin weights and maps of each garment, an import report and a short record of the source. The report also keeps up to 12 small pictures of the package's clothing items. The `.mhpkg` file itself is not copied. The files of your Unreal Engine are covered by its EULA, including what the project keeps from them.

## Export

Some exports are refused while a character uses Epic material, imported hair or imported garments. This block is temporary.

| The character has | Refused |
| --- | --- |
| Eye, mouth or skin maps made from your shared look, with **Style → Textures → Enable texture overrides** on | GLB, OBJ, animation, game package, texture maps, voice and face animation takes |
| The same maps, with the overrides on or off | Assembly |
| Imported hair, brows or lashes, including strands loaded from an `.hgr` file | GLB, OBJ, animation, game package, assembly, facial hair curves, voice and face animation takes |
| Imported garments in the wardrobe, even hidden | GLB, OBJ, animation, game package, assembly, voice takes |

Saving the `.humanoit` project, character files and CSV measurements still work. The color and normal maps of the package alone do not block an export. To export a model, turn off the texture overrides, remove the imported hair, brows and lashes in **Hair** and remove the imported garments in **Clothing**.

## Limitations

- Compressed packages have been opened with Epic's Oodle library 2.9.10 from Unreal Engine 5.8 on macOS with Apple silicon. Automated tests use a stand-in for the library. Other platforms have not been tested.
- A hairstyle stored in the package is read only up to 200,000 strands and 4,194,303 points. Very heavy styles of the shared folder cannot be worn.
- The **Anime face rig** hides imported strands.

## Troubleshooting

| Message | What to do |
| --- | --- |
| **This package is too large.** or **This computer does not have enough memory for this package.** | Choose a package within the limit in the message. |
| **Opening this package needs Humanoit Companion on this computer.** | Start and connect Companion, then import again. |
| **This package uses Oodle compression.** | Copy the [Oodle library](packages.md#oodle-library), then import again. |
| **This Oodle library is not a version Humanoit has checked.** | Use one of the listed builds. |
| **Unsupported or damaged MetaHuman package** | The end of the message names the reason, for example an assembled character. |
| **Cannot import this character.** | The rest of the message names the reason. A character needs both its face and body state. |
| **Could not read this package. Close other projects and try again.** | Free some memory and import again. |
| **The previous import is still stopping.** | Wait a moment and try again. |
| **Apply or leave the hairstyle preview before importing a character.** | Finish the preview first. |

If the eyes, mouth, skin or hair look like Humanoit's own, open **Settings → Integrations → Packages** and check **MetaHuman shared look**. Then import the file again.
