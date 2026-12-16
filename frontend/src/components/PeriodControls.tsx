import { useCallback, useEffect, useRef, useState } from 'react';
import type { PeriodMode, PeriodRange } from '../lib/dates';

interface PeriodControlsProps {
  mode: PeriodMode;
  range: PeriodRange;
  isCurrentPeriod: boolean;
  onModeChange: (mode: PeriodMode) => void;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
  shareUrl?: string;
  shareTitle?: string;
}

const MODES: { id: PeriodMode; label: string }[] = [
  { id: 'day', label: 'Dag' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Maand' },
];

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy.
    }
  }

  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return ok;
}

export function PeriodControls({
  mode,
  range,
  isCurrentPeriod,
  onModeChange,
  onPrev,
  onNext,
  onToday,
  shareUrl,
  shareTitle,
}: PeriodControlsProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleShare = useCallback(async () => {
    if (!shareUrl) return;

    const isTouchPrimary =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;

    if (
      isTouchPrimary &&
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function'
    ) {
      try {
        await navigator.share({
          title: shareTitle ?? 'Lijn 60',
          url: shareUrl,
        });
        return;
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') {
          return;
        }
        // Fall back to clipboard copy on non-abort share error.
      }
    }

    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    }
  }, [shareTitle, shareUrl]);
  return (
    <section
      aria-label="Periode selecteren"
      className="board-card rounded-xl bg-white p-3.5 sm:p-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/* Dag / Week / Maand switcher */}
        <div
          role="tablist"
          aria-label="Weergave"
          className="inline-flex rounded-lg border-2 border-slate-950 bg-stone-100 p-1 self-start"
        >
          {MODES.map((m) => {
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => onModeChange(m.id)}
                className={`cursor-pointer rounded-md px-4 py-1.5 text-sm font-extrabold transition-colors ${
                  active
                    ? 'bg-slate-950 text-white shadow-sm'
                    : 'text-slate-700 hover:bg-stone-200 hover:text-slate-950'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        {/* Period Navigator */}
        <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onPrev}
              aria-label="Vorige periode"
              className="cursor-pointer flex h-10 w-10 items-center justify-center rounded-lg border-2 border-slate-950 bg-white font-bold text-slate-950 transition hover:bg-amber-200 active:translate-y-0.5"
            >
              <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  d="M12.707 5.293a1 1 0 010 1.414L9.414 10l3.293 3.293a1 1 0 01-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z"
                  clipRule="evenodd"
                />
              </svg>
            </button>

            <div className="min-w-[180px] sm:min-w-[220px] px-2 text-center">
              <div className="text-sm sm:text-base font-black text-slate-950 leading-tight">
                {range.label}
              </div>
              <div className="font-mono text-xs text-slate-500">{range.sublabel}</div>
            </div>

            <button
              type="button"
              onClick={onNext}
              aria-label="Volgende periode"
              className="cursor-pointer flex h-10 w-10 items-center justify-center rounded-lg border-2 border-slate-950 bg-white font-bold text-slate-950 transition hover:bg-amber-200 active:translate-y-0.5"
            >
              <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z"
                  clipRule="evenodd"
                />
              </svg>
            </button>
          </div>

          <button
            type="button"
            onClick={onToday}
            disabled={isCurrentPeriod}
            className={`h-10 rounded-lg border-2 border-slate-950 px-3.5 text-xs font-black uppercase tracking-wider transition ${
              isCurrentPeriod
                ? 'cursor-default bg-stone-100 text-slate-400 border-slate-300'
                : 'cursor-pointer bg-teal-400 text-slate-950 hover:bg-teal-300 active:translate-y-0.5'
            }`}
          >
            Vandaag
          </button>

          {shareUrl && (
            <button
              type="button"
              onClick={handleShare}
              aria-label={copied ? 'Link gekopieerd' : 'Deel link naar deze periode'}
              className={`cursor-pointer inline-flex h-10 items-center gap-1.5 rounded-lg border-2 border-slate-950 px-3 text-xs font-black uppercase tracking-wider transition active:translate-y-0.5 ${
                copied
                  ? 'bg-emerald-400 text-slate-950'
                  : 'bg-white text-slate-950 hover:bg-amber-200'
              }`}
            >
              {copied ? (
                <>
                  <svg
                    className="h-4 w-4"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path
                      fillRule="evenodd"
                      d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                      clipRule="evenodd"
                    />
                  </svg>
                  <span>Gekopieerd!</span>
                </>
              ) : (
                <>
                  <svg
                    className="h-4 w-4"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M15 8a3 3 0 10-2.977-2.63l-4.94 2.47a3 3 0 100 4.319l4.94 2.47a3 3 0 10.895-1.789l-4.94-2.47a3.027 3.027 0 000-.74l4.94-2.47C13.456 7.68 14.19 8 15 8z" />
                  </svg>
                  <span>Deel</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
