// The "Block Assets" format (.blocks): models built from simple solids, models loaded from mesh
// files, and models that place other models (scenes, maps). Loaded when such a file is shown.
//
// This file follows the format's specification section by section, and keeps three things
// apart so that a change to the format touches one place only:
//
//   1. lines and tokens         tokensOf()                 (spec 1)
//   2. what each line means     parse(), SHAPE_LINES       (spec 2 to 8: one entry per keyword)
//   3. turning it into 3D       SOLIDS, build()            (spec 6: the solids; 7, 8: includes and placements)
//
// The parser knows nothing of 3D or of other files and returns plain data plus a list of
// problems (with line numbers); a file with problems is still shown as far as it can be read.
//
//   parse(text) -> { keys, colors, includes: [{ path, line }], problems,
//                    models: [{ name, line, path, keys, tags, shapes: [{ name, line, shape, color, position, rotation, size }],
//                               placements: [{ model, line, position, rotation, scale }] }] }
'use strict';
window.tcvBlocks = (() => {

const VERSION = '1';   // the format version this reader knows ("k blocks 1")

// --- 1. lines and tokens (spec 1) --------------------------------------------------------

// The tokens of a line as [{ text, quoted }]: split on spaces and tabs; a path with spaces
// stands in double quotes. Returns a string instead if the line cannot be split.
function tokensOf(line) {
    const tokens = [];
    for (const match of line.matchAll(/"([^"]*)"(?=[ \t]|$)|([^ \t]+)/g)) {
        if (match[2] === undefined) tokens.push({ text: match[1], quoted: true });
        else if (!match[2].includes('"')) tokens.push({ text: match[2], quoted: false });
        else return match[2].startsWith('"') && match[2].indexOf('"', 1) < 0 ? 'a quote that is not closed' : 'a " where none can stand';
    }
    return tokens;
}

// A finite decimal number, or null.
const number = text => /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text) && isFinite(Number(text)) ? Number(text) : null;
// "rrggbb" or "#rrggbb" (case is ignored) as "#rrggbb" in lower case, or null (spec 4).
const colour = text => /^#?[0-9a-fA-F]{6}$/.test(text) ? '#' + text.replace('#', '').toLowerCase() : null;

// --- 2. what each line means (spec 2 to 8) -------------------------------------------------

// The shape keywords (spec 6): which solid, how many sizes, and the sizes as the box the solid fills.
const SHAPE_LINES = {
    b: { shape: 'box', sizes: 3, box: size => size },
    w: { shape: 'wedge', sizes: 3, box: size => size },
    v: { shape: 'cornerwedge', sizes: 3, box: size => size },
    y: { shape: 'cylinder', sizes: 2, box: ([d, h]) => [d, h, d] },
    s: { shape: 'sphere', sizes: 1, box: ([d]) => [d, d, d] },
};

function parse(text) {
    const file = { keys: {}, colors: {}, includes: [], models: [], problems: [] };
    let model = null, line = 0;
    const problem = what => { file.problems.push(`line ${line}: ${what}`); return null; };
    // A name: never quoted (it has no spaces) and not empty.
    const name = token => token.quoted ? problem(`"${token.text}": a name cannot have spaces or quotes`) : token.text;
    // The numbers of a line from this token on; null (and a problem) if one is not a number.
    const numbers = (tokens, from) => {
        const values = tokens.slice(from).map(token => token.quoted ? null : number(token.text));
        return values.includes(null) ? problem('a number is missing or malformed') : values;
    };
    // The model a body line belongs to; null (and a problem) if there is none.
    const body = what => !model ? problem(`${what} before the first model (m)`) :
        model.path !== null ? problem(`${what} in "${model.name}", which is a mesh file and has no body`) : model;
    // An optional rotation (spec 6, 8): nothing, a yaw, or all three angles.
    const rotation = values => values.length === 0 ? [0, 0, 0] : values.length === 1 ? [0, values[0], 0] : values;

    // One entry per keyword (spec 2); each gets the tokens of its line, the keyword included.
    const KEYWORDS = {
        // k key value…: metadata of the file, or of the model it follows (spec 3)
        k(tokens) {
            if (tokens.length < 2 || name(tokens[1]) === null) return tokens.length < 2 && problem('k needs a key');
            (model ? model.keys : file.keys)[tokens[1].text] = tokens.slice(2).map(token => token.text).join(' ');
        },
        // c name hex: a colour, global before the first model, else the model's own (spec 4)
        c(tokens) {
            if (tokens.length !== 3) return problem('a colour is "c name hex"');
            const value = colour(tokens[2].text);
            if (name(tokens[1]) === null) return;
            if (!value) return problem(`"${tokens[2].text}" is not a colour (rrggbb)`);
            (model ? model.colors : file.colors)[tokens[1].text] = value;
        },
        // i path: the models of another file (spec 7)
        i(tokens) {
            if (tokens.length !== 2 || !tokens[1].text) return problem('an include is "i path" (a path with spaces in double quotes)');
            if (model) return problem('an include after the first model (m)');
            file.includes.push({ path: tokens[1].text, line });
        },
        // m name [path]: starts a model, or defines one from a mesh file (spec 5)
        m(tokens) {
            if (tokens.length < 2 || tokens.length > 3 || (tokens[2] && !tokens[2].text)) return problem('a model is "m name" or "m name path" (a path with spaces in double quotes)');
            if (name(tokens[1]) === null) return;
            if (file.models.some(m => m.name === tokens[1].text)) problem(`model "${tokens[1].text}" is defined twice`);
            model = { name: tokens[1].text, line, path: tokens[2] ? tokens[2].text : null, keys: {}, tags: [], colors: {}, shapes: [], placements: [] };
            file.models.push(model);
        },
        // t tag…: tags of the current model
        t(tokens) {
            if (!model) return problem('tags before the first model (m)');
            model.tags.push(...tokens.slice(1).map(token => token.text));
        },
        // p model x y z [ry | rx ry rz [scale]]: a placement of another model (spec 8)
        p(tokens) {
            const owner = body('a placement'), count = tokens.length - 2;
            if (!owner) return;
            if (count < 3 || count > 7) return problem(`a placement has 3 to 7 numbers, not ${Math.max(0, count)}`);
            const values = numbers(tokens, 2);
            if (!values || name(tokens[1]) === null) return;
            // 3: position; 4: yaw; 5: yaw, scale; 6: rotation; 7: rotation, scale
            const scaled = count === 5 || count === 7, scale = scaled ? values[count - 1] : 1;
            if (!(scale > 0)) return problem('the scale must be greater than 0');
            owner.placements.push({ model: tokens[1].text, line, position: values.slice(0, 3), rotation: rotation(values.slice(3, scaled ? count - 1 : count)), scale });
        },
    };
    // b w v y s name color x y z [ry | rx ry rz] sizes…: a shape of the current model (spec 6)
    for (const [keyword, kind] of Object.entries(SHAPE_LINES)) {
        KEYWORDS[keyword] = tokens => {
            const owner = body('a shape'), count = tokens.length - 3, turned = count - 3 - kind.sizes;
            if (!owner) return;
            if (turned !== 0 && turned !== 1 && turned !== 3) return problem(`a ${kind.shape} has ${3 + kind.sizes}, ${4 + kind.sizes} or ${6 + kind.sizes} numbers, not ${Math.max(0, count)}`);
            const values = numbers(tokens, 3);
            if (!values || name(tokens[1]) === null || name(tokens[2]) === null) return;
            const sizes = values.slice(3 + turned);
            if (sizes.some(size => !(size > 0))) return problem('sizes must be greater than 0');
            owner.shapes.push({ name: tokens[1].text, line, shape: kind.shape, colorName: tokens[2].text, position: values.slice(0, 3),
                rotation: rotation(values.slice(3, 3 + turned)), size: kind.box(sizes) });
        };
    }

    for (const raw of text.split(/\r?\n/)) {
        line++;
        const content = raw.trim();
        if (!content || content.startsWith('#')) continue;   // blank, or a comment
        const tokens = tokensOf(content);
        if (typeof tokens === 'string') { problem(tokens); continue; }
        const keyword = tokens[0].quoted ? '' : tokens[0].text;
        if (Object.hasOwn(KEYWORDS, keyword)) KEYWORDS[keyword](tokens);
        else problem(`unknown keyword "${tokens[0].text}" (ignored)`);
    }

    // Colours by name: the model's own first, then the global ones (spec 4).
    for (const m of file.models) {
        for (const shape of m.shapes) {
            shape.color = m.colors[shape.colorName] || file.colors[shape.colorName] || null;
            if (!shape.color) file.problems.push(`line ${shape.line}: colour "${shape.colorName}" is not defined`);
        }
    }
    if (file.keys.blocks !== undefined && file.keys.blocks !== VERSION) file.problems.push(`format version ${file.keys.blocks}: this reader knows version ${VERSION}`);
    return file;
}

// --- 3. solids (spec 6) ---------------------------------------------------------------------

// Each shape as a solid that fills the box from -0.5 to 0.5 on every axis, its primary axis
// +Y; a shape scales it to its size. Solids given as triangles list corner points; which way
// round a triangle is listed does not matter (see solid()).
const P = { lbf: [-0.5, -0.5, 0.5], rbf: [0.5, -0.5, 0.5], lbb: [-0.5, -0.5, -0.5], rbb: [0.5, -0.5, -0.5], ltb: [-0.5, 0.5, -0.5], rtb: [0.5, 0.5, -0.5] };
const SOLIDS = {
    box: THREE => new THREE.BoxGeometry(1, 1, 1),
    cylinder: THREE => new THREE.CylinderGeometry(0.5, 0.5, 1, 32),
    sphere: THREE => new THREE.SphereGeometry(0.5, 32, 20),
    // Full bottom face; full height along the back edge (-Z); the slope runs down to the front bottom edge (+Z).
    wedge: THREE => solid(THREE, [
        [P.lbf, P.rbf, P.rbb], [P.lbf, P.rbb, P.lbb],   // bottom
        [P.lbb, P.rbb, P.rtb], [P.lbb, P.rtb, P.ltb],   // back
        [P.ltb, P.rtb, P.rbf], [P.ltb, P.rbf, P.lbf],   // slope
        [P.lbb, P.ltb, P.lbf], [P.rbb, P.rbf, P.rtb],   // sides
    ]),
    // Full bottom face; peak above the back corner at +X, -Z; slopes run down to the other three bottom corners.
    cornerwedge: THREE => solid(THREE, [
        [P.lbf, P.rbf, P.rbb], [P.lbf, P.rbb, P.lbb],   // bottom
        [P.lbb, P.rbb, P.rtb],                          // back, upright
        [P.rbb, P.rbf, P.rtb],                          // side at +X, upright
        [P.rbf, P.lbf, P.rtb], [P.lbf, P.lbb, P.rtb],   // the two slopes
    ]),
};

// A solid from triangles, flat-shaded, each triangle facing away from the middle of the box.
function solid(THREE, triangles) {
    const positions = [];
    for (const [a, b, c] of triangles) {
        const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const normal = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
        const middle = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3 + 0.25, (a[2] + b[2] + c[2]) / 3 + 0.25];   // seen from inside the solid (low, at the back)
        const outward = normal[0] * middle[0] + normal[1] * middle[1] + normal[2] * middle[2] >= 0;
        positions.push(...a, ...(outward ? b : c), ...(outward ? c : b));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    return geometry;
}

const MISSING = '#ff00ff';   // for a shape whose colour is not defined, and the stand-in for a model that cannot be had
const MAX_FILES = 200;       // files read for one view (includes, and the files beside it)
const MAX_PARTS = 400000;    // solids in one view; a mesh counts as 100

// Position, rotation as the format means it (Euler XYZ in degrees, spec 1) and size as a matrix:
// scale, then rotation, then translation.
const matrixOf = (THREE, position, [rx, ry, rz], size) => new THREE.Matrix4().compose(new THREE.Vector3(...position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx * Math.PI / 180, ry * Math.PI / 180, rz * Math.PI / 180, 'XYZ')), new THREE.Vector3(...size));

// A path as written in a file, below the folder of the file that names it: "a/../b" is "b".
function normalise(path) {
    const parts = [];
    for (const part of path.replace(/\\/g, '/').split('/')) {
        if (part === '..' && parts.length && parts[parts.length - 1] !== '..') parts.pop();
        else if (part && part !== '.') parts.push(part);
    }
    return parts.join('/');
}

// Puts solids into a scene: one instanced mesh per shape and colour, however many there are
// (a map can place a model a thousand times).
function addSolids(THREE, group, solids) {
    const byKind = new Map();
    for (const item of solids) {
        const list = byKind.get(item.shape + item.color);
        if (list) list.push(item); else byKind.set(item.shape + item.color, [item]);
    }
    for (const items of byKind.values()) {
        const material = new THREE.MeshStandardMaterial({ color: new THREE.Color(items[0].color), roughness: 0.75, metalness: 0 });
        const mesh = new THREE.InstancedMesh(SOLIDS[items[0].shape](THREE), material, items.length);
        items.forEach((item, i) => mesh.setMatrixAt(i, item.matrix));
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingBox();
        mesh.computeBoundingSphere();
        group.add(mesh);
    }
}

// The model to show first: the scene of the file if it has one (the first model that places
// others and is placed by none), else all models side by side (-1).
function firstPick(models) {
    const placed = new Set(models.flatMap(model => model.placements.map(placement => placement.model)));
    const scenes = models.filter(model => model.placements.length);
    return scenes.length ? models.indexOf(scenes.find(model => !placed.has(model.name)) || scenes[0]) : -1;
}

const plural = (count, word) => `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`;

// What the viewer asks for: the scene of a file, the names to choose from, and the problems.
//   name             the file's name (to tell it from the files it includes)
//   pick             which model to show; -1: all side by side; null: what suits the file (returned as `pick`)
//   readFile(path)   resolves to the text of another .blocks file, the path relative to the shown file's folder
//   readBeside()     resolves to the other .blocks files of that folder, [{ name, text }]: the models
//                    "the application provides" (spec 7), asked for only when a name is found nowhere else
//   loadMesh(path)   resolves to the 3D object of a mesh file, in meters, the path as for readFile
async function build(THREE, { name, text, pick, readFile, readBeside, loadMesh }) {
    const problems = [], files = new Map(), meshes = new Map(), flat = new Map();
    const where = (file, line) => (file.key === name ? '' : file.key + ', ') + 'line ' + line;

    // A file and, through its includes, the files it draws on (spec 7); each is read once.
    async function addFile(key, content) {
        const parsed = parse(content), file = { key, folder: key.slice(0, key.lastIndexOf('/') + 1), models: parsed.models, includes: [] };
        files.set(key.toLowerCase(), file);
        for (const problem of parsed.problems) problems.push(key === name ? problem : `${key}, ${problem}`);
        for (const include of parsed.includes) {
            const target = normalise(file.folder + include.path), known = files.get(target.toLowerCase());
            if (known) { file.includes.push(known); continue; }
            if (files.size >= MAX_FILES) { problems.push(`${where(file, include.line)}: too many files, "${include.path}" is left out`); continue; }
            await readFile(target).then(async other => file.includes.push(await addFile(target, other)),
                () => problems.push(`${where(file, include.line)}: "${include.path}" cannot be read`));
        }
        return file;
    }
    let beside = null;
    const provided = () => beside || (beside = (async () => {
        const list = [];
        for (const other of await readBeside().catch(() => [])) {
            const known = files.get(other.name.toLowerCase());
            if (known || files.size < MAX_FILES) list.push(known || await addFile(other.name, other.text));
        }
        return list;
    })());

    // A model by name, as seen from a file (spec 8): its own, one from an include, one the application provides.
    async function find(file, modelName) {
        const seen = new Set(), queue = [file];
        while (queue.length) {
            const next = queue.shift();
            if (seen.has(next)) continue;
            seen.add(next);
            const model = next.models.find(m => m.name === modelName);
            if (model) return { model, file: next };
            queue.push(...next.includes);
        }
        for (const other of await provided()) {
            const model = seen.has(other) ? null : other.models.find(m => m.name === modelName);
            if (model) return { model, file: other };
        }
        return null;
    }

    // A model as what is to be drawn, relative to its origin: its own shapes or mesh, and
    // everything the models it places are made of. `above` are the models being placed around it.
    let room = MAX_PARTS;
    const standIn = matrix => ({ shape: 'box', color: MISSING, matrix: matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.5, 0)) });   // a box a meter large where it would stand
    async function flatten(model, file, above) {
        if (flat.has(model)) return flat.get(model);
        const result = { solids: [], meshes: [] };
        if (model.path !== null) {
            const key = normalise(file.folder + model.path);
            if (!meshes.has(key)) meshes.set(key, loadMesh(key).catch(e => { problems.push(`${where(file, model.line)}: "${model.path}": ${e && e.message || 'cannot be read'}`); return null; }));
            const object = await meshes.get(key);
            if (object) result.meshes.push({ object, matrix: new THREE.Matrix4() });
            else result.solids.push(standIn(new THREE.Matrix4()));
        }
        for (const shape of model.shapes) result.solids.push({ shape: shape.shape, color: shape.color || MISSING, matrix: matrixOf(THREE, shape.position, shape.rotation, shape.size) });
        for (const placement of model.placements) {
            const matrix = matrixOf(THREE, placement.position, placement.rotation, [placement.scale, placement.scale, placement.scale]);
            const found = await find(file, placement.model);
            if (!found) { problems.push(`${where(file, placement.line)}: no model "${placement.model}" in this file, its includes or the files beside it`); result.solids.push(standIn(matrix)); continue; }
            if (found.model === model || above.includes(found.model)) { problems.push(`${where(file, placement.line)}: placing "${placement.model}" here makes a cycle`); continue; }
            const inner = await flatten(found.model, found.file, [...above, model]);
            const cost = inner.solids.length + inner.meshes.length * 100;
            if (cost > room) { if (room >= 0) problems.push(`${where(file, placement.line)}: too much to draw; this and what follows is left out`); room = -1; continue; }
            room -= cost;
            for (const item of inner.solids) result.solids.push({ ...item, matrix: matrix.clone().multiply(item.matrix) });
            for (const item of inner.meshes) result.meshes.push({ object: item.object, matrix: matrix.clone().multiply(item.matrix) });
        }
        flat.set(model, result);
        return result;
    }

    const main = await addFile(name, text), models = main.models;
    if (pick === null || pick === undefined) pick = firstPick(models);
    if (!(pick >= 0 && pick < models.length)) pick = -1;
    // One model, or all of them side by side along X.
    const group = new THREE.Group(), shown = pick >= 0 ? [models[pick]] : models, solids = [], corner = new THREE.Vector3();
    let x = 0;
    for (const model of shown) {
        const parts = await flatten(model, main, []), box = new THREE.Box3();
        for (const item of parts.solids) for (const sx of [-0.5, 0.5]) for (const sy of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) box.expandByPoint(corner.set(sx, sy, sz).applyMatrix4(item.matrix));
        for (const item of parts.meshes) box.union(new THREE.Box3().setFromObject(item.object).applyMatrix4(item.matrix));
        if (box.isEmpty()) continue;
        // Side by side: each model moved so that its box begins where the one before ended, plus a gap.
        const shift = shown.length > 1 ? new THREE.Matrix4().makeTranslation(x - box.min.x, 0, 0) : new THREE.Matrix4();
        for (const item of parts.solids) solids.push({ ...item, matrix: shift.clone().multiply(item.matrix) });
        for (const item of parts.meshes) {
            const holder = new THREE.Group();
            holder.add(item.object.clone(true));
            holder.applyMatrix4(shift.clone().multiply(item.matrix));
            group.add(holder);
        }
        x += (box.max.x - box.min.x) + Math.max(0.5, (box.max.x - box.min.x) * 0.25);
    }
    addSolids(THREE, group, solids);

    const one = pick >= 0 ? models[pick] : null, keys = parse(text).keys;
    const summary = [
        one ? (one.path !== null ? 'mesh file' : [one.shapes.length && plural(one.shapes.length, 'shape'), one.placements.length && plural(one.placements.length, 'placement')].filter(Boolean).join(', ') || 'empty')
            : plural(models.length, 'model'),
        keys.forward && keys.forward !== '+z' ? `faces ${keys.forward}` : '',
    ].filter(Boolean).join(', ');
    return { object: group, title: keys.title || '', items: models.map(model => model.name), pick, problems, summary };
}

return { parse, build };
})();
