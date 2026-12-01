# TCViewer

A lister plugin (WLX, 64-bit) for [Total Commander](https://www.ghisler.com/) that previews
files and folders in Lister (F3) and in the Quick View panel (Ctrl+Q): text and code the way
Sublime Text shows them, and pictures, sound, video, documents, 3D models, programs, archives:

| Files | View |
|---|---|
| Code (`py`, `lua`, `luau`, `js`, `ts`, `ps1`, `bat`, `h`, `cpp`, `cs`, …) | Syntax highlighting, Monokai, Consolas, line numbers, folding |
| Text (`txt`, `log`, `todo`) | Same look, no highlighting |
| Markdown (`md`) | Rendered **preview**, or raw |
| CSV / TSV | Sortable **table**, or raw |
| JSON | Re-indented and foldable, or raw |
| Images (`png`, `jpg`, `gif`, `bmp`, `ico`, `webp`, `avif`, `svg`, `tiff`, `heic`, `psd`) | The picture at 100 %, zoomable; `svg` also as source |
| Folders | What they contain: totals, and the children by size |
| Audio, video (`mp3`, `wav`, `flac`, `ogg`, `opus`, `m4a`, `mp4`, `webm`, `mov`, `mkv`) | Player, ready to play (or playing, with **Autoplay**) |
| Other video (`avi`, `wmv`, `mpg`) | A still, the details, and a button to open it in its player |
| Documents (`pdf`, `html`) | The PDF viewer; the rendered page, or its source |
| Office documents (`docx`, `odt`, `rtf`, `pptx`) | Pages with the text, formatting, tables and pictures; slides |
| Spreadsheets (`xlsx`, `ods`) | Sortable table per sheet |
| Fonts (`ttf`, `otf`, `woff`, `woff2`) | Specimen set in the font, with its names and glyph count |
| 3D models (`obj`, `stl`, `ply`, `gltf` / `glb`, `fbx`, `dae`, `3mf`, `3ds`, `usd*`, `x3d`, `x`, `wrl`, `step`) | The model, to turn, move and zoom; as wireframe, plain, textured or lit |
| Programs (`exe`, `dll`, `sys`, Total Commander plugins, …) | Icon, description, version, company, and what the file is |
| Archives (`zip`, `7z`, `rar`, `tar`, `gz`, `cab`, `iso`, …) | What is in them: totals, and the list of entries |
| Any other text file | Plain text, same look |

The status bar switches between the formatted and the raw view (remembered per kind of file)
and shows size, encoding, line endings and language.

Images are shown in the top left corner at 100 %: one image pixel per screen pixel, whatever
the display scaling. A picture larger than the view can be dragged or scrolled; **Fit** shrinks
it to the view (Lister's own "fit to window" option switches it too). Transparent areas get a
checkerboard, which **Checker** switches off (then the view's background shows through).
Animated GIFs play. The status bar gives the size in pixels, the colour format, frames / icon
sizes / layers, the resolution if the file states one, the file size and the zoom. TIFF, HEIC
and JPEG XR are decoded by the codecs installed in Windows (a file Windows cannot decode is
left to Total Commander); of a Photoshop file the flattened image stored in it is shown.

A folder is shown with its path, what it contains directly, the number of files and folders
below it and their total size, its dates and attributes, and a list of its children (sortable
by name, extension, size, number of files inside, or date) with the
size of each (a subfolder's is that of everything in it), the largest first once all are
counted. Counting happens in the background and stops when you move on; links to other folders
are listed but not followed. On the `..` entry the folder the panel is in is shown.

Audio and video are played by the browser engine's own player. Nothing starts by itself unless
**Autoplay** is switched on in the status bar (remembered): otherwise the file is shown ready
to play, a video with its first frame at its own size or smaller, to fit. The status bar gives
the duration, for video the frame size and rate, the codec, for audio the sample rate and
channels, and the bit rate (for a video also what its sound is). An audio file is introduced by its title, artist, album, year and
genre, with the cover stored in it if there is one; further tags that Windows knows of
(album artist, track, composer, publisher, copyright, comment, ...) are listed below
the player. Played are the formats the engine supports: MP3, WAV, FLAC, Ogg, Opus, AAC / M4A,
MP4, WebM, QuickTime, Matroska.

AVI, WMV and MPEG files the engine cannot play. They are shown with a still (the picture
Explorer shows for them), their details, and a button that opens them in the program they are
associated with. The plugin takes them rather than leaving them to Total Commander's own
player because that player, once on screen, also keeps the files that follow (MP4, MOV, ...)
to itself without asking the plugins. To have Total Commander play them again, exclude them in
the detect string (see Install).

A PDF opens in the browser engine's PDF viewer (pages, zoom, search, text selection). An HTML
file is shown as the page it is, or as its source. HTML files are not trusted: scripts in them
do not run, and a link to the web opens in your browser rather than in the view. Searching in
a PDF is the PDF viewer's own (the magnifier in its bar).

Word files are rendered by docx-preview (pages with their size and margins, styles, lists,
tables, pictures, headers and footers) and spreadsheets are read by SheetJS (cell values as
formatted in the file), one sheet at a time with the sheets' names above the table; a formula
without a stored result appears as the formula. OpenDocument Text and RTF files are shown by
readers of the plugin's own (`app/office.js`) as one long page with their text, basic
formatting, headings, lists, tables and pictures, and PowerPoint files slide by slide, with
texts and pictures where the slide, its layout or its master put them. Those are previews,
not renditions: charts, drawn shapes, footnotes and the like are not shown. The same readers
stand in for Word and Excel files a library fails on.

A font is shown by a specimen set in it: its name, family, style, version and glyph count,
sample lines in rising sizes, the common characters, then every character it has a glyph for,
and at the end the notices stored in the file (designer, foundry, copyright, licence).

A 3D model is shown in a grey viewport over a ground grid (fine lines one step apart, stronger
ones every ten; a step is one unit for a model a few units large, and a suitable power of ten
otherwise), with the axes at the origin (x red, y green, z blue, one step long) and, in the
top right corner, how the axes are turned. Materials and textures are those the file names
(taken from next to it). Drag turns the model, the right mouse button (or Ctrl / Shift and
drag) moves it, the wheel zooms, Home brings back the first view. The status bar switches
how it is drawn (remembered): **Wire** (black wireframe), **Solid** (plain grey, lit from
beside the camera), **Textured** (its materials and textures, lit the same way and softly
from all around) and **Lit** (its materials under the lights the file itself contains). Only
what a file has is on offer: an STL file has no materials, so there is no Textured; most
files have no lights, so there is no Lit.

A model with a skeleton gets **Skeleton** (show the bones) and **Skin** (hide the meshes);
one with animations gets **Play** (also Space) and, if there are several, a button that
steps through them. The model is shown the way its file means it: with z up where the file
or its format says so, mirrored for a left-handed one. The status bar counts objects,
triangles, vertices, lights, bones and animations, and gives the size, the up axis and the
unit (where the file or its format states them) and the grid step. Models in a text format
can also be read as text (**Raw**).

OBJ, STL, PLY, glTF, FBX, Collada, 3MF, 3D Studio, USD (`usd`, `usda`, `usdc`, `usdz`) and
VRML files are loaded by three.js; X3D and DirectX `x` (text) files by readers of the
plugin's own (`app/model-formats.js`); STEP files (CAD) by OpenCascade, which takes a
second or two and is the largest part of the plugin (7 MB). Not shown: Blender (`blend`) and
Alembic (`abc`) files, for which no reader exists that runs in a browser; export them to one
of the formats above.

A program file (application, library, driver, plugin) is shown by what it says about itself:
its icon, description, product, company, version and copyright, whether it is 32 or 64 bit and
for which processor, whether it carries a digital signature (which is not verified), the
libraries it uses and its sections.

An archive is shown by what is in it: format, number of files and folders, unpacked and packed
size, comment, and the sortable list of its entries. The directory of a zip file (also `jar`,
`apk`, `epub`, `cbz`, …) is read by the plugin, with packed sizes and encryption; other
formats are listed by the `tar` program that is part of Windows 10 and 11. Nothing is
unpacked. **In Quick View, Total Commander by default unpacks a readme from an archive and
shows that instead of asking a plugin.** To see the archive itself there, add
`QuickViewUnzipReadMe=0` to the `[Configuration]` section of `wincmd.ini` (close Total
Commander first; *Configuration > Change Settings Files Directly* opens the file).

## What to give to someone who only wants to use it

`dist/TCViewer.zip`, nothing else: it holds the plugin (`tcviewer.wlx64`), the WebView2 loader
(`WebView2Loader.dll`), the settings file (`tcviewer.ini`), the web app with its libraries
(`app/`, with their licences) and `pluginst.inf`, which makes Total Commander offer to install
it. Needed on that computer: Windows 10 or 11 (64-bit), Total Commander 64-bit, and the
WebView2 runtime, which is part of Windows 11 and of current Windows 10 (otherwise:
Microsoft's "Evergreen WebView2 Runtime" installer). Nothing has to be built or downloaded,
and the plugin does not use the network.

## Install

1. In Total Commander, press Enter on `dist/TCViewer.zip` and confirm the installation.
2. Open *Configuration > Options > Plugins > Lister plugins (.WLX) > Configure* and move
   `tcviewer` **to the top**. Total Commander asks the plugins in list order, so a plugin
   above it would get its files first.
3. Optional, to preview archives in Quick View: `QuickViewUnzipReadMe=0` (see above).

Total Commander asks the plugin about every file and folder (its *detect string*, shown in
that same dialog, is just `MULTIMEDIA`, which also puts it before Total Commander's own
picture and media handling). The plugin looks at the start of the file and declines what it
has no view for, which Total Commander then shows itself: binary files of unknown kinds, text
larger than `MaxFileSizeMB`, pictures, models and documents larger than `MaxImageSizeMB`, and
files that are not what their extension says. To keep kinds of file away from the plugin, put
a condition into the detect string, for example `MULTIMEDIA & !(EXT="AVI" | EXT="ZIP")`;
to leave folders to Total Commander, `MULTIMEDIA & EXT!=""` (which also leaves out files
without an extension). Requires the WebView2 runtime (part of Windows 11).

To update an installed copy: restart Total Commander first (it cannot replace the plugin once
it has been used in that session), then open the new zip. Total Commander keeps the detect
string it stored at the first installation, so when coming from a version that listed
extensions there (before 0.2),
remove the plugin in the dialog above and add it again (and move it back to the top).

To try the plugin without installing it, run `test\try-in-tc.bat`: it starts a second Total
Commander with a throwaway configuration in which TCViewer is the only lister plugin.

## Keys

The keys work when the view has the focus (click into it; in Lister it has the focus anyway).

| Key | Action |
|---|---|
| Ctrl+R | Formatted / raw |
| Ctrl+F | Find (F7 / F3 use Total Commander's own search dialog) |
| Ctrl+wheel, Ctrl+Plus / Minus / 0 | Font size (remembered); for an image: zoom, Ctrl+0 = 100 % |
| Plus / Minus (image) | Zoom in / out |
| Arrows, PgUp / PgDn, Home / End | Scroll |
| Space, Left / Right, Up / Down, M (audio, video) | Play / pause, seek 5 s, volume, mute |
| Drag, right drag, wheel, Home, Space (3D model) | Turn, move, zoom, back to the first view, play / pause an animation |
| Ctrl+A, Ctrl+C | Select all, copy |
| Everything else (N, P, W, 1–8, Esc, Tab, …) | Passed on to Total Commander |

## Settings

`tcviewer.ini` next to the plugin: colour scheme (any [Ace theme](https://ace.c9.io/build/kitchen-sink.html)),
background, font, size limits, and whether one WebView2 is kept alive between files (instant
previews, at the cost of an idle browser process staying in memory).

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
  `<file name> - <plugin file name>` for every lister plugin and has no setting to turn it off
  (an empty plugin name gives `name - `). Only the label can be changed, by renaming
  `tcviewer.wlx64`.

## How it works

`src/tcviewer.cpp` is a thin host: it implements the lister interface, puts a WebView2 into
the plugin window and tells the web app in `app/` which file to show. The web app does the
rest with existing libraries:

| Library | Used for |
|---|---|
| [Ace](https://ace.c9.io/) | Editor, syntax highlighting, themes, find |
| [marked](https://marked.js.org/) + [DOMPurify](https://github.com/cure53/DOMPurify) + [github-markdown-css](https://github.com/sindresorhus/github-markdown-css) | Markdown preview |
| [PapaParse](https://www.papaparse.com/) + [Tabulator](https://tabulator.info/) | CSV table |
| The browser engine itself | PNG, JPEG, GIF, BMP, ICO, WebP, AVIF, SVG |
| Windows Imaging Component (the codecs installed in Windows), from the plugin | TIFF, HEIC, JPEG XR (converted to PNG on a thread of their own), and the details of every image |
| [ag-psd](https://github.com/Agamnentzar/ag-psd) | Photoshop files |
| The browser engine's media player, streaming from host names mapped to the drives | Audio, video |
| Windows' property system, from the plugin | Details and tags of audio and video files |
| The browser engine's PDF viewer; a sandboxed frame | PDF; HTML |
| [docx-preview](https://github.com/VolodymyrBaydalka/docxjs) + [JSZip](https://stuk.github.io/jszip/) | Word files |
| [SheetJS](https://sheetjs.com/) (mini build) | Excel and OpenDocument spreadsheets |
| Own readers (`app/office.js`), unzipping with the browser engine | OpenDocument Text, PowerPoint, RTF; fallback for Word and Excel |
| The browser engine's font loading | Fonts |
| [three.js](https://threejs.org/) with its loaders and orbit controls | 3D models |
| [occt-import-js](https://github.com/kovacsv/occt-import-js) (OpenCascade as WebAssembly, in a worker) | STEP files |
| Own readers (`app/model-formats.js`) | X3D and DirectX models |
| Windows' version and icon functions, and a reader for program headers, in the plugin | Programs |
| A zip directory reader in the plugin; `tar.exe` of Windows for other formats | Archives |
| Windows' thumbnails, from the plugin | Still of a video that is not played, cover of an audio file |

Own code on the web side: `app/app.js` (glue), `app/app.css`, `app/office.js` (readers for
office documents, loaded when one is opened), and `app/mode-luau.js`, a
Lua/Luau grammar for Ace (Ace's own knows little more than keywords).

Viewed files are treated as untrusted: Markdown is sanitized, a content security policy only
lets the app's own scripts run, and the page cannot navigate away; links open in the browser.
An HTML file is shown in a sandboxed frame, in which scripts do not run and which cannot reach
the app; the plugin keeps frames from going anywhere but to local content.

## Build

Needs MSYS2 with the UCRT64 `g++` (`C:\msys64\ucrt64`); run from Git Bash or MSYS2:

    ./build.sh          # dist/TCViewer/ and dist/TCViewer.zip
    ./build.sh test     # also the test tools in build/

`tools/fetch-deps.sh` re-downloads the third-party files in `third_party/` and `app/vendor/`
(only needed to change a version).

## Test

`test/harness.cpp` stands in for Lister: it loads the plugin into its own window and runs
actions given on the command line (load, next, close, script in the page, screenshots, …):

    test/run.sh "load:@S\guide.md" "until:tcv.state.loadedId==1" "shot:@B\guide.png" close

`test/corpus.sh` runs every file in `test/samples` and `test/preview_samples` through the
harness: folders, text, code, images, audio, video, documents, fonts, models, programs and
archives must be shown, everything
else (archives, and files that are not what their extension says) must be declined so that Total
Commander shows it itself.

Two tests use the real Total Commander, each in an instance of its own that is closed again
at the end. Your own configuration is only read:

- `test/tc-smoke.sh` opens a sample in the standalone Lister (with a minimal throwaway
  configuration) and passes if the file is shown and a forwarded Esc closes it.
- `test/tc-quickview.sh walk` opens the Quick View panel, moves the cursor over folders and the
  files of `test/preview_samples` and checks that the plugin showed exactly those it has a
  view for (`test/expect.sh`). Without `walk` it takes a screenshot (`test/tcdrive.cpp` has more actions:
  crops, pixel colours, the window tree, and `settle` / `lister`, which time how long a file
  takes to appear in Quick View or in a Lister window), which is how the colours and the
  footer were matched.
  This instance runs on a copy of your configuration (`test/tc-config.sh`), so that it looks
  like your Total Commander; in the copy every reference to the real configuration folder is
  rewritten to the copy, and the script refuses to start if one is left.

## Roadmap

Next file types, to be added as further views in `app/` (the host already serves any local
file to the page): Blender and Alembic files, and playing AVI.
