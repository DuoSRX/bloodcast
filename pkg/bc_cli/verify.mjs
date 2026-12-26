// Smoke test the exported guest with Node's built-in Wasm engine.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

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
  assert.equal(e.bc_scene_meta_len(id), 44);
  const header = new Uint32Array(e.memory.buffer, ptr, 11);
  const width = wide ? 854 : 640;
  assert.deepEqual([...header.slice(0, 2)], [width * scale, 480 * scale]);
  assert.deepEqual([...new Float32Array(e.memory.buffer, ptr + 8, 3)], [width, 480, wide ? 107 : 0]);
  assert.equal(header[5] >>> 24, 255);
  assert.equal(header[6], Number(wire));
  const [vertices, calls, textures] = header.slice(8);
  assert.deepEqual([vertices, calls, textures], [948, 3, 1]);
  assert.equal(e.bc_scene_vertices_len(id), vertices * 48);
  assert.equal(e.bc_scene_calls_len(id), calls * 48);
  const v = new Float32Array(e.memory.buffer, e.bc_scene_vertices_ptr(id) >>> 0, vertices * 12);
  assert.ok(v.every(Number.isFinite));
  assert.deepEqual([...v.slice(0, 5)], [-108, 75, 1, 0, 0]);
  assert.deepEqual([...v.slice(8, 12)], [1, 0, 0, 0]);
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
  assert.equal(e.bc_scene_tex_ptr(id, textures), 0);
  assert.equal(e.bc_scene_tex_len(id, -1), 0);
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
const first = step(id);
const center = (240 * 640 + 320) * 4;
assert.ok(first[center] > 100 && first[0] < 32 && first[center + 3] === 255);
assert.equal(e.bc_audio_len(id), 1600);
const audio = new Float32Array(e.memory.buffer, e.bc_audio_ptr(id), 1600);
assert.ok(audio.every(Number.isFinite) && audio.some(x => Math.abs(x) > 0.1));
const hash = scene(id);
assert.ok(!first.equals(step(id)), 'the second frame should rotate');
assert.equal(scene(id), hash, 'animation must keep the texture cache warm');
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
e.bc_release(id);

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
            '948 vertices, 3 calls, 1 cached texture, direct scanout, full pad, reset, WGSL, PCM, wireframe and 3416×1920 at 120 Hz cap passed');
