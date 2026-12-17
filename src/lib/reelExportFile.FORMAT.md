# Anvil Reel export (`.anvilreel`)

One recording Anvil Reel kept on the player's PC, as one file. Reel writes it from the side panel's **Saved on this
PC** list (Export, `LocalTapes.export`); `/replays` reads it in the browser (`reelExportFile.ts`) and sends what it
holds through the same import routes as a picked folder. The server never parses the container.

## Layout

A plain ZIP (PKWARE APPNOTE), as Java's `ZipOutputStream` writes it:

- every entry **stored** (method 0): no compression, the chunks are gzip already;
- no encryption, no ZIP64, one disk;
- one folder, `s<start ms>/`, holding exactly the files of Reel's `pending/s<start ms>/` folder (lib/replayFileRules):
  - `who.txt`: the character's name, then its account hash, one per line;
  - each chunk as `<seq>.<last 0|1>.<raid>_<from ms>_<to ms>.tape` (a gzipped v2 tape, reelTape.FORMAT.md);
  - the images and settings its chunks name, `img-<sha256>.png` and `rl-<sha256>.json`.

Nothing else goes in (no half-written `.part` files, nothing from another recording). Any unzip tool opens it, and
the folder it gives can be uploaded as a folder too.

## Reading it (the browser)

`readReelFile` reads the end of central directory record, then the central directory, then each entry's local
header to find its bytes; each entry becomes a slice of the picked file (never copied, never inflated). It refuses
the whole file when it is:

- over 3 GB, or holds over 10,000 entries, or its central directory is over 8 MB;
- compressed, encrypted, ZIP64 or split, or an entry's stored and real sizes differ;
- inconsistent (a header that isn't one, an entry's bytes running into the central directory).

Folder entries and names with `..`, `.` or a backslash are left out. CRCs aren't checked: the server reads every
chunk with the tape decoders (gzip has its own check) and every asset by its hash, exactly as for a picked folder,
and a recording any part of which came from a file is marked and never counts as proof.

## Changing it

Additive only, like the tape: a reader skips names it doesn't know (`planRecordings` takes only Reel's own), so a
later Reel may add files beside these. Anything that would need a new reader (compression, another folder layout)
needs a new extension.
