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

// Encode straight-alpha RGBA directly. A 2D canvas premultiplies, which
// erases the color under transparent texels and rounds it under faint ones,
// and a guest that ignores texture alpha still displays that color.
const crcTable = Uint32Array.from({length: 256}, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function chunk(name, data) {
  const bytes = new Uint8Array(data.length + 12), view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) bytes[4 + i] = name.charCodeAt(i);
  bytes.set(data, 8);
  let crc = -1;
  for (let i = 4; i < data.length + 8; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  view.setUint32(data.length + 8, ~crc);
  return bytes;
}
async function encode(width, height, rows) {
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 6], 8); // 8-bit RGBA
  const stream = new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'));
  const data = new Uint8Array(await new Response(stream).arrayBuffer());
  return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', data),
    chunk('IEND', new Uint8Array())], {type: 'image/png'});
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
    const pixels = new Uint8Array(e.memory.buffer, ptr, w * h * 4), stride = w * 4;
    // Each row starts with filter type 0.
    const rows = new Uint8Array((stride + 1) * h);
    for (let y = 0; y < h; y++) rows.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
    pending.push(encode(w, h, rows).then(blob => download(hash + '.png', blob)));
  }
  await Promise.all(pending);
  return pending.length;
}
