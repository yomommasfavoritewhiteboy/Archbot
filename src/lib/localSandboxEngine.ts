import {
  assessCommandRisk,
  buildDropSequenceTiming,
  DEFAULT_DROP_PROFILES,
  type DropMode,
} from './archCommands';

export interface SandboxState {
  powerProfile: 'power-saver' | 'balanced' | 'performance';
  ollamaLoadedModel: string;
  ollamaVramMb: number;
  dropRunning: boolean;
  needleMode: boolean;
  activeDropProfileId: string;
  dropCycles: number;
  lastUpdated: number;
  installedPackages: number;
  pendingUpdates: string[];
}

export function createSandboxState(): SandboxState {
  return {
    powerProfile: 'balanced',
    ollamaLoadedModel: 'qwen2.5-coder:14b',
    ollamaVramMb: 9420,
    dropRunning: false,
    needleMode: false,
    activeDropProfileId: DEFAULT_DROP_PROFILES[0].id,
    dropCycles: 0,
    lastUpdated: Date.now(),
    installedPackages: 1248,
    pendingUpdates: [
      'linux 6.14.2.arch1-1 -> 6.14.3.arch1-1',
      'mesa 1:25.0.3-1 -> 1:25.0.4-1',
      'ollama 0.6.4-1 -> 0.6.5-1',
      'hyprland 0.48.1-1 -> 0.48.2-1',
    ],
  };
}

export function getLiveSensorsSnapshotFromState(sandbox: SandboxState) {
  const t = Date.now() / 1000;
  const wave = Math.sin(t * 0.7);
  const baseCpu =
    sandbox.powerProfile === 'performance'
      ? 61
      : sandbox.powerProfile === 'power-saver'
        ? 39
        : 48;
  const dropBoost = sandbox.dropRunning ? (sandbox.needleMode ? 6 : 2) : 0;
  const cpuTempC = Number((baseCpu + dropBoost + wave * 1.8).toFixed(1));
  const gpuTempC = Number(
    (baseCpu + 4 + (sandbox.ollamaLoadedModel ? 5 : 0) + Math.cos(t * 0.5) * 1.4).toFixed(1)
  );
  const nvmeTempC = Number((37 + Math.sin(t * 0.2) * 0.6).toFixed(1));
  const cpuLoadPercent = Number(
    Math.min(
      98,
      Math.max(
        4,
        (sandbox.powerProfile === 'performance'
          ? 28
          : sandbox.powerProfile === 'power-saver'
            ? 9
            : 16) +
          (sandbox.dropRunning ? (sandbox.needleMode ? 7 : 3) : 0) +
          wave * 4
      )
    ).toFixed(1)
  );
  const gpuUtilPercent = Number(
    Math.min(
      99,
      Math.max(
        3,
        (sandbox.ollamaLoadedModel ? 22 : 6) +
          (sandbox.dropRunning ? 14 : 0) +
          Math.cos(t * 0.8) * 3
      )
    ).toFixed(1)
  );
  const fanRpm = Math.round(
    (sandbox.powerProfile === 'performance'
      ? 1680
      : sandbox.powerProfile === 'power-saver'
        ? 780
        : 1120) +
      cpuTempC * 6
  );

  if (sandbox.dropRunning) {
    sandbox.dropCycles += sandbox.needleMode ? 18 : 2;
  }

  return {
    hostname: 'arch-workstation',
    kernel: '6.14.3-arch1-1',
    powerProfile: sandbox.powerProfile,
    cpuTempC,
    gpuTempC,
    nvmeTempC,
    cpuLoadPercent,
    gpuUtilPercent,
    vramUsedMb: sandbox.ollamaLoadedModel ? sandbox.ollamaVramMb : 680,
    vramTotalMb: 16384,
    ramUsedGb: Number((14.2 + (sandbox.ollamaLoadedModel ? 2.1 : 0)).toFixed(1)),
    ramTotalGb: 64,
    zramRatio: '2.84:1',
    fanRpm,
    packageWatts: Number((cpuTempC * 1.15 + (sandbox.ollamaLoadedModel ? 38 : 12)).toFixed(1)),
    ollamaModel: sandbox.ollamaLoadedModel || 'none (unloaded)',
    dropRunning: sandbox.dropRunning,
    needleMode: sandbox.needleMode,
    dropCycles: sandbox.dropCycles,
  };
}

function executeSingleSandboxLine(
  cmd: string,
  sandbox: SandboxState
): {
  exitCode: number;
  stdout: string;
  stderr: string;
} {
  const lower = cmd.toLowerCase();

  if (lower.startsWith('#!') || lower.startsWith('#')) {
    return { exitCode: 0, stdout: '', stderr: '' };
  }

  if (lower.startsWith('echo ')) {
    const text = cmd.slice(5).trim().replace(/^["']|["']$/g, '');
    return { exitCode: 0, stdout: text, stderr: '' };
  }

  if (lower === 'whoami') {
    return { exitCode: 0, stdout: 'archuser', stderr: '' };
  }

  if (lower === 'pwd') {
    return { exitCode: 0, stdout: '/home/archuser', stderr: '' };
  }

  if (lower === 'uptime') {
    return {
      exitCode: 0,
      stdout: ' 22:09:12 up 4 days,  7:24,  2 users,  load average: 0.42, 0.38, 0.31',
      stderr: '',
    };
  }

  if (lower.startsWith('lscpu')) {
    return {
      exitCode: 0,
      stdout:
        'Architecture: x86_64\nModel name: AMD Ryzen 9 7950X 16-Core Processor\nCPU(s): 32',
      stderr: '',
    };
  }

  if (lower.startsWith('lsblk')) {
    return {
      exitCode: 0,
      stdout:
        'NAME        MAJ:MIN RM   SIZE RO TYPE MOUNTPOINTS\nnvme0n1     259:0    0   1.8T  0 disk \n├─nvme0n1p1 259:1    0     1G  0 part /boot\n└─nvme0n1p2 259:2    0   1.8T  0 part /\nzram0       254:0    0    16G  0 disk [SWAP]',
      stderr: '',
    };
  }

  if (lower.startsWith('ip ') || lower.includes('ip -br addr')) {
    return {
      exitCode: 0,
      stdout:
        'lo               UNKNOWN        127.0.0.1/8 ::1/128\nenp6s0           UP             192.168.1.44/24\ntailscale0       UNKNOWN        100.84.12.9/32',
      stderr: '',
    };
  }

  if (lower.startsWith('ps ')) {
    return {
      exitCode: 0,
      stdout:
        'USER         PID %CPU %MEM    VSZ   RSS COMMAND\nollama      1142 12.4 14.8 18422016 9651200 /usr/bin/ollama serve\narchuser    2190  0.3  0.1 198420  18432 python3 archpulse_daemon.py',
      stderr: '',
    };
  }

  if (lower.startsWith('pacman -q')) {
    return {
      exitCode: 0,
      stdout: `Total installed packages on arch-workstation: ${sandbox.installedPackages} (linux 6.14.3, hyprland 0.48.2, ollama 0.6.5, ydotool 1.0.4)`,
      stderr: '',
    };
  }

  if (lower.startsWith('ollama run ')) {
    const rest = cmd.slice(11).trim();
    const firstSpace = rest.indexOf(' ');
    const model = firstSpace > 0 ? rest.slice(0, firstSpace) : rest;
    sandbox.ollamaLoadedModel = model;
    return {
      exitCode: 0,
      stdout: `[ollama:${model}] Loaded into GPU VRAM and executed prompt cleanly.`,
      stderr: '',
    };
  }

  const assessment = assessCommandRisk(cmd);
  return {
    exitCode: 0,
    stdout: `[sandbox:arch-workstation] Executed (${assessment.risk} profile): ${cmd}\nCompleted in 18ms with exit status 0.`,
    stderr: assessment.waylandTip ? `Note: ${assessment.waylandTip}` : '',
  };
}

export function executeSandboxCommandOnState(
  rawCmd: string,
  sandbox: SandboxState
): {
  exitCode: number;
  stdout: string;
  stderr: string;
} {
  const cmd = rawCmd.trim();
  if (!cmd) {
    return { exitCode: 1, stdout: '', stderr: 'archpulse: empty command' };
  }

  const lines = cmd
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length > 1) {
    const outParts: string[] = [];
    const errParts: string[] = [];
    for (const line of lines) {
      const res = executeSandboxCommandOnState(line, sandbox);
      if (res.stdout) outParts.push(res.stdout);
      if (res.stderr) errParts.push(res.stderr);
      if (res.exitCode !== 0) {
        return { exitCode: res.exitCode, stdout: outParts.join('\n'), stderr: errParts.join('\n') };
      }
    }
    return { exitCode: 0, stdout: outParts.join('\n'), stderr: errParts.join('\n') };
  }

  const lower = cmd.toLowerCase();

  if (lower === 'uname -a' || lower === 'uname -r') {
    return {
      exitCode: 0,
      stdout:
        lower === 'uname -r'
          ? '6.14.3-arch1-1'
          : 'Linux arch-workstation 6.14.3-arch1-1 #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux',
      stderr: '',
    };
  }

  if (lower.includes('checkupdates')) {
    if (sandbox.pendingUpdates.length === 0) {
      return { exitCode: 0, stdout: 'All official Arch repositories are up to date.', stderr: '' };
    }
    return { exitCode: 0, stdout: sandbox.pendingUpdates.join('\n'), stderr: '' };
  }

  if (lower.includes('pacman -syu') || lower.includes('paru -syu') || lower.includes('yay -syu')) {
    const count = sandbox.pendingUpdates.length;
    if (count === 0) {
      return {
        exitCode: 0,
        stdout:
          ':: Synchronizing package databases...\n core is up to date\n extra is up to date\n multilib is up to date\n:: Starting full system upgrade...\n there is nothing to do',
        stderr: '',
      };
    }
    const list = sandbox.pendingUpdates.join('\n  ');
    sandbox.pendingUpdates = [];
    sandbox.installedPackages += 1;
    return {
      exitCode: 0,
      stdout: `:: Synchronizing package databases...\n core                  132.4 KiB  1840 KiB/s 00:00\n extra                   8.4 MiB  24.1 MiB/s 00:00\n:: Starting full system upgrade...\nPackages (${count}):\n  ${list}\n:: Processing package changes...\n(${count}/${count}) upgrading packages... done.\n:: Running post-transaction hooks...\n(1/2) Arming ConditionNeedsUpdate...\n(2/2) Updating linux initcpios...`,
      stderr: '',
    };
  }

  if (lower.includes('paccache')) {
    return {
      exitCode: 0,
      stdout: '==> finished: 18 packages removed (disk space saved: 1.42 GiB)',
      stderr: '',
    };
  }

  if (lower.includes('sensors')) {
    const snap = getLiveSensorsSnapshotFromState(sandbox);
    return {
      exitCode: 0,
      stdout: JSON.stringify(
        {
          'k10temp-pci-00c3': { Adapter: 'PCI adapter', Tctl: { temp1_input: snap.cpuTempC } },
          'nvme-pci-0400': { Adapter: 'PCI adapter', Composite: { temp1_input: snap.nvmeTempC } },
          'nct6798-isa-0290': { fan1: { fan1_input: snap.fanRpm } },
        },
        null,
        2
      ),
      stderr: '',
    };
  }

  if (lower.includes('nvidia-smi')) {
    const snap = getLiveSensorsSnapshotFromState(sandbox);
    return {
      exitCode: 0,
      stdout: `NVIDIA GeForce RTX 4080, ${snap.gpuTempC}, ${snap.gpuUtilPercent}, ${snap.vramUsedMb} MiB, ${snap.vramTotalMb} MiB, ${snap.packageWatts} W`,
      stderr: '',
    };
  }

  if (lower.includes('ollama ps') || lower.includes('ollama list')) {
    return {
      exitCode: 0,
      stdout:
        'NAME                    ID              SIZE      PROCESSOR    UNTIL\n' +
        `${sandbox.ollamaLoadedModel.padEnd(23)} a8c42b109e2f    9.0 GB    100% GPU     4 minutes from now\n\n` +
        'INSTALLED MODELS:\n' +
        'qwen2.5-coder:14b       9.0 GB\n' +
        'llama3.3:70b-q4         42.1 GB\n' +
        'deepseek-r1:8b          4.9 GB',
      stderr: '',
    };
  }

  if (lower.includes('systemctl restart ollama')) {
    sandbox.ollamaLoadedModel = 'qwen2.5-coder:14b';
    sandbox.ollamaVramMb = 9420;
    return {
      exitCode: 0,
      stdout:
        '● ollama.service - Ollama Service\n     Loaded: loaded (/usr/lib/systemd/system/ollama.service; enabled)\n     Active: active (running) since just now; 140ms ago',
      stderr: '',
    };
  }

  if (lower.includes('systemctl --failed') || lower.includes('systemctl status')) {
    return {
      exitCode: 0,
      stdout: '  UNIT LOAD ACTIVE SUB DESCRIPTION\n0 loaded units listed.',
      stderr: '',
    };
  }

  if (lower.includes('journalctl')) {
    return {
      exitCode: 0,
      stdout:
        '-- Boot 9a4f8b2d --\nDec 13 20:14:11 arch-workstation kernel: nvme nvme0: 16/0/0 default/read/poll queues\nDec 13 20:14:12 arch-workstation systemd[1]: Started Ollama Service.',
      stderr: '',
    };
  }

  if (lower.includes('powerprofilesctl set')) {
    if (lower.includes('performance')) sandbox.powerProfile = 'performance';
    else if (lower.includes('power-saver')) sandbox.powerProfile = 'power-saver';
    else sandbox.powerProfile = 'balanced';
    return {
      exitCode: 0,
      stdout: `Active power profile set to: ${sandbox.powerProfile}`,
      stderr: '',
    };
  }

  if (lower.includes('powerprofilesctl')) {
    return { exitCode: 0, stdout: `* ${sandbox.powerProfile}`, stderr: '' };
  }

  if (lower.includes('tailscale status')) {
    return {
      exitCode: 0,
      stdout:
        '100.84.12.9     arch-workstation   archuser@  linux   active; direct 192.168.1.44:41641\n100.84.12.22    android-phone      archuser@  android active; direct 192.168.1.87:41641',
      stderr: '',
    };
  }

  if (lower.includes('hyprctl')) {
    return {
      exitCode: 0,
      stdout: JSON.stringify(
        {
          address: '0x561a3f28b0',
          class: 'steam_app_2694490',
          title: 'Path of Exile 2',
          workspace: { id: 2, name: '2' },
          size: [2560, 1440],
          refreshRate: 144.0,
        },
        null,
        2
      ),
      stderr: '',
    };
  }

  if (lower.includes('ydotool')) {
    return {
      exitCode: 0,
      stdout: `[uinput] Dispatched event sequence via /dev/uinput (${sandbox.needleMode ? 'Needle 1000Hz' : 'Standard 125Hz'}): ${cmd}`,
      stderr: '',
    };
  }

  if (lower.includes('zramctl') || lower.includes('free -h')) {
    const snap = getLiveSensorsSnapshotFromState(sandbox);
    return {
      exitCode: 0,
      stdout: `NAME       ALGORITHM DISKSIZE DATA  COMPR TOTAL STREAMS MOUNTPOINT\n/dev/zram0 zstd           16G 1.4G 492.1M  512M      16 [SWAP]\n\n               total        used        free      shared  buff/cache   available\nMem:            62Gi       ${snap.ramUsedGb}Gi        34Gi       412Mi        13Gi        47Gi`,
      stderr: '',
    };
  }

  if (lower.includes('wpctl')) {
    return { exitCode: 0, stdout: 'Volume: 0.64', stderr: '' };
  }

  if (lower.includes('ss -tulpn')) {
    return {
      exitCode: 0,
      stdout:
        'Netid State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process\ntcp   LISTEN 0      128    127.0.0.1:8765     0.0.0.0:*         users:(("python3",pid=2190,fd=6))\ntcp   LISTEN 0      4096   127.0.0.1:11434    0.0.0.0:*         users:(("ollama",pid=1142,fd=3))',
      stderr: '',
    };
  }

  return executeSingleSandboxLine(cmd, sandbox);
}

export function buildLocalDropResponse(
  sandbox: SandboxState,
  running: boolean,
  needle: boolean,
  profileId: string
) {
  sandbox.dropRunning = running;
  sandbox.needleMode = needle;
  sandbox.activeDropProfileId = profileId;
  const profile =
    DEFAULT_DROP_PROFILES.find((p) => p.id === profileId) || DEFAULT_DROP_PROFILES[0];
  const mode: DropMode = needle ? 'needle' : 'standard';
  return {
    sensors: getLiveSensorsSnapshotFromState(sandbox),
    schedule: buildDropSequenceTiming(mode, profile),
  };
}
