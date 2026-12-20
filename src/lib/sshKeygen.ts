import crypto from 'node:crypto';

export interface GeneratedSshKeypair {
  algorithm: 'ssh-ed25519';
  comment: string;
  fingerprint: string;
  publicKey: string;
  privateKey: string;
  authorizedKeysEntry: string;
}

function sshString(buf: Buffer | string): Buffer {
  const data = typeof buf === 'string' ? Buffer.from(buf, 'utf8') : buf;
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  return Buffer.concat([len, data]);
}

function wrapPemLines(base64: string, width = 70): string {
  const lines: string[] = [];
  for (let i = 0; i < base64.length; i += width) {
    lines.push(base64.slice(i, i + width));
  }
  return lines.join('\n');
}

export function generateOpenSshEd25519Keypair(
  comment = 'archpulse-phone',
  restrictCommand = 'python3 ~/.local/bin/archpulse_daemon.py --stdio'
): GeneratedSshKeypair {
  const cleanComment = comment.replace(/[\r\n]/g, '').trim() || 'archpulse-phone';

  const { publicKey: pubDer, privateKey: privDer } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'der' },
  });

  // Ed25519 SPKI DER ends with the 32-byte raw public key; PKCS8 DER ends with the 32-byte raw seed
  const rawPub = pubDer.subarray(pubDer.length - 32);
  const rawSeed = privDer.subarray(privDer.length - 32);

  const pubBlob = Buffer.concat([sshString('ssh-ed25519'), sshString(rawPub)]);
  const pubBase64 = pubBlob.toString('base64');
  const publicKey = `ssh-ed25519 ${pubBase64} ${cleanComment}`;

  const fpDigest = crypto.createHash('sha256').update(pubBlob).digest('base64').replace(/=+$/, '');
  const fingerprint = `SHA256:${fpDigest}`;

  // OpenSSH private key v1 binary layout (unencrypted PEM for phone automation, protect via chmod 600)
  const magic = Buffer.from('openssh-key-v1\0', 'ascii');
  const numKeys = Buffer.alloc(4);
  numKeys.writeUInt32BE(1, 0);

  const checkInt = crypto.randomBytes(4);
  const privKeyPair = Buffer.concat([rawSeed, rawPub]);

  let privateSection = Buffer.concat([
    checkInt,
    checkInt,
    sshString('ssh-ed25519'),
    sshString(rawPub),
    sshString(privKeyPair),
    sshString(cleanComment),
  ]);

  const padNeeded = (8 - (privateSection.length % 8)) % 8;
  if (padNeeded > 0) {
    const padBytes = Buffer.alloc(padNeeded);
    for (let i = 0; i < padNeeded; i++) {
      padBytes[i] = i + 1;
    }
    privateSection = Buffer.concat([privateSection, padBytes]);
  }

  const fullPrivBlob = Buffer.concat([
    magic,
    sshString('none'), // ciphername
    sshString('none'), // kdfname
    sshString(Buffer.alloc(0)), // kdfoptions
    numKeys,
    sshString(pubBlob),
    sshString(privateSection),
  ]);

  const privateKey = [
    '-----BEGIN OPENSSH PRIVATE KEY-----',
    wrapPemLines(fullPrivBlob.toString('base64')),
    '-----END OPENSSH PRIVATE KEY-----',
    '',
  ].join('\n');

  const safeCmd = restrictCommand.replace(/"/g, '\\"');
  const authorizedKeysEntry = `restrict,command="${safeCmd}" ${publicKey}`;

  return {
    algorithm: 'ssh-ed25519',
    comment: cleanComment,
    fingerprint,
    publicKey,
    privateKey,
    authorizedKeysEntry,
  };
}
