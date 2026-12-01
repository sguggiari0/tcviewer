// Readers for two 3D formats three.js has no loader for, loaded when such a file is to be
// shown: X3D (XML) and DirectX .x (text). They build three.js objects from what such files
// usually hold: a hierarchy of transforms, meshes with normals and texture coordinates, and
// simple materials with a colour and a picture. `THREE` is the three.js module, `texture`
// turns a file name from the model into a three.js texture.
'use strict';
window.tcvModelFormats = (() => {

const numbers = text => (text || '').trim().split(/[\s,]+/).filter(Boolean).map(Number);

// A mesh from polygons: `faces` are arrays of corners { vertex, normal, uv } (indices into
// the flat arrays); polygons with more than three corners are cut into a fan of triangles.
function buildMesh(THREE, faces, positions, normals, uvs, material) {
    const position = [], normal = [], uv = [];
    const put = corner => {
        position.push(positions[corner.vertex * 3] || 0, positions[corner.vertex * 3 + 1] || 0, positions[corner.vertex * 3 + 2] || 0);
        if (normals) normal.push(normals[corner.normal * 3] || 0, normals[corner.normal * 3 + 1] || 0, normals[corner.normal * 3 + 2] || 0);
        if (uvs) uv.push(uvs[corner.uv * 2] || 0, uvs[corner.uv * 2 + 1] || 0);
    };
    for (const face of faces) for (let i = 1; i + 1 < face.length; i++) { put(face[0]); put(face[i]); put(face[i + 1]); }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    if (uvs) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    if (normals) geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    else geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, material);
}

// --- X3D ---------------------------------------------------------------------------

function parseX3D(text, THREE, texture) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const scene = doc.querySelector('Scene');
    if (!scene || doc.querySelector('parsererror')) throw new Error('not an X3D file');
    const defined = {};
    for (const el of doc.querySelectorAll('[DEF]')) defined[el.getAttribute('DEF')] = el;
    const resolve = el => el && el.hasAttribute('USE') ? defined[el.getAttribute('USE')] || el : el;
    const child = (el, name) => resolve([...el.children].find(c => c.localName === name));
    const vector = (el, name, fallback) => { const v = numbers(el.getAttribute(name)); return v.length >= fallback.length ? v : fallback; };

    const material = appearance => {
        const m = appearance && child(appearance, 'Material'), image = appearance && child(appearance, 'ImageTexture');
        const result = new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0 });
        if (m) {
            result.color.setRGB(...vector(m, 'diffuseColor', [0.8, 0.8, 0.8]), THREE.SRGBColorSpace);
            const transparency = Number(m.getAttribute('transparency')) || 0;
            if (transparency > 0) Object.assign(result, { transparent: true, opacity: 1 - transparency });
        }
        const url = image && (image.getAttribute('url') || '').replace(/^\s*"?([^"]*)"?.*$/s, '$1');
        if (url) result.map = texture(url);
        return result;
    };
    const shape = el => {
        const set = child(el, 'IndexedFaceSet') || child(el, 'IndexedTriangleSet') || child(el, 'TriangleSet');
        const coordinate = set && child(set, 'Coordinate');
        if (!coordinate) return null;
        const positions = numbers(coordinate.getAttribute('point')), normalEl = child(set, 'Normal'), uvEl = child(set, 'TextureCoordinate');
        const perVertex = set.getAttribute('normalPerVertex') !== 'false';
        const normals = normalEl && perVertex ? numbers(normalEl.getAttribute('vector')) : null, uvs = uvEl ? numbers(uvEl.getAttribute('point')) : null;
        const split = name => { const faces = [[]]; for (const i of numbers(set.getAttribute(name))) i < 0 ? faces.push([]) : faces[faces.length - 1].push(i); return faces.filter(f => f.length); };
        let faces;
        if (set.localName === 'IndexedFaceSet') {
            const coord = split('coordIndex'), normalIndex = set.hasAttribute('normalIndex') ? split('normalIndex') : null, uvIndex = set.hasAttribute('texCoordIndex') ? split('texCoordIndex') : null;
            faces = coord.map((face, f) => face.map((vertex, c) => ({ vertex, normal: normalIndex?.[f]?.[c] ?? vertex, uv: uvIndex?.[f]?.[c] ?? vertex })));
        } else {
            const index = set.hasAttribute('index') ? numbers(set.getAttribute('index')) : positions.map((_, i) => i).slice(0, positions.length / 3);
            faces = [];
            for (let i = 0; i + 2 < index.length; i += 3) faces.push([0, 1, 2].map(c => ({ vertex: index[i + c], normal: index[i + c], uv: index[i + c] })));
        }
        const mesh = buildMesh(THREE, faces, positions, normals, uvs, material(child(el, 'Appearance')));
        if (set.getAttribute('solid') === 'false') mesh.material.side = THREE.DoubleSide;
        return mesh;
    };
    let built = 0;   // nodes made so far: a file can reuse (USE) what it defined, any number of times over
    const walk = (el, parent, depth = 0) => {
        if (depth > 100) throw new Error('the X3D file is nested too deeply');
        for (let node of el.children) {
            node = resolve(node);
            const name = node.localName;
            if (++built > 200000) throw new Error('the X3D file describes too much');
            if (name === 'Transform' || name === 'Group' || name === 'Collision' || name === 'Anchor' || name === 'Switch') {
                const group = new THREE.Group();
                group.name = node.getAttribute('DEF') || '';
                if (name === 'Transform') {
                    group.position.fromArray(vector(node, 'translation', [0, 0, 0]));
                    group.scale.fromArray(vector(node, 'scale', [1, 1, 1]));
                    const [x, y, z, angle] = vector(node, 'rotation', [0, 0, 1, 0]);
                    group.quaternion.setFromAxisAngle(new THREE.Vector3(x, y, z).normalize(), angle);
                }
                parent.add(group);
                walk(node, group, depth + 1);
            } else if (name === 'Shape') {
                const mesh = shape(node);
                if (mesh) parent.add(mesh);
            } else if (name === 'DirectionalLight' || name === 'PointLight' || name === 'SpotLight') {
                if (node.getAttribute('on') === 'false') continue;
                const color = new THREE.Color().setRGB(...vector(node, 'color', [1, 1, 1]), THREE.SRGBColorSpace), intensity = (Number(node.getAttribute('intensity')) || 1) * Math.PI;
                const light = name === 'DirectionalLight' ? new THREE.DirectionalLight(color, intensity) : name === 'PointLight' ? new THREE.PointLight(color, intensity, 0, 0) : new THREE.SpotLight(color, intensity, 0, Number(node.getAttribute('cutOffAngle')) || Math.PI / 4, 0.3, 0);
                if (name !== 'DirectionalLight') light.position.fromArray(vector(node, 'location', [0, 0, 0]));
                if (name !== 'PointLight') {   // shines along its direction: towards a target placed there
                    const direction = new THREE.Vector3().fromArray(vector(node, 'direction', [0, 0, -1]));
                    if (name === 'DirectionalLight') light.position.copy(direction).negate();
                    else { light.target.position.copy(light.position).add(direction); parent.add(light.target); }
                }
                parent.add(light);
            }
        }
    };
    const root = new THREE.Group();
    walk(scene, root);
    return root;
}

// --- DirectX .x (text) ------------------------------------------------------------------

function parseX(text, THREE, texture) {
    if (!/^xof \d{4}txt/.test(text)) throw new Error(/^xof /.test(text) ? 'binary or compressed DirectX files are not supported' : 'not a DirectX file');
    // Tokens: names, numbers, strings, braces; commas and semicolons only separate.
    const tokens = text.slice(16).replace(/(\/\/|#)[^\n]*/g, '').match(/"[^"]*"|[{}]|<[^>]*>|[^\s{},;"<]+/g) || [];
    let at = 0;
    // A data object: Type [name] { values and nested objects }. Templates are skipped.
    const object = () => {
        const node = { type: tokens[at++], name: '', values: [], children: [] };
        if (tokens[at] !== '{') node.name = tokens[at++];
        if (tokens[at++] !== '{') throw new Error('unexpected content in the DirectX file');
        while (at < tokens.length && tokens[at] !== '}') {
            const token = tokens[at];
            if (token === '{') { node.children.push({ type: 'Reference', name: tokens[at + 1], values: [], children: [] }); at += 3; continue; }   // { name }: something defined elsewhere
            if (/^[A-Za-z_]/.test(token) && (tokens[at + 1] === '{' || tokens[at + 2] === '{')) node.children.push(object());
            else { node.values.push(token[0] === '"' ? token.slice(1, -1) : token[0] === '<' ? token : Number(token)); at++; }
        }
        at++;
        return node;
    };
    const top = [];
    while (at < tokens.length) {
        if (tokens[at] === 'template') { while (at < tokens.length && tokens[at] !== '}') at++; at++; continue; }
        if (!/^[A-Za-z_]/.test(tokens[at])) { at++; continue; }
        top.push(object());
    }

    const material = node => {
        const v = node.values, result = new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0 });
        result.color.setRGB(v[0] ?? 0.8, v[1] ?? 0.8, v[2] ?? 0.8, THREE.SRGBColorSpace);
        if (v[3] < 1) Object.assign(result, { transparent: true, opacity: v[3] });
        const file = node.children.find(c => c.type === 'TextureFilename');
        if (file && typeof file.values[0] === 'string' && file.values[0]) result.map = texture(file.values[0].replace(/\\\\/g, '/').replace(/\\/g, '/'));
        return result;
    };
    const named = Object.create(null);   // by the names in the file, and nothing else
    for (const node of top) if (node.type === 'Material') named[node.name] = material(node);

    const mesh = node => {
        // n vertices (x y z), then m faces (count, indices...)
        const readFaces = (v, from) => {
            const faces = [];
            let i = from + 1;
            for (let f = 0; f < v[from] && i < v.length; f++) {
                const n = v[i];
                if (!(n >= 0)) break;   // not a count: no file to go on with
                faces.push(v.slice(i + 1, i + 1 + n));
                i += 1 + n;
            }
            return faces;
        };
        // DirectX is left-handed: z is mirrored, which also turns the faces the other way round.
        const mirror = list => list.map((n, i) => i % 3 === 2 ? -n : n);
        const v = node.values, count = v[0], positions = mirror(v.slice(1, 1 + count * 3)), faces = readFaces(v, 1 + count * 3).map(face => face.reverse());
        const normalNode = node.children.find(c => c.type === 'MeshNormals'), uvNode = node.children.find(c => c.type === 'MeshTextureCoords');
        const list = node.children.find(c => c.type === 'MeshMaterialList');
        const normals = normalNode ? mirror(normalNode.values.slice(1, 1 + normalNode.values[0] * 3)) : null;
        const normalFaces = normalNode ? readFaces(normalNode.values, 1 + normalNode.values[0] * 3).map(face => face.reverse()) : null;
        const uvs = uvNode ? uvNode.values.slice(1, 1 + uvNode.values[0] * 2).map((n, i) => i % 2 ? 1 - n : n) : null;   // v runs downwards in DirectX
        const materials = list ? list.children.map(c => c.type === 'Material' ? material(c) : c.type === 'Reference' ? named[c.name] : null).filter(Boolean) : [];
        const corners = faces.map((face, f) => face.map((vertex, c) => ({ vertex, normal: normalFaces?.[f]?.[c] ?? vertex, uv: vertex })));
        const result = buildMesh(THREE, corners, positions, normals && normalFaces ? normals : null, uvs, materials[0] || new THREE.MeshStandardMaterial({ color: 0xb0b0b0, roughness: 0.7 }));
        // Some exporters write normals that point into the surface. They are turned round if, by
        // the way the triangles wind, most of them point the wrong way.
        const p = result.geometry.attributes.position.array, n = result.geometry.attributes.normal.array;
        let agreeing = 0;
        for (let i = 0; i + 8 < p.length; i += 9) {
            const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2], bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
            agreeing += Math.sign((ay * bz - az * by) * n[i] + (az * bx - ax * bz) * n[i + 1] + (ax * by - ay * bx) * n[i + 2]);
        }
        if (agreeing < 0) for (let i = 0; i < n.length; i++) n[i] = -n[i];
        // Several materials: each face names one; the triangles are grouped accordingly.
        if (materials.length > 1 && list) {
            const which = list.values.slice(2, 2 + list.values[1]);
            let start = 0;
            faces.forEach((face, f) => { const n = Math.max(0, face.length - 2) * 3; result.geometry.addGroup(start, n, Math.min(which[f] || 0, materials.length - 1)); start += n; });
            result.material = materials;
        }
        result.name = node.name;
        return result;
    };
    const frame = (node, parent) => {
        const group = new THREE.Group();
        group.name = node.name;
        const matrix = node.children.find(c => c.type === 'FrameTransformMatrix');
        if (matrix && matrix.values.length >= 16) {   // rows of a matrix for row vectors: the columns three.js stores
            group.matrix.fromArray(matrix.values.slice(0, 16).map((n, i) => [2, 6, 8, 9, 11, 14].includes(i) ? -n : n));   // mirrored in z, as the meshes are
            group.matrix.decompose(group.position, group.quaternion, group.scale);
        }
        for (const c of node.children) c.type === 'Frame' ? frame(c, group) : c.type === 'Mesh' && group.add(mesh(c));
        parent.add(group);
    };
    const root = new THREE.Group();
    for (const node of top) node.type === 'Frame' ? frame(node, root) : node.type === 'Mesh' && root.add(mesh(node));
    return root;
}

return { parseX3D, parseX };
})();
