#!/bin/sh
# From the workspace root, reproduce both standalone builds in a fresh directory.
set -eu
export PATH="$HOME/.blood/bin:$PATH"
if ! command -v wasm-ld >/dev/null && [ -z "${BLOOD_WASM_LD:-}" ] && command -v rustc >/dev/null; then
    host=$(rustc -vV | sed -n 's/^host: //p')
    candidate="$(rustc --print sysroot)/lib/rustlib/$host/bin/gcc-ld/wasm-ld"
    if [ -x "$candidate" ]; then export BLOOD_WASM_LD="$candidate"; fi
fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cli="$tmp/bloodcast"
elf=fixtures/kos_demo.elf
blood build bc_cli.main -o "$cli"
# Exercise native firmware reset, including the command-line size diagnostics.
node --input-type=module - "$tmp" <<'JS'
import {firmware} from './pkg/bc_cli/verify_guest.mjs';
import {writeFileSync} from 'node:fs';
writeFileSync(process.argv[2] + '/dc_boot.bin', firmware());
writeFileSync(process.argv[2] + '/dc_flash.bin', Buffer.alloc(131072, 87));
JS
test "$("$cli" run --bios "$tmp/dc_boot.bin" --flash "$tmp/dc_flash.bin")" = W
if "$cli" run --bios "$tmp/dc_flash.bin" 2> "$tmp/bios-error"; then exit 1; else test $? = 2; fi
grep -q 'Expected 2097152 bytes' "$tmp/bios-error"
echo 'Native BIOS reset, flash read and invalid ROM rejection passed'
"$cli" make-demo -o "$tmp/rebuilt.elf"
cmp "$elf" "$tmp/rebuilt.elf"
file "$elf"
"$cli" inspect "$elf"
"$cli" disasm "$elf" --fn render_frame > "$tmp/scene.txt"
grep 'fsca' "$tmp/scene.txt"
"$cli" lift "$elf" --module game.lifted -o "$tmp/guest.blood"
"$cli" export-native "$elf" -o "$tmp/native"
"$cli" export-wasm "$elf" -o "$tmp/wasm"
cmp "$tmp/guest.blood" "$tmp/native/src/lifted.blood"
cmp "$tmp/guest.blood" "$tmp/wasm/src/lifted.blood"
(cd "$tmp/native" && blood check && blood lint && blood build game.main -o game)
file "$tmp/native/game"
"$cli" run "$elf" --interp --png "$tmp/reference.png"
"$cli" run "$elf" --lifted --png "$tmp/lifted.png"
cmp "$tmp/reference.png" "$tmp/lifted.png"
"$tmp/native/game" --png "$tmp/frame.png" > "$tmp/serial"
grep -x 'Bloodcast KOS Demo Ready' "$tmp/serial"
cmp "$tmp/reference.png" "$tmp/frame.png"
cmp fixtures/kos_demo_frame.png "$tmp/frame.png"
"$tmp/native/game" --pad right,a --png "$tmp/pad.png"
"$cli" run "$elf" --pad right,a --png "$tmp/pad-ref.png"
cmp "$tmp/pad-ref.png" "$tmp/pad.png"
if cmp -s "$tmp/frame.png" "$tmp/pad.png"; then
    echo 'Maple input did not change the frame' >&2
    exit 1
fi
# Print whether GBR is zero, then the TMU ticks spent in a RAM-only loop.
# Compiled hosts must agree with `run` on boot registers and device time.
clock() {
    printf '\022\000\010\040\051\002\060\162\010\321\040\041\010\321\001\340\024\200\023\124'
    printf '\074\343\020\103\375\213\023\125\130\064\060\340\114\060\002\321\000\041'
    printf "$1"
    printf '\011\000\011\000\014\000\350\377\000\000\330\377'
}
clock '\033\000' > "$tmp/clock.bin"
test "$("$cli" run "$tmp/clock.bin")" = 07
"$cli" export-native "$tmp/clock.bin" --trace-frames 1 -o "$tmp/clock"
(cd "$tmp/clock" && blood check && blood lint && blood build game.main -o game)
test "$("$tmp/clock/game")" = 07
# End in TRAPA #42 instead, on a disc whose path was edited by hand. The
# host must still open it, and report the serial log before the trap.
clock '\052\303' > "$tmp/trap.bin"
dd if=/dev/zero of="$tmp/track.bin" bs=2048 count=20 2> /dev/null
printf '1\n1 0 4 2048 track.bin 0\n' > "$tmp/a \"\$b\" c.gdi"
"$cli" export-native "$tmp/trap.bin" --gdi "$tmp/a \"\$b\" c.gdi" -o "$tmp/disc"
echo >> "$tmp/disc/disc.path"
(cd "$tmp/disc" && blood check && blood lint && sh build.sh)
for engine in --lifted --interp --interpret; do
    if (cd "$tmp/disc" && ./game "$engine" > "$tmp/serial" 2> "$tmp/log"); then exit 1; else test $? = 2; fi
    test "$(cat "$tmp/serial")" = 07
    grep -x 'Guest trap 42' "$tmp/log"
    grep '1 frames, ' "$tmp/log"
done
# A self-linked foreign declaration would evade the Wasm import check.
if grep -En 'extern service|std\.(ffi|Unsafe)|@c_fn' "$tmp"/wasm/src/*.blood; then
    echo 'Unexpected foreign or unchecked interface in generated guest' >&2
    exit 1
fi
(cd "$tmp/wasm" && blood check && blood lint && blood build game --target wasm32-unknown-unknown --emit cdylib -o web/game.wasm)
for script in "$tmp"/wasm/web/*.js; do node --check "$script"; done
node pkg/bc_cli/verify.mjs "$tmp/wasm/web/game.wasm"
# Compile and render WGSL on a real device when Chrome is installed.
if [ -z "${CHROME:-}" ]; then
    for candidate in "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" google-chrome chromium chromium-browser; do
        if command -v "$candidate" >/dev/null; then CHROME="$candidate"; break; fi
    done
fi
if [ -n "${BC_SKIP_CHROME:-}" ]; then
    echo 'BC_SKIP_CHROME set, skipping headless Chrome WebGPU pixel tests' >&2
elif [ -n "${CHROME:-}" ]; then
    CHROME="$CHROME" node pkg/bc_cli/verify_web.mjs "$tmp/wasm/web"
else
    echo 'Chrome not found, skipping WebGPU pixel tests (set CHROME to enable)' >&2
fi
