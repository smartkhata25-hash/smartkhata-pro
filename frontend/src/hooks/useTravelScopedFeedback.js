import { useCallback } from 'react';

import { useTravelModal } from '../components/travel/master/TravelMasterUI';

const showLegacyAlert = (message) => window.alert(message);

export default function useTravelScopedFeedback(moduleScope = '') {
  const { showError } = useTravelModal();

  return useCallback(
    (message) => {
      if (moduleScope === 'travel') {
        showError(message);
        return;
      }

      showLegacyAlert(message);
    },
    [moduleScope, showError]
  );
}
