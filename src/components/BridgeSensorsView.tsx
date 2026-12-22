import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileUp,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import type { DesktopSensors } from '../hooks/useBridgeClient';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  ANDROID_APK_BUILD_SCRIPT,
  CAPACITOR_CONFIG_JSON,
  GITHUB_ANDROID_APK_WORKFLOW_YML,
} from '../lib/androidPackaging';
import {
  generateArchDaemonPython,
  generateSystemdService,
} from '../lib/archAgentTemplate';
import {
  buildSshKeySetupCommands,
  buildSshStdioExecCommand,
  buildSshTunnelCommand,
  validateBridgeEndpoint,
  type BridgeTransportMode,
} from '../lib/bridgeProtocol';
import {
  buildOllamaCreateCommand,
  buildScpModelUploadCommand,
  formatBytesCompact,
  generateModelfileFromGguf,
  GGUF_HEADER_SLICE_BYTES,
  MAX_MODELFILE_PREVIEW_BYTES,
  parseGgufHeader,
  sanitizeDesktopModelPath,
  sanitizeModelFileName,
  sanitizeOllamaModelName,
  suggestModelNameFromFilename,
  type CustomLocalModel,
} from '../lib/customModels';
import {
  buildAndroidApkOneLineCommand,
  buildOneLineCommand,
  generateArchInstallScript,
  generatePhoneInstallScript,
  sanitizeHost,
  sanitizeKeyPath,
  sanitizePairingToken,
  sanitizePort,
  sanitizeShellIdentifier,
  sanitizeSshPublicKey,
} from '../lib/oneLineInstaller';
import {
  getRuntimePlatformLabel,
  isAndroidNativeApp,
  triggerHapticImpact,
} from '../lib/nativeAndroid';
import type { GeneratedSshKeypair } from '../lib/sshKeygen';
import { generateBrowserEd25519Keypair } from '../lib/webSshKeygen';

interface BridgeSensorsViewProps {
  sensors: DesktopSensors;
  transportMode: BridgeTransportMode;
  endpointUrl: string;
  onChangeEndpointUrl: (url: string) => void;
  pairingToken: string;
  onChangePairingToken: (tok: string) => void;
  onRegenerateToken: () => void;
  compactProtocol: boolean;
  onChangeCompactProtocol: (compact: boolean) => void;
  ollamaModel: string;
  onChangeOllamaModel: (model: string) => void;
  customModels: CustomLocalModel[];
  onAddCustomModel: (model: CustomLocalModel) => void;
  onRemoveCustomModel: (id: string) => void;
  onRegisterCustomModel: (model: CustomLocalModel) => Promise<{ ok: boolean; message: string }>;
  connectionState: 'sandbox' | 'connecting' | 'connected' | 'error';
  connectionError: string | null;
  onConnectBridge: (mode: BridgeTransportMode, url: string) => Promise<void>;
  onDisconnectBridge: () => void;
  onSetPowerProfile: (profile: 'power-saver' | 'balanced' | 'performance') => Promise<void>;
}

const OLLAMA_PRESETS = [
  'qwen2.5-coder:14b',
  'llama3.3:70b-q4',
  'deepseek-r1:8b',
  'mistral-nemo:12b',
];

export function BridgeSensorsView({
  sensors,
  transportMode,
  endpointUrl,
  onChangeEndpointUrl,
  pairingToken,
  onChangePairingToken,
  onRegenerateToken,
  compactProtocol,
  onChangeCompactProtocol,
  ollamaModel,
  onChangeOllamaModel,
  customModels,
  onAddCustomModel,
  onRemoveCustomModel,
  onRegisterCustomModel,
  connectionState,
  connectionError,
  onConnectBridge,
  onDisconnectBridge,
  onSetPowerProfile,
}: BridgeSensorsViewProps) {
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const [selectedTransport, setSelectedTransport] = useState<BridgeTransportMode>(
    transportMode === 'sandbox' ? 'ssh-tunnel' : transportMode
  );
  const [sshUser, setSshUser] = useState('archuser');
  const [archHost, setArchHost] = useState('100.84.12.9');
  const [sshPort, setSshPort] = useState(22);
  const [identityFile, setIdentityFile] = useState('~/.ssh/id_ed25519_archpulse');
  const [includeOllamaForward, setIncludeOllamaForward] = useState(true);
  const [allowElevated, setAllowElevated] = useState(true);
  const [sshPanelTab, setSshPanelTab] = useState<'tunnel' | 'stdio' | 'keys'>('tunnel');
  const [installTab, setInstallTab] = useState<'arch' | 'phone' | 'android'>('arch');
  const [generatedKeypair, setGeneratedKeypair] = useState<GeneratedSshKeypair | null>(null);
  const [isGeneratingKey, setIsGeneratingKey] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const modelFileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingModel, setPendingModel] = useState<{
    sourceType: 'gguf' | 'modelfile';
    fileName: string;
    sizeBytes: number;
    name: string;
    desktopPath: string;
    modelfileContent: string;
    ggufVersion: number | null;
    ggufValid: boolean | null;
    truncated: boolean;
  } | null>(null);
  const [modelFeedback, setModelFeedback] = useState<string | null>(null);
  const [isRegisteringModel, setIsRegisteringModel] = useState(false);
  const [apkStatus, setApkStatus] = useState<{
    checked: boolean;
    available: boolean;
    filename: string | null;
    sizeBytes: number;
    downloadUrl: string | null;
    sha256: string | null;
    minSdk: number | null;
    targetSdk: number | null;
    reason: string;
  }>({
    checked: false,
    available: false,
    filename: null,
    sizeBytes: 0,
    downloadUrl: null,
    sha256: null,
    minSdk: null,
    targetSdk: null,
    reason: '',
  });

  useEffect(() => {
    if (isAndroidNativeApp()) return;
    let cancelled = false;
    fetch('/api/android/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setApkStatus({
            checked: true,
            available: Boolean(data.available),
            filename: typeof data.filename === 'string' ? data.filename : null,
            sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : 0,
            downloadUrl: typeof data.downloadUrl === 'string' ? data.downloadUrl : null,
            sha256: typeof data.sha256 === 'string' ? data.sha256 : null,
            minSdk: typeof data.minSdk === 'number' ? data.minSdk : null,
            targetSdk: typeof data.targetSdk === 'number' ? data.targetSdk : null,
            reason: typeof data.reason === 'string' ? data.reason : '',
          });
        }
      })
      .catch(() => {
        // Offline or static runtime
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const sshCommand = useMemo(
    () =>
      buildSshTunnelCommand({
        sshUser,
        archHost,
        sshPort,
        localPort: 8765,
        remotePort: 8765,
        includeOllamaForward,
        identityFile,
        enableCompression: true,
        useControlMaster: true,
      }),
    [archHost, identityFile, includeOllamaForward, sshPort, sshUser]
  );

  const sshStdioCommand = useMemo(
    () =>
      buildSshStdioExecCommand({
        sshUser,
        archHost,
        sshPort,
        identityFile,
      }),
    [archHost, identityFile, sshPort, sshUser]
  );

  const sshKeySetup = useMemo(
    () =>
      buildSshKeySetupCommands({
        sshUser,
        archHost,
        sshPort,
        identityFile,
      }),
    [archHost, identityFile, sshPort, sshUser]
  );

  const handleGenerateKeypair = async () => {
    setIsGeneratingKey(true);
    const comment = `${sshUser || 'archuser'}-phone`;
    const restrictCommand = 'python3 ~/.local/bin/archpulse_daemon.py --stdio';
    try {
      if (!isAndroidNativeApp()) {
        const res = await fetch('/api/ssh/keygen', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ comment, restrictCommand }),
        });
        if (res.ok) {
          const data = (await res.json()) as GeneratedSshKeypair;
          setGeneratedKeypair(data);
          return;
        }
      }
      const browserKp = await generateBrowserEd25519Keypair(comment, restrictCommand);
      setGeneratedKeypair(browserKp);
    } catch {
      const browserKp = await generateBrowserEd25519Keypair(comment, restrictCommand);
      setGeneratedKeypair(browserKp);
    } finally {
      setIsGeneratingKey(false);
    }
  };

  const daemonMode = selectedTransport === 'wss-tls' ? 'wss-tls' : 'ssh-tunnel';

  const pythonScript = useMemo(
    () =>
      generateArchDaemonPython({
        listenHost: daemonMode === 'ssh-tunnel' ? '127.0.0.1' : '0.0.0.0',
        listenPort: 8765,
        ollamaUrl: 'http://127.0.0.1:11434',
        pairingToken,
        allowElevated,
        transportMode: daemonMode,
      }),
    [allowElevated, daemonMode, pairingToken]
  );

  const systemdUnit = useMemo(() => generateSystemdService(pairingToken), [pairingToken]);

  const endpointCheck = useMemo(
    () => validateBridgeEndpoint(endpointUrl, selectedTransport),
    [endpointUrl, selectedTransport]
  );

  const safeEmbeddedPubKey = useMemo(
    () => sanitizeSshPublicKey(generatedKeypair?.publicKey),
    [generatedKeypair]
  );

  const archInstallScript = useMemo(
    () =>
      generateArchInstallScript({
        pairingToken,
        allowElevated,
        transportMode: daemonMode,
        publicKey: safeEmbeddedPubKey ?? undefined,
      }),
    [allowElevated, daemonMode, pairingToken, safeEmbeddedPubKey]
  );

  const phoneInstallScript = useMemo(
    () =>
      generatePhoneInstallScript({
        sshUser,
        archHost,
        sshPort,
        identityFile,
        includeOllamaForward,
      }),
    [archHost, identityFile, includeOllamaForward, sshPort, sshUser]
  );

  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  const archOneLineCommand = useMemo(() => {
    const params = new URLSearchParams({
      token: sanitizePairingToken(pairingToken),
      allowElevated: allowElevated ? '1' : '0',
      mode: daemonMode,
    });
    if (safeEmbeddedPubKey) {
      params.set('pubkey', safeEmbeddedPubKey);
    }
    return buildOneLineCommand({
      origin: currentOrigin,
      endpointPath: `/api/install/arch.sh?${params.toString()}`,
      fallbackScript: archInstallScript,
    });
  }, [allowElevated, archInstallScript, currentOrigin, daemonMode, pairingToken, safeEmbeddedPubKey]);

  const phoneOneLineCommand = useMemo(() => {
    const params = new URLSearchParams({
      user: sanitizeShellIdentifier(sshUser, 'archuser'),
      host: sanitizeHost(archHost, '100.84.12.9'),
      port: String(sanitizePort(sshPort)),
      keyPath: sanitizeKeyPath(identityFile),
      ollamaForward: includeOllamaForward ? '1' : '0',
    });
    return buildOneLineCommand({
      origin: currentOrigin,
      endpointPath: `/api/install/phone.sh?${params.toString()}`,
      fallbackScript: phoneInstallScript,
    });
  }, [archHost, currentOrigin, identityFile, includeOllamaForward, phoneInstallScript, sshPort, sshUser]);

  const androidOneLineCommand = useMemo(() => buildAndroidApkOneLineCommand(), []);

  const activeOneLineCommand =
    installTab === 'arch'
      ? archOneLineCommand
      : installTab === 'phone'
        ? phoneOneLineCommand
        : androidOneLineCommand;

  const isUsingRemoteUrl = activeOneLineCommand.startsWith('curl -fsSL ');

  const selectTransport = (mode: BridgeTransportMode) => {
    setSelectedTransport(mode);
    if (mode === 'ssh-tunnel') {
      onChangeEndpointUrl('ws://127.0.0.1:8765');
    } else if (mode === 'wss-tls' && endpointUrl.startsWith('ws://')) {
      onChangeEndpointUrl(`wss://${sanitizeHost(archHost, 'arch.local')}:8765`);
    } else if (mode === 'sandbox') {
      onDisconnectBridge();
    }
  };

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      void triggerHapticImpact('light');
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore
    }
  };

  const handleSelectModelFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setModelFeedback(null);

    const safeFileName = sanitizeModelFileName(file.name);
    const suggestedName = suggestModelNameFromFilename(safeFileName);
    const isGguf = safeFileName.toLowerCase().endsWith('.gguf');

    if (isGguf) {
      const headerBuffer = await file.slice(0, GGUF_HEADER_SLICE_BYTES).arrayBuffer();
      const parsed = parseGgufHeader(headerBuffer);
      const desktopPath = sanitizeDesktopModelPath(`~/models/${safeFileName}`, safeFileName);
      setPendingModel({
        sourceType: 'gguf',
        fileName: safeFileName,
        sizeBytes: file.size,
        name: suggestedName,
        desktopPath,
        modelfileContent: generateModelfileFromGguf(desktopPath),
        ggufVersion: parsed.version,
        ggufValid: parsed.valid,
        truncated: false,
      });
      if (!parsed.valid) {
        setModelFeedback('Header warning: first 4 bytes did not match GGUF magic. Verify the file before uploading.');
      }
      return;
    }

    const truncated = file.size > MAX_MODELFILE_PREVIEW_BYTES;
    const text = await file.slice(0, MAX_MODELFILE_PREVIEW_BYTES).text();
    const desktopPath = sanitizeDesktopModelPath(`~/models/${safeFileName}`, safeFileName);
    setPendingModel({
      sourceType: 'modelfile',
      fileName: safeFileName,
      sizeBytes: file.size,
      name: suggestedName,
      desktopPath,
      modelfileContent: text,
      ggufVersion: null,
      ggufValid: null,
      truncated,
    });
    if (truncated) {
      setModelFeedback(`Preview capped at ${formatBytesCompact(MAX_MODELFILE_PREVIEW_BYTES)} for safety.`);
    }
  };

  const buildCustomModelFromPending = (): CustomLocalModel | null => {
    if (!pendingModel) return null;
    const safeName = sanitizeOllamaModelName(pendingModel.name);
    const safeDesktopPath = sanitizeDesktopModelPath(pendingModel.desktopPath, pendingModel.fileName);
    return {
      id: `cm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: safeName,
      sourceType: pendingModel.sourceType,
      fileName: pendingModel.fileName,
      sizeBytes: pendingModel.sizeBytes,
      desktopPath: safeDesktopPath,
      modelfileContent: pendingModel.modelfileContent,
      ggufVersion: pendingModel.ggufVersion,
      ggufValid: pendingModel.ggufValid,
      registeredInOllama: false,
      addedAt: new Date().toISOString(),
    };
  };

  const handleSavePendingLocal = () => {
    const model = buildCustomModelFromPending();
    if (!model) return;
    onAddCustomModel(model);
    setPendingModel(null);
    setModelFeedback(`Saved ${model.name} locally and set it as the active Ollama model.`);
  };

  const handleRegisterPendingInOllama = async () => {
    const model = buildCustomModelFromPending();
    if (!model) return;
    setIsRegisteringModel(true);
    try {
      const res = await onRegisterCustomModel(model);
      setPendingModel(null);
      setModelFeedback(res.message);
    } finally {
      setIsRegisteringModel(false);
    }
  };

  const allModelOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const m of [...OLLAMA_PRESETS, ...customModels.map((c) => c.name), ollamaModel]) {
      const trimmed = m.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        list.push(trimmed);
      }
    }
    return list;
  }, [customModels, ollamaModel]);

  const downloadFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Section 1: Desktop Hardware Sensors & Efficiency Governor */}
      <section className="rounded-xl border border-slate-800 bg-[#11151B] p-5 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="text-xs text-slate-400">
              {sensors.hostname} · Kernel {sensors.kernel} · ZRAM {sensors.zramRatio}
            </div>
            <h1 className="text-xl font-bold text-slate-50 mt-0.5">Desktop Sensors &amp; Power Efficiency</h1>
          </div>

          <div
            role="group"
            aria-label="Desktop power efficiency governor"
            className="flex items-center rounded-lg border border-slate-800 bg-[#090B0E] p-1"
          >
            {(['power-saver', 'balanced', 'performance'] as const).map((prof) => (
              <button
                key={prof}
                type="button"
                onClick={() => void onSetPowerProfile(prof)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap min-h-[36px] ${
                  sensors.powerProfile === prof
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {prof === 'power-saver' ? 'Power Saver' : prof === 'balanced' ? 'Balanced' : 'Performance'}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 pt-4 border-t border-slate-800/80">
          <div>
            <div className="text-xs text-slate-400">CPU Package</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-50">
              {sensors.cpuTempC}°C
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">{sensors.cpuLoadPercent}% load</div>
          </div>
          <div>
            <div className="text-xs text-slate-400">GPU Core</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-50">
              {sensors.gpuTempC}°C
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">{sensors.gpuUtilPercent}% util</div>
          </div>
          <div>
            <div className="text-xs text-slate-400">VRAM Residency</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-50">
              {(sensors.vramUsedMb / 1024).toFixed(1)} GB
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              of {(sensors.vramTotalMb / 1024).toFixed(0)} GB
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">NVMe &amp; Fans</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-50">
              {sensors.nvmeTempC}°C
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">{sensors.fanRpm} RPM</div>
          </div>
          <div>
            <div className="text-xs text-slate-400">System Memory</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-50">
              {sensors.ramUsedGb} GB
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">of {sensors.ramTotalGb} GB</div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Package Draw</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-sky-400">
              {sensors.packageWatts} W
            </div>
            <div className="text-xs text-slate-500 truncate">{sensors.ollamaModel}</div>
          </div>
        </div>
      </section>

      {/* Section 2: One-Command-Line Setup */}
      <section
        aria-label="One-command-line setup"
        className="rounded-xl border border-slate-800 bg-[#11151B] p-5 space-y-4"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="text-xs text-slate-400">
              {installTab === 'arch'
                ? `${daemonMode === 'ssh-tunnel' ? 'SSH Tunnel (127.0.0.1:8765)' : 'Direct TLS WebSocket (wss://)'} · ${safeEmbeddedPubKey ? 'Ed25519 key auto-embedded' : 'SSH directory prepared'}`
                : installTab === 'phone'
                  ? 'Auto-detects Termux (pkg) · Debian/Mobian (apt-get) · Arch (pacman)'
                  : 'Builds & installs app-debug.apk from your Arch Linux desktop'}
            </div>
            <h2 className="text-base font-semibold text-slate-50 mt-0.5">
              One-Command-Line Setup
            </h2>
          </div>

          <div
            role="group"
            aria-label="One-line installer target"
            className="grid grid-cols-3 gap-1 rounded-lg border border-slate-800 bg-[#090B0E] p-1 shrink-0"
          >
            {(
              [
                { id: 'arch', label: 'Arch Desktop' },
                { id: 'phone', label: 'Phone SSH' },
                { id: 'android', label: 'Android APK' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setInstallTab(tab.id)}
                className={`px-2 sm:px-3 py-2 rounded-md text-xs font-medium whitespace-nowrap shrink-0 min-h-[40px] sm:min-h-[36px] transition-colors ${
                  installTab === tab.id
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {installTab === 'arch' && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div
              role="group"
              aria-label="Installer transport mode"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-[#090B0E] p-1 self-start"
            >
              <button
                type="button"
                onClick={() => selectTransport('ssh-tunnel')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap min-h-[40px] sm:min-h-[34px] transition-colors ${
                  daemonMode === 'ssh-tunnel'
                    ? 'bg-slate-800 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                SSH Tunnel
              </button>
              <button
                type="button"
                onClick={() => selectTransport('wss-tls')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap min-h-[40px] sm:min-h-[34px] transition-colors ${
                  daemonMode === 'wss-tls'
                    ? 'bg-slate-800 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                TLS WebSocket
              </button>
            </div>

            {safeEmbeddedPubKey ? (
              <span className="text-xs font-mono text-emerald-400 break-all max-w-full">
                Key embedded: {generatedKeypair?.fingerprint}
              </span>
            ) : (
              <button
                type="button"
                disabled={isGeneratingKey}
                onClick={() => void handleGenerateKeypair()}
                className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-lg border border-slate-700 bg-[#090B0E] px-3 py-2 text-xs font-medium text-sky-300 hover:border-sky-400 disabled:opacity-50 whitespace-nowrap min-h-[40px]"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {isGeneratingKey ? 'Generating...' : 'Auto-Embed New Ed25519 Key'}
              </button>
            )}
          </div>
        )}

        {installTab === 'android' && apkStatus.available && apkStatus.downloadUrl && (
          <div className="rounded-lg border border-sky-500/40 bg-[#090B0E] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="text-sm font-semibold text-slate-50 break-all">
                {apkStatus.filename ?? 'archpulse-debug.apk'}
              </div>
              <div className="text-xs font-mono text-slate-300 tabular-nums">
                {(apkStatus.sizeBytes / (1024 * 1024)).toFixed(2)} MB
                {apkStatus.minSdk ? ` · minSdk ${apkStatus.minSdk}` : ''}
                {apkStatus.targetSdk ? ` · targetSdk ${apkStatus.targetSdk}` : ''}
                {' · dev.archpulse.app'}
              </div>
              {apkStatus.sha256 && (
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <span className="text-[11px] font-mono text-slate-400 break-all">
                    SHA-256: {apkStatus.sha256.slice(0, 16)}…{apkStatus.sha256.slice(-12)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText('apk-sha256', apkStatus.sha256 ?? '')}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap"
                  >
                    {copiedKey === 'apk-sha256' ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedKey === 'apk-sha256' ? 'Copied' : 'Copy SHA-256'}
                  </button>
                </div>
              )}
            </div>
            <a
              href={apkStatus.downloadUrl}
              download={apkStatus.filename ?? 'archpulse-debug.apk'}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-sky-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap shrink-0 min-h-[44px]"
            >
              <Download className="h-4 w-4" />
              Download APK
            </a>
          </div>
        )}

        <pre className="rounded-lg border border-slate-800 bg-[#090B0E] px-3.5 py-3 font-mono text-xs text-sky-200 whitespace-pre-wrap break-all max-h-40 overflow-y-auto leading-relaxed">
          {activeOneLineCommand}
        </pre>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-400 leading-relaxed">
            {installTab === 'arch' &&
              (isUsingRemoteUrl
                ? 'Installs dependencies, enables sshd & ydotool, writes the systemd user service, and starts the bridge.'
                : 'Running locally: uses an offline base64 command that sets up the same Arch daemon without external hosting.')}
            {installTab === 'phone' &&
              'Detects Termux, Debian/Mobian, or Arch Linux automatically, creates your Ed25519 key, writes ~/.ssh/config, and copies your key.'}
            {installTab === 'android' &&
              'Run this on your Arch Linux workstation to compile the Capacitor Android project and install the APK over ADB.'}
          </p>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void copyText(`oneline-${installTab}`, activeOneLineCommand)}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap min-h-[44px]"
            >
              {copiedKey === `oneline-${installTab}` ? (
                <Check className="h-4 w-4" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              {copiedKey === `oneline-${installTab}` ? 'Copied Command' : 'Copy Command'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (installTab === 'arch') {
                  downloadFile('install-archpulse-arch.sh', archInstallScript);
                } else if (installTab === 'phone') {
                  downloadFile('install-archpulse-phone.sh', phoneInstallScript);
                } else {
                  downloadFile('build-android-apk.sh', ANDROID_APK_BUILD_SCRIPT);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090B0E] px-4 py-2.5 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap min-h-[44px]"
            >
              <Download className="h-4 w-4" />
              Download .sh
            </button>
          </div>
        </div>
      </section>

      {/* Section 3: Encrypted Communication Bridge + SSH Tunnel + Ollama Config */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-6 rounded-xl border border-slate-800 bg-[#11151B] p-5 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-sky-400" />
              <h2 className="text-base font-semibold text-slate-50">Encrypted Phone-to-Arch Bridge</h2>
            </div>
            <span
              className={`text-xs font-medium ${
                connectionState === 'connected'
                  ? 'text-emerald-400'
                  : connectionState === 'error'
                    ? 'text-red-400'
                    : 'text-slate-400'
              }`}
            >
              {connectionState === 'connected'
                ? 'Live Encrypted'
                : connectionState === 'connecting'
                  ? 'Handshaking...'
                  : connectionState === 'error'
                    ? 'Connection Error'
                    : 'Sandbox Active'}
            </span>
          </div>

          <div
            role="group"
            aria-label="Bridge transport mode"
            className="grid grid-cols-3 gap-2"
          >
            <button
              type="button"
              onClick={() => {
                setSelectedTransport('ssh-tunnel');
                onChangeEndpointUrl('ws://127.0.0.1:8765');
              }}
              className={`rounded-lg border px-3 py-2.5 text-xs font-medium min-h-[42px] transition-colors ${
                selectedTransport === 'ssh-tunnel'
                  ? 'border-sky-400 bg-sky-500/15 text-sky-300'
                  : 'border-slate-800 bg-[#090B0E] text-slate-400 hover:text-slate-200'
              }`}
            >
              SSH Tunnel
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedTransport('wss-tls');
                if (endpointUrl.startsWith('ws://')) {
                  onChangeEndpointUrl(`wss://${archHost || 'arch.local'}:8765`);
                }
              }}
              className={`rounded-lg border px-3 py-2.5 text-xs font-medium min-h-[42px] transition-colors ${
                selectedTransport === 'wss-tls'
                  ? 'border-sky-400 bg-sky-500/15 text-sky-300'
                  : 'border-slate-800 bg-[#090B0E] text-slate-400 hover:text-slate-200'
              }`}
            >
              TLS WebSocket
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedTransport('sandbox');
                onDisconnectBridge();
              }}
              className={`rounded-lg border px-3 py-2.5 text-xs font-medium min-h-[42px] transition-colors ${
                transportMode === 'sandbox' && selectedTransport === 'sandbox'
                  ? 'border-sky-400 bg-sky-500/15 text-sky-300'
                  : 'border-slate-800 bg-[#090B0E] text-slate-400 hover:text-slate-200'
              }`}
            >
              Sandbox Mode
            </button>
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="bridge-endpoint-input" className="block text-xs text-slate-400 mb-1">
                WebSocket Bridge Endpoint ({selectedTransport === 'wss-tls' ? 'requires wss://' : 'SSH loopback 127.0.0.1'})
              </label>
              <input
                id="bridge-endpoint-input"
                type="text"
                value={endpointUrl}
                onChange={(e) => onChangeEndpointUrl(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#090B0E] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none min-h-[42px]"
              />
              {!endpointCheck.valid && selectedTransport !== 'sandbox' && (
                <p className="mt-1 text-xs text-red-400">{endpointCheck.reason}</p>
              )}
              {connectionError && (
                <p className="mt-1 text-xs text-red-400">{connectionError}</p>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="pairing-token-input" className="text-xs text-slate-400">
                  HMAC-SHA256 Signing Token (Anti-Replay)
                </label>
                <button
                  type="button"
                  onClick={onRegenerateToken}
                  className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300"
                >
                  <RefreshCw className="h-3 w-3" />
                  Rotate
                </button>
              </div>
              <input
                id="pairing-token-input"
                type="text"
                value={pairingToken}
                onChange={(e) => onChangePairingToken(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#090B0E] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none min-h-[42px]"
              />
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="ollama-model-select" className="block text-xs text-slate-400">
                  Active Desktop Ollama Model
                </label>
                <div className="flex items-center gap-2">
                  <input
                    ref={modelFileInputRef}
                    type="file"
                    accept=".gguf,.modelfile,.txt,*"
                    onChange={(e) => void handleSelectModelFile(e)}
                    className="hidden"
                    aria-label="Load custom GGUF or Modelfile from device"
                  />
                  <button
                    type="button"
                    onClick={() => modelFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090B0E] px-3 py-1.5 text-xs font-medium text-sky-300 hover:border-sky-400 whitespace-nowrap min-h-[36px]"
                  >
                    <FileUp className="h-3.5 w-3.5" />
                    Load Model File
                  </button>
                </div>
              </div>
              <select
                id="ollama-model-select"
                value={ollamaModel}
                onChange={(e) => onChangeOllamaModel(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#090B0E] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none min-h-[42px]"
              >
                {allModelOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>

              {modelFeedback && (
                <p className="text-xs text-emerald-400 leading-relaxed">{modelFeedback}</p>
              )}

              {pendingModel && (
                <div className="rounded-lg border border-sky-500/40 bg-[#090B0E] p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-medium text-slate-100 break-all">
                      {pendingModel.fileName} · {formatBytesCompact(pendingModel.sizeBytes)}
                    </div>
                    <span
                      className={`text-[11px] font-mono ${
                        pendingModel.sourceType === 'gguf'
                          ? pendingModel.ggufValid
                            ? 'text-emerald-400'
                            : 'text-amber-400'
                          : 'text-sky-400'
                      }`}
                    >
                      {pendingModel.sourceType === 'gguf'
                        ? pendingModel.ggufValid
                          ? `GGUF v${pendingModel.ggufVersion} valid`
                          : 'GGUF header unverified'
                        : pendingModel.truncated
                          ? 'Modelfile (256 KB preview)'
                          : 'Modelfile'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="custom-model-name" className="block text-[11px] text-slate-400 mb-1">
                        Ollama Model Name
                      </label>
                      <input
                        id="custom-model-name"
                        type="text"
                        value={pendingModel.name}
                        onChange={(e) =>
                          setPendingModel({ ...pendingModel, name: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-700 bg-[#11151B] px-2.5 py-2 font-mono text-xs text-slate-100 min-h-[38px]"
                      />
                    </div>
                    <div>
                      <label htmlFor="custom-model-path" className="block text-[11px] text-slate-400 mb-1">
                        Desktop Path on Arch
                      </label>
                      <input
                        id="custom-model-path"
                        type="text"
                        value={pendingModel.desktopPath}
                        onChange={(e) => {
                          const nextPath = e.target.value;
                          setPendingModel({
                            ...pendingModel,
                            desktopPath: nextPath,
                            modelfileContent:
                              pendingModel.sourceType === 'gguf'
                                ? generateModelfileFromGguf(nextPath)
                                : pendingModel.modelfileContent,
                          });
                        }}
                        className="w-full rounded-lg border border-slate-700 bg-[#11151B] px-2.5 py-2 font-mono text-xs text-slate-100 min-h-[38px]"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="custom-modelfile-text" className="block text-[11px] text-slate-400 mb-1">
                      Modelfile Recipe (Plain Text)
                    </label>
                    <textarea
                      id="custom-modelfile-text"
                      rows={4}
                      value={pendingModel.modelfileContent}
                      onChange={(e) =>
                        setPendingModel({ ...pendingModel, modelfileContent: e.target.value })
                      }
                      className="w-full rounded-lg border border-slate-700 bg-[#11151B] px-2.5 py-2 font-mono text-[11px] text-slate-200 leading-relaxed"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSavePendingLocal}
                      className="rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 min-h-[40px]"
                    >
                      Save &amp; Use Locally
                    </button>
                    <button
                      type="button"
                      disabled={isRegisteringModel}
                      onClick={() => void handleRegisterPendingInOllama()}
                      className="rounded-lg border border-sky-400/70 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/20 disabled:opacity-50 min-h-[40px]"
                    >
                      {isRegisteringModel ? 'Registering...' : 'Stage & Register in Ollama'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingModel(null)}
                      className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-400 hover:text-slate-200 min-h-[40px]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {customModels.length > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="text-[11px] text-slate-400">Saved Custom Models ({customModels.length})</div>
                  {customModels.map((cm) => {
                    const scpCmd = buildScpModelUploadCommand({
                      localFileName: cm.fileName,
                      sshUser,
                      archHost,
                      sshPort,
                      desktopPath: cm.desktopPath,
                      identityFile,
                    });
                    const slug = cm.name.replace(/[^a-z0-9_-]/g, '_');
                    const createCmd = buildOllamaCreateCommand(cm.name, `~/models/${slug}.Modelfile`);
                    return (
                      <div
                        key={cm.id}
                        className="rounded-lg border border-slate-800 bg-[#090B0E] px-3 py-2.5 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-mono text-xs text-slate-100 break-all">{cm.name}</div>
                            <div className="text-[11px] text-slate-400 break-all">
                              {cm.sourceType.toUpperCase()} · {formatBytesCompact(cm.sizeBytes)}
                              {cm.registeredInOllama ? ' · Registered' : ' · Local only'}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onChangeOllamaModel(cm.name)}
                              className="rounded border border-slate-700 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:border-sky-400 min-h-[32px]"
                            >
                              Use
                            </button>
                            {cm.sourceType === 'gguf' && (
                              <button
                                type="button"
                                onClick={() => void copyText(`scp-${cm.id}`, scpCmd)}
                                className="rounded border border-slate-700 px-2.5 py-1 text-[11px] text-slate-200 hover:border-slate-500 min-h-[32px]"
                              >
                                {copiedKey === `scp-${cm.id}` ? 'Copied scp' : 'Copy scp'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void copyText(`create-${cm.id}`, createCmd)}
                              className="rounded border border-slate-700 px-2.5 py-1 text-[11px] text-slate-200 hover:border-slate-500 min-h-[32px]"
                            >
                              {copiedKey === `create-${cm.id}` ? 'Copied' : 'Copy ollama create'}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await onRegisterCustomModel(cm);
                                setModelFeedback(res.message);
                              }}
                              className="rounded border border-sky-500/50 px-2.5 py-1 text-[11px] text-sky-300 hover:bg-sky-500/10 min-h-[32px]"
                            >
                              Register
                            </button>
                            <button
                              type="button"
                              onClick={() => onRemoveCustomModel(cm.id)}
                              aria-label={`Remove ${cm.name}`}
                              className="rounded border border-slate-800 p-1.5 text-slate-400 hover:text-red-400 min-h-[32px] min-w-[32px] inline-flex items-center justify-center"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-slate-300 pt-1">
              <input
                type="checkbox"
                checked={compactProtocol}
                onChange={(e) => onChangeCompactProtocol(e.target.checked)}
                className="accent-sky-400 h-4 w-4"
              />
              Compact v2 wire frames (low-overhead mobile NDJSON + chunk streaming)
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {connectionState === 'connected' ? (
              <button
                type="button"
                onClick={onDisconnectBridge}
                className="rounded-lg border border-red-500/60 bg-red-950/30 px-4 py-2.5 text-xs font-semibold text-red-300 hover:bg-red-900/40 min-h-[42px]"
              >
                Disconnect Bridge
              </button>
            ) : (
              <button
                type="button"
                disabled={selectedTransport !== 'sandbox' && !endpointCheck.valid}
                onClick={() => void onConnectBridge(selectedTransport, endpointUrl)}
                className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-45 min-h-[42px]"
              >
                <ShieldCheck className="h-4 w-4" />
                {selectedTransport === 'sandbox' ? 'Use Built-In Sandbox' : 'Connect Encrypted Bridge'}
              </button>
            )}

            {isInstallable && !isInstalled && (
              <button
                type="button"
                onClick={() => void install()}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-[#090B0E] px-4 py-2.5 text-xs font-medium text-slate-200 hover:border-slate-600 min-h-[42px]"
              >
                <Smartphone className="h-4 w-4 text-sky-400" />
                Install Phone App (PWA)
              </button>
            )}
          </div>
        </section>

        {/* Right: SSH Ed25519 Keys, Lightweight Protocols & Arch Daemon */}
        <section className="lg:col-span-6 rounded-xl border border-slate-800 bg-[#11151B] p-5 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-50">Linux Phone SSH Keys &amp; Lightweight Protocol</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Authenticate your Linux phone with Ed25519 keys, ControlMaster multiplexing, zlib compression, and optional zero-port NDJSON stdio.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="ssh-user" className="block text-xs text-slate-400 mb-1">
                Arch Username
              </label>
              <input
                id="ssh-user"
                type="text"
                value={sshUser}
                onChange={(e) => setSshUser(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#090B0E] px-3 py-2 font-mono text-xs text-slate-100 min-h-[40px]"
              />
            </div>
            <div>
              <label htmlFor="ssh-host" className="block text-xs text-slate-400 mb-1">
                Arch Host / Tailscale IP
              </label>
              <input
                id="ssh-host"
                type="text"
                value={archHost}
                onChange={(e) => setArchHost(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#090B0E] px-3 py-2 font-mono text-xs text-slate-100 min-h-[40px]"
              />
            </div>
            <div>
              <label htmlFor="ssh-port" className="block text-xs text-slate-400 mb-1">
                SSH Port
              </label>
              <input
                id="ssh-port"
                type="number"
                value={sshPort}
                onChange={(e) => setSshPort(Number(e.target.value) || 22)}
                className="w-full rounded-lg border border-slate-700/80 bg-[#090B0E] px-3 py-2 font-mono text-xs text-slate-100 min-h-[40px]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="ssh-identity-file" className="block text-xs text-slate-400 mb-1">
              Phone Ed25519 Key Path
            </label>
            <input
              id="ssh-identity-file"
              type="text"
              value={identityFile}
              onChange={(e) => setIdentityFile(e.target.value)}
              className="w-full rounded-lg border border-slate-700/80 bg-[#090B0E] px-3 py-2 font-mono text-xs text-slate-100 min-h-[40px]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeOllamaForward}
                onChange={(e) => setIncludeOllamaForward(e.target.checked)}
                className="accent-sky-400 h-4 w-4"
              />
              Forward Ollama port (11434)
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={allowElevated}
                onChange={(e) => setAllowElevated(e.target.checked)}
                className="accent-sky-400 h-4 w-4"
              />
              Allow elevated sudo commands
            </label>
          </div>

          {/* Protocol Layer Sub-Tabs */}
          <div role="group" aria-label="SSH communication layer options" className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'tunnel', label: 'SSH Tunnel' },
                { id: 'stdio', label: 'Zero-Port Stdio' },
                { id: 'keys', label: 'Ed25519 Keys' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSshPanelTab(tab.id)}
                className={`rounded-lg border px-2.5 py-2 text-xs font-medium whitespace-nowrap min-h-[40px] transition-colors ${
                  sshPanelTab === tab.id
                    ? 'border-sky-400 bg-sky-500/15 text-sky-300'
                    : 'border-slate-800 bg-[#090B0E] text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {sshPanelTab === 'tunnel' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Multiplexed SSH Tunnel (-C + ControlMaster)</span>
                <button
                  type="button"
                  onClick={() => void copyText('ssh', sshCommand)}
                  className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300"
                >
                  {copiedKey === 'ssh' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedKey === 'ssh' ? 'Copied' : 'Copy SSH'}
                </button>
              </div>
              <pre className="rounded-lg border border-slate-800 bg-[#090B0E] px-3 py-2.5 font-mono text-xs text-sky-200 whitespace-pre-wrap break-all leading-relaxed">
                {sshCommand}
              </pre>
            </div>
          )}

          {sshPanelTab === 'stdio' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Zero-Port NDJSON over SSH Pipe (--stdio)</span>
                <button
                  type="button"
                  onClick={() => void copyText('stdio', sshStdioCommand)}
                  className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300"
                >
                  {copiedKey === 'stdio' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedKey === 'stdio' ? 'Copied' : 'Copy Pipe'}
                </button>
              </div>
              <pre className="rounded-lg border border-slate-800 bg-[#090B0E] px-3 py-2.5 font-mono text-xs text-sky-200 whitespace-pre-wrap break-all leading-relaxed">
                {sshStdioCommand}
              </pre>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Runs compact v2 NDJSON frames directly over SSH stdin/stdout with zero open listening ports on your Arch desktop.
              </p>
            </div>
          )}

          {sshPanelTab === 'keys' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-400">Ed25519 Phone Authentication</span>
                <button
                  type="button"
                  disabled={isGeneratingKey}
                  onClick={() => void handleGenerateKeypair()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50 min-h-[36px]"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  {isGeneratingKey ? 'Generating...' : 'Generate Ed25519 Keypair'}
                </button>
              </div>

              {generatedKeypair ? (
                <div className="space-y-2 rounded-lg border border-slate-800 bg-[#090B0E] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-emerald-400">{generatedKeypair.fingerprint}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void copyText('pub', generatedKeypair.authorizedKeysEntry)}
                        className="text-sky-400 hover:text-sky-300 font-medium"
                      >
                        {copiedKey === 'pub' ? 'Copied Entry' : 'Copy authorized_keys'}
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadFile('id_ed25519_archpulse', generatedKeypair.privateKey)}
                        className="inline-flex items-center gap-1 text-slate-200 hover:text-sky-300 font-medium"
                      >
                        <Download className="h-3 w-3" />
                        Private Key
                      </button>
                    </div>
                  </div>
                  <pre className="font-mono text-[11px] text-slate-300 whitespace-pre-wrap break-all">
                    {generatedKeypair.authorizedKeysEntry}
                  </pre>
                </div>
              ) : (
                <div className="space-y-2">
                  <pre className="rounded-lg border border-slate-800 bg-[#090B0E] px-3 py-2 font-mono text-[11px] text-sky-200 whitespace-pre-wrap break-all leading-relaxed">
                    {`${sshKeySetup.keygenCmd}\n${sshKeySetup.copyIdCmd}`}
                  </pre>
                  <pre className="rounded-lg border border-slate-800 bg-[#090B0E] px-3 py-2 font-mono text-[11px] text-slate-300 whitespace-pre-wrap break-all leading-relaxed">
                    {sshKeySetup.sshConfigBlock}
                  </pre>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => downloadFile('archpulse_daemon.py', pythonScript)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap min-h-[40px]"
            >
              <Download className="h-3.5 w-3.5" />
              Download Daemon (.py)
            </button>
            <button
              type="button"
              onClick={() => downloadFile('archpulse.service', systemdUnit)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090B0E] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap min-h-[40px]"
            >
              <Download className="h-3.5 w-3.5" />
              Systemd Unit
            </button>
            <button
              type="button"
              onClick={() => void copyText('daemon', pythonScript)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090B0E] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap min-h-[40px]"
            >
              {copiedKey === 'daemon' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              Copy Script
            </button>
          </div>
        </section>
      </div>

      {/* Section 4: Native Android App Project (Capacitor + Gradle) */}
      <section className="rounded-xl border border-slate-800 bg-[#11151B] p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs text-slate-400">
              Runtime: <span className="font-mono text-sky-400">{getRuntimePlatformLabel()}</span> · App ID <span className="font-mono text-slate-300">dev.archpulse.app</span>
            </div>
            <h2 className="text-base font-semibold text-slate-50">Android App Download (Capacitor + Gradle APK)</h2>
            <p className="text-xs text-slate-400 max-w-2xl leading-relaxed">
              {apkStatus.available && apkStatus.filename
                ? `Compiled APK ready (${apkStatus.filename}, ${(apkStatus.sizeBytes / (1024 * 1024)).toFixed(2)} MB${apkStatus.minSdk ? `, minSdk ${apkStatus.minSdk}` : ''}${apkStatus.targetSdk ? `, targetSdk ${apkStatus.targetSdk}` : ''}). Download directly to your Android phone.`
                : 'No precompiled .apk exists on this server yet. Download the ready-to-build Android project ZIP or push with the GitHub Actions workflow to get an installable app-debug.apk automatically.'}
            </p>
            {apkStatus.available && apkStatus.sha256 && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400 break-all">
                <span>SHA-256: {apkStatus.sha256}</span>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {apkStatus.available && apkStatus.downloadUrl && (
              <a
                href={apkStatus.downloadUrl}
                download={apkStatus.filename ?? 'archpulse-debug.apk'}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap min-h-[44px]"
              >
                <Download className="h-4 w-4" />
                Download APK
              </a>
            )}
            <a
              href="/api/android/project.zip"
              download="archpulse-android-project.zip"
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2.5 text-xs font-semibold whitespace-nowrap min-h-[44px] ${
                apkStatus.available
                  ? 'border border-slate-700 bg-[#090B0E] text-slate-200 hover:border-slate-600'
                  : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
              }`}
            >
              <Download className="h-4 w-4" />
              Download Android Project (.zip)
            </a>
            <button
              type="button"
              onClick={() => downloadFile('android-apk.yml', GITHUB_ANDROID_APK_WORKFLOW_YML)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090B0E] px-3.5 py-2.5 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap min-h-[44px]"
            >
              <Download className="h-3.5 w-3.5" />
              Cloud APK Workflow (.yml)
            </button>
            <button
              type="button"
              onClick={() => downloadFile('build-android-apk.sh', ANDROID_APK_BUILD_SCRIPT)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090B0E] px-3.5 py-2.5 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap min-h-[44px]"
            >
              <Download className="h-3.5 w-3.5" />
              build-android-apk.sh
            </button>
            <button
              type="button"
              onClick={() => downloadFile('capacitor.config.json', CAPACITOR_CONFIG_JSON)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090B0E] px-3.5 py-2.5 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap min-h-[44px]"
            >
              <Download className="h-3.5 w-3.5" />
              capacitor.config.json
            </button>
          </div>
        </div>

        <pre className="rounded-lg border border-slate-800 bg-[#090B0E] px-3.5 py-2.5 font-mono text-xs text-slate-300 whitespace-pre-wrap break-all leading-relaxed">
          {`# Option A — Cloud APK (zero local Android SDK): push repo to GitHub -> Actions -> Build Android APK -> download ArchPulse-debug-apk\n# Option B — Build APK locally on Arch Linux:\nsudo pacman -S --needed nodejs npm jdk17-openjdk android-tools && npm install && npm run android:build\n# On Android phone (Termux) to forward bridge into the APK:\npkg install openssh && ssh -N -L 8765:127.0.0.1:8765 -i ~/.ssh/id_ed25519_archpulse ${sshUser}@${archHost}`}
        </pre>
      </section>
    </div>
  );
}
