# Dreamcast runtime

Add the runtime to the host package alongside `bc_core`. Blood 0.0.19 requires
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
  original horizontal bounds can become visible. A direct framebuffer keeps its
  aspect ratio with side borders.
  Use `m.render_into(mut pixels)` to reuse a vector or `m.framebuffer_png()?`
  for PNG bytes. A scene may fill 512 screens of clipped triangle bounding
  boxes, several times the hardware's rate. Triangles past that are dropped.
  The CPU renderer is deterministic and needs no graphics device.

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

Maple runs inside the core memory write. Channel 2 DMA drains at retirement
because the bus service has no RAM argument. End a lifted block after starting
DMA or before polling it. Hosts stepping the CPU manually can use
`rt.tick(ram, cycles)` to drain DMA and advance timers and raster status.
A Maple descriptor or receive address outside main RAM stops the chain and sets
the illegal-address bit in `SB_ISTERR`. A chain without an end marker fails with
`GuestTrap.HostFault`. Channel 2 DMA from outside main RAM moves no data.
The machine runner also vectors enabled Holly and TMU interrupts into the CPU.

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

This is an instruction-clocked homebrew runtime. It models the two VRAM
aliases with the common offset supplied by `bc_core`. TA output goes to the
host framebuffer. It supports single-volume shadows and submission-order
translucency. Textures may be twiddled, linear, VQ, paletted or mipmapped, and
always sample the top mip level. It does not implement the YUV converter (its
input is discarded), bump maps, linear texture strides, render-to-texture,
dual-volume shading, order-independent transparency, the AICA ARM processor or
its effects DSP.
