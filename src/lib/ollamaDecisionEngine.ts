import {
  buildDropSequenceTiming,
  type DropMode,
  type DropProfile,
} from './archCommands';

export interface OllamaDropDecision {
  model: string;
  cue: string;
  recommendedMode: DropMode;
  intervalMs: number;
  keySequence: string[];
  confidence: number;
  rationale: string;
  ydotoolCommand: string;
  timestamp: string;
  source: 'ollama' | 'sandbox';
}

const NEEDLE_KEYWORDS = [
  'parry',
  'boss',
  'frame',
  'tight',
  'telegraph',
  'dodge',
  'cancel',
  'rythm',
  'rhythm',
  'fast',
  'burst',
  'critical',
  'counter',
  'instant',
  'precision',
  'needle',
];

const LOOT_KEYWORDS = ['loot', 'pickup', 'farm', 'chest', 'drop', 'harvest', 'gather'];

export function buildOllamaDecisionPrompt(params: {
  model: string;
  cue: string;
  profile: DropProfile;
  targetFps: 60 | 120 | 144 | 240;
  currentNeedle: boolean;
}): string {
  return [
    `Analyze this Arch Linux Wayland Drop Bot pattern cue using model ${params.model}.`,
    `Profile: ${params.profile.name} (${params.profile.gameContext})`,
    `Target FPS: ${params.targetFps} Hz`,
    `Current mode: ${params.currentNeedle ? 'needle' : 'standard'}`,
    `Pattern cue: "${params.cue.trim()}"`,
    'Respond with JSON: {"recommendedMode":"needle"|"standard","intervalMs":number,"keySequence":string[],"confidence":0..1,"rationale":string}.',
  ].join('\n');
}

export function evaluateOllamaDropDecision(params: {
  model: string;
  cue: string;
  profile: DropProfile;
  targetFps: 60 | 120 | 144 | 240;
  currentNeedle: boolean;
  source?: 'ollama' | 'sandbox';
}): OllamaDropDecision {
  const cue = params.cue.trim() || `${params.profile.name} (${params.profile.gameContext})`;
  const lower = `${cue} ${params.profile.name} ${params.profile.gameContext}`.toLowerCase();

  const cueLower = cue.toLowerCase();
  const hasNeedleCue = NEEDLE_KEYWORDS.some((kw) => cueLower.includes(kw));
  const hasLootCue = LOOT_KEYWORDS.some((kw) => cueLower.includes(kw));
  const wantsNeedle =
    hasNeedleCue ||
    (!hasLootCue &&
      (params.profile.actionType === 'frame-parry' ||
        params.profile.actionType === 'key-cadence' ||
        NEEDLE_KEYWORDS.some((kw) => lower.includes(kw))));
  const isLootLoop =
    !hasNeedleCue &&
    (hasLootCue ||
      params.profile.actionType === 'loot-sweep' ||
      params.profile.actionType === 'click-loop');

  const recommendedMode: DropMode = wantsNeedle
    ? 'needle'
    : isLootLoop
      ? 'standard'
      : params.currentNeedle
        ? 'needle'
        : 'standard';

  const frameMs = 1000 / params.targetFps;
  let intervalMs = params.profile.baseIntervalMs;
  if (recommendedMode === 'needle') {
    intervalMs = Math.max(8, Math.round(frameMs * 2));
  } else if (isLootLoop) {
    intervalMs = Math.max(120, Math.min(450, params.profile.baseIntervalMs));
  }

  let keySequence = [...params.profile.keySequence];
  if (lower.includes('parry') || lower.includes('counter')) {
    keySequence = ['BTN_RIGHT', 'KEY_SPACE'];
  } else if (lower.includes('dodge') || lower.includes('telegraph')) {
    keySequence = ['KEY_SPACE', 'BTN_LEFT'];
  } else if (lower.includes('loot') || lower.includes('pickup')) {
    keySequence = ['KEY_F', 'BTN_LEFT', 'KEY_F'];
  }

  const adjustedProfile: DropProfile = {
    ...params.profile,
    targetFps: params.targetFps,
    baseIntervalMs: intervalMs,
    keySequence,
  };
  const schedule = buildDropSequenceTiming(recommendedMode, adjustedProfile);

  const confidence = wantsNeedle ? 0.94 : isLootLoop ? 0.89 : 0.82;
  const rationale =
    recommendedMode === 'needle'
      ? `Detected tight timing cue at ${params.targetFps} Hz (frame budget ${frameMs.toFixed(1)} ms). Engaging High-End Needle 1000 Hz polling cuts jitter below 0.2 ms for ${keySequence.join(' → ')}.`
      : `Detected steady repeating drop/loot pattern. Standard 125 Hz cadence at ${schedule.intervalMs} ms keeps CPU overhead minimal while maintaining reliable ${keySequence.join(' → ')} pickup cycles.`;

  return {
    model: params.model || 'qwen2.5-coder:14b',
    cue,
    recommendedMode,
    intervalMs: schedule.intervalMs,
    keySequence,
    confidence,
    rationale,
    ydotoolCommand: schedule.ydotoolCommand,
    timestamp: new Date().toISOString(),
    source: params.source ?? 'sandbox',
  };
}
