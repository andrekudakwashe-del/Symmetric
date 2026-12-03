import { useEffect, useId, useRef } from 'react';
import { historyNavigationService } from '../services/historyNavigationService';

/**
 * Registers an open modal/sheet with historyNavigationService so both
 * Android hardware Back and desktop Escape cleanly dismiss it in LIFO order.
 */
export function useModalBackHandler(
  isOpen: boolean,
  onClose: () => void,
  customId?: string,
  enabled = true
) {
  const autoId = useId();
  const modalId = customId || `modal-${autoId}`;
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen || !enabled) {
      historyNavigationService.unregisterModalHandler(modalId);
      return;
    }

    historyNavigationService.registerModalHandler(modalId, () => {
      onCloseRef.current();
      return true;
    });

    return () => {
      historyNavigationService.unregisterModalHandler(modalId);
    };
  }, [isOpen, enabled, modalId]);
}
