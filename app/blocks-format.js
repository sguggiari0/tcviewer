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
    const names = new Set();   // of the models so far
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
            if (names.has(tokens[1].text)) problem(`model "${tokens[1].text}" is defined twice`);
            names.add(tokens[1].text);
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
    // Round solids are drawn with fewer faces where there are very many of them.
    cylinder: (THREE, count) => new THREE.CylinderGeometry(0.5, 0.5, 1, count > 50000 ? 10 : count > 5000 ? 16 : 32),
    sphere: (THREE, count) => count > 50000 ? new THREE.SphereGeometry(0.5, 10, 6) : count > 5000 ? new THREE.SphereGeometry(0.5, 16, 10) : new THREE.SphereGeometry(0.5, 32, 20),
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

const MISSING = '#ff00ff';       // for a shape whose colour is not defined, and the stand-in for a model that cannot be had
const MAX_FILES = 200;           // files read for one view (includes, and the files beside it)
const MAX_INSTANCES = 6000000;   // solids and mesh parts in one view
const MAX_COPIES = 2000;         // placed mesh files of a kind that cannot be drawn as instances (rigged ones, say)
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

// Many of one kind of thing (a solid, or a part of a mesh file), as numbers in a row and not
// as objects: a large scene has millions. Per instance a matrix (16 numbers, as three.js keeps
// them) and, for solids, a colour (3 numbers, linear).
class Instances {
    constructor(colored) {
        this.count = 0;
        this.matrices = new Float32Array(16 * 4);
        this.colors = colored ? new Float32Array(3 * 4) : null;
    }
    room(extra) {
        const need = this.count + extra;
        if (need * 16 <= this.matrices.length) return;
        const size = Math.max(need, this.count * 2), matrices = new Float32Array(size * 16);
        matrices.set(this.matrices.subarray(0, this.count * 16));
        this.matrices = matrices;
        if (!this.colors) return;
        const colors = new Float32Array(size * 3);
        colors.set(this.colors.subarray(0, this.count * 3));
        this.colors = colors;
    }
    add(matrix, color) {
        this.room(1);
        this.matrices.set(matrix, this.count * 16);
        if (this.colors) this.colors.set(color, this.count * 3);
        this.count++;
    }
    // All of `other`, each moved by the matrix `a` (both without perspective, as all here are).
    addMoved(other, a) {
        this.room(other.count);
        const from = other.matrices, to = this.matrices, end = other.count * 16;
        const a0 = a[0], a1 = a[1], a2 = a[2], a4 = a[4], a5 = a[5], a6 = a[6], a8 = a[8], a9 = a[9], a10 = a[10], a12 = a[12], a13 = a[13], a14 = a[14];
        for (let s = 0, d = this.count * 16; s < end; s += 16, d += 16) {
            for (let c = 0; c < 16; c += 4) {
                const x = from[s + c], y = from[s + c + 1], z = from[s + c + 2];
                to[d + c] = a0 * x + a4 * y + a8 * z;
                to[d + c + 1] = a1 * x + a5 * y + a9 * z;
                to[d + c + 2] = a2 * x + a6 * y + a10 * z;
                to[d + c + 3] = 0;
            }
            to[d + 12] += a12;
            to[d + 13] += a13;
            to[d + 14] += a14;
            to[d + 15] = 1;
        }
        if (this.colors) this.colors.set(other.colors.subarray(0, other.count * 3), this.count * 3);
        this.count += other.count;
    }
}

// What a model is made of once all its placements are followed: instances by kind, and the
// mesh files that have to be copied whole. `count` is the number of instances.
const emptyParts = () => ({ kinds: new Map(), copies: [], count: 0 });
function addParts(THREE, to, from, matrix) {
    for (const [key, instances] of from.kinds) {
        if (!to.kinds.has(key)) to.kinds.set(key, new Instances(!!instances.colors));
        to.kinds.get(key).addMoved(instances, matrix);
    }
    for (const copy of from.copies) to.copies.push({ object: copy.object, matrix: new THREE.Matrix4().fromArray(matrix).multiply(copy.matrix) });
    to.count += from.count;
}

// Position, rotation as the format means it (Euler XYZ in degrees, spec 1) and size as a
// matrix: scale, then rotation, then translation. The 16 numbers returned are overwritten by
// the next call.
let scratch = null;
function matrixOf(THREE, position, rotation, sx, sy, sz) {
    scratch = scratch || { matrix: new THREE.Matrix4(), position: new THREE.Vector3(), turn: new THREE.Quaternion(), euler: new THREE.Euler(), size: new THREE.Vector3() };
    const degree = Math.PI / 180;
    scratch.turn.setFromEuler(scratch.euler.set(rotation[0] * degree, rotation[1] * degree, rotation[2] * degree, 'XYZ'));
    return scratch.matrix.compose(scratch.position.set(position[0], position[1], position[2]), scratch.turn, scratch.size.set(sx, sy, sz)).elements;
}

// A path as written in a file, below the folder of the file that names it: "a/../b" is "b".
function normalise(path) {
    const parts = [];
    for (const part of path.replace(/\\/g, '/').split('/')) {
        if (part === '..' && parts.length && parts[parts.length - 1] !== '..') parts.pop();
        else if (part && part !== '.') parts.push(part);
    }
    return parts.join('/');
}

// A mesh file as parts that can be drawn many times over: one kind per mesh in it. A file
// with anything else in it (a skeleton, lines, points) is copied whole for every placement.
function meshParts(THREE, object, kinds, key) {
    object.updateMatrixWorld(true);
    const meshes = [], parts = emptyParts();
    let plain = true;
    object.traverse(node => {
        if (!node.geometry || !node.visible) return;
        if (node.isMesh && !node.isSkinnedMesh && !node.isInstancedMesh && !Object.keys(node.geometry.morphAttributes).length) meshes.push(node); else plain = false;
    });
    if (!plain) return { kinds: new Map(), copies: [{ object, matrix: new THREE.Matrix4() }], count: 0 };
    meshes.forEach((node, index) => {
        const name = `${key}#${index}`, instances = new Instances(false);
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        kinds.set(name, { geometry: () => node.geometry, material: node.material, box: node.geometry.boundingBox });
        instances.add(node.matrixWorld.elements);
        parts.kinds.set(name, instances);
        parts.count++;
    });
    return parts;
}

// Puts the instances of one kind into a scene. A kind with many instances is split into the
// cells of a ground grid, one mesh each, so that what lies outside the view is not drawn.
function addInstances(THREE, group, kind, instances) {
    const count = instances.count, matrices = instances.matrices, colors = instances.colors;
    if (!count) return;
    const side = count > 5000 ? Math.max(2, Math.min(16, Math.round(Math.sqrt(count / 2500)))) : 1;
    const cell = new Uint16Array(side > 1 ? count : 0), sizes = new Uint32Array(side * side);
    if (side > 1) {
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (let i = 12; i < count * 16; i += 16) {
            const x = matrices[i], z = matrices[i + 2];
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (z < minZ) minZ = z;
            if (z > maxZ) maxZ = z;
        }
        const perX = side / Math.max(maxX - minX, 1e-9), perZ = side / Math.max(maxZ - minZ, 1e-9);
        for (let i = 0; i < count; i++) {
            const at = Math.min(side - 1, Math.floor((matrices[i * 16 + 12] - minX) * perX)) + side * Math.min(side - 1, Math.floor((matrices[i * 16 + 14] - minZ) * perZ));
            cell[i] = at;
            sizes[at]++;
        }
    } else {
        sizes[0] = count;
    }
    const geometry = kind.geometry(count), meshes = [], filled = new Uint32Array(side * side);
    for (let at = 0; at < sizes.length; at++) {
        if (!sizes[at]) { meshes.push(null); continue; }
        const mesh = new THREE.InstancedMesh(geometry, kind.material, sizes[at]);
        if (colors) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(sizes[at] * 3), 3);
        meshes.push(mesh);
    }
    if (side === 1) {
        meshes[0].instanceMatrix.array.set(matrices.subarray(0, count * 16));
        if (colors) meshes[0].instanceColor.array.set(colors.subarray(0, count * 3));
    } else {
        for (let i = 0; i < count; i++) {
            const at = cell[i], mesh = meshes[at], to = filled[at]++, target = mesh.instanceMatrix.array;
            for (let k = 0; k < 16; k++) target[to * 16 + k] = matrices[i * 16 + k];
            if (colors) { const paint = mesh.instanceColor.array; paint[to * 3] = colors[i * 3]; paint[to * 3 + 1] = colors[i * 3 + 1]; paint[to * 3 + 2] = colors[i * 3 + 2]; }
        }
    }
    for (const mesh of meshes) {
        if (!mesh) continue;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.userData.colors = mesh.instanceColor;   // the viewer takes the colours away where it draws all in one colour
        mesh.computeBoundingBox();
        mesh.computeBoundingSphere();
        group.add(mesh);
    }
}

// From where to where along X and Z the instances of a kind reach.
function reachXZ(kind, instances, reach) {
    const m = instances.matrices, low = kind.box.min, high = kind.box.max;
    for (let i = 0; i < instances.count * 16; i += 16) {
        for (let corner = 0; corner < 8; corner++) {
            const bx = corner & 1 ? high.x : low.x, by = corner & 2 ? high.y : low.y, bz = corner & 4 ? high.z : low.z;
            const x = m[i] * bx + m[i + 4] * by + m[i + 8] * bz + m[i + 12], z = m[i + 2] * bx + m[i + 6] * by + m[i + 10] * bz + m[i + 14];
            if (x < reach.minX) reach.minX = x;
            if (x > reach.maxX) reach.maxX = x;
            if (z < reach.minZ) reach.minZ = z;
            if (z > reach.maxZ) reach.maxZ = z;
        }
    }
}

// Instead of the number of a model: all models of the file at once.
const ALL_IN_A_ROW = -1, ALL_IN_PLACE = -2;

const plural = (count, word) => `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`;

// What the viewer asks for: the scene of a file, the names to choose from, and the problems.
//   name             the file's name (to tell it from the files it includes)
//   pick             which model to show; -1: all in a row; -2: all in place; null: what suits the file (returned as `pick`)
//   readFile(path)   resolves to the text of another .blocks file, the path relative to the shown file's folder
//   readBeside()     resolves to the other .blocks files of that folder, [{ name, text }]: the models
//                    "the application provides" (spec 7), asked for only when a name is found nowhere else
//   loadMesh(path)   resolves to the 3D object of a mesh file, in meters, the path as for readFile
async function build(THREE, { name, text, pick, readFile, readBeside, loadMesh }) {
    const problems = [], files = new Map(), meshes = new Map(), flat = new Map();
    const where = (file, line) => (file.key === name ? '' : file.key + ', ') + 'line ' + line;

    // The kinds of thing that are drawn as instances: the five solids, and the parts of mesh files.
    const kinds = new Map(), unit = new THREE.Box3(new THREE.Vector3(-0.5, -0.5, -0.5), new THREE.Vector3(0.5, 0.5, 0.5));
    const paint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0 });   // the colour comes with each instance
    for (const shape of Object.keys(SOLIDS)) kinds.set(shape, { geometry: count => SOLIDS[shape](THREE, count), material: paint, box: unit });
    const colors = new Map();   // "#rrggbb" as the three numbers an instance carries
    const colorOf = hex => colors.get(hex) || colors.set(hex, new THREE.Color(hex).toArray()).get(hex);
    const standIn = emptyParts();   // a magenta box a meter large, standing on the origin
    standIn.kinds.set('box', new Instances(true));
    standIn.kinds.get('box').add(matrixOf(THREE, [0, 0.5, 0], [0, 0, 0], 1, 1, 1), colorOf(MISSING));
    standIn.count = 1;

    // A file and, through its includes, the files it draws on (spec 7); each is read once.
    async function addFile(key, content) {
        const parsed = parse(content), file = { key, folder: key.slice(0, key.lastIndexOf('/') + 1), keys: parsed.keys, models: parsed.models, byName: new Map(), found: new Map(), includes: [] };
        for (const model of parsed.models) if (!file.byName.has(model.name)) file.byName.set(model.name, model);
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
            const model = next.byName.get(modelName);
            if (model) return { model, file: next };
            queue.push(...next.includes);
        }
        for (const other of await provided()) {
            const model = seen.has(other) ? null : other.byName.get(modelName);
            if (model) return { model, file: other };
        }
        return null;
    }

    // A model as what is to be drawn, relative to its origin: its own shapes or mesh, and
    // everything the models it places are made of. `above` are the models being placed around it.
    let used = 0, full = false;
    async function flatten(model, file, above) {
        const parts = emptyParts();
        if (model.path !== null) {
            const key = normalise(file.folder + model.path);
            if (!meshes.has(key)) {
                meshes.set(key, loadMesh(key).then(object => meshParts(THREE, object, kinds, key),
                    e => { problems.push(`${where(file, model.line)}: "${model.path}": ${e && e.message || 'cannot be read'}`); return standIn; }));
            }
            addParts(THREE, parts, await meshes.get(key), IDENTITY);
        }
        if (model.shapes.length) {
            const solids = new Map();
            for (const shape of model.shapes) {
                if (!solids.has(shape.shape)) solids.set(shape.shape, new Instances(true));
                solids.get(shape.shape).add(matrixOf(THREE, shape.position, shape.rotation, shape.size[0], shape.size[1], shape.size[2]), colorOf(shape.color || MISSING));
            }
            for (const [shape, instances] of solids) parts.kinds.set(shape, instances);
            parts.count += model.shapes.length;
            used += model.shapes.length;
        }
        for (const placement of model.placements) {
            let found = file.found.get(placement.model);
            if (found === undefined) file.found.set(placement.model, found = await find(file, placement.model));
            let inner = found ? flat.get(found.model) : standIn;
            if (!found) problems.length < 200 && problems.push(`${where(file, placement.line)}: no model "${placement.model}" in this file, its includes or the files beside it`);
            if (!inner) {
                if (found.model === model || above.includes(found.model)) { problems.push(`${where(file, placement.line)}: placing "${placement.model}" here makes a cycle`); continue; }
                inner = await flatten(found.model, found.file, [...above, model]);
            }
            if (used + inner.count > MAX_INSTANCES || parts.copies.length + inner.copies.length > MAX_COPIES) {
                if (!full) problems.push(`${where(file, placement.line)}: too much to draw; this and more is left out`);
                full = true;
                continue;
            }
            used += inner.count;
            addParts(THREE, parts, inner, matrixOf(THREE, placement.position, placement.rotation, placement.scale, placement.scale, placement.scale));
        }
        flat.set(model, parts);
        return parts;
    }

    const main = await addFile(name, text), models = main.models, keys = main.keys;
    // Several models can be shown at once in two ways: in a row (assets, each made around its
    // own origin) or in place (the pieces of one scene, each where its coordinates put it; of
    // these only the models that no other model of the file places, the rest being their parts).
    const placed = new Set();
    for (const model of models) for (const placement of model.placements) placed.add(placement.model);
    const roots = models.filter(model => !placed.has(model.name));
    // From where to where a model reaches along X and Z.
    const reachOf = parts => {
        const reach = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
        for (const [key, instances] of parts.kinds) reachXZ(kinds.get(key), instances, reach);
        for (const copy of parts.copies) {
            const box = new THREE.Box3().setFromObject(copy.object).applyMatrix4(copy.matrix);
            Object.assign(reach, { minX: Math.min(reach.minX, box.min.x), maxX: Math.max(reach.maxX, box.max.x), minZ: Math.min(reach.minZ, box.min.z), maxZ: Math.max(reach.maxZ, box.max.z) });
        }
        return reach;
    };
    // What suits the file (spec: the key "layout" says it, "row" or "place"). Without the key:
    // a file with one scene opens on it, one with several scenes shows them in place; models
    // without placements are assets if most of them stand on their origin, else pieces in place.
    if (pick === null || pick === undefined) {
        const scenes = roots.filter(model => model.placements.length);
        if (keys.layout === 'row') pick = ALL_IN_A_ROW;
        else if (keys.layout === 'place') pick = ALL_IN_PLACE;
        else if (scenes.length === 1) pick = models.indexOf(scenes[0]);
        else if (scenes.length > 1) pick = ALL_IN_PLACE;
        else if (models.some(model => model.placements.length)) pick = models.findIndex(model => model.placements.length);   // only cycles: the first of them
        else {
            let centred = 0, filled = 0;
            for (const model of models) {
                const reach = reachOf(flat.get(model) || await flatten(model, main, []));
                if (!(reach.maxX >= reach.minX)) continue;
                filled++;
                const slackX = (reach.maxX - reach.minX) * 0.05, slackZ = (reach.maxZ - reach.minZ) * 0.05;
                if (reach.minX <= slackX && reach.maxX >= -slackX && reach.minZ <= slackZ && reach.maxZ >= -slackZ) centred++;
            }
            pick = filled > 1 && centred * 2 < filled ? ALL_IN_PLACE : ALL_IN_A_ROW;
        }
    }
    if (pick !== ALL_IN_PLACE && !(pick >= 0 && pick < models.length)) pick = ALL_IN_A_ROW;
    let all = emptyParts();
    if (pick >= 0) {
        all = await flatten(models[pick], main, []);
    } else if (pick === ALL_IN_PLACE) {
        for (const model of roots.length ? roots : models) addParts(THREE, all, flat.get(model) || await flatten(model, main, []), IDENTITY);
    } else {   // along X: each moved so that it begins where the one before ended, plus a gap
        let x = 0;
        for (const model of models) {
            const parts = flat.get(model) || await flatten(model, main, []), reach = reachOf(parts);
            if (!(reach.maxX >= reach.minX)) continue;   // nothing in it
            addParts(THREE, all, parts, matrixOf(THREE, [models.length > 1 ? x - reach.minX : 0, 0, 0], [0, 0, 0], 1, 1, 1));
            x += (reach.maxX - reach.minX) + Math.max(0.5, (reach.maxX - reach.minX) * 0.25);
        }
    }
    const group = new THREE.Group();
    for (const [key, instances] of all.kinds) addInstances(THREE, group, kinds.get(key), instances);
    for (const copy of all.copies) {
        const holder = new THREE.Group();
        holder.add(copy.object.clone(true));
        holder.applyMatrix4(copy.matrix);
        group.add(holder);
    }

    const one = pick >= 0 ? models[pick] : null;
    const summary = [
        one ? (one.path !== null ? 'mesh file' : [one.shapes.length && plural(one.shapes.length, 'shape'), one.placements.length && plural(one.placements.length, 'placement')].filter(Boolean).join(', ') || 'empty')
            : pick === ALL_IN_PLACE ? plural(roots.length || models.length, 'model') + ' in place' : plural(models.length, 'model'),
        keys.forward && keys.forward !== '+z' ? `faces ${keys.forward}` : '',
    ].filter(Boolean).join(', ');
    return { object: group, title: keys.title || '', items: models.map(model => model.name), pick, roots: (roots.length || models.length), problems, summary };
}

return { parse, build };
})();
