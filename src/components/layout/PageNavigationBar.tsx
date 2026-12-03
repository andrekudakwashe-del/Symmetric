import React from 'react';
import { ArrowLeft, Home } from 'lucide-react';
import { RouteMeta } from '../../navigation/routeRegistry';

interface PageNavigationBarProps {
  routeMeta: RouteMeta;
  previousTabTitle?: string | null;
  onGoBack: () => void;
  onGoHome: () => void;
}

/**
 * Global contextual page sub-header rendered automatically on all non-root pages.
 * Guarantees every screen has a clear, accessible Back + Primary Home exit at 360px+.
 */
export const PageNavigationBar: React.FC<PageNavigationBarProps> = ({
  routeMeta,
  previousTabTitle,
  onGoBack,
  onGoHome,
}) => {
  const backContextLabel = previousTabTitle || routeMeta.parentLabel || 'Back';

  return (
    <nav
      aria-label="Page navigation"
      className="mb-3 flex items-center justify-between gap-2 bg-slate-900/90 border border-slate-800/90 rounded-2xl px-2.5 py-2 backdrop-blur-sm"
    >
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <button
          type="button"
          onClick={onGoBack}
          className="shrink-0 min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-100 text-xs font-bold border border-slate-700/80 flex items-center gap-1.5 transition cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          <span>Back</span>
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs sm:text-sm font-bold text-white truncate">
            {routeMeta.parentLabel && (
              <>
                <span className="hidden sm:inline text-slate-400 font-medium shrink-0">
                  {routeMeta.parentLabel}
                </span>
                <span className="hidden sm:inline text-slate-600 shrink-0" aria-hidden="true">
                  /
                </span>
              </>
            )}
            <span className="truncate">{routeMeta.title}</span>
          </div>
          {backContextLabel !== 'Back' && (
            <p className="text-[10px] text-slate-400 truncate sm:hidden">
              Back to {backContextLabel}
            </p>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={onGoHome}
        title="Return to primary screen"
        aria-label="Return to primary screen"
        className="shrink-0 min-w-[38px] min-h-[38px] px-2.5 py-1.5 rounded-xl bg-slate-800/70 hover:bg-slate-700 active:scale-95 text-slate-300 hover:text-white text-xs font-bold border border-slate-700/60 flex items-center justify-center gap-1.5 transition cursor-pointer"
      >
        <Home className="w-4 h-4 shrink-0" />
        <span className="hidden sm:inline">Home</span>
      </button>
    </nav>
  );
};
