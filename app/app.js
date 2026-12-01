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
const FORMATTED = { markdown: 'Preview', table: 'Table', json: 'Formatted' };
const kindOf = ext =>
    /^(md|markdown|mdown|mkd)$/.test(ext) ? 'markdown' :
    /^(csv|tsv)$/.test(ext) ? 'table' :
    /^(json|jsonc|json5)$/.test(ext) ? 'json' : 'code';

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

const settings = { theme: 'monokai', fontFamily: 'Consolas', fontSize: 10, acp: 1252, background: '', backgroundAuto: false, dark: true, statusBackground: '', statusForeground: '' };
const state = {
    id: 0,           // id of the latest load request (0: nothing to show)
    loadedId: 0,     // id of the request that is on screen
    path: '', name: '', ext: '', kind: 'code',
    text: '', encoding: '', eol: '', size: 0,
    raw: false,      // show the raw text of a kind that has a formatted view
    wrap: false,
    pane: '',        // editor | preview | table | message
    info: '',
};
let hostWrap = false;    // word wrap as last set in Total Commander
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
    if (table && state.loadedId) render();   // the table's column widths depend on the font
}

function zoom(step) {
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

async function showMarkdown() {
    const turn = renders;
    await Promise.all(['vendor/marked/marked.umd.js', 'vendor/dompurify/purify.min.js', 'vendor/ace/ext-static_highlight.js'].map(loadScript));
    if (turn !== renders) return;
    if (!showMarkdown.hooked) {
        showMarkdown.hooked = true;
        DOMPurify.addHook('afterSanitizeAttributes', node => {
            if (node.nodeName === 'IMG' && node.hasAttribute('src')) node.setAttribute('src', resolveReference(node.getAttribute('src')));
        });
    }
    // Scripts and event handlers in the file are removed here (and could not run anyway, see the CSP).
    const html = DOMPurify.sanitize(marked.parse(state.text, { gfm: true }), { FORBID_TAGS: ['style', 'form'], SANITIZE_NAMED_PROPS: true });
    const article = $('article');
    article.innerHTML = html;
    const seen = {};
    for (const heading of article.querySelectorAll('h1,h2,h3,h4,h5,h6')) {   // anchors for #links, as on GitHub
        let slug = heading.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s+/g, '-');
        const n = seen[slug] = (seen[slug] ?? -1) + 1;
        if (!heading.id) heading.id = 'user-content-' + slug + (n ? '-' + n : '');
    }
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

const escapeHtml = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function closeTable() {
    if (table) table.destroy();
    table = null;
    tableHit = -1;
}

async function showTable() {
    const turn = renders;
    await Promise.all(['vendor/papaparse/papaparse.min.js', 'vendor/tabulator/tabulator.min.js'].map(loadScript));
    if (turn !== renders) return;
    const rows = Papa.parse(state.text, { delimiter: state.ext === 'tsv' ? '\t' : '', skipEmptyLines: 'greedy' }).data;
    const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
    if (!width) throw new Error('no data');
    // The first row is taken as the header unless it looks like data.
    const hasHeader = rows.length > 1 && rows[0].every(cell => cell.trim() !== '' && isNaN(cell));
    const titles = hasHeader ? rows.shift() : [];
    // One pass over the data: the records for Tabulator, and per column the longest value (for the
    // column width; Tabulator itself would only measure the rows on screen) and whether it is numeric.
    const longest = new Array(width).fill(0), numbers = new Array(width).fill(0), texts = new Array(width).fill(0);
    const data = rows.map(row => {
        const record = {};
        for (let i = 0; i < row.length; i++) {
            const cell = record['c' + i] = row[i];
            if (cell.length > longest[i]) longest[i] = cell.length;
            if (cell.trim() !== '') isNaN(cell) ? texts[i]++ : numbers[i]++;
        }
        return record;
    });
    const probe = document.body.appendChild(document.createElement('span'));
    probe.style.cssText = 'position:absolute;visibility:hidden;font:var(--font-px) var(--mono)';
    probe.textContent = '0'.repeat(100);
    const charWidth = probe.getBoundingClientRect().width / 100;
    probe.remove();
    const widthFor = chars => Math.ceil(Math.min(chars, 60) * charWidth) + 18;
    const columns = [{ title: '', field: '#', formatter: 'rownum', hozAlign: 'right', headerSort: false, frozen: true, resizable: false, cssClass: 'rownum', width: widthFor(String(rows.length).length + 1) }];
    for (let i = 0; i < width; i++) {
        const numeric = numbers[i] > 0 && !texts[i];
        const title = titles[i] || `Column ${i + 1}`;
        columns.push({ title: escapeHtml(title), field: 'c' + i, hozAlign: numeric ? 'right' : 'left', sorter: numeric ? 'number' : 'string', width: widthFor(Math.max(longest[i], title.length + 5)) });
    }
    state.info = `${plural(rows.length, 'row')} × ${plural(width, 'column')}`;
    closeTable();
    show('table');   // Tabulator measures its container, so that has to be visible first
    table = new Tabulator($('grid'), {
        data, columns,
        height: '100%',
        layout: 'fitData',
        columnDefaults: { headerSortTristate: true },
        selectableRows: 1,
        placeholder: 'No rows',
    });
    table.on('scrollVertical', () => reportPercent());
}

// --- JSON --------------------------------------------------------------------

// Re-indents JSON by moving whitespace only, so numbers, key order, duplicate keys and
// comments stay exactly as they are in the file (and broken JSON still gets shown).
function formatJson(src) {
    const out = [];
    const n = src.length;
    let depth = 0, i = 0;
    const newline = () => out.push('\n', '  '.repeat(depth));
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
    state.pane = pane;
    for (const id of ['editor', 'preview', 'table', 'message']) $(id).hidden = id !== pane;
    if (pane !== 'table') closeTable();
    if (pane !== 'preview') $('article').innerHTML = '';
    if (pane === 'editor') editor.focus();
    if (pane === 'preview') $('preview').focus({ preventScroll: true });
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

async function render() {
    const turn = ++renders;
    const formatted = state.kind in FORMATTED && !state.raw;
    const mode = state.kind === 'json' ? `ace/mode/${state.ext === 'json' ? 'json' : 'json5'}` : modeForFile(state.name, state.ext);
    try {
        if (formatted && state.kind === 'markdown') await showMarkdown();
        else if (formatted && state.kind === 'table') await showTable();
        else await showEditor(formatted ? formatJson(state.text) : state.text, mode);
    } catch (e) {   // the formatted view failed: the raw text always works
        post('log:' + state.name + ': ' + (e && e.stack || e));
        if (turn === renders) await showEditor(state.text, mode);
    }
    if (turn === renders) updateStatus();
}

async function load(msg) {
    const id = state.id = msg.id;
    renders++;
    const t0 = performance.now();
    let buffer;
    try {
        const response = await fetch(fileUrl(msg.path) + '?' + id, { cache: 'no-store' });
        if (!response.ok) throw new Error(response.status);
        buffer = await response.arrayBuffer();
    } catch (e) {
        if (id === state.id) {
            showMessage('Cannot read ' + msg.path.split('\\').pop());
            updateStatus();
        }
        return;
    }
    if (id !== state.id) return;   // another file was requested meanwhile
    state.path = msg.path;
    state.name = msg.path.split('\\').pop();
    state.ext = (/\.([^.]+)$/.exec(state.name) || ['', ''])[1].toLowerCase();
    state.kind = kindOf(state.ext);
    state.size = buffer.byteLength;
    Object.assign(state, decode(buffer));
    state.eol = state.text.includes('\r\n') ? 'CRLF' : state.text.includes('\r') ? 'CR' : 'LF';
    state.raw = store.get('raw.' + state.kind) === '1';
    hostWrap = msg.wrap;
    state.wrap = (store.get('wrap') ?? (msg.wrap ? '1' : '0')) === '1';
    await render();
    if (id !== state.id) return;
    state.loadedId = id;
    post(`log:#${id} ${state.name} shown in ${Math.round(performance.now() - t0)} ms`);
}

function clear() {
    state.id = state.loadedId = 0;
    renders++;
    state.text = state.path = '';
    showMessage('');
    const old = editor.session;
    editor.setSession(ace.createEditSession('', 'ace/mode/text'));
    old.destroy();
    updateStatus();
}

// --- status bar --------------------------------------------------------------

const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
const LANGUAGE_NAMES = { text: 'Plain Text', powershell: 'PowerShell', batchfile: 'Batch File', c_cpp: 'C++', golang: 'Go', sh: 'Shell Script', typescript: 'TypeScript', toml: 'TOML' };
const formatSize = n => n < 1024 ? `${n} bytes` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;

function updateStatus() {
    const file = state.id && state.pane !== 'message';
    const hasFormatted = file && state.kind in FORMATTED;
    $('st-info').textContent = file ? [state.info, formatSize(state.size)].filter(Boolean).join(', ') : '';
    $('st-view').hidden = !hasFormatted;
    $('st-formatted').textContent = FORMATTED[state.kind] || '';
    $('st-formatted').classList.toggle('on', !state.raw);
    $('st-raw').classList.toggle('on', state.raw);
    $('st-wrap').hidden = state.pane !== 'editor';
    $('st-wrap').classList.toggle('on', state.wrap);
    $('st-enc').textContent = file ? state.encoding : '';
    $('st-eol').textContent = file ? state.eol : '';
    const mode = state.kind === 'json' ? modelist.modesByName.json : modelist.modesByName[MODE_BY_EXT[state.ext]] || modelist.getModeForPath(state.name);
    $('st-lang').textContent = !file ? '' : state.ext === 'luau' ? 'Luau' : LANGUAGE_NAMES[mode.name] || mode.caption;
}

let flashTimer = 0;
function flash(text) {
    $('st-flash').textContent = text;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { $('st-flash').textContent = ''; }, 4000);
}

function setRaw(raw) {
    if (!(state.kind in FORMATTED) || raw === state.raw || !state.loadedId) return;
    state.raw = raw;
    store.set('raw.' + state.kind, raw ? '1' : '0');
    render();
}

function setWrap(wrap) {
    state.wrap = wrap;
    store.set('wrap', wrap ? '1' : '0');
    editor.session.setUseWrapMode(wrap);
    updateStatus();
}

$('st-formatted').addEventListener('click', () => setRaw(false));
$('st-raw').addEventListener('click', () => setRaw(true));
$('st-wrap').addEventListener('click', () => setWrap(!state.wrap));

// --- scrolling, searching, copying (Lister commands) -------------------------

// The element that scrolls in the current pane (the editor scrolls by itself).
const scroller = () => state.pane === 'preview' ? $('preview') : state.pane === 'table' ? $('table').querySelector('.tabulator-tableholder') : null;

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
$('preview').addEventListener('scroll', reportPercent);

function setPercent(percent) {
    if (state.pane === 'editor') {
        const r = editor.renderer;
        r.scrollToY((r.layerConfig.maxHeight - r.$size.scrollerHeight) * percent / 100);
    } else {
        const el = scroller();
        if (el) el.scrollTop = (el.scrollHeight - el.clientHeight) * percent / 100;
    }
}

function searchTable(msg) {
    const escaped = msg.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(msg.wholeWords ? `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])` : escaped, msg.matchCase ? 'u' : 'iu');
    const rows = table.getRows('active');
    const step = msg.backwards ? -1 : 1;
    let i = msg.first ? (msg.backwards ? rows.length - 1 : 0) : tableHit + step;
    for (let tries = 0; tries < rows.length; tries++, i += step) {
        i = (i + rows.length) % rows.length;
        if (!Object.values(rows[i].getData()).some(cell => pattern.test(cell))) continue;
        tableHit = i;
        table.deselectRow();
        rows[i].select();
        table.scrollToRow(rows[i], 'center', false);
        return true;
    }
    return false;
}

function search(msg) {
    let found;
    if (state.pane === 'editor') {
        if (msg.first) editor.selection.moveTo(editor.getFirstVisibleRow(), 0);
        found = editor.find(msg.text, { backwards: msg.backwards, caseSensitive: msg.matchCase, wholeWord: msg.wholeWords, regExp: false, wrap: true, skipCurrent: !msg.first });
    } else if (state.pane === 'table' && table) {
        found = searchTable(msg);
    } else {
        if (msg.first) getSelection().removeAllRanges();
        found = window.find(msg.text, msg.matchCase, msg.backwards, true, msg.wholeWords);
    }
    flash(found ? '' : `Not found: ${msg.text}`);
}

function selectedText() {
    return state.pane === 'editor' ? editor.getCopyText() : String(getSelection());
}

function selectAll() {
    if (state.pane === 'editor') editor.selectAll();
    else if (state.pane === 'preview') getSelection().selectAllChildren($('article'));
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
    if (e.ctrlKey && (key === '=' || key === '+')) return zoom(1), done();
    if (e.ctrlKey && key === '-') return zoom(-1), done();
    if (e.ctrlKey && key === '0') return zoom(0), done();
    if (e.ctrlKey && key === 'r') return setRaw(!state.raw), done();
    if (e.ctrlKey ? OWN_CTRL_KEYS.has(key) : OWN_KEYS.has(e.key)) return;
    post('key:' + e.keyCode);
    done();
}, true);

window.addEventListener('wheel', e => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoom(e.deltaY < 0 ? 1 : -1);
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
    clear,
    error(msg) { state.id = state.loadedId = 0; renders++; showMessage(msg.text); updateStatus(); },
    params(msg) {   // Lister options changed (e.g. W toggles word wrap)
        if (msg.wrap !== hostWrap) setWrap(hostWrap = msg.wrap);
    },
    search,
    copy() { const text = selectedText(); if (text) post('copy:' + text); },
    selectAll,
    size(msg) { hostHeight = msg.height; syncPixel(); },
    percent(msg) { setPercent(msg.value); },
};

window.tcv = { state, editor, modeForFile, get table() { return table; } };   // for the test harness and the dev tools
if (webview) {
    webview.addEventListener('message', e => handlers[e.data.type] && handlers[e.data.type](e.data));
    post('ready');
}
})();
