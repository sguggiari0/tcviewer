# TCViewer

A lister plugin (WLX, 64-bit) for [Total Commander](https://www.ghisler.com/) that shows text
files the way Sublime Text does, in Lister (F3) and in the Quick View panel (Ctrl+Q):

| Files | View |
|---|---|
| Code (`py`, `lua`, `luau`, `js`, `ts`, `ps1`, `bat`, `h`, `cpp`, `cs`, …) | Syntax highlighting, Monokai, Consolas, line numbers, folding |
| Text (`txt`, `log`, `todo`) | Same look, no highlighting |
| Markdown (`md`) | Rendered **preview**, or raw |
| CSV / TSV | Sortable **table**, or raw |
| JSON | Re-indented and foldable, or raw |

The status bar switches between the formatted and the raw view (remembered per kind of file)
and shows size, encoding, line endings and language.

## Install

1. In Total Commander, press Enter on `dist/TCViewer.zip` and confirm the installation.
2. Open *Configuration > Options > Plugins > Lister plugins (.WLX) > Configure* and move
   `tcviewer` **to the top**. Total Commander asks the plugins in list order, so a plugin
   above it that also claims `txt`, `md`, `py`, … would win.

Total Commander only sends the plugin the extensions in its *detect string*, shown in that same
dialog: about 125 by default (the common languages and text formats, see `kExtensions` in
`src/tcviewer.cpp`). Edit it there to add or remove file types; an extension without a grammar
is shown as plain text. Files that are binary or larger than `MaxFileSizeMB` are left to Total
Commander's built-in viewer. Requires the WebView2 runtime (part of Windows 11).

To update an installed copy: restart Total Commander first (it cannot replace the plugin once
it has been used in that session), then open the new zip. Total Commander keeps the detect
string it stored at the first installation, so after an update that changes the extension list,
remove the plugin in the dialog above and add it again (and move it back to the top).

To try the plugin without installing it, run `test\try-in-tc.bat`: it starts a second Total
Commander with a throwaway configuration in which TCViewer is the only lister plugin.

## Keys

The keys work when the view has the focus (click into it; in Lister it has the focus anyway).

| Key | Action |
|---|---|
| Ctrl+R | Formatted / raw |
| Ctrl+F | Find (F7 / F3 use Total Commander's own search dialog) |
| Ctrl+wheel, Ctrl+Plus / Minus / 0 | Font size (remembered) |
| Arrows, PgUp / PgDn, Home / End | Scroll |
| Ctrl+A, Ctrl+C | Select all, copy |
| Everything else (N, P, W, 1–8, Esc, Tab, …) | Passed on to Total Commander |

## Settings

`tcviewer.ini` next to the plugin: colour scheme (any [Ace theme](https://ace.c9.io/build/kitchen-sink.html)),
font, size limit, and whether one WebView2 is kept alive between files (instant previews, at
the cost of an idle browser process staying in memory).

## How it works

`src/tcviewer.cpp` is a thin host: it implements the lister interface, puts a WebView2 into
the plugin window and tells the web app in `app/` which file to show. The web app does the
rest with existing libraries:

| Library | Used for |
|---|---|
| [Ace](https://ace.c9.io/) | Editor, syntax highlighting, themes, find |
| [marked](https://marked.js.org/) + [DOMPurify](https://github.com/cure53/DOMPurify) + [github-markdown-css](https://github.com/sindresorhus/github-markdown-css) | Markdown preview |
| [PapaParse](https://www.papaparse.com/) + [Tabulator](https://tabulator.info/) | CSV table |

Own code on the web side: `app/app.js` (glue), `app/app.css`, and `app/mode-luau.js`, a
Lua/Luau grammar for Ace (Ace's own knows little more than keywords).

Viewed files are treated as untrusted: Markdown is sanitized, a content security policy only
lets the app's own scripts run, and the page cannot navigate away; links open in the browser.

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

`test/tc-smoke.sh` checks the real thing: it opens a sample in Total Commander's own Lister
(with a throwaway configuration) and passes if the file is shown and a forwarded Esc closes it.

## Roadmap

Next file types, to be added as further views in `app/` (the host already serves any local
file to the page): documents (pdf, html), images (png, jpg, psd, svg, webp), video (mp4, webm),
audio (wav, mp3), fonts (ttf), 3D models (obj, fbx, blend).
