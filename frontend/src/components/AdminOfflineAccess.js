import { useCallback, useEffect, useRef, useState } from 'react';
import { FiRefreshCw, FiSearch } from 'react-icons/fi';
import { adminRequest, AdminDialog, AdminStatus, dateTime, tr } from './AdminConsole';

const filters = [['all', 'All', 'تمام'], ['enabled', 'On', 'آن'], ['disabled', 'Off', 'آف']];

export default function AdminOfflineAccess() {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(null);
  const [notice, setNotice] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const request = useRef();
  const reloadLatest = useRef();

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const params = new URLSearchParams({ q: query.trim(), status, page: String(page), size: '20' });
      const result = await adminRequest('auth/admin/offline-entitlements?' + params, { signal: controller.signal });
      if (!controller.signal.aborted) setData(result);
    } catch (error) {
      if (!controller.signal.aborted) setNotice({ error: true, message: error.message });
    } finally { if (!controller.signal.aborted) setLoading(false); }
  }, [query, status, page]);

  useEffect(() => { reloadLatest.current = load; }, [load]);

  useEffect(() => {
    const timer = setTimeout(load, query ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, query]);
  useEffect(() => () => request.current?.abort(), []);

  async function apply(row, enabled) {
    setConfirm(null);
    setSaving(row.id);
    setNotice(null);
    try {
      const result = await adminRequest(`auth/admin/users/${row.id}/offline-entitlement`, { method: 'PUT', body: { enabled, version: row.version } });
      setData((current) => {
        const previous = current?.rows.find((item) => item.id === row.id);
        if (!previous || previous.version !== row.version) return current;
        const delta = Number(result.enabled) - Number(previous.enabled);
        return { ...current, counts: { ...current.counts,
          enabled: current.counts.enabled + delta, disabled: current.counts.disabled - delta },
        rows: current.rows.map((item) => item === previous
          ? { ...item, enabled: result.enabled, version: result.version, changedAt: result.changedAt, legacy: false } : item) };
      });
      setNotice({ message: enabled ? tr(`Offline turned on for ${row.business}.`, `${row.business} کے لیے آف لائن آن ہو گیا۔`) :
        tr(`Offline turned off for ${row.business}.`, `${row.business} کے لیے آف لائن بند ہو گیا۔`) });
      await reloadLatest.current();
    } catch (error) {
      setNotice({ error: true, message: error.status === 409 ? tr('This business was changed elsewhere. The list has been refreshed.', 'یہ کاروبار کہیں اور تبدیل ہوا۔ فہرست تازہ کر دی گئی ہے۔') : error.message });
      void reloadLatest.current();
    } finally { setSaving(null); }
  }
  const toggle = (row) => row.enabled ? setConfirm(row) : apply(row, true);
  const counts = data?.counts;

  return <section className="sk-admin-panel sk-offline-access fill" aria-busy={loading}>
    <div className="sk-admin-panel-header">
      <div>
        <h2>{tr('Offline access', 'آف لائن سہولت')}</h2>
        {counts && <p className="sk-offline-summary">{tr(`${counts.enabled} on · ${counts.disabled} off`, `${counts.enabled} آن · ${counts.disabled} آف`)}</p>}
      </div>
      <button type="button" className="sk-admin-button compact" onClick={() => void load()} disabled={loading}>
        <FiRefreshCw aria-hidden="true" className={loading ? 'sk-spin' : undefined} />{tr('Refresh', 'تازہ کریں')}</button>
    </div>
    <div className="sk-offline-toolbar">
      <label className="sk-offline-search"><FiSearch aria-hidden="true" />
        <input type="search" value={query} placeholder={tr('Search business, owner or email', 'کاروبار، مالک یا ای میل تلاش کریں')}
          aria-label={tr('Search businesses', 'کاروبار تلاش کریں')} onChange={(event) => { setQuery(event.target.value); setPage(1); }} /></label>
      <div className="sk-segmented" role="group" aria-label={tr('Filter', 'فلٹر')}>
        {filters.map(([key, en, ur]) => <button key={key} type="button" aria-pressed={status === key} onClick={() => { setStatus(key); setPage(1); }}>
          {tr(en, ur)}{counts && <span>{counts[key]}</span>}</button>)}
      </div>
    </div>
    {notice && <p role={notice.error ? 'alert' : 'status'} className={'sk-admin-alert ' + (notice.error ? 'danger' : 'success')}>{notice.message}</p>}
    {data?.host?.killSwitch && <p role="alert" className="sk-admin-alert danger">{tr('The emergency offline switch is active. No business can use Offline now, whatever its setting below.', 'ہنگامی آف لائن سوئچ فعال ہے۔ نیچے کی سیٹنگ جو بھی ہو، اس وقت کوئی کاروبار آف لائن استعمال نہیں کر سکتا۔')}</p>}
    {data?.host && !data.host.ready && !data.host.killSwitch && <p role="alert" className="sk-admin-alert warning">{tr('Offline is not active on the server yet. Settings below take effect once the server is verified for offline use.', 'سرور پر آف لائن ابھی فعال نہیں۔ نیچے کی سیٹنگز سرور کی تصدیق کے بعد لاگو ہوں گی۔')}</p>}
    <ul className="sk-offline-list" aria-label={tr('Businesses', 'کاروبار')}>
      {data?.rows.map((row) => <li key={row.id} className={row.enabled && row.effective !== false ? 'on' : undefined}>
        <div className="sk-offline-identity">
          <strong>{row.business || '—'}</strong>
          <span><bdi>{row.owner}</bdi>{row.owner && ' · '}<bdi>{row.email}</bdi></span>
        </div>
        <div className="sk-offline-meta">
          {row.reconciling && <AdminStatus tone="warning">{tr('Sync pending', 'ہم آہنگی باقی')}</AdminStatus>}
          <small>{row.devices} {tr('devices', 'ڈیوائسز')}</small>
          {row.changedAt && <small>{dateTime(row.changedAt)}</small>}
        </div>
        <button type="button" role="switch" aria-checked={row.enabled} className="sk-switch" disabled={saving === row.id}
          aria-label={tr(`Offline for ${row.business}`, `${row.business} کے لیے آف لائن`)} onClick={() => toggle(row)}>
          <span className="sk-switch-track"><span className="sk-switch-thumb" /></span>
          <span className="sk-switch-label">{saving === row.id ? tr('Saving…', 'محفوظ…') : row.enabled ? (row.effective === false ? tr('On · suspended', 'آن · معطل') : tr('On', 'آن')) : tr('Off', 'آف')}</span>
        </button>
      </li>)}
      {data && !data.rows.length && <li className="sk-offline-empty" role="status">{tr('No businesses found.', 'کوئی کاروبار نہیں ملا۔')}</li>}
      {!data && loading && <li className="sk-offline-empty" role="status">{tr('Loading…', 'لوڈ ہو رہا ہے…')}</li>}
    </ul>
    {data && data.pages > 1 && <div className="sk-admin-pagination">
      <span>{tr(`Page ${data.page} of ${data.pages}`, `صفحہ ${data.page} از ${data.pages}`)}</span>
      <div className="sk-admin-actions">
        <button type="button" className="sk-admin-button compact" disabled={data.page <= 1 || loading} onClick={() => setPage(data.page - 1)}>{tr('Previous', 'پچھلا')}</button>
        <button type="button" className="sk-admin-button compact" disabled={data.page >= data.pages || loading} onClick={() => setPage(data.page + 1)}>{tr('Next', 'اگلا')}</button>
      </div>
    </div>}
    {confirm && <AdminDialog title={tr('Turn offline off?', 'آف لائن بند کریں؟')} context={[confirm.business, confirm.email].join(' · ')} onClose={() => setConfirm(null)}
      footer={<><button type="button" className="sk-admin-button" onClick={() => setConfirm(null)}>{tr('Cancel', 'منسوخ')}</button>
        <button type="button" className="sk-admin-button danger" onClick={() => apply(confirm, false)}>{tr('Turn off', 'بند کریں')}</button></>}>
      <p>{tr('New offline work will stop. Entries already made offline will still sync.', 'نیا آف لائن کام رک جائے گا۔ پہلے سے کیے گئے آف لائن اندراجات پھر بھی ہم آہنگ ہوں گے۔')}</p>
    </AdminDialog>}
  </section>;
}
