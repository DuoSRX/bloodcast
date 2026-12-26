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
