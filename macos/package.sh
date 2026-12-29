#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
./build.sh
app="$PWD/.build/Tosen.app"
version=$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")
work=$(mktemp -d "$PWD/.build/dmg.XXXXXX")
trap 'rm -rf "$work"' EXIT
disk="$work/disk"
mkdir -p "$disk"
ditto --norsrc --noextattr --noacl "$app" "$disk/Tosen.app"
codesign --verify --strict --deep --all-architectures "$disk/Tosen.app"
ln -s /Applications "$disk/Applications"
cp "$app/Contents/Resources/Tosen.icns" "$disk/.VolumeIcon.icns"
SetFile -a C "$disk" || echo "Using the standard volume icon"
python3 Tools/finder_layout.py "$disk/.DS_Store"

# Create the HFS+ image without mounting a writable volume.
hdiutil makehybrid -hfs -hfs-openfolder "$disk" -hfs-volume-name Tosen -o "$work/raw.dmg" "$disk"
python3 Tools/clean_finder_metadata.py "$work/raw.dmg" "$disk/Tosen.app"
hdiutil convert "$work/raw.dmg" -format UDZO -o "$work/Tosen.dmg"
hdiutil verify "$work/Tosen.dmg"
mv "$work/Tosen.dmg" ".build/Tosen-$version.dmg"
printf 'Built .build/Tosen-%s.dmg\n' "$version"
