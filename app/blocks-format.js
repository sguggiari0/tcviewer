// The "Block Assets" formats: models built from simple solids (.blocks.csv) and maps that place
// such models and external meshes (.map.csv). Loaded when such a file is to be shown.
//
// This file follows the format's specification section by section, and keeps three things
// apart so that a change to the format touches one place only:
//
//   1. reading lines            readLines()            (spec 1: fields, comments, metadata)
//   2. the two file types       parseAssets(), parseMap()   (spec 2 and 3: what each line means)
//   3. turning them into 3D     SHAPES, buildScene()   (spec 2.4: what each shape looks like)
//
// The parsers know nothing of 3D and return plain data plus a list of problems (with line
// numbers); a file with problems is still shown as far as it can be read.
//
//   parseAssets(text) -> { title, models: [{ name, line, tags, parts: [{ name, line, color, position, size, rotation, shape }] }], problems }
//   parseMap(text)    -> { title, prefabs: { name: path }, maps: [{ name, line, placements: [{ prefab, line, position, rotation, scale }] }], problems }
'use strict';
window.tcvBlocks = (() => {

// --- 1. lines (spec 1) -------------------------------------------------------------

// The lines that carry data, as { number, fields }, and the metadata comments as { number, key, value }.
function readLines(text) {
    const lines = [], metadata = [];
    text.split(/\r?\n/).forEach((raw, index) => {
        const line = raw.trim();
        if (!line) return;
        if (line.startsWith('#')) {
            const meta = /^#\s*([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
            if (meta) metadata.push({ number: index + 1, key: meta[1].toLowerCase(), value: meta[2].trim() });
            return;
        }
        lines.push({ number: index + 1, fields: line.split(',').map(field => field.trim()) });
    });
    return { lines, metadata };
}

// A finite decimal number, or null.
const number = text => /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text) && isFinite(Number(text)) ? Number(text) : null;
// "#rrggbb" (the # is optional, case is ignored) as "#rrggbb" in lower case, or null.
const colour = text => /^#?[0-9a-fA-F]{6}$/.test(text) ? '#' + text.replace('#', '').toLowerCase() : null;
const title = metadata => (metadata.find(item => item.key === 'title') || { value: '' }).value;

// --- 2. asset files (spec 2) -----------------------------------------------------------

const SHAPE_NAMES = ['box', 'cylinder', 'sphere', 'wedge', 'cornerwedge'];
// What a shape demands of a part's size (spec 2.4); returns what is wrong, or ''.
const SHAPE_RULES = {
    cylinder: ([sx, , sz]) => Math.abs(sx - sz) > 1e-6 * Math.max(sx, sz) ? 'a cylinder needs sx = sz' : '',
    sphere: ([sx, sy, sz]) => Math.max(Math.abs(sx - sy), Math.abs(sx - sz)) > 1e-6 * Math.max(sx, sy, sz) ? 'a sphere needs sx = sy = sz' : '',
};

function parseAssets(text) {
    const { lines, metadata } = readLines(text), problems = [], models = [], globalColors = {};
    const problem = (line, what) => problems.push(`line ${line}: ${what}`);
    let model = null;
    for (const { number: line, fields } of lines) {
        const count = fields.length;
        if (count === 1) {   // name: starts a new model
            if (models.some(m => m.name === fields[0])) problem(line, `model "${fields[0]}" is defined twice`);
            model = { name: fields[0], line, tags: [], colors: {}, parts: [] };
            models.push(model);
        } else if (count === 2) {   // color,#rrggbb: global before the first model, else the model's own
            const value = colour(fields[1]);
            if (!value) problem(line, `"${fields[1]}" is not a colour (#rrggbb)`);
            else (model ? model.colors : globalColors)[fields[0]] = value;
        } else if (count === 8 || count === 9 || count === 11 || count === 12) {   // a part
            if (!model) { problem(line, 'a part before the first model name'); continue; }
            const rotated = count >= 11, shape = count === 9 ? fields[8] : count === 12 ? fields[11] : 'box';
            const numbers = fields.slice(2, rotated ? 11 : 8).map(number);
            if (numbers.includes(null)) { problem(line, 'a number is missing or malformed'); continue; }
            const part = { name: fields[0], line, colorName: fields[1], position: numbers.slice(0, 3), size: numbers.slice(3, 6),
                rotation: rotated ? numbers.slice(6, 9) : [0, 0, 0], shape };
            if (!SHAPE_NAMES.includes(shape)) { problem(line, `unknown shape "${shape}"`); continue; }
            if (part.size.some(s => !(s > 0))) { problem(line, 'sizes must be greater than 0'); continue; }
            const broken = SHAPE_RULES[shape] ? SHAPE_RULES[shape](part.size) : '';
            if (broken) problem(line, broken);   // shown all the same, as large as its box
            if (model.parts.some(p => p.name === part.name)) problem(line, `part "${part.name}" appears twice in "${model.name}"`);
            model.parts.push(part);
        } else {
            problem(line, `${count} fields: no such line in an asset file`);
        }
    }
    // Tags: "# tags: a, b" directly after a model's name line (spec 2.5).
    for (const item of metadata.filter(item => item.key === 'tags')) {
        const owner = models.find(m => m.line === item.number - 1);
        if (owner) owner.tags = item.value.split(',').map(tag => tag.trim()).filter(Boolean);
    }
    // Colours by name: the model's own first, then the global ones (spec 2.2).
    for (const m of models) {
        for (const part of m.parts) {
            part.color = m.colors[part.colorName] || globalColors[part.colorName] || null;
            if (!part.color) problem(part.line, `colour "${part.colorName}" is not defined`);
        }
        delete m.colors;
    }
    return { title: title(metadata), models, problems };
}

// --- 2. map files (spec 3) -------------------------------------------------------------

function parseMap(text) {
    const { lines, metadata } = readLines(text), problems = [], maps = [], prefabs = {};
    const problem = (line, what) => problems.push(`line ${line}: ${what}`);
    let map = null;
    for (const { number: line, fields } of lines) {
        const count = fields.length;
        if (count === 1) {   // name: starts a new map
            if (maps.some(m => m.name === fields[0])) problem(line, `map "${fields[0]}" is defined twice`);
            map = { name: fields[0], line, placements: [] };
            maps.push(map);
        } else if (count === 2) {   // prefab,path: global to the file, wherever it stands
            if (fields[0] in prefabs) problem(line, `prefab "${fields[0]}" is defined twice`);
            else prefabs[fields[0]] = fields[1];
        } else if (count >= 5 && count <= 8) {   // a placement
            if (!map) { problem(line, 'a placement before the first map name'); continue; }
            const numbers = fields.slice(1).map(number);
            if (numbers.includes(null)) { problem(line, 'a number is missing or malformed'); continue; }
            const full = count >= 7, scaled = count === 6 || count === 8;   // 5: ry; 6: ry, scale; 7: rx, ry, rz; 8: rx, ry, rz, scale
            const placement = { prefab: fields[0], line, position: numbers.slice(0, 3),
                rotation: full ? numbers.slice(3, 6) : [0, numbers[3], 0], scale: scaled ? numbers[numbers.length - 1] : 1 };
            if (!(placement.scale > 0)) { problem(line, 'the scale must be greater than 0'); continue; }
            map.placements.push(placement);
        } else {
            problem(line, `${count} fields: no such line in a map file`);
        }
    }
    return { title: title(metadata), prefabs, maps, problems };
}

// --- 3. solids (spec 2.4) ---------------------------------------------------------------

// Each shape as a solid that fills the box from -0.5 to 0.5 on every axis, its primary axis
// +Y; a part scales it to its size. Solids given as triangles list corner points; which way
// round a triangle is listed does not matter (see solid()).
const P = { lbf: [-0.5, -0.5, 0.5], rbf: [0.5, -0.5, 0.5], lbb: [-0.5, -0.5, -0.5], rbb: [0.5, -0.5, -0.5], ltb: [-0.5, 0.5, -0.5], rtb: [0.5, 0.5, -0.5] };
const SHAPES = {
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

// Rotation as the format means it: Euler XYZ in degrees (spec 1).
const euler = (THREE, [rx, ry, rz]) => new THREE.Euler(rx * Math.PI / 180, ry * Math.PI / 180, rz * Math.PI / 180, 'XYZ');
const MISSING = '#ff00ff';   // for a part whose colour is not defined, and the stand-in for a prefab that cannot be had

// The parts of a model as matrices, relative to the model's origin.
function partMatrices(THREE, model) {
    return model.parts.map(part => ({
        shape: part.shape, color: part.color || MISSING,
        matrix: new THREE.Matrix4().compose(new THREE.Vector3(...part.position), new THREE.Quaternion().setFromEuler(euler(THREE, part.rotation)), new THREE.Vector3(...part.size)),
    }));
}

// Puts solids into a scene: one instanced mesh per shape and colour, however many parts there
// are (a map can place a model a thousand times).
function addSolids(THREE, group, solids) {
    const byKind = new Map();
    for (const item of solids) byKind.set(item.shape + item.color, [...(byKind.get(item.shape + item.color) || []), item]);
    for (const items of byKind.values()) {
        const material = new THREE.MeshStandardMaterial({ color: new THREE.Color(items[0].color), roughness: 0.75, metalness: 0 });
        const mesh = new THREE.InstancedMesh(SHAPES[items[0].shape](THREE), material, items.length);
        items.forEach((item, i) => mesh.setMatrixAt(i, item.matrix));
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingBox();
        mesh.computeBoundingSphere();
        group.add(mesh);
    }
}

// An asset file as a scene: one model (pick >= 0), or all of them side by side along X.
function buildAssets(THREE, assets, pick) {
    const group = new THREE.Group(), shown = pick >= 0 && assets.models[pick] ? [assets.models[pick]] : assets.models, solids = [];
    let x = 0;
    for (const model of shown) {
        const parts = partMatrices(THREE, model), box = new THREE.Box3();
        const corner = new THREE.Vector3();
        for (const part of parts) for (const sx of [-0.5, 0.5]) for (const sy of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) box.expandByPoint(corner.set(sx, sy, sz).applyMatrix4(part.matrix));
        if (box.isEmpty()) continue;
        // Side by side: each model moved so that its box begins where the one before ended, plus a gap.
        const shift = shown.length > 1 ? new THREE.Matrix4().makeTranslation(x - box.min.x, 0, 0) : new THREE.Matrix4();
        for (const part of parts) solids.push({ ...part, matrix: shift.clone().multiply(part.matrix) });
        x += (box.max.x - box.min.x) + Math.max(0.5, (box.max.x - box.min.x) * 0.25);
    }
    addSolids(THREE, group, solids);
    return group;
}

// A map as a scene. `models` are the models of the asset files read with it, by name;
// `loadPrefab(path)` resolves to the 3D object of an external model file (or rejects).
async function buildMap(THREE, parsed, pick, models, loadPrefab, problems) {
    const group = new THREE.Group(), map = parsed.maps[Math.max(0, pick)] || { placements: [] }, solids = [], meshes = {};
    // The external models this map uses, each loaded once.
    await Promise.all([...new Set(map.placements.map(p => p.prefab))].filter(name => name in parsed.prefabs).map(async name => {
        meshes[name] = await loadPrefab(parsed.prefabs[name]).catch(e => { problems.push(`prefab "${name}" (${parsed.prefabs[name]}): ${e && e.message || e}`); return null; });
    }));
    const partsOf = {};
    for (const placement of map.placements) {
        const name = placement.prefab;
        // Scale, then rotation, then translation (spec 3.3).
        const matrix = new THREE.Matrix4().compose(new THREE.Vector3(...placement.position), new THREE.Quaternion().setFromEuler(euler(THREE, placement.rotation)),
            new THREE.Vector3(placement.scale, placement.scale, placement.scale));
        if (name in parsed.prefabs) {   // a prefab of this file comes first (spec 3.3)
            if (meshes[name]) {
                const copy = meshes[name].clone(true);
                const holder = new THREE.Group();
                holder.add(copy);
                holder.applyMatrix4(matrix);
                group.add(holder);
            } else {
                solids.push({ shape: 'box', color: MISSING, matrix: matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.5, 0)) });   // a box a meter large where it would stand
            }
        } else if (models[name]) {
            for (const part of partsOf[name] || (partsOf[name] = partMatrices(THREE, models[name]))) solids.push({ ...part, matrix: matrix.clone().multiply(part.matrix) });
        } else {
            problems.push(`line ${placement.line}: "${name}" is neither a prefab of this file nor a model of an asset file beside it`);
            solids.push({ shape: 'box', color: MISSING, matrix: matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.5, 0)) });
        }
    }
    addSolids(THREE, group, solids);
    return group;
}

// What the viewer asks for: the scene of a file, the names to choose from, and the problems.
//   kind      'assets' | 'map'
//   pick      which model / map to show (-1: all models of an asset file)
//   readAssets()        resolves to the texts of the asset files beside a map: [{ name, text }]
//   loadPrefab(path)    resolves to the 3D object of an external model, path as written in the file
async function build(THREE, { kind, text, pick, readAssets, loadPrefab }) {
    if (kind === 'assets') {
        const assets = parseAssets(text);
        return { object: buildAssets(THREE, assets, pick), title: assets.title, items: assets.models.map(m => m.name), problems: assets.problems,
            summary: assets.models.length === 1 ? '1 model' : `${assets.models.length} models` };
    }
    const parsed = parseMap(text), problems = [...parsed.problems], models = {};
    for (const file of await readAssets()) {
        const assets = parseAssets(file.text);
        for (const problem of assets.problems) problems.push(`${file.name}, ${problem}`);
        for (const model of assets.models) {
            if (models[model.name]) problems.push(`${file.name}: model "${model.name}" is also in another asset file`);
            else models[model.name] = model;
        }
    }
    const object = await buildMap(THREE, parsed, pick, models, loadPrefab, problems), map = parsed.maps[Math.max(0, pick)];
    return { object, title: parsed.title, items: parsed.maps.map(m => m.name), problems,
        summary: map ? `${map.placements.length.toLocaleString('en-US')} placement${map.placements.length === 1 ? '' : 's'}` : 'no map' };
}

return { parseAssets, parseMap, build };
})();
