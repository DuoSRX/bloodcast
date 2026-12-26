# Bloodcast Recompiler Studio

A desktop workbench over the Bloodcast toolkit. It shows a guest's lift coverage,
its SH-4 code beside the Blood it was lifted to, and the program running on the
PVR2 runtime.

```sh
blood build bc_studio.main --release -o /tmp/bc_studio
/tmp/bc_studio                          # built-in demo guest
/tmp/bc_studio path/to/game.gdi         # or a .chd, .elf or raw 1ST_READ.BIN
/tmp/bc_studio game.chd --frames 300 --pvr
/tmp/bc_studio game.chd --frames 300 --relift --headless-render lifted.png
/tmp/bc_studio --theater               # start with the full-window player
/tmp/bc_studio --headless-render studio.png --widescreen --wireframe
/tmp/bc_studio --export native          # writes exports/<name>-native
/tmp/bc_studio --help                   # every option
```

## Keys

| Keys | Action |
| --- | --- |
| ⌘ Return | Play or pause |
| ⌘ . | Step one frame |
| Backspace or ⌘ Backspace | Hold to rewind |
| ⌘ K | Open or close Controls |
| ⌘ F | Toggle macOS fullscreen |
| ⌘ \ | Switch between Studio and Theater |
| ⌘ ] | Cycle 1×, 2× and 4× playback speed |
| ⌘ 1, ⌘ 2, ⌘ 4 | Set the rendering scale |
| ⌘ 9 | Switch between 4:3 and 16:9 |
| ⌘ T | Toggle the Metal CRT effect |
| ⌘ Y | Toggle 16× anisotropic filtering on Metal |
| ⌘ R | Reset the guest |
| ⌥ ⌘ 1–5 | Select a save slot. ⇧ ⌘ 1–5 also works, except where macOS keeps ⇧ ⌘ 3–5 for screenshots |
| ⌘ S or F5 | Save to the selected slot |
| ⌘ L or F9 | Load from the selected slot |
| ⌘ M | Mute or unmute. Minimize moves to ⇧ ⌘ M |
| ⌘ ↑, ⌘ ↓ | Previous or next function |
| ⌘ G | Trace and re-lift from current RAM |
| ⌘ D | Switch between Code and the PVR2 inspector |
| ⌘ O | Open a file |
| ⌘ E | Export the native project |

The keyboard controls port A everywhere except the path and function filter
fields. Return or Escape leaves a field. Arrows or I/J/K/L move both the D-pad and analog stick. Return presses
Start, Z/X/A/S press A/B/X/Y, and Q/E hold the left and right triggers.

Choose the controller icon beside **Expand** or press ⌘ K to pause and edit
bindings. Select a row and press a key or a connected controller button. If
that input already belongs to another action, the two assignments swap.
The 11 physical inputs include the two analog triggers. Assigning one to
rewind leaves its former action available on the keyboard. Escape cancels
a pending assignment, then closes the dialog and restores the previous play
state. F5 and F9 stay reserved for snapshots. **Reset Defaults** restores
both layouts. Bindings persist in `saves/controls.txt`. Use `--controls` to
start with the dialog open, including in headless renders.

Choose **Expand** in the viewport header to hide the workbench. Theater keeps
playback, display settings and save states in the bottom bar. Choose **Studio**
to return. You can also use `--theater` with `--headless-render`.

## VMU A1 display

The 48×32 LCD beside the SCIF console shows the pixels the game sends to
the memory card in slot A1. It stays dim and marked **Idle** until the first
complete bitmap arrives. Studio displays each dot at 2× and updates the
texture only when the LCD revision changes, even if the main picture stays
still. Theater shows a 1× preview in the bottom bar at window widths of
1,380 points or more.

Reset and opening another game clear the LCD. Quickload and rewind restore
the captured LCD picture while keeping your current memory card saves.

## Inspecting a live guest

Choose **Trace & Re-lift** after a game has unpacked its code. Studio traces
eight frames on a copy of the guest and collects direct and indirect call
targets and possible tail calls. For discs, it also samples up to 40 boot
frames to find early loader transfers. A faulted guest is lifted from the
targets already known. Repeated traces accumulate targets
until you open another guest. Studio rebuilds the coverage map, function
list and split view from the current RAM without advancing the live guest.

Choose **PVR2** to pause on the current frame. Select a draw to render
through that row on either CPU or Metal. The step buttons move by one or
ten draws. **All** restores the whole frame. The texture list always covers
the entire frame, even while scrubbing. Select a texture to see its decoded
base level. Stepping a frame refreshes the inspector when new video arrives.
**Code** restores full rendering and stays paused. Play and Theater leave
the inspector.

## Rendering and saves

On Apple Silicon, Studio uses Metal by default. The viewport badge shows
the active renderer. Choose CPU or Metal in the right rail, or start with
`--cpu-render`. Direct framebuffer display uses the runtime's scanout pixels.
Studio switches to software rendering if Metal is unavailable.

Select **16:9**, press ⌘ 9 or start with `--widescreen` to widen the viewport.
Studio and the exported native player also adjust the game's projection when
the runtime recognizes the disc revision, executable and values in RAM.
The green **16:9 patch** label appears in Studio and Theater only while that
adjustment is active. Other games still get the wider viewport. Switching
back to **4:3** restores the original projection values where the game has
left the patch in place.

Studio quickload restores the saved aspect ratio. Rewind and the exported
player's quickload keep the current aspect ratio. In each case the runtime
checks the restored RAM before applying the projection change.

Metal defaults to **Aniso 16×**. It keeps floors and roads sharp at shallow
angles by filtering along the longer axis of each pixel's texture footprint.
Only bilinear and trilinear draws with mipmaps use this filter. Point-sampled
sprites, single-level textures and bump maps keep their original sampling.
Choose **Off** in Studio or Theater, or press ⌘ Y in either player. The
change redraws a paused frame and survives rewind. CPU mode remembers the
setting until you switch back to Metal.

Studio and the exported native player accept `--aniso 16` or `--aniso 16x`
to enable filtering and `--no-aniso`, `--aniso off` or `--aniso 1` to disable
it. With filtering off, Metal picks one mip level per pass from the texel
footprint and the guest's adjustment. With filtering on, both trilinear
passes sample the same filtered color. In both modes, the guest's two
weights still add up to one.

Bump textures are shaded using the polygon's offset color. In autosort mode, Metal
sorts translucent fragments by reciprocal W at each pixel, preserving scene
order for equal depths. It keeps two layers in tile memory and spills up to
16 layers total per pixel into a pool capped at 128 MiB. Overflow replays
the frame with direct blending. Active translucent modifier volumes,
presorted scenes and wireframes also use the direct path.

Use `--scale 4 --widescreen --frames 700 --bench-metal 180` to time
180 guest frames after a 700-frame warm-up. The rate includes emulation,
scene extraction, uploads and GPU completion. It excludes UI compositing,
display pacing and pixel readback. The output counts frames using OIT.
To measure filtering on mipmapped scenery in Sonic Adventure v1.005 with a
fresh VMU, let the title screen advance into the demo. Repeat with
`--aniso 1` for comparison.

```sh
/tmp/bc_studio path/to/game.gdi --scale 4 --widescreen --aniso 16 \
    --press-start 80 --press-start 300 --press-start 540 --frames 1600 --bench-metal 180
```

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

Select a slot from 1 to 5 in **Save states**. A dot marks each occupied slot.
The preview shows the selected slot in both Studio and Theater. Save
replaces the snapshot at `saves/<game>.slot<N>.bcss` and writes its picture
to `saves/<game>.slot<N>.png`. Missing or damaged pictures leave the
snapshot usable. Slot 1
also reads the older `saves/<game>.bcss` until you save to that slot.
Studio automatically saves the 128 KB VMU to
`saves/<game>.vmu`. These paths are relative to the working directory.
A missing card starts formatted. Reset keeps the card. A quickload restores
the snapshot's guest and video settings while preserving the current VMU flash.

Hold **Rewind** in either player bar or hold Backspace to move back through
recent gameplay. Release to continue from that moment. Studio captures
compressed snapshots every 15 guest frames, switching to 30 when saving
takes longer than 5 ms. It retains up to 120 snapshots (about 30 seconds
at 60 FPS with the default interval) within a 128 MiB memory budget.
Large snapshots shorten the history. Rewind silences audio and keeps the
live VMU flash and the current display settings. It also works while paused and
after a fault. Reset, opening another game and loading a slot clear the history.

## Sound

Live playback goes to the default macOS output at 48 kHz stereo. At 2× and
4×, the guest mixer keeps running silently. Returning to 1× resumes sound
immediately with your previous mute setting. Pausing, stepping,
resetting or opening another binary drops whatever is queued. A guest that runs
below full speed leaves gaps, which fade to silence. `--headless-render`, the
exports and the tests never open an audio device.

## Playing a GDI or CHD disc

Open the CHD or the GDI descriptor with its track files in place. Studio reads the boot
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
`.app` with the player and guest resources. Both accept the display, speed, audio,
reset and quick-state shortcuts above. The native player has one save slot. ⌘W closes the window and ⌘Q quits.
The executable uses `./saves/` in the working directory. The app uses
`~/Library/Application Support/Bloodcast/<name>/`. The build signs locally
with an ad-hoc identity when `codesign` is available.

For a native disc export, Studio traces the first 600 frames on a separate
machine, pressing Start at frame 80. It merges these targets with live traces
in `seeds.txt` and recovers functions from the unpacked RAM. The player
boots the original segments, reads the disc path from `disc.path` and
streams the original disc.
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
