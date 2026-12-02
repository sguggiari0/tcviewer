// Fewer, larger things to draw. A model of thousands of small objects is slow to draw because
// each object is drawn by itself, however small. Loaded for models with many objects and no
// skeleton or animation (nothing in them moves), this
//
//   1. draws objects that share their geometry and material as instances of one mesh, and
//   2. merges the other small objects that share a material into one mesh.
//
// What is see-through, hidden, drawn in parts, or stored in an unusual way is left as it is.
'use strict';
window.tcvBatch = (THREE, root) => {
    const SMALL = 16384;        // vertices: larger objects gain nothing from being merged
    const CHUNK = 1000000;      // vertices in one merged mesh
    root.updateMatrixWorld(true);
    const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert(), matrix = new THREE.Matrix4();
    const drawn = node => { for (let at = node; at; at = at.parent) if (!at.visible) return false; return true; };

    const candidates = [];
    root.traverse(node => {
        if (!node.isMesh || node.isSkinnedMesh || node.isInstancedMesh || node.isBatchedMesh || !node.material || Array.isArray(node.material) || node.renderOrder) return;
        const geometry = node.geometry, material = node.material;
        if (!geometry || !geometry.attributes.position || !drawn(node)) return;
        if (Object.keys(geometry.morphAttributes).length || geometry.groups.length > 1 || geometry.drawRange.start !== 0 || geometry.drawRange.count !== Infinity) return;
        if (material.transparent || material.opacity < 1) return;   // these are drawn back to front, object by object
        candidates.push(node);
    });

    // An object that is drawn as part of something else: taken out, or emptied if others hang on it.
    const empty = new THREE.BufferGeometry();
    const retire = node => { if (node.children.length) node.geometry = empty; else node.removeFromParent(); };
    const adopt = (mesh, material) => {
        Object.assign(mesh.userData, { shown: true, material });   // as the viewer marks every mesh
        root.add(mesh);
    };
    let retired = 0;

    // 1. The same geometry with the same material, several times: instances.
    const repeated = new Map(), single = [];
    for (const node of candidates) {
        const mirrored = matrix.multiplyMatrices(toRoot, node.matrixWorld).determinant() < 0;   // instances cannot be mirrored
        const key = node.geometry.uuid + node.material.uuid;
        if (mirrored) single.push(node);
        else if (repeated.has(key)) repeated.get(key).push(node);
        else repeated.set(key, [node]);
    }
    for (const nodes of repeated.values()) {
        if (nodes.length < 2) { single.push(nodes[0]); continue; }
        const mesh = new THREE.InstancedMesh(nodes[0].geometry, nodes[0].material, nodes.length);
        nodes.forEach((node, index) => mesh.setMatrixAt(index, matrix.multiplyMatrices(toRoot, node.matrixWorld)));
        mesh.computeBoundingBox();
        mesh.computeBoundingSphere();
        nodes.forEach(retire);
        retired += nodes.length;
        adopt(mesh, nodes[0].material);
    }

    // 2. Small objects of one material, stored alike: one mesh.
    const groups = new Map();
    for (const node of single) {
        const attributes = node.geometry.attributes;
        if (attributes.position.count > SMALL) continue;
        const usual = Object.entries(attributes).every(([name, attribute]) => !attribute.isInterleavedBufferAttribute &&
            (!/^(position|normal|tangent)$/.test(name) || attribute.array instanceof Float32Array));
        if (!usual || (node.geometry.index && node.geometry.index.isInterleavedBufferAttribute)) continue;
        const key = node.material.uuid + Object.keys(attributes).sort().map(name => `${name}:${attributes[name].itemSize}:${attributes[name].array.constructor.name}:${attributes[name].normalized}`).join();
        if (groups.has(key)) groups.get(key).push(node); else groups.set(key, [node]);
    }
    const normalMatrix = new THREE.Matrix3(), point = new THREE.Vector3();
    const merge = nodes => {
        let vertices = 0, corners = 0;
        for (const node of nodes) {
            vertices += node.geometry.attributes.position.count;
            corners += node.geometry.index ? node.geometry.index.count : node.geometry.attributes.position.count;
        }
        const first = nodes[0].geometry.attributes, arrays = {}, index = new Uint32Array(corners);
        for (const [name, attribute] of Object.entries(first)) arrays[name] = new attribute.array.constructor(vertices * attribute.itemSize);
        let vertex = 0, corner = 0;
        for (const node of nodes) {
            const geometry = node.geometry, count = geometry.attributes.position.count;
            matrix.multiplyMatrices(toRoot, node.matrixWorld);
            normalMatrix.getNormalMatrix(matrix);
            const mirrored = matrix.determinant() < 0;
            for (const [name, attribute] of Object.entries(geometry.attributes)) {
                const size = attribute.itemSize, target = arrays[name], from = vertex * size;
                target.set(attribute.array.subarray(0, count * size), from);
                if (name === 'position') for (let i = 0; i < count; i++) point.fromArray(target, from + i * 3).applyMatrix4(matrix).toArray(target, from + i * 3);
                else if (name === 'normal') for (let i = 0; i < count; i++) point.fromArray(target, from + i * 3).applyMatrix3(normalMatrix).normalize().toArray(target, from + i * 3);
                else if (name === 'tangent') {
                    for (let i = 0; i < count; i++) {
                        point.fromArray(target, from + i * size).transformDirection(matrix).toArray(target, from + i * size);
                        if (mirrored && size === 4) target[from + i * 4 + 3] = -target[from + i * 4 + 3];
                    }
                }
            }
            // The corners of the triangles, counted from this object's first vertex; a mirrored object's the other way round.
            const source = geometry.index ? geometry.index.array : null, total = source ? geometry.index.count : count;
            const second = mirrored ? 2 : 1, third = mirrored ? 1 : 2;
            for (let i = 0; i + 2 < total; i += 3) {
                index[corner + i] = (source ? source[i] : i) + vertex;
                index[corner + i + 1] = (source ? source[i + second] : i + second) + vertex;
                index[corner + i + 2] = (source ? source[i + third] : i + third) + vertex;
            }
            vertex += count;
            corner += total;
        }
        const merged = new THREE.BufferGeometry();
        for (const [name, attribute] of Object.entries(first)) merged.setAttribute(name, new THREE.BufferAttribute(arrays[name], attribute.itemSize, attribute.normalized));
        merged.setIndex(new THREE.BufferAttribute(index, 1));
        nodes.forEach(retire);
        retired += nodes.length;
        adopt(new THREE.Mesh(merged, nodes[0].material), nodes[0].material);
    };
    for (const nodes of groups.values()) {
        for (let from = 0; from < nodes.length;) {   // in chunks, so that not all of it is drawn when a part is in view
            let to = from, vertices = 0;
            while (to < nodes.length && (to === from || vertices + nodes[to].geometry.attributes.position.count <= CHUNK)) vertices += nodes[to++].geometry.attributes.position.count;
            if (to - from > 1) merge(nodes.slice(from, to));
            from = to;
        }
    }
    return retired;
};
