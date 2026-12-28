<p align="center">
  <img src="assets/logo.png" width="760" alt="Bloodcast">
</p>

Bloodcast is a Sega Dreamcast (SH-4) static binary recompiler and desktop workbench written in `unsafe`-free [Blood](https://blood-lang.org). It lifts SH-4 machine code into bounds-checked, effect-typed `.blood` source that compiles to native ARM64 / x86_64 macOS `.app` bundles and zero-import WebGPU + WebAudio `.wasm` modules.

![Bloodcast Recompiler Studio running kos_demo.elf](fixtures/studio_kos_demo.png)

## What It Does

- **Static and live-RAM lifting:** Recovers control-flow graphs and jump tables from binaries, unpacked guest RAM, and mapped Windows CE virtual pages, emitting direct-call and MMU-aware `.blood` functions with intra-function register/`T`-flag caching and indirect-call inline caching verified against a 65,536-opcode SH-4 oracle.
- **Direct disc streaming & BIOS boot:** Boots KOS `ELF32`, scrambled `1ST_READ.BIN`, `.gdi`, Windows CE `IP.BIN`, and compressed MAME `.chd` v5 discs—via clean-room HLE (with built-in `ROMFONT` bitmap glyphs at `0xA0100020`) or an optional real 2 MiB Dreamcast BIOS (`--bios`) and 128 KiB Flash (`--flash`) from `0xA0000000`—with live GD-ROM Open Tray / Swap Disc (`⇧⌘O`) and no external extraction.
- **Full Dreamcast hardware:** Models the SH-4 MMU (with a software-TLB fast-path) and DMA alongside PowerVR2 graphics (Render-to-Texture and dual-volume modifier shading across CPU, Metal, and WebGPU), AICA ARM7DI + DSP audio, GD-ROM streaming, and 4-port Maple peripherals (controllers with Puru-Puru vibration, Dreamcast Keyboard, Dreamcast Lightgun with `SPG_TRIGGER_POS` latching, and Port A1 VMUs).
- **Zero-copy Metal GPU:** Renders PowerVR2 scenes directly to Metal textures on Apple Silicon with per-pixel order-independent transparency, stencil-culled dual-volume modifiers (21× faster volume culling, 0 leaks), 16× anisotropic filtering, bump maps, mipmaps, and live HD PNG texture replacement (`textures/<slug>/<HASH16>.png`).
- **Interactive workbench:** Pairs split SH-4 and lifted `.blood` views with persistent function renaming, clickable cross-references, live SH-4 breakpoints, a RAM hex patcher, verified 16:9 and 60 FPS gameplay patches, 4-gamepad CoreHaptics Puru-Puru rumble (`⌘K`), 1-click clean viewport screenshots (`⌘P` → `screenshots/`), gameplay rewind, and a PVR2 debugger with HD texture dumping.
- **Standalone exports:** Packages lifted titles as ad-hoc signed macOS `.app` bundles (with HD texture pack support) or single 1.09 MB, 0-import `.wasm` modules with zero-FS `.chd` v5 / `.gdi` browser streaming, WebGPU HD texture packs (16× AF, GPU mipmaps), dual-volume shading, OIT, bump maps, CRT, 4-port gamepad rumble / keyboard / lightgun input, live VMU LCD, and savestates.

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

Measured on an Apple M4 Max with Blood `0.0.23` (`--release --opt 3 --lto thin`) using user-supplied retail discs; no copyrighted games or BIOS images are included in this repository. All **12 commercial titles across 13 discs** reach gameplay with graphics, audio, and live 48×32 VMU LCD output, and all **13** standalone native CLI and ad-hoc signed macOS `.app` exports run 600 frames producing PNG renders 100% byte-identical to the interpreter (including all 2,400 frame-by-frame PNG pairs across Rez, Ikaruga, and Resident Evil 2 Disc 1 & Disc 2). Live **Disc 1 → Disc 2 hot-swaps** are verified on **Shenmue (1/4 → 2/4)** and **Resident Evil 2 (1/2 → 2/2)** across `NOT READY` and `UNIT ATTENTION` drive states with preserved guest state and cross-disc `BCSS` v4 snapshot identity checks (including unnumbered-disc sector checksums).

| Game | Format & OS | Verified Gameplay | 16:9 Patch | Static → Live-RAM Lifted | Native Lifted FPS (vs. Interp) |
|---|---|---|---|---:|---:|
| Sonic Adventure | `.gdi` · Katana | Opening city, Chaos 0, VMU save | Yes | 1,235 → 2,248 fns | **391.6 FPS** (317.0, +24%) |
| Crazy Taxi | `.chd` · Katana | Driving gameplay | Yes | 1 → 1,109 fns | **328.9 FPS** (229.0, +44%) |
| Power Stone | `.chd` · Katana | Arena combat | Yes | 3 → 1,766 fns | **551.2 FPS** (411.1, +34%) |
| Soulcalibur | `.chd` · Katana | Combat | Yes | 636 → 1,291 fns | **554.1 FPS** (504.0, +10%) |
| MSR — Metropolis Street Racer | `.chd` · Katana | Night time trial | Yes | 555 → 1,603 fns | **198.7 FPS** (151.0, +32%) |
| Jet Grind Radio | `.chd` · Katana | Skating tutorial | Yes | 895 → 1,632 fns | **448.5 FPS** (408.5, +10%) |
| Shenmue (Disc 1) | `.chd` · Katana | Bedroom, hallway, 1/4 → 2/4 swap | Yes | 1 → 1,883 fns | **466.3 FPS** (382.3, +22%) |
| Marvel vs. Capcom 2 | `.chd` · Katana | Character select & combat | Yes | 618 → 1,256 fns | **130.3 FPS** (125.8, +4%) |
| Rez (Japan) | `.chd` · Katana | Area 1 combat (434 RTT passes), Rez VMU | — | 1,200 → 2,045 fns | **147.6 FPS** (136.9, +8%) |
| Ikaruga (Japan) | `.chd` · Katana | Chapter 1 bullet waves, `斑鳩` & chain VMU | — | 906 → 1,248 fns | **147.0 FPS** (148.2, −1%) |
| Sega Rally 2 | `.chd` · WinCE 2.0 (MMU) | Arcade race (125 mph) | — | 1 → 9,511 fns | **33.0 FPS** (32.0, +3%) |
| Resident Evil 2 (Disc 1) | `.chd` · WinCE 2.0 (MMU) | Leon in Raccoon City streets, ammo/health VMU | — | 1 → 11,652 fns | **35.8 FPS** (35.5, +1%) |
| Resident Evil 2 (Disc 2) | `.chd` · WinCE 2.0 (MMU) | Claire at ARUKAS storefront, ammo/health VMU | — | 1 → 11,655 fns | **36.4 FPS** (35.9, +1%) |

After Windows CE 2.0 enables `MMUCR.AT`, `bc_lift` reuses 1 KiB fetch and R15 stack data-page translations across block hops, hoists `AT`/`MD` out of inner loops, emits same-page literal loads with exact URC retirement, and adds guarded inline wide `FMOV`/`NEGC`/`GBR`/`SWAP`/`ROTCL`/`ROTCR` and continuation entries—cutting Sega Rally 2 dispatch groups from `9,643 → 3,422` and passing **4.72M** MMU fuzz trials (**129.6M** lifted MMU instructions, **0 divergences**) against the SH-4 interpreter. In `v0.3.0`, `bc_lift` adds bounded intra-function SH-4 register and `T`-flag caching, dynamic indirect-call inline caching (`JSR`/`BSRF`/`JMP`) with matched return continuations, and WinCE stack data-page reuse across flat, compact, and MMU emitters (verified across **2.93M+** additional differential-fuzz trials—`200k` flat+MMU and `2.73M` audit trials across all 3 emitters—with **0 divergences**): in alternating M4 Max benchmarks on Blood `0.0.25` (`--release --opt 3 --lto thin`), **Sega Rally 2** reaches **60.0 FPS** over 1,200f (`60.02` vs. `58.33` prior lifted; **36.35 FPS** at 600f) with **93.1%** mapped lifted coverage (**1.43B** mapped lifted cycles, up from 36.7M in `v0.1.0`) and byte-exact PNG parity, while **Crazy Taxi** gains **+12%** (**344.2 FPS** vs. `307.3` prior lifted on Blood `0.0.25`). Resident Evil 2 retires **731.7M** (Disc 1, `11,167` virtual entries) and **728.9M** (Disc 2, `11,169` virtual entries) mapped WinCE cycles natively in lifted Blood code. Clean-room HLE `ROMFONT` bitmap glyphs at `0xA0100020` (ASCII, ISO-8859-1, half-width katakana, full-width Latin, space at index 288, and boxed fallback; `r1` syscall mutex at `0x8C00100E`) require zero copyrighted ROM bytes, while optional real 2 MiB BIOS + 128 KiB Flash images execute directly from `0xA0000000` with `BCSS` v5 SHA-256 firmware identity checks. On Sonic Adventure (USA v1.005), the verified **60 FPS patch** (`⌘6`, `--fps60-patch`) doubles gameplay renders from **300 → 599** over 10s.

The workspace passes **753/753** tests with **0 lint findings** across all 7 packages on Blood `0.0.25`, **166/166** Studio & Metal API/shader validation tests with **0 leaks** (including CoreHaptics ASan/UBSan checks and 61 malformed PNG inputs), and automated Node + headless Chrome WebGPU checks (`./pkg/bc_cli/verify.sh`) for the **1.09 MB** (`1,094,300`-byte), 0-import `.wasm` build (streamed CHD/GDI, WebGPU HD textures, 16× AF, 4-pad rumble, HID keyboard, lightgun, and mobile layouts), enforced across `ubuntu-latest` and `macos-latest` in GitHub Actions CI (`.github/workflows/ci.yml`). Per-game bringup notes live in [pkg/bc_runtime/RETAIL.md](pkg/bc_runtime/RETAIL.md).

## Packages

| Package | Role |
|---|---|
| [`pkg/bc_core`](pkg/bc_core) | CPU state, bounds-checked guest RAM with SH-4 MMU, 4-port Maple device contracts, and hardware effect interfaces |
| [`pkg/bc_sh4`](pkg/bc_sh4) | Full 16-bit SH-4 decoder and reference oracle with a fast batched interpreter and BootROM instruction fetch |
| [`pkg/bc_loader`](pkg/bc_loader) | Zero-FFI loaders for `ELF32`, `1ST_READ.BIN`, and filesystem or zero-FS streaming `.gdi` / WinCE and `.chd` v5 discs |
| [`pkg/bc_lift`](pkg/bc_lift) | Static, live-RAM, and mapped-WinCE CFG recovery with register-cached, inline-cached direct-call `.blood` code generation |
| [`pkg/bc_runtime`](pkg/bc_runtime) | Pure-Blood Dreamcast runtime for real BIOS / clean-room HLE (`ROMFONT`), PowerVR2, AICA, GD-ROM, and 4-port Maple (VMU, Puru-Puru, Keyboard, Lightgun) |
| [`pkg/bc_cli`](pkg/bc_cli) | Command-line recompiler with standalone native `.app` and zero-import WebGPU `.wasm` exporters (streaming CHD/GDI, HD textures) |
| [`pkg/bc_studio`](pkg/bc_studio) | Desktop workbench with zero-copy Metal rendering, HD texture replacement, 4-pad CoreHaptics rumble, breakpoints, RAM hex patching, and PVR2 debugging |

## Quick Start

Requires [Blood `0.0.25`](https://blood-lang.org) on `PATH`:

```sh
export PATH="$HOME/.blood/bin:$PATH"

# Fetch locked dependencies, typecheck, run 753 tests, and lint all 7 packages
blood pkg fetch
blood check && blood test && blood lint pkg/bc_core pkg/bc_sh4 pkg/bc_loader pkg/bc_lift pkg/bc_runtime pkg/bc_cli pkg/bc_studio

# Verify native ARM64 export, live-RAM tracing, and zero-import WebGPU .wasm
./pkg/bc_cli/verify.sh

# Build optimized release binaries — or package dist/Bloodcast Studio.app
blood build bc_cli.main --release --opt 3 --lto thin -o ./bloodcast
blood build bc_studio.main --release --opt 3 --lto thin -o ./bc_studio
sh scripts/package_macos_app.sh
```

### Recompiler Studio

```sh
# Built-in KOS demo
./bc_studio fixtures/kos_demo.elf

# Retail .chd or .gdi at 4x 16:9 on Metal with verified 60 FPS patch and CRT scanlines (16x AF enabled by default)
./bc_studio /path/to/game.chd --widescreen --fps60-patch --scale 4 --crt

# Optional real 2 MiB BIOS + 128 KiB Flash boot and per-port Maple device configuration
./bc_studio /path/to/game.chd --bios /path/to/dc_boot.bin --flash /path/to/dc_flash.bin --boot-bios --port-b lightgun

# Boot 700 frames and open directly in the PVR2 frame & texture debugger
./bc_studio /path/to/game.gdi --frames 700 --press-start 80 --press-start 300 --press-start 540 --pvr
```

![Bloodcast PVR2 Frame & Texture Debugger](fixtures/studio_pvr_debugger.png)

| Controls | Default Bindings |
|---|---|
| **Dreamcast Pad** | `↑↓←→` or `IJKL` stick/D-pad · `Z` `X` `A` `S` buttons A/B/X/Y · `Q` `E` triggers L/R · `Return` Start · up to 4 USB/Bluetooth gamepads w/ CoreHaptics Puru-Puru rumble · `F12` Dreamcast keyboard capture · mouse lightgun aim |
| **Playback** | `⌘Return` Play/Pause · `⌘.` Step frame · `Backspace` Hold to rewind · `⌘]` 1×/2×/4× speed · `⌘R` Reset · `⌘M` Mute |
| **Code & RAM** | `⌘↑` `⌘↓` Prev/next fn · `⌥⌘←` `⌥⌘→` History back/fwd · `⇧⌘R` Rename fn · `⌘B` Breakpoint · `⌘3` RAM `Hex` & patch editor |
| **Workbench** | `⌘G` Trace & re-lift RAM · `⌘D` PVR2 debugger & HD texture dumper · `⌘\` Theater mode · `⌘K` Remap & Port A–D devices · `⌘O` Open · `⇧⌘O` Swap disc · `⌘E` Export native |
| **Display** | `⌘9` 4:3 / 16:9 (auto frustum patch) · `⌘6` 60 FPS patch · `⌘1` `⌘2` `⌘4` Scale · `⌘Y` 16× anisotropic · `⌘T` CRT shader · `⌘P` Clean PNG (`screenshots/`) · `⌘F` Fullscreen |
| **Save States** | `⌘S` or `F5` Save · `⌘L` or `F9` Load · `⌥⌘1–5` Select slot 1–5 |

`sh scripts/package_macos_app.sh` builds an ad-hoc signed `dist/Bloodcast Studio.app` bundle with multi-resolution `Bloodcast.icns`, Finder document associations (`.chd`, `.gdi`, `.elf`, `.bin`) via Apple Event open-file handling, and writable `~/Library/Application Support/Bloodcast/` storage. Studio and exported `.app` bundles support per-port Maple configuration (`--port-a..d` as `controller`, `keyboard`, `lightgun`, or `none`), CoreHaptics Puru-Puru rumble (`--rumble` / `--no-rumble`), optional Port B keyboard input (`--p2-keyboard`), and optional real 2 MiB BIOS / 128 KiB Flash boot (`--bios`, `--flash`, `HLE`/`BIOS` indicator, and backward-compatible `BCSS` v5 savestates). In the `⌘D` PVR2 debugger, `Dump All`, `Dump Tex`, `Reload HD`, and the `HD Tex` toggle write and live-reload PNG overrides under `textures/<slug>/<HASH16>.png` with full GPU mipmap chains, 16× anisotropic filtering, and a 256 MiB texture upload budget.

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

`export-wasm` compiles a **1.09 MB** (`1,094,300`-byte), **0-import** `.wasm` module and browser host that streams multi-gigabyte `.chd` v5 images or `.gdi` + track folders directly via `File.slice()` and a bounded LRU hunk cache (including MIL-CD multi-session placement and silent audio pregaps) without loading full discs into Wasm memory, alongside `<HASH16>.png` WebGPU HD texture pack drops (`Dump Tex`, `HD Tex`, GPU mipmaps, 16× AF, 256 MiB budget, device-loss recovery) and 4-port `navigator.getGamepads()` + `vibrationActuator` dual-rumble haptics, keyboard capture, and canvas lightgun aiming.

## Documentation

- [CHANGELOG.md](CHANGELOG.md) — release history and `v0.3.0` notes
- [CONVENTIONS.md](CONVENTIONS.md) — Blood `0.0.25` language conventions, toolchain commands, and lint rules
- [pkg/bc_runtime/RETAIL.md](pkg/bc_runtime/RETAIL.md) — per-game retail compatibility notes and verification steps
- [pkg/bc_lift/README.md](pkg/bc_lift/README.md) — CFG recovery, live-RAM and mapped-WinCE lifting, and direct-call code generation
- [pkg/bc_runtime/README.md](pkg/bc_runtime/README.md) — SH-4 MMU, Holly/DMA, PowerVR2 (RTT, modifiers), GD-ROM, Maple/VMU, and AICA internals
- [pkg/bc_cli/README.md](pkg/bc_cli/README.md) — CLI subcommands and native / WebGPU `.wasm` export pipeline
- [pkg/bc_studio/README.md](pkg/bc_studio/README.md) — Studio workbench, HD texture packs, breakpoints, RAM hex patching, Metal OIT renderer, and controls
