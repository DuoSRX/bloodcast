// GpuScene's draw table is also a WGSL storage buffer. firstInstance selects
// the material, so a frame needs just one vertex and one draw-table upload.
const shader = `
struct Screen {
  logical: vec2f, inset: f32, maxInvW: f32,
  pixel: vec2f, wire: f32, shadow: f32,
  fogRam: u32, fogVert: u32, clampMin: u32, clampMax: u32,
  fogDensity: f32,
  fogTable: array<vec4u, 32>,
}
struct Draw {
  first: u32, count: u32, list: u32, isp: u32,
  tsp: u32, pcw: u32, texIndex: i32, cutoff: u32,
  clip: vec4u,
}
@group(0) @binding(0) var<uniform> screen: Screen;
@group(0) @binding(1) var<storage, read> calls: array<Draw>;
@group(1) @binding(0) var tex: texture_2d<f32>;
@group(1) @binding(1) var smp: sampler;
// 1 draws only the fill of a wireframe triangle, 2 only its edges.
override outline: u32 = 0u;

struct Varyings {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) color: vec4f,
  @location(2) offset: vec4f,
  @location(3) @interpolate(linear) bary: vec3f,
  @location(4) @interpolate(flat) draw: u32,
  @location(5) @interpolate(linear) invW: f32,
}
@vertex fn vs_main(@location(0) xyz: vec3f, @location(1) uv: vec2f,
                    @location(2) color: vec4f, @location(3) offset: vec4f,
                    @builtin(vertex_index) i: u32, @builtin(instance_index) draw: u32) -> Varyings {
  let xy = (xyz.xy + vec2f(screen.inset, 0)) / screen.logical;
  let ndc = xy * vec2f(2, -2) + vec2f(-1, 1);
  let z = clamp(xyz.z, 1e-20, screen.maxInvW);
  let w = 1.0 / z;
  // Fog needs screen-linear reciprocal W before depth normalization.
  // UV and both colors retain perspective interpolation.
  let pos = vec4f(ndc * w, min(w, (z / screen.maxInvW) * w), w);
  var bary = vec3f(0);
  bary[i % 3u] = 1.0;
  return Varyings(pos, uv, color, offset, bary, draw, xyz.z);
}

fn argb(word: u32) -> vec4f {
  return unpack4x8unorm(word).bgra;
}

fn fogFactor(invW: f32) -> f32 {
  let bits = bitcast<u32>(clamp(invW * screen.fogDensity, 1.0, 255.99998)) - 0x3f800000u;
  let i = bits >> 19u;
  let word = screen.fogTable[i >> 2u][i & 3u];
  return mix(f32(word >> 8u), f32(word & 255u), f32(bits & 0x7ffffu) / 524288.0) / 255.0;
}

@fragment fn fs_main(v: Varyings, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let dx = dpdx(v.bary);
  let dy = dpdy(v.bary);
  let d = calls[v.draw];
  let mode = (d.pcw >> 16u) & 3u;
  if (mode >= 2u) {
    let p = v.pos.xy * screen.pixel - vec2f(screen.inset, 0);
    let inside = all(p >= vec2f(d.clip.xy)) && all(p < vec2f(d.clip.zw));
    if (inside != (mode == 2u)) { discard; }
  }
  if ((d.list & 1u) != 0u) { return vec4f(0); }
  var c = v.color;
  if ((d.tsp & 0x100000u) == 0u) { c.a = 1.0; }
  if (d.list == 2u && (d.tsp & 0x02000000u) != 0u) {
    c = textureLoad(tex, vec2i(v.pos.xy), 0);
  } else {
    let fog = (d.tsp >> 22u) & 3u;
    if (fog == 3u) { c = vec4f(argb(screen.fogRam).rgb, fogFactor(v.invW)); }
    if (d.texIndex >= 0) {
      var t = textureSampleLevel(tex, smp, clamp(v.uv, vec2f(-65536), vec2f(65536)), 0.0);
      if ((d.tsp & 0x80000u) != 0u) { t.a = 1.0; }
      switch ((d.tsp >> 6u) & 3u) {
        case 0u: { c = t; }
        case 1u: { c = vec4f(c.rgb * t.rgb, t.a); }
        case 2u: { c = vec4f(mix(c.rgb, t.rgb, t.a), c.a); }
        default: { c *= t; }
      }
    }
    c = clamp(vec4f(c.rgb + v.offset.rgb, c.a), vec4f(0.0), vec4f(1.0));
    if ((d.tsp & 0x200000u) != 0u) { c = min(argb(screen.clampMax), max(argb(screen.clampMin), c)); }
    if (fog == 0u) {
      c = vec4f(mix(c.rgb, argb(screen.fogRam).rgb, fogFactor(v.invW)), c.a);
    } else if (fog == 1u && (d.pcw & 12u) == 12u) {
      c = vec4f(mix(c.rgb, argb(screen.fogVert).rgb, clamp(v.offset.a, 0.0, 1.0)), c.a);
    }
  }
  if (d.list == 4u) {
    if (c.a < f32(d.cutoff) / 255.0) { discard; }
    c.a = 1.0;
  }
  let edge = screen.wire != 0.0 && any(v.bary * screen.pixel.x <= sqrt(dx * dx + dy * dy));
  if (outline != 0u && edge != (outline == 2u)) { discard; }
  if (edge) {
    return select(vec4f(0, 1, 1, 1), vec4f(220, 20, 60, 255) / 255.0, front);
  }
  return c;
}

// Bit 0 marks receivers, bit 1 tracks current volume parity/open coverage,
// and bit 2 accumulates shadow union across volumes.
@vertex fn fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(select(-1.0, 3.0, i == 1u), select(-1.0, 3.0, i == 2u), 0, 1);
}
@fragment fn attenuate() -> @location(0) vec4f {
  return vec4f(screen.shadow, screen.shadow, screen.shadow, 1);
}`;

const headerWords = 16 + 128;
const vertexFloats = 13;
const triangleFloats = vertexFloats * 3;
const floatStencil = 'depth32float-stencil8';
const comparisons = ['never', 'less', 'equal', 'less-equal', 'greater', 'not-equal', 'greater-equal', 'always'];
const culling = ['none', 'none', 'back', 'front'];
const factors = other => ['zero', 'one', other, 'one-minus-' + other,
  'src-alpha', 'one-minus-src-alpha', 'dst-alpha', 'one-minus-dst-alpha'];
const srcRGB = factors('dst'), dstRGB = factors('src');
const srcAlpha = factors('dst-alpha'), dstAlpha = factors('src-alpha');

function blend(tsp) {
  const src = tsp >>> 29, dst = (tsp >>> 26) & 7;
  return {
    color: {srcFactor: srcRGB[src], dstFactor: dstRGB[dst]},
    alpha: {srcFactor: srcAlpha[src], dstFactor: dstAlpha[dst]},
  };
}

function pipelines(device, format, depthStencil, layout) {
  const module = device.createShaderModule({code: shader, label: 'PVR2'});
  const buffers = [{arrayStride: vertexFloats * 4, attributes: [
    {shaderLocation: 0, offset: 0, format: 'float32x3'},
    {shaderLocation: 1, offset: 12, format: 'float32x2'},
    {shaderLocation: 2, offset: 20, format: 'float32x4'},
    {shaderLocation: 3, offset: 36, format: 'float32x4'},
  ]}];
  const cache = new Map();
  function get(list, isp, tsp, stencil, outline = 0, warmup = false, pcw = 0) {
    // Only the ISP compare, culling, Z write and translucent blend modes
    // change the pipeline. All other material state lives in the draw table.
    const volume = list === 1 || list === 3;
    const openVol = volume && !(pcw & 64) && (isp >>> 29) !== 0;
    const shadow = list === -2;
    const foldInc = list === -3, foldExc = list === -4, clearPar = list === -5;
    const fold = foldInc || foldExc || clearPar;
    const special = shadow ? 1 : foldInc ? 2 : foldExc ? 3 : clearPar ? 4 : 0;
    const key = (isp >>> 26) | (list === 2 ? 0x1000 | ((tsp >>> 26) << 6) : 0)
      | (stencil ? 0x2000 : 0) | (volume ? 0x4000 : 0) | (openVol ? 0x8000 : 0)
      | (outline << 16) | (special << 18);
    if (cache.has(key)) return cache.get(key);
    const depthState = {
      format: stencil ? depthStencil : 'depth32float',
      depthCompare: (shadow || fold) ? 'always' : volume ? 'greater-equal' : comparisons[isp >>> 29],
      depthWriteEnabled: !shadow && !fold && !volume && !(isp & 0x04000000),
    };
    if (stencil) {
      let face, readMask = 7, writeMask = 7;
      if (shadow) { face = {compare: 'equal', passOp: 'zero', failOp: 'zero'}; readMask = 5; writeMask = 7; }
      else if (foldInc) { face = {compare: 'equal', passOp: 'replace'}; readMask = 3; writeMask = 4; }
      else if (foldExc) { face = {compare: 'equal', passOp: 'zero'}; readMask = 3; writeMask = 6; }
      else if (clearPar) { face = {compare: 'always', passOp: 'zero'}; readMask = 2; writeMask = 2; }
      else if (volume) { face = {passOp: openVol ? 'replace' : 'invert'}; readMask = 7; writeMask = 2; }
      else { face = {passOp: 'replace'}; readMask = 7; writeMask = 7; }
      Object.assign(depthState, {stencilFront: face, stencilBack: face,
        stencilReadMask: readMask, stencilWriteMask: writeMask});
    }
    const target = {format};
    if (volume || fold) target.writeMask = 0;
    if (list === 2 && outline !== 2) target.blend = blend(tsp);
    if (shadow) target.blend = {
      color: {srcFactor: 'zero', dstFactor: 'src'},
      alpha: {srcFactor: 'zero', dstFactor: 'one'},
    };
    const full = shadow || fold;
    const desc = {
      layout, depthStencil: depthState,
      vertex: {module, entryPoint: full ? 'fullscreen' : 'vs_main', buffers: full ? [] : buffers},
      fragment: {module, entryPoint: full ? 'attenuate' : 'fs_main', targets: [target],
        constants: {outline}},
      primitive: {topology: 'triangle-list', frontFace: 'cw', cullMode: full ? 'none' : culling[(isp >>> 27) & 3]},
    };
    if (warmup) return device.createRenderPipelineAsync(desc).then(p => cache.set(key, p));
    const pipeline = device.createRenderPipeline(desc);
    cache.set(key, pipeline);
    return pipeline;
  }
  return get;
}

function materials(device, layout) {
  const textures = new Map(), samplers = new Map();
  let total = 0;
  function upload(width, height, rgba) {
    const texture = device.createTexture({
      size: [width, height], format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture({texture}, rgba, {bytesPerRow: width * 4}, [width, height]);
    return {texture, view: texture.createView(), groups: new Map(), size: rgba.byteLength};
  }
  const white = upload(1, 1, new Uint8Array([255, 255, 255, 255]));
  function lookup(e, id, i) {
    const key = (BigInt(e.bc_scene_tex_id_hi(id, i) >>> 0) << 32n) | BigInt(e.bc_scene_tex_id_lo(id, i) >>> 0);
    let entry = textures.get(key);
    if (entry) textures.delete(key);
    else {
      const w = e.bc_scene_tex_width(id, i), h = e.bc_scene_tex_height(id, i);
      const ptr = e.bc_scene_tex_ptr(id, i) >>> 0, size = e.bc_scene_tex_len(id, i);
      entry = upload(w, h, new Uint8Array(e.memory.buffer, ptr, size));
      total += size;
    }
    textures.set(key, entry);
    return entry;
  }
  function trim() {
    // Touches move entries to the back. Never evict a texture before submit.
    for (const [key, entry] of textures) {
      if (total <= 128 * 1024 * 1024 && textures.size <= 4096) break;
      textures.delete(key);
      entry.texture.destroy();
      total -= entry.size;
    }
  }
  function bind(entry = white, tsp = 0) {
    const key = (tsp >>> 13) & 63;
    if (entry.groups.has(key)) return entry.groups.get(key);
    if (!samplers.has(key)) {
      const wrap = (clamp, mirror) => tsp & clamp ? 'clamp-to-edge' : tsp & mirror ? 'mirror-repeat' : 'repeat';
      const filter = tsp & 0x6000 ? 'linear' : 'nearest';
      samplers.set(key, device.createSampler({
        addressModeU: wrap(0x10000, 0x40000), addressModeV: wrap(0x8000, 0x20000),
        minFilter: filter, magFilter: filter,
      }));
    }
    const group = device.createBindGroup({layout, entries: [
      {binding: 0, resource: entry.view}, {binding: 1, resource: samplers.get(key)},
    ]});
    entry.groups.set(key, group);
    return group;
  }
  return {lookup, bind, trim};
}

// The runtime emits triangle lists. Collapse invalid and small-cull triangles
// without shifting subsequent first_vertex offsets or modifying Wasm memory.
export function prepare(vertices, calls, threshold) {
  let data = vertices, maxInvW = 1e-20;
  for (let j = 0; j < calls.length; j += 12) {
    const small = ((calls[j + 3] >>> 27) & 3) === 1;
    const end = (calls[j] + calls[j + 1]) * vertexFloats;
    for (let i = calls[j] * vertexFloats; i < end; i += triangleFloats) {
      const b = i + vertexFloats, c = b + vertexFloats;
      const z0 = data[i + 2], z1 = data[b + 2], z2 = data[c + 2];
      // Reject the same f32 overflows as the software and Metal renderers.
      const area = Math.fround((data[b] - data[i]) * (data[c + 1] - data[i + 1]))
                 - Math.fround((data[b + 1] - data[i + 1]) * (data[c] - data[i]));
      if (!Number.isFinite(area) || !Number.isFinite(z0 + z1 + z2) || Math.max(z0, z1, z2) <= 0
          || (small && Math.abs(area) < threshold)) {
        if (data === vertices) data = vertices.slice();
        data.fill(0, i, i + triangleFloats);
        continue;
      }
      maxInvW = Math.max(maxInvW, z0, z1, z2);
      for (let k = 3; k <= 4; k++) {
        if (!Number.isFinite(data[i + k] + data[b + k] + data[c + k])) {
          if (data === vertices) data = vertices.slice();
          data[i + k] = data[b + k] = data[c + k] = 0;
        }
      }
    }
  }
  return {data, maxInvW};
}

// With alpha one, these factors replace the destination outright.
const replaces = tsp => [1, 4].includes(tsp >>> 29) && [0, 5].includes((tsp >>> 26) & 7);

export async function webgpu(canvas, device, format) {
  const context = canvas.getContext('webgpu');
  if (!context) throw new Error('WebGPU canvas unavailable');
  context.configure({device, format, alphaMode: 'opaque'});
  // Reciprocal W spans many orders of magnitude, too many for a 24-bit depth.
  const depthStencil = device.features.has(floatStencil) ? floatStencil : 'depth24plus-stencil8';

  const frameLayout = device.createBindGroupLayout({entries: [
    {binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {type: 'uniform'}},
    {binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: {type: 'read-only-storage'}},
  ]});
  const textureLayout = device.createBindGroupLayout({entries: [
    {binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {}},
    {binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {}},
  ]});
  const layout = device.createPipelineLayout({bindGroupLayouts: [frameLayout, textureLayout]});
  const pipeline = pipelines(device, format, depthStencil, layout);
  await pipeline(0, 0xc0000000, 0, false, 0, true);
  const material = materials(device, textureLayout);
  const uniforms = new Float32Array(16 + 128);
  const words = new Uint32Array(uniforms.buffer);
  const screen = device.createBuffer({size: uniforms.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
  let vertexBuffer, callBuffer, frameGroup, depth, accum;
  function upload(buffer, usage, data) {
    if (!buffer || buffer.size < data.byteLength) {
      buffer?.destroy();
      const size = 2 ** Math.ceil(Math.log2(Math.max(data.byteLength, 256)));
      buffer = device.createBuffer({size, usage: usage | GPUBufferUsage.COPY_DST});
    }
    if (data.byteLength) device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  }

  return (e, id) => {
    // An older cached Wasm binary may still supply 48-byte vertices.
    // Let the guest render in software if the scene layout doesn't match.
    if (e.bc_scene_meta_len(id) !== headerWords * 4) return false;
    // Any call into Wasm can grow memory and detach every existing view.
    // Copy the small draw table. View the vertices after the last call.
    const threshold = e.bc_scene_cull_threshold(id), meta = e.bc_scene_meta_ptr(id) >>> 0;
    const callsAt = e.bc_scene_calls_ptr(id) >>> 0, callsLen = e.bc_scene_calls_len(id);
    const verticesAt = e.bc_scene_vertices_ptr(id) >>> 0, verticesLen = e.bc_scene_vertices_len(id);
    const header = new Uint32Array(e.memory.buffer, meta, headerWords);
    const [w, h, , , , bg, wire, shadow, vertexCount, callCount, textureCount] = header;
    if (verticesLen !== vertexCount * vertexFloats * 4 || vertexCount % 3 || callsLen !== callCount * 48) return false;
    const [logicalW, logicalH, inset] = new Float32Array(e.memory.buffer, meta + 8, 3);
    // Preserve the raw ARGB and density bits. The WGSL vec4u table begins
    // on a 16-byte boundary, leaving three words of padding after density.
    words.set(header.subarray(11, 16), 8);
    words.set(header.subarray(16), 16);
    const calls = new Uint32Array(e.memory.buffer, callsAt, callsLen / 4).slice();
    let stencil = false, secondary = false;
    for (let j = 0; j < calls.length; j += 12) {
      if (calls[j] % 3 || calls[j + 1] % 3 || calls[j] + calls[j + 1] > vertexCount) return false;
      const list = calls[j + 2], tsp = calls[j + 4];
      if ((list & 1) && (shadow & 256)) stencil = true;
      if (list === 2 && (tsp & 0x03000000)) {
        // WebGPU cannot read and write the same attachment in raster order.
        // Resolve this feedback case with the runtime's exact software path.
        if ((tsp & 0x03000000) === 0x03000000) return false;
        secondary = true;
      }
    }
    const textures = Array.from({length: textureCount}, (_, i) => material.lookup(e, id, i));
    const vertices = new Float32Array(e.memory.buffer, verticesAt, verticesLen / 4);
    const {data, maxInvW} = prepare(vertices, calls, threshold);
    uniforms.set([
      logicalW, logicalH, inset, maxInvW, logicalW / w, logicalH / h, wire, (shadow & 255) / 256,
    ]);
    device.queue.writeBuffer(screen, 0, uniforms);
    vertexBuffer = upload(vertexBuffer, GPUBufferUsage.VERTEX, data);
    const next = upload(callBuffer, GPUBufferUsage.STORAGE, calls);
    if (callBuffer !== next) {
      callBuffer = next;
      frameGroup = device.createBindGroup({layout: frameLayout, entries: [
        {binding: 0, resource: {buffer: screen}}, {binding: 1, resource: {buffer: callBuffer}},
      ]});
    }
    const depthFormat = stencil ? depthStencil : 'depth32float';
    if (!depth || depth.width !== w || depth.height !== h || depth.format !== depthFormat) {
      depth?.destroy();
      accum?.texture.destroy();
      accum = null;
      depth = device.createTexture({size: [w, h], format: depthFormat, usage: GPUTextureUsage.RENDER_ATTACHMENT});
    }
    if (secondary && !accum) {
      const texture = device.createTexture({size: [w, h], format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING});
      accum = {texture, view: texture.createView(), groups: new Map()};
    }
    const encoder = device.createCommandEncoder();
    const target = context.getCurrentTexture().createView();
    const clear = [bg & 255, (bg >>> 8) & 255, (bg >>> 16) & 255, bg >>> 24].map(n => n / 255);
    const depthView = depth.createView();
    let pass, toAccum = false, cleared = false;
    function begin(useAccum, initial = false) {
      pass?.end();
      const loadOp = initial ? 'clear' : 'load';
      const depthStencilAttachment = {
        view: depthView, depthLoadOp: loadOp, depthStoreOp: 'store', depthClearValue: 0,
      };
      if (stencil) Object.assign(depthStencilAttachment, {
        stencilLoadOp: loadOp, stencilStoreOp: 'store', stencilClearValue: 0,
      });
      pass = encoder.beginRenderPass({depthStencilAttachment, colorAttachments: [{
        view: useAccum ? accum.view : target, loadOp: useAccum && !cleared ? 'clear' : loadOp,
        storeOp: 'store', clearValue: useAccum ? [0, 0, 0, 0] : clear,
      }]});
      toAccum = useAccum;
      if (useAccum) cleared = true;
      pass.setBindGroup(0, frameGroup);
      pass.setVertexBuffer(0, vertexBuffer);
    }
    function foldVolume(exclude) {
      if (toAccum) begin(false);
      pass.setBindGroup(1, material.bind());
      pass.setPipeline(pipeline(exclude ? -4 : -3, 0, 0, true));
      pass.setStencilReference(exclude ? 3 : 7);
      pass.draw(3);
      pass.setPipeline(pipeline(-5, 0, 0, true));
      pass.setStencilReference(0);
      pass.draw(3);
    }
    function applyShadow() {
      if (toAccum) begin(false);
      pass.setPipeline(pipeline(-2, 0, 0, true));
      pass.setBindGroup(1, material.bind());
      pass.setStencilReference(5);
      pass.draw(3);
    }
    begin(false, true);
    let translucent = false, pendingVolume = false;
    for (let j = 0; j < calls.length; j += 12) {
      const list = calls[j + 2], isp = calls[j + 3], tsp = calls[j + 4], pcw = calls[j + 5];
      if ((list & 1) && !stencil) continue;
      if (stencil && !translucent && (list === 2 || list === 3)) {
        if (pendingVolume) { foldVolume(false); pendingVolume = false; }
        applyShadow();
        translucent = true;
      }
      const src = list === 2 && Boolean(tsp & 0x02000000);
      const dst = list === 2 && Boolean(tsp & 0x01000000);
      if (src && !cleared) begin(true);
      if (dst !== toAccum) begin(dst);
      if (stencil) pass.setStencilReference((list & 1) ? 2 : ((pcw >>> 7) & 1));
      pass.setBindGroup(1, material.bind(src ? accum : textures[calls[j + 6]], tsp));
      const triangles = (first, count, outline) => {
        pass.setPipeline(pipeline(list, isp, tsp, stencil, outline, false, pcw));
        pass.draw(count, 1, first, j / 12);
      };
      const first = calls[j], end = first + calls[j + 1];
      if (wire && list === 2 && !replaces(tsp)) {
        // Edges overwrite the picture whatever the material blends. Go one
        // triangle at a time so overlaps keep their order.
        for (let i = first; i < end; i += 3) {
          triangles(i, 3, 1);
          triangles(i, 3, 2);
        }
      } else triangles(first, end - first, 0);
      if (list & 1) {
        const volMode = isp >>> 29;
        if (volMode !== 0) { foldVolume(volMode === 2); pendingVolume = false; }
        else pendingVolume = true;
      }
    }
    if (stencil && pendingVolume) foldVolume(false);
    if (stencil) applyShadow();
    pass.end();
    device.queue.submit([encoder.finish()]);
    material.trim();
    return true;
  };
}

// Keep both contexts alive. A guest can switch from scanout to TA at any time.
export async function display(gpuCanvas, cpuCanvas, badge, e, id, base, size) {
  const context = cpuCanvas.getContext('2d', {alpha: false});
  let draw, device, failed = false, shown = false;
  function fallback(reason) {
    if (failed) return;
    failed = true;
    draw = null;
    console.warn('WebGPU unavailable, using Canvas', reason);
    // Frees the cached textures, buffers and attachments right away.
    device?.destroy();
  }
  // Loss arrives between frames, possibly while paused. Replace the picture.
  function lost(reason) {
    if (failed) return;
    fallback(reason);
    if (shown) present();
  }
  if (navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) throw new Error('WebGPU adapter unavailable');
      device = await adapter.requestDevice({
        requiredFeatures: [floatStencil].filter(name => adapter.features.has(name)),
      });
      device.lost.then(lost);
      device.addEventListener('uncapturederror', event => lost(event.error));
      const renderer = await webgpu(gpuCanvas, device, navigator.gpu.getPreferredCanvasFormat());
      // A device can be lost while its first pipeline is still compiling.
      if (!failed) draw = renderer;
    } catch (error) { fallback(error); }
  }
  function present() {
    shown = true;
    const w = e.bc_fb_width(id), h = e.bc_fb_height(id);
    function resize(canvas) {
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    }
    const direct = draw && !e.bc_extract_scene(id);
    let gpuFrame = false;
    if (draw && !direct) {
      resize(gpuCanvas);
      try { gpuFrame = draw(e, id); }
      catch (error) { fallback(error); }
    }
    if (!gpuFrame) {
      if (!direct) e.bc_render_frame(id, base, size);
      resize(cpuCanvas);
      const ptr = e.bc_fb_ptr(id) >>> 0;
      const pixels = new Uint8ClampedArray(e.memory.buffer, ptr, w * h * 4);
      context.putImageData(new ImageData(pixels, w, h), 0, 0);
    }
    gpuCanvas.hidden = !gpuFrame;
    cpuCanvas.hidden = gpuFrame;
    const label = gpuFrame ? 'WebGPU' : 'Canvas';
    if (badge.textContent !== label) badge.textContent = label;
    return [w, h];
  }
  return present;
}
