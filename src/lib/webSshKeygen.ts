import type { GeneratedSshKeypair } from './sshKeygen';

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function sshBytes(input: Uint8Array | string): Uint8Array {
  const data = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const header = new Uint8Array(4);
  new DataView(header.buffer).setUint32(0, data.length, false);
  return concatBytes([header, data]);
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function wrapPem(b64: string, width = 70): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += width) {
    lines.push(b64.slice(i, i + width));
  }
  return lines.join('\n');
}

export async function generateBrowserEd25519Keypair(
  comment = 'archpulse-android',
  restrictCommand = 'python3 ~/.local/bin/archpulse_daemon.py --stdio'
): Promise<GeneratedSshKeypair> {
  const cleanComment = comment.replace(/[\r\n]/g, '').trim() || 'archpulse-android';
  const keyPair = (await crypto.subtle.generateKey(
    'Ed25519',
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;

  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', keyPair.publicKey));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));

  const rawPub = spki.slice(spki.length - 32);
  const rawSeed = pkcs8.slice(pkcs8.length - 32);

  const pubBlob = concatBytes([sshBytes('ssh-ed25519'), sshBytes(rawPub)]);
  const publicKey = `ssh-ed25519 ${toBase64(pubBlob)} ${cleanComment}`;

  const fpBuf = new Uint8Array(await crypto.subtle.digest('SHA-256', pubBlob as BufferSource));
  const fingerprint = `SHA256:${toBase64(fpBuf).replace(/=+$/, '')}`;

  const magic = new TextEncoder().encode('openssh-key-v1\0');
  const numKeys = new Uint8Array([0, 0, 0, 1]);
  const checkInt = new Uint8Array(4);
  crypto.getRandomValues(checkInt);

  let privateSection = concatBytes([
    checkInt,
    checkInt,
    sshBytes('ssh-ed25519'),
    sshBytes(rawPub),
    sshBytes(concatBytes([rawSeed, rawPub])),
    sshBytes(cleanComment),
  ]);

  const padNeeded = (8 - (privateSection.length % 8)) % 8;
  if (padNeeded > 0) {
    const pad = new Uint8Array(padNeeded);
    for (let i = 0; i < padNeeded; i++) pad[i] = i + 1;
    privateSection = concatBytes([privateSection, pad]);
  }

  const fullBlob = concatBytes([
    magic,
    sshBytes('none'),
    sshBytes('none'),
    sshBytes(new Uint8Array(0)),
    numKeys,
    sshBytes(pubBlob),
    sshBytes(privateSection),
  ]);

  const privateKey = [
    '-----BEGIN OPENSSH PRIVATE KEY-----',
    wrapPem(toBase64(fullBlob)),
    '-----END OPENSSH PRIVATE KEY-----',
    '',
  ].join('\n');

  const safeCmd = restrictCommand.replace(/"/g, '\\"');
  return {
    algorithm: 'ssh-ed25519',
    comment: cleanComment,
    fingerprint,
    publicKey,
    privateKey,
    authorizedKeysEntry: `restrict,command="${safeCmd}" ${publicKey}`,
  };
}
