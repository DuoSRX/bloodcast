#!/bin/sh
# Build a local Apple Silicon app with the command-line tools supplied by macOS.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.blood/bin:$PATH"

mkdir -p dist
tmp=$(mktemp -d dist/.studio.XXXXXX)
trap 'rm -rf "$tmp"' EXIT
icons="$tmp/Bloodcast.iconset"
app="$tmp/Bloodcast Studio.app"
contents="$app/Contents"
resources="$contents/Resources"
mkdir -p "$contents/MacOS" "$resources/fixtures" "$icons"

blood build bc_studio.main --release --opt 3 --lto thin -o "$contents/MacOS/Bloodcast Studio"
blood build bc_cli.main --release --opt 3 --lto thin -o "$contents/MacOS/bloodcast"
cp fixtures/kos_demo.elf fixtures/LICENSE-kos_demo "$resources/fixtures/"

# The SVG has a viewBox but no intrinsic pixel size. Rasterize at 1024 first.
sips -s format png -Z 1024 assets/icon.svg --out "$tmp/master.png" >/dev/null
for size in 16 32 128 256 512; do
    double=$((size * 2))
    sips -z "$size" "$size" "$tmp/master.png" --out "$icons/icon_${size}x${size}.png" >/dev/null
    sips -z "$double" "$double" "$tmp/master.png" --out "$icons/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$icons" -o "$resources/Bloodcast.icns"

cat > "$contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
    <key>CFBundleName</key><string>Bloodcast Studio</string>
    <key>CFBundleDisplayName</key><string>Bloodcast Studio</string>
    <key>CFBundleExecutable</key><string>Bloodcast Studio</string>
    <key>CFBundleIdentifier</key><string>org.bloodcast.studio</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleVersion</key><string>1</string>
    <key>CFBundleShortVersionString</key><string>0.2.0</string>
    <key>CFBundleIconFile</key><string>Bloodcast.icns</string>
    <key>NSHighResolutionCapable</key><true/>
    <key>LSMinimumSystemVersion</key><string>13.0</string>
    <key>CFBundleDocumentTypes</key>
    <array>
        <dict>
            <key>CFBundleTypeName</key><string>Dreamcast Disc Image</string>
            <key>CFBundleTypeRole</key><string>Viewer</string>
            <key>LSHandlerRank</key><string>Alternate</string>
            <key>CFBundleTypeExtensions</key><array><string>chd</string><string>gdi</string></array>
        </dict>
        <dict>
            <key>CFBundleTypeName</key><string>Dreamcast Executable</string>
            <key>CFBundleTypeRole</key><string>Viewer</string>
            <key>LSHandlerRank</key><string>Alternate</string>
            <key>CFBundleTypeExtensions</key><array><string>elf</string><string>bin</string></array>
        </dict>
    </array>
</dict>
</plist>
PLIST
plutil -lint "$contents/Info.plist"

# Replace only our bundle. Leave other build products in dist alone.
codesign --force --sign - "$contents/MacOS/bloodcast"
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
target="dist/Bloodcast Studio.app"
rm -rf "$target"
mv "$app" "$target"
codesign --verify --deep --strict "$target"
echo "Built $target"
