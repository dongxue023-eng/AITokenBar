#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="/Applications/AITokenBar.app"
NO_LAUNCH=0

for arg in "$@"; do
  case "$arg" in
    --no-launch) NO_LAUNCH=1 ;;
    --help|-h)
      cat <<'EOF'
Usage: ./install.sh [--no-launch]

Builds AITokenBar.swift into /Applications/AITokenBar.app, bundles collector scripts into
Contents/Resources/collector, applies ad-hoc code signing, and launches AITokenBar.
EOF
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 1
      ;;
  esac
done

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Error: AITokenBar only supports macOS (13+)." >&2
  exit 1
fi

NODE_BIN="${AITOKENBAR_NODE:-${LUMEN_NODE:-}}"
if [[ -z "$NODE_BIN" ]]; then
  for cand in "$(command -v node || true)" /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.volta/bin/node"; do
    if [[ -n "$cand" && -x "$cand" ]]; then
      NODE_BIN="$cand"
      break
    fi
  done
fi
if [[ -z "$NODE_BIN" || ! -x "$NODE_BIN" ]]; then
  echo "Error: Node.js >= 22 is required, but no executable node binary was found. Install Node.js 22+ (e.g. 'brew install node@22') or set AITOKENBAR_NODE, then re-run ./install.sh." >&2
  exit 1
fi

NODE_VER="$("$NODE_BIN" -v 2>/dev/null || echo "v0.0.0")"
NODE_MAJOR="$("$NODE_BIN" -p "Number(process.versions.node.split('.')[0])" 2>/dev/null || echo 0)"
if (( NODE_MAJOR < 22 )); then
  echo "Error: Node.js >= 22 is required (found $NODE_VER at $NODE_BIN). Upgrade to Node.js 22+ or set AITOKENBAR_NODE, then re-run ./install.sh." >&2
  exit 1
fi
NODE_BIN="$("$NODE_BIN" -p "process.execPath")"

if ! command -v swiftc >/dev/null 2>&1; then
  echo "Error: swiftc not found. Install Xcode Command Line Tools: xcode-select --install" >&2
  exit 1
fi

if pgrep -x AITokenBar >/dev/null 2>&1; then
  echo "Stopping running AITokenBar..."
  pkill -x AITokenBar || true
  sleep 1
fi

mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources"

cat > "$APP_DIR/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>AITokenBar</string>
  <key>CFBundleDisplayName</key><string>AITokenBar</string>
  <key>CFBundleIdentifier</key><string>local.aitokenbar.app</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleExecutable</key><string>AITokenBar</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
</dict>
</plist>
PLIST

echo "Compiling AITokenBar.swift..."
swiftc -O -framework AppKit -framework QuartzCore -framework UniformTypeIdentifiers "$ROOT_DIR/AITokenBar.swift" -o "$APP_DIR/Contents/MacOS/AITokenBar"

rm -rf "$APP_DIR/Contents/Resources/collector" "$APP_DIR/Contents/Resources/locales"
cp -R "$ROOT_DIR/collector" "$APP_DIR/Contents/Resources/collector"
if [[ -d "$ROOT_DIR/locales" ]]; then
  cp -R "$ROOT_DIR/locales" "$APP_DIR/Contents/Resources/locales"
fi

xattr -cr "$APP_DIR"
codesign --force --deep --sign - "$APP_DIR"

DATA_DIR="$HOME/Library/Application Support/AITokenBar"
mkdir -p "$DATA_DIR"
"$NODE_BIN" -e '
  const fs = require("node:fs");
  const cfgPath = process.argv[1];
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8")); } catch {}
  cfg.nodePath = process.execPath;
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + "\n");
' "$DATA_DIR/config.json"

echo "Installed $APP_DIR (node: $NODE_BIN)"
if (( NO_LAUNCH == 0 )); then
  open "$APP_DIR"
  echo "Launched AITokenBar."
fi
