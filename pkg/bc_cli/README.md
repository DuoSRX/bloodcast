# Bloodcast CLI

Build with Blood 0.0.19 from the workspace root. The demo has no SDK, BIOS
or disc dependencies. It writes `Bloodcast KOS Demo Ready` to SCIF.

```sh
export PATH="$HOME/.blood/bin:$PATH"
blood build bc_cli.main -o ./bloodcast
elf=fixtures/kos_demo.elf
./bloodcast inspect "$elf"
./bloodcast disasm "$elf" --fn render_frame
./bloodcast disasm "$elf" --fn 0x8c010000
./bloodcast lift "$elf" --module game.lifted -o /tmp/lifted.blood
./bloodcast run "$elf" --interp --png /tmp/first.png
./bloodcast run "$elf" --lifted --frames 3 --pad right,a --widescreen --scale 2 --fps 120 --wireframe --png /tmp/second.png
```

- `inspect`, `disasm`, `lift`, `trace`, `run` and both exports accept SH-4 ELF32, raw
  binaries and GDI descriptors. For GDI, keep the tracks beside the
  descriptor. The loader reads the boot filename in IP.BIN when present,
  otherwise `1ST_READ.BIN`. It supports contiguous ISO9660 root files.
  For scrambled raw or disc boot files put `--scrambled` after the input.
- `lift` defaults to stdout and namespace `lifted`. `disasm` lists all recovered
  functions unless filtered by name or hexadecimal entry PC.
- `run` defaults to the interpreter, one frame and the native 640×480 viewport.
  `--lifted` evaluates recovered IR one step at a time for precise MMIO
  retirement. Use the compiled exports for repeated playback. Frame caps of
  60 and 120 set the emulated frame budget. Headless runs do not sleep.
  `--pad` holds a comma-separated list of up, down, left, right, start, a, b.
  The PNG shows the final frame at 1×, 2× or 4×.

## Running a disc

```sh
blood build bc_cli.main --release -o ./bloodcast
./bloodcast run path/to/game.gdi --frames 300 --press-start 80 --png frame.png --trace boot.log
```

`run` mounts the descriptor and streams data sectors as the guest requests
them. The optional `--press-start N` holds Start for four frames after N
completed frames. Use this to acknowledge a prompt that needs a fresh
button press, such as the missing memory card warning in Sonic Adventure.

`--trace` creates a new file with BIOS calls, drive commands, IRQs, bus,
PVR2 and AICA register operations and per-frame CPU and disc counters.
Repeated register accesses are counted. Each frame has a 1 MiB trace limit
and a marker if truncated.

## Finding functions during gameplay

The `trace` command records the destinations of BSR, BSRF, JSR and JMP.
It writes up to 4,096 distinct aligned RAM addresses in numerical order,
one hexadecimal PC per line. BIOS stubs and BRAF switch cases are excluded.
The trace can include overlays loaded after boot. Recovery only uses PCs
backed by executable bytes in the original image.

```sh
disc="path/to/game.gdi"
./bloodcast inspect "$disc"
./bloodcast trace "$disc" --frames 300 --press-start 80 -o seeds.txt
./bloodcast inspect "$disc" --seeds seeds.txt
./bloodcast lift "$disc" --seeds seeds.txt -o lifted.blood
./bloodcast export-native "$disc" --seeds seeds.txt -o native
(cd native && blood build --release -o game && ./game --frames 300 --press-start 80 --png frame.png)
```

Use `--pad` for held buttons. Repeat `--press-start` to send several four-frame
presses. For example, on Sonic Adventure v1.005 the following sequence
reaches character select. Pass the same options to the native game to replay it.

```sh
./bloodcast trace "$disc" --frames 2300 --press-start 80 --press-start 300 \
    --press-start 540 --press-start 780 --press-start 1020 --press-start 1260 \
    --press-start 1500 --press-start 1740 --press-start 1980 --press-start 2220 -o seeds.txt
```

Concatenate seed files from several runs to combine paths. Blank lines,
malformed addresses and duplicates are ignored. `run --trace` produces a
separate hardware log and does not generate seeds.

## Standalone builds

Run both exports from the repository into new or empty directories.
Each contains an independent Blood workspace, local source dependencies,
lockfile, guest segments and emitted functions. The host calls
`game.lifted.dispatch` directly. Standard Blood packages must be cached or
fetchable. See [lifter notes](../bc_lift/README.md) for execution limits.
Use trusted inputs.

Native GDI exports store the executable segments in `guest.bin` and the
absolute source descriptor path in `disc.path`. Run the game from the export
directory and keep the original tracks available for streaming. Pass
`--gdi <path>` at export time to supply a different path, or edit `disc.path`
after moving the disc. The override is used verbatim, so relative paths
start at the game's working directory. Large exports split the lifted
source across several files in the same namespace. ELF and raw exports
without a disc embed their segments. Wasm exports do not mount tracks.

```sh
out=$(mktemp -d)
./bloodcast export-native "$elf" -o "$out/native"
(cd "$out/native" && blood build game.main -o game)
"$out/native/game" --png "$out/frame.png"
"$out/native/game" --frames 3 --pad a,right --png "$out/pad.png"

./bloodcast export-wasm "$elf" -o "$out/wasm"
(cd "$out/wasm" && blood build game --target wasm32-unknown-unknown --emit cdylib -o web/game.wasm)
node pkg/bc_cli/verify.mjs "$out/wasm/web/game.wasm"
python3 -m http.server 8080 --bind 127.0.0.1 --directory "$out/wasm/web"
```

If `wasm-ld` is absent from PATH, set `BLOOD_WASM_LD` to its absolute path
before building. The installed Rust toolchain on the development Mac provides it.

```sh
host=$(rustc -vV | sed -n 's/^host: //p')
export BLOOD_WASM_LD="$(rustc --print sysroot)/lib/rustlib/$host/bin/gcc-ld/wasm-ld"
```

Visit [localhost](http://127.0.0.1:8080/). The D-pad or arrows move the
crystal. Hold Z and X (A and B), separately or together, for three alternate
palettes. A new press retriggers the chime. Enable sound, then reset to hear
the startup chime. The on-screen buttons support touch and mouse input.
A standard gamepad works with either its left stick or D-pad.

The guest submits triangles through SH-4 store queues. The runtime rasterizes
them in Wasm. WebGPU uploads the final RGBA texture and presents a full-screen
strip with the runtime's WGSL. Canvas2D handles unavailable or lost devices.
The frame cap is an upper bound. CPU rendering at 4× can be slower.

### Wasm interface

The cdylib has zero imports. See [boot.js](web/boot.js) for a host example.

1. Call `__wasm_call_ctors` if present. Allocate `size = bc_output_size()`
   bytes once with `base = blood_alloc(size, 16)`. `bc_init(base)` returns a
   nonzero opaque i64 handle (JavaScript BigInt).
2. Set active-low Maple buttons with `bc_set_pad(id, buttons)` and display
   options with `bc_set_enhancements(id, wide, scale, fps, wire)`.
3. Pass that same allocation to `bc_step_frame(id, base, size)`. It returns
   1 on success, 2 on guest halt or trap, 0 on failure. Refresh typed views
   after Wasm memory growth. Read tightly packed RGBA from `bc_fb_ptr(id)`,
   using `bc_fb_width(id)` and `bc_fb_height(id)`. The SCIF and audio
   pointer/length pairs expose UTF-8 bytes and interleaved 48 kHz stereo
   float32 samples. `bc_wgsl(ptr, len)` copies up to `bc_wgsl_len()` bytes.
4. Call `bc_release(id)` once per machine and `blood_free(base, size)` when done.

## Reproduce the proof

```sh
blood check && blood test && blood lint pkg/bc_cli
./pkg/bc_cli/verify.sh
```

The script builds the CLI, regenerates the ELF and compares it byte for byte,
checks both standalone projects and compares their emitted source with
`lift`. It compares native renders with the interpreter, evaluator and
[committed first frame](../../fixtures/kos_demo_frame.png), verifies Maple
input and runs the Wasm checks in Node. It removes the temporary exports.

The [fixture](../../fixtures/kos_demo.elf) is original, freestanding SH-4
homebrew using KOS-style entry, stack and calling conventions. Its assembler,
ELF writer, scene and PCM generator are in `src/demo.blood`, `src/elf.blood`
and `src/scene.blood`. Those files, the ELF and the example render are
[MIT licensed](../../fixtures/LICENSE-kos_demo). It contains no KallistiOS
library code. Testing targets Bloodcast hardware semantics. Physical console
boot and full hardware initialization are outside this proof.

```sh
./bloodcast make-demo -o fixtures/kos_demo.elf
file fixtures/kos_demo.elf
```
