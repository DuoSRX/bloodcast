# Bloodcast Conventions & Verified Blood 0.0.30 Reference

All code in this repository targets **Blood `0.0.30`** (`~/.blood/bin/blood`).
Do **not** write Rust, Zig, C, or imagined Blood syntax. When in doubt, run `blood guide <topic>` or grep `~/.blood/default/share/skill/{std,pkg}.sig`.

## Toolchain & Verification Commands

`blood` is installed at `~/.blood/bin/blood` (not always on default non-interactive `$PATH`). Always prefix shell commands with:

```sh
export PATH="$HOME/.blood/bin:$PATH"
blood pkg fetch                 # Fetch and verify the dependencies in package.lock
blood check                     # Typecheck & ownership check entire workspace
blood test                      # Run all workspace tests
blood test pkg/bc_sh4           # Run tests for one package
blood test -k "delay_slot"      # Filter tests by substring
blood test --show-output        # Show dbg()/stdout during tests
blood lint                      # Soundness, style & dead-code lints
blood build bc_cli.main -o ./bc_cli
blood build bc_cli.main --target wasm32-unknown-unknown -o ./bloodcast.wasm
```

Every delegated task **must** pass `blood check` and `blood test` (and `blood lint` with zero errors) before reporting done.

## Core Blood 0.0.30 Language Laws (Avoid Hallucinations)

1. **No imports & dot paths only:**
   - Never write `use`, `import`, or `::`. Always write dot paths: `std.f32.from_bits(x)`, `bc_core.CpuState`, `Option.Some(v)`, or contextual `.Some(v)` / `.None`.
   - Start every `.blood` file with `namespace <name>` (no trailing semicolon required; omit semicolons everywhere).
   - Comments are `//` and `///` only (NO `/* ... */` block comments).
   - Reserved keywords include `region` and `recur` — escape as `r#region` if needed as identifiers.

2. **Mutability & Ownership:**
   - `let x = 0u32` is **mutable by default**. Never write `let mut`.
   - Function parameters are **read borrows** by default.
   - Exclusive borrow parameter: `mut x: T` — **must repeat `mut` at call sites** (`step(mut cpu, mut ram)`), except dot-method receivers (`cpu.set_t(true)` passes `mut` automatically).
   - Move parameter: `move x: T` — **must repeat `move` at call sites** (`v.push(move item)`).
   - `.len()` is a method, never `.len`.
   - No `unsafe` anywhere in Bloodcast.

3. **Integer Semantics & SH-4 Wraparound:**
   - Blood **traps** on signed/unsigned integer overflow (`+`, `-`, `*`, unary `-`) and out-of-range shift counts by default!
   - Any function implementing SH-4 wraparound arithmetic, bit shifts, or PC calculations **must** be annotated with `@overflow(wrap)` (which wraps `+ - *` and masks shift counts, while still trapping div-by-zero and `MIN / -1`), OR use explicit `wrapping_add` / `wrapping_sub` / `wrapping_mul`.
   - Always annotate or suffix integer literals (`0u32`, `16u64`, `0x8C01_0000u32`) to avoid `untyped_literal` errors.
   - No `as` casts! Use explicit conversion methods (`x.to_u8()`, `x.to_u16()`, `x.to_u32()`, `x.to_u64()`, `x.to_i32()`, `x.to_i64()`, `x.to_f32()`, `x.to_f64()`).
   - Float bitcasts: `std.f32.from_bits(u)`, `std.f32.to_bits(f)`, `std.f64.from_bits(u)`, `std.f64.to_bits(f)`.

4. **Structs, Enums, Derives & Patterns:**
   - `@derive(Copy, Eq)` — only put `Copy` on structs <= 64 bytes (`large_copy_struct` lint; e.g. `CpuState` is `@derive(Eq)` and uses borrow/`mut`/`.clone()`). Never derive or implement `Clone`, `Discard`, `Storable`, `Portable`, or `Shareable` (they are structural; `.clone()` is built in).
   - Avoid naming public structs ending in `Cfg` (`banned_knob_name` lint — use `Graph` or `Config`).
   - Only attach `@overflow(wrap)` to functions that actually perform wrapping arithmetic (`redundant_overflow_wrap` lint).
   - Only list services in `needs { ... }` that the function actually reaches (`unused_needs` lint).
   - Never drop errors in catch-all arms (`_ => false` triggers `silent_catch`); re-propagate with `_ => ?`.
   - Struct defaults: `pub struct CpuState { pub pc: u32 = 0x8C01_0000u32, ... }`.
   - Enums: `enum E { Unit, Tuple(u32), Rec { a: u32, b: u32 } }`. Match exhaustively with `match x { .Unit => ..., .Tuple(v) => ..., .Rec { a, b } => ... }`.
   - Pattern tests: `if x is .Some(v) { ... }`, `let .Some(v) = x else { return }`.
   - `loop` with state:
     ```blood
     loop (i: u64 = 0u64, acc: u32 = 0u32) {
         if i >= n { break acc }
         continue(i + 1u64, acc + 1u32)
     }
     ```
   - `for i in 0u64..n { ... }`, `for x in xs { ... }` (borrow), `for x in mut xs { ... }` (mutate in place).

5. **Effects (`service` / `layer` / `bundle`) & Failures (`fails` / `fail` / `?`):**
   - Return type precedes `needs` and `fails`:
     ```blood
     pub fn step(mut cpu: bc_core.CpuState, mut ram: bc_core.GuestRam) -> bc_core.StepExit
         needs { bc_core.Bus, bc_core.Pvr, bc_core.Audio, bc_core.Input }
         fails { bc_core.GuestTrap }
     ```
   - Curly braces `{ ... }` for `needs`, `fails`, and `provide`!
   - `fail bc_core.GuestTrap.AlignmentFault { addr, size }` or `fail .AlignmentFault { addr, size }`.
   - Handle failures with `try { expr? } catch { bc_core.GuestTrap.Halt => ..., _ => ? }` or default with `??`.
   - `layer` constructors may capture `view` or `move` values, **never `mut`** (`layer_captures_borrow`). Use `std.sync.Shared<std.sync.Mutex<S>>` for mutable service state in runtime layers, while hot 16 MB guest RAM is passed directly as `mut ram: bc_core.GuestRam`.

6. **Testing & `pkg/verify`:**
   - Put tests in `*_tests.blood` inside `src/`.
   - Tests are roots: omit `fails`, use `?` freely, and wire layers via `provide { bc_core.StubHw } { ... }`.
   - Differential fuzzing with `pkg/verify`:
     ```blood
     test "diff_add" {
         verify.compare(
             verify.TrialOptions { seed: 1u64, trials: 500u64 },
             { mut t => gen_case(mut t) },
             { c => run_lifted(c) },
             { c => run_interp(c) },
         )
     }
     ```

7. **Package Manifests (`package.blood`):**
   - Workspace sibling dependency: `Dep { name: "bc_core", source: .Path { path: "../bc_core" } }`
   - First-party Blood package: `Dep { name: "verify", source: .Blood }` (add to `test_deps` for test-only deps).
   - For `pkg/ui`:
     ```blood
     Dep { name: "ui", source: .Blood, allow_ffi: true, allow_callbacks: ["blood_ui_live_relayout_cb"] }
     Dep { name: "ui.app", source: .Blood, allow_ffi: true }
     ```

## Workspace Architecture Rules

- `pkg/bc_core` owns **all** shared contracts (`CpuState`, `GuestRam`, `GuestTrap`, `Bus`/`Pvr`/`Audio`/`Input` services + `StubHw` bundle, CFG IR, `BinaryImage`, `LiftCoverage`). Do not duplicate these types in downstream packages.
- All SH-4 multi-byte memory accesses in Dreamcast mode are **little-endian** (SH-4 LE).
- `bc_core.mem_read_*` / `bc_core.mem_write_*` fast-path flat 16 MB main RAM (`0x0C00_0000` / `0x8C00_0000` / `0xAC00_0000`) directly on `mut ram: bc_core.GuestRam` and dispatch MMIO/VRAM/TA/Store-Queue addresses through `needs { bc_core.Bus, bc_core.Pvr, bc_core.Audio, bc_core.Input }`.
- Generated `.blood` code from `bc_lift` must be clean, readable, zero-`unsafe` Blood that compiles directly under `blood check`.
