<p align="center">
  <img src="assets/logo.png" width="760" alt="Bloodcast — Dreamcast Static Recompiler">
</p>

<p align="center">
  <strong>A Sega Dreamcast (SH-4) static binary recompiler &amp; visual Recompiler Studio written in zero-<code>unsafe</code> <a href="https://blood-lang.org">Blood</a>.</strong>
</p>

<p align="center">
  Lifts Dreamcast SH-4 machine code into bounds-checked, effect-typed <code>.blood</code> source code that compiles to <strong>native ARM64 / x86_64 macOS <code>.app</code> bundles</strong> and <strong>zero-import WebGPU + WebAudio WebAssembly (<code>.wasm</code>)</strong>.
</p>

![Bloodcast Recompiler Studio running kos_demo.elf on Apple Silicon Metal](fixtures/studio_kos_demo.png)

---

## Highlights

- **Zero-`unsafe` SH-4 Static Recompiler with Direct Blood-to-Blood Calls (`bc_sh4` + `bc_lift`)** — Complete 16-bit SH-4 decoder, disassembler, and hardware-audited oracle (all 65,536 encodings + hardware-modeled `FSCA`/`FSRRA`/`FIPR`/`FTRV` + **SH-4 MMU/TLB & `LDTLB`**), recursive-descent CFG &amp; jump-table recovery, **post-unpack live-RAM lifting (`recover_from_ram`)**, and **direct Blood-to-Blood native stack calls** with inline `BSR`/`RTS` delay slots, fast matched-return continuations, cross-group branches, and `pkg/verify` differential fuzzing.
- **Native Streaming `.gdi`, MAME `.chd` v5 &amp; WinCE `IP.BIN` Loader (`bc_loader`)** — Pure zero-`unsafe`, zero-FFI loaders for KOS SH-4 `ELF32`, authentic Sega `1ST_READ.BIN` descrambling, `.GDI` / `IP.BIN` / ISO9660, **Windows CE `IP.BIN` + `0WINCEOS.BIN` booting**, and native streaming **MAME CHD v5** (`cdlz` LZMA1, `cdzl` Deflate, `cdfl` FLAC CDDA, Huffman hunk maps, LRU hunk cache — no `chdman` or extraction required).
- **Pure-Blood Dreamcast Hardware Runtime (`bc_runtime`)** — Holly/SCIF bus, Dreamcast BIOS HLE, full **SH-4 MMU/TLB** (64-entry UTLB + 4-entry ITLB, 1KB/4KB/64KB/1MB pages, ASID/SH/PR/dirty exceptions, cache RAM), **TMU0–2 hardware timers** &amp; **SH-4 DMAC ch0–3 / Holly CH2 / G2 / Sort-DMA**, streaming GD-ROM + Redbook CDDA, PowerVR2 Tile Accelerator (autosorted &amp; presorted translucency, secondary accumulation, 3-bit modifier-volume shadows, **PVR2 bump mapping**, **full mipmap chains &amp; trilinear passes**, paletted/VQ/twiddled/YUV textures), Maple controller + **128 KB VMU persistence + live 48×32 VMU LCD &amp; clock**, **BCSS v3 Zlib savestates**, verified **per-game widescreen frustum patches**, and a real **AICA ARM7DI 32-bit CPU + 64-channel PCM/Yamaha ADPCM mixer + 128-step DSP reverb**.
- **Apple Silicon Zero-Copy Metal PVR2 GPU (`bc_studio`)** — Direct external `MTLTexture` presentation (eliminating 26 MB 4× framebuffer readback), **per-pixel Order-Independent Transparency (16 layers/px)** in tile memory + 128 MiB spill pool, hardware **16× Anisotropic Filtering (`⌘Y`)**, **PVR2 bump mapping**, **full mipmap chains**, tile-memory secondary accumulation, hardware stencil shadows, optional display-pixel **CRT/scanline shader (`⌘T`)**, live **CoreAudio** playback (`⌘M`), and **USB/Bluetooth `GameController.framework`** support.
- **Interactive Recompiler Studio (`bc_studio`)** — Live **Trace &amp; Re-lift (`⌘G`)** directly from unpacked guest RAM, **Live PVR2 Frame &amp; Texture Debugger (`⌘D`)** ("RenderDoc for Dreamcast" draw-call scrubber + decoded VRAM texture preview), **Live 48×32 VMU A1 LCD display**, **Instant Gameplay Rewind (`Backspace`)**, **5 Save Slots with persistent PNG thumbnails**, and **`⌘K` Keyboard &amp; Gamepad Remapping**.
- **Two Standalone Export Targets (`bc_cli` &amp; `bc_studio`)**:
  - **Native ARM64 / macOS `.app` bundle** — One-command live-RAM trace + ThinLTO standalone executable and ad-hoc signed double-clickable `.app` with Metal GPU (Per-Pixel OIT, 16× AF, bump maps, mipmaps, CRT, widescreen patches), fullscreen (`⌘F`), CoreAudio, GameController, VMU persistence, and quicksaves.
  - **Zero-Import WebGPU + WebAudio `.wasm`** — Single ~537 KB `.wasm` module with **0 imports**, driving a full browser WebGPU PVR2 WGSL renderer (with 2D Canvas fallback), `AudioWorklet` AICA playback, and Browser Gamepad API.

![Bloodcast Live PVR2 Frame & Texture Debugger](fixtures/studio_pvr_debugger.png)

---

## Architecture

```mermaid
flowchart LR
    In[".elf / .bin / .gdi / .chd"] --> Loader["bc_loader<br/>ELF32 · Descrambler · ISO9660 · WinCE IP.BIN · CHD v5"]
    Loader --> Lift["bc_lift + bc_sh4<br/>CFG · Jump Tables · Live-RAM Recovery · Direct-Call Emitter"]
    Lift --> Runtime["bc_runtime (Zero-unsafe, Zero-FFI)<br/>SH-4 MMU/TLB · TMU/DMAC · PVR2 · AICA ARM7+DSP · VMU LCD · Widescreen"]
    Runtime --> Studio["bc_studio<br/>Zero-Copy Metal OIT &amp; 16x AF · PVR2 Debugger · Live VMU LCD · Rewind"]
    Runtime --> Native["Standalone ARM64 / .app<br/>ThinLTO Lifted Native Binary"]
    Runtime --> Wasm["Zero-Import .wasm<br/>WebGPU PVR2 · WebAudio · Gamepad API"]
```

---

## Retail Compatibility &amp; Benchmarks

Measured on **Apple M4 Max** (Blood `0.0.23`, `--release --opt 3 --lto thin`) running user-supplied commercial retail discs (never included in this repo). All 9 tested retail games — including **Windows CE 2.0 (Sega Rally 2)** running with live SH-4 MMU/TLB translation — boot into gameplay with graphics, audio, and live 48×32 VMU LCD artwork:

| Retail Game (user-supplied) | Kernel / Loader | Gameplay Reached | Live VMU LCD | Widescreen Patch |
|---|---|---|---|---|
| **Sonic Adventure** (`.gdi`) | Katana | Opening city / Chaos 0 + valid VMU save | Yes | Verified |
| **Crazy Taxi** (`.chd`) | Katana | Driving gameplay | Yes | Verified |
| **Power Stone** (`.chd`) | Katana | Arena combat | Yes | Verified |
| **Soulcalibur** (`.chd`) | Katana | Combat | Yes | Verified |
| **Sega Rally 2** (`.chd`) | **Windows CE 2.0 (MMU)** | Arcade race (125 mph) | Yes | — |
| **MSR — Metropolis Street Racer** (`.chd`) | Katana | Night time trial | Yes | Verified |
| **Jet Grind Radio** (`.chd`) | Katana | Skating tutorial | Yes | Verified |
| **Shenmue (Disc 1)** (`.chd`) | Katana | Bedroom &amp; hallway gameplay | Yes | Verified |
| **Marvel vs. Capcom 2** (`.chd`) | Katana | Character select &amp; combat | Yes | Verified |

### Standalone Direct-Call Lifted Native Export Benchmarks (600 Frames, Byte-Identical PNGs)

| Retail Game | Static → Live-RAM Lifted | Direct-Call Lifted FPS | Interpreter FPS | Speedup | Signed `.app` |
|---|---:|---:|---:|---:|---|
| **Sonic Adventure** | 1,235 → **2,282 fns** | **373.8 FPS** | 303.9 FPS | **+23%** | Verified |
| **Crazy Taxi** | 1 → **1,106 fns** | **318.4 FPS** | 227.1 FPS | **+40%** | Verified |
| **Power Stone** | 3 → **1,775 fns** | **542.6 FPS** | 397.6 FPS | **+36%** | Verified |
| **Soulcalibur** | 636 → **2,085 fns** | **505.2 FPS** | 469.7 FPS | **+8%** | Verified |

### Verification Gates

| Gate | Result | Notes |
|---|---:|---|
| **Workspace test &amp; lint suite** | **537 / 537** | **0 lint findings** across all 7 workspace packages |
| **WebGPU `.wasm` export** (`kos_demo.elf`) | **537 KB** | **0 Wasm imports**, verified in Node + WebGPU (`./pkg/bc_cli/verify.sh`) |
| **Metal 4× 16:9 + OIT + 16× AF** | **0 leaks** | **26/26** Metal API &amp; shader validation tests; zero measurable 16× AF overhead |

See [pkg/bc_runtime/RETAIL.md](pkg/bc_runtime/RETAIL.md) for per-game bringup notes, hardware findings, and reproducible verification steps.

---

## Workspace Packages

| Package | Role |
|---|---|
| [`pkg/bc_core`](pkg/bc_core) | Shared contracts: `CpuState`, 16 MB bounds-checked `GuestRam` + Store Queues + cache RAM, **SH-4 MMU/TLB** (`UTLB`/`ITLB`), `Bus`/`Pvr`/`Audio`/`Input` effect services, `PadState`, `Enhancements`, CFG IR, `LiftCoverage` |
| [`pkg/bc_sh4`](pkg/bc_sh4) | Complete 16-bit SH-4 decoder, disassembler, hardware-audited oracle (`LDTLB`, MMU translation &amp; exceptions), batched `fast.blood` executor, and scanline/spin-wait `poll.blood` accelerator |
| [`pkg/bc_loader`](pkg/bc_loader) | Zero-`unsafe` SH-4 `ELF32` loader, authentic Sega `1ST_READ.BIN` descrambler, `.GDI` / `IP.BIN` (including **WinCE stage-1 boot**) / ISO9660 reader, and native streaming **CHD v5** (`cdlz`/`cdzl`/`cdfl`/Huffman) |
| [`pkg/bc_lift`](pkg/bc_lift) | Recursive-descent CFG &amp; jump-table analyzer, post-unpack live-RAM recovery (`recover_from_ram`), **direct Blood-to-Blood call** compact multi-file `.blood` emitter, and `pkg/verify` differential tests |
| [`pkg/bc_runtime`](pkg/bc_runtime) | Pure-Blood Dreamcast runtime: Holly/SCIF, BIOS HLE, TMU0–2 &amp; SH-4 DMAC/G2/Sort-DMA, GD-ROM + CDDA, PowerVR2 TA (bump maps, mipmap chains, autosort/presort OIT, widescreen frustum patches, debugger export), Maple + 128 KB VMU + **48×32 VMU LCD &amp; clock**, BCSS v3 savestates, AICA ARM7DI + 64-ch mixer + DSP |
| [`pkg/bc_cli`](pkg/bc_cli) | CLI (`inspect`, `trace`, `disasm`, `lift`, `run`, `export-native --trace-frames`, `export-wasm`), WebGPU/WebAudio/Gamepad web player, and end-to-end verification (`pkg/bc_cli/verify.sh`) |
| [`pkg/bc_studio`](pkg/bc_studio) | Dark crimson-and-obsidian Recompiler Studio (`pkg/ui`): coverage strip, split SH-4 ↔ `.blood` view, live Trace &amp; Re-lift (`⌘G`), live PVR2 Frame &amp; Texture Debugger (`⌘D`), **live 48×32 VMU A1 LCD**, zero-copy Metal Per-Pixel OIT + **16× AF (`⌘Y`)** + CRT shader, instant rewind, 5-slot save thumbnails, `⌘K` key/gamepad remapping, CoreAudio, and signed `.app` export |

---

## Quick Start

Requires [Blood `0.0.23`](https://blood-lang.org) on `PATH`:

```sh
export PATH="$HOME/.blood/bin:$PATH"

# Verify all 7 workspace packages (typecheck, 537 tests, 0 lint findings)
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

# Any user-supplied .elf, .bin, .gdi, or .chd Dreamcast image (4x 16:9 on Metal with 16x AF & CRT)
./bc_studio /path/to/game.chd --widescreen --scale 4 --crt

# Open directly in the live PVR2 Frame & Texture Debugger after 700 frames
./bc_studio /path/to/game.gdi --frames 700 --press-start 80 --press-start 300 --press-start 540 --pvr
```

**Studio &amp; Standalone Controls:**
- **Gamepad:** Any USB or Bluetooth Xbox, DualSense, DualShock 4, Switch Pro, or MFi controller — remappable via **`⌘K`**.
- **Keyboard (default, remappable via `⌘K`):** `↑↓←→` / `IJKL` (stick/D-pad), `Z/X/A/S` (A/B/X/Y), `Q/E` (L/R triggers), `Return` (Start), hold `Backspace` (Instant Rewind).
- **Shortcuts:** `⌘Return` Play/Pause · `⌘.` Step Frame · `Backspace` Hold to Rewind · `⌘R` Reset · `⌘M` Mute · `⌘S` / `⌘L` (or `F5` / `F9`) Save/Load slot · `⌥⌘1–5` Select slot · `⌘K` Controls remap · `⌘G` Trace &amp; Re-lift live RAM · `⌘D` PVR2 Frame &amp; Texture Debugger · `⌘]` Cycle 1×/2×/4× speed · `⌘\` Theater mode · `⌘Y` 16× Anisotropic Filtering · `⌘T` CRT · `⌘F` Fullscreen · `⌘1`/`⌘2`/`⌘4` Scale · `⌘9` 16:9 (with auto frustum patch) · `⌘O` Open · `⌘E` Export native.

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

See [CONVENTIONS.md](CONVENTIONS.md), [pkg/bc_runtime/RETAIL.md](pkg/bc_runtime/RETAIL.md), [pkg/bc_lift/README.md](pkg/bc_lift/README.md), [pkg/bc_cli/README.md](pkg/bc_cli/README.md), [pkg/bc_studio/README.md](pkg/bc_studio/README.md), and [pkg/bc_runtime/README.md](pkg/bc_runtime/README.md) for deep technical details.
