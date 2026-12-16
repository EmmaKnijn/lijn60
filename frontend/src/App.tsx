import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DayDetailResponse, DaySummary } from './types/api';
import { fetchDayDetail, fetchDays } from './lib/api';
import type { PeriodMode } from './lib/dates';
import {
  getPeriodRange,
  getTodayAmsterdam,
  shiftAnchorDate,
} from './lib/dates';
import { buildPathForPeriod, parseRouteFromPathname } from './lib/routing';
import { aggregateDays } from './lib/punctuality';
import { Header } from './components/Header';
import { PeriodControls } from './components/PeriodControls';
import { KpiStrip } from './components/KpiStrip';
import { WorstTripCard } from './components/WorstTripCard';
import { DayView } from './components/DayView';
import { PeriodBreakdown } from './components/PeriodBreakdown';
import { StopDetailDrawer } from './components/StopDetailDrawer';
import { EmptyState, ErrorBanner, LoadingSkeleton } from './components/EmptyState';

export function App() {
  const todayStr = useMemo(() => getTodayAmsterdam(), []);
  const [initialRoute] = useState(() =>
    parseRouteFromPathname(window.location.pathname, todayStr),
  );
  const [mode, setMode] = useState<PeriodMode>(initialRoute.mode);
  const [anchorDate, setAnchorDate] = useState<string>(initialRoute.anchorDate);
  const isInitialMountRef = useRef(true);
  const lastPoppedRouteRef = useRef<{ mode: PeriodMode; anchorDate: string } | null>(null);
  const [days, setDays] = useState<DaySummary[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [activeDayDetail, setActiveDayDetail] = useState<DayDetailResponse | null>(null);
  const [activeDayDetailLoading, setActiveDayDetailLoading] = useState<boolean>(false);

  const [drawerState, setDrawerState] = useState<{
    date: string | null;
    tripId: string | null;
  }>({ date: null, tripId: null });

  const range = useMemo(() => getPeriodRange(mode, anchorDate), [mode, anchorDate]);
  const shareTitle = `Lijn 60 · ${range.label}`;
  const shareUrl = useMemo(() => {
    const path = buildPathForPeriod(mode, anchorDate);
    if (typeof window === 'undefined') return path;
    return `${window.location.origin}${path}`;
  }, [mode, anchorDate]);

  useEffect(() => {
    document.title = shareTitle;
  }, [shareTitle]);

  useEffect(() => {
    const targetPath = buildPathForPeriod(mode, anchorDate);

    if (isInitialMountRef.current) {
      isInitialMountRef.current = false;
      if (window.location.pathname !== targetPath) {
        window.history.replaceState(null, '', targetPath);
      }
      return;
    }

    if (
      lastPoppedRouteRef.current &&
      lastPoppedRouteRef.current.mode === mode &&
      lastPoppedRouteRef.current.anchorDate === anchorDate
    ) {
      lastPoppedRouteRef.current = null;
      return;
    }
    lastPoppedRouteRef.current = null;

    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
  }, [mode, anchorDate]);

  useEffect(() => {
    const handlePopState = () => {
      const parsed = parseRouteFromPathname(window.location.pathname, todayStr);
      lastPoppedRouteRef.current = { mode: parsed.mode, anchorDate: parsed.anchorDate };
      setMode(parsed.mode);
      setAnchorDate(parsed.anchorDate);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [todayStr]);

  const isCurrentPeriod = useMemo(() => {
    return todayStr >= range.from && todayStr <= range.to;
  }, [range.from, range.to, todayStr]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchDays(range.from, range.to, controller.signal)
      .then((res) => {
        setDays(res.days ?? []);
      })
      .catch((err: unknown) => {
        if ((err as Error).name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Onbekende fout bij laden');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [range.from, range.to, reloadNonce]);

  const stats = useMemo(() => aggregateDays(days), [days]);

  const activeDay = useMemo(() => {
    if (mode !== 'day') return undefined;
    return days.find((d) => d.date === anchorDate);
  }, [days, mode, anchorDate]);

  const activeDayDate = activeDay?.date ?? null;

  useEffect(() => {
    if (mode !== 'day' || !activeDayDate) {
      setActiveDayDetail(null);
      setActiveDayDetailLoading(false);
      return;
    }

    const controller = new AbortController();
    setActiveDayDetail(null);
    setActiveDayDetailLoading(true);

    fetchDayDetail(activeDayDate, controller.signal)
      .then((res) => {
        setActiveDayDetail(res);
      })
      .catch((err: unknown) => {
        if ((err as Error).name === 'AbortError') return;
        setActiveDayDetail(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setActiveDayDetailLoading(false);
      });

    return () => controller.abort();
  }, [mode, activeDayDate, reloadNonce]);

  const handlePrev = useCallback(() => {
    setAnchorDate((prev) => shiftAnchorDate(mode, prev, -1));
  }, [mode]);

  const handleNext = useCallback(() => {
    setAnchorDate((prev) => shiftAnchorDate(mode, prev, 1));
  }, [mode]);

  const handleToday = useCallback(() => {
    setAnchorDate(todayStr);
  }, [todayStr]);

  const handleSelectDay = useCallback((date: string) => {
    setAnchorDate(date);
    setMode('day');
  }, []);

  const handleInspectTrip = useCallback((date: string, tripId: string) => {
    setDrawerState({ date, tripId });
  }, []);

  const handleInspectDayStops = useCallback((date: string) => {
    setDrawerState({ date, tripId: null });
  }, []);

  const handleCloseDrawer = useCallback(() => {
    setDrawerState({ date: null, tripId: null });
  }, []);

  const hasAnyTrips = stats.totalTrips > 0;

  return (
    <div className="min-h-screen flex flex-col">
      <Header
        verdict={stats.verdict}
        onTimePct={stats.onTimePct}
        periodLabel={range.label}
      />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        <PeriodControls
          mode={mode}
          range={range}
          isCurrentPeriod={isCurrentPeriod}
          onModeChange={setMode}
          onPrev={handlePrev}
          onNext={handleNext}
          onToday={handleToday}
          shareUrl={shareUrl}
          shareTitle={shareTitle}
        />

        {error && (
          <ErrorBanner
            message={error}
            onRetry={() => setReloadNonce((n) => n + 1)}
          />
        )}

        {loading ? (
          <LoadingSkeleton />
        ) : !error && !hasAnyTrips ? (
          <EmptyState
            showTodayButton={!isCurrentPeriod}
            onJumpToday={handleToday}
          />
        ) : (
          <>
            <KpiStrip stats={stats} />

            <WorstTripCard
              worstTrip={stats.worstTrip}
              periodLabel={range.label}
              onInspectTrip={handleInspectTrip}
            />

            {mode === 'day' ? (
              <DayView
                date={anchorDate}
                day={activeDay}
                dayDetail={activeDayDetail?.date === anchorDate ? activeDayDetail : null}
                detailLoading={activeDayDetailLoading}
                onInspectTrip={handleInspectTrip}
              />
            ) : (
              <PeriodBreakdown
                mode={mode}
                range={range}
                days={days}
                todayStr={todayStr}
                onSelectDay={handleSelectDay}
                onInspectDayStops={handleInspectDayStops}
              />
            )}
          </>
        )}
      </main>

      <footer className="border-t-2 border-slate-950 bg-white mt-12">
        <div className="mx-auto max-w-6xl px-4 py-5 sm:px-6 lg:px-8 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between text-xs text-slate-600">
          <p className="font-semibold text-slate-800">
            Arriva Limburg Lijn 60 · Echt Station ↔ Maria Hoop
          </p>
          <p>
            OV-norm: <strong className="text-emerald-700">Op tijd</strong> (-1m t/m +3m) ·{' '}
            <strong className="text-amber-700">Licht vertraagd</strong> (+3–5m) ·{' '}
            <strong className="text-red-700">Te laat</strong> (&gt;5m). Geplande ritten &amp;
            ritten zonder data tellen niet mee.
          </p>
        </div>
      </footer>

      <StopDetailDrawer
        date={drawerState.date}
        initialTripId={drawerState.tripId}
        preloadedDetail={
          drawerState.date && activeDayDetail?.date === drawerState.date
            ? activeDayDetail
            : null
        }
        onClose={handleCloseDrawer}
      />
    </div>
  );
}

export default App;
