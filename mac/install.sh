#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MAC_DIR="$ROOT/mac"
APP_SRC="$MAC_DIR/build/Palette Mac.app"
HOST_SRC="$MAC_DIR/build/palette-native-host"
APP_DST="$HOME/Applications/Palette Mac.app"
HOST_DST="$HOME/Library/Application Support/PaletteMac/palette-native-host"
MANIFEST_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
MANIFEST="$MANIFEST_DIR/com.palette.mac.json"
AGENT="$HOME/Library/LaunchAgents/com.palette.mac.plist"
EXT_ID="gpkenbflgjchcangmageddgoegcioill"

echo "Building Palette Mac…"
make -C "$MAC_DIR"

mkdir -p "$HOME/Applications" "$HOME/Library/Application Support/PaletteMac" "$MANIFEST_DIR" "$HOME/Library/LaunchAgents"

echo "Installing app and native host…"
rm -rf "$APP_DST"
cp -R "$APP_SRC" "$APP_DST"
codesign --force --deep --sign - --identifier com.palette.mac "$APP_DST"
cp "$HOST_SRC" "$HOST_DST"
chmod +x "$HOST_DST"

cat > "$MANIFEST" <<EOF
{
  "name": "com.palette.mac",
  "description": "Palette Mac window slots",
  "path": "$HOST_DST",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXT_ID/"]
}
EOF

cat > "$AGENT" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.palette.mac</string>
  <key>ProgramArguments</key>
  <array>
    <string>$APP_DST/Contents/MacOS/PaletteMac</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/com.palette.mac" >/dev/null 2>&1 || true
sleep 0.5
if ! launchctl bootstrap "gui/$(id -u)" "$AGENT"; then
  sleep 1
  launchctl bootstrap "gui/$(id -u)" "$AGENT"
fi
launchctl kickstart -k "gui/$(id -u)/com.palette.mac"

echo
echo "Palette Mac is installed."
echo "1. In System Settings, remove Palette Mac from Device Control, add it again, and turn it on."
echo "2. Reload the Palette extension at chrome://extensions so the pinned ID is $EXT_ID."
echo "3. Open Palette settings by clicking the Palette toolbar icon. The Mac helper should show Ready."
