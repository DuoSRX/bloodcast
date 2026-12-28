<p align="center"><img src="assets/logo.png" width="720" alt="Bloodcast"></p>

<p align="center">
  <strong>Sega Dreamcast (SH-4) static binary recompiler and workbench in <code>unsafe</code>-free <a href="https://blood-lang.org">Blood</a>.</strong><br>
  Turn Dreamcast discs into native Apple Silicon <code>.app</code> bundles or zero-import WebGPU <code>.wasm</code> builds.
</p>

<p align="center">
  <a href="https://github.com/DuoSRX/bloodcast/actions/workflows/ci.yml"><img src="https://github.com/DuoSRX/bloodcast/actions/workflows/ci.yml/badge.svg" alt="Bloodcast CI"></a>
  <a href="https://github.com/DuoSRX/bloodcast/releases/latest"><img src="https://img.shields.io/github/v/release/DuoSRX/bloodcast?color=e11d48" alt="Latest release"></a>
  <a href="https://blood-lang.org"><img src="https://img.shields.io/badge/Blood-0.0.25-e11d48" alt="Blood 0.0.25"></a>
  <img src="https://img.shields.io/badge/code-unsafe--free-238636" alt="unsafe-free">
  <a href="#exports"><img src="https://img.shields.io/badge/Wasm-0%20imports-654ff0" alt="0-import Wasm"></a>
  <a href="#benchmarks"><img src="https://img.shields.io/badge/tests-753%20passing-238636" alt="753 tests passing"></a>
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#gallery">Gallery</a> ·
  <a href="#benchmarks">Benchmarks</a> ·
  <a href="#quick-start"><strong>Quick Start</strong></a> ·
  <a href="#exports">Exports</a>
</p>

<p align="center">
  <img src="fixtures/studio_theater_crt.png" width="100%" alt="The KOS demo’s ruby crystal against a striped sunset in Bloodcast Theater mode">
  <br><sub><strong>Theater mode</strong> · 16:9 on Metal at 4× (3416 × 1920) · CRT scanlines and phosphor glow</sub>
</p>

## Gallery

Open `render_frame` in the [bundled demo](#quick-start) to see how the crystal is drawn. Press <kbd>⌘D</kbd> to step through the scene’s three draw calls.

<table>
  <tr>
    <td align="center" width="50%">
      <a href="fixtures/studio_kos_demo.png"><img src="fixtures/studio_kos_demo.png" width="100%" alt="Recompiler Studio showing render_frame, the lift coverage bar, and the live Metal viewport"></a><br>
      <strong>Compare SH-4 and lifted Blood</strong>
    </td>
    <td align="center" width="50%">
      <a href="fixtures/studio_pvr_debugger.png"><img src="fixtures/studio_pvr_debugger.png" width="100%" alt="PVR2 frame debugger with a draw-call scrubber, VRAM texture preview, hash, and texture dump controls"></a><br>
      <strong>Inspect PVR2 frames and textures</strong>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <a href="fixtures/studio_hex_editor.png"><img src="fixtures/studio_hex_editor.png" width="100%" alt="Live hex editor showing Dreamcast memory, an editable value, and patch history controls"></a><br>
      <strong>Patch 16 MiB of live RAM</strong>
    </td>
    <td align="center" width="50%">
      <a href="fixtures/studio_controls.png"><img src="fixtures/studio_controls.png" width="100%" alt="Controls dialog with controllers on A and D, a lightgun on B, a keyboard on C, and Puru-Puru rumble enabled"></a><br>
      <strong>Configure all four Maple ports</strong>
    </td>
  </tr>
</table>

## Features

### Static and live recompilation

- **Lift SH-4 code** from Katana binaries, live RAM, and Windows CE 2.0 virtual pages into bounds-checked `.blood`.
- **Generated functions** cache registers, call known targets directly, and cache indirect targets inline.
- **Differential tests** check lifted code against a reference interpreter covering all 65,536 SH-4 opcodes.

### Metal on Apple Silicon

- **Zero-copy rendering** scales to 4× resolution with 16 layers of order-independent transparency per pixel.
- **Swap textures live** with `<HASH16>.png` HD packs and sharpen distant surfaces with 16× anisotropic filtering.
- **Enable 16:9** in eight verified games or try the 60 FPS patch for *Sonic Adventure* (USA v1.005).

### Native apps and WebGPU

- **Launch from Finder** by double-clicking a locally signed macOS `.app` that reads your original disc image.
- **The browser demo** pairs one 1.09 MB, zero-import `.wasm` module with WebGPU HD textures and 48 kHz Web Audio.
- **Stream from disk** as you play, even with multi-gigabyte `.chd` v5 images and `.gdi` track folders.

### Recompiler Studio

- **Follow clickable cross-references**, rename functions, and set live breakpoints in the split SH-4 and `.blood` view.
- **Debug a frame** one PVR2 draw call at a time or edit memory in the hex patcher.
- **Replay a moment** by holding <kbd>Backspace</kbd> to rewind or choosing one of five save slots with thumbnails.

### Dreamcast hardware

- **Connect four players** with USB or Bluetooth controllers and Puru-Puru rumble through Core Haptics.
- **Configure each port** for a controller, Dreamcast Keyboard, Lightgun, or no device.
- **Check your ammo** on the live 48×32 VMU LCD in *Resident Evil 2*.
- **Swap discs** in *Shenmue* and *Resident Evil 2* without resetting the game.
- **Boot with clean-room HLE** and built-in `ROMFONT` glyphs or supply your own 2 MiB Dreamcast BIOS.

## Benchmarks

All **12 titles across 13 user-supplied discs** reached gameplay on an Apple M4 Max. At frame 600, **13/13 standalone `.app` exports** matched the interpreter’s PNG byte for byte.

<sub>Bloodcast includes no commercial games or BIOS images.</sub>

### 600-frame runs · Blood `0.0.23`

FPS is the median of three native CLI runs from boot. Function counts compare static analysis with a live RAM or virtual page trace.

| Game | Disc · OS | Verified scene | 16:9 | Functions | Lifted FPS | Interp. FPS | Δ |
|---|---|---|:---:|---:|---:|---:|---:|
| Sonic Adventure | GDI · Katana | Chaos 0 fight | Yes | 1,235 → 2,248 | **391.6** | 317.0 | +24% |
| Crazy Taxi | CHD · Katana | Driving with countdown | Yes | 1 → 1,109 | **328.9** | 229.0 | +44% |
| Power Stone | CHD · Katana | Arena fight | Yes | 3 → 1,766 | **551.2** | 411.1 | +34% |
| Soulcalibur | CHD · Katana | Kilik vs. Astaroth | Yes | 636 → 1,291 | **554.1** | 504.0 | +10% |
| Metropolis Street Racer Rev A | CHD · Katana | Night time trial | Yes | 555 → 1,603 | **198.7** | 151.0 | +32% |
| Jet Grind Radio | CHD · Katana | Skating tutorial | Yes | 895 → 1,632 | **448.5** | 408.5 | +10% |
| Shenmue (Disc 1) | CHD · Katana | Hallway conversation | Yes | 1 → 1,883 | **466.3** | 382.3 | +22% |
| Marvel vs. Capcom 2 | CHD · Katana | Character select and match | Yes | 618 → 1,256 | **130.3** | 125.8 | +4% |
| Rez (Japan) | CHD · Katana | Area 1 combat | — | 1,200 → 2,045 | **147.6** | 136.9 | +8% |
| Ikaruga (Japan) | CHD · Katana | Chapter 1 bullet waves | — | 906 → 1,248 | **147.0** | 148.2 | −1% |
| Sega Rally 2 | CHD · WinCE 2.0 | Desert SS1 at 125 mph | — | 1 → 9,511 | **33.0** | 32.0 | +3% |
| Resident Evil 2 (Disc 1) | CHD · WinCE 2.0 | Leon in Raccoon City | — | 1 → 11,652 | **35.8** | 35.5 | +1% |
| Resident Evil 2 (Disc 2) | CHD · WinCE 2.0 | Claire at the ARUKAS storefront | — | 1 → 11,655 | **36.4** | 35.9 | +1% |

### Highlights

- **Katana performance** peaked at **554 FPS** in *Soulcalibur*, while *Crazy Taxi* beat the interpreter by **44%** and later reached **344 FPS** on Blood `0.0.25`.
- **Windows CE 2.0** reached **60.0 FPS** in *Sega Rally 2* over 1,200 frames on Blood `0.0.25`, with **93.1%** mapped lifted coverage.
- **Release validation** passed **753/753** workspace tests, including **166/166** Studio and Metal checks, with **0 leaks** and **0 lint findings**.

[CI](.github/workflows/ci.yml) checks the core packages on Linux and all seven packages on macOS.

[Benchmark methodology and per-game notes](pkg/bc_runtime/RETAIL.md) · [v0.3.0 results](CHANGELOG.md)

## Quick Start

### Install and verify

Install [Blood 0.0.25](https://blood-lang.org) and the Xcode Command Line Tools on an Apple Silicon Mac running macOS 15 or later. Run these commands from the checkout root.

```sh
export PATH="$HOME/.blood/bin:$PATH"
blood --version
blood pkg fetch
blood check
```

### Launch Studio

The bundled KOS demo runs without a disc or BIOS. Press <kbd>⌘O</kbd> to open your own `.chd`, `.gdi`, `.elf`, or `.bin`.

```sh
blood build bc_studio.main --release -o ./bc_studio
./bc_studio fixtures/kos_demo.elf --function render_frame --scale 4
```

Run `sh scripts/package_macos_app.sh` to package Studio as a signed, double-clickable `dist/Bloodcast Studio.app`.

### Exports

Build either target from the checkout root. The browser build needs `wasm-ld` on your `PATH` or its absolute path in `BLOOD_WASM_LD`.

```sh
# Native macOS app
./bc_studio fixtures/kos_demo.elf --export native
sh exports/kos_demo-native/build.sh

# WebGPU browser player
blood build bc_cli.main --release -o ./bloodcast
./bloodcast export-wasm fixtures/kos_demo.elf -o exports/kos-wasm
(cd exports/kos-wasm && blood build game --target wasm32-unknown-unknown \
  --emit cdylib -o web/game.wasm)
python3 -m http.server 8080 --bind 127.0.0.1 --directory exports/kos-wasm/web
```

- **On macOS**, double-click the `.app` in `exports/kos_demo-native/` or press <kbd>⌘E</kbd> in Studio to export another game.
- **In your browser**, open [the local player](http://127.0.0.1:8080/) and drop in a CHD file or choose **Folder** for a GDI and its tracks.

## Reference

<details>
<summary><strong>Keyboard shortcuts</strong></summary>

| Controller | Keys |
|---|---|
| D-pad and stick | Arrow keys or `I` `J` `K` `L` |
| A / B / X / Y | `Z` / `X` / `A` / `S` |
| Left / right trigger | `Q` / `E` |
| Start | `Return` |
| Remap controls and configure ports | `⌘K` |
| Toggle Dreamcast Keyboard capture | `F12` |
| Aim / fire / reload the Lightgun | Mouse / left click / right click |

| Playback and saves | Keys |
|---|---|
| Play or pause / step one frame | `⌘Return` / `⌘.` |
| Rewind | Hold `Backspace` |
| Cycle 1× / 2× / 4× speed | `⌘]` |
| Reset / mute | `⌘R` / `⌘M` |
| Select save slot | `⌥⌘1` through `⌥⌘5` |
| Save state | `⌘S` or `F5` |
| Load state | `⌘L` or `F9` |

| Workbench | Keys |
|---|---|
| Open file / swap disc | `⌘O` / `⇧⌘O` |
| Previous / next function | `⌘↑` / `⌘↓` |
| Navigate back / forward | `⌥⌘←` / `⌥⌘→` |
| Rename function / toggle breakpoint | `⇧⌘R` / `⌘B` |
| Trace and re-lift live RAM | `⌘G` |
| Open hex editor / PVR2 debugger | `⌘3` / `⌘D` |
| Export native project | `⌘E` |

| Display | Keys |
|---|---|
| Theater mode / fullscreen | `⌘\` / `⌘F` |
| Toggle 4:3 / 16:9 | `⌘9` |
| Toggle 60 FPS patch | `⌘6` |
| Set 1× / 2× / 4× resolution | `⌘1` / `⌘2` / `⌘4` |
| Toggle 16× anisotropic filtering / CRT shader | `⌘Y` / `⌘T` |
| Save a clean PNG to `screenshots/` | `⌘P` |

</details>

### Architecture

```mermaid
flowchart LR
    Input["ELF · BIN · GDI · CHD"] --> Loader["bc_loader"]
    Loader --> Lift["bc_sh4 + bc_lift"]
    Lift --> Runtime["bc_runtime"]
    Runtime --> Studio["Studio · Metal"]
    Runtime --> Native["macOS .app"]
    Runtime --> Web["Wasm · WebGPU"]
```

<details>
<summary><strong>Workspace packages</strong></summary>

| Package | Role |
|---|---|
| [`bc_core`](pkg/bc_core) | CPU state, bounds-checked memory, and device interfaces |
| [`bc_sh4`](pkg/bc_sh4) | SH-4 decoder and reference interpreter |
| [`bc_loader`](pkg/bc_loader) | Executable loading and disc streaming |
| [`bc_lift`](pkg/bc_lift) | Control-flow recovery and Blood code generation |
| [`bc_runtime`](pkg/bc_runtime) | Dreamcast firmware, graphics, audio, storage, and input |
| [`bc_cli`](pkg/bc_cli) | Command-line tools for inspection, tracing, and export |
| [`bc_studio`](pkg/bc_studio) | Metal workbench, debugger, and macOS app exporter |

</details>

## Documentation

[Changelog](CHANGELOG.md) · [Conventions](CONVENTIONS.md) · [Retail compatibility](pkg/bc_runtime/RETAIL.md)

[Recompiler](pkg/bc_lift/README.md) · [Runtime](pkg/bc_runtime/README.md) · [CLI](pkg/bc_cli/README.md) · [Studio](pkg/bc_studio/README.md)
