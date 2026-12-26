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

- **Zero-`unsafe` SH-4 Static Recompiler (`bc_sh4` + `bc_lift`)** — Complete 16-bit SH-4 decoder, disassembler, and hardware-audited reference oracle (all 65,536 encodings + hardware-modeled `FSCA`/`FSRRA`/`FIPR`/`FTRV`), recursive-descent CFG & jump-table recovery, trace-guided call-target lifting (`--seeds`), compact multi-file emission with `errdefer` delay-slot rollback and self-modifying code guards, and `pkg/verify` differential testing.
- **Native Streaming `.gdi` &amp; MAME `.chd` v5 Loader (`bc_loader`)** — Pure zero-`unsafe`, zero-FFI loaders for KOS SH-4 `ELF32`, authentic Sega `1ST_READ.BIN` descrambling, `.GDI` / `IP.BIN` / ISO9660, and native streaming **MAME CHD v5** (`cdlz` LZMA1, `cdzl` Deflate, `cdfl` FLAC CDDA, Huffman hunk maps, LRU hunk cache — no `chdman` or extraction required).
- **Pure-Blood Dreamcast Hardware Runtime (`bc_runtime`)** — Holly/SCIF bus, Dreamcast BIOS HLE, streaming GD-ROM + Redbook CDDA, PowerVR2 Tile Accelerator (depth-sorted translucency, secondary accumulation, 3-bit modifier-volume shadow union/exclusion, paletted/VQ/twiddled/mipmapped/YUV textures), Maple controller + formatted **128 KB VMU persistence**, **Zlib-compressed `BCSS` savestates**, and a real **AICA ARM7DI 32-bit CPU + 64-channel PCM/Yamaha ADPCM mixer + 128-step DSP reverb**.
- **Apple Silicon Zero-Copy Metal PVR2 GPU + CRT Shader (`bc_studio`)** — Direct external `MTLTexture` presentation (eliminating 26 MB 4× framebuffer readback), tile-memory framebuffer fetch for secondary accumulation, hardware stencil shadows, optional display-pixel **CRT/scanline shader (`⌘T`)**, live **CoreAudio** playback (`⌘M`), **USB/Bluetooth `GameController.framework`** support, and **Quicksave / Quickload (`⌘S` / `⌘L`, `F5` / `F9`)**.
- **Two Standalone Export Targets (`bc_cli` &amp; `bc_studio`)**:
  - **Native ARM64 / macOS `.app` bundle** — ThinLTO-optimized standalone executable + ad-hoc signed double-clickable `.app` with Metal GPU, CRT toggle, fullscreen (`⌘F`), CoreAudio, GameController, VMU persistence, and quicksaves.
  - **Zero-Import WebGPU + WebAudio `.wasm`** — Single ~444 KB `.wasm` module with **0 imports**, driving a full browser WebGPU PVR2 WGSL renderer (with 2D Canvas fallback), `AudioWorklet` AICA playback, and Browser Gamepad API.

---

## Architecture

```mermaid
flowchart LR
    In[".elf / .bin / .gdi / .chd"] --> Loader["bc_loader<br/>ELF32 · Descrambler · ISO9660 · CHD v5"]
    Loader --> Lift["bc_lift + bc_sh4<br/>CFG · Jump Tables · Trace Seeds · .blood Emitter"]
    Lift --> Runtime["bc_runtime (Zero-unsafe, Zero-FFI)<br/>PVR2 · AICA ARM7+DSP · GD-ROM · Maple VMU · BCSS"]
    Runtime --> Studio["bc_studio<br/>Recompiler Studio · Zero-Copy Metal · CRT · CoreAudio · Gamepad"]
    Runtime --> Native["Standalone ARM64 / .app<br/>ThinLTO Lifted Native Binary"]
    Runtime --> Wasm["Zero-Import .wasm<br/>WebGPU PVR2 · WebAudio · Gamepad API"]
```

---

## Benchmarks &amp; Verification

Measured on **Apple M4 Max** (Blood `0.0.19`, `--release --opt 3 --lto thin`) running full commercial retail software (Sonic Adventure v1.005, user-supplied disc):

| Workload | Result | Notes |
|---|---:|---|
| **Standalone lifted native** (4× 16:9 `3416×1920`, Metal) | **119.9 FPS** | Title screen; **174.9 FPS** on character select |
| **Standalone lifted native** (1× 16:9 `854×480`, Metal) | **141.0 FPS** | **+29% faster** than interpreter; byte-identical frames |
| **Zero-copy Metal render + bind** (4× 16:9 `3416×1920`) | **0.93 ms** | Down from 3.86 ms readback (**2.05 ms** with CRT pass) |
| **Recompiler Studio** (4× 16:9 `3416×1920`, Metal) | **91.9 FPS** | Warm frames upload **0 textures** |
| **WebGPU `.wasm` export** (`kos_demo.elf`) | **443 KB** | **0 Wasm imports**, verified in Node + Chrome WebGPU |
| **Workspace test &amp; lint suite** | **413 / 413** | **0 lint findings** across all 7 packages |

Verified booting commercial discs (user-supplied, never included) into playable gameplay with live audio and VMU saves: **Sonic Adventure**, **Crazy Taxi**, **Power Stone**, and **Soulcalibur**.

---

## Workspace Packages

| Package | Role |
|---|---|
| [`pkg/bc_core`](pkg/bc_core) | Shared contracts: `CpuState`, 16 MB bounds-checked `GuestRam` + Store Queues, `Bus`/`Pvr`/`Audio`/`Input` effect services, `PadState`, `Enhancements`, CFG IR, `LiftCoverage` |
| [`pkg/bc_sh4`](pkg/bc_sh4) | Complete 16-bit SH-4 decoder, disassembler, hardware-audited oracle, batched `fast.blood` executor, and scanline/spin-wait `poll.blood` accelerator |
| [`pkg/bc_loader`](pkg/bc_loader) | Zero-`unsafe` SH-4 `ELF32` loader, authentic Sega `1ST_READ.BIN` descrambler, `.GDI` / `IP.BIN` / ISO9660 reader, and native streaming **CHD v5** (`cdlz`/`cdzl`/`cdfl`/Huffman) |
| [`pkg/bc_lift`](pkg/bc_lift) | Recursive-descent CFG &amp; jump-table analyzer, trace-seed recovery (`recover_program_with_seeds`), compact multi-file `.blood` emitter, and `pkg/verify` differential tests |
| [`pkg/bc_runtime`](pkg/bc_runtime) | Pure-Blood Dreamcast runtime: Holly/SCIF, BIOS HLE, GD-ROM + CDDA, PowerVR2 TA + `GpuScene` export + parallel CPU rasterizer, Maple + 128 KB VMU, Zlib savestates, AICA ARM7DI + 64-ch mixer + DSP |
| [`pkg/bc_cli`](pkg/bc_cli) | CLI (`inspect`, `trace`, `disasm`, `lift`, `run`, `export-native`, `export-wasm`), WebGPU/WebAudio/Gamepad web player, and end-to-end verification (`pkg/bc_cli/verify.sh`) |
| [`pkg/bc_studio`](pkg/bc_studio) | Dark crimson-and-obsidian Recompiler Studio (`pkg/ui`): coverage strip, split SH-4 ↔ `.blood` view, zero-copy Metal PVR2 + CRT shader, CoreAudio, GameController, VMU/quicksaves, and signed `.app` export |

---

## Quick Start

Requires [Blood `0.0.19`](https://blood-lang.org) on `PATH`:

```sh
export PATH="$HOME/.blood/bin:$PATH"

# Verify all 7 workspace packages (typecheck, 413 tests, 0 lint findings)
blood check && blood test && blood lint pkg/bc_core pkg/bc_sh4 pkg/bc_loader pkg/bc_lift pkg/bc_runtime pkg/bc_cli pkg/bc_studio

# End-to-end native ARM64 + zero-import WebGPU .wasm verification on fixtures/kos_demo.elf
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
```

**Studio &amp; Standalone Controls:**
- **Gamepad:** Any USB or Bluetooth Xbox, DualSense, DualShock 4, Switch Pro, or MFi controller.
- **Keyboard:** `↑↓←→` / `IJKL` (stick/D-pad), `Z/X/A/S` (A/B/X/Y), `Q/E` (L/R triggers), `Return` (Start).
- **Shortcuts:** `⌘Return` Play/Pause · `⌘.` Step Frame · `⌘R` Reset · `⌘M` Mute · `⌘S` / `⌘L` (or `F5` / `F9`) Save/Load slot · `⌥⌘1–5` Select slot · `⌘]` Cycle 1×/2×/4× speed · `⌘\` Theater mode · `⌘T` CRT · `⌘F` Fullscreen · `⌘1`/`⌘2`/`⌘4` Scale · `⌘9` 16:9 · `⌘O` Open.

### Export Standalone Native `.app` or WebGPU `.wasm`

```sh
# Trace + export a standalone native macOS .app & ARM64 binary via Studio
./bc_studio /path/to/game.chd --export native
cd exports/<game>-native && sh build.sh

# Or trace & export via CLI
./bloodcast trace /path/to/game.chd --frames 1200 --press-start 450 -o exports/game.seeds
./bloodcast export-native /path/to/game.chd --seeds exports/game.seeds -o exports/game-native

# Export a zero-import WebGPU + WebAudio browser bundle
./bloodcast export-wasm fixtures/kos_demo.elf -o exports/kos-wasm
```

See [CONVENTIONS.md](CONVENTIONS.md), [pkg/bc_cli/README.md](pkg/bc_cli/README.md), [pkg/bc_studio/README.md](pkg/bc_studio/README.md), and [pkg/bc_runtime/README.md](pkg/bc_runtime/README.md) for deep technical details.
