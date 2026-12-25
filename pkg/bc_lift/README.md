# SH-4 lifting

Load a `bc_core.BinaryImage` into guest RAM before calling
`bc_lift.recover_program(image, ram)?`. The graph snapshots instruction words
from RAM. Block ends and coverage span ends are exclusive. The code byte
total includes reached and unreached executable bytes, excluding recognized
tables and BSS. A delay slot reached independently can belong to two blocks
but counts only once in coverage.

Switch analysis tracks constants, scaled indices and table loads within a
basic block. It uses object sizes and recognized unsigned range checks when
available. Without a bound it scans up to 256 indexed entries, stopping on
invalid targets or overlapping case code. A plain PC-relative literal
without an index or table symbol supplies one destination. Execution always
computes the target from live registers and memory.

## Running lifted code

- `bc_lift.eval_steps(graph, mut cpu, mut ram, budget)?` uses the same step
  budget as `bc_sh4.run_steps`. A taken delayed transfer includes its slot.
  An untaken delayed conditional reaches the slot on the following step.
- `bc_lift.emit_program(graph, ram, module_name)` accepts a Blood namespace.
  The consuming package needs dependencies on `bc_core`, `bc_sh4` and
  `bc_lift`. The FPSCR hint in `emit_function` affects only disassembly.
- Generated `dispatch` runs local blocks until control leaves the function.
  Call it again at the resulting PC to follow calls and returns. Unknown
  entries, including mid-function continuations, step the interpreter.
  Generated functions have no step budget. Use the bounded evaluator when
  guest code might loop indefinitely.
- Instruction guards detect overlays and modified delay slots. Some system
  and floating-point operations, including FIPR and FTRV, use the public
  interpreter step to preserve hardware-specific arithmetic and exceptions.

## Compiled fixture

The tests compile and execute `src/fixture_tests.blood` and check its contents
against fresh emitter output. After an intentional emitter change regenerate
it from the workspace root and rerun the tests.

```sh
BC_UPDATE_LIFT_FIXTURE=1 blood test pkg/bc_lift -k 'compiled fixture'
blood check && blood test && blood lint pkg/bc_lift
```
