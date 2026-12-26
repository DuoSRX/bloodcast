# Bloodcast Recompiler Studio

A desktop workbench over the Bloodcast toolkit. It shows a guest's lift coverage,
its SH-4 code beside the Blood it was lifted to, and the program running on the
PVR2 runtime.

```sh
blood build bc_studio.main --release -o /tmp/bc_studio
/tmp/bc_studio                          # KOS demo when the fixture is available
/tmp/bc_studio --demo                   # embedded swirl demo
/tmp/bc_studio path/to/game.gdi         # or a .chd, .elf or raw 1ST_READ.BIN
/tmp/bc_studio game.chd --widescreen --fps60-patch
/tmp/bc_studio game.chd --frames 300 --pvr
/tmp/bc_studio game.chd --frames 300 --relift --headless-render lifted.png
/tmp/bc_studio --hex --headless-render ram.png
/tmp/bc_studio --demo --break 8C0102B8  # pause on render_swirl
/tmp/bc_studio --theater               # start with the full-window player
/tmp/bc_studio --headless-render studio.png --widescreen --wireframe
/tmp/bc_studio --export native          # writes exports/<name>-native
/tmp/bc_studio --help                   # every option
```

## Building the macOS app

Run `sh scripts/package_macos_app.sh` from the checkout with Blood 0.0.23
and the macOS command-line tools installed. The script builds both ThinLTO
release executables, renders the SVG icon at 1× and 2×, signs the app
locally and verifies its signature. Double-click `dist/Bloodcast Studio.app`
to start Studio. The companion CLI is in `Contents/MacOS/bloodcast`.
The app needs macOS 15 on Apple Silicon. Open a game with it from Finder,
or drop one on its icon, to load that game at launch or into the running
window. A multiple selection loads its first file.

Studio starts with `fixtures/kos_demo.elf` in a checkout or the copy in
`Contents/Resources/fixtures/` in the app. A loose executable without the
fixture falls back to the embedded guest. Pass `--demo` to request that
guest directly. An explicit game path takes priority.

When Finder starts the app from `/`, Studio keeps its writable folders in
`~/Library/Application Support/Bloodcast/`. Terminal launches keep their
working directory. Relative paths passed on the command line always refer
to the directory where the command ran. Exporting source projects still requires a checkout.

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
| ⌘ 6 | Toggle the 60 FPS gameplay patch |
| ⌘ P | Save a clean viewport PNG |
| ⌘ 9 | Switch between 4:3 and 16:9 |
| ⌘ T | Toggle the Metal CRT effect |
| ⌘ Y | Toggle 16× anisotropic filtering on Metal |
| ⌘ R | Reset the guest |
| ⌥ ⌘ 1–5 | Select a save slot. ⇧ ⌘ 1–5 also works, except where macOS keeps ⇧ ⌘ 3–5 for screenshots |
| ⌘ S or F5 | Save to the selected slot |
| ⌘ L or F9 | Load from the selected slot |
| ⌘ M | Mute or unmute. Minimize moves to ⇧ ⌘ M |
| ⌘ ↑, ⌘ ↓ | Previous or next function |
| ⇧ ⌘ R | Rename the selected function |
| ⌥ ⌘ ←, ⌥ ⌘ → | Go back or forward in Code |
| ⌘ B | Toggle a breakpoint at the selected entry or focused instruction |
| ⌘ 3 | Switch between Code and Hex |
| ⌘ G | Trace and re-lift from current RAM |
| ⌘ D | Switch between Code and the PVR2 inspector |
| ⌘ O | Open a file |
| ⇧ ⌘ O | Swap the mounted GDI or CHD disc |
| ⌘ E | Export the native project |

The keyboard controls port A except while a text field has focus. Escape
leaves a field. Arrows or I/J/K/L move both the D-pad and analog stick. Return presses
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

## Working with lifted functions

In **Code**, click a name under **Called by** or **Calls** to open that
function. Branch targets and function pointers also link to their code.
Use **←** and **→** to revisit up to 64 jumps, including selections in the
function list and stops at breakpoints. Opening another guest clears the
history.

Choose **Rename** or press ⇧ ⌘ R, then type a unique name of up to 32 ASCII
letters, digits or underscores. Return saves the name, Escape cancels and
saving an empty field restores the ELF symbol or generated name. Names
appear in the function filter, cross-references and lifted source. Studio
atomically saves them to `saves/<game>.symbols.txt`, one `hex_pc name` pair
per line. They reload on open and survive **Trace & Re-lift**. The
`--function` option accepts either the original or the custom name. A name
of the form `fn_XXXXXXXX` is refused unless it matches the function's own
address. Studio skips damaged lines, and refuses to rename rather than
overwrite a symbol file that it cannot read or that exceeds 1 MiB.

Click an instruction address to toggle its crimson breakpoint dot. ⌘ B
targets the last address clicked or hit in the current function,
starting at its entry. You can also pass `--break <hex_pc>` more than
once. On a hit Studio pauses before the instruction, reveals its row and
reports its PC in the status bar. Play or Step Frame resumes past it
once. A loop can stop there again. After SLEEP the guest stops only once
an interrupt has woken it and it reaches the next instruction. If you
set that breakpoint while the guest is already asleep, it can stop once
early. A quicksave at a delay slot captures the preceding branch so the
interpreter can replay the transfer and slot together. **Clear BPs**
removes every breakpoint. Watching instructions slows playback. With no
breakpoints Studio uses the normal frame runner.

## Viewing and patching RAM

Choose **Hex**, press ⌘ 3 or launch with `--hex`. The inspector follows
live memory during playback. Pause to hold the bytes still. Enter a hex
address in **Addr** and press Return or **Go**, or jump to **PC**, **SP**,
**PR** or **0x8C010000**. The low 24 bits select an offset in the 16 MiB
main RAM, so `0C010000`, `8C010000` and `AC010000` show the same bytes.
Scroll in 16-byte rows or use the page arrows. Amber marks changes since
the last refresh and pink marks patched bytes.

Select a byte or type its address, choose **u8**, **u16** or **u32**, enter
a hexadecimal **Value** and press **Patch** or Return. Writes are
little-endian and may be unaligned. A value that exceeds the selected
width or a write crossing the end of RAM is rejected in full. **Undo**
restores the most recent edit. **Revert All** restores overlapping edits
in reverse order. Reset, quickload, rewind and opening a new guest clear
the undo history when they replace RAM.

**Save** stores the edits in `saves/<game>.patches.txt` as hexadecimal
address, width in bytes and hexadecimal value, leaving out edits that
later ones cover completely. **Load** accepts up to 32,768 edits in 1
MiB and validates the whole file before applying it to current RAM,
recording fresh undo data. Edits are recorded against the game's own
values, so undoing one never leaves part of a widescreen patch behind.
Patches are applied only on request. To inspect changes to executable
code, run **Trace & Re-lift** after patching.

## Inspecting a live guest

Choose **Trace & Re-lift** after a game has unpacked its code. Studio traces
eight frames on a copy of the guest and collects direct and indirect call
targets and possible tail calls. For discs, it also samples up to 40 boot
frames to find early loader transfers. A faulted guest is lifted from the
targets already known. Repeated traces accumulate targets
until you open another guest. Studio rebuilds the coverage map, function
list and split view from the current RAM without advancing the live guest.

For WinCE games, a live trace also collects mapped code, literals and
jump tables under their SH-4 virtual addresses. Studio reads translations on
a private MMU and keeps captured pages when the guest replaces TLB entries.
When the same virtual address changes, the latest capture wins. Native
exports include these pages and the live trace targets. Opening a different
guest clears both.

Choose **PVR2** to pause on the current frame. Select a draw to render
through that row on either CPU or Metal. The step buttons move by one or
ten draws. **All** restores the whole frame. The texture list always covers
the entire frame, even while scrubbing. Select a texture to see its decoded
base level. Stepping a frame refreshes the inspector when new video arrives.
**Code** restores full rendering and stays paused. Play and Theater leave
the inspector.

## HD texture packs

1. Press ⌘ D to pause in **PVR2**. Select a row under **VRAM textures**
   and click **Dump Tex**, or choose **Dump All** for the whole frame.
   Scrubbing to an earlier draw leaves the full list available. The status
   bar reports how many new PNGs were written.
2. Edit or upscale `textures/<game>/<HASH16>.png`. The folder uses the
   same game name as saves and screenshots. The 16 uppercase hexadecimal
   digits match the original texture ID shown in the inspector. Keep the
   filename and alpha channel. Dumping skips bump maps and any hash that
   already has a file, in upper or lower case.
3. Choose **Reload HD** to rescan and redraw the paused viewport. The list
   and preview still show the original VRAM data. The HD count shows how
   many files passed the index checks. Click **HD Tex** in the viewport
   header or use the Theater switch to compare with the originals.

Metal enables replacements by default and scans on game load. Use
`--no-hd-textures` to start with them off or `--hd-textures` to enable
them. The preference survives rewind and quickload. CPU rendering and
direct framebuffer scanout always show the original guest image.

Studio checks up to 8,192 candidate PNGs per game. Each file must be at
most 16 MiB, with both dimensions between 1 and 4096 pixels. Images decode
to RGBA8 on first use. Metal generates the full mip chain at upload so
filtered draws can use 16× AF, whatever mipmap bias the guest left on a
texture without mipmaps. Invalid images and replacements beyond the
256 MiB per-scene GPU budget fall back to the original texture.

Exported native players accept the same flags, including for snapshots.
The terminal player reads `textures/<game>/` in its working directory.
The exported app reads `~/Library/Application Support/Bloodcast/textures/<game>/`,
the same folder used by Studio from Finder. Restart an exported player
after editing the pack. Texture files stay outside the signed bundle.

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

Select **60 FPS patch**, press ⌘ 6 or pass `--fps60-patch` to opt into
verified gameplay timing patches. The switch shows your preference, and
green text shows when the runtime has actually patched the game. Sonic
Adventure USA v1.005 applies the patch during level gameplay. Its opening
sequence and menus keep their original timing. Other games run unchanged.
The separate **FPS cap** control still sets the guest clock and audio
period. Reset, rewind and quickload keep your current patch preference.
The exported native player accepts the same shortcut and flag, and shows
an active patch in its window title.

Studio quickload restores the saved aspect ratio. Rewind and the exported
player's quickload keep the current aspect ratio. In each case the runtime
checks the restored RAM before applying the projection change.

Metal defaults to **Aniso 16×**. It keeps floors and roads sharp at shallow
angles by filtering along the longer axis of each pixel's texture footprint.
Only bilinear and trilinear draws with mipmaps use this filter. Point-sampled
sprites, textures without a mip chain and bump maps keep their original sampling.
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

For two-volume polygons, Metal builds a stencil mask at the receiver's own
depth before drawing the two materials. Opaque and punch-through polygons
use modifier list 1, translucent polygons use list 3. The outside and
inside draws each shade only their side of the mask. Each receiver replays
only the volumes that overlap it on screen. Single-volume shadow
attenuation skips both halves. The PVR2 inspector counts them separately.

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

Press ⌘ P or click the camera in Studio or Theater to save
`screenshots/<game>-f<frame>.png`. The PNG contains just the game pixels,
including the current aspect ratio, resolution scale and any PVR2 draw
limit. With CRT on, Metal saves the final picture at display resolution.
Studio shows the saved path in the status bar and Theater shows a notice.
An existing PNG is never overwritten. If the frame number was already used
for a different picture, such as after a reset, the new one gets a `-2`,
`-3` suffix. The native player accepts ⌘ P as well. Terminal launches use the
working directory and a bundled app uses its own Application Support folder.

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

For multi-disc games, choose **Swap Disc** or press ⇧ ⌘ O in Studio or
Theater. The picker accepts GDI and CHD files. Cancelling or choosing an
invalid image leaves the drive unchanged. To let a game detect the lid,
choose **Open Tray**, keep playing until prompted and then choose **Swap
Disc**. **Close Tray** reinserts the previous disc and leaves the Open field alone.

Changing media keeps CPU state, RAM, VRAM, VMU, save slots and the original
boot executable. The title and both patch indicators follow the mounted
disc. Opening or changing the tray clears rewind history. A quicksave
requires the same disc or open tray it was taken with. Native export still
boots from the original disc.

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

Both targets include `symbols.txt` and place a `// symbol: <name>` comment
above each renamed function in the generated sources. The generated
`fn_<hex_pc>` identifiers stay stable for dispatch and calls.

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

When translation starts during the trace, Studio captures virtual pages in
1 KiB slices, up to 32 MiB of distinct mappings. It samples code at execution
boundaries and reads mapped main RAM at frame boundaries, so short-lived
mappings may be missed. The WinCE player uses the MMU-aware counted
dispatcher and lets the interpreter handle missing code or translation
faults. Flat Katana games keep the original compact dispatcher.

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
