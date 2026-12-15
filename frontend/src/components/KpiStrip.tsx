import type { PeriodStats } from '../lib/punctuality';
import { formatDelay, formatPctNL } from '../lib/punctuality';

interface KpiStripProps {
  stats: PeriodStats;
}

export function KpiStrip({ stats }: KpiStripProps) {
  const pct = stats.onTimePct;
  const pctBarColor =
    pct === null
      ? 'bg-slate-300'
      : pct >= 90
        ? 'bg-emerald-500'
        : pct >= 75
          ? 'bg-teal-500'
          : pct >= 60
            ? 'bg-amber-500'
            : 'bg-red-600';

  return (
    <section aria-label="Kerncijfers" className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
      {/* KPI 1: Op tijd % */}
      <div className="board-card rounded-xl bg-white p-4">
        <div className="flex items-center justify-between">
          <span className="font-mono text-xs font-bold uppercase tracking-wider text-slate-500">
            Op tijd
          </span>
          <span className="font-mono text-[11px] text-slate-400">-1m tot +3m</span>
        </div>
        <div className="mt-2 font-mono text-3xl sm:text-4xl font-black tracking-tight tabular-nums text-slate-950">
          {formatPctNL(pct)}
        </div>
        <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full border border-slate-950 bg-stone-200">
          <div
            className={`h-full transition-all duration-500 ${pctBarColor}`}
            style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%` }}
          />
        </div>
      </div>

      {/* KPI 2: Gemiddelde vertraging */}
      <div className="board-card rounded-xl bg-white p-4">
        <span className="font-mono text-xs font-bold uppercase tracking-wider text-slate-500">
          Gem. vertraging
        </span>
        <div
          className={`mt-2 font-mono text-3xl sm:text-4xl font-black tracking-tight tabular-nums ${
            stats.avgDelayS !== null && stats.avgDelayS > 300
              ? 'text-red-600'
              : stats.avgDelayS !== null && stats.avgDelayS > 180
                ? 'text-amber-600'
                : stats.avgDelayS !== null && stats.avgDelayS < -60
                  ? 'text-sky-600'
                  : 'text-slate-950'
          }`}
        >
          {formatDelay(stats.avgDelayS, { zeroAsOnTime: true })}
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Gem. piekvertraging over 4 kernhaltes
        </p>
      </div>

      {/* KPI 3: Uitgevallen */}
      <div
        className={`board-card rounded-xl p-4 ${
          stats.canceledCount > 0 ? 'bg-red-50' : 'bg-white'
        }`}
      >
        <span className="font-mono text-xs font-bold uppercase tracking-wider text-slate-500">
          Uitgevallen
        </span>
        <div
          className={`mt-2 font-mono text-3xl sm:text-4xl font-black tracking-tight tabular-nums ${
            stats.canceledCount > 0 ? 'text-red-600' : 'text-slate-950'
          }`}
        >
          {stats.canceledCount}
        </div>
        <p className="mt-2 text-xs text-slate-600">
          {stats.canceledCount === 0
            ? 'Geen geschrapte ritten 🎉'
            : stats.canceledCount === 1
              ? '1 rit volledig geschrapt'
              : `${stats.canceledCount} ritten volledig geschrapt`}
        </p>
      </div>

      {/* KPI 4: Gemeten ritten */}
      <div className="board-card rounded-xl bg-white p-4">
        <div className="flex items-center justify-between">
          <span className="font-mono text-xs font-bold uppercase tracking-wider text-slate-500">
            Gemeten ritten
          </span>
          {stats.scheduledCount > 0 && (
            <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-500">
              +{stats.scheduledCount} gepland
            </span>
          )}
        </div>
        <div className="mt-2 font-mono text-3xl sm:text-4xl font-black tracking-tight tabular-nums text-slate-950">
          {stats.totalEvaluated}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold">
          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-emerald-900">
            {stats.onTimeCount} op tijd
          </span>
          {stats.slightDelayCount > 0 && (
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-900">
              {stats.slightDelayCount} licht
            </span>
          )}
          {stats.lateCount > 0 && (
            <span className="rounded bg-red-100 px-1.5 py-0.5 text-red-900">
              {stats.lateCount} te laat
            </span>
          )}
          {stats.earlyCount > 0 && (
            <span className="rounded bg-sky-100 px-1.5 py-0.5 text-sky-900">
              {stats.earlyCount} vroeg
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
