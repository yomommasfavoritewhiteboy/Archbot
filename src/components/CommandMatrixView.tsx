import { useMemo, useState } from 'react';
import { Check, Copy, Play, Search, Terminal } from 'lucide-react';
import {
  AI_TOOL_CATEGORIES,
  AI_TOOLS_CATALOG,
  searchAiTools,
  type AiToolCategory,
} from '../lib/aiToolsCatalog';
import {
  ARCH_COMMANDS,
  COMMAND_CATEGORIES,
  searchArchCommands,
  type CommandCategory,
} from '../lib/archCommands';

interface CommandMatrixViewProps {
  onStageCommand: (command: string) => void;
  onStageAndRunCommand: (command: string) => void;
}

export function CommandMatrixView({
  onStageCommand,
  onStageAndRunCommand,
}: CommandMatrixViewProps) {
  const [viewMode, setViewMode] = useState<'arch' | 'ai'>('arch');
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<CommandCategory | 'All'>('All');
  const [selectedAiCategory, setSelectedAiCategory] = useState<AiToolCategory>('All');
  const [ollamaOnly, setOllamaOnly] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filteredArch = useMemo(
    () => searchArchCommands(query, selectedCategory),
    [query, selectedCategory]
  );

  const filteredAi = useMemo(
    () => searchAiTools(query, selectedAiCategory, ollamaOnly),
    [ollamaOnly, query, selectedAiCategory]
  );

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-[#11151B] p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-slate-50">
              {viewMode === 'arch'
                ? 'Arch Linux Command Encyclopedia'
                : 'Compatible AI Tools Directory'}
            </h1>
            <p className="text-sm text-slate-400">
              {viewMode === 'arch'
                ? `Verified flags, privilege boundaries, and Wayland rules across ${ARCH_COMMANDS.length} core Arch subsystems.`
                : `Search ${AI_TOOLS_CATALOG.length} self-hosted AI tools with one-tap Arch install, run, and Ollama compatibility details.`}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
            <div
              role="group"
              aria-label="Commands directory view"
              className="grid grid-cols-2 gap-1 rounded-lg border border-slate-800 bg-[#090B0E] p-1 shrink-0"
            >
              <button
                type="button"
                onClick={() => setViewMode('arch')}
                className={`px-3 py-2 rounded-md text-xs font-medium whitespace-nowrap min-h-[40px] transition-colors ${
                  viewMode === 'arch'
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Arch ({ARCH_COMMANDS.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('ai')}
                className={`px-3 py-2 rounded-md text-xs font-medium whitespace-nowrap min-h-[40px] transition-colors ${
                  viewMode === 'ai'
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                AI Tools ({AI_TOOLS_CATALOG.length})
              </button>
            </div>

            <div className="relative w-full sm:w-72">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
              />
              <input
                type="search"
                aria-label={viewMode === 'arch' ? 'Search Arch Linux commands' : 'Search AI tools'}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  viewMode === 'arch'
                    ? 'Search pacman, ydotool, sensors...'
                    : 'Search ollama, comfyui, aider, mcp...'
                }
                className="w-full rounded-lg border border-slate-700/80 bg-[#090B0E] pl-10 pr-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none min-h-[44px]"
              />
            </div>
          </div>
        </div>

        {viewMode === 'arch' ? (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => setSelectedCategory('All')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 min-h-[38px] transition-colors ${
                selectedCategory === 'All'
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'bg-[#090B0E] text-slate-300 border border-slate-800 hover:border-slate-700'
              }`}
            >
              All ({ARCH_COMMANDS.length})
            </button>
            {COMMAND_CATEGORIES.map((category) => (
              <button
                key={category}
                type="button"
                onClick={() => setSelectedCategory(category)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 min-h-[38px] transition-colors ${
                  selectedCategory === category
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'bg-[#090B0E] text-slate-300 border border-slate-800 hover:border-slate-700'
                }`}
              >
                {category}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {AI_TOOL_CATEGORIES.map((category) => (
                <button
                  key={category}
                  type="button"
                  onClick={() => setSelectedAiCategory(category)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 min-h-[38px] transition-colors ${
                    selectedAiCategory === category
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : 'bg-[#090B0E] text-slate-300 border border-slate-800 hover:border-slate-700'
                  }`}
                >
                  {category === 'All' ? `All (${AI_TOOLS_CATALOG.length})` : category}
                </button>
              ))}
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={ollamaOnly}
                onChange={(e) => setOllamaOnly(e.target.checked)}
                className="accent-sky-400 h-4 w-4"
              />
              Ollama ready ({filteredAi.length})
            </label>
          </div>
        )}
      </section>

      {viewMode === 'arch' ? (
        filteredArch.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-[#11151B] p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-200">No matching Arch Linux commands found.</p>
            <p className="text-xs text-slate-400">Clear your search filter or ask the Bot in Bot &amp; Shell for a custom pipeline.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredArch.map((entry) => (
              <article
                key={entry.id}
                className="rounded-xl border border-slate-800 bg-[#11151B] p-4 sm:p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs text-slate-400">
                        {entry.category} · {entry.requiresSudo ? 'sudo required' : 'user safe'}
                        {entry.displayServer && entry.displayServer !== 'Any'
                          ? ` · ${entry.displayServer}`
                          : ''}
                      </div>
                      <h2 className="text-base font-semibold text-slate-50 mt-0.5">{entry.name}</h2>
                    </div>
                    <span
                      className={`text-xs font-medium shrink-0 ${
                        entry.risk === 'elevated' ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                    >
                      {entry.risk}
                    </span>
                  </div>

                  <pre className="rounded-lg border border-slate-800 bg-[#090B0E] px-3 py-2 font-mono text-xs text-sky-300 overflow-x-auto">
                    {entry.template}
                  </pre>

                  <p className="text-xs text-slate-300 leading-relaxed">{entry.summary}</p>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    <span className="font-semibold text-slate-300">Proper execution:</span> {entry.howToRun}
                  </p>

                  <div className="space-y-1 pt-1 border-t border-slate-800/70">
                    {entry.flags.map((f) => (
                      <div key={f.flag} className="flex items-baseline gap-2 text-xs">
                        <code className="font-mono text-sky-300 shrink-0">{f.flag}</code>
                        <span className="text-slate-400">{f.meaning}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800/80">
                  <button
                    type="button"
                    onClick={() => void handleCopy(entry.id, entry.template)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090B0E] px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 min-h-[40px]"
                  >
                    {copiedId === entry.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onStageCommand(entry.template)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 min-h-[40px]"
                  >
                    <Terminal className="h-3.5 w-3.5" />
                    Stage in Shell
                  </button>
                </div>
              </article>
            ))}
          </div>
        )
      ) : filteredAi.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#11151B] p-10 text-center space-y-2">
          <p className="text-sm font-medium text-slate-200">No matching AI tools found.</p>
          <p className="text-xs text-slate-400">Try clearing your search or disabling the Ollama-ready filter.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredAi.map((tool) => (
            <article
              key={tool.id}
              className="rounded-xl border border-slate-800 bg-[#11151B] p-4 sm:p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs text-slate-400">
                      {tool.category} · {tool.vramHint}
                      {tool.defaultPort ? ` · :${tool.defaultPort}` : ''}
                      {tool.ollamaCompatible ? ' · Ollama ready' : ''}
                    </div>
                    <h2 className="text-base font-semibold text-slate-50 mt-0.5">{tool.name}</h2>
                  </div>
                  <span
                    className={`text-xs font-medium shrink-0 ${
                      tool.risk === 'elevated' ? 'text-amber-400' : 'text-emerald-400'
                    }`}
                  >
                    {tool.risk === 'elevated' ? 'sudo install' : 'user install'}
                  </span>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">{tool.summary}</p>

                <div className="space-y-1.5">
                  <div className="text-[11px] text-slate-400">Install</div>
                  <pre className="rounded-lg border border-slate-800 bg-[#090B0E] px-3 py-2 font-mono text-xs text-sky-300 overflow-x-auto">
                    {tool.installCmd}
                  </pre>
                  <div className="text-[11px] text-slate-400">Run</div>
                  <pre className="rounded-lg border border-slate-800 bg-[#090B0E] px-3 py-2 font-mono text-xs text-slate-200 overflow-x-auto">
                    {tool.runCmd}
                  </pre>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-800/80">
                <button
                  type="button"
                  onClick={() => void handleCopy(`ai-${tool.id}`, `${tool.installCmd}\n${tool.runCmd}`)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090B0E] px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 min-h-[40px]"
                >
                  {copiedId === `ai-${tool.id}` ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onStageAndRunCommand(tool.installCmd)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090B0E] px-3 py-2 text-xs font-medium text-sky-300 hover:border-sky-400 min-h-[40px]"
                >
                  <Terminal className="h-3.5 w-3.5" />
                  Install
                </button>
                <button
                  type="button"
                  onClick={() => onStageAndRunCommand(tool.runCmd)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 min-h-[40px]"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Run
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
