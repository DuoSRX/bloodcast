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

function step(id, w = 640, h = 480) {
  assert.equal(e.bc_step_frame(id, base, size), 1);
  assert.equal(e.bc_fb_width(id), w);
  assert.equal(e.bc_fb_height(id), h);
  assert.equal(readText(e.bc_scif_ptr(id), e.bc_scif_len(id)), 'Bloodcast KOS Demo Ready\n');
  const ptr = e.bc_fb_ptr(id) >>> 0;
  assert.ok(ptr >= base && ptr + w * h * 4 <= base + size);
  return Buffer.from(new Uint8Array(e.memory.buffer, ptr, w * h * 4));
}

let id = e.bc_init(base);
assert.ok(id);
assert.equal(e.bc_step_frame(id, base, size - 1), 0);
const first = step(id);
const center = (240 * 640 + 320) * 4;
assert.ok(first[center] > 100 && first[0] < 32 && first[center + 3] === 255);
assert.equal(e.bc_audio_len(id), 1600);
const audio = new Float32Array(e.memory.buffer, e.bc_audio_ptr(id), 1600);
assert.ok(audio.every(Number.isFinite) && audio.some(x => Math.abs(x) > 0.1));
assert.ok(!first.equals(step(id)), 'the second frame should rotate');
e.bc_release(id);

function withPad(mask) {
  const guest = e.bc_init(base);
  e.bc_set_pad(guest, 0xffff ^ mask);
  const pixels = step(guest);
  e.bc_release(guest);
  return pixels;
}
assert.ok(first.equals(withPad(0)), 'reset must be deterministic');
for (const mask of [2, 4, 16, 32, 64, 128]) {
  assert.ok(!first.equals(withPad(mask)), 'button ' + mask + ' should change the first frame');
}
id = e.bc_init(base);
e.bc_set_enhancements(id, 0, 1, 60, 1);
assert.ok(!first.equals(step(id)), 'wireframe should change the first frame');
e.bc_set_enhancements(id, 1, 4, 120, 0);
step(id, 3416, 1920);
assert.equal(e.bc_audio_len(id), 800);
e.bc_release(id);
e.blood_free(base, size);
console.log('Wasm', bytes.length, 'bytes, 0 imports, SCIF, RGBA', [...first.subarray(center, center + 4)],
            'animation, input, reset, WGSL, PCM, wireframe and 3416×1920 at 120 Hz cap passed');
