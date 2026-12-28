// Smoke test the exported guest with Node's built-in Wasm engine.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {raw, dualGuest} from './verify_guest.mjs';
import {verifyStream} from './verify_stream.mjs';
import {bindOutput} from './web/output.js';
import {prepare} from './web/display.js';

const bytes = readFileSync(process.argv[2]);
const mod = await WebAssembly.compile(bytes);
assert.deepEqual(WebAssembly.Module.imports(mod), []);
const e = bindOutput(new WebAssembly.Instance(mod, {}).exports);
e.__wasm_call_ctors?.();
const size = e.bc_output_size();
const base = e.blood_alloc(size, 16) >>> 0;
assert.ok(base);
const readText = (ptr, len) => new TextDecoder().decode(new Uint8Array(e.memory.buffer, ptr, len));
const shader = readText(base, e.bc_wgsl(base, e.bc_wgsl_len()));
assert.match(shader, /@vertex fn vs_main/);
assert.match(shader, /@fragment fn fs_main/);
assert.equal(readText(e.bc_wgsl_ptr() >>> 0, e.bc_wgsl_len()), shader);
assert.equal(e.bc_wgsl(base, 8), 8);

function scene(id, wide = false, scale = 1, wire = false) {
  assert.equal(e.bc_extract_scene(id), 1);
  const ptr = e.bc_scene_meta_ptr(id) >>> 0;
  assert.ok(ptr && ptr % 4 === 0);
  assert.equal(e.bc_scene_meta_len(id), 580);
  const header = new Uint32Array(e.memory.buffer, ptr, 11);
  assert.equal(new Uint32Array(e.memory.buffer, ptr + 576, 1)[0], 1, 'autosort enabled');
  const width = wide ? 854 : 640;
  assert.deepEqual([...header.slice(0, 2)], [width * scale, 480 * scale]);
  assert.deepEqual([...new Float32Array(e.memory.buffer, ptr + 8, 3)], [width, 480, wide ? 107 : 0]);
  assert.equal(header[5] >>> 24, 255);
  assert.equal(header[6], Number(wire));
  const [vertices, calls, textures] = header.slice(8);
  assert.deepEqual([vertices, calls, textures], [948, 3, 1]);
  assert.equal(e.bc_scene_vertices_ptr(id) >>> 0, ptr + 580);
  assert.equal(e.bc_scene_vertices_len(id), vertices * 52);
  assert.equal(e.bc_scene_calls_ptr(id) >>> 0, ptr + 580 + vertices * 52);
  assert.equal(e.bc_scene_calls_len(id), calls * 56);
  const v = new Float32Array(e.memory.buffer, e.bc_scene_vertices_ptr(id) >>> 0, vertices * 13);
  assert.ok(v.every(Number.isFinite));
  assert.deepEqual([...v.slice(0, 5)], [-108, 75, 1, 0, 0]);
  assert.deepEqual([...v.slice(8, 13)], [1, 0, 0, 0, 1]);
  const c = new Uint32Array(e.memory.buffer, e.bc_scene_calls_ptr(id) >>> 0, calls * 14);
  let first = 0;
  for (let i = 0; i < c.length; i += 14) {
    assert.equal(c[i], first);
    assert.ok(c[i + 1] > 0 && c[i + 1] % 3 === 0);
    assert.equal(c[i + 6], i === 14 ? 0 : 0xffffffff);
    first += c[i + 1];
  }
  assert.equal(first, vertices);
  assert.deepEqual([...c.slice(14, 28)], [798, 6, 0, 0xc0000000, 0xc9, 0x8000000a, 0, 128, 0, 0, 32, 32, 0, 0]);
  assert.equal(e.bc_scene_tex_count(id), textures);
  const hash = (BigInt(e.bc_scene_tex_id_hi(id, 0) >>> 0) << 32n) | BigInt(e.bc_scene_tex_id_lo(id, 0) >>> 0);
  assert.notEqual(hash, 0n);
  assert.equal(e.bc_scene_tex_width(id, 0), 16);
  assert.equal(e.bc_scene_tex_height(id, 0), 16);
  assert.equal(e.bc_scene_tex_len(id, 0), 16 * 16 * 4);
  assert.equal(e.bc_scene_tex_is_bump(id, 0), 0);
  assert.equal(e.bc_scene_tex_mip_levels(id, 0), 1);
  assert.equal(e.bc_scene_tex_mip_len(id, 0), 1024);
  assert.equal(e.bc_scene_tex_mip_ptr(id, 0), e.bc_scene_tex_ptr(id, 0));
  const rgba = new Uint8Array(e.memory.buffer, e.bc_scene_tex_ptr(id, 0) >>> 0, 1024);
  assert.deepEqual([...rgba.slice(0, 4)], [255, 93, 123, 255]);
  assert.notDeepEqual(rgba.slice(0, 4), rgba.slice(68, 72));
  for (const field of ['id_lo', 'id_hi', 'width', 'height', 'ptr', 'len', 'is_bump', 'mip_levels', 'mip_len', 'mip_ptr']) {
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
assert.equal(e.bc_copy_scene(id, base, 579), 0);
assert.equal(e.bc_copy_texture(id, 0, 1, base, 1023), 0);
assert.equal(e.bc_copy_texture(id, -1, 0, base, size), 0);
assert.equal(e.bc_copy_vmu(id, base, 131071), 0);
assert.equal(e.bc_copy_lcd(id, base, 1535), 0);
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
  const calls = new Uint32Array([[0, 15, 0, 0xc0000000], [15, 3, 0, 0xc8000000]].flatMap(c => [...c, ...Array(10).fill(0)]));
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
// Use the public slice ABI just as a browser would. Calls can detach memory.
id = e.bc_init(base);
function send(load, data, ...options) {
  const ptr = e.blood_alloc(data.length, 16) >>> 0;
  assert.ok(ptr);
  try {
    new Uint8Array(e.memory.buffer, ptr, data.length).set(data);
    return load(id, ptr, data.length, ...options);
  } finally { e.blood_free(ptr, data.length); }
}
const copy = (ptr, len) => Buffer.from(new Uint8Array(e.memory.buffer, ptr >>> 0, len));
const card = () => copy(e.bc_vmu_bytes_ptr(id), 131072);
const lcd = () => copy(e.bc_vmu_lcd_ptr(id), 1536);
function save() {
  const length = e.bc_save_state(id);
  const bytes = copy(e.bc_state_ptr(id), length);
  assert.deepEqual([...bytes.subarray(0, 8)], [66, 67, 83, 83, 3, 0, 0, 0]);
  return bytes;
}
assert.equal(e.bc_state_ptr(id), 0);
assert.equal(e.bc_vmu_lcd_active(id), 0);
assert.ok(lcd().every(x => x === 0));
const initial = card(), changed = Buffer.from(initial);
changed[300] ^= 0x55;
assert.equal(send(e.bc_load_vmu, changed.subarray(1)), 0);
assert.deepEqual(card(), initial);
assert.equal(send(e.bc_load_vmu, changed), 1);
assert.deepEqual(card(), changed);
assert.ok(first.equals(step(id)));
const state = save();
const second = step(id);
assert.equal(send(e.bc_load_vmu, initial), 1);
assert.equal(send(e.bc_load_state, state.subarray(0, -1)), 0);
assert.deepEqual(card(), initial);
assert.equal(send(e.bc_load_state, state), 1);
assert.equal(e.bc_audio_len(id), 0);
assert.deepEqual(card(), changed);
assert.deepEqual(step(id), second, 'BCSS restored the running guest exactly');

assert.equal(send(e.bc_load_guest, raw, 1), 0, 'ELF mode rejects raw input');
assert.equal(send(e.bc_load_guest, raw, 0), 1);
const before = e.bc_vmu_lcd_revision(id);
assert.equal(e.bc_advance(id, base, size), 2);
assert.equal(e.bc_vmu_lcd_active(id), 1);
assert.ok(e.bc_vmu_lcd_revision(id) > before);
const dots = lcd();
assert.ok(dots.every((x, i) => x === Number(i < 2 || i === 1535)));
const withLcd = save();
const active = e.bc_vmu_lcd_revision(id);
assert.equal(e.bc_reset(id), 1);
assert.ok(e.bc_vmu_lcd_revision(id) > active);
assert.equal(e.bc_vmu_lcd_active(id), 0);
assert.deepEqual(card(), changed, 'reset preserves A1');
assert.equal(e.bc_advance(id, base, size), 2, 'reset reboots the dropped binary');
assert.deepEqual(lcd(), dots);
assert.equal(e.bc_reset(id), 1);
const blank = e.bc_vmu_lcd_revision(id);
assert.equal(send(e.bc_load_state, withLcd), 1);
assert.ok(e.bc_vmu_lcd_revision(id) > blank);
assert.deepEqual(lcd(), dots);

const elf = readFileSync(new URL('../../fixtures/kos_demo.elf', import.meta.url));
assert.equal(send(e.bc_load_guest, elf.subarray(0, 20), 0), 0);
assert.deepEqual(lcd(), dots, 'bad guest keeps current machine');
assert.equal(send(e.bc_load_guest, elf, 1), 1);
assert.equal(e.bc_vmu_lcd_active(id), 0);
assert.equal(e.bc_scene_meta_len(id), 0);
assert.deepEqual(step(id), first, 'dropped ELF matches bundled demo');
assert.equal(scene(id), hash);

// Change the actual TA floor header to an 8x8 mipmapped bump material.
// The interpreter must read the replacement, including its raw D adjustment.
const floor = elf.indexOf(Buffer.from('0a000080000000c0c900000000000008', 'hex'));
assert.ok(floor > 0);
elf.writeUInt32LE(0x46c0, floor + 8);
elf.writeUInt32LE(0xa0000000, floor + 12);
assert.equal(send(e.bc_load_guest, elf, 0), 1);
poke(0x98, [1]); // ISP_FEED_CFG presort
assert.equal(e.bc_advance(id, base, size), 1);
assert.equal(e.bc_extract_scene(id), 1);
assert.equal(copy(e.bc_scene_meta_ptr(id), 580).readUInt32LE(576), 0);
assert.deepEqual([...new Uint32Array(e.memory.buffer, e.bc_scene_calls_ptr(id) + 56 + 48, 2)], [6, 1]);
assert.equal(e.bc_scene_tex_is_bump(id, 0), 1);
assert.equal(e.bc_scene_tex_mip_levels(id, 0), 4);
assert.equal(e.bc_scene_tex_len(id, 0), 256);
assert.equal(e.bc_scene_tex_mip_len(id, 0), 340);
const chain = copy(e.bc_scene_tex_mip_ptr(id, 0), 340);
assert.deepEqual(chain.subarray(0, 256), copy(e.bc_scene_tex_ptr(id, 0), 256));
assert.deepEqual([0, 256, 320, 336].map(i => [...chain.subarray(i, i + 4)]),
  [[48,235,0,255], [250,239,0,255], [250,239,0,255], [48,235,0,255]]);
// Hostile files leave the running machine alone, whatever their length.
const running = save();
const states = [Buffer.alloc(0), Buffer.from('BCSS'), state.subarray(0, 9), Buffer.concat([state, state]).subarray(0, state.length + 1),
  Buffer.concat([state.subarray(0, 8), Buffer.alloc(4096, 0xff)]), Buffer.concat([Buffer.from([66, 67, 83, 83, 4, 0, 0, 0]), state.subarray(8)])];
for (const data of states) assert.equal(send(e.bc_load_state, data), 0);
for (const data of [Buffer.alloc(0), Buffer.concat([changed, changed]).subarray(0, 131073)]) assert.equal(send(e.bc_load_vmu, data), 0);
for (const [data, format] of [[Buffer.alloc(0), 0], [Buffer.alloc(0), 1], [Buffer.alloc(0), 2], [elf, 3],
  [elf.subarray(0, 60), 1], [Buffer.alloc(17 << 20, 9), 0], [Buffer.alloc((64 << 20) + 1), 0]]) {
  assert.equal(send(e.bc_load_guest, data, format), 0);
}
assert.deepEqual(save(), running, 'refused files change nothing');

// Keep the draw ABI covered on machines without a WebGPU browser too.
for (const translucent of [false, true]) {
  assert.equal(send(e.bc_load_guest, dualGuest(translucent), 0), 1);
  assert.equal(e.bc_advance(id, base, size), 1);
  assert.equal(e.bc_extract_scene(id), 1);
  assert.equal(e.bc_scene_calls_len(id), 3 * 56);
  const calls = new Uint32Array(e.memory.buffer, e.bc_scene_calls_ptr(id) >>> 0, 42);
  assert.deepEqual([calls[13], calls[27], calls[41]], [2, 4, 0], 'outside, inside and modifier flags');
}

// Every cycle handles a 27 MB state and a new 16 MB guest RAM.
function cycle(times) {
  for (let i = 0; i < times; i++) {
    assert.equal(send(e.bc_load_guest, i % 2 ? raw : elf, 0), 1);
    e.bc_advance(id, base, size);
    e.bc_extract_scene(id);
    const saved = save();
    assert.equal(e.bc_reset(id), 1);
    assert.equal(send(e.bc_load_state, saved), 1);
    card();
    lcd();
  }
  return e.memory.buffer.byteLength;
}
const settled = cycle(30);
assert.ok(cycle(90) - settled < 4 << 20, 'switching guests and states must not leak');
e.bc_release(id);
await verifyStream(e, base, size);
e.blood_free(base, size);
console.log('BCSS v3, 128 KiB VMU, Maple LCD, BIN/ELF reload, dual-volume flags, autosort, bump and full mip chain passed');
console.log('Wasm', bytes.length, 'bytes, 0 imports, SCIF, RGBA', [...first.subarray(center, center + 4)],
            '948 vertices, 3 calls, 1 cached texture, opaque direct scanout, saturating full pad, flat heap, reset, WGSL, PCM, wireframe and 3416×1920 at 120 Hz cap passed');
