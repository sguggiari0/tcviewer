// The tables in a JSON text, for the table view of JSON files (showJsonTable in app.js). Loaded
// when such a file is shown.
//
// JSON is read as it is written, so that a table says what the file says: a number keeps its
// digits (1.10, 12345678901234567890), keys keep their order, and a key that an object has
// twice is there twice. Comments, commas after the last item and the other liberties of JSON5
// are read too, and so are several values one after the other (JSON Lines). A text that cannot
// be read to its end has no tables: it is shown as text, where nothing of it is lost.
//
// What counts as a table (see tabulate):
//   - an array of objects: a row each, a column for every key that occurs
//   - an object whose values are objects with much the same keys: a row each, with its key in
//     front (or, where the keys inside are the many, a row for each of those: data by columns)
//   - an array of arrays: a row each, a column for every place in them
//   - an object of arrays of one length: a column each
//   - a long array of plain values: a list
// A value in a row that has parts of its own gets a column for each part under a common
// heading: an object its keys, a short array of numbers (a vector) its places. Whatever else
// is in a row is written into its cell as JSON; where that is a table of its own (an array of
// objects), it is a table of its own as well, with the row it belongs to in front.
// What is in no table is listed by its path (`notes`, or a table of its own if it is much).
//
//   parse(text)     -> the value: a string, a number (a Num where JavaScript would write it
//                      otherwise), true, false, null, an array or an Obj. Throws where it cannot go on.
//   tabulate(value) -> { tables: [Table], notes: [{ path, text }], mostly }
//   Table           -> { title, kind, rows (how many), build() -> { columns, data, leaves } }
//   columns         -> [{ title, columns }] (a heading over others) or
//                      [{ title, field, at, numeric, quoted, chars, head }] (see build)
'use strict';
window.tcvJsonTable = (() => {

// An object: its keys and values in the order of the file. twice: a key occurs more than once.
class Obj { constructor() { this.keys = []; this.values = []; this.twice = false; } }
// A number that is not written the way JavaScript writes it: as it is in the file.
class Num { constructor(text, value) { this.text = text; this.value = value; } }

const DEPTH = 400;   // how deeply values may be nested

function parse(text) {
    const n = text.length;
    let i = 0, depth = 0;
    const fail = what => {
        let line = 1, start = 0;
        for (let at = text.indexOf('\n'); at >= 0 && at < i; at = text.indexOf('\n', at + 1)) [line, start] = [line + 1, at + 1];
        throw new SyntaxError(`${what} (line ${line}, column ${i - start + 1})`);
    };
    const space = () => {   // goes on over white space and comments
        for (;;) {
            const c = text.charCodeAt(i);
            if (c <= 32 || c === 0xA0 || c === 0xFEFF || c === 0x2028 || c === 0x2029) i++;
            else if (c === 47 && text.charCodeAt(i + 1) === 47) {
                const end = text.indexOf('\n', i);
                i = end < 0 ? n : end + 1;
            } else if (c === 47 && text.charCodeAt(i + 1) === 42) {
                const end = text.indexOf('*/', i + 2);
                if (end < 0) fail('A comment does not end');
                i = end + 2;
            } else return;
        }
    };
    const string = quote => {   // text[i] is the quote it begins with
        let start = ++i, out = '';
        for (;;) {
            if (i >= n) fail('A string does not end');
            const c = text.charCodeAt(i);
            if (c === quote) break;
            if (c !== 92) { i++; continue; }
            out += text.slice(start, i);   // a backslash
            const e = text[i + 1];
            i += 2;
            if (e === undefined) fail('A string does not end');
            const plain = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '"': '"', "'": "'", '\\': '\\', '/': '/' }[e];
            if (plain !== undefined) out += plain;
            else if (e === 'u' || e === 'x') {
                const digits = e === 'u' ? 4 : 2, hex = text.slice(i, i + digits);
                if (hex.length === digits && /^[0-9a-fA-F]+$/.test(hex)) { out += String.fromCharCode(parseInt(hex, 16)); i += digits; }
                else out += '\\' + e;
            } else if (e === '\r') { if (text[i] === '\n') i++; }   // the line goes on in the next (JSON5)
            else if (e !== '\n' && e.charCodeAt(0) !== 0x2028 && e.charCodeAt(0) !== 0x2029) out += '\\' + e;   // no escape: as it is written (a line may go on in the next)
            start = i;
        }
        out += text.slice(start, i);
        i++;
        return out;
    };
    const ends = c => c <= 32 || c === 44 || c === 93 || c === 125 || c === 58 || c === 47 || c === 91 || c === 123 || c === 34 || c === 39;   // , ] } : / [ { " '
    const word = () => {   // a number, or true, false, null
        const start = i;
        while (i < n && !ends(text.charCodeAt(i))) i++;
        const token = text.slice(start, i);
        if (token === 'true') return true;
        if (token === 'false') return false;
        if (token === 'null') return null;
        const value = +token;
        if (!/^[+-]?(\d|\.\d|Infinity$|NaN$)/.test(token) || (value !== value && !/NaN$/.test(token))) {
            i = start;
            fail(token ? `"${token.slice(0, 30)}" is not a value` : i < n ? `"${text[i]}" where a value belongs` : 'The text ends where a value belongs');
        }
        return String(value) === token ? value : new Num(token, value);
    };
    const value = () => {
        space();
        const c = text.charCodeAt(i);
        if (c === 123) {   // {
            if (++depth > DEPTH) fail('Nested too deeply');
            const object = new Obj();
            let seen = null;
            i++;
            for (;;) {
                space();
                let k = text.charCodeAt(i);
                if (k === 125) break;
                if (object.keys.length) {
                    if (k !== 44) fail(i >= n ? 'An object does not end' : 'A comma or } is missing');
                    i++;
                    space();
                    k = text.charCodeAt(i);
                    if (k === 125) break;   // a comma after the last
                }
                let key;
                if (k === 34 || k === 39) key = string(k);
                else {   // a name without quotes (JSON5)
                    const start = i;
                    while (i < n && !ends(text.charCodeAt(i))) i++;
                    key = text.slice(start, i);
                    if (!key) fail(i >= n ? 'An object does not end' : 'A key is missing');
                }
                space();
                if (text.charCodeAt(i) !== 58) fail('A colon is missing');
                i++;
                const item = value();
                if (!object.twice) {
                    if (object.keys.length < 16) object.twice = object.keys.includes(key);
                    else {
                        seen = seen || new Set(object.keys);
                        object.twice = seen.has(key);
                        seen.add(key);
                    }
                }
                object.keys.push(key);
                object.values.push(item);
            }
            i++;
            depth--;
            return object;
        }
        if (c === 91) {   // [
            if (++depth > DEPTH) fail('Nested too deeply');
            const array = [];
            i++;
            for (;;) {
                space();
                const k = text.charCodeAt(i);
                if (k === 93) break;
                if (array.length) {
                    if (k !== 44) fail(i >= n ? 'An array does not end' : 'A comma or ] is missing');
                    i++;
                    space();
                    if (text.charCodeAt(i) === 93) break;
                }
                array.push(value());
            }
            i++;
            depth--;
            return array;
        }
        if (c === 34 || c === 39) return string(c);
        return word();
    };
    const values = [];
    for (space(); i < n; space()) values.push(value());
    if (!values.length) fail('There is nothing in it');
    return values.length === 1 ? values[0] : Object.assign(values, { lines: true });   // several values: one to a line, usually
}

// --- what values are like -------------------------------------------------------

const isArr = Array.isArray;
const isObj = value => value instanceof Obj;
const isNumber = value => typeof value === 'number' || value instanceof Num;
const isPlain = value => value === null || typeof value !== 'object' || value instanceof Num;   // has no parts
const typeOf = value => isNumber(value) ? 'number' : isArr(value) ? 'array' : isObj(value) ? 'object' : typeof value;

// A value as JSON on one line: as in the file, but for the spaces. Cut off (with …) after `limit` characters.
function compact(value, limit = Infinity) {
    const out = [];
    let length = 0;
    const add = piece => { out.push(piece); length += piece.length; };
    const write = v => {
        if (length > limit) return;
        if (typeof v === 'string') add(JSON.stringify(v));
        else if (v instanceof Num) add(v.text);
        else if (isArr(v)) {
            add('[');
            for (let at = 0; at < v.length && length <= limit; at++) { if (at) add(', '); write(v[at]); }
            add(']');
        } else if (isObj(v)) {
            add('{');
            for (let at = 0; at < v.keys.length && length <= limit; at++) { add((at ? ', ' : '') + JSON.stringify(v.keys[at]) + ': '); write(v.values[at]); }
            add('}');
        } else add(String(v));
    };
    write(value);
    const text = out.join('');
    return length > limit ? text.slice(0, limit) + '…' : text;
}

// How many plain values there are in a value.
function leavesOf(value) {
    if (isArr(value)) { let sum = 0; for (const item of value) sum += leavesOf(item); return sum; }
    if (isObj(value)) { let sum = 0; for (const item of value.values) sum += leavesOf(item); return sum; }
    return 1;
}

// The path of something in the file, as it would be written in JavaScript: items[3].name
const NAME = /^[A-Za-z_$][\w$]*$/;
const join = (path, key) => typeof key === 'number' ? `${path}[${key}]` : NAME.test(key) ? (path ? path + '.' + key : key) : `${path}[${JSON.stringify(key)}]`;

// What kind of table an array is: 'records' (objects, mostly), 'rows' (arrays, mostly) or none ('').
function tableKind(array) {
    let objects = 0, arrays = 0;
    for (const item of array) isObj(item) ? objects++ : isArr(item) && arrays++;
    return objects && objects * 2 >= array.length ? 'records' : arrays && arrays * 2 >= array.length ? 'rows' : '';
}
// The same, and of plain values: 'list' (too many for one line) or '' (few, or none).
const arrayKind = array => tableKind(array) || (array.length > 12 || compact(array, 81).length > 80 ? 'list' : '');

// --- the columns of a table -------------------------------------------------------

const NESTING = 3;   // how many headings there may be over a column
const VALUE = '\u0001';   // the name of the column for rows that are not what the others are (a number among objects)

// What the values under one key (or in one place of the rows) are like, over all rows.
class Field {
    constructor(key) {
        this.key = key;
        this.fields = new Map();   // of the values that are objects: what is under their keys
        this.order = [];           // those, in the order of the file
        this.count = 0;            // how many rows have it
        this.nulls = this.objects = this.arrays = 0;
        this.vector = undefined;   // of values that are arrays of numbers: how many, if as many in all of them (false: not so)
        this.tables = this.items = 0;   // values that are tables themselves (arrays of objects or of arrays), and what is in them
    }
}

// Notes one more value of a field.
function note(field, value, depth) {
    field.count++;
    if (value === null) field.nulls++;
    else if (isObj(value)) {
        field.objects++;
        if (depth < NESTING) noteObject(field, value, depth + 1);
    } else if (isArr(value)) {
        field.arrays++;
        if (field.vector !== false) field.vector = value.length >= 2 && value.length <= 4 && value.every(isNumber) && (field.vector === undefined || field.vector === value.length) ? value.length : false;
        if (tableKind(value)) { field.tables++; field.items += value.length; }
    }
}

// The name of the nth key of an object among the fields: the key, and where it is there a second time, that.
const named = (object, at, seen) => {
    const key = object.keys[at];
    if (!seen) return key;
    const nth = seen.get(key) || 0;
    seen.set(key, nth + 1);
    return nth ? key + '\u0000' + nth : key;
};

// Notes the keys of an object as fields of `parent`, in the order they have in the file: a key
// that is new comes before the next key of this object that is known already (so that it
// stands where it stands here), and at the end if none follows.
function noteObject(parent, object, depth) {
    const seen = object.twice ? new Map() : null, keys = object.keys;
    let ahead = parent.order.length && !seen ? 0 : keys.length, known = null;   // how far the keys have been looked through for one that is known, and that one
    for (let at = 0; at < keys.length; at++) {
        const name = named(object, at, seen);
        let field = parent.fields.get(name);
        if (!field) {
            if (ahead <= at) { ahead = at + 1; known = null; }
            while (!known && ahead < keys.length) known = parent.fields.get(keys[ahead++]) || null;
            field = new Field(name);
            parent.fields.set(name, field);
            known ? parent.order.splice(parent.order.indexOf(known), 0, field) : parent.order.push(field);
        } else if (field === known) known = null;   // (that one is here now: the next new key is looked for from behind it)
        note(field, object.values[at], depth);
    }
}

// Notes a row: an object by its keys, an array by its places (`placed`), anything else as a value of its own.
function noteRow(top, row, placed, plain) {
    if (isObj(row) && !placed && !plain) return noteObject(top, row, 1);
    if (isArr(row) && placed && !plain) {
        for (let at = 0; at < row.length; at++) {
            let field = top.fields.get(at);
            if (!field) { field = new Field(at); top.fields.set(at, field); top.order.push(field); }
            note(field, row[at], 1);
        }
        return;
    }
    let field = top.fields.get(VALUE);
    if (!field) { field = new Field(VALUE); top.fields.set(VALUE, field); top.order.push(field); }
    note(field, row, 1);
}

// Decides what columns a field gets: one, or one for each part of its values under a heading
// (`whole`: one, whatever its values are like). Numbers the columns as it goes.
function layOut(field, depth, whole, state) {
    const present = field.count - field.nulls;
    const title = field.key === VALUE ? 'value' : typeof field.key === 'number' ? `[${field.key}]` : field.key.replace(/\u0000(\d+)$/, (all, nth) => ` (${+nth + 1})`);
    field.parts = null;
    field.places = 0;
    // Objects with keys in common: a column for each key. Not where they have little in common (other keys in every row).
    if (!whole && present && field.objects === present && field.order.length && depth < NESTING) {
        const filled = field.order.reduce((sum, part) => sum + part.count, 0) / (field.objects * field.order.length);
        if (field.order.length <= 6 || (field.order.length <= 40 && filled >= 0.3)) {
            field.parts = field.order;
            return { title, columns: field.order.map(part => layOut(part, depth + 1, false, state)) };
        }
    }
    // Arrays of as many numbers each: a column for each place.
    if (!whole && present && field.arrays === present && field.vector) {
        field.places = field.vector;
        field.at = state.at;
        return { title, columns: Array.from({ length: field.vector }, (unused, place) => state.leaf(`[${place}]`)) };
    }
    field.at = state.at;
    return state.leaf(title);
}

// --- tables ---------------------------------------------------------------------

// A table: `rows` are the values that are its rows (objects; arrays where `placed`; or anything),
// `heads` the columns in front of them: [{ title, values (one per row), index (they are numbers of rows) }].
class Table {
    constructor(kind, title, rows, heads, { placed = false, titles = null, name = '' } = {}) {
        Object.assign(this, { kind, title, heads, placed, titles, name });   // name: what it is called where it is spoken of in another table (its key)
        this.plain = kind === 'values' || kind === 'list';   // its rows are values, each in one cell whatever it is
        this.values = rows;
        this.rows = rows.length;
        this.top = new Field('');
        // (Where the places of the rows have names, there is a column for every name, also if no row reaches that far.)
        if (titles) titles.forEach((title, at) => { const field = new Field(at); this.top.fields.set(at, field); this.top.order.push(field); });
        for (const row of rows) noteRow(this.top, row, placed, this.plain);
        this.lay(false);
        if (this.leaves > 150) this.lay(true);   // too many columns: none for the parts of values
    }

    lay(whole) {
        const state = { at: 0, leaves: [], leaf: title => { const leaf = { title, field: 'c' + (this.heads.length + state.at), at: state.at++ }; state.leaves.push(leaf); return leaf; } };
        this.columns = this.top.order.map(field => {
            const column = layOut(field, 1, whole, state);
            if (this.titles && typeof field.key === 'number' && this.titles[field.key] !== undefined) column.title = this.titles[field.key];   // arrays that have names for their places
            return column;
        });
        this.leaves = state.at;
        this.cells = state.leaves;
    }

    // The tables that are inside the rows of this one: under a key, arrays of objects (or of
    // arrays). Each is a table of all of them, with the row they belong to in front.
    inner() {
        const tables = [];
        for (const field of this.placed ? [] : this.top.order) {
            if (field.parts || field.places || !field.tables || field.tables * 2 < field.arrays || field.items < 2 || typeof field.key !== 'string' || field.key === VALUE) continue;
            const rows = [], places = [], kinds = { records: 0, rows: 0 };
            // In front of its rows: what is in front of the rows of this table (the tables it is in itself), the row of this table, and the place in the array.
            const heads = this.heads.map(head => ({ title: head.owner ? head.title : `${this.name || 'row'} ${head.index ? '#' : 'key'}`, values: [], index: head.index, owner: true }));
            this.values.forEach((row, at) => {
                const value = isObj(row) ? row.values[row.keys.indexOf(field.key)] : undefined;
                if (!isArr(value)) return;
                const kind = tableKind(value);
                if (kind) kinds[kind]++;
                value.forEach((item, place) => { rows.push(item); heads.forEach((head, n) => head.values.push(this.heads[n].values[at])); places.push(place); });
            });
            if (rows.length < 2) continue;
            const keyed = !!this.heads.length && !this.heads[this.heads.length - 1].index;   // the rows of this table have keys, not numbers
            const table = new Table('records', `${this.title}${keyed ? (this.title ? '.' : '') + '*.' : '[].'}${field.key}`, rows, [...heads, { title: '#', values: places, index: true }],
                { placed: kinds.rows > kinds.records, name: field.key });
            tables.push(table, ...table.inner());
        }
        return tables;
    }

    // What the grid is made from: the columns ({ title, columns } for a heading, else
    // { title, field, at, numeric, quoted, chars, head }: `at` is its place in `t` of a row,
    // `chars` its longest text, `quoted`: its strings are among other things, and are told
    // apart by quotes), and a record for every row: its texts under the fields, and under `t`
    // a letter for each cell: s string, e empty string, n number, b true or false, z null,
    // j something with parts (written as JSON), - nothing.
    build() {
        const heads = this.heads.map((head, at) => ({ title: head.title, field: (head.index ? 'n' : 'c') + at, head: head.index ? 'index' : 'key', numeric: !!head.index, chars: 0 }));
        const cells = this.cells, count = cells.length, offset = this.heads.length;
        const longest = new Array(count).fill(0), numbers = new Array(count).fill(0), strings = new Array(count).fill(0), others = new Array(count).fill(0);
        let record, kinds;
        const put = (at, value) => {
            let text, kind;
            if (typeof value === 'string') { text = value; kind = value ? 's' : 'e'; strings[at]++; }
            else if (value === null) { text = 'null'; kind = 'z'; }
            else if (isNumber(value)) { text = value instanceof Num ? value.text : String(value); kind = 'n'; numbers[at]++; }
            else if (typeof value === 'boolean') { text = String(value); kind = 'b'; others[at]++; }
            else { text = compact(value); kind = 'j'; others[at]++; }
            record['c' + (offset + at)] = text;
            kinds[at] = kind;
            if (text.length > longest[at]) longest[at] = text.length;
        };
        const fill = (field, value) => {
            if (field.parts && isObj(value)) {
                const seen = value.twice ? new Map() : null;
                for (let at = 0; at < value.keys.length; at++) {
                    const part = field.fields.get(named(value, at, seen));
                    if (part) fill(part, value.values[at]);
                }
            } else if (field.places && isArr(value)) {
                for (let place = 0; place < field.places; place++) if (place < value.length) put(field.at + place, value[place]);
            } else if (field.parts) put(first(field), value);   // null where the others are objects: in their first column
            else put(field.at, value);
        };
        const first = field => field.parts ? first(field.parts[0]) : field.at;
        const top = this.top, placed = this.placed, plain = this.plain;
        const data = this.values.map((row, index) => {
            record = {};
            kinds = new Array(count).fill('-');
            this.heads.forEach((head, at) => {
                const value = head.values[index];
                record[heads[at].field] = value;
                heads[at].chars = Math.max(heads[at].chars, String(value).length);
            });
            if (isObj(row) && !placed && !plain) {
                const seen = row.twice ? new Map() : null;
                for (let at = 0; at < row.keys.length; at++) fill(top.fields.get(named(row, at, seen)), row.values[at]);
            } else if (isArr(row) && placed && !plain) {
                for (let at = 0; at < row.length; at++) fill(top.fields.get(at), row[at]);
            } else fill(top.fields.get(VALUE), row);
            record.t = kinds.join('');
            return record;
        });
        cells.forEach((cell, at) => Object.assign(cell, { chars: longest[at], numeric: numbers[at] > 0 && !strings[at] && !others[at], quoted: strings[at] > 0 && numbers[at] + others[at] > 0 }));
        return { columns: [...heads, ...this.columns], data, leaves: count };
    }
}

// Finds the tables in a value. mostly: most of what is in it is in tables of several rows
// (lists and what is in no table aside): it is best looked at as tables.
function tabulate(root) {
    const tables = [], rest = [];
    let tabular = 0;
    const add = (table, value) => {
        tables.push(table, ...table.inner());
        if (table.rows >= 2) tabular += leavesOf(value);
    };
    const index = rows => ({ title: '#', values: rows.map((row, at) => at), index: true });
    // name: the key the value stands under (what its table is called in the tables inside it).
    const walk = (value, path, name) => {
        if (isArr(value)) {
            const kind = arrayKind(value);
            if (kind === 'records') return add(new Table(kind, path, value, [index(value)], { name }), value);
            if (kind === 'rows') {
                // Arrays whose first is nothing but names, unlike the others: those are the names of the places.
                const titles = isArr(value[0]) && value[0].length && value[0].every(item => typeof item === 'string' && item.trim() !== '') && value.length > 1 &&
                    value.slice(1).some(row => isArr(row) && row.some(item => typeof item !== 'string')) ? value[0] : null;
                const heads = [index(value)];
                if (titles) heads[0].values = heads[0].values.slice(1);
                return add(new Table(kind, path, titles ? value.slice(1) : value, heads, { placed: true, titles, name }), value);
            }
            if (kind === 'list') return void tables.push(new Table(kind, path, value, [index(value)], { name }));
            return void rest.push({ path, value });
        }
        if (!isObj(value) || !value.keys.length) return void rest.push({ path, value });
        const objects = value.values.filter(isObj), count = value.keys.length;
        // Objects with much the same keys: the rows of a table, each with its key. Of what they
        // have between them (all keys that occur), each has six parts in ten at least.
        if (objects.length >= 2 && objects.length >= 0.8 * count) {
            const keys = new Set();
            let total = 0;
            for (const object of objects) { total += object.keys.length; for (const key of object.keys) keys.add(key); }
            if (keys.size && total >= 0.6 * objects.length * keys.size) {
                const names = value.keys.filter((key, at) => isObj(value.values[at]));
                value.keys.forEach((key, at) => { if (!isObj(value.values[at])) walk(value.values[at], join(path, key), key); });
                // Data by columns: far more keys inside than objects, and each object holds one kind of thing. A row for each key inside.
                const alike = object => new Set(object.values.filter(item => item !== null).map(typeOf)).size <= 1;
                if (keys.size >= 10 && keys.size > 2 * objects.length && objects.every(alike)) {
                    const rows = [...keys].map(key => {
                        const row = new Obj();
                        objects.forEach((object, at) => { const place = object.keys.indexOf(key); if (place >= 0) { row.keys.push(names[at]); row.values.push(object.values[place]); } });
                        return row;
                    });
                    return add(new Table('records', path, rows, [{ title: 'key', values: [...keys] }], { name }), value);
                }
                return add(new Table('records', path, objects, [{ title: 'key', values: names }], { name }), value);
            }
        }
        // Arrays of one length, of plain values: the columns of a table.
        const length = isArr(value.values[0]) ? value.values[0].length : 0;
        if (count >= 2 && length >= 5 && value.values.every(item => isArr(item) && item.length === length && item.filter(isPlain).length >= 0.8 * length)) {
            const rows = Array.from({ length }, (unused, at) => Object.assign(new Obj(), { keys: value.keys, values: value.values.map(column => column[at]), twice: value.twice }));
            return add(new Table('records', path, rows, [index(rows)], { name }), value);
        }
        // Arrays of arrays, and beside them one array of as many names: the names of their places
        // (which stays what else it is: a value beside the table).
        value.keys.forEach((key, at) => {
            const item = value.values[at], width = isArr(item) && arrayKind(item) === 'rows' ? item.reduce((most, row) => Math.max(most, isArr(row) ? row.length : 0), 0) : 0;
            const titles = width ? value.values.filter(other => isArr(other) && other.length === width && other.every(title => typeof title === 'string')) : [];
            if (titles.length === 1) add(new Table('rows', join(path, key), item, [index(item)], { placed: true, titles: titles[0], name: key }), item);
            else walk(item, join(path, key), key);
        });
    };
    walk(root, '', '');
    // What is in no table: a few short things are notes over the tables, more are a table of their own.
    let notes = rest.map(({ path, value }) => ({ path: path || 'value', text: typeof value === 'string' ? JSON.stringify(value) : compact(value, 200) }));
    if (rest.length && (!tables.length || rest.length > 8 || notes.some(item => item.path.length + item.text.length > 90))) {
        tables.push(new Table('values', tables.length ? 'other values' : '', rest.map(item => item.value), [{ title: 'name', values: rest.map(item => item.path || 'value') }]));
        notes = [];
    }
    for (const table of tables) table.title = table.title || 'root';
    return { tables, notes, mostly: tabular >= 0.5 * leavesOf(root) && tabular > 0 };
}

return { parse, tabulate, Obj, Num };
})();
