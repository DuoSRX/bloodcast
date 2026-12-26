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

Images are untrusted. Code and tables outside main RAM are unresolved, and
segment sizes are clamped to the address space. Each function owns a copy of
any tail it shares, so recovery stops after 65,536 slots plus 16 per word of
executable data, capped at 1,048,576 slots. Entries past that point count as unresolved and run in the
interpreter.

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
  group directly. JSR and BSRF take this path when the function has one
  recovered call target and the live destination matches. A matching RTS
  can resume a local continuation in the caller.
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
`src/audit_fixture_tests.blood`, `src/compact_fixture_tests.blood` and
`src/direct_fixture_tests.blood`, checking each against fresh emitter
output. The last exercises nested calls, return continuations, guard
refusals and entry counts. After an intentional emitter change regenerate
the fixtures from the workspace root and rerun the tests.

```sh
BC_UPDATE_LIFT_FIXTURE=1 blood test pkg/bc_lift -k 'exactly the emitted'
blood check && blood test && blood lint pkg/bc_lift
```
