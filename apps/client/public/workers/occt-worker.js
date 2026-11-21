/* Reads STEP and IGES files in the visitor's browser with OpenCASCADE
 * (occt-import-js, WebAssembly). Nothing is uploaded. Classic worker so the
 * Emscripten build loads exactly as its authors ship it. */
importScripts('/vendor/occt/occt-import-js.js');

let ready = null;

onmessage = async (ev) => {
  try {
    ready = ready || occtimportjs({ locateFile: (p) => '/vendor/occt/' + p });
    const occt = await ready;
    const params = {
      linearUnit: 'millimeter',
      linearDeflectionType: 'bounding_box_ratio',
      linearDeflection: 0.001,
      angularDeflection: 0.5,
    };
    const res = occt.ReadFile(ev.data.format, ev.data.buffer, params);
    if (!res || !res.success) {
      postMessage({ ok: false, error: 'read' });
      return;
    }
    const meshes = res.meshes.map((m, i) => ({
      name: (m.name || '').trim() || 'Part ' + (i + 1),
      position: Float32Array.from(m.attributes.position.array),
      index: m.index ? Uint32Array.from(m.index.array) : null,
    }));
    const transfer = [];
    for (const m of meshes) {
      transfer.push(m.position.buffer);
      if (m.index) transfer.push(m.index.buffer);
    }
    postMessage({ ok: true, meshes }, transfer);
  } catch (e) {
    postMessage({ ok: false, error: String((e && e.message) || e) });
  }
};
