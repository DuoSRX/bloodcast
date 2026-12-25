<img src="assets/icon.svg" width="64" height="64" alt="">

# Bloodcast

A Sega Dreamcast (SH-4) static binary recompiler and visual Recompiler Studio written in zero-`unsafe` [Blood](https://blood-lang.org).

Bloodcast lifts Dreamcast SH-4 machine code directly into clean, bounds-checked, effect-typed `.blood` source code (`needs { Bus, Pvr, Audio, Input } fails { GuestTrap }`) backed by a pure-Blood PowerVR2 / WebGPU (`PVR2_WGSL_SOURCE` + deterministic rasterizer), Maple, and AICA runtime — so one lifted binary compiles via Blood to **native ARM64/x86_64** AND a **zero-import WebGPU WebAssembly (`.wasm`)** bundle.

![Bloodcast Recompiler Studio running kos_demo.elf](fixtures/studio_kos_demo.png)

## Workspace Packages

| Package | Role |
|---|---|
| `pkg/bc_core` | Shared contracts: `CpuState`, 16 MB bounds-checked `GuestRam` + Store Queues, `Bus`/`Pvr`/`Audio`/`Input` effect services, CFG IR, `LiftCoverage` |
| `pkg/bc_sh4` | Complete 16-bit SH-4 decoder, disassembler, and hardware-audited reference oracle (all 65,536 encodings + hardware-modeled `FSCA`/`FSRRA`/`FIPR`/`FTRV`) |
| `pkg/bc_loader` | Zero-`unsafe` KOS SH-4 `ELF32` loader, authentic Sega `1ST_READ.BIN` descrambler, and `.GDI` / `IP.BIN` / ISO9660 extractor |
| `pkg/bc_lift` | Recursive-descent CFG analyzer, jump-table recovery, zero-`unsafe` `.blood` emitter with delay-slot `errdefer` rollback & overlay guards, and `pkg/verify` differential harness |
| `pkg/bc_runtime` | Dreamcast hardware runtime: Holly/SCIF bus, PowerVR2 Tile Accelerator + WGSL & CPU rasterizer (16:9 widescreen, 1×–4× resolution, 60/120 Hz, wireframe), Maple DMA, AICA audio |
| `pkg/bc_cli` | CLI (`inspect`, `disasm`, `lift`, `run`, `export-native`, `export-wasm`) + end-to-end KOS demo proof (`pkg/bc_cli/verify.sh`) |
| `pkg/bc_studio` | Dark crimson-and-obsidian Recompiler Studio desktop workbench (`pkg/ui`) with live coverage strip, split SH-4 ↔ `.blood` viewer, live enhancement toggles, PVR2 viewport, and `--headless-render` |

## Quick Start

```sh
export PATH="$HOME/.blood/bin:$PATH"

# Verify all 7 packages (check, 232 tests, lint)
blood check && blood test && blood lint pkg/bc_core pkg/bc_sh4 pkg/bc_loader pkg/bc_lift pkg/bc_runtime pkg/bc_cli pkg/bc_studio

# Run the end-to-end native ARM64 + WebGPU .wasm proof on fixtures/kos_demo.elf
./pkg/bc_cli/verify.sh

# Build & launch Recompiler Studio (or render headless PNG)
blood build bc_studio.main -o ./bc_studio
./bc_studio fixtures/kos_demo.elf
./bc_studio --headless-render studio.png --binary fixtures/kos_demo.elf --widescreen --wireframe
```

See [CONVENTIONS.md](CONVENTIONS.md), [pkg/bc_cli/README.md](pkg/bc_cli/README.md), and [pkg/bc_studio/README.md](pkg/bc_studio/README.md) for full details.
