import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { FiBell, FiPlus, FiRefreshCw } from 'react-icons/fi';
import AdminUserDeletion from '../components/AdminUserDeletion';
import AdminDeletionHistory from '../components/AdminDeletionHistory';
import AdminOfflineAccess from '../components/AdminOfflineAccess';
import { accountName, adminRequest, AdminDialog, AdminShell, AdminStatus, dateTime, tr } from '../components/AdminConsole';

const size = 8;
const owner = (user) => user.accountRole !== 'staff' && user.role !== 'admin';
const views = ['overview', 'accounts', 'devices', 'packages'];
const modules = { trading: ['Trading', 'ٹریڈنگ'], travel: ['Travel', 'ٹریول'], weaving: ['Weaving', 'ویونگ'], installments: ['Installments', 'اقساط'] };


export default function AdminDevices() {
  let admin = false;
  try { admin = JSON.parse(localStorage.getItem('user'))?.role === 'admin'; } catch { /* Invalid session. */ }
  return admin ? <Directory /> : <Navigate to="/dashboard" replace />;
}

function Directory() {
  const [params, setParams] = useSearchParams();
  const section = views.includes(params.get('view')) ? params.get('view') : 'overview';
  const [users, setUsers] = useState(null);
  const [summary, setSummary] = useState(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [role, setRole] = useState('all');
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState(() => ['notifications', 'history'].includes(params.get('view')) ? { type: params.get('view') } : null);
  const close = () => setDialog(null);
  const reload = useCallback(async (signal) => {
    const [directory, offline] = await Promise.allSettled([
      adminRequest('auth/admin/users', { signal }), adminRequest('auth/admin/offline-summary', { signal }),
    ]);
    if (signal?.aborted) return;
    if (directory.status === 'fulfilled' && Array.isArray(directory.value)) setUsers(directory.value.filter((user) => user.role !== 'admin'));
    else setNotice({ error: true, message: directory.reason?.message || tr('The user directory is unavailable.', 'صارفین کی فہرست دستیاب نہیں۔') });
    setSummary(offline.status === 'fulfilled' && Array.isArray(offline.value?.packages) && Array.isArray(offline.value?.devices) ? offline.value : null);
  }, []);
  useEffect(() => {
    const request = new AbortController();
    void reload(request.signal);
    return () => request.abort();
  }, [reload]);

  const packageById = new Map((summary?.packages || []).map((item) => [item.id, item]));
  const devicesById = new Map((summary?.devices || []).map((item) => [item.id, item]));
  const q = search.trim().toLowerCase();
  const matches = (users || []).filter((user) =>
    [accountName(user), user.name, user.email].some((value) => String(value || '').toLowerCase().includes(q)) &&
    (filter === 'all' || user.isActive === (filter === 'active')) &&
    (role === 'all' || owner(user) === (role === 'owner')) &&
    (section !== 'devices' || devicesById.get(user._id)?.count));
  const pages = Math.max(1, Math.ceil(matches.length / size));
  const current = Math.min(page, pages);
  const start = (current - 1) * size;
  const stats = [
    summary ? [tr('Total accounts', 'کل اکاؤنٹس'), summary.businesses + summary.staff] : [tr('Managed accounts', 'زیر انتظام اکاؤنٹس'), users?.length],
    [tr('Active listed accounts', 'فہرست میں فعال اکاؤنٹس'), users?.filter(({ isActive }) => isActive === true).length],
    [tr('Blocked listed accounts', 'فہرست میں بند اکاؤنٹس'), users?.filter(({ isActive }) => isActive === false).length],
    [tr('Business owners', 'کاروباری مالکان'), summary?.businesses ?? users?.filter(owner).length],
    [tr('Staff accounts', 'عملے کے اکاؤنٹس'), summary?.staff],
    [tr('Offline-enabled businesses', 'آف لائن فعال کاروبار'), summary?.packages.filter(({ state }) => state === 'active').length],
    [tr('Registered offline devices', 'رجسٹرڈ آف لائن ڈیوائسز'), summary?.devices.reduce((sum, { count }) => sum + count, 0)],
    [tr('Recently connected devices', 'حال ہی میں منسلک ڈیوائسز'), summary?.devices.reduce((sum, { recent }) => sum + recent, 0)],
  ];
  const headings = [tr('Account', 'اکاؤنٹ'), tr('Email', 'ای میل'), tr('Role & modules', 'کردار اور ماڈیولز'), tr('Status', 'حالت'),
    tr('Offline entitlement', 'آف لائن اجازت'), tr('Devices', 'ڈیوائسز'), tr('Actions', 'کارروائی')];
  const selection = (key) => {
    if (['history', 'notifications'].includes(key)) setDialog({ type: key });
    else { setParams(key === 'overview' ? {} : { view: key }); setPage(1); }
  };
  const confirmation = dialog?.user?.isActive ? tr('Block account', 'اکاؤنٹ بند کریں') : tr('Unblock account', 'اکاؤنٹ کھولیں');
  async function confirm() {
    const { user } = dialog;
    setBusy(true);
    try {
      await adminRequest('auth/' + (user.isActive ? 'deactivate-device' : 'activate-device'), { method: 'POST', body: { userId: user._id } });
      setNotice({ message: tr('Account status updated.', 'اکاؤنٹ کی حالت تبدیل ہو گئی۔') });
      close();
      await reload();
    } catch (error) { setDialog((value) => ({ ...value, error: error.message })); }
    finally { setBusy(false); }
  }

  return <AdminShell section={section} onSelect={selection}>
    <header className="sk-admin-heading">
      <div><h1>{tr('Administration', 'انتظامیہ')}</h1></div>
      <div className="sk-admin-actions"><button type="button" className="sk-admin-button" onClick={() => selection('notifications')}><FiBell aria-hidden="true" />{tr('Send notification', 'اطلاع بھیجیں')}</button>
        <Link className="sk-admin-button primary" to="/admin/invite"><FiPlus aria-hidden="true" />{tr('Invite user', 'دعوت دیں')}</Link></div>
    </header>
    {notice && <p role={notice.error ? 'alert' : 'status'} className={'sk-admin-alert ' + (notice.error ? 'danger' : 'success')}>{notice.message}</p>}
    {section === 'overview' && <section className="sk-admin-metrics" aria-label={tr('Overview', 'جائزہ')}>
      {stats.map(([label, value]) => <div key={label} className="sk-admin-metric"><small>{label}</small><strong>{value ?? '—'}</strong></div>)}
    </section>}
    {section === 'packages' ? <AdminOfflineAccess /> : <section className="sk-admin-panel">
      <div className="sk-admin-panel-header"><h2>{section === 'devices' ? tr('Registered devices', 'رجسٹرڈ ڈیوائسز') : tr('Users & businesses', 'صارفین اور کاروبار')}</h2>
        <button type="button" className="sk-admin-button compact" onClick={() => void reload()}><FiRefreshCw aria-hidden="true" />{tr('Refresh', 'تازہ کریں')}</button></div>
      
      <div className="sk-admin-filters">
        <label className="sk-admin-field search">{tr('Search', 'تلاش')}<input className="sk-admin-input" type="search" placeholder={tr('Search name or email', 'نام یا ای میل تلاش کریں')} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} /></label>
        <label className="sk-admin-field">{tr('Account status', 'اکاؤنٹ کی حالت')}<select className="sk-admin-input" value={filter} onChange={(event) => { setFilter(event.target.value); setPage(1); }}>
          <option value="all">{tr('All statuses', 'تمام حالتیں')}</option><option value="active">{tr('Active', 'فعال')}</option><option value="blocked">{tr('Blocked', 'بند')}</option></select></label>
        <label className="sk-admin-field">{tr('Account role', 'اکاؤنٹ کا کردار')}<select className="sk-admin-input" value={role} onChange={(event) => { setRole(event.target.value); setPage(1); }}>
          <option value="all">{tr('All roles', 'تمام کردار')}</option><option value="owner">{tr('Owners', 'مالکان')}</option><option value="staff">{tr('Staff', 'عملہ')}</option></select></label>
      </div>
      <div className="sk-admin-scroll" role="region" tabIndex={0} aria-label={tr('Account table', 'اکاؤنٹس کی جدول')}>
        <table className="sk-admin-table"><thead><tr>{headings.map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>
          {matches.slice(start, start + size).map((user) => {
            const isOwner = owner(user);
            const offline = isOwner && summary ? packageById.get(user._id) || { enabled: false } : null;
            const registered = devicesById.get(user._id);
            const moduleList = Object.entries(modules).filter(([key]) => Array.isArray(user.enabledModules) ? user.enabledModules.includes(key) : user.enabledModules?.[key] === true).map(([, label]) => tr(...label));
            const pick = (type) => () => setDialog({ user, type });
            return <tr key={user._id} className={dialog?.user?._id === user._id ? 'selected' : undefined}>
              <td data-label={headings[0]}><strong>{accountName(user)}</strong>{user.businessName && user.name !== user.businessName && <small>{user.name}</small>}</td>
              <td data-label={headings[1]} className="account-email"><bdi>{user.email}</bdi></td>
              <td data-label={headings[2]}>{isOwner ? tr('Owner', 'مالک') : tr('Staff', 'عملہ')}<small>{moduleList.join(' · ') || '—'}</small></td>
              <td data-label={headings[3]}><AdminStatus tone={user.deletionPending ? 'warning' : user.isActive ? 'success' : 'danger'}>
                {user.deletionPending ? tr('Deletion pending', 'حذف زیر التوا') : user.isActive ? tr('Active', 'فعال') : tr('Blocked', 'بند')}</AdminStatus></td>
              <td data-label={headings[4]}>{offline ? <AdminStatus tone={offline.state === 'active' ? 'success' : 'neutral'}>
                {offline.state === 'active' ? tr('On', 'آن') : tr('Off', 'آف')}</AdminStatus> : '—'}</td>
              <td data-label={headings[5]}>{Number.isInteger(user.deviceCount) && <small>{user.deviceCount} {tr('online installations', 'آن لائن تنصیبات')}</small>}
                {summary && isOwner && <small>{registered?.count ?? 0} {tr('offline devices', 'آف لائن ڈیوائسز')}</small>}
                {user.lastLogin && <small>{dateTime(user.lastLogin)}</small>}</td>
              <td data-label={headings[6]} className="cell-actions"><div className="sk-admin-actions">

                <button type="button" className="sk-admin-button compact" disabled={user.deletionPending} onClick={pick('account')}>{user.isActive ? tr('Block account', 'اکاؤنٹ بند کریں') : tr('Unblock account', 'اکاؤنٹ کھولیں')}</button>
                {!user.isActive && user.role === 'staff' && <button type="button" className="sk-admin-button compact danger" onClick={pick('delete')}>{tr('Delete permanently', 'مستقل حذف کریں')}</button>}
              </div></td>
            </tr>;
          })}
          {!matches.length && <tr><td colSpan={headings.length} role="status">{!users && !notice ? tr('Loading accounts…', 'اکاؤنٹس کھل رہے ہیں…') : tr('No accounts match these filters.', 'ان فلٹرز سے کوئی اکاؤنٹ نہیں ملا۔')}</td></tr>}
        </tbody></table>
      </div>
      <div className="sk-admin-pagination"><span>{matches.length ? [start + 1, '–', Math.min(start + size, matches.length), ' / ', matches.length].join('') : '0'}</span><div className="sk-admin-actions">
        <button type="button" className="sk-admin-button compact" disabled={current <= 1} onClick={() => setPage(current - 1)}>{tr('Previous', 'پچھلا')}</button>
        <button type="button" className="sk-admin-button compact" disabled={current >= pages} onClick={() => setPage(current + 1)}>{tr('Next', 'اگلا')}</button>
      </div></div>
    </section>}
    {dialog?.type === 'account' && <AdminDialog title={confirmation} context={[accountName(dialog.user), dialog.user.email].join(' · ')} busy={busy} onClose={close}
      footer={<><button type="button" className="sk-admin-button" disabled={busy} onClick={close}>{tr('Cancel', 'منسوخ کریں')}</button>
        <button type="button" className="sk-admin-button danger" disabled={busy} onClick={confirm}>{confirmation}</button></>}>
      <p>{tr('This changes the account’s online sign-in access.', 'اس سے اکاؤنٹ کی آن لائن سائن اِن رسائی بدل جائے گی۔')}</p>
      {dialog.error && <p role="alert" className="sk-admin-alert danger">{dialog.error}</p>}
    </AdminDialog>}
    {dialog?.type === 'delete' && <AdminUserDeletion userId={dialog.user._id} onClose={close} onStatusChange={reload} />}
    {dialog?.type === 'history' && <AdminDeletionHistory onClose={close} />}
    {dialog?.type === 'notifications' && <NotificationComposer users={users || []} onClose={close} onSent={() => { close(); setNotice({ message: tr('Notification sent.', 'اطلاع بھیج دی گئی۔') }); }} />}
  </AdminShell>;
}

function NotificationComposer({ users, onClose, onSent }) {
  const [recipient, setRecipient] = useState('all');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function send() {
    setBusy(true);
    setError('');
    try {
      await adminRequest('notifications/send', { method: 'POST', body: { message: message.trim(), ...(recipient !== 'all' && { userId: recipient }) } });
      onSent();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <AdminDialog title={tr('Send notification', 'اطلاع بھیجیں')} onClose={onClose} busy={busy} footer={<>
    <button type="button" className="sk-admin-button" disabled={busy} onClick={onClose}>{tr('Cancel', 'منسوخ کریں')}</button>
    <button type="button" className="sk-admin-button primary" disabled={busy || !message.trim()} onClick={send}>{tr('Send', 'بھیجیں')}</button>
  </>}>
    <label className="sk-admin-field">{tr('Recipient', 'وصول کنندہ')}<select className="sk-admin-input" value={recipient} onChange={(event) => setRecipient(event.target.value)}>
      <option value="all">{tr('All users', 'تمام صارفین')}</option>{users.map((user) => <option key={user._id} value={user._id}>{accountName(user)} · {user.email}</option>)}
    </select></label>
    <label className="sk-admin-field">{tr('Message', 'پیغام')}<textarea className="sk-admin-input" rows={5} value={message} onChange={(event) => setMessage(event.target.value)} /></label>
    {error && <p role="alert" className="sk-admin-alert danger">{error}</p>}
  </AdminDialog>;
}
