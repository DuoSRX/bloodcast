import assert from 'node:assert/strict';
import {chdImage, firmware, gdiSet, mapleGuest} from './verify_guest.mjs';
import {streamDisc, sendBytes, NEED_SECTORS} from './web/stream.js';
import {dumpTextures} from './web/textures.js';
import {crc32, inflateSync} from 'node:zlib';

export async function verifyStream(e, base, size) {
  const id = e.bc_init(base);
  const serial = () => {
    const ptr = e.bc_scif_ptr(id) >>> 0, n = e.bc_scif_len(id);
    return new TextDecoder().decode(new Uint8Array(e.memory.buffer, ptr, n));
  };
  const load = (fn, data) => sendBytes(e, data, (p, n) => fn(id, p, n, 0));
  const step = () => e.bc_step_frame(id, base, size);
  const chd = chdImage();
  for (const [files, cd] of [[gdiSet(), false], [{'demo.chd': chd}, true]]) {
    const slices = [];
    const local = Object.entries(files).map(([name, bytes]) => {
      const file = new File([bytes], name);
      return {name, size: file.size, slice(start, end) {
        slices.push([name, start, end - start]);
        return file.slice(start, end);
      }};
    });
    const fed = [];
    const reader = streamDisc({...e, bc_stream_provide_sector(id, fad, p, n) {
      fed.push(Buffer.from(new Uint8Array(e.memory.buffer, p, n)));
      return e.bc_stream_provide_sector(id, fad, p, n);
    }}, id);
    await reader.mount(local[0], local);
    if (cd) {
      assert.equal(e.bc_chd_sector_hunk(id, 154), -1);
      assert.equal(e.bc_chd_sector_hunk(id, 11558), 1);
      assert.equal(e.bc_chd_hunk_location(id, 1), 0);
      assert.equal(e.bc_chd_hunk_location(id, 99), -1);
      assert.equal(e.bc_chd_decode_hunk(id, 1, 0, 0), 0);
    } else {
      assert.equal(e.bc_gdi_track_count(id), 2);
      assert.equal(e.bc_gdi_sector_offset(id, 0, 151), 2365n);
      assert.equal(e.bc_gdi_sector_offset(id, 2, 151), -1n);
      assert.equal(e.bc_gdi_track_fad(id, -1), 0);
    }
    await reader.boot(false);
    assert.equal(step(), NEED_SECTORS);
    assert.equal(e.bc_stream_pending_fad(id), cd ? 11579 : 171);
    assert.equal(e.bc_stream_pending_count(id), 2);
    assert.equal(e.bc_stream_pending_audio(id), 0);
    assert.equal(e.bc_audio_len(id), 0);
    assert.equal(step(), NEED_SECTORS, 'a stalled DMA must retry at the same PC');
    await reader.supply();
    if (cd) {
      assert.equal(step(), NEED_SECTORS);
      assert.equal(e.bc_stream_pending_fad(id), 154);
      assert.equal(e.bc_stream_pending_audio(id), 1);
      await reader.supply();
      assert.deepEqual(fed.at(-1), Buffer.alloc(2352));
      assert.equal(slices.filter(([, at]) => at >= 2048).length, 3, 'read each compressed hunk once');
    } else {
      assert.ok(slices.slice(1).every(([name, , len]) => name === 'track 01.bin' && len === 2352));
    }
    reader.close();
    assert.equal(step(), 1);
    assert.equal(serial(), 'OK', 'guest read both DMA sectors');
    assert.equal(e.bc_reset(id), 1);
    assert.equal(step(), 1);
    assert.equal(serial(), 'OK', 'reset retained the paged disc');
  }
  // Cross the 40-hunk cache limit in a single GD-ROM transfer.
  const live = new Set();
  const large = streamDisc({...e, blood_alloc(n, align) {
    const ptr = e.blood_alloc(n, align);
    if (n === 9792) live.add(ptr);
    assert.ok(live.size <= 40);
    return ptr;
  }, blood_free(ptr, n) {
    if (n === 9792) assert.ok(live.delete(ptr));
    e.blood_free(ptr, n);
  }}, id);
  await large.mount(new File([chdImage(40)], 'large.chd'));
  await large.boot(false);
  assert.equal(step(), NEED_SECTORS);
  assert.equal(e.bc_stream_pending_count(id), 162);
  await large.supply();
  assert.equal(live.size, 40);
  assert.equal(step(), NEED_SECTORS);
  await large.supply();
  assert.equal(step(), 1);
  assert.equal(serial(), 'OK');
  large.close();
  assert.equal(live.size, 0);

  for (const offset of [0, 1034, chd.length - 1]) {
    const bad = Buffer.from(chd);
    bad[offset] ^= 0xff;
    const reader = streamDisc(e, id);
    await assert.rejects(async () => {
      await reader.mount(new File([bad], 'bad.chd'));
      await reader.boot(false);
      if (step() === NEED_SECTORS) await reader.supply();
    }, /CHD/);
    reader.close();
  }
  assert.equal(load(e.bc_gdi_mount, Buffer.from('1\n1 0 4 2048 ../no.bin 0')), 0);
  assert.equal(e.bc_chd_feed_range(id, 0, 0), 0);
  const high = Buffer.from(chd.subarray(0, 124));
  high.writeBigUInt64BE(0x100000100n, 40);
  assert.equal(sendBytes(e, high, (p, n) => e.bc_chd_open_begin(id, 512, 1, p, n)), 2);
  assert.deepEqual([e.bc_chd_need_off_hi(id), e.bc_chd_need_off_lo(id), e.bc_chd_need_len(id)], [1, 256, 16]);
  assert.equal(e.bc_chd_feed_range(id, 0, 0), 0);

  assert.equal(load(e.bc_load_guest, mapleGuest()), 1);
  for (let i = 0; i < 4; i++) {
    e.bc_set_port_device(id, i, 1);
    e.bc_set_pad_port(id, i, 0xfffe - i, 10 + i, 20 + i, 30 + i, 40 + i);
  }
  e.bc_set_port_device(id, 256, 0);
  assert.equal(e.bc_advance(id, base, size), 2);
  const reply = bytes => assert.ok(Buffer.from(e.memory.buffer).includes(Buffer.from(bytes)), 'Maple reply ' + bytes);
  for (let i = 0; i < 4; i++) {
    reply([0,0,0,1,254-i,255,20+i,10+i,30+i,40+i,128,128]);
    const motor = 1 | Math.floor(255 * (i + 1) / 7) << 8 | 30 << 16;
    assert.equal(e.bc_get_rumble(id, i), motor);
    e.bc_set_rumble_enabled(id, i, 0);
    assert.equal(e.bc_get_rumble(id, i), 0);
    e.bc_set_rumble_enabled(id, i, 1);
    assert.equal(e.bc_get_rumble(id, i), motor);
  }
  assert.equal(load(e.bc_load_guest, mapleGuest(true)), 1);
  e.bc_set_port_device(id, 1, 2);
  e.bc_set_port_device(id, 2, 3);
  e.bc_set_keyboard(id, 1, 3, 4, 5, 6, 7, 8, 9);
  e.bc_set_lightgun(id, 2, 0xffeb, 320, 240, 0);
  assert.equal(e.bc_advance(id, base, size), 2);
  reply([0,0,0,64,3,0,4,5,6,7,8,9]);
  reply([0,0,0,128,235,255,0,0,128,128,128,128]);
  assert.equal(e.bc_boot_bios(id), 0);
  assert.equal(load(e.bc_load_bios, Buffer.alloc(16)), 0);
  assert.equal(load(e.bc_load_flash, Buffer.alloc(16)), 0);
  assert.equal(load(e.bc_load_bios, firmware()), 1);
  assert.equal(load(e.bc_load_flash, Buffer.alloc(131072, 87)), 1);
  for (const boot of [e.bc_boot_bios, e.bc_reset]) {
    assert.equal(boot(id), 1);
    assert.equal(e.bc_advance(id, base, size), 2);
    assert.equal(serial(), 'W');
  }
  e.bc_release(id);
  await verifyHost(e, base, size, id);
  console.log('Streamed compressed CHD v5, bounded LRU, MIL-CD, silent pregap, GDI, atomic DMA, firmware, Maple ports and motors passed');
}

// Mistakes a host can make must cost it one refused call, not the instance.
async function verifyHost(e, base, size, stale) {
  const live = e.bc_init(base);
  const own = new Set(['bc_init', 'bc_output_size', 'bc_wgsl', 'bc_wgsl_len', 'bc_wgsl_ptr']);
  const names = Object.keys(e).filter(name => name.startsWith('bc_') && !own.has(name));
  assert.ok(names.length > 70);
  for (const id of [0n, stale, 0x123456789abcn, -1n]) {
    for (const name of names) {
      const args = Array(Math.max(0, e[name].length - 1)).fill(0);
      const result = e[name](id, ...args);
      const refusal = name === 'bc_gdi_sector_offset' ? -1n : /_(sector_hunk|hunk_location)$/.test(name) ? -1 : 0;
      assert.ok(result === undefined || Number(result) === Number(refusal), name + ' refuses handle ' + id + ' with ' + result);
    }
  }
  assert.equal(e.bc_step_frame(live, base, size), 1, 'a stale handle leaves other players running');
  // Out of order: nothing is open, pending or mounted.
  for (const name of ['bc_chd_need_len', 'bc_chd_session_fad', 'bc_stream_pending_count', 'bc_gdi_track_count']) assert.equal(e[name](live), 0);
  assert.equal(e.bc_chd_hunk_location(live, -1), -1);
  assert.equal(e.bc_chd_copy_hunk(live, 0, 0), 0);
  assert.equal(e.bc_stream_boot(live, 0), 0);
  e.bc_release(live);

  // Scratch buffers survive no exit except a trap, which loses the heap.
  let used = 0;
  const heap = {memory: e.memory, blood_alloc(n, align) { used += n; return e.blood_alloc(n, align); },
    blood_free(ptr, n) { used -= n; e.blood_free(ptr, n); }};
  assert.throws(() => sendBytes(heap, Buffer.alloc(4096), () => { throw new Error('host callback'); }), /host callback/);
  assert.equal(used, 0, 'a host error releases its input buffer');
  assert.throws(() => sendBytes(heap, Buffer.alloc(16), () => { throw new WebAssembly.RuntimeError('unreachable'); }));
  assert.equal(used, 16, 'a trapped allocator is never called again');

  // CRLF, mixed case, a decomposed accent, and an offset past 4 GiB.
  const id = e.bc_init(base), set = gdiSet();
  const text = set['demo.gdi'].toString().replaceAll('\n', '\r\n').replace('track 01.bin', 'PIST\u00c9 01.BIN');
  const audio = new File([set['audio.raw']], 'Audio.RAW'), data = new File([set['track 01.bin']], 'piste\u0301 01.bin');
  const reader = streamDisc(e, id);
  await reader.mount(new File([text], 'Demo.GDI'), [data, audio]);
  await reader.boot(false);
  reader.close();
  const far = 5 * 2 ** 32 + 13, reads = [];
  const huge = {name: data.name, size: far + set['track 01.bin'].length - 13, slice(from, to) {
    reads.push(from);
    return new Blob([set['track 01.bin'].subarray(from - far + 13, to - far + 13)]);
  }};
  await reader.mount(new File([text.replace('" 13', '" ' + far)], 'huge.gdi'), [huge, audio]);
  await reader.boot(false);
  assert.ok(reads.length > 3 && reads.every(at => at >= far && (at - far) % 2352 === 0), 'offsets keep their high word');
  reader.close();
  const half = new File([set['track 01.bin'].subarray(0, 13 + 18 * 2352)], data.name);
  await reader.mount(new File([text], 'half.gdi'), [half, audio]);
  await assert.rejects(reader.boot(false), /Truncated disc/);
  reader.close();
  await assert.rejects(reader.mount(new File([text.replace('" 13', '" 9000000000000000000')], 'past.gdi'), [data, audio]), /Empty GDI track/);
  e.bc_release(id);

  // A dump keeps the color under transparent texels, and the full hash.
  const pixels = Buffer.from([200, 100, 50, 0, 201, 7, 3, 1, 9, 8, 7, 255, 1, 2, 3, 128, 5, 6, 7, 0, 255, 255, 255, 2]);
  const memory = new WebAssembly.Memory({initial: 1}), files = {};
  new Uint8Array(memory.buffer).set(pixels, 64);
  const guest = {memory, bc_extract_scene: () => 1, bc_scene_tex_count: () => 2, bc_scene_tex_id_hi: () => -0x7ffffff2,
    bc_scene_tex_id_lo: () => 0xab, bc_scene_tex_width: () => 3, bc_scene_tex_height: () => 2, bc_scene_tex_ptr: () => 64};
  assert.equal(await dumpTextures(guest, 0, (name, blob) => { files[name] = blob; }), 1);
  assert.deepEqual(Object.keys(files), ['8000000E000000AB.png']);
  const png = Buffer.from(await files['8000000E000000AB.png'].arrayBuffer());
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20), png[24], png[25]], [3, 2, 8, 6]);
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) {
    const end = at + 8 + png.readUInt32BE(at);
    assert.equal(png.readUInt32BE(end), crc32(png.subarray(at + 4, end)));
  }
  const rows = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  assert.deepEqual(rows, Buffer.concat([Buffer.alloc(1), pixels.subarray(0, 12), Buffer.alloc(1), pixels.subarray(12)]));
  assert.equal(await dumpTextures({...guest, bc_scene_tex_count: () => 0}, 0), 0);
}
