# US retail disc checks

These checks used the native release build with Blood 0.0.19, a fresh in-memory
A1 and a 60 Hz controller script. Each frame ran a full 3,333,334-cycle period
and drained 800 stereo frames. The table records the farthest inspected scenes.
LCD is the first frame with a new, nonuniform 48×32 image. All nine discs
produced nonzero PCM. These are gameplay and boot checks, without a full
playthrough or a comparison against a recording from hardware.

| Game | Revision | Frames | Observed scene | LCD | Verified profile |
| --- | --- | ---: | --- | ---: | --- |
| Sega Rally 2 | MK-51019 V1.003 | 2,200 | Arcade, Desert SS1, Peugeot 206 at 125 mph | 219 | No |
| Metropolis Street Racer Rev A | MK-51012 V1.010 | 13,627 | Night time trial, throttle and lap timer active | 128 | Yes |
| Jet Grind Radio | MK-51058 V1.005 | 4,200 | Skating tutorial with countdown | 107 | Yes |
| Shenmue Disc 1 | MK-51059 V1.003 | 33,500 | Notebook, bedroom movement and hallway conversation | 93 | Yes |
| Marvel vs. Capcom 2 | T1212N V1.001 | 18,000 | Character select and active match | 52 | Yes |
| Sonic Adventure | MK-51000 V1.005 | 2,100 | Opening city scene, valid A1 save | 69 | Yes |
| Crazy Taxi | MK-51035 V1.004 | 2,100 | Driving with countdown | 174 | Yes |
| Power Stone | T1201N V1.001 | 2,100 | Arena fight | 65 | Yes |
| Soulcalibur | T1401N V1.000 | 2,100 | Kilik vs. Astaroth | 63 | Yes |

The [optional retail test](README.md#vmu-and-snapshots) checks all nine
revisions individually. It covers MSR through the profile menus, Shenmue
through the opening sequence and Sega Rally 2 through car selection.
The longer runs used checkpoints, directional input to create an MSR
profile and select a car, and the right trigger in both racing games.
In Shenmue, B closed the notebook at frame 32,001. Directional input and
A moved the player to the door and started a conversation in the hallway.
The Sonic check follows the ten-block FAT chain and recomputes the VMS CRC.

In three paired 1,200-frame headless runs, median Sonic throughput was
195.8 frames/s versus 197.5 at the base commit. These measurements include
mixing and exclude PNG capture. Other disc checks ran concurrently.

## Standalone native exports on Apple M4 Max

All nine US discs above were re-exported with Blood 0.0.23 and built with
`sh build.sh` (`--release --opt 3 --lto thin`). Sonic Adventure used GDI
and the other eight used CHD. Static counts come from `bloodcast inspect`.
[CLI exports](../bc_cli/README.md#exporting-unpacked-or-relocated-code)
used `--trace-frames 600 --press-start 80` without extra seeds. The live
counts describe the recovered graph at the end of that specific trace.

The generated CLI player ran `--frames 600 --press-start 80` from boot with
direct calls and again with `--interpret`. FPS is the median of three
wall-clock runs per engine, alternating which ran first in each pair. Runs
include process startup, disc access and audio mixing. PNG captures ran
separately. Entries and cycles count only work retired by lifted code.
The SHA-256 column shows the first 12 hex digits of the matching frame-600
PNGs. Every pair passed both a full digest comparison and a byte comparison.

| Game | Static → live functions | Lifted block entries | Lifted cycles | Lifted FPS | Interpreter FPS | PNG SHA-256 | Signed app |
| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| Metropolis Street Racer Rev A | 555 → 1,603 | 101,740,479 | 873,817,842 | 198.7 | 151.0 | `13690a13a0a3` | Pass |
| Jet Grind Radio | 895 → 1,632 | 21,666,617 | 111,577,098 | 448.5 | 408.5 | `5fbd76be7634` | Pass |
| Shenmue Disc 1 | 1 → 1,883 | 47,416,133 | 186,380,120 | 466.3 | 382.3 | `b6c0fc69122d` | Pass |
| Marvel vs. Capcom 2 | 618 → 1,256 | 47,794,849 | 266,446,879 | 130.3 | 125.8 | `f5c000dd2df7` | Pass |
| Sega Rally 2 | 1 → 171 | 40,318,665 | 40,988,181 | 33.6 | 37.1 | `3405b8aa9253` | Pass |
| Sonic Adventure | 1,235 → 2,248 | 37,234,539 | 354,157,465 | 391.6 | 317.0 | `5cd835c35dfe` | Pass |
| Crazy Taxi | 1 → 1,109 | 126,354,360 | 515,706,622 | 328.9 | 229.0 | `23c3029f1216` | Pass |
| Power Stone | 3 → 1,766 | 48,364,571 | 283,525,461 | 551.2 | 411.1 | `f07136c49500` | Pass |
| Soulcalibur | 636 → 1,291 | 16,614,894 | 115,221,354 | 554.1 | 504.0 | `2f021e17f988` | Pass |

For MSR, Jet Grind Radio, Shenmue, Marvel vs. Capcom 2 and Sega Rally 2,
separate copies of the CLI hosts also saved a PNG after each frame. All
3,000 pairs matched byte for byte and by SHA-256.

Each ad hoc signed [Studio export](../bc_studio/README.md) passed
`codesign --verify --deep --strict` before and after launch. The executable
in `Contents/MacOS` ran from outside the project with a
fresh VMU and `--cpu-render --snapshot 600 frame.png`. Its PNG, cycles,
BIOS calls and sector counts matched a second run with `--interpret`.
Studio uses full frame periods and no Start pulse for these snapshots.
The CLI can end a frame upon presentation, so comparisons are within each
player. Both require the original disc at the path in `disc.path`.

Shenmue starts with one statically visible function. With the unpacked
program in RAM the trace recovered 1,883 functions, and the exported
player ran 22% faster than its interpreter over this boot sequence.

## WinCE boot and race loading

- The native exporters pack the kernel, its 2,048-byte header and the
  32 KiB bootstrap into identical `guest.bin` files. Describing the bootstrap
  at `0xAC008000` puts the uncached entry inside its executable segment for
  static lifting. Its physical address and bytes are unchanged.
- Both CLI engines first showed `MMUCR.AT` set at the end of frame 89,
  at PC `0x8C02D068`. All 40,988,181 lifted cycles had retired by then.
  The runtime bypassed direct calls while translation was enabled and
  used the SH-4 interpreter's software TLB through frame 600. The lifted
  player was 9.3% slower on this boot sequence.
- On this disc the final peripheral digit at IP.BIN offset `0x3E` is `1`.
  Offset `0x37` is a space. The loader additionally checks the GD media and
  the `0WINCEOS.BIN` name. The [BIOS handoff](https://github.com/flyinghead/flycast/blob/master/core/reios/reios.cpp)
  enters the uncached alias of the bootstrap at `0xAC008300`. The kernel
  starts one sector into the file. The first sector goes to `0x8CE01000`.
- The bootstrap uses the SH-4 operand cache as stack RAM. The kernel polls
  the controller through [hardware-triggered Maple](https://github.com/flyinghead/flycast/blob/master/core/hw/maple/maple_if.cpp)
  and waits on a [horizontal blank interrupt](https://github.com/flyinghead/flycast/blob/master/core/hw/pvr/spg.cpp)
  at scanline 520. Bloodcast models the interrupt at the line boundary.
  The helmet appeared by frame 300, the Sega logo by 400, the title by 600
  and the Arcade menu by 800.
- At frame 993 the car selector builds a double by clearing FR3 and loading
  the high word into FR2 while FPSCR.PR is set. The [SH-4 manual](https://www.renesas.com/en/document/mas/sh-4-software-manual)
  only specifies single-precision FLDI. The decoder follows [MAME's word-load behavior](https://github.com/mamedev/mame/blob/master/src/devices/cpu/sh/sh4.cpp)
  for this otherwise unspecified mode.
- At frame 1,417 the directory request for `DES_SS1` began at virtual
  `0x0C1BEFF8`. Two words lived at physical `0x0CE9FFF8`, the third at
  `0x0CD3B000`. Gathering the command before submission restored the read
  of FAD 45183 and let the game load the track. The race countdown rendered
  at frame 1,500. The car reached 36 mph at 1,700 and 64 mph at 1,800.

### Software TLB comparison

Blood 0.0.23 ARM64 release builds ran the same headless playback from
boot, including audio mixing and excluding PNG and snapshot capture.
Sega Rally 2 used the optional retail test's inputs with full right
trigger from frame 1,300. Sonic Adventure used three interleaved pairs
of 1,200-frame runs with the same Start and A pulses and no projection
patch. The table gives cumulative frames per second and the Sonic median.

| Game | Frames | Base `dd214b4` | MMU fast path |
| --- | ---: | ---: | ---: |
| Sega Rally 2 | 600 | 4.72 | 26.54 |
| Sega Rally 2 | 2,200 | 3.63 | 34.64 |
| Sonic Adventure | 1,200 | 183.53 | 186.19 |

The host was shared, so timings varied with load. The earlier 4.1 frames/s
measurement included periodic captures over 2,000 frames. The new comparison
used a single uninterrupted Rally run per build. Both the PVR2 images and
complete BCSS v3 snapshots matched byte for byte at frames 600, 1,500,
1,800 and 2,200. VMU artwork appeared at frame 219 and the Peugeot reached
125 mph at frame 2,200.

Retiring devices after each instruction accounted for about a third of
early boot samples in the baseline. In a six-second sample near frame 300,
UTLB/ITLB lookup and page-mask selection accounted for over 40% of samples.
The title sequence repeatedly visits more than four code pages. Its loop
writes to RAM, so the interpreter continues to execute it even when the
registers repeat.

The disabled US candidate in the [widescreen table](https://github.com/flyinghead/flycast/blob/master/core/cheats.cpp)
pointed to instructions in live RAM, so Sega Rally 2 has no projection patch.

## MSR and projection checks

At frame 87, PC `0x8C04A7AA` stores to `VBR - 0x1040 + 0x200`. The second
disc bootstrap loads `0x8C00F400` into VBR at `0xAC00E0A4`. Modeling that
handoff moves the write to `0x8C00E5C0`. Its former target `0x8BFFF1C0`
remains unmapped. A later sound initialization write to `0xBC60E73C` lands
in reserved physical Area 7. The runtime models those unspecified locations
as unimplemented on-chip registers with zero reads and no storage, isolated
from both main RAM and the implemented registers.

The [GD-ROM stream request](https://github.com/flyinghead/flycast/blob/master/core/reios/gdrom_hle.cpp)
takes a sector and count. MSR left a code pointer in the following stack word.
Copying data there overwrote executing code. The transfer now waits for a
separate destination request and the interrupt handler receives its callback
once when acknowledging completion.

The four new profiles were checked against live RAM and paired 640×480 and
854×480 renders. Each waits for the complete signature, including all seven
words in the Marvel vs. Capcom 2 match overlay. The wider view exposes extra
scenery. Some 2D overlays and HUD elements also widen, and game-side culling
can still omit objects at the edges.
