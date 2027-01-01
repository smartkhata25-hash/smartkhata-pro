import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
// Register session-expiry handling before a lazy route makes API requests.
import './services/authService';
import App from './App';
import reportWebVitals from './reportWebVitals';
import * as serviceWorkerRegistration from './serviceWorkerRegistration';
import { getCurrentLanguage, loadLanguage } from './i18n/i18n';
import { isBrowserReadPilot, getVerifiedOfflineEntitlement, subscribeOfflineEntitlement } from './offline/client';

const lang = getCurrentLanguage();
document.documentElement.lang = lang;

const root = ReactDOM.createRoot(document.getElementById('root'));
// The static loader in index.html stays visible until this first render replaces it.
loadLanguage(lang).then(
  () => root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  ),
  () => root.render(
    <div role="alert" style={{ padding: 24, textAlign: 'center' }}>
      <p>Smart Khata could not load. Please check your internet connection.</p>
      <button type="button" onClick={() => window.location.reload()}>Reload</button>
    </div>
  )
);

// If you want to start measuring performance in your app, pass a function
// to log results (for example: reportWebVitals(console.log))
// or send to an analytics endpoint. Learn more: https://bit.ly/CRA-vitals

reportWebVitals();

// Only accounts verified for Offline need the whole application saved in the browser. Others
// keep the normal HTTP cache and never download pages they have not opened.
const offlineShellKey = 'smartkhata-offline-shell';
if (isBrowserReadPilot) {
  let registered = false;
  const prepareShell = () => {
    if (registered) return;
    if (getVerifiedOfflineEntitlement()?.enabled) localStorage.setItem(offlineShellKey, '1');
    else if (!localStorage.getItem(offlineShellKey)) return;
    registered = true;
    serviceWorkerRegistration.register();
  };
  prepareShell();
  subscribeOfflineEntitlement(prepareShell);
} else serviceWorkerRegistration.unregister();
