import { useEffect } from 'react';
import { AlertTriangle, ShieldAlert, X } from 'lucide-react';
import type { PermissionDecision } from '../lib/archCommands';

export interface PendingCommandApproval {
  command: string;
  decision: PermissionDecision;
  transport: string;
}

interface SudoPermissionDialogProps {
  pending: PendingCommandApproval | null;
  onApprove: () => void;
  onDeny: () => void;
}

export function SudoPermissionDialog({
  pending,
  onApprove,
  onDeny,
}: SudoPermissionDialogProps) {
  useEffect(() => {
    if (!pending) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDeny();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onDeny, pending]);

  if (!pending) return null;

  const isDestructive = pending.decision.assessment.risk === 'destructive';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onDeny();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sudo-dialog-title"
        className="w-full max-w-lg rounded-xl border border-slate-700 bg-[#11151B] p-5 sm:p-6 shadow-2xl space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {isDestructive ? (
              <ShieldAlert className="h-5 w-5 text-red-400 shrink-0" />
            ) : (
              <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0" />
            )}
            <div>
              <h2 id="sudo-dialog-title" className="text-base font-semibold text-slate-50">
                {isDestructive
                  ? 'Confirm Destructive Command'
                  : 'Permission Required for Sudo Command'}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Target: <span className="font-mono text-slate-300">{pending.transport}</span> · Risk:{' '}
                <span className={isDestructive ? 'text-red-400 font-medium' : 'text-amber-400 font-medium'}>
                  {pending.decision.assessment.risk}
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onDeny}
            aria-label="Close permission prompt"
            className="rounded-lg p-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800/70"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-sm text-slate-300 leading-relaxed">{pending.decision.reason}</p>

        <pre className="rounded-lg border border-slate-800 bg-[#090B0E] px-3.5 py-3 font-mono text-xs text-amber-200 overflow-x-auto">
          $ {pending.command}
        </pre>

        {pending.decision.assessment.warnings.length > 0 && (
          <ul className="space-y-1 rounded-lg border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-200">
            {pending.decision.assessment.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={onDeny}
            className="rounded-lg border border-slate-700 bg-[#090B0E] px-4 py-2.5 text-xs font-semibold text-slate-200 hover:border-slate-600 min-h-[42px]"
          >
            Deny
          </button>
          <button
            type="button"
            onClick={onApprove}
            className={`rounded-lg px-4 py-2.5 text-xs font-semibold min-h-[42px] ${
              isDestructive
                ? 'bg-red-600 text-white hover:bg-red-500'
                : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
            }`}
          >
            Approve &amp; Execute
          </button>
        </div>
      </div>
    </div>
  );
}
