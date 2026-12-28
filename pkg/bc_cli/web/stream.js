// All I/O is host-initiated. No callbacks into JS from the Wasm module.
// Refresh views after each call that could grow memory.
export const NEED_SECTORS = 3;
const requireOk = (value, message) => {
  if (!value) throw new Error(message);
  return value;
};

function allocate(e, size) {
  return requireOk(e.blood_alloc(size, 16) >>> 0, 'Disc buffer allocation failed');
}

// Release a scratch span on every exit, except after a trap. A trap
// abandons the instance, including its allocator.
function scratch(e, size, use) {
  const ptr = allocate(e, size);
  let trapped = false;
  try { return use(ptr); }
  catch (error) {
    trapped = error instanceof WebAssembly.RuntimeError;
    throw error;
  } finally { if (!trapped) e.blood_free(ptr, size); }
}

export function sendBytes(e, data, call) {
  if (!data.length) return call(0, 0);
  return scratch(e, data.length, ptr => {
    new Uint8Array(e.memory.buffer, ptr, data.length).set(data);
    return call(ptr, data.length);
  });
}

async function range(file, offset, length) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > file.size - length) {
    throw new Error('Truncated disc or invalid offset in ' + file.name);
  }
  const bytes = new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
  requireOk(bytes.length === length, 'Short disc read in ' + file.name);
  return bytes;
}

// Names on a Mac volume may be decomposed (NFD) while the descriptor is not.
const fold = name => name.normalize('NFC').toLowerCase();
const pathOf = file => fold(file.webkitRelativePath || file.name);
function trackFile(files, descriptor, name) {
  const dir = pathOf(descriptor).replace(/[^/]+$/, '');
  const parts = [];
  for (const part of fold(name).split(/[\\/]/)) {
    if (part === '..') {
      requireOk(parts.length, 'Invalid GDI track path');
      parts.pop();
    } else if (part && part !== '.') parts.push(part);
  }
  const exact = files.filter(f => pathOf(f) === dir + parts.join('/'));
  const matches = exact.length ? exact : files.filter(f => !f.webkitRelativePath && fold(f.name) === parts.at(-1));
  requireOk(matches.length === 1 && matches[0] !== descriptor, 'Missing or ambiguous GDI track: ' + name);
  return matches[0];
}

async function gdi(e, id, file, files) {
  requireOk(file.size <= 1048576, 'GDI descriptor exceeds 1 MiB');
  requireOk(sendBytes(e, await range(file, 0, file.size), (p, n) => e.bc_gdi_mount(id, p, n)), 'Invalid GDI descriptor');
  const tracks = [];
  for (let i = 0; i < e.bc_gdi_track_count(id); i++) {
    const length = e.bc_gdi_track_name(id, i, 0, 0);
    const name = scratch(e, length, ptr => {
      e.bc_gdi_track_name(id, i, ptr, length);
      return new TextDecoder().decode(new Uint8Array(e.memory.buffer, ptr, length));
    });
    const track = trackFile(files, file, name);
    const start = e.bc_gdi_track_fad(id, i), size = e.bc_gdi_sector_size(id, i);
    const offset = Number(e.bc_gdi_sector_offset(id, i, start));
    const count = Math.floor((track.size - offset) / size);
    requireOk(count > 0, 'Empty GDI track: ' + name);
    tracks.push({track, i, start, size, count});
  }
  const last = tracks.at(-1), end = last.start - 150 + last.count;
  requireOk(end <= 0xffffff - 150 && e.bc_gdi_set_leadout(id, end), 'Invalid GDI lead-out');
  return async (fad, audio, consume) => {
    const t = tracks.findLast(t => t.start <= fad);
    requireOk(t, 'Invalid GDI sector');
    const offset = Number(e.bc_gdi_sector_offset(id, t.i, fad));
    const data = audio && fad >= t.start + t.count ? new Uint8Array(2352) : await range(t.track, offset, t.size);
    return sendBytes(e, data, consume);
  };
}

async function chd(e, id, file, cache) {
  const read = () => range(file, (e.bc_chd_need_off_hi(id) >>> 0) * 2 ** 32 + (e.bc_chd_need_off_lo(id) >>> 0),
                            e.bc_chd_need_len(id) >>> 0);
  let status = sendBytes(e, await range(file, 0, 124), (p, n) =>
    e.bc_chd_open_begin(id, file.size >>> 0, Math.floor(file.size / 2 ** 32), p, n));
  while (status === 2) status = sendBytes(e, await read(), (p, n) => e.bc_chd_feed_range(id, p, n));
  requireOk(status === 1, 'Invalid or unsupported standalone CHD v5');
  async function sector(fad, audio, consume) {
    const index = e.bc_chd_sector_hunk(id, fad);
    // Virtual pregaps are silent CD-DA. Never mask corrupt audio hunks
    // or a missing data sector with silence.
    if (index < 0 && audio) return sendBytes(e, new Uint8Array(2352), consume);
    requireOk(index >= 0, 'Missing CHD sector ' + fad);
    let hunk = cache.get(index);
    if (hunk) cache.delete(index);
    else {
      requireOk(e.bc_chd_hunk_location(id, index) >= 0, 'Bad CHD map entry');
      const size = sendBytes(e, await read(), (p, n) => e.bc_chd_decode_hunk(id, index, p, n));
      requireOk(size, 'Corrupt CHD hunk ' + index);
      if (cache.size === 40) {
        const oldest = cache.keys().next().value;
        hunk = cache.get(oldest);
        cache.delete(oldest);
      } else hunk = {ptr: allocate(e, size), size};
      // Every decoded hunk has the same size, including the final one.
      if (e.bc_chd_copy_hunk(id, hunk.ptr, hunk.size) !== size) {
        e.blood_free(hunk.ptr, hunk.size);
        throw new Error('Invalid decoded hunk size');
      }
    }
    cache.set(index, hunk);
    return scratch(e, 2352, ptr => {
      const len = e.bc_chd_extract_sector(id, fad, hunk.ptr, hunk.size, ptr, 2352);
      return len && consume(ptr, len);
    });
  }
  const pvd = e.bc_chd_session_fad(id);
  if (pvd) requireOk(await sector(pvd, false, (p, n) => e.bc_chd_place_session(id, p, n)), 'Invalid CD session');
  return sector;
}

export function streamDisc(e, id) {
  // This JS-owned LRU retains only 40 decoded hunks in the player heap.
  // No views survive a call that might detach memory.
  const cache = new Map();
  let sector;
  async function supply() {
    const first = e.bc_stream_pending_fad(id), count = e.bc_stream_pending_count(id);
    const audio = Boolean(e.bc_stream_pending_audio(id));
    requireOk(first && count && sector, 'Missing disc request');
    for (let fad = first; fad < first + count; fad++) {
      requireOk(await sector(fad, audio, (p, n) => e.bc_stream_provide_sector(id, fad, p, n)),
                'Invalid disc sector ' + fad);
    }
  }
  function close() {
    for (const {ptr, size} of cache.values()) e.blood_free(ptr, size);
    cache.clear();
    sector = null;
  }
  return {
    async mount(file, files) {
      close();
      sector = /\.chd$/i.test(file.name) ? await chd(e, id, file, cache) : await gdi(e, id, file, files);
    },
    async boot(scrambled) {
      let status;
      while ((status = e.bc_stream_boot(id, Number(scrambled))) === NEED_SECTORS) await supply();
      requireOk(status === 1, 'Could not boot the disc. Check the ISO and boot file.');
    },
    supply,
    close,
  };
}
