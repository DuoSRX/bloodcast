# Bloodcast Recompiler Studio

A desktop workbench over the Bloodcast toolkit. It shows a guest's lift coverage,
its SH-4 code beside the Blood it was lifted to, and the program running on the
PVR2 runtime.

```sh
blood build bc_studio.main -o /tmp/bc_studio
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
| ⌘ R | Reset the guest |
| ⌘ ↑, ⌘ ↓ | Previous or next function |
| ⌘ O | Open a file |
| ⌘ E | Export the native project |

Click the viewport to send keys to the pad in port A: arrows for the D-pad, Return
for Start, and Z, X, A, S for the A, B, X, Y buttons.

## Exported projects

An export is a separate workspace. It holds the guest image, the lifted functions
and copies of the five toolkit packages, so run the export from inside a Bloodcast
checkout. Build it with its own `build.sh`.

- The Wasm build needs `wasm-ld`; set `BLOOD_WASM_LD` if it is not on the path.
- The web page needs a browser with WebAssembly JavaScript Promise Integration.
- A lifted function cannot yield in the middle of a loop that polls hardware. If a
  guest hangs, run it with `--interpret`, or `?interpret` on the web page.

## Limits

- `pkg/ui` has no file drop event. Use the Open button, the path field or the
  command line.
- The coverage strip caps the width of a large BSS segment, closes address gaps and
  widens a jump table to at least one 2 pt column. The rest is to scale.
- Rendering is in software. At 2x and 4x the studio can draw fewer frames than the
  guest runs; the viewport badge shows the measured rate.
