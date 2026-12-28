const budget = 256 * 1024 * 1024;
const hex = n => (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
export const textureHash = (e, id, i) => hex(e.bc_scene_tex_id_hi(id, i)) + hex(e.bc_scene_tex_id_lo(id, i));

async function decode(file, available) {
  // Check the PNG signature and IHDR before allocating any decoded pixels.
  const head = new DataView(await file.slice(0, 24).arrayBuffer());
  if (head.byteLength !== 24 || head.getUint32(0) !== 0x89504e47 || head.getUint32(4) !== 0x0d0a1a0a ||
      head.getUint32(8) !== 13 || head.getUint32(12) !== 0x49484452) return;
  const width = head.getUint32(16), height = head.getUint32(20);
  if (!width || !height || Math.max(width, height) > 8192) return;
  let size = 0, levels = 0;
  for (let w = width, h = height; ; w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) {
    size += w * h * 4;
    levels++;
    if (w === 1 && h === 1) break;
  }
  if (size > available) return;
  const bitmap = await createImageBitmap(file, {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
  if (bitmap.width !== width || bitmap.height !== height) { bitmap.close(); return; }
  return {bitmap, size, levels};
}

// Bitmaps survive device loss. Texture objects and bind groups belong
// only to the current device. Budget includes every level down to 1x1.
export function texturePack() {
  const images = new Map();
  let used = 0;
  return {
    enabled: false,
    async load(files) {
      let count = 0, skipped = 0;
      for (const file of files) {
        const match = /^([a-f0-9]{16})\.png$/i.exec(file.name);
        if (!match) { skipped++; continue; }
        const hash = match[1].toUpperCase(), old = images.get(hash);
        const available = budget - used + (old?.size || 0);
        const image = await decode(file, available).catch(() => null);
        if (!image) { skipped++; continue; }
        old?.bitmap.close();
        old?.gpu?.texture.destroy();
        images.set(hash, image);
        used = budget - available + image.size;
        count++;
      }
      return {count, skipped};
    },
    releaseDevice() {
      for (const image of images.values()) {
        image.gpu?.texture.destroy();
        image.gpu = null;
      }
    },
    get(hash) { return this.enabled && images.get(hash); },
  };
}

export function hdUploader(device) {
  const module = device.createShaderModule({label: 'HD mipmap downsample', code: `
    struct Vertex { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
    @vertex fn vs(@builtin(vertex_index) i: u32) -> Vertex {
      let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
      return Vertex(vec4f(uv * vec2f(2, -2) + vec2f(-1, 1), 0, 1), uv);
    }
    @group(0) @binding(0) var src: texture_2d<f32>;
    @group(0) @binding(1) var linearSampler: sampler;
    @fragment fn fs(v: Vertex) -> @location(0) vec4f {
      return textureSampleLevel(src, linearSampler, v.uv, 0.0);
    }`});
  const pipeline = device.createRenderPipeline({
    layout: 'auto', vertex: {module, entryPoint: 'vs'},
    fragment: {module, entryPoint: 'fs', targets: [{format: 'rgba8unorm'}]},
  });
  const sampler = device.createSampler({minFilter: 'linear', magFilter: 'linear'});
  return ({bitmap, levels}) => {
    const size = [bitmap.width, bitmap.height];
    const texture = device.createTexture({
      label: 'HD replacement', size, format: 'rgba8unorm', mipLevelCount: levels,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    device.queue.copyExternalImageToTexture({source: bitmap}, {texture}, size);
    const encoder = device.createCommandEncoder();
    const view = baseMipLevel => texture.createView({baseMipLevel, mipLevelCount: 1});
    for (let level = 1; level < levels; level++) {
      const pass = encoder.beginRenderPass({label: 'HD mipmap', colorAttachments: [{
        view: view(level), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0],
      }]});
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({layout: pipeline.getBindGroupLayout(0), entries: [
        {binding: 0, resource: view(level - 1)}, {binding: 1, resource: sampler},
      ]}));
      pass.draw(3);
      pass.end();
    }
    device.queue.submit([encoder.finish()]);
    return {texture, view: texture.createView(), groups: new Map(), hd: true};
  };
}

export async function dumpTextures(e, id, download) {
  // Snapshot all guest base levels before the first await. Animation can
  // then continue while the browser encodes the PNGs.
  e.bc_extract_scene(id);
  const seen = new Set(), pending = [];
  for (let i = 0; i < e.bc_scene_tex_count(id); i++) {
    const hash = textureHash(e, id, i);
    if (seen.has(hash)) continue;
    seen.add(hash);
    const w = e.bc_scene_tex_width(id, i), h = e.bc_scene_tex_height(id, i);
    const ptr = e.bc_scene_tex_ptr(id, i) >>> 0;
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(e.memory.buffer, ptr, w * h * 4), w, h), 0, 0);
    pending.push(canvas.convertToBlob({type: 'image/png'}).then(blob => download(hash + '.png', blob)));
  }
  await Promise.all(pending);
  return pending.length;
}
