import { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Play, Square, Zap } from 'lucide-react';
import {
  buildDropSequenceTiming,
  DEFAULT_DROP_PROFILES,
  type DropMode,
  type DropProfile,
} from '../lib/archCommands';

interface DropBotViewProps {
  dropRunning: boolean;
  needleMode: boolean;
  dropCycles: number;
  onUpdateDropState: (
    running: boolean,
    needle: boolean,
    profileId: string,
    intervalMs: number
  ) => Promise<void>;
  onStageAndRunCommand: (command: string) => void;
}

const FPS_TARGETS: (60 | 120 | 144 | 240)[] = [60, 120, 144, 240];

export function DropBotView({
  dropRunning,
  needleMode,
  dropCycles,
  onUpdateDropState,
  onStageAndRunCommand,
}: DropBotViewProps) {
  const [selectedProfileId, setSelectedProfileId] = useState(DEFAULT_DROP_PROFILES[0].id);
  const [targetFps, setTargetFps] = useState<60 | 120 | 144 | 240>(144);
  const [customIntervalMs, setCustomIntervalMs] = useState(180);
  const [customSequenceText, setCustomSequenceText] = useState(
    DEFAULT_DROP_PROFILES[0].keySequence.join(', ')
  );
  const [localNeedle, setLocalNeedle] = useState(needleMode);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    setLocalNeedle(needleMode);
  }, [needleMode]);

  const activeProfile: DropProfile = useMemo(() => {
    const base =
      DEFAULT_DROP_PROFILES.find((p) => p.id === selectedProfileId) || DEFAULT_DROP_PROFILES[0];
    const parsedSeq = customSequenceText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      ...base,
      targetFps,
      baseIntervalMs: customIntervalMs,
      keySequence: parsedSeq.length > 0 ? parsedSeq : base.keySequence,
    };
  }, [customIntervalMs, customSequenceText, selectedProfileId, targetFps]);

  const mode: DropMode = localNeedle ? 'needle' : 'standard';
  const schedule = useMemo(
    () => buildDropSequenceTiming(mode, activeProfile),
    [activeProfile, mode]
  );

  // Sync profile selection defaults
  const handleSelectProfile = (profile: DropProfile) => {
    setSelectedProfileId(profile.id);
    setTargetFps(profile.targetFps);
    setCustomIntervalMs(profile.baseIntervalMs);
    setCustomSequenceText(profile.keySequence.join(', '));
  };

  const handleToggleNeedle = async () => {
    const nextNeedle = !localNeedle;
    setLocalNeedle(nextNeedle);
    if (dropRunning) {
      await onUpdateDropState(true, nextNeedle, activeProfile.id, schedule.intervalMs);
    }
  };

  const handleToggleRun = async () => {
    await onUpdateDropState(!dropRunning, localNeedle, activeProfile.id, schedule.intervalMs);
  };

  // Real-time lightweight frame-window cadence scope
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;

    const draw = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Background grid
      ctx.fillStyle = '#090B0E';
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }

      // Target frame hit window band
      const bandWidth = localNeedle ? 18 : 54;
      const centerX = w * 0.5;
      ctx.fillStyle = localNeedle ? 'rgba(245, 158, 11, 0.16)' : 'rgba(56, 189, 248, 0.12)';
      ctx.fillRect(centerX - bandWidth / 2, 10, bandWidth, h - 20);

      ctx.strokeStyle = localNeedle ? '#F59E0B' : '#38BDF8';
      ctx.beginPath();
      ctx.moveTo(centerX, 8);
      ctx.lineTo(centerX, h - 8);
      ctx.stroke();

      // Draw pulse waveform
      const speed = dropRunning ? (localNeedle ? 0.11 : 0.045) : 0.018;
      phase += speed;

      ctx.beginPath();
      ctx.lineWidth = 2;
      ctx.strokeStyle = localNeedle ? '#FBBF24' : '#38BDF8';
      for (let x = 0; x < w; x++) {
        const norm = (x - centerX) / (localNeedle ? 10 : 34);
        const pulse = Math.exp(-(norm * norm) * 0.8) * (localNeedle ? 36 : 24);
        const jitter = localNeedle
          ? Math.sin(x * 0.3 + phase * 3) * 1.2
          : Math.sin(x * 0.08 + phase) * 8 + Math.cos(x * 0.19 - phase * 1.3) * 4;
        const y = h * 0.68 - pulse * (0.7 + 0.3 * Math.sin(phase * 2)) + jitter;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [dropRunning, localNeedle]);

  return (
    <div className="space-y-6">
      {/* Top Hero Strip: High-End Needle Mode Toggle + Primary Run Control */}
      <section className="rounded-xl border border-slate-800 bg-[#11151B] p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-slate-400">
              <span>Kernel uinput · Wayland / X11</span>
              <span aria-hidden="true">·</span>
              <span className={`whitespace-nowrap ${dropRunning ? 'text-emerald-400' : 'text-slate-400'}`}>
                {dropRunning ? 'Active' : 'Standby'}
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-50">
              Drop Bot &amp; High-End Needle Engine
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed">
              Run automated drop loops from your Linux phone or engage High-End Needle mode for sub-frame input accuracy on high-difficulty titles.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
            {/* High-End Needle Toggle */}
            <button
              type="button"
              role="switch"
              aria-checked={localNeedle}
              onClick={handleToggleNeedle}
              className={`inline-flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors min-h-[52px] ${
                localNeedle
                  ? 'border-amber-500/70 bg-amber-500/15 text-amber-200'
                  : 'border-slate-700 bg-[#090B0E] text-slate-200 hover:border-slate-600'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <Zap className={`h-4 w-4 ${localNeedle ? 'text-amber-400' : 'text-slate-400'}`} />
                <div>
                  <div className="text-xs font-semibold whitespace-nowrap">High-End Needle</div>
                  <div className="text-[11px] text-slate-400 whitespace-nowrap">
                    {localNeedle ? 'Sub-frame precision ON' : 'Standard drop cadence'}
                  </div>
                </div>
              </div>
              <span
                aria-hidden="true"
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  localNeedle ? 'bg-amber-500' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-slate-950 transition-transform ${
                    localNeedle ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </span>
            </button>

            <button
              type="button"
              onClick={handleToggleRun}
              className={`inline-flex items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold transition-colors whitespace-nowrap min-h-[52px] ${
                dropRunning
                  ? 'bg-red-600 text-white hover:bg-red-500'
                  : localNeedle
                    ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                    : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
              }`}
            >
              {dropRunning ? (
                <>
                  <Square className="h-4 w-4 fill-current" />
                  Stop Drop Bot
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 fill-current" />
                  {localNeedle ? 'Engage Needle Bot' : 'Start Drop Bot'}
                </>
              )}
            </button>
          </div>
        </div>

        {/* 4-column timing telemetry strip */}
        <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-4 pt-5 border-t border-slate-800/80">
          <div>
            <div className="text-xs text-slate-400">Input Polling Rate</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-50">
              {schedule.pollingHz} Hz
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Cadence / Jitter</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-50">
              {schedule.intervalMs} ms <span className="text-xs text-slate-400 font-normal">±{schedule.jitterMs} ms</span>
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Frame Window ({targetFps} FPS)</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-50">
              {schedule.frameWindowMs} ms
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400">Executed Cycles</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-sky-400">
              {dropCycles.toLocaleString()}
            </div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Game & Drop Profiles */}
        <section className="lg:col-span-6 rounded-xl border border-slate-800 bg-[#11151B] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-50">Game &amp; Drop Profiles</h2>
            <span className="text-xs text-slate-400">Select target behavior</span>
          </div>

          <div className="space-y-2.5">
            {DEFAULT_DROP_PROFILES.map((profile) => {
              const selected = profile.id === selectedProfileId;
              return (
                <button
                  key={profile.id}
                  type="button"
                  onClick={() => handleSelectProfile(profile)}
                  className={`w-full text-left rounded-xl border p-3.5 transition-colors ${
                    selected
                      ? 'border-sky-500/70 bg-sky-500/10'
                      : 'border-slate-800 bg-[#0D1016] hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-100">{profile.name}</span>
                    <span className="font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                      {profile.needleWindowUs} µs window
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    {profile.gameContext} · Keys: <span className="font-mono text-slate-300">{profile.keySequence.join(' → ')}</span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
            <label htmlFor="custom-macro-input" className="block text-xs text-slate-400">
              Custom Input Sequence (comma-separated evdev keys / buttons)
            </label>
            <input
              id="custom-macro-input"
              type="text"
              value={customSequenceText}
              onChange={(e) => setCustomSequenceText(e.target.value)}
              placeholder="BTN_LEFT, KEY_F, KEY_SPACE"
              className="w-full rounded-lg border border-slate-700/80 bg-[#090B0E] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none min-h-[40px]"
            />
          </div>
        </section>

        {/* Right: Precision Controls, Frame Scope & ydotool Command */}
        <section className="lg:col-span-6 rounded-xl border border-slate-800 bg-[#11151B] p-5 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Crosshair className={`h-4 w-4 ${localNeedle ? 'text-amber-400' : 'text-sky-400'}`} />
              <h2 className="text-base font-semibold text-slate-50">Precision Timing &amp; Frame Scope</h2>
            </div>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              CPU overhead: {schedule.cpuOverheadPercent}%
            </span>
          </div>

          <div>
            <div className="text-xs text-slate-400 mb-2">Desktop Monitor Refresh Sync</div>
            <div className="grid grid-cols-4 gap-2">
              {FPS_TARGETS.map((fps) => (
                <button
                  key={fps}
                  type="button"
                  onClick={() => setTargetFps(fps)}
                  className={`rounded-lg border py-2 text-xs font-mono font-medium transition-colors min-h-[40px] ${
                    targetFps === fps
                      ? 'border-sky-400 bg-sky-500/15 text-sky-300'
                      : 'border-slate-800 bg-[#090B0E] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {fps} Hz
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <label htmlFor="drop-interval-slider" className="text-slate-400">
                Standard Drop Interval (ms)
              </label>
              <span className="font-mono text-slate-200 tabular-nums">
                {localNeedle ? `${schedule.intervalMs} ms (Needle Locked)` : `${customIntervalMs} ms`}
              </span>
            </div>
            <input
              id="drop-interval-slider"
              type="range"
              min={40}
              max={5000}
              step={20}
              disabled={localNeedle}
              value={customIntervalMs}
              onChange={(e) => setCustomIntervalMs(Number(e.target.value))}
              className="w-full accent-sky-400 disabled:opacity-45"
            />
          </div>

          <div className="rounded-lg border border-slate-800 overflow-hidden">
            <canvas
              ref={canvasRef}
              data-testid="needle-scope-canvas"
              width={560}
              height={120}
              className="w-full h-[120px] block"
            />
          </div>

          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Generated Arch uinput Dispatch</span>
              <button
                type="button"
                onClick={() => onStageAndRunCommand(schedule.ydotoolCommand)}
                className="text-xs font-semibold text-sky-400 hover:text-sky-300"
              >
                Test in Shell
              </button>
            </div>
            <pre className="rounded-lg border border-slate-800 bg-[#090B0E] px-3 py-2.5 font-mono text-xs text-slate-200 overflow-x-auto">
              {schedule.ydotoolCommand}
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
}
