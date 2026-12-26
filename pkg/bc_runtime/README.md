# Dreamcast runtime

Add the runtime to the host package alongside `bc_core`. Blood 0.0.23 requires
the filesystem capability on the dependency because the first-party `audio`
package declares it. Rendering, mixing and loading from memory perform no
filesystem calls.

```blood
Dep { name: "bc_runtime", source: .Path { path: "../bc_runtime" }, caps: [.Fs] }
```

## Running a guest

```blood
let m = bc_runtime.DreamcastMachine.new()
defer m.release()
m.load_binary(binary)?
m.set_pad(0u8, bc_core.PadState { buttons: 0xFFFBu16 })
let exit = m.step_frame(3333334u64)?
let pixels = m.framebuffer_rgba()
let size = bc_runtime.frame_size(m.enhancements)
let console = m.scif_output()
let samples = m.mix_audio_frames(48000u64 / m.frame_hz())
```

- Supply a `bc_core.BinaryImage` or call `m.load_bytes(name, bytes)?` for ELF
  or plain raw binaries. Loading resets CPU, RAM and devices and preserves pad
  inputs and enhancement settings.
- Ports are numbered 0 through 3. Buttons are active-low. The serial log
  retains the last 64 KiB and decodes invalid UTF-8 with replacement characters.
- `step_frame` returns the last `bc_core.StepExit` at a present, VBlank,
  halt, trap or cycle limit. A delayed instruction includes its slot. A lifted
  block may finish past the budget. Execution advances the guest clock without
  sleeping. The host schedules presentation using `frame_hz()` and drains the
  48 kHz interleaved stereo mixer according to elapsed time. One call mixes at
  most `MAX_MIX_FRAMES` (a minute), so size playback from `buf.frames()`.
- A guest that sleeps with a raster or timer interrupt enabled idles until it
  fires, across `step_frame` calls if needed. `.Halt` means nothing can wake it.
- Set `m.enhancements` live. RGBA8 rows are tightly packed from the top left.
  Widescreen centers the 640×480 coordinate space in 854×480 before scaling
  by 1, 2 or 4. Any other `res_scale` renders at 1. Geometry outside the
  original horizontal bounds can become visible. Full-screen tile clips
  expand to the viewport. Partial clips keep their centered coordinates.
  A direct framebuffer keeps its aspect ratio with side borders.
  Use `m.render_into(mut pixels)` to reuse a vector or `m.framebuffer_png()?`
  for PNG bytes. A scene may fill 512 screens of clipped triangle bounding
  boxes, several times the hardware's rate. Triangles past that are dropped.
  The CPU renderer is deterministic and needs no graphics device.

## Booting a disc

Use a host with `std.sys.Fs` and pass a GDI or CHD path. The reader fetches
the IP.BIN header, ISO9660 directory records and boot executable using
positional reads. The machine keeps the track layout for later BIOS requests.
A reset through `load_binary` keeps the disc mounted and clears pending
transfers and counters.

```blood
let disc = bc_runtime.GdromDisc.open(path)?
let image = disc.boot_image()?
m.load_binary(image)?
m.attach_disc(.Some(move disc))
let exit = m.step_disc_frame(3333334u64)?
```

Read the mounted IP.BIN with `m.game_id()` and `m.game_title()`. Both return
empty strings when the information is unavailable. Use
`m.set_widescreen(enabled)` for an immediate change while paused. Changes
through `m.enhancements.widescreen_16_9` take effect at the next step.
`m.widescreen_patch_name()` identifies a matched retail executable.
`m.widescreen_patch_active()` becomes true once the guest initializes every
expected word. The [retail compatibility notes](RETAIL.md) list the tested
US and Japanese revisions. The profiles use targets from the
[Flycast widescreen table](https://github.com/flyinghead/flycast/blob/master/core/cheats.cpp)
with checks against the loaded executable and live RAM. These games pack the wider
camera into the original viewport, so the renderer stretches that viewport
and may also scale HUD elements. A renderer cannot reconstruct geometry a
game omitted. Other revisions use the universal viewport expansion alone.

### Gameplay timing

Call `m.set_fps60_patch(true)` to opt into verified game timing changes.
`m.fps60_patch_name()` returns the profile for the mounted product, version
and boot executable CRC, or an empty string. `m.fps60_patch_active()` reports
whether the live RAM checks passed and the patch is applied. Setting this
option leaves the guest clock, audio rate and host `frame_hz()` unchanged.

Sonic Adventure USA V1.005 is the only verified profile. It checks the
level mode, SH-4 setter instructions, literal addresses and both 30 Hz
timing words. It changes both the frame interval and simulation step.
The opening sequence uses a different timing pair and keeps its original
cadence. Disable with `m.set_fps60_patch(false)` to restore the words.
The [retail results](RETAIL.md#gameplay-timing-and-render-targets) describe
the tested scene and how to repeat the comparison.

### Changing media

For a running game, call `m.open_disc_tray()` to eject the disc, fail
the command in flight and stop CD audio. Its caller sees NOT READY, or
UNIT ATTENTION after a direct swap. A finished command keeps its result,
and the lid stays open across `load_binary`. `m.disc_tray_open()` then returns true.
Both BIOS drive status paths report 6 (open). Media commands complete
with NOT READY (2). Initializing the drive while open leaves the lid open.

```blood
m.open_disc_tray()
// Continue stepping until the game asks for the next disc.
m.swap_disc_path(next_path)?
```

`m.swap_disc(move disc)` accepts an already opened `GdromDisc`. Both swap
methods close the tray, update `game_id()` and `disc_title()`, and recheck
patch selection against the running executable. A path error leaves the
drive as it was. The guest keeps running with its CPU, memory, audio and
VMU intact. Until the guest initializes the replacement, media commands
report UNIT ATTENTION (6). Command 24 or a BIOS drive initialization
acknowledges the change. Subsequent TOC and sector requests use the new
medium. Use `attach_disc` for a mount that needs no change notification.

If the image is already loaded, call `m.attach_disc_path(path)?`. The existing
`m.attach_gdi(path)?` accepts either extension. For a differential CHD, use
`m.attach_chd(path, parent_path)?` with its standalone parent. Eject with
`m.attach_disc(.None)`. Use `step_disc_frame_with` for a lifted dispatcher.
The filesystem-free `step_frame` and `step_frame_with` are suitable for Wasm
and embedded images. A guest sector read through either returns a drive error.

The loader accepts cooked 2048-byte and raw 2352-byte Mode 1 and Mode 2
data tracks. A contiguous file can span data tracks. `disc.read(fad, count)?`
returns 2048 bytes per sector, with FAD equal to LBA plus 150. Requests that
cross an audio track, hit a short sector or exceed guest RAM capacity fail.

MAME CHD v5 images use 2448-byte frames and CHGD, CHT2 or CHTR track
metadata. The reader checks the compressed map and each decoded hunk by
CRC-16. It supports uncompressed images, CD Deflate, LZMA and FLAC, and
their single-stream variants. It keeps up to 48 decoded hunks within 1 MiB.
Disc images are limited to 700,000 frames and 64 frames per hunk. The MIL-CD
boot path uses the last data session and descrambles raw executables with
a Dreamcast IP.BIN. CHD metadata omits the 11,400-frame gap before that
session, so the reader restores it when the ISO extents were mastered with
it. CHT2 and CHTR images report a CD-ROM XA with a single TOC area. GD-ROM
boots use the first high-density data track.

Direct Katana boot starts with VBR and R15 at `0x8C00F400`. For flagged
WinCE GD-ROMs the loader runs the disc's IP.BIN through its uncached entry
at `0xAC008300`, with the kernel at `0x8C010000` and its header at
`0x8CE01000`. The 32 KiB bootstrap leaves the low BIOS vectors intact.
Images starting at or above `0x8C010000` that leave low RAM free receive
BIOS vectors for SYSINFO, ROMFONT, FLASHROM, GD-ROM and SYSTEM. Only the
installed trap instructions inside those stubs invoke the host services.
The HLE uses synthetic settings, volatile flash and blank font and icon data.
The drive handles command and transfer status, DMA and PIO reads, TOCs,
sessions and subcode. CD audio plays from raw 2352-byte
tracks at 75 sectors per second, with silence for pregaps missing from the
dump.

## VMU and snapshots

Port 0 holds a VMU in slot A1 with storage, LCD and clock. Load and save its
128 KiB flash image with `load_vmu_file` and `save_vmu_file`, and write it
when `vmu_dirty()`. LCD updates leave the flash dirty flag alone. Poll
`m.vmu_lcd_revision()` for changes, including reset and state restore.
`m.vmu_lcd_active()` indicates whether a complete bitmap has arrived.
`m.vmu_lcd_pixels()` returns 1,536 bytes in display order, 48 per row,
starting at the top left. One means dark and zero means off.
`m.vmu_lcd_raw()` returns the original 192 Maple bytes.

`save_state` captures the whole machine except the disc, which must have the
same track layout on `load_state`. A refused state leaves the machine alone.
Loading a state with a different memory card marks the card dirty, since it
no longer matches the host's file. BCSS v2 added the MMU, TLBs, VMU
LCD and VMU clock offset. V1 snapshots still load with reset defaults for
those fields. BCSS v3 added the projection of the scene on screen, which a
v2 snapshot takes from its game's patch. States with reserved TLB or MMUCR
bits are refused. Saved RAM contains original projection and timing words.
The machine checks the signatures again on restore. BCSS v4 extends v3
with tray and media-change status, the 60 FPS setting, the RTT counter,
the display clear color and secondary TA attributes, including partial
strips. Machines without extended state still write v3. An open-tray
snapshot requires an ejected drive. A closed-tray snapshot needs the
corresponding disc mounted before restore. Numbered disc sets and
unnumbered boot images also record a [media checksum](RETAIL.md#live-disc-1-to-disc-2-changes).
Older states with no checksum still match by layout.

`m.bios_calls` and `m.sectors_read` report guest activity since load.
`m.presented` distinguishes a present or VBlank from a short cycle slice.
Enable optional diagnostics with `m.rt.enable_trace()` and drain them with
`m.rt.take_trace()` after each frame.

To repeat the retail checks, set `BC_RETAIL_DISC` to one of the 13
[verified disc images](RETAIL.md). The test uses a new in-memory card, checks audio
and LCD activity, and verifies the Sonic Adventure main save's allocation
chain and checksum. Allow several minutes for WinCE or Marvel vs. Capcom 2.

```sh
BC_RETAIL_DISC="/path/to/disc.chd" BLOOD_NO_VERDICT_CACHE=1 \
  blood test --release --timeout 650 pkg/bc_runtime -k "retail VMU"
```

## Lifted blocks and hardware services

A lifted callback updates PC and cycles and returns `bc_core.StepExit`.
Return `.FallbackInterp { pc }` to interpret one instruction. Blood 0.0.19
supports static bundles. `bc_runtime.LiveHw` groups the four services for
`needs`. Bind the four constructors to the callback's runtime when the lifted
dispatcher accesses hardware.

```blood
let exit = m.step_frame_with(budget, { mut cpu, mut ram, rt =>
    provide {
        bc_runtime.Bus.Live(rt), bc_runtime.Pvr.Live(rt),
        bc_runtime.Audio.Live(rt), bc_runtime.Input.Live(rt)
    } {
        lifted.dispatch(mut cpu, mut ram)?
    }
})?
```

When `m.ram.mmu.enabled()` is true, the default dispatchers use the SH-4
interpreter. An MMU-aware host can opt in with
`m.step_disc_frame_lifted_mmu(budget, dispatch, full_period)?`. It takes
the same callback and optional `full_period` argument as
`step_disc_frame_lifted`. The callback must honor translation, permissions
and TLB side effects. Return `.FallbackInterp { pc }` at the first
unexecuted instruction on a translation miss. The interpreter retries it
and delivers the guest exception. Both entry points keep delay slots and
BIOS vector handling in the runtime.

The interpreter batches instructions up to the hardware deadline
using verified 1 KiB slices of main RAM. A cold page, a device access or
an instruction that could change translation ends the batch before the
ordinary interpreter step. Cached data accesses advance URC. A fetch
advances it only on an ITLB miss, and still updates the four-way ITLB and
LRUI. Software tags are local to the machine and absent from BCSS.
Guest register and array writes invalidate them automatically. Host code
that edits TLB entries directly must call `m.ram.mmu.invalidate_cache()`.

CPU translation faults enter the guest handler at VBR + 0x400 for misses
or VBR + 0x100 for other faults.
A TLB multiple hit resets the CPU to 0xA0000000 as on hardware. No boot ROM
is mapped there, so the next step reports a trap.
DMA and host memory helpers use physical addresses. The HLE BIOS resolves
small, physically contiguous CPU buffers and leaves DMA addresses untouched.
GD command and transfer packets can span discontiguous virtual memory
mappings. The BIOS reads all required bytes before accepting the request.
With translation enabled, streamed PIO callbacks run from EXEC_SERVER and
can resume a transfer after the kernel fills a missing page.

Software-triggered Maple runs inside the core memory write. Hardware
triggering polls at VBlank-out when MDTSEL and MDEN are enabled. MSYS bit
12 holds off another poll until a write of 1 to MSHTCL. Other DMA requests drain at
instruction retirement in the machine runner. End a lifted block after
starting DMA or before polling it. The four auto-request SH-4 channels
transfer up to one 16 MiB RAM traversal per request. G2 targets AICA wave
memory. Unbacked expansion addresses raise an error. Hosts stepping the CPU
manually can use `rt.tick(ram, cycles)` for channel 2 submissions, timers
and raster status. Transfers that write main RAM require the machine runner.
A Maple descriptor or receive address outside main RAM stops the chain and sets
the illegal-address bit in `SB_ISTERR`. A chain without an end marker signals
an error and software-triggered DMA also reports `GuestTrap.HostFault`.
Channel 2 DMA from outside main RAM moves no data. The machine runner vectors
enabled Holly and TMU interrupts into the CPU. Horizontal blank interrupts
use the selected raster line in mode 0, every `line_comp_val` lines from the
top of the field in mode 1 or every line in mode 2. A G2 channel ignores a
start request while its enable register is clear.

## Inspecting PVR2 frames

### Render to texture

At STARTRENDER, bit 24 of `FB_W_SOF1` selects a texture target, as in
[Flycast's render dispatch](https://github.com/flyinghead/flycast/blob/master/core/hw/pvr/Renderer_if.cpp#L534).
Normal double buffering may alternate write and scanout addresses, and
the two sizes may differ. Neither condition triggers a texture pass.
`m.pvr_rtt_count()` counts flagged starts. Hardware tracing records the
write, clip, scaler and scanout registers under `rtt`.

An offscreen pass runs synchronously at guest resolution, leaving the
display list, translucent order and projection in place. The pass fires
render completion without a host presentation. Feedback samples see the
old VRAM until the pass finishes. The next draw reads the new bytes, and
GPU extraction hashes the affected texture data again. As with other
VRAM writes, re-extracting a scene that samples that memory can change
the sampled pixels.

Clip endpoints are inclusive. Row pitch uses eight-byte units, with tight
packing for a zero stride. The pack modes are KRGB1555, RGB565, ARGB4444,
thresholded ARGB1555, RGB888, KRGB8888 and ARGB8888. The start address
counts 32-bit words. The surround has the alpha of the background plane
when its TSP enables it. Writes stop at the row and VRAM boundaries. All
passes between two VBlanks share one scene's fill limit. Past it, a pass
still completes and raises its interrupt without drawing. The texture path does not emulate output
dithering or video field scaling.

### Draw inspection

`m.extract_gpu_scene()` returns draw calls in ISP order. To inspect the first
`n` calls, use `m.extract_gpu_scene_limited(n)` or render the same prefix on
the CPU with `m.render_calls_into(n, mut pixels)`. Consecutive compatible triangles with
the same material form one call. Zero calls show the background. Direct
framebuffer scanout has no calls and always returns the complete picture.

`GpuScene.translucent_autosort` records the sort mode at STARTRENDER.
Hosts can sort translucent fragments per pixel when it is true. When false,
preserve the submitted order. In type 2 region arrays, the first region with
a translucent list selects the mode. Other arrays use ISP_FEED_CFG bit 0.

### Modifier volumes

A shadow-enabled two-volume polygon produces an adjacent pair of calls
in the usual `GpuVertex` format. Both describe identical positions and
reciprocal depth. Each has its own UVs, colors, TSP, TCW, texture index,
mipmap settings and blend factors. `GpuDrawCall.stencil_mode` selects the
modifier comparison.

| Value | Coverage |
| --- | --- |
| 0 | Ordinary draw or modifier geometry |
| 1 | Outside, accumulated modifier bit clear |
| 2 | Inside, accumulated modifier bit set |

Build the modifier mask from list 1 for opaque and punch-through draws,
and list 3 for translucent draws. These lists follow their receivers in
the exported ISP order, so a stencil host needs a prepass or a deferred
resolve. Test coverage at the receiver's depth before blending or writing
depth. Only one half contributes per sample. Keep the pair at the same
position in the autosort or OIT order. Do not apply the single-volume
shadow multiplier to either half. Flat receivers at the same depth can
share one pair. Separate depths retain their original triangle order.
Debugger limits count each half as a call.

The software path bins modifier crossings by pixel for dual-volume
scenes. It bounds storage to 16 crossings per pixel on average, at most
8,388,608 per worker, and inspects up to 256 crossings per sample.
Single-volume receivers retain the `FPU_SHAD_SCALE` attenuation path.

### Texture and pipeline fields

Bits 31:29 of `GpuDrawCall.isp` hold the depth comparison in effect. For
punch-through and autosorted translucent calls this is always greater or
equal, whatever the guest wrote. Bits 14:13 of `tsp` hold the filter in
effect: trilinear textures without mipmaps are point sampled.

`GpuTexture.rgba` holds the top level. `mip_levels` holds tightly packed
RGBA8 buffers from half size through 1×1. All levels count toward the
128 MiB texture budget and the content ID. Multiply the screen-space texel
footprint D by `GpuDrawCall.mip_d_adjust / 4.0` before selecting a level.
The level is `floor(log2(D))`, at least zero, and `part = D / 2^level - 1`,
or zero when D is below one. Filter 2 (trilinear pass A) samples that level
and multiplies the final color and alpha, after fog, by `1 - part`. Filter 3
(pass B) samples the next level and multiplies by `part`. The guest adds the
two passes. Without these weights the surface is twice as bright.
Punch-through calls always use a single level at full weight.

When `is_bump` is true, the texture contains bytes `(S, R, 0, 255)`.
Angles are bytes in steps of 1/256, except that 255 means 256. For a byte
`x = 255 * sample`, use `turn(x) = (x + max(0, x - 254)) / 256`. Elevation is
`turn(S) * π/2`, azimuth is `turn(R) * 2π` and the light is at `turn(Q) * 2π`.
The intensity is `clamp(K1 + K2 sin(S) + K3 cos(S) cos(R - Q), 0, 1)`. The third vertex supplies K1, K2, K3 and Q
in the offset ARGB channels for the whole triangle. Use white RGB and
the computed intensity as texture alpha. Ignore-texture-alpha has no effect
on it, and the parameters take part neither in offset addition nor in vertex
fog. See the [Dreamcast System
Architecture manual](https://segaretro.org/images/7/78/DreamcastDevBoxSystemArchitecture.pdf#page=118)
for the bump equations and [mip offsets](https://segaretro.org/images/7/78/DreamcastDevBoxSystemArchitecture.pdf#page=148).

## WebGPU

`PVR2_WGSL_SOURCE` exposes `vs_main` and `fs_main`. `pvr_pipeline(translucent)`
describes the pipeline. `create_pvr_pipeline(translucent)?` creates a linear
pipeline on the supplied `gpu.Gpu` service. Destroy it on that device.
The 36-byte vertex stride holds three float32 position components (guest x,
y and reciprocal depth), two UV components and four RGBA components.
Group 0 binds a four-float uniform (logical width, depth normalization,
alpha cutoff, padding), decoded texture and sampler at slots 0, 1 and 2.
Use a white texel for untextured geometry. The host owns device creation,
bindings and submission. Hosts can also upload the CPU framebuffer directly.

## Scope

This is an instruction-clocked runtime. It models the two VRAM
aliases with the common offset supplied by `bc_core`. TA output goes to the
host framebuffer or a texture in VRAM. The software renderer supports
both modifier modes and two accumulation buffers for translucent blending. One region selects submission order
or back-to-front sorting for the frame. Sorting by the farthest vertex is
exact for flat layers and approximate for intersecting surfaces.
Twiddled, VQ and paletted textures support complete mip chains. The CPU
selects one level using perspective-correct UV derivatives, then uses
point or bilinear filtering within it. Trilinear passes blend two adjacent
levels. Linear textures use level zero.
The YUV converter writes planar 4:2:0 input
to linear UYVY textures. Linear textures support programmable row stride.

Texture super-sampling and per-pixel order-independent transparency are
outside the CPU renderer's scope.

## AICA audio

The sound CPU starts in reset. Clearing bit 0 at SH-4 address `0x00702C00`
starts the uploaded ARM program at address zero in SVC mode. The ARM7DI
interpreter executes 32-bit ARM instructions. It budgets 68 instructions per
44.1 kHz sample, an approximation of throughput with shared wave RAM. The
three timers run on the sample clock. Interrupts reach the ARM through FIQ
and the SH-4 through Holly. The uploaded driver owns its mailbox and stream
reports even if the host never drains the mixer. The old Katana mailbox
simulation requires explicit activation while reset is asserted.

The 64 slots support signed PCM16, signed PCM8 and Yamaha ADPCM, loop
predictors, pitch, amplitude envelopes, the direct stereo send and the
128-step effects DSP. Filter envelopes, LFO and Thumb instructions are outside this
model. The mixer applies a stereo limiter and converts 44.1 kHz to 48 kHz
with linear interpolation. Its queue retains the newest 8192 stereo frames.
An underrun while the ARM is running produces silence for the missing
frames. With the ARM held in reset, clients that program the slots directly
can also pull samples without running a guest.

For fixed-period disc playback at 60 Hz, run
`m.step_disc_frame(3333334u64, true)?` and drain `m.mix_audio_frames(800u64)`
once per period. At 120 Hz use 1666667 cycles and 400 samples per channel.
When stopping early for presentation, size audio requests from elapsed guest
cycles. Calling the mixer never executes ARM instructions.
