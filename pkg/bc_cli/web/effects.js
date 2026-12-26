// Gather and replay share the regular PVR vertex and material shaders. WebGPU
// can run storage writes before depth testing, so compare explicitly against
// the opaque + punch-through depth texture in a separate pass.
export const gatherShader = `
struct Layer { invW: f32, rgba: u32, order: u32 }
@group(2) @binding(0) var<storage, read_write> counts: array<atomic<u32>>;
@group(2) @binding(1) var<storage, read_write> layers: array<Layer>;
@group(2) @binding(2) var opaqueDepth: texture_depth_2d;
@group(2) @binding(3) var<storage, read> overflow: u32;
override slack: f32 = 0;

@fragment fn gather(v: Varyings, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let c = shade(v, front, true);
  let xy = vec2u(v.pos.xy);
  if (v.pos.z + slack < textureLoad(opaqueDepth, vec2i(xy), 0)) { discard; }
  let size = textureDimensions(opaqueDepth);
  let k = arrayLength(&layers) / (size.x * size.y);
  let pixel = xy.y * size.x + xy.x;
  let slot = atomicAdd(&counts[pixel + 1u], 1u);
  if (slot >= k) {
    atomicStore(&counts[0], 1u);
  } else {
    // Atomic arrival order is arbitrary. Triangle-list indices are stable
    // even for coplanar triangles merged into one draw by the runtime.
    let order = (v.material.z & 0xff000000u) | v.triangle;
    layers[pixel * k + slot] = Layer(v.invW, pack4x8unorm(c), order);
  }
  return vec4f(0);
}

// Overflow invalidates the entire frame. Replay in submission order using
// the existing depth/blend pipelines, without a readback or a frame of lag.
// Normally all vertices are clipped before rasterization.
@vertex fn replay(input: Vertex) -> Varyings {
  var v = project(input);
  if (overflow == 0u) { v.pos = vec4f(2, 2, 2, 1); }
  return v;
}`;

const fullscreen = `
@vertex fn fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(select(-1.0, 3.0, i == 1u), select(-1.0, 3.0, i == 2u), 0, 1);
}
@group(0) @binding(0) var src: texture_2d<f32>;`;

const resolveShader = fullscreen + `
struct Layer { invW: f32, rgba: u32, order: u32 }
@group(0) @binding(1) var<storage, read> counts: array<u32>;
@group(0) @binding(2) var<storage, read> layers: array<Layer>;

fn factor(code: u32, other: vec4f, a: f32, b: f32) -> vec4f {
  switch code {
    case 0u: { return vec4f(0); }
    case 1u: { return vec4f(1); }
    case 2u: { return other; }
    case 3u: { return 1.0 - other; }
    case 4u: { return vec4f(a); }
    case 5u: { return vec4f(1.0 - a); }
    case 6u: { return vec4f(b); }
    default: { return vec4f(1.0 - b); }
  }
}

fn behind(a: Layer, b: Layer) -> bool {
  return a.invW < b.invW || (a.invW == b.invW && (a.order & 0xffffffu) < (b.order & 0xffffffu));
}

@fragment fn resolve(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let size = textureDimensions(src);
  let xy = vec2u(pos.xy);
  let pixel = xy.y * size.x + xy.x;
  let n = counts[pixel + 1u];
  var color = textureLoad(src, vec2i(xy), 0);
  if (counts[0] != 0u || n == 0u) { return color; }
  let k = arrayLength(&layers) / (size.x * size.y);
  var sorted: array<Layer, 16>;
  for (var i = 0u; i < n; i++) {
    let layer = layers[pixel * k + i];
    var j = i;
    while (j > 0u && behind(layer, sorted[j - 1u])) {
      sorted[j] = sorted[j - 1u];
      j--;
    }
    sorted[j] = layer;
  }
  var accum = vec4f(0);
  for (var i = 0u; i < n; i++) {
    let tsp = sorted[i].order;
    let secondary = (tsp & 0x01000000u) != 0u;
    let a = select(unpack4x8unorm(sorted[i].rgba), accum, (tsp & 0x02000000u) != 0u);
    let b = select(color, accum, secondary);
    let sum = a * factor(tsp >> 29u, b, a.a, b.a) + b * factor((tsp >> 26u) & 7u, a, a.a, b.a);
    let result = round(saturate(sum) * 255.0) / 255.0;
    if (secondary) { accum = result; } else { color = result; }
  }
  return color;
}`;

function postPipeline(device, format, code, name) {
  const module = device.createShaderModule({code, label: name});
  return device.createRenderPipelineAsync({
    layout: 'auto', label: name, vertex: {module, entryPoint: 'fullscreen'},
    fragment: {module, entryPoint: name, targets: [{format}]},
  });
}

function fullscreenPass(encoder, view, pipeline, group) {
  const pass = encoder.beginRenderPass({colorAttachments: [{
    view, loadOp: 'clear', clearValue: [0, 0, 0, 0], storeOp: 'store',
  }]});
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, group);
  pass.draw(3);
  pass.end();
}

export async function transparency(device, format, adapterLimits) {
  const limits = device.limits;
  // Two writable fragment arrays and a replay flag in the vertex stage.
  // Compatibility adapters can expose separate, lower per-stage limits.
  for (const l of [adapterLimits, limits]) {
    if (l.maxStorageBuffersPerShaderStage < 2 || l.maxStorageBuffersInFragmentStage < 2 ||
        l.maxStorageBuffersInVertexStage === 0 || l.maxBindGroups < 3) return null;
  }
  const fragment = GPUShaderStage.FRAGMENT;
  const gather = device.createBindGroupLayout({entries: [
    {binding: 0, visibility: fragment, buffer: {type: 'storage'}},
    {binding: 1, visibility: fragment, buffer: {type: 'storage'}},
    {binding: 2, visibility: fragment, texture: {sampleType: 'depth'}},
  ]});
  const replay = device.createBindGroupLayout({entries: [
    {binding: 3, visibility: GPUShaderStage.VERTEX, buffer: {type: 'read-only-storage'}},
  ]});
  const resolve = await postPipeline(device, format, resolveShader, 'resolve');
  let current;
  function reset() {
    current?.destroy();
    current = null;
  }
  function prepare(depth) {
    if (current?.depth === depth) return current;
    reset();
    const {width, height} = depth, pixels = width * height;
    const countBytes = (pixels + 1) * 4;
    const budget = Math.min(128 * 1024 * 1024 - countBytes, limits.maxStorageBufferBindingSize, limits.maxBufferSize);
    const k = Math.min(16, Math.floor(budget / (pixels * 12)));
    if (k < 2) return null;
    const counts = device.createBuffer({size: countBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST});
    const layers = device.createBuffer({size: pixels * k * 12, usage: GPUBufferUsage.STORAGE});
    const opaque = device.createTexture({size: [width, height], format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST});
    const view = opaque.createView();
    const group = device.createBindGroup({layout: resolve.getBindGroupLayout(0), entries: [
      {binding: 0, resource: view}, {binding: 1, resource: {buffer: counts}}, {binding: 2, resource: {buffer: layers}},
    ]});
    current = {
      depth, view, opaque, k, groups: new Map(),
      gather: device.createBindGroup({layout: gather, entries: [
        {binding: 0, resource: {buffer: counts}}, {binding: 1, resource: {buffer: layers}},
        {binding: 2, resource: depth.createView({aspect: 'depth-only'})},
      ]}),
      replay: device.createBindGroup({layout: replay, entries: [{binding: 3, resource: {buffer: counts, size: 4}}]}),
      clear(encoder) { encoder.clearBuffer(counts); },
      resolve(encoder, target) { fullscreenPass(encoder, target, resolve, group); },
      destroy() { opaque.destroy(); counts.destroy(); layers.destroy(); },
    };
    return current;
  }
  return {gather, replay, prepare, reset};
}

const crtShader = fullscreen + `
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var<uniform> size: vec2f;

fn sampleAt(pixel: vec2f) -> vec3f {
  return textureSampleLevel(src, smp, pixel / size, 0).rgb;
}

@fragment fn phosphor(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // Downsample before applying the display-pixel mask.
  let taps = vec2u(clamp(ceil(vec2f(textureDimensions(src)) / size), vec2f(1), vec2f(8)));
  var rgb = vec3f(0);
  for (var y = 0u; y < taps.y; y++) {
    for (var x = 0u; x < taps.x; x++) {
      rgb += sampleAt(pos.xy - 0.5 + (vec2f(f32(x), f32(y)) + 0.5) / vec2f(taps));
    }
  }
  rgb /= f32(taps.x * taps.y);
  let rows = size.y / 480.0;
  let delta = vec2f(max(1.0, floor(rows * 0.5)), 0);
  let halo = (sampleAt(pos.xy - delta) + sampleAt(pos.xy + delta)
            + sampleAt(pos.xy - delta.yx) + sampleAt(pos.xy + delta.yx)) * 0.25;
  rgb += halo * halo * vec3f(0.065, 0.045, 0.026);
  let p = vec2u(pos.xy);
  let period = max(2u, u32(round(rows)));
  var beam = select(1.02, 0.94, (p.y & 1u) != 0u);
  if (rows >= 2.0) {
    beam = 0.95 + 0.105 * cos(6.2831853 * (f32(p.y % period) - f32((period - 1u) / 2u)) / f32(period));
  }
  var grille = vec3f(0.985);
  grille[p.x % 3u] = 1.03;
  let q = pos.xy * 2.0 / size - 1.0;
  let radius = dot(q, q);
  return vec4f(rgb * grille * beam * (1.0 - 0.032 * radius * radius), 1);
}`;

export async function phosphor(device, format) {
  const pipeline = await postPipeline(device, format, crtShader, 'phosphor');
  const sampler = device.createSampler({minFilter: 'linear', magFilter: 'linear'});
  const size = device.createBuffer({size: 8, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
  let texture, view, group;
  return (w, h, output, pixels) => {
    // Direct scanout is always RGBA, even on a BGRA canvas.
    const input = pixels ? 'rgba8unorm' : format;
    if (!texture || texture.width !== w || texture.height !== h || texture.format !== input) {
      texture?.destroy();
      texture = device.createTexture({size: [w, h], format: input,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST});
      view = texture.createView();
      group = device.createBindGroup({layout: pipeline.getBindGroupLayout(0), entries: [
        {binding: 0, resource: view}, {binding: 1, resource: sampler}, {binding: 2, resource: {buffer: size}},
      ]});
    }
    if (pixels) device.queue.writeTexture({texture}, pixels, {bytesPerRow: w * 4}, [w, h]);
    device.queue.writeBuffer(size, 0, new Float32Array([output.width, output.height]));
    return {view, finish(encoder) { fullscreenPass(encoder, output.createView(), pipeline, group); }};
  };
}
