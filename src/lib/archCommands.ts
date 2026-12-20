export type CommandCategory =
  | 'Packages & AUR'
  | 'Systemd & Logs'
  | 'Ollama AI'
  | 'Gaming & Needle Input'
  | 'Sensors & Power'
  | 'Network & Tunnels'
  | 'Storage & Files'
  | 'Audio & Display';

export type CommandRisk = 'safe' | 'elevated' | 'destructive';

export interface ArchCommandEntry {
  id: string;
  name: string;
  binary: string;
  category: CommandCategory;
  template: string;
  summary: string;
  howToRun: string;
  flags: { flag: string; meaning: string }[];
  risk: CommandRisk;
  requiresSudo: boolean;
  displayServer?: 'Wayland' | 'X11' | 'Any';
}

export interface RiskAssessment {
  risk: CommandRisk;
  requiresSudo: boolean;
  warnings: string[];
  waylandTip: string | null;
}

export type DropMode = 'standard' | 'needle';

export interface DropProfile {
  id: string;
  name: string;
  gameContext: string;
  actionType: 'click-loop' | 'key-cadence' | 'frame-parry' | 'loot-sweep';
  targetFps: 60 | 120 | 144 | 240;
  baseIntervalMs: number;
  needleWindowUs: number;
  keySequence: string[];
}

export interface DropTimingSchedule {
  mode: DropMode;
  pollingHz: number;
  intervalMs: number;
  jitterMs: number;
  frameWindowMs: number;
  subFrameOffsetUs: number;
  ydotoolCommand: string;
  cpuOverheadPercent: number;
}

export const COMMAND_CATEGORIES: CommandCategory[] = [
  'Packages & AUR',
  'Systemd & Logs',
  'Ollama AI',
  'Gaming & Needle Input',
  'Sensors & Power',
  'Network & Tunnels',
  'Storage & Files',
  'Audio & Display',
];

export const ARCH_COMMANDS: ArchCommandEntry[] = [
  {
    id: 'pacman-syu',
    name: 'Full System Sync & Upgrade',
    binary: 'pacman',
    category: 'Packages & AUR',
    template: 'sudo pacman -Syu',
    summary: 'Synchronizes official Arch package databases and upgrades all installed packages.',
    howToRun: 'Always run -Syu together. Never run -Sy <pkg> alone on Arch (partial upgrades break shared libraries).',
    flags: [
      { flag: '-S', meaning: 'Sync operation against remote repositories' },
      { flag: '-y', meaning: 'Refresh local package database from mirrors' },
      { flag: '-u', meaning: 'Upgrade all out-of-date packages' },
    ],
    risk: 'elevated',
    requiresSudo: true,
    displayServer: 'Any',
  },
  {
    id: 'checkupdates',
    name: 'Check Pending Updates Safely',
    binary: 'checkupdates',
    category: 'Packages & AUR',
    template: 'checkupdates',
    summary: 'Lists pending official repo updates in a temporary DB without touching /var/lib/pacman.',
    howToRun: 'Part of pacman-contrib. Safe to run unprivileged from your phone before deciding to upgrade.',
    flags: [
      { flag: '--nocolor', meaning: 'Emit plain text suitable for scripts and remote parsing' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Any',
  },
  {
    id: 'paru-aur',
    name: 'AUR + Official Upgrade (paru)',
    binary: 'paru',
    category: 'Packages & AUR',
    template: 'paru -Syu --noconfirm',
    summary: 'Upgrades both official Arch repos and Arch User Repository (AUR) packages.',
    howToRun: 'Run as a normal user (never as root); paru prompts for sudo only at install time.',
    flags: [
      { flag: '-Syu', meaning: 'Upgrade official and AUR packages' },
      { flag: '--aur', meaning: 'Restrict operation strictly to AUR packages' },
    ],
    risk: 'elevated',
    requiresSudo: false,
    displayServer: 'Any',
  },
  {
    id: 'paccache-clean',
    name: 'Trim Pacman Package Cache',
    binary: 'paccache',
    category: 'Packages & AUR',
    template: 'sudo paccache -rk2',
    summary: 'Removes old cached package tarballs while retaining the latest 2 versions for rollbacks.',
    howToRun: 'Prefer paccache -rk2 over pacman -Scc so you can still downgrade a broken package.',
    flags: [
      { flag: '-r', meaning: 'Remove matched cached packages' },
      { flag: '-k2', meaning: 'Keep the most recent 2 versions of each package' },
    ],
    risk: 'elevated',
    requiresSudo: true,
    displayServer: 'Any',
  },
  {
    id: 'reflector-mirrors',
    name: 'Rank Fastest Arch Mirrors',
    binary: 'reflector',
    category: 'Packages & AUR',
    template: 'sudo reflector --latest 10 --protocol https --sort rate --save /etc/pacman.d/mirrorlist',
    summary: 'Tests recent HTTPS Arch mirrors and writes the fastest ones to your mirrorlist.',
    howToRun: 'Run before major updates if pacman download speeds drop.',
    flags: [
      { flag: '--latest 10', meaning: 'Only test the 10 most recently synchronized mirrors' },
      { flag: '--sort rate', meaning: 'Sort by actual download throughput' },
    ],
    risk: 'elevated',
    requiresSudo: true,
    displayServer: 'Any',
  },
  {
    id: 'systemctl-failed',
    name: 'Inspect Failed Systemd Units',
    binary: 'systemctl',
    category: 'Systemd & Logs',
    template: 'systemctl --failed && systemctl --user --failed',
    summary: 'Checks both system-wide and user-session systemd services for failures.',
    howToRun: 'Run without sudo to diagnose daemons, audio, Ollama, or Wayland session units.',
    flags: [
      { flag: '--failed', meaning: 'Show only units in failed state' },
      { flag: '--user', meaning: 'Query user session systemd manager' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Any',
  },
  {
    id: 'journalctl-errors',
    name: 'Boot Priority-3 Kernel & Service Errors',
    binary: 'journalctl',
    category: 'Systemd & Logs',
    template: 'journalctl -p 3 -xb --no-pager -n 40',
    summary: 'Displays the latest 40 error/critical journal entries from the current boot.',
    howToRun: 'Use -u <unit> to narrow down to a single service like ollama.service.',
    flags: [
      { flag: '-p 3', meaning: 'Filter priority err (3) and higher' },
      { flag: '-xb', meaning: 'Current boot with catalog explanations' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Any',
  },
  {
    id: 'systemd-restart-ollama',
    name: 'Restart Local Ollama Daemon',
    binary: 'systemctl',
    category: 'Ollama AI',
    template: 'sudo systemctl restart ollama && systemctl status ollama --no-pager',
    summary: 'Restarts the Ollama inference service and verifies active GPU/VRAM binding.',
    howToRun: 'Use when switching CUDA/ROCm environment variables or clearing stuck model weights.',
    flags: [
      { flag: 'restart', meaning: 'Stop and cleanly re-launch the unit' },
      { flag: '--no-pager', meaning: 'Stream directly to stdout without opening less' },
    ],
    risk: 'elevated',
    requiresSudo: true,
    displayServer: 'Any',
  },
  {
    id: 'ollama-ps',
    name: 'Check Loaded Ollama Models & VRAM',
    binary: 'ollama',
    category: 'Ollama AI',
    template: 'ollama ps && ollama list',
    summary: 'Shows models currently resident in GPU/RAM along with context size and installed weights.',
    howToRun: 'Instant read-only check before dispatching heavy prompts from your phone.',
    flags: [
      { flag: 'ps', meaning: 'List models loaded in memory and processor split' },
      { flag: 'list', meaning: 'List all locally pulled models and sizes' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Any',
  },
  {
    id: 'ollama-api-chat',
    name: 'Direct Ollama REST Inference',
    binary: 'curl',
    category: 'Ollama AI',
    template: 'curl -s http://127.0.0.1:11434/api/tags | jq ".models[].name"',
    summary: 'Queries the local Ollama HTTP daemon directly on port 11434.',
    howToRun: 'Ensure OLLAMA_HOST=0.0.0.0:11434 or proxy through the ArchPulse daemon for phone LAN access.',
    flags: [
      { flag: '-s', meaning: 'Silent mode without progress meter' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Any',
  },
  {
    id: 'ydotool-needle-click',
    name: 'Kernel uinput High-Precision Click (ydotool)',
    binary: 'ydotool',
    category: 'Gaming & Needle Input',
    template: 'ydotool click --repeat 1 --next-delay 1 0xC0',
    summary: 'Injects raw kernel-level mouse button press/release via /dev/uinput on both Wayland and X11.',
    howToRun: 'Requires ydotoold running in user session and uinput permissions. Bypasses compositor input throttling for Needle mode.',
    flags: [
      { flag: '0xC0', meaning: 'Left mouse button down + up event code' },
      { flag: '--next-delay 1', meaning: 'Sub-millisecond/1ms inter-event cadence' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Wayland',
  },
  {
    id: 'ydotool-key',
    name: 'Low-Latency Keystroke Injection (ydotool)',
    binary: 'ydotool',
    category: 'Gaming & Needle Input',
    template: 'ydotool key -d 2 57:1 57:0',
    summary: 'Sends hardware evdev scancodes (e.g., Spacebar 57 down/up) with deterministic millisecond hold delay.',
    howToRun: 'Check /usr/include/linux/input-event-codes.h for exact KEY_* integer codes.',
    flags: [
      { flag: '-d 2', meaning: '2ms delay between press (1) and release (0)' },
      { flag: '57:1 57:0', meaning: 'KEY_SPACE down then up' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Wayland',
  },
  {
    id: 'gamemoderun-launch',
    name: 'Launch Game With Feral GameMode + MangoHud',
    binary: 'gamemoderun',
    category: 'Gaming & Needle Input',
    template: 'gamemoderun mangohud gamescope -f -r 144 -- %command%',
    summary: 'Applies performance CPU governor, I/O priority, and frame pacing for demanding games.',
    howToRun: 'Used in Steam launch options or directly from CLI to stabilize frame times for Needle timing.',
    flags: [
      { flag: '-f', meaning: 'Fullscreen gamescope micro-compositor' },
      { flag: '-r 144', meaning: 'Cap/sync frame rate to 144Hz' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Wayland',
  },
  {
    id: 'hyprctl-monitors',
    name: 'Inspect Hyprland Windows & Refresh Rates',
    binary: 'hyprctl',
    category: 'Gaming & Needle Input',
    template: 'hyprctl activewindow -j && hyprctl monitors -j',
    summary: 'Reads active game window geometry, PID, and monitor Hz for exact Drop Bot alignment.',
    howToRun: 'Works natively on Hyprland Wayland sessions with zero screen-capture overhead.',
    flags: [
      { flag: '-j', meaning: 'Output structured JSON for automated parsing' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Wayland',
  },
  {
    id: 'sensors-json',
    name: 'Read Hardware Temps & Fan RPM (hwmon)',
    binary: 'sensors',
    category: 'Sensors & Power',
    template: 'sensors -j',
    summary: 'Queries kernel hwmon chips for CPU Tctl/Tdie, VRM, chipset, NVMe, and chassis fan RPM.',
    howToRun: 'Run sudo sensors-detect once on a new Arch install to load all motherboard sensor modules.',
    flags: [
      { flag: '-j', meaning: 'Emit machine-readable JSON' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Any',
  },
  {
    id: 'nvidia-smi-telemetry',
    name: 'GPU Thermal, VRAM & Power Telemetry',
    binary: 'nvidia-smi',
    category: 'Sensors & Power',
    template: 'nvidia-smi --query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total,power.draw --format=csv,noheader',
    summary: 'Polls NVIDIA GPU temperature, utilization, VRAM consumption, and wattage in one lightweight call.',
    howToRun: 'For AMD GPUs, read /sys/class/drm/card*/device/hwmon/hwmon*/temp1_input or run radeontop.',
    flags: [
      { flag: '--query-gpu=...', meaning: 'Select exact telemetry columns without table bloat' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Any',
  },
  {
    id: 'powerprofilesctl',
    name: 'Switch Desktop Efficiency Governor',
    binary: 'powerprofilesctl',
    category: 'Sensors & Power',
    template: 'powerprofilesctl set balanced',
    summary: 'Toggles power-profiles-daemon between power-saver, balanced, and performance.',
    howToRun: 'Set power-saver when idle/away to minimize desktop wattage, performance when gaming or running Ollama.',
    flags: [
      { flag: 'get', meaning: 'Print currently active profile' },
      { flag: 'set <profile>', meaning: 'Apply power-saver, balanced, or performance' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Any',
  },
  {
    id: 'tailscale-status',
    name: 'Check Tailscale Mesh Peer Latency',
    binary: 'tailscale',
    category: 'Network & Tunnels',
    template: 'tailscale status',
    summary: 'Lists WireGuard mesh IPs and direct vs DERP relay status between your Linux phone and Arch box.',
    howToRun: 'Use Tailscale IP (100.x.y.z) in ArchPulse Bridge settings for encrypted phone-to-desktop control anywhere.',
    flags: [
      { flag: '--json', meaning: 'Structured peer diagnostics' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Any',
  },
  {
    id: 'ss-sockets',
    name: 'Inspect Listening Ports & Daemons',
    binary: 'ss',
    category: 'Network & Tunnels',
    template: 'ss -tulpn',
    summary: 'Shows all listening TCP/UDP sockets including Ollama (11434) and ArchPulse Bridge (8765).',
    howToRun: 'Replaces legacy netstat from net-tools with zero overhead.',
    flags: [
      { flag: '-tulpn', meaning: 'TCP, UDP, Listening, Processes, Numeric ports' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Any',
  },
  {
    id: 'btrfs-zram',
    name: 'Check Btrfs Subvolumes & ZRAM Compression',
    binary: 'zramctl',
    category: 'Storage & Files',
    template: 'zramctl && free -h && df -hT /',
    summary: 'Inspects compressed ZRAM swap ratio, RAM pressure, and root filesystem capacity.',
    howToRun: 'Essential for verifying memory efficiency while running Ollama + games concurrently.',
    flags: [
      { flag: '-h', meaning: 'Human-readable IEC units' },
      { flag: '-T', meaning: 'Show filesystem type (btrfs, ext4, xfs)' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Any',
  },
  {
    id: 'wpctl-audio',
    name: 'Control PipeWire Audio & Volume',
    binary: 'wpctl',
    category: 'Audio & Display',
    template: 'wpctl status && wpctl get-volume @DEFAULT_AUDIO_SINK@',
    summary: 'Controls WirePlumber / PipeWire sinks, mute toggles, and desktop audio routing remotely.',
    howToRun: 'Use wpctl set-volume @DEFAULT_AUDIO_SINK@ 50% or wpctl set-mute @DEFAULT_AUDIO_SINK@ toggle.',
    flags: [
      { flag: '@DEFAULT_AUDIO_SINK@', meaning: 'Targets active desktop speaker/headset output' },
    ],
    risk: 'safe',
    requiresSudo: false,
    displayServer: 'Any',
  },
];

export const DEFAULT_DROP_PROFILES: DropProfile[] = [
  {
    id: 'loot-drop-cycle',
    name: 'ARPG Loot & Drop Sweeper',
    gameContext: 'Path of Exile 2 / Diablo / Extraction Looters',
    actionType: 'loot-sweep',
    targetFps: 144,
    baseIntervalMs: 180,
    needleWindowUs: 850,
    keySequence: ['KEY_ALT+BTN_LEFT', 'KEY_F', 'KEY_SPACE'],
  },
  {
    id: 'needle-parry-frame',
    name: 'Frame-Exact Parry & Dodge',
    gameContext: 'Sekiro / Elden Ring / Lies of P',
    actionType: 'frame-parry',
    targetFps: 120,
    baseIntervalMs: 140,
    needleWindowUs: 420,
    keySequence: ['BTN_RIGHT', 'KEY_SPACE'],
  },
  {
    id: 'rhythm-needle-tap',
    name: 'Sub-Frame Rhythm / Input Chain',
    gameContext: 'Celeste / Geometry Dash / Fighting Combos',
    actionType: 'key-cadence',
    targetFps: 240,
    baseIntervalMs: 95,
    needleWindowUs: 250,
    keySequence: ['KEY_Z', 'KEY_X', 'KEY_UP'],
  },
  {
    id: 'afk-drop-watcher',
    name: 'Queue & Stream Drop Keep-Alive',
    gameContext: 'MMO Queues / Matchmaking / Crafting Drops',
    actionType: 'click-loop',
    targetFps: 60,
    baseIntervalMs: 4200,
    needleWindowUs: 1200,
    keySequence: ['KEY_W', 'BTN_LEFT'],
  },
];

export function searchArchCommands(
  query: string,
  category: CommandCategory | 'All' = 'All'
): ArchCommandEntry[] {
  const q = query.trim().toLowerCase();
  return ARCH_COMMANDS.filter((entry) => {
    const matchesCategory = category === 'All' || entry.category === category;
    if (!matchesCategory) return false;
    if (!q) return true;
    return (
      entry.name.toLowerCase().includes(q) ||
      entry.binary.toLowerCase().includes(q) ||
      entry.template.toLowerCase().includes(q) ||
      entry.summary.toLowerCase().includes(q) ||
      entry.howToRun.toLowerCase().includes(q)
    );
  });
}

export function assessCommandRisk(command: string): RiskAssessment {
  const trimmed = command.trim();
  const lower = trimmed.toLowerCase();
  const warnings: string[] = [];

  const requiresSudo =
    /(^|\s|&&|\|\||;)(sudo|doas|pkexec|su\s+-c)\b/.test(lower) ||
    /\b(systemctl\s+(restart|stop|start|enable|disable)\s+(?!.*--user)|pacman\s+-[SRU]|paccache|reflector|mount|umount)\b/.test(
      trimmed
    );

  const destructivePatterns: { regex: RegExp; msg: string }[] = [
    { regex: /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|--no-preserve-root)/, msg: 'Recursive forced deletion detected (rm -rf).' },
    { regex: /\b(mkfs|fdisk|parted|wipefs)\b/, msg: 'Partition/filesystem formatting command detected.' },
    { regex: /\bdd\b.*\bof=\/dev\//, msg: 'Raw block device write (dd of=/dev/...) detected.' },
    { regex: /\bpacman\s+-Rdd\b/, msg: 'pacman -Rdd skips dependency checks and can break Arch.' },
    { regex: /(curl|wget)[^|]*\|\s*(sh|bash|zsh)\b/, msg: 'Piping remote script directly into shell is unsafe.' },
    { regex: /:\(\)\s*\{\s*:\|\:&\s*\};:/, msg: 'Fork bomb pattern detected.' },
  ];

  let isDestructive = false;
  for (const p of destructivePatterns) {
    if (p.regex.test(trimmed)) {
      isDestructive = true;
      warnings.push(p.msg);
    }
  }

  if (/\bpacman\s+-Sy\s+[a-z0-9]/.test(trimmed) && !/\bpacman\s+-Syu\b/.test(trimmed)) {
    warnings.push('Partial upgrade (-Sy <pkg>) risks breaking Arch shared libraries. Use pacman -Syu <pkg>.');
  }

  let waylandTip: string | null = null;
  if (/\bxdotool\b/.test(lower)) {
    waylandTip = 'xdotool only works under X11/XWayland. On Arch Wayland (Hyprland/Sway/KDE), prefer ydotool or wtype.';
  }

  const risk: CommandRisk = isDestructive ? 'destructive' : requiresSudo ? 'elevated' : 'safe';
  return { risk, requiresSudo, warnings, waylandTip };
}

export interface PermissionDecision {
  required: boolean;
  reason: string;
  assessment: RiskAssessment;
}

export function requiresExplicitPermission(command: string): PermissionDecision {
  const assessment = assessCommandRisk(command);
  if (assessment.risk === 'destructive') {
    return {
      required: true,
      reason: assessment.warnings[0] || 'This command or script can modify or delete system data.',
      assessment,
    };
  }
  if (assessment.requiresSudo || assessment.risk === 'elevated') {
    return {
      required: true,
      reason: 'This command or script requests elevated (sudo / root) system privileges on your Arch desktop.',
      assessment,
    };
  }
  return {
    required: false,
    reason: 'User-space read-only or standard session command.',
    assessment,
  };
}

export function buildCustomYdotoolSequence(
  keySequence: string[],
  mode: DropMode,
  delayMs: number
): string {
  const cleanTokens = keySequence
    .map((k) => k.trim())
    .filter(Boolean);
  if (cleanTokens.length === 0) {
    return `ydotool click --next-delay ${delayMs} 0xC0`;
  }
  const hasMouse = cleanTokens.some((t) => t.startsWith('BTN_'));
  const clickPart = hasMouse ? `ydotool click --next-delay ${delayMs} 0xC0` : '';
  const keyDelay = mode === 'needle' ? Math.max(1, delayMs) : Math.max(10, delayMs);
  const keyPart = `ydotool key -d ${keyDelay} 57:1 57:0 # ${cleanTokens.join(' -> ')}`;
  return clickPart ? `${clickPart} && ${keyPart}` : keyPart;
}

export function buildDropSequenceTiming(
  mode: DropMode,
  profile: DropProfile
): DropTimingSchedule {
  const frameWindowMs = Number((1000 / profile.targetFps).toFixed(2));
  if (mode === 'needle') {
    const pollingHz = profile.targetFps >= 240 ? 4000 : 1000;
    const intervalMs = Math.max(8, Math.round(frameWindowMs * 100) / 100);
    const delayMs = Math.max(1, Math.round(profile.needleWindowUs / 1000));
    return {
      mode: 'needle',
      pollingHz,
      intervalMs,
      jitterMs: 0.05,
      frameWindowMs,
      subFrameOffsetUs: profile.needleWindowUs,
      ydotoolCommand: buildCustomYdotoolSequence(profile.keySequence, 'needle', delayMs),
      cpuOverheadPercent: 1.4,
    };
  }

  const stdDelay = Math.min(45, Math.round(profile.baseIntervalMs * 0.15));
  return {
    mode: 'standard',
    pollingHz: 125,
    intervalMs: profile.baseIntervalMs,
    jitterMs: Math.round(profile.baseIntervalMs * 0.18),
    frameWindowMs,
    subFrameOffsetUs: 12000,
    ydotoolCommand: buildCustomYdotoolSequence(profile.keySequence, 'standard', stdDelay),
    cpuOverheadPercent: 0.3,
  };
}
