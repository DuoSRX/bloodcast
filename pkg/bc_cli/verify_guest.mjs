import {deflateRawSync} from 'node:zlib';

// Raw SH-4 writes MDSTAR, MDEN and MDST, then sleeps. A1 receives a real
// 50-word Maple LCD write with two dark pixels at the top left and one
// at the bottom right (reversed byte order, low bit first).
export const raw = Buffer.alloc(244);
[0xd103, 0xd204, 0x2122, 0xe201, 0x1124, 0x1125, 0x001b, 0x0009].forEach((v, i) => raw.writeUInt16LE(v, i * 2));
[0xa05f6c04, 0x0c010020, 0, 0, 0x80000032, 0x0c002000, 0x3200010c, 0x04000000, 0]
  .forEach((v, i) => raw.writeUInt32LE(v, 16 + i * 4));
raw[52] = 128;
raw[243] = 3;

// Submit a red/green dual-material strip and a triangular modifier via
// the real TA store queue. The top left is inside, bottom right outside.
export function dualGuest(translucent) {
  const list = translucent ? 0x02000000 : 0;
  const one = 0x3f800000, z = 0x40000000, side = 0x42000000;
  const packets = [
    [0x800000c0 + list, translucent ? 0xc4000000 : 0xc0000000, 0x20900400, 0, translucent ? 0x94900000 : 0x20900300],
    ...[0, 1, 2, 3].map(i => [i === 3 ? 0xf0000000 : 0xe0000000, i & 1 ? side : 0, i & 2 ? side : 0, one,
      0xffff0000, 0x8000ff00]),
    [],
    [0x81000040 + list, 0x20000000],
    [0xf0000000, 0, 0, z, side, 0, z, 0],
    [side, z],
    [],
  ];
  const bytes = Buffer.alloc(128 + packets.length * 32);
  const code = [];
  let pool = 80;
  function load(reg, value) {
    const pc = (code.length * 2 + 4) & ~3;
    code.push(0xd000 | (reg << 8) | ((pool - pc) / 4));
    bytes.writeUInt32LE(value, pool);
    pool += 4;
  }
  load(1, 0xff000038);
  code.push(0xe010, 0x2102, 0x1101); // QACR0/1 -> TA
  load(1, 0xa05f8074);
  load(0, 0x140); // single-volume attenuation would darken the green
  code.push(0x2102);
  load(1, 0xa05f8144);
  load(0, 0x80000000); // TA_LIST_INIT
  code.push(0x2102);
  load(1, 0x8c010080);
  load(2, 0xe0000000);
  code.push(0xe300 | packets.length);
  for (let i = 0; i < 8; i++) code.push(0x6016, 0x1200 | i);
  code.push(0x0283, 0x4310, 0x8bec); // PREF, DT, BF to packet copy
  load(1, 0xa05f8014);
  code.push(0xe001, 0x2102, 0x001b); // STARTRENDER, SLEEP
  code.forEach((word, i) => bytes.writeUInt16LE(word, i * 2));
  packets.forEach((packet, i) => packet.forEach((word, j) => bytes.writeUInt32LE(word, 128 + i * 32 + j * 4)));
  return bytes;
}

// A real Maple descriptor chain, with independent replies at 32-byte
// boundaries. Leave the browser guest running so the motors can be polled.
export function mapleGuest(peripherals = false, live = false) {
  const bytes = Buffer.alloc(256);
  raw.copy(bytes, 0, 0, 32);
  if (live) bytes.writeUInt16LE(0xaffe, 12); // BRA . / NOP
  let at = 32;
  function request(port, device, cmd, words, last) {
    const n = words.length;
    const header = n << 24 | port << 22 | port << 14 | device << 8 | cmd;
    for (const word of [(last ? 0x80000000 : 0) | port << 16 | n,
      0x0c002000 + 32 * port + (cmd === 14 ? 256 : 0), header, ...words]) {
      bytes.writeUInt32LE(word >>> 0, at);
      at += 4;
    }
  }
  for (let i = 0; i < 4; i++) {
    if (!peripherals) request(i, 2, 14, [0x10000, 0x1e0111 + (i << 8)], false);
    request(i, 32, 9, [peripherals && i === 1 ? 0x40000000 : peripherals && i === 2 ? 0x80000000 : 0x01000000], i === 3);
  }
  return bytes;
}

export function firmware() {
  const bytes = Buffer.alloc(2 << 20);
  // Read flash, print its first byte through SCIF, then sleep.
  [0x6010d102, 0x2100d102, 0x0009001b, 0xa0200000, 0xffe8000c].forEach((v, i) => bytes.writeUInt32LE(v, i * 4));
  return bytes;
}

// Issue GD-ROM command 17 via the BIOS vector, execute, poll completion,
// and print one byte from each DMA sector. Optionally play a virtual gap.
function discGuest(start, audio, count) {
  const bytes = Buffer.alloc(256), code = [];
  let pool = 128;
  function load(r, value) {
    const pc = (code.length * 2 + 4) & ~3;
    code.push(0xd000 | r << 8 | ((pool - pc) / 4));
    bytes.writeUInt32LE(value, pool);
    pool += 4;
  }
  function call(op) { code.push(0xe600, 0xe700 | op, 0x480b, 0x0009); }
  load(8, 0x8c0000bc);
  code.push(0x6882); // MOV.L @R8,R8
  load(5, 0x8c0100e0);
  code.push(0xe411);
  call(0);
  code.push(0x6903);
  call(2);
  code.push(0x6493, 0xe500);
  call(1);
  load(2, 0xffe8000c);
  for (const addr of [0x8c040000, 0x8c040800]) {
    load(1, addr);
    code.push(0x6010, 0x2200);
  }
  if (audio) {
    load(5, 0x8c0100ec);
    code.push(0xe415);
    call(0);
    call(2);
  }
  code.push(0xaffe, 0x0009);
  code.forEach((v, i) => bytes.writeUInt16LE(v, 2 * i));
  [start + 150 + 21, count, 0x8c040000, 154, 155, 0].forEach((v, i) => bytes.writeUInt32LE(v, 224 + 4 * i));
  return bytes;
}

function iso(start, audio, count = 2) {
  const bytes = Buffer.alloc(24 * 2048);
  const pvd = 16 * 2048, root = 18 * 2048;
  bytes.write('\x01CD001\x01', pvd);
  bytes.writeUInt16LE(2048, pvd + 128);
  bytes[pvd + 156] = 34;
  bytes.writeUInt32LE(start + 18, pvd + 158);
  bytes.writeUInt32LE(2048, pvd + 166);
  bytes[root] = 48;
  bytes.writeUInt32LE(start + 19, root + 2);
  bytes.writeUInt32LE(256, root + 10);
  bytes[root + 32] = 14;
  bytes.write('1ST_READ.BIN;1', root + 33);
  discGuest(start, audio, count).copy(bytes, 19 * 2048);
  bytes[21 * 2048] = 79;
  bytes[22 * 2048] = 75;
  return bytes;
}

export function gdiSet() {
  const data = iso(0, false), track = Buffer.alloc(13 + 24 * 2352);
  for (let i = 0; i < 24; i++) {
    const at = 13 + i * 2352;
    track[at + 15] = 1 + i % 2;
    data.copy(track, at + 16 + (i % 2) * 8, i * 2048, (i + 1) * 2048);
  }
  return {'demo.gdi': Buffer.from('2\n1 0 4 2352 "track 01.bin" 13\n2 24 0 2352 audio.raw 0\n'),
    'track 01.bin': track, 'audio.raw': Buffer.alloc(2352 * 2)};
}

function crc16(bytes) {
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 65535;
  }
  return crc;
}

// Standalone v5, compressed Huffman map and zlib hunks. The second
// session's ISO extents include 11,400 sectors missing from its CHT2 tags.
export function chdImage(extraHunks = 0) {
  const count = 7 + extraHunks;
  const data = iso(11408, true, 2 + extraHunks * 4), frames = Buffer.alloc(count * 9792);
  for (let i = 0; i < 24; i++) data.copy(frames, (i + 4) * 2448, i * 2048, (i + 1) * 2048);
  const head = Buffer.alloc(2048);
  head.write('MComprHD');
  head.writeUInt32BE(124, 8);
  head.writeUInt32BE(5, 12);
  head.write('zlib', 16);
  head.writeBigUInt64BE(BigInt(frames.length), 32);
  head.writeBigUInt64BE(1024n, 40);
  head.writeBigUInt64BE(124n, 48);
  head.writeUInt32BE(9792, 56);
  head.writeUInt32BE(2448, 60);
  for (const [at, next, text] of [[124, 256, 'TRACK:1 TYPE:AUDIO FRAMES:4 POSTGAP:4'], [256, 0, 'TRACK:2 TYPE:MODE1 FRAMES:' + (count - 1) * 4]]) {
    head.write('CHT2', at);
    head.writeUInt32BE(text.length, at + 4);
    head.writeBigUInt64BE(BigInt(next), at + 8);
    head.write(text, at + 16);
  }
  const map = Buffer.alloc(count * 12), chunks = [];
  let cursor = head.length;
  const codes = (3 + count) / 2; // three nibbles for the tree, then one per codec-0 symbol
  head.writeUInt32BE(codes + count * 4, 1024);
  head.writeUInt32BE(cursor, 1030);
  head[1036] = 16;
  head.set([0x14, 0xd0], 1040); // sixteen four-bit codes
  for (let i = 0; i < count; i++) {
    const hunk = frames.subarray(i * 9792, (i + 1) * 9792);
    const packed = deflateRawSync(hunk), crc = crc16(hunk);
    chunks.push(packed);
    map.writeUInt16BE(packed.length, i * 12 + 2);
    map.writeUInt32BE(cursor, i * 12 + 6);
    map.writeUInt16BE(crc, i * 12 + 10);
    head.writeUInt16BE(packed.length, 1040 + codes + 4 * i);
    head.writeUInt16BE(crc, 1042 + codes + 4 * i);
    cursor += packed.length;
  }
  head.writeUInt16BE(crc16(map), 1034);
  return Buffer.concat([head, ...chunks]);
}
