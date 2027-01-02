# Changelog

All notable changes to Bloodcast are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.1] - 2027-01-02

### Changed

- **Blood `0.0.30` toolchain upgrade (`.github/workflows/ci.yml`, `package.lock`, `CONVENTIONS.md`, `README.md`, `pkg/bc_cli/README.md`):** Upgraded the workspace, all 16 locked Blood dependencies (`package.lock` via `blood pkg update && blood pkg fetch`), CI defaults (`ubuntu-latest` and `macos-latest`), and documentation from Blood `0.0.25` to **Blood `0.0.30`**.
- **Shared call-trace recording (`pkg/bc_runtime`, `pkg/bc_cli`, `pkg/bc_studio`):** Moved `CallRecorder`, `trace_address`, `translated_pc`, and `trace_disc_calls` into `pkg/bc_runtime` and removed `pkg/bc_studio`'s dependency on `pkg/bc_cli` so `bc_cli.main` is a standalone root binary entry under Blood `0.0.30`'s service-wiring rules.

### Fixed

- **Blood `0.0.30` ownership & lint compliance (`pkg/bc_cli`, `pkg/bc_studio`):** Updated `bc_cli.main` to provide `std.sys.Host`, added an explicit `.clone()` for owned `if`-branch string extraction in `pkg/bc_studio/src/studio_tests.blood`, and moved test-only helpers out of public binary exports so all 7 packages and standalone native/Wasm exports pass `blood check`, `blood lint` (**0 lint findings**), **753/753** workspace tests, Studio native `.app` export, `scripts/package_macos_app.sh`, and `./pkg/bc_cli/verify.sh` (**918,440-byte**, 0-import WebGPU `.wasm` + headless Chrome WebGPU checks).

## [0.3.0] - 2026-12-27

### Added

- **Real Dreamcast BIOS boot & `BCSS` v5 firmware savestates (`pkg/bc_core`, `pkg/bc_sh4`, `pkg/bc_runtime`, `pkg/bc_cli`, `pkg/bc_studio`):** Added optional 2 MiB Dreamcast BootROM (`--bios <path>`, `--boot-bios`) and 128 KiB Flash (`--flash <path>`) execution from `0xA000_0000` with BootROM instruction fetch in `bc_sh4`, a live `HLE`/`BIOS` mode indicator in Studio, and `BCSS` v5 savestates recording SHA-256 firmware identity while staying backward-compatible with v3/v4 snapshots (verified with synthetic 2 MiB BootROM and 128 KiB flash handoff tests).
- **Clean-room HLE `ROMFONT` bitmap glyphs (`pkg/bc_runtime`):** Populated `0xA010_0020` with clean-room bitmap glyphs covering ASCII, ISO-8859-1 accented Latin, half-width katakana, full-width Latin, space at index 288, and a boxed fallback glyph using zero copyrighted ROM bytes.
- **4-port Maple multiplayer, Puru-Puru rumble, Keyboard & Lightgun (`pkg/bc_core`, `pkg/bc_runtime`, `pkg/bc_studio`, `pkg/bc_cli`):**
  - Emulated 4-port Maple device attachment across Ports A–D (`Controller`, `Keyboard`, `Lightgun`, `None`) with per-port Puru-Puru / Jump Pack vibration (`FT8_VIBRATION`), Dreamcast Keyboard (`FT6_KEYBOARD`) with HID usage rollover and LED state, and Dreamcast Lightgun (`FT7_LIGHTGUN`) with SDCKB occupy and PVR2 `SPG_TRIGGER_POS` screen-origin latching.
  - Added up to 4 simultaneous USB/Bluetooth `GCController` bindings and CoreHaptics (`CHHapticEngine`) Puru-Puru rumble (0 leaks under ASan/UBSan) in Studio and exported `.app` bundles, alongside `⌘K` per-port device configuration (`--port-a..d`, `--rumble` / `--no-rumble`), `F12` Dreamcast keyboard capture, lightgun mouse aiming (respecting 4:3 and 16:9 margins), and optional Port B keyboard bindings (`--p2-keyboard`).
  - Added 4-port `navigator.getGamepads()` mapping (stable across disconnects), `vibrationActuator` dual-rumble haptics, keyboard capture, and canvas lightgun aiming to the WebGPU browser player.
- **Zero-FS `.chd` v5 & `.gdi` streaming in the 0-import WebGPU player (`pkg/bc_loader`, `pkg/bc_runtime`, `pkg/bc_cli`):** Added filesystem-free streaming `.chd` v5 and `.gdi` loaders wired into the **1.09 MB** (`1,094,300`-byte), **0-import** WebGPU `.wasm` module, enabling drag-and-drop or file/folder selection of multi-gigabyte `.chd` v5 images and `.gdi` + track folders in the browser via `File.slice()` with a bounded LRU hunk cache, MIL-CD multi-session placement, and silent audio pregaps without loading full discs into Wasm memory.
- **WebGPU HD texture pack replacement (`pkg/bc_cli`):** Added browser `<HASH16>.png` folder and multi-file texture pack drops, lossless `Dump Tex`, and an `HD Tex` toggle with full GPU mipmap chains, **16× anisotropic filtering**, a 256 MiB upload budget, and device-loss recovery.

### Changed

- **Blood `0.0.25` toolchain upgrade & cross-platform CI (`.github/workflows/ci.yml`, `package.lock`, `CONVENTIONS.md`):** Upgraded the workspace, all 16 locked Blood dependencies (`package.lock` via `blood pkg fetch`), standalone export templates, and CI from Blood `0.0.23` to **Blood `0.0.25`**, and expanded GitHub Actions CI to run both `ubuntu-latest` (cross-platform pure-Blood packages + `./pkg/bc_cli/verify.sh`) and `macos-latest` (full 7-package workspace, Studio Metal tests, `./pkg/bc_cli/verify.sh`, and signed `Bloodcast Studio.app` packaging).
- **Recompiler register caching, indirect-call inline caching & WinCE stack reuse (`pkg/bc_lift`):** Added bounded intra-function SH-4 register and `T`-flag caching, dynamic indirect-call inline caching (`JSR`/`BSRF`/`JMP`) with matched return continuations, and WinCE stack data-page reuse across flat, compact, and MMU emitters. On Apple M4 Max with Blood `0.0.25` (`--release --opt 3 --lto thin`), **Sega Rally 2** (WinCE 2.0 MMU, 1,200 frames) reached **60.0 FPS** (`60.02` vs. `58.33` prior; `36.35 FPS` at 600 frames) and **Crazy Taxi** gained **+12%** (`344.2 FPS` vs. `307.3` prior), differential-fuzz verified across **2.93M+** trials (`200k` flat+MMU + `2.73M` audit fuzz trials across all 3 emitters) with **0 divergences**.
- **Workspace, Metal & WebGPU verification:** Expanded automated verification on Blood `0.0.25` to **753/753** workspace tests (**0 lint findings** across all 7 packages), **166/166** Studio & Metal API/shader validation tests (**0 leaks**, including CoreHaptics ASan/UBSan checks), and `./pkg/bc_cli/verify.sh` covering the **1.09 MB** (`1,094,300`-byte), **0-import** WebGPU `.wasm` build across Node ABI, streamed CHD/GDI playback, and real headless Chrome WebGPU HD textures, 16× AF, 4-pad rumble, HID keyboard, lightgun, and mobile layouts.

### Fixed

- **TMU timer synchronization in standalone lifted evaluation (`pkg/bc_lift`):** Synchronized TMU timers to `cpu.cycles` before device accesses in standalone `emit_program`, `eval_steps`, and MAC helpers, matching `bc_sh4.step`.

## [0.2.0] - 2026-12-26

### Added

- **HD texture pack dumper & live Metal replacement (`pkg/bc_studio`):** Added `Dump All`, `Dump Tex`, `Reload HD`, and an `HD Tex` toggle (`--hd-textures` / `--no-hd-textures`) in the `⌘D` PVR2 debugger to write and live-reload PNG overrides under `textures/<slug>/<HASH16>.png` with full GPU mipmap chains, 16× anisotropic filtering, and a 256 MiB per-scene texture upload budget across Studio and exported standalone `.app` bundles.
- **Double-clickable `Bloodcast Studio.app` packaging (`scripts/package_macos_app.sh`):** Added macOS bundle script building an ad-hoc signed `dist/Bloodcast Studio.app` with multi-resolution `Bloodcast.icns`, Finder document associations (`.chd`, `.gdi`, `.elf`, `.bin`) via Apple Event open-file handling, bundled `bloodcast` CLI and `kos_demo.elf`, and writable `~/Library/Application Support/Bloodcast/` storage.
- **GitHub Actions CI (`.github/workflows/ci.yml`):** Added automated `macos-15` ARM64 CI workflow running `blood check`, `blood test`, `blood lint` across all 7 packages, `./pkg/bc_cli/verify.sh`, and `Bloodcast Studio.app` packaging with strict `codesign` verification.
- **Expanded retail gameplay, standalone export, and multi-disc swap verification (`pkg/bc_runtime`):**
  - Verified **Rez** (Japan, `.chd` · Katana) to Area 1 combat with **434 live RTT passes**, live Rez VMU logo, `1,200 → 2,045` lifted functions, **147.6 FPS** native lifted (`136.9` interp, +8%), and passing signed `.app` export.
  - Verified **Ikaruga** (Japan, `.chd` · Katana) to Chapter 1 bullet waves with live `斑鳩` logo and chain counter VMU LCD, `906 → 1,248` lifted functions, **147.0 FPS** native lifted (`148.2` interp, −1%), and passing signed `.app` export.
  - Verified **Resident Evil 2 (Disc 1)** (USA, `.chd` · Windows CE 2.0 MMU) to Leon in Raccoon City streets with live ammo and health VMU LCD, `1 → 11,652` lifted functions (`11,167` virtual entries, **731.7M** mapped lifted cycles), **35.8 FPS** native lifted (`35.5` interp, +1%), and passing signed `.app` export.
  - Verified **Resident Evil 2 (Disc 2)** (USA, `.chd` · Windows CE 2.0 MMU) to Claire at the ARUKAS storefront with live ammo and health VMU LCD, `1 → 11,655` lifted functions (`11,169` virtual entries, **728.9M** mapped lifted cycles), **36.4 FPS** native lifted (`35.9` interp, +1%), and passing signed `.app` export.
  - Verified live **Disc 1 → Disc 2 hot-swaps** on **Shenmue (1/4 → 2/4)** and **Resident Evil 2 (1/2 → 2/2)** across `NOT READY` and `UNIT ATTENTION` GD-ROM states with preserved guest state and cross-disc `BCSS` v4 snapshot identity checks (including sector checksums for unnumbered discs).

### Changed

- **WinCE MMU lifted turbo (`pkg/bc_lift`):** Reused 1 KiB instruction-fetch translations across block hops, hoisted `AT` and `MD` out of inner loops, emitted same-page PC-relative literal loads with exact URC retirement, added guarded inline wide `FMOV`, `NEGC`, `GBR`, `SWAP`, `ROTCL`, and `ROTCR` emission plus continuation entries, and reduced Sega Rally 2 dispatch groups from `9,643 → 3,422` (fuzz-verified across **4.72M** trials / **129.6M** lifted MMU instructions with **0 divergences** against the SH-4 interpreter).
- **Sega Rally 2 lifted WinCE throughput (`pkg/bc_lift`, `pkg/bc_runtime`):** Expanded recovered functions to `1 → 9,511` (`9,007` virtual entries) and mapped lifted coverage to **93.1%** (**1.43B** mapped lifted cycles over 1,200 frames, up from 36.7M in `v0.1.0`), reaching **33.0 FPS** at 600 frames (`32.0` interp, +3%) and **56.0 FPS** over 1,200 frames (`50.5` interp, +11%; +27.5% vs. prior lifted) with byte-exact PNG parity at 600 and 1,200 frames.
- **Workspace & export verification:** Verified all **12 commercial titles across 13 discs** on Apple M4 Max (Blood `0.0.23`, `--release --opt 3 --lto thin`) with 100% byte-identical 600-frame PNG renders across standalone native CLI and ad-hoc signed macOS `.app` exports (including all 2,400 new frame pairs across Rez, Ikaruga, and Resident Evil 2 Disc 1/2); expanded verification to **686/686** workspace tests (**0 lint findings** across all 7 packages), **146/146** Metal API & shader validation tests (**0 leaks**, including 61 malformed PNG inputs), and an **883 KB** (`883,294`-byte), **0-import** WebGPU `.wasm` build passing `./pkg/bc_cli/verify.sh`.

### Fixed

- **`ROMFONT` BIOS HLE syscall (`pkg/bc_runtime`):** Implemented `r1` function dispatch, guest RAM lock mutex storage at `0x8C00100E`, and uncached font base return (`0xA0100020`), unblocking Rez boot and gameplay.

## [0.1.0] - 2026-12-26

Inaugural release of Bloodcast, a Sega Dreamcast (SH-4) static binary recompiler and desktop workbench written in `unsafe`-free Blood `0.0.23`.

### Recompiler & Lifter

- Implemented a full 16-bit SH-4 instruction decoder and 65,536-opcode reference oracle in `pkg/bc_sh4`.
- Added a batched SH-4 interpreter with a 1 KiB software-TLB fast-path for translated guest pages.
- Defined bounds-checked 16 MiB guest RAM, SH-4 CPU and MMU state, and effect-typed hardware services (`Bus`, `Pvr`, `Audio`, `Input`) in `pkg/bc_core`.
- Added static control-flow graph, delay-slot, and bounded jump-table recovery in `pkg/bc_lift`.
- Added direct-call `.blood` code generation with balanced dispatch trees and up to 32 levels of native `BSR`/`JSR`/`RTS` call nesting.
- Added live-RAM trace lifting (`--trace-frames`, `⌘G`) for unpacked Katana binaries with per-block opcode guards that fall back to the interpreter on overlays.
- Added Windows CE virtual-page capture and MMU-aware `.blood` emission (`emit_counted_disc_mmu`) to run translated U0/P0 and P3 code natively after `MMUCR.AT` is enabled.

### Loaders & Disc Formats

- Added zero-FFI loaders in `pkg/bc_loader` for little-endian SH-4 `ELF32` binaries and plain or MIL-CD scrambled `1ST_READ.BIN` executables.
- Added multi-track `.gdi` disc loading across 2048-byte cooked and 2352-byte raw Mode 1 and Mode 2 data tracks.
- Implemented streaming MAME `.chd` v5 disc reading with CD Deflate, LZMA, and FLAC decompression, CRC-16 hunk verification, and a 48-hunk cache.
- Added ISO9660 boot discovery for Katana executables (`0x8C010000`) and Windows CE `IP.BIN` + `0WINCEOS.BIN` discs (`0xAC008300`) without external extraction.
- Added live GD-ROM tray open and multi-disc swap (`⇧⌘O`) with `NOT READY` and `UNIT ATTENTION` drive transitions while preserving guest state.

### Dreamcast Hardware Runtime

- Modeled the SH-4 MMU (UTLB/ITLB replacement, ASIDs, and VBR fault vectors), store queues, TMU timers, and SCIF serial output in `pkg/bc_runtime`.
- Implemented Holly, G2, and hardware/software-triggered Maple DMA controllers alongside scanline and VBlank interrupts.
- Added HLE BIOS vector services (`SYSINFO`, `ROMFONT`, `FLASHROM`, `GD-ROM`, `SYSTEM`) supporting DMA/PIO sector reads, CD-DA audio, and virtual-memory command packets.
- Built a deterministic PowerVR2 Tile Accelerator and software rasterizer for opaque, punch-through, and autosorted translucent display lists.
- Added PowerVR2 twiddled, VQ, and paletted mipmap chains, planar YUV420-to-UYVY conversion, and spherical offset-color bump mapping.
- Added single- and dual-volume PowerVR2 modifier shading plus synchronous Render-to-Texture (`FB_W_SOF1` bit 24) across 7 framebuffer pack formats.
- Implemented the AICA audio subsystem with a 32-bit ARM7DI CPU interpreter, 64-voice PCM16/PCM8/Yamaha ADPCM mixer, 128-step effects DSP, and 48 kHz stereo output.
- Added 4-port Maple pad input, persistent 128 KiB Port A1 VMU flash storage with live 48×32 LCD bitmaps, and compressed `BCSS` v4 machine savestates.
- Added signature-verified 16:9 camera frustum patches (`⌘9`, `--widescreen`) across 8 US retail Katana titles.
- Added a verified 60 FPS gameplay timing patch (`⌘6`, `--fps60-patch`) for Sonic Adventure (USA v1.005) that doubles display renders from 300 to 599 over 10s.

### Recompiler Studio & Metal GPU

- Built a zero-copy Apple Silicon Metal renderer in `pkg/bc_studio` that binds sRGB render targets directly to the window without CPU pixel readback.
- Added 16-layer per-pixel order-independent transparency, 16× anisotropic filtering (`⌘Y`), mipmaps, bump mapping, and a display-resolution CRT shader (`⌘T`) on Metal.
- Added stencil-culled dual-volume modifier shading on Metal with per-receiver screen-space bounding boxes (21× faster volume culling, 0 leaks).
- Created a split SH-4 disassembly and lifted `.blood` workbench with clickable cross-references, 64-entry jump history (`⌥⌘←` / `⌥⌘→`), and persistent symbol renaming (`⇧⌘R`).
- Added live SH-4 instruction breakpoints (`⌘B`, `--break`) and non-destructive live-RAM trace re-lifting (`⌘G`, `--relift`).
- Added an interactive 16 MiB RAM hex inspector and undoable patch editor (`⌘3`, `--hex`) with persistent patch files.
- Added a PVR2 frame and texture debugger (`⌘D`, `--pvr`) to scrub individual ISP draw calls and inspect decoded VRAM textures on CPU or Metal.
- Added 5-slot thumbnail savestates (`⌘S` / `⌘L`, `⌥⌘1–5`) and a compressed hold-to-rewind ring buffer (`Backspace`).
- Added Theater mode (`⌘\`), 1×/2×/4× speed cycling (`⌘]`), 1×/2×/4× render scaling (`⌘1` / `⌘2` / `⌘4`), and clean viewport PNG capture (`⌘P` → `screenshots/`).
- Added auto-detected USB and Bluetooth gamepad input with persistent keyboard and controller remapping (`⌘K`).

### Standalone Native & WebGPU Exports

- Built the `bloodcast` CLI (`pkg/bc_cli`) with `inspect`, `disasm`, `lift`, `trace`, `run`, `make-demo`, `export-native`, and `export-wasm` subcommands.
- Added standalone native workspace exports (`export-native`, `⌘E`, `--export native`) that compile lifted titles into CLI executables and ad-hoc signed ARM64 / x86_64 macOS `.app` bundles.
- Added a zero-import, 889 KB `wasm32-unknown-unknown` exporter (`export-wasm`) pairing WebGPU scene rendering with 48 kHz WebAudio playback.
- Implemented per-pixel OIT, stencil-masked dual-volume modifiers, spherical bump maps, explicit mipmap selection, and a CRT post-process pass in the WebGPU renderer.
- Included a zero-header browser UI supporting drag-and-drop `ELF32` and scrambled `BIN` loading, live 48×32 VMU LCD output, `.vmu` flash import/export, and `.bcss` savestates.
- Included an MIT-licensed freestanding SH-4 homebrew demo (`fixtures/kos_demo.elf`) assembled directly by `bloodcast make-demo` without external SDK or BIOS files.

### Verification & Retail Compatibility

- Verified 649/649 unit, integration, and `pkg/verify` differential tests with 0 lint findings across all 7 packages on Blood `0.0.23` (`--release --opt 3 --lto thin`).
- Verified 133/133 Metal API and shader validation tests with 0 resource leaks.
- Added automated Node and headless Chromium WebGPU verification (`./pkg/bc_cli/verify.sh`) for the 889 KB, 0-import `.wasm` module.
- Verified 11 booting retail Dreamcast titles (Katana and Windows CE 2.0) with live 48×32 VMU LCD artwork, including Resident Evil 2 (USA, Disc 2 — WinCE 2.0), Ikaruga (Japan), and Shenmue (Disc 2).
- Benchmarked 9 retail titles to gameplay on an Apple M4 Max at up to 554.1 FPS and +44% over the interpreter (Soulcalibur 554.1 FPS, Power Stone 551.2 FPS, Shenmue Disc 1 466.3 FPS, Jet Grind Radio 448.5 FPS, Sonic Adventure 391.6 FPS, Crazy Taxi 328.9 FPS, MSR 198.7 FPS, Marvel vs. Capcom 2 130.3 FPS, and Sega Rally 2 26.8 FPS).
- Confirmed 100% byte-identical 600-frame PNG renders against the SH-4 interpreter across all 9 standalone native CLI and ad-hoc signed macOS `.app` exports.
- Verified native lifted execution of mapped Windows CE 2.0 pages in Sega Rally 2, retiring 36.7M translated cycles (`8,872` virtual entries at 600f and `11,325` through Desert SS1 at 125 mph) with byte-exact PNG parity at 600 and 1,200 frames.
