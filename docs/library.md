# Saved hand and foot presets

**Save current** in **Hands → Shape** and **Feet → Shape** keeps the preset in the Projects folder, in `Library`, when there is one. Every project in that folder can use it, and so can another browser on the same folder. The local server, [Companion](companion.md#serve-a-projects-folder) and a folder chosen in the hosted editor use the same layout. Without a folder the preset stays in the browser. Other libraries of the editor still keep theirs in the browser.

```
Library/
  hand/<id>.json           one hand preset
  hand/removed/<id>.json   the copy of a deleted one
  foot/<id>.json
  foot/removed/<id>.json
```

## Format

```
{"format":1,"kind":"hand","id":"<uuid>","name":"Long fingers","updated":1767000000000,"identity":{…}}
```

`kind` is `hand` or `foot`, `id` equals the file name, `name` has 1 to 64 characters and `identity` is the recipe of the preset. A record is at most 256 kB. A rename keeps fields which the editor does not know.

A damaged record is not listed and is left as it is. A record with a higher `format` is not listed either, and is never changed, renamed or deleted.

## Saving

A save never overwrites a record. A write which was interrupted, as by a power cut, may leave a hidden `.tmp` file, which can be deleted. When two places rename one preset, the last one wins. A save, rename or delete which fails shows a message and writes nothing to the browser instead.

The local server and Companion write a complete temporary file and then give it its name, one change of a preset at a time each. Two processes, or a folder chosen in the browser, do not share that order. A delete still wins over a rename, but two of them which write the same preset at once keep the later name only.

## Deleting

**Delete** first writes a complete copy to `removed` and then removes the record. A preset with such a copy stays deleted, even if its record comes back. A folder or link named `<id>.json` in `removed` does not count as a copy, but that preset cannot be changed until it is taken away. Deleted copies stay in `removed`. To restore a preset, move its file from `removed` back to the folder above it.

## When the folder cannot be reached

- The library still lists the presets of the browser, shows what is wrong and offers **Retry**.
- A folder chosen in the browser asks for access again. For a Companion folder, reconnect Companion in **Settings → Integrations → Companion**.
- While Companion holds presets for this browser and is away, saving is refused. Choosing **Disconnect** there, or **Forget folder**, returns saving to the browser. The editor remembers this in the browser’s storage: where that is blocked, a save goes to the browser while Companion is away.
- A missing disk is an error, not an empty library. Where the system allows the missing folder to be created again, such as under a mount point which stayed, a new empty folder cannot be told from the old one.
- A local server or Companion started before this version does not know the library. Restart the server, or [update Companion](companion.md#restart-or-update): finish running jobs, press **Ctrl+C** in its terminal, choose **Connect** in **Settings → Integrations → Companion**, copy the command and run it in the same terminal.

## Presets saved in the browser before

They stay in the browser and are not copied to the folder. While there is a folder, each tile says **Projects folder** or **This browser**. Renaming or deleting one does not touch the other place. A preset which is in both places is shown once, from the folder, so the browser copy appears again after the one in the folder is deleted.
