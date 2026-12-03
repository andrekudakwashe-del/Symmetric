import React, { useEffect } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { useModalBackHandler } from '../../hooks/useModalBackHandler';

export interface AppModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: React.ReactNode;
  headerMeta?: React.ReactNode;
  headerIcon?: React.ReactNode;
  headerTabs?: React.ReactNode;
  headerActions?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  maxWidthClass?: string;
  zIndexClass?: string;
  closeOnBackdrop?: boolean;
  modalId?: string;
  theme?: 'dark' | 'light';
  headerClassName?: string;
  bodyClassName?: string;
  panelClassName?: string;
  footerClassName?: string;
  overlayClassName?: string;
}

/**
 * Standard SAIMETRIC Modal / Sheet Shell.
 *
 * Guarantees the 3-Way Exit Standard across 360px mobile & desktop:
 * 1. Pinned, unclippable top header with flex-shrink-0 Back / Close button (min 40x40px touch target).
 * 2. Automatic Android hardware Back + desktop Escape key dismissal (LIFO).
 * 3. Backdrop tap-to-close (configurable) + safe dvh scrolling that never traps content.
 */
export const AppModal: React.FC<AppModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  headerMeta,
  headerIcon,
  headerTabs,
  headerActions,
  footer,
  children,
  maxWidthClass = 'max-w-5xl',
  zIndexClass = 'z-50',
  closeOnBackdrop = true,
  modalId,
  theme = 'dark',
  headerClassName,
  bodyClassName = 'flex-1 min-h-0 overflow-y-auto',
  panelClassName = '',
  footerClassName,
  overlayClassName = '',
}) => {
  useModalBackHandler(isOpen, onClose, modalId);

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const isLight = theme === 'light';
  const defaultPanelColors = isLight
    ? 'bg-white border-slate-200 text-slate-900'
    : 'bg-slate-900 border-slate-800 text-white';
  const defaultHeaderColors = isLight
    ? 'bg-slate-50 border-slate-200 text-slate-900'
    : 'bg-slate-950 border-slate-800 text-white';
  const defaultFooterColors = isLight
    ? 'bg-white border-slate-200'
    : 'bg-slate-950 border-slate-800';
  const titleTextClass = isLight ? 'text-slate-900' : 'text-white';
  const subtitleTextClass = isLight ? 'text-slate-500' : 'text-slate-400';
  const metaTextClass = isLight ? 'text-slate-600' : 'text-amber-300/90';
  const closeBtnClass = isLight
    ? 'bg-slate-200/80 hover:bg-slate-300/80 text-slate-700 hover:text-slate-950 border-slate-300/80'
    : 'bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border-slate-700/80';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) {
          onClose();
        }
      }}
      className={`fixed inset-0 ${zIndexClass} flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm animate-fadeIn ${overlayClassName}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`border rounded-t-3xl sm:rounded-3xl w-full ${maxWidthClass} max-h-[96dvh] sm:max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl ${defaultPanelColors} ${panelClassName}`}
      >
        {/* Pinned, Mobile-Safe Header: Close / Back button is flex-shrink-0 and can NEVER clip off-screen */}
        <div
          className={`shrink-0 border-b px-3.5 py-3 sm:px-4 sm:py-3.5 space-y-2.5 ${
            headerClassName || defaultHeaderColors
          }`}
        >
          <div className="flex items-start sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <button
                type="button"
                onClick={onClose}
                aria-label="Go back"
                className={`sm:hidden shrink-0 w-10 h-10 rounded-xl active:scale-95 flex items-center justify-center border transition cursor-pointer ${closeBtnClass}`}
              >
                <ArrowLeft className="w-5 h-5" />
              </button>

              {headerIcon && <div className="shrink-0">{headerIcon}</div>}

              <div className="min-w-0 flex-1">
                <h3
                  className={`text-sm sm:text-base font-black tracking-tight truncate ${
                    headerClassName ? '' : titleTextClass
                  }`}
                >
                  {title}
                </h3>
                {headerMeta && (
                  <div
                    className={`text-[11px] font-medium truncate mt-0.5 ${
                      headerClassName ? 'opacity-90' : metaTextClass
                    }`}
                  >
                    {headerMeta}
                  </div>
                )}
                {subtitle && (
                  <p
                    className={`hidden sm:block text-xs truncate mt-0.5 ${
                      headerClassName ? 'opacity-80' : subtitleTextClass
                    }`}
                  >
                    {subtitle}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {headerActions}
              <button
                type="button"
                onClick={onClose}
                aria-label={`Close ${title}`}
                className={`shrink-0 min-w-[40px] min-h-[40px] px-2.5 sm:px-0 sm:w-10 h-10 rounded-xl active:scale-95 flex items-center justify-center gap-1 border transition cursor-pointer ${
                  headerClassName
                    ? 'bg-black/20 hover:bg-black/30 text-white border-white/20'
                    : closeBtnClass
                }`}
              >
                <X className="w-4 h-4 shrink-0" />
                <span className="text-xs font-bold sm:hidden">Close</span>
              </button>
            </div>
          </div>

          {/* Secondary header controls (e.g. mode tabs) live on their own row so they never push Close off-screen */}
          {headerTabs && (
            <div className="w-full overflow-x-auto scrollbar-none">
              {headerTabs}
            </div>
          )}
        </div>

        {/* Scrollable Body */}
        <div className={bodyClassName}>{children}</div>

        {/* Optional Pinned Footer */}
        {footer && (
          <div
            className={`shrink-0 border-t px-3.5 py-2.5 sm:px-4 sm:py-3 ${
              footerClassName || defaultFooterColors
            }`}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
