import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import {
  ARCH_COMMANDS,
  assessCommandRisk,
  requiresExplicitPermission,
} from './src/lib/archCommands.ts';
import {
  buildLocalDropResponse,
  createSandboxState,
  executeSandboxCommandOnState,
  getLiveSensorsSnapshotFromState,
} from './src/lib/localSandboxEngine.ts';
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

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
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
