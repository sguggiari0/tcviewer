// Worker: reads a STEP file (CAD) with OpenCascade compiled to WebAssembly and hands back its
// shapes as triangles. In a worker because that can take seconds, during which the page stays
// usable, and so that it can simply be ended when the view moves on.
//
//   in:   the file, as an ArrayBuffer
//   out:  { root: { name, meshes: [index], children: [...] },
//           meshes: [{ name, color: [r, g, b] | null, position, normal | null, index }] }
//         or { error }
'use strict';
importScripts('vendor/occt/occt-import-js.js');

onmessage = async e => {
    try {
        const occt = await occtimportjs({ locateFile: name => 'vendor/occt/' + name });
        const result = occt.ReadStepFile(new Uint8Array(e.data), null);
        if (!result || !result.success) throw new Error('the STEP file could not be read');
        const transfer = [];
        const meshes = result.meshes.map(mesh => {
            const position = new Float32Array(mesh.attributes.position.array);
            const normal = mesh.attributes.normal ? new Float32Array(mesh.attributes.normal.array) : null;
            const index = new Uint32Array(mesh.index.array);
            transfer.push(position.buffer, index.buffer, ...(normal ? [normal.buffer] : []));
            return { name: mesh.name, color: mesh.color || null, position, normal, index };
        });
        const node = n => ({ name: n.name, meshes: n.meshes || [], children: (n.children || []).map(node) });
        postMessage({ root: node(result.root), meshes }, transfer);
    } catch (error) {
        postMessage({ error: String(error && error.message || error) });
    }
};
