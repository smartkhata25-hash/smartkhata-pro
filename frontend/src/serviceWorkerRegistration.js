export function register() {
  if (!('serviceWorker' in navigator)) return;
  const script = new URL('service-worker.js', document.baseURI);
  if (script.origin !== window.location.origin) return;
  const send = () => {
    navigator.serviceWorker.ready.then((registration) => registration.active?.postMessage('UPDATE_PUBLIC_SHELL')).catch(() => {});
  };
  navigator.serviceWorker.register(script).then(send).catch(() => {});
  window.addEventListener('online', send);
}

export function unregister() {
  if (!('serviceWorker' in navigator)) return;
  const script = new URL('service-worker.js', document.baseURI).href;
  navigator.serviceWorker.getRegistration().then((registration) => {
    if ([registration?.active, registration?.installing, registration?.waiting].some((worker) => worker?.scriptURL === script)) {
      return registration.unregister();
    }
    return false;
  }).catch(() => {});
}
