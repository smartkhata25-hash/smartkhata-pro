import React, { createContext, lazy, Suspense, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { FaShieldAlt, FaWifi } from 'react-icons/fa';
import { getCurrentLanguage } from '../i18n/i18n';
import { offlineRead, authorizeOfflineAccess, getOfflineSessionKey, getVerifiedOfflineEntitlement, subscribeOfflineEntitlement, noteOfflineAuthorizationFailure } from './client';
import ChunkBoundary from '../components/ChunkBoundary';
import { OfflineFallback, TradingMode } from './tradingData';
import { resolveTradingExecution } from './tradingExecution';
import { text, isUrdu } from './offlineText';
import './offline.css';

// Offline screens are downloaded only when an entitled account or device actually opens them.
const TradingDevelopmentPanel = lazy(() => import('./TradingDevelopmentPanel'));
const OfflineManagementPage = lazy(() => import('./OfflineManagementPage'));
const Optional = ({ children }) => <ChunkBoundary><Suspense fallback={null}>{children}</Suspense></ChunkBoundary>;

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

const OfflineVisibility = createContext({ enabled: false, menu: false, recovery: false, checking: false });
const isEnabled = entitlement => entitlement?.enabled === true &&
  (!entitlement.package.expiresAt || new Date(entitlement.package.expiresAt).getTime() > Date.now());
const pendingModes = ['active', 'frozen', 'verified', 'awaiting-sync', 'review-required', 'recovery-required'];

export function OfflineReadBoundary({ children }) {
  const [online, setOnline] = useState(navigator.onLine);
  const sessionKey = useSyncExternalStore(subscribeOfflineEntitlement, getOfflineSessionKey);
  const entitlement = useSyncExternalStore(subscribeOfflineEntitlement, getVerifiedOfflineEntitlement);
  const [checkedKey, setCheckedKey] = useState('');
  const [writerState, setWriterState] = useState(null);
  const [provisionalState, setProvisionalState] = useState(null);
  const { pathname, search } = useLocation();
  const development = window.smartKhataTradingDevelopment;
  const provisional = window.smartKhataTradingProvisional;
  const writer = development || provisional;
  const session = token();
  const enabled = Boolean(sessionKey && isEnabled(entitlement));
  // An owner with a verified registration may still need to reconcile an already-open batch after
  // the administrator turns Offline off. This permits explicit recovery only, never automatic mode.
  const registeredOwner = Boolean(entitlement?.owner && entitlement.enrolled);
  const inspectWriter = Boolean(sessionKey && (enabled || registeredOwner));
  useEffect(() => onlineChanged(() => setOnline(navigator.onLine)), []);
  // Keep the existing synchronization and reconnection mechanism, including pending batch recovery.
  useEffect(() => {
    if (!writer?.reconnect) return undefined;
    const reconnect = () => { void Promise.resolve(writer.reconnect()).catch(() => {}); };
    window.addEventListener('online', reconnect);
    return () => window.removeEventListener('online', reconnect);
  }, [writer]);
  useEffect(() => {
    if (!online || !offlineRead?.heartbeat || !sessionKey || !enabled) return undefined;
    const beat = () => {
      if (document.visibilityState === 'visible' && token() === session && getOfflineSessionKey() === sessionKey) {
        void offlineRead.heartbeat(session).catch(cause => noteOfflineAuthorizationFailure(cause, session));
      }
    };
    beat();
    document.addEventListener('visibilitychange', beat);
    const timer = setInterval(beat, 180000);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', beat); };
  }, [online, session, sessionKey, enabled]);
  useEffect(() => {
    if (!writer || !inspectWriter) return undefined;
    let active = true;
    const verify = () => { void writer.status(getCurrentLanguage()).then(({ value }) => {
      if (active && getOfflineSessionKey() === sessionKey) setWriterState({ key: sessionKey, value });
    }).catch(() => { if (active) setWriterState({ key: sessionKey, value: null }); }); };
    verify();
    window.addEventListener('smartkhata-online-restored', verify);
    return () => { active = false; window.removeEventListener('smartkhata-online-restored', verify); };
  }, [writer, inspectWriter, sessionKey]);
  useEffect(() => {
    if (!provisional || !inspectWriter) return undefined;
    let active = true;
    const refresh = () => { void provisional.status(getCurrentLanguage()).then(({ value }) => {
      if (active && getOfflineSessionKey() === sessionKey) setProvisionalState({ key: sessionKey, value });
    }).catch(() => { if (active) setProvisionalState({ key: sessionKey, value: null }); }); };
    refresh();
    const timer = setInterval(refresh, 3000);
    window.addEventListener('smartkhata-financial-mode', refresh);
    return () => { active = false; clearInterval(timer); window.removeEventListener('smartkhata-financial-mode', refresh); };
  }, [provisional, inspectWriter, sessionKey]);
  // Reuse the existing authorization request on sign-in and reconnect. Browser-only installations
  // also need the existing server status before an Offline screen or menu can be displayed.
  useEffect(() => {
    if (!online || !sessionKey) return undefined;
    let cancelled = false;
    const current = () => !cancelled && getOfflineSessionKey() === sessionKey;
    authorizeOfflineAccess(session).then(status => {
      if (!current() || !status || !offlineRead) return null;
      if (status.tradingReplica) void window.smartKhataTradingReplica?.watch(session).catch(() => {});
      if (status.enrolled && status.unlocked) return offlineRead.refresh(session);
      return null;
    }).catch(cause => {
      if (current()) {
        noteOfflineAuthorizationFailure(cause, session);
        if (isEnabled(getVerifiedOfflineEntitlement()) && !['OFFLINE_READ_DISABLED', 'OFFLINE_SERVICE_UNAVAILABLE'].includes(cause.code) &&
            !['OFFLINE_READ_DISABLED', 'OFFLINE_SERVICE_UNAVAILABLE'].includes(cause.reason)) {
          window.dispatchEvent(new CustomEvent('smartkhata-offline-read-status', { detail: cause.code }));
        }
      }
    }).finally(() => {
      if (current()) {
        setCheckedKey(sessionKey);
        window.dispatchEvent(new Event('smartkhata-offline-read-changed'));
      }
    });
    return () => { cancelled = true; };
  }, [online, session, sessionKey]);
  const currentWriter = writerState?.key === sessionKey ? writerState.value : null;
  const currentProvisional = provisionalState?.key === sessionKey ? provisionalState.value : null;
  const provisionalMode = currentProvisional?.operationalState;
  const provisionalActive = ['active', 'frozen', 'verified', 'awaiting-sync'].includes(provisionalMode);
  const recoveryWriter = development ? currentWriter : currentProvisional;
  const recovery = !enabled && registeredOwner && pendingModes.includes(recoveryWriter?.operationalState);
  const visibility = { enabled, recovery, menu: Boolean((enabled && (offlineRead || entitlement?.owner)) || recovery),
    checking: Boolean((online && sessionKey && checkedKey !== sessionKey && !entitlement) ||
      (!enabled && registeredOwner && writer && (development ? writerState : provisionalState)?.key !== sessionKey)) };
  const execution = resolveTradingExecution(pathname, { online: !enabled || (online && !provisionalActive),
    writer: enabled && (development ? currentWriter?.available === true && currentWriter.operationalState !== 'online-restored' : provisionalActive) });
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
  const local = Boolean(enabled && provisional && (provisionalActive || (!online && provisionalMode === 'ready')));
  let content;
  if (execution.mode === 'cloud') {
    content = <TradingMode.Provider value={false}>{children}</TradingMode.Provider>;
  } else if (shared && (online || local)) {
    content = <TradingMode.Provider value={local}>{children}</TradingMode.Provider>;
  } else if ((local || execution.mode === 'windows-writer') && pathname !== '/offline-read') {
    const page = execution.mode === 'windows-writer'
      ? <main className="max-w-6xl mx-auto p-4 space-y-4"><Optional><TradingDevelopmentPanel key={pathname} api={writer} routeOperations={execution.operations} /></Optional></main>
      : <OfflineRouteNotice />;
    content = <TradingMode.Provider value><OfflineFallback.Provider value={page}>{children}</OfflineFallback.Provider></TradingMode.Provider>;
  } else {
    content = <OfflineReadPage online={false} />;
  }
  return <OfflineVisibility.Provider value={visibility}>{content}</OfflineVisibility.Provider>;
}

// Direct links may open Offline only for a verified account or an existing batch eligible for recovery.
export function OfflineManagementRoute() {
  const { enabled, recovery, checking } = useContext(OfflineVisibility);
  if (enabled || recovery) return <Optional><OfflineManagementPage /></Optional>;
  if (checking) return null;
  return <Navigate to="/dashboard" replace />;
}

// Without the internet and without a local financial writer, the saved read-only copy opens on its own.
export default function OfflineReadPage({ online = false }) {
  return <Optional><OfflineManagementPage standalone online={online} /></Optional>;
}

// Older links (/offline-read and /offline-read?setup=1) open the single Offline page.
export function LegacyOfflineRedirect() {
  const { search } = useLocation();
  return <Navigate to={new URLSearchParams(search).get('setup') === '1' ? '/offline?devices=1' : '/offline'} replace />;
}

// "Offline" in the profile menu: verified entitlement or an existing batch eligible for recovery.
export function OfflineMenuLink({ onOpen }) {
  const { menu } = useContext(OfflineVisibility);
  if (!menu) return null;
  return <div role="menuitem" tabIndex={0} onClick={onOpen} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(); } }}
    className="px-4 py-2 text-sm hover:bg-gray-100 cursor-pointer flex items-center gap-2">
    <FaShieldAlt aria-hidden="true" className="text-indigo-600" />{text('Offline', 'آف لائن')}
  </div>;
}
