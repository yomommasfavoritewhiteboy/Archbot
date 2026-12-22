import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARCH_COMMANDS,
  assessCommandRisk,
  buildCustomYdotoolSequence,
  buildDropSequenceTiming,
  DEFAULT_DROP_PROFILES,
  requiresExplicitPermission,
  searchArchCommands,
} from './archCommands';
import {
  generateArchDaemonPython,
  generateSystemdService,
} from './archAgentTemplate';
import {
  buildSshKeySetupCommands,
  buildSshStdioExecCommand,
  buildSshTunnelCommand,
  fromCompactWireFrame,
  signBridgeEnvelope,
  toCompactWireFrame,
  validateBridgeEndpoint,
  verifyBridgeEnvelope,
} from './bridgeProtocol';
import { generateOpenSshEd25519Keypair } from './sshKeygen';

test('searchArchCommands filters by category and keyword', () => {
  const pacmanHits = searchArchCommands('pacman', 'Packages & AUR');
  assert.ok(pacmanHits.length >= 2);
  assert.ok(pacmanHits.every((c) => c.category === 'Packages & AUR'));

  const ydotoolHits = searchArchCommands('ydotool', 'All');
  assert.ok(ydotoolHits.length >= 1);
  assert.equal(ydotoolHits[0].binary, 'ydotool');
});

test('assessCommandRisk classifies safe, elevated, and destructive commands accurately', () => {
  const safeRes = assessCommandRisk('sensors -j');
  assert.equal(safeRes.risk, 'safe');
  assert.equal(safeRes.requiresSudo, false);

  const elevatedRes = assessCommandRisk('sudo pacman -Syu');
  assert.equal(elevatedRes.risk, 'elevated');
  assert.equal(elevatedRes.requiresSudo, true);

  const destructiveRes = assessCommandRisk('sudo rm -rf /var/tmp/old');
  assert.equal(destructiveRes.risk, 'destructive');
  assert.ok(destructiveRes.warnings.length > 0);

  const partialUpgradeRes = assessCommandRisk('sudo pacman -Sy neovim');
  assert.ok(partialUpgradeRes.warnings.some((w) => w.includes('Partial upgrade')));

  const waylandTipRes = assessCommandRisk('xdotool click 1');
  assert.ok(waylandTipRes.waylandTip && waylandTipRes.waylandTip.includes('ydotool'));
});

test('requiresExplicitPermission gates sudo, doas, pkexec, multi-line scripts, and destructive commands while passing safe commands', () => {
  assert.equal(requiresExplicitPermission('sensors -j').required, false);
  assert.equal(requiresExplicitPermission('checkupdates').required, false);
  assert.equal(requiresExplicitPermission('sudo pacman -Syu').required, true);
  assert.equal(requiresExplicitPermission('doas systemctl restart ollama').required, true);
  assert.equal(requiresExplicitPermission('pkexec paccache -rk2').required, true);
  assert.equal(requiresExplicitPermission('rm -rf /tmp/build').required, true);
  assert.equal(
    requiresExplicitPermission('echo "checking"\nsudo pacman -Syu\nsensors -j').required,
    true
  );
});

test('buildDropSequenceTiming and buildCustomYdotoolSequence switch cleanly between Standard and High-End Needle precision', () => {
  const parryProfile = DEFAULT_DROP_PROFILES.find((p) => p.id === 'needle-parry-frame')!;
  const standard = buildDropSequenceTiming('standard', parryProfile);
  const needle = buildDropSequenceTiming('needle', parryProfile);

  assert.equal(standard.mode, 'standard');
  assert.equal(standard.pollingHz, 125);
  assert.ok(standard.jitterMs > 5);

  assert.equal(needle.mode, 'needle');
  assert.ok(needle.pollingHz >= 1000);
  assert.ok(needle.intervalMs < standard.intervalMs);
  assert.ok(needle.jitterMs < 0.2);
  assert.ok(needle.ydotoolCommand.includes('ydotool'));

  const customNeedle = buildCustomYdotoolSequence(['BTN_LEFT', 'KEY_Q', 'KEY_E'], 'needle', 1);
  assert.ok(customNeedle.includes('ydotool click --next-delay 1 0xC0'));
  assert.ok(customNeedle.includes('KEY_Q -> KEY_E'));

  const keysOnlyStd = buildCustomYdotoolSequence(['KEY_Z', 'KEY_X'], 'standard', 14);
  assert.ok(!keysOnlyStd.includes('ydotool click'));
  assert.ok(keysOnlyStd.includes('ydotool key -d 14'));
});

test('generateArchDaemonPython and systemd unit include TLS/SSH binding, stdio NDJSON, chunk streaming, Ollama, ydotool, and memory bounds', () => {
  const pySsh = generateArchDaemonPython({
    listenHost: '0.0.0.0',
    listenPort: 8765,
    ollamaUrl: 'http://127.0.0.1:11434',
    pairingToken: 'arch-secret-42',
    allowElevated: true,
    transportMode: 'ssh-tunnel',
  });
  assert.ok(pySsh.includes('127.0.0.1'));
  assert.ok(pySsh.includes('hmac.compare_digest'));
  assert.ok(pySsh.includes('approved'));
  assert.ok(pySsh.includes('ydotool'));
  assert.ok(pySsh.includes('/bin/bash'));
  assert.ok(pySsh.includes('exec_chunk'));
  assert.ok(pySsh.includes('--stdio'));
  assert.ok(pySsh.includes('normalize_envelope'));

  const pyWss = generateArchDaemonPython({
    listenHost: '0.0.0.0',
    listenPort: 8765,
    ollamaUrl: 'http://127.0.0.1:11434',
    pairingToken: 'arch-secret-42',
    allowElevated: false,
    transportMode: 'wss-tls',
  });
  assert.ok(pyWss.includes('USE_TLS = True'));
  assert.ok(pyWss.includes('SSLContext'));

  const unit = generateSystemdService('arch-secret-42');
  assert.ok(unit.includes('MemoryMax=64M'));
  assert.ok(unit.includes('archpulse_daemon.py'));
  assert.ok(ARCH_COMMANDS.length >= 18);
});

test('validateBridgeEndpoint blocks plaintext LAN ws:// and accepts wss:// and SSH loopback with Ed25519 setup', () => {
  const badLan = validateBridgeEndpoint('ws://192.168.1.44:8765', 'ssh-tunnel');
  assert.equal(badLan.valid, false);

  const badTls = validateBridgeEndpoint('ws://arch.tailnet.ts.net:8765', 'wss-tls');
  assert.equal(badTls.valid, false);

  const goodSsh = validateBridgeEndpoint('ws://127.0.0.1:8765', 'ssh-tunnel');
  assert.equal(goodSsh.valid, true);
  assert.equal(goodSsh.encrypted, true);

  const goodWss = validateBridgeEndpoint('wss://arch.tailnet.ts.net:8765', 'wss-tls');
  assert.equal(goodWss.valid, true);
  assert.equal(goodWss.encrypted, true);

  const sshCmd = buildSshTunnelCommand({
    sshUser: 'kyle',
    archHost: '100.84.12.9',
    sshPort: 22,
    localPort: 8765,
    remotePort: 8765,
    includeOllamaForward: true,
    identityFile: '~/.ssh/id_ed25519_archpulse',
  });
  assert.ok(sshCmd.includes('-i ~/.ssh/id_ed25519_archpulse'));
  assert.ok(sshCmd.includes('-C'));
  assert.ok(sshCmd.includes('ControlMaster=auto'));
  assert.ok(sshCmd.includes('-L 8765:127.0.0.1:8765'));
  assert.ok(sshCmd.includes('-L 11434:127.0.0.1:11434'));
  assert.ok(sshCmd.includes('kyle@100.84.12.9'));

  const stdioCmd = buildSshStdioExecCommand({
    sshUser: 'kyle',
    archHost: '100.84.12.9',
    sshPort: 2222,
    identityFile: '~/.ssh/id_ed25519_archpulse',
  });
  assert.ok(stdioCmd.includes('--stdio'));
  assert.ok(stdioCmd.includes('-p 2222'));

  const keySetup = buildSshKeySetupCommands({
    sshUser: 'kyle',
    archHost: '100.84.12.9',
    sshPort: 22,
  });
  assert.ok(keySetup.keygenCmd.includes('ssh-keygen -t ed25519'));
  assert.ok(keySetup.copyIdCmd.includes('ssh-copy-id'));
  assert.ok(keySetup.sshConfigBlock.includes('IdentitiesOnly yes'));
});

test('HMAC-SHA256 envelope signing, compact v2 framing, and OpenSSH Ed25519 key generation succeed', async () => {
  const secret = 'test-pairing-token-999';
  const env = await signBridgeEnvelope('exec', { command: 'sensors -j' }, secret);
  const compact = toCompactWireFrame(env);
  assert.equal(compact.v, 2);
  assert.equal(compact.act, 'exec');
  const restored = fromCompactWireFrame(compact);
  const ok = await verifyBridgeEnvelope(restored, secret, restored.timestamp + 2);
  assert.equal(ok.valid, true);

  const tampered = { ...env, payload: { command: 'rm -rf /' } };
  const badSig = await verifyBridgeEnvelope(tampered, secret, env.timestamp + 2);
  assert.equal(badSig.valid, false);

  const expired = await verifyBridgeEnvelope(env, secret, env.timestamp + 120);
  assert.equal(expired.valid, false);

  const kp = generateOpenSshEd25519Keypair('phone-test');
  assert.ok(kp.publicKey.startsWith('ssh-ed25519 '));
  assert.ok(kp.fingerprint.startsWith('SHA256:'));
  assert.ok(kp.privateKey.includes('-----BEGIN OPENSSH PRIVATE KEY-----'));
  assert.ok(kp.privateKey.includes('-----END OPENSSH PRIVATE KEY-----'));
  assert.ok(kp.authorizedKeysEntry.startsWith('restrict,command='));
});

test('standalone localSandboxEngine and WebCrypto Ed25519 keygen operate offline for Android APK runtime', async () => {
  const { createSandboxState, executeSandboxCommandOnState, buildLocalDropResponse } = await import(
    './localSandboxEngine'
  );
  const { generateBrowserEd25519Keypair } = await import('./webSshKeygen');

  const state = createSandboxState();
  const execRes = executeSandboxCommandOnState('echo "Android Ready"\nwhoami', state);
  assert.equal(execRes.exitCode, 0);
  assert.ok(execRes.stdout.includes('Android Ready'));
  assert.ok(execRes.stdout.includes('archuser'));

  const dropRes = buildLocalDropResponse(state, true, true, 'needle-parry-frame');
  assert.equal(dropRes.sensors.dropRunning, true);
  assert.equal(dropRes.sensors.needleMode, true);
  assert.equal(dropRes.schedule.mode, 'needle');

  const webKp = await generateBrowserEd25519Keypair('android-apk-phone');
  assert.ok(webKp.publicKey.startsWith('ssh-ed25519 '));
  assert.ok(webKp.fingerprint.startsWith('SHA256:'));
  assert.ok(webKp.privateKey.includes('-----BEGIN OPENSSH PRIVATE KEY-----'));
});

test('oneLineInstaller sanitizes inputs, rejects shell injection, auto-embeds Ed25519 keys, and auto-detects phone distros', async () => {
  const {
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
  } = await import('./oneLineInstaller');

  assert.equal(sanitizeShellIdentifier('kyle;rm -rf /', 'archuser'), 'kylerm-rf');
  assert.equal(sanitizeShellIdentifier('-oProxyCommand=bad', 'archuser'), 'oProxyCommandbad');
  assert.equal(sanitizeHost('100.84.12.9$(id)', '127.0.0.1'), '100.84.12.9id');
  assert.equal(sanitizeHost('--evil.host', '127.0.0.1'), 'evil.host');
  assert.equal(sanitizePairingToken('short'), 'archpulse-change-me-token');
  assert.equal(sanitizePairingToken('safe-token_12345'), 'safe-token_12345');
  assert.equal(sanitizePort(99999), 22);
  assert.equal(sanitizePort(2222), 2222);
  assert.equal(sanitizeKeyPath('../../etc/passwd'), '/etc/passwd');
  assert.equal(sanitizeKeyPath('-oProxyCommand=evil'), 'oProxyCommandevil');
  assert.equal(sanitizeKeyPath('";id;'), 'id');
  assert.equal(sanitizeKeyPath('~'), '~/.ssh/id_ed25519_archpulse');

  const kp = generateOpenSshEd25519Keypair('phone-one-line');
  assert.equal(sanitizeSshPublicKey(kp.publicKey), kp.publicKey);
  assert.equal(sanitizeSshPublicKey(`ssh-ed25519 AAAA';whoami;echo ' bad`), null);
  assert.equal(sanitizeSshPublicKey(kp.authorizedKeysEntry), null);

  const archScriptSsh = generateArchInstallScript({
    pairingToken: 'arch-token-7788',
    allowElevated: true,
    transportMode: 'ssh-tunnel',
    publicKey: kp.publicKey,
  });
  assert.ok(archScriptSsh.includes('127.0.0.1:8765 (SSH tunnel)'));
  assert.ok(archScriptSsh.includes(kp.publicKey));
  assert.ok(archScriptSsh.includes('systemctl --user enable --now archpulse.service'));

  const archScriptTls = generateArchInstallScript({
    pairingToken: 'arch-token-7788',
    allowElevated: false,
    transportMode: 'wss-tls',
    publicKey: `ssh-ed25519 AAAA'$(evil)`,
  });
  assert.ok(archScriptTls.includes('0.0.0.0:8765 (TLS wss)'));
  assert.ok(!archScriptTls.includes('$(evil)'));
  assert.ok(archScriptTls.includes('Preparing ~/.ssh directory'));

  const phoneScript = generatePhoneInstallScript({
    sshUser: 'kyle',
    archHost: '100.84.12.9',
    sshPort: 2222,
    identityFile: '~/.ssh/id_ed25519_archpulse',
    includeOllamaForward: true,
  });
  assert.ok(phoneScript.includes('command -v pkg'));
  assert.ok(phoneScript.includes('command -v apt-get'));
  assert.ok(phoneScript.includes('command -v pacman'));
  assert.ok(phoneScript.includes('-p 2222'));
  assert.ok(phoneScript.includes('11434:127.0.0.1:11434'));

  const remoteCmd = buildOneLineCommand({
    origin: 'https://archpulse.example.com/',
    endpointPath: '/api/install/arch.sh?mode=ssh-tunnel',
    fallbackScript: archScriptSsh,
  });
  assert.equal(
    remoteCmd,
    'curl -fsSL "https://archpulse.example.com/api/install/arch.sh?mode=ssh-tunnel" | bash'
  );

  const localCmd = buildOneLineCommand({
    origin: 'http://localhost:3000',
    endpointPath: '/api/install/arch.sh?mode=ssh-tunnel',
    fallbackScript: 'echo hello',
  });
  assert.ok(localCmd.startsWith("echo '"));
  assert.ok(localCmd.endsWith("' | base64 -d | bash"));

  const apkCmd = buildAndroidApkOneLineCommand();
  assert.ok(apkCmd.includes('jdk17-openjdk'));
  assert.ok(apkCmd.includes('npm run android:build'));
  assert.ok(apkCmd.includes('adb install -r'));
});

test('customModels sanitizes paths/names, validates GGUF headers, and builds safe Ollama commands', async () => {
  const {
    buildOllamaCreateCommand,
    buildScpModelUploadCommand,
    generateModelfileFromGguf,
    parseGgufHeader,
    sanitizeDesktopModelPath,
    sanitizeModelFileName,
    sanitizeOllamaModelName,
    suggestModelNameFromFilename,
  } = await import('./customModels');

  assert.equal(sanitizeOllamaModelName('My Model;rm -rf /'), 'my-model-rm--rf');
  assert.equal(sanitizeModelFileName('../../evil;name.gguf'), 'evil_name.gguf');
  assert.equal(sanitizeDesktopModelPath('~/models/../../etc/passwd', 'fallback.gguf'), '~/models/etc/passwd');
  assert.equal(suggestModelNameFromFilename('Qwen2.5-Coder-7B-Q4.gguf'), 'qwen2.5-coder-7b-q4:local');

  const validBuf = new ArrayBuffer(8);
  const validView = new DataView(validBuf);
  validView.setUint8(0, 'G'.charCodeAt(0));
  validView.setUint8(1, 'G'.charCodeAt(0));
  validView.setUint8(2, 'U'.charCodeAt(0));
  validView.setUint8(3, 'F'.charCodeAt(0));
  validView.setUint32(4, 3, true);
  assert.deepEqual(parseGgufHeader(validBuf), { valid: true, version: 3 });

  const invalidBuf = new ArrayBuffer(8);
  assert.deepEqual(parseGgufHeader(invalidBuf), { valid: false, version: null });

  const mf = generateModelfileFromGguf('~/models/qwen.gguf');
  assert.ok(mf.includes('FROM ~/models/qwen.gguf'));
  assert.ok(buildOllamaCreateCommand('qwen:local', '~/models/qwen.Modelfile').startsWith('ollama create qwen:local -f '));
  const scp = buildScpModelUploadCommand({
    localFileName: 'qwen;bad.gguf',
    sshUser: 'archuser',
    archHost: '100.84.12.9',
    sshPort: 2222,
    desktopPath: '~/models/qwen.gguf',
  });
  assert.ok(scp.includes('-P 2222'));
  assert.ok(!scp.includes(';'));
});

test('aiToolsCatalog provides 90+ unique benign AI tools with working filters and zero offensive entries', async () => {
  const { AI_TOOLS_CATALOG, searchAiTools } = await import('./aiToolsCatalog');
  assert.ok(AI_TOOLS_CATALOG.length >= 90);
  const ids = new Set(AI_TOOLS_CATALOG.map((t) => t.id));
  assert.equal(ids.size, AI_TOOLS_CATALOG.length);

  const blob = JSON.stringify(AI_TOOLS_CATALOG).toLowerCase();
  assert.ok(!blob.includes('aircrack'));
  assert.ok(!blob.includes('wordlist'));
  assert.ok(!blob.includes('ghidra'));
  assert.ok(!blob.includes('metasploit'));

  const ollamaHits = searchAiTools('', 'All', true);
  assert.ok(ollamaHits.length >= 15);
  assert.ok(ollamaHits.every((t) => t.ollamaCompatible));

  const codeHits = searchAiTools('aider', 'Coding Agents & CLI', false);
  assert.ok(codeHits.length >= 1);
  assert.ok(codeHits.every((t) => t.category === 'Coding Agents & CLI'));
});

test('ollamaDecisionEngine recommends Needle mode for parry cues and Standard for loot loops', async () => {
  const { buildOllamaDecisionPrompt, evaluateOllamaDropDecision } = await import(
    './ollamaDecisionEngine'
  );
  const parryProfile = DEFAULT_DROP_PROFILES.find((p) => p.id === 'needle-parry-frame')!;
  const lootProfile = DEFAULT_DROP_PROFILES.find((p) => p.id === 'loot-drop-cycle')!;

  const needleDecision = evaluateOllamaDropDecision({
    model: 'qwen2.5-coder:14b',
    cue: 'Tight boss parry telegraph window',
    profile: parryProfile,
    targetFps: 144,
    currentNeedle: false,
  });
  assert.equal(needleDecision.recommendedMode, 'needle');
  assert.ok(needleDecision.confidence >= 0.9);
  assert.ok(needleDecision.ydotoolCommand.includes('ydotool'));

  const lootDecision = evaluateOllamaDropDecision({
    model: 'qwen2.5-coder:14b',
    cue: 'Relaxed chest loot farm loop',
    profile: lootProfile,
    targetFps: 60,
    currentNeedle: true,
  });
  assert.equal(lootDecision.recommendedMode, 'standard');
  assert.ok(lootDecision.intervalMs >= 120);

  const prompt = buildOllamaDecisionPrompt({
    model: 'qwen2.5-coder:14b',
    cue: 'boss parry',
    profile: parryProfile,
    targetFps: 144,
    currentNeedle: false,
  });
  assert.ok(prompt.includes('qwen2.5-coder:14b'));
  assert.ok(prompt.includes('144 Hz'));
});
