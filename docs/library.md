# The library on disk

What you save to the hair library is kept in the Projects folder, in `Library`. The local server, Companion and a folder chosen in the hosted editor use the same layout. Other parts of the editor still keep their libraries in the browser.

```
Library/
  hair/<id>.json           one saved hairstyle
  hair/removed/<id>.json   the marker and copy of a deleted one
  marks/<id>.json          catalog and type of the built-in hairstyles
  presets/<id>.json        one preset of a style
  presets/removed/<id>.json
  assets/<sha256>          hair meshes, strands and head shapes, named by their content
```

## Format

```
{"format":1,"kind":"hair","id":"<uuid>","name":"Bob","updated":1767000000000,
 "thumb":"data:image/jpeg;base64,…","groom":{…},"color":"#49382a","item":{"id":"<sha256>","name":"Bob.hair"}}
```

`item` is absent for a cut without a mesh. `catalog`, `type` and `source` are optional. `catalog` is a name of up to 64 characters, `type` is `women` or `men`. Empty values are not written, and a malformed one is ignored. Fields which the editor does not know are kept. A record is at most 16 MB, room for a recipe with many brush strokes, and a mesh at most 256 MB.

A damaged record, or one with a higher `format`, is not shown. A newer one is never changed. A damaged one is replaced only when the same hairstyle is written again.

## Strands of a model

**Save preset** on imported strands, such as the hair of an imported character or an `.hgr` file, first saves them as a style in the catalog **Imported**. The project is not changed. After an import, and later from the menu, the window **Imported character** can add them to **Imported** too.

```
{"format":1,"kind":"hair","id":"<uuid>","name":"Ponytail","updated":1767000000000,
 "thumb":"data:image/jpeg;base64,…","catalog":"Imported",
 "item":{"id":"<sha256>","name":"Ponytail.hgr","epic":true,"packaged":true},
 "strands":{"slot":"hair","skin":"<sha256>","scale":0.9579,"settings":{"roughness":[40,40]}}}
```

`item` names the strands and `strands.skin` the head they are fitted to, both in `assets`. `slot` is `hair`, `brows` or `lashes`, `scale` the size at which the head showed them, and `settings` the shine and shadow of the file. A preset names such a style `<slot>:<uuid>`. There is no `groom` and no `color`, so an editor from before this record lists nothing for it, and shows its presets as **Unavailable**.

A style is recognised as the worn one by the link of a character which wore it from the library, else by the same strands on the same head shape. The same hair imported onto two differently shaped heads makes two styles.

Such a style keeps the whole shape of the head it was fitted to, without its texture or name, so a copy of the `Library` folder passes that shape on; the editor has no export of the style as a file.

A catalog of yours which is named exactly **Imported**, in any case of letters, is this one, and its name is translated on screen.

## Marks

Built-in, package and MetaHuman styles have no record of their own. Their catalog and type are kept in one file, `marks/00000000-0000-0000-0000-000000000000.json`:

```
{"format":1,"kind":"marks","id":"00000000-0000-0000-0000-000000000000","name":"Marks","updated":0,
 "marks":{"preset:bob":{"catalog":"Short","type":"women"},"metahuman:<set>":{"type":""}}}
```

A key is `preset:<cut>`, `package:<id>`, `metahuman:<set>`, `brows:default` or `lashes:<shape>`. A missing key or field leaves the default of the style. An empty string means explicitly none. The file is made by the first change, and a damaged one is started again.

Catalogs act within a section: hair, brows or lashes. A key tells its section: `brows:` and `metahuman:Eyebrows_` belong to brows, `lashes:` and `metahuman:Eyelashes_` to lashes, every other one to hair. Deleting a catalog in one section leaves the marks of the others.

## Presets

A preset is a saved variant of one style. The style itself is never changed.

```
{"format":1,"kind":"presets","id":"<uuid>","name":"Long","updated":1767000000000,
 "style":"preset:bob","look":{"groom":{…},"color":"#49382a"}}
```

`style` links the preset to its style: the ID of a saved hairstyle, the slot and ID of saved strands, or the same key which marks use. `name` is up to 64 characters. Both, and `look`, are required. What `look` holds depends on the style, see [Presets](hair.md#presets). Two more fields are optional, for the tile: `thumb`, a JPEG data URL, and `color`, a `#rrggbb` color.

Listing presets leaves out `look`, which can be large. `GET ?kind=presets&id=` returns one record with it.

Deleting a hairstyle deletes its presets, including ones saved in another tab or app in the meantime. If a preset cannot be deleted, the hairstyle stays deleted and the preset file is left behind. It is listed as **Unavailable** and can be deleted there.

## Changing a record

`POST ?kind=&id=&patch=1` takes a JSON merge patch: `null` deletes a field. A hairstyle accepts `catalog` and `type`, marks accept `marks`, and a preset accepts `name`. When two places rename one preset, the last one wins. `updated` stays, so a change does not move the hairstyle in the list. Marks cannot be created or removed this way or any other. A repeated write of a new hairstyle ignores a catalog or type set in the meantime.

The local server and Companion take `.<id>.lock` beside the record while they change it, so changes made at once are all kept. A change waits up to 5 seconds for the lock. A lock left by a crash is removed after 30 seconds. A change which finds its lock replaced is not written and answers that the library is busy, and it leaves the other lock. A folder chosen in the browser cannot take part in this lock: do not change the library from such a folder and from a local server or Companion on the same folder at the same time, or one change may be lost.

## Saved in the browser before

When the editor starts, or the folder changes, hairstyles saved in the browser are copied to the folder. The browser copies stay. A hairstyle which could not be copied is still listed, and the editor says why. Browser data belongs to one address, so only what was saved at the address you have open is copied.

## When the folder cannot be reached

- The library still lists what the browser holds.
- Saving, changing and deleting fail with a message. They never write to the browser instead.
- In the hosted editor this applies to a chosen folder without access, and to a Companion library which was available before. Allow access, reconnect Companion or choose a folder.
- Where there never was a folder, hairstyles are kept in the browser as before.
- A local server or Companion started before this version does not have the library. Restart the server or update Companion.
- One which has the library but cannot change records shows no marks, lists hairstyles as before and answers a change with the same message.
- Where there never was a folder, the catalog and type of your own hairstyles change in the browser. Those of built-in styles need a folder.
- Presets are only ever kept in a folder. Without one they cannot be saved. A local server or Companion started before presets lists none, and saving one says to restart or update it.

- An open library which cannot read its folder again keeps what it listed before, also when its panel is opened again. Nothing is changed until the folder has answered. When the folder was not read at all, the catalog and type of built-in styles cannot be changed and no catalog can be deleted.

The library belongs to its folder. Another folder has its own. A dialog opened on one folder never writes to another: choose the folder again and reopen it.

## Deleting

Deleting moves a copy to `hair/removed`, and that of a preset to `presets/removed`. The marker keeps the hairstyle from returning from a browser copy. Removed records and unused meshes are not cleaned up.
