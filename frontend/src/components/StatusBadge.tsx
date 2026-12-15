import type { PunctualityCategory } from '../lib/punctuality';
import { classifyDelaySeconds, formatDelay, getCategoryLabel } from '../lib/punctuality';

interface StatusBadgeProps {
  category: PunctualityCategory;
  inProgress?: boolean;
  compact?: boolean;
}

const BADGE_STYLES: Record<PunctualityCategory, string> = {
  on_time: 'bg-emerald-100 text-emerald-900 border-emerald-700',
  slight_delay: 'bg-amber-100 text-amber-950 border-amber-600',
  late: 'bg-red-100 text-red-900 border-red-700',
  early: 'bg-sky-100 text-sky-900 border-sky-700',
  canceled: 'bg-red-600 text-white border-slate-950',
  scheduled: 'bg-slate-100 text-slate-600 border-slate-400 border-dashed',
  no_data: 'bg-stone-200 text-stone-700 border-stone-400',
};

export function StatusBadge({ category, inProgress, compact }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border font-bold uppercase tracking-wide whitespace-nowrap ${
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-xs'
      } ${BADGE_STYLES[category]}`}
    >
      {inProgress && (
        <span
          className="h-2 w-2 rounded-full bg-teal-500 animate-pulse"
          title="Rit is nu onderweg"
        />
      )}
      {getCategoryLabel(category)}
    </span>
  );
}

interface DelayPillProps {
  delayS: number | null;
  skipped?: boolean;
  highlight?: boolean;
}

export function DelayPill({ delayS, skipped, highlight }: DelayPillProps) {
  if (skipped) {
    return (
      <span className="inline-block rounded bg-red-600 px-1.5 py-0.5 font-mono text-xs font-bold text-white uppercase">
        Overgeslagen
      </span>
    );
  }
  if (delayS === null || delayS === undefined) {
    return <span className="font-mono text-xs text-slate-400">—</span>;
  }

  const cat = classifyDelaySeconds(delayS);
  const colorMap = {
    on_time: 'bg-emerald-50 text-emerald-800 border-emerald-300',
    slight_delay: 'bg-amber-50 text-amber-900 border-amber-400 font-bold',
    late: 'bg-red-100 text-red-900 border-red-500 font-extrabold',
    early: 'bg-sky-100 text-sky-950 border-sky-600 font-extrabold',
  };

  return (
    <span
      className={`inline-block rounded border px-1.5 py-0.5 font-mono text-xs tabular-nums ${
        colorMap[cat]
      } ${highlight ? 'ring-2 ring-slate-950 ring-offset-1' : ''}`}
    >
      {formatDelay(delayS)}
    </span>
  );
}
