# SH-4 lifting

Load a `bc_core.BinaryImage` into guest RAM before calling
`bc_lift.recover_program(image, ram)?`. The graph snapshots instruction words
from RAM. Block ends and coverage span ends are exclusive. The code byte
total includes reached and unreached executable bytes, excluding recognized
tables and BSS. A delay slot reached independently can belong to two blocks
but counts only once in coverage.

For trace-guided recovery, use
`bc_lift.recover_program_with_seeds(image, ram, bc_lift.parse_seed_file(text))?`.
The entry PC, function symbols and valid extra PCs are installed as roots
before recursive descent. Known function boundaries prevent tail jumps from
pulling a second function into the caller. The optional fourth argument
limits recovered functions to 4,096 by default. Ordinary `recover_program`
retains the original work budget. `format_seed_file` emits sorted, distinct
hexadecimal PCs suitable for the [CLI](../bc_cli/README.md).

For relocated or unpacked code, run the loader first, then call
`bc_lift.recover_from_ram(image, machine.ram, seeds)?`. Recovery borrows the
RAM snapshot for instructions, PC-relative literals and jump tables. It
keeps P0, P1, P2 and P3 virtual PCs distinct, even when their reads share
physical memory. The optional fourth argument caps work in instruction
slots, including block, table and function costs, up to 1,048,576. Coverage
tracks virtual addresses and can include code outside the original image.

Boot the exported program from the original image. An instruction guard
returns control to the interpreter if the loader has yet to install that
code or another overlay has replaced it. A single snapshot can only
specialize one version of each PC.

A BT/S or BF/S whose next word is illegal in a delay slot ends its block
without a slot. Taking it faults, and the untaken path continues at that word
as an ordinary instruction. Other transfers with a missing or illegal slot are
unresolved, and nothing after them is followed.

Switch analysis tracks constants, scaled indices and table loads within a
basic block, plus the delay slot of the range check before it. Entries can be
long, word or byte, with either extension for the narrow ones. It uses object
sizes and recognized unsigned range checks when available, up to 4096
entries. Without a bound it scans up to 256 indexed entries, stopping on
invalid targets or overlapping case code. A range-checked table that stops
early still lists its valid targets but counts as unresolved. A plain
PC-relative literal without an index or table symbol supplies one destination.
Execution always computes the target from live registers and memory.

Images are untrusted. Flat recovery leaves code and tables outside main RAM
unresolved and clamps segment sizes to the address space. Each function
owns a copy of any tail it shares, so image recovery stops after 65,536
slots plus 16 per word of executable data, capped at 1,048,576 slots.
Entries past that point count as unresolved and run in the interpreter.

## WinCE virtual code

With `MMUCR.AT` set, `recover_from_ram` resolves U0/P0 and P3 addresses
through the current UTLB. It uses a private MMU with the current ASID and
privileged access, leaving guest TLBs, caches and counters untouched.
If SV makes a U0 lookup ambiguous in kernel mode, recovery also tries the
current user ASID. P1/P2 main RAM remains directly accessible. Missing,
ambiguous and device mappings end discovery. This path sees only mappings
present at inspection time.

To retain functions across UTLB replacements, capture main RAM bytes at
their guest virtual addresses during tracing. Include literal pools and
jump tables, even if the trace never executes those pages. A region may
cover part of a page or span several pages. Supply virtual entry PCs as
seeds. The optional boot image contributes its segments, entry and symbols.

```blood
let pages = [bc_lift.MappedCodeRegion { vaddr: page_pc, bytes: page_bytes }]
let graph = bc_lift.recover_from_mapped_code(pages, entry_pc, seeds, .Some(image))?
let source = bc_lift.emit_counted_disc_mmu(graph, "game.lifted")
```

Later captures override earlier bytes at the same virtual addresses.
Separate address spaces with different code at one PC need separate
snapshots for full coverage. Guards check the live mapping and opcodes
before execution. The graph retains virtual addresses for dispatch, call
targets, PC-relative loads and coverage.

Choose the emitter when exporting. The existing `emit_compact` and
`emit_counted_disc` stay flat. Use `emit_compact_mmu(graph, module_name)`
for standalone dispatch, pass `true` as the third argument for disc
dispatch, or use `emit_counted_disc_mmu(graph, module_name)` for disc
dispatch with an entry counter. These modules work both during flat boot
and after translation starts. The host must select MMU-aware dispatch
while AT is set and honor `FallbackInterp` at the returned guest PC.

Flat modules refuse every PC outside the main RAM mirrors, since their
guards cannot tell a virtual page from RAM with the same low bits. Code
from `emit_program` and `eval_steps` hands each instruction to the
interpreter once a guest store sets AT.

MMU groups snapshot AT and MD at entry. A local branch can reuse the
last 1 KiB fetch translation because a RAM-only slice cannot change ASID,
SV, MD, AT or the TLB mappings. A nested call can replace an ITLB way or
change LRUI, so a returning caller probes again. Every visit still checks
the live instruction words. A store ends the current opcode guard.

The first successful instruction commits the page's fetch. A branch and
its slot commit together. If a slice begins with a branch across a page
boundary, the branch fetch must leave the ITLB unchanged so the speculative
slot translation stays valid. Untaken BT/S and BF/S retire alone and
their slots have independent dispatch entries.

A translated code tag also proves a unique readable UTLB mapping. A
PC-relative literal on that page uses the same physical base and charges
one UTLB access, including at the URB wrap boundary. Other translated
data accesses use the normal software data tags. Within one block,
repeated R15 accesses to the same 1 KiB page reuse its translation. Each
still checks alignment and write permission and charges URC. An aligned wide FMOV
translates both words together and transfers their raw bits in register
order. P1/P2 main RAM bypasses both TLBs in privileged mode.

Cold tags, protection faults, device accesses, SR loads and TLB writes
go through the interpreter. The emitter adds
continuations after mode changes and common device polling and streaming
patterns so the next dispatch can resume within the original block. During
flat boot, MMU disc dispatch yields directly to the interpreter when the
stack is in operand-cache RAM. That memory belongs to the live bus.

Large MMU traces often mark branch destinations as function roots. The
emitter groups up to 16 neighboring leaders on the same page, including
those roots, to keep local loops together. The entry counter includes
each continuation that retires at least one instruction.

## Running lifted code

- `bc_lift.eval_steps(graph, mut cpu, mut ram, budget)?` uses the same step
  budget as `bc_sh4.run_steps`. A taken delayed transfer includes its slot.
  An untaken delayed conditional reaches the slot on the following step.
- `bc_lift.emit_program(graph, ram, module_name)` accepts a Blood namespace.
  The consuming package needs dependencies on `bc_core`, `bc_sh4` and
  `bc_lift`. The FPSCR hint in `emit_function` affects only disassembly.
- Call `dispatch` again at the resulting PC to follow calls and returns.
  Small programs run local blocks until control leaves the function and
  have no step budget. Use the bounded evaluator for potentially infinite loops.
- Large programs and native disc exports use a balanced dispatch tree and
  compile each distinct block start once, including return continuations.
  Long blocks split at 64 instructions, keeping a delayed transfer and its
  slot together. A group can run up to 64 local blocks per invocation.
  BSR, branches and fallthroughs to known leaders can invoke another
  group directly. JSR and BSRF test up to four recovered call targets
  against the live destination. With none or more, a call whose return
  point is in the same group looks its destination up once and reuses that
  entry while the target repeats. The callee still checks its own PC and
  opcodes. A matching RTS can resume the caller's continuation.
- Straight-line runs of up to 16 instructions keep reused registers and T
  in locals. They are written back before every guard, memory access,
  transfer or helper that may refuse, trap or swap register banks.
- Standalone code from `emit_program` and `eval_steps` accesses devices
  directly. It catches the TMU up to `cpu.cycles` first, like `bc_sh4.step`.
- Each direct call or cross-group jump consumes one of 32 native nesting
  levels. Nested groups and resumed callers share the original cycle and
  poll deadlines. On a depth limit or unexpected return, dispatch resumes
  from the live guest PC. A nested or resumed block that does not fit before
  the poll threshold exits with `Continue`, so the next dispatch still runs
  it natively. The disc host handles guard misses and hardware deadlines
  with a bounded interpreter slice that stops at BIOS stubs.
  `emit_counted_disc` emits the same disc dispatch with a final
  `mut entries: u64` argument. It counts each block that retires at least
  one instruction, including local branches and nested invocations.
- Lifted code advances `cpu.cycles` by one per retired instruction, slots
  included, exactly like `bc_sh4.step`. `cpu.pc` is always the next
  instruction on exit, or the faulting one when a trap propagates.
- Instruction guards detect overlays and modified delay slots. The compact
  emitter uses SH-4 helpers for FIPR and FTRV. Unsupported modes and
  operations return to the interpreter for precise exceptions.

## Compiled fixtures

The tests compile and execute `src/fixture_tests.blood`,
`src/audit_fixture_tests.blood`, `src/compact_fixture_tests.blood`,
`src/direct_fixture_tests.blood`, `src/mmu_fixture_tests.blood` and
`src/cache_{flat,mapped,precise}_tests.blood`, checking each against fresh emitter output. The MMU tests replay retired
prefixes with `bc_sh4.step`, comparing the CPU, RAM, entry counts and
architectural TLB state. After an intentional emitter change regenerate
the fixtures from the workspace root and rerun the tests.

```sh
BC_UPDATE_LIFT_FIXTURE=1 blood test pkg/bc_lift -k 'exactly the emitted'
blood check && blood test && blood lint pkg/bc_lift
```
