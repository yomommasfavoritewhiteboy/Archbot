export interface CustomLocalModel {
  id: string;
  name: string;
  sourceType: 'gguf' | 'modelfile';
  fileName: string;
  sizeBytes: number;
  desktopPath: string;
  modelfileContent: string;
  ggufVersion: number | null;
  ggufValid: boolean | null;
  registeredInOllama: boolean;
  addedAt: string;
}

export const MAX_MODELFILE_PREVIEW_BYTES = 256 * 1024;
export const GGUF_HEADER_SLICE_BYTES = 8;

export function sanitizeOllamaModelName(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:/-]/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[-.:/]+/, '')
    .replace(/[-.:/]+$/, '');
  return cleaned || 'custom-model:latest';
}

export function sanitizeModelFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? raw;
  const cleaned = base
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^-+/, '');
  return cleaned || 'model.gguf';
}

export function sanitizeDesktopModelPath(raw: string, fallbackFileName = 'model.gguf'): string {
  const safeFile = sanitizeModelFileName(fallbackFileName);
  const trimmed = raw.trim();
  if (!trimmed) return `~/models/${safeFile}`;
  const cleaned = trimmed
    .replace(/[^a-zA-Z0-9._/~-]/g, '')
    .replace(/\.{2,}/g, '')
    .replace(/\/{2,}/g, '/')
    .replace(/^-+/, '');
  if (!cleaned || cleaned === '/' || cleaned === '~') {
    return `~/models/${safeFile}`;
  }
  return cleaned;
}

export function suggestModelNameFromFilename(fileName: string): string {
  const safe = sanitizeModelFileName(fileName)
    .replace(/\.gguf$/i, '')
    .replace(/\.modelfile$/i, '')
    .replace(/\.txt$/i, '')
    .replace(/^modelfile[._-]?/i, '');
  const normalized = sanitizeOllamaModelName(safe || 'custom-arch-model');
  return normalized.includes(':') ? normalized : `${normalized}:local`;
}

export function parseGgufHeader(buffer: ArrayBuffer): { valid: boolean; version: number | null } {
  if (buffer.byteLength < 8) {
    return { valid: false, version: null };
  }
  const view = new DataView(buffer);
  const magic =
    String.fromCharCode(view.getUint8(0)) +
    String.fromCharCode(view.getUint8(1)) +
    String.fromCharCode(view.getUint8(2)) +
    String.fromCharCode(view.getUint8(3));
  if (magic !== 'GGUF') {
    return { valid: false, version: null };
  }
  const version = view.getUint32(4, true);
  return { valid: version >= 1 && version <= 10, version };
}

export function generateModelfileFromGguf(
  desktopPath: string,
  systemPrompt = 'You are an Arch Linux systems & gaming timing assistant paired with ArchPulse.'
): string {
  const safePath = sanitizeDesktopModelPath(desktopPath);
  const safePrompt = systemPrompt.replace(/"""/g, "'''").trim();
  return [
    `FROM ${safePath}`,
    'PARAMETER temperature 0.2',
    'PARAMETER num_ctx 8192',
    `SYSTEM """${safePrompt}"""`,
    '',
  ].join('\n');
}

export function buildOllamaCreateCommand(modelName: string, modelfilePath: string): string {
  const safeName = sanitizeOllamaModelName(modelName);
  const safePath = sanitizeDesktopModelPath(modelfilePath, 'Modelfile');
  return `ollama create ${safeName} -f ${safePath}`;
}

export function buildScpModelUploadCommand(params: {
  localFileName: string;
  sshUser: string;
  archHost: string;
  sshPort: number;
  desktopPath: string;
  identityFile?: string;
}): string {
  const safeLocal = sanitizeModelFileName(params.localFileName);
  const safeUser = params.sshUser.trim().replace(/[^a-zA-Z0-9._@-]/g, '').replace(/^-+/, '') || 'archuser';
  const safeHost = params.archHost.trim().replace(/[^a-zA-Z0-9._:-]/g, '').replace(/^-+/, '') || '100.84.12.9';
  const port = Number.isFinite(params.sshPort) && params.sshPort >= 1 && params.sshPort <= 65535 ? Math.trunc(params.sshPort) : 22;
  const safeDesktop = sanitizeDesktopModelPath(params.desktopPath, safeLocal);
  const safeKey = (params.identityFile?.trim() || '~/.ssh/id_ed25519_archpulse')
    .replace(/[^a-zA-Z0-9._/~-]/g, '')
    .replace(/\.{2,}/g, '')
    .replace(/\/{2,}/g, '/')
    .replace(/^-+/, '') || '~/.ssh/id_ed25519_archpulse';
  const portFlag = port !== 22 ? ` -P ${port}` : '';
  return `scp -i ${safeKey}${portFlag} ./${safeLocal} ${safeUser}@${safeHost}:${safeDesktop}`;
}

export function buildCustomModelRegistrationScript(model: {
  name: string;
  desktopPath: string;
  modelfileContent: string;
}): string {
  const safeName = sanitizeOllamaModelName(model.name);
  const slug = safeName.replace(/[^a-z0-9_-]/g, '_');
  const modelfileDest = `~/models/${slug}.Modelfile`;
  return [
    'mkdir -p ~/models',
    `cat << 'ARCHPULSE_MODELFILE_EOF' > ${modelfileDest}`,
    model.modelfileContent.trimEnd(),
    'ARCHPULSE_MODELFILE_EOF',
    buildOllamaCreateCommand(safeName, modelfileDest),
    `ollama list | grep -F "${safeName}" || true`,
  ].join('\n');
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
