import { useEffect } from 'react';
import { ledgerSession } from '../services/tradingLedgerCache';

const RETURN_INTERVAL = 60 * 1000;

// Re-checks the open Accounts page when the user comes back to it (another device may have posted entries meanwhile).
// There is no polling. `revalidate(true)` means the signed-in user changed, so displayed data must be dropped.
export default function useAccountRevalidation(revalidate) {
  useEffect(() => {
    let checkedAt = Date.now();
    let session = ledgerSession();

    const onReturn = (event) => {
      if (event.type === 'storage') {
        const current = ledgerSession();
        if (current === session) return;
        session = current;
        revalidate(true);
        return;
      }
      if (event.type === 'pageshow' && !event.persisted) return;
      if (event.type === 'visibilitychange' &&
        (document.visibilityState !== 'visible' || Date.now() - checkedAt < RETURN_INTERVAL)) return;

      checkedAt = Date.now();
      revalidate(false);
    };

    window.addEventListener('storage', onReturn);
    window.addEventListener('pageshow', onReturn);
    window.addEventListener('online', onReturn);
    document.addEventListener('visibilitychange', onReturn);

    return () => {
      window.removeEventListener('storage', onReturn);
      window.removeEventListener('pageshow', onReturn);
      window.removeEventListener('online', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [revalidate]);
}
