// Smoke test the exported guest with Node's built-in Wasm engine.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepare} from './web/display.js';

const bytes = readFileSync(process.argv[2]);
const mod = await WebAssembly.compile(bytes);
assert.deepEqual(WebAssembly.Module.imports(mod), []);
const {exports: e} = new WebAssembly.Instance(mod, {});
e.__wasm_call_ctors?.();
const size = e.bc_output_size();
const base = e.blood_alloc(size, 16) >>> 0;
assert.ok(base);
const readText = (ptr, len) => new TextDecoder().decode(new Uint8Array(e.memory.buffer, ptr, len));
const shader = readText(base, e.bc_wgsl(base, e.bc_wgsl_len()));
assert.match(shader, /@vertex fn vs_main/);
assert.match(shader, /@fragment fn fs_main/);
assert.equal(readText(e.bc_wgsl_ptr() >>> 0, e.bc_wgsl_len()), shader);

function scene(id, wide = false, scale = 1, wire = false) {
  assert.equal(e.bc_extract_scene(id), 1);
  const ptr = e.bc_scene_meta_ptr(id) >>> 0;
  assert.ok(ptr && ptr % 4 === 0);
  assert.equal(e.bc_scene_meta_len(id), 576);
  const header = new Uint32Array(e.memory.buffer, ptr, 11);
  const width = wide ? 854 : 640;
  assert.deepEqual([...header.slice(0, 2)], [width * scale, 480 * scale]);
  assert.deepEqual([...new Float32Array(e.memory.buffer, ptr + 8, 3)], [width, 480, wide ? 107 : 0]);
  assert.equal(header[5] >>> 24, 255);
  assert.equal(header[6], Number(wire));
  const [vertices, calls, textures] = header.slice(8);
  assert.deepEqual([vertices, calls, textures], [948, 3, 1]);
  assert.equal(e.bc_scene_vertices_ptr(id) >>> 0, ptr + 576);
  assert.equal(e.bc_scene_vertices_len(id), vertices * 52);
  assert.equal(e.bc_scene_calls_ptr(id) >>> 0, ptr + 576 + vertices * 52);
  assert.equal(e.bc_scene_calls_len(id), calls * 48);
  const v = new Float32Array(e.memory.buffer, e.bc_scene_vertices_ptr(id) >>> 0, vertices * 13);
  assert.ok(v.every(Number.isFinite));
  assert.deepEqual([...v.slice(0, 5)], [-108, 75, 1, 0, 0]);
  assert.deepEqual([...v.slice(8, 13)], [1, 0, 0, 0, 1]);
  const c = new Uint32Array(e.memory.buffer, e.bc_scene_calls_ptr(id) >>> 0, calls * 12);
  let first = 0;
  for (let i = 0; i < c.length; i += 12) {
    assert.equal(c[i], first);
    assert.ok(c[i + 1] > 0 && c[i + 1] % 3 === 0);
    assert.equal(c[i + 6], i === 12 ? 0 : 0xffffffff);
    first += c[i + 1];
  }
  assert.equal(first, vertices);
  assert.deepEqual([...c.slice(12, 24)], [798, 6, 0, 0xc0000000, 0xc9, 0x8000000a, 0, 128, 0, 0, 32, 32]);
  assert.equal(e.bc_scene_tex_count(id), textures);
  const hash = (BigInt(e.bc_scene_tex_id_hi(id, 0) >>> 0) << 32n) | BigInt(e.bc_scene_tex_id_lo(id, 0) >>> 0);
  assert.notEqual(hash, 0n);
  assert.equal(e.bc_scene_tex_width(id, 0), 16);
  assert.equal(e.bc_scene_tex_height(id, 0), 16);
  assert.equal(e.bc_scene_tex_len(id, 0), 16 * 16 * 4);
  const rgba = new Uint8Array(e.memory.buffer, e.bc_scene_tex_ptr(id, 0) >>> 0, 1024);
  assert.deepEqual([...rgba.slice(0, 4)], [255, 93, 123, 255]);
  assert.notDeepEqual(rgba.slice(0, 4), rgba.slice(68, 72));
  for (const field of ['id_lo', 'id_hi', 'width', 'height', 'ptr', 'len']) {
    for (const i of [textures, 0x7fffffff, -1]) assert.equal(e['bc_scene_tex_' + field](id, i), 0, field + ' ' + i);
  }
  return hash;
}

function step(id, w = 640, h = 480) {
  assert.equal(e.bc_step_frame(id, base, size), 1);
  assert.equal(e.bc_fb_width(id), w);
  assert.equal(e.bc_fb_height(id), h);
  assert.equal(e.bc_fb_len(id), w * h * 4);
  assert.equal(readText(e.bc_scif_ptr(id), e.bc_scif_len(id)), 'Bloodcast KOS Demo Ready\n');
  const ptr = e.bc_fb_ptr(id) >>> 0;
  assert.ok(ptr >= base && ptr + w * h * 4 <= base + size);
  return Buffer.from(new Uint8Array(e.memory.buffer, ptr, w * h * 4));
}

let id = e.bc_init(base);
assert.ok(id);
assert.equal(e.bc_extract_scene(id), 0, 'before STARTRENDER the guest uses direct scanout');
assert.equal(e.bc_scene_tex_count(id), 0);
assert.equal(e.bc_scene_calls_len(id), 0);
assert.equal(e.bc_scene_vertices_len(id), 0);
assert.equal(new Uint8Array(e.memory.buffer, e.bc_fb_ptr(id) >>> 0, e.bc_fb_len(id))[3], 255);
assert.equal(e.bc_step_frame(id, base, size - 1), 0);

// Write PVR registers behind the guest's back. Locate register files by the
// ID and revision words at their start. Booting replaces the machine's first
// runtime state, so an unused copy may also remain on the heap.
function poke(offset, values) {
  const words = new Uint32Array(e.memory.buffer);
  let found = 0;
  for (let i = words.indexOf(0x17fd11db); i >= 0; i = words.indexOf(0x17fd11db, i + 1)) {
    if (words[i + 1] !== 0x11) continue;
    words.set(values, i + offset / 4);
    found++;
  }
  assert.ok(found);
}
// Turn on 32-bit scanout of zeroed VRAM.
poke(0x44, [0xd]);
const opaque = () => new Uint32Array(e.memory.buffer, e.bc_fb_ptr(id) >>> 0, e.bc_fb_len(id) / 4).every(p => p === 0xff000000);
assert.equal(e.bc_extract_scene(id), 0);
assert.ok(opaque(), 'direct scanout ignores the X byte of XRGB');
// A larger size must not be paired with the scanout buffer of the old one.
e.bc_set_enhancements(id, 1, 4, 60, 0);
const stale = e.bc_fb_ptr(id) >>> 0;
assert.ok(stale >= base && stale + e.bc_fb_len(id) <= base + size, 'framebuffer span stays in bounds');
e.bc_set_enhancements(id, 0, 1, 60, 0);
e.bc_render_frame(id, base, size);
assert.ok(opaque(), 'software scanout ignores the X byte of XRGB');
poke(0x44, [0]);
const first = step(id);
const center = (240 * 640 + 320) * 4;
assert.ok(first[center] > 100 && first[0] < 32 && first[center + 3] === 255);
assert.equal(e.bc_audio_len(id), 1600);
const audio = new Float32Array(e.memory.buffer, e.bc_audio_ptr(id), 1600);
assert.ok(audio.every(Number.isFinite) && audio.some(x => Math.abs(x) > 0.1));
const hash = scene(id);
assert.ok(!first.equals(step(id)), 'the second frame should rotate');
assert.equal(scene(id), hash, 'animation must keep the texture cache warm');
// Include distinct ARGB bounds in register order (max, min), a signed
// density exponent and high bits that the runtime masks off every interval.
{
  const ram = 0x80403020, vert = 0xff3210ee, lo = 0x10182028, hi = 0xc0e0f0ff;
  const table = Array.from({length: 128}, (_, i) => (i << 8) | (255 - i));
  poke(0xb0, [ram, vert, 0x80ff, hi, lo]);
  poke(0x200, table.map(word => word | 0xface0000));
  assert.equal(e.bc_extract_scene(id), 1);
  const ptr = e.bc_scene_meta_ptr(id) >>> 0;
  const meta = new Uint32Array(e.memory.buffer, ptr, 144);
  assert.deepEqual([...meta.slice(11, 15)], [ram, vert, lo, hi]);
  assert.equal(new Float32Array(e.memory.buffer, ptr + 60, 1)[0], 0.5);
  assert.deepEqual([...meta.slice(16)], table);
}
assert.equal(e.bc_reset(id), 1);
assert.equal(e.bc_scene_meta_len(id), 0);
assert.equal(e.bc_audio_len(id), 0);
e.bc_set_pad_full(id, 0xffff ^ 128, 15, 243, 3, 201);
const fb = e.bc_fb_ptr(id) >>> 0;
new Uint8Array(e.memory.buffer, fb, 4).fill(42);
assert.equal(e.bc_advance(id, base, size), 1);
assert.equal(e.bc_audio_mix(id, base, size), 1600);
assert.equal(scene(id), hash);
assert.deepEqual([...new Uint8Array(e.memory.buffer, fb, 4)], [42, 42, 42, 42], 'GPU step skipped software rendering');
e.bc_render_frame(id, base, size);
const fullPad = Buffer.from(new Uint8Array(e.memory.buffer, fb, e.bc_fb_len(id)));

// Find the controller's Maple reply in guest RAM: function, buttons, R, L, X, Y.
function analog(l, r, x, y, want) {
  e.bc_set_pad_full(id, 0xffff, l, r, x, y);
  assert.equal(e.bc_advance(id, base, size), 1);
  const reply = Buffer.from([0, 0, 0, 1, 0xff, 0xff, want[1], want[0], want[2], want[3], 0x80, 0x80]);
  assert.ok(Buffer.from(e.memory.buffer).includes(reply), 'analog ' + [l, r, x, y]);
}
analog(15, 243, 3, 201, [15, 243, 3, 201]);
analog(256, 1000, 300, -1, [255, 255, 255, 0]);

// Long sessions reuse their buffers. Warm up, then expect a flat heap.
function play(frames) {
  for (let i = 0; i < frames; i++) {
    assert.equal(e.bc_advance(id, base, size), 1);
    e.bc_audio_mix(id, base, size);
    assert.equal(e.bc_extract_scene(id), 1);
  }
  return e.memory.buffer.byteLength;
}
const warm = play(500);
assert.equal(play(2500), warm, 'playback must not grow memory');
e.bc_release(id);

// Vertex cleanup before upload matches the software renderer's rejects.
{
  const triangle = (size, z, u = 0) => [[0, 0], [size, 0], [0, size]].flatMap(([x, y]) => [x, y, z, u, 0, 1, 1, 1, 1, 0, 0, 0, 0.5]);
  const vertices = new Float32Array([triangle(10, 2), triangle(1e30, 9), triangle(10, NaN), triangle(10, -1),
    triangle(10, 1, Infinity), triangle(1, 8)].flat());
  const calls = new Uint32Array([[0, 15, 0, 0xc0000000], [15, 3, 0, 0xc8000000]].flatMap(c => [...c, ...Array(8).fill(0)]));
  const {data, maxInvW} = prepare(vertices, calls, 50);
  assert.equal(maxInvW, 2, 'rejected triangles do not affect depth normalization');
  const kept = [0, 1, 2, 3, 4, 5].map(i => data.slice(i * 39, i * 39 + 39).some(Boolean));
  assert.deepEqual(kept, [true, false, false, false, true, false]);
  assert.deepEqual([data[4 * 39 + 3], data[4 * 39 + 12], data[4 * 39 + 13]], [0, 0.5, 10], 'a bad UV keeps its triangle');
  assert.equal(vertices[39 + 13], Math.fround(1e30), 'guest memory is read-only');
  assert.equal(prepare(vertices.subarray(0, 39), calls.subarray(0, 0), 0).data.length, 39);
}

function withPad(mask) {
  const guest = e.bc_init(base);
  e.bc_set_pad(guest, 0xffff ^ mask);
  const pixels = step(guest);
  e.bc_release(guest);
  return pixels;
}
assert.ok(first.equals(withPad(0)), 'reset must be deterministic');
assert.ok(fullPad.equals(withPad(128)), 'full pad must preserve the active-low digital controls');
for (const mask of [2, 4, 16, 32, 64, 128]) {
  assert.ok(!first.equals(withPad(mask)), 'button ' + mask + ' should change the first frame');
}
id = e.bc_init(base);
e.bc_set_enhancements(id, 0, 1, 60, 1);
assert.ok(!first.equals(step(id)), 'wireframe should change the first frame');
assert.equal(scene(id, false, 1, true), hash);
e.bc_set_enhancements(id, 1, 4, 120, 0);
step(id, 3416, 1920);
assert.equal(e.bc_audio_len(id), 800);
assert.equal(scene(id, true, 4), hash);
e.bc_release(id);
e.blood_free(base, size);
console.log('Wasm', bytes.length, 'bytes, 0 imports, SCIF, RGBA', [...first.subarray(center, center + 4)],
            '948 vertices, 3 calls, 1 cached texture, opaque direct scanout, saturating full pad, flat heap, reset, WGSL, PCM, wireframe and 3416×1920 at 120 Hz cap passed');
