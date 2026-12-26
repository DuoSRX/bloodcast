# Bloodcast Recompiler Studio

A desktop workbench over the Bloodcast toolkit. It shows a guest's lift coverage,
its SH-4 code beside the Blood it was lifted to, and the program running on the
PVR2 runtime.

```sh
blood build bc_studio.main --release -o /tmp/bc_studio
/tmp/bc_studio                          # built-in demo guest
/tmp/bc_studio path/to/game.gdi         # or an .elf, or a raw 1ST_READ.BIN
/tmp/bc_studio --headless-render studio.png --widescreen --wireframe
/tmp/bc_studio --export native          # writes exports/<name>-native
/tmp/bc_studio --help                   # every option
```

## Keys

| Keys | Action |
| --- | --- |
| ⌘ Return | Play or pause |
| ⌘ . | Step one frame |
| ⌘ F | Toggle macOS fullscreen |
| ⌘ 1, ⌘ 2, ⌘ 4 | Set the rendering scale |
| ⌘ 9 | Switch between 4:3 and 16:9 |
| ⌘ T | Toggle the Metal CRT effect |
| ⌘ R | Reset the guest |
| ⌘ S or F5 | Quicksave |
| ⌘ L or F9 | Quickload |
| ⌘ M | Mute or unmute. Minimize moves to ⇧ ⌘ M |
| ⌘ ↑, ⌘ ↓ | Previous or next function |
| ⌘ O | Open a file |
| ⌘ E | Export the native project |

Click the viewport to send keys to the pad in port A. The arrows drive both the
D-pad and the analog stick. Return presses Start, and Z, X, A, S press the
A, B, X, Y buttons. Q and E hold the left and right triggers.

## Rendering and saves

On Apple Silicon, Studio uses Metal by default. The viewport badge shows
the active renderer. Choose CPU or Metal in the right rail, or start with
`--cpu-render`. Direct framebuffer display uses the runtime's scanout pixels.
Studio switches to software rendering if Metal is unavailable.

Choose **CRT** or start with `--crt` for a subtle RGB aperture grille, warm
highlights and darker corners. The effect is drawn at the picture's size in
display pixels, so scanlines stay even at every window size and resolution.
Each one is a whole number of pixels tall, as close to a guest row as fits.
Below two pixels per guest row they fade to keep small text legible.
The preference stays set in CPU mode and takes effect when Metal is active.

Studio and the native player bind an opaque sRGB view of the rendered Metal
texture directly to the window. At 4× widescreen without CRT this avoids reading back
and uploading 26,234,880 bytes per guest frame. The renderer reuses a target
only after its last UI submission completes. Hosts without external texture
support fall back to RGBA uploads. Headless Studio captures read back the
composited window, and standalone snapshots read back the guest pixels.

Save and Load share one quicksave slot per game. Studio writes a machine
snapshot to `saves/<game>.bcss` and automatically saves the 128 KB VMU to
`saves/<game>.vmu`. These paths are relative to the working directory.
A missing card starts formatted. Reset keeps the card. A quickload restores
the snapshot's guest and video settings while preserving the current VMU.

## Sound

Live playback goes to the default macOS output at 48 kHz stereo. Pausing, stepping,
resetting or opening another binary drops whatever is queued. A guest that runs
below full speed leaves gaps, which fade to silence. `--headless-render`, the
exports and the tests never open an audio device.

## Playing a GDI disc

Open the descriptor with its track files in place. Studio reads the boot
executable and streams later sectors on demand. Use Play to resume a paused
guest. During startup, watch the SH-4 cycle count and the BIOS and sector
counters above the serial log. Play after a fault restarts the guest.

For reproducible headless input, each `--press-start` holds Start for four
guest frames. This example reaches the Sonic Adventure v1.005 title screen
with a fresh VMU.

```sh
/tmp/bc_studio path/to/game.gdi --frames 700 --press-start 80 --press-start 300 \
    --press-start 540 --headless-render title.png --dpr 1
```

## Exported projects

An export is a separate workspace. It holds the guest image, the lifted functions
and copies of the five toolkit packages, so run the export from inside a Bloodcast
checkout. Run `sh build.sh` in the exported directory.

On macOS a native build produces a terminal executable and a double-clickable
`.app` with the player and guest resources. Both accept the display, audio,
reset and quick-state shortcuts above. ⌘W closes the window and ⌘Q quits.
The executable uses `./saves/` in the working directory. The app uses
`~/Library/Application Support/Bloodcast/<name>/`. The build signs locally
with an ad-hoc identity when `codesign` is available.

For a native GDI export, Studio traces the first 120 frames on a separate
machine at export time, pressing Start at frame 80. The recorded targets
in `seeds.txt` guide control-flow recovery. The generated player reads the
original descriptor path from `disc.path` and streams the original tracks.
If you move the disc, update that file and rerun the build to refresh the app.
Large lifts are split across multiple source files.

- The Wasm build needs `wasm-ld`. Set `BLOOD_WASM_LD` if it is not on the path.
- The web page needs a browser with WebAssembly JavaScript Promise Integration.
- A lifted function cannot yield in the middle of a loop that polls hardware. If a
  guest hangs, run it with `--interpret`, or `?interpret` on the web page.

## Limits

- `pkg/ui` has no file drop event. Use the Open button, the path field or the
  command line.
- The coverage strip caps the width of a large BSS segment, closes address gaps and
  widens a jump table to at least one 2 pt column. The rest is to scale.
- The viewport rate counts completed guest frames. Studio can skip
  presentations to keep guest time moving during expensive frames.
