import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
// Register session-expiry handling before a lazy route makes API requests.
import './services/authService';
import App from './App';
import reportWebVitals from './reportWebVitals';
import * as serviceWorkerRegistration from './serviceWorkerRegistration';
import { getCurrentLanguage } from './i18n/i18n';
import { isBrowserReadPilot } from './offline/client';

const lang = getCurrentLanguage();
document.documentElement.lang = lang;

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// If you want to start measuring performance in your app, pass a function
// to log results (for example: reportWebVitals(console.log))
// or send to an analytics endpoint. Learn more: https://bit.ly/CRA-vitals

reportWebVitals();

if (isBrowserReadPilot) serviceWorkerRegistration.register();
else serviceWorkerRegistration.unregister();
