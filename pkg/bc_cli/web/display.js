import {hdUploader, textureHash} from './textures.js';
import {gatherShader, transparency, phosphor} from './effects.js';

// Bind the draw table as per-instance vertex attributes. firstInstance
// selects the material and even adapters without fragment storage can blend.
const shader = `
struct Screen {
  logical: vec2f, inset: f32, maxInvW: f32,
  pixel: vec2f, wire: f32, shadow: f32,
  fogRam: u32, fogVert: u32, clampMin: u32, clampMax: u32,
  fogDensity: f32,
  fogTable: array<vec4u, 32>,
}
struct Draw {
  list: u32, tsp: u32, pcw: u32, texIndex: i32, cutoff: u32,
  clipMin: vec2u, clipMax: vec2u, mipAdjust: u32, bump: u32,
}
@group(0) @binding(0) var<uniform> screen: Screen;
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
  @location(4) @interpolate(flat) material: vec4u,
  @location(5) @interpolate(linear) invW: f32,
  @location(6) @interpolate(flat) triangle: u32,
  @location(7) @interpolate(flat) bounds: vec4u,
  @location(8) @interpolate(flat) sampling: vec4u,
}
struct Vertex {
  @location(0) xyz: vec3f, @location(1) uv: vec2f,
  @location(2) color: vec4f, @location(3) offset: vec4f,
  @location(4) material: vec4u, @location(5) bounds: vec4u, @location(6) sampling: vec4u,
  @builtin(vertex_index) i: u32,
}
@vertex fn vs_main(input: Vertex) -> Varyings { return project(input); }
fn project(input: Vertex) -> Varyings {
  let xyz = input.xyz;
  let xy = (xyz.xy + vec2f(screen.inset, 0)) / screen.logical;
  let ndc = xy * vec2f(2, -2) + vec2f(-1, 1);
  let z = clamp(xyz.z, 1e-20, screen.maxInvW);
  let w = 1.0 / z;
  // Fog needs screen-linear reciprocal W before depth normalization.
  // UV and both colors retain perspective interpolation.
  let pos = vec4f(ndc * w, min(w, (z / screen.maxInvW) * w), w);
  var bary = vec3f(0);
  bary[input.i % 3u] = 1.0;
  return Varyings(pos, input.uv, input.color, input.offset, bary, input.material, xyz.z, input.i / 3u,
                  input.bounds, input.sampling);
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
  return shade(v, front, false);
}

// A dual receiver may leave Z untouched. Test modifier crossings against
// its projected depth, independently of earlier draws in the scene.
@group(2) @binding(4) var receiverDepth: texture_depth_2d;
@fragment fn crossing(v: Varyings, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let color = shade(v, front, false);
  if (v.pos.z < textureLoad(receiverDepth, vec2i(v.pos.xy), 0)) { discard; }
  return color;
}

fn turn(value: f32) -> f32 {
  let steps = value * 255.0;
  return (steps + max(0.0, steps - 254.0)) / 256.0;
}

// Interpolate U/W, V/W and 1/W linearly. The quotient rule gives the
// derivative at this pixel even when its quad straddles the horizon.
fn footprint(v: Varyings, d: Draw) -> mat2x2f {
  let st = v.uv * v.invW;
  let scale = f32(d.mipAdjust & 255u) * 0.25 / max(v.invW, 1e-20);
  let dx = (dpdx(st) - v.uv * dpdx(v.invW)) * scale;
  let dy = (dpdy(st) - v.uv * dpdy(v.invW)) * scale;
  return mat2x2f(dx, dy);
}
fn mipLevel(f: mat2x2f, d: Draw) -> vec2f {
  if (d.texIndex < 0 || (textureNumLevels(tex) == 1u && (d.tsp & 0x4000u) == 0u)) { return vec2f(0, 1); }
  let size = vec2f(textureDimensions(tex));
  let dx = f[0] * size;
  let dy = f[1] * size;
  // Match Metal's small correction for interpolation just below a power of two.
  let D = sqrt(max(dot(dx, dx), dot(dy, dy))) * 1.0005;
  let bits = select(0x3f800000u, bitcast<u32>(D), D >= 1.0);
  let level = f32((bits >> 23u) - 127u);
  let part = f32(bits & 0x7fffffu) / 8388608.0;
  let mode = select((d.tsp >> 13u) & 3u, 0u, d.list == 4u);
  if (mode == 2u) { return vec2f(level, 1.0 - part); }
  if (mode == 3u) { return vec2f(level + 1.0, part); }
  return vec2f(level, 1);
}

fn shade(v: Varyings, front: bool, gathering: bool) -> vec4f {
  let dx = dpdx(v.bary);
  let dy = dpdy(v.bary);
  let d = Draw(v.material.x, v.material.z, v.material.w, bitcast<i32>(v.bounds.x), v.bounds.y,
               v.bounds.zw, v.sampling.xy, v.sampling.z, v.sampling.w & 1u);
  let f = footprint(v, d);
  let mip = mipLevel(f, d);
  let mode = (d.pcw >> 16u) & 3u;
  if (mode >= 2u) {
    let p = v.pos.xy * screen.pixel - vec2f(screen.inset, 0);
    let inside = all(p >= vec2f(d.clipMin)) && all(p < vec2f(d.clipMax));
    if (inside != (mode == 2u)) { discard; }
  }
  if ((d.list & 1u) != 0u) { return vec4f(0); }
  var c = v.color;
  if ((d.tsp & 0x100000u) == 0u) { c.a = 1.0; }
  if (d.list == 2u && (d.tsp & 0x02000000u) != 0u) {
    // The OIT resolve reads its own secondary accumulator in sorted order.
    if (!gathering) { c = textureLoad(tex, vec2i(v.pos.xy), 0); }
  } else {
    var offset = v.offset;
    let fog = (d.tsp >> 22u) & 3u;
    if (fog == 3u) { c = vec4f(argb(screen.fogRam).rgb, fogFactor(v.invW)); }
    if (d.texIndex >= 0) {
      let uv = clamp(v.uv, vec2f(-65536), vec2f(65536));
      var t: vec4f;
      if ((d.mipAdjust & 256u) != 0u) {
        let limit = vec2f(65536);
        t = textureSampleGrad(tex, smp, uv, clamp(f[0], -limit, limit), clamp(f[1], -limit, limit));
      } else {
        t = textureSampleLevel(tex, smp, uv, mip.x);
      }
      if (d.bump != 0u) {
        let elevation = turn(t.r) * 1.570796327;
        let delta = (turn(t.g) - turn(offset.b)) * 6.283185307;
        let light = offset.a + offset.r * sin(elevation) + offset.g * cos(elevation) * cos(delta);
        t = vec4f(1, 1, 1, saturate(light));
        offset = vec4f(0);
      } else if ((d.tsp & 0x80000u) != 0u) { t.a = 1.0; }
      switch ((d.tsp >> 6u) & 3u) {
        case 0u: { c = t; }
        case 1u: { c = vec4f(c.rgb * t.rgb, t.a); }
        case 2u: { c = vec4f(mix(c.rgb, t.rgb, t.a), c.a); }
        default: { c *= t; }
      }
    }
    c = clamp(vec4f(c.rgb + offset.rgb, c.a), vec4f(0.0), vec4f(1.0));
    if ((d.tsp & 0x200000u) != 0u) { c = min(argb(screen.clampMax), max(argb(screen.clampMin), c)); }
    if (fog == 0u) {
      c = vec4f(mix(c.rgb, argb(screen.fogRam).rgb, fogFactor(v.invW)), c.a);
    } else if (fog == 1u && (d.pcw & 12u) == 12u) {
      c = vec4f(mix(c.rgb, argb(screen.fogVert).rgb, clamp(offset.a, 0.0, 1.0)), c.a);
    }
    c *= mip.y;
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
// and bit 2 accumulates shadow union across volumes. Bits 3 and 4 hold
// the separate parity and accumulated coverage of the current dual pair.
@vertex fn fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(select(-1.0, 3.0, i == 1u), select(-1.0, 3.0, i == 2u), 0, 1);
}
@fragment fn attenuate() -> @location(0) vec4f {
  return vec4f(screen.shadow, screen.shadow, screen.shadow, 1);
}`;

const headerWords = 16 + 128 + 1;
const drawWords = 14;
const vertexFloats = 13;
const triangleFloats = vertexFloats * 3;
const floatStencil = 'depth32float-stencil8';
// Each pair replays every volume of its list, over the whole screen. A
// guest could submit enough of both to hang the GPU for minutes. Beyond
// this many replays let the software renderer bound the work instead.
const maxReplays = 16384;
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

function pipelines(device, format, depthStencil, groups, oit, receiverLayout) {
  const layout = device.createPipelineLayout({bindGroupLayouts: groups});
  const module = device.createShaderModule({code: shader + (oit ? gatherShader : ''), label: 'PVR2'});
  const withGroup = extra => device.createPipelineLayout({bindGroupLayouts: [...groups, extra]});
  const gatherLayout = oit && withGroup(oit.gather), replayLayout = oit && withGroup(oit.replay);
  const crossingLayout = withGroup(receiverLayout);
  const buffers = [{arrayStride: vertexFloats * 4, attributes: [
    {shaderLocation: 0, offset: 0, format: 'float32x3'},
    {shaderLocation: 1, offset: 12, format: 'float32x2'},
    {shaderLocation: 2, offset: 20, format: 'float32x4'},
    {shaderLocation: 3, offset: 36, format: 'float32x4'},
  ]}, {arrayStride: drawWords * 4, stepMode: 'instance', attributes: [
    {shaderLocation: 4, offset: 8, format: 'uint32x4'},  // list, ISP, TSP, PCW
    {shaderLocation: 5, offset: 24, format: 'uint32x4'}, // texture, cutoff, clip minimum
    {shaderLocation: 6, offset: 40, format: 'uint32x4'}, // clip maximum, D adjust, bump/stencil flags
  ]}];
  const cache = new Map();
  function get(list, isp, tsp, stencil, outline = 0, warmup = false, pcw = 0, stage = '', mode = 0) {
    const gather = stage === 'gather', replay = stage === 'replay';
    const receiver = stage === 'receiver', mask = stage === 'mask';
    // A 24-bit attachment may round the opaque surface up, past an equal
    // translucent depth that the shader still holds in full precision.
    const slack = gather && stencil && depthStencil !== floatStencil ? 2 ** -24 : 0;
    const volume = list === 1 || list === 3;
    const openVol = volume && !(pcw & 64) && (isp >>> 29) !== 0;
    const shadow = list === -2;
    const foldInc = list === -3, foldExc = list === -4, clearPar = list === -5;
    const clearMask = list === -6;
    const fold = foldInc || foldExc || clearPar || clearMask;
    const special = shadow ? 1 : foldInc ? 2 : foldExc ? 3 : clearPar ? 4 : clearMask ? 5 : 0;
    const key = gather ? 0x1000000 | (slack ? 4 : 0) | ((isp >>> 27) & 3) : (replay ? 0x2000000 : 0)
      | (isp >>> 26) | (list === 2 ? 0x1000 | ((tsp >>> 26) << 6) : 0)
      | (stencil ? 0x2000 : 0) | (volume ? 0x4000 : 0) | (openVol ? 0x8000 : 0)
      | (outline << 16) | (special << 18) | (mode << 21) | (mask ? 0x800000 : 0) | (receiver ? 0x4000000 : 0);
    if (cache.has(key)) return cache.get(key);
    const depthState = {
      format: stencil ? depthStencil : 'depth32float',
      depthCompare: (shadow || fold || mask || receiver) ? 'always' : volume ? 'greater-equal' : comparisons[isp >>> 29],
      depthWriteEnabled: receiver || (!shadow && !fold && !volume && !(isp & 0x04000000)),
    };
    if (stencil) {
      let face, readMask = 7, writeMask = 7;
      if (shadow) { face = {compare: 'equal', passOp: 'zero', failOp: 'zero'}; readMask = 5; writeMask = 31; }
      else if (foldInc || foldExc) {
        face = {compare: 'equal', passOp: foldInc ? 'replace' : 'zero'};
        readMask = mask ? 8 : 3;
        writeMask = mask ? 16 : 4;
      } else if (clearPar || clearMask) {
        face = {passOp: 'zero'};
        writeMask = clearMask ? 24 : mask ? 8 : 2;
      } else if (volume) {
        face = {passOp: openVol ? 'replace' : 'invert'};
        writeMask = mask ? 8 : 2;
      } else if (mode) {
        // Keep coverage for both halves, but clear any single-shadow
        // receiver underneath only where the selected material survives.
        face = {compare: mode === 1 ? 'equal' : 'not-equal', passOp: 'zero'};
        readMask = 16;
        writeMask = 1;
      } else { face = {compare: 'always', passOp: 'replace'}; }
      Object.assign(depthState, {stencilFront: face, stencilBack: face,
        stencilReadMask: readMask, stencilWriteMask: writeMask});
    }
    const target = {format};
    if (volume || fold || gather) target.writeMask = 0;
    if (!gather && list === 2 && outline !== 2) target.blend = blend(tsp);
    if (shadow) target.blend = {
      color: {srcFactor: 'zero', dstFactor: 'src'},
      alpha: {srcFactor: 'zero', dstFactor: 'one'},
    };
    const full = shadow || fold;
    const desc = {
      layout: gather ? gatherLayout : replay ? replayLayout : mask && volume ? crossingLayout : layout,
      depthStencil: gather ? undefined : depthState,
      vertex: {module, entryPoint: full ? 'fullscreen' : replay ? 'replay' : 'vs_main', buffers: full ? [] : buffers},
      fragment: receiver ? undefined : {module, entryPoint: full ? 'attenuate' : gather ? 'gather' : mask ? 'crossing' : 'fs_main', targets: [target],
        constants: gather ? {outline, slack} : {outline}},
      primitive: {topology: 'triangle-list', frontFace: 'cw', cullMode: full ? 'none' : culling[(isp >>> 27) & 3]},
    };
    if (warmup) return device.createRenderPipelineAsync(desc).then(p => cache.set(key, p));
    const pipeline = device.createRenderPipeline(desc);
    cache.set(key, pipeline);
    return pipeline;
  }
  return get;
}

function materials(device, layout, pack) {
  let uploadHD;
  const textures = new Map(), samplers = new Map();
  let total = 0;
  function upload(width, height, rgba, mipLevelCount = 1) {
    const texture = device.createTexture({
      size: [width, height], format: 'rgba8unorm', mipLevelCount,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    let offset = 0;
    for (let mipLevel = 0; mipLevel < mipLevelCount; mipLevel++) {
      device.queue.writeTexture({texture, mipLevel}, rgba, {offset, bytesPerRow: width * 4}, [width, height]);
      offset += width * height * 4;
      width = Math.max(1, width >> 1);
      height = Math.max(1, height >> 1);
    }
    return {texture, view: texture.createView(), groups: new Map(), size: rgba.byteLength};
  }
  const white = upload(1, 1, new Uint8Array([255, 255, 255, 255]));
  function lookup(e, id, i) {
    const key = textureHash(e, id, i);
    const image = pack?.get(key);
    if (image) {
      uploadHD ??= hdUploader(device);
      return image.gpu ??= uploadHD(image);
    }
    let entry = textures.get(key);
    if (entry) textures.delete(key);
    else {
      const w = e.bc_scene_tex_width(id, i), h = e.bc_scene_tex_height(id, i);
      const levels = e.bc_scene_tex_mip_levels(id, i), size = e.bc_scene_tex_mip_len(id, i);
      const ptr = e.bc_scene_tex_mip_ptr(id, i) >>> 0;
      entry = upload(w, h, new Uint8Array(e.memory.buffer, ptr, size), levels);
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
    const key = ((tsp >>> 13) & 63) | (entry.hd ? 64 : 0);
    if (entry.groups.has(key)) return entry.groups.get(key);
    if (!samplers.has(key)) {
      const wrap = (clamp, mirror) => tsp & clamp ? 'clamp-to-edge' : tsp & mirror ? 'mirror-repeat' : 'repeat';
      const filter = entry.hd || (tsp & 0x6000) ? 'linear' : 'nearest';
      samplers.set(key, device.createSampler({
        addressModeU: wrap(0x10000, 0x40000), addressModeV: wrap(0x8000, 0x20000),
        minFilter: filter, magFilter: filter, mipmapFilter: entry.hd ? 'linear' : 'nearest',
        ...(entry.hd && {maxAnisotropy: 16}),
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
  for (let j = 0; j < calls.length; j += drawWords) {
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

export async function webgpu(canvas, device, format, adapterLimits = device.limits, pack) {
  const context = canvas.getContext('webgpu');
  if (!context) throw new Error('WebGPU canvas unavailable');
  context.configure({device, format, alphaMode: 'opaque'});
  // Reciprocal W spans many orders of magnitude, too many for a 24-bit depth.
  const depthStencil = device.features.has(floatStencil) ? floatStencil : 'depth24plus-stencil8';

  const frameLayout = device.createBindGroupLayout({entries: [
    {binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {type: 'uniform'}},
  ]});
  const textureLayout = device.createBindGroupLayout({entries: [
    {binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {}},
    {binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {}},
  ]});
  const groups = [frameLayout, textureLayout];
  const oit = await transparency(device, format, adapterLimits).catch(error => {
    console.warn('Using direct blending', error);
    return null;
  });
  const crt = await phosphor(device, format);
  const receiverLayout = device.createBindGroupLayout({entries: [
    {binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: {sampleType: 'depth'}},
  ]});
  const pipeline = pipelines(device, format, depthStencil, groups, oit, receiverLayout);
  await pipeline(0, 0xc0000000, 0, false, 0, true);
  const material = materials(device, textureLayout, pack);
  const uniforms = new Float32Array(16 + 128);
  const words = new Uint32Array(uniforms.buffer);
  const screen = device.createBuffer({size: uniforms.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST});
  const frameGroup = device.createBindGroup({layout: frameLayout, entries: [{binding: 0, resource: {buffer: screen}}]});
  let vertexBuffer, callBuffer, depth, accum, receiver, receiverGroup;
  function upload(buffer, data) {
    if (!buffer || buffer.size < data.byteLength) {
      buffer?.destroy();
      const size = 2 ** Math.ceil(Math.log2(Math.max(data.byteLength, 256)));
      buffer = device.createBuffer({size, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST});
    }
    if (data.byteLength) device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  }

  return (e, id, useCrt = false, direct = false) => {
    if (direct) {
      if (!useCrt) return false;
      const w = e.bc_fb_width(id), h = e.bc_fb_height(id), ptr = e.bc_fb_ptr(id) >>> 0;
      const encoder = device.createCommandEncoder();
      crt(w, h, context.getCurrentTexture(), new Uint8Array(e.memory.buffer, ptr, w * h * 4)).finish(encoder);
      device.queue.submit([encoder.finish()]);
      return true;
    }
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
    if (verticesLen !== vertexCount * vertexFloats * 4 || vertexCount % 3 || callsLen !== callCount * drawWords * 4) return false;
    const [logicalW, logicalH, inset] = new Float32Array(e.memory.buffer, meta + 8, 3);
    // Preserve the raw ARGB and density bits. The WGSL vec4u table begins
    // on a 16-byte boundary, leaving three words of padding after density.
    words.set(header.subarray(11, 16), 8);
    words.set(header.subarray(16, 144), 16);
    const autosort = header[144];
    const calls = new Uint32Array(e.memory.buffer, callsAt, callsLen / 4).slice();
    let stencil = false, secondary = false, transVolume = false, feedback = false, firstTrans = -1, transCount = 0;
    const modifiers = [[], []], pairs = [0, 0], volumeCost = [0, 0];
    for (let j = 0; j < calls.length; j += drawWords) {
      if (calls[j] % 3 || calls[j + 1] % 3 || calls[j] + calls[j + 1] > vertexCount) return false;
      const list = calls[j + 2], tsp = calls[j + 4], mode = calls[j + 13] >>> 1;
      // An inside half on its own would test the mask of an earlier pair.
      if (mode > 2 || (mode && (list & 1)) || (mode === 2 && calls[j - 1] >>> 1 !== 1)) return false;
      if (mode === 1) pairs[list === 2 ? 1 : 0]++;
      if (list === 1 || list === 3) {
        modifiers[list >> 1].push(j);
        volumeCost[list >> 1] += 1 + calls[j + 1] / 768;
      }
      if (mode || ((list & 1) && (shadow & 256))) stencil = true;
      // Storage writes may run before stencil tests. Keep the entire
      // translucent list in the runtime's order when it has a dual pair.
      if ((list === 3 && (shadow & 256)) || (list === 2 && mode)) transVolume = true;
      if (list === 2) {
        if (firstTrans < 0) firstTrans = j;
        transCount += calls[j + 1] / 3;
      }
      if (list === 2 && (tsp & 0x03000000)) {
        if ((tsp & 0x03000000) === 0x03000000) feedback = true;
        secondary = true;
      }
    }
    if (pairs.some((n, i) => n * volumeCost[i] > maxReplays)) return false;
    const depthFormat = stencil ? depthStencil : 'depth32float';
    if (!depth || depth.width !== w || depth.height !== h || depth.format !== depthFormat) {
      oit?.reset();
      depth?.destroy();
      receiver?.destroy();
      receiver = receiverGroup = null;
      accum?.texture.destroy();
      accum = null;
      depth = device.createTexture({size: [w, h], format: depthFormat,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING});
    }
    const sort = autosort && !wire && !transVolume && firstTrans >= 0 && oit?.prepare(depth);
    // Presorted feedback needs raster-order framebuffer fetch.
    if (feedback && !sort) return false;
    const textures = Array.from({length: textureCount}, (_, i) => material.lookup(e, id, i));
    // Only the GPU copy carries the AF flag. Non-mipmapped guests
    // leave the D adjustment undefined. Studio uses neutral D = 4.
    for (let j = 0; j < calls.length; j += drawWords) {
      const index = calls[j + 6];
      if (!textures[index]?.hd) continue;
      if (e.bc_scene_tex_mip_levels(id, index) === 1) calls[j + 12] = 4;
      if (!(calls[j + 13] & 1)) calls[j + 12] |= 256;
    }
    const vertices = new Float32Array(e.memory.buffer, verticesAt, verticesLen / 4);
    const {data, maxInvW} = prepare(vertices, calls, threshold);
    uniforms.set([
      logicalW, logicalH, inset, maxInvW, logicalW / w, logicalH / h, wire, (shadow & 255) / 256,
    ]);
    device.queue.writeBuffer(screen, 0, uniforms);
    vertexBuffer = upload(vertexBuffer, data);
    callBuffer = upload(callBuffer, calls);
    if (secondary && !accum && (!sort || transCount > sort.k)) {
      const texture = device.createTexture({size: [w, h], format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC});
      accum = {texture, view: texture.createView(), groups: new Map()};
    }
    const encoder = device.createCommandEncoder();
    const output = context.getCurrentTexture();
    const beam = useCrt && crt(w, h, output);
    const target = beam ? beam.view : output.createView();
    if (sort) sort.clear(encoder);
    const clear = [bg & 255, (bg >>> 8) & 255, (bg >>> 16) & 255, bg >>> 24].map(n => n / 255);
    const depthView = depth.createView();
    let pass, toAccum = false, cleared = false, replaying = false;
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
        view: useAccum ? accum.view : (sort && !replaying ? sort.view : target), loadOp: useAccum && !cleared ? 'clear' : loadOp,
        storeOp: 'store', clearValue: useAccum ? [0, 0, 0, 0] : clear,
      }]});
      toAccum = useAccum;
      if (useAccum) cleared = true;
      if (replaying) pass.setBindGroup(2, sort.replay);
      pass.setBindGroup(0, frameGroup);
      pass.setVertexBuffer(0, vertexBuffer);
      pass.setVertexBuffer(1, callBuffer);
    }
    function gather() {
      pass.end();
      pass = encoder.beginRenderPass({colorAttachments: [{
        view: target, loadOp: 'clear', clearValue: [0, 0, 0, 0], storeOp: 'discard',
      }]});
      pass.setBindGroup(0, frameGroup);
      pass.setBindGroup(2, sort.gather);
      pass.setVertexBuffer(0, vertexBuffer);
      pass.setVertexBuffer(1, callBuffer);
      for (let j = firstTrans; j < calls.length; j += drawWords) {
        if (calls[j + 2] !== 2) continue;
        const tsp = calls[j + 4];
        pass.setPipeline(pipeline(2, calls[j + 3], tsp, stencil, 0, false, 0, 'gather'));
        pass.setBindGroup(1, material.bind(textures[calls[j + 6]], tsp));
        pass.draw(calls[j + 1], 1, calls[j], j / drawWords);
      }
      pass.end();
      pass = null;
      sort.resolve(encoder, target);
    }
    function foldVolume(exclude, stage = '') {
      if (toAccum) begin(false);
      pass.setBindGroup(1, material.bind());
      pass.setPipeline(pipeline(exclude ? -4 : -3, 0, 0, true, 0, false, 0, stage));
      pass.setStencilReference(stage === 'mask' ? 24 : 7);
      pass.draw(3);
      pass.setPipeline(pipeline(-5, 0, 0, true, 0, false, 0, stage));
      pass.setStencilReference(0);
      pass.draw(3);
    }
    function preparePair(j, volumes) {
      if (!volumes.length) return;
      if (!receiver) {
        receiver = device.createTexture({size: [w, h], format: 'depth32float',
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING});
        receiverGroup = device.createBindGroup({layout: receiverLayout, entries: [
          {binding: 4, resource: receiver.createView()},
        ]});
      }
      // The runtime batches only coplanar pairs. Render their common depth
      // before either material can discard, blend or change the scene Z.
      pass.end();
      const pre = encoder.beginRenderPass({colorAttachments: [], depthStencilAttachment: {
        view: receiver.createView(), depthLoadOp: 'clear', depthClearValue: 0, depthStoreOp: 'store',
      }});
      pre.setPipeline(pipeline(0, calls[j + 3], 0, false, 0, false, 0, 'receiver'));
      pre.setBindGroup(0, frameGroup);
      pre.setBindGroup(1, material.bind());
      pre.setVertexBuffer(0, vertexBuffer);
      pre.setVertexBuffer(1, callBuffer);
      pre.draw(calls[j + 1], 1, calls[j], j / drawWords);
      pre.end();
      pass = null;
      begin(false);
      pass.setBindGroup(1, material.bind());
      pass.setPipeline(pipeline(-6, 0, 0, true));
      pass.draw(3);
      let pending = false;
      for (const at of volumes) {
        const isp = calls[at + 3];
        pass.setPipeline(pipeline(calls[at + 2], isp, 0, true, 0, false, calls[at + 5], 'mask'));
        pass.setBindGroup(2, receiverGroup);
        pass.setStencilReference(8);
        pass.draw(calls[at + 1], 1, calls[at], at / drawWords);
        pending = (isp >>> 29) === 0;
        if (!pending) foldVolume((isp >>> 29) === 2, 'mask');
      }
      if (pending) foldVolume(false, 'mask');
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
    for (let j = 0; j < calls.length; j += drawWords) {
      const list = calls[j + 2], isp = calls[j + 3], tsp = calls[j + 4], pcw = calls[j + 5];
      const mode = calls[j + 13] >>> 1;
      if ((list & 1) && !(shadow & 256)) continue;
      if (stencil && !translucent && (list === 2 || list === 3)) {
        if (pendingVolume) { foldVolume(false); pendingVolume = false; }
        applyShadow();
        translucent = true;
      }
      if (sort && j === firstTrans) {
        gather();
        // With at most K submitted triangles no pixel can overflow.
        if (transCount <= sort.k) break;
        replaying = true;
        begin(false);
      }
      if (mode === 1) preparePair(j, modifiers[list === 2 ? 1 : 0]);
      const src = list === 2 && Boolean(tsp & 0x02000000);
      const dst = list === 2 && Boolean(tsp & 0x01000000);
      if (src && !cleared) begin(true);
      if (dst !== toAccum) begin(dst);
      const bind = texture => {
        if (stencil) pass.setStencilReference(mode ? 0 : (list & 1) ? 2 : ((pcw >>> 7) & (shadow >>> 8) & 1));
        pass.setBindGroup(1, material.bind(texture, tsp));
      };
      const triangles = (first, count, outline) => {
        pass.setPipeline(pipeline(list, isp, tsp, stencil, outline, false, pcw, replaying ? 'replay' : '', mode));
        pass.draw(count, 1, first, j / drawWords);
      };
      const first = calls[j], end = first + calls[j + 1];
      if (src && dst) {
        // Replay of a feedback draw needs the previous value per triangle.
        // After resolve the opaque target is free to serve as scratch.
        for (let i = first; i < end; i += 3) {
          pass.end();
          pass = null;
          encoder.copyTextureToTexture({texture: accum.texture}, {texture: sort.opaque}, [w, h]);
          begin(true);
          bind(sort);
          triangles(i, 3, 0);
        }
        continue;
      }
      bind(src ? accum : textures[calls[j + 6]]);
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
    if (stencil && !sort) applyShadow();
    pass?.end();
    if (beam) beam.finish(encoder);
    device.queue.submit([encoder.finish()]);
    material.trim();
    return true;
  };
}

// Keep both contexts alive. A guest can switch from scanout to TA at any time.
export async function display(gpuCanvas, cpuCanvas, badge, e, base, size, refresh, pack) {
  const context = cpuCanvas.getContext('2d', {alpha: false});
  const toggle = document.querySelector('#crt');
  const retry = document.querySelector('#retry-gpu');
  const hd = document.querySelector('#hd');
  let draw, device, shown = false, crt = false, recovering = false, recovered = -Infinity;
  function fallback(reason) {
    draw = null;
    pack.releaseDevice();
    toggle.disabled = hd.disabled = true;
    retry.hidden = !navigator.gpu;
    toggle.setAttribute('aria-pressed', 'false');
    crt = false;
    console.warn('WebGPU unavailable, using Canvas', reason);
    const previous = device;
    device = null;
    previous?.destroy();
  }
  async function connect() {
    if (recovering || draw) return;
    recovering = true;
    retry.disabled = true;
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) throw new Error('WebGPU adapter unavailable');
      const current = await adapter.requestDevice({
        requiredFeatures: [floatStencil].filter(name => adapter.features.has(name)),
      });
      device = current;
      function lost(reason) {
        if (device !== current) return;
        const running = Boolean(draw);
        fallback(reason);
        if (shown) refresh();
        // One automatic attempt per incident. A failure during
        // initialization, or again within ten seconds, leaves Canvas
        // running with a manual retry. A scene that always fails must not
        // compile every pipeline and upload every texture in a loop.
        if (running && performance.now() - recovered > 10000) {
          recovered = performance.now();
          setTimeout(connect, 750);
        }
      }
      current.lost.then(lost);
      current.addEventListener('uncapturederror', event => lost(event.error));
      const renderer = await webgpu(gpuCanvas, current, navigator.gpu.getPreferredCanvasFormat(), adapter.limits, pack);
      if (device === current) {
        draw = renderer;
        toggle.disabled = hd.disabled = false;
        retry.hidden = true;
        if (shown) refresh();
      }
    } catch (error) { fallback(error); }
    finally { recovering = false; retry.disabled = false; }
  }
  if (navigator.gpu) await connect();
  retry.onclick = connect;
  toggle.onclick = () => {
    crt = !crt;
    toggle.setAttribute('aria-pressed', String(crt));
    if (shown) refresh();
  };
  window.addEventListener('keydown', event => {
    if (!event.defaultPrevented && event.code === 'KeyC' && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey) toggle.click();
  });
  // The browser snaps each edge of the canvas box to a device pixel, on a
  // grid of 1/64. Rounding the width instead is often one pixel off, and the
  // stretch to fit then beats against the mask.
  function devicePixels() {
    const rect = gpuCanvas.getBoundingClientRect(), limit = device.limits.maxTextureDimension2D;
    const edge = n => Math.round(Math.round(n * devicePixelRatio * 64) / 64);
    const span = (from, to) => Math.max(1, Math.min(limit, edge(to) - edge(from)));
    return [span(rect.left, rect.right), span(rect.top, rect.bottom)];
  }
  // A paused guest still needs a fresh pixel mask after a resize or zoom, or
  // when a scrollbar or a new layout moves the canvas without either.
  function relayout() {
    if (!crt || !draw || !shown || gpuCanvas.hidden) return;
    const [width, height] = devicePixels();
    if (gpuCanvas.width !== width || gpuCanvas.height !== height) refresh();
  }
  window.addEventListener('resize', relayout);
  if (navigator.gpu) {
    const observer = new ResizeObserver(relayout);
    try { observer.observe(gpuCanvas, {box: 'device-pixel-content-box'}); }
    catch { observer.observe(gpuCanvas); } // Safari
  }
  function present(id) {
    shown = true;
    const w = e.bc_fb_width(id), h = e.bc_fb_height(id);
    function resize(canvas, width = w, height = h) {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
    }
    const direct = draw && !e.bc_extract_scene(id);
    let gpuFrame = false;
    if (draw && (!direct || crt)) {
      gpuCanvas.style.setProperty('--aspect', String(w / h));
      if (crt) {
        // The mask lives at physical display resolution, independently of
        // the guest's render scale. CSS never stretches pre-baked scanlines.
        cpuCanvas.hidden = true;
        gpuCanvas.hidden = false;
        resize(gpuCanvas, ...devicePixels());
      } else resize(gpuCanvas);
      try { gpuFrame = draw(e, id, crt, direct); }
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
