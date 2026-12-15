// TCViewer web app. The plugin (src/tcviewer.cpp) tells this page which file to
// show; the page fetches it from /file/<path> and renders it:
//
//   code / text  -> Ace editor (read-only), Sublime Text look
//   Markdown     -> rendered preview (marked + DOMPurify), or raw in the editor
//   CSV / TSV    -> table (PapaParse + Tabulator), or raw in the editor
//   JSON         -> re-indented in the editor, or raw
'use strict';
(() => {
const webview = window.chrome && window.chrome.webview;
const post = text => webview && webview.postMessage(text);
const $ = id => document.getElementById(id);
const store = {
    get: key => { try { return localStorage.getItem(key); } catch { return null; } },
    set: (key, value) => { try { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch {} },
};

window.addEventListener('error', e => post(`log:error: ${e.message} (${e.filename}:${e.lineno})`));
window.addEventListener('unhandledrejection', e => post(`log:error: ${e.reason && e.reason.stack || e.reason}`));

// Kinds of file that have a formatted view next to the raw text, and the name of that view.
const FORMATTED = { markdown: 'Preview', table: 'Table', json: 'Formatted', image: 'Image', html: 'Preview', rtf: 'Preview', model: 'Model', material: 'Materials' };
// The extension of a file name, in lower case.
const extensionOf = name => (/\.([^.\\\/]+)$/.exec(name) || ['', ''])[1].toLowerCase();
const kindOf = ext =>
    /^(md|markdown|mdown|mkd)$/.test(ext) ? 'markdown' :
    /^(csv|tsv)$/.test(ext) ? 'table' :
    /^(json|jsonc|json5|jsonl|ndjson)$/.test(ext) ? 'json' :
    /^(html?|xhtml)$/.test(ext) ? 'html' :
    ext === 'pdf' ? 'pdf' :
    ext === 'rtf' ? 'rtf' :
    /^(docx|docm|odt|pptx)$/.test(ext) ? 'office' :
    /^(xlsx|xlsm|ods)$/.test(ext) ? 'sheets' :
    /^(ttf|otf|woff2?)$/.test(ext) ? 'font' :
    /^(avi|wmv|mpe?g)$/.test(ext) ? 'still' :
    ext === 'mtl' ? 'material' :
    /^(obj|stl|ply|gltf|glb|fbx|dae|3mf|3ds|usd[acz]?|x3d|x|wrl|step|stp|blocks)$/.test(ext) ? 'model' :
    /^(exe|dll|sys|ocx|cpl|scr|drv|efi|mui|ax|pyd|node|com|w[lcfd]x(64)?)$/.test(ext) ? 'program' :
    /^(zip|cbz|jar|apk|epub|whl|nupkg|vsix|xpi|war|aar|kmz|ipa|7z|rar|tar|gz|tgz|bz2|tbz2|xz|txz|zst|cab|iso|cbr|cb7|cpio|lzh)$/.test(ext) ? 'archive' :
    /^(mp3|wav|flac|ogg|oga|opus|m4a|aac|weba)$/.test(ext) ? 'audio' :
    /^(mp4|m4v|webm|mov|mkv|ogv)$/.test(ext) ? 'video' :
    /^(png|apng|jpe?g|jfif|gif|bmp|ico|webp|avif|svg|tiff?|heic|heif|jxr|wdp|psd|psb)$/.test(ext) ? 'image' : 'code';
// The raw text is on offer for every formatted kind that is text: of the images, only SVG; of
// the 3D models, those in a text format.
const hasRawView = () => state.kind in FORMATTED && (state.kind !== 'image' || state.ext === 'svg') && (state.kind !== 'model' || MODEL_TEXT.test(state.ext));

// Extensions Ace's own list does not know or gets wrong (.fs is Forth there, .conf
// Cuttlefish), and fence names used in Markdown.
const MODE_BY_EXT = {
    lua: 'luau', luau: 'luau', pyw: 'python', pyi: 'python', psm1: 'powershell', psd1: 'powershell',
    hxx: 'c_cpp', inl: 'c_cpp', fs: 'fsharp', el: 'lisp', gradle: 'groovy', hlsl: 'glsl', shader: 'glsl',
    jsonc: 'json5', jsonl: 'json', ndjson: 'json', xsd: 'xml', xsl: 'xml', plist: 'xml',
    conf: 'ini', env: 'ini', editorconfig: 'ini', gitattributes: 'gitignore',
    graphql: 'graphqlschema', dockerfile: 'dockerfile', mk: 'makefile', hcl: 'terraform',
    svelte: 'html', mdx: 'markdown',
};
const MODE_BY_FENCE = { 'c++': 'c_cpp', 'c#': 'csharp', shell: 'sh', zsh: 'sh', console: 'sh', pwsh: 'powershell', docker: 'dockerfile', text: 'text', plaintext: 'text' };

const settings = {
    theme: 'monokai', fontFamily: 'Consolas', fontSize: 10, acp: 1252, background: '', backgroundAuto: false, dark: true,
    statusBackground: '', statusForeground: '', dateFormat: 'yyyy-MM-dd', timeFormat: 'HH:mm', drives: '',
};
const state = {
    id: 0,           // id of the latest load request (0: nothing to show)
    loadedId: 0,     // id of the request that is on screen
    path: '', name: '', ext: '', kind: 'code',
    text: '', encoding: '', eol: '', size: 0,
    raw: false,      // show the raw text of a kind that has a formatted view
    wrap: false,
    pane: '',        // editor | preview | table | image | tiles | folder | media | document | office | font | model | program | archive | binary | material | message
    sheets: null,    // of a spreadsheet: [{ name, rows }], and the one shown
    sheet: 0,
    autoplay: false,
    modelMode: '',   // how a 3D model is drawn: wire | solid | solidwire | textured | texturedwire | lit
    showSkeleton: false, showSkin: true,   // of a rigged 3D model
    tabled: false,   // a JSON file is on screen as its tables (see showJsonTable)
    tableTitle: '',   // ... and this is the one of its tables that is shown
    showGrid: true, showAxes: true,   // the ground grid of the 3D view; its axes (at the origin and in the corner)
    showNames: true,   // of several models shown at once: their names over them
    selection: null,   // the files selected in Total Commander's list, where they are shown at once: { files: [{ path, size, modified }], total, models }
    binaryAll: false,   // the dump of a binary file goes over all of it, not just its first 16 KB
    image: null,     // the picture in the image pane: { width, height, transparent }
    zoom: 1, checker: true, shownZoom: 1,
    scale: 'zoom',   // how an image is sized: zoom (by state.zoom) | fit (shrunk to the view if larger) | fill (as large as the view lets it be)
    scaleChosen: 'zoom',   // the sizing chosen in the status bar, which the next image gets; `scale` differs from it while a fitted or filled image is zoomed by hand
    smooth: 'auto',   // how an enlarged image is drawn: auto (smooth, pixels from 200 %) | nearest | bilinear | bicubic
    folderBy: 'contents',   // how a folder is shown: contents (its children) | extension (all files below it, by extension)
    materialShape: 'sphere',   // the solid the samples of a material library are made of
    info: '',
};
let hostWrap = false;    // word wrap as last set in Total Commander
let hostFit = false;     // "fit to window" as last set in Total Commander
let table = null;        // Tabulator instance while the table pane is in use
let tableHit = -1;       // row of the last search hit in the table
let lastPercent = -1;
let renders = 0;         // bumped whenever the content to show changes, so that a slow render can tell it is stale

// --- editor ------------------------------------------------------------------

ace.config.set('basePath', 'vendor/ace');
ace.config.setDefaultValue('session', 'useWorker', false);   // no linting, this is a viewer
ace.config.setModuleUrl('ace/mode/luau', 'mode-luau.js');      // our own Lua / Luau grammar
const modelist = ace.require('ace/ext/modelist');
const editor = ace.edit('editor', {
    readOnly: true,
    showPrintMargin: false,
    highlightActiveLine: false,
    highlightGutterLine: false,
    fadeFoldWidgets: true,
    dragEnabled: false,
});
// Without a caret the keys scroll, as in Lister.
const scrollLines = n => editor.renderer.scrollBy(0, n * editor.renderer.lineHeight);
const scrollColumns = n => editor.renderer.scrollBy(n * editor.renderer.characterWidth, 0);
for (const [key, exec] of Object.entries({
    'Up': () => scrollLines(-1),
    'Down': () => scrollLines(1),
    'Left': () => scrollColumns(-4),
    'Right': () => scrollColumns(4),
    'PageUp': () => editor.scrollPageUp(),
    'PageDown': () => editor.scrollPageDown(),
    'Home|Ctrl-Home': () => editor.renderer.scrollToY(0),
    'End|Ctrl-End': () => editor.renderer.scrollToY(Infinity),
})) editor.commands.addCommand({ name: 'view-' + key, bindKey: key, exec, readOnly: true });

function modeForFile(name, ext) {
    return 'ace/mode/' + (MODE_BY_EXT[ext] || modelist.getModeForPath(name).name);
}

// Small corrections to Ace's grammars where they differ visibly from Sublime Text.
const MODE_TWEAKS = {
    'ace/mode/python': rules => {   // "def" and "class" are storage types (blue italic), not keywords
        for (const rule of rules.start) if (Array.isArray(rule.token) && rule.token[2] === 'entity.name.function') rule.token[0] = 'storage.type';
    },
    'ace/mode/json': rules => rules.start.unshift({ token: 'constant.language', regex: 'null\\b' }),
    'ace/mode/json5': rules => rules.start.unshift({ token: 'constant.language', regex: 'null\\b' }),
};
const modes = {};
function loadMode(path) {
    return modes[path] || (modes[path] = new Promise(resolve => {
        setTimeout(resolve, 3000);   // a mode that fails to load just means no highlighting
        ace.config.loadModule(['mode', path], module => {
            const tweak = module && module.Mode && MODE_TWEAKS[path];
            if (tweak) {
                const getTokenizer = module.Mode.prototype.getTokenizer;
                module.Mode.prototype.getTokenizer = function () {
                    if (!this.$highlightRules) {
                        this.$highlightRules = new this.HighlightRules(this.$highlightRuleConfig);
                        tweak(this.$highlightRules.getRules());
                    }
                    return getTokenizer.call(this);
                };
            }
            resolve();
        });
    }));
}

async function showEditor(text, mode) {
    const turn = renders;
    await loadMode(mode);
    if (turn !== renders) return;
    const session = ace.createEditSession(text, mode);
    session.setUseWrapMode(state.wrap);
    session.on('changeScrollTop', reportPercent);
    const old = editor.session;
    editor.setSession(session);
    old.destroy();
    state.info = plural(session.getLength(), 'line');
    show('editor');
    editor.resize(true);
}

// The colours around the editor follow the editor's theme. The background is the theme's own,
// unless another one is configured: Total Commander's panel colour (used when it suits the theme,
// i.e. a dark one for a dark theme) or a fixed colour.
function syncTheme() {
    const theme = editor.renderer.theme;
    if (!theme || !theme.cssClass) return;   // still loading
    editor.container.style.backgroundColor = '';
    const style = getComputedStyle(editor.container);
    let rgb = (style.backgroundColor.match(/\d+/g) || [39, 40, 34]).slice(0, 3).map(Number);
    if (/^#[0-9a-f]{6}$/i.test(settings.background)) {
        const own = [1, 3, 5].map(i => parseInt(settings.background.substr(i, 2), 16));
        const dark = own[0] * 0.299 + own[1] * 0.587 + own[2] * 0.114 < 128;
        if (!settings.backgroundAuto || dark === !!theme.isDark) {
            rgb = own;
            editor.container.style.backgroundColor = settings.background;
        }
    }
    const root = document.documentElement;
    root.style.setProperty('--bg', `rgb(${rgb})`);
    root.style.setProperty('--fg', style.color);
    root.classList.toggle('dark', !!theme.isDark);
    $('markdown-css').href = `vendor/github-markdown-css/github-markdown-${theme.isDark ? 'dark' : 'light'}.css`;
    post('bg:' + rgb.map(n => n.toString(16).padStart(2, '0')).join(''));
}
editor.renderer.on('themeLoaded', syncTheme);

// One device pixel in CSS px (for hairlines), and the height of the status bar: the footer of
// Total Commander's panels is 29 px high at 150 %, and in Quick View the lowest 3 px of that
// are covered by the panel's frame. Kept in whole device pixels so the top lines meet exactly.
// The status bar has the colours of the footer of Total Commander's file panels. In dark mode
// those are TC's "dark background / foreground" (which can be configured there; the defaults are
// in app.css), with a separator line of a grey halfway between the two, as TC draws it.
function syncStatusColors() {
    const root = document.documentElement;
    const valid = color => /^#[0-9a-f]{6}$/i.test(color) ? color : '';
    const brightness = color => [1, 3, 5].reduce((sum, i) => sum + parseInt(color.substr(i, 2), 16), 0) / 3;
    root.classList.toggle('tc-dark', !!settings.dark);
    const bg = settings.dark && (valid(settings.statusBackground) || '#202020');
    const fg = settings.dark && (valid(settings.statusForeground) || '#dcdcdc');
    const grey = bg && Math.round((brightness(bg) + brightness(fg)) / 2);
    for (const [name, value] of [['--status-bg', bg], ['--status-fg', fg], ['--status-line', bg && `rgb(${grey},${grey},${grey})`]])
        value ? root.style.setProperty(name, value) : root.style.removeProperty(name);
}

let hostHeight = 0;      // true height of the plugin window in device pixels, as told by the plugin
function syncPixel() {
    const dpr = window.devicePixelRatio || 1, root = document.documentElement;
    root.style.setProperty('--px', 1 / dpr + 'px');
    root.style.setProperty('--status-height', (Math.round(29 / 1.5 * dpr) - 3 + 0.05) / dpr + 'px');
    document.body.style.height = hostHeight ? hostHeight / dpr + 'px' : '';   // not the rounded-up 100 %
}
window.addEventListener('resize', syncPixel);
syncPixel();

// Font size in px: the configured size, unless changed with Ctrl+wheel (which is remembered).
const fontPx = () => Number(store.get('fontPx')) || Math.round(settings.fontSize * 96 / 72 * 100) / 100;

function applyFont() {
    const family = `"${settings.fontFamily}", Consolas, "Courier New", monospace`;
    editor.setOptions({ fontFamily: family, fontSize: fontPx() + 'px' });
    document.documentElement.style.setProperty('--font-px', fontPx() + 'px');
    document.documentElement.style.setProperty('--mono', family);
    // The table's column widths depend on the font: it is laid out again (a spreadsheet stays on its sheet).
    clearTimeout(applyFont.timer);
    applyFont.timer = setTimeout(() => {
        if (table && state.loadedId) state.sheets ? showSheet().then(updateStatus) : render();
        else if (hex && state.pane === 'binary') render();   // its rows are measured in that font
    }, 150);
}

const FONT_PANES = ['editor', 'preview', 'table', 'binary'];   // the views set in the configured font
function zoom(step) {
    if (!FONT_PANES.includes(state.pane)) return;
    store.set('fontPx', step ? Math.max(6, Math.min(48, Math.round(fontPx()) + step)) : null);
    applyFont();
}

// --- Markdown ----------------------------------------------------------------

const scripts = {};
const loadScript = src => scripts[src] || (scripts[src] = new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = resolve;
    el.onerror = () => reject(new Error('cannot load ' + src));
    document.head.append(el);
}));

// /file/ URL of a local path (see UrlToPath in tcviewer.cpp).
function fileUrl(path) {
    const unc = path.startsWith('\\\\');
    return '/file/' + (unc ? 'UNC/' : '') + (unc ? path.slice(2) : path).split(/[\\/]/).map(encodeURIComponent).join('/');
}

// Image references in a Markdown file are relative to that file.
function resolveReference(ref) {
    if (/^(https?|data|blob):/i.test(ref)) return ref;
    if (/^file:\/\/\//i.test(ref)) return fileUrl(decodeURIComponent(ref.slice(8)));
    if (/^[a-z]:[\\/]/i.test(ref) || ref.startsWith('\\\\')) return fileUrl(ref.replace(/\//g, '\\'));
    try { return new URL(ref, new URL(fileUrl(state.path), location.origin)).href; } catch { return ref; }
}

let highlightCss = null;
function highlightCodeBlocks(root) {
    const highlighter = ace.require('ace/ext/static_highlight');
    for (const code of root.querySelectorAll('pre > code')) {
        const fence = ((/(?:^|\s)language-(\S+)/.exec(code.className) || [])[1] || '').toLowerCase();
        const byExt = modelist.getModeForPath('x.' + fence).name;
        const mode = MODE_BY_FENCE[fence] || MODE_BY_EXT[fence] || (modelist.modesByName[fence] ? fence : byExt);
        if (!fence || mode === 'text') continue;
        loadMode('ace/mode/' + mode).then(() => highlighter.render(code.textContent.replace(/\n$/, ''), 'ace/mode/' + mode, editor.renderer.theme, 1, true, result => {
            if (!highlightCss) {
                highlightCss = document.createElement('style');
                highlightCss.textContent = result.css;
                document.head.append(highlightCss);
            }
            if (code.parentNode) code.parentNode.innerHTML = result.html;
        }));
    }
}

// HTML written into a Markdown file must not make what follows it disappear, which a stray tag
// can do: after "<title>" or "<script>" the browser reads no more HTML, what is in a <select>
// or an <option> is not shown, and an unclosed <s> strikes out all the rest. So:
//   - an opening tag that is never closed is shown as the text it is: `tool <name>`, `Array<S>`.
//     The same goes for an empty element that says nothing (`<input>`, `<source>` without
//     attributes), and for a tag or comment that is cut off (it runs into the next "<", into
//     a quote that is never closed, or to the end);
//   - the tags of elements whose content is not read as HTML are always text (GitHub does the
//     same: the "disallowed raw HTML" of its Markdown, and a few more of the kind here);
//   - a comment, a processing instruction, a CDATA section, a script or preformatted text that
//     never ends is no HTML at all: it would run to the end of the file;
//   - elements that do not show what is in them are taken out by the sanitizer, which leaves
//     their content in place (see markdownHtml).
const TEXT_TAG = /<(?=\/?(?:title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext|noscript|template|select|frameset)(?:[\s/>]|$))/gi;
const VOID_TAGS = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/;
const BARE_TAGS = /^(?:br|hr|wbr)$/;   // the empty elements that say something without attributes
// Elements whose end tag may be left out, and the ones they are part of: such a tag is HTML
// where it stands by itself, where it has attributes, or inside one of these (which is closed).
const OPEN_ENDED_TAGS = /^(?:p|li|dt|dd|tr|td|th|thead|tbody|tfoot|caption|colgroup|rt)$/;
const HOLDER_TAGS = ['ul', 'ol', 'dl', 'table', 'colgroup', 'ruby'];
// How a piece of HTML begins: a comment (1), a declaration, an instruction or an end tag that
// is none (2), or a tag: the slash of a closing one (3) and its name (4). And what a tag goes
// on with: attributes, a value in quotes running to the closing quote.
const HTML_START = /<(?:(!--)|([!?]|\/(?![a-zA-Z]))|(\/?)([a-zA-Z][^\s/><]*))/g;
const HTML_REST = /(?:[\s/]+|[^\s/><"'=][^\s/><=]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'><][^\s><]*)?)?)*/y;
const COMMENT_END = /--!?>/g;
// How HTML that runs until its end mark begins, and that mark (for an element: its end tag).
const HTML_ENDS = [[/^ {0,3}<!--/, '-->', 2], [/^ {0,3}<\?/, '?>', 0], [/^ {0,3}<!\[CDATA\[/, ']]>', 0], [/^ {0,3}<![A-Z]/i, '>', 0], [/^ {0,3}<(script|style|textarea|pre)(?=[\s>])/i, '', 0]];
let endlessHtml = 0;   // how many such pieces without an end the file being read had so far

// Whether the text begins with HTML of such a kind that has no end: that is no HTML.
function isEndlessHtml(src) {
    // A file full of them is left to marked from here on, which takes each as HTML to the end of
    // the file (as text it would take marked ever longer); what does not end in there is made
    // text all the same (see markStrayTags).
    if (endlessHtml > 20) return false;
    for (const [start, end, overlap] of HTML_ENDS) {
        const match = start.exec(src);
        if (!match) continue;
        const found = end ? src.indexOf(end, match[0].length - overlap) >= 0 : new RegExp(`</${match[1]}>`, 'i').test(src);
        if (!found) endlessHtml++;
        return !found;
    }
    return false;
}

// The pieces of HTML in a text that matter here, read as a browser reads them: the tags, each
// with where it is (at), its name, whether it closes, and its text; and whatever is cut off
// (cut): a comment without its end, a tag that does not get to its ">" (it runs into another
// "<", into a quote that is never closed, or into the end of the text). What is cut off is to
// become text, so the search goes on right behind its beginning: what follows is looked at for
// itself. (Where the end marks are last is found once: a text full of beginnings without an
// end is not searched to its end for each.)
function htmlPieces(text) {
    const pieces = [], lastComment = Math.max(text.lastIndexOf('-->'), text.lastIndexOf('--!>')), lastEnd = text.lastIndexOf('>');
    HTML_START.lastIndex = 0;
    for (let start; (start = HTML_START.exec(text));) {
        const at = start.index;
        if (start[1]) {   // a comment: to its end mark
            if (at + 2 > lastComment) {
                pieces.push({ at, cut: true });
            } else {
                COMMENT_END.lastIndex = at + 2;
                COMMENT_END.exec(text);
                HTML_START.lastIndex = COMMENT_END.lastIndex;
            }
        } else if (start[2]) {   // to the next ">", with no "<" on the way
            const end = at > lastEnd ? -1 : text.indexOf('>', at), next = end < 0 ? -1 : text.indexOf('<', at + 1);
            if (end < 0 || (next >= 0 && next < end)) pieces.push({ at, cut: true });
            else HTML_START.lastIndex = end + 1;
        } else {
            HTML_REST.lastIndex = HTML_START.lastIndex;
            HTML_REST.exec(text);
            const end = HTML_REST.lastIndex, whole = text[end] === '>';
            pieces.push({ at, cut: !whole, close: !!start[3], name: start[4].toLowerCase(), tag: text.slice(at, whole ? end + 1 : end) });
            HTML_START.lastIndex = whole ? end + 1 : end;
        }
    }
    return pieces;
}

// Makes text of the tags that are not HTML (see above) in what marked made of a file.
function markStrayTags(tokens) {
    // The HTML and the text of the file in order, each with the stretch of text it is in (a
    // paragraph, a heading, a cell; however deep in emphasis or links): 0 for HTML by itself.
    // (Not what is in the text that stands for a picture: that is no HTML.)
    const parts = [];
    let stretches = 0;
    const collect = (list, stretch) => { for (const token of list) token.type === 'image' ? 0 : token.tokens ? collect(token.tokens, stretch) : parts.push([token, stretch]); };
    const walk = blocks => {
        for (const token of blocks) {
            if (token.type === 'table') for (const cell of [...token.header, ...token.rows.flat()]) collect(cell.tokens, ++stretches);
            else if (token.type === 'list') for (const item of token.items) walk(item.tokens);
            else if (token.type === 'blockquote') walk(token.tokens);
            else if (token.type === 'html') parts.push([token, 0]);
            else if (token.tokens) collect(token.tokens, ++stretches);
        }
    };
    walk(tokens);
    // From the end, so that every opening tag knows whether a closing one follows.
    const after = new Map(), near = new Map();   // closing tags: those not yet matched in all that follows, and all of the stretch at hand
    const add = (count, name) => count.set(name, (count.get(name) || 0) + 1);
    const take = (count, name) => { const left = count.get(name) || 0; if (left) count.set(name, left - 1); return left > 0; };
    const held = count => HOLDER_TAGS.some(holder => count.get(holder));
    let stretch = 0;
    for (let i = parts.length - 1; i >= 0; i--) {
        const [token, at] = parts[i];
        if (at !== stretch) near.clear();
        stretch = at;
        if (token.type === 'text') token.escaped = false;   // marked hands on as HTML what stands between <code>, <kbd> or <pre> and its end: it is text like any other
        if (token.type !== 'html') continue;
        const pieces = htmlPieces(token.text), text = [];   // text: where a piece is text, from the last such on
        for (let j = pieces.length - 1; j >= 0; j--) {
            const { cut, name, close, tag } = pieces[j], bare = name && !/^<[^\s/>]+[\s/]+[^\s/>]/.test(tag);   // bare: without attributes
            let html = !cut;
            if (html && close) {
                add(after, name);
                if (at) add(near, name);
            } else if (html && VOID_TAGS.test(name)) {
                html = !bare || BARE_TAGS.test(name) || (name === 'col' && held(at ? near : after));
            } else if (html && name === 'rp') {   // what is in it is not shown: only where it belongs
                html = take(after, name) || !!(at ? near : after).get('ruby');
            } else if (html) {
                html = take(after, name) || (OPEN_ENDED_TAGS.test(name) && (!at || !bare || held(near))) ||
                    (tag.endsWith('/>') && !!(after.get('svg') || after.get('math'))) ||   // in a drawing or a formula, a tag can close itself
                    (name === 'a' && /[\s/](?:id|name)\s*=/i.test(tag));   // an anchor to jump to holds nothing
            }
            if (!html) text.push(pieces[j].at);
        }
        if (!text.length) continue;
        const kept = [];   // put together in one go: a large block of HTML may hold thousands of such tags
        let end = token.text.length;
        for (const from of text) {
            kept.push('&lt;' + token.text.slice(from + 1, end));
            end = from;
        }
        token.text = token.text.slice(0, end) + kept.reverse().join('');
    }
    return tokens;
}

// The HTML of a Markdown text, safe to put into the page. Scripts and event handlers are removed
// (and could not run anyway, see the CSP). No styles either: with them a file could lay
// something of its own over the whole view. Nor elements that keep their content to themselves
// (a <video> shows what is in it only where it cannot play): what is in them stays.
function markdownHtml(text) {
    if (!markdownHtml.ready) {
        markdownHtml.ready = true;
        DOMPurify.addHook('afterSanitizeAttributes', node => {
            if (node.nodeName === 'IMG' && node.hasAttribute('src')) node.setAttribute('src', resolveReference(node.getAttribute('src')));
        });
        marked.use({
            hooks: { processAllTokens: markStrayTags },
            tokenizer: { html: src => isEndlessHtml(src) ? undefined : false },   // undefined: not HTML; false: as marked sees it
            renderer: { html: token => token.text.replace(TEXT_TAG, '&lt;') },
        });
    }
    endlessHtml = 0;
    return DOMPurify.sanitize(marked.parse(text, { gfm: true }), {
        FORBID_TAGS: ['style', 'form', 'dialog', 'video', 'audio', 'canvas', 'object', 'datalist', 'meter', 'progress', 'option', 'optgroup'],
        // What goes with its element when that is taken out: the sanitizer's own list (DOMPurify 3.5.0), without sound and video.
        FORBID_CONTENTS: ['annotation-xml', 'colgroup', 'desc', 'foreignobject', 'head', 'iframe', 'math', 'mi', 'mn', 'mo', 'ms', 'mtext', 'noembed', 'noframes',
            'noscript', 'plaintext', 'script', 'selectedcontent', 'style', 'svg', 'template', 'thead', 'title', 'xmp'],
        FORBID_ATTR: ['style'], SANITIZE_NAMED_PROPS: true,
    });
}

// Gives the headings of a Markdown text the anchors that #links go to, named as on GitHub.
function markdownAnchors(article) {
    const seen = new Map();
    for (const heading of article.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
        let slug = heading.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-');
        const n = (seen.get(slug) ?? -1) + 1;
        seen.set(slug, n);
        if (!heading.id) heading.id = 'user-content-' + slug + (n ? '-' + n : '');
    }
}

async function showMarkdown() {
    const turn = renders;
    await Promise.all(['vendor/marked/marked.umd.js', 'vendor/dompurify/purify.min.js', 'vendor/ace/ext-static_highlight.js'].map(loadScript));
    if (turn !== renders) return;
    const article = $('article');
    article.innerHTML = markdownHtml(state.text);
    markdownAnchors(article);
    highlightCodeBlocks(article);
    state.info = plural((state.text.match(/\n/g) || []).length + 1, 'line');
    show('preview');
    $('preview').scrollTop = 0;
}

$('preview').addEventListener('click', e => {
    const link = e.target.closest && e.target.closest('a[href]');
    if (!link) return;
    e.preventDefault();
    const href = link.getAttribute('href');
    if (href.startsWith('#')) {
        const target = document.getElementById('user-content-' + decodeURIComponent(href.slice(1)).toLowerCase());
        if (target) target.scrollIntoView();
    } else if (/^(https?:|mailto:)/i.test(href)) {
        post('open:' + href);   // opened in the default browser by the plugin
    }
});

// --- CSV ---------------------------------------------------------------------

// Gives the focus to what scrolls in a table once it is there, so that the keys scroll it
// without a click first.
function focusGrid(grid, pane) {
    grid.on('tableBuilt', () => {
        const holder = state.pane === pane && grid.element.querySelector('.tabulator-tableholder');
        if (holder) holder.focus({ preventScroll: true });
    });
}

const escapeHtml = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function closeTable() {
    if (table) table.destroy();
    table = null;
    tableHit = -1;
}

// The rows of a CSV or TSV text, each an array of its cells. Whatever the text is like, all of
// it is in them: a row with more cells than the others has them all, and a line with nothing
// in it is a row with nothing in it (only at the end of the text it is none).
function csvRows(text, ext) {
    // What divides the cells is told from the first rows that have something in them (lines of nothing would mislead that).
    const delimiter = ext === 'tsv' ? '\t' : Papa.parse(text, { preview: 20, skipEmptyLines: 'greedy' }).meta.delimiter;
    const options = { delimiter, skipEmptyLines: false }, rows = [];
    // A quote that opens a cell and is never closed would make all the rest of the text that one
    // cell. It is no quote then, but a character of its cell: it is read as one (a character
    // that is not in the text stands in for it meanwhile), and the rows go on behind it.
    const [stand, none] = [1, 2, 3, 4, 5, 6].map(code => String.fromCharCode(code)).filter(character => !text.includes(character));
    let rest = text, stood = false;
    for (let tries = 0; ; tries++) {
        const result = Papa.parse(rest, options), open = none && result.errors.find(error => error.code === 'MissingQuotes');
        if (!open || tries === 50) {   // (so many of them: this text does not mean quotes the way CSV does, and is read without them)
            rows.push(...(open ? Papa.parse(rest, { ...options, quoteChar: none }) : result).data);
            break;
        }
        rows.push(...result.data.slice(0, open.row));   // the rows before the one it is in are as they are
        const begin = open.row ? Papa.parse(rest, { ...options, preview: open.row }).meta.cursor : 0;
        rest = rest.slice(begin, open.index - 1) + stand + rest.slice(open.index);
        stood = true;
    }
    if (stood) for (const row of rows) for (let at = 0; at < row.length; at++) if (row[at].includes(stand)) row[at] = row[at].replaceAll(stand, '"');
    while (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') rows.pop();
    return rows;
}

async function showTable() {
    const turn = renders;
    await loadScript('vendor/papaparse/papaparse.min.js');
    if (turn !== renders) return;
    const rows = csvRows(state.text, state.ext);
    if (!rows.length) throw new Error('no data');
    await showGrid(rows);
}

// What a cell of a table says, for the page: with its spaces as they are (see app.css), and a
// sign where a line ends inside it, so that all of it is on the one line a row has.
const cellHtml = text => escapeHtml(text).replace(/\r\n|\n|\r/g, '<span class="tb-break">↵</span>');
// How wide a character of a font is (the columns of a table are made as wide as their longest text).
function charWidth(font) {
    const probe = document.body.appendChild(document.createElement('span'));
    probe.style.cssText = 'position:absolute;visibility:hidden;font:' + font;
    probe.textContent = '0'.repeat(100);
    const width = probe.getBoundingClientRect().width / 100;
    probe.remove();
    return width;
}

// Shows rows of cell texts (of a CSV file, or of a sheet of a spreadsheet) as a table.
const columnLetters = index => { let letters = ''; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + (n - 1) % 26) + letters; return letters; };

// A sheet of a spreadsheet looks like one: white, with lettered columns, and every row is data.
// A cell of a sheet: a number stands at the right, as in a spreadsheet.
const sheetCell = cell => {
    const value = String(cell.getValue() ?? '');
    if (value.trim() !== '' && !isNaN(value.replace(/,(?=\d{3})/g, ''))) cell.getElement().style.textAlign = 'right';
    return escapeHtml(value);
};
async function showGrid(rows, sheet = false) {
    const turn = renders;
    await loadScript('vendor/tabulator/tabulator.min.js');
    if (turn !== renders) return;
    const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
    // The first row is taken as the header unless it looks like data.
    const hasHeader = !sheet && rows.length > 1 && rows[0].every(cell => cell.trim() !== '' && isNaN(cell));
    const titles = hasHeader ? rows.shift() : [];
    // How many cells a row of a text file is meant to have: as many as there are titles, or as
    // most rows have. A row with more or fewer (and not just nothing) is marked: all of it is
    // shown, in columns of its own where it has more, but something is wrong with it.
    const blank = row => row.length === 1 && row[0] === '';
    const lengths = new Map();
    if (!sheet && !hasHeader) for (const row of rows) if (!blank(row)) lengths.set(row.length, (lengths.get(row.length) || 0) + 1);
    const usual = sheet ? -1 : hasHeader ? titles.length : [...lengths].reduce((most, entry) => entry[1] > most[1] ? entry : most, [width, 0])[0];
    let uneven = 0;
    // One pass over the data: the records for Tabulator, and per column the longest value (for the
    // column width; Tabulator itself would only measure the rows on screen) and whether it is numeric.
    const longest = new Array(width).fill(0), numbers = new Array(width).fill(0), texts = new Array(width).fill(0);
    const data = rows.map(row => {
        const record = {};
        for (let i = 0; i < row.length; i++) {
            const cell = record['c' + i] = row[i];
            if (cell.length > longest[i]) longest[i] = cell.length;
            if (cell.trim() !== '') isNaN(cell.replace(/,(?=\d{3})/g, '')) ? texts[i]++ : numbers[i]++;
        }
        if (usual >= 0 && row.length !== usual && !blank(row)) { record.u = 1; uneven++; }
        return record;
    });
    const wide = charWidth(sheet ? '11pt Calibri, "Segoe UI", sans-serif' : 'var(--font-px) var(--mono)');
    const widthFor = chars => Math.ceil(Math.min(chars, 60) * wide) + 18;
    const columns = [{ title: '', field: '#', formatter: 'rownum', hozAlign: 'right', headerSort: false, frozen: true, resizable: false, cssClass: 'rownum', width: widthFor(String(rows.length).length + 1) }];
    for (let i = 0; i < width; i++) {
        const numeric = numbers[i] > 0 && !texts[i];
        const title = sheet ? columnLetters(i) : titles[i] || `Column ${i + 1}`;
        columns.push({ title: escapeHtml(title), field: 'c' + i, hozAlign: numeric ? 'right' : 'left', sorter: numeric ? 'number' : 'string', width: widthFor(Math.max(longest[i], title.length + 5)),
            ...(sheet ? { headerSort: false, headerHozAlign: 'center', hozAlign: 'left', formatter: sheetCell } : { formatter: cell => cellHtml(String(cell.getValue() ?? '')) }) });
    }
    state.info = `${plural(rows.length, 'row')} × ${plural(width, 'column')}` + (uneven ? `, ${plural(uneven, 'row')} with more or fewer cells` : '');
    $('sheets').hidden = !(state.sheets && state.sheets.length > 1);   // the names of a spreadsheet's sheets
    $('notes').hidden = true;
    await buildGrid(columns, data, JSON.stringify([sheet, columns.map(({ field, title, width }) => [field, title, width])]), sheet);
}

// Puts a table on screen: Tabulator's columns, and a record for every row. `shape` says what
// table it is (its columns, as a text).
async function buildGrid(columns, data, shape, sheet = false) {
    const turn = renders;
    // The same file, shown anew (it changed), with the columns it had: only its rows are exchanged,
    // which leaves the table as it is, scrolled and sorted. Else it is set up anew, sorted as it was.
    let sorted = [];
    if (anew && table && state.pane === 'table') {
        if (table.built && table.shape === shape && await table.replaceData(data).then(() => true, () => false)) {
            if (turn === renders) tableHit = -1;
            return;
        }
        if (turn !== renders) return;
        const fields = new Set(), collect = list => list.forEach(column => column.columns ? collect(column.columns) : fields.add(column.field));
        collect(columns);
        try { sorted = table.getSorters().map(({ field, dir }) => ({ column: field, dir })).filter(({ column }) => fields.has(column)); } catch {}
    }
    closeTable();
    $('table').classList.toggle('sheet', sheet);
    show('table');   // Tabulator measures its container, so that has to be visible first
    const grid = table = new Tabulator($('grid'), {
        data, columns,
        height: '100%',
        layout: 'fitData',
        columnDefaults: { headerSortTristate: true },
        selectableRows: 1,
        placeholder: 'No rows',
        initialSort: sorted,
        rowFormatter: row => { if (row.getData().u) row.getElement().classList.add('uneven'); },   // (see showGrid)
    });
    grid.shape = shape;
    grid.on('tableBuilt', () => { grid.built = true; });
    grid.on('scrollVertical', () => reportPercent());
    focusGrid(grid, 'table');
}

// A cell or a heading that is too narrow for what it says tells all of it when the pointer rests on it.
$('grid').addEventListener('mouseover', e => {
    const cell = e.target.closest && e.target.closest('.tabulator-cell, .tabulator-col-title');
    if (cell) cell.title = cell.scrollWidth > cell.clientWidth ? cell.textContent.replace(/↵/g, '\n') : '';
});

// --- JSON as tables ------------------------------------------------------------
// A JSON file that holds tables can be looked at as tables (see json-table.js for what counts
// as one): each on a tab of its own where there are several, what is in no table as notes over
// them. It is the third way to look at a JSON file, beside its text set out in lines and its
// text as it is, and one setting for all JSON files as those are: Table shows as tables the
// files that are mostly tables, and the others as text; chosen on a file that is not mostly
// tables, it shows every JSON file as tables from then on (Formatted takes that back). No
// file has a way of its own.
let jsonDoc = null;   // the tables of the JSON text at hand: { id (of the text), doc, error }
let jsonAsked = false;   // Table was just clicked: a file that has no tables says why

// The tables in the JSON text at hand, or why it has none: { doc, error }. Found once for a text.
async function jsonTables() {
    await loadScript('json-table.js');
    if (!jsonDoc || jsonDoc.id !== state.textId) {
        jsonDoc = { id: state.textId, doc: null, error: '' };
        try {
            jsonDoc.doc = tcvJsonTable.tabulate(tcvJsonTable.parse(state.text));
        } catch (e) {
            jsonDoc.error = e && e.message || String(e);
        }
    }
    return jsonDoc;
}

// A cell of a JSON table. What it is shows: a number stands at the right; null, true and false
// are set apart from texts, and so is what is written as JSON because it has parts; a text
// among other things stands in quotes; where the row has nothing, there is nothing.
const jsonCell = (cell, column) => {
    const data = cell.getData(), text = data[column.field], kind = data.t[column.at];
    return kind === '-' ? '' : kind === 's' ? (column.quoted ? escapeHtml(JSON.stringify(text)) : cellHtml(text)) : kind === 'n' ? escapeHtml(text) :
        kind === 'e' ? '<span class="tb-dim">""</span>' : kind === 'z' ? '<span class="tb-dim">null</span>' :
        `<span class="${kind === 'b' ? 'tb-word' : 'tb-json'}">${escapeHtml(text)}</span>`;
};

// Shows a JSON file as its tables, if that is how JSON files are shown (see above). False if
// it is not shown so. tabled: its tables are on screen (the file changed, and is shown anew).
async function showJsonTable(tabled) {
    const turn = renders;
    const { doc, error } = await jsonTables();
    await loadScript('vendor/tabulator/tabulator.min.js');
    if (turn !== renders) return true;
    const asked = jsonAsked;
    jsonAsked = false;
    if (!doc) {
        if (anew && tabled) throw new Error(error);   // perhaps it is still being written: the tables stay (see render)
        if (asked) flash('No table: ' + error);
        return false;
    }
    const level = store.get('json.table') || '1';   // '0': as text; '1': as tables if it is mostly tables; 'all': as tables
    if (level === '0' || (level === '1' && !doc.mostly)) return false;
    const tables = doc.tables;
    // The table that was on screen, by its name; else the first that is a table of several rows.
    let at = tables.findIndex(one => one.title === state.tableTitle);
    if (at < 0) at = Math.max(0, tables.findIndex(one => one.rows >= 2 && (one.kind === 'records' || one.kind === 'rows')));
    const shown = tables[at], built = shown.built || (shown.built = shown.build());
    state.tableTitle = shown.title;
    const wide = charWidth('var(--font-px) var(--mono)'), widthFor = chars => Math.ceil(Math.min(chars, 60) * wide) + 18;
    const shape = [shown.title];
    const column = from => {
        const title = from.title === '' ? '""' : from.title;
        if (from.columns) return { title: escapeHtml(title), columns: from.columns.map(column) };
        const width = widthFor(Math.max(from.chars + (from.quoted ? 2 : 0), title.length + 5));
        shape.push(from.field, title, width);
        const common = { title: escapeHtml(title), field: from.field, hozAlign: from.numeric ? 'right' : 'left', sorter: from.numeric ? 'number' : 'string', width };
        return from.head === 'index' ? { ...common, frozen: true, cssClass: 'rownum' } :   // the number of the row (in its array), or of the row it belongs to
            from.head ? { ...common, frozen: true, cssClass: 'rowkey', formatter: cell => cellHtml(String(cell.getValue())) } :   // its key
            { ...common, formatter: jsonCell, formatterParams: from };
    };
    const columns = built.columns.map(column);
    $('sheets').replaceChildren(...tables.map((one, i) => {
        const button = Object.assign(document.createElement('button'), { className: i === at ? 'on' : '', title: `${one.title}: ${plural(one.rows, 'row')}` });
        button.append(one.title, Object.assign(document.createElement('small'), { textContent: one.rows.toLocaleString('en-US') }));
        button.addEventListener('click', () => {
            if (i === at || !jsonDoc || jsonDoc.doc !== doc || !state.tabled) return;
            state.tableTitle = one.title;
            render();
        });
        return button;
    }));
    $('sheets').hidden = tables.length < 2;
    $('notes').replaceChildren(...doc.notes.map(({ path, text }) => {
        const item = document.createElement('span');
        item.append(Object.assign(document.createElement('b'), { textContent: path }), ' ' + text);
        return item;
    }));
    $('notes').hidden = !doc.notes.length;
    const count = built.leaves + built.columns.filter(one => one.head === 'key').length;   // (the numbers of the rows are no column of the file)
    state.info = `${plural(shown.rows, 'row')} × ${plural(count, 'column')}` + (tables.length > 1 ? `, table ${at + 1} of ${tables.length}` : '');
    await buildGrid(columns, built.data, JSON.stringify(shape));
    if (turn === renders) state.tabled = true;
    return true;
}

// What JSON files are shown as, where they are not shown as they are: their tables, or their
// text set out in lines (see above for what Table means, and when it means every file).
async function setJsonTable(tables) {
    if (!state.loadedId || (!state.raw && tables === state.tabled)) return;
    const id = state.id;
    let level = '0';
    if (tables) {
        await loadText();
        const { doc } = await jsonTables();
        if (id !== state.id) return;
        level = store.get('json.table') === 'all' || (doc && !doc.mostly) ? 'all' : '1';
        jsonAsked = true;
    }
    store.set('json.table', level);
    store.set('raw.json', '0');
    state.raw = false;
    if (stale) showAnew(stale);   // the file has changed since it was handed over (see watchFile): as it is now
    else render();
}

// --- images ------------------------------------------------------------------

// Formats the browser engine cannot decode itself: Windows' codecs turn them into PNG (see
// /png/ in tcviewer.cpp), and Photoshop files are read by ag-psd (their flattened image).
const CODEC_IMAGES = /^(tiff?|heic|heif|jxr|wdp)$/;
const PHOTOSHOP = /^(psd|psb)$/;
const IMAGE_FORMATS = { webp: 'WebP', jpg: 'JPEG', jpeg: 'JPEG', jfif: 'JPEG', tif: 'TIFF', tiff: 'TIFF', ico: 'Icon', psd: 'Photoshop', psb: 'Photoshop', jxr: 'JPEG XR', wdp: 'JPEG XR' };
const PHOTOSHOP_MODES = { 0: 'Bitmap', 1: 'Grayscale', 2: 'Indexed', 3: 'RGB', 4: 'CMYK', 7: 'Multichannel', 8: 'Duotone', 9: 'Lab' };
const ZOOM_STEPS = [0.05, 0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 32];
const countLayers = layers => layers.reduce((n, layer) => n + (layer.children ? countLayers(layer.children) : 1), 0);
// The picture element (#picture) is an <img>, or for a Photoshop file the canvas its reader
// drew on. A new one replaces the old only when it is ready to be shown.
function setPicture(element) {
    element.id = 'picture';
    element.draggable = false;
    $('picture').replaceWith(element);
}

function closeImage() {
    setPicture(new Image());   // lets go of the picture and stops an animation
    state.image = null;
    sharpen();
}

// The colour format as Windows describes the decoded pixels, e.g. "32bpp BGRA" -> "RGBA 8-bit".
function colorFormat(info) {
    const name = info.pixelFormat || '';
    const type = /Indexed/i.test(name) ? 'Indexed' : /Gray/i.test(name) ? 'Grayscale' : /CMYK/i.test(name) ? 'CMYK' :
        /BlackWhite/i.test(name) ? 'Black and white' : info.alpha ? 'RGBA' : 'RGB';
    // Bits per channel; some formats pad (32 bits for three 8-bit channels).
    const depth = type === 'Indexed' || !info.channels ? info.bitsPerPixel : [32, 16, 8, 4, 2, 1].find(d => d <= info.bitsPerPixel / info.channels);
    return depth ? `${type} ${depth}-bit` : type;
}

// Whether any pixel is not fully opaque (looked for in a reduced copy of the picture).
function hasTransparency(picture, width, height) {
    try {
        const canvas = Object.assign(document.createElement('canvas'), { width: Math.min(width, 256), height: Math.min(height, 256) });
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(picture, 0, 0, canvas.width, canvas.height);
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
    } catch {}
    return false;
}

async function showImage() {
    const turn = renders, local = fileUrl(state.path).slice('/file/'.length) + '?' + state.id;
    const [{ picture, width, height, psd }, info] = await Promise.all([loadPicture(state.path, state.ext, state.id),
        PHOTOSHOP.test(state.ext) ? null : fetch('/info/' + local).then(response => response.ok ? response.json() : null).catch(() => null)]);
    const details = psd ? [`${PHOTOSHOP_MODES[psd.colorMode] || 'Mode ' + psd.colorMode} ${psd.bitsPerChannel}-bit`, psd.children ? plural(countLayers(psd.children), 'layer') : ''] :
        info ? [colorFormat(info), info.frames > 1 ? plural(info.frames, state.ext === 'ico' ? 'size' : 'frame') : '',
            info.dpi && info.dpi !== 96 && /^(png|jpe?g|jfif|tiff?|bmp)$/.test(state.ext) ? info.dpi + ' dpi' : ''] :   // where the file states one
        state.ext === 'svg' ? ['vector'] : [];
    if (turn !== renders) return;
    // The picture that is on screen, shown anew (it changed): it stays as it is being looked at.
    const box = $('image');
    const kept = state.image && state.image.path === state.path ? { scale: state.scale, zoom: state.zoom, left: box.scrollLeft, top: box.scrollTop } : null;
    show('image');
    setPicture(picture);
    state.image = { path: state.path, width, height, transparent: hasTransparency(picture, width, height) };
    state.info = [`${width} × ${height} px`, ...details].filter(Boolean).join(', ');
    // How pictures are sized is one setting for all of them (kept when Quick View is closed and
    // opened again): the zoom chosen, or fitting, or filling the view. No picture has its own.
    // Over it, pictures are zoomed as much as the last one was by hand (see imageView).
    state.zoom = Number(store.get('image.zoom')) || 1;
    state.scale = store.get('image.scale') || (store.get('image.fit') === '1' || hostFit ? 'fit' : 'zoom');
    state.scaleChosen = state.scale;
    const hand = kept ? kept.scale === 'zoom' && kept.zoom : state.scaleChosen !== 'zoom' && imageView.zoom;
    if (hand) Object.assign(state, { scale: 'zoom', zoom: hand });
    state.checker = store.get('image.checker') !== '0';
    state.smooth = SMOOTH_NAMES[store.get('image.smooth')] ? store.get('image.smooth') : 'auto';
    state.image.animated = !!info && info.frames > 1 && state.ext !== 'ico';
    layoutImage();
    placeImage(kept);
}

// How a picture is looked at stays from one picture to the next, so that two pictures of the
// same size can be compared by going back and forth between them: the place in the picture,
// and the zoom. In Zoom the zoom is the setting itself. A fitted or filled picture that is
// zoomed into by hand leaves the sizing chosen as it is: the pictures that follow are zoomed
// as much, until that is given up (a click on the percentage, see homeImage; or choosing a
// sizing). The place is the pixel in the middle of the view (and, for the very same view, how
// far it was scrolled). None of this is written down, and all of it ends when the view is closed.
const imageView = { zoom: 0, place: null };   // zoom: by hand, of pictures that are fitted or filled (0: they are); place: { zoom, width, height, left, top, x, y }

// Where the view stands in the picture on screen: how far it is scrolled, and the pixel in its middle.
function imagePlace() {
    const box = $('image'), dpr = window.devicePixelRatio || 1;
    return { zoom: state.zoom, width: box.clientWidth, height: box.clientHeight, left: box.scrollLeft, top: box.scrollTop,
        x: (box.scrollLeft + box.clientWidth / 2) * dpr / state.zoom, y: (box.scrollTop + box.clientHeight / 2) * dpr / state.zoom };
}

// Notes how the picture on screen is being looked at (called before it goes, see show): its
// zoom by hand, and its place if the view was moved since the picture was put there.
function keepImageView() {
    const box = $('image');
    if (!state.image) return;
    imageView.zoom = state.scaleChosen !== 'zoom' && state.scale === 'zoom' ? state.zoom : 0;
    if (state.scale !== 'zoom') imageView.place = null;   // fitted or filled: all of it is in view
    else if (box.scrollLeft !== state.image.left || box.scrollTop !== state.image.top) imageView.place = imagePlace();
}

// Puts the view where it belongs in a picture just laid out: where it was (`kept`, for the
// same picture shown anew), or where the last picture was looked at, or at the top left.
function placeImage(kept) {
    const box = $('image'), dpr = window.devicePixelRatio || 1, place = state.scale === 'zoom' ? imageView.place : null;
    $('im-sharp').hidden = true;   // (see sharpen: it still lies where the last picture was looked at, which a smaller picture may not reach)
    if (kept) box.scrollTo(kept.left, kept.top);
    else if (!place) box.scrollTo(0, 0);
    else if (place.zoom === state.zoom && place.width === box.clientWidth && place.height === box.clientHeight) box.scrollTo(place.left, place.top);
    else box.scrollTo(place.x * state.zoom / dpr - box.clientWidth / 2, place.y * state.zoom / dpr - box.clientHeight / 2);
    Object.assign(state.image, { left: box.scrollLeft, top: box.scrollTop });
    sharpen();
}

// Sizes the picture. 100 % is one image pixel per screen pixel, whatever the display scaling;
// "fit" shrinks a picture that is larger than the view (and leaves a smaller one alone).
function layoutImage() {
    if (state.pane === 'tiles') return layoutTiles();   // several pictures: their sheet
    const picture = $('picture'), box = $('image'), dpr = window.devicePixelRatio || 1;
    if (!state.image) return;
    const { width, height } = state.image;
    const room = Math.min(box.offsetWidth * dpr / width, box.offsetHeight * dpr / height);   // the zoom at which it just fits
    const zoom = state.scale === 'fit' ? Math.min(1, room) : state.scale === 'fill' ? room : state.zoom;
    state.shownZoom = zoom;
    picture.style.width = Math.max(1, Math.floor(width * zoom)) / dpr + 'px';
    picture.style.height = Math.max(1, Math.floor(height * zoom)) / dpr + 'px';
    // An enlarged picture is drawn as chosen in the status bar (see sharpen() for bicubic).
    picture.style.imageRendering = zoom > 1 && (state.smooth === 'nearest' || (state.smooth === 'auto' && zoom >= 2)) ? 'pixelated' : '';
    picture.classList.toggle('checker', state.checker && state.image.transparent);
    box.classList.toggle('pannable', box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight);
    sharpen();
    updateStatus();
}

// step: +1 / -1 for the next zoom level, 0 for 100 %. The point (x, y) of the picture stays where
// it is (the mouse pointer when zooming with the wheel, else the middle of the view).
function zoomImage(step, x, y) {
    if (state.pane === 'tiles') return zoomTiles(step, x, y);
    const picture = $('picture'), box = $('image');
    if (!state.image) return;
    const current = state.shownZoom || 1;
    const next = step === 0 ? 1 : step > 0 ? ZOOM_STEPS.find(z => z > current * 1.001) : ZOOM_STEPS.findLast(z => z < current * 0.999);
    if (!next) return;
    const view = box.getBoundingClientRect(), before = picture.getBoundingClientRect();
    if (x == null) [x, y] = [view.left + box.clientWidth / 2, view.top + box.clientHeight / 2];
    const fx = (x - before.left) / before.width, fy = (y - before.top) / before.height;
    state.scale = 'zoom';
    state.zoom = next;
    // Zooming into a fitted or filled picture leaves the sizing chosen as it is (see imageView).
    // In Zoom, the zoom is the setting of all pictures.
    if (state.scaleChosen === 'zoom') store.set('image.zoom', String(next));
    layoutImage();
    const after = picture.getBoundingClientRect();
    box.scrollBy(after.left + fx * after.width - x, after.top + fy * after.height - y);
}

// scale: 'fit' (shrink a larger picture to the view), 'fill' (make it as large as the view, also
// a smaller one) or 'zoom' (back to 100 %).
function setScale(scale) {
    state.scale = state.scaleChosen = scale;
    store.set('image.scale', scale);
    Object.assign(imageView, { zoom: 0, place: null });
    if (scale === 'zoom') {
        state.zoom = 1;
        store.set('image.zoom', '1');
    }
    layoutImage();
    if (state.image) placeImage();
    if (state.pane === 'tiles') $('tiles').scrollTo(0, 0);
}

// Back to the sizing chosen: in Zoom to 100 % (about the middle of the view); a fitted or filled
// picture that was zoomed into by hand is fitted or filled again, and so are those that follow.
function homeImage() {
    if (state.scaleChosen === 'zoom') return zoomImage(0);
    state.scale = state.scaleChosen;   // (nothing is chosen here, so nothing is written down as setScale does)
    Object.assign(imageView, { zoom: 0, place: null });
    layoutImage();
    if (state.image) placeImage();
}

// How an enlarged picture is drawn: 'auto', 'nearest', 'bilinear' or 'bicubic'.
function setSmooth(smooth) {
    state.smooth = smooth;
    store.set('image.smooth', smooth);
    layoutImage();
}

// Bicubic. The browser engine enlarges a picture bilinearly or as squares, so for this an
// enlarged picture is drawn anew, on a canvas that covers the part of it in view; the picture
// itself stays in place, unseen, for its size and for scrolling. Not for an animation (the
// canvas would show one frame of it), which stays bilinear.
function sharpen() {
    const picture = $('picture'), box = $('image'), canvas = $('im-sharp'), dpr = window.devicePixelRatio || 1, zoom = state.shownZoom;
    const wanted = !!state.image && state.smooth === 'bicubic' && zoom > 1 && !state.image.animated && state.ext !== 'svg';
    canvas.hidden = !wanted;
    picture.style.visibility = wanted ? 'hidden' : '';
    if (!wanted) return;
    const width = Math.max(1, Math.round(Math.min(box.clientWidth, picture.offsetWidth - box.scrollLeft) * dpr));
    const height = Math.max(1, Math.round(Math.min(box.clientHeight, picture.offsetHeight - box.scrollTop) * dpr));
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    Object.assign(canvas.style, { left: box.scrollLeft + 'px', top: box.scrollTop + 'px', width: width / dpr + 'px', height: height / dpr + 'px',
        backgroundPosition: `${-box.scrollLeft % 16}px ${-box.scrollTop % 16}px` });   // the checkerboard stays where the picture's is
    canvas.classList.toggle('checker', state.checker && state.image.transparent);
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, width, height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';   // bicubic, for a picture drawn larger than it is
    context.drawImage(picture, box.scrollLeft * dpr / zoom, box.scrollTop * dpr / zoom, width / zoom, height / zoom, 0, 0, width, height);
}

function setChecker(checker) {
    state.checker = checker;
    store.set('image.checker', checker ? '1' : '0');
    layoutImage();
}

// Dragging moves a picture that is larger than the view.
{
    const box = $('image');
    box.addEventListener('pointerdown', e => {
        const view = box.getBoundingClientRect();
        if (e.button !== 0 || e.clientX - view.left >= box.clientWidth || e.clientY - view.top >= box.clientHeight) return;   // not on a scrollbar
        box.setPointerCapture(e.pointerId);
        box.classList.add('panning');
    });
    box.addEventListener('pointermove', e => {
        if (box.hasPointerCapture(e.pointerId)) box.scrollBy(-e.movementX, -e.movementY);
    });
    for (const type of ['pointerup', 'pointercancel']) box.addEventListener(type, () => box.classList.remove('panning'));
    box.addEventListener('scroll', () => { reportPercent(); sharpen(); });
    window.addEventListener('resize', () => {
        if (state.pane !== 'image' || !state.image) return;
        // Where the picture on screen shows the place that is carried on to the next (see
        // imageView), that place is from now on as the view has become.
        const place = imageView.place, carried = place && box.scrollLeft === place.left && box.scrollTop === place.top;
        layoutImage();
        if (carried && state.scale === 'zoom') imageView.place = imagePlace();
    });
}

// --- several pictures at once: a sheet ------------------------------------------

// Where several pictures are selected in Total Commander's file list (the plugin says so, see
// `select`), Quick View shows them all: as the tiles of a sheet, row after row from the top
// left, every one with the same number of screen pixels to a pixel, so that they compare as
// they are. How they are sized is the setting of all pictures: Zoom (100 %, or as zoomed by
// hand), Fit (smaller, if the sheet does not fit the view) or Fill (as large as the view takes
// all of them).
let tiles = null;   // the sheet on screen: { items: [{ key, path, name, ext, element, width, height, transparent, missing }], soon }
const TILE_GAP = 2;   // device pixels between the tiles
const OPAQUE_IMAGES = /^(jpe?g|jfif)$/;   // formats that have no transparency

function closeTiles() {
    if (!tiles) return;
    cancelAnimationFrame(tiles.soon);
    $('tiles').replaceChildren();
    tiles = null;
}

// A picture file, ready to be shown: an <img>, or for a Photoshop file the canvas its reader
// drew on (and what the reader found, `psd`). Fails for a file that is not what its name says.
// decoded: it can be drawn at once. Without, it is there once it has been read, and is decoded
// when it is drawn, for the size it is drawn in (of many large photos shown small, that is
// much less work and memory).
async function loadPicture(path, ext, stamp, decoded = true) {
    const local = fileUrl(path).slice('/file/'.length) + '?' + stamp;
    if (PHOTOSHOP.test(ext)) {
        await loadScript('vendor/ag-psd/bundle.js');
        const response = await fetch('/file/' + local, { cache: 'no-store' });
        if (!response.ok) throw new Error('cannot read the file');
        const psd = agPsd.readPsd(await response.arrayBuffer(), { skipLayerImageData: true, skipThumbnail: true });
        if (!psd.canvas) throw new Error('the file contains no flattened image');
        return { picture: psd.canvas, width: psd.canvas.width, height: psd.canvas.height, psd };
    }
    const picture = new Image();
    const read = decoded ? null : new Promise((resolve, reject) => Object.assign(picture, { decoding: 'async', onload: resolve, onerror: () => reject(new Error('cannot read the picture')) }));
    picture.src = (CODEC_IMAGES.test(ext) ? '/png/' : '/file/') + local;
    await (read || picture.decode());   // fails for a file that is not what its extension says
    return { picture, width: picture.naturalWidth, height: picture.naturalHeight };
}

async function showTiles(files) {
    const turn = renders, id = state.id, box = $('tiles'), fresh = !tiles;
    // Files are selected one after the other: the pictures that are on the sheet already stay as they are.
    const before = new Map((tiles ? tiles.items : []).map(item => [item.key, item]));
    const items = files.map(file => {
        const name = file.path.slice(file.path.lastIndexOf('\\') + 1), key = `${file.path}|${file.size}|${file.modified}`, kept = before.get(key);
        return kept && (kept.width || kept.missing) ? kept : { key, path: file.path, name, ext: extensionOf(name), width: 0, height: 0, transparent: false, missing: false,
            element: Object.assign(document.createElement('div'), { className: 'tile waiting', title: name }) };
    });
    const more = state.selection.total > files.length ? `the first ${files.length} of ${plural(state.selection.total, 'selected picture')}` : plural(files.length, 'picture');
    state.info = more;
    show('tiles');
    if (fresh) {   // a new sheet is sized as all pictures are; one that changes stays as it is looked at
        state.zoom = Number(store.get('image.zoom')) || 1;
        state.scale = store.get('image.scale') || (store.get('image.fit') === '1' || hostFit ? 'fit' : 'zoom');
        state.scaleChosen = state.scale;
    }
    state.checker = store.get('image.checker') !== '0';
    state.smooth = SMOOTH_NAMES[store.get('image.smooth')] ? store.get('image.smooth') : 'auto';
    if (tiles) cancelAnimationFrame(tiles.soon);
    tiles = { items, soon: 0 };
    box.replaceChildren(...items.map(item => item.element));
    layoutTiles();
    if (fresh) box.scrollTo(0, 0);
    // The pictures, a few at a time, in their order. The sheet is laid out anew as they arrive
    // (not once for each: once before it is next drawn).
    const waiting = items.filter(item => !item.width && !item.missing);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(6, waiting.length) }, async () => {
        while (next < waiting.length && turn === renders) {
            const item = waiting[next++], opaque = OPAQUE_IMAGES.test(item.ext);
            try {
                const { picture, width, height } = await loadPicture(item.path, item.ext, id, !opaque);
                if (turn !== renders) return;
                if (!width || !height) throw new Error('nothing to show');
                Object.assign(picture, { className: 'tile', title: `${item.name}\n${width} × ${height} px`, draggable: false });
                item.element.replaceWith(picture);
                Object.assign(item, { element: picture, width, height, transparent: !opaque && hasTransparency(picture, width, height) });
            } catch {
                if (turn !== renders) return;
                item.missing = true;
                Object.assign(item.element, { className: 'tile missing', textContent: item.name, title: item.name + '\ncannot be shown' });
            }
            if (tiles && tiles.items === items && !tiles.soon) tiles.soon = requestAnimationFrame(() => {
                if (!tiles || tiles.items !== items) return;
                tiles.soon = 0;
                layoutTiles();
            });
        }
    }));
    if (turn !== renders || !tiles || tiles.items !== items) return;
    const shown = items.filter(item => item.width), missing = items.length - shown.length;
    const alike = shown.length > 1 && shown.every(item => item.width === shown[0].width && item.height === shown[0].height);
    state.info = [more, alike ? `each ${shown[0].width} × ${shown[0].height} px` : '', missing ? `${missing} cannot be shown` : ''].filter(Boolean).join(', ');
    layoutTiles();
}

// Lays the sheet out: the tiles in rows, all with the same zoom, each on whole device pixels.
// For Fit and Fill the zoom is the largest at which the whole sheet is in view.
function layoutTiles() {
    const box = $('tiles'), dpr = window.devicePixelRatio || 1;
    if (!tiles) return;
    const items = tiles.items, wide = Math.floor(box.offsetWidth * dpr) - 1, tall = Math.floor(box.offsetHeight * dpr) - 1;
    if (wide < 1 || tall < 1) return;   // not on screen
    // A picture that is not there yet (or cannot be shown) takes the room of the first one that is.
    const known = items.find(item => item.width) || { width: 96, height: 64 };
    const sizeAt = (item, zoom) => [Math.max(1, Math.floor((item.width || known.width) * zoom)), Math.max(1, Math.floor((item.height || known.height) * zoom))];
    // The rows at a zoom, in a view of so many device pixels across: a tile that does not fit
    // the row begins the next. Says how wide and how high the sheet gets; `put` is handed the place of each tile.
    const flow = (zoom, across, put) => {
        let x = 0, y = 0, row = 0, right = 0;
        for (const item of items) {
            const [w, h] = sizeAt(item, zoom);
            if (x && x + w > across) [x, y, row] = [0, y + row + TILE_GAP, 0];
            if (put) put(item, x, y, w, h);
            right = Math.max(right, x + w);
            x += w + TILE_GAP;
            row = Math.max(row, h);
        }
        return [right, y + row];
    };
    const fits = zoom => { const [w, h] = flow(zoom, wide); return w <= wide && h <= tall; };
    let zoom = state.zoom, across = wide;
    if (state.scale !== 'zoom') {
        // More zoom never lets more of them into a row. But less zoom does not always take less
        // height (a tall tile that comes to stand beside low ones makes their row tall): so the
        // zooms are tried from the largest that could do downwards, a hundredth less each time,
        // and the first that fits is then made as large as still fits.
        let area = 0, most = Infinity;
        for (const item of items) {
            const [w, h] = sizeAt(item, 1);
            area += w * h;
            most = Math.min(most, wide / w, tall / h);
        }
        most = Math.min(most, Math.sqrt(wide * tall / area), state.scale === 'fit' ? 1 : Infinity);   // fitting never enlarges
        let low = most;
        for (let tries = 0; tries < 1500 && !fits(low); tries++) low /= 1.01;
        for (let high = Math.min(most, low * 1.01), tries = 0; tries < 12 && high > low; tries++) {
            const middle = (low + high) / 2;
            if (fits(middle)) low = middle; else high = middle;
        }
        zoom = low;
    } else if (flow(zoom, wide)[1] > tall) {   // it will be scrolled: the rows end where the scrollbar begins
        box.style.overflowY = 'scroll';
        across = Math.floor(box.clientWidth * dpr) - 1;
        box.style.overflowY = '';
    }
    state.shownZoom = zoom;
    const pixels = zoom > 1 && (state.smooth === 'nearest' || (state.smooth === 'auto' && zoom >= 2)) ? 'pixelated' : '';
    flow(zoom, across, (item, x, y, w, h) => {
        Object.assign(item.element.style, { left: x / dpr + 'px', top: y / dpr + 'px', width: w / dpr + 'px', height: h / dpr + 'px', imageRendering: pixels });
        item.element.classList.toggle('checker', state.checker && item.transparent);
    });
    box.classList.toggle('pannable', box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight);
    updateStatus();
}

// As zoomImage, for the sheet: the tile under the pointer (or in the middle of the view) stays
// where it is, wherever its row comes to lie.
function zoomTiles(step, x, y) {
    const box = $('tiles'), current = state.shownZoom || 1;
    const next = step === 0 ? 1 : step > 0 ? ZOOM_STEPS.find(z => z > current * 1.001) : ZOOM_STEPS.findLast(z => z < current * 0.999);
    if (!tiles || !next) return;
    const view = box.getBoundingClientRect();
    if (x == null) [x, y] = [view.left + box.clientWidth / 2, view.top + box.clientHeight / 2];
    const under = document.elementFromPoint(x, y), tile = under && under.closest('#tiles .tile'), before = tile && tile.getBoundingClientRect();
    const down = (box.scrollTop + y - view.top) / Math.max(1, box.scrollHeight);   // between two tiles: how far down the sheet
    state.scale = 'zoom';
    state.zoom = next;
    if (state.scaleChosen === 'zoom') store.set('image.zoom', String(next));   // (see zoomImage)
    layoutTiles();
    if (!tile) return box.scrollTo(box.scrollLeft, down * box.scrollHeight - (y - view.top));
    const after = tile.getBoundingClientRect();
    box.scrollBy(after.left + (x - before.left) / before.width * after.width - x, after.top + (y - before.top) / before.height * after.height - y);
}

// Dragging moves a sheet that is larger than the view.
{
    const box = $('tiles');
    box.addEventListener('pointerdown', e => {
        const view = box.getBoundingClientRect();
        if (e.button !== 0 || e.clientX - view.left >= box.clientWidth || e.clientY - view.top >= box.clientHeight) return;   // not on a scrollbar
        box.setPointerCapture(e.pointerId);
        box.classList.add('panning');
    });
    box.addEventListener('pointermove', e => {
        if (box.hasPointerCapture(e.pointerId)) box.scrollBy(-e.movementX, -e.movementY);
    });
    for (const type of ['pointerup', 'pointercancel']) box.addEventListener(type, () => box.classList.remove('panning'));
    window.addEventListener('resize', () => { if (state.pane === 'tiles') layoutTiles(); });
}

// --- folders -----------------------------------------------------------------

const ATTRIBUTES = [[0x1, 'read-only'], [0x2, 'hidden'], [0x4, 'system'], [0x400, 'link'], [0x800, 'compressed'], [0x4000, 'encrypted']];
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });   // names as the file panel orders them
// Dates as Windows is set up to write them (the plugin passes its short date and time patterns),
// i.e. as Total Commander's file panels show them.
function formatDate(ms) {
    if (!(ms > 0)) return '';
    const d = new Date(ms), two = n => String(n).padStart(2, '0'), hour = d.getHours() % 12 || 12;
    const parts = {
        yyyy: d.getFullYear(), yy: two(d.getFullYear() % 100), MMMM: d.toLocaleString(undefined, { month: 'long' }),
        MMM: d.toLocaleString(undefined, { month: 'short' }), MM: two(d.getMonth() + 1), M: d.getMonth() + 1,
        dd: two(d.getDate()), d: d.getDate(), HH: two(d.getHours()), H: d.getHours(), hh: two(hour), h: hour,
        mm: two(d.getMinutes()), ss: two(d.getSeconds()), tt: d.getHours() < 12 ? 'AM' : 'PM',
    };
    return `${settings.dateFormat} ${settings.timeFormat}`.replace(/yyyy|yy|MMMM|MMM|MM|M|dd|d|HH|H|hh|h|mm|ss|tt/g, token => parts[token]);
}
let folderTable = null;

function closeFolder() {
    if (folderTable) folderTable.destroy();
    folderTable = null;
}

// How a folder is shown: by its direct children ("contents"), or by the extensions of all the
// files below it ("extension"); chosen in the status bar.
function setFolderBy(by) {
    state.folderBy = by;
    store.set('folder.by', by);
    if (state.pane === 'folder') render();
}

// A folder is shown by what it contains: the totals of everything below it, and its direct
// children with the totals of each. The plugin lists the folder (/list/) and counts the
// subfolders (/totals/) on background threads; the numbers fill in as they arrive.
async function showFolder() {
    const turn = renders;
    state.folderBy = store.get('folder.by') === 'extension' ? 'extension' : 'contents';
    const local = fileUrl(state.path).slice('/file/'.length);   // ends with a slash
    await loadScript('vendor/tabulator/tabulator.min.js');
    const response = await fetch('/list/' + local + '?' + state.id);
    if (!response.ok) throw new Error('cannot read the folder');
    const listing = await response.json();
    if (turn !== renders) return;

    const rows = listing.entries.map((entry, id) => {
        const dir = !!(entry.attributes & 0x10), link = dir && !!(entry.attributes & 0x400);
        const ext = dir || !/[^.]\.[^.]+$/.test(entry.name) ? '' : entry.name.slice(entry.name.lastIndexOf('.') + 1).toLowerCase();
        return { id, name: entry.name, ext, dir, link, modified: entry.modified, bytes: dir ? null : entry.size, share: dir ? 0 : entry.size, files: null };
    });
    const queue = rows.filter(row => row.dir && !row.link);   // subfolders still to be counted
    const direct = { folders: rows.filter(row => row.dir).length, files: rows.filter(row => !row.dir).length };
    const totals = { files: direct.files, folders: direct.folders, bytes: rows.reduce((sum, row) => sum + (row.bytes || 0), 0), denied: 0 };
    let pending = queue.length, largest = rows.reduce((max, row) => Math.max(max, row.bytes || 0), 0);

    const summarize = () => {
        const counting = pending ? ' (counting…)' : '';
        $('fd-contains').textContent = `${plural(direct.folders, 'folder')}, ${plural(direct.files, 'file')}`;
        $('fd-total').textContent = `${plural(totals.files, 'file')}, ${plural(totals.folders, 'folder')}${counting}` +
            (totals.denied ? `; ${plural(totals.denied, 'folder')} could not be read` : '');
        $('fd-size').textContent = formatSize(totals.bytes) + (totals.bytes >= 1024 ? ` (${totals.bytes.toLocaleString('en-US')} bytes)` : '') + counting;
        state.size = totals.bytes;
        state.info = `${plural(totals.files, 'file')}, ${plural(totals.folders, 'folder')}${pending ? ', counting…' : ''}`;
        updateStatus();
    };
    const attributes = ATTRIBUTES.filter(([bit]) => listing.attributes & bit).map(([, name]) => name);
    $('fd-name').textContent = state.name;
    $('fd-path').textContent = state.path;
    $('fd-modified').textContent = formatDate(listing.modified);
    $('fd-created').textContent = formatDate(listing.created);
    $('fd-attributes').textContent = attributes.join(', ');
    $('fd-attributes').hidden = $('fd-attributes-label').hidden = !attributes.length;

    // By extension: everything below the folder, counted by the plugin in one go and shown as one
    // row per extension, the largest first.
    if (state.folderBy === 'extension') {
        closeFolder();
        show('folder');
        pending = 1;
        const built = folderTable = new Tabulator($('fd-grid'), {
            data: [],
            index: 'ext',
            height: '100%',
            layout: 'fitColumns',
            placeholder: 'Counting…',
            selectableRows: 1,
            columnDefaults: { headerSortTristate: true },
            columns: [
                {
                    title: 'Extension', field: 'ext', widthGrow: 3, minWidth: 140, sorter: 'string',
                    formatter: cell => Object.assign(document.createElement('span'), { className: 'fd-file', textContent: cell.getValue() || '(none)' }),
                },
                { title: 'Size', field: 'bytes', width: 92, hozAlign: 'right', headerHozAlign: 'right', sorter: 'number', formatter: cell => formatSize(cell.getValue()) },
                {   // the size once more, as a bar relative to the largest extension
                    title: '', field: 'share', width: 90, headerSort: false, formatter: 'progress',
                    formatterParams: () => ({ min: 0, max: largest || 1, color: 'color-mix(in srgb, var(--fg) 30%, transparent)' }),
                },
                {   // its part of the folder's size
                    title: 'Share', field: 'part', width: 84, hozAlign: 'right', headerHozAlign: 'right', sorter: 'number',
                    formatter: cell => (cell.getValue() * 100).toFixed(cell.getValue() < 0.1 ? 1 : 0) + ' %',
                },
                {
                    title: 'Files', field: 'files', width: 104, hozAlign: 'right', headerHozAlign: 'right', sorter: 'number',
                    formatter: cell => plural(cell.getValue(), 'file'),
                },
            ],
            initialSort: [{ column: 'bytes', dir: 'desc' }],
        });
        summarize();
        await new Promise(resolve => built.on('tableBuilt', resolve));   // it cannot be filled or sorted before
        if (state.pane === 'folder' && folderTable === built) $('folder').querySelector('.tabulator-tableholder')?.focus({ preventScroll: true });
        const result = await fetch('/totals/' + local + '?by=ext&' + state.id).then(response => response.ok ? response.json() : null).catch(() => null);
        if (turn !== renders || folderTable !== built) return;
        pending = 0;
        if (result && result.complete) {
            Object.assign(totals, { files: result.files, folders: result.folders, bytes: result.bytes, denied: result.denied });
            largest = result.extensions.reduce((max, entry) => Math.max(max, entry.bytes), 0);
            await built.setData(result.extensions.map(entry => ({ ext: entry.ext, bytes: entry.bytes, share: entry.bytes, part: result.bytes ? entry.bytes / result.bytes : 0, files: entry.files })));
            built.setSort('bytes', 'desc');
        } else {
            totals.denied++;
        }
        summarize();
        return;
    }

    closeFolder();
    show('folder');   // Tabulator measures its container, so that has to be visible first
    folderTable = new Tabulator($('fd-grid'), {
        data: rows,
        index: 'id',
        height: '100%',
        layout: 'fitColumns',
        placeholder: 'This folder is empty',
        selectableRows: 1,
        columnDefaults: { headerSortTristate: true },
        columns: [
            {   // folders first, as in the file panel
                title: 'Name', field: 'name', widthGrow: 3, minWidth: 140,
                formatter: cell => {
                    const row = cell.getData(), span = document.createElement('span');
                    span.className = row.link ? 'fd-link' : row.dir ? 'fd-dir' : 'fd-file';
                    span.textContent = row.name;
                    return span;
                },
                sorter: (a, b, aRow, bRow, column, dir) => aRow.getData().dir !== bRow.getData().dir ?
                    (aRow.getData().dir ? -1 : 1) * (dir === 'asc' ? 1 : -1) : byName.compare(a, b),
            },
            {   // to sort by; the name keeps its extension
                title: 'Ext', field: 'ext', width: 70, sorter: 'string', sorterParams: { alignEmptyValues: 'bottom' },
            },
            {
                title: 'Size', field: 'bytes', width: 92, hozAlign: 'right', headerHozAlign: 'right', sorter: 'number', sorterParams: { alignEmptyValues: 'bottom' },
                formatter: cell => cell.getValue() == null ? (cell.getData().link ? 'link' : '…') : formatSize(cell.getValue()),
            },
            {   // the size once more, as a bar relative to the largest entry
                title: '', field: 'share', width: 90, headerSort: false, formatter: 'progress',
                formatterParams: () => ({ min: 0, max: largest || 1, color: 'color-mix(in srgb, var(--fg) 30%, transparent)' }),
            },
            {   // how many files a subfolder holds, at any depth
                title: 'Contains', field: 'files', width: 104, hozAlign: 'right', headerHozAlign: 'right', sorter: 'number', sorterParams: { alignEmptyValues: 'bottom' },
                formatter: cell => cell.getValue() == null ? '' : plural(cell.getValue(), 'file'),
            },
            { title: 'Modified', field: 'modified', width: 150, sorter: 'number', formatter: cell => formatDate(cell.getValue()) },
        ],
        initialSort: [{ column: 'name', dir: 'asc' }],
    });
    summarize();
    const built = folderTable;
    await new Promise(resolve => built.on('tableBuilt', resolve));   // it cannot be updated or sorted before
    if (state.pane === 'folder' && folderTable === built) $('folder').querySelector('.tabulator-tableholder')?.focus({ preventScroll: true });
    if (turn !== renders || folderTable !== built) return;

    // Count the subfolders, four at a time; when all are known, the largest entries come first.
    const count = async () => {
        for (let row; turn === renders && (row = queue.shift());) {
            const result = await fetch('/totals/' + local + encodeURIComponent(row.name) + '/?' + state.id)
                .then(response => response.ok ? response.json() : null).catch(() => null);
            if (turn !== renders || !folderTable) return;
            pending--;
            if (result && result.complete) {
                totals.files += result.files;
                totals.folders += result.folders;
                totals.bytes += result.bytes;
                totals.denied += result.denied;
                largest = Math.max(largest, result.bytes);
                folderTable.updateData([{ id: row.id, bytes: result.bytes, share: result.bytes, files: result.files }]);
            } else {
                totals.denied++;
            }
            summarize();
        }
    };
    Promise.all([count(), count(), count(), count()]).then(() => {
        if (turn !== renders || !folderTable) return;
        const order = folderTable.getSorters();
        if (order.length === 1 && order[0].field === 'name' && order[0].dir === 'asc') folderTable.setSort('bytes', 'desc');
        folderTable.redraw(true);   // the bars are relative to the largest entry, which is known now
    });
}

// --- audio, video and documents ----------------------------------------------

const MEDIA_FORMATS = { m4a: 'AAC', aac: 'AAC', oga: 'Ogg', ogg: 'Ogg', ogv: 'Ogg', opus: 'Opus', mov: 'QuickTime', mkv: 'Matroska', m4v: 'MP4', weba: 'WebM', webm: 'WebM',
    mpg: 'MPEG', mpeg: 'MPEG' };
const formatDuration = seconds => {
    const s = Math.round(seconds), two = n => String(n).padStart(2, '0');
    return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
};

// The address the browser streams a file from: the host name its drive is mapped to (see
// kDriveHost in tcviewer.cpp), which allows seeking and partial reading; for anything else,
// such as a network path, the plugin (/file/, the whole file at once).
function streamUrl(path) {
    const mapped = /^[a-z]:\\/i.test(path) && settings.drives.includes(path[0].toUpperCase());
    return (mapped ? `https://${path[0].toLowerCase()}.drive.tcv.example/${path.slice(3).split('\\').map(encodeURIComponent).join('/')}` : fileUrl(path)) + '?' + state.id;
}

const player = () => $('player').firstElementChild;

function closeMedia() {
    const element = player();
    if (element && element.pause) {
        element.pause();
        element.removeAttribute('src');   // stops the download
        element.load();
    }
    $('player').replaceChildren();
    $('md-facts').replaceChildren();
    $('md-cover').hidden = true;
    $('md-cover').removeAttribute('src');
}

// How Windows names codecs: a GUID that starts with the four characters of a video codec
// ("H264"), or with the number of an audio format.
const AUDIO_CODECS = { 0x0001: 'PCM', 0x0003: 'PCM (float)', 0x0055: 'MP3', 0x00FF: 'AAC', 0x1610: 'AAC', 0x0161: 'WMA', 0x0162: 'WMA Pro', 0x0163: 'WMA Lossless',
    0x2000: 'AC-3', 0xF1AC: 'FLAC', 0x704F: 'Opus', 0x6C61: 'ALAC', 0x0050: 'MPEG audio' };
const VIDEO_CODECS = { H264: 'H.264', AVC1: 'H.264', HEVC: 'H.265 (HEVC)', HVC1: 'H.265 (HEVC)', H265: 'H.265 (HEVC)', VP80: 'VP8', VP90: 'VP9', AV01: 'AV1', MP4V: 'MPEG-4',
    XVID: 'MPEG-4 (Xvid)', DX50: 'MPEG-4 (DivX)', DIVX: 'MPEG-4 (DivX)', MP43: 'MS MPEG-4 v3', MJPG: 'Motion JPEG', WMV3: 'WMV 9', WVC1: 'VC-1', MPG1: 'MPEG-1', MPG2: 'MPEG-2', MPEG: 'MPEG' };
function codecName(guid, video) {
    const first = /^\{?([0-9a-f]{8})-/i.exec(guid || '');
    if (!first) return '';
    const n = parseInt(first[1], 16);
    if (!video) return AUDIO_CODECS[n] || '';
    const fourcc = String.fromCharCode(n & 255, n >> 8 & 255, n >> 16 & 255, n >>> 24).toUpperCase();
    return VIDEO_CODECS[fourcc] || (/^[\w .]{4}$/.test(fourcc) ? fourcc.trim() : '');
}

// What Windows knows about a media file (its property system, see /media/ in tcviewer.cpp).
async function mediaDetails() {
    const local = fileUrl(state.path).slice('/file/'.length) + '?' + state.id;
    return fetch('/media/' + local).then(response => response.ok ? response.json() : {}).catch(() => ({}));
}

// Fills in what is shown around the player: the title and the main tags, the remaining tags
// as a list, the cover stored in an audio file, and the technical details in the status bar.
function describeMedia(details, video, measured) {
    $('md-cover').hidden = true;
    $('md-cover').removeAttribute('src');
    const turn = renders, number = name => Number(details[name]) || 0, text = name => (details[name] || '').trim();
    const duration = measured.duration || number('System.Media.Duration') / 1e7;
    const width = measured.width || number('System.Video.FrameWidth'), height = measured.height || number('System.Video.FrameHeight');
    // The bit rate Windows reports, unless it cannot be right (for Ogg it gives that of the decoded
    // sound): then, as when it reports none, the average the file's size amounts to.
    const average = duration ? state.size * 8 / duration : 0, reported = number(video ? 'System.Video.TotalBitrate' : 'System.Audio.EncodingBitrate');
    const bitrate = reported && (!average || reported <= average * 1.05) ? reported : average;
    const channels = number('System.Audio.ChannelCount');
    const codec = codecName(details[video ? 'System.Video.Compression' : 'System.Audio.Format'], video);
    const sound = [codecName(details['System.Audio.Format'], false), number('System.Audio.SampleRate') && `${+(number('System.Audio.SampleRate') / 1000).toFixed(1)} kHz`,
        channels && ({ 1: 'mono', 2: 'stereo' }[channels] || `${channels} channels`)].filter(Boolean).join(' ');
    state.info = [
        video && width && `${width} × ${height}`,
        duration && formatDuration(duration),
        video && number('System.Video.FrameRate') && `${+(number('System.Video.FrameRate') / 1000).toFixed(2)} fps`,
        // The codec, unless it says what the format's name says already, or is what Windows decodes to and not what is in the file.
        video || !(!codec || codec.toLowerCase() === (MEDIA_FORMATS[state.ext] || state.ext).toLowerCase() || (codec === 'PCM' && !/^(wav|aiff?)$/.test(state.ext))) ? codec : '',
        !video && number('System.Audio.SampleRate') && `${+(number('System.Audio.SampleRate') / 1000).toFixed(1)} kHz`,
        !video && channels && ({ 1: 'mono', 2: 'stereo' }[channels] || `${channels} channels`),
        bitrate && (bitrate >= 1e6 ? `${(bitrate / 1e6).toFixed(1)} Mbit/s` : `${Math.round(bitrate / 1000)} kbit/s`),
        video && sound && 'audio: ' + sound,
    ].filter(Boolean).join(', ');

    // An audio file is introduced by its title; a video only if it has one.
    $('md-title').textContent = text('System.Title') || (video ? '' : state.name);
    $('md-tags').textContent = [text('System.Music.Artist'), text('System.Music.AlbumTitle'), text('System.Media.Year'), text('System.Music.Genre')].filter(Boolean).join('  ·  ');
    const track = [text('System.Music.TrackNumber'), text('System.Music.PartOfSet') && 'disc ' + text('System.Music.PartOfSet')].filter(Boolean).join(', ');
    const facts = [
        ['Subtitle', text('System.Media.SubTitle')], ['Album artist', text('System.Music.AlbumArtist') !== text('System.Music.Artist') && text('System.Music.AlbumArtist')],
        ['Track', track], ['Composer', text('System.Music.Composer')], ['Conductor', text('System.Music.Conductor')],
        ['Director', text('System.Video.Director')], ['Writer', text('System.Media.Writer')], ['Producer', text('System.Media.Producer')],
        ['Author', text('System.Author') !== text('System.Music.Artist') && text('System.Author')], ['Publisher', text('System.Media.Publisher')],
        ['Tempo', number('System.Music.BeatsPerMinute') && number('System.Music.BeatsPerMinute') + ' BPM'], ['Language', text('System.Language')],
        ['Copyright', text('System.Copyright')], ['Comment', text('System.Comment')],
    ].filter(([, value]) => value);
    $('md-facts').replaceChildren(...facts.flatMap(([label, value]) => [
        Object.assign(document.createElement('dt'), { textContent: label }), Object.assign(document.createElement('dd'), { textContent: value })]));
    $('md-head').hidden = !$('md-title').textContent && !$('md-tags').textContent;

    // The cover of an audio file, if it has one stored in it: shown when it arrives.
    if (!video) {
        const cover = new Image();
        cover.src = '/thumb/' + fileUrl(state.path).slice('/file/'.length) + '?' + state.id;
        cover.decode().then(() => {
            if (turn !== renders || state.pane !== 'media') return;
            $('md-cover').src = cover.src;
            $('md-cover').hidden = false;
        }, () => {});
    }
}

// Audio and video are played by the browser engine, in its own player. Nothing plays by itself
// unless "Autoplay" is switched on in the status bar. What the engine cannot play, it reports
// as an error.
async function showMedia() {
    const turn = renders, video = state.kind === 'video';
    const element = document.createElement(video ? 'video' : 'audio');
    element.controls = true;
    element.preload = 'metadata';
    element.volume = Math.min(1, Math.max(0, Number(store.get('media.volume') ?? 1)));
    element.muted = store.get('media.muted') === '1';   // as loud, and as silent, as the one before
    element.addEventListener('volumechange', () => { store.set('media.volume', String(element.volume)); store.set('media.muted', element.muted ? '1' : '0'); });
    const ready = new Promise((resolve, reject) => {
        element.addEventListener('loadedmetadata', resolve, { once: true });
        element.addEventListener('error', () => reject(new Error('the browser engine cannot play this file')), { once: true });
    });
    element.src = streamUrl(state.path);
    const release = () => { element.removeAttribute('src'); element.load(); };
    const [details] = await Promise.all([mediaDetails(), ready]).catch(e => { release(); throw e; });
    if (turn !== renders) return release();

    $('media').className = video ? 'video' : 'audio';
    $('md-note').hidden = true;
    show('media');
    describeMedia(details, video, { duration: isFinite(element.duration) ? element.duration : 0, width: element.videoWidth, height: element.videoHeight });
    $('player').replaceChildren(element);
    layoutMedia();
    $('media').scrollTop = 0;
    state.autoplay = store.get('media.autoplay') === '1';
    if (state.autoplay) element.play().catch(() => {});
}

// Video the browser engine cannot play (AVI, WMV, MPEG): a still of it as Windows shows it in
// Explorer, its details, and a button that opens it in the player it is associated with.
async function showStill() {
    const turn = renders, still = new Image();
    still.src = '/thumb/' + fileUrl(state.path).slice('/file/'.length) + '?' + state.id;
    const details = await mediaDetails();
    if (turn !== renders) return;
    $('media').className = 'video still';
    $('md-note').hidden = false;
    show('media');
    describeMedia(details, true, {});
    // The still comes when Windows has made it (which takes a moment the first time); until
    // then its place is kept, at the size of the video's frames.
    const width = Number(details['System.Video.FrameWidth']), height = Number(details['System.Video.FrameHeight']);
    const place = width && height ? Object.assign(document.createElement('div'), { className: 'still-place' }) : null;
    if (place) Object.assign(place.dataset, { width, height });
    $('player').replaceChildren(...(place ? [place] : []));
    layoutMedia();
    $('media').scrollTop = 0;
    still.decode().then(() => {
        if (turn !== renders || state.pane !== 'media') return;
        Object.assign(still.dataset, { width: width || still.naturalWidth, height: height || still.naturalHeight });
        $('player').replaceChildren(still);
        layoutMedia();
    }, () => {});
}
$('md-open').addEventListener('click', () => post('launch'));

// A video is shown at its own size (one video pixel per screen pixel) or smaller, to fit the view.
function layoutMedia() {
    const element = player(), box = $('main'), dpr = window.devicePixelRatio || 1;
    const width = element && (element.videoWidth || +element.dataset.width), height = element && (element.videoHeight || +element.dataset.height);
    if (!width || !height) return;
    const scale = Math.min(1, box.clientWidth * dpr / width, box.clientHeight * dpr / height);
    element.style.width = Math.floor(width * scale) / dpr + 'px';
    element.style.height = Math.floor(height * scale) / dpr + 'px';
}
window.addEventListener('resize', layoutMedia);

function setAutoplay(autoplay) {
    const element = player();
    state.autoplay = autoplay;
    store.set('media.autoplay', autoplay ? '1' : '0');
    if (autoplay && element && element.play && element.paused) element.play().catch(() => {});
    updateStatus();
}

// Keys for the player, when the view has the focus.
function mediaKey(key) {
    const element = player();
    if (!element || !element.play) return false;
    if (key === ' ' || key === 'k') element.paused ? element.play() : element.pause();
    else if (key === 'arrowleft' || key === 'arrowright') element.currentTime = Math.max(0, Math.min(element.duration || 0, element.currentTime + (key === 'arrowleft' ? -5 : 5)));
    else if (key === 'arrowup' || key === 'arrowdown') element.volume = Math.max(0, Math.min(1, element.volume + (key === 'arrowup' ? 0.1 : -0.1)));
    else if (key === 'm') element.muted = !element.muted;
    else return false;
    return true;
}

function closeDocument() {
    $('document').replaceChildren();
}

// Documents are shown in a frame: a PDF by the browser engine's own PDF viewer, an HTML file
// as a page. HTML files are not trusted: their frame is sandboxed, so scripts in them do not
// run and they cannot reach this page; the plugin keeps the frame from leaving local content.
function showDocument() {
    const frame = document.createElement('iframe');
    if (state.kind === 'html') frame.setAttribute('sandbox', '');
    frame.src = streamUrl(state.path);
    state.info = '';
    show('document');
    $('document').replaceChildren(frame);   // the document loads in its own time
}

// --- 3D models ------------------------------------------------------------------

const MODEL_FORMATS = { blocks: 'Block assets', obj: 'Wavefront OBJ', stl: 'STL', ply: 'PLY', gltf: 'glTF', glb: 'glTF', fbx: 'FBX', dae: 'Collada', '3mf': '3MF', '3ds': '3D Studio',
    usd: 'USD', usda: 'USD', usdc: 'USD', usdz: 'USD', x3d: 'X3D', x: 'DirectX', wrl: 'VRML', step: 'STEP', stp: 'STEP' };
// The module of three.js that loads a format, and the name of the loader in it.
const MODEL_LOADERS = { obj: ['OBJLoader'], stl: ['STLLoader'], ply: ['PLYLoader'], gltf: ['GLTFLoader'], glb: ['GLTFLoader'], fbx: ['FBXLoader'], dae: ['ColladaLoader'],
    '3mf': ['3MFLoader', 'ThreeMFLoader'], '3ds': ['TDSLoader'], usd: ['USDLoader'], usda: ['USDLoader'], usdc: ['USDLoader'], usdz: ['USDLoader'], wrl: ['VRMLLoader'] };
const MODEL_TEXT = /^(obj|dae|gltf|x3d|x|usda|wrl|step|stp|blocks)$/;   // formats that can also be read as text
// The ways to look at a model, in the order of the status bar. Which are on offer depends on
// what the file holds: "textured" needs materials, "lit" lights of the file's own. "Solid
// wire" and "Textured wire" are the model as in Solid and in Textured, with the lines of Wire
// over it (LINED: the way the surfaces are drawn under the lines).
const MODEL_MODES = { wire: 'Wire', solid: 'Solid', solidwire: 'Solid wire', textured: 'Textured', texturedwire: 'Textured wire', lit: 'Lit' };
const LINED = { solidwire: 'solid', texturedwire: 'textured' };
const modeName = mode => MODEL_MODES[mode] || '';
// What a format lays down about its coordinates, where it does: which axis points up, whether
// the axes are right- or left-handed, and the unit of length. (Formats that leave it to the
// file, or say nothing, are dealt with in modelConvention.)
const MODEL_CONVENTIONS = { blocks: ['Y', 'right', 'm'], gltf: ['Y', 'right', 'm'], glb: ['Y', 'right', 'm'], x3d: ['Y', 'right', 'm'], wrl: ['Y', 'right', 'm'], x: ['Y', 'left', ''],
    '3mf': ['Z', 'right', 'mm'], step: ['Z', 'right', 'mm'], stp: ['Z', 'right', 'mm'] };
const UNIT_NAMES = [[1, 'm'], [0.01, 'cm'], [0.001, 'mm'], [0.0254, 'in'], [0.3048, 'ft'], [1000, 'km']];
const unitName = meters => (UNIT_NAMES.find(([size]) => Math.abs(size - meters) < size * 1e-4) || [0, meters > 0 ? `${+meters.toPrecision(4)} m` : ''])[1];
let model = null;        // the scene on screen: { THREE, renderer, scene, camera, controls, draw, ... }
let stepWorker = null;   // reading a STEP file, which can take a while
// The camera stays from one model to the next: where it stands, where it looks and how far
// off it is, exactly, whatever the next model is like and whether or not the camera was moved
// by hand. Two versions of a model are compared by going back and forth between them, and a
// model that is exported again stays as it is looked at. Only the first model of a view is
// given a view of its own (all of it, from the front right); Home, or Recenter in the status
// bar, gives that to the model at hand, and the models after it are then seen from there. It
// ends when the view is closed. (A scene of several selected models has a view of its own.)
let modelView = null;    // where the camera was on the model before: { position, target }
// Which of the models of a block asset file, or of the maps of a map file, is shown: { path, index }
// (index -1: all the models of an asset file, side by side).
let blockPick = { path: '', index: 0 };
const UNIT_METERS = { m: 1, cm: 0.01, mm: 0.001, in: 0.0254, ft: 0.3048, km: 1000 };

function closeModel() {
    if (stepWorker) stepWorker.terminate();
    stepWorker = null;
    const closing = model;
    model = null;   // first: whatever goes wrong below, the view is closed
    if (!closing) return;
    modelView = closing.view() || modelView;
    closing.observer.disconnect();
    closing.controls.dispose();
    if (closing.environment) closing.environment.dispose();
    const materials = new Set([closing.wire, closing.solid, closing.wires.overrideMaterial]);
    for (const scene of [closing.scene, closing.compass]) scene.traverse(node => {
        if (node.geometry && node.geometry.dispose) node.geometry.dispose();
        for (const material of [].concat(node.material || [], node.userData.material || [])) materials.add(material);
    });
    for (const material of materials) {
        if (!material || typeof material.dispose !== 'function') continue;
        for (const value of Object.values(material)) if (value && value.isTexture) value.dispose();
        material.dispose();
    }
    closing.renderer.dispose();
    closing.renderer.forceContextLoss();
    closing.renderer.domElement.remove();
}

// A STEP file is turned into triangles by OpenCascade (WebAssembly), in a worker. It hands
// over one piece per face of a shape; the faces of a shape are put together again here, with
// their triangles wound the way their normals point.
function readStep(THREE, merge, buffer) {
    return new Promise((resolve, reject) => {
        if (stepWorker) stepWorker.terminate();   // one at a time: the file before is of no interest any more
        const worker = stepWorker = new Worker('step-worker.js');
        worker.onerror = () => reject(new Error('cannot read the STEP file'));
        worker.onmessage = e => {
            worker.terminate();
            if (stepWorker === worker) stepWorker = null;
            if (!e.data || !e.data.meshes) return reject(new Error(e.data && e.data.error || 'cannot read the STEP file'));
            const geometries = e.data.meshes.map(part => {
                const geometry = new THREE.BufferGeometry(), p = part.position, n = part.normal, index = part.index;
                for (let i = 0; n && i + 2 < index.length; i += 3) {   // a triangle that turns its back on its normals is turned round
                    const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
                    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
                    const facing = (uy * vz - uz * vy) * (n[a] + n[b] + n[c]) + (uz * vx - ux * vz) * (n[a + 1] + n[b + 1] + n[c + 1]) + (ux * vy - uy * vx) * (n[a + 2] + n[b + 2] + n[c + 2]);
                    if (facing < 0) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
                }
                geometry.setAttribute('position', new THREE.BufferAttribute(p, 3));
                if (n) geometry.setAttribute('normal', new THREE.BufferAttribute(n, 3));
                geometry.setIndex(new THREE.BufferAttribute(index, 1));
                if (!n) geometry.computeVertexNormals();
                return geometry;
            });
            const build = node => {
                const group = Object.assign(new THREE.Group(), { name: node.name || '' });
                const byColor = new Map();   // the faces of this shape, by colour
                for (const i of node.meshes) {
                    const key = e.data.meshes[i] && e.data.meshes[i].color ? e.data.meshes[i].color.join() : '';
                    if (geometries[i]) byColor.set(key, [...(byColor.get(key) || []), geometries[i]]);
                }
                for (const [key, list] of byColor) {
                    const material = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.6, metalness: 0.1, side: THREE.DoubleSide });   // shells may be open
                    if (key) material.color.setRGB(...key.split(',').map(Number), THREE.SRGBColorSpace);
                    const geometry = list.length > 1 ? merge(list) : list[0];
                    if (list.length > 1) list.forEach(g => g.dispose());
                    group.add(Object.assign(new THREE.Mesh(geometry, material), { name: node.name || '' }));
                }
                for (const child of node.children) group.add(build(child));
                return group;
            };
            resolve(build(e.data.root));
        };
        worker.postMessage(buffer, [buffer]);
    });
}

// The value of a property in the settings of a binary or text FBX file (UpAxis, UnitScaleFactor).
function fbxSetting(bytes, name) {
    const text = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 1 << 20)));
    const ascii = new RegExp(`"${name}"\\s*,[^\\n]*,\\s*(-?[\\d.]+)\\s*$`, 'm').exec(text);
    if (ascii) return Number(ascii[1]);
    const at = text.indexOf(name + 'S');   // binary: the name, then three more strings (type, label, flags), then the value
    if (at < 0) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = at + name.length;
    for (let i = 0; i < 3 && pos + 5 <= bytes.length && bytes[pos] === 0x53; i++) pos += 5 + view.getUint32(pos + 1, true);
    if (pos + 9 > bytes.length) return null;
    return bytes[pos] === 0x49 ? view.getInt32(pos + 1, true) : bytes[pos] === 0x44 ? view.getFloat64(pos + 1, true) : null;
}

// How the coordinates of this model are meant: { up, handed, unit, stated }. `stated` is
// whether the file or its format says so; otherwise it is what such files usually do.
function modelConvention(ext, object, text, bytes) {
    const fixed = MODEL_CONVENTIONS[ext];
    if (fixed) return { up: fixed[0], handed: fixed[1], unit: fixed[2], stated: true };
    if (ext === 'dae') {
        const up = /<up_axis>\s*([XYZ])_UP/.exec(text), unit = /<unit\b[^>]*\bmeter="([^"]+)"/.exec(text);
        return { up: up ? up[1] : 'Y', handed: 'right', unit: unit ? unitName(Number(unit[1])) : '', stated: !!(up || unit) };
    }
    if (/^usd/.test(ext)) {   // the loader turns a model whose z axis points up; text files also name the unit
        const up = /\bupAxis\s*=\s*"([XYZ])"/.exec(text || ''), unit = /\bmetersPerUnit\s*=\s*([\d.eE+-]+)/.exec(text || '');
        return { up: up ? up[1] : Math.abs(object.rotation.x + Math.PI / 2) < 1e-6 ? 'Z' : 'Y', handed: 'right', unit: unit ? unitName(Number(unit[1])) : '', stated: true };
    }
    if (ext === 'fbx' && bytes) {
        const up = fbxSetting(bytes, 'UpAxis'), scale = fbxSetting(bytes, 'UnitScaleFactor');   // the scale is in centimetres
        return { up: ['X', 'Y', 'Z'][up] || 'Y', handed: 'right', unit: scale ? unitName(scale / 100) : '', stated: up != null || !!scale };
    }
    return { up: /^(stl|ply)$/.test(ext) ? 'Z' : 'Y', handed: 'right', unit: '', stated: false };
}

// Loads a model file: { THREE, addon, object, manager, hasMaterials, clips, convention, text }.
// Files it refers to (materials, textures, buffers) are taken from where the model says they
// are, relative to its folder. `stamp` makes the address unique, so that nothing stale is used.
// `current` says whether the model is still wanted: reading stops where it is not.
// --- files that a model or a material library names --------------------------------
// A name in an OBJ or MTL file is a path relative to the file that holds it, written with "/"
// or "\" and possibly with ".."; or a whole path, which is often where the file lay on the
// machine that wrote it. So a file is looked for as it is named, and then by its bare name in
// the folders at hand (those of the library and of the model).

// A name as a path: below the folder (which ends with "\") unless it is a whole path.
function namedPath(folder, name) {
    const whole = /^[A-Za-z]:[\\/]/.test(name) || /^[\\/]{2}[^\\/]/.test(name), full = whole ? name : folder + name;
    const network = /^[\\/]{2}/.test(full), parts = [];
    for (const part of full.split(/[\\/]+/)) {
        if (part === '..') { if (parts.length > (network ? 2 : 1)) parts.pop(); }   // not above the drive or the share
        else if (part && part !== '.') parts.push(part);
    }
    return (network ? '\\\\' : '') + parts.join('\\');
}

// The path of a named file that is there, or null. folders: where to look, the first being
// the folder of the file that names it.
const namedFiles = new Map();   // what was asked before, in this view of a model
async function findNamed(folders, name, stamp) {
    const bare = name.split(/[\\/]/).pop(), candidates = [...new Set([namedPath(folders[0], name), ...folders.map(folder => folder + bare)])];
    for (const candidate of candidates) {
        const key = stamp + candidate;
        if (!namedFiles.has(key)) {
            if (namedFiles.size > 2000) namedFiles.clear();
            namedFiles.set(key, fetch(fileUrl(candidate) + '?' + stamp).then(response => { if (response.body) response.body.cancel(); return response.ok; }, () => false));
        }
        if (await namedFiles.get(key)) return candidate;
    }
    return null;
}

// The text of a material library with every texture it names replaced by the address of the
// file found for it (what stands before the name, the options of the statement, is kept).
async function materialText(text, folder, moreFolders, stamp) {
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const statement = /^([ \t]*(?:map_\w+|bump|disp|decal|norm|refl)[ \t]+)(.*?)[ \t]*$/i.exec(lines[i]);
        if (!statement) continue;
        // Options come first: -blendu on, -bm 1.0, -mm 0 1, -o 0 0 0, -s 1 1 1, -t 0 0 0, ...
        let name = statement[2], options = '';
        for (let option; (option = /^-(?:(?:blendu|blendv|cc|clamp|imfchan|type|bm|boost|texres)[ \t]+\S+|mm[ \t]+\S+[ \t]+\S+|[ost](?:[ \t]+-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?=[ \t])){1,3})[ \t]+/.exec(name));) {
            options += option[0];
            name = name.slice(option[0].length);
        }
        const found = name && await findNamed([folder, ...moreFolders], name, stamp);
        if (found) lines[i] = statement[1] + options + location.origin + fileUrl(found);
    }
    return lines.join('\n');
}

async function loadModel(path, ext, stamp, current = () => true) {
    const wanted = () => { if (!current()) throw new Error('another file was chosen meanwhile'); };
    const THREE = await import('./vendor/three/three.module.js');
    const addon = async name => import(`./vendor/three/jsm/${name}.js`);
    const url = fileUrl(path) + '?' + stamp, folder = url.slice(0, url.lastIndexOf('/') + 1);
    const manager = new THREE.LoadingManager();
    // How many of the files the model refers to are still on their way (or have failed to come).
    let pending = 0;
    const itemStart = manager.itemStart, itemEnd = manager.itemEnd;
    manager.itemStart = url => { pending++; itemStart(url); };
    manager.itemEnd = url => { pending--; itemEnd(url); };
    const load = (loader, from = url) => new Promise((resolve, reject) => loader.load(from, resolve, undefined, e => reject(e instanceof Error ? e : new Error('cannot read the model'))));
    const loader = async (which = MODEL_LOADERS[ext]) => new ((await addon('loaders/' + which[0]))[which[1] || which[0]])(manager);
    const bytesOf = async () => {
        const response = await fetch(url, { cache: 'no-store' });
        if (!response.ok) throw new Error('cannot read the file');
        return response.arrayBuffer();
    };
    const plain = () => new THREE.MeshStandardMaterial({ color: 0x8f959e, roughness: 0.7, metalness: 0.05 });
    const texture = name => {   // a picture the model names, relative to its folder
        const map = new THREE.TextureLoader(manager).load(folder + name.split(/[\\/]/).map(encodeURIComponent).join('/'));
        return Object.assign(map, { colorSpace: THREE.SRGBColorSpace, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
    };
    let object, hasMaterials = true, clips = [], bytes = null, text = '', blocks = null;
    // The text of a model in a text format: it also says how the coordinates are meant.
    if (MODEL_TEXT.test(ext) && ext !== 'step' && ext !== 'stp') text = decode(await bytesOf()).text;
    wanted();
    if (ext === 'obj') {
        const objLoader = await loader();
        // The material libraries it names: one or several to a line, and a name may have spaces in
        // it, so a line is tried as one name first. Their texts are read as one library.
        const objFolder = path.slice(0, path.lastIndexOf('\\') + 1), libraries = [];
        for (const named of text.matchAll(/^[ \t]*mtllib[ \t]+(.+?)[ \t]*$/gm)) {
            const whole = await findNamed([objFolder], named[1], stamp);
            if (whole) libraries.push(whole);
            else for (const name of named[1].split(/[ \t]+/)) libraries.push(await findNamed([objFolder], name, stamp));
        }
        let materials = '';
        for (const library of new Set(libraries.filter(Boolean))) {
            const response = await fetch(fileUrl(library) + '?' + stamp, { cache: 'no-store' }).catch(() => null);
            if (response && response.ok) materials += await materialText(decode(await response.arrayBuffer()).text, library.slice(0, library.lastIndexOf('\\') + 1), [objFolder], stamp) + '\n';
        }
        wanted();
        hasMaterials = false;
        if (materials) {
            const library = (await loader(['MTLLoader'])).parse(materials, folder);
            library.preload();
            objLoader.setMaterials(library);
            hasMaterials = true;
        }
        object = objLoader.parse(text);
    } else if (ext === 'stl' || ext === 'ply') {
        const geometry = await load(await loader());
        if (!geometry.attributes.normal) geometry.computeVertexNormals();
        const material = plain();
        hasMaterials = !!geometry.attributes.color;
        if (hasMaterials) Object.assign(material, { vertexColors: true, color: new THREE.Color(0xffffff) });
        object = geometry.index || ext === 'stl' ? new THREE.Mesh(geometry, material) :
            new THREE.Points(geometry, new THREE.PointsMaterial({ size: 1, sizeAttenuation: false, vertexColors: hasMaterials, color: 0xb4b8c0 }));
    } else if (ext === 'blocks') {
        await loadScript('blocks-format.js');
        const split = path.lastIndexOf('\\') + 1, directory = path.slice(0, split), name = path.slice(split);
        if (blockPick.path !== path) blockPick = { path, index: null };   // null: what suits the file
        // Paths in the file are relative to its folder; the format reader hands them over with "/".
        const beside = relative => {
            const parts = [];
            for (const part of (directory + relative.replace(/\//g, '\\')).split('\\')) part === '..' ? parts.pop() : part !== '.' && parts.push(part);
            return parts.join('\\');
        };
        const readText = async file => {
            const response = await fetch(fileUrl(file) + '?' + stamp, { cache: 'no-store' });
            if (!response.ok) throw new Error('cannot be read');
            return decode(await response.arrayBuffer()).text;
        };
        // The other block files of the folder: models a file places without including their file.
        const readBeside = async () => {
            const listing = await fetch('/list/' + fileUrl(directory).slice('/file/'.length) + '?' + stamp).then(response => response.ok ? response.json() : { entries: [] }).catch(() => ({ entries: [] }));
            const names = listing.entries.map(entry => entry.name).filter(other => /\.blocks$/i.test(other) && other.toLowerCase() !== name.toLowerCase()).sort();
            return (await Promise.all(names.map(other => readText(directory + other).then(content => ({ name: other, text: content }), () => null)))).filter(Boolean);
        };
        const loadMesh = async relative => {
            const file = beside(relative), kindOfFile = extensionOf(file);
            if (!MODEL_LOADERS[kindOfFile] && !/^(x3d|x|step|stp)$/.test(kindOfFile)) throw new Error('not a model format that can be read');
            const loaded = await loadModel(file, kindOfFile, stamp, current);
            // The format is in meters: a model that states another unit is brought to it.
            const meters = loaded.convention.stated && UNIT_METERS[loaded.convention.unit];
            if (meters && meters !== 1) { const scaled = new THREE.Group(); scaled.add(loaded.object); scaled.scale.setScalar(meters); return scaled; }
            return loaded.object;
        };
        blocks = await tcvBlocks.build(THREE, { name, text, pick: blockPick.index, readFile: relative => readText(beside(relative)), readBeside, loadMesh });
        wanted();
        if (blockPick.path === path) blockPick.index = blocks.pick;
        object = blocks.object;
    } else if (ext === 'x3d' || ext === 'x') {
        await loadScript('model-formats.js');
        object = ext === 'x3d' ? tcvModelFormats.parseX3D(text, THREE, texture) : tcvModelFormats.parseX(text, THREE, texture);
    } else if (ext === 'step' || ext === 'stp') {
        const { mergeGeometries } = await addon('utils/BufferGeometryUtils');
        object = await readStep(THREE, mergeGeometries, await bytesOf());
    } else if (ext === 'fbx') {
        bytes = new Uint8Array(await bytesOf());   // read here, to look up its settings as well
        wanted();
        object = (await loader()).parse(bytes.buffer, folder);
        clips = object.animations || [];
    } else {
        const result = await load(await loader());
        object = result.scene || result;   // glTF and Collada hand over more than the scene
        clips = result.animations || object.animations || [];
    }
    const convention = modelConvention(ext, object, text, bytes);
    // Shown with "up" pointing up. three.js has y pointing up; a model whose z axis does is
    // turned (the Collada and USD loaders have done so already).
    if (convention.up === 'Z' && !/^(dae|usd[acz]?)$/.test(ext)) object.rotation.x = -Math.PI / 2;
    object.updateMatrixWorld(true);
    // What there is: meshes, triangles, vertices, lights, bones, and the box around it all.
    const counts = { meshes: 0, triangles: 0, vertices: 0, lights: 0, surfaces: 0, bones: 0 }, box = new THREE.Box3();
    object.traverse(node => {
        if (node.isLight) counts.lights++;
        if (node.isBone) counts.bones++;
        node.userData.shown = node.visible;   // what the file hides stays hidden
        if (!node.geometry || !node.geometry.attributes.position) return;   // lights and cameras do not count for the box
        box.expandByObject(node);
        counts.meshes++;
        counts.vertices += node.geometry.attributes.position.count * (node.isInstancedMesh ? node.count : 1);
        if (!node.isMesh) return;
        counts.surfaces++;
        counts.triangles += (node.geometry.index ? node.geometry.index.count : node.geometry.attributes.position.count) / 3 * (node.isInstancedMesh ? node.count : 1);
        if (!node.material) node.material = plain();
        // What is see-through must not hide what lies behind it: it is drawn after the rest, from
        // the back to the front, and leaves no trace in the depth buffer.
        for (const material of [].concat(node.material)) {
            if (material.transparent || material.opacity < 1 || material.alphaMap || material.transmission > 0) Object.assign(material, { transparent: true, depthWrite: false });
        }
        node.userData.material = node.material;   // its own, for the modes that show it
    });
    if (!counts.meshes || box.isEmpty()) throw new Error('the model contains nothing to show');
    // Many small objects that do not move are drawn together (see model-batch.js).
    if (counts.surfaces >= 64 && !counts.bones && !clips.length && !blocks) {
        await loadScript('model-batch.js');
        tcvBatch(THREE, object);
    }
    return { THREE, addon, object, manager, hasMaterials, clips, convention, counts, box, blocks, settled: () => pending <= 0 };
}

// Where the camera stands for the first view: to the front right, a little above, as far away
// as it takes for a sphere of this radius to be in a picture of this shape.
const MODEL_VIEW = [0.9, 0.55, 1];

// Hands `each` the points a model reaches to, in the scene's coordinates: every vertex (where
// it is, with the model's skeleton as it stands) if there are not too many, else the corners
// of the boxes around its meshes, which is quicker and reaches a little further.
function modelPoints(THREE, object, each) {
    const point = new THREE.Vector3(), matrix = new THREE.Matrix4();
    let vertices = 0;
    object.updateWorldMatrix(true, true);
    object.traverseVisible(node => {
        const position = node.geometry && node.geometry.attributes.position;
        if (position) vertices += node.isInstancedMesh ? 8 * node.count : position.count;
        if (node.isSkinnedMesh && node.skeleton) node.skeleton.update();
    });
    const corners = (box, placed) => {
        if (!box || box.isEmpty()) return;
        for (let corner = 0; corner < 8; corner++) each(point.set(corner & 1 ? box.max.x : box.min.x, corner & 2 ? box.max.y : box.min.y, corner & 4 ? box.max.z : box.min.z).applyMatrix4(placed));
    };
    object.traverseVisible(node => {
        const geometry = node.geometry, position = geometry && geometry.attributes.position;
        if (!position) return;
        if (node.isInstancedMesh || vertices > 400000) {
            if (node.isSkinnedMesh) node.computeBoundingBox();
            else if (!geometry.boundingBox) geometry.computeBoundingBox();
            const box = node.isSkinnedMesh ? node.boundingBox : geometry.boundingBox;
            if (!node.isInstancedMesh) return corners(box, node.matrixWorld);
            for (let instance = 0; instance < node.count; instance++) {
                node.getMatrixAt(instance, matrix);
                corners(box, matrix.premultiply(node.matrixWorld));
            }
        } else {
            for (let index = 0; index < position.count; index++) {
                node.getVertexPosition ? node.getVertexPosition(index, point) : point.fromBufferAttribute(position, index);
                each(point.applyMatrix4(node.matrixWorld));
            }
        }
    });
}

// Puts the camera where all of a model is in the picture and fills it: looking from the side
// `from` points to (seen from the model), as near as it can be with nothing cut off, and with
// a little room around (`room`: the part of the picture the model may take). False if the
// model has no points to go by.
function fitModel(THREE, camera, object, from, room = 0.94) {
    const forward = from.clone().normalize().negate(), right = new THREE.Vector3().crossVectors(forward, camera.up).normalize(), up = new THREE.Vector3().crossVectors(right, forward);
    const high = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * room, wide = high * camera.aspect;   // how far the picture reaches at distance 1, up and to the side
    // A point (x, y, z in the camera's directions) is in the picture of a camera at (cx, cy, cz)
    // if |x - cx| <= (z - cz) * wide, and the like upwards. That holds for all points with cz
    // up to (min(x + z * wide) - max(x - z * wide)) / (2 * wide), and with cx halfway between the two.
    let left = -Infinity, rightmost = Infinity, low = -Infinity, top = Infinity, nearest = Infinity, farthest = -Infinity;
    const xs = [], ys = [], zs = [];
    modelPoints(THREE, object, point => {
        const x = point.dot(right), y = point.dot(up), z = point.dot(forward);
        xs.push(x);
        ys.push(y);
        zs.push(z);
        left = Math.max(left, x - z * wide);
        rightmost = Math.min(rightmost, x + z * wide);
        low = Math.max(low, y - z * high);
        top = Math.min(top, y + z * high);
        nearest = Math.min(nearest, z);
        farthest = Math.max(farthest, z);
    });
    if (!isFinite(nearest)) return false;
    const back = Math.min((rightmost - left) / (2 * wide), (top - low) / (2 * high));
    // One of the two directions decides how near the camera can be; in the other there is room
    // left (the camera can be anywhere from..to). There it is put so that the model has as much
    // room on both sides of the picture: which is not the middle of from..to, as what is far
    // away is smaller in the picture. Found in a few steps, each from the two outermost points.
    const middle = (at, from, to) => {
        let c = (from + to) / 2;
        for (let tries = 0; tries < 6 && to > from; tries++) {
            let most = -Infinity, least = Infinity, mostAt = 0, leastAt = 0;
            for (let i = 0; i < at.length; i++) {
                const side = (at[i] - c) / Math.max(zs[i] - back, 1e-12);
                if (side > most) [most, mostAt] = [side, i];
                if (side < least) [least, leastAt] = [side, i];
            }
            const far = Math.max(zs[mostAt] - back, 1e-12), near = Math.max(zs[leastAt] - back, 1e-12);
            const next = Math.min(to, Math.max(from, (at[mostAt] * near + at[leastAt] * far) / (far + near)));
            if (Math.abs(next - c) <= 1e-6 * (to - from)) break;
            c = next;
        }
        return c;
    };
    camera.position.copy(right).multiplyScalar(middle(xs, left + back * wide, rightmost - back * wide)).addScaledVector(up, middle(ys, low + back * high, top - back * high)).addScaledVector(forward, back);
    camera.lookAt(camera.position.clone().add(forward));
    camera.far = Math.max((farthest - back) * 2, 1e-6);
    camera.near = Math.max((nearest - back) / 2, camera.far / 100000);
    camera.updateProjectionMatrix();
    return true;
}

function frameModel(THREE, camera, center, radius, back = false) {
    const half = THREE.MathUtils.degToRad(camera.fov) / 2, narrow = Math.min(half, Math.atan(Math.tan(half) * camera.aspect));
    const from = new THREE.Vector3(...MODEL_VIEW).normalize();
    if (back) from.set(-from.x, from.y, -from.z);   // turned half round about the upright axis
    camera.position.copy(center).add(from.multiplyScalar(radius * 1.08 / Math.sin(narrow)));
    camera.lookAt(center);
}

const modelSolid = THREE => new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.65, metalness: 0 });

// A small picture of a model for Total Commander's thumbnail view: the model alone, from the
// direction of the first view, with its materials and textures if it has any and in plain grey
// if not. Resolves to a PNG as a data: URL.
async function modelThumbnail(path, ext, width, height) {
    const { THREE, addon, object, box, hasMaterials, settled } = await loadModel(path, ext, 'thumb' + Date.now());
    const center = box.getCenter(new THREE.Vector3()), radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1e-6);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });   // nothing behind the model
    try {
        const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, width / height, radius / 100, radius * 100), solid = modelSolid(THREE);
        solid.side = THREE.DoubleSide;
        object.traverse(node => {
            if (node.isLight) node.visible = false;
            if (!node.isMesh) return;
            if (!hasMaterials) node.material = solid;
            // Seen from behind, a surface with one side would not be there at all: both sides are drawn.
            else for (const material of [].concat(node.material || [])) material.side = THREE.DoubleSide;
        });
        // Textures arrive after the model: they are given a moment (a second and a half at most).
        for (const until = Date.now() + 1500; hasMaterials && Date.now() < until && !settled();) await new Promise(resolve => setTimeout(resolve, 30));
        if (hasMaterials) {   // lit as in the Textured view: from beside the camera, and softly from all around
            const { RoomEnvironment } = await addon('environments/RoomEnvironment'), room = new THREE.PMREMGenerator(renderer);
            scene.environment = room.fromScene(new RoomEnvironment(), 0.04).texture;
            room.dispose();
        }
        const lamp = new THREE.DirectionalLight(0xffffff, hasMaterials ? 1.6 : 2.6);
        lamp.position.set(0.25, 0.35, 1);
        camera.add(lamp);
        scene.add(object, camera, new THREE.AmbientLight(0xffffff, hasMaterials ? 0.1 : 0.5));
        // From the other side than the view starts from: that is the side a model faces. As near
        // as shows all of it: nothing is cut off, and the picture is filled.
        const [x, y, z] = MODEL_VIEW;
        if (!fitModel(THREE, camera, object, new THREE.Vector3(-x, y, -z))) frameModel(THREE, camera, center, radius, true);
        renderer.setPixelRatio(1);
        renderer.setSize(width, height, false);
        renderer.render(scene, camera);
        return renderer.domElement.toDataURL('image/png');
    } finally {
        object.traverse(node => {
            if (node.geometry) node.geometry.dispose();
            for (const material of [].concat(node.userData.material || [])) {
                for (const value of Object.values(material)) if (value && value.isTexture) value.dispose();
                if (material.dispose) material.dispose();
            }
        });
        renderer.dispose();
        renderer.forceContextLoss();
    }
}

// Several models in one scene: those selected in Total Commander's file list (see `select`),
// standing on the ground side by side from left to right, in rows from the back to the front
// where that shows them larger, each with its name over it (see showModel). Hands over what loadModel
// does for one model, and `names`: [{ name, at }], `at` being the point over each model, and
// `leveled`: they are not as large to each other as they are.
async function loadModels(files, stamp, current) {
    const loaded = [], failed = [];
    for (const file of files) {   // one after the other: each may be large
        const name = file.path.slice(file.path.lastIndexOf('\\') + 1);
        try {
            loaded.push({ name, ext: extensionOf(name), ...(await loadModel(file.path, extensionOf(name), stamp, current)) });
        } catch (e) {
            if (!current()) throw e;
            failed.push(name);
            post('log:' + name + ': ' + (e && e.message || e));
        }
    }
    if (!loaded.length) throw new Error('none of the models can be read');
    const THREE = loaded[0].THREE, object = new THREE.Group(), box = new THREE.Box3(), names = [];
    const counts = { meshes: 0, triangles: 0, vertices: 0, lights: 0, surfaces: 0, bones: 0 };
    const first = loaded[0], same = key => loaded.every(one => one.convention[key] === first.convention[key]);
    // How large they are to each other is as their files say, where that can be told: all of
    // them state their unit of length (they are brought to meters, if the units differ), or
    // none does (their numbers are taken as they are). Where only some do, nothing says how
    // the numbers of the others compare (a thousand may be millimeters, or meters): then every
    // model is brought to the same size, so that all of them can be seen.
    const unitOf = one => one.convention.stated && UNIT_METERS[one.convention.unit] ? one.convention.unit : '';
    const stated = loaded.filter(unitOf).length, alike = loaded.every(one => unitOf(one) === unitOf(first)), leveled = stated > 0 && stated < loaded.length;
    for (const one of loaded) {
        const extent = one.box.getSize(new THREE.Vector3());
        const scale = leveled ? 1 / Math.max(extent.x, extent.y, extent.z, 1e-9) : alike ? 1 : UNIT_METERS[unitOf(one)];
        one.holder = new THREE.Group();
        one.holder.add(one.object);
        one.holder.scale.setScalar(scale);
        one.bounds = one.box.clone();   // (the box is about the model as it stands, turned upright)
        one.bounds.min.multiplyScalar(scale);
        one.bounds.max.multiplyScalar(scale);
        one.size = one.bounds.getSize(new THREE.Vector3());
        for (const key of Object.keys(counts)) counts[key] += one.counts[key];
    }
    // They stand in rows, the first at the back. Between two of a row there is a quarter of
    // what a model of middling size takes; a row stands as far behind the next as it takes for
    // that one not to hide it, seen from where the view begins.
    const extents = loaded.map(one => Math.max(one.size.x, one.size.z)).sort((a, b) => a - b), gap = Math.max(0.25 * extents[extents.length >> 1], 1e-6);
    const from = new THREE.Vector3(...MODEL_VIEW).normalize(), right = new THREE.Vector3(from.z, 0, -from.x).normalize(), up = new THREE.Vector3().crossVectors(from, right);
    const arrange = across => {   // where each stands, with so many in a row: [{ one, at }]
        const places = [];
        let z = 0;
        for (let start = 0; start < loaded.length; start += across) {
            const row = loaded.slice(start, start + across), deep = Math.max(...row.map(one => one.size.z)), tall = Math.max(...row.map(one => one.size.y));
            if (start) z += Math.max(gap, tall * from.z / from.y);   // (what is so high hides the ground behind it so far)
            let x = 0;
            for (const one of row) {
                // Its left side where the one before ends, its underside on the ground, its middle on the line of the row.
                places.push({ one, at: new THREE.Vector3(x - one.bounds.min.x, -one.bounds.min.y, z + deep / 2 - (one.bounds.min.z + one.bounds.max.z) / 2) });
                x += one.size.x + gap;
            }
            z += deep;
        }
        return places;
    };
    // How many stand in a row is what shows them largest in a view of the shape of this one,
    // seen from where the view begins: every number is tried.
    const view = $('main'), shape = view.clientWidth / Math.max(1, view.clientHeight) || 1, corner = new THREE.Vector3();
    const sizeOf = places => {   // the part of the view's height that a length of 1 takes
        let left = Infinity, rightmost = -Infinity, low = Infinity, top = -Infinity;
        for (const { one, at } of places) for (let i = 0; i < 8; i++) {
            corner.set(i & 1 ? one.bounds.max.x : one.bounds.min.x, i & 2 ? one.bounds.max.y : one.bounds.min.y, i & 4 ? one.bounds.max.z : one.bounds.min.z).add(at);
            const x = corner.dot(right), y = corner.dot(up);
            [left, rightmost, low, top] = [Math.min(left, x), Math.max(rightmost, x), Math.min(low, y), Math.max(top, y)];
        }
        return Math.min(shape / (rightmost - left), 1 / (top - low));
    };
    let places = arrange(loaded.length);
    for (let across = loaded.length - 1; across >= 1; across--) {
        const other = arrange(across);
        if (sizeOf(other) > sizeOf(places) * 1.02) places = other;   // (a little larger is not worth more rows)
    }
    const plain = loaded.every(one => one.ext === first.ext);   // all of one format: the names go without it
    for (const { one, at } of places) {
        one.holder.position.copy(at);
        const placed = one.bounds.clone().translate(at);
        box.union(placed);
        names.push({ name: plain ? one.name.slice(0, one.name.lastIndexOf('.')) : one.name, at: new THREE.Vector3((placed.min.x + placed.max.x) / 2, placed.max.y, (placed.min.z + placed.max.z) / 2) });
        object.add(one.holder);
    }
    object.updateMatrixWorld(true);
    return {
        THREE, addon: first.addon, object, names, failed, several: loaded.length, leveled,
        manager: { set onLoad(run) { for (const one of loaded) one.manager.onLoad = run; } },   // textures of any of them, arriving later
        hasMaterials: loaded.some(one => one.hasMaterials), clips: [],   // they stand still
        // The axes are those of the files where they all agree.
        convention: { up: same('up') ? first.convention.up : 'Y', handed: same('handed') ? first.convention.handed : 'right',
            unit: leveled ? '' : alike ? unitOf(first) : 'm', stated: loaded.every(one => one.convention.stated) },
        counts, box, blocks: null, settled: () => loaded.every(one => one.settled()),
    };
}

// A model is shown over a ground grid, with the axes at the origin and, in the corner, how
// they are turned. It can be turned (drag), moved (right button, or Ctrl / Shift and drag)
// and zoomed (wheel); Home brings back the first view. A view chosen by hand is kept for the
// models looked at next.
async function showModel() {
    const turn = renders, ext = state.ext;
    closeMenu();
    const { THREE, addon, object, manager, hasMaterials, clips, convention, counts, box, blocks, names, failed, several, leveled } = state.kind === 'selection' ?
        await loadModels(state.selection.files, state.id, () => turn === renders) : await loadModel(state.path, ext, state.id, () => turn === renders);
    const [{ OrbitControls }, { RoomEnvironment }] = await Promise.all([addon('controls/OrbitControls'), addon('environments/RoomEnvironment')]);
    if (turn !== renders) return;
    // The directions of the file's x, y and z axes on screen.
    const axes = convention.up === 'Z' ? [[1, 0, 0], [0, 0, -1], [0, 1, 0]] : [[1, 0, 0], [0, 1, 0], [0, 0, convention.handed === 'left' ? -1 : 1]];
    const center = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()), radius = Math.max(size.length() / 2, 1e-6);
    // The ground grid: fine lines one step apart, stronger ones every ten. A step is one unit
    // of the file, whatever the model's size; in a file that states centimeters or millimeters, one meter.
    const meter = convention.stated && /^(cm|mm)$/.test(convention.unit), step = meter ? 1 / UNIT_METERS[convention.unit] : 1;

    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, 1, radius / 100, radius * 400);
    const lamp = new THREE.DirectionalLight(0xffffff, 1.6);   // shines from just beside the camera
    lamp.position.set(0.25, 0.35, 1);
    camera.add(lamp);
    const fill = new THREE.AmbientLight(0xffffff, 0.25);   // with the file's own lights: so that nothing is pitch black
    const grid = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        uniforms: { step: { value: step }, reach: { value: radius * 30 }, middle: { value: new THREE.Vector3(center.x, 0, center.z) } },
        vertexShader: 'varying vec3 at; void main() { vec4 world = modelMatrix * vec4(position, 1.0); at = world.xyz; gl_Position = projectionMatrix * viewMatrix * world; }',
        fragmentShader: `uniform float step; uniform float reach; uniform vec3 middle; varying vec3 at;
            float lines(float size) {   // 1 on a line of a grid of this size, fading out where the lines get too close to tell apart
                vec2 cell = at.xz / size, width = fwidth(cell);
                vec2 near = abs(fract(cell - 0.5) - 0.5) / width;
                return (1.0 - min(min(near.x, near.y), 1.0)) * (1.0 - smoothstep(0.15, 0.6, max(width.x, width.y)));
            }
            void main() {
                float strength = max(lines(step) * 0.07, lines(step * 10.0) * 0.2) * (1.0 - smoothstep(reach * 0.35, reach, distance(at.xz, middle.xz)));
                if (strength < 0.004) discard;
                gl_FragColor = vec4(vec3(0.75), strength);
            }`,
    }));
    grid.scale.setScalar(radius * 60);
    grid.position.set(Math.round(center.x / (step * 10)) * step * 10, 0, Math.round(center.z / (step * 10)) * step * 10);
    grid.renderOrder = -1;
    // The axes at the origin, one grid step long: x red, y green, z blue. They are part of the
    // scene: what stands in front of them hides them.
    const AXIS_COLORS = [0xe8453c, 0x6fbf3a, 0x3d85e0];
    const axisLines = (length, inScene) => {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(axes.flatMap(a => [0, 0, 0, a[0] * length, a[1] * length, a[2] * length]), 3));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(AXIS_COLORS.flatMap(c => { const k = new THREE.Color(c); return [k.r, k.g, k.b, k.r, k.g, k.b]; }), 3));
        return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: inScene }));
    };
    const origin = axisLines(step, true);
    scene.add(object, camera, grid, fill, origin);
    // The same axes once more, small, for the corner of the view: how the scene is turned.
    const compass = new THREE.Scene(), compassCamera = new THREE.OrthographicCamera(-1.6, 1.6, 1.6, -1.6, 0.1, 10);
    compass.add(axisLines(1, false));
    axes.forEach((a, i) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }), context = canvas.getContext('2d');
        Object.assign(context, { font: 'bold 46px "Segoe UI", sans-serif', textAlign: 'center', textBaseline: 'middle', fillStyle: '#' + AXIS_COLORS[i].toString(16).padStart(6, '0') });
        context.fillText('XYZ'[i], 32, 34);
        const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), depthTest: false }));
        label.position.set(a[0] * 1.3, a[1] * 1.3, a[2] * 1.3);
        label.scale.setScalar(0.62);
        compass.add(label);
    });

    const played = anew && model ? { clip: model.clip, playing: model.playing } : null;   // the same model, shown anew: its animation goes on
    closeModel();
    show('model');
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, stencil: true });   // (the stencil: for the lines of Solid wire and Textured wire)
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    renderer.autoClear = false;
    // Light from all around (a plain room), which is also what shiny materials reflect.
    const room = new THREE.PMREMGenerator(renderer), environment = room.fromScene(new RoomEnvironment(), 0.04).texture;
    room.dispose();
    scene.environment = environment;
    // What is wrong with a file of the block formats, over the corner of the view (it is shown as far as it can be read).
    const problems = blocks && blocks.problems.length ? Object.assign(document.createElement('div'), { className: 'md-problems',
        textContent: [...blocks.problems.slice(0, 8), blocks.problems.length > 8 ? `… and ${blocks.problems.length - 8} more` : ''].filter(Boolean).join('\n') }) : null;
    // The names of several models: signs over the picture, each kept over its model (see paint).
    const labels = names ? Object.assign(document.createElement('div'), { className: 'md-names' }) : null;
    if (labels) labels.append(...names.map(one => one.element = Object.assign(document.createElement('div'), { textContent: one.name })));
    $('model').replaceChildren(renderer.domElement, ...(labels ? [labels] : []), ...(problems ? [problems] : []));
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(center);
    // Drawn when something changed (the view, the window, a texture that arrived), and all the
    // time only while an animation plays.
    const mixer = clips.length ? new THREE.AnimationMixer(object) : null, clock = new THREE.Clock(), spot = new THREE.Vector3();
    let pending = 0, moved = false;
    const paint = () => {
        pending = 0;
        if (!model || model.renderer !== renderer) return;
        const elapsed = clock.getDelta();
        if (mixer && model.playing) mixer.update(Math.min(elapsed, 0.1));
        const flying = flyStep(Math.min(elapsed, 0.1));
        const width = $('model').clientWidth, height = $('model').clientHeight, corner = Math.round(Math.min(64, Math.max(40, Math.min(width, height) / 8)));
        // What is in the picture reaches from just before the camera to behind the model, wherever
        // the camera stands: it may have come from a model of another size, or stand far off.
        const far = Math.max(radius * 400, (camera.position.distanceTo(center) + radius) * 2);
        if (far !== camera.far) {
            Object.assign(camera, { near: far / 40000, far });
            camera.updateProjectionMatrix();
        }
        renderer.setViewport(0, 0, width, height);
        renderer.clear();
        renderer.render(scene, camera);
        if (state.modelMode in LINED) renderer.render(wires, camera);   // the model once more, as lines over its surfaces
        // The names, each over its model where that is on screen now, the nearer ones over the farther.
        if (labels && state.showNames) for (const one of names) {
            const at = spot.copy(one.at).project(camera), seen = at.z > -1 && at.z < 1;
            one.element.hidden = !seen;
            if (seen) Object.assign(one.element.style, { zIndex: Math.round((1 - at.z) * 1e6),
                transform: `translate(${Math.round((at.x + 1) / 2 * width)}px, ${Math.round((1 - at.y) / 2 * height) - 5}px) translate(-50%, -100%)` });
        }
        // The axes in the top right corner, seen from where the camera looks at the model.
        if (state.showAxes) {
            compassCamera.position.copy(camera.position).sub(controls.target).normalize().multiplyScalar(4);
            compassCamera.quaternion.copy(camera.quaternion);
            renderer.clearDepth();
            renderer.setViewport(width - corner - 4, height - corner - 4, corner, corner);
            renderer.render(compass, compassCamera);
        }
        if ((mixer && model.playing) || flying) draw();
    };
    const draw = () => { pending = pending || requestAnimationFrame(paint); };
    const fit = () => {
        const width = $('model').clientWidth, height = $('model').clientHeight;
        if (!width || !height) return;
        renderer.setSize(width, height);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        if (!moved) {   // the first view: all of the model (and so it stays when the window changes, until the model is turned by hand)
            controls.target.copy(center);
            // Several models are brought as near as shows all of them, with room for their names.
            if (several && fitModel(THREE, camera, object, new THREE.Vector3(...MODEL_VIEW), 0.86)) {
                const ahead = camera.getWorldDirection(new THREE.Vector3());   // turning goes about the point straight ahead, as far away as their middle
                controls.target.copy(camera.position).addScaledVector(ahead, Math.max(center.clone().sub(camera.position).dot(ahead), radius * 0.1));
                Object.assign(camera, { near: radius / 100, far: radius * 400 });
                camera.updateProjectionMatrix();
            } else frameModel(THREE, camera, center, radius);
            controls.update();
            controls.saveState();   // what Home goes back to
            // Not the first model of this view: the camera is where it was on the model before,
            // exactly, wherever this model lies and however large it is (see modelView).
            if (modelView && !several) {
                controls.target.fromArray(modelView.target);
                camera.position.fromArray(modelView.position);
                controls.update();
                moved = true;
            }
        }
        draw();
    };
    const observer = new ResizeObserver(fit);
    observer.observe($('model'));
    controls.addEventListener('change', draw);
    controls.addEventListener('start', () => { moved = true; });
    // Flying: looking around by dragging and moving with the keys, for scenes too large to turn
    // about a point. W A S D (or the arrows) move, Q / E go down / up, Shift goes four times as
    // fast, the wheel sets the speed.
    const FLY_KEYS = { w: [0, 0, -1], s: [0, 0, 1], a: [-1, 0, 0], d: [1, 0, 0], e: [0, 1, 0], q: [0, -1, 0],
        arrowup: [0, 0, -1], arrowdown: [0, 0, 1], arrowleft: [-1, 0, 0], arrowright: [1, 0, 0] };
    const fly = { on: false, keys: new Set(), fast: false, speed: Math.max(0.05, Math.min(50, Number(store.get('model.flyspeed')) || 1)), look: new THREE.Euler(0, 0, 0, 'YXZ') };
    const flyStep = elapsed => {
        if (!fly.on || !fly.keys.size) return false;
        const move = new THREE.Vector3();
        for (const key of fly.keys) move.add(new THREE.Vector3(...FLY_KEYS[key]));
        const rise = move.y;   // up and down are the scene's, the rest the camera's
        move.y = 0;
        move.applyQuaternion(camera.quaternion);
        move.y += rise;
        if (move.lengthSq() > 0) camera.position.addScaledVector(move.normalize(), radius * 0.7 * fly.speed * (fly.fast ? 4 : 1) * elapsed);
        return true;
    };
    const setFly = on => {
        if (on === fly.on) return;
        const reach = camera.position.distanceTo(controls.target) || radius;
        fly.on = on;
        fly.keys.clear();
        controls.enabled = !on;
        moved = true;
        if (on) fly.look.setFromQuaternion(camera.quaternion, 'YXZ');
        else {   // turning goes on about the point straight ahead
            controls.target.copy(camera.position).add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(reach));
            controls.update();
        }
        $('model').classList.toggle('flying', on);
        draw();
    };
    const canvas = renderer.domElement;
    canvas.addEventListener('pointerdown', e => { if (fly.on && e.button === 0) canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => {
        if (!fly.on || !canvas.hasPointerCapture(e.pointerId)) return;
        fly.look.y -= e.movementX * 0.004;
        fly.look.x = Math.max(-1.55, Math.min(1.55, fly.look.x - e.movementY * 0.004));
        camera.quaternion.setFromEuler(fly.look);
        draw();
    });
    canvas.addEventListener('wheel', e => {
        if (!fly.on || e.ctrlKey) return;
        e.preventDefault();
        fly.speed = Math.max(0.05, Math.min(50, fly.speed * (e.deltaY < 0 ? 1.25 : 0.8)));
        store.set('model.flyspeed', String(fly.speed));   // as fast for the models that follow
        flash(`Flying speed × ${+fly.speed.toPrecision(2)}`);
    }, { passive: false });
    // Where the camera is, for the next model (see closeModel).
    const view = () => {
        if (fly.on) controls.target.copy(camera.position).add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(camera.position.distanceTo(controls.target) || radius));
        return several ? null : { position: camera.position.toArray(), target: controls.target.toArray() };   // (a scene of several is not one model's view)
    };
    // A texture with see-through parts makes its material see-through, which shows only once
    // the picture is there.
    manager.onLoad = () => {
        object.traverse(node => {
            for (const material of [].concat(node.userData.material || [])) {
                const picture = material.map && material.map.image;
                if (material.transparent || !picture || !picture.width || !hasTransparency(picture, picture.width, picture.height)) continue;
                Object.assign(material, { transparent: true, depthWrite: false, alphaTest: 0.01, needsUpdate: true });
            }
        });
        draw();
    };
    for (const delay of [200, 800, 2500]) setTimeout(draw, delay);   // textures decoded after the model was handed over
    // The skeleton, as lines from joint to joint (drawn over everything).
    const skeleton = counts.bones ? new THREE.SkeletonHelper(object) : null;
    if (skeleton) scene.add(skeleton);
    // For Solid wire and Textured wire, the model is drawn a second time, as lines over its surfaces: by a
    // scene that holds it too (it is not moved there: it stays where it is) and draws
    // everything in it with one material. The lines darken what is under them, and every
    // point of the picture once only (the stencil counts): where a mesh is so fine that its
    // lines lie one upon the other, it gets darker, not black, and still shows what it is covered with.
    const wires = new THREE.Scene();
    wires.children.push(object);
    wires.matrixWorldAutoUpdate = false;   // (the first scene has seen to that)
    wires.overrideMaterial = new THREE.MeshBasicMaterial({ color: 0x000000, wireframe: true, transparent: true, opacity: 0.45, depthWrite: false,
        stencilWrite: true, stencilFunc: THREE.EqualStencilFunc, stencilRef: 0, stencilZPass: THREE.IncrementStencilOp });
    model = {
        THREE, renderer, scene, compass, camera, controls, draw, observer, environment, lamp, fill, root: object, mixer, clips, clip: -1, action: null, playing: false,
        skeleton, hasSkin: counts.bones > 0 && counts.surfaces > 0, grid, axes: origin, view, labels,
        gridStep: meter ? '1 m' : '1' + (convention.stated && convention.unit ? ' ' + convention.unit : ' unit'),   // from line to line of the grid
        home: () => { moved = false; modelView = null; fit(); fly.look.setFromQuaternion(camera.quaternion, 'YXZ'); moved = fly.on; },
        setFly, flying: () => fly.on,
        // A key of the flying camera went down or up; false if it is none of them (or nobody flies).
        flyKey: (key, down, fast) => {
            fly.fast = fast;
            if (!fly.on || !FLY_KEYS[key]) return false;
            down ? fly.keys.add(key) : fly.keys.delete(key);
            draw();
            return true;
        },
        items: blocks ? blocks.items : [], allItems: ext === 'blocks',
        wire: new THREE.MeshBasicMaterial({ color: 0x000000, wireframe: true, transparent: true, opacity: 0.55 }),   // a pixel wide is as thin as lines get; fainter, they look finer
        solid: Object.assign(modelSolid(THREE), { side: (several ? state.selection.files.some(file => /^(step|stp)$/.test(extensionOf(file.path))) : ext === 'step' || ext === 'stp') ? THREE.DoubleSide : THREE.FrontSide }),
        modes: counts.surfaces ? ['wire', 'solid', 'solidwire', ...(hasMaterials ? ['textured', 'texturedwire'] : []), ...(counts.lights ? ['lit'] : [])] : [],
        wires,   // (see MODEL_MODES)
    };
    state.showSkeleton = store.get('model.skeleton') === '1';
    state.showSkin = store.get('model.skin') !== '0' || !state.showSkeleton;   // (hidden only where a skeleton is shown in its place, see setModelMode)
    state.showGrid = (store.get('model.grid') || store.get('model.guides')) !== '0';
    state.showAxes = (store.get('model.axes') || store.get('model.guides')) !== '0';
    state.showNames = store.get('model.names') !== '0';
    if (clips.length) setModelClip(played && played.clip >= 0 && played.clip < clips.length ? played.clip : 0);
    if (played ? played.playing : store.get('model.play') === '1') setModelPlaying(true, false);   // playing is chosen for all models that move
    setModelMode(store.get('model.mode') || 'textured', false);
    fit();
    const round = n => +n.toPrecision(3), unit = convention.stated && convention.unit ? ' ' + convention.unit : '';
    const duration = clips.length ? Math.max(...clips.map(clip => clip.duration)) : 0;
    if (store.get('model.fly') === '1') setFly(true);
    const models = !several ? '' : (state.selection.total > several ? `the first ${several} of ${plural(state.selection.total, 'selected model')}` : plural(several, 'model')) +
        (leveled ? ' (not to scale)' : '') + (failed.length ? `, ${failed.length} cannot be read` : '');
    state.info = [models, blocks ? blocks.summary : plural(counts.meshes, 'object'), counts.triangles && plural(Math.round(counts.triangles), 'triangle'), plural(counts.vertices, 'vertex').replace('vertexs', 'vertices'),
        counts.lights && plural(counts.lights, 'light'), counts.bones && plural(counts.bones, 'bone'), clips.length && `${plural(clips.length, 'animation')} (${+duration.toFixed(2)} s)`,
        !several && `${round(size.x)} × ${round(size.y)} × ${round(size.z)}${unit}`,   // (of several, that would be the room they take side by side)
        convention.stated && convention.handed === 'left' && 'left-handed'].filter(Boolean).join(', ');   // which axis is up shows in the corner
}

// Switches how the model is drawn: as a wireframe; shaded in plain grey; with its own
// materials and textures; either of the two with the lines of the wireframe over it; or with
// its materials under the lights the file itself contains. But for the last, the light comes
// from beside the camera (and, softly, from all around).
function setModelMode(wanted, remember = true) {
    if (!model) return;
    if (remember) store.set('model.mode', wanted);
    // What a model does not have: without materials, plain grey takes the place of them (with the lines, if they were asked for).
    const modes = model.modes, mode = modes.includes(wanted) ? wanted : wanted === 'texturedwire' && modes.includes('solidwire') ? 'solidwire' :
        modes.includes('textured') ? 'textured' : modes.includes('solid') ? 'solid' : '';
    state.modelMode = mode;
    // With lines over them (drawn by paint), the surfaces are as in Solid or as in Textured.
    const lined = mode in LINED, look = LINED[mode] || mode;
    // Under the lines, the surfaces stand back a little, in the depth of the picture only: else lines and surfaces, which are in the same place, would hide each other in turn.
    const stand = material => {
        const own = material.userData.offset || (material.userData.offset = [material.polygonOffset, material.polygonOffsetFactor, material.polygonOffsetUnits]);
        Object.assign(material, { polygonOffset: lined || own[0], polygonOffsetFactor: own[1] + (lined ? 1 : 0), polygonOffsetUnits: own[2] + (lined ? 1 : 0) });
    };
    stand(model.solid);
    model.root.traverse(node => {
        if (node.isMesh) {
            node.material = look === 'wire' ? model.wire : look === 'solid' ? model.solid : node.userData.material;
            if (node.userData.colors) node.instanceColor = look === 'wire' || look === 'solid' ? null : node.userData.colors;   // block solids: their colours only with their materials
            node.visible = node.userData.shown !== false && (state.showSkin || !model.hasSkin);
            [].concat(node.userData.material || []).forEach(stand);
        }
        if (node.isLight) node.visible = mode === 'lit' && node.userData.shown !== false;
    });
    model.lamp.visible = mode !== 'lit';
    model.lamp.intensity = look === 'solid' ? 2.4 : 1.6;
    model.fill.visible = mode === 'lit';
    model.scene.environment = mode === 'lit' ? null : model.environment;
    model.scene.environmentIntensity = look === 'solid' ? 0.35 : 1;
    if (model.skeleton) model.skeleton.visible = state.showSkeleton;
    model.grid.visible = state.showGrid;
    model.axes.visible = state.showAxes;
    if (model.labels) model.labels.hidden = !state.showNames;
    model.draw();
    updateStatus();
}

// The ground grid can be switched off, and so can the axes (those at the origin and those in the corner).
function setModelGuides(grid, axes) {
    state.showGrid = grid;
    state.showAxes = axes;
    store.set('model.grid', grid ? '1' : '0');
    store.set('model.axes', axes ? '1' : '0');
    setModelMode(state.modelMode, false);
}

// The names over several models shown at once can be switched off.
function setModelNames(names) {
    state.showNames = names;
    store.set('model.names', names ? '1' : '0');
    setModelMode(state.modelMode, false);
}

// The skeleton of a rigged model can be shown, and its skin (the meshes) hidden.
function setModelParts(skeleton, skin) {
    state.showSkeleton = skeleton;
    state.showSkin = skin;
    store.set('model.skeleton', skeleton ? '1' : '0');
    store.set('model.skin', skin ? '1' : '0');
    setModelMode(state.modelMode, false);
}

// Chooses one of the model's animations (they are played one at a time, in a loop).
function setModelClip(index) {
    if (!model || !model.clips.length) return;
    if (model.action) model.action.stop();
    model.clip = (index + model.clips.length) % model.clips.length;
    model.action = model.mixer.clipAction(model.clips[model.clip]);
    model.action.play();
    model.mixer.setTime(0);
    model.draw();
    updateStatus();
}

function setModelPlaying(playing, remember = true) {
    if (!model || !model.mixer) return;
    if (remember) store.set('model.play', playing ? '1' : '0');
    model.playing = playing;
    model.draw();
    updateStatus();
}

// --- material libraries (.mtl) ----------------------------------------------------

let materialView = null;   // what draws the samples of the library on screen: { renderer, materials }
// The solid the samples are made of, as chosen in the status bar.
const MATERIAL_SHAPES = { sphere: 'Sphere', box: 'Box', plane: 'Plane', cylinder: 'Cylinder', torus: 'Torus' };
const MATERIAL_TILT = { sphere: [0, 0, 0], box: [0.45, 0.65, 0], plane: [-0.3, 0.35, 0], cylinder: [0.4, 0, 0], torus: [-0.65, 0.35, 0] };
const materialShape = (THREE, shape) => shape === 'box' ? new THREE.BoxGeometry(1.45, 1.45, 1.45) : shape === 'plane' ? new THREE.PlaneGeometry(1.9, 1.9) :
    shape === 'cylinder' ? new THREE.CylinderGeometry(0.8, 0.8, 1.7, 64) : shape === 'torus' ? new THREE.TorusGeometry(0.72, 0.3, 32, 96) : new THREE.SphereGeometry(1, 64, 40);
function setMaterialShape(shape) {
    state.materialShape = shape;
    store.set('material.shape', shape);
    if (materialView) materialView.setShape(shape);
    updateStatus();
}

function closeMaterial() {
    const closing = materialView;
    materialView = null;
    $('material').replaceChildren();
    if (!closing) return;
    for (const material of closing.materials) {
        for (const value of Object.values(material)) if (value && value.isTexture) value.dispose();
        material.dispose();
    }
    closing.geometry.dispose();
    if (closing.environment) closing.environment.dispose();
    closing.renderer.dispose();
    closing.renderer.forceContextLoss();
}

// The materials of a Wavefront material library (the .mtl file next to an .obj), each as a
// sphere made of it, with what the file says about it: colours, shininess, opacity, textures.
// The textures are taken from where the file names them, relative to its folder.
async function showMaterial() {
    const turn = renders;
    await loadText();
    const THREE = await import('./vendor/three/three.module.js');
    const [{ MTLLoader }, { RoomEnvironment }] = await Promise.all([import('./vendor/three/jsm/loaders/MTLLoader.js'), import('./vendor/three/jsm/environments/RoomEnvironment.js')]);
    if (turn !== renders) return;
    const url = fileUrl(state.path), folder = url.slice(0, url.lastIndexOf('/') + 1);
    const manager = new THREE.LoadingManager();
    const written = new MTLLoader().parse(state.text, '').materialsInfo;   // as the file says it, for the facts
    const library = new MTLLoader(manager).parse(await materialText(state.text, state.path.slice(0, state.path.lastIndexOf('\\') + 1), [], state.id), folder);
    if (turn !== renders) return;
    const names = Object.keys(library.materialsInfo);
    if (!names.length) throw new Error('the file defines no materials');
    library.preload();

    const SIZE = 132, dpr = window.devicePixelRatio || 1;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(dpr);
    renderer.setSize(SIZE, SIZE, false);
    const room = new THREE.PMREMGenerator(renderer), environment = room.fromScene(new RoomEnvironment(), 0.04).texture;
    room.dispose();
    state.materialShape = MATERIAL_SHAPES[store.get('material.shape')] ? store.get('material.shape') : 'sphere';
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20), geometry = materialShape(THREE, state.materialShape);
    const sphere = new THREE.Mesh(geometry), lamp = new THREE.DirectionalLight(0xffffff, 1.6);
    sphere.rotation.set(...MATERIAL_TILT[state.materialShape]);
    lamp.position.set(0.5, 0.7, 1);
    camera.position.set(0, 0, 4.1);
    camera.add(lamp);
    scene.add(sphere, camera);
    scene.environment = environment;

    const make = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text ?? '' });
    const colour = rgb => Array.isArray(rgb) && rgb.length >= 3 ? '#' + rgb.slice(0, 3).map(c => Math.round(Math.max(0, Math.min(1, c)) * 255).toString(16).padStart(2, '0')).join('') : '';
    const LABELS = [['kd', 'Diffuse'], ['ka', 'Ambient'], ['ks', 'Specular'], ['ke', 'Emissive']];
    const MAPS = [['map_kd', 'Diffuse map'], ['map_ks', 'Specular map'], ['map_ke', 'Emissive map'], ['map_bump', 'Bump map'], ['bump', 'Bump map'], ['norm', 'Normal map'], ['map_d', 'Opacity map']];
    const cards = names.map(name => {
        const info = written[name] || library.materialsInfo[name], card = make('div', 'mt-card'), canvas = Object.assign(make('canvas', ''), { width: SIZE * dpr, height: SIZE * dpr });
        const facts = make('dl', 'mt-facts');
        for (const [key, label] of LABELS) {
            const hex = colour(info[key]);
            if (!hex) continue;
            const value = make('dd', '', hex);
            value.prepend(Object.assign(make('span', 'mt-swatch'), { style: `background:${hex}` }));
            facts.append(make('dt', '', label), value);
        }
        const opacity = info.d != null ? Number(info.d) : info.tr != null ? 1 - Number(info.tr) : null;
        for (const [label, value] of [['Shininess', info.ns], ['Opacity', opacity != null && opacity < 1 ? Math.round(opacity * 100) + ' %' : ''], ['Refraction', info.ni], ['Illumination', info.illum],
            ...MAPS.map(([key, label]) => [label, info[key]])])
            if (value != null && value !== '') facts.append(make('dt', '', label), make('dd', '', String(value)));
        const text = make('div', '');
        text.append(make('div', 'mt-name', name), facts);
        card.append(canvas, text);
        return { name, card, context: canvas.getContext('2d') };
    });
    closeMaterial();
    $('material').replaceChildren(...cards.map(item => item.card));
    state.info = plural(names.length, 'material');
    show('material');
    $('material').scrollTop = 0;
    const view = materialView = { renderer, geometry, environment, materials: names.map(name => library.materials[name]).filter(Boolean) };
    // One renderer draws every sphere in turn; each picture is copied to its card.
    const paint = () => {
        if (materialView !== view) return;
        for (const item of cards) {
            sphere.material = library.materials[item.name] || new THREE.MeshStandardMaterial({ color: 0x808080 });
            renderer.render(scene, camera);
            item.context.clearRect(0, 0, SIZE * dpr, SIZE * dpr);
            item.context.drawImage(renderer.domElement, 0, 0);
        }
    };
    view.setShape = shape => {
        view.geometry.dispose();
        view.geometry = sphere.geometry = materialShape(THREE, shape);
        sphere.rotation.set(...MATERIAL_TILT[shape]);
        paint();
    };
    paint();
    manager.onLoad = paint;   // when the textures are there
    for (const delay of [300, 1200]) setTimeout(paint, delay);
}

// --- programs (exe, dll, ...) ---------------------------------------------------

const MACHINES = { 0x8664: 'x64', 0x14c: 'x86', 0xAA64: 'ARM64', 0x1c0: 'ARM', 0x1c4: 'ARM', 0x200: 'Itanium' };
const SUBSYSTEMS = { 1: 'driver', 2: 'Windows program', 3: 'console program', 9: 'Windows CE program', 10: 'EFI program', 11: 'EFI driver', 12: 'EFI driver', 16: 'boot program' };
const factList = (className, entries) => {
    const dl = Object.assign(document.createElement('dl'), { className });
    for (const [label, value] of entries) if (value) dl.append(Object.assign(document.createElement('dt'), { textContent: label }), Object.assign(document.createElement('dd'), { textContent: value }));
    return dl;
};

// A program file (application, library, driver) is shown by what it says about itself: its
// icon, its version resource, and what its header tells (see /pe/ in tcviewer.cpp).
async function showProgram() {
    const turn = renders, local = fileUrl(state.path).slice('/file/'.length) + '?' + state.id;
    const response = await fetch('/pe/' + local);
    if (!response.ok) throw new Error('not a program file');
    const info = await response.json(), version = info.version || {};
    if (turn !== renders) return;
    const make = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text ?? '' });
    const kind = info.dll ? 'library' : SUBSYSTEMS[info.subsystem] || 'program';
    const head = make('div', 'pg-head'), icon = new Image(), titles = make('div', '');
    icon.src = '/icon/' + local;
    icon.alt = '';
    titles.append(make('div', 'pg-title', version.FileDescription || version.ProductName || state.name),
        make('div', 'pg-sub', [version.ProductName !== version.FileDescription && version.ProductName, version.CompanyName].filter(Boolean).join('  ·  ')));
    head.append(icon, titles);
    const facts = factList('pg-facts', [
        ['Version', version.FileVersion || version.number], ['Product version', version.ProductVersion !== version.FileVersion && version.ProductVersion],
        ['Copyright', version.LegalCopyright], ['Trademarks', version.LegalTrademarks], ['Original name', version.OriginalFilename !== state.name && version.OriginalFilename],
        ['Comments', version.Comments],
        ['Kind', `${info.bits}-bit ${kind} for ${MACHINES[info.machine] || 'machine 0x' + info.machine.toString(16)}${info.managed ? ', .NET' : ''}`],
        ['Signature', info.signed ? 'carries a digital signature (not verified here)' : ''],
        ['Exports', info.exports ? plural(info.exports, 'function') : ''],
    ]);
    const imports = make('div', 'pg-list');
    for (const name of info.imports) imports.append(make('span', '', name));
    const sections = make('div', 'pg-list');
    for (const section of info.sections) sections.append(make('span', '', `${section.name} ${formatSize(section.size)}`));
    $('program').replaceChildren(head, facts,
        ...(info.imports.length ? [make('div', 'pg-heading', `Uses ${plural(info.imports.length, 'library').replace('librarys', 'libraries')}`), imports] : []),
        ...(info.sections.length ? [make('div', 'pg-heading', `${plural(info.sections.length, 'section')}`), sections] : []));
    state.programKind = info.dll ? 'Library' : info.subsystem === 1 ? 'Driver' : 'Application';
    state.info = [version.FileVersion || version.number, `${info.bits}-bit ${MACHINES[info.machine] || ''}`.trim()].filter(Boolean).join(', ');
    show('program');
    $('program').scrollTop = 0;
}

// --- archives ---------------------------------------------------------------------

const ARCHIVE_FORMATS = { zip: 'ZIP archive', cbz: 'Comic book (ZIP)', jar: 'Java archive (ZIP)', apk: 'Android package (ZIP)', epub: 'EPUB (ZIP)', '7z': '7-Zip archive', rar: 'RAR archive',
    tar: 'tar archive', gz: 'gzip', tgz: 'tar archive, gzip', bz2: 'bzip2', tbz2: 'tar archive, bzip2', xz: 'xz', txz: 'tar archive, xz', zst: 'Zstandard', cab: 'Cabinet', iso: 'Disc image' };
const ZIP_METHODS = { 0: 'stored', 8: 'deflate', 9: 'deflate64', 12: 'bzip2', 14: 'LZMA', 93: 'Zstandard', 95: 'xz', 98: 'PPMd', 99: 'AES' };
let archiveTable = null;

function closeArchive() {
    if (archiveTable) archiveTable.destroy();
    archiveTable = null;
}

// The lines tar prints for an archive ("-rw-r--r--  0 user group  1234 Dec 01 13:27 dir/name"), as entries.
function parseListing(text) {
    const entries = [];
    for (const line of text.split(/\r?\n/)) {
        const m = /^(\S{10})\s+\d+\s+(\S+)\s+(\S+)\s+(\d+)\s+(\w{3}\s+\d{1,2}\s+[\d:]+)\s(.*)$/.exec(line);
        if (!m) continue;
        const dir = m[1][0] === 'd', name = m[6].replace(/ -> .*$/, '').replace(/\/$/, '');
        if (name && name !== '.') entries.push({ name, dir, size: dir ? null : Number(m[4]), packed: null, when: m[5].replace(/\s+/g, ' '), encrypted: false });
    }
    return entries;
}

// An archive is shown by what is in it: how much, how well packed, and the list of its
// entries. A zip file's directory is read by the plugin; other formats are listed by the
// tar program that comes with Windows (see /archive/ in tcviewer.cpp).
async function showArchive() {
    const turn = renders;
    await loadScript('vendor/tabulator/tabulator.min.js');
    if (turn !== renders) return;
    const response = await fetch('/archive/' + fileUrl(state.path).slice('/file/'.length) + '?' + state.id);
    if (!response.ok) throw new Error('cannot read the archive');
    const listing = await response.json();
    if (turn !== renders) return;
    const zip = listing.format === 'zip';
    const entries = zip ? listing.entries.map(([name, size, packed, modified, encrypted, method]) => {
        const dir = name.endsWith('/');
        return { name: name.replace(/\/$/, ''), dir, size: dir ? null : size, packed: dir ? null : packed, modified, encrypted: !!encrypted, method };
    }) : parseListing(listing.text);
    const files = entries.filter(entry => !entry.dir), folders = new Set();
    for (const entry of entries) {   // folders are entries of their own, or only part of a path
        const parts = entry.name.split('/');
        for (let i = 1; i < parts.length + (entry.dir ? 1 : 0); i++) folders.add(parts.slice(0, i).join('/'));
    }
    const total = files.reduce((sum, entry) => sum + entry.size, 0), encrypted = files.filter(entry => entry.encrypted).length;
    const methods = zip ? [...new Set(files.map(entry => ZIP_METHODS[entry.method] || 'method ' + entry.method))].join(', ') : '';
    const listed = zip && listing.count > entries.length ? ` (the first ${entries.length.toLocaleString('en-US')} of ${listing.count.toLocaleString('en-US')} entries)` : '';
    const largest = files.reduce((max, entry) => Math.max(max, entry.size), 0);
    const rows = entries.map((entry, id) => ({ id, ...entry, ext: entry.dir || !/[^./]\.[^./]+$/.test(entry.name) ? '' : entry.name.slice(entry.name.lastIndexOf('.') + 1).toLowerCase(),
        share: entry.size || 0, ratio: entry.size ? entry.packed / entry.size : null }));

    $('ar-name').textContent = state.name;
    $('ar-path').textContent = state.path;
    $('ar-facts').replaceChildren(...factList('', [
        ['Format', (ARCHIVE_FORMATS[state.ext] || state.ext.toUpperCase() + ' archive') + (methods ? ` (${methods})` : '')],
        ['Contains', `${plural(files.length, 'file')}, ${plural(folders.size, 'folder')}${listed}`],
        ['Unpacked', formatSize(total) + (total >= 1024 ? ` (${total.toLocaleString('en-US')} bytes)` : '')],
        ['Packed', `${formatSize(state.size)}${total ? `, ${Math.round(state.size / total * 100)} % of the unpacked size` : ''}`],
        ['Protected', encrypted ? `${plural(encrypted, 'file')} encrypted with a password` : ''],
        ['Comment', listing.comment],
    ]).children);
    closeArchive();
    show('archive');   // Tabulator measures its container, so that has to be visible first
    const number = { hozAlign: 'right', headerHozAlign: 'right', sorter: 'number', sorterParams: { alignEmptyValues: 'bottom' } };
    archiveTable = new Tabulator($('ar-grid'), {
        data: rows,
        index: 'id',
        height: '100%',
        layout: 'fitColumns',
        placeholder: 'This archive is empty',
        selectableRows: 1,
        columnDefaults: { headerSortTristate: true },
        columns: [
            {
                title: 'Name', field: 'name', widthGrow: 3, minWidth: 120,
                formatter: cell => {
                    const row = cell.getData(), span = document.createElement('span');
                    span.className = row.dir ? 'fd-dir' : 'fd-file';
                    span.textContent = row.name + (row.encrypted ? '  (encrypted)' : '');
                    return span;
                },
                sorter: (a, b) => byName.compare(a, b),
            },
            { title: 'Ext', field: 'ext', width: 56, sorter: 'string', sorterParams: { alignEmptyValues: 'bottom' } },
            { title: 'Size', field: 'size', width: 84, ...number, formatter: cell => cell.getValue() == null ? '' : formatSize(cell.getValue()) },
            { title: '', field: 'share', width: 60, headerSort: false, formatter: 'progress', formatterParams: { min: 0, max: largest || 1, color: 'color-mix(in srgb, var(--fg) 30%, transparent)' } },
            ...(zip ? [
                { title: 'Packed', field: 'packed', width: 84, ...number, formatter: cell => cell.getValue() == null ? '' : formatSize(cell.getValue()) },
                { title: 'Ratio', field: 'ratio', width: 58, ...number, formatter: cell => cell.getValue() == null ? '' : Math.round(cell.getValue() * 100) + ' %' },
                { title: 'Modified', field: 'modified', width: 132, sorter: 'number', formatter: cell => formatDate(cell.getValue()) },
            ] : [{ title: 'Modified', field: 'when', width: 150, headerSort: false }]),
        ],
    });
    const built = archiveTable;
    built.on('tableBuilt', () => { if (archiveTable === built) built.redraw(true); });   // now that the summary above it has its height
    focusGrid(built, 'archive');
    state.info = `${plural(files.length, 'file')}, ${plural(folders.size, 'folder')}, ${formatSize(total)} unpacked`;
}

// --- other files: what they are, and the bytes they start with ------------------

// Kinds of file known by how they begin (the bytes as text, "?" for any byte), for files the
// plugin has no view for.
const SIGNATURES = [
    ['BLENDER', 'Blender file'], ['\x89HDF\r\n\x1a\n', 'HDF5 data (Alembic, among others)'], ['Ogawa', 'Alembic (Ogawa)'], ['PXR-USDC', 'USD (binary)'],
    ['\x76\x2f\x31\x01', 'OpenEXR image'], ['SQLite format 3\0', 'SQLite database'], ['\x7fELF', 'ELF program (Linux)'], ['\xcf\xfa\xed\xfe', 'Mach-O program (macOS)'],
    ['\xca\xfe\xba\xbe', 'Java class or Mach-O universal program'], ['\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1', 'OLE compound file (old Office document, MSI installer, ...)'],
    ['\0asm', 'WebAssembly module'], ['MZ', 'Windows program'], ['PK\x03\x04', 'zip container'], ['%PDF-', 'PDF document'], ['\x1f\x8b', 'gzip data'],
    ['BZh', 'bzip2 data'], ['\xfd7zXZ\0', 'xz data'], ['7z\xbc\xaf\x27\x1c', '7-Zip archive'], ['Rar!', 'RAR archive'], ['\x28\xb5\x2f\xfd', 'Zstandard data'],
    ['RIFF????WAVE', 'WAVE sound'], ['RIFF????AVI ', 'AVI video'], ['RIFF', 'RIFF container'], ['OggS', 'Ogg container'], ['fLaC', 'FLAC sound'], ['ID3', 'MP3 sound'],
    ['\x1a\x45\xdf\xa3', 'Matroska / WebM'], ['????ftyp', 'MP4 / QuickTime family'], ['\x30\x26\xb2\x75\x8e\x66\xcf\x11', 'Windows Media (ASF)'], ['MThd', 'MIDI music'],
    ['\x89PNG', 'PNG image'], ['\xff\xd8\xff', 'JPEG image'], ['GIF8', 'GIF image'], ['8BPS', 'Photoshop image'], ['II*\0', 'TIFF image'], ['MM\0*', 'TIFF image'],
    ['DDS ', 'DirectDraw surface (texture)'], ['\xabKTX', 'KTX texture'], ['ttcf', 'TrueType collection'], ['wOFF', 'WOFF font'], ['L\0\0\0\x01\x14\x02\0', 'Windows shortcut'],
    ['\0\0\0\x01Bud1', 'macOS folder settings (.DS_Store)'], ['Kaydara FBX Binary', 'FBX model'], ['glTF', 'glTF model'], ['MSCF', 'Cabinet archive'],
    ['ISc(', 'InstallShield cabinet'], ['regf', 'Windows registry hive'], ['MDMP', 'Windows crash dump'], ['Microsoft C/C++ MSF 7.00', 'Program database (PDB)'],
    ['!<arch>\n', 'Library archive (lib, a)'], ['\xed\xab\xee\xdb', 'RPM package'], ['UnityFS', 'Unity asset bundle'], ['UnityWeb', 'Unity web bundle'],
    ['<roblox!', 'Roblox binary file'], ['\x00\x61\x73\x6d', 'WebAssembly module'], ['SIMPLE  =', 'FITS data'], ['\x93NUMPY', 'NumPy array'], ['PAR1', 'Parquet data'],
];
const EXTENSION_KINDS = { blend: 'Blender file', abc: 'Alembic', exr: 'OpenEXR image', bin: 'Binary data', dat: 'Data file', db: 'Database', sqlite: 'SQLite database',
    pdb: 'Program database', lib: 'Library', obj: 'Object file', o: 'Object file', a: 'Library archive', so: 'Shared library (Linux)', dylib: 'Shared library (macOS)',
    class: 'Java class', pyc: 'Compiled Python', lnk: 'Windows shortcut', msi: 'Windows installer', iso: 'Disc image', img: 'Disc image', dmg: 'macOS disc image',
    doc: 'Word document (old format)', xls: 'Excel workbook (old format)', ppt: 'PowerPoint presentation (old format)', uasset: 'Unreal asset', unitypackage: 'Unity package' };

function identify(bytes, ext) {
    const start = String.fromCharCode(...bytes.subarray(0, 32));
    const matches = pattern => pattern.length <= start.length && [...pattern].every((c, i) => c === '?' || c === start[i]);
    const found = SIGNATURES.find(([pattern]) => matches(pattern));
    return found ? found[1] : EXTENSION_KINDS[ext] || (ext ? `${ext.toUpperCase()} file` : 'Binary file');
}

// The dump of a file: offset, sixteen bytes in hexadecimal, and the same as characters, one
// row per sixteen bytes. Only the rows in view exist: the bytes for them are fetched as they
// are scrolled to (/range/), so the whole of a file of any size can be gone through.
const HEX_PIECE = 65536;         // bytes fetched at a time
const HEX_MAX_HEIGHT = 16e6;     // px: taller elements are not laid out reliably; beyond, scrolling skips rows
let hex = null;                  // the dump on screen: { limit, rows, rowHeight, height, pieces, mark, local }

function closeBinary() {
    hex = null;
    $('binary').replaceChildren();
    $('st-find').hidden = true;
}

// Draws the rows that are in view (and asks for the bytes it lacks, to draw again when they come).
function drawHex() {
    const box = $('binary'), view = box.querySelector('.bn-view'), rowsEl = box.querySelector('.bn-hex');
    if (!hex || !view) return;
    // Rows that fit in view, and how far the dump can be scrolled. A dump too tall to be laid out
    // row by row (see HEX_MAX_HEIGHT) is "scaled": its scroll range stands for all its rows.
    const visible = Math.max(1, Math.floor(box.clientHeight / hex.rowHeight)), span = Math.max(1, hex.height - box.clientHeight);
    const into = Math.max(0, box.scrollTop - view.offsetTop), scaled = hex.height < hex.rows * hex.rowHeight;
    const first = scaled ? Math.round(Math.min(1, into / span) * Math.max(0, hex.rows - visible)) : Math.min(Math.max(0, hex.rows - 1), Math.floor(into / hex.rowHeight));
    const count = Math.min(hex.rows - first, visible + 2);
    rowsEl.style.top = (scaled ? Math.max(0, Math.min(into, hex.height - count * hex.rowHeight)) : first * hex.rowHeight) + 'px';
    Object.assign(hex, { first, visible });
    const two = n => n.toString(16).padStart(2, '0'), lines = [];
    const marked = at => hex.mark && at >= hex.mark.offset && at < hex.mark.offset + hex.mark.length;
    for (let row = first; row < first + count; row++) {
        const at = row * 16, piece = hex.pieces.get(Math.floor(at / HEX_PIECE));
        if (!piece) {
            fetchHex(Math.floor(at / HEX_PIECE));
            lines.push(at.toString(16).padStart(8, '0'));
            continue;
        }
        let left = '', text = '';
        for (let i = 0; i < 16; i++) {
            const offset = at + i, byte = offset < hex.limit ? piece[offset % HEX_PIECE] : undefined;
            const gap = i === 8 ? '  ' : i ? ' ' : '';
            if (byte === undefined) { left += gap + '  '; continue; }
            const char = byte >= 0x20 && byte < 0x7f ? escapeHtml(String.fromCharCode(byte)) : '.';
            left += gap + (marked(offset) ? `<mark>${two(byte)}</mark>` : two(byte));
            text += marked(offset) ? `<mark>${char}</mark>` : char;
        }
        lines.push(`${at.toString(16).padStart(8, '0')}  ${left}  ${text}`);
    }
    const html = lines.join('\n');   // hexadecimal digits and escaped characters only
    if (html !== hex.drawn) rowsEl.innerHTML = hex.drawn = html;   // untouched while nothing changes: a selection in it stays
}

async function fetchHex(index) {
    const dump = hex;
    if (!dump || dump.pieces.has(index) || dump.asked.has(index)) return;
    dump.asked.add(index);
    const response = await fetch(`/range/${dump.local}&o=${index * HEX_PIECE}&n=${HEX_PIECE}`).catch(() => null);
    if (hex !== dump) return;
    dump.pieces.set(index, response && response.ok ? new Uint8Array(await response.arrayBuffer()) : new Uint8Array(0));
    if (dump.pieces.size > 64) dump.pieces.delete(dump.pieces.keys().next().value), dump.asked.clear();   // the oldest goes
    if (hex === dump) drawHex();
}

// A file that is not text and of no kind there is a view for is not turned into text (which
// would be a blob of rubbish): it is shown by what can be said about it, and as a dump of its
// bytes, the first 16 KB or (switched in the status bar) all of them.
async function showBinary() {
    const turn = renders, local = fileUrl(state.path).slice('/file/'.length) + '?' + state.id;
    const [head, details] = await Promise.all([
        fetch('/head/' + local).then(response => response.ok ? response.arrayBuffer() : Promise.reject(new Error('cannot read the file'))),
        fetch('/stat/' + local).then(response => response.ok ? response.json() : {}).catch(() => ({})),
    ]);
    if (turn !== renders) return;
    const bytes = new Uint8Array(head), kind = identify(bytes, state.ext);
    const make = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text ?? '' });
    const attributes = ATTRIBUTES.filter(([bit]) => details.attributes & bit).map(([, name]) => name);
    const strings = (String.fromCharCode(...bytes.subarray(0, 8192)).match(/[\x20-\x7e]{6,}/g) || []).slice(0, 12).map(s => s.length > 60 ? s.slice(0, 60) + '…' : s);
    // The same lines for every file, filled or not, so that nothing jumps from one file to the next.
    const facts = make('dl', 'bn-facts');
    for (const [label, value] of [['Kind', kind], ['Size', formatSize(state.size) + (state.size >= 1024 ? ` (${state.size.toLocaleString('en-US')} bytes)` : '')],
        ['Modified', formatDate(details.modified)], ['Created', formatDate(details.created)], ['Attributes', attributes.join(', ')], ['Readable text', strings.join('  ·  ')]])
        facts.append(make('dt', '', label), make('dd', label === 'Readable text' ? 'bn-strings' : '', value || '–'));
    state.binaryAll = store.get('binary.all') === '1';
    const limit = state.binaryAll ? state.size : Math.min(state.size, 16384), rows = Math.ceil(limit / 16);
    const view = make('div', 'bn-view'), rowsEl = make('pre', 'bn-hex', '00000000');
    view.append(rowsEl);
    closeBinary();
    // The file's icon (the one Explorer shows) beside its name; its place is kept while it loads.
    const top = make('div', 'bn-head'), icon = new Image(), titles = make('div', '');
    icon.alt = '';
    icon.src = '/icon/' + local;
    titles.append(make('div', 'bn-name', state.name), make('div', 'bn-path', state.path));
    top.append(icon, titles);
    $('binary').replaceChildren(top, facts,
        make('div', 'bn-heading', limit < state.size ? `The first ${formatSize(limit)} of the file` : 'The whole file'), view);
    state.binaryKind = kind;
    state.info = '';
    show('binary');
    const rowHeight = rowsEl.getBoundingClientRect().height || 18;
    hex = { limit, rows, rowHeight, height: Math.max(rowHeight, Math.min(rows * rowHeight, HEX_MAX_HEIGHT)), pieces: new Map(), asked: new Set(), mark: null, local };
    if (bytes.length >= Math.min(limit, HEX_PIECE) || bytes.length === state.size) hex.pieces.set(0, bytes);   // what is there already
    view.style.height = hex.height + 'px';
    $('binary').scrollTop = 0;
    drawHex();
}
$('binary').addEventListener('scroll', drawHex);
window.addEventListener('resize', () => state.pane === 'binary' && drawHex());

function setBinaryAll(all) {
    if (state.pane !== 'binary' || all === state.binaryAll) return;
    store.set('binary.all', all ? '1' : '0');
    render();
}

// Looks for text in the bytes of the file, in the part that is shown: as the characters
// themselves (in UTF-8 and, as Windows programs store text, UTF-16), and, if it is written as
// hexadecimal bytes ("4d 5a 90"), as those bytes. What is found is marked in both columns of
// the dump, wherever in a row it begins and ends.
async function findInBinary(text, { first = false, backwards = false, matchCase = false } = {}) {
    const dump = hex;
    if (!dump || !text) return;
    const toHex = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
    const utf8 = new TextEncoder().encode(text), utf16 = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) { utf16[i * 2] = text.charCodeAt(i) & 255; utf16[i * 2 + 1] = text.charCodeAt(i) >> 8; }
    const patterns = [{ bytes: utf8, fold: !matchCase }, { bytes: utf16, fold: !matchCase }];
    if (/^\s*(?:0x)?[0-9a-f]{2}(?:[\s,]*(?:0x)?[0-9a-f]{2})+\s*$/i.test(text)) {
        const digits = text.replace(/0x/gi, '').replace(/[^0-9a-f]/gi, '');
        patterns.push({ bytes: Uint8Array.from(digits.match(/../g), pair => parseInt(pair, 16)), fold: false });
    }
    const ticket = dump.search = (dump.search || 0) + 1;   // a search started later takes over: this one's answers are dropped
    const look = async from => {
        const found = await Promise.all(patterns.map(async pattern => {
            const query = `&s=${ticket}&o=${from}&end=${dump.limit}&b=${toHex(pattern.bytes)}${pattern.fold ? '&i=1' : ''}${backwards ? '&back=1' : ''}`;
            const result = await fetch('/find/' + dump.local + query).then(response => response.ok ? response.json() : null).catch(() => null);
            return result && result.offset >= 0 ? { offset: result.offset, length: pattern.bytes.length } : null;
        }));
        return found.filter(Boolean).sort((a, b) => backwards ? b.offset - a.offset : a.offset - b.offset)[0] || null;
    };
    const begin = backwards ? dump.limit : 0;
    const from = first || !dump.mark ? begin : backwards ? dump.mark.offset : dump.mark.offset + 1;
    let hit = await look(from), wrapped = false;
    if (!hit && from !== begin) { hit = await look(begin); wrapped = !!hit; }   // on from the other end
    if (hex !== dump || dump.search !== ticket) return;
    flash(hit ? (wrapped ? (backwards ? 'Continued from the end' : 'Continued from the start') : '') : `Not found: ${text}`);
    if (!hit) return;
    dump.mark = hit;
    const box = $('binary'), view = box.querySelector('.bn-view');
    const row = Math.floor(hit.offset / 16);
    if (row < dump.first || row > dump.first + dump.visible - 3) {   // not in view: a third down from the top
        const wanted = Math.max(0, row - Math.floor(dump.visible / 3)), scaled = dump.height < dump.rows * dump.rowHeight;
        box.scrollTop = view.offsetTop + (scaled ? wanted / Math.max(1, dump.rows - dump.visible) * Math.max(1, dump.height - box.clientHeight) : wanted * dump.rowHeight);
    }
    drawHex();
}

// The find box of the dump (Ctrl+F): Enter looks for the next, Shift+Enter for the one before.
$('st-find').addEventListener('keydown', e => {
    if (e.key === 'Enter') findInBinary(e.target.value, { backwards: e.shiftKey });
    else if (e.key === 'Escape') { e.target.hidden = true; $('binary').focus({ preventScroll: true }); }
    else return;
    e.preventDefault();
    e.stopPropagation();
});

// --- thumbnails (for Total Commander's thumbnail view) --------------------------

// Text and code files get a sheet of paper as thumbnail, with the sign of their kind on it: one
// style for all of them, whatever programs are installed. The signs are those of the Material
// Icon Theme (vendor/file-icons), by extension or, for a file without one, by its whole name.
// (FILE_SIGNS is one line: tools/fetch-deps.sh takes the names of the signs to copy from it.)
const FILE_SIGNS = { python: 'py pyw', javascript: 'js mjs cjs', typescript: 'ts mts', react: 'jsx', react_ts: 'tsx', json: 'json jsonc json5', yaml: 'yaml yml', xml: 'xml xsd xsl', html: 'html htm', css: 'css', sass: 'scss sass', less: 'less', markdown: 'md markdown', cpp: 'cpp cc cxx', c: 'c', h: 'h', hpp: 'hpp hh hxx', csharp: 'cs', java: 'java', go: 'go', rust: 'rs', lua: 'lua', luau: 'luau', powershell: 'ps1 psm1 psd1', console: 'sh bash zsh bat cmd', database: 'sql', docker: 'dockerfile', settings: 'ini cfg conf properties', toml: 'toml', document: 'txt text', log: 'log', php: 'php', ruby: 'rb', swift: 'swift', kotlin: 'kt kts', vue: 'vue', svelte: 'svelte', git: 'gitignore gitattributes gitmodules', makefile: 'makefile mk', cmake: 'cmake', r: 'r', dart: 'dart', perl: 'pl pm', scala: 'scala', haskell: 'hs', table: 'csv tsv', tex: 'tex', diff: 'diff patch', todo: 'todo', lock: 'lock', zig: 'zig', nim: 'nim', julia: 'jl', elixir: 'ex exs', erlang: 'erl', clojure: 'clj', fsharp: 'fs fsx', visualstudio: 'sln vcxproj csproj', gradle: 'gradle', assembly: 'asm s', shader: 'glsl hlsl vert frag', proto: 'proto', graphql: 'graphql gql', terraform: 'tf', nix: 'nix', vim: 'vim', certificate: 'license', readme: 'readme', changelog: 'changelog', svg: 'svg', pdf: 'pdf', image: 'png jpg jpeg jfif bmp webp avif tif tiff heic heif jxr wdp tga dds', 'image-animated': 'gif apng', 'image-layers': 'xcf kra ora', 'image-icon': 'ico cur icns', 'adobe-photoshop': 'psd psb', 'adobe-illustrator': 'ai', figma: 'fig', sketch: 'sketch', video: 'mp4 m4v webm mov mkv ogv avi wmv mpg mpeg', audio: 'mp3 wav flac ogg oga opus m4a aac weba wma', 'audio-notes': 'mid midi', font: 'ttf otf woff woff2', '3d': 'obj stl ply 3mf', '3d-scene': 'gltf glb fbx dae 3ds usd usda usdc usdz x3d x wrl abc', '3d-cad': 'step stp iges igs', '3d-blocks': 'blocks', blender: 'blend' };
const FILE_ICONS = {};   // kind of file (its extension, or its whole name) -> sign
for (const [sign, kinds] of Object.entries(FILE_SIGNS)) for (const kind of kinds.split(' ')) FILE_ICONS[kind] = sign;
const FILE_NAMES = { dockerfile: 'Dockerfile', makefile: 'Makefile', license: 'LICENSE', readme: 'README', changelog: 'CHANGELOG' };   // kinds that are whole names
// For tools/make-file-icons.sh: the kinds of file as masks, each with its sign ("*.py python"), one per line.
const fileMasks = () => Object.entries(FILE_ICONS).map(([kind, sign]) => `${FILE_NAMES[kind] || '*.' + kind} ${sign}`).join('\n');

// A sheet of paper with a folded corner stands for a file of text: writing, code, settings. What
// is not text gets a shape of its own, so that the two are told apart at a glance: a video is a
// strip of film, a sound a note on a tile, a picture a framed picture, a font a letter on a
// tile, a 3D model a cube, a PDF a coloured page. (Archives, disc images, Office files, programs
// and folders keep the icons Total Commander shows for them.) By sign; a sign that is not here
// goes on the sheet.
// What a kind that is not text is drawn as: a base (what family it is of) and, for some, a small
// mark at the bottom right that says which of the family it is. 'own' is the sign of the pack
// by itself: the mark of the one program a format belongs to.
const FILE_BASES = {
    image: ['image'], 'image-animated': ['image', 'play'], 'image-layers': ['image', 'layers'], 'image-icon': ['image', 'sizes'],
    'adobe-photoshop': ['image', 'sign'], 'adobe-illustrator': ['image', 'sign'], figma: ['image', 'sign'], sketch: ['image', 'sign'],
    video: ['video'], audio: ['audio', '#e5484d'], 'audio-notes': ['audio', '#8e5bd6'], font: ['font'], pdf: ['pdf'],
    '3d': ['cube', 'mesh'], '3d-scene': ['cube', 'scene'], '3d-cad': ['cube', 'cad'], '3d-blocks': ['cube', 'blocks'], blender: ['own'],
    empty: ['blank'],   // no kind of file carries it: an icon to give to files that are to stand back (see tools/make-file-icons.sh)
};
const usesSign = base => !!base && (base[0] === 'own' || base[1] === 'sign');   // whether drawing it takes the sign of the pack
const BLANK_FADE = 0.5;   // how much is left of the faded blank sheet

// Draws such a shape into the square of this side at (x, y); sign: the pack's sign, where the
// shape takes one. The numbers are parts of the side.
function drawBase(context, x, y, side, [base, mark], sign) {
    const X = part => x + part * side, Y = part => y + part * side;
    const box = (left, top, right, bottom, round, fill) => {
        context.beginPath();
        context.roundRect(X(left), Y(top), (right - left) * side, (bottom - top) * side, round * side);
        context.fillStyle = fill;
        context.fill();
    };
    const shape = (fill, ...points) => {
        context.beginPath();
        points.forEach(([px, py], index) => index ? context.lineTo(X(px), Y(py)) : context.moveTo(X(px), Y(py)));
        context.closePath();
        context.fillStyle = fill;
        context.fill();
    };
    const round = (cx, cy, radius, fill, flat = 1) => {
        context.beginPath();
        context.ellipse(X(cx), Y(cy), radius * side, radius * side * flat, 0, 0, Math.PI * 2);
        context.fillStyle = fill;
        context.fill();
    };
    if (base === 'own') {
        if (sign) context.drawImage(sign, x, y, side, side);
    } else if (base === 'video') {   // a frame of film, with its holes, and "play"
        box(0.03, 0.16, 0.97, 0.84, 0.07, '#ef7f1a');
        for (const edge of [0.07, 0.83]) for (let hole = 0; hole < 3; hole++) box(edge, 0.24 + hole * 0.2, edge + 0.1, 0.36 + hole * 0.2, 0.02, '#ffe2c2');
        shape('#ffffff', [0.39, 0.32], [0.39, 0.68], [0.67, 0.5]);
    } else if (base === 'audio') {   // a note on a tile; the tile's colour says sound (red) or notes to be played (violet)
        box(0.09, 0.07, 0.91, 0.93, 0.15, mark);
        box(0.55, 0.22, 0.63, 0.68, 0, '#ffffff');
        shape('#ffffff', [0.63, 0.22], [0.8, 0.31], [0.8, 0.45], [0.63, 0.36]);
        round(0.47, 0.68, 0.15, '#ffffff', 0.78);
    } else if (base === 'image') {   // a white card with a picture on it: sun and hills
        box(0.03, 0.13, 0.97, 0.87, 0.08, '#8f96a0');
        box(0.07, 0.17, 0.93, 0.83, 0.05, '#ffffff');
        round(0.68, 0.38, 0.075, '#26a69a');
        shape('#26a69a', [0.14, 0.75], [0.38, 0.42], [0.53, 0.63], [0.64, 0.52], [0.84, 0.75]);
        // Which kind of picture: one that moves, one made of layers, one that holds several sizes; or the mark of its program.
        if (mark === 'play') {
            round(0.75, 0.75, 0.25, '#ffffff');
            round(0.75, 0.75, 0.21, '#ef7f1a');
            shape('#ffffff', [0.68, 0.64], [0.68, 0.86], [0.87, 0.75]);
        } else if (mark === 'layers') {
            const sheet = (cy, fill) => shape(fill, [0.74, cy - 0.11], [0.99, cy], [0.74, cy + 0.11], [0.49, cy]);
            sheet(0.87, '#ffffff'); sheet(0.84, '#1e5fbf');
            sheet(0.75, '#ffffff'); sheet(0.72, '#3d86e8');
            sheet(0.63, '#ffffff'); sheet(0.6, '#8fbcf5');
        } else if (mark === 'sizes') {
            box(0.5, 0.5, 1, 1, 0.07, '#ffffff');
            box(0.54, 0.54, 0.96, 0.96, 0.05, '#7e57c2');
            box(0.6, 0.6, 0.82, 0.82, 0.02, '#ffffff');
            box(0.84, 0.84, 0.92, 0.92, 0.01, '#ffffff');
        } else if (mark === 'sign' && sign) {
            box(0.46, 0.46, 1, 1, 0.08, '#8f96a0');
            box(0.49, 0.49, 0.97, 0.97, 0.06, '#ffffff');
            context.drawImage(sign, X(0.52), Y(0.52), 0.42 * side, 0.42 * side);
        }
    } else if (base === 'font') {   // a letter on a tile
        box(0.08, 0.08, 0.92, 0.92, 0.13, '#4f6bdc');
        Object.assign(context, { font: `700 ${Math.round(side * 0.74)}px Georgia, "Times New Roman", serif`, textAlign: 'center', textBaseline: 'alphabetic', fillStyle: '#ffffff' });
        context.fillText('A', X(0.5), Y(0.77));
    } else if (base === 'cube') {
        // Its colour says what is in the file: a mesh (blue), a scene with more than meshes (violet),
        // a design from a CAD program (green); a block model is built of blocks.
        const [top, left, right] = { mesh: ['#9ad5f7', '#49a6e0', '#2c7dbd'], scene: ['#cdbdf8', '#9173e6', '#6a4cc0'], cad: ['#aee3da', '#4db6ac', '#2c8a80'], blocks: ['#ffd595', '#f5a033', '#cf7a14'] }[mark];
        shape(top, [0.5, 0.06], [0.92, 0.28], [0.5, 0.5], [0.08, 0.28]);
        shape(left, [0.08, 0.28], [0.5, 0.5], [0.5, 0.95], [0.08, 0.73]);
        shape(right, [0.92, 0.28], [0.5, 0.5], [0.5, 0.95], [0.92, 0.73]);
        if (mark === 'blocks') {   // the joints between the blocks
            Object.assign(context, { strokeStyle: '#8a4f08', lineWidth: Math.max(1, side / 24) });
            context.beginPath();
            for (const [[ax, ay], [bx, by]] of [[[0.29, 0.17], [0.71, 0.39]], [[0.71, 0.17], [0.29, 0.39]], [[0.08, 0.505], [0.5, 0.725]], [[0.29, 0.39], [0.29, 0.84]],
                [[0.92, 0.505], [0.5, 0.725]], [[0.71, 0.39], [0.71, 0.84]]]) { context.moveTo(X(ax), Y(ay)); context.lineTo(X(bx), Y(by)); }
            context.stroke();
        }
    } else if (base === 'blank') {   // the sheet of a text file with nothing on it, faded as a whole
        const sheet = Object.assign(document.createElement('canvas'), { width: side, height: side });
        drawSheet(sheet.getContext('2d'), 0, 0, side);
        context.globalAlpha = BLANK_FADE;
        context.drawImage(sheet, x, y);
        context.globalAlpha = 1;
    } else if (base === 'pdf') {   // a page in the colour of its kind; large enough, it says so
        box(0.15, 0.05, 0.85, 0.95, 0.08, '#e03b3b');
        if (side >= 32) {
            Object.assign(context, { font: `700 ${Math.round(side * 0.27)}px "Segoe UI", sans-serif`, textAlign: 'center', textBaseline: 'middle', fillStyle: '#ffffff' });
            context.fillText('PDF', X(0.5), Y(0.53));
        } else {
            for (const [top, right] of [[0.28, 0.72], [0.45, 0.72], [0.62, 0.58]]) box(0.28, top, right, top + 0.09, 0, '#ffffff');
        }
    }
}


// A sheet of paper, upright, its top right corner folded over, in a square of this side: what
// the icons of files are drawn on. Returns where a sign goes on it: [left, top, across].
function drawSheet(context, x, y, side) {
    const w = Math.round(side * 0.69), h = Math.round(side * 0.875), left = x + Math.floor((side - w) / 2), top = y + Math.floor((side - h) / 2);
    const fold = Math.max(3, Math.round(side * 0.25)), line = Math.max(1, Math.round(side / 40)), half = line / 2;
    Object.assign(context, { lineWidth: line, lineJoin: 'miter', strokeStyle: '#8f96a0', fillStyle: '#ffffff' });
    context.beginPath();
    context.moveTo(left + half, top + half);
    context.lineTo(left + w - fold, top + half);
    context.lineTo(left + w - half, top + fold);
    context.lineTo(left + w - half, top + h - half);
    context.lineTo(left + half, top + h - half);
    context.closePath();
    context.fill();
    context.stroke();
    context.beginPath();   // the folded corner
    context.moveTo(left + w - fold, top + half);
    context.lineTo(left + w - fold, top + fold);
    context.lineTo(left + w - half, top + fold);
    context.fillStyle = '#dfe3e8';
    context.fill();
    context.stroke();
    const across = Math.max(8, Math.round(side * 0.56));
    return [x + Math.round((side - across) / 2), Math.min(top + h - line - across, Math.round(top + h * 0.61 - across / 2)), across];
}
const iconSigns = new Map();    // name of a sign -> a promise of its picture (null if there is none)
const iconThumbs = new Map();   // sign or label, and size -> the finished thumbnail (a data: URL)
const iconSign = icon => {
    if (!iconSigns.has(icon)) {
        iconSigns.set(icon, new Promise(resolve => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => resolve(null);
            image.src = `vendor/file-icons/${icon}.svg`;
        }));
    }
    return iconSigns.get(icon);
};
let blankSheet = null;   // a promise of Windows' picture of a blank sheet (the plugin hands it over with every request)
// size: how large Total Commander draws an icon where there is no thumbnail; the sheet is drawn
// as large, in the middle, so that it looks like the files that are shown with their icon.
async function fileThumbnail(path, width, height, size, blank) {
    const name = path.slice(path.lastIndexOf('\\') + 1).toLowerCase(), ext = extensionOf(name);
    const icon = (Object.hasOwn(FILE_ICONS, ext) && FILE_ICONS[ext]) || (Object.hasOwn(FILE_ICONS, name) && FILE_ICONS[name]) || '';
    const label = !icon && /^[a-z0-9_+#-]{1,4}$/.test(ext) ? ext.toUpperCase() : '';   // no sign for it: its extension, written out
    const side = Math.min(size || 48, width, height), key = `${icon}|${label}|${width}|${height}|${side}`;
    if (iconThumbs.has(key)) return iconThumbs.get(key);
    if (!blankSheet && blank) {
        blankSheet = new Promise(resolve => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => resolve(null);
            image.src = 'data:image/png;base64,' + blank;
        });
    }
    const base = FILE_BASES[icon];   // not text: a shape of its own, no sheet
    const [sign, sheet] = await Promise.all([icon && (!base || usesSign(base)) ? iconSign(icon) : null, base ? null : blankSheet]);
    const canvas = Object.assign(document.createElement('canvas'), { width, height }), context = canvas.getContext('2d');
    const x = Math.round((width - side) / 2), y = Math.round((height - side) / 2);
    context.imageSmoothingQuality = 'high';
    if (base) {
        drawBase(context, x, y, side, base, sign);
    } else if (sheet) {
        context.drawImage(sheet, x, y, side, side);
    } else {   // Windows gave none: the sheet drawn here
        drawSheet(context, x, y, side);
    }
    // On the sheet, a little below its middle (the fold is above): the sign, or the extension.
    if (base) {
        // nothing more
    } else if (sign) {
        const across = Math.round(side * 0.5);
        context.drawImage(sign, x + Math.round((side - across) / 2), y + Math.round(side * 0.57 - across / 2), across, across);
    } else if (label) {
        Object.assign(context, { font: `700 ${Math.max(7, Math.round(side * (label.length > 3 ? 0.17 : 0.21)))}px "Segoe UI", sans-serif`, textAlign: 'center', textBaseline: 'middle', fillStyle: '#5d6979' });
        context.fillText(label, x + side / 2, y + side * 0.6);
    }
    const picture = canvas.toDataURL('image/png');
    iconThumbs.set(key, picture);
    return picture;
}

// For tools/make-file-icons.sh: the icon of a kind (its sign on a sheet of paper, or its own shape) as a file (.ico, 16 to 48
// pixels), in base64. Such files give Total Commander's file lists the same signs (see the README).
async function iconFile(name) {
    const base = FILE_BASES[name], sign = !base || usesSign(base) ? await iconSign(name) : null;
    if (!sign && !base) return '';
    const sizes = [16, 20, 24, 32, 48];
    const images = sizes.map(size => {
        const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size }), context = canvas.getContext('2d', { willReadFrequently: true });
        context.imageSmoothingQuality = 'high';
        if (base) {
            drawBase(context, 0, 0, size, base, sign);
        } else {
            const [left, top, across] = drawSheet(context, 0, 0, size);
            context.drawImage(sign, left, top, across, across);
        }
        // A bitmap as icon files hold it: a header, the rows from the bottom up as BGRA, and a mask (empty: the alpha says it all).
        const rgba = context.getImageData(0, 0, size, size).data, mask = Math.ceil(size / 32) * 4 * size;
        const bytes = new Uint8Array(40 + size * size * 4 + mask), view = new DataView(bytes.buffer);
        view.setUint32(0, 40, true);
        view.setInt32(4, size, true);
        view.setInt32(8, size * 2, true);
        view.setUint16(12, 1, true);
        view.setUint16(14, 32, true);
        view.setUint32(20, size * size * 4 + mask, true);
        for (let row = 0; row < size; row++) {
            for (let column = 0; column < size; column++) {
                const from = ((size - 1 - row) * size + column) * 4, to = 40 + (row * size + column) * 4;
                bytes[to] = rgba[from + 2];
                bytes[to + 1] = rgba[from + 1];
                bytes[to + 2] = rgba[from];
                bytes[to + 3] = rgba[from + 3];
            }
        }
        return bytes;
    });
    const head = new Uint8Array(6 + 16 * sizes.length), view = new DataView(head.buffer);
    view.setUint16(2, 1, true);
    view.setUint16(4, sizes.length, true);
    let offset = head.length;
    images.forEach((image, index) => {
        const at = 6 + index * 16;
        head[at] = head[at + 1] = sizes[index];
        view.setUint16(at + 4, 1, true);
        view.setUint16(at + 6, 32, true);
        view.setUint32(at + 8, image.length, true);
        view.setUint32(at + 12, offset, true);
        offset += image.length;
    });
    let binary = '';
    for (const part of [head, ...images]) for (const byte of part) binary += String.fromCharCode(byte);
    return btoa(binary);
}

// Asked by the plugin's thumbnail thread, in a page of its own that shows nothing: draws a
// small picture of a file and hands it back as a PNG (or as nothing, if there is none to be had).
async function thumbnail(msg) {
    let picture = '';
    try {
        const ext = extensionOf(msg.path);
        if (ext === 'svg') {   // a picture: shown as it is, as large as fits
            const image = new Image();
            image.src = fileUrl(msg.path) + '?thumb' + msg.id;
            const drawn = await image.decode().then(() => true, () => false);
            const scale = drawn && image.naturalWidth && image.naturalHeight ? Math.min(msg.width / image.naturalWidth, msg.height / image.naturalHeight) : 0;
            if (scale) {
                const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(image.naturalWidth * scale)), height: Math.max(1, Math.round(image.naturalHeight * scale)) });
                canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
                picture = canvas.toDataURL('image/png');
            } else {
                picture = await fileThumbnail(msg.path, msg.width, msg.height, msg.icon, msg.blank);
            }
        } else if (kindOf(ext) !== 'model' && !PHOTOSHOP.test(ext)) {   // no picture of its own: a sheet of paper with the sign of its kind
            picture = await fileThumbnail(msg.path, msg.width, msg.height, msg.icon, msg.blank);
        } else if (kindOf(ext) === 'model') {
            picture = await modelThumbnail(msg.path, ext, msg.width, msg.height);
        } else if (PHOTOSHOP.test(ext)) {   // the flattened picture stored in the file, on a checkerboard-free ground
            await loadScript('vendor/ag-psd/bundle.js');
            const response = await fetch(fileUrl(msg.path) + '?thumb' + msg.id, { cache: 'no-store' });
            const psd = agPsd.readPsd(await response.arrayBuffer(), { skipLayerImageData: true, skipThumbnail: true });
            if (psd.canvas) {
                const scale = Math.min(1, msg.width / psd.canvas.width, msg.height / psd.canvas.height);
                const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(psd.canvas.width * scale)), height: Math.max(1, Math.round(psd.canvas.height * scale)) });
                const context = canvas.getContext('2d');
                context.fillStyle = '#ffffff';
                context.fillRect(0, 0, canvas.width, canvas.height);
                context.drawImage(psd.canvas, 0, 0, canvas.width, canvas.height);
                picture = canvas.toDataURL('image/png');
            }
        }
    } catch (e) {
        post('log:no thumbnail for ' + msg.path + ': ' + (e && e.message || e));
    }
    // No picture to be had of it (a model or image that cannot be read): the icon of its kind.
    if (!picture) picture = await fileThumbnail(msg.path, msg.width, msg.height, msg.icon, msg.blank).catch(() => '');
    post(`thumb:${msg.id}:${picture}`);
}

// --- office documents and fonts ------------------------------------------------

const OFFICE_FORMATS = { docx: 'Word', docm: 'Word', odt: 'OpenDocument Text', pptx: 'PowerPoint', xlsx: 'Excel', xlsm: 'Excel', ods: 'OpenDocument Spreadsheet', rtf: 'Rich Text' };
let officeUrls = [];     // blob: URLs of the pictures of the document on screen

function closeOffice() {
    $('office').replaceChildren();
    for (const url of officeUrls) URL.revokeObjectURL(url);
    officeUrls = [];
}

// A page keeps its width and the way its lines break: in a view narrower than the page, the
// whole page is drawn smaller.
function layoutOffice() {
    const box = $('office'), room = box.clientWidth - 32;
    if (state.pane !== 'office' || room <= 0) return;
    for (const page of box.querySelectorAll(':scope > .page, .rendition section.docx')) {
        page.style.zoom = '';
        const width = page.offsetWidth;
        page.style.zoom = width > room ? room / width : '';
    }
}
window.addEventListener('resize', layoutOffice);

// Word, OpenDocument, PowerPoint and RTF files are shown as pages built from their text,
// formatting, tables and pictures; spreadsheets as tables, one per sheet (see office.js).
async function showOffice() {
    const turn = renders, urls = [], path = state.path, ext = state.ext, id = state.id;
    await loadScript('office.js');
    const response = await fetch(fileUrl(path) + '?' + id, { cache: 'no-store' });
    if (!response.ok) throw new Error('cannot read the file');
    const release = () => urls.forEach(url => URL.revokeObjectURL(url));
    const data = await response.arrayBuffer();
    if (turn !== renders) return;
    const result = await tcvOffice.read(ext, data, urls, loadScript).catch(e => { release(); throw e; });
    if (turn !== renders) return release();
    if (result.fallback) post('log:' + state.name + ': shown by the built-in reader, the library failed: ' + result.fallback);
    if (result.sheets) {
        state.sheets = result.sheets;
        state.sheet = anew && state.sheet < result.sheets.length ? state.sheet : 0;   // the same file, shown anew: on the sheet it was on
        return showSheet();
    }
    closeOffice();
    officeUrls = urls;
    $('office').className = state.ext === 'pptx' ? 'slides' : '';
    $('office').replaceChildren(...result.pages);
    state.info = result.info;
    show('office');
    layoutOffice();
    $('office').scrollTop = 0;
}

// The current sheet of a spreadsheet, in the table view; with more than one sheet, their names
// are on offer above it.
async function showSheet() {
    const turn = renders, sheets = state.sheets;
    $('sheets').replaceChildren(...sheets.map((sheet, i) => {
        const button = Object.assign(document.createElement('button'), { textContent: sheet.name, className: i === state.sheet ? 'on' : '' });
        button.addEventListener('click', () => {
            if (i === state.sheet || state.sheets !== sheets) return;
            state.sheet = i;
            showSheet().then(updateStatus);
        });
        return button;
    }));
    await showGrid(sheets[state.sheet].rows.map(row => [...row]), true);
    if (turn === renders && sheets.length > 1) state.info += `, sheet ${state.sheet + 1} of ${sheets.length}`;
}

$('office').addEventListener('click', e => {
    const link = e.target.closest && e.target.closest('a[href]');
    if (!link) return;
    e.preventDefault();
    if (/^(https?:|mailto:)/i.test(link.getAttribute('href'))) post('open:' + link.getAttribute('href'));
});

let fontFace = null;     // the font on screen, registered with the page while it is

function closeFont() {
    if (fontFace) document.fonts.delete(fontFace);
    fontFace = null;
    $('font').replaceChildren();
}

const FONT_CHARACTER_LIMIT = 20000;   // of the characters listed at the end of a specimen
// The characters a font has glyphs for, from its "cmap" table: the code points of its best
// Unicode subtable (format 12 covers all of Unicode, format 4 the first 65,536 characters).
function fontCharacters(cmap) {
    let best = null;
    for (let i = 0, n = cmap.getUint16(2); i < n; i++) {
        const platform = cmap.getUint16(4 + i * 8), encoding = cmap.getUint16(6 + i * 8), offset = cmap.getUint32(8 + i * 8);
        if (platform !== 0 && !(platform === 3 && (encoding === 1 || encoding === 10))) continue;
        const format = cmap.getUint16(offset);
        if ((format === 12 || format === 4) && (!best || format > best.format)) best = { format, offset };
    }
    const codes = [];
    const add = (first, last) => {
        for (let code = first, end = Math.min(last, 0x10FFFF); code <= end && codes.length < 200000; code++)
            if (code >= 0x20 && !(code >= 0x7F && code < 0xA0) && !(code >= 0xD800 && code < 0xE000) && code < 0x110000 && code !== 0xFFFF) codes.push(code);
    };
    if (best && best.format === 12) {
        for (let i = 0, n = cmap.getUint32(best.offset + 12); i < n && codes.length < 200000; i++) add(cmap.getUint32(best.offset + 16 + i * 12), cmap.getUint32(best.offset + 20 + i * 12));
    } else if (best) {
        const segments = cmap.getUint16(best.offset + 6) / 2, ends = best.offset + 14, starts = ends + segments * 2 + 2;
        for (let i = 0; i < segments; i++) add(cmap.getUint16(starts + i * 2), cmap.getUint16(ends + i * 2));
    }
    return [...new Set(codes)].sort((a, b) => a - b);
}

// The names a font file gives itself, and its number of glyphs (TrueType / OpenType, also
// inside WOFF; WOFF2 packs its tables in a way that is not read here).
async function fontDetails(buffer) {
    const view = new DataView(buffer), signature = view.getUint32(0), woff = signature === 0x774F4646;
    const details = { names: {}, glyphs: 0, format: woff ? 'WOFF' : signature === 0x774F4632 ? 'WOFF2' : '' };
    if (signature === 0x774F4632) return details;
    const flavor = woff ? view.getUint32(4) : signature;
    details.outlines = flavor === 0x4F54544F ? 'OpenType (CFF)' : 'TrueType';
    details.format = details.format || (flavor === 0x4F54544F ? 'OpenType' : 'TrueType');
    const count = view.getUint16(woff ? 12 : 4);
    const table = async tag => {
        for (let i = 0; i < count; i++) {
            const at = woff ? 44 + i * 20 : 12 + i * 16;
            if (view.getUint32(at) !== tag) continue;
            const offset = view.getUint32(at + (woff ? 4 : 8)), length = view.getUint32(at + (woff ? 8 : 12));
            const data = new Uint8Array(buffer, offset, length);
            if (!woff || length === view.getUint32(at + 12)) return new DataView(buffer, offset, length);
            if (view.getUint32(at + 12) > (64 << 20)) return null;   // no table of names is that large
            return new DataView(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
        }
        return null;
    };
    const maxp = await table(0x6D617870), name = await table(0x6E616D65);
    if (maxp) details.glyphs = maxp.getUint16(4);
    const cmap = await table(0x636D6170);
    try { if (cmap) details.characters = fontCharacters(cmap); } catch {}
    if (name) {
        const strings = name.getUint16(4);
        for (let i = 0, n = name.getUint16(2); i < n; i++) {
            const at = 6 + i * 12, platform = name.getUint16(at), language = name.getUint16(at + 4), id = name.getUint16(at + 6);
            const bytes = new Uint8Array(name.buffer, name.byteOffset + strings + name.getUint16(at + 10), name.getUint16(at + 8));
            const english = platform === 3 ? language === 0x409 : platform === 1 && language === 0;
            if (platform !== 3 && platform !== 1 || (details.names[id] && !(platform === 3 && english))) continue;
            details.names[id] = new TextDecoder(platform === 3 ? 'utf-16be' : 'macintosh').decode(bytes).trim();
        }
    }
    return details;
}

const FONT_SAMPLE = 'The quick brown fox jumps over the lazy dog';
const FONT_GLYPHS = ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz', '0123456789  .,:;!?\'"()[]{}@#$%&*+-=/\\<>^_`|~',
    'ÀÁÂÄÅÆÇÈÉÊËÍÑÓÖØÚÜß  àáâäåæçèéêëíñóöøúü  €£¥§©®™°±×÷'];

// A font is shown by a specimen set in it: its name, sample lines in rising sizes, and the
// common characters. What the font has no glyph for appears in a system font.
async function showFont() {
    const turn = renders;
    const response = await fetch(fileUrl(state.path) + '?' + state.id, { cache: 'no-store' });
    if (!response.ok) throw new Error('cannot read the file');
    const buffer = await response.arrayBuffer();
    const details = await fontDetails(buffer).catch(() => ({ names: {}, glyphs: 0, format: '' }));
    const face = new FontFace('tcv-font-' + state.id, buffer);
    await face.load();   // fails for a file that is not a font
    if (turn !== renders) return;
    closeFont();
    document.fonts.add(fontFace = face);

    const names = details.names, family = names[16] || names[1] || state.name, style = names[17] || names[2] || '';
    const make = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text ?? '' });
    const list = (className, entries, always) => {
        const dl = make('dl', className);
        for (const [label, value] of entries) if (value || always) dl.append(make('dt', '', label), make('dd', '', value || '–'));
        return dl;
    };
    const title = make('div', 'ft-name', [family, style !== 'Regular' && style].filter(Boolean).join(' '));
    const specimen = make('div', 'ft-specimen');
    title.style.fontFamily = specimen.style.fontFamily = `"${face.family}"`;
    // At the top only what nearly every font states, always in the same four lines, so that the
    // samples stay in place from one font to the next; the rest follows at the end.
    const facts = list('ft-facts', [['Family', family], ['Style', style], ['Version', (names[5] || '').replace(/^Version\s*/i, '')],
        ['Glyphs', details.glyphs ? details.glyphs.toLocaleString('en-US') : '']], true);
    for (const size of [12, 18, 24, 36, 48, 64]) {
        const line = make('div', 'ft-line'), sample = make('span', '', FONT_SAMPLE);
        sample.style.fontSize = size + 'pt';
        line.append(make('span', 'ft-size', size + ' pt'), sample);
        specimen.append(line);
    }
    specimen.append(make('div', 'ft-glyphs', FONT_GLYPHS.join('\n')));
    // Every character the font has a glyph for (glyphs without a character of their own, such
    // as ligatures and alternates, cannot be typed and are not listed).
    const characters = details.characters || [], shown = characters.slice(0, FONT_CHARACTER_LIMIT);
    if (shown.length) {
        const grid = make('div', 'ft-all');
        for (const code of shown) grid.append(Object.assign(make('span', '', String.fromCodePoint(code)), { title: 'U+' + code.toString(16).toUpperCase().padStart(4, '0') }));
        specimen.append(make('div', 'ft-heading', shown.length < characters.length ?
            `The first ${shown.length.toLocaleString('en-US')} of ${plural(characters.length, 'character')}` : `All ${plural(characters.length, 'character')}`), grid);
    }
    const more = list('ft-facts ft-more', [['Designer', names[9]], ['Foundry', names[8]], ['Outlines', details.outlines], ['Copyright', names[0]],
        ['Licence', (names[13] || '').length > 3000 ? names[13].slice(0, 3000) + '…' : names[13]], ['Licence URL', names[14]]]);
    $('font').replaceChildren(title, facts, specimen, more);
    state.fontFormat = details.format || state.ext.toUpperCase();
    state.info = [details.glyphs && plural(details.glyphs, 'glyph'), characters.length && plural(characters.length, 'character')].filter(Boolean).join(', ');
    show('font');
    $('font').scrollTop = 0;
}

// --- JSON --------------------------------------------------------------------

// Re-indents JSON by moving whitespace only, so numbers, key order, duplicate keys and
// comments stay exactly as they are in the file (and broken JSON still gets shown).
function formatJson(src) {
    const out = [];
    const n = src.length;
    let depth = 0, i = 0;
    const newline = () => out.push('\n', '  '.repeat(Math.min(depth, 200)));
    const skipSpace = j => { while (j < n && src.charCodeAt(j) <= 32) j++; return j; };
    while (i < n) {
        const c = src[i];
        if (c === '"' || c === "'") {
            let j = i + 1;
            while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
            out.push(src.slice(i, j + 1));
            i = j + 1;
        } else if (c === '{' || c === '[') {
            const j = skipSpace(i + 1);
            if (src[j] === (c === '{' ? '}' : ']')) {   // empty: keep on one line
                out.push(c, src[j]);
                i = j + 1;
            } else {
                depth++;
                out.push(c);
                newline();
                i++;
            }
        } else if (c === '}' || c === ']') {
            depth = Math.max(0, depth - 1);
            newline();
            out.push(c);
            i++;
            if (!depth && skipSpace(i) < n && !',/'.includes(src[skipSpace(i)])) out.push('\n');   // another value follows (JSON Lines): on a line of its own
        } else if (c === ',') {
            out.push(c);
            newline();
            i++;
        } else if (c === ':') {
            out.push(': ');
            i++;
        } else if (c === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) {
            let j = src[i + 1] === '/' ? src.indexOf('\n', i) : src.indexOf('*/', i + 2) + 2;
            if (j < i + 2) j = n;
            out.push(src.slice(i, j).trimEnd());
            if (src[i + 1] === '/' || src[skipSpace(j)] !== ',') newline();
            i = j;
        } else if (src.charCodeAt(i) <= 32) {
            i++;
        } else {
            let j = i + 1;
            while (j < n && src.charCodeAt(j) > 32 && !',:{}[]"\'/'.includes(src[j])) j++;
            out.push(src.slice(i, j));
            i = j;
        }
    }
    return out.join('');
}

// --- loading and rendering ---------------------------------------------------

function show(pane) {
    if (state.pane === 'image') keepImageView();   // while the picture is still there to be asked
    state.pane = pane;
    for (const id of ['editor', 'preview', 'table', 'image', 'tiles', 'folder', 'media', 'document', 'office', 'font', 'model', 'program', 'archive', 'binary', 'material', 'message']) $(id).hidden = id !== pane;
    if (pane !== 'material') closeMaterial();
    if (pane !== 'binary') closeBinary();
    if (pane !== 'model') closeModel();
    if (pane !== 'archive') closeArchive();
    if (pane !== 'program') $('program').replaceChildren();
    if (pane !== 'office') closeOffice();
    if (pane !== 'font') closeFont();
    if (pane !== 'table') closeTable();
    if (pane !== 'preview') $('article').innerHTML = '';
    if (pane !== 'image') closeImage();
    if (pane !== 'tiles') closeTiles();
    if (pane !== 'folder') closeFolder();
    if (pane !== 'media') closeMedia();
    if (pane !== 'document') closeDocument();
    if (pane === 'editor') editor.focus();
    if (['preview', 'image', 'tiles', 'folder', 'media', 'office', 'font', 'model', 'program', 'archive', 'binary', 'material'].includes(pane)) $(pane).focus({ preventScroll: true });
    lastPercent = -1;
}

function showMessage(text) {
    $('message').textContent = text;
    state.info = '';
    show('message');
}

const LEGACY_ENCODINGS = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5' };
function decode(buffer) {
    const b = new Uint8Array(buffer, 0, Math.min(3, buffer.byteLength));
    const bom = b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF ? 'utf-8' : b[0] === 0xFF && b[1] === 0xFE ? 'utf-16le' : b[0] === 0xFE && b[1] === 0xFF ? 'utf-16be' : '';
    if (bom) return { text: new TextDecoder(bom).decode(buffer), encoding: bom.toUpperCase() + ' BOM' };
    try {
        return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), encoding: 'UTF-8' };
    } catch {   // not UTF-8: the system's ANSI code page
        const acp = settings.acp;
        const label = LEGACY_ENCODINGS[acp] || (acp >= 1250 && acp <= 1258 ? 'windows-' + acp : 'windows-1252');
        return { text: new TextDecoder(label).decode(buffer), encoding: label.replace('windows-', 'Windows-') };
    }
}

// The file's content as text, fetched when a text view first needs it (an image view does not).
async function loadText() {
    const id = state.id;
    if (state.textId === id) return;
    const response = await fetch(fileUrl(state.path) + '?' + id, { cache: 'no-store' });
    if (!response.ok) throw new Error('cannot read the file');
    const buffer = await response.arrayBuffer();
    if (id !== state.id) return;   // another file was requested meanwhile
    Object.assign(state, decode(buffer));
    state.eol = state.text.includes('\r\n') ? 'CRLF' : state.text.includes('\r') ? 'CR' : 'LF';
    state.textId = id;
}

async function render() {
    const turn = ++renders;
    const formatted = hasRawView() ? !state.raw : state.kind in FORMATTED;
    const mode = state.kind === 'json' ? `ace/mode/${state.ext === 'json' ? 'json' : 'json5'}` : modeForFile(state.name, state.ext);
    const asText = async () => {
        await loadText();
        if (turn === renders) await showEditor(state.text, mode);
    };
    try {
        if (state.kind === 'selection') {
            await (state.selection.models ? showModel() : showTiles(state.selection.files));
        } else if (state.kind === 'folder') {
            await showFolder();
        } else if (state.kind === 'audio' || state.kind === 'video') {
            await showMedia();
        } else if (state.kind === 'still') {
            await showStill();
        } else if (state.kind === 'binary') {
            await showBinary();
        } else if (state.kind === 'program') {
            await showProgram();
        } else if (state.kind === 'archive') {
            await showArchive();
        } else if (formatted && state.kind === 'material') {
            await showMaterial();
        } else if (formatted && state.kind === 'model') {
            await showModel();
        } else if (state.kind === 'font') {
            await showFont();
        } else if (state.kind === 'office' || state.kind === 'sheets' || (formatted && state.kind === 'rtf')) {
            await showOffice();
        } else if (state.kind === 'pdf' || (formatted && state.kind === 'html')) {
            await showDocument();
        } else if (formatted && state.kind === 'image') {
            await showImage();
        } else {
            await loadText();
            if (turn !== renders) return;
            const tabled = state.tabled;
            state.tabled = false;
            if (formatted && state.kind === 'markdown') await showMarkdown();
            else if (formatted && state.kind === 'table') await showTable();
            else if (formatted && state.kind === 'json' && await showJsonTable(tabled)) {}   // as its tables
            else if (turn === renders) await showEditor(formatted ? formatJson(state.text) : state.text, mode);
        }
    } catch (e) {   // the formatted view failed: the raw text always works, where there is text
        if (turn !== renders) return;
        post('log:' + state.name + ': ' + (e && e.stack || e));
        // A file that changed and cannot be shown as what it is now is perhaps still being written:
        // what is on screen of it stays, until it changes again (see watchFile, and load).
        if (anew && state.pane !== 'message') return 'kept';
        const text = hasRawView() || !(state.kind in FORMATTED || ['selection', 'folder', 'audio', 'video', 'still', 'pdf', 'office', 'sheets', 'font', 'program', 'archive', 'binary'].includes(state.kind));
        await (text ? asText() : Promise.reject()).catch(() => {
            if (turn === renders) showMessage('Cannot show ' + state.name);
        });
    }
    if (turn === renders) { updateStatus(); reportPercent(); }
}

// --- a file that changes while it is shown -------------------------------------
// Total Commander asks for a file when the cursor comes to it, and not again when the file
// changes while it is shown: one that is still being written would stay on screen as it was at
// that first look (the beginning of a long text, say). So the plugin watches the file for the
// page (/watch/ answers once the file is no longer as it was handed over), and the page then
// has it handed over again and shows it anew: where it was scrolled to, as it is the same file.
//
// Nothing else is kept of a file: another one begins at its beginning, however it was left the
// last time. What does stay from file to file is shared by all of them: how pictures are sized
// and how they are looked at (see imageView), and the camera on a model (see closeModel); these
// two end when the view is closed (see clear).
let anew = false;   // the file being shown is the one that was on screen
let shownPath = '';   // the file that is on screen (state.path is already the next one's while that is being read)
let stale = null;   // what the file on screen has become meanwhile, where it was not shown anew (an HTML page): { size, modified, bytes, binary }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
// What scrolls in the pane on screen, if it is an element (the editor scrolls by itself).
const placeBox = () => state.pane === 'table' ? $('grid').querySelector('.tabulator-tableholder') :
    state.pane === 'folder' ? $('fd-grid').querySelector('.tabulator-tableholder') :
    state.pane === 'archive' ? $('ar-grid').querySelector('.tabulator-tableholder') :
    ['preview', 'office', 'font', 'program', 'binary', 'material'].includes(state.pane) ? $(state.pane) : null;

// How far the file on screen is scrolled (a picture and a model see to themselves).
function scrollPlace() {
    const box = placeBox();
    return state.pane === 'editor' ? { pane: 'editor', raw: state.raw, top: editor.session.getScrollTop(), left: editor.session.getScrollLeft() } :
        box ? { pane: state.pane, raw: state.raw, top: box.scrollTop, left: box.scrollLeft } : null;
}

// Scrolls a file that was shown anew to where it was, if it is still shown in the same way.
function restoreScroll(place) {
    const id = state.id;
    if (place.pane !== state.pane || place.raw !== state.raw) return;
    if (place.pane === 'editor') {
        editor.session.setScrollTop(place.top);
        editor.session.setScrollLeft(place.left);
    } else {
        // What is shown may still be growing (pictures arriving, a table being built): the place is
        // set again a few times, as long as nobody has scrolled in between.
        let last = -1;
        const put = () => {
            const box = placeBox();
            if (!box || id !== state.id || (last >= 0 && Math.abs(box.scrollTop - last) > 1)) return;
            box.scrollTo(place.left, place.top);
            last = box.scrollTop;
        };
        put();
        for (const delay of [60, 250, 800]) setTimeout(put, delay);
        // A table sets itself up a moment after it is made: put back as soon as it is there.
        const grid = state.pane === 'table' ? table : state.pane === 'archive' ? archiveTable : null;
        if (grid && !grid.built) grid.on('tableBuilt', put);
    }
    reportPercent();
}

// Has the plugin watch the file that was just shown, from what it was like when it was handed
// over (`stat`: its size, and when it was last written), and has it handed over again once it
// has changed and can be shown as what it is then. took: how long showing it took.
async function watchFile(id, stat, took) {
    // Not what cannot be put back where it was: a sound or video that is playing, the page of a
    // PDF. And a folder is not one file.
    if (!stat || ['folder', 'audio', 'video', 'still', 'pdf'].includes(state.kind)) return;
    const local = fileUrl(state.path).slice('/file/'.length), shown = performance.now();
    while (id === state.id) {
        const now = await fetch(`/watch/${local}?size=${stat.size}&modified=${stat.modified}&id=${id}`).then(response => response.ok ? response.json() : null).catch(() => null);
        if (id !== state.id) return;
        if (!now) {   // the watch was cut short: begin again
            await sleep(2000);
            continue;
        }
        stat = now;   // what the file is like from here on
        if (now.declined) {   // nothing that is shown any more (it has grown too large, say): what is on screen stays
            stale = null;
            continue;
        }
        if (state.pane === 'document') {   // an HTML page would start at its top again: it is left, until it is looked at as text (see setRaw)
            stale = now;
            continue;
        }
        // A file that is written all the time is shown anew once a second at the most, and not
        // more often than every ten times what showing it takes: a large one would be read without end.
        await sleep(shown + Math.max(1000, took * 10) - performance.now());
        if (id === state.id) showAnew(now);
        return;   // the plugin hands the file over again, and with that the next watch begins
    }
}

// Has the plugin hand over the file on screen once more, as what the watch on it found it to
// be now: { size, modified, bytes, binary }.
function showAnew(now) {
    post('changed:' + [state.id, now.size, now.modified, now.bytes, now.binary ? 1 : 0].join(','));
}

async function load(msg) {
    // The file that is on screen, handed over once more: it stays where it is scrolled to.
    anew = msg.path === shownPath && !!state.loadedId;
    const place = anew ? scrollPlace() : null;
    // What is known of the file as it is on screen: for when it cannot be shown anew, and stays (see render).
    const before = anew ? { sheets: state.sheets, text: state.text, textId: state.textId, encoding: state.encoding, eol: state.eol, size: state.size, tabled: state.tabled } : null;
    if (!anew) Object.assign(state, { tabled: false, tableTitle: '' });   // another file: its first table
    stale = null;
    const id = state.id = msg.id;
    renders++;
    if (stepWorker) stepWorker.terminate();   // a model still being read is not waited for
    stepWorker = null;
    const t0 = performance.now();
    state.path = msg.path;
    const folder = msg.path.endsWith('\\');   // the plugin hands over folders with a trailing backslash
    state.name = msg.path.replace(/\\$/, '').split('\\').pop();
    state.ext = folder ? '' : extensionOf(state.name);
    state.kind = folder ? 'folder' : msg.binary ? 'binary' : kindOf(state.ext);   // binary: not text, and of no kind there is a view for
    state.size = msg.size;
    state.text = state.encoding = state.eol = '';
    state.textId = 0;
    state.sheets = null;
    state.raw = hasRawView() && store.get('raw.' + state.kind) === '1';
    hostWrap = msg.wrap;
    hostFit = msg.fit;
    state.wrap = (store.get('wrap') ?? (msg.wrap ? '1' : '0')) === '1';
    const kept = await render() === 'kept';
    if (id !== state.id) return;
    if (kept) {
        Object.assign(state, before);
        updateStatus();
    }
    state.loadedId = id;
    shownPath = state.path;
    anew = false;
    if (place && !kept) restoreScroll(place);
    watchFile(id, msg.stat, performance.now() - t0);
    // (Of a model, also where the camera stands: it stays there from one model to the next, which the log can then show.)
    const from = state.pane === 'model' && model ? ', seen from ' + model.camera.position.toArray().map(n => +n.toPrecision(4)).join(' ') : '';
    post(`log:#${id} ${state.name} shown in ${Math.round(performance.now() - t0)} ms${from}`);
}

// Several files are selected in Total Commander's file list, all of them pictures or all of
// them 3D models (the plugin sees to that, and says so in place of the file under the cursor):
// they are shown at once, the pictures as a sheet (see showTiles), the models side by side in
// one scene (see loadModels). Nothing of it is watched or kept.
async function select(msg) {
    anew = false;
    stale = null;
    shownPath = '';
    const id = state.id = msg.id;
    renders++;
    if (stepWorker) stepWorker.terminate();   // a model still being read is not waited for
    stepWorker = null;
    const t0 = performance.now();
    const models = msg.files.every(file => kindOf(extensionOf(file.path)) === 'model');
    Object.assign(state, {
        path: '', ext: '', kind: 'selection', name: plural(msg.files.length, models ? 'model' : 'picture'), size: msg.files.reduce((sum, file) => sum + file.size, 0),
        text: '', encoding: '', eol: '', textId: 0, sheets: null, raw: false, selection: { files: msg.files, total: msg.total, models },
    });
    hostFit = msg.fit;
    await render();
    if (id !== state.id) return;
    state.loadedId = id;
    post(`log:#${id} ${state.name} shown in ${Math.round(performance.now() - t0)} ms`);
}

// The view was closed. keep: only for now, for a file that Total Commander shows itself, in a
// Quick View that stays open (the plugin says so, see ListCloseWindow): the next file is still
// looked at as the last one was.
function clear(msg) {
    state.id = state.loadedId = 0;
    renders++;
    state.text = state.path = shownPath = '';
    stale = null;
    showMessage('');
    // How the last picture and the last model were looked at ends with the view: the next one
    // begins afresh. (After the picture and the model are gone: they note it as they go.)
    if (!(msg && msg.keep)) {
        Object.assign(imageView, { zoom: 0, place: null });
        modelView = null;
    }
    const old = editor.session;
    editor.setSession(ace.createEditSession('', 'ace/mode/text'));
    old.destroy();
    updateStatus();
}

// --- status bar --------------------------------------------------------------

const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
const LANGUAGE_NAMES = { text: 'Plain Text', powershell: 'PowerShell', batchfile: 'Batch File', c_cpp: 'C++', golang: 'Go', sh: 'Shell Script', typescript: 'TypeScript', toml: 'TOML' };
const formatSize = n => n < 1024 ? `${n} bytes` : n < 2 ** 20 ? `${(n / 1024).toFixed(1)} KB` : n < 2 ** 30 ? `${(n / 2 ** 20).toFixed(1)} MB` :
    n < 2 ** 40 ? `${(n / 2 ** 30).toFixed(2)} GB` : `${(n / 2 ** 40).toFixed(2)} TB`;

function updateStatus() {
    const file = state.id && state.pane !== 'message';
    const image = file && state.pane === 'image' && state.image;
    const sheet = file && state.pane === 'tiles' && tiles;   // several pictures at once
    $('st-info').textContent = file ? [state.info, formatSize(state.size)].filter(Boolean).join(', ') : '';
    $('st-view').hidden = !(file && hasRawView());
    $('st-table').hidden = state.kind !== 'json';   // a JSON file can be looked at as tables as well
    $('st-table').classList.toggle('on', state.tabled);
    $('st-formatted').textContent = FORMATTED[state.kind] || '';
    $('st-formatted').classList.toggle('on', !state.raw && !state.tabled);
    $('st-raw').classList.toggle('on', state.raw);
    $('st-wrap').hidden = state.pane !== 'editor';
    $('st-wrap').classList.toggle('on', state.wrap);
    $('st-checker').hidden = !((image && state.image.transparent) || (sheet && tiles.items.some(item => item.transparent)));
    $('st-checker').classList.toggle('on', state.checker);
    $('st-scale').hidden = $('st-zoom').hidden = !(image || sheet);
    $('st-scale').textContent = SCALE_NAMES[state.scaleChosen];
    $('st-smooth').hidden = !((image && state.ext !== 'svg') || sheet);   // a vector picture has no pixels to enlarge
    $('st-smooth').textContent = SMOOTH_NAMES[state.smooth];
    $('st-folder').hidden = !(file && state.pane === 'folder');
    $('st-folder').textContent = FOLDER_VIEWS[state.folderBy];
    $('st-autoplay').hidden = !(file && state.pane === 'media' && state.kind !== 'still');
    $('st-shape').hidden = !(file && state.pane === 'material');
    $('st-shape').textContent = MATERIAL_SHAPES[state.materialShape];
    $('st-autoplay').classList.toggle('on', state.autoplay);
    $('st-model').hidden = !(file && state.pane === 'model' && model && model.modes.length > 1);
    const rigged = file && state.pane === 'model' && model;
    $('st-binary').hidden = !(file && state.pane === 'binary' && state.size > 16384);
    for (const button of $('st-binary').children) button.classList.toggle('on', (button.dataset.all === '1') === state.binaryAll);
    $('st-show').hidden = !rigged;
    $('st-fly').hidden = !rigged;
    $('st-fly').textContent = model && model.flying() ? 'Fly' : 'Orbit';
    $('st-item').hidden = !(rigged && (model.items.length > 1 || (model.items.length && !model.allItems)));
    if (rigged && model.items.length) $('st-item').textContent = blockPick.index === -1 ? 'All in a row' : blockPick.index === -2 ? 'All in place' : model.items[blockPick.index] || '';
    $('st-play').hidden = !(rigged && model.clips.length);
    $('st-play').classList.toggle('on', !!(model && model.playing));
    $('st-play').textContent = model && model.playing ? 'Pause' : 'Play';
    $('st-clip').hidden = !(rigged && model.clips.length > 1);
    if (rigged && model.clips.length > 1) $('st-clip').textContent = model.clips[model.clip].name || `Animation ${model.clip + 1}`;
    $('st-model').textContent = modeName(state.modelMode);
    if (menuOwner && menuOwner.hidden) closeMenu();
    $('st-zoom').textContent = Math.round(state.shownZoom * 100) + '%';
    $('st-enc').textContent = file ? state.encoding : '';
    $('st-eol').textContent = file ? state.eol : '';
    const mode = state.kind === 'json' ? modelist.modesByName.json : modelist.modesByName[MODE_BY_EXT[state.ext]] || modelist.getModeForPath(state.name);
    $('st-lang').textContent = !file ? '' : state.kind === 'selection' ? (state.selection.models ? 'Models' : 'Pictures') : state.pane === 'folder' ? 'Folder' : image ? IMAGE_FORMATS[state.ext] || state.ext.toUpperCase() :
        state.pane === 'media' ? MEDIA_FORMATS[state.ext] || state.ext.toUpperCase() : state.pane === 'document' ? (state.kind === 'pdf' ? 'PDF' : 'HTML') :
        state.pane === 'font' ? state.fontFormat : OFFICE_FORMATS[state.ext] ? OFFICE_FORMATS[state.ext] :
        state.pane === 'model' ? MODEL_FORMATS[state.ext] : state.pane === 'program' ? state.programKind :
        state.pane === 'archive' ? ARCHIVE_FORMATS[state.ext] || 'Archive' :
        state.pane === 'binary' ? state.binaryKind :
        state.pane === 'material' ? 'Material library' :
        state.ext === 'luau' ? 'Luau' : LANGUAGE_NAMES[mode.name] || mode.caption;
}

let flashTimer = 0;
function flash(text) {
    $('st-flash').textContent = text;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { $('st-flash').textContent = ''; }, 4000);
}

function setRaw(raw) {
    if (!hasRawView() || raw === state.raw || !state.loadedId) return;
    state.raw = raw;
    store.set('raw.' + state.kind, raw ? '1' : '0');
    if (stale) showAnew(stale);   // the file has changed since it was handed over (see watchFile): as it is now
    else render();
}

function setWrap(wrap) {
    state.wrap = wrap;
    store.set('wrap', wrap ? '1' : '0');
    editor.session.setUseWrapMode(wrap);
    updateStatus();
}

// A click on a button of the status bar does not take the focus from the view: its keys go on working.
$('status').addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
$('st-table').addEventListener('click', () => setJsonTable(true));
$('st-formatted').addEventListener('click', () => state.kind === 'json' ? setJsonTable(false) : setRaw(false));
$('st-raw').addEventListener('click', () => setRaw(true));
$('st-wrap').addEventListener('click', () => setWrap(!state.wrap));
$('st-checker').addEventListener('click', () => setChecker(!state.checker));
$('st-autoplay').addEventListener('click', () => setAutoplay(!state.autoplay));
for (const button of $('st-binary').children) button.addEventListener('click', () => setBinaryAll(button.dataset.all === '1'));
// --- menus of the status bar ----------------------------------------------------------
// Where there are several things to choose from, a button of the status bar opens a list
// upwards. entries() gives [{ label, on, pick, stay }]: `on` gets a tick, `stay` keeps the list
// open after the click (for things that are switched on and off).
let menuOwner = null;
function closeMenu() {
    $('st-menu').hidden = true;
    menuOwner = null;
}
function openMenu(button, entries) {
    const menu = $('st-menu');
    if (menuOwner === button) return closeMenu();
    menuOwner = button;
    const fill = () => menu.replaceChildren(...entries().map(entry => {
        const item = Object.assign(document.createElement('div'), { textContent: entry.label, className: entry.on ? 'on' : '' });
        item.addEventListener('click', () => {
            if (!entry.stay) closeMenu();
            entry.pick();
            if (entry.stay && menuOwner === button) fill();
        });
        return item;
    }));
    fill();
    menu.hidden = false;
    const at = button.getBoundingClientRect();
    menu.style.bottom = (window.innerHeight - at.top) + 'px';
    menu.style.left = Math.max(0, Math.min(at.left, window.innerWidth - menu.offsetWidth)) + 'px';
    const current = menu.querySelector('.on');
    if (current) current.scrollIntoView({ block: 'nearest' });
}
window.addEventListener('pointerdown', e => { if (menuOwner && !e.target.closest('#st-menu') && !menuOwner.contains(e.target)) closeMenu(); }, true);
window.addEventListener('blur', closeMenu);

const FOLDER_VIEWS = { contents: 'Contents', extension: 'Extensions' };
$('st-folder').addEventListener('click', e => openMenu(e.currentTarget, () => Object.keys(FOLDER_VIEWS).map(by => ({ label: FOLDER_VIEWS[by], on: state.folderBy === by, pick: () => setFolderBy(by) }))));
const SCALE_NAMES = { zoom: 'Zoom', fit: 'Fit', fill: 'Fill' };
$('st-scale').addEventListener('click', e => openMenu(e.currentTarget, () => Object.keys(SCALE_NAMES).map(scale => ({ label: SCALE_NAMES[scale], on: state.scaleChosen === scale, pick: () => setScale(scale) }))));
const SMOOTH_NAMES = { auto: 'Auto', nearest: 'Nearest', bilinear: 'Bilinear', bicubic: 'Bicubic' };
$('st-smooth').addEventListener('click', e => openMenu(e.currentTarget, () => Object.keys(SMOOTH_NAMES).map(smooth => ({ label: SMOOTH_NAMES[smooth], on: state.smooth === smooth, pick: () => setSmooth(smooth) }))));
$('st-shape').addEventListener('click', e => openMenu(e.currentTarget, () => Object.keys(MATERIAL_SHAPES).map(shape => ({ label: MATERIAL_SHAPES[shape], on: state.materialShape === shape, pick: () => setMaterialShape(shape) }))));
$('st-model').addEventListener('click', e => openMenu(e.currentTarget, () => model ? model.modes.map(mode => ({ label: modeName(mode), on: mode === state.modelMode, pick: () => setModelMode(mode) })) : []));
// The camera: turning about the model, or flying through it.
$('st-fly').addEventListener('click', e => openMenu(e.currentTarget, () => !model ? [] : [...[false, true].map(fly => ({ label: fly ? 'Fly' : 'Orbit', on: model.flying() === fly, pick: () => {
    model.setFly(fly);
    store.set('model.fly', fly ? '1' : '0');
    updateStatus();
} })), { label: 'Recenter', pick: () => model.home() }]));
// What is drawn besides the model, and of a rigged one.
$('st-show').addEventListener('click', e => openMenu(e.currentTarget, () => !model ? [] : [
    { label: `Grid (${model.gridStep})`, on: state.showGrid, stay: true, pick: () => setModelGuides(!state.showGrid, state.showAxes) },
    { label: 'Axes', on: state.showAxes, stay: true, pick: () => setModelGuides(state.showGrid, !state.showAxes) },
    ...(model.labels ? [{ label: 'Names', on: state.showNames, stay: true, pick: () => setModelNames(!state.showNames) }] : []),
    ...(model.skeleton ? [{ label: 'Skeleton', on: state.showSkeleton, stay: true, pick: () => setModelParts(!state.showSkeleton, state.showSkin || state.showSkeleton) }] : []),   // without its skeleton, the skin at least
    ...(model.hasSkin ? [{ label: 'Skin', on: state.showSkin, stay: true, pick: () => setModelParts(state.showSkeleton || state.showSkin, !state.showSkin) }] : []),   // without its skin, the skeleton at least
]));
// The models of a block file, with entries for all of them: side by side, or each in its place.
$('st-item').addEventListener('click', e => openMenu(e.currentTarget, () => {
    if (!model) return [];
    const choose = index => () => {
        if (index === blockPick.index) return;
        blockPick.index = index;
        render();
    };
    return [...(model.allItems && model.items.length > 1 ? [
        { label: 'All in a row', on: blockPick.index === -1, pick: choose(-1) },
        { label: 'All in place', on: blockPick.index === -2, pick: choose(-2) }] : []),
        ...model.items.map((name, index) => ({ label: name, on: index === blockPick.index, pick: choose(index) }))];
}));
$('st-play').addEventListener('click', () => setModelPlaying(!model.playing));
$('st-clip').addEventListener('click', e => openMenu(e.currentTarget, () => model ? model.clips.map((clip, index) => ({ label: clip.name || `Animation ${index + 1}`, on: index === model.clip, pick: () => setModelClip(index) })) : []));
$('st-zoom').addEventListener('click', homeImage);

// --- scrolling, searching, copying (Lister commands) -------------------------

// The element that scrolls in the current pane (the editor scrolls by itself).
const scroller = () => ['preview', 'image', 'tiles', 'office', 'font', 'media', 'program', 'binary', 'material'].includes(state.pane) ? $(state.pane) :
    ['table', 'folder', 'archive'].includes(state.pane) ? $(state.pane).querySelector('.tabulator-tableholder') : null;

function reportPercent() {
    let percent = 100;
    if (state.pane === 'editor') {
        const r = editor.renderer, max = r.layerConfig.maxHeight - r.$size.scrollerHeight;
        if (max > 0) percent = r.getScrollTop() / max * 100;
    } else {
        const el = scroller();
        if (el && el.scrollHeight > el.clientHeight) percent = el.scrollTop / (el.scrollHeight - el.clientHeight) * 100;
    }
    percent = Math.max(0, Math.min(100, Math.round(percent)));
    if (percent !== lastPercent) post('percent:' + (lastPercent = percent));
}
$('main').addEventListener('scroll', reportPercent, true);   // from whatever scrolls in a view

function setPercent(percent) {
    if (state.pane === 'editor') {
        const r = editor.renderer;
        r.scrollToY((r.layerConfig.maxHeight - r.$size.scrollerHeight) * percent / 100);
    } else {
        const el = scroller();
        if (el) el.scrollTop = (el.scrollHeight - el.clientHeight) * percent / 100;
    }
}

function searchTable(msg, grid = table, field = '') {
    const escaped = msg.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(msg.wholeWords ? `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])` : escaped, msg.matchCase ? 'u' : 'iu');
    const rows = grid.getRows('active');
    const step = msg.backwards ? -1 : 1;
    let i = msg.first ? (msg.backwards ? rows.length - 1 : 0) : tableHit + step;
    for (let tries = 0; tries < rows.length; tries++, i += step) {
        i = (i + rows.length) % rows.length;
        // (In all cells of the row: they are the fields that begin with c. What else a row has says what it is like.)
        if (!(field ? pattern.test(rows[i].getData()[field]) : Object.entries(rows[i].getData()).some(([name, cell]) => name[0] === 'c' && cell != null && pattern.test(cell)))) continue;
        tableHit = i;
        grid.deselectRow();
        rows[i].select();
        grid.scrollToRow(rows[i], 'center', false);
        return true;
    }
    return false;
}

function search(msg) {
    let found;
    if (state.pane === 'editor') {
        if (msg.first) editor.selection.moveTo(editor.getFirstVisibleRow(), 0);
        found = editor.find(msg.text, { backwards: msg.backwards, caseSensitive: msg.matchCase, wholeWord: msg.wholeWords, regExp: false, wrap: true, skipCurrent: !msg.first });
    } else if (state.pane === 'binary') {
        return void findInBinary(msg.text, msg);   // says itself what it found
    } else if (state.pane === 'folder' && folderTable) {   // by name, in all of the list (only the rows in view are on the page)
        found = searchTable(msg, folderTable, state.folderBy === 'extension' ? 'ext' : 'name');
    } else if (state.pane === 'archive' && archiveTable) {
        found = searchTable(msg, archiveTable, 'name');
    } else if (state.pane === 'table' && table) {
        found = searchTable(msg);
    } else {
        if (msg.first) getSelection().removeAllRanges();
        // The browser's search goes over the whole page: what it finds in the status bar does not count.
        for (let tries = 0; tries < 30; tries++) {
            found = window.find(msg.text, msg.matchCase, msg.backwards, true, msg.wholeWords);
            if (!found || $(state.pane).contains(getSelection().anchorNode)) break;
            found = false;
        }
    }
    flash(found ? '' : `Not found: ${msg.text}`);
}

function selectedText() {
    return state.pane === 'editor' ? editor.getCopyText() : String(getSelection());
}

function selectAll() {
    if (state.pane === 'editor') editor.selectAll();
    else if (state.pane === 'preview') getSelection().selectAllChildren($('article'));
    else if (['office', 'font', 'program', 'binary', 'material'].includes(state.pane)) getSelection().selectAllChildren($(state.pane));
}

// --- keyboard and mouse ------------------------------------------------------

// Keys this page uses itself; every other key belongs to Total Commander (N/P for the
// next/previous file, 1-8 for the view mode, Esc, F7 to search, Tab, ...).
const OWN_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End']);
const OWN_CTRL_KEYS = new Set(['a', 'c', 'f', 'insert']);

window.addEventListener('keydown', e => {
    if (e.isComposing || e.altKey || ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return;
    if (e.target instanceof HTMLInputElement) return;   // typing in the editor's search box
    const key = e.key.toLowerCase();
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (menuOwner && key === 'escape') return closeMenu(), done();
    if (state.pane === 'media' && !e.ctrlKey && mediaKey(key)) return done();   // play / pause, seek, volume
    if (state.pane === 'model' && model && !e.ctrlKey && model.flyKey(key, true, e.shiftKey)) return done();   // flying: W A S D, Q, E, arrows
    if (state.pane === 'model' && model && key === 'home') return model.home(), done();   // back to the first view
    if (state.pane === 'model' && model && model.mixer && key === ' ' && !e.ctrlKey) return setModelPlaying(!model.playing), done();
    const image = state.pane === 'image' || state.pane === 'tiles';   // there, zooming is about the picture, and + and - need no Ctrl
    if ((e.ctrlKey || image) && (key === '=' || key === '+')) return (image ? zoomImage(1) : zoom(1)), done();
    if ((e.ctrlKey || image) && key === '-') return (image ? zoomImage(-1) : zoom(-1)), done();
    if (e.ctrlKey && key === '0') return (image ? homeImage() : zoom(0)), done();
    if (e.ctrlKey && key === 'r') return setRaw(!state.raw), done();
    if (e.ctrlKey && key === 'f' && state.pane === 'binary') return ($('st-find').hidden = false), $('st-find').select(), done();
    if (OWN_KEYS.has(e.key) || (e.ctrlKey && OWN_CTRL_KEYS.has(key))) return;   // also Ctrl+Home, Ctrl+End
    post('key:' + e.keyCode);
    done();
}, true);

window.addEventListener('keyup', e => { if (model) model.flyKey(e.key.toLowerCase(), false, e.shiftKey); }, true);
window.addEventListener('blur', () => { if (model) for (const key of ['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']) model.flyKey(key, false, false); });
window.addEventListener('wheel', e => {
    // Sideways in a table: moved here, header and cells in one step. (Left to the browser, the
    // cells move at once and the header only when the page hears of it, a moment behind.)
    const holder = !e.ctrlKey && e.target.closest && e.target.closest('.tabulator-tableholder');
    const sideways = holder ? e.deltaX || (e.shiftKey ? e.deltaY : 0) : 0;
    if (sideways) {
        e.preventDefault();
        holder.scrollLeft += e.deltaMode ? sideways * 40 : sideways;
        const header = holder.parentNode.querySelector('.tabulator-header-contents');
        if (header) header.scrollLeft = holder.scrollLeft;
        return;
    }
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (state.pane === 'image' || state.pane === 'tiles') zoomImage(e.deltaY < 0 ? 1 : -1, e.clientX, e.clientY);
    else zoom(e.deltaY < 0 ? 1 : -1);
}, { capture: true, passive: false });

// --- messages from the plugin ------------------------------------------------

const handlers = {
    init(msg) {
        Object.assign(settings, msg);
        syncStatusColors();
        editor.setTheme('ace/theme/' + settings.theme);
        syncTheme();   // for a theme that is already loaded; a new one calls it when it arrives
        applyFont();
    },
    load,
    select,
    thumbnail,
    clear,
    error(msg) { state.id = state.loadedId = 0; renders++; showMessage(msg.text); updateStatus(); },
    params(msg) {   // Lister options changed (W toggles word wrap, F fit to window)
        if (msg.wrap !== hostWrap) setWrap(hostWrap = msg.wrap);
        if (msg.fit !== hostFit && (hostFit = msg.fit, state.pane === 'image' || state.pane === 'tiles')) setScale(msg.fit ? 'fit' : 'zoom');
    },
    search,
    copy() { const text = selectedText(); if (text) post('copy:' + text); },
    selectAll,
    size(msg) { hostHeight = msg.height; syncPixel(); },
    percent(msg) { setPercent(msg.value); },
};

window.tcv = { state, editor, modeForFile, markdownHtml, markdownAnchors, modelThumbnail, csvRows, iconFile, fileMasks, FILE_ICONS, FILE_SIGNS, get table() { return table; }, get model() { return model; }, get tiles() { return tiles; } };   // for the test harness and the dev tools
if (webview) {
    webview.addEventListener('message', e => handlers[e.data.type] && handlers[e.data.type](e.data));
    post('ready');
}
})();
