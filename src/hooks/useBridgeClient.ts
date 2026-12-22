import { useCallback, useEffect, useRef, useState } from 'react';
import type { PendingCommandApproval } from '../components/SudoPermissionDialog';
import {
  assessCommandRisk,
  requiresExplicitPermission,
  searchArchCommands,
  type CommandRisk,
  type RiskAssessment,
} from '../lib/archCommands';
import {
  signBridgeEnvelope,
  toCompactWireFrame,
  validateBridgeEndpoint,
  type BridgeTransportMode,
} from '../lib/bridgeProtocol';
import {
  buildLocalDropResponse,
  createSandboxState,
  executeSandboxCommandOnState,
  getLiveSensorsSnapshotFromState,
} from '../lib/localSandboxEngine';
import {
  buildCustomModelRegistrationScript,
  sanitizeOllamaModelName,
  type CustomLocalModel,
} from '../lib/customModels';
import {
  evaluateOllamaDropDecision,
  type OllamaDropDecision,
} from '../lib/ollamaDecisionEngine';
import type { DropProfile } from '../lib/archCommands';
import { isAndroidNativeApp, triggerHapticImpact } from '../lib/nativeAndroid';

export interface DesktopSensors {
  hostname: string;
  kernel: string;
  powerProfile: 'power-saver' | 'balanced' | 'performance';
  cpuTempC: number;
  gpuTempC: number;
  nvmeTempC: number;
  cpuLoadPercent: number;
  gpuUtilPercent: number;
  vramUsedMb: number;
  vramTotalMb: number;
  ramUsedGb: number;
  ramTotalGb: number;
  zramRatio: string;
  fanRpm: number;
  packageWatts: number;
  ollamaModel: string;
  dropRunning: boolean;
  needleMode: boolean;
  dropCycles: number;
}

export interface ShellLogEntry {
  id: string;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  risk: CommandRisk;
  timestamp: string;
  transport: string;
  streaming?: boolean;
}

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  source: 'ollama' | 'planner' | 'system';
  suggestedCommand?: string;
  explanation?: string;
  ollamaRelayPrompt?: string;
  risk?: RiskAssessment;
  timestamp: string;
}

const DEFAULT_SENSORS: DesktopSensors = {
  hostname: 'arch-workstation',
  kernel: '6.14.3-arch1-1',
  powerProfile: 'balanced',
  cpuTempC: 48.2,
  gpuTempC: 53.6,
  nvmeTempC: 37.1,
  cpuLoadPercent: 16.4,
  gpuUtilPercent: 22.0,
  vramUsedMb: 9420,
  vramTotalMb: 16384,
  ramUsedGb: 16.3,
  ramTotalGb: 64,
  zramRatio: '2.84:1',
  fanRpm: 1410,
  packageWatts: 93.4,
  ollamaModel: 'qwen2.5-coder:14b',
  dropRunning: false,
  needleMode: false,
  dropCycles: 0,
};

function generateRandomToken(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function readStoredSetting(key: string, fallback: string): string {
  try {
    return window.localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

export function useBridgeClient() {
  const [transportMode, setTransportMode] = useState<BridgeTransportMode>('sandbox');
  const [endpointUrl, setEndpointUrl] = useState(() =>
    readStoredSetting('archpulse.endpointUrl', 'ws://127.0.0.1:8765')
  );
  const [pairingToken, setPairingToken] = useState<string>(() => {
    const saved = readStoredSetting('archpulse.pairingToken', '');
    if (saved) return saved;
    const fresh = generateRandomToken();
    try {
      window.localStorage.setItem('archpulse.pairingToken', fresh);
    } catch {
      // ignore
    }
    return fresh;
  });
  const [compactProtocol, setCompactProtocol] = useState(() =>
    readStoredSetting('archpulse.compactProtocol', 'true') !== 'false'
  );
  const [ollamaModel, setOllamaModel] = useState(() =>
    readStoredSetting('archpulse.ollamaModel', 'qwen2.5-coder:14b')
  );
  const [customModels, setCustomModels] = useState<CustomLocalModel[]>(() => {
    try {
      const raw = window.localStorage.getItem('archpulse.customModels');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as CustomLocalModel[]) : [];
    } catch {
      return [];
    }
  });
  const [connectionState, setConnectionState] = useState<'sandbox' | 'connecting' | 'connected' | 'error'>('sandbox');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<PendingCommandApproval | null>(null);
  const [sensors, setSensors] = useState<DesktopSensors>(DEFAULT_SENSORS);
  const [shellLogs, setShellLogs] = useState<ShellLogEntry[]>([
    {
      id: 'init-1',
      command: 'uname -a && ollama ps',
      stdout:
        'Linux arch-workstation 6.14.3-arch1-1 #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux\n' +
        'NAME                    ID              SIZE      PROCESSOR    UNTIL\n' +
        'qwen2.5-coder:14b       a8c42b109e2f    9.0 GB    100% GPU     4 minutes from now',
      stderr: '',
      exitCode: 0,
      risk: 'safe',
      timestamp: '20:39:10',
      transport: 'sandbox',
    },
  ]);
  const [chatHistory, setChatHistory] = useState<ChatTurn[]>([
    {
      id: 'welcome-1',
      role: 'assistant',
      text: 'ArchPulse ready. Describe any task for your Arch Linux desktop, query your local Ollama model, or stage commands directly below.',
      source: 'system',
      suggestedCommand: 'checkupdates && sensors -j',
      explanation: 'Safely lists pending Arch repo updates without modifying pacman state and reads kernel hwmon temperatures.',
      timestamp: '20:39:10',
    },
  ]);

  const wsRef = useRef<WebSocket | null>(null);
  const pendingResolvers = useRef<Map<string, (data: Record<string, unknown>) => void>>(new Map());
  const localSandboxRef = useRef(createSandboxState());

  useEffect(() => {
    try {
      window.localStorage.setItem('archpulse.endpointUrl', endpointUrl);
      window.localStorage.setItem('archpulse.pairingToken', pairingToken);
      window.localStorage.setItem('archpulse.compactProtocol', String(compactProtocol));
      window.localStorage.setItem('archpulse.ollamaModel', ollamaModel);
    } catch {
      // ignore storage quota errors
    }
  }, [compactProtocol, endpointUrl, ollamaModel, pairingToken]);

  const refreshSensors = useCallback(async () => {
    if (transportMode !== 'sandbox' && wsRef.current?.readyState === WebSocket.OPEN) {
      const env = await signBridgeEnvelope('ping', {}, pairingToken);
      wsRef.current.send(JSON.stringify(compactProtocol ? toCompactWireFrame(env) : env));
      return;
    }
    if (isAndroidNativeApp()) {
      setSensors(getLiveSensorsSnapshotFromState(localSandboxRef.current));
      return;
    }
    try {
      const res = await fetch('/api/sandbox/sensors');
      if (res.ok) {
        const data = (await res.json()) as DesktopSensors;
        setSensors(data);
        return;
      }
    } catch {
      // Fallback to local standalone sandbox state
    }
    setSensors(getLiveSensorsSnapshotFromState(localSandboxRef.current));
  }, [compactProtocol, pairingToken, transportMode]);

  useEffect(() => {
    refreshSensors();
    const timer = window.setInterval(refreshSensors, 2500);
    return () => window.clearInterval(timer);
  }, [refreshSensors]);

  const disconnectBridge = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setTransportMode('sandbox');
    setConnectionState('sandbox');
    setConnectionError(null);
  }, []);

  const connectBridge = useCallback(
    async (mode: BridgeTransportMode, url: string) => {
      if (mode === 'sandbox') {
        disconnectBridge();
        return;
      }

      const check = validateBridgeEndpoint(url, mode);
      if (!check.valid) {
        setConnectionState('error');
        setConnectionError(check.reason ?? 'Invalid bridge endpoint');
        return;
      }

      if (wsRef.current) {
        wsRef.current.close();
      }

      setTransportMode(mode);
      setEndpointUrl(check.normalizedUrl);
      setConnectionState('connecting');
      setConnectionError(null);

      try {
        const ws = new WebSocket(check.normalizedUrl);
        wsRef.current = ws;

        ws.onopen = async () => {
          setConnectionState('connected');
          setConnectionError(null);
          const pingEnv = await signBridgeEnvelope('ping', {}, pairingToken);
          ws.send(JSON.stringify(compactProtocol ? toCompactWireFrame(pingEnv) : pingEnv));
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
            if (msg.type === 'pong' && msg.sensors) {
              setSensors((prev) => ({ ...prev, ...(msg.sensors as Partial<DesktopSensors>) }));
            } else if (msg.type === 'exec_chunk' && typeof msg.id === 'string') {
              const chunkId = msg.id;
              const streamName = msg.stream === 'stderr' ? 'stderr' : 'stdout';
              const chunkText = String(msg.text ?? '');
              setShellLogs((prev) =>
                prev.map((entry) =>
                  entry.id === chunkId
                    ? {
                        ...entry,
                        stdout: streamName === 'stdout' ? entry.stdout + chunkText : entry.stdout,
                        stderr: streamName === 'stderr' ? entry.stderr + chunkText : entry.stderr,
                        streaming: true,
                      }
                    : entry
                )
              );
            } else if (msg.type === 'drop_tick') {
              setSensors((prev) => ({
                ...prev,
                dropRunning: true,
                needleMode: Boolean(msg.needle),
                dropCycles: Number(msg.cycle ?? prev.dropCycles + 1),
              }));
            } else if (msg.type === 'drop_state') {
              setSensors((prev) => ({
                ...prev,
                dropRunning: Boolean(msg.running),
                needleMode: Boolean(msg.needle),
              }));
            } else if (msg.type === 'error') {
              setConnectionError(String(msg.message ?? 'Bridge error'));
            }
            const id = typeof msg.id === 'string' ? msg.id : null;
            if (id && msg.type !== 'exec_chunk' && pendingResolvers.current.has(id)) {
              const resolve = pendingResolvers.current.get(id)!;
              pendingResolvers.current.delete(id);
              resolve(msg);
            }
          } catch {
            // ignore malformed frame
          }
        };

        ws.onerror = () => {
          setConnectionState('error');
          setConnectionError(
            mode === 'ssh-tunnel'
              ? 'Could not reach SSH local tunnel at ' + check.normalizedUrl + '. Start your SSH tunnel or switch to Sandbox.'
              : 'TLS WebSocket handshake failed at ' + check.normalizedUrl + '.'
          );
        };

        ws.onclose = () => {
          setConnectionState((prev) => (prev === 'error' ? 'error' : 'sandbox'));
        };
      } catch (err) {
        setConnectionState('error');
        setConnectionError(err instanceof Error ? err.message : 'Connection failed');
      }
    },
    [compactProtocol, disconnectBridge, pairingToken]
  );

  const executeCommand = useCallback(
    async (command: string, approved = false): Promise<ShellLogEntry | null> => {
      const trimmed = command.trim();
      if (!trimmed) return null;

      const decision = requiresExplicitPermission(trimmed);
      if (decision.required && !approved) {
        setPendingApproval({
          command: trimmed,
          decision,
          transport: transportMode !== 'sandbox' && wsRef.current?.readyState === WebSocket.OPEN ? transportMode : 'sandbox',
        });
        return null;
      }

      const assessment = assessCommandRisk(trimmed);
      const timeLabel = new Date().toLocaleTimeString([], { hour12: false });

      if (transportMode !== 'sandbox' && wsRef.current?.readyState === WebSocket.OPEN) {
        const envelope = await signBridgeEnvelope(
          'exec',
          { command: trimmed, approved: decision.required ? approved : false },
          pairingToken
        );
        const initialEntry: ShellLogEntry = {
          id: envelope.id,
          command: trimmed,
          stdout: '',
          stderr: '',
          exitCode: 0,
          risk: assessment.risk,
          timestamp: timeLabel,
          transport: transportMode,
          streaming: true,
        };
        setShellLogs((prev) => [initialEntry, ...prev].slice(0, 40));

        const wirePayload = compactProtocol ? toCompactWireFrame(envelope) : envelope;
        const result = await new Promise<Record<string, unknown>>((resolve) => {
          pendingResolvers.current.set(envelope.id, resolve);
          wsRef.current?.send(JSON.stringify(wirePayload));
          window.setTimeout(() => {
            if (pendingResolvers.current.has(envelope.id)) {
              pendingResolvers.current.delete(envelope.id);
              resolve({ exitCode: 124, stdout: '', stderr: 'Bridge timed out waiting for desktop response' });
            }
          }, 30000);
        });

        const finalEntry: ShellLogEntry = {
          id: envelope.id,
          command: trimmed,
          stdout: String(result.stdout ?? ''),
          stderr: String(result.stderr ?? ''),
          exitCode: Number(result.exitCode ?? 0),
          risk: assessment.risk,
          timestamp: timeLabel,
          transport: transportMode,
          streaming: false,
        };
        setShellLogs((prev) =>
          prev.map((item) => (item.id === envelope.id ? finalEntry : item))
        );
        return finalEntry;
      }

      if (!isAndroidNativeApp()) {
        try {
          const res = await fetch('/api/sandbox/execute', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ command: trimmed, approved }),
          });
          const contentType = res.headers.get('content-type') || '';
          if (contentType.includes('application/json')) {
            const data = await res.json();
            if (data.sensors) {
              setSensors(data.sensors as DesktopSensors);
            }

            const entry: ShellLogEntry = {
              id: `cmd-${Date.now()}`,
              command: trimmed,
              stdout: String(data.stdout ?? ''),
              stderr: String(data.stderr ?? data.error ?? ''),
              exitCode: Number(data.exitCode ?? (res.ok ? 0 : 1)),
              risk: assessment.risk,
              timestamp: timeLabel,
              transport: 'sandbox',
            };
            setShellLogs((prev) => [entry, ...prev].slice(0, 40));
            return entry;
          }
        } catch {
          // Fall through to standalone local sandbox engine
        }
      }

      const localResult = executeSandboxCommandOnState(trimmed, localSandboxRef.current);
      const localSensors = getLiveSensorsSnapshotFromState(localSandboxRef.current);
      setSensors(localSensors);
      const entry: ShellLogEntry = {
        id: `cmd-${Date.now()}`,
        command: trimmed,
        stdout: localResult.stdout,
        stderr: localResult.stderr,
        exitCode: localResult.exitCode,
        risk: assessment.risk,
        timestamp: timeLabel,
        transport: isAndroidNativeApp() ? 'android-local' : 'sandbox',
      };
      setShellLogs((prev) => [entry, ...prev].slice(0, 40));
      return entry;
    },
    [compactProtocol, pairingToken, transportMode]
  );

  const approvePendingCommand = useCallback(async () => {
    if (!pendingApproval) return null;
    const cmd = pendingApproval.command;
    setPendingApproval(null);
    void triggerHapticImpact('medium');
    return executeCommand(cmd, true);
  }, [executeCommand, pendingApproval]);

  const denyPendingCommand = useCallback(() => {
    if (!pendingApproval) return;
    const cmd = pendingApproval.command;
    const risk = pendingApproval.decision.assessment.risk;
    setPendingApproval(null);
    setShellLogs((prev) => [
      {
        id: `denied-${Date.now()}`,
        command: cmd,
        stdout: '',
        stderr: 'Permission denied: elevated command execution cancelled by user.',
        exitCode: 126,
        risk,
        timestamp: new Date().toLocaleTimeString([], { hour12: false }),
        transport: pendingApproval.transport,
      },
      ...prev,
    ].slice(0, 40));
  }, [pendingApproval]);

  const sendBotPrompt = useCallback(
    async (prompt: string, target: 'planner' | 'ollama', needleMode: boolean) => {
      const trimmed = prompt.trim();
      if (!trimmed) return;
      const nowLabel = new Date().toLocaleTimeString([], { hour12: false });

      setChatHistory((prev) => [
        ...prev,
        {
          id: `u-${Date.now()}`,
          role: 'user',
          text: trimmed,
          source: target,
          timestamp: nowLabel,
        },
      ]);

      if (target === 'ollama') {
        if (transportMode !== 'sandbox' && wsRef.current?.readyState === WebSocket.OPEN) {
          const envelope = await signBridgeEnvelope(
            'ollama_chat',
            { model: ollamaModel, prompt: trimmed },
            pairingToken
          );
          const wirePayload = compactProtocol ? toCompactWireFrame(envelope) : envelope;
          const msg = await new Promise<Record<string, unknown>>((resolve) => {
            pendingResolvers.current.set(envelope.id, resolve);
            wsRef.current?.send(JSON.stringify(wirePayload));
            window.setTimeout(() => {
              if (pendingResolvers.current.has(envelope.id)) {
                pendingResolvers.current.delete(envelope.id);
                resolve({ type: 'ollama_error', error: 'Timed out waiting for desktop Ollama response.' });
              }
            }, 30000);
          });

          setChatHistory((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              text:
                msg.type === 'ollama_reply'
                  ? String(msg.reply ?? '')
                  : `Ollama bridge error: ${String(msg.error ?? 'Unknown error')}`,
              source: 'ollama',
              timestamp: new Date().toLocaleTimeString([], { hour12: false }),
            },
          ]);
          return;
        }
      }

      try {
        const res = await fetch('/api/ai/command-plan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: trimmed, ollamaModel, needleMode }),
        });
        const data = await res.json();
        if (!res.ok) {
          setChatHistory((prev) => [
            ...prev,
            {
              id: `err-${Date.now()}`,
              role: 'assistant',
              text: String(data.error ?? 'Command planner request failed.'),
              source: 'system',
              timestamp: new Date().toLocaleTimeString([], { hour12: false }),
            },
          ]);
          return;
        }
        setChatHistory((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: String(data.reply ?? ''),
            source: target === 'ollama' ? 'ollama' : 'planner',
            suggestedCommand: data.suggestedCommand,
            explanation: data.explanation,
            ollamaRelayPrompt: data.ollamaRelayPrompt,
            risk: data.risk,
            timestamp: new Date().toLocaleTimeString([], { hour12: false }),
          },
        ]);
      } catch {
        const hits = searchArchCommands(trimmed, 'All');
        const matched = hits[0];
        if (matched) {
          setChatHistory((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              text: `Matched "${matched.name}" from ArchPulse offline command catalog. Connect your SSH tunnel or WSS bridge in Bridge & Sensors to query ${ollamaModel} directly on your Arch desktop.`,
              source: 'planner',
              suggestedCommand: matched.template,
              explanation: `${matched.summary} ${matched.howToRun}`,
              risk: assessCommandRisk(matched.template),
              timestamp: new Date().toLocaleTimeString([], { hour12: false }),
            },
          ]);
        } else {
          setChatHistory((prev) => [
            ...prev,
            {
              id: `err-${Date.now()}`,
              role: 'assistant',
              text: 'Standalone offline mode active. Pair your SSH bridge in Bridge & Sensors to reach your desktop Ollama AI, or stage any shell command directly on the right.',
              source: 'system',
              timestamp: new Date().toLocaleTimeString([], { hour12: false }),
            },
          ]);
        }
      }
    },
    [compactProtocol, ollamaModel, pairingToken, transportMode]
  );

  const setPowerProfile = useCallback(
    async (profile: 'power-saver' | 'balanced' | 'performance') => {
      void triggerHapticImpact('light');
      if (transportMode !== 'sandbox' && wsRef.current?.readyState === WebSocket.OPEN) {
        await executeCommand(`powerprofilesctl set ${profile}`);
        setSensors((prev) => ({ ...prev, powerProfile: profile }));
        return;
      }
      if (!isAndroidNativeApp()) {
        try {
          const res = await fetch('/api/sandbox/power-profile', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ profile }),
          });
          if (res.ok) {
            const data = (await res.json()) as DesktopSensors;
            setSensors(data);
            return;
          }
        } catch {
          // fall back to local sandbox
        }
      }
      localSandboxRef.current.powerProfile = profile;
      setSensors(getLiveSensorsSnapshotFromState(localSandboxRef.current));
    },
    [executeCommand, transportMode]
  );

  const setDropState = useCallback(
    async (running: boolean, needle: boolean, profileId: string, intervalMs: number) => {
      void triggerHapticImpact(needle ? 'heavy' : 'medium');
      if (transportMode !== 'sandbox' && wsRef.current?.readyState === WebSocket.OPEN) {
        const env = await signBridgeEnvelope(
          running ? 'drop_start' : 'drop_stop',
          { needle, profileId, intervalMs },
          pairingToken
        );
        wsRef.current.send(JSON.stringify(compactProtocol ? toCompactWireFrame(env) : env));
        setSensors((prev) => ({ ...prev, dropRunning: running, needleMode: needle }));
        return;
      }

      if (!isAndroidNativeApp()) {
        try {
          const res = await fetch('/api/sandbox/dropbot', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ running, needle, profileId }),
          });
          if (res.ok) {
            const data = await res.json();
            if (data.sensors) {
              setSensors(data.sensors as DesktopSensors);
              return;
            }
          }
        } catch {
          // fall back to local sandbox
        }
      }
      const localRes = buildLocalDropResponse(localSandboxRef.current, running, needle, profileId);
      setSensors(localRes.sensors);
    },
    [compactProtocol, pairingToken, transportMode]
  );

  const persistCustomModels = useCallback((next: CustomLocalModel[]) => {
    setCustomModels(next);
    try {
      window.localStorage.setItem('archpulse.customModels', JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const addCustomModel = useCallback(
    (model: CustomLocalModel) => {
      const safeModel = { ...model, name: sanitizeOllamaModelName(model.name) };
      persistCustomModels([
        safeModel,
        ...customModels.filter((m) => m.name !== safeModel.name && m.id !== safeModel.id),
      ]);
      setOllamaModel(safeModel.name);
      void triggerHapticImpact('light');
    },
    [customModels, persistCustomModels]
  );

  const removeCustomModel = useCallback(
    (id: string) => {
      const next = customModels.filter((m) => m.id !== id);
      persistCustomModels(next);
      void triggerHapticImpact('light');
    },
    [customModels, persistCustomModels]
  );

  const registerCustomModelInOllama = useCallback(
    async (model: CustomLocalModel): Promise<{ ok: boolean; message: string }> => {
      const safeName = sanitizeOllamaModelName(model.name);
      const script = buildCustomModelRegistrationScript({
        name: safeName,
        desktopPath: model.desktopPath,
        modelfileContent: model.modelfileContent,
      });

      if (transportMode !== 'sandbox' && wsRef.current?.readyState === WebSocket.OPEN) {
        await executeCommand(script, true);
        const updated = customModels.some((m) => m.id === model.id)
          ? customModels.map((m) =>
              m.id === model.id ? { ...m, name: safeName, registeredInOllama: true } : m
            )
          : [{ ...model, name: safeName, registeredInOllama: true }, ...customModels];
        persistCustomModels(updated);
        setOllamaModel(safeName);
        return { ok: true, message: `Dispatched Modelfile & ollama create for ${safeName} over encrypted bridge.` };
      }

      if (!isAndroidNativeApp()) {
        try {
          const res = await fetch('/api/sandbox/custom-models', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: safeName,
              sourceType: model.sourceType,
              desktopPath: model.desktopPath,
              fileName: model.fileName,
            }),
          });
          if (res.ok) {
            const data = await res.json();
            if (data.sensors) setSensors(data.sensors as DesktopSensors);
          }
        } catch {
          // fallback locally
        }
      }

      localSandboxRef.current.ollamaLoadedModel = safeName;
      setSensors(getLiveSensorsSnapshotFromState(localSandboxRef.current));
      const updated = customModels.some((m) => m.id === model.id)
        ? customModels.map((m) =>
            m.id === model.id ? { ...m, name: safeName, registeredInOllama: true } : m
          )
        : [{ ...model, name: safeName, registeredInOllama: true }, ...customModels];
      persistCustomModels(updated);
      setOllamaModel(safeName);
      void triggerHapticImpact('medium');
      return {
        ok: true,
        message:
          model.sourceType === 'gguf'
            ? `Staged ${safeName} in sandbox. Upload the .gguf binary via the scp command below, then run ollama create on Arch.`
            : `Registered ${safeName} in sandbox and selected as active Ollama model.`,
      };
    },
    [customModels, executeCommand, persistCustomModels, transportMode]
  );

  const runOllamaDropDecision = useCallback(
    async (params: {
      cue: string;
      profile: DropProfile;
      targetFps: 60 | 120 | 144 | 240;
      currentNeedle: boolean;
    }): Promise<OllamaDropDecision> => {
      void triggerHapticImpact('light');
      if (!isAndroidNativeApp()) {
        try {
          const res = await fetch('/api/sandbox/ollama-decision', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: ollamaModel,
              cue: params.cue,
              profile: params.profile,
              targetFps: params.targetFps,
              currentNeedle: params.currentNeedle,
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as OllamaDropDecision;
            return data;
          }
        } catch {
          // fall back to local decision advisor
        }
      }
      return evaluateOllamaDropDecision({
        model: ollamaModel,
        cue: params.cue,
        profile: params.profile,
        targetFps: params.targetFps,
        currentNeedle: params.currentNeedle,
        source: transportMode !== 'sandbox' && connectionState === 'connected' ? 'ollama' : 'sandbox',
      });
    },
    [connectionState, ollamaModel, transportMode]
  );

  const regenerateToken = useCallback(() => {
    setPairingToken(generateRandomToken());
  }, []);

  return {
    transportMode,
    endpointUrl,
    setEndpointUrl,
    pairingToken,
    setPairingToken,
    regenerateToken,
    compactProtocol,
    setCompactProtocol,
    ollamaModel,
    setOllamaModel,
    customModels,
    addCustomModel,
    removeCustomModel,
    registerCustomModelInOllama,
    runOllamaDropDecision,
    connectionState,
    connectionError,
    pendingApproval,
    approvePendingCommand,
    denyPendingCommand,
    sensors,
    shellLogs,
    chatHistory,
    connectBridge,
    disconnectBridge,
    executeCommand,
    sendBotPrompt,
    setPowerProfile,
    setDropState,
  };
}
