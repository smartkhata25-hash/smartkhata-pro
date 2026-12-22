import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  FaCheckCircle, FaClipboardCheck, FaCloudUploadAlt, FaDatabase, FaDesktop, FaDownload, FaExclamationTriangle, FaEye,
  FaHistory, FaHourglassHalf, FaLock, FaLockOpen, FaPlay, FaShieldAlt, FaSync, FaTrashAlt, FaUsersCog,
} from 'react-icons/fa';
import { getCurrentLanguage } from '../i18n/i18n';
import { clearOfflineRead, isBrowserReadPilot, offlineRead, offlineStatus, authorizeOfflineAccess } from './client';
import { offlineApi } from './replica.mjs';
import { browserStorageStatus } from './browserStore.mjs';
import { correctionPath } from './tradingExecution';
import { tradingOperationLabel } from './TradingOperationForm';
import { feedback } from './tradingFeedback';
import { DataTable, DeviceManager, deviceStatus, label } from './OfflineDevices';
import { text, when, explain, reasonOf, isUrdu } from './offlineText';
import './offline.css';

// The single Offline page: status, the actions that fit the current state, review, this computer and devices.
// Diagnostics (grant, authority and raw codes) stay hidden unless the page is opened with ?diagnostics=1.
const token = () => localStorage.getItem('token');
const deviceId = /^[a-f0-9]{24}$/;
const states = {
  enabled: ['Offline enabled', 'آف لائن فعال', 'Install the Windows app on the computer that will work offline.', 'جس کمپیوٹر پر آف لائن کام ہوگا اس پر Windows ایپ انسٹال کریں۔', 'info'],
  register: ['Setup required', 'سیٹ اپ درکار', 'Register this computer to use offline data.', 'آف لائن ڈیٹا کے لیے یہ کمپیوٹر رجسٹر کریں۔', 'info'],
  setup: ['Setup required', 'سیٹ اپ درکار', 'Approve this computer and prepare offline data.', 'یہ کمپیوٹر منظور کریں اور آف لائن ڈیٹا تیار کریں۔', 'info'],
  preparing: ['Preparing data', 'ڈیٹا تیار ہو رہا ہے', 'Securely downloading accounts, stock and parties.', 'کھاتے، اسٹاک اور پارٹیاں محفوظ طریقے سے ڈاؤن لوڈ ہو رہی ہیں۔', 'busy'],
  ready: ['Offline ready', 'آف لائن تیار', 'If the internet goes down, start offline work here.', 'انٹرنیٹ بند ہو تو یہاں سے آف لائن کام شروع کریں۔', 'good'],
  active: ['Offline active', 'آف لائن جاری', 'Entries are saved securely on this computer and sync when the internet returns.', 'اندراجات اس کمپیوٹر پر محفوظ ہو رہے ہیں اور انٹرنیٹ آنے پر ہم آہنگ ہوں گے۔', 'warn'],
  syncing: ['Synchronizing', 'ہم آہنگی جاری', 'Offline entries are being sent and verified.', 'آف لائن اندراجات بھیجے اور جانچے جا رہے ہیں۔', 'busy'],
  verified: ['Sync verified', 'ہم آہنگی کی تصدیق', 'All entries are verified. Restore online mode to finish.', 'تمام اندراجات کی تصدیق ہو گئی۔ مکمل کرنے کے لیے آن لائن موڈ بحال کریں۔', 'sync'],
  review: ['Review required', 'جائزہ درکار', 'An offline entry needs your correction before sync can finish.', 'ہم آہنگی مکمل ہونے سے پہلے ایک آف لائن اندراج کی درستی ضروری ہے۔', 'bad'],
  action: ['Action required', 'کارروائی درکار', '', '', 'bad'],
  restored: ['Online', 'آن لائن', 'All offline entries are verified. Offline stays ready for the next outage.', 'تمام آف لائن اندراجات کی تصدیق ہو چکی۔ اگلی بندش کے لیے آف لائن تیار رہے گا۔', 'good'],
  viewer: ['Offline copy', 'آف لائن کاپی', 'Viewing saved data. Changes need the internet.', 'محفوظ ڈیٹا دیکھا جا رہا ہے۔ تبدیلی کے لیے انٹرنیٹ درکار ہے۔', 'warn'],
  off: ['Offline turned off', 'آف لائن بند', 'Offline is turned off for this business. Entries already saved offline can still sync.', 'اس کاروبار کے لیے آف لائن بند ہے۔ پہلے سے محفوظ آف لائن اندراجات اب بھی ہم آہنگ ہو سکتے ہیں۔', 'muted'],
  unavailable: ['Not set up', 'سیٹ اپ نہیں', 'Offline is not available for this account.', 'اس اکاؤنٹ کے لیے آف لائن دستیاب نہیں۔', 'muted'],
  checking: ['Checking', 'جانچ جاری', 'Checking offline status…', 'آف لائن حالت کی جانچ ہو رہی ہے…', 'busy'],
};
const writerStates = { ready: 'ready', active: 'active', 'awaiting-sync': 'active', frozen: 'syncing', verified: 'verified', 'online-restored': 'restored',
  'review-required': 'review', 'recovery-required': 'action' };
const blockerLabels = {
  'trading.purchase-return.legacy': ['Legacy purchase returns', 'پرانے طریقے کی خریداری واپسی'],
  'trading.sale-returns': ['Sale returns', 'فروخت کی واپسی'],
  'trading.inventory-stock-cost': ['Stock and inventory costing', 'اسٹاک اور مال کی لاگت'],
  'trading.receipts-payments-expenses': ['Receipts, payments and expenses', 'وصولیاں، ادائیگیاں اور اخراجات'],
  'trading.accounts-journals-parties-assets': ['Accounts, journal entries, parties and assets', 'اکاؤنٹس، جرنل اندراجات، گاہک، سپلائر اور اثاثے'],
  'shared.import-restore-administration': ['Import, restore and administration', 'درآمد، بحالی اور انتظام'],
  'shared.jobs-provisioning-read-side-effects': ['Automatic tasks and record setup', 'خودکار کام اور نئے ریکارڈ کی تیاری'],
  'shared.period-lock-writers': ['Accounting period locks', 'حسابی مدت بند کرنے کے عمل'],
};
const entryStates = { rejected: ['Rejected', 'مسترد'], queued: ['Saved', 'محفوظ'], pending: ['Saved locally', 'مقامی طور پر محفوظ'],
  accepted: ['Accepted', 'قبول شدہ'], resolved: ['Reconciled', 'مطابقت شدہ'], quarantined: ['Review required', 'جائزہ درکار'],
  'dependency-blocked': ['Waiting for a prior entry', 'پچھلے اندراج کا انتظار'], 'retry-scheduled': ['Retry scheduled', 'دوبارہ کوشش مقرر'] };
const pick = (pair) => pair?.[isUrdu() ? 1 : 0];

function unwrap(result) {
  if (result?.error) throw Object.assign(new Error(result.error), { code: result.error, reason: result.reason });
  return result?.value ?? result;
}

function browserDeviceAdmin(api) {
  const checked = (id) => { if (!deviceId.test(id)) throw Object.assign(new Error('INVALID_DEVICE'), { code: 'INVALID_DEVICE' }); return id; };
  return {
    devices: (session) => api('/devices', session),
    rename: (session, id, name) => api(`/devices/${checked(id)}/identity`, session, { name }, 'PATCH'),
    prefer: (session, id) => api(`/devices/${checked(id)}/identity`, session, { prefer: true }, 'PATCH'),
    reportLost: (session, id, confirmation) => api(`/devices/${checked(id)}/lost`, session, confirmation),
    policy: (session, id, policy) => api(`/devices/${checked(id)}`, session, policy, 'PATCH'),
  };
}

function Fact({ icon: Icon, label: name, value, tone }) {
  return <div className="sk-om-fact" data-tone={tone}>
    <span className="sk-om-fact-icon" aria-hidden="true"><Icon /></span>
    <dt>{name}</dt><dd>{value}</dd>
  </div>;
}

export default function OfflineManagementPage({ standalone = false, online: onlineProp }) {
  const { search: locationSearch } = useLocation();
  const params = new URLSearchParams(locationSearch);
  const diagnostics = params.get('diagnostics') === '1';
  const runtime = window.smartKhataRuntime;
  const accounting = window.smartKhataTradingReplica;
  const provisional = window.smartKhataTradingProvisional;
  const writer = window.smartKhataTradingDevelopment || provisional;
  const api = useMemo(() => { try { return offlineApi(process.env.REACT_APP_API_BASE_URL); } catch { return null; } }, []);
  const admin = useMemo(() => offlineRead || (api && browserDeviceAdmin(api)), [api]);

  const [connected, setConnected] = useState(navigator.onLine);
  const online = onlineProp ?? connected;
  const [access, setAccess] = useState(null);
  const [local, setLocal] = useState(null);
  const [dataStatus, setDataStatus] = useState(null);
  const [financial, setFinancial] = useState(null);
  const [polled, setPolled] = useState(false);
  const [protection, setProtection] = useState(null);
  const [storage, setStorage] = useState('unknown');
  const [policies, setPolicies] = useState(null);
  const [showDevices, setShowDevices] = useState(params.get('devices') === '1');
  const [conflicts, setConflicts] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [section, setSection] = useState('');
  const [search, setSearch] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [check, setCheck] = useState(null);
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    const update = () => setConnected(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);

  // Access (entitlement, owner, installer link) and this computer's local registration.
  useEffect(() => {
    let active = true;
    let autoOpened = false;
    const readLocal = async () => {
      if (!offlineRead) return;
      try {
        let next = await offlineStatus();
        // A Windows device key opens without a password; try once per visit.
        if (next.enrolled && next.deviceKey && !next.unlocked && !autoOpened && offlineRead.unlockDevice) {
          autoOpened = true;
          next = await offlineRead.unlockDevice().catch(() => next);
        }
        if (active) { setLocal(next); if (!next.unlocked || !next.ready) setSnapshot(null); }
      } catch (cause) { if (active) setProblem(reasonOf(cause)); }
    };
    const authorize = () => {
      const session = token();
      if (!session || !navigator.onLine) return;
      const request = offlineRead || (!runtime && api) ? authorizeOfflineAccess(session) : null;
      void request?.then((value) => {
        if (!active) return;
        if (!value || token() !== session) return;
        setAccess(value);
        if (value.tradingReplica && value.enrolled) void accounting?.watch(session).catch(() => {});
      }).catch((cause) => { if (active && cause.code !== 'OFFLINE_READ_DISABLED') setProblem(reasonOf(cause)); });
    };
    void readLocal();
    authorize();
    const changed = () => { void readLocal(); };
    window.addEventListener('online', authorize);
    window.addEventListener('smartkhata-offline-read-changed', changed);
    window.addEventListener('smartkhata-offline-read-invalidated', changed);
    const timer = setInterval(readLocal, 5000);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('online', authorize);
      window.removeEventListener('smartkhata-offline-read-changed', changed);
      window.removeEventListener('smartkhata-offline-read-invalidated', changed);
    };
  }, [accounting, api, runtime]);

  // Financial writer, accounting copy and local protection on this Windows computer.
  const poll = useCallback(async () => {
    const [data, writing] = await Promise.all([
      accounting?.status().catch(() => null),
      writer?.status(getCurrentLanguage()).then(unwrap).catch(() => null),
    ]);
    setDataStatus(data ?? null);
    setFinancial(writing?.available ? writing : null);
    setPolled(true);
  }, [accounting, writer]);
  useEffect(() => {
    if (!accounting && !writer) return undefined;
    void poll();
    const timer = setInterval(() => void poll(), 3000);
    window.addEventListener('smartkhata-financial-mode', poll);
    return () => { clearInterval(timer); window.removeEventListener('smartkhata-financial-mode', poll); };
  }, [accounting, writer, poll]);
  useEffect(() => {
    if (!runtime) return undefined;
    let active = true;
    const read = () => void runtime.getStatus().then((value) => { if (active) setProtection(value); }).catch(() => {});
    read();
    const timer = setInterval(read, 30000);
    return () => { active = false; clearInterval(timer); };
  }, [runtime]);
  useEffect(() => {
    if (!isBrowserReadPilot || !access?.enabled) return undefined;
    let active = true;
    void browserStorageStatus().then((value) => { if (active) setStorage(value); });
    return () => { active = false; };
  }, [access?.enabled]);

  const owner = Boolean(access?.owner);
  const loadDevices = useCallback(async () => { if (admin && token()) setPolicies(await admin.devices(token())); }, [admin]);
  useEffect(() => {
    if (!online || !owner || !admin) return;
    void loadDevices().catch(() => {});
  }, [online, owner, admin, loadDevices]);

  async function run(name, work) {
    setBusy(name);
    setProblem(null);
    try { await work(); } catch (cause) { setProblem(cause.reason && cause.reason !== cause.code ? cause.reason : reasonOf(cause)); }
    finally { setBusy(''); setPassphrase(''); }
  }
  const refreshLocal = async (show) => {
    const next = await offlineStatus();
    setLocal(next);
    if (show && next.unlocked && next.ready) {
      const { snapshot: data } = await offlineRead.read();
      setSnapshot(data);
      setSection(Object.keys(data.projections)[0] || '');
    } else if (!next.unlocked || !next.ready) setSnapshot(null);
  };
  const prepare = () => run('prepare', async () => {
    setCheck(null);
    const verified = await offlineRead.prepareCheck(token());
    const state = await runtime.getStatus();
    if (!(state.state === 'ready' && state.keyProtected && !state.lowSpace)) throw Object.assign(new Error(), { code: 'LOCAL_BACKUP_REQUIRED' });
    if (!verified.preparationAvailable || !verified.provisional) { setCheck(verified); return; }
    unwrap(await accounting.prepare(token()));
    unwrap(await provisional.prepare(token()));
    await poll();
  });
  // Changing this computer's permissions is refused while it holds a prepared batch (WRITER_RECOVERY_REQUIRED), and
  // automatic readiness prepares a new one seconds after Restore Online. With no entries, close the batch through the
  // normal protocol (start, sync and verify, restore) while automatic re-preparation is paused, save, then prepare
  // again. A batch with any entry is never touched: it must be synced and restored first.
  const releaseWriter = async (save) => {
    const status = unwrap(await provisional.status(token()));
    if (!['ready', 'online-restored'].includes(status.operationalState) || status.queued) {
      throw Object.assign(new Error(), { code: 'PROVISIONAL_RECOVERY_REQUIRED' });
    }
    unwrap(await provisional.hold());
    try {
      if (status.operationalState === 'ready') {
        for (const step of ['startOffline', 'sync', 'restoreOnline']) unwrap(await provisional[step]());
      }
      await save();
      await offlineRead.refresh(token());
    } finally {
      try {
        unwrap(await accounting.prepare(token()));
        unwrap(await provisional.prepare(token()));
      } catch { /* Prepare Offline Data stays available on this page. */ }
      await poll();
    }
  };
  const writerAction = (method) => run(method, async () => {
    const result = unwrap(await writer[method]());
    await poll();
    window.dispatchEvent(new Event('smartkhata-financial-mode'));
    if (method === 'restoreOnline' && result?.state === 'transferred') window.dispatchEvent(new Event('smartkhata-online-restored'));
    if (result?.code) setProblem(result.code);
  });
  const openReview = () => run('review', async () => setConflicts(conflicts ? null : unwrap(await writer.conflicts())));
  const reviewConflict = (item) => run('review', async () => setConflicts(unwrap(await writer.reviewConflict(item.commandId, item.reviewAction))));

  // One operational status for the whole page.
  const op = financial?.operationalState;
  const entitled = Boolean(access?.owner && access.enabled);
  let key;
  if (busy === 'prepare') key = 'preparing';
  else if (financial?.conflict) key = 'review';
  else if (problem) key = 'action';
  else if (financial?.synchronization?.lastError && ['active', 'awaiting-sync', 'frozen'].includes(op)) key = 'action';
  else if (financial && writerStates[op]) key = writerStates[op];
  else if (writer && !polled) key = 'checking';
  else if (access && !access.enabled) key = 'off';
  else if (!online && local?.ready) key = 'viewer';
  else if (online && token() && !access && !local?.enrolled) key = 'checking';
  else if (!runtime && !isBrowserReadPilot) key = entitled ? 'enabled' : 'unavailable';
  else if (offlineRead && local && !local.enrolled) key = 'register';
  else key = access?.enabled || local?.enrolled ? 'setup' : 'unavailable';
  if (key === 'ready' && financial?.backup?.ready === false) key = financial.stale ? 'preparing' : 'setup';
  if (key === 'syncing' && !online) key = 'active';
  const [title, titleUr, detail, detailUr, tone] = states[key];
  const reason = problem || (key === 'action' ? financial?.synchronization?.lastError : null);
  const alertText = reason === 'INSTALLER_UNAVAILABLE' ? text('The installer could not be downloaded. Try again.', 'انسٹالر ڈاؤن لوڈ نہیں ہوا۔ دوبارہ کوشش کریں۔')
    : reason ? (feedback[reason] ? pick(feedback[reason]) : explain(reason)) : null;

  const thisDevice = policies?.devices?.find(({ id }) => id === (local?.deviceId || access?.deviceId));
  const preferredHere = Boolean(thisDevice && policies.preferredDeviceId === thisDevice.id);
  const reviewCount = financial ? (financial.conflict ? 1 : financial.quarantined ?? 0) : 0;
  const canPrepare = runtime && entitled && access.tradingReplica && (local?.enrolled || access.enrolled) && online &&
    ['setup', 'ready', 'restored', 'action'].includes(key) && !['active', 'frozen', 'verified', 'awaiting-sync'].includes(op);
  const windowsBrowser = !runtime && /Windows/i.test(navigator.userAgent);
  const installLink = windowsBrowser && entitled && !access.windowsSetupDirect ? access.windowsSetup : null;
  const installDirect = windowsBrowser && entitled && access.windowsSetupDirect;
  const canSync = financial?.manualMode && (financial.online || financial.provisional) && ['active', 'awaiting-sync', 'frozen'].includes(op) && online;
  const syncing = busy === 'sync' || financial?.synchronization?.running;
  const conflict = financial?.conflict;
  const asOf = dataStatus?.asOf || local?.asOf || financial?.baselineAsOf;
  const pageDir = isUrdu() ? 'rtl' : 'ltr';

  const facts = [];
  if (asOf) facts.push(<Fact key="data" icon={FaDatabase} label={text('Last data update', 'آخری ڈیٹا اپ ڈیٹ')} value={when(asOf)} />);
  if (financial?.lastSuccessful) facts.push(<Fact key="sync" icon={FaHistory} label={text('Last successful sync', 'آخری کامیاب ہم آہنگی')} value={when(financial.lastSuccessful)} />);
  if (financial && !financial.locked) facts.push(<Fact key="pending" icon={FaHourglassHalf} tone={financial.pending ? 'warn' : undefined} label={text('Pending entries', 'زیرِ التوا اندراجات')} value={financial.pending ?? 0} />);
  if (reviewCount > 0) facts.push(<Fact key="review" icon={FaExclamationTriangle} tone="bad" label={text('Needs review', 'جائزہ درکار')} value={reviewCount} />);
  if (offlineRead) {
    const state = !local?.enrolled ? text('Not registered', 'رجسٹر نہیں') : thisDevice ? pick(deviceStatus[thisDevice.status]) || thisDevice.status
      : financial ? text('Approved', 'منظور شدہ') : text('Registered', 'رجسٹرڈ');
    facts.push(<Fact key="device" icon={FaDesktop} tone={thisDevice?.status === 'pending' ? 'warn' : undefined} label={text('This computer', 'یہ کمپیوٹر')}
      value={<>{state}{(preferredHere || financial) && local?.enrolled ? <small className="sk-om-sub">{text('Offline computer', 'آف لائن کمپیوٹر')}</small> : null}</>} />);
  }
  if (runtime && protection) {
    const safe = protection.state === 'ready' && protection.keyProtected && !protection.lowSpace;
    facts.push(<Fact key="protect" icon={FaShieldAlt} tone={safe ? 'good' : 'bad'} label={text('Local data', 'مقامی ڈیٹا')}
      value={safe ? text('Encrypted and protected', 'محفوظ اور خفیہ') : protection.lowSpace ? text('Disk space low', 'ڈسک میں جگہ کم') : text('Needs attention', 'جانچ درکار')} />);
  } else if (isBrowserReadPilot && local?.enrolled) {
    facts.push(<Fact key="protect" icon={FaShieldAlt} tone={storage === 'persistent' ? 'good' : 'warn'} label={text('Local data', 'مقامی ڈیٹا')}
      value={storage === 'persistent' ? text('Kept by this browser', 'براؤزر میں محفوظ') : text('Browser may clear it', 'براؤزر ہٹا سکتا ہے')} />);
  }

  const page = <main className={`sk-om${standalone ? ' sk-om-standalone' : ''}`} dir={pageDir} aria-busy={Boolean(busy)}>
    <header className="sk-om-head" data-tone={tone}>
      <div className="sk-om-title">
        <span className="sk-om-logo" aria-hidden="true"><FaShieldAlt /></span>
        <div>
          <h1>{text('Offline', 'آف لائن')}</h1>
          <p>{key === 'action' ? alertText : key === 'active' && online ? text('Internet is available. Use Go Online & Sync to send saved entries.', 'انٹرنیٹ دستیاب ہے۔ محفوظ اندراجات بھیجنے کے لیے آن لائن ہوں اور ہم آہنگ کریں دبائیں۔') : text(detail, detailUr)}</p>
        </div>
      </div>
      <span className="sk-om-pill" role="status" data-tone={tone}><span className="sk-om-dot" aria-hidden="true" />{text(title, titleUr)}</span>
    </header>

    {alertText && key !== 'action' && <p role="alert" className="sk-om-alert" data-tone="bad"><FaExclamationTriangle aria-hidden="true" />{alertText}</p>}
    {conflict && <section className="sk-om-alert sk-om-correction" data-tone="bad" aria-labelledby="sk-om-correction">
      <div>
        <h2 id="sk-om-correction">{text('Correction required', 'درستی ضروری ہے')}</h2>
        <p><bdi>{conflict.number}</bdi> · {tradingOperationLabel(conflict.type)}{conflict.party ? <> · <bdi>{conflict.party}</bdi></> : null}</p>
        <p>{pick(feedback[conflict.code]) || text('Review the original entry.', 'اصل اندراج دیکھیں۔')}</p>
      </div>
      {correctionPath(conflict.type) && <Link className="sk-btn sk-btn-primary" to={`${correctionPath(conflict.type)}?correct=${conflict.commandId}`}>
        <FaClipboardCheck aria-hidden="true" />{text('Correct & Save', 'درست کر کے محفوظ کریں')}</Link>}
    </section>}
    {financial?.provisional && financial.stale && <p className="sk-om-alert" data-tone="info" role="status">{text('Updating the protected accounting copy…', 'محفوظ کھاتے تازہ ہو رہے ہیں…')}</p>}
    {financial?.queueLimit && financial.queued >= financial.queueLimit * 0.9 && <p className="sk-om-alert" data-tone="warn" role="alert">
      {text('Many entries are waiting. Reconnect and sync before adding more.', 'بہت سے اندراجات منتظر ہیں۔ مزید اندراج سے پہلے انٹرنیٹ سے جڑ کر ہم آہنگ کریں۔')}</p>}
    {!online && asOf && key === 'viewer' && <p className="sk-om-alert" data-tone="info">{text('Recent changes from other devices may be missing.', 'دوسری ڈیوائسز کی حالیہ تبدیلیاں شامل نہ ہوں۔')}</p>}
    {local?.expired && <p className="sk-om-alert" data-tone="warn">{explain('EXPIRED')}</p>}
    {check && !check.preparationAvailable && <div className="sk-om-alert" data-tone="info" aria-live="polite">
      <p>{text('Offline entry becomes available after these online operations are verified:', 'درج ذیل آن لائن کاموں کی تصدیق کے بعد آف لائن اندراج دستیاب ہوگا:')}</p>
      <ul>{check.blockers?.filter((b) => Object.hasOwn(blockerLabels, b)).map((b) => <li key={b}>{text(...blockerLabels[b])}</li>)}</ul>
    </div>}

    {facts.length > 0 && <dl className="sk-om-facts">{facts}</dl>}

    <div className="sk-om-toolbar" role="group" aria-label={text('Offline actions', 'آف لائن کارروائیاں')}>
      {installDirect && <button className="sk-btn sk-btn-primary" type="button" disabled={Boolean(busy)} onClick={() => run('install', async () => {
        try {
          const result = await api('/windows-setup/download', token());
          const url = new URL(result.url);
          if (url.protocol !== 'https:' || !['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(url.hostname) || url.username || url.password) throw new Error('Invalid installer link');
          window.location.assign(url.href);
        } catch { throw Object.assign(new Error(), { code: 'INSTALLER_UNAVAILABLE' }); }
      })}><FaDownload aria-hidden="true" />{text('Install Offline Setup', 'آف لائن سیٹ اپ انسٹال کریں')}</button>}
      {installLink && <a className="sk-btn sk-btn-primary" href={installLink} referrerPolicy="no-referrer"><FaDownload aria-hidden="true" />{text('Install Offline Setup', 'آف لائن سیٹ اپ انسٹال کریں')}</a>}

      {offlineRead && local?.passwordless && online && token() && access?.enabled && !local.enrolled &&
        <button type="button" className="sk-btn sk-btn-primary" disabled={Boolean(busy)} onClick={() => run('register', async () => {
          await offlineRead.enrollDevice(token());
          await refreshLocal(false);
          await loadDevices().catch(() => {});
        })}><FaDesktop aria-hidden="true" />{text('Register this computer', 'یہ کمپیوٹر رجسٹر کریں')}</button>}
      {local?.deviceKey && local.enrolled && !local.unlocked && <button type="button" className="sk-btn sk-btn-primary" disabled={Boolean(busy)}
        onClick={() => run('unlock', async () => { await offlineRead.unlockDevice(); await refreshLocal(false); })}><FaLockOpen aria-hidden="true" />{text('Open offline data', 'آف لائن ڈیٹا کھولیں')}</button>}
      {canPrepare && <button type="button" className="sk-btn sk-btn-primary" disabled={Boolean(busy)} onClick={prepare}>
        <FaSync aria-hidden="true" className={busy === 'prepare' ? 'sk-om-spin' : undefined} />
        {busy === 'prepare' ? text('Preparing…', 'تیاری جاری…') : key === 'ready' || key === 'restored' ? text('Refresh Offline Data', 'آف لائن ڈیٹا تازہ کریں') : text('Prepare Offline Data', 'آف لائن ڈیٹا تیار کریں')}</button>}
      {!canPrepare && !financial && online && token() && local?.enrolled && local.unlocked && <button type="button" className="sk-btn sk-btn-primary" disabled={Boolean(busy)}
        onClick={() => run('refresh', async () => { await offlineRead.refresh(token()); await refreshLocal(Boolean(snapshot)); })}>
        <FaSync aria-hidden="true" />{text('Refresh Offline Data', 'آف لائن ڈیٹا تازہ کریں')}</button>}

      {financial?.manualMode && op === 'ready' && <button type="button" className="sk-btn sk-btn-primary" disabled={Boolean(busy) || !financial.backup?.ready}
        onClick={() => writerAction('startOffline')}><FaPlay aria-hidden="true" />{text('Start Offline Mode', 'آف لائن موڈ شروع کریں')}</button>}
      {canSync && <button type="button" className="sk-btn sk-btn-sync" disabled={Boolean(busy)} onClick={() => writerAction('sync')}>
        <FaCloudUploadAlt aria-hidden="true" className={syncing ? 'sk-om-spin' : undefined} />
        {syncing ? text('Synchronizing…', 'ہم آہنگی جاری ہے…') : financial.synchronization?.lastError ? text('Retry Sync', 'ہم آہنگی دوبارہ کریں') : text('Go Online & Sync', 'آن لائن ہوں اور ہم آہنگ کریں')}</button>}
      {financial?.manualMode && op === 'verified' && (financial.online || financial.provisional) && online &&
        <button type="button" className="sk-btn sk-btn-sync" disabled={Boolean(busy)} onClick={() => writerAction('restoreOnline')}>
          <FaCheckCircle aria-hidden="true" />{text('Restore Online Mode', 'آن لائن موڈ بحال کریں')}</button>}
      {writer?.recoverExpired && ['EXPIRED_BATCH_REVIEW_REQUIRED', 'FRESH_LOGIN_REQUIRED'].includes(financial?.synchronization?.lastError) &&
        <button type="button" className="sk-btn sk-btn-primary" disabled={Boolean(busy)} onClick={() => {
          if (window.confirm(text('Review each preserved entry before posting?', 'ہر محفوظ اندراج کو پوسٹ کرنے سے پہلے جانچیں؟'))) writerAction('recoverExpired');
        }}><FaClipboardCheck aria-hidden="true" />{text('Review saved entries', 'محفوظ اندراجات کا جائزہ')}</button>}

      {financial?.manualMode && <button type="button" className="sk-btn sk-btn-ghost" aria-expanded={Boolean(conflicts)} disabled={Boolean(busy)} onClick={openReview}>
        <FaClipboardCheck aria-hidden="true" />{text('Review Records', 'ریکارڈ کا جائزہ')}{reviewCount > 0 && <span className="sk-om-count">{reviewCount}</span>}</button>}
      {owner && online && admin && <button type="button" className="sk-btn sk-btn-ghost" aria-expanded={showDevices} onClick={() => {
        setShowDevices((value) => !value);
        if (!policies) void run('devices', loadDevices);
      }}><FaUsersCog aria-hidden="true" />{text('Manage Devices', 'ڈیوائسز کا انتظام')}</button>}
      {local?.unlocked && local.ready && <button type="button" className="sk-btn sk-btn-ghost" aria-expanded={Boolean(snapshot)} disabled={Boolean(busy)}
        onClick={() => snapshot ? setSnapshot(null) : run('view', () => refreshLocal(true))}><FaEye aria-hidden="true" />{text('View Saved Data', 'محفوظ ڈیٹا دیکھیں')}</button>}
    </div>

    {offlineRead && ((!local?.unlocked && local?.enrolled && !local.deviceKey) || (online && token() && local && !local.enrolled && !local.passwordless && access?.enabled)) &&
      <form className="sk-om-panel sk-om-inline" onSubmit={(event) => {
        event.preventDefault();
        void run('unlock', async () => { if (local.enrolled) await offlineRead.unlock(passphrase); else await offlineRead.enroll(token(), passphrase); await refreshLocal(true); });
      }}>
        <label htmlFor="sk-om-pass">{local.enrolled ? text('Offline password', 'آف لائن پاس ورڈ') : text('Create an offline password', 'آف لائن پاس ورڈ بنائیں')}</label>
        <input id="sk-om-pass" className="input" type="password" autoComplete={local.enrolled ? 'current-password' : 'new-password'} value={passphrase}
          aria-describedby="sk-om-pass-hint" onChange={(event) => setPassphrase(event.target.value)} minLength={12} maxLength={128} required />
        <button className="sk-btn sk-btn-primary" disabled={Boolean(busy)}><FaLockOpen aria-hidden="true" />{local.enrolled ? text('Unlock', 'کھولیں') : text('Register this computer', 'یہ کمپیوٹر رجسٹر کریں')}</button>
        <small id="sk-om-pass-hint" className="sk-om-muted">{local.passwordless ?
          text('Enter the offline password one last time. After this, this computer opens offline data automatically.', 'آخری بار آف لائن پاس ورڈ درج کریں۔ اس کے بعد یہ کمپیوٹر آف لائن ڈیٹا خود کھولے گا۔') :
          text('At least 12 characters, different from your login password.', 'کم از کم 12 حروف، لاگ اِن پاس ورڈ سے الگ۔')}</small>
      </form>}

    {conflicts && <section className="sk-om-panel" aria-labelledby="sk-om-review" aria-live="polite">
      <h2 id="sk-om-review"><FaClipboardCheck aria-hidden="true" />{text('Records requiring review', 'جائزہ طلب ریکارڈ')}</h2>
      {conflicts.length === 0 ? <p className="sk-om-muted">{text('No records need review.', 'کسی ریکارڈ کا جائزہ درکار نہیں۔')}</p> :
        <div className="sk-om-table"><table>
          <thead><tr><th>{text('Reference', 'حوالہ')}</th><th>{text('Date', 'تاریخ')}</th><th className="sk-om-num">{text('Amount', 'رقم')}</th><th>{text('Status', 'حالت')}</th><th /></tr></thead>
          <tbody>{conflicts.map((item) => <tr key={item.commandId}>
            <td><bdi>{item.number}</bdi>{item.original && <small className="sk-om-muted"> · {text('similar to', 'ملتا جلتا')} <bdi>{item.original.number}</bdi></small>}</td>
            <td>{item.date}</td><td className="sk-om-num">{item.amount}</td>
            <td>{pick(feedback[item.code]) || pick(entryStates[item.state]) || text('Review required', 'جائزہ درکار')}
              {item.review && <small className="sk-om-muted"> · {item.review.decision === 'confirmed-distinct' ? text('Confirmed separate', 'الگ لین دین کی تصدیق') : text('Kept for investigation', 'جائزے کے لیے محفوظ')}</small>}</td>
            <td className="sk-om-end">{item.reviewAction && online && writer.reviewConflict && <button type="button" className="sk-btn sk-btn-ghost sk-btn-sm" disabled={Boolean(busy)} onClick={() => reviewConflict(item)}>
              {item.reviewAction === 'confirmed-distinct' ? text('Confirm separate', 'الگ ہونے کی تصدیق') : text('Keep for investigation', 'جائزے کے لیے محفوظ کریں')}</button>}</td>
          </tr>)}</tbody>
        </table></div>}
    </section>}

    {financial?.numberMappings?.length > 0 && <details className="sk-om-panel sk-om-more">
      <summary>{text('Final numbers assigned', 'جاری شدہ حتمی نمبر')} ({financial.numberMappings.length})</summary>
      <dl className="sk-om-rows">{financial.numberMappings.map(({ before, after }) => <div key={before}><dt><bdi>{before}</bdi></dt><dd><bdi>{after}</bdi></dd></div>)}</dl>
    </details>}

    {showDevices && owner && online && policies && <section className="sk-om-panel" aria-labelledby="sk-om-devices">
      <h2 id="sk-om-devices"><FaUsersCog aria-hidden="true" />{text('Devices', 'ڈیوائسز')}</h2>
      <DeviceManager admin={admin} token={token} policies={policies} setPolicies={setPolicies} currentDeviceId={local?.deviceId}
        busy={Boolean(busy)} action={(work) => run('device', work)} releaseWriter={provisional ? releaseWriter : undefined} />
    </section>}

    {snapshot && <section className="sk-om-panel" aria-labelledby="sk-om-saved">
      <h2 id="sk-om-saved"><FaEye aria-hidden="true" />{text('Saved data', 'محفوظ ڈیٹا')}</h2>
      <div className="sk-om-inline">
        <select className="input" aria-label={text('Available offline views', 'دستیاب آف لائن مناظر')} value={section} onChange={(event) => { setSection(event.target.value); setSearch(''); }}>
          {Object.keys(snapshot.projections).map((name) => <option key={name} value={name}>{label(name)}</option>)}
        </select>
        <input className="input" placeholder={text('Search saved records', 'محفوظ ریکارڈ تلاش کریں')} value={search} onChange={(event) => setSearch(event.target.value)} />
      </div>
      <SavedRows snapshot={snapshot} section={section} search={search} />
    </section>}

    {local?.enrolled && <details className="sk-om-panel sk-om-more">
      <summary>{text('This computer', 'یہ کمپیوٹر')}</summary>
      {isBrowserReadPilot && online && storage !== 'persistent' && typeof navigator.storage?.persist === 'function' &&
        <button type="button" className="sk-btn sk-btn-ghost sk-btn-sm" onClick={() => { void browserStorageStatus(true).then(setStorage); }}>
          {text('Keep saved data in this browser', 'اس براؤزر میں ڈیٹا محفوظ رکھیں')}</button>}
      <div className="sk-om-actions">
        {local.unlocked && <button type="button" className="sk-btn sk-btn-ghost sk-btn-sm" disabled={Boolean(busy)}
          onClick={() => run('lock', async () => { await offlineRead.lock(); await refreshLocal(false); })}><FaLock aria-hidden="true" />{text('Lock offline data', 'آف لائن ڈیٹا لاک کریں')}</button>}
        {!confirmRemove && <button type="button" className="sk-btn sk-btn-danger-soft sk-btn-sm" onClick={() => setConfirmRemove(true)}>
          <FaTrashAlt aria-hidden="true" />{text('Remove offline copy', 'آف لائن کاپی ہٹائیں')}</button>}
      </div>
      {confirmRemove && <div className="sk-om-confirm" data-tone="warn" role="alertdialog" aria-label={text('Remove offline copy', 'آف لائن کاپی ہٹائیں')}
        onKeyDown={(e) => { if (e.key === 'Escape') setConfirmRemove(false); }}>
        <p>{text('The saved viewing copy will be removed from this computer. Offline entries waiting to sync are kept and will still sync.',
          'محفوظ دیکھنے والی کاپی اس کمپیوٹر سے ہٹ جائے گی۔ ہم آہنگی کے منتظر آف لائن اندراجات محفوظ رہیں گے اور ہم آہنگ ہوں گے۔')}</p>
        <div className="sk-om-actions">
          <button type="button" className="sk-btn sk-btn-danger sk-btn-sm" autoFocus onClick={() => { setConfirmRemove(false); void run('remove', async () => { await clearOfflineRead(); await refreshLocal(false); }); }}>
            {text('Yes, remove', 'ہاں، ہٹائیں')}</button>
          <button type="button" className="sk-btn sk-btn-ghost sk-btn-sm" onClick={() => setConfirmRemove(false)}>{text('Keep', 'رہنے دیں')}</button>
        </div>
      </div>}
    </details>}

    {diagnostics && <details className="sk-om-panel sk-om-more" open>
      <summary>{text('Diagnostics', 'تکنیکی معلومات')}</summary>
      <dl className="sk-om-rows">
        {financial && <>
          <div><dt>Writer</dt><dd>{financial.message} · {financial.authorityHolder}</dd></div>
          <div><dt>Grant expires</dt><dd>{when(financial.expiresAt)}</dd></div>
          <div><dt>Last renewal</dt><dd>{when(financial.renewedAt)}</dd></div>
          <div><dt>Queue</dt><dd>{financial.queued} / {financial.queueLimit}</dd></div>
          <div><dt>Accepted · reconciled</dt><dd>{financial.accepted} · {financial.reconciled}</dd></div>
          <div><dt>Last error</dt><dd>{financial.synchronization?.lastError || '—'}</dd></div>
        </>}
        <div><dt>Device</dt><dd>{local?.deviceId || access?.deviceId || '—'}</dd></div>
        <div><dt>Problem</dt><dd>{problem || '—'}</dd></div>
        {policies?.financialAuthority && <div><dt>Authority</dt><dd>{policies.financialAuthority.state} · {policies.financialAuthority.holder?.deviceId ?? '—'} · {when(policies.financialAuthority.holder?.expiresAt)}</dd></div>}
      </dl>
    </details>}
  </main>;
  return standalone ? <div className="sk-om-scroll">{page}</div> : page;
}

function SavedRows({ snapshot, section, search }) {
  const rows = useMemo(() => {
    const value = snapshot?.projections?.[section];
    if (!Array.isArray(value)) return value ? Object.entries(value).map(([name, quantity]) => ({ name: label(name), quantity })) : [];
    const query = search.trim().toLocaleLowerCase();
    return query ? value.filter((row) => [row.name, row.reference, row.unit].some((item) => item?.toLocaleLowerCase().includes(query))) : value;
  }, [search, section, snapshot]);
  return <>
    {rows.length ? <DataTable rows={rows} /> : <p className="sk-om-muted">{text('No matching records in this offline copy.', 'اس آف لائن کاپی میں کوئی متعلقہ ریکارڈ نہیں۔')}</p>}
    <p className="sk-om-muted">{text('Creating, editing and deleting from this view need the internet.', 'اس منظر سے بنانے، ترمیم اور حذف کے لیے انٹرنیٹ درکار ہے۔')}</p>
  </>;
}
