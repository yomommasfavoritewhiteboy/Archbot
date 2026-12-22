import 'dotenv/config';
import { spawn } from 'child_process';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import { GITHUB_ANDROID_APK_WORKFLOW_YML } from './src/lib/androidPackaging.ts';
import {
  ARCH_COMMANDS,
  assessCommandRisk,
  DEFAULT_DROP_PROFILES,
  requiresExplicitPermission,
  type DropProfile,
} from './src/lib/archCommands.ts';
import {
  sanitizeDesktopModelPath,
  sanitizeModelFileName,
  sanitizeOllamaModelName,
} from './src/lib/customModels.ts';
import {
  buildLocalDropResponse,
  createSandboxState,
  executeSandboxCommandOnState,
  getLiveSensorsSnapshotFromState,
} from './src/lib/localSandboxEngine.ts';
import { evaluateOllamaDropDecision } from './src/lib/ollamaDecisionEngine.ts';
import {
  generateArchInstallScript,
  generatePhoneInstallScript,
} from './src/lib/oneLineInstaller.ts';
import { generateOpenSshEd25519Keypair } from './src/lib/sshKeygen.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

const sandbox = createSandboxState();

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getLiveSensorsSnapshot() {
  return getLiveSensorsSnapshotFromState(sandbox);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'archpulse-backend' });
  });

  app.get('/api/sandbox/sensors', (_req, res) => {
    res.json(getLiveSensorsSnapshot());
  });

  app.post('/api/sandbox/power-profile', (req, res) => {
    const profile = req.body?.profile;
    if (profile !== 'power-saver' && profile !== 'balanced' && profile !== 'performance') {
      res.status(400).json({ error: 'Invalid power profile. Expected power-saver, balanced, or performance.' });
      return;
    }
    sandbox.powerProfile = profile;
    res.json(getLiveSensorsSnapshot());
  });

  app.post('/api/sandbox/dropbot', (req, res) => {
    const running = Boolean(req.body?.running);
    const needle = Boolean(req.body?.needle);
    const profileId =
      typeof req.body?.profileId === 'string' ? req.body.profileId : sandbox.activeDropProfileId;
    res.json(buildLocalDropResponse(sandbox, running, needle, profileId));
  });

  app.post('/api/sandbox/custom-models', (req, res) => {
    const rawName = typeof req.body?.name === 'string' ? req.body.name : '';
    if (!rawName.trim()) {
      res.status(400).json({ error: 'Model name is required.' });
      return;
    }
    const sourceType = req.body?.sourceType === 'gguf' ? 'gguf' : 'modelfile';
    const fileName = sanitizeModelFileName(
      typeof req.body?.fileName === 'string' ? req.body.fileName : 'Modelfile'
    );
    const desktopPath = sanitizeDesktopModelPath(
      typeof req.body?.desktopPath === 'string' ? req.body.desktopPath : `~/models/${fileName}`,
      fileName
    );
    const safeName = sanitizeOllamaModelName(rawName);
    sandbox.ollamaLoadedModel = safeName;
    res.json({
      ok: true,
      model: safeName,
      sourceType,
      fileName,
      desktopPath,
      sensors: getLiveSensorsSnapshot(),
    });
  });

  app.post('/api/sandbox/ollama-decision', (req, res) => {
    const cue = typeof req.body?.cue === 'string' ? req.body.cue : '';
    const model = sanitizeOllamaModelName(
      typeof req.body?.model === 'string' && req.body.model.trim()
        ? req.body.model
        : sandbox.ollamaLoadedModel
    );
    const targetFpsRaw = Number(req.body?.targetFps);
    const targetFps: 60 | 120 | 144 | 240 =
      targetFpsRaw === 60 || targetFpsRaw === 120 || targetFpsRaw === 240 ? targetFpsRaw : 144;
    const currentNeedle = Boolean(req.body?.currentNeedle);
    const reqProfile = req.body?.profile;
    const baseProfile = DEFAULT_DROP_PROFILES[0];
    const validActionTypes = new Set<DropProfile['actionType']>([
      'click-loop',
      'key-cadence',
      'frame-parry',
      'loot-sweep',
    ]);
    const actionType: DropProfile['actionType'] =
      reqProfile &&
      typeof reqProfile.actionType === 'string' &&
      validActionTypes.has(reqProfile.actionType as DropProfile['actionType'])
        ? (reqProfile.actionType as DropProfile['actionType'])
        : baseProfile.actionType;
    const profile: DropProfile =
      reqProfile && typeof reqProfile === 'object' && typeof reqProfile.id === 'string'
        ? {
            id: reqProfile.id,
            name: typeof reqProfile.name === 'string' ? reqProfile.name : baseProfile.name,
            gameContext:
              typeof reqProfile.gameContext === 'string'
                ? reqProfile.gameContext
                : baseProfile.gameContext,
            actionType,
            targetFps,
            baseIntervalMs:
              typeof reqProfile.baseIntervalMs === 'number' && Number.isFinite(reqProfile.baseIntervalMs)
                ? Math.max(8, Math.min(2000, Math.round(reqProfile.baseIntervalMs)))
                : baseProfile.baseIntervalMs,
            needleWindowUs:
              typeof reqProfile.needleWindowUs === 'number' && Number.isFinite(reqProfile.needleWindowUs)
                ? Math.max(250, Math.min(50000, Math.round(reqProfile.needleWindowUs)))
                : baseProfile.needleWindowUs,
            keySequence:
              Array.isArray(reqProfile.keySequence) &&
              reqProfile.keySequence.length > 0 &&
              reqProfile.keySequence.every((k: unknown) => typeof k === 'string')
                ? reqProfile.keySequence.slice(0, 8)
                : baseProfile.keySequence,
          }
        : baseProfile;

    res.json(
      evaluateOllamaDropDecision({
        model,
        cue,
        profile,
        targetFps,
        currentNeedle,
        source: 'sandbox',
      })
    );
  });

  app.post('/api/sandbox/execute', (req, res) => {
    const command = typeof req.body?.command === 'string' ? req.body.command : '';
    const approved = Boolean(req.body?.approved);
    if (!command.trim()) {
      res.status(400).json({ error: 'Command string is required.' });
      return;
    }
    const decision = requiresExplicitPermission(command);
    if (decision.required && !approved) {
      res.status(403).json({
        command,
        risk: decision.assessment,
        exitCode: 126,
        stdout: '',
        stderr: `Permission required: ${decision.reason}`,
        sensors: getLiveSensorsSnapshot(),
        timestamp: new Date().toISOString(),
      });
      return;
    }
    const risk = decision.assessment;
    const result = executeSandboxCommandOnState(command, sandbox);
    res.json({
      command,
      risk,
      ...result,
      sensors: getLiveSensorsSnapshot(),
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/ssh/keygen', (req, res) => {
    const comment = typeof req.body?.comment === 'string' ? req.body.comment : 'archpulse-phone';
    const restrictCommand =
      typeof req.body?.restrictCommand === 'string' && req.body.restrictCommand.trim()
        ? req.body.restrictCommand.trim()
        : 'python3 ~/.local/bin/archpulse_daemon.py --stdio';
    const keypair = generateOpenSshEd25519Keypair(comment, restrictCommand);
    res.json(keypair);
  });

  app.get('/api/install/arch.sh', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const allowElevated = req.query.allowElevated !== '0' && req.query.allowElevated !== 'false';
    const transportMode = req.query.mode === 'wss-tls' ? 'wss-tls' : 'ssh-tunnel';
    const publicKey = typeof req.query.pubkey === 'string' ? req.query.pubkey : undefined;

    const script = generateArchInstallScript({
      pairingToken: token,
      allowElevated,
      transportMode,
      publicKey,
    });

    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', 'inline; filename="install-archpulse-arch.sh"');
    res.send(script);
  });

  app.get('/api/install/phone.sh', (req, res) => {
    const sshUser = typeof req.query.user === 'string' ? req.query.user : 'archuser';
    const archHost = typeof req.query.host === 'string' ? req.query.host : '100.84.12.9';
    const parsedPort = typeof req.query.port === 'string' ? Number.parseInt(req.query.port, 10) : 22;
    const identityFile = typeof req.query.keyPath === 'string' ? req.query.keyPath : undefined;
    const includeOllamaForward =
      req.query.ollamaForward !== '0' && req.query.ollamaForward !== 'false';

    const script = generatePhoneInstallScript({
      sshUser,
      archHost,
      sshPort: Number.isFinite(parsedPort) ? parsedPort : 22,
      identityFile,
      includeOllamaForward,
    });

    res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', 'inline; filename="install-archpulse-phone.sh"');
    res.send(script);
  });

  app.post('/api/ai/command-plan', async (req, res) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const ollamaModel = typeof req.body?.ollamaModel === 'string' ? req.body.ollamaModel : 'qwen2.5-coder:14b';
    const needleMode = Boolean(req.body?.needleMode);

    if (!prompt) {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Server Gemini API key is not configured. Pair with your local Arch Ollama daemon in Bridge & Sensors or set GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    const commandCatalogSummary = ARCH_COMMANDS.map(
      (c) => `${c.binary}: "${c.template}" (${c.category}, ${c.risk}) - ${c.summary}`
    ).join('\n');

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `User phone request for their Arch Linux desktop (Ollama target model: ${ollamaModel}, High-End Needle Mode: ${needleMode ? 'ENABLED' : 'STANDARD'}):\n"${prompt}"`,
        config: {
          systemInstruction:
            `You are ArchPulse, an expert Arch Linux & Wayland systems engineer paired with the user's desktop AI (Ollama). ` +
            `Translate the user's natural language request into the cleanest, safest, most efficient Arch Linux command(s) and explain how to run them properly.\n` +
            `Known Arch Linux tooling & rules:\n` +
            `- Never suggest partial upgrades (pacman -Sy <pkg>); always use pacman -Syu.\n` +
            `- On Wayland (Hyprland/Sway/KDE), prefer ydotool/wtype over xdotool.\n` +
            `- For hardware telemetry, prefer sensors -j, nvidia-smi, zramctl, free -h.\n` +
            `- For Ollama control, use ollama ps/list/run or http://127.0.0.1:11434.\n` +
            `Reference catalog:\n${commandCatalogSummary}`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: {
                type: Type.STRING,
                description: 'Concise engineering explanation of what will happen on the Arch Linux box.',
              },
              suggestedCommand: {
                type: Type.STRING,
                description: 'Exact single-line Arch Linux command ready to execute.',
              },
              explanation: {
                type: Type.STRING,
                description: 'Breakdown of key flags, privilege needs, and efficiency/safety notes.',
              },
              ollamaRelayPrompt: {
                type: Type.STRING,
                description: 'Concise follow-up prompt you can forward directly to the local desktop Ollama model.',
              },
            },
            required: ['reply', 'suggestedCommand', 'explanation', 'ollamaRelayPrompt'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const cmd = typeof parsed.suggestedCommand === 'string' ? parsed.suggestedCommand : 'uname -a';
      const assessment = assessCommandRisk(cmd);

      res.json({
        reply: parsed.reply ?? 'Command synthesized for Arch Linux.',
        suggestedCommand: cmd,
        explanation: parsed.explanation ?? '',
        ollamaRelayPrompt: parsed.ollamaRelayPrompt ?? prompt,
        risk: assessment,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to reach Gemini command planner';
      res.status(502).json({ error: message });
    }
  });

  let apkHashCache: { path: string; mtimeMs: number; sizeBytes: number; sha256: string } | null =
    null;

  const resolveCompiledApk = () => {
    const candidates = [
      path.resolve(__dirname, 'downloads/archpulse-debug.apk'),
      path.resolve(__dirname, 'android/app/build/outputs/apk/release/app-release.apk'),
      path.resolve(__dirname, 'android/app/build/outputs/apk/debug/app-debug.apk'),
      path.resolve(__dirname, 'public/downloads/archpulse-debug.apk'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        const stat = fs.statSync(candidate);
        if (stat.isFile() && stat.size > 0) {
          let sha256: string;
          if (
            apkHashCache &&
            apkHashCache.path === candidate &&
            apkHashCache.mtimeMs === stat.mtimeMs &&
            apkHashCache.sizeBytes === stat.size
          ) {
            sha256 = apkHashCache.sha256;
          } else {
            sha256 = crypto
              .createHash('sha256')
              .update(fs.readFileSync(candidate))
              .digest('hex');
            apkHashCache = {
              path: candidate,
              mtimeMs: stat.mtimeMs,
              sizeBytes: stat.size,
              sha256,
            };
          }
          return {
            path: candidate,
            sizeBytes: stat.size,
            filename: 'archpulse-debug.apk',
            sha256,
            minSdk: 23,
            targetSdk: 35,
          };
        }
      }
    }
    return null;
  };

  app.get('/api/android/status', (_req, res) => {
    const apk = resolveCompiledApk();
    const gradleReady = fs.existsSync(path.resolve(__dirname, 'android/gradlew'));
    res.json({
      available: Boolean(apk),
      filename: apk ? apk.filename : null,
      sizeBytes: apk ? apk.sizeBytes : 0,
      downloadUrl: apk ? '/api/android/archpulse-debug.apk' : null,
      sha256: apk ? apk.sha256 : null,
      minSdk: apk ? apk.minSdk : null,
      targetSdk: apk ? apk.targetSdk : null,
      gradleReady,
      projectZipUrl: '/api/android/project.zip',
      workflowUrl: '/api/android/github-workflow.yml',
      reason: apk
        ? 'Compiled Android APK is ready to download and install.'
        : 'No precompiled .apk exists in this server environment yet. Download the Android project ZIP or GitHub Actions workflow to compile an installable APK.',
    });
  });

  app.get('/api/android/archpulse-debug.apk', (_req, res) => {
    const apk = resolveCompiledApk();
    if (!apk) {
      res.status(404).json({
        error: 'No compiled Android APK is available on this server yet.',
        nextStep:
          'Download /api/android/project.zip to build on Arch Linux (npm run android:build) or push with .github/workflows/android-apk.yml to build a downloadable APK in GitHub Actions.',
      });
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${apk.filename}"`);
    res.setHeader('Content-Length', String(apk.sizeBytes));
    fs.createReadStream(apk.path).pipe(res);
  });

  app.get('/api/android/github-workflow.yml', (_req, res) => {
    res.setHeader('Content-Type', 'application/x-yaml; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'attachment; filename="android-apk.yml"');
    res.send(GITHUB_ANDROID_APK_WORKFLOW_YML);
  });

  app.get('/api/android/project.zip', (req, res) => {
    const rootDir = path.resolve(__dirname);
    const pyScript = `
import os, sys, zipfile
root = os.path.abspath(sys.argv[1])
skip_dirs = {'build', '.gradle', 'node_modules', '.git'}
skip_files = {'local.properties'}
entries = ['android', 'capacitor.config.json', 'scripts/build-android-apk.sh', '.github/workflows/android-apk.yml']
with zipfile.ZipFile(sys.stdout.buffer, 'w', compression=zipfile.ZIP_DEFLATED) as zf:
    for rel in entries:
        full = os.path.join(root, rel)
        if not os.path.exists(full):
            continue
        if os.path.isfile(full):
            zf.write(full, arcname=rel)
        else:
            for dirpath, dirnames, filenames in os.walk(full):
                dirnames[:] = [d for d in dirnames if d not in skip_dirs]
                for fn in filenames:
                    if fn in skip_files:
                        continue
                    fp = os.path.join(dirpath, fn)
                    arc = os.path.relpath(fp, root)
                    zf.write(fp, arcname=arc)
`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', 'attachment; filename="archpulse-android-project.zip"');

    const child = spawn('python3', ['-c', pyScript, rootDir], { shell: false });
    child.stdout.pipe(res);
    child.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Unable to package Android project ZIP.' });
      }
    });
    child.on('close', (code) => {
      if (code !== 0 && !res.headersSent) {
        res.status(500).json({ error: 'Failed to create Android project ZIP.' });
      }
    });
    req.on('close', () => {
      if (!child.killed) child.kill();
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const enableHmr = process.env.ENABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: enableHmr ? undefined : false,
        ws: enableHmr ? undefined : false,
      },
      appType: 'spa',
    });
    if (!enableHmr) {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(
          [
            'export class ErrorOverlay {}',
            'export function createHotContext() {',
            '  return {',
            '    data: {},',
            '    accept() {},',
            '    acceptExports() {},',
            '    dispose() {},',
            '    prune() {},',
            '    invalidate() {},',
            '    decline() {},',
            '    on() {},',
            '    off() {},',
            '    send() {},',
            '  };',
            '}',
            'export function injectQuery(url) { return url; }',
            'export function updateStyle(id, content) {',
            '  let style = document.querySelector(`style[data-vite-dev-id="${CSS.escape(id)}"]`);',
            '  if (!style) {',
            '    style = document.createElement("style");',
            '    style.setAttribute("data-vite-dev-id", id);',
            '    style.setAttribute("type", "text/css");',
            '    document.head.appendChild(style);',
            '  }',
            '  style.textContent = content;',
            '}',
            'export function removeStyle(id) {',
            '  const style = document.querySelector(`style[data-vite-dev-id="${CSS.escape(id)}"]`);',
            '  if (style) style.remove();',
            '}',
          ].join('\n')
        );
      });
    }
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = http.createServer(app);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ArchPulse full-stack server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
