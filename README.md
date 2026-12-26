<p align="center">
  <img src="assets/icon.svg" width="76" height="76" alt="Bloodcast logo">
</p>

<h1 align="center">Bloodcast</h1>

<p align="center">
  <strong>A Sega Dreamcast (SH-4) static binary recompiler &amp; visual Recompiler Studio written in zero-<code>unsafe</code> <a href="https://blood-lang.org">Blood</a>.</strong>
</p>

<p align="center">
  Lifts Dreamcast SH-4 machine code into bounds-checked, effect-typed <code>.blood</code> source code that compiles to <strong>native ARM64 / x86_64 macOS <code>.app</code> bundles</strong> and <strong>zero-import WebGPU + WebAudio WebAssembly (<code>.wasm</code>)</strong>.
</p>

![Bloodcast Recompiler Studio running kos_demo.elf on Apple Silicon Metal](fixtures/studio_kos_demo.png)

---

## Highlights

- **Zero-`unsafe` SH-4 Static Recompiler (`bc_sh4` + `bc_lift`)** — Complete 16-bit SH-4 decoder, disassembler, and hardware-audited reference oracle (all 65,536 encodings + hardware-modeled `FSCA`/`FSRRA`/`FIPR`/`FTRV`), recursive-descent CFG &amp; jump-table recovery, **post-unpack live-RAM lifting (`recover_from_ram`)** with P0–P3 alias preservation &amp; overlay guards so self-relocating/compressed retail executables lift cleanly, compact multi-file emission with `errdefer` delay-slot rollback, and `pkg/verify` differential testing.
- **Native Streaming `.gdi` &amp; MAME `.chd` v5 Loader (`bc_loader`)** — Pure zero-`unsafe`, zero-FFI loaders for KOS SH-4 `ELF32`, authentic Sega `1ST_READ.BIN` descrambling, `.GDI` / `IP.BIN` / ISO9660, and native streaming **MAME CHD v5** (`cdlz` LZMA1, `cdzl` Deflate, `cdfl` FLAC CDDA, Huffman hunk maps, LRU hunk cache — no `chdman` or extraction required).
- **Pure-Blood Dreamcast Hardware Runtime (`bc_runtime`)** — Holly/SCIF bus, Dreamcast BIOS HLE, streaming GD-ROM + Redbook CDDA, PowerVR2 Tile Accelerator (autosorted &amp; presorted translucency, secondary accumulation, 3-bit modifier-volume shadow union/exclusion, **PVR2 bump mapping**, **full mipmap chains &amp; trilinear passes**, paletted/VQ/twiddled/YUV textures), Maple controller + formatted **128 KB VMU persistence**, **Zlib-compressed `BCSS` savestates**, and a real **AICA ARM7DI 32-bit CPU + 64-channel PCM/Yamaha ADPCM mixer + 128-step DSP reverb**.
- **Apple Silicon Zero-Copy Metal PVR2 GPU + Per-Pixel OIT (`bc_studio`)** — Direct external `MTLTexture` presentation (eliminating 26 MB 4× framebuffer readback), **per-pixel Order-Independent Transparency (16 layers/px)** in tile memory + 128 MiB spill pool, hardware **PVR2 bump mapping** &amp; **full mipmap chains**, tile-memory secondary accumulation, hardware stencil shadows, optional display-pixel **CRT/scanline shader (`⌘T`)**, live **CoreAudio** playback (`⌘M`), and **USB/Bluetooth `GameController.framework`** support.
- **Interactive Recompiler Studio (`bc_studio`)** — Live **Trace &amp; Re-lift (`⌘G`)** directly from unpacked guest RAM, **Live PVR2 Frame &amp; Texture Debugger (`⌘D`)** ("RenderDoc for Dreamcast" draw-call scrubber + decoded VRAM texture preview), **Instant Gameplay Rewind (`Backspace`)** with 120-snapshot ring buffer, **5 Save Slots with persistent PNG thumbnails**, and **`⌘K` Keyboard &amp; Gamepad Remapping**.
- **Two Standalone Export Targets (`bc_cli` &amp; `bc_studio`)**:
  - **Native ARM64 / macOS `.app` bundle** — One-command trace-from-RAM + ThinLTO standalone executable and ad-hoc signed double-clickable `.app` with Metal GPU (Per-Pixel OIT, bump maps, mipmaps, CRT), fullscreen (`⌘F`), CoreAudio, GameController, VMU persistence, and quicksaves.
  - **Zero-Import WebGPU + WebAudio `.wasm`** — Single ~460 KB `.wasm` module with **0 imports**, driving a full browser WebGPU PVR2 WGSL renderer (with 2D Canvas fallback), `AudioWorklet` AICA playback, and Browser Gamepad API.

---

## Architecture

```mermaid
flowchart LR
    In[".elf / .bin / .gdi / .chd"] --> Loader["bc_loader<br/>ELF32 · Descrambler · ISO9660 · CHD v5"]
    Loader --> Lift["bc_lift + bc_sh4<br/>CFG · Jump Tables · Live-RAM Recovery · .blood Emitter"]
    Lift --> Runtime["bc_runtime (Zero-unsafe, Zero-FFI)<br/>PVR2 (Bump/Mip/OIT) · AICA ARM7+DSP · GD-ROM · VMU · BCSS"]
    Runtime --> Studio["bc_studio<br/>Zero-Copy Metal OIT · PVR2 Debugger · Trace &amp; Re-lift · Rewind"]
    Runtime --> Native["Standalone ARM64 / .app<br/>ThinLTO Lifted Native Binary"]
    Runtime --> Wasm["Zero-Import .wasm<br/>WebGPU PVR2 · WebAudio · Gamepad API"]
```

---

## Benchmarks &amp; Verification

Measured on **Apple M4 Max** (Blood `0.0.19`, `--release --opt 3 --lto thin`) running user-supplied commercial retail discs (never included in this repo). All 4 exported native binaries produce **byte-identical** 600-frame PNGs vs. the interpreter, launch as signed macOS `.app` bundles, and beat the interpreter:

| Retail Game (user-supplied) | Static → Live-RAM Lifted | Lifted Entries (600f) | Lifted vs. Interpreter (headless) | Metal 4× 16:9 (`3416×1920`) |
|---|---:|---:|---:|---:|
| **Sonic Adventure** (`.gdi`) | 1,235 → **2,282 fns** | 312.5M | **367.5 FPS** vs. 306.3 FPS | **160.6 FPS** (180/180 OIT frames) |
| **Crazy Taxi** (`.chd`) | 1 → **1,106 fns** | 279.3M | **269.0 FPS** vs. 228.9 FPS | Signed `.app` verified |
| **Power Stone** (`.chd`) | 3 → **1,775 fns** | **1.29B** | **536.4 FPS** vs. 395.7 FPS | Signed `.app` verified |
| **Soulcalibur** (`.chd`) | 636 → **2,085 fns** | 264.4M | **492.2 FPS** vs. 461.0 FPS | **135.7 FPS** (OIT + bump/mip) |

| Verification Gate | Result | Notes |
|---|---:|---|
| **Workspace test &amp; lint suite** | **469 / 469** | **0 lint findings** across all 7 workspace packages |
| **WebGPU `.wasm` export** (`kos_demo.elf`) | **460 KB** | **0 Wasm imports**, verified in Node + WebGPU (`./pkg/bc_cli/verify.sh`) |
| **Zero-copy Metal render + bind** (4× 16:9) | **0.93 ms** | Direct `MTLTexture` binding (**0 leaks** under Metal API &amp; shader validation) |

---

## Workspace Packages

| Package | Role |
|---|---|
| [`pkg/bc_core`](pkg/bc_core) | Shared contracts: `CpuState`, 16 MB bounds-checked `GuestRam` + Store Queues, `Bus`/`Pvr`/`Audio`/`Input` effect services, `PadState`, `Enhancements`, CFG IR, `LiftCoverage` |
| [`pkg/bc_sh4`](pkg/bc_sh4) | Complete 16-bit SH-4 decoder, disassembler, hardware-audited oracle, batched `fast.blood` executor, and scanline/spin-wait `poll.blood` accelerator |
| [`pkg/bc_loader`](pkg/bc_loader) | Zero-`unsafe` SH-4 `ELF32` loader, authentic Sega `1ST_READ.BIN` descrambler, `.GDI` / `IP.BIN` / ISO9660 reader, and native streaming **CHD v5** (`cdlz`/`cdzl`/`cdfl`/Huffman) |
| [`pkg/bc_lift`](pkg/bc_lift) | Recursive-descent CFG &amp; jump-table analyzer, post-unpack live-RAM recovery (`recover_from_ram`) &amp; trace-seed lifting, compact multi-file `.blood` emitter, and `pkg/verify` differential tests |
| [`pkg/bc_runtime`](pkg/bc_runtime) | Pure-Blood Dreamcast runtime: Holly/SCIF, BIOS HLE, GD-ROM + CDDA, PowerVR2 TA (bump maps, mipmap chains, autosort/presort OIT, `GpuScene` + draw-limited debugger export), Maple + 128 KB VMU, Zlib savestates, AICA ARM7DI + 64-ch mixer + DSP |
| [`pkg/bc_cli`](pkg/bc_cli) | CLI (`inspect`, `trace`, `disasm`, `lift`, `run`, `export-native --trace-frames`, `export-wasm`), WebGPU/WebAudio/Gamepad web player, and end-to-end verification (`pkg/bc_cli/verify.sh`) |
| [`pkg/bc_studio`](pkg/bc_studio) | Dark crimson-and-obsidian Recompiler Studio (`pkg/ui`): coverage strip, split SH-4 ↔ `.blood` view, live Trace &amp; Re-lift (`⌘G`), live PVR2 Frame &amp; Texture Debugger (`⌘D`), zero-copy Metal Per-Pixel OIT + CRT shader, instant rewind, 5-slot save thumbnails, `⌘K` key/gamepad remapping, CoreAudio, and signed `.app` export |

---

## Quick Start

Requires [Blood `0.0.19`](https://blood-lang.org) on `PATH`:

```sh
export PATH="$HOME/.blood/bin:$PATH"

# Verify all 7 workspace packages (typecheck, 469 tests, 0 lint findings)
blood check && blood test && blood lint pkg/bc_core pkg/bc_sh4 pkg/bc_loader pkg/bc_lift pkg/bc_runtime pkg/bc_cli pkg/bc_studio

# End-to-end native ARM64 + live-RAM trace + zero-import WebGPU .wasm verification
./pkg/bc_cli/verify.sh

# Build optimized release binaries
blood build bc_cli.main --release --opt 3 --lto thin -o ./bloodcast
blood build bc_studio.main --release --opt 3 --lto thin -o ./bc_studio
```

### Launch Recompiler Studio

```sh
# Built-in KOS demo
./bc_studio fixtures/kos_demo.elf

# Any user-supplied .elf, .bin, .gdi, or .chd Dreamcast image (4x 16:9 on Metal with CRT)
./bc_studio /path/to/game.chd --widescreen --scale 4 --crt

# Open directly in the live PVR2 Frame & Texture Debugger after 700 frames
./bc_studio /path/to/game.gdi --frames 700 --press-start 80 --press-start 300 --press-start 540 --pvr
```

**Studio &amp; Standalone Controls:**
- **Gamepad:** Any USB or Bluetooth Xbox, DualSense, DualShock 4, Switch Pro, or MFi controller — remappable via **`⌘K`**.
- **Keyboard (default, remappable via `⌘K`):** `↑↓←→` / `IJKL` (stick/D-pad), `Z/X/A/S` (A/B/X/Y), `Q/E` (L/R triggers), `Return` (Start), hold `Backspace` (Instant Rewind).
- **Shortcuts:** `⌘Return` Play/Pause · `⌘.` Step Frame · `Backspace` Hold to Rewind · `⌘R` Reset · `⌘M` Mute · `⌘S` / `⌘L` (or `F5` / `F9`) Save/Load slot · `⌥⌘1–5` Select slot · `⌘K` Controls remap · `⌘G` Trace &amp; Re-lift live RAM · `⌘D` PVR2 Frame &amp; Texture Debugger · `⌘]` Cycle 1×/2×/4× speed · `⌘\` Theater mode · `⌘T` CRT · `⌘F` Fullscreen · `⌘1`/`⌘2`/`⌘4` Scale · `⌘9` 16:9 · `⌘O` Open · `⌘E` Export native.

### Export Standalone Native `.app` or WebGPU `.wasm`

```sh
# One-command live-RAM trace + standalone native ARM64 export via CLI (works on self-unpacking CHDs!)
./bloodcast export-native /path/to/game.chd --trace-frames 600 --press-start 80 -o exports/game-native
cd exports/game-native && sh build.sh

# Or export a double-clickable signed macOS .app bundle via Studio
./bc_studio /path/to/game.chd --export native
cd exports/<game>-native && sh build.sh

# Export a zero-import WebGPU + WebAudio browser bundle
./bloodcast export-wasm fixtures/kos_demo.elf -o exports/kos-wasm
```

See [CONVENTIONS.md](CONVENTIONS.md), [pkg/bc_cli/README.md](pkg/bc_cli/README.md), [pkg/bc_studio/README.md](pkg/bc_studio/README.md), and [pkg/bc_runtime/README.md](pkg/bc_runtime/README.md) for deep technical details.
