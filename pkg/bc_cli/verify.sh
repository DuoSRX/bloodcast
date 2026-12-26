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
(cd "$tmp/native" && blood check && blood build game.main -o game)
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
(cd "$tmp/wasm" && blood check && blood build game --target wasm32-unknown-unknown --emit cdylib -o web/game.wasm)
node --check "$tmp/wasm/web/boot.js"
node --check "$tmp/wasm/web/display.js"
node pkg/bc_cli/verify.mjs "$tmp/wasm/web/game.wasm"
# Optional: WebGPU scenes and page behavior in a real browser.
if [ -n "${CHROME:-}" ]; then node pkg/bc_cli/verify_web.mjs "$tmp/wasm/web"; fi
