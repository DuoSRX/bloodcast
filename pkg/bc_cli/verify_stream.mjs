import assert from 'node:assert/strict';
import {chdImage, firmware, gdiSet, mapleGuest} from './verify_guest.mjs';
import {streamDisc, sendBytes, NEED_SECTORS} from './web/stream.js';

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
  console.log('Streamed compressed CHD v5, bounded LRU, MIL-CD, silent pregap, GDI, atomic DMA, firmware, Maple ports and motors passed');
}
