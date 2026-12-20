import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Copy,
  Play,
  Send,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import { assessCommandRisk } from '../lib/archCommands';
import type { ChatTurn, ShellLogEntry } from '../hooks/useBridgeClient';

interface BotShellViewProps {
  chatHistory: ChatTurn[];
  shellLogs: ShellLogEntry[];
  stagedCommand: string;
  onChangeStagedCommand: (cmd: string) => void;
  onExecuteCommand: (cmd: string) => Promise<ShellLogEntry | null>;
  onSendBotPrompt: (prompt: string, target: 'planner' | 'ollama', needleMode: boolean) => Promise<void>;
  ollamaModel: string;
  needleMode: boolean;
  transportLabel: string;
}

const QUICK_INTENTS = [
  'Check pending Arch updates safely',
  'Show CPU, GPU, and NVMe sensor temps',
  'Inspect loaded Ollama models and VRAM',
  'Check Hyprland active game window and refresh rate',
];

export function BotShellView({
  chatHistory,
  shellLogs,
  stagedCommand,
  onChangeStagedCommand,
  onExecuteCommand,
  onSendBotPrompt,
  ollamaModel,
  needleMode,
  transportLabel,
}: BotShellViewProps) {
  const [prompt, setPrompt] = useState('');
  const [aiTarget, setAiTarget] = useState<'planner' | 'ollama'>('planner');
  const [scriptMode, setScriptMode] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const liveRisk = useMemo(() => assessCommandRisk(stagedCommand), [stagedCommand]);

  const handleBotSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || isThinking) return;
    const text = prompt;
    setPrompt('');
    setIsThinking(true);
    try {
      await onSendBotPrompt(text, aiTarget, needleMode);
    } finally {
      setIsThinking(false);
    }
  };

  const handleShellSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!stagedCommand.trim() || isRunning) return;
    setIsRunning(true);
    try {
      await onExecuteCommand(stagedCommand);
    } finally {
      setIsRunning(false);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left column: Natural-language Bot + Ollama Relay */}
      <section
        aria-label="Arch AI Command Bot"
        className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#11151B] flex flex-col overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3.5">
          <div>
            <h1 className="text-base font-semibold text-slate-50">Desktop AI &amp; Command Bot</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Ollama target: <span className="font-mono text-slate-300">{ollamaModel}</span>
            </p>
          </div>

          <div
            role="group"
            aria-label="AI target routing"
            className="flex items-center rounded-lg bg-[#090B0E] p-1 border border-slate-800"
          >
            <button
              type="button"
              onClick={() => setAiTarget('planner')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap min-h-[36px] ${
                aiTarget === 'planner'
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Arch Planner
            </button>
            <button
              type="button"
              onClick={() => setAiTarget('ollama')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap min-h-[36px] ${
                aiTarget === 'ollama'
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Desktop Ollama
            </button>
          </div>
        </div>

        <div className="px-4 py-3 border-b border-slate-800/70 flex flex-wrap gap-2">
          {QUICK_INTENTS.map((intent) => (
            <button
              key={intent}
              type="button"
              onClick={() => setPrompt(intent)}
              className="text-left text-xs text-slate-300 hover:text-sky-300 bg-[#161B23] hover:bg-[#1C222C] border border-slate-800 rounded-lg px-2.5 py-1.5 transition-colors"
            >
              {intent}
            </button>
          ))}
        </div>

        <div className="flex-1 max-h-[420px] overflow-y-auto px-4 py-4 space-y-4">
          {chatHistory.map((turn) => (
            <div
              key={turn.id}
              className={`flex flex-col ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div className="text-[11px] text-slate-500 mb-1 tabular-nums">
                {turn.role === 'user' ? 'Phone' : turn.source === 'ollama' ? 'Ollama AI' : 'ArchPulse'} · {turn.timestamp}
              </div>
              <div
                className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                  turn.role === 'user'
                    ? 'bg-sky-500/15 text-slate-100 border border-sky-500/30'
                    : 'bg-[#161B23] text-slate-200 border border-slate-800'
                }`}
              >
                <p className="whitespace-pre-wrap">{turn.text}</p>

                {turn.suggestedCommand && (
                  <div className="mt-3 pt-2.5 border-t border-slate-800 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                      <span>
                        Staged command ·{' '}
                        <span
                          className={
                            turn.risk?.risk === 'destructive'
                              ? 'text-red-400 font-medium'
                              : turn.risk?.risk === 'elevated'
                                ? 'text-amber-400 font-medium'
                                : 'text-emerald-400 font-medium'
                          }
                        >
                          {turn.risk?.risk ?? 'safe'}
                        </span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onChangeStagedCommand(turn.suggestedCommand!)}
                          className="text-xs font-medium text-sky-400 hover:text-sky-300 px-2 py-1 rounded bg-[#090B0E] border border-slate-800"
                        >
                          Stage
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onChangeStagedCommand(turn.suggestedCommand!);
                            void onExecuteCommand(turn.suggestedCommand!);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 px-2.5 py-1 rounded"
                        >
                          <Play className="h-3 w-3 fill-current" />
                          Run
                        </button>
                      </div>
                    </div>
                    <pre className="font-mono text-xs text-sky-200 bg-[#090B0E] rounded-lg px-3 py-2 overflow-x-auto border border-slate-800/80">
                      {turn.suggestedCommand}
                    </pre>
                    {turn.explanation && (
                      <p className="text-xs text-slate-400 leading-relaxed">{turn.explanation}</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
          {isThinking && (
            <div className="flex items-center gap-2 text-xs text-slate-400 py-1">
              <Bot className="h-4 w-4 text-sky-400" />
              <span>Synthesizing Arch command plan...</span>
            </div>
          )}
        </div>

        <form onSubmit={handleBotSubmit} className="border-t border-slate-800 p-3 bg-[#0E1218]">
          <label htmlFor="bot-prompt-input" className="sr-only">
            Ask desktop AI or describe an Arch command
          </label>
          <div className="flex gap-2">
            <input
              id="bot-prompt-input"
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                aiTarget === 'ollama'
                  ? `Message ${ollamaModel} on desktop...`
                  : 'Ask ArchPulse or request a command...'
              }
              className="flex-1 min-w-0 rounded-lg border border-slate-700/80 bg-[#090B0E] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none min-h-[44px]"
            />
            <button
              type="submit"
              disabled={!prompt.trim() || isThinking}
              aria-label="Send prompt"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 min-h-[44px]"
            >
              <Send className="h-4 w-4" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </div>
        </form>
      </section>

      {/* Right column: Direct Arch Linux Command Runner & Live Shell Stream */}
      <section
        aria-label="Arch Linux Remote Shell"
        className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#11151B] flex flex-col overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <Terminal className="h-4 w-4 text-sky-400" />
            <h2 className="text-base font-semibold text-slate-50">Arch Execution Console</h2>
          </div>
          <span className="text-xs text-slate-400 font-mono">
            Transport: {transportLabel}
          </span>
        </div>

        <form onSubmit={handleShellSubmit} className="p-4 border-b border-slate-800 space-y-2.5 bg-[#0E1218]">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="shell-command-input" className="block text-xs font-medium text-slate-400">
              {scriptMode ? 'Multi-line Bash script for Arch desktop' : 'Command to execute on Arch desktop'}
            </label>
            <div role="group" aria-label="Execution input mode" className="flex items-center rounded-md bg-[#090B0E] p-0.5 border border-slate-800">
              <button
                type="button"
                onClick={() => setScriptMode(false)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                  !scriptMode ? 'bg-sky-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Single Line
              </button>
              <button
                type="button"
                onClick={() => setScriptMode(true)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                  scriptMode ? 'bg-sky-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Script Block
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-start">
            <div className="relative flex-1 min-w-0">
              {!scriptMode && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-sm text-sky-400"
                >
                  $
                </span>
              )}
              {scriptMode ? (
                <textarea
                  id="shell-command-input"
                  rows={4}
                  value={stagedCommand}
                  onChange={(e) => onChangeStagedCommand(e.target.value)}
                  placeholder={'#!/usr/bin/env bash\necho "Checking Arch desktop..."\ncheckupdates\nsensors -j'}
                  className="w-full rounded-lg border border-slate-700/80 bg-[#090B0E] px-3.5 py-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none leading-relaxed"
                />
              ) : (
                <input
                  id="shell-command-input"
                  type="text"
                  value={stagedCommand}
                  onChange={(e) => onChangeStagedCommand(e.target.value)}
                  placeholder="pacman -Qu || checkupdates"
                  className="w-full rounded-lg border border-slate-700/80 bg-[#090B0E] pl-8 pr-3.5 py-2.5 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none min-h-[44px]"
                />
              )}
            </div>
            <button
              type="submit"
              disabled={!stagedCommand.trim() || isRunning}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-sky-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 min-h-[44px]"
            >
              <Play className="h-4 w-4 fill-current" />
              {isRunning ? 'Running...' : scriptMode ? 'Run Script' : 'Execute'}
            </button>
          </div>

          {/* Live safety & Wayland validation feedback */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span
              className={
                liveRisk.risk === 'destructive'
                  ? 'text-red-400 font-medium inline-flex items-center gap-1.5'
                  : liveRisk.risk === 'elevated'
                    ? 'text-amber-400 font-medium inline-flex items-center gap-1.5'
                    : 'text-emerald-400 font-medium'
              }
            >
              {liveRisk.risk === 'destructive' && <ShieldAlert className="h-3.5 w-3.5" />}
              {liveRisk.risk === 'elevated' && <AlertTriangle className="h-3.5 w-3.5" />}
              Risk: {liveRisk.risk}
              {liveRisk.requiresSudo ? ' · sudo privileges' : ' · user session'}
            </span>
            {liveRisk.warnings.map((w) => (
              <span key={w} className="text-red-300">
                {w}
              </span>
            ))}
            {liveRisk.waylandTip && (
              <span className="text-amber-300">{liveRisk.waylandTip}</span>
            )}
          </div>
        </form>

        <div className="divide-y divide-slate-800/80 max-h-[470px] overflow-y-auto">
          {shellLogs.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-400">
              No commands executed yet. Stage a command from the bot or type one above.
            </div>
          ) : (
            shellLogs.map((log) => (
              <article key={log.id} className="p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-sky-300 truncate">$ {log.command}</span>
                  </div>
                  <div className="flex items-center gap-3 text-slate-400 tabular-nums shrink-0">
                    {log.streaming ? (
                      <span className="text-sky-400">streaming</span>
                    ) : (
                      <span className={log.exitCode === 0 ? 'text-emerald-400' : 'text-red-400'}>
                        exit {log.exitCode}
                      </span>
                    )}
                    <span>{log.transport}</span>
                    <span>{log.timestamp}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(log.id, log.stdout || log.command)}
                      aria-label={`Copy output for ${log.command}`}
                      className="text-slate-400 hover:text-slate-200 p-1"
                    >
                      {copiedId === log.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
                {log.stdout && (
                  <pre className="rounded-lg bg-[#090B0E] border border-slate-800/80 p-3 font-mono text-xs text-slate-200 overflow-x-auto leading-relaxed">
                    {log.stdout}
                  </pre>
                )}
                {log.stderr && (
                  <pre className="rounded-lg bg-red-950/30 border border-red-900/50 p-3 font-mono text-xs text-red-300 overflow-x-auto">
                    {log.stderr}
                  </pre>
                )}
              </article>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
