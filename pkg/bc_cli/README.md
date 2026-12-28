# Bloodcast CLI

Build with Blood 0.0.25 from the workspace root. The demo has no SDK, BIOS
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
  binaries, GDI descriptors and CHD images. For GDI, keep the tracks beside the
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
one hexadecimal PC per line. It skips BIOS stubs and flat BRAF switch cases.
With MMU translation active, it also records virtual page entries and taken
branch targets, including mapped switch cases. The seed file contains PCs
only. Use `export-native --trace-frames` to retain their code during recovery.
The trace can include overlays loaded after boot. With only `--seeds`,
recovery uses PCs backed by executable bytes in the original image, at the
addresses where it was linked. P0, P2 and P3 aliases need `--trace-frames`.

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

## Exporting unpacked or relocated code

Use `--trace-frames N` to boot the game, trace calls and recover functions
from live RAM. Choose a frame after the game
loads the code of interest. Repeat `--press-start F` or use `--pad` to reach
a particular screen. Passing `--seeds` adds extra roots to the trace, which
records up to 16,384 distinct targets. Both GDI and CHD inputs work.

```sh
disc="path/to/game.chd"
./bloodcast export-native "$disc" --trace-frames 600 --press-start 80 -o native
(
  cd native
  sh build.sh
  ./game --frames 600 --press-start 80 --png lifted.png
  ./game --interpret --frames 600 --press-start 80 --png reference.png
  cmp lifted.png reference.png
)
```

The export retains the original boot executable. At runtime the loader
runs again, and each compiled block checks its instruction words against
RAM. Earlier or later overlays at the same address use interpreter fallback
while their bytes differ. The disc host defaults to lifted execution and
accepts `--interpret` or `--interp` for the reference run. It reports
frames, presentations, lifted block entries, lifted cycles and disc
activity on stderr. A refused block that retires no instructions counts as
zero entries. After a guest trap or fault the host still prints the serial
log and these counts, saves the PNG and then exits with an error.

### WinCE and translated code

For a WinCE disc such as Sega Rally 2, use the same commands above. The
tracer observes instruction fetches even during the frame that enables
`MMUCR.AT`. It keeps 1 KiB snapshots indexed by virtual page, up to 16 MiB
total. A cold instruction lookup uses a private copy of the active ITLB and
UTLB so inspection leaves the guest's replacement state untouched. Each
page is refreshed when remapped or revisited in a later frame. Evicted
pages stay available. If several address spaces use the same virtual PC,
the last captured version wins and runtime opcode guards protect replay.
The first PC observed for each pair of virtual and physical pages becomes
a root, even after the list of call targets fills up. The summary says
`limit reached` when it did. A call whose target misses the TLB counts
once the guest's handler has loaded the entry.

With mapped U0/P0 or P3 code, the exporter combines captured pages and
direct P1/P2 targets with the original boot image. The virtual function
count includes branch destinations recovered as separate entry points.
The counted MMU dispatcher uses `step_disc_frame_lifted_mmu`. Its additional
stderr line counts entries and cycles in dispatches that **started** at
translated PCs with AT set, including any direct calls in those dispatches.
Without mapped code, recovery reads final RAM and the native host keeps the
flat dispatcher with no MMU instrumentation.

On Sega Rally 2 (USA) with `--press-start 80`, the 600-frame trace captured
693 translated pages and recovered 8,872 virtual entries. At 1,200 frames
the counts rose to 714 and 9,216. The 600-frame ThinLTO build retired
48,383,732 lifted block entries and 86,041,600 lifted cycles, including
6,320,382 entries and 36,727,886 cycles in dispatches starting at translated
PCs. The final 640×480 splash screen PNG matched the interpreter byte for
byte (SHA-256 `3405b8aa9253bfec27be87202a0c20145abe0dab3f72e2fb457673f6010c99e4`).
On an Apple M4 Max, median throughput over three 600-frame runs per engine
was 26.84 FPS lifted and 31.42 FPS with the software-TLB interpreter. These
wall times include process startup and saving the last frame.

The same 600-frame export also matched the interpreter's title screen at
frame 1,200. A separate recovery test used the [retail inputs](../bc_runtime/RETAIL.md#software-tlb-comparison)
for 2,200 full video periods. It reached 125 mph in Desert SS1, captured
1,096 translated pages and recovered 11,325 virtual entries. The timing
and PNG checks above cover the shorter Start-only runs.

## Standalone builds

Run both exports from the repository into new or empty directories.
Each contains an independent Blood workspace, local source dependencies,
lockfile, guest segments and emitted functions. The host calls
`game.lifted.dispatch` directly. Standard Blood packages must be cached or
fetchable. See [lifter notes](../bc_lift/README.md) for execution limits.
Use trusted inputs.

Native GDI and CHD exports store the executable segments in `guest.bin` and the
absolute disc path in `disc.path`. Run the game from the export directory
and keep the CHD or original GDI tracks available for streaming. Pass
`--gdi <path>` at export time to supply a different path, or edit `disc.path`
after moving the disc. A final newline is ignored. The override is used verbatim, so relative paths
start at the game's working directory. Large exports split the lifted
source across several files in the same namespace. ELF and raw exports
without a disc embed their segments and boot with the same registers and
BIOS vectors as `run`, except that a traced MMU export also uses `guest.bin`
and the counted host. Wasm exports bundle no disc. The browser player
streams one that you open in the page.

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

Visit [localhost](http://127.0.0.1:8080/). Use HTTPS for remote hosting so
secure-context browser APIs are available. The player needs no build step
after compiling Wasm and no cross-origin isolation headers.

| Dreamcast | Keyboard | Standard gamepad |
| --- | --- | --- |
| Move | Arrows or I/J/K/L | D-pad or left stick (12% radial deadzone) |
| A, B, X, Y | Z, X, A, S | Four face buttons |
| L, R | Q, E | Analog triggers |
| Start | Enter | Start |

The on-screen buttons also accept touch and mouse input. In the demo, hold
Z and X separately or together for three alternate palettes. Each new press
retriggers the chime. Press Unmute or interact with the player to enable
48 kHz stereo audio. Reset replays the startup chime. The AudioWorklet
uses a bounded PCM ring with ScriptProcessor or scheduled buffer playback
available on older browsers.

Up to four gamepads fill the lowest free Maple ports. Each keeps its port
until it disconnects. A light gun aims with the pointer and also accepts the
D-pad, B and Start from that port's gamepad, or the keyboard on port 1.

### Switching guests and saving progress

Drop a trusted Dreamcast SH-4 `.elf` or `.bin` anywhere on the page, or click
**Open guest**. A plain `1ST_READ.BIN` boots at `0x8C010000`. For a scrambled
KOS binary, check **Scrambled BIN** before opening it. Scrambling has no
signature. ELF files must be little-endian SH-4 ELF32. The browser reads
the file locally into memory, with a 64 MiB file limit. Loadable segments
must fit in the Dreamcast's 16 MiB RAM. Open a CHD, or a GDI together with
its tracks, to stream only the requested sectors. **Folder** selects a whole
disc folder. Track names match without regard to case or accent encoding.

The bundled guest runs its lifted code. Dropped guests use the interpreter.
**Reset** restarts the current guest and keeps the card. Reloading the page
returns to the bundled guest with a fresh card. Download any progress you
want to keep first.

- **Quicksave** and **Quickload** share one in-memory slot. Reset keeps it.
  Switching guests or reloading the page clears it.
- **Save .bcss** downloads a compressed BCSS v3 machine snapshot, including
  RAM, devices, LCD and card contents. Open the matching guest before using
  **Load .bcss**. The browser reapplies its current display and frame cap
  controls after restore. A paused game stays paused.
- **Download .vmu** exports the 128 KiB A1 flash image. **Upload .vmu**
  replaces that card without restarting. The 48×32 LCD beside the buttons
  stays idle until the guest sends a complete Maple bitmap. It refreshes
  on revision changes, including reset and snapshot restore.

### Browser video

WebGPU draws triangles and caches all decoded mip levels by 64-bit content
ID. **CRT** (shortcut **C**) applies scanlines, a subtle aperture grille,
highlight spill and a vignette. The shader downsamples the guest picture
before adding the mask at physical display resolution. It also handles direct
framebuffer scanout. With CRT off, direct scanout uses Canvas.

Autosorted translucent scenes use per-pixel order-independent transparency
(OIT). The GPU gathers fragments that pass opaque and punch-through depth,
sorts them by increasing reciprocal W with triangle order as the tiebreaker,
and applies the guest blend factors to both accumulation buffers. The
per-pixel counts and up to 16 layers share a 128 MiB storage budget. If any
pixel overflows, the GPU replays the whole translucent list with direct
blending in that frame. Presorted scenes, wireframe, translucent modifier
volumes and devices or resolutions without space for two layers use direct
blending. A draw that reads and writes the secondary buffer needs software
rendering when OIT is unavailable.

Dual-volume materials arrive in adjacent outside/inside pairs. WebGPU
projects the receiver's depth into a separate texture and tests list 1
modifiers for opaque and punch-through pairs, or list 3 for translucent
pairs. Stencil selects exactly one material before blending, even with
depth writes disabled. Neither half receives single-volume shadow scaling.
Translucent pairs select direct blending for the entire translucent list,
preserving the runtime's triangle order. Opaque pairs can precede OIT.
Every pair replays the modifiers of its list. Frames with more than 16,384
replays use software rendering, as do unknown modes and inside draws
without their outside half.

The badge shows the active renderer. Unavailable or lost devices fall back
to Canvas. The player reconnects once by itself. After a second failure
within ten seconds, use **Retry WebGPU**. The frame cap controls guest timing. A slower display may present
several guest steps together.

### Wasm interface

The cdylib has zero imports. See [boot.js](web/boot.js) for a host example.

1. Call `__wasm_call_ctors` if present. Allocate `size = bc_output_size()`
   bytes once with `base = blood_alloc(size, 16)`. `bc_init(base)` returns a
   nonzero opaque i64 handle (JavaScript BigInt).
2. Set active-low Maple buttons with `bc_set_pad(id, buttons)` or use
   `bc_set_pad_full(id, buttons, l, r, x, y)`. Trigger and stick values are
   clamped to 0..255, with released triggers at 0 and centered axes at 128. Set
   display options with `bc_set_enhancements(id, wide, scale, fps, wire)`, then
   render or extract again before reading a frame at the new size.
3. Pass that same allocation to `bc_step_frame(id, base, size)`. It returns
   1 on success, 2 on guest halt or trap, 0 on failure. Refresh typed views
   after Wasm memory growth. Read tightly packed, opaque RGBA from `bc_fb_ptr(id)`,
   using `bc_fb_len(id)`, `bc_fb_width(id)` and `bc_fb_height(id)`. The SCIF and audio
   pointer/length pairs expose UTF-8 bytes and interleaved 48 kHz stereo
   float32 samples. `bc_wgsl(ptr, len)` copies up to `bc_wgsl_len()` bytes
   of the original runtime shader, also available via `bc_wgsl_ptr()`.
4. `bc_reset(id)` reboots in place and keeps the display settings. Call
   `bc_release(id)` once per machine and `blood_free(base, size)` when done.

Every export refuses a null, released or unknown handle with its failure
value and leaves other players running. Pointer and length arguments must
describe spans inside linear memory. The Wasm engine traps on any other span,
and a player interrupted by a trap refuses all later calls.

### File and LCD interface

All calls below take the player handle first. For a load, allocate
`ptr = blood_alloc(len, 16)`, copy the bytes into linear memory, call the
export and release the input with `blood_free(ptr, len)`. Loads return 1 on
success or 0 on refusal. Refresh views after Wasm calls that may grow memory.
The module owns the returned output spans. Copy each before calling its
producer again or releasing the player.

| Export | Result |
| --- | --- |
| `bc_load_guest(id, ptr, len, format)` | Boot a memory image. 0 auto-detects ELF or plain raw, 1 requires ELF, 2 descrambles raw. |
| `bc_save_state(id)` and `bc_state_ptr(id)` | Save and return the byte count, then read that many bytes from the pointer. |
| `bc_load_state(id, ptr, len)` | Restore a compatible BCSS state using the runtime validator. |
| `bc_vmu_bytes_ptr(id)` and `bc_load_vmu(id, ptr, len)` | Read or replace exactly 131,072 bytes of flash. |
| `bc_vmu_lcd_revision(id)` and `bc_vmu_lcd_active(id)` | Read the i64 revision and a 0/1 active flag. |
| `bc_vmu_lcd_ptr(id)` | Read 1,536 bytes in display order, top left first, 48 per row. A one means dark. |

### GPU host interface

Replace step 3 with `bc_advance(id, base, size)` and one call to
`bc_audio_mix(id, base, size)` per guest step. The first returns the same
status as `bc_step_frame`. The second returns the number of interleaved
float32 samples written. For each displayed frame, `bc_extract_scene(id)`
returns 0 for direct scanout via `bc_fb_ptr(id)` or 1 for a GPU scene.
`bc_render_frame(id, base, size)` can rasterize the same frame in software
without advancing the guest again.

Read the `bc_scene_meta`, `bc_scene_vertices` and `bc_scene_calls`
`_ptr(id)` / `_len(id)` pairs as little-endian spans. Lengths are bytes.
The player owns these read-only spans. Refresh them after each extraction,
reset, guest load, state restore or memory growth. Deploy the JS and Wasm from
the same export together. The new header and draw records extend the previous
ones at the end. A size mismatch selects software rendering.

| Span | Packed words in order |
| --- | --- |
| Header (580 bytes) | width, height, logical_w, logical_h, x_offset, bg_rgba, wireframe, shadow_scale, vertex_count, call_count, texture_count, fog_col_ram, fog_col_vert, fog_clamp_min, fog_clamp_max, fog_density, fog_table[128], translucent_autosort. Logical dimensions, offset and decoded density are f32. All other words are u32. |
| Vertex (52 bytes) | 13 f32 values for x, y, inv_w, u, v, r, g, b, a, or, og, ob, oa |
| Draw (56 bytes) | 14 u32 values for first_vertex, vertex_count, list_type, isp, tsp, pcw, tex_index (0xffffffff for none), pt_alpha_ref, clip_x0, clip_y0, clip_x1, clip_y1, mip_d_adjust, flags |

In the last draw word, bit 0 is `is_bump` and bits 1 and 2 hold `stencil_mode`.
Mode 0 draws normally, 1 tests outside (clear) and 2 tests inside (set).
Ordinary draws keep the same flag values and all byte offsets are unchanged.

Fog colors and clamp bounds are raw ARGB. Each fog table word stores the
start coefficient in bits 15–8 and the end coefficient in bits 7–0. Use
screen-linear inv_w for table lookup and perspective-correct oa for vertex fog.

For each index below `bc_scene_tex_count(id)`, combine the unsigned halves
from `bc_scene_tex_id_hi(id, i)` and `bc_scene_tex_id_lo(id, i)` into a BigInt.
The existing texture width, height, pointer and byte length describe level
zero. On a cache miss, `bc_scene_tex_mip_levels(id, i)` counts all levels
including zero. `bc_scene_tex_mip_ptr(id, i)` and `bc_scene_tex_mip_len(id, i)`
expose one contiguous RGBA8 span in descending size order, with no padding.
Upload it before the next mip pointer request, which reuses the staging
buffer. `bc_scene_tex_is_bump(id, i)` matches the flag on each draw.

[display.js](web/display.js) converts bump texels (S, R) and the provoking
vertex's offset ARGB (K1, K2, K3, Q) into texture alpha with 256 angular
bins. It derives the texel footprint per pixel, applies D adjustment / 4
and samples one explicit level. Trilinear A and B weight the finished RGBA
after fog by complementary fractions. Punch-through uses full weight.
[effects.js](web/effects.js) contains the OIT and CRT passes.

## Reproduce the proof

```sh
blood check && blood test && blood lint pkg/bc_cli
./pkg/bc_cli/verify.sh
```

The script builds the CLI, regenerates the ELF and compares it byte for byte,
checks both standalone projects and compares their emitted source with
`lift`. It compares native renders with the interpreter, evaluator and
[committed first frame](../../fixtures/kos_demo_frame.png), verifies Maple
input, syntax-checks every exported JS file and verifies zero Wasm imports
in Node. The Wasm tests also boot a raw LCD writer and a modified ELF with a
mipmapped bump texture, then check BCSS and VMU round trips.

With Chrome or Chromium installed the script also compiles WGSL and compares
opaque and translucent dual-volume pixels against the Wasm software rasterizer
using the same SH-4 guest. It checks OIT overflow, CRT, file controls, input,
device loss and restart in the headless player. Set `CHROME` to select a specific executable.
The script reports a skip if no browser is found and removes temporary exports.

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
