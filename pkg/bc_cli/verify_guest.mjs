// Raw SH-4 writes MDSTAR, MDEN and MDST, then sleeps. A1 receives a real
// 50-word Maple LCD write with two dark pixels at the top left and one
// at the bottom right (reversed byte order, low bit first).
export const raw = Buffer.alloc(244);
[0xd103, 0xd204, 0x2122, 0xe201, 0x1124, 0x1125, 0x001b, 0x0009].forEach((v, i) => raw.writeUInt16LE(v, i * 2));
[0xa05f6c04, 0x0c010020, 0, 0, 0x80000032, 0x0c002000, 0x3200010c, 0x04000000, 0]
  .forEach((v, i) => raw.writeUInt32LE(v, 16 + i * 4));
raw[52] = 128;
raw[243] = 3;
