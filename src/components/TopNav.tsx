import {
  Activity,
  BookOpen,
  Crosshair,
  Square,
  Terminal,
} from 'lucide-react';

export type AppTab = 'bot' | 'drop' | 'commands' | 'bridge';

interface TopNavProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  dropRunning: boolean;
  needleMode: boolean;
  onEmergencyStop: () => void;
  connectionLabel: string;
}

const NAV_ITEMS: { id: AppTab; label: string; shortLabel: string; icon: typeof Terminal }[] = [
  { id: 'bot', label: 'Bot & Shell', shortLabel: 'Bot', icon: Terminal },
  { id: 'drop', label: 'Drop Bot', shortLabel: 'Drop Bot', icon: Crosshair },
  { id: 'commands', label: 'Commands', shortLabel: 'Commands', icon: BookOpen },
  { id: 'bridge', label: 'Bridge & Sensors', shortLabel: 'Bridge', icon: Activity },
];

export function TopNav({
  activeTab,
  onSelectTab,
  dropRunning,
  needleMode,
  onEmergencyStop,
  connectionLabel,
}: TopNavProps) {
  return (
    <>
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#090B0E]/95 backdrop-blur-md pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-13 md:h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              onSelectTab('bot');
            }}
            className="text-lg font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-sky-400 rounded"
          >
            ArchPulse
          </a>

          <nav aria-label="Primary views" className="hidden md:flex items-center gap-6">
            {NAV_ITEMS.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`py-1.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 focus-visible:outline-2 focus-visible:outline-sky-400 ${
                    isActive
                      ? 'border-sky-400 text-slate-50'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            {dropRunning ? (
              <button
                type="button"
                onClick={onEmergencyStop}
                className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-500 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                {needleMode ? 'Halt Needle' : 'Halt Drop Bot'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSelectTab('bridge')}
                className="inline-flex items-center rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
              >
                {connectionLabel}
              </button>
            )}
          </div>
        </div>
      </header>

      <nav
        aria-label="Mobile thumb navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-800/90 bg-[#0D1016]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-4 h-15">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`flex flex-col items-center justify-center min-h-[44px] transition-colors ${
                  isActive ? 'text-sky-400' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="mt-0.5 text-[11px] font-medium whitespace-nowrap">{item.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
