import type { Verdict } from '../lib/punctuality';
import { formatPctNL } from '../lib/punctuality';

interface HeaderProps {
  verdict: Verdict;
  onTimePct: number | null;
  periodLabel: string;
}

const VERDICT_TONE_CLASSES: Record<Verdict['tone'], string> = {
  great: 'bg-emerald-400 text-slate-950 border-slate-950',
  ok: 'bg-teal-300 text-slate-950 border-slate-950',
  warn: 'bg-amber-400 text-slate-950 border-slate-950',
  bad: 'bg-red-500 text-white border-slate-950',
  neutral: 'bg-slate-700 text-slate-100 border-slate-500',
};

export function Header({ verdict, onTimePct, periodLabel }: HeaderProps) {
  return (
    <header className="bg-slate-950 text-white border-b-4 border-teal-400">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          {/* Left: Bus badge & title */}
          <div className="flex items-start gap-4">
            <div className="flex shrink-0 flex-col items-center justify-center rounded-lg border-2 border-white bg-teal-500 px-3.5 py-2 text-slate-950 shadow-[3px_3px_0px_#ffffff]">
              <span className="text-[10px] font-black uppercase tracking-widest leading-none">
                Arriva
              </span>
              <span className="font-mono text-3xl font-black leading-none tracking-tighter">
                60
              </span>
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-amber-400/20 px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-amber-300 border border-amber-400/40">
                  Vertragings-schaambord
                </span>
                <span className="font-mono text-xs text-slate-400">
                  Arriva Limburg · Live GTFS-RT
                </span>
              </div>
              <h1 className="mt-1.5 text-2xl font-black tracking-tight sm:text-3xl">
                Lijn 60 — Echt Station{' '}
                <span className="text-teal-400" aria-hidden="true">
                  ↔
                </span>{' '}
                Maria Hoop
              </h1>
              <p className="mt-1 text-sm text-slate-300">
                {verdict.subtitle}
              </p>
            </div>
          </div>

          {/* Right: Playful Verdict Badge */}
          <div className="flex flex-col items-start md:items-end gap-1.5">
            <span className="font-mono text-[11px] uppercase tracking-widest text-slate-400">
              Oordeel · {periodLabel}
            </span>
            <div
              className={`inline-flex items-center gap-3 rounded-lg border-2 px-4 py-2 font-black tracking-tight shadow-[3px_3px_0px_rgba(255,255,255,0.25)] ${VERDICT_TONE_CLASSES[verdict.tone]}`}
            >
              <span className="text-base sm:text-lg uppercase">{verdict.label}</span>
              {onTimePct !== null && (
                <span className="rounded bg-slate-950/15 px-2 py-0.5 font-mono text-sm font-black tabular-nums">
                  {formatPctNL(onTimePct)}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
