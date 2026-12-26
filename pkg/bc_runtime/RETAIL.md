# Retail disc checks

## Original US releases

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

The standalone checks cover all 12 titles across 13 discs, including both
Resident Evil 2 discs. The CLI and Studio exports used Blood 0.0.23 and
`sh build.sh` (`--release --opt 3 --lto thin`). Sonic Adventure used GDI
and the other 12 discs used CHD. Static counts come from `bloodcast inspect`.
[CLI exports](../bc_cli/README.md#exporting-unpacked-or-relocated-code)
used `--trace-frames 600 --press-start 80` without extra seeds. The second
function count is the full graph recovered from live RAM or, for WinCE,
from the boot image and captured mappings. It includes virtual entry points.

The generated CLI player ran `--frames 600 --press-start 80` from boot with
direct calls and again with `--interpret`. FPS is the median of three
wall-clock runs per engine, including process startup, disc access and audio
mixing. The Sega Rally 2 timings from Wave 1B include saving the last PNG.
All other rows used alternating engine order and separate PNG captures.
Entries and cycles count only work retired by lifted code.
The SHA-256 column shows the first 12 hex digits of the matching frame-600
PNGs. Every pair passed both a full digest comparison and a byte comparison.

| Game | Static → live/mapped functions | Lifted block entries | Lifted cycles | Lifted FPS | Interpreter FPS | PNG SHA-256 | Signed app |
| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| Metropolis Street Racer Rev A | 555 → 1,603 | 101,740,479 | 873,817,842 | 198.7 | 151.0 | `13690a13a0a3` | Pass |
| Jet Grind Radio | 895 → 1,632 | 21,666,617 | 111,577,098 | 448.5 | 408.5 | `5fbd76be7634` | Pass |
| Shenmue Disc 1 | 1 → 1,883 | 47,416,133 | 186,380,120 | 466.3 | 382.3 | `b6c0fc69122d` | Pass |
| Marvel vs. Capcom 2 | 618 → 1,256 | 47,794,849 | 266,446,879 | 130.3 | 125.8 | `f5c000dd2df7` | Pass |
| Sega Rally 2 | 1 → 9,511 | 225,086,621 | 1,011,512,745 | 32.97 | 31.99 | `3405b8aa9253` | Pass |
| Sonic Adventure | 1,235 → 2,248 | 37,234,539 | 354,157,465 | 391.6 | 317.0 | `5cd835c35dfe` | Pass |
| Crazy Taxi | 1 → 1,109 | 126,354,360 | 515,706,622 | 328.9 | 229.0 | `23c3029f1216` | Pass |
| Power Stone | 3 → 1,766 | 48,364,571 | 283,525,461 | 551.2 | 411.1 | `f07136c49500` | Pass |
| Soulcalibur | 636 → 1,291 | 16,614,894 | 115,221,354 | 554.1 | 504.0 | `2f021e17f988` | Pass |
| Rez (Japan) | 1,200 → 2,045 | 1,069,233 | 2,684,916 | 147.62 | 136.92 | `e55047b51730` | Pass |
| Ikaruga (Japan) | 906 → 1,248 | 710,050 | 1,830,306 | 147.04 | 148.16 | `498c3c239f04` | Pass |
| Resident Evil 2 (Disc 1) | 1 → 11,652 | 150,008,018 | 762,538,832 | 35.77 | 35.51 | `908ac6412cef` | Pass |
| Resident Evil 2 (Disc 2) | 1 → 11,655 | 149,436,383 | 759,733,036 | 36.37 | 35.92 | `41de19103155` | Pass |

The four new benchmarks ran one at a time on a shared host. Rez varied from
141.11 to 154.19 FPS lifted and 98.22 to 153.00 FPS interpreted. The
overlap makes a consistent speedup hard to establish from these three pairs.

Each Resident Evil 2 trace captured 668 mapped pages. Disc 1 recovered
11,167 virtual entries and Disc 2 recovered 11,169. Dispatches that began
at a translated PC accounted for 731,727,260 and 728,907,131 lifted cycles,
respectively. Those cycles are included in the totals above.

Separate copies of the CLI players saved a PNG after every frame. All
2,400 pairs for Rez, Ikaruga and both Resident Evil 2 discs matched byte
for byte and by SHA-256. The original sweep also matched all 3,000 pairs
for MSR, Jet Grind Radio, Shenmue, Marvel vs. Capcom 2 and Sega Rally 2.

Each [Studio export](../bc_studio/README.md) used an ad hoc signature and passed
`codesign --verify --deep --strict` before and after launch. The executable
in `Contents/MacOS` ran from outside the project with a
fresh VMU and `--cpu-render --snapshot 600 frame.png`. Its PNG, cycles,
BIOS calls and sector counts matched a second run with `--interpret`.
Studio uses full frame periods and no Start pulse for these snapshots.
The CLI can end a frame upon presentation, so comparisons are within each
player. Both require the original disc at the path in `disc.path`.
Studio gives both Resident Evil 2 projects the same name. Move the first
export before generating the second to keep their disc paths separate.

Shenmue starts with one statically visible function. With the unpacked
program in RAM the trace recovered 1,883 functions, and the exported
player ran 22% faster than its interpreter over this boot sequence.

## WinCE boot and race loading

With the [MMU-aware dispatcher](../bc_lift/README.md#wince-virtual-code)
in `1650cf5`, Sega Rally 2 continued to execute lifted blocks after
translation began. The 600-frame trace captured 693 mapped pages and
9,007 virtual entries. The same export matched the interpreter's PNG at
both frame counts in separate runs from boot. For dispatches starting at
a translated PC with `MMUCR.AT` set, mapped coverage estimates the share
of active cycles retired by lifted code. Idle skips are excluded.

| Sega Rally 2 frames | Mapped lifted cycles | Estimated mapped coverage | Lifted FPS | Interpreter FPS | PNG SHA-256 |
| ---: | ---: | ---: | ---: | ---: | --- |
| 600 | 611,806,160 | 93.66% | 32.97 | 31.99 | `3405b8aa9253` |
| 1,200 | 1,430,356,919 | 93.1% | 56.04 | 50.50 | `37930bad7726` |

- The native exporters pack the kernel, its 2,048-byte header and the
  32 KiB bootstrap into identical `guest.bin` files. Describing the bootstrap
  at `0xAC008000` puts the uncached entry inside its executable segment for
  static lifting. Its physical address and bytes are unchanged.
- In the original flat export, both CLI engines first showed `MMUCR.AT`
  set at the end of frame 89, at PC `0x8C02D068`. All 40,988,181 lifted
  cycles had retired by then. That player used the SH-4 interpreter's
  software TLB through frame 600.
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

## Gameplay timing and render targets

Blood 0.0.23 release runs used the nine US revisions in the first table,
with a fresh in-memory VMU and the standard retail test inputs. The test
now reports the number of STARTRENDER writes with bit 24 of FB_W_SOF1 set.
Crazy Taxi issued three such passes in 2,100 periods, starting at period
1,479. The other eight standard runs issued none. Longer checks also
reported zero for the following scenes.

| Disc | Coverage |
| --- | --- |
| Metropolis Street Racer Rev A | Profile creation, Fiat Barchetta, night challenge at Fisherman's Wharf with the lap timer running |
| Sega Rally 2 | 2,200 periods through Desert SS1 at 125 mph |
| Shenmue Disc 1 | 33,500 periods through the notebook |

These runs cover the normal display path in those scenes. They do not
establish whether mirrors or other effects use RTT elsewhere. Synthetic
TA tests check the destination bytes for all seven formats, immediate
texture sampling, GPU upload invalidation and display preservation.

### Sonic Adventure USA V1.005

The [timing pair reported for another revision](https://assemblergames-archive.com/thread-50471-page-30.html#pid784387)
suggested looking for two values eight bytes apart. In this US revision,
the menu used 1/1 and the opening movie used 2/1. The Chaos 0 fight used
2/2 at RAM offsets `0x754EBC` and `0x754EC4`. Boot initialization also
used 2/2 briefly. The profile requires game mode 4, checks the SH-4
instructions and address literals in the setter at `0x8C051760`, and
matches the boot segment CRC32 of 4138261225 before changing either word.

From a checkpoint at period 8,040, the unmodified game issued 300 display
renders in 600 periods. Changing both words to 1 produced 599, including
the first interval already underway. In both runs the HUD timer reached
seven seconds at the same endpoint, and the game continued responding
to jump input with nonzero stereo PCM. With the guarded patch enabled
from boot, the same window contained 600 renders. The comparison counts
display renders separately from VBlank and RTT. It tests this encounter,
without claiming frame-identical physics or audio across a playthrough.

```sh
BC_RETAIL_FPS60="/path/to/Sonic Adventure v1.005.gdi" BLOOD_NO_VERDICT_CACHE=1 \
  blood test --release --timeout 650 --show-output pkg/bc_runtime -k "retail Sonic 60 FPS"
```

Jet Grind Radio USA, MSR Rev A and Shenmue Disc 1 have no verified
timing profile. Their observed gameplay or in-engine sequences ran near
30 display renders per guest second. The published MSR demo timing
addresses did not match the retail RAM values. No single-word speed
override is enabled for any title.

### Headless regression check

Three interleaved pairs of native release CLI runs compared the current
runtime with `723ede3`, using `--interp --press-start 80`, default timing
and no screenshot or enhancement. The rates are median host loop iterations
per wall-clock second. The CLI may end an iteration at a present or VBlank,
so these figures measure emulator throughput separately from game cadence.

| Disc | Iterations | Base | Updated |
| --- | ---: | ---: | ---: |
| Sonic Adventure | 1,200 | 158.95 | 160.18 |
| Sega Rally 2 | 600 | 32.62 | 33.16 |

Both changes were within the variation on a shared host. Neither boot
sequence showed a consistent slowdown.

## Rez, Ikaruga and Resident Evil 2

Blood 0.0.23 native release runs used the interpreter, the original 4:3
viewport, CHDs and a newly formatted A1. Each period ran 3,333,334 cycles
and drained 800 stereo frames. The [retail test](src/retail_tests.blood)
starts from boot. All four runs reached gameplay with translation enabled,
finite mixer samples and nonzero PCM during the final second. None halted
or trapped. The longer observations below used in-memory cards and local
checkpoints. LCD gives the first nonuniform 48×32 image. RTT counts texture
passes through the end of the scripted run.

| Disc | Revision | Test periods | RTT | LCD | Inspected gameplay |
| --- | --- | ---: | ---: | ---: | --- |
| Rez Japan | HDR-0178 V1.003 | 2,600 | 434 | 30 | Area 1, targeting and firing at flying enemies |
| Ikaruga Japan | T38706M V1.002 | 3,300 | 0 | 43 | Normal, Chapter 01, polarity changes and bullet waves through 4,700 |
| Resident Evil 2 USA Disc 1 | T1205N V1.001 | 3,600 | 0 | 146 | Leon moving among zombies near the burning wreck through 4,500 |
| Resident Evil 2 USA Disc 2 | T1205N V1.001 | 3,600 | 0 | 146 | Claire crossing to the camera by the ARUKAS storefront through 4,400 |

The nine original retail checks also passed. Crazy Taxi issued three
texture renders. The other eight issued none in those test windows.

### Rez and the ROM font

At period 4, the call through `0x8C0000B4` entered `0x8C001008` with
`r1 = 1`, `r7 = 0` and PR `0x8C02E728`. The old handler returned
`0x00100000` on every attempt. The caller tested r0 and retried on
nonzero. At this point r4 held that address, r5 was `0x8C4C64E0` and
r6 was 1. [ROMFONT_LOCK](https://mc.pp.se/dc/syscalls.html) takes no
buffer. It selects the function with r1 and returns zero on acquisition
or −1 when busy. The mutex lives after the stub's delay slot and travels
with RAM in a snapshot.

The subsequent font reads in both Japanese games need an address outside
the translated user area. ROMFONT_ADDRESS returns the uncached P2 pointer
[`0xA0100020`](https://github.com/flyinghead/flycast/blob/master/core/reios/reios.cpp).
The HLE still supplies blank ROM glyphs. Rez rendered its save confirmation,
logos, title animation, Play menu and Area 1 selection. The HUD and targeting
reticle stayed visible through the explosions. The VMU displayed the Rez logo.

### PVR2 and WinCE observations

Ikaruga showed Game Start at period 800, difficulty selection at 1,000
and combat by 2,000. The VMU changed from the 斑鳩 logo to a live chain
counter. At 3,300 the scene had 5,781 triangles, including 662 autosorted
translucent triangles and 28 modifier triangles. No receiver had the shadow
bit set in that capture. The PNGs exercised CPU triangle sorting. Per-pixel
OIT and modifier shadow behavior have separate synthetic tests in the web
and runtime suites.

Both WinCE discs accepted Start, Down to Original Game, then Start to
confirm Normal. The eye on the VMU gave way to handgun ammunition and
health. At period 3,300 each character appeared against the burning street.
The inspected PNGs showed zombies passing in front of Leon and Claire
moving behind foreground cars. The guest submitted presorted translucent
geometry with depth writes. Most triangles used the always-pass comparison,
so submission order also matters for these scenes.

No new projection or timing profile is enabled. Rez had multiple possible
scales in live RAM without a verified camera signature. The disabled
[Ikaruga entry](https://github.com/flyinghead/flycast/blob/master/core/cheats.cpp)
at offset `0xC0CFA0` changed between gameplay captures. Ikaruga uses a
vertical playfield, and RE2 relies on alignment with authored backgrounds.

### Live Disc 1 to Disc 2 changes

The swap test runs Disc 1 for 600 periods, pauses the game and calls the
installed BIOS vectors. It compares the CPU, main RAM, VRAM, A1 storage
and LCD across eject and insertion. An open-tray read returned NOT READY
(2). After `swap_disc_path`, the same request returned UNIT ATTENTION (6).
Neither read touched the destination. GDROM_INIT followed by GETTOC2
returned Disc 2's high-density track positions and lead-out. Two sectors
at FAD 45150 matched a separate read of Disc 2. Each guest resumed after
the probe. This exercises live drive changes outside a story-driven disc
prompt.

| Set | IP.BIN numbers | Disc 1 CRC32 | Disc 2 CRC32 |
| --- | --- | --- | --- |
| Shenmue USA V1.003 | 1/4 → 2/4 | `79af8eea` | `1a3ca23d` |
| Resident Evil 2 USA V1.001 | 1/2 → 2/2 | `dedde59b` | `bd4ec94c` |

Both sets rejected cross-disc snapshots in both directions. A BCSS v4
snapshot taken before acknowledging the change restored on Disc 2.
Numbered sets use the first 256 IP.BIN bytes, including the disc number,
product, version and title. For an unnumbered IP.BIN, the checksum covers
the full first boot sector and the ISO volume descriptor at session offset
16 when readable. The synthetic test holds the TOC and fixed header
constant and varies each of those blocks independently. Images identical
in all sampled bytes can still match. Explicit GD-ROM1/1 media and legacy
states without a checksum retain layout-only matching.

Run this once for each pair of images.

```sh
BC_RETAIL_DISC="/path/to/Disc 1.chd" BC_RETAIL_DISC2="/path/to/Disc 2.chd" \
  BLOOD_NO_VERDICT_CACHE=1 blood test --release --timeout 650 --show-output \
  pkg/bc_runtime -k "retail live disc swap"
```
