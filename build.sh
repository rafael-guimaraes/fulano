#!/bin/zsh
set -euo pipefail
cd "${0:A:h}"
app="build/Fulano.app"
rm -rf build
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" build/icon.iconset
[[ -d node_modules ]] || npm ci
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macosx14.0" native/main.swift -o "$app/Contents/MacOS/Fulano"
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macosx14.0" native/tools.swift -o fulano-tools
swift native/icon.swift build/icon.iconset
iconutil -c icns build/icon.iconset -o "$app/Contents/Resources/icon.icns"
cp -R server.mjs risk.mjs documents.mjs skills.mjs fulano-tools skills package.json web node_modules "$app/Contents/Resources/"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Fulano</string>
<key>CFBundleIdentifier</key><string>local.fulano.desktop</string>
<key>CFBundleName</key><string>Fulano</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.1.0</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSMicrophoneUsageDescription</key><string>Para você conversar com o Fulano por voz.</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
codesign --force --deep --sign - "$app"
echo "$app"
