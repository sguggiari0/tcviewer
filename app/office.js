// Readers for office documents, loaded when one is to be shown. They turn a file into
//
//   { pages: [element, ...], info }             Word, OpenDocument Text, RTF: one long page;
//                                               PowerPoint: one element per slide
//   { sheets: [{ name, rows }], info }          Excel, OpenDocument Spreadsheet: rows of cell texts
//
// These are previews, not renditions: text, basic formatting, lists, tables and pictures are
// shown; page layout, headers and footers, charts, shapes and the like are not. Everything is
// built with DOM methods from the text in the file, so nothing in a file can become markup.
'use strict';
window.tcvOffice = (() => {

// --- zip (the container of all formats but RTF) --------------------------------

// The entries of a zip file. Deflate is done by the browser; Zip64 is not supported.
function unzip(buffer) {
    const view = new DataView(buffer), bytes = new Uint8Array(buffer), entries = new Map();
    let end = buffer.byteLength - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('not a zip file');
    let at = view.getUint32(end + 16, true);
    for (let n = view.getUint16(end + 10, true); n > 0 && at + 46 <= buffer.byteLength && view.getUint32(at, true) === 0x02014b50; n--) {
        const nameLength = view.getUint16(at + 28, true);
        const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
        entries.set(name, { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), header: view.getUint32(at + 42, true) });
        at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
    const read = async name => {
        const entry = entries.get(name);
        if (!entry) return null;
        const start = entry.header + 30 + view.getUint16(entry.header + 26, true) + view.getUint16(entry.header + 28, true);
        const data = bytes.subarray(start, start + entry.size);
        if (entry.method === 0) return data;
        if (entry.method !== 8) throw new Error('unsupported compression in the file');
        return inflate(data, 'deflate-raw');
    };
    const xml = async name => {
        const data = await read(name);
        return data ? new DOMParser().parseFromString(new TextDecoder().decode(data), 'application/xml') : null;
    };
    return { names: [...entries.keys()], has: name => entries.has(name), read, xml };
}

// Unpacks deflated data, but no more than 512 MB of it: a small file can claim to hold any amount.
async function inflate(data, format) {
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream(format)).getReader(), pieces = [];
    let length = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > (512 << 20)) { reader.cancel(); throw new Error('the file unpacks to too much'); }
        pieces.push(value);
    }
    const whole = new Uint8Array(length);
    let at = 0;
    for (const piece of pieces) { whole.set(piece, at); at += piece.length; }
    return whole;
}

// --- XML helpers: elements and attributes by local name, whatever their prefix ---

const kids = (el, name) => el ? [...el.children].filter(child => !name || child.localName === name) : [];
const kid = (el, name) => el ? [...el.children].find(child => child.localName === name) || null : null;
const path = (el, ...names) => names.reduce((at, name) => kid(at, name), el);
const all = (el, name) => el ? [...el.getElementsByTagName('*')].filter(node => node.localName === name) : [];
// The r:id (or r:embed) of an element: the name of one of the part's relationships.
const RELATIONSHIPS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rid = (el, name = 'id') => el ? el.getAttributeNS(RELATIONSHIPS, name) : null;
const attr = (el, name) => {
    if (el) for (const a of el.attributes) if (a.localName === name) return a.value;
    return null;
};
const element = (tag, style, text) => {
    const el = document.createElement(tag);
    if (style) Object.assign(el.style, style);
    if (text != null) el.textContent = text;
    return el;
};
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff' };

// What every reader has at hand: the zip, and pictures from it as blob: URLs (collected in
// `urls`, to be released when the document is closed).
function context(buffer, urls) {
    const zip = unzip(buffer);
    const picture = async name => {
        const type = TYPES[(/\.([^.\/]+)$/.exec(name) || [])[1]?.toLowerCase()];
        const data = type && await zip.read(name);
        if (!data) return null;
        const url = URL.createObjectURL(new Blob([data], { type }));
        urls.push(url);
        return url;
    };
    // The relationships of a part (word/document.xml -> word/_rels/document.xml.rels): id -> target.
    const relations = async part => {
        const folder = part.slice(0, part.lastIndexOf('/') + 1), map = {};
        for (const rel of kids((await zip.xml(`${folder}_rels/${part.slice(folder.length)}.rels`))?.documentElement, 'Relationship')) {
            const target = attr(rel, 'Target'), external = attr(rel, 'TargetMode') === 'External';
            map[attr(rel, 'Id')] = { type: (attr(rel, 'Type') || '').split('/').pop(), external,
                target: external ? target : resolve(target.startsWith('/') ? '' : folder, target.replace(/^\//, '')) };
        }
        return map;
    };
    return { zip, picture, relations };
}
function resolve(folder, target) {
    const parts = [];
    for (const part of (folder + target).split('/')) part === '..' ? parts.pop() : part !== '.' && parts.push(part);
    return parts.join('/');
}
const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li';
const countWords = pages => pages.flatMap(page => [...page.querySelectorAll(BLOCKS)]).filter(block => !block.querySelector(BLOCKS))
    .reduce((n, block) => n + (block.textContent.match(/\S+/g) || []).length, 0);
const words = n => `${n.toLocaleString('en-US')} word${n === 1 ? '' : 's'}`;
const webLink = href => /^(https?:|mailto:)/i.test(href || '') ? href : null;

// --- Word (docx) ------------------------------------------------------------------

const HIGHLIGHTS = { yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff', red: '#ff0000', darkBlue: '#000080',
    darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000', darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0', black: '#000000' };
const on = el => el && !['0', 'false', 'none'].includes(attr(el, 'val'));

// Run properties (w:rPr) as CSS.
function runStyle(rPr, css = {}) {
    for (const p of kids(rPr)) {
        const val = attr(p, 'val');
        if (p.localName === 'b') css.fontWeight = on(p) ? 'bold' : 'normal';
        else if (p.localName === 'i') css.fontStyle = on(p) ? 'italic' : 'normal';
        else if (p.localName === 'u') css.textDecoration = on(p) ? 'underline' : 'none';
        else if (p.localName === 'strike') css.textDecoration = on(p) ? 'line-through' : 'none';
        else if (p.localName === 'color' && /^[0-9a-f]{6}$/i.test(val)) css.color = '#' + val;
        else if (p.localName === 'sz' && val > 0) css.fontSize = val / 2 + 'pt';
        else if (p.localName === 'highlight' && HIGHLIGHTS[val]) css.backgroundColor = HIGHLIGHTS[val];
        else if (p.localName === 'vertAlign' && val !== 'baseline') Object.assign(css, { verticalAlign: val === 'superscript' ? 'super' : 'sub', fontSize: '0.75em' });
        else if (p.localName === 'rFonts' && attr(p, 'ascii')) css.fontFamily = `"${attr(p, 'ascii').replace(/["\\]/g, '')}", Calibri, sans-serif`;
        else if (p.localName === 'caps' && on(p)) css.textTransform = 'uppercase';
        else if (p.localName === 'smallCaps' && on(p)) css.fontVariant = 'small-caps';
        else if (p.localName === 'vanish' && on(p)) css.display = 'none';
    }
    return css;
}
// Paragraph properties (w:pPr) as CSS.
function paragraphStyle(pPr, css = {}) {
    const jc = attr(kid(pPr, 'jc'), 'val'), spacing = kid(pPr, 'spacing'), indent = kid(pPr, 'ind');
    if (jc) css.textAlign = { center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify' }[jc] || 'left';
    if (attr(spacing, 'before')) css.marginTop = attr(spacing, 'before') / 20 + 'pt';
    if (attr(spacing, 'after')) css.marginBottom = attr(spacing, 'after') / 20 + 'pt';
    const left = attr(indent, 'left') ?? attr(indent, 'start');
    if (left) css.marginLeft = left / 20 + 'pt';
    if (attr(indent, 'firstLine')) css.textIndent = attr(indent, 'firstLine') / 20 + 'pt';
    return css;
}

async function readDocx(buffer, urls) {
    const { zip, picture, relations } = context(buffer, urls);
    const part = Object.values(await relations('')).find(rel => rel.type === 'officeDocument')?.target || 'word/document.xml';
    const doc = await zip.xml(part);
    if (!doc || doc.documentElement.localName !== 'document') throw new Error('no document in the file');
    const rels = await relations(part), folder = part.slice(0, part.lastIndexOf('/') + 1);

    // Styles: what a paragraph or run looks like by its style (and the styles that is based on).
    const styleDoc = await zip.xml(folder + 'styles.xml'), styles = {};
    for (const style of kids(styleDoc?.documentElement, 'style')) styles[attr(style, 'styleId')] = style;
    const defaults = path(styleDoc?.documentElement, 'docDefaults');
    const resolved = {};
    const styleOf = id => {
        if (resolved[id]) return resolved[id];
        const style = styles[id], result = { run: {}, paragraph: {}, level: 0, list: null, numPr: null };
        if (!style) return result;
        const base = attr(kid(style, 'basedOn'), 'val');
        if (base && base !== id) {
            const parent = styleOf(base);
            Object.assign(result, { run: { ...parent.run }, paragraph: { ...parent.paragraph }, level: parent.level, list: parent.list, numPr: parent.numPr });
        }
        runStyle(kid(style, 'rPr'), result.run);
        paragraphStyle(kid(style, 'pPr'), result.paragraph);
        const name = (attr(kid(style, 'name'), 'val') || '').toLowerCase();
        const heading = /^heading (\d)$/.exec(name), outline = attr(path(style, 'pPr', 'outlineLvl'), 'val');
        if (heading) result.level = +heading[1];
        else if (outline != null && outline < 6) result.level = +outline + 1;
        if (name === 'title') result.level = -1;
        if (/^list bullet/.test(name)) result.list = 'bullet';
        if (/^list number/.test(name)) result.list = 'decimal';
        result.numPr = path(style, 'pPr', 'numPr') || result.numPr;
        return resolved[id] = result;
    };
    const defaultParagraph = Object.keys(styles).find(id => attr(styles[id], 'type') === 'paragraph' && attr(styles[id], 'default') === '1');

    // Numbering: whether a list (w:numId) at a level has bullets or numbers.
    const numbering = await zip.xml(folder + 'numbering.xml'), formats = {};
    const abstracts = Object.fromEntries(kids(numbering?.documentElement, 'abstractNum').map(a => [attr(a, 'abstractNumId'), a]));
    for (const num of kids(numbering?.documentElement, 'num'))
        formats[attr(num, 'numId')] = kids(abstracts[attr(kid(num, 'abstractNumId'), 'val')], 'lvl').map(lvl => attr(kid(lvl, 'numFmt'), 'val'));
    const listKind = numPr => {
        const id = attr(kid(numPr, 'numId'), 'val'), level = +attr(kid(numPr, 'ilvl'), 'val') || 0;
        if (!numPr || id === '0') return null;
        return { kind: (formats[id]?.[level] || 'bullet') === 'bullet' ? 'bullet' : 'decimal', level };
    };

    async function inline(node, into) {
        for (const child of kids(node)) {
            const name = child.localName;
            if (name === 'r') {
                const rPr = kid(child, 'rPr'), character = attr(kid(rPr, 'rStyle'), 'val');
                const span = element('span', runStyle(rPr, character ? { ...styleOf(character).run } : {}));
                for (const piece of kids(child)) {
                    if (piece.localName === 't') span.append(piece.textContent);
                    else if (piece.localName === 'tab') span.append('\t');
                    else if (piece.localName === 'br' || piece.localName === 'cr') span.append(attr(piece, 'type') === 'page' ? element('hr', null) : element('br'));
                    else if (piece.localName === 'noBreakHyphen') span.append('\u2011');
                    else if (piece.localName === 'sym') span.append(String.fromCharCode(parseInt(attr(piece, 'char'), 16) & 0x0FFF || 0x2022));
                    else if (piece.localName === 'drawing' || piece.localName === 'pict') {
                        for (const blip of [...all(piece, 'blip'), ...all(piece, 'imagedata')]) {
                            const url = await picture(rels[rid(blip, 'embed') || rid(blip)]?.target || '');
                            if (!url) continue;
                            const extent = all(piece, 'extent')[0], img = element('img');
                            img.src = url;
                            if (attr(extent, 'cx') > 0) img.style.width = attr(extent, 'cx') / 9525 + 'px';
                            span.append(img);
                        }
                    }
                }
                if (span.childNodes.length) into.append(span);
            } else if (name === 'hyperlink') {
                const link = element('a'), href = webLink(rels[rid(child)]?.external && rels[rid(child)].target);
                if (href) link.href = href;
                await inline(child, link);
                into.append(link);
            } else if (['smartTag', 'sdt', 'sdtContent', 'ins', 'fldSimple', 'customXml'].includes(name)) {
                await inline(child, into);
            }
        }
    }

    // Block content: paragraphs (headings, list items) and tables, of the body or of a table cell.
    async function blocks(node, into) {
        let list = null;   // the list being filled, its kind and level
        for (const child of kids(node)) {
            if (child.localName === 'sdt') {
                await blocks(kid(child, 'sdtContent'), into);
            } else if (child.localName === 'p') {
                const pPr = kid(child, 'pPr'), style = styleOf(attr(kid(pPr, 'pStyle'), 'val') || defaultParagraph);
                const numbered = listKind(kid(pPr, 'numPr')) || listKind(style.numPr) || (style.list ? { kind: style.list, level: 0 } : null);
                const item = numbered && !style.level;
                const tag = style.level === -1 ? 'h1' : style.level ? 'h' + Math.min(6, style.level) : item ? 'li' : 'p';
                const block = element(tag, paragraphStyle(pPr, { ...style.run, ...style.paragraph }));
                if (style.level === -1) block.className = 'title';
                await inline(child, block);
                if (item) {
                    block.style.marginLeft = numbered.level * 24 + 'px';
                    if (!list || list.kind !== numbered.kind) {
                        list = { kind: numbered.kind, el: element(numbered.kind === 'bullet' ? 'ul' : 'ol') };
                        into.append(list.el);
                    }
                    list.el.append(block);
                } else {
                    list = null;
                    if (!block.childNodes.length) block.append(element('br'));
                    into.append(block);
                }
            } else if (child.localName === 'tbl') {
                list = null;
                const table = element('table');
                for (const tr of kids(child, 'tr')) {
                    const row = table.insertRow();
                    for (const tc of kids(tr, 'tc')) {
                        const tcPr = kid(tc, 'tcPr');
                        if (kid(tcPr, 'vMerge') && attr(kid(tcPr, 'vMerge'), 'val') !== 'restart') {   // continues the cell above
                            const above = table.rows[row.rowIndex - 1]?.cells[row.cells.length];
                            if (above) above.rowSpan++;
                            if (above) continue;
                        }
                        const cell = row.insertCell(), shade = attr(kid(tcPr, 'shd'), 'fill');
                        cell.colSpan = +attr(kid(tcPr, 'gridSpan'), 'val') || 1;
                        if (/^[0-9a-f]{6}$/i.test(shade)) cell.style.backgroundColor = '#' + shade;
                        await blocks(tc, cell);
                    }
                }
                into.append(table);
            }
        }
    }

    const body = kid(doc.documentElement, 'body'), size = path(body, 'sectPr', 'pgSz'), margin = path(body, 'sectPr', 'pgMar');
    const page = element('div', runStyle(path(defaults, 'rPrDefault', 'rPr'), { fontFamily: 'Calibri, sans-serif', fontSize: '11pt' }));
    page.className = 'page';
    if (attr(size, 'w') > 0) page.style.width = attr(size, 'w') / 20 + 'pt';
    if (margin) page.style.padding = ['top', 'right', 'bottom', 'left'].map(side => (attr(margin, side) || 1440) / 20 + 'pt').join(' ');
    await blocks(body, page);
    return { pages: [page], info: words(countWords([page])) };
}

// --- OpenDocument Text (odt) -----------------------------------------------------------

async function readOdt(buffer, urls) {
    const { zip, picture } = context(buffer, urls);
    const content = await zip.xml('content.xml'), common = await zip.xml('styles.xml');
    const text = path(content?.documentElement, 'body', 'text');
    if (!text) throw new Error('no text document in the file');

    // Styles by name: the automatic ones of the content, and the named ones (Heading 1, ...).
    const styles = {}, lists = {};
    for (const root of [common?.documentElement, content.documentElement])
        for (const group of [kid(root, 'styles'), kid(root, 'automatic-styles')]) {
            for (const style of kids(group, 'style')) styles[attr(style, 'name')] = style;
            for (const style of kids(group, 'list-style')) lists[attr(style, 'name')] = style;
        }
    const cssOf = (name, seen = new Set()) => {
        const style = styles[name], css = {};
        if (!style || seen.has(name)) return css;
        seen.add(name);
        Object.assign(css, cssOf(attr(style, 'parent-style-name'), seen));
        const t = kid(style, 'text-properties'), p = kid(style, 'paragraph-properties');
        const set = (el, name, key, map = v => v) => { const v = attr(el, name); if (v != null) css[key] = map(v); };
        set(t, 'font-weight', 'fontWeight');
        set(t, 'font-style', 'fontStyle');
        set(t, 'color', 'color');
        set(t, 'font-size', 'fontSize');
        set(t, 'background-color', 'backgroundColor');
        set(t, 'font-name', 'fontFamily', v => `"${v.replace(/["\\]/g, '')}", sans-serif`);
        set(t, 'text-underline-style', 'textDecoration', v => v === 'none' ? 'none' : 'underline');
        if (attr(t, 'text-line-through-style') && attr(t, 'text-line-through-style') !== 'none') css.textDecoration = 'line-through';
        if (/^(super|sub)/.test(attr(t, 'text-position') || '')) Object.assign(css, { verticalAlign: attr(t, 'text-position').split(' ')[0], fontSize: '0.75em' });
        set(p, 'text-align', 'textAlign', v => ({ start: 'left', end: 'right' }[v] || v));
        set(p, 'margin-left', 'marginLeft');
        set(p, 'margin-top', 'marginTop');
        set(p, 'margin-bottom', 'marginBottom');
        set(p, 'text-indent', 'textIndent');
        set(p, 'background-color', 'backgroundColor');
        set(kid(style, 'table-cell-properties'), 'background-color', 'backgroundColor');
        return css;
    };
    // The style a named style is based on, by display name ("Title", "Heading 1").
    const isTitle = name => { for (let s = styles[name], n = 0; s && n < 9; s = styles[attr(s, 'parent-style-name')], n++) if (attr(s, 'name') === 'Title') return true; return false; };

    // A frame holds a picture or a text box.
    async function frame(node, into) {
        const url = await picture(attr(kid(node, 'image'), 'href') || '');
        if (url) {
            const img = element('img');
            img.src = url;
            if (/^[\d.]+(cm|mm|in|pt|px)$/.test(attr(node, 'width') || '')) img.style.width = attr(node, 'width');
            into.append(img);
        } else {
            for (const box of all(node, 'text-box')) await blocks(box, into);
        }
    }

    async function inline(node, into) {
        for (const child of node.childNodes) {
            if (child.nodeType === 3) { into.append(child.nodeValue); continue; }
            if (child.nodeType !== 1) continue;
            const name = child.localName;
            if (name === 'span') { const span = element('span', cssOf(attr(child, 'style-name'))); await inline(child, span); into.append(span); }
            else if (name === 'a') { const link = element('a'), href = webLink(attr(child, 'href')); if (href) link.href = href; await inline(child, link); into.append(link); }
            else if (name === 's') into.append(' '.repeat(Math.min(1000, +attr(child, 'c') || 1)));
            else if (name === 'tab') into.append('\t');
            else if (name === 'line-break') into.append(element('br'));
            else if (name === 'frame') await frame(child, into);
            else if (!['note', 'annotation', 'bookmark', 'bookmark-start', 'bookmark-end', 'soft-page-break'].includes(name)) await inline(child, into);
        }
    }

    async function blocks(node, into, listStyle) {
        for (const child of kids(node)) {
            const name = child.localName;
            if (name === 'h' || name === 'p') {
                const styleName = attr(child, 'style-name'), title = name === 'p' && isTitle(styleName);
                const block = element(title ? 'h1' : name === 'h' ? 'h' + Math.min(6, +attr(child, 'outline-level') || 1) : 'p', cssOf(styleName));
                if (title) block.className = 'title';
                await inline(child, block);
                if (!block.childNodes.length) block.append(element('br'));
                into.append(block);
            } else if (name === 'list') {
                const style = lists[attr(child, 'style-name')] || listStyle;
                const depth = (function levelOf(el, n) { return el.parentNode?.closest ? levelOf(el.parentNode, n + (el.localName === 'list' ? 1 : 0)) : n; })(child, 0);
                const level = kids(style).find(l => attr(l, 'level') === String(depth));
                const list = element(level?.localName === 'list-level-style-number' ? 'ol' : 'ul');
                for (const item of kids(child)) {
                    if (item.localName !== 'list-item' && item.localName !== 'list-header') continue;
                    const li = element('li');
                    await blocks(item, li, style);
                    list.append(li);
                }
                into.append(list);
            } else if (name === 'table') {
                const table = element('table');
                for (const tr of [...kids(kid(child, 'table-header-rows'), 'table-row'), ...kids(child, 'table-row'), ...kids(kid(child, 'table-rows'), 'table-row')]) {
                    const row = table.insertRow();
                    for (const tc of kids(tr, 'table-cell')) {
                        const cell = row.insertCell();
                        Object.assign(cell.style, cssOf(attr(tc, 'style-name')));
                        cell.colSpan = +attr(tc, 'number-columns-spanned') || 1;
                        cell.rowSpan = +attr(tc, 'number-rows-spanned') || 1;
                        await blocks(tc, cell);
                    }
                }
                into.append(table);
            } else if (['section', 'table-of-content', 'index-body', 'alphabetical-index', 'illustration-index', 'bibliography'].includes(name)) {
                await blocks(child, into, listStyle);
            } else if (name === 'frame') {
                await frame(child, into);
            }
        }
    }

    const layout = all(common?.documentElement, 'page-layout-properties')[0];
    const page = element('div', { fontFamily: '"Liberation Serif", "Times New Roman", serif', fontSize: '12pt' });
    page.className = 'page';
    const length = name => /^[\d.]+(cm|mm|in|pt)$/.test(attr(layout, name) || '') ? attr(layout, name) : null;
    if (length('page-width')) page.style.width = length('page-width');
    if (layout) page.style.padding = ['top', 'right', 'bottom', 'left'].map(side => length('margin-' + side) || '2cm').join(' ');
    Object.assign(page.style, cssOf('Standard'));
    await blocks(text, page);
    return { pages: [page], info: words(countWords([page])) };
}

// --- PowerPoint (pptx) ------------------------------------------------------------------

async function readPptx(buffer, urls) {
    const { zip, picture, relations } = context(buffer, urls);
    const presentationPart = Object.values(await relations('')).find(rel => rel.type === 'officeDocument')?.target || 'ppt/presentation.xml';
    const presentation = await zip.xml(presentationPart);
    if (!presentation) throw new Error('no presentation in the file');
    const presentationRels = await relations(presentationPart);
    const size = kid(presentation.documentElement, 'sldSz'), width = +attr(size, 'cx') || 9144000, height = +attr(size, 'cy') || 6858000;

    // Colours: given directly, or by their name in the theme.
    const theme = {}, parts = {};
    const load = async name => parts[name] || (parts[name] = { xml: await zip.xml(name), rels: await relations(name) });
    const themeColors = async rels => {
        const target = Object.values(rels).find(rel => rel.type === 'theme')?.target;
        if (!target || theme[target]) return theme[target] || {};
        const scheme = all((await zip.xml(target))?.documentElement, 'clrScheme')[0], colors = {};
        for (const entry of kids(scheme)) colors[entry.localName] = attr(kid(entry, 'srgbClr'), 'val') || attr(kid(entry, 'sysClr'), 'lastClr');
        Object.assign(colors, { tx1: colors.dk1, bg1: colors.lt1, tx2: colors.dk2, bg2: colors.lt2 });
        return theme[target] = colors;
    };
    const colorOf = (fill, colors) => {
        const rgb = attr(kid(fill, 'srgbClr'), 'val') || colors[attr(kid(fill, 'schemeClr'), 'val')] || attr(kid(fill, 'sysClr'), 'lastClr');
        return /^[0-9a-f]{6}$/i.test(rgb || '') ? '#' + rgb : null;
    };

    const slides = [];
    for (const id of kids(kid(presentation.documentElement, 'sldIdLst'), 'sldId')) {
        const slidePart = presentationRels[rid(id)]?.target;
        const slide = slidePart && await load(slidePart);
        if (!slide?.xml) continue;
        // A placeholder takes what the slide does not say from the layout, and that from the master.
        const layoutPart = Object.values(slide.rels).find(rel => rel.type === 'slideLayout')?.target, layout = layoutPart ? await load(layoutPart) : null;
        const masterPart = layout && Object.values(layout.rels).find(rel => rel.type === 'slideMaster')?.target, master = masterPart ? await load(masterPart) : null;
        const colors = master ? await themeColors(master.rels) : {};
        const placeholder = (source, ph) => {
            const type = attr(ph, 'type') || 'body', index = attr(ph, 'idx');
            const same = all(path(source?.xml.documentElement, 'cSld', 'spTree'), 'ph');
            const kindOf = t => ({ ctrTitle: 'title', subTitle: 'body' }[t] || t || 'body');
            const found = same.find(p => index != null && attr(p, 'idx') === index) || same.find(p => kindOf(attr(p, 'type')) === kindOf(type));
            return found ? found.parentNode.parentNode.parentNode : null;   // p:ph < p:nvPr < p:nvSpPr < p:sp
        };

        const box = element('div', { aspectRatio: `${width} / ${height}` });
        box.className = 'slide';
        const background = [slide, layout, master].map(source => colorOf(path(source?.xml.documentElement, 'cSld', 'bg', 'bgPr', 'solidFill'), colors)).find(Boolean);
        box.style.backgroundColor = background || '#ffffff';
        const frame = (xfrm, el) => {   // position and size, as shares of the slide
            const off = kid(xfrm, 'off'), ext = kid(xfrm, 'ext');
            if (!off || !ext) return false;
            Object.assign(el.style, { left: attr(off, 'x') / width * 100 + '%', top: attr(off, 'y') / height * 100 + '%',
                width: attr(ext, 'cx') / width * 100 + '%', height: attr(ext, 'cy') / height * 100 + '%' });
            if (attr(xfrm, 'rot')) el.style.transform = `rotate(${attr(xfrm, 'rot') / 60000}deg)`;
            return true;
        };
        // Font sizes are relative to the slide's width (cqw), so that a slide scales as a whole.
        const points = sz => sz / 100 * 12700 / width * 100 + 'cqw';

        const paragraphs = (txBody, into, chain, kind, bullets) => {
            const masterStyle = kid(path(master?.xml.documentElement, 'txStyles'), kind === 'title' ? 'titleStyle' : kind === 'body' ? 'bodyStyle' : 'otherStyle');
            for (const p of kids(txBody, 'p')) {
                const pPr = kid(p, 'pPr'), level = +attr(pPr, 'lvl') || 0;
                // The properties of this level: the paragraph's own, then the shape's, the layout's, the master's.
                const sources = [pPr, ...chain.map(sp => kid(path(sp, 'txBody', 'lstStyle'), `lvl${level + 1}pPr`)), kid(masterStyle, `lvl${level + 1}pPr`)].filter(Boolean);
                const first = (get) => { for (const s of sources) { const v = get(s); if (v != null) return v; } return null; };
                const align = first(s => attr(s, 'algn')), size = first(s => attr(kid(s, 'defRPr'), 'sz')) || (kind === 'title' ? 4400 : kind === 'body' ? 2800 : 1800);
                const bullet = bullets && first(s => kid(s, 'buNone') ? 'none' : kid(s, 'buChar') || kid(s, 'buAutoNum') ? 'bullet' : null) !== 'none';
                const defaultColor = first(s => colorOf(path(s, 'defRPr', 'solidFill'), colors));
                const line = element('p', { textAlign: { ctr: 'center', r: 'right', just: 'justify' }[align] || 'left', fontSize: points(size), marginLeft: level * 4 + '%' });
                if (defaultColor) line.style.color = defaultColor;
                if (bullet && p.textContent.trim()) line.className = 'bullet';
                for (const run of kids(p)) {
                    if (run.localName === 'br') { line.append(element('br')); continue; }
                    if (run.localName !== 'r' && run.localName !== 'fld') continue;
                    const rPr = kid(run, 'rPr'), span = element('span', null, kid(run, 't')?.textContent || '');
                    if (attr(rPr, 'sz')) span.style.fontSize = points(attr(rPr, 'sz'));
                    if (attr(rPr, 'b') === '1') span.style.fontWeight = 'bold';
                    if (attr(rPr, 'i') === '1') span.style.fontStyle = 'italic';
                    if (attr(rPr, 'u') && attr(rPr, 'u') !== 'none') span.style.textDecoration = 'underline';
                    const color = colorOf(kid(rPr, 'solidFill'), colors);
                    if (color) span.style.color = color;
                    line.append(span);
                }
                if (!line.childNodes.length) line.append(element('br'));
                into.append(line);
            }
        };

        const shapes = async (tree, into) => {
            for (const shape of kids(tree)) {
                const name = shape.localName;
                if (name === 'sp') {
                    const ph = path(shape, 'nvSpPr', 'nvPr', 'ph'), type = attr(ph, 'type');
                    if (['dt', 'ftr', 'sldNum', 'hdr'].includes(type)) continue;
                    const chain = [shape, ph && placeholder(layout, ph), ph && placeholder(master, ph)].filter(Boolean);
                    const kind = !ph ? 'other' : /title/i.test(type || '') && type !== 'subTitle' ? 'title' : 'body';
                    const el = element('div');
                    el.className = 'shape';
                    if (!chain.some(sp => frame(path(sp, 'spPr', 'xfrm'), el))) continue;
                    const fill = colorOf(path(shape, 'spPr', 'solidFill'), colors);
                    if (fill) el.style.backgroundColor = fill;
                    const anchor = chain.map(sp => attr(path(sp, 'txBody', 'bodyPr'), 'anchor')).find(Boolean) || (kind === 'title' ? 'ctr' : 't');
                    el.style.justifyContent = { ctr: 'center', b: 'flex-end' }[anchor] || 'flex-start';
                    paragraphs(kid(shape, 'txBody'), el, chain, kind, kind === 'body' && type !== 'subTitle');
                    if (type === 'ctrTitle' || type === 'subTitle') for (const p of el.children) if (!p.style.textAlign || p.style.textAlign === 'left') p.style.textAlign = 'center';
                    into.append(el);
                } else if (name === 'pic') {
                    const url = await picture(slide.rels[rid(path(shape, 'blipFill', 'blip'), 'embed')]?.target || '');
                    const img = element('img');
                    img.className = 'shape';
                    if (url && frame(path(shape, 'spPr', 'xfrm'), img)) { img.src = url; into.append(img); }
                } else if (name === 'graphicFrame') {
                    const tbl = all(shape, 'tbl')[0], el = element('div');
                    el.className = 'shape';
                    if (!tbl || !frame(kid(shape, 'xfrm'), el)) continue;
                    const table = element('table');
                    for (const tr of kids(tbl, 'tr')) {
                        const row = table.insertRow();
                        for (const tc of kids(tr, 'tc')) {
                            if (attr(tc, 'hMerge') === '1' || attr(tc, 'vMerge') === '1') continue;
                            const cell = row.insertCell();
                            cell.colSpan = +attr(tc, 'gridSpan') || 1;
                            cell.rowSpan = +attr(tc, 'rowSpan') || 1;
                            paragraphs(kid(tc, 'txBody'), cell, [], 'other');
                        }
                    }
                    el.append(table);
                    into.append(el);
                } else if (name === 'grpSp') {
                    await shapes(shape, into);   // drawn where its members say, which is right for an unscaled group
                }
            }
        };
        await shapes(path(slide.xml.documentElement, 'cSld', 'spTree'), box);
        slides.push(box);
    }
    return { pages: slides, info: `${slides.length.toLocaleString('en-US')} slide${slides.length === 1 ? '' : 's'}` };
}

// --- spreadsheets (xlsx, ods) ---------------------------------------------------------------

// Rows of different lengths, with empty ones at the end: as a rectangle without the empty margin.
function trimSheet(rows) {
    while (rows.length && rows[rows.length - 1].every(cell => cell === '')) rows.pop();
    const width = rows.reduce((max, row) => Math.max(max, row.findLastIndex(cell => cell !== '') + 1), 0);
    if (rows.length * width > 5e6) rows.length = Math.floor(5e6 / width);   // a sheet can claim any size: five million cells are shown
    return rows.map(row => Array.from({ length: width }, (_, i) => row[i] ?? ''));
}
const sheetInfo = sheets => `${sheets.length.toLocaleString('en-US')} sheet${sheets.length === 1 ? '' : 's'}`;

const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const BUILTIN_FORMATS = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 37: '#,##0', 38: '#,##0', 39: '#,##0.00', 40: '#,##0.00' };

async function readXlsx(buffer, urls) {
    const { zip, relations } = context(buffer, urls);
    const bookPart = Object.values(await relations('')).find(rel => rel.type === 'officeDocument')?.target || 'xl/workbook.xml';
    const book = await zip.xml(bookPart);
    if (!book) throw new Error('no workbook in the file');
    const rels = await relations(bookPart), folder = bookPart.slice(0, bookPart.lastIndexOf('/') + 1);
    const strings = kids((await zip.xml(folder + 'sharedStrings.xml'))?.documentElement, 'si')
        .map(si => all(si, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join(''));

    // Number formats by cell style: enough to tell dates, percentages and the number of decimals.
    const styleDoc = (await zip.xml(folder + 'styles.xml'))?.documentElement;
    const custom = Object.fromEntries(kids(kid(styleDoc, 'numFmts'), 'numFmt').map(f => [attr(f, 'numFmtId'), attr(f, 'formatCode')]));
    const formats = kids(kid(styleDoc, 'cellXfs'), 'xf').map(xf => {
        const id = +attr(xf, 'numFmtId') || 0, code = custom[id] || BUILTIN_FORMATS[id] || '';
        const plain = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '').split(';')[0];
        const date = DATE_FORMATS.has(id) || (!!custom[id] && /[dmyhs]/i.test(plain) && !/[0#]/.test(plain.replace(/s\.0+/i, '')));
        return { date, time: date && !/[dy]/i.test(plain) && /[hs]/i.test(plain), dateOnly: date && !/[hs]/i.test(plain) && id !== 22,
            percent: plain.includes('%'), decimals: /[0#]/.test(plain) && !/E\+/i.test(plain) ? (/\.([0#?]+)/.exec(plain) || ['', ''])[1].length : -1, grouped: plain.includes(',') };
    });
    const date1904 = ['1', 'true'].includes(attr(kid(book.documentElement, 'workbookPr'), 'date1904'));
    const two = n => String(n).padStart(2, '0');
    const formatNumber = (value, format) => {
        const n = Number(value);
        if (!isFinite(n) || value === '') return value;
        if (format?.date) {
            const d = new Date(Math.round((n - (date1904 ? -1462 : 0) - 25569) * 86400000));
            const day = `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
            const time = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}` + (d.getUTCSeconds() ? ':' + two(d.getUTCSeconds()) : '');
            return format.time ? time : format.dateOnly ? day : `${day} ${time}`;
        }
        if (format && format.decimals >= 0) {
            const text = (format.percent ? n * 100 : n).toLocaleString('en-US', { minimumFractionDigits: format.decimals, maximumFractionDigits: format.decimals, useGrouping: format.grouped });
            return text + (format.percent ? '%' : '');
        }
        return String(parseFloat(n.toPrecision(15)));   // without the noise of binary fractions
    };

    const sheets = [];
    for (const sheet of kids(kid(book.documentElement, 'sheets'), 'sheet')) {
        const target = rels[rid(sheet)]?.target;
        if (attr(sheet, 'state') === 'hidden' || attr(sheet, 'state') === 'veryHidden' || !target || !/worksheets\//.test(target)) continue;
        const rows = [];
        for (const row of kids(path((await zip.xml(target))?.documentElement, 'sheetData'), 'row')) {
            const number = +attr(row, 'r') || rows.length + 1;
            if (number > 1048576) continue;   // no sheet has more rows, or (below) more columns
            const cells = rows[number - 1] = [];
            let next = 0;
            for (const c of kids(row, 'c')) {
                const ref = /^([A-Z]+)/.exec(attr(c, 'r') || '');
                const column = ref ? [...ref[1]].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1 : next;
                if (column >= 16384) continue;
                next = column + 1;
                const type = attr(c, 't'), v = kid(c, 'v')?.textContent ?? '', formula = kid(c, 'f')?.textContent;
                cells[column] = type === 's' ? strings[+v] ?? '' : type === 'inlineStr' ? all(kid(c, 'is'), 't').map(t => t.textContent).join('') :
                    type === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : type === 'str' || type === 'e' ? v :
                    v === '' ? (formula ? '=' + formula : '') : formatNumber(v, formats[+attr(c, 's') || 0]);   // a formula never calculated has no value
            }
        }
        for (let i = 0; i < rows.length; i++) rows[i] = Array.from(rows[i] || [], cell => cell ?? '');
        sheets.push({ name: attr(sheet, 'name') || `Sheet ${sheets.length + 1}`, rows: trimSheet(rows) });
    }
    if (!sheets.length) throw new Error('no sheets in the file');
    return { sheets, info: sheetInfo(sheets) };
}

async function readOds(buffer, urls) {
    const { zip } = context(buffer, urls);
    const spreadsheet = path((await zip.xml('content.xml'))?.documentElement, 'body', 'spreadsheet');
    if (!spreadsheet) throw new Error('no spreadsheet in the file');
    const LIMIT = 100000;   // a sheet "ends" with a million repeated empty rows and 16,000 such columns
    const sheets = kids(spreadsheet, 'table').map(table => {
        const rows = [];
        let pendingRows = 0;
        for (const tr of [...kids(kid(table, 'table-header-rows'), 'table-row'), ...kids(table, 'table-row'), ...kids(kid(table, 'table-rows'), 'table-row')]) {
            const cells = [];
            let pending = 0;
            for (const tc of kids(tr)) {
                if (tc.localName !== 'table-cell' && tc.localName !== 'covered-table-cell') continue;
                const text = kids(tc, 'p').map(p => p.textContent).join('\n'), repeat = +attr(tc, 'number-columns-repeated') || 1;
                if (text === '') { pending += repeat; continue; }
                for (; pending > 0 && cells.length < LIMIT; pending--) cells.push('');
                for (let i = 0; i < repeat && cells.length < LIMIT; i++) cells.push(text);
            }
            const repeat = +attr(tr, 'number-rows-repeated') || 1;
            if (!cells.length) { pendingRows += repeat; continue; }
            for (; pendingRows > 0 && rows.length < LIMIT; pendingRows--) rows.push([]);
            for (let i = 0; i < repeat && rows.length < LIMIT; i++) rows.push(cells);
        }
        return { name: attr(table, 'name') || 'Sheet', rows: trimSheet(rows) };
    });
    if (!sheets.length) throw new Error('no sheets in the file');
    return { sheets, info: sheetInfo(sheets) };
}

// --- RTF -------------------------------------------------------------------------------

const RTF_SKIPPED = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf',
    'footnote', 'fldinst', 'object', 'themedata', 'colorschememapping', 'datastore', 'latentstyles', 'listtable', 'listoverridetable', 'generator', 'xmlnstbl', 'nonshppict', 'bkmkstart', 'bkmkend']);
const RTF_SYMBOLS = { tab: '\t', emdash: '\u2014', endash: '\u2013', lquote: '\u2018', rquote: '\u2019', ldblquote: '\u201C', rdblquote: '\u201D', bullet: '\u2022', emspace: '\u2003', enspace: '\u2002', '~': '\u00A0', _: '\u2011' };

function readRtf(buffer, urls) {
    const src = new TextDecoder('latin1').decode(buffer);
    if (!src.startsWith('{\\rtf')) throw new Error('not an RTF file');
    const page = element('div', { fontFamily: '"Times New Roman", serif', fontSize: '12pt' });
    page.className = 'page';
    const fonts = {}, colors = [];
    let codepage = +(/\\ansicpg(\d+)/.exec(src) || [0, 1252])[1], decoder;
    try { decoder = new TextDecoder('windows-' + codepage); } catch { decoder = new TextDecoder('windows-1252'); }

    const plain = { b: false, i: false, ul: false, strike: false, cf: 0, cb: 0, fs: 24, f: null, script: '', hidden: false };
    let state = { ...plain, skip: false, star: false, dest: '', uc: 1, align: '', inTable: false }, stack = [];
    let paragraph = null, table = null, row = null, cellBlocks = [], pendingBytes = [], skipChars = 0;
    let fontId = null, fontName = '', color = {}, picture = null;

    const flushBytes = () => {
        if (!pendingBytes.length) return '';
        const text = decoder.decode(new Uint8Array(pendingBytes));
        pendingBytes = [];
        return text;
    };
    const target = () => state.inTable ? cellBlocks : null;
    const startParagraph = () => {
        if (!state.inTable) table = row = null;   // text after a table
        paragraph = element('p', state.align ? { textAlign: state.align } : null);
        const into = target();
        into ? into.push(paragraph) : page.append(paragraph);
    };
    const emit = text => {
        if (!text || state.skip) {
            if (text && state.dest === 'fonttbl') fontName += text;
            return;
        }
        if (state.hidden) return;
        if (!paragraph) startParagraph();
        const css = { fontSize: state.fs / 2 + 'pt' };
        if (state.b) css.fontWeight = 'bold';
        if (state.i) css.fontStyle = 'italic';
        if (state.ul || state.strike) css.textDecoration = [state.ul && 'underline', state.strike && 'line-through'].filter(Boolean).join(' ');
        if (colors[state.cf]) css.color = colors[state.cf];
        if (colors[state.cb]) css.backgroundColor = colors[state.cb];
        if (fonts[state.f]) css.fontFamily = `"${fonts[state.f].replace(/["\\]/g, '')}", serif`;
        if (state.script) Object.assign(css, { verticalAlign: state.script, fontSize: state.fs / 2 * 0.75 + 'pt' });
        const last = paragraph.lastChild;
        if (last?.nodeType === 1 && last.tagName === 'SPAN' && last.dataset.key === JSON.stringify(css)) last.append(text);
        else { const span = element('span', css, text); span.dataset.key = JSON.stringify(css); paragraph.append(span); }
    };
    const endParagraph = () => {
        if (!paragraph) startParagraph();
        if (!paragraph.childNodes.length) paragraph.append(element('br'));
        paragraph = null;
    };
    const endCell = () => {
        if (!table) { table = element('table'); page.append(table); }
        if (!row) row = table.insertRow();
        if (paragraph && !paragraph.childNodes.length) cellBlocks.pop();
        row.insertCell().append(...cellBlocks);
        cellBlocks = [];
        paragraph = null;
    };

    for (let i = 0; i < src.length;) {
        const c = src[i];
        if (c === '{') {
            emit(flushBytes());
            stack.push({ ...state });
            i++;
        } else if (c === '}') {
            emit(flushBytes());
            if (state.dest === 'fonttbl' && fontId != null) { fonts[fontId] = fontName.replace(/;\s*$/, '').trim(); fontId = null; fontName = ''; }
            if (picture && stack.length === picture.depth) {   // a PNG or JPEG stored as hex digits
                const hex = picture.hex.join('');
                if (picture.type && hex.length > 16) {
                    const data = new Uint8Array(hex.length >> 1);
                    for (let k = 0; k < data.length; k++) data[k] = parseInt(hex.substr(k * 2, 2), 16);
                    const url = URL.createObjectURL(new Blob([data], { type: picture.type }));
                    urls.push(url);
                    const img = element('img');
                    img.src = url;
                    if (picture.width) img.style.width = picture.width / 20 + 'pt';
                    const previous = stack[stack.length - 1];
                    if (previous && !previous.skip) { if (!paragraph) startParagraph(); paragraph.append(img); }
                }
                picture = null;
            }
            state = stack.pop() || state;
            i++;
        } else if (c === '\\') {
            const word = /^\\([a-z]+)(-?\d+)? ?/i.exec(src.substr(i, 40));
            if (word) {
                i += word[0].length;
                const name = word[1], n = word[2] != null ? +word[2] : null, onOff = n !== 0;
                if (name === 'u' && n != null) {   // a Unicode character, followed by \ucN characters for readers that know none
                    emit(flushBytes() + String.fromCharCode(n < 0 ? n + 65536 : n));
                    skipChars = state.uc;
                    continue;
                }
                emit(flushBytes());
                if (state.star) {   // \*: a destination to ignore, unless it is one that is shown
                    state.star = false;
                    if (name !== 'shppict' && !RTF_SKIPPED.has(name)) { state.skip = true; state.dest = state.dest || '*'; continue; }
                }
                if (RTF_SKIPPED.has(name)) {
                    state.skip = true;
                    state.dest = name;
                    if (name === 'pict' && !picture) picture = { hex: [], type: '', width: 0, depth: stack.length };
                } else if (state.dest === 'fonttbl') { if (name === 'f') { if (fontId != null) fonts[fontId] = fontName.replace(/;\s*$/, '').trim(); fontId = n; fontName = ''; } }
                else if (state.dest === 'colortbl') { if (['red', 'green', 'blue'].includes(name)) color[name] = n; }
                else if (state.dest === 'pict' && picture && stack.length === picture.depth) {
                    if (name === 'pngblip') picture.type = 'image/png';
                    else if (name === 'jpegblip') picture.type = 'image/jpeg';
                    else if (name === 'picwgoal') picture.width = n;
                } else if (state.skip) { /* inside something that is not shown */ }
                else if (name === 'par' || name === 'sect' || name === 'page') endParagraph();
                else if (name === 'line') { if (!paragraph) startParagraph(); paragraph.append(element('br')); }
                else if (name === 'pard') { state.align = ''; state.inTable = false; }
                else if (name === 'plain') Object.assign(state, plain);
                else if (name === 'b' || name === 'i' || name === 'strike') state[name] = onOff;
                else if (name === 'ul') state.ul = onOff;
                else if (name === 'ulnone') state.ul = false;
                else if (name === 'v') state.hidden = onOff;
                else if (name === 'cf') state.cf = n || 0;
                else if (name === 'highlight' || name === 'cb') state.cb = n || 0;
                else if (name === 'fs') state.fs = n || 24;
                else if (name === 'f') state.f = n;
                else if (name === 'super') state.script = 'super';
                else if (name === 'sub') state.script = 'sub';
                else if (name === 'nosupersub') state.script = '';
                else if (name === 'uc') state.uc = n ?? 1;
                else if (name === 'qc' || name === 'qr' || name === 'qj' || name === 'ql') { state.align = { qc: 'center', qr: 'right', qj: 'justify', ql: '' }[name]; if (paragraph && state.align) paragraph.style.textAlign = state.align; }
                else if (name === 'intbl') state.inTable = true;
                else if (name === 'cell') { state.inTable = true; endCell(); }
                else if (name === 'row') { row = null; state.inTable = false; }
                else if (name === 'trowd') { state.inTable = true; if (!table) { table = element('table'); page.append(table); } }
                else if (RTF_SYMBOLS[name]) emit(RTF_SYMBOLS[name]);
            } else if (src[i + 1] === "'") {   // a byte of the document's code page
                if (skipChars > 0) skipChars--;
                else pendingBytes.push(parseInt(src.substr(i + 2, 2), 16) || 63);
                i += 4;
            } else if (src[i + 1] === '*') {   // a destination that may be ignored
                state.star = true;
                i += 2;
            } else {
                const symbol = src[i + 1];
                i += 2;
                if (symbol === '\n' || symbol === '\r') { emit(flushBytes()); if (!state.skip) endParagraph(); }
                else emit(flushBytes() + (RTF_SYMBOLS[symbol] ?? (/[\\{}]/.test(symbol) ? symbol : '')));
            }
        } else if (c === '\r' || c === '\n') {
            i++;
        } else {
            let j = i;
            while (j < src.length && !'\\{}\r\n'.includes(src[j])) j++;
            let text = src.slice(i, j);
            i = j;
            if (skipChars > 0) { const dropped = Math.min(skipChars, text.length); text = text.slice(dropped); skipChars -= dropped; }
            if (state.dest === 'colortbl') {
                for (const ch of text) if (ch === ';') { colors.push(color.red != null ? `rgb(${color.red || 0},${color.green || 0},${color.blue || 0})` : null); color = {}; }
            } else if (state.dest === 'pict') {
                if (picture && stack.length === picture.depth) picture.hex.push(text.replace(/[^0-9a-f]/gi, ''));
            } else {
                emit(flushBytes() + text);
            }
        }
    }
    if (paragraph && !paragraph.childNodes.length) paragraph.remove();
    return { pages: [page], info: words(countWords([page])) };
}

// --- libraries -------------------------------------------------------------------------

// Word files are rendered by docx-preview and spreadsheets read by SheetJS, which get much
// closer to the original than the readers above (page size and margins, styles, numbering,
// headers and footers; number formats). The readers above stand in if a library fails on a
// file, and are all there is for OpenDocument Text, PowerPoint and RTF.
async function renderDocx(buffer, urls, load) {
    await load('vendor/jszip/jszip.min.js');
    await load('vendor/docx-preview/docx-preview.min.js');
    const rendition = element('div');
    rendition.className = 'rendition';
    // Pictures and fonts as data: URLs, which need no releasing.
    await docx.renderAsync(buffer, rendition, null, { inWrapper: true, useBase64URL: true, renderComments: false, experimental: true });
    if (!rendition.querySelector('section')) throw new Error('nothing was rendered');
    return { pages: [rendition], info: words(countWords([rendition])) };
}

// --- formulas -----------------------------------------------------------------------------
// A workbook written by a program that is no spreadsheet can hold formulas without their
// results (a spreadsheet stores both). The common ones are worked out here: numbers, texts,
// cells and ranges of the same sheet, + - * / ^ & and comparisons, and the functions below.
// A formula with anything else in it is left alone, and is then shown as it is written.

const FORMULA_TOKEN = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)|"((?:[^"]|"")*)"|([A-Za-z_][\w.]*)\s*\(|(\$?[A-Za-z]{1,3}\$?\d+)(?::(\$?[A-Za-z]{1,3}\$?\d+))?(?![\w!(])|(TRUE|FALSE)(?![\w!(])|(<=|>=|<>|[-+*\/^&=<>(),;%]))/iy;

// As a number: a text that is none is an error, an empty cell counts as 0.
const formulaNumber = value => {
    if (typeof value === 'number') return value;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (value === null || value === '') return 0;
    if (typeof value === 'string' && value.trim() !== '' && !isNaN(value)) return Number(value);
    throw new Error('not a number');
};
const formulaText = value => value === null ? '' : typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value);
// The numbers among the arguments: of a range only its numbers, of a single value what it is as a number.
const formulaNumbers = args => args.flatMap(arg => Array.isArray(arg) ? arg.filter(value => typeof value === 'number') : [formulaNumber(arg)]);
const one = value => Array.isArray(value) ? (value.length === 1 ? value[0] : (() => { throw new Error('a range where one value is needed'); })()) : value;
const FORMULA_FUNCTIONS = {
    SUM: args => formulaNumbers(args).reduce((sum, n) => sum + n, 0),
    PRODUCT: args => formulaNumbers(args).reduce((product, n) => product * n, 1),
    AVERAGE: args => { const numbers = formulaNumbers(args); if (!numbers.length) throw new Error('nothing to average'); return numbers.reduce((sum, n) => sum + n, 0) / numbers.length; },
    MIN: args => { const numbers = formulaNumbers(args); return numbers.length ? Math.min(...numbers) : 0; },
    MAX: args => { const numbers = formulaNumbers(args); return numbers.length ? Math.max(...numbers) : 0; },
    MEDIAN: args => { const numbers = formulaNumbers(args).sort((a, b) => a - b), middle = numbers.length >> 1; if (!numbers.length) throw new Error('nothing there'); return numbers.length % 2 ? numbers[middle] : (numbers[middle - 1] + numbers[middle]) / 2; },
    COUNT: args => formulaNumbers(args.map(arg => Array.isArray(arg) ? arg : typeof arg === 'number' ? arg : [])).length,
    COUNTA: args => args.flat().filter(value => value !== null && value !== '').length,
    ROUND: args => { const factor = 10 ** formulaNumber(one(args[1] ?? 0)), n = formulaNumber(one(args[0])); return Math.sign(n) * Math.round(Math.abs(n) * factor + 1e-9) / factor; },
    ABS: args => Math.abs(formulaNumber(one(args[0]))),
    INT: args => Math.floor(formulaNumber(one(args[0]))),
    SQRT: args => { const n = formulaNumber(one(args[0])); if (n < 0) throw new Error('root of a negative number'); return Math.sqrt(n); },
    POWER: args => formulaNumber(one(args[0])) ** formulaNumber(one(args[1])),
    MOD: args => { const n = formulaNumber(one(args[0])), d = formulaNumber(one(args[1])); if (!d) throw new Error('division by zero'); return n - d * Math.floor(n / d); },
    IF: args => formulaNumber(one(args[0])) ? one(args[1] ?? true) : one(args[2] ?? false),
    AND: args => args.flat().every(value => formulaNumber(value) !== 0),
    OR: args => args.flat().some(value => formulaNumber(value) !== 0),
    NOT: args => !formulaNumber(one(args[0])),
    CONCATENATE: args => args.flat().map(formulaText).join(''),
    CONCAT: args => args.flat().map(formulaText).join(''),
    LEN: args => formulaText(one(args[0])).length,
    UPPER: args => formulaText(one(args[0])).toUpperCase(),
    LOWER: args => formulaText(one(args[0])).toLowerCase(),
    TRIM: args => formulaText(one(args[0])).trim().replace(/ +/g, ' '),
};

// The value of a formula (without its "="). cell(address) gives the value of a cell,
// range(from, to) those of a range; anything not understood throws.
function formulaValue(text, cell, range) {
    const tokens = [];
    FORMULA_TOKEN.lastIndex = 0;
    while (FORMULA_TOKEN.lastIndex < text.length) {
        if (!text.slice(FORMULA_TOKEN.lastIndex).trim()) break;
        const match = FORMULA_TOKEN.exec(text);
        if (!match) throw new Error('not understood');
        if (match[1] !== undefined) tokens.push({ number: Number(match[1]) });
        else if (match[2] !== undefined) tokens.push({ text: match[2].replace(/""/g, '"') });
        else if (match[3] !== undefined) tokens.push({ call: match[3].toUpperCase() });
        else if (match[4] !== undefined) tokens.push({ from: match[4].replace(/\$/g, '').toUpperCase(), to: match[5] && match[5].replace(/\$/g, '').toUpperCase() });
        else if (match[6] !== undefined) tokens.push({ truth: match[6].toUpperCase() === 'TRUE' });
        else tokens.push({ sign: match[7] });
    }
    let at = 0;
    const sign = () => tokens[at] && tokens[at].sign;
    const expect = wanted => { if (sign() !== wanted) throw new Error('not understood'); at++; };
    const compare = (a, b) => typeof a === 'string' || typeof b === 'string' ? formulaText(a).toLowerCase().localeCompare(formulaText(b).toLowerCase()) : formulaNumber(a) - formulaNumber(b);
    // From the loosest to the tightest: comparison, &, + -, * /, ^, a sign in front, % behind.
    const comparison = () => {
        let left = joined();
        for (let s = sign(); ['=', '<>', '<', '>', '<=', '>='].includes(s); s = sign()) {
            at++;
            const order = compare(one(left), one(joined()));
            left = s === '=' ? order === 0 : s === '<>' ? order !== 0 : s === '<' ? order < 0 : s === '>' ? order > 0 : s === '<=' ? order <= 0 : order >= 0;
        }
        return left;
    };
    const joined = () => {
        let left = sum();
        while (sign() === '&') { at++; left = formulaText(one(left)) + formulaText(one(sum())); }
        return left;
    };
    const sum = () => {
        let left = product();
        for (let s = sign(); s === '+' || s === '-'; s = sign()) { at++; const right = formulaNumber(one(product())); left = s === '+' ? formulaNumber(one(left)) + right : formulaNumber(one(left)) - right; }
        return left;
    };
    const product = () => {
        let left = power();
        for (let s = sign(); s === '*' || s === '/'; s = sign()) {
            at++;
            const right = formulaNumber(one(power()));
            if (s === '/' && !right) throw new Error('division by zero');
            left = s === '*' ? formulaNumber(one(left)) * right : formulaNumber(one(left)) / right;
        }
        return left;
    };
    const power = () => {
        let left = signed();
        while (sign() === '^') { at++; left = formulaNumber(one(left)) ** formulaNumber(one(signed())); }
        return left;
    };
    const signed = () => {
        if (sign() === '-') { at++; return -formulaNumber(one(signed())); }
        if (sign() === '+') { at++; return formulaNumber(one(signed())); }
        let value = single();
        while (sign() === '%') { at++; value = formulaNumber(one(value)) / 100; }
        return value;
    };
    const single = () => {
        const token = tokens[at++];
        if (!token) throw new Error('not understood');
        if ('number' in token) return token.number;
        if ('text' in token) return token.text;
        if ('truth' in token) return token.truth;
        if ('from' in token) return token.to ? range(token.from, token.to) : cell(token.from);
        if ('call' in token) {
            if (!Object.hasOwn(FORMULA_FUNCTIONS, token.call)) throw new Error('a function not known here: ' + token.call);
            const args = [];
            if (sign() === ')') at++;
            else for (;;) {
                args.push(comparison());
                if (sign() === ')') { at++; break; }
                if (sign() !== ',' && sign() !== ';') throw new Error('not understood');
                at++;
            }
            return FORMULA_FUNCTIONS[token.call](args);
        }
        if (token.sign === '(') { const value = comparison(); expect(')'); return value; }
        throw new Error('not understood');
    };
    const value = one(comparison());
    if (at < tokens.length) throw new Error('not understood');
    if (typeof value === 'number' && !isFinite(value)) throw new Error('not a finite number');
    return value;
}

// Gives the cells of a sheet (as SheetJS reads it) that hold a formula without a result their value.
function evaluateFormulas(XLSX, sheet) {
    const unknown = cell => cell.f && (cell.t === 'z' || cell.v === undefined || cell.v === '');   // 'z': a stub, as the library keeps a formula with an empty result
    const results = new Map(), underway = new Set();
    const valueOf = address => {
        const cell = sheet[address];
        if (!cell) return null;
        if (!unknown(cell)) return cell.t === 'n' || cell.t === 'b' || cell.t === 's' ? cell.v : cell.w ?? null;
        if (!results.has(address)) {
            if (underway.has(address)) throw new Error('a formula that needs its own result');
            underway.add(address);
            let result;
            try { result = formulaValue(cell.f, valueOf, rangeOf); } catch (e) { result = e instanceof Error ? e : new Error(String(e)); }
            underway.delete(address);
            results.set(address, result);
        }
        const result = results.get(address);
        if (result instanceof Error) throw result;
        return result;
    };
    const rangeOf = (from, to) => {
        const a = XLSX.utils.decode_cell(from), b = XLSX.utils.decode_cell(to), values = [];
        const top = Math.min(a.r, b.r), bottom = Math.max(a.r, b.r), left = Math.min(a.c, b.c), right = Math.max(a.c, b.c);
        if ((bottom - top + 1) * (right - left + 1) > 1000000) throw new Error('a range too large');
        for (let r = top; r <= bottom; r++) for (let c = left; c <= right; c++) values.push(valueOf(XLSX.utils.encode_cell({ r, c })));
        return values;
    };
    const found = [];
    for (const address in sheet) {
        if (address[0] === '!' || !unknown(sheet[address])) continue;
        try { found.push([sheet[address], valueOf(address)]); } catch {}   // stays a formula, shown as written
    }
    for (const [cell, value] of found) {   // only now: until here a cell without a value is one still to be worked out
        delete cell.w;
        if (typeof value === 'number') Object.assign(cell, { t: 'n', v: +value.toPrecision(15) });
        else if (typeof value === 'boolean') Object.assign(cell, { t: 'b', v: value });
        else Object.assign(cell, { t: 's', v: formulaText(value), w: formulaText(value) });
    }
}

async function readWorkbook(buffer, urls, load) {
    await load('vendor/xlsx/xlsx.mini.min.js');
    const book = XLSX.read(buffer, { type: 'array', cellFormula: true, sheetStubs: true });   // stubs: a formula stored with an empty result is kept
    const sheets = [];
    book.SheetNames.forEach((name, i) => {
        const sheet = book.Sheets[name];
        if (book.Workbook?.Sheets?.[i]?.Hidden || !sheet) return;
        evaluateFormulas(XLSX, sheet);   // formulas stored without their results: worked out, where they can be
        for (const key in sheet) {   // what is left of them is shown as written
            const cell = sheet[key];
            if (key[0] !== '!' && cell.f && (cell.t === 'z' || cell.v === undefined || cell.v === '')) Object.assign(cell, { t: 's', v: '=' + cell.f, w: '=' + cell.f });
        }
        let rows = [];
        if (sheet['!ref']) {   // the range the sheet claims, cut to what can be shown
            const range = XLSX.utils.decode_range(sheet['!ref']);
            range.e.r = Math.min(range.e.r, range.s.r + 199999);
            range.e.c = Math.min(range.e.c, range.s.c + 999);
            rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '', blankrows: true, range });
        }
        sheets.push({ name, rows: trimSheet(rows.map(row => row.map(cell => String(cell ?? '')))) });
    });
    if (!sheets.length) throw new Error('no sheets in the file');
    return { sheets, info: sheetInfo(sheets) };
}

// --- entry point -------------------------------------------------------------------------

const READERS = { docx: readDocx, docm: readDocx, odt: readOdt, pptx: readPptx, xlsx: readXlsx, xlsm: readXlsx, ods: readOds, rtf: readRtf };
const LIBRARIES = { docx: renderDocx, docm: renderDocx, xlsx: readWorkbook, xlsm: readWorkbook, ods: readWorkbook };
// Reads a document of the given extension. Blob URLs made for its pictures are added to `urls`;
// `load` loads a script of the app. `fallback` in the result says why a library was not used.
async function read(ext, buffer, urls, load) {
    let fallback;
    if (LIBRARIES[ext]) {
        try { return await LIBRARIES[ext](buffer, urls, load); } catch (e) { fallback = String(e && e.stack || e); }
    }
    return { ...await READERS[ext](buffer, urls), fallback };
}
return { read };
})();
