export type BridgeTransportMode = 'ssh-tunnel' | 'wss-tls' | 'sandbox';

export interface BridgeEndpointValidation {
  valid: boolean;
  normalizedUrl: string;
  transport: BridgeTransportMode;
  encrypted: boolean;
  reason?: string;
}

export interface SignedEnvelope<T = Record<string, unknown>> {
  id: string;
  timestamp: number;
  nonce: string;
  action: string;
  payload: T;
  signature: string;
}

export interface CompactWireEnvelope<T = Record<string, unknown>> {
  v: 2;
  id: string;
  ts: number;
  n: string;
  act: string;
  p: T;
  sig: string;
}

export function validateBridgeEndpoint(
  rawUrl: string,
  mode: BridgeTransportMode
): BridgeEndpointValidation {
  if (mode === 'sandbox') {
    return {
      valid: true,
      normalizedUrl: 'sandbox://arch-local',
      transport: 'sandbox',
      encrypted: true,
    };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      valid: false,
      normalizedUrl: '',
      transport: mode,
      encrypted: false,
      reason: 'Bridge endpoint URL is required.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      normalizedUrl: trimmed,
      transport: mode,
      encrypted: false,
      reason: 'Invalid WebSocket URL format (expected wss://... or ws://127.0.0.1:8765).',
    };
  }

  if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
    return {
      valid: false,
      normalizedUrl: trimmed,
      transport: mode,
      encrypted: false,
      reason: 'Protocol must be wss:// (TLS WebSocket) or ws://127.0.0.1 (SSH tunnel).',
    };
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';

  if (mode === 'wss-tls') {
    if (parsed.protocol !== 'wss:') {
      return {
        valid: false,
        normalizedUrl: trimmed,
        transport: mode,
        encrypted: false,
        reason: 'Direct network bridge requires wss:// TLS encryption.',
      };
    }
    return {
      valid: true,
      normalizedUrl: parsed.toString(),
      transport: 'wss-tls',
      encrypted: true,
    };
  }

  // ssh-tunnel mode
  if (parsed.protocol === 'ws:' && !isLoopback) {
    return {
      valid: false,
      normalizedUrl: trimmed,
      transport: mode,
      encrypted: false,
      reason: 'Unencrypted ws:// is only permitted over a loopback SSH tunnel (127.0.0.1 or localhost).',
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    transport: 'ssh-tunnel',
    encrypted: true,
  };
}

export function buildSshTunnelCommand(params: {
  sshUser: string;
  archHost: string;
  sshPort: number;
  localPort: number;
  remotePort: number;
  includeOllamaForward: boolean;
  identityFile?: string;
  enableCompression?: boolean;
  useControlMaster?: boolean;
}): string {
  const user = params.sshUser.trim() || 'archuser';
  const host = params.archHost.trim() || 'arch-desktop.local';
  const sshPort = Number.isFinite(params.sshPort) ? params.sshPort : 22;
  const localPort = Number.isFinite(params.localPort) ? params.localPort : 8765;
  const remotePort = Number.isFinite(params.remotePort) ? params.remotePort : 8765;
  const keyPath = params.identityFile?.trim();
  const keyFlag = keyPath ? ` -i ${keyPath} -o IdentitiesOnly=yes` : '';
  const compFlag = params.enableCompression !== false ? ' -C' : '';
  const muxFlag =
    params.useControlMaster !== false
      ? ' -o ControlMaster=auto -o ControlPath=~/.ssh/cm-%r@%h:%p -o ControlPersist=10m'
      : '';
  const portFlag = sshPort !== 22 ? ` -p ${sshPort}` : '';
  const ollamaForward = params.includeOllamaForward
    ? ` -L 11434:127.0.0.1:11434`
    : '';
  return `ssh -N${compFlag}${keyFlag}${muxFlag} -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes${portFlag} -L ${localPort}:127.0.0.1:${remotePort}${ollamaForward} ${user}@${host}`;
}

export function buildSshStdioExecCommand(params: {
  sshUser: string;
  archHost: string;
  sshPort: number;
  identityFile?: string;
}): string {
  const user = params.sshUser.trim() || 'archuser';
  const host = params.archHost.trim() || 'arch-desktop.local';
  const sshPort = Number.isFinite(params.sshPort) ? params.sshPort : 22;
  const keyPath = params.identityFile?.trim() || '~/.ssh/id_ed25519_archpulse';
  const portFlag = sshPort !== 22 ? ` -p ${sshPort}` : '';
  return `ssh -T -C -i ${keyPath} -o IdentitiesOnly=yes -o ControlMaster=auto -o ControlPath=~/.ssh/cm-%r@%h:%p -o ControlPersist=10m${portFlag} ${user}@${host} "python3 ~/.local/bin/archpulse_daemon.py --stdio"`;
}

export function buildSshKeySetupCommands(params: {
  sshUser: string;
  archHost: string;
  sshPort: number;
  identityFile?: string;
}): {
  keygenCmd: string;
  copyIdCmd: string;
  sshConfigBlock: string;
} {
  const user = params.sshUser.trim() || 'archuser';
  const host = params.archHost.trim() || 'arch-desktop.local';
  const sshPort = Number.isFinite(params.sshPort) ? params.sshPort : 22;
  const keyPath = params.identityFile?.trim() || '~/.ssh/id_ed25519_archpulse';
  const portFlag = sshPort !== 22 ? ` -p ${sshPort}` : '';

  const keygenCmd = `ssh-keygen -t ed25519 -a 64 -f ${keyPath} -C "archpulse-phone"`;
  const copyIdCmd = `ssh-copy-id -i ${keyPath}.pub${portFlag} ${user}@${host}`;
  const sshConfigBlock = [
    'Host archpulse',
    `  HostName ${host}`,
    `  User ${user}`,
    `  Port ${sshPort}`,
    `  IdentityFile ${keyPath}`,
    '  IdentitiesOnly yes',
    '  Compression yes',
    '  ControlMaster auto',
    '  ControlPath ~/.ssh/cm-%r@%h:%p',
    '  ControlPersist 10m',
    '  ServerAliveInterval 15',
    '  ServerAliveCountMax 3',
  ].join('\n');

  return { keygenCmd, copyIdCmd, sshConfigBlock };
}

export function canonicalEnvelopeString(params: {
  id: string;
  timestamp: number;
  nonce: string;
  action: string;
  payload: Record<string, unknown>;
}): string {
  return `${params.id}|${params.timestamp}|${params.nonce}|${params.action}|${JSON.stringify(params.payload)}`;
}

export function toCompactWireFrame<T extends Record<string, unknown>>(
  envelope: SignedEnvelope<T>
): CompactWireEnvelope<T> {
  return {
    v: 2,
    id: envelope.id,
    ts: envelope.timestamp,
    n: envelope.nonce,
    act: envelope.action,
    p: envelope.payload,
    sig: envelope.signature,
  };
}

function isCompactEnvelope<T>(
  raw: CompactWireEnvelope<T> | SignedEnvelope<T>
): raw is CompactWireEnvelope<T> {
  return 'v' in raw && raw.v === 2;
}

export function fromCompactWireFrame<T = Record<string, unknown>>(
  raw: CompactWireEnvelope<T> | SignedEnvelope<T>
): SignedEnvelope<T> {
  if (isCompactEnvelope(raw)) {
    return {
      id: raw.id,
      timestamp: raw.ts,
      nonce: raw.n,
      action: raw.act,
      payload: raw.p,
      signature: raw.sig,
    };
  }
  return raw;
}

export async function signBridgeEnvelope<T extends Record<string, unknown>>(
  action: string,
  payload: T,
  secretToken: string
): Promise<SignedEnvelope<T>> {
  const id = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `msg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const timestamp = Math.floor(Date.now() / 1000);
  const nonceBytes = new Uint8Array(12);
  crypto.getRandomValues(nonceBytes);
  const nonce = Array.from(nonceBytes, (b) => b.toString(16).padStart(2, '0')).join('');

  const canonical = canonicalEnvelopeString({ id, timestamp, nonce, action, payload });
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secretToken),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(canonical));
  const signature = Array.from(new Uint8Array(sigBuf), (b) => b.toString(16).padStart(2, '0')).join('');

  return { id, timestamp, nonce, action, payload, signature };
}

export async function verifyBridgeEnvelope(
  envelope: SignedEnvelope<Record<string, unknown>>,
  secretToken: string,
  nowSec: number = Math.floor(Date.now() / 1000)
): Promise<{ valid: boolean; reason?: string }> {
  if (Math.abs(nowSec - envelope.timestamp) > 60) {
    return { valid: false, reason: 'Envelope timestamp expired (>60s window).' };
  }
  const canonical = canonicalEnvelopeString({
    id: envelope.id,
    timestamp: envelope.timestamp,
    nonce: envelope.nonce,
    action: envelope.action,
    payload: envelope.payload,
  });
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secretToken),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const expectedBuf = await crypto.subtle.sign('HMAC', key, enc.encode(canonical));
  const expected = Array.from(new Uint8Array(expectedBuf), (b) => b.toString(16).padStart(2, '0')).join('');

  if (expected.length !== envelope.signature.length) {
    return { valid: false, reason: 'Signature length mismatch.' };
  }
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ envelope.signature.charCodeAt(i);
  }
  return diff === 0 ? { valid: true } : { valid: false, reason: 'Invalid HMAC-SHA256 signature.' };
}
