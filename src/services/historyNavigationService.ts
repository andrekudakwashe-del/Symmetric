/**
 * historyNavigationService
 * Centralized manager for Mobile / Android hardware Back button,
 * desktop Escape key, gesture navigation, in-app Back bar, and browser History API.
 *
 * Key guarantees:
 * 1. LIFO modal stack with a single managed modal history sentinel (zero history drift
 *    when closing modals via X / backdrop instead of hardware Back).
 * 2. Automatic desktop Escape key dismissal for the topmost registered modal.
 * 3. Deterministic programmatic `goBack(fallbackTab)` for UI Back buttons.
 * 4. Clean `resetStack(rootTab)` on login/logout so sessions never leak history.
 */

export interface NavigationHistoryEntry {
  tab: string;
  modal?: string | null;
  timestamp: number;
}

type BackPressHandler = () => boolean; // returns true if handled/consumed

const MAX_TAB_STACK = 40;

class HistoryNavigationService {
  private tabStack: string[] = [];
  private modalHandlers: Map<string, BackPressHandler> = new Map();
  private hasModalHistoryGuard: boolean = false;
  private suppressNextPopState: boolean = false;
  private lastBackPressTime: number = 0;
  private isInitialized: boolean = false;
  private onNavigateTabCallback: ((tab: string) => void) | null = null;
  private onToastMessageCallback: ((msg: string) => void) | null = null;

  public init(
    initialTab: string,
    onNavigateTab: (tab: string) => void,
    onToastMessage?: (msg: string) => void
  ) {
    this.onNavigateTabCallback = onNavigateTab;
    this.onToastMessageCallback = onToastMessage || null;

    if (this.isInitialized) return;
    this.isInitialized = true;

    this.tabStack = [initialTab];
    this.hasModalHistoryGuard = false;
    this.suppressNextPopState = false;

    try {
      if (typeof window !== 'undefined') {
        window.history.replaceState({ tab: initialTab, depth: 0, type: 'tab' }, '', `#${initialTab}`);
        window.addEventListener('popstate', this.handlePopState);
        window.addEventListener('keydown', this.handleKeyDown);
      }
    } catch (e) {
      console.warn('History API not fully available:', e);
    }
  }

  public resetStack(rootTab: string) {
    this.tabStack = [rootTab];
    this.modalHandlers.clear();
    this.hasModalHistoryGuard = false;
    this.suppressNextPopState = false;
    this.lastBackPressTime = 0;

    try {
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        window.history.replaceState({ tab: rootTab, depth: 0, type: 'tab' }, '', `#${rootTab}`);
      }
    } catch {
      // ignore in restricted environments
    }
  }

  public registerModalHandler(modalId: string, handler: BackPressHandler) {
    const wasEmpty = this.modalHandlers.size === 0;
    // Re-insert so it sits at the top of the LIFO Map iteration order
    if (this.modalHandlers.has(modalId)) {
      this.modalHandlers.delete(modalId);
    }
    this.modalHandlers.set(modalId, handler);

    // Push only ONE managed history guard when transitioning 0 -> 1 open modals
    if (wasEmpty && !this.hasModalHistoryGuard) {
      this.pushModalGuard();
    }
  }

  public unregisterModalHandler(modalId: string) {
    const existed = this.modalHandlers.delete(modalId);
    if (!existed) return;

    // If the user closed the last modal via X/backdrop (not hardware Back),
    // cleanly pop the single modal guard entry so browser history never drifts.
    if (this.modalHandlers.size === 0 && this.hasModalHistoryGuard) {
      this.hasModalHistoryGuard = false;
      try {
        if (
          typeof window !== 'undefined' &&
          window.history?.state?.type === 'modal_guard' &&
          typeof window.history.back === 'function'
        ) {
          this.suppressNextPopState = true;
          window.history.back();
        }
      } catch {
        this.suppressNextPopState = false;
      }
    }
  }

  private pushModalGuard() {
    this.hasModalHistoryGuard = true;
    try {
      if (typeof window !== 'undefined' && window.history?.pushState) {
        window.history.pushState({ type: 'modal_guard', depth: this.tabStack.length }, '');
      }
    } catch {
      this.hasModalHistoryGuard = false;
    }
  }

  public pushTab(newTab: string) {
    const currentTab = this.tabStack[this.tabStack.length - 1];
    if (currentTab === newTab) return;

    this.tabStack.push(newTab);
    if (this.tabStack.length > MAX_TAB_STACK) {
      this.tabStack = this.tabStack.slice(this.tabStack.length - MAX_TAB_STACK);
    }

    try {
      if (typeof window !== 'undefined' && window.history?.pushState) {
        window.history.pushState(
          { tab: newTab, depth: this.tabStack.length, type: 'tab' },
          '',
          `#${newTab}`
        );
      }
    } catch {
      // ignore
    }
  }

  public getPreviousTab(): string | null {
    if (this.tabStack.length < 2) return null;
    return this.tabStack[this.tabStack.length - 2] || null;
  }

  public getCurrentTab(): string | null {
    if (this.tabStack.length === 0) return null;
    return this.tabStack[this.tabStack.length - 1] || null;
  }

  public canGoBack(): boolean {
    return this.modalHandlers.size > 0 || this.tabStack.length > 1;
  }

  public getOpenModalCount(): number {
    return this.modalHandlers.size;
  }

  public getTabStackSnapshot(): string[] {
    return [...this.tabStack];
  }

  /**
   * Attempts to dismiss the topmost registered modal (LIFO).
   * Returns true if a modal consumed the dismiss action.
   */
  public dismissTopModal(fromPopState = false): boolean {
    if (this.modalHandlers.size === 0) return false;

    const entries = Array.from(this.modalHandlers.entries());
    const [lastId, lastHandler] = entries[entries.length - 1];
    const consumed = lastHandler();

    if (!consumed) {
      // Modal refused to close (e.g., locked critical step); restore guard if consumed by popstate
      if (fromPopState && !this.hasModalHistoryGuard) {
        this.pushModalGuard();
      }
      return true;
    }

    this.modalHandlers.delete(lastId);

    if (fromPopState) {
      // Popstate already consumed the modal_guard entry
      this.hasModalHistoryGuard = false;
      // If more modals remain open underneath, re-arm the single guard for the next Back press
      if (this.modalHandlers.size > 0) {
        this.pushModalGuard();
      }
    } else if (this.modalHandlers.size === 0 && this.hasModalHistoryGuard) {
      // Closed via Escape or programmatic goBack -> reconcile single guard entry
      this.hasModalHistoryGuard = false;
      try {
        if (
          typeof window !== 'undefined' &&
          window.history?.state?.type === 'modal_guard' &&
          typeof window.history.back === 'function'
        ) {
          this.suppressNextPopState = true;
          window.history.back();
        }
      } catch {
        this.suppressNextPopState = false;
      }
    }

    return true;
  }

  /**
   * Programmatic Back action for UI `← Back` buttons.
   * Priority:
   * 1. Topmost open modal
   * 2. Previous tab in stack
   * 3. Provided deterministic fallbackTab (e.g. parentTab / role landing tab)
   */
  public goBack(fallbackTab?: string): string | null {
    if (this.dismissTopModal(false)) {
      return this.getCurrentTab();
    }

    if (this.tabStack.length > 1) {
      this.tabStack.pop();
      const previousTab = this.tabStack[this.tabStack.length - 1];
      if (previousTab) {
        try {
          if (typeof window !== 'undefined' && window.history?.replaceState) {
            window.history.replaceState(
              { tab: previousTab, depth: this.tabStack.length, type: 'tab' },
              '',
              `#${previousTab}`
            );
          }
        } catch {
          // ignore
        }
        this.onNavigateTabCallback?.(previousTab);
        return previousTab;
      }
    }

    if (fallbackTab && fallbackTab !== this.getCurrentTab()) {
      this.tabStack = [fallbackTab];
      try {
        if (typeof window !== 'undefined' && window.history?.replaceState) {
          window.history.replaceState(
            { tab: fallbackTab, depth: 1, type: 'tab' },
            '',
            `#${fallbackTab}`
          );
        }
      } catch {
        // ignore
      }
      this.onNavigateTabCallback?.(fallbackTab);
      return fallbackTab;
    }

    return null;
  }

  public handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (this.modalHandlers.size === 0) return;

    const handled = this.dismissTopModal(false);
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  public handlePopState = (_event?: PopStateEvent) => {
    if (this.suppressNextPopState) {
      this.suppressNextPopState = false;
      return;
    }

    // 1. Check if any registered modal/drawer is open and wants to consume the back event
    if (this.modalHandlers.size > 0) {
      this.dismissTopModal(true);
      return;
    }

    // 2. Dispatch a global DOM event so legacy component sub-modals can intercept
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
      const backEvent = new CustomEvent('saimetric_hardware_back', {
        bubbles: true,
        cancelable: true,
      });
      const notCancelled = window.dispatchEvent(backEvent);
      if (!notCancelled) {
        return;
      }
    }

    // 3. Otherwise, navigate back in the tab stack
    if (this.tabStack.length > 1) {
      this.tabStack.pop();
      const previousTab = this.tabStack[this.tabStack.length - 1];
      if (this.onNavigateTabCallback && previousTab) {
        this.onNavigateTabCallback(previousTab);
      }
      return;
    }

    // 4. Root tab: double-tap within 2 seconds to exit
    const now = Date.now();
    if (now - this.lastBackPressTime > 2000) {
      this.lastBackPressTime = now;
      const currentTab = this.tabStack[0] || 'pos';
      try {
        if (typeof window !== 'undefined' && window.history?.pushState) {
          window.history.pushState({ tab: currentTab, depth: 1, type: 'tab' }, '', `#${currentTab}`);
        }
      } catch {
        // ignore
      }

      if (this.onToastMessageCallback) {
        this.onToastMessageCallback('Press back again to exit application');
      }
    }
  };

  public destroy() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('popstate', this.handlePopState);
      window.removeEventListener('keydown', this.handleKeyDown);
    }
    this.modalHandlers.clear();
    this.tabStack = [];
    this.hasModalHistoryGuard = false;
    this.suppressNextPopState = false;
    this.isInitialized = false;
  }
}

export const historyNavigationService = new HistoryNavigationService();
