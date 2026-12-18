import { useEffect, useState } from 'react';
import { adminRequest, AdminDialog, AdminStatus, dateTime, money, tr } from './AdminConsole';

const initial = { enabled: false, suspendWriting: false, charge: '0', startsOn: '', expiresOn: '',
  paymentStatus: 'unpaid', paymentMethod: 'none', reference: '' };
const payments = { unpaid: ['Unpaid', 'بلا ادائیگی'], pending: ['Pending', 'زیر التوا'], paid: ['Paid', 'ادا شدہ'] };
const methods = { none: ['None', 'کوئی نہیں'], cash: ['Cash', 'نقد'], bank: ['Bank', 'بینک'],
  online: ['Online', 'آن لائن'], cheque: ['Cheque', 'چیک'], manual: ['Manual', 'دستی'] };
const authorityStates = { cloud: ['Online', 'آن لائن'], active: ['Offline writer active', 'آف لائن اختیار فعال'],
  preparing: ['Preparing', 'تیاری جاری'], frozen: ['Frozen', 'اندراج بند'], drain_pending: ['Reconciling', 'حساب مل رہا ہے'],
  surrender_pending: ['Awaiting online restoration', 'آن لائن بحالی کا انتظار'], transferred: ['Online restored', 'آن لائن بحال'],
  recovery_required: ['Recovery required', 'بحالی درکار'] };
const display = (map, value) => map[value] ? tr(...map[value]) : value || '—';
const valuesOf = ({ settings }, enable) => ({ ...initial,
  ...(settings && Object.fromEntries(Object.keys(initial).filter((key) => key !== 'charge').map((key) => [key, settings[key] ?? initial[key]]))),
  charge: settings ? String(settings.chargePaisa / 100) : '0', ...(enable && { enabled: true }),
});

export default function AdminOfflinePackage({ userId, enable, onClose, onChange }) {
  const [record, setRecord] = useState(null);
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState(null);
  const [disable, setDisable] = useState(false);
  const path = 'auth/admin/users/' + userId + '/offline-package';

  useEffect(() => {
    const controller = new AbortController();
    adminRequest(path, { signal: controller.signal }).then((data) => {
      setRecord(data); setForm(valuesOf(data, enable));
    }).catch((error) => { if (!controller.signal.aborted) setMessage({ error: true, content: error.message }); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [path, enable]);

  const field = (name) => (event) => setForm((current) => ({ ...current, [name]: event.target.type === 'checkbox' ? event.target.checked : event.target.value }));
  const validCharge = /^\d+(?:\.\d{1,2})?$/.test(form.charge) && Number(form.charge) <= 100000000;
  const validDates = Boolean(form.startsOn && form.expiresOn && form.startsOn <= form.expiresOn);
  const validPayment = form.paymentStatus !== 'paid' || form.paymentMethod !== 'none';
  async function save() {
    if (!record || !(disable || (validCharge && validDates && validPayment))) return;
    setBusy(true);
    setMessage(null);
    const { charge, ...values } = form;
    try {
      const settings = disable ? { ...record.settings, enabled: false } : { ...values, chargePaisa: Math.round(Number(charge) * 100) };
      const result = await adminRequest(path, { method: 'PUT', body: { ...settings, version: record.version } });
      setRecord(result);
      setForm(valuesOf(result));
      setDisable(false);
      setMessage({ content: tr('Package saved.', 'پیکیج محفوظ ہو گیا۔') });
      onChange?.();
    } catch (error) { setMessage({ error: true, content: error.message }); }
    finally { setBusy(false); }
  }
  function renew() {
    setDisable(false);
    setForm((current) => ({ ...current, enabled: true, startsOn: '', expiresOn: '', paymentStatus: 'pending', paymentMethod: 'none', reference: '' }));
    setMessage({ content: tr('Enter the new dates and payment details, then save.', 'نئی تاریخیں اور ادائیگی درج کر کے محفوظ کریں۔') });
  }

  const devices = record?.devices || [];
  const name = (id) => {
    if (!id) return '—';
    const result = devices.find(({ _id }) => _id === id);
    return result ? [result.deviceName, result.offlineRead?.number && '#' + result.offlineRead.number].filter(Boolean).join(' · ') : id;
  };
  return <AdminDialog title={enable ? tr('Enable Offline', 'آف لائن فعال کریں') : tr('Manage Offline Package', 'آف لائن پیکیج کا انتظام')}
    context={record && [record.business.name, record.business.email].join(' · ')} wide busy={busy} onClose={onClose}
    footer={<>
      <button type="button" className="sk-admin-button" disabled={busy} onClick={disable ? () => setDisable(false) : onClose}>{tr('Cancel', 'منسوخ کریں')}</button>
      {record?.settings && !disable && <button type="button" className="sk-admin-button" disabled={busy} onClick={renew}>{tr('Renew package', 'پیکیج کی تجدید')}</button>}
      {record?.settings?.enabled && !disable && <button type="button" className="sk-admin-button danger" disabled={busy} onClick={() => setDisable(true)}>{tr('Disable Offline', 'آف لائن بند کریں')}</button>}
      <button type="button" className={'sk-admin-button ' + (disable ? 'danger' : 'primary')} disabled={busy || !record || !(disable || (validCharge && validDates && validPayment))} onClick={save}>
        {disable ? tr('Confirm disable', 'بند کرنے کی تصدیق') : tr('Save package', 'پیکیج محفوظ کریں')}</button>
    </>}>
    {message && <p role={message.error ? 'alert' : 'status'} className={'sk-admin-alert ' + (message.error ? 'danger' : 'success')}>{message.content}</p>}
    {!record && busy && <p role="status">{tr('Loading package…', 'پیکیج کھل رہا ہے…')}</p>}
    {record && <>
      <dl className="sk-admin-details">
        <div><dt>{tr('Entitlement', 'اجازت')}</dt><dd><AdminStatus tone={record.access?.read ? 'success' : 'neutral'}>{record.settings?.enabled ? tr('Offline Enabled', 'آف لائن فعال') : tr('Offline Disabled', 'آف لائن بند')}</AdminStatus></dd></div>
        <div><dt>{tr('Financial authority', 'مالی اختیار')}</dt><dd>{display(authorityStates, record.authority?.state)}</dd></div>
        <div><dt>{tr('Preferred computer', 'ترجیحی کمپیوٹر')}</dt><dd>{name(record.business.preferredOfflineDevice)}</dd></div>
        <div><dt>{tr('Current writer', 'موجودہ مالی ڈیوائس')}</dt><dd>{name(record.authority?.deviceId)}</dd></div>
      </dl>
      {disable ? <p className="sk-admin-alert danger">{tr('Disabling offline access preserves existing online access and authorized recovery. A disconnected device receives the change when it connects.',
        'آف لائن اجازت بند کرنے سے آن لائن رسائی اور مجاز بحالی برقرار رہتی ہے۔ ڈیوائس دوبارہ جڑنے پر تبدیلی وصول کرے گی۔')}</p> :
        <fieldset disabled={busy} className="sk-admin-stack">
          <div className="sk-admin-actions">
            <label className="sk-admin-check"><input type="checkbox" checked={form.enabled} onChange={field('enabled')} />{tr('Enable offline access', 'آف لائن رسائی فعال کریں')}</label>
            <label className="sk-admin-check"><input type="checkbox" checked={form.suspendWriting} onChange={field('suspendWriting')} />{tr('Suspend financial writing', 'مالی اندراج معطل کریں')}</label>
          </div>
          <div className="sk-admin-grid">
            <label className="sk-admin-field">{tr('Package charge (PKR)', 'پیکیج کی رقم (روپے)')}<input className="sk-admin-input" inputMode="decimal" value={form.charge} aria-invalid={!validCharge} onChange={field('charge')} /></label>
            <label className="sk-admin-field">{tr('Payment status', 'ادائیگی کی حالت')}<select className="sk-admin-input" value={form.paymentStatus} onChange={field('paymentStatus')}>
              {Object.keys(payments).map((key) => <option key={key} value={key}>{display(payments, key)}</option>)}</select></label>
            <label className="sk-admin-field">{tr('Activation date', 'شروع ہونے کی تاریخ')}<input type="date" className="sk-admin-input" value={form.startsOn} onChange={field('startsOn')} /></label>
            <label className="sk-admin-field">{tr('Expiry date', 'ختم ہونے کی تاریخ')}<input type="date" className="sk-admin-input" min={form.startsOn || undefined} value={form.expiresOn} onChange={field('expiresOn')} /></label>
            <label className="sk-admin-field">{tr('Payment method', 'ادائیگی کا طریقہ')}<select className="sk-admin-input" value={form.paymentMethod} onChange={field('paymentMethod')}>
              {Object.keys(methods).map((key) => <option key={key} value={key}>{display(methods, key)}</option>)}</select></label>
            <label className="sk-admin-field">{tr('Payment reference', 'ادائیگی کا حوالہ')}<input className="sk-admin-input" maxLength={120} value={form.reference} onChange={field('reference')} /></label>
          </div>
          {!validPayment && <p className="sk-admin-errors">{tr('Choose a payment method for a paid package.', 'ادا شدہ پیکیج کے لیے ادائیگی کا طریقہ منتخب کریں۔')}</p>}
        </fieldset>}
      {devices.length > 0 && <details><summary>{tr('Device details', 'ڈیوائس کی تفصیل')}</summary><div className="sk-admin-stack">
        {devices.map((device) => <article key={device._id} className="sk-admin-panel"><h3>{name(device._id)}</h3>
          <p>{device.offlineRead.platform === 'windows' ? 'Windows' : tr('Web App', 'ویب ایپ')} · {device.offlineRead.status}</p>
          <p>{tr('Last authenticated connection', 'آخری تصدیق شدہ رابطہ')} · {dateTime(device.offlineRead.lastSeen)}</p>
          <p>{tr('Last verified sync', 'آخری تصدیق شدہ ہم آہنگی')} · {dateTime(device.offlineRead.lastSuccessfulSync)}</p>
        </article>)}</div></details>}
      {(record.history || []).length > 0 && <details><summary>{tr('Payment and entitlement history', 'ادائیگی اور اجازت کی تاریخ')}</summary><div className="sk-admin-stack">
        {[...record.history].reverse().map((event) => <article key={event.version} className="sk-admin-panel">
          <strong>{money(event.chargePaisa)} · {display(payments, event.paymentStatus)} · {display(methods, event.paymentMethod)}</strong>
          <p>{dateTime(event.at)} · {event.startsOn} → {event.expiresOn} · {event.enabled ? tr('Enabled', 'فعال') : tr('Disabled', 'بند')}</p>
          {event.reference && <p>{event.reference}</p>}
        </article>)}</div></details>}
    </>}
  </AdminDialog>;
}
