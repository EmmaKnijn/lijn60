interface EmptyStateProps {
  onJumpToday?: () => void;
  showTodayButton?: boolean;
}

export function EmptyState({ onJumpToday, showTodayButton }: EmptyStateProps) {
  return (
    <div className="board-card rounded-xl bg-white p-8 sm:p-10 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl border-2 border-slate-950 bg-amber-300 font-mono text-2xl font-black text-slate-950">
        60
      </div>
      <h2 className="mt-4 text-xl font-black text-slate-950">
        Nog geen ritten geregistreerd
      </h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
        Voor deze periode zijn nog geen GTFS-realtime metingen opgeslagen. Als de
        server net is opgestart, is de dienstregeling waarschijnlijk nog aan het
        synchroniseren.
      </p>
      {showTodayButton && onJumpToday && (
        <button
          type="button"
          onClick={onJumpToday}
          className="mt-5 cursor-pointer rounded-lg border-2 border-slate-950 bg-teal-400 px-4 py-2 text-xs font-black uppercase tracking-wider text-slate-950 hover:bg-teal-300"
        >
          Ga naar vandaag
        </button>
      )}
    </div>
  );
}

interface ErrorBannerProps {
  message: string;
  onRetry: () => void;
}

export function ErrorBanner({ message, onRetry }: ErrorBannerProps) {
  return (
    <div
      role="alert"
      className="board-card flex flex-col gap-3 rounded-xl bg-red-50 p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div>
        <div className="font-mono text-xs font-black uppercase tracking-wider text-red-700">
          Verbindingsprobleem
        </div>
        <p className="text-sm font-bold text-red-950">{message}</p>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="cursor-pointer self-start sm:self-center rounded-lg border-2 border-slate-950 bg-white px-3.5 py-2 text-xs font-black uppercase tracking-wider text-slate-950 hover:bg-amber-200"
      >
        Opnieuw proberen
      </button>
    </div>
  );
}

export function LoadingSkeleton() {
  return (
    <div className="space-y-4 animate-pulse" aria-label="Gegevens laden">
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 rounded-xl border-2 border-slate-200 bg-white" />
        ))}
      </div>
      <div className="h-40 rounded-xl border-2 border-slate-200 bg-slate-200" />
      <div className="h-64 rounded-xl border-2 border-slate-200 bg-white" />
    </div>
  );
}
