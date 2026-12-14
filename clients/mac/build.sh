#!/bin/sh
set -eu
cd "$(dirname "$0")"
APP="../../dist/最强英语自习室.app/Contents"
mkdir -p "$APP/MacOS" "$APP/Resources"
cp TitleRegions.js "$APP/Resources/"
cat > "$APP/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>StudyRoom</string>
  <key>CFBundleIdentifier</key><string>io.github.cyber-sain.strongest-english-study</string>
  <key>CFBundleName</key><string>最强英语自习室</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>录制英语跟读和口语练习。</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
EOF
xcrun clang -arch arm64 -mmacosx-version-min=13.0 -fblocks -fno-objc-arc -O2 \
  -framework Cocoa -framework WebKit main.m -o "$APP/MacOS/StudyRoom"
printf '%s\n' "Built $APP"
