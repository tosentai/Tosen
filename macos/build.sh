#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p .build
CACHE="${SWIFT_MODULECACHE_PATH:-$PWD/.build/modules}"
mkdir -p "$CACHE"
common=(-swift-version 5 -module-cache-path "$CACHE")
if [[ ${1:-} == "test" ]]; then
    files=()
    for f in Sources/*.swift; do
        if [[ "$f" != Sources/main.swift ]]; then files+=("$f"); fi
    done
    xcrun swiftc "${common[@]}" -target "$(uname -m)-apple-macosx13.0" "${files[@]}" Tests/main.swift -o .build/tests
    .build/tests
    exit
fi
OUT="$PWD/.build/Tosen.app"
mkdir -p "$OUT/Contents/MacOS" "$OUT/Contents/Resources"
plutil -lint Info.plist
cp Info.plist "$OUT/Contents/"
cp Tools/tosen.svg "$OUT/Contents/Resources/TosenMark.svg"
xcrun swiftc "${common[@]}" Tools/Icon.swift -o .build/icons
.build/icons .build/Tosen.iconset
cp .build/Tosen.icns "$OUT/Contents/Resources/"
for architecture in arm64 x86_64; do
    echo "Building Tosen for $architecture"
    xcrun swiftc "${common[@]}" -O -whole-module-optimization -target "$architecture-apple-macosx13.0" -module-name Tosen Sources/*.swift -o ".build/Tosen-$architecture"
done
xcrun lipo -create .build/Tosen-arm64 .build/Tosen-x86_64 -output "$OUT/Contents/MacOS/Tosen"
codesign --force --sign "${IDENTITY:--}" --options runtime --timestamp=none "$OUT"
codesign --verify --deep --strict --verbose=2 "$OUT"
xcrun lipo -archs "$OUT/Contents/MacOS/Tosen"
echo "$OUT"
