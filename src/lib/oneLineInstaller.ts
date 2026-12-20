import { generateArchDaemonPython, generateSystemdService } from './archAgentTemplate';
import { buildSshKeySetupCommands, buildSshTunnelCommand } from './bridgeProtocol';

export interface ArchInstallOptions {
  pairingToken: string;
  allowElevated: boolean;
  transportMode: 'ssh-tunnel' | 'wss-tls';
  publicKey?: string;
}

export interface PhoneInstallOptions {
  sshUser: string;
  archHost: string;
  sshPort: number;
  identityFile?: string;
  includeOllamaForward: boolean;
}

export function sanitizeShellIdentifier(value: string, fallback: string): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9._@-]/g, '').replace(/^-+/, '');
  return cleaned || fallback;
}

export function sanitizePairingToken(value: string): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned.length >= 8 ? cleaned : 'archpulse-change-me-token';
}

export function sanitizeHost(value: string, fallback = '100.84.12.9'): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9._:-]/g, '').replace(/^-+/, '');
  return cleaned || fallback;
}

export function sanitizePort(port: number): number {
  if (!Number.isFinite(port)) return 22;
  const n = Math.trunc(port);
  return n >= 1 && n <= 65535 ? n : 22;
}

export function sanitizeSshPublicKey(pubKey?: string): string | null {
  if (!pubKey) return null;
  const trimmed = pubKey.trim();
  if (/^ssh-ed25519\s+[A-Za-z0-9+/=]+(\s+[A-Za-z0-9._@-]+)?$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function generateArchInstallScript(opts: ArchInstallOptions): string {
  const token = sanitizePairingToken(opts.pairingToken);
  const daemonCode = generateArchDaemonPython({
    listenHost: opts.transportMode === 'ssh-tunnel' ? '127.0.0.1' : '0.0.0.0',
    listenPort: 8765,
    ollamaUrl: 'http://127.0.0.1:11434',
    pairingToken: token,
    allowElevated: opts.allowElevated,
    transportMode: opts.transportMode,
  });
  const systemdUnit = generateSystemdService(token);
  const safePub = sanitizeSshPublicKey(opts.publicKey);

  const sshSection = safePub
    ? `echo "4/5 Authorizing phone Ed25519 SSH key..."
mkdir -p ~/.ssh && chmod 700 ~/.ssh
touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys
grep -qxF '${safePub}' ~/.ssh/authorized_keys || echo '${safePub}' >> ~/.ssh/authorized_keys
`
    : `echo "4/5 Preparing ~/.ssh directory for phone keys..."
mkdir -p ~/.ssh && chmod 700 ~/.ssh
touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys
`;

  return `#!/usr/bin/env bash
set -euo pipefail

echo "=== ArchPulse Desktop 1-Line Installer ==="
echo "1/5 Installing Arch dependencies (python, websockets, lm_sensors, ydotool, openssh)..."
sudo pacman -S --needed --noconfirm python python-websockets lm_sensors ydotool openssh

echo "2/5 Enabling OpenSSH & user ydotool uinput daemon..."
sudo systemctl enable --now sshd || true
systemctl --user enable --now ydotool || true

echo "3/5 Installing ArchPulse daemon & systemd user unit..."
mkdir -p ~/.local/bin ~/.config/systemd/user
cat << 'ARCHPULSE_DAEMON_EOF' > ~/.local/bin/archpulse_daemon.py
${daemonCode}
ARCHPULSE_DAEMON_EOF
chmod 755 ~/.local/bin/archpulse_daemon.py

cat << 'ARCHPULSE_SERVICE_EOF' > ~/.config/systemd/user/archpulse.service
${systemdUnit}
ARCHPULSE_SERVICE_EOF

${sshSection}
echo "5/5 Starting ArchPulse encrypted bridge service..."
systemctl --user daemon-reload
systemctl --user enable --now archpulse.service
systemctl --user restart archpulse.service

echo ""
echo "ArchPulse Desktop Bridge is LIVE!"
echo "Service status: $(systemctl --user is-active archpulse.service)"
echo "Listening: ${opts.transportMode === 'ssh-tunnel' ? '127.0.0.1:8765 (SSH tunnel)' : '0.0.0.0:8765 (TLS wss)'}"
`;
}

export function sanitizeKeyPath(value?: string): string {
  const cleaned = (value?.trim() || '~/.ssh/id_ed25519_archpulse')
    .replace(/[^a-zA-Z0-9._/~-]/g, '')
    .replace(/\.{2,}/g, '')
    .replace(/\/{2,}/g, '/')
    .replace(/^-+/, '');
  return cleaned && cleaned !== '/' && cleaned !== '~' ? cleaned : '~/.ssh/id_ed25519_archpulse';
}

export function generatePhoneInstallScript(opts: PhoneInstallOptions): string {
  const user = sanitizeShellIdentifier(opts.sshUser, 'archuser');
  const host = sanitizeHost(opts.archHost, '100.84.12.9');
  const port = sanitizePort(opts.sshPort);
  const keyPath = sanitizeKeyPath(opts.identityFile);
  const setup = buildSshKeySetupCommands({
    sshUser: user,
    archHost: host,
    sshPort: port,
    identityFile: keyPath,
  });
  const tunnelCmd = buildSshTunnelCommand({
    sshUser: user,
    archHost: host,
    sshPort: port,
    localPort: 8765,
    remotePort: 8765,
    includeOllamaForward: opts.includeOllamaForward,
    identityFile: keyPath,
    enableCompression: true,
    useControlMaster: true,
  });

  return `#!/usr/bin/env bash
set -euo pipefail

echo "=== ArchPulse Phone 1-Line Installer (Termux / Linux Phone) ==="
if command -v pkg >/dev/null 2>&1; then
  pkg update -y && pkg install -y openssh
elif command -v apt-get >/dev/null 2>&1; then
  sudo apt-get update && sudo apt-get install -y openssh-client
elif command -v pacman >/dev/null 2>&1; then
  sudo pacman -S --needed --noconfirm openssh
fi

mkdir -p ~/.ssh && chmod 700 ~/.ssh
KEY_FILE="${keyPath}"
KEY_EXPANDED="\${KEY_FILE/#\\~/$HOME}"
if [ ! -f "$KEY_EXPANDED" ]; then
  ssh-keygen -t ed25519 -a 64 -N "" -f "$KEY_EXPANDED" -C "archpulse-phone"
fi

if ! grep -q "Host archpulse" ~/.ssh/config 2>/dev/null; then
  cat << 'SSH_CFG_EOF' >> ~/.ssh/config

${setup.sshConfigBlock}
SSH_CFG_EOF
  chmod 600 ~/.ssh/config
fi

echo "Installing Ed25519 key on ${user}@${host} (enter SSH password once if prompted)..."
ssh-copy-id -i "\${KEY_EXPANDED}.pub"${port !== 22 ? ` -p ${port}` : ''} "${user}@${host}"

echo ""
echo "Phone SSH key & tunnel configured! Run this anytime to link the app:"
echo "${tunnelCmd}"
`;
}

function utf8ToBase64(text: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(text, 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export function buildOneLineCommand(params: {
  origin: string;
  endpointPath: string;
  fallbackScript: string;
}): string {
  const isRemoteHttp =
    /^https?:\/\//i.test(params.origin) &&
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(params.origin);

  if (isRemoteHttp) {
    const cleanOrigin = params.origin.replace(/\/+$/, '');
    return `curl -fsSL "${cleanOrigin}${params.endpointPath}" | bash`;
  }

  const b64 = utf8ToBase64(params.fallbackScript);
  return `echo '${b64}' | base64 -d | bash`;
}

export function buildAndroidApkOneLineCommand(): string {
  return `sudo pacman -S --needed --noconfirm nodejs npm jdk17-openjdk android-tools && npm install && npm run android:build && adb install -r android/app/build/outputs/apk/debug/app-debug.apk`;
}
