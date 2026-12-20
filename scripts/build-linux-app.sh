#!/usr/bin/env bash
set -euo pipefail

echo "1. Building production web bundle..."
npm install
npm run build

APP_DIR="$HOME/.local/share/archpulse"
mkdir -p "$APP_DIR" "$HOME/.local/bin" "$HOME/.local/share/applications"
cp -r dist server.ts package.json "$APP_DIR/"

cat > "$HOME/.local/bin/archpulse-app" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
cd "$HOME/.local/share/archpulse"
NODE_ENV=production npx tsx server.ts >/tmp/archpulse-ui.log 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null || true' EXIT
sleep 1
if command -v chromium >/dev/null 2>&1; then
  chromium --app=http://127.0.0.1:3000 --class=ArchPulse
elif command -v google-chrome-stable >/dev/null 2>&1; then
  google-chrome-stable --app=http://127.0.0.1:3000 --class=ArchPulse
else
  xdg-open http://127.0.0.1:3000
  wait $SERVER_PID
fi
EOF
chmod +x "$HOME/.local/bin/archpulse-app"

cat > "$HOME/.local/share/applications/archpulse.desktop" <<EOF
[Desktop Entry]
Name=ArchPulse
Comment=Arch Linux Desktop Orchestrator, Ollama Bridge & Workspace Hub
Exec=$HOME/.local/bin/archpulse-app
Terminal=false
Type=Application
Categories=System;Utility;
EOF

echo "Installed ArchPulse Linux app to ~/.local/bin/archpulse-app"
