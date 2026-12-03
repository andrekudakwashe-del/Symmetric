/**
 * Tracked allowlist of intentional non-modal system overlays that use `fixed inset-0`.
 *
 * GOVERNANCE RULE:
 * - All standalone modals and inline dialogs MUST use `<AppModal>` (`src/components/ui/AppModal.tsx`)
 *   so they automatically inherit mobile-safe unclippable headers, Escape key, backdrop dismiss,
 *   and Android hardware Back support.
 * - Regression Suite 16 fails if ANY file outside `AppModal.tsx` and this minimal system-overlay
 *   allowlist introduces raw `fixed inset-0`.
 * - Remaining entries are strictly intentional non-modal system shells:
 *   1. `TrialExpiredLockScreen.tsx` — intentional full-screen subscription lock gate (with Switch Account / Sign Out).
 *   2. `FunctionalHamburgerMenu.tsx` — full-height slide-out navigation drawer (with backdrop, X, and Back/Escape close).
 */
export const LEGACY_RAW_OVERLAY_ALLOWLIST: readonly string[] = [
  'src/components/auth/TrialExpiredLockScreen.tsx',
  'src/components/layout/FunctionalHamburgerMenu.tsx',
] as const;
