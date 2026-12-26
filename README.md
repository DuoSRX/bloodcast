<p align="center">
  <img src="assets/logo.png" width="760" alt="Bloodcast">
</p>

Bloodcast is a Sega Dreamcast (SH-4) static binary recompiler and desktop workbench written in `unsafe`-free [Blood](https://blood-lang.org). It lifts SH-4 machine code into bounds-checked, effect-typed `.blood` source that compiles to native ARM64 / x86_64 macOS `.app` bundles and zero-import WebGPU + WebAudio `.wasm` modules.

![Bloodcast Recompiler Studio running kos_demo.elf](fixtures/studio_kos_demo.png)

## What It Does

- **Static and live-RAM lifting:** Recovers control-flow graphs and jump tables from binaries or unpacked guest RAM, emitting direct-call `.blood` functions verified against a 65,536-opcode SH-4 oracle.
- **Direct disc streaming:** Boots KOS `ELF32`, scrambled `1ST_READ.BIN`, `.gdi`, Windows CE `IP.BIN`, and compressed MAME `.chd` v5 discs without external tools or extraction.
- **Full Dreamcast hardware:** Models the SH-4 MMU (with a software-TLB fast-path) and DMA alongside PowerVR2 graphics, AICA ARM7DI + DSP audio, GD-ROM streaming, and Maple VMUs.
- **Zero-copy Metal GPU:** Renders PowerVR2 scenes directly to Metal textures on Apple Silicon with per-pixel order-independent transparency, 16× anisotropic filtering, bump maps, and mipmaps.
- **Interactive workbench:** Pairs split SH-4 and lifted `.blood` views with persistent function renaming, clickable cross-references, live SH-4 breakpoints, a RAM hex patcher, gameplay rewind, and a PVR2 debugger.
- **Standalone exports:** Packages lifted titles as ad-hoc signed macOS `.app` bundles or single 867 KB zero-import `.wasm` modules with WebGPU OIT, bump maps, mipmaps, CRT, live VMU LCD, savestates, and drag-and-drop `ELF`/`BIN` loading.

## Architecture

```mermaid
flowchart LR
    In[".elf · .bin · .gdi · .chd"] --> Loader["bc_loader"]
    Loader --> Lift["bc_sh4 + bc_lift"]
    Lift --> Runtime["bc_runtime"]
    Runtime --> Studio["bc_studio (Metal)"]
    Runtime --> Native["macOS .app"]
    Runtime --> Wasm["WebGPU .wasm"]
```

## Retail Compatibility & Benchmarks

Measured on an Apple M4 Max with Blood `0.0.23` (`--release --opt 3 --lto thin`) using user-supplied retail discs; no copyrighted games or BIOS images are included in this repository. All 9 tested titles reach gameplay with graphics, audio, and live 48×32 VMU LCD output, and all 9 standalone native CLI and ad-hoc signed macOS `.app` exports run 600 frames producing PNG renders 100% byte-identical to the interpreter.

| Game | Format & OS | Verified Gameplay | 16:9 Patch | Static → Live-RAM Lifted | Native Lifted FPS (vs. Interp) |
|---|---|---|---|---:|---:|
| Sonic Adventure | `.gdi` · Katana | Opening city, Chaos 0, VMU save | Yes | 1,235 → 2,248 fns | **391.6 FPS** (317.0, +24%) |
| Crazy Taxi | `.chd` · Katana | Driving gameplay | Yes | 1 → 1,109 fns | **328.9 FPS** (229.0, +44%) |
| Power Stone | `.chd` · Katana | Arena combat | Yes | 3 → 1,766 fns | **551.2 FPS** (411.1, +34%) |
| Soulcalibur | `.chd` · Katana | Combat | Yes | 636 → 1,291 fns | **554.1 FPS** (504.0, +10%) |
| MSR — Metropolis Street Racer | `.chd` · Katana | Night time trial | Yes | 555 → 1,603 fns | **198.7 FPS** (151.0, +32%) |
| Jet Grind Radio | `.chd` · Katana | Skating tutorial | Yes | 895 → 1,632 fns | **448.5 FPS** (408.5, +10%) |
| Shenmue (Disc 1) | `.chd` · Katana | Bedroom & hallway | Yes | 1 → 1,883 fns | **466.3 FPS** (382.3, +22%) |
| Marvel vs. Capcom 2 | `.chd` · Katana | Character select & combat | Yes | 618 → 1,256 fns | **130.3 FPS** (125.8, +4%) |
| Sega Rally 2 | `.chd` · WinCE 2.0 (MMU) | Arcade race (125 mph) | — | 1 → 171 fns | **33.6 FPS** (37.1, −9%) |

Once Windows CE 2.0 enables `MMUCR.AT` at frame 89, Sega Rally 2 switches from direct lifted calls to the SH-4 software-TLB fast-path—running **9.5× faster** (3.6 → 34.6 FPS) across 2,200 frames into Desert SS1 at 125 mph. The workspace passes **575/575** tests with **0 lint findings** across all 7 packages, plus automated Node and headless WebGPU checks for the **867 KB** zero-import `.wasm` build. Per-game bringup notes live in [pkg/bc_runtime/RETAIL.md](pkg/bc_runtime/RETAIL.md).

## Packages

| Package | Role |
|---|---|
| [`pkg/bc_core`](pkg/bc_core) | CPU state, bounds-checked guest RAM with SH-4 MMU, and hardware effect interfaces |
| [`pkg/bc_sh4`](pkg/bc_sh4) | Full 16-bit SH-4 decoder and reference oracle with a fast batched interpreter |
| [`pkg/bc_loader`](pkg/bc_loader) | Zero-FFI loaders for `ELF32`, `1ST_READ.BIN`, `.gdi` / WinCE discs, and streaming `.chd` v5 |
| [`pkg/bc_lift`](pkg/bc_lift) | Static and live-RAM CFG recovery with direct-call `.blood` code generation |
| [`pkg/bc_runtime`](pkg/bc_runtime) | Pure-Blood Dreamcast hardware runtime for BIOS HLE, PowerVR2, AICA, and Maple/VMU |
| [`pkg/bc_cli`](pkg/bc_cli) | Command-line recompiler with standalone native `.app` and WebGPU `.wasm` exporters |
| [`pkg/bc_studio`](pkg/bc_studio) | Desktop workbench with zero-copy Metal rendering, breakpoints, RAM hex patching, and PVR2 debugging |

## Quick Start

Requires [Blood `0.0.23`](https://blood-lang.org) on `PATH`:

```sh
export PATH="$HOME/.blood/bin:$PATH"

# Typecheck, run 575 tests, and lint all 7 packages
blood check && blood test && blood lint pkg/bc_core pkg/bc_sh4 pkg/bc_loader pkg/bc_lift pkg/bc_runtime pkg/bc_cli pkg/bc_studio

# Verify native ARM64 export, live-RAM tracing, and zero-import WebGPU .wasm
./pkg/bc_cli/verify.sh

# Build optimized release binaries
blood build bc_cli.main --release --opt 3 --lto thin -o ./bloodcast
blood build bc_studio.main --release --opt 3 --lto thin -o ./bc_studio
```

### Recompiler Studio

```sh
# Built-in KOS demo
./bc_studio fixtures/kos_demo.elf

# Retail .chd or .gdi at 4x 16:9 on Metal with CRT scanlines (16x AF enabled by default)
./bc_studio /path/to/game.chd --widescreen --scale 4 --crt

# Boot 700 frames and open directly in the PVR2 frame & texture debugger
./bc_studio /path/to/game.gdi --frames 700 --press-start 80 --press-start 300 --press-start 540 --pvr
```

![Bloodcast PVR2 Frame & Texture Debugger](fixtures/studio_pvr_debugger.png)

| Controls | Default Bindings |
|---|---|
| **Dreamcast Pad** | `↑↓←→` or `IJKL` stick/D-pad · `Z` `X` `A` `S` buttons A/B/X/Y · `Q` `E` triggers L/R · `Return` Start · USB/Bluetooth gamepads auto-detected |
| **Playback** | `⌘Return` Play/Pause · `⌘.` Step frame · `Backspace` Hold to rewind · `⌘]` 1×/2×/4× speed · `⌘R` Reset · `⌘M` Mute |
| **Code & RAM** | `⌘↑` `⌘↓` Prev/next fn · `⌥⌘←` `⌥⌘→` History back/fwd · `⇧⌘R` Rename fn · `⌘B` Breakpoint · `⌘3` RAM `Hex` & patch editor |
| **Workbench** | `⌘G` Trace & re-lift RAM · `⌘D` PVR2 debugger · `⌘\` Theater mode · `⌘K` Remap controls · `⌘O` Open · `⌘E` Export native |
| **Display** | `⌘9` 4:3 / 16:9 (auto frustum patch) · `⌘1` `⌘2` `⌘4` Scale · `⌘Y` 16× anisotropic · `⌘T` CRT shader · `⌘F` Fullscreen |
| **Save States** | `⌘S` or `F5` Save · `⌘L` or `F9` Load · `⌥⌘1–5` Select slot 1–5 |

### Standalone Exports

```sh
# Trace live RAM and export a standalone native project from the CLI
./bloodcast export-native /path/to/game.chd --trace-frames 600 --press-start 80 -o exports/game-native
cd exports/game-native && sh build.sh

# Or export a signed macOS .app bundle from Studio
./bc_studio /path/to/game.chd --export native
cd exports/<game>-native && sh build.sh

# Export a zero-import WebGPU + WebAudio browser bundle
./bloodcast export-wasm fixtures/kos_demo.elf -o exports/kos-wasm
```

## Documentation

- [CONVENTIONS.md](CONVENTIONS.md) — Blood `0.0.23` language conventions, toolchain commands, and lint rules
- [pkg/bc_runtime/RETAIL.md](pkg/bc_runtime/RETAIL.md) — per-game retail compatibility notes and verification steps
- [pkg/bc_lift/README.md](pkg/bc_lift/README.md) — CFG recovery, live-RAM lifting, and direct-call code generation
- [pkg/bc_runtime/README.md](pkg/bc_runtime/README.md) — SH-4 MMU, Holly/DMA, PowerVR2, Maple/VMU, and AICA internals
- [pkg/bc_cli/README.md](pkg/bc_cli/README.md) — CLI subcommands and native / WebGPU `.wasm` export pipeline
- [pkg/bc_studio/README.md](pkg/bc_studio/README.md) — Studio workbench, breakpoints, RAM hex patching, Metal OIT renderer, and controls
