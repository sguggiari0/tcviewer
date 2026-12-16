# TCViewer

A lister plugin for [Total Commander](https://www.ghisler.com/) (64-bit) that previews nearly
every file, and folders, in Lister (F3), in the Quick View panel (Ctrl+Q) and, for pictures and
3D models, in the thumbnail view: code and text the way Sublime Text shows them, Markdown, tables,
pictures, sound, video, PDF and Office documents, fonts, 3D models, programs and archives.

| | |
|---|---|
| ![Code](docs/code.png) | ![Markdown](docs/markdown.png) |
| ![3D model](docs/model.png) | ![Folder](docs/folder.png) |
| ![Spreadsheet](docs/sheet.png) | ![Program](docs/program.png) |

## Install

1. Download `TCViewer.zip` from the [latest release](../../releases/latest).
2. In Total Commander, press Enter on the zip and confirm the installation.
3. Open *Configuration > Options > Plugins > Lister plugins (.WLX) > Configure* and move
   `tcviewer` **to the top**, so that no other plugin gets its files first.
4. Optional, to preview archives in Quick View: add `QuickViewUnzipReadMe=0` to the
   `[Configuration]` section of `wincmd.ini` (see [Archives](#archives)).

Needed: Windows 10 or 11 (64-bit), Total Commander 64-bit, and the WebView2 runtime, which is
part of Windows 11 and of current Windows 10 (otherwise: Microsoft's "Evergreen WebView2
Runtime" installer). The zip is all there is: the plugin, its web app and libraries. Nothing
else has to be installed. The plugin itself does not use the network; only a Markdown or HTML
file that refers to pictures on the web makes the view fetch those.

To update: restart Total Commander first (it cannot replace a plugin it has used in that
session), then open the new zip. When coming from a version before 0.2, also remove the plugin
in the dialog above and add it again: Total Commander keeps the list of extensions those
versions gave it.

## What it shows

| Files | View |
|---|---|
| Code (`py`, `lua`, `luau`, `js`, `ts`, `ps1`, `bat`, `h`, `cpp`, `cs`, …) | Syntax highlighting, Monokai, Consolas, line numbers, folding |
| Text of any extension | Same look, no highlighting |
| Markdown | Rendered **preview**, or raw |
| CSV / TSV | Sortable **table** of all that is in the file, or raw |
| JSON, JSON Lines | The **tables** in it, or re-indented and foldable, or raw |
| Images (`png`, `jpg`, `gif`, `bmp`, `ico`, `webp`, `avif`, `svg`, `tiff`, `heic`, `psd`) | The picture at 100 %, zoomable; `svg` also as source |
| Folders | What they contain: totals, and the children by size |
| Audio, video (`mp3`, `wav`, `flac`, `ogg`, `opus`, `m4a`, `mp4`, `webm`, `mov`, `mkv`) | Player, ready to play (or playing, with **Autoplay**) |
| Other video (`avi`, `wmv`, `mpg`) | A still, the details, and a button to open it in its player |
| Documents (`pdf`, `html`) | The PDF viewer; the rendered page, or its source |
| Office documents (`docx`, `odt`, `rtf`, `pptx`) | Pages with the text, formatting, tables and pictures; slides |
| Spreadsheets (`xlsx`, `ods`) | Sortable table per sheet |
| Fonts (`ttf`, `otf`, `woff`, `woff2`) | Specimen set in the font, with its names and every character |
| 3D models (`obj`, `stl`, `ply`, `gltf` / `glb`, `fbx`, `dae`, `3mf`, `3ds`, `usd*`, `x3d`, `x`, `wrl`, `step`) | The model, to turn, move and zoom; wireframe, plain, textured, either with its wireframe over it, or lit; skeleton and animation |
| Block assets (`.blocks`) | The models and scenes as 3D views; or raw |
| Material libraries (`mtl`) | Each material as a sphere, with its colours and textures; or raw |
| Programs (`exe`, `dll`, `sys`, Total Commander plugins, …) | Icon, description, version, company, and what the file is |
| Archives (`zip`, `7z`, `rar`, `tar`, `gz`, `cab`, `iso`, …) | What is in them: totals, and the list of entries |
| Any other file | What kind it is, its dates, the readable text in it, and a dump of how it begins |

The status bar switches between views (formatted / raw and the like, remembered per kind of
file) and shows what there is to know about the file.

Total Commander asks the plugin about every file and folder: its *detect string* (in the
plugin dialog) is just `MULTIMEDIA`, which also puts it before Total Commander's own picture
and media handling. A few things the plugin declines, and Total Commander then shows them
itself: text larger than `MaxFileSizeMB` (its Lister is made for that), pictures, models and
documents larger than `MaxImageSizeMB`, files that are not what their extension says, and
media formats Total Commander plays itself (`wma`, `mid`, `asf`, …). To keep kinds of file away
from the plugin, put a condition into the detect string, for example
`MULTIMEDIA & !(EXT="AVI" | EXT="ZIP")`; to leave folders to Total Commander,
`MULTIMEDIA & EXT!=""` (which also leaves out files without an extension).

### Markdown

The preview follows GitHub's Markdown (tables, task lists, fenced code with highlighting,
anchors for the headings) and takes the HTML written into a file, without scripts and styles.
A file is shown whole, whatever its length (up to `MaxFileSizeMB`). Nothing in it can make
what follows disappear: a tag that is opened and never closed (`<title>` or `Array<S>` in a
sentence, a `<details>` by itself) is shown as the text it is, and so are the tags of elements
whose content a browser does not read as HTML (`<script>`, `<style>`, `<iframe>`, ...; GitHub
does the same) and a comment that never ends. HTML that is closed works as on GitHub:
`<details>`, `<div align="center">`, `<kbd>`, `<img width=...>`, `<br>`.

### Tables: CSV and JSON

A CSV or TSV file is a table, sorted by a click on a heading; its first row gives the headings
unless it looks like data. The table shows the file as it is written, whatever it is like:

- a row with more cells than the others has them all, in columns of their own; a line with
  nothing in it, or with nothing but commas, is a row with nothing in it
- spaces around a value stay, and a line break inside a quoted cell is shown as ↵
- a quote that opens a cell and is never closed is taken as the character it is, and the rows
  go on behind it (it does not make the rest of the file one cell)
- rows with more or fewer cells than the others are marked at their number, and counted in the
  status bar
- a cell or a heading that is too narrow for its text says all of it when the pointer rests on it

A JSON file can be looked at in three ways, chosen in the status bar for all JSON files:
**Table**, **Formatted** (its text set out in lines, foldable) and **Raw**. With Table chosen,
a file that is mostly tables is shown as tables and any other as text. Table chosen on a file
that is not mostly tables shows that file as tables (one that has none: all its values, by
their paths), and with it every JSON file from then on, until Formatted is chosen: no file has
a view of its own. What counts as a table:

- an array of objects: a row each, a column for every key that occurs, in the order of the file
- an object whose values are objects with much the same keys: a row each, with its key in front
- an array of arrays: a row each (the columns are named by a first row of names, or by an array
  of as many names beside it); and an object of arrays of one length: a column each
- JSON Lines (`.jsonl`, `.ndjson`): a row for every value

Few files are just one table, so:

- A value that has parts gets a column for each part, under a common heading: an object in the
  rows (`"stats": {"hp": 5, "speed": 2}`) one for each of its keys, a vector
  (`"position": [1, 2, 3]`: an array of two to four numbers, as many in every row) one for each
  place. What else has parts is written into its cell as JSON.
- An array of objects inside the rows (the `drops` of every enemy) is a table of its own as
  well, with the row each of them belongs to in front.
- Several tables are on tabs, each with its number of rows.
- What is in no table (a `version` before the data, settings beside it) stands over the tables
  with its path, or on a tab of its own if it is much.

The cells say what the file says. A number has the digits it has in the file (`1.10`,
`12345678901234567890`); `null`, `true` and `false` are set apart from texts; an empty text is
`""` and a key that a row does not have an empty cell; a text among numbers stands in quotes;
a key that an object has twice has two columns. Comments, commas after the last item and the
rest of JSON5 are read as well. A file that cannot be read as JSON to its end has no tables
(a click on Table says where it stops) and is shown as text, where nothing of it is lost.

### Images

Images are shown in the top left corner at 100 %: one image pixel per screen pixel, whatever
the display scaling. A picture larger than the view can be dragged or scrolled. The status bar
has a list for how the picture is sized: **Zoom** (100 %, or as zoomed by hand), **Fit** (a
larger picture is shrunk to the view; Lister's own "fit to window" option switches it too) and
**Fill** (as large as the view allows, also a smaller picture). What is chosen is one setting
for all pictures, until it is changed: no picture keeps a sizing of its own.

How a picture is looked at stays for the next one: the zoom chosen by hand and the place in
the picture, so that two pictures of the same size can be compared by going back and forth
between them. In **Zoom**, that zoom is the setting itself. A fitted or filled picture can be
zoomed to look at a detail as well: the pictures that follow are then zoomed as much, in the
same place, while the sizing chosen stays what it is. A click on the percentage (or Ctrl+0)
gives that up: it goes back to fitting or filling, as it goes back to 100 % in Zoom. So does
closing Quick View or Lister.

A second list says how an enlarged picture is drawn: **Auto** (smooth, and as single pixels
from 200 %), **Nearest** (every pixel a square), **Bilinear** or **Bicubic**.
Transparent areas get a
checkerboard, which **Checker** switches off. Animated GIFs play. The status bar gives the size
in pixels, the colour format, frames / icon sizes / layers, the resolution if the file states
one, the file size and the zoom. TIFF, HEIC and JPEG XR are decoded by the codecs installed in
Windows; of a Photoshop file the flattened image stored in it is shown.

### Folders

A folder is shown with its path, what it contains directly, the number of files and folders
below it and their total size, its dates and attributes, and a list of its children (sortable
by name, extension, size, number of files inside, or date) with the size of each (a subfolder's
is that of everything in it), the largest first once all are counted. Counting happens in the
background and stops when you move on; links to other folders are listed but not followed. On
the `..` entry the folder the panel is in is shown.

A list in the status bar (remembered) swaps the children for **Extensions**: every file below
the folder, at any depth, grouped by its extension, with the total size of each extension (the
largest first), its share of the folder and the number of files.

### Audio and video

Audio and video are played by the browser engine's own player. Nothing starts by itself unless
**Autoplay** is switched on in the status bar (remembered): otherwise the file is shown ready
to play, a video with its first frame at its own size or smaller, to fit. The status bar gives
the duration, for video the frame size and rate, the codec, for audio the sample rate and
channels, and the bit rate (for a video also what its sound is). An audio file is introduced by
its title, artist, album, year and genre, with the cover stored in it if there is one; further
tags that Windows knows of (album artist, track, composer, publisher, copyright, comment, ...)
are listed below the player. Played are the formats the engine supports: MP3, WAV, FLAC, Ogg,
Opus, AAC / M4A, MP4, WebM, QuickTime, Matroska.

AVI, WMV and MPEG files the engine cannot play. They are shown with a still (the picture
Explorer shows for them), their details, and a button that opens them in the program they are
associated with. The plugin takes them rather than leaving them to Total Commander's own
player because that player, once on screen, also keeps the files that follow (MP4, MOV, ...)
to itself without asking the plugins. To have Total Commander play them again, exclude them in
the detect string.

### Documents

A PDF opens in the browser engine's PDF viewer (pages, zoom, search, text selection). An HTML
file is shown as the page it is, or as its source. HTML files are not trusted: scripts in them
do not run, and a link to the web opens in your browser rather than in the view.

Word files are rendered by docx-preview (pages with their size and margins, styles, lists,
tables, pictures, headers and footers) and spreadsheets are read by SheetJS (cell values as
formatted in the file), one sheet at a time with the sheets' names above it. A sheet looks
like one (white, lettered columns, numbers at the right), unlike the table of a CSV file. A
formula stored without its result is worked out where it is one of the common kinds
(arithmetic, cells and ranges of the same sheet, SUM, AVERAGE, MIN, MAX, COUNT, ROUND, IF and
a few more); any other appears as the formula. A page of a Word, OpenDocument Text or RTF
file keeps its width and its line breaks: in a view narrower than the page, the whole page is
drawn smaller. OpenDocument Text and RTF files are shown by
readers of the plugin's own as one long page with their text, basic formatting, headings,
lists, tables and pictures, and PowerPoint files slide by slide, with texts and pictures where
the slide, its layout or its master put them. Those are previews, not renditions: charts, drawn
shapes, footnotes and the like are not shown.

### Fonts

A font is shown by a specimen set in it: its name, family, style, version and glyph count,
sample lines in rising sizes, the common characters, then every character it has a glyph for,
and at the end the notices stored in the file (designer, foundry, copyright, licence).

### 3D models

A 3D model is shown in a grey viewport over a faint ground grid (fine lines one step apart,
stronger ones every ten; a step is one unit of the file, or one meter where the file states
centimeters or millimeters), with the axes at the origin (x red, y green, z blue, one step long) and, in
the top right corner, how the axes are turned (**Show** in the status bar switches the grid and
the axes off, each by itself, and gives the grid step). Materials
and textures are those the file names. An OBJ file finds its material libraries and their textures as they are named: relative to the file that names them, with `/` or `\`, with `..`, or as a whole path; one that is not there (a path from another machine, say) is looked for by its bare name next to the library and the model. Drag turns the model, the right
mouse button (or Ctrl / Shift and drag) moves it, the wheel zooms.

The camera stays from one model to the next, exactly: where it stands, where it looks and how
far off it is, whether or not it was moved by hand and whatever the next model is like. Two
versions of a model are compared by going back and forth between them; a model that is
exported again stays as it is looked at; and a model that is twice as large looks twice as
large. Only the first model of a view is given a view of its own (all of it, from the front
right). Home, or **Recenter** in the camera list, gives that to the model at hand, and the
models after it are then seen from there. It ends when Quick View or the Lister window is
closed. No model keeps a view of its own.

The camera list in the status bar (remembered) swaps **Orbit**, turning the model, for **Fly**, flying through it, which
suits large scenes: W A S D or the arrow keys move, Q / E go down / up, dragging looks around,
the wheel sets the speed and Shift goes four times as fast.

A list in the status bar switches how the model is drawn (remembered): **Wire** (black wireframe),
**Solid** (plain grey, lit from beside the camera), **Textured** (its materials and textures,
lit the same way and softly from all around), **Solid wire** and **Textured wire** (the model
as in Solid or in Textured, with the lines of the wireframe over it: how the surfaces look and
how they are built at once) and **Lit** (its materials under the lights the file itself
contains). Only what a file has is on offer: an STL file has no materials, so there is no
Textured and no Textured wire (where one of them is chosen, such a model is drawn as in Solid
or in Solid wire); most files have no lights, so there is no Lit. The lines darken what is
under them once: a mesh so fine that its lines lie one upon the other gets darker, not black,
and still shows what it is covered with. A model with a skeleton
gets **Skeleton** (show the bones) and **Skin** (hide the meshes) under **Show**; one with animations gets
**Play** (also Space) and, if there are several, a list of them.

Large scenes stay quick to turn and fly through: a block file's solids and placed meshes are
drawn as instances (millions of them, a few draw calls, and only the parts of the scene in
view), and a model of thousands of small objects that do not move is drawn as a few merged
ones (`app/model-batch.js`).

The model is shown the way its file means it: with z up where the file or its format says so,
mirrored for a left-handed one. The status bar counts objects, triangles, vertices, lights,
bones and animations, and gives the size with its unit (where the file or its
format states one). Models in a text format can also be read as text
(**Raw**).

OBJ, STL, PLY, glTF, FBX, Collada, 3MF, 3D Studio, USD (`usd`, `usda`, `usdc`, `usdz`) and
VRML files are loaded by three.js; X3D and DirectX `x` (text) files by readers of the plugin's
own; STEP files (CAD) by OpenCascade, which takes a second or two and is the largest part of
the plugin (7 MB). Blender (`blend`) and Alembic (`abc`) files are not shown as models: no
reader for them runs in a browser. Export them to one of the formats above.

A material library (the `.mtl` file next to an `.obj`) is shown material by material: a sphere
made of it, and what the file says about it (colours, shininess, opacity, textures). A list in
the status bar swaps the sphere for a box, a plane, a cylinder or a torus.

**Block assets.** A plain-text format of our own, `.blocks`, is shown as a 3D scene too. Such
a file holds models built from boxes, cylinders, spheres and wedges, models taken from mesh
files, and models that place other models (scenes, maps). A list in the status bar chooses
what is shown: one model, **all in a row** (side by side, for a file of assets that are each
made around their own origin) or **all in place** (every model where its own coordinates put
it, for a file whose models are the pieces of one scene; models that another model places are
its parts and are not drawn a second time). No model that places the others is needed. What
a file opens with is said by its key `layout` (`k layout row` or `k layout place`). Without
it, a file with one scene opens on that scene and one with several scenes shows them in
place; a file of plain models shows them in a row if most of them stand on their origin, and
in place if not. A placed model is looked for in the file itself, then in the files
it includes, then in the other `.blocks` files of its folder. What a file gets wrong (an
unknown keyword or colour, a line with the wrong number of numbers, a model that cannot be
found, a placement cycle) is listed over the corner of the view, with line numbers, and the
rest is shown all the same; a model that cannot be had is drawn as a magenta box. The format
is read in one file, `app/blocks-format.js`, which follows its specification section by
section: the tokens, the keywords (one entry each), and the solids are each in one place.

**File icons.** Every kind of file is to look like a file of its kind, not like the program
that happens to open it, and what is text is to be told from what is not at a glance:

| Kind | Icon |
|---|---|
| Text: writing, code, settings, tables, HTML, SVG | A sheet of paper with a folded corner, with the sign of the kind on it (Python, JSON, Markdown, ...; the signs are those of the Material Icon Theme) |
| Images of pixels, one layer (`png`, `jpg`, `bmp`, `webp`, `tif`, `avif`, `heic`, `tga`, ...) | A white card with a picture on it (sun and hills) |
| Animated images (`gif`, `apng`) | The card, with a round "play" mark |
| Layered images (`xcf`, `kra`, `ora`) | The card, with a stack of layers |
| Icons (`ico`, `cur`, `icns`: several sizes in one file) | The card, with a mark of two squares |
| Images of one program (`psd`, `psb`, `ai`, `fig`, `sketch`) | The card, with the sign of the program |
| Video | A frame of film |
| Audio | A note on a red tile; notes to be played (`mid`) on a violet one |
| Fonts | A letter on a blue tile |
| 3D models | A cube: blue for a mesh (`obj`, `stl`, `ply`, `3mf`), violet for a scene (`gltf`, `fbx`, `dae`, `usd`, ...), green for a CAD design (`step`, `iges`), orange and built of blocks for a block file |
| Blender files | Blender's sign |
| PDF | A red page |
| Folders, archives, disc images, Office files, programs | The icons Total Commander shows for them |

**Thumbnails.** In Total Commander's thumbnail view a file gets a picture of what is in it where
there is one: a 3D model on a clear ground, seen from its front, the side opposite to where the view starts from (with its
materials and textures if it has any, in plain grey if not), as near as shows all of it, so
that it fills the thumbnail and nothing of it is cut off; a picture (PNG, JPEG, GIF, BMP, WebP,
AVIF, TIFF, HEIC, JPEG XR) made smaller with every one of its pixels counted (Total Commander's
own thumbnails leave out rows and columns, and with them a thin line at the edge of a
picture), turned as a photo says it is to be, and never enlarged; a Photoshop file's flattened
picture; an SVG file's drawing; and what Windows has (a frame of a video, the cover of a song,
the first page of a PDF). Else it gets the icon of its kind from the table above, as large as
Total Commander draws an icon where there is no thumbnail. The sheet of a text file is Windows'
own picture of a file of no known kind; a text file there is no sign for has its extension
written on it. Word and PowerPoint files show their document icon, like other Office files
(Windows' thumbnail of them is a blank page). Icon files, fonts and programs keep what Total
Commander shows for them. Total Commander keeps the thumbnails it once made: a file that still
shows an old one gets the new one after *Re-load selected thumbnails* (`cm_ReloadSelThumbs`) or
after clearing the thumbnail cache in its settings.

**Icons in the file lists.** The same icons are there for Total Commander's ordinary file
lists. A lister plugin has no say over those, but Total Commander takes an icon for a kind of
file from its internal associations, and the plugin comes with the icons (`icons/`) and a
script that enters them. With Total Commander closed, run in Git Bash (it comes with Git for
Windows), in the plugin's folder:

```
bash file-icons.sh install      # bash file-icons.sh remove takes them out again
```

It adds one entry per kind of file to the `[Associations]` section of `wincmd.ini`
(`FilterN=*.py` and `FilterN.icon=<plugin folder>\icons\python.ico`), after keeping a copy of
the file as `wincmd.ini.before-file-icons`. Such an entry changes the icon only: what opens the
file stays as it is. An internal association of your own that has no icon gets the icon of its
kind as well (one line; `remove` takes only that line out again), so that all files of a kind look
alike. Left alone are
archives, disc images, Office files and programs, which keep their own icons; batch files (`.bat`)
keep theirs in the lists too, because Total Commander treats them as programs and takes no icon
for them from an association. Run it again after updating the plugin:
it replaces the entries of the version before. (In the source tree the script is
`tools/file-icons.sh`; `tools/make-file-icons.sh` makes the icons.)

One icon stands for no kind: `icons\empty.ico`, a blank sheet that is faded. It is there to be
given to files that are to stand back in the lists (backups, say), with an association of your
own: *Files > Internal Associations (Total Commander only)*, a new entry for `*.bak` with that
file as its icon. The script leaves such an entry alone.

### Programs

A program file (application, library, driver, plugin) is shown by what it says about itself:
its icon, description, product, company, version and copyright, whether it is 32 or 64 bit and
for which processor, whether it carries a digital signature (which is not verified), the
libraries it uses and its sections.

### Archives

An archive is shown by what is in it: format, number of files and folders, unpacked and packed
size, comment, and the sortable list of its entries. The directory of a zip file (also `jar`,
`apk`, `epub`, `cbz`, …) is read by the plugin, with packed sizes and encryption; other
formats are listed by the `tar` program that is part of Windows 10 and 11. Nothing is
unpacked.

**In Quick View, Total Commander by default unpacks a readme from an archive and shows that
instead of asking a plugin.** To see the archive itself there, add `QuickViewUnzipReadMe=0` to
the `[Configuration]` section of `wincmd.ini` (close Total Commander first; *Configuration >
Change Settings Files Directly* opens the file).

### Other files

A file that is not text and of no kind above is not turned into text (which gives a blob of
rubbish): the view says what kind of file it is (by the way it begins, or its extension), its
icon, size, dates and attributes, lists the stretches of readable text in it, and shows its bytes
as a dump: offsets, bytes in hexadecimal, and the same as characters. The dump covers the
first 16 KB, or with **All** in the status bar the whole file, whatever its size (only what
is in view is read). Searching (Ctrl+F, or Total Commander's F7) looks through the bytes
of the part shown: for the text, in UTF-8 and UTF-16, wherever in a row it begins or ends,
and for bytes written in hexadecimal (`4d 5a 90`). What is found is marked in both columns.

## From one file to the next

Nothing is kept per file. No file has a zoom, a camera, a way of being drawn or any other
setting of its own, and a file you come back to starts at its beginning. There is one set of
settings for each kind of file, which every file of that kind is shown with and which is
remembered:

- pictures: how they are sized (Zoom, Fit, Fill) and the zoom, how an enlarged picture is
  drawn, the checkerboard
- 3D models: how they are drawn (Wire, Solid, ...), what is shown with them (grid, axes, names,
  skeleton, skin), Orbit or Fly and the speed of flying, whether animations play
- JSON: Table, Formatted or Raw; other text with two views: formatted or raw; word wrap; the
  size of the text
- folders: contents or extensions; sound and video: the volume, muted or not, Autoplay; and
  so on for what else the status bar sets

How you look at a picture or a 3D model stays for the next one as well, so that two files can
be compared by going back and forth between them: the place in a picture and a zoom by hand
(of a picture that is fitted or filled), and the camera on a model, exactly. That lasts while
Quick View or the Lister window stays open (also over files of other kinds in between, and
over one that Total Commander shows itself), or until you give it up: with a click on the
percentage (Ctrl+0) for pictures, with Home for models.

## Several files at once

Select several pictures in the file list while Quick View is open, and it shows all of them:
as the tiles of a sheet, row after row, every picture with the same number of screen pixels to
a pixel, so that they compare as they are. The sheet is sized as a single picture is, by the
same setting: **Zoom** (100 %, or as zoomed with Ctrl and the wheel, or + and -), **Fit** (made
smaller until all of it is in view) or **Fill** (as large as the view takes all of them). A
sheet larger than the view is dragged or scrolled; a tile says its name and size when the
pointer rests on it. The status bar counts the pictures, and gives their size if they all have
the same.

Select several 3D models, and they stand in one scene: side by side on the ground, in rows
where that shows them larger in a view of that shape, each with its name over it (**Show** in
the status bar switches the names off). The scene is turned, moved and drawn as a single model
is. The models are as large to each other as their files say, where that can be told: all of
them state their unit of length (they are brought to meters, if the units differ), or none
does (their numbers are taken as they are). Where only some do (an STL beside a glTF, say),
nothing says how the numbers of the ones compare with the meters of the others: every model is
then brought to the same size, and the status bar says "not to scale". Animations do not play
in such a scene.

This is for selections that are all pictures or all models: up to 400 pictures or 24 models, of
a larger selection the first. Any other selection (other kinds of file, a mix, folders, files
in an archive or on a server) leaves Quick View to the file under the cursor, as ever:
selecting files to copy them does not take the preview away. Lister (F3) shows one file.

The cursor still shows single files. Moving it to another file (with the arrow keys, or with
a click) shows that file alone again, though the others are still selected; as soon as the
selection changes (a file more, a file less), all of it is shown again. Selecting moves the
cursor too (Insert goes down a line, a click with Ctrl goes to the file), which is not taken
for moving it: what is shown then is the selection. When nothing is selected any more, the
file under the cursor is shown.

Total Commander tells a lister plugin nothing about what is selected, so the plugin asks: Total
Commander says where Quick View is and how many files are selected (`WM_USER+50`, see its
history.txt), and its file lists answer what any list box answers (which lines are selected,
and what they say). It looks four times a second while a view is open, and takes a change for
one when it has seen it twice, so that not every step of a selection being made is shown.
Whether the cursor was moved by itself is told from the line it is on: the one that the last
change of the selection left it on, or another.

## A file that changes

Total Commander asks a plugin for a file when the cursor comes to it, and not again when the
file changes while it is shown: a file that was still being written would stay as it was at
that first look (the beginning of a long text, say). So the plugin watches the file on screen
and shows it anew when it changes, as it was being looked at: a text or Markdown file that is
being edited or generated stays scrolled where it was, a picture or model that is exported
again keeps its zoom, place and camera. Left as they are, because they could not be put back
where they were: a sound or video (it would start over), a PDF, and an HTML page shown as a
page (its source is shown anew).

Watching means looking at the file's size and date now and then (several times a second at
first, every few seconds later). Nothing is kept open for it, neither the file nor its folder:
the plugin is never in the way of a program that writes, renames, replaces or deletes them.

## Keys

The keys work when the view has the focus (click into it; in Lister it has the focus anyway).

| Key | Action |
|---|---|
| Ctrl+R | Formatted / raw |
| Ctrl+F | Find (F7 / F3 use Total Commander's own search dialog) |
| Ctrl+wheel, Ctrl+Plus / Minus / 0 | Font size (remembered); for an image: zoom, Ctrl+0 = back to 100 % (to Fit or Fill where that is chosen) |
| Plus / Minus (image) | Zoom in / out |
| Arrows, PgUp / PgDn, Home / End | Scroll |
| Space, Left / Right, Up / Down, M (audio, video) | Play / pause, seek 5 s, volume, mute |
| Drag, right drag, wheel, Home, Space (3D model) | Turn, move, zoom, back to the first view, play / pause an animation |
| W A S D / arrows, Q / E, drag, wheel, Shift (3D model, with Fly) | Move, down / up, look around, speed, faster |
| Ctrl+A, Ctrl+C | Select all, copy |
| Everything else (N, P, W, 1–8, Esc, Tab, …) | Passed on to Total Commander |

## Settings

`tcviewer.ini` next to the plugin: colour scheme (any [Ace theme](https://ace.c9.io/build/kitchen-sink.html)),
background, font, size limits, and whether views are kept alive between files (instant
previews, at the cost of idle browser processes staying in memory).

## Fitting into Total Commander

- **Background.** With `Background=auto` the view uses the background colour of Total
  Commander's file panels (`BackColor` in `[Colors]` / `[ColorsDark]` of wincmd.ini), as long
  as it suits the theme: a dark colour for a dark theme. Otherwise, or if no colour is
  configured there, the theme's own background is used.
- **Status bar.** It is drawn like the footer of the file panels: Segoe UI 9 pt, the same
  height and separator line, and Total Commander's colours. In dark mode those are its "dark
  background / foreground" (`DarkBackground`, `DarkForeground` in `[ColorsDark]` of wincmd.ini,
  or its defaults), with the separator a grey halfway between them, as Total Commander draws
  it. In Quick View the two footers line up.
- **"- tcviewer" in the Quick View header.** That is Total Commander's doing: it shows
  `<file name> - <plugin file name>` for every lister plugin and has no setting to turn it off.
  Only the label can be changed, by renaming `tcviewer.wlx64`.

## How it works

`src/tcviewer.cpp` is a thin host: it implements the lister interface, puts a WebView2 into
the plugin window and tells the web app in `app/` which file to show. The web app does the
rest, mostly with existing libraries:

| Library | Used for |
|---|---|
| [Ace](https://ace.c9.io/) | Editor, syntax highlighting, themes, find |
| [marked](https://marked.js.org/) + [DOMPurify](https://github.com/cure53/DOMPurify) + [github-markdown-css](https://github.com/sindresorhus/github-markdown-css) | Markdown preview |
| [PapaParse](https://www.papaparse.com/) + [Tabulator](https://tabulator.info/) | Tables (CSV, JSON, spreadsheets, folders, archives) |
| The browser engine itself | PNG, JPEG, GIF, BMP, ICO, WebP, AVIF, SVG; audio and video; PDF; fonts |
| Windows Imaging Component (the codecs installed in Windows), from the plugin | TIFF, HEIC, JPEG XR, and the details of every image |
| [ag-psd](https://github.com/Agamnentzar/ag-psd) | Photoshop files |
| Windows' property system and thumbnails, from the plugin | Details, tags and covers of audio and video files |
| [docx-preview](https://github.com/VolodymyrBaydalka/docxjs) + [JSZip](https://stuk.github.io/jszip/) | Word files |
| [SheetJS](https://sheetjs.com/) (mini build) | Excel and OpenDocument spreadsheets |
| [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) (the signs used) | Thumbnails of text and code files |
| [three.js](https://threejs.org/) with its loaders and orbit controls | 3D models |
| [occt-import-js](https://github.com/kovacsv/occt-import-js) (OpenCascade as WebAssembly, in a worker) | STEP files |
| Windows' version and icon functions, and readers in the plugin | Programs, zip directories |
| `tar.exe` of Windows | Listing archives other than zip |

Own code on the web side: `app/app.js` (the views and their glue), `app/app.css`,
`app/office.js` (readers for OpenDocument Text, PowerPoint and RTF), `app/model-formats.js`
(readers for X3D and DirectX models), `app/blocks-format.js` (the block asset format), `app/model-batch.js`,
`app/step-worker.js`, and `app/mode-luau.js`, a Lua/Luau
grammar for Ace. The licences of the libraries are next to them in `app/vendor/`.

Viewed files are treated as untrusted: Markdown is sanitized, a content security policy only
lets the app's own scripts run, and the page cannot navigate away; links open in the browser.
An HTML file is shown in a sandboxed frame, in which scripts do not run and which cannot reach
the app. The plugin reads program and zip files with bounds checks, and asks `tar.exe` only to
list.

Thumbnails of pictures are made by Windows' imaging component, on the thread that asks. Those
of 3D models and Photoshop files are drawn by a second, invisible WebView2 on a thread of its
own, so that Total Commander's request can wait for the picture without anything else having
to run meanwhile.

## Build

Needs MSYS2 with the UCRT64 `g++` (`C:\msys64\ucrt64`); run from Git Bash or MSYS2:

    ./build.sh          # dist/TCViewer/ and dist/TCViewer.zip
    ./build.sh test     # also the test tools in build/

`tools/fetch-deps.sh` re-downloads the third-party files in `third_party/` and `app/vendor/`
(only needed to change a version; the files are in the repository). It also applies three
small patches to three.js's USD and 3D Studio loaders, described there.

To try a build without installing it, run `test\try-in-tc.bat`: it starts a second Total
Commander with a throwaway configuration in which TCViewer is the only lister plugin.

## Test

`test/harness.cpp` stands in for Lister: it loads the plugin into its own window and runs
actions given on the command line (load, next, close, script in the page, screenshots, …):

    test/run.sh "load:@S\guide.md" "until:tcv.state.loadedId==1" "shot:@B\guide.png" close

`test/corpus.sh` runs every file and folder in `test/samples` through the
harness and checks that each is shown in the view meant for its kind (`test/expect.sh`), that
files which are not what their extension says are declined, and that the page reported no
script errors. `test/mtl-paths.sh` checks that OBJ models find their material libraries and
textures however these are named. `test/views.sh` checks what stays from one file to the next
(nothing per file; the zoom and place of a picture; the camera on a model, exactly, also for a
model of another size and one written anew; what is set on a model; until the view is
closed) and that a file that changes while it is shown is shown anew, in place. `test/markdown.sh` checks what
the Markdown preview makes of HTML written into a file (the cases are in
`test/markdown-cases.js`: nothing may make what follows it disappear, and HTML that is closed
must go on working), and that a long file is shown to its last line. `test/tables.sh` checks
the tables of text files (the cases are in `test/table-cases.js`: the tables found in JSON
texts of many shapes, and the rows of CSV texts, malformed ones among them; every value and
key of a text must be somewhere in what is shown), how a JSON file is shown (as tables where
it is mostly tables, Table / Formatted / Raw, tabs, a text that is no JSON) and that a table
stays as it is looked at while its file changes. `test/modes.sh` checks the ways a model is
drawn: which are on offer for what a file holds, and that Solid wire and Textured wire draw
the surfaces and the lines over them. `test/thumbs.sh` checks
the thumbnails (the harness's `thumb` action asks for one and says what is in it): that the
outermost pixels of a picture are the edges of its thumbnail, that a small picture is not
enlarged and a photo is turned, and that a model is inside with all of it and fills the
thumbnail in one direction. `test/selection.sh` checks the view of several files at once (the
harness's `select` action says what is selected, in place of Total Commander's file list): the
tiles of the sheet, all as large to each other as they are and none over another, fitting and
zooming, a picture that is added or cannot be read, the models of a scene and their names, and
the file under the cursor coming back when the selection ends.

Two tests use the real Total Commander, each in an instance of its own that is closed again
at the end. Your own configuration is only read:

- `test/tc-smoke.sh` opens a sample in the standalone Lister (with a minimal throwaway
  configuration) and passes if the file is shown and a forwarded Esc closes it.
- `test/tc-quickview.sh walk` opens the Quick View panel, moves the cursor over folders and the
  files of `test/samples` and checks that the plugin showed exactly those it has a
  view for. Without `walk` it runs the actions given and takes screenshots (`test/tcdrive.cpp`:
  crops, pixel colours, the window tree, `panel`, which prints what Total Commander says about
  its file lists and their selection, and `settle` / `lister`, which time how long a file
  takes to appear in Quick View or in a Lister window). A selection is tried with it like
  this, with nothing but pictures (or nothing but models) in the folder it shows (3302 is
  `cm_SelectAllFiles`, 524 `cm_ClearAll`):
  `rm -rf build/tc/files; TCV_FILES="test/samples/images/*.png" test/tc-quickview.sh wait:2500 cmd:3302 wait:2000 "shot:@B\selection.png" cmd:524 wait:1000`.
  This instance runs on a copy of your
  configuration (`test/tc-config.sh`), so that it looks like your Total Commander; in the copy
  every reference to the real configuration folder is rewritten to the copy, and the script
  refuses to start if one is left.

## Not there yet

Blender and Alembic models, playing AVI inside the plugin, and a timeline for animations.
