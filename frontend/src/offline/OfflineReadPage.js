import React, { useEffect, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { FaShieldAlt, FaWifi } from 'react-icons/fa';
import { getCurrentLanguage } from '../i18n/i18n';
import { offlineRead, offlineStatus } from './client';
import { offlineApi } from './replica.mjs';
import TradingDevelopmentPanel from './TradingDevelopmentPanel';
import OfflineManagementPage from './OfflineManagementPage';
import { OfflineFallback, TradingMode } from './tradingData';
import { resolveTradingExecution } from './tradingExecution';
import { text, isUrdu } from './offlineText';
import './offline.css';

const token = () => localStorage.getItem('token');
const onlineChanged = (notify) => {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => { window.removeEventListener('online', notify); window.removeEventListener('offline', notify); };
};

// Compact notice inside the original layout for a page that has no local data while this computer works offline.
// The header and sidebar remain the navigation; the sidebar marks online-only pages.
const areas = [
  [/^\/(reports?|trial-balance|profit|balance-sheet|cash-flow|general-ledger|day-book|aging|tax)/, ['Reports need the internet.', 'رپورٹس کے لیے انٹرنیٹ درکار ہے۔']],
  [/^\/(backup|restore)/, ['Backup and restore need the internet.', 'بیک اپ اور بحالی کے لیے انٹرنیٹ درکار ہے۔']],
  [/^\/(staff|activity-log|admin)/, ['Staff and administration need the internet.', 'اسٹاف اور انتظام کے لیے انٹرنیٹ درکار ہے۔']],
  [/^\/(personal-info|business-info|print-settings|whatsapp-settings|settings)/, ['Settings need the internet.', 'ترتیبات کے لیے انٹرنیٹ درکار ہے۔']],
  [/(list|invoices|history|\/edit|\/view)/, ['This list needs the internet. New entries can still be saved offline.', 'اس فہرست کے لیے انٹرنیٹ درکار ہے۔ نئے اندراجات آف لائن محفوظ ہو سکتے ہیں۔']],
];
function OfflineRouteNotice() {
  const { pathname } = useLocation();
  const message = areas.find(([pattern]) => pattern.test(pathname))?.[1] ?? ['This page needs the internet.', 'اس صفحے کے لیے انٹرنیٹ درکار ہے۔'];
  return <div className="sk-om-notice" role="status" dir={isUrdu() ? 'rtl' : 'ltr'}>
    <span className="sk-om-notice-icon" aria-hidden="true"><FaWifi /></span>
    <div>
      <strong>{text(...message)}</strong>
      <span>{text('Offline entries are kept safely and sync automatically when the connection returns.',
        'آف لائن اندراجات محفوظ ہیں اور انٹرنیٹ واپس آنے پر خود بخود ہم آہنگ ہوں گے۔')}</span>
    </div>
    <Link to="/offline" className="sk-btn sk-btn-ghost sk-btn-sm">{text('Offline status', 'آف لائن حالت')}</Link>
  </div>;
}

export function OfflineReadBoundary({ children }) {
  const [online, setOnline] = useState(navigator.onLine);
  const [writerRestored, setWriterRestored] = useState(false);
  const [provisionalMode, setProvisionalMode] = useState(null);
  const { pathname, search } = useLocation();
  const development = window.smartKhataTradingDevelopment;
  const provisional = window.smartKhataTradingProvisional;
  const writer = development || provisional;
  const signedIn = Boolean(token());
  useEffect(() => onlineChanged(() => setOnline(navigator.onLine)), []);
  // Reconnection always resumes synchronization at once, whichever page is open.
  useEffect(() => {
    if (!writer?.reconnect) return undefined;
    const reconnect = () => { void Promise.resolve(writer.reconnect()).catch(() => {}); };
    window.addEventListener('online', reconnect);
    return () => window.removeEventListener('online', reconnect);
  }, [writer]);
  useEffect(() => {
    if (!online || !offlineRead?.heartbeat || !signedIn) return undefined;
    const beat = () => { if (document.visibilityState === 'visible' && token()) void offlineRead.heartbeat(token()).catch(() => {}); };
    beat();
    document.addEventListener('visibilitychange', beat);
    const timer = setInterval(beat, 180000);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', beat); };
  }, [online, signedIn]);
  useEffect(() => {
    if (!writer) return undefined;
    let active = true;
    const verify = () => { void writer.status(getCurrentLanguage()).then(({ value }) => {
      if (active && value?.operationalState === 'online-restored') setWriterRestored(true);
    }).catch(() => {}); };
    verify();
    window.addEventListener('smartkhata-online-restored', verify);
    return () => { active = false; window.removeEventListener('smartkhata-online-restored', verify); };
  }, [writer]);
  useEffect(() => {
    if (!provisional) return undefined;
    let active = true;
    const refresh = () => { void provisional.status(getCurrentLanguage()).then(({ value }) => {
      if (active) setProvisionalMode(value?.operationalState ?? null);
    }).catch(() => {}); };
    refresh();
    const timer = setInterval(refresh, 3000);
    window.addEventListener('smartkhata-financial-mode', refresh);
    return () => { active = false; clearInterval(timer); window.removeEventListener('smartkhata-financial-mode', refresh); };
  }, [provisional]);
  // Authorization, the encrypted accounting watch and the read-copy refresh run after every sign-in and reconnection.
  useEffect(() => {
    if (!online || !offlineRead || !signedIn) return;
    let cancelled = false;
    offlineRead.authorize(token()).then((status) => {
      if (!cancelled && status.tradingReplica) void window.smartKhataTradingReplica?.watch(token()).catch(() => {});
      if (!cancelled && status.enrolled && status.unlocked) return offlineRead.refresh(token());
      return null;
    }).catch((cause) => {
      if (!cancelled && !['OFFLINE_READ_DISABLED', 'OFFLINE_SERVICE_UNAVAILABLE'].includes(cause.code) &&
          !['OFFLINE_READ_DISABLED', 'OFFLINE_SERVICE_UNAVAILABLE'].includes(cause.reason)) window.dispatchEvent(new CustomEvent('smartkhata-offline-read-status', { detail: cause.code }));
    }).finally(() => {
      if (!cancelled) window.dispatchEvent(new Event('smartkhata-offline-read-changed'));
    });
    return () => { cancelled = true; };
  }, [online, signedIn]);
  const provisionalActive = ['active', 'frozen', 'verified', 'awaiting-sync'].includes(provisionalMode);
  const execution = resolveTradingExecution(pathname, { online: online && !provisionalActive,
    writer: development ? !writerRestored : provisionalActive });
  const shared = provisional && (
    ['/dashboard', '/offline', '/offline-read', '/create-sale', '/sales', '/purchase-invoice'].includes(pathname) ||
    (pathname === '/accounts' && /^(\?correct=[a-f0-9-]{36})?$/.test(search)) || (['/customers', '/suppliers', '/parties', '/add-product'].includes(pathname) && !search.includes('correct=')) ||
    (['/accounts/cash', '/accounts/bank'].includes(pathname) && /^(\?accountId=[a-f0-9]{24})?$/.test(search)) ||
    (pathname === '/inventory' && !search) ||
    ['/receive-payments/new', '/pay-bills/new', '/inventory-adjust', '/add-expense', '/journal-entries'].includes(pathname) ||
    (['/purchase-returns/new', '/refunds/new'].includes(pathname) && !search.includes('correct=')) ||
    /^\/product-ledger(?:\/[a-f0-9]{24})?$/.test(pathname) ||
    /^\/(customer|supplier)-ledger(?:\/[a-f0-9]{24})?$/.test(pathname)
  );
  const local = Boolean(provisional && (provisionalActive || (!online && provisionalMode === 'ready')));
  if (shared && (online || local)) {
    return <TradingMode.Provider value={local}>{children}</TradingMode.Provider>;
  }
  // One frontend: the original layout stays visible; only the page area changes for screens without local support.
  if ((local || execution.mode === 'windows-writer') && execution.mode !== 'cloud' && pathname !== '/offline-read') {
    const page = execution.mode === 'windows-writer'
      ? <main className="max-w-6xl mx-auto p-4 space-y-4"><TradingDevelopmentPanel key={pathname} api={writer} routeOperations={execution.operations} /></main>
      : <OfflineRouteNotice />;
    return <TradingMode.Provider value><OfflineFallback.Provider value={page}>{children}</OfflineFallback.Provider></TradingMode.Provider>;
  }
  return execution.mode === 'cloud' ? <TradingMode.Provider value={false}>{children}</TradingMode.Provider> : <OfflineReadPage online={false} />;
}

// Without the internet and without a local financial writer, the saved read-only copy opens on its own.
export default function OfflineReadPage({ online = false }) {
  return <OfflineManagementPage standalone online={online} />;
}

// Older links (/offline-read and /offline-read?setup=1) open the single Offline page.
export function LegacyOfflineRedirect() {
  const { search } = useLocation();
  return <Navigate to={new URLSearchParams(search).get('setup') === '1' ? '/offline?devices=1' : '/offline'} replace />;
}

// "Offline" in the profile menu: shown when offline is enabled for this account or this computer holds offline data.
export function OfflineMenuLink({ onOpen }) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    const show = (value) => { if (active && value) setEnabled(true); };
    const writer = window.smartKhataTradingDevelopment || window.smartKhataTradingProvisional;
    void writer?.status(getCurrentLanguage()).then((result) => show(result?.value?.available)).catch(() => {});
    void offlineStatus().then((value) => show(value.enrolled)).catch(() => {});
    if (navigator.onLine && token()) {
      if (offlineRead) void offlineRead.authorize(token()).then((value) => show(value.enabled)).catch(() => {});
      else if (!window.smartKhataRuntime) {
        try {
          void offlineApi(process.env.REACT_APP_API_BASE_URL)('/status', token()).then((value) => show(value.owner && value.enabled)).catch(() => {});
        } catch { /* An invalid API address leaves the entry hidden. */ }
      }
    }
    return () => { active = false; };
  }, []);
  if (!enabled) return null;
  return <div role="menuitem" tabIndex={0} onClick={onOpen} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(); } }}
    className="px-4 py-2 text-sm hover:bg-gray-100 cursor-pointer flex items-center gap-2">
    <FaShieldAlt aria-hidden="true" className="text-indigo-600" />{text('Offline', 'آف لائن')}
  </div>;
}
