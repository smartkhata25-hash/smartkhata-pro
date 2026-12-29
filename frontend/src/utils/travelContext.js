export const TRAVEL_MODULE_SCOPE = 'travel';

export const isTravelContext = (location = {}) => {
  const pathname = typeof location === 'string' ? location : location?.pathname || '';
  const search = typeof location === 'string' ? '' : location?.search || '';
  const state = typeof location === 'string' ? null : location?.state || null;

  if (pathname.startsWith('/travel')) {
    return true;
  }

  try {
    const params = new URLSearchParams(search);
    if (pathname === '/settings' && params.get('workspace') === TRAVEL_MODULE_SCOPE) return true;
    if (params.get('moduleScope') === TRAVEL_MODULE_SCOPE) {
      return true;
    }
  } catch {
    return false;
  }

  return (
    state?.moduleScope === TRAVEL_MODULE_SCOPE ||
    state?.fromModule === TRAVEL_MODULE_SCOPE ||
    state?.travelContext === true
  );
};

export const buildTravelRouteState = (returnTo = '/travel/dashboard') => ({
  moduleScope: TRAVEL_MODULE_SCOPE,
  fromModule: TRAVEL_MODULE_SCOPE,
  travelContext: true,
  returnTo,
});

export const getTravelAccountReturnTo = (location, fallback) => {
  const returnTo = location?.state?.returnTo;
  return typeof returnTo === 'string' && /^\/travel\/accounts(?:[/?]|$)/.test(returnTo) ? returnTo : fallback;
};
