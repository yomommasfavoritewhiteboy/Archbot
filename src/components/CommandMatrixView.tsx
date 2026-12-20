import { useMemo, useState } from 'react';
import { Check, Copy, Search, Terminal } from 'lucide-react';
import {
  ARCH_COMMANDS,
  COMMAND_CATEGORIES,
  searchArchCommands,
  type CommandCategory,
} from '../lib/archCommands';

interface CommandMatrixViewProps {
  onStageCommand: (command: string) => void;
}

export function CommandMatrixView({ onStageCommand }: CommandMatrixViewProps) {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<CommandCategory | 'All'>('All');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filtered = useMemo(
    () => searchArchCommands(query, selectedCategory),
    [query, selectedCategory]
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
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-50">Arch Linux Command Encyclopedia</h1>
            <p className="text-sm text-slate-400 mt-0.5">
              Verified flags, privilege boundaries, and Wayland rules across {ARCH_COMMANDS.length} core Arch subsystems.
            </p>
          </div>

          <div className="relative w-full md:w-80">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
            />
            <input
              type="search"
              aria-label="Search Arch Linux commands"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search pacman, ydotool, sensors, ollama..."
              className="w-full rounded-lg border border-slate-700/80 bg-[#090B0E] pl-10 pr-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none min-h-[44px]"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setSelectedCategory('All')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 min-h-[36px] transition-colors ${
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
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 min-h-[36px] transition-colors ${
                selectedCategory === category
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'bg-[#090B0E] text-slate-300 border border-slate-800 hover:border-slate-700'
              }`}
            >
              {category}
            </button>
          ))}
        </div>
      </section>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#11151B] p-10 text-center space-y-2">
          <p className="text-sm font-medium text-slate-200">No matching Arch Linux commands found.</p>
          <p className="text-xs text-slate-400">Clear your search filter or ask the Bot in Bot &amp; Shell for a custom pipeline.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((entry) => (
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
                  onClick={() => handleCopy(entry.id, entry.template)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090B0E] px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 min-h-[38px]"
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
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 min-h-[38px]"
                >
                  <Terminal className="h-3.5 w-3.5" />
                  Stage in Shell
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
