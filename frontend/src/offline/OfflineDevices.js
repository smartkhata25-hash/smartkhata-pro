import React, { useState } from 'react';
import { FaCheck, FaDesktop, FaGlobe, FaPen, FaStar, FaTrashAlt, FaUserShield } from 'react-icons/fa';
import { text, when, explain } from './offlineText';

// Device management and the saved-data table for the Offline page. Every destructive action keeps its confirmation.
const names = {
  products: ['Products', 'اشیا'], catalog: ['Product catalogue', 'اشیا کی فہرست'], stock: ['Stock quantities', 'اسٹاک کی مقدار'],
  purchaseRates: ['Purchase rates', 'خریداری کے نرخ'], customers: ['Customers', 'گاہک'], suppliers: ['Suppliers', 'سپلائرز'],
  customerContacts: ['Customer contacts', 'گاہکوں کی رابطہ تفصیلات'], supplierContacts: ['Supplier contacts', 'سپلائرز کی رابطہ تفصیلات'],
  customerLedger: ['Customer ledgers', 'گاہکوں کے کھاتے'], supplierLedger: ['Supplier ledgers', 'سپلائرز کے کھاتے'],
  sales: ['Sales invoices', 'فروخت کے بل'], purchases: ['Purchase invoices', 'خریداری کے بل'],
  receipts: ['Receipts', 'وصولیاں'], payments: ['Payments', 'ادائیگیاں'], cash: ['Cash balances', 'نقد بیلنس'],
  bank: ['Bank balances', 'بینک بیلنس'], accountLedger: ['Account ledger details', 'اکاؤنٹ کے کھاتے'],
  receivables: ['Receivables', 'قابل وصول رقوم'], payables: ['Payables', 'قابل ادائیگی رقوم'], summaries: ['Available summary', 'دستیاب خلاصہ'],
  parties: ['Parties', 'پارٹیاں'], partyContacts: ['Party contacts', 'پارٹیوں کی رابطہ تفصیلات'],
  partyLedger: ['Party ledgers', 'پارٹیوں کے کھاتے'], partyBalances: ['Party balances (receivable + / payable −)', 'پارٹیوں کے بیلنس (قابل وصول + / قابل ادائیگی −)'],
  role: ['Role', 'کردار'],
  expenses: ['Recent expense records', 'حالیہ اخراجات'], assets: ['Active business assets', 'فعال کاروباری اثاثے'],
  registeredValue: ['Recorded register value', 'رجسٹر میں درج قدر'],
  name: ['Name', 'نام'], id: ['ID', 'شناخت'], productId: ['Product ID', 'شے کی شناخت'], unit: ['Unit', 'اکائی'],
  quantity: ['Quantity', 'مقدار'], sellingRate: ['Selling rate', 'فروخت کا نرخ'], purchaseRate: ['Purchase rate', 'خریداری کا نرخ'],
  phone: ['Phone', 'فون'], email: ['Email', 'ای میل'], address: ['Address', 'پتہ'], reference: ['Reference', 'حوالہ'],
  date: ['Date', 'تاریخ'], status: ['Status', 'حالت'], total: ['Total', 'کل رقم'], paid: ['Paid', 'ادا شدہ'],
  amount: ['Amount', 'رقم'], opening: ['Carried-forward balance', 'سابقہ بیلنس'], closing: ['Closing balance', 'اختتامی بیلنس'],
  balance: ['Balance', 'بیلنس'], rows: ['Ledger entries', 'کھاتے کی تفصیلات'], items: ['Items', 'اشیا'],
  side: ['Debit / credit', 'ڈیبٹ / کریڈٹ'], kind: ['Type', 'قسم'],
};
export const label = (name) => names[name] ? text(...names[name]) : name;

export function DataTable({ rows, nested = false }) {
  const columns = [...new Set(rows.flatMap(Object.keys))].filter((key) => !['id', 'basis'].includes(key));
  return <div className="sk-om-table"><table>
    <thead><tr>{columns.map((key) => <th key={key}>{label(key)}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={`${row.id || ''}-${index}`}>
      {columns.map((key) => <td key={key}>{Array.isArray(row[key]) && !nested ?
        <details><summary>{row[key].length} {label(key)}</summary><DataTable rows={row[key]} nested /></details> :
        (row[key] ?? text('Unavailable', 'دستیاب نہیں'))}</td>)}
    </tr>)}</tbody>
  </table></div>;
}

export const deviceStatus = {
  approved: ['Approved', 'منظور شدہ', 'good'], pending: ['Waiting for approval', 'منظوری کا منتظر', 'warn'],
  revoked: ['Access removed', 'اجازت ختم', 'muted'], lost: ['Reported lost', 'گمشدہ رپورٹ', 'bad'],
};
const connections = { online: ['Online now', 'ابھی آن لائن'], recent: ['Seen recently', 'حالیہ رابطہ'],
  disconnected: ['Not connected recently', 'حالیہ رابطہ نہیں'], unknown: ['Connection unknown', 'رابطہ نامعلوم'] };

function LostDevice({ record, onLost, onClose }) {
  const [number, setNumber] = useState('');
  const [risk, setRisk] = useState(null);
  const [acknowledged, setAcknowledged] = useState('');
  const [failure, setFailure] = useState('');
  const [working, setWorking] = useState(false);
  const id = `sk-lost-${record.id}`;
  async function submit(event) {
    event.preventDefault();
    setWorking(true);
    setFailure('');
    try {
      const acknowledgeUnsynced = !risk ? undefined : risk.state === 'prepared' ? acknowledged === 'yes' || undefined : Number(acknowledged);
      await onLost({ confirmNumber: number.trim(), ...(acknowledgeUnsynced !== undefined && { acknowledgeUnsynced }) });
    } catch (cause) {
      if (cause.reason === 'LOST_DEVICE_UNSYNCED' && cause.details) setRisk(cause.details);
      else setFailure(cause.reason || cause.code || 'UNAVAILABLE');
    } finally { setWorking(false); }
  }
  return <form className="sk-om-confirm" data-tone="bad" role="alertdialog" aria-labelledby={`${id}-title`} onSubmit={submit}
    onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
    <p id={`${id}-title`} className="sk-om-strong">{text('Report this computer lost or stolen', 'اس کمپیوٹر کو گمشدہ یا چوری شدہ رپورٹ کریں')}</p>
    <p>{text('Its offline access is removed immediately. You can then choose another computer for offline work.',
      'اس کی آف لائن اجازت فوراً ختم ہو جائے گی۔ پھر آپ آف لائن کام کے لیے دوسرا کمپیوٹر منتخب کر سکیں گے۔')}</p>
    <label htmlFor={`${id}-number`}>{text('Type the device number to confirm', 'تصدیق کے لیے ڈیوائس نمبر لکھیں')} (<bdi>{record.number}</bdi>)</label>
    <input id={`${id}-number`} className="input" inputMode="numeric" autoFocus maxLength={8} value={number} onChange={(e) => setNumber(e.target.value)} required />
    {risk && <div role="alert" className="sk-om-alert" data-tone="bad">
      {risk.state === 'prepared' ? <>
        <p>{text('This computer was ready to work offline. Any entries it made offline and never synced cannot be recovered.',
          'یہ کمپیوٹر آف لائن کام کے لیے تیار تھا۔ اس پر آف لائن کیے گئے جو اندراجات کبھی ہم آہنگ نہیں ہوئے وہ واپس نہیں آ سکیں گے۔')}</p>
        <label className="sk-om-check"><input type="checkbox" checked={acknowledged === 'yes'} onChange={(e) => setAcknowledged(e.target.checked ? 'yes' : '')} />
          {text('I understand', 'میں سمجھتا/سمجھتی ہوں')}</label>
      </> : <>
        <p>{text(`${risk.posted} entries were already posted with final numbers. ${risk.unsynced} entries did not reach the server and cannot be recovered.`,
          `${risk.posted} اندراجات حتمی نمبروں کے ساتھ درج ہو چکے ہیں۔ ${risk.unsynced} اندراجات سرور تک نہیں پہنچے اور واپس نہیں آ سکیں گے۔`)}</p>
        <label htmlFor={`${id}-ack`}>{text('Type the number of entries that will be lost', 'ضائع ہونے والے اندراجات کی تعداد لکھیں')}</label>
        <input id={`${id}-ack`} className="input" inputMode="numeric" value={acknowledged} onChange={(e) => setAcknowledged(e.target.value)} required />
      </>}
    </div>}
    {failure && <p role="alert" className="sk-om-alert" data-tone="bad">{explain(failure)}</p>}
    <div className="sk-om-actions">
      <button className="sk-btn sk-btn-danger sk-btn-sm" disabled={working || !number.trim()}>{text('Report lost', 'گمشدہ رپورٹ کریں')}</button>
      <button type="button" className="sk-btn sk-btn-ghost sk-btn-sm" onClick={onClose}>{text('Cancel', 'منسوخ')}</button>
    </div>
  </form>;
}

function DeviceCard({ record, options, onSave, onRename, onPrefer, onLost, preferred, current, holder, canApprove, busy }) {
  const [reportingLost, setReportingLost] = useState(false);
  const [features, setFeatures] = useState(record.features?.length ? record.features : options);
  const [days, setDays] = useState(record.days || 7);
  const [name, setName] = useState(record.name || '');
  const [editing, setEditing] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [state, stateUr, tone] = deviceStatus[record.status] || [record.status, record.status, 'muted'];
  const nameId = `sk-device-name-${record.id}`;
  return <article className="sk-om-device" data-tone={tone} aria-labelledby={`${nameId}-title`}>
    <header className="sk-om-device-head">
      <span className="sk-om-device-icon" aria-hidden="true">{record.platform === 'windows' ? <FaDesktop /> : <FaGlobe />}</span>
      <div className="sk-om-device-title">
        <h4 id={`${nameId}-title`}><bdi>{record.name || record.platform}</bdi> <span>#<bdi>{record.number || '—'}</bdi></span></h4>
        <div className="sk-om-chips">
          <span className="sk-om-chip" data-tone={tone}>{text(state, stateUr)}</span>
          {current && <span className="sk-om-chip" data-tone="info">{text('This computer', 'یہ کمپیوٹر')}</span>}
          {preferred && <span className="sk-om-chip" data-tone="good">{text('Offline computer', 'آف لائن کمپیوٹر')}</span>}
          {holder && <span className="sk-om-chip" data-tone="warn">{text('Working offline now', 'ابھی آف لائن کام')}</span>}
        </div>
      </div>
    </header>
    <dl className="sk-om-rows">
      <div><dt>{text('Type', 'قسم')}</dt><dd>{record.platform === 'windows' ? 'Windows' : text('Browser', 'براؤزر')}</dd></div>
      <div><dt>{text('Connection', 'رابطہ')}</dt><dd>{text(...(connections[record.connection] || connections.unknown))}</dd></div>
      <div><dt>{text('Last seen', 'آخری رابطہ')}</dt><dd>{when(record.lastSeen)}</dd></div>
      <div><dt>{text('Last data update', 'آخری ڈیٹا اپ ڈیٹ')}</dt><dd>{when(record.lastSuccessfulSync)}</dd></div>
      {Number.isInteger(record.pending) && <div><dt>{text('Pending entries', 'زیرِ التوا اندراجات')}</dt><dd>{record.pending}</dd></div>}
    </dl>
    {editing ? <form className="sk-om-inline" onSubmit={(e) => { e.preventDefault(); onRename(name); setEditing(false); }}>
      <label htmlFor={nameId}>{text('Device name', 'ڈیوائس کا نام')}</label>
      <input id={nameId} className="input" maxLength={80} value={name} autoFocus onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false); }} />
      <button className="sk-btn sk-btn-primary sk-btn-sm" disabled={!name.trim() || busy}>{text('Save', 'محفوظ کریں')}</button>
      <button type="button" className="sk-btn sk-btn-ghost sk-btn-sm" onClick={() => setEditing(false)}>{text('Cancel', 'منسوخ')}</button>
    </form> : <div className="sk-om-actions">
      {record.status === 'pending' && <button className="sk-btn sk-btn-primary sk-btn-sm" disabled={!canApprove || busy}
        onClick={() => onSave(record, { features, days, status: 'approved' })}><FaCheck aria-hidden="true" />{text('Approve', 'منظور کریں')}</button>}
      {record.eligible && !preferred && <button className="sk-btn sk-btn-sync sk-btn-sm" disabled={busy} onClick={onPrefer}><FaStar aria-hidden="true" />{text('Use for offline work', 'آف لائن کام کے لیے منتخب کریں')}</button>}
      <button className="sk-btn sk-btn-ghost sk-btn-sm" disabled={busy} onClick={() => setEditing(true)}><FaPen aria-hidden="true" />{text('Rename', 'نام بدلیں')}</button>
      {record.status !== 'revoked' && <button className="sk-btn sk-btn-danger-soft sk-btn-sm" disabled={busy} onClick={() => setConfirmRevoke(true)}><FaTrashAlt aria-hidden="true" />{text('Remove access', 'اجازت ختم کریں')}</button>}
      {record.status !== 'revoked' && record.platform === 'windows' && record.number && <button className="sk-btn sk-btn-danger-soft sk-btn-sm" disabled={busy}
        onClick={() => setReportingLost(true)}><FaUserShield aria-hidden="true" />{text('Lost or stolen', 'گمشدہ یا چوری')}</button>}
    </div>}
    {reportingLost && <LostDevice record={record} onClose={() => setReportingLost(false)} onLost={async (confirmation) => {
      await onLost(confirmation);
      setReportingLost(false);
    }} />}
    {confirmRevoke && <div className="sk-om-confirm" data-tone="warn" role="alertdialog" aria-modal="false" aria-label={text('Remove device access', 'ڈیوائس کی اجازت ختم کریں')}
      onKeyDown={(e) => { if (e.key === 'Escape') setConfirmRevoke(false); }}>
      <p>{holder || preferred ? text('This computer is your offline computer. Entries already saved on it will still sync when it reconnects, but it cannot start new offline work.',
        'یہ آپ کا آف لائن کمپیوٹر ہے۔ اس پر محفوظ اندراجات دوبارہ جڑنے پر ہم آہنگ ہوں گے، مگر نیا آف لائن کام شروع نہیں ہو سکے گا۔') :
        text('This device will no longer open offline data.', 'یہ ڈیوائس اب آف لائن ڈیٹا نہیں کھول سکے گی۔')}</p>
      <div className="sk-om-actions">
        <button className="sk-btn sk-btn-danger sk-btn-sm" autoFocus disabled={busy} onClick={() => { setConfirmRevoke(false); onSave(record, { features: [], days: 1, status: 'revoked' }); }}>
          {text('Yes, remove access', 'ہاں، اجازت ختم کریں')}</button>
        <button className="sk-btn sk-btn-ghost sk-btn-sm" onClick={() => setConfirmRevoke(false)}>{text('Keep', 'رہنے دیں')}</button>
      </div>
    </div>}
    {record.status !== 'revoked' && options.length > 0 && <details className="sk-om-more">
      <summary>{text('What this device can view offline', 'یہ ڈیوائس آف لائن کیا دیکھ سکتی ہے')}</summary>
      <div className="sk-om-features">{options.map((key) =>
        <label key={key} className="sk-om-check"><input type="checkbox" checked={features.includes(key)} onChange={(e) => {
          setFeatures(e.target.checked ? [...features, key] : features.filter((feature) => feature !== key));
        }} /> {label(key)}</label>)}</div>
      <label className="sk-om-check">{text('Keep offline copy for (days)', 'آف لائن کاپی رکھنے کے دن')}
        <input className="input sk-om-days" type="number" min="1" max="7" value={days} onChange={(e) => setDays(Number(e.target.value))} /></label>
      {record.status === 'approved' && <button className="sk-btn sk-btn-ghost sk-btn-sm" disabled={!canApprove || busy}
        onClick={() => onSave(record, { features, days, status: 'approved' })}>{text('Save permissions', 'اجازتیں محفوظ کریں')}</button>}
    </details>}
  </article>;
}

// Owner device list: approval, preferred offline computer, rename, removal and lost-device recovery.
export function DeviceManager({ admin, token, policies, setPolicies, currentDeviceId, busy, action, releaseWriter }) {
  const groups = new Map();
  const revoked = (policies.devices ?? []).filter(({ status }) => status === 'revoked');
  for (const device of policies.devices ?? []) {
    if (device.status === 'revoked') continue;
    if (!groups.has(device.actorId)) groups.set(device.actorId, []);
    groups.get(device.actorId).push(device);
  }
  const reload = async () => setPolicies(await admin.devices(token()));
  return <>
    {!groups.size && <p className="sk-om-muted">{text('No active devices.', 'کوئی ڈیوائس فعال نہیں۔')}</p>}
    {[...groups].sort(([, a], [, b]) => Number(b[0].accountRole === 'owner') - Number(a[0].accountRole === 'owner')).map(([actor, devices]) =>
      <section key={actor} className="sk-om-group">
        <h3>{devices[0].accountRole === 'owner' ? text('Owner devices', 'مالک کی ڈیوائسز') : text('Staff devices', 'اسٹاف کی ڈیوائسز')} · <bdi>{devices[0].accountName}</bdi></h3>
        <div className="sk-om-device-grid">
          {devices.map((record) => <DeviceCard key={`${record.id}:${record.generation}`} record={record} busy={busy}
            canApprove={policies.package?.read !== false && !record.accountBlocked} preferred={policies.preferredDeviceId === record.id}
            current={currentDeviceId === record.id} holder={policies.financialAuthority?.holder?.deviceId === record.id}
            options={record.platform === 'windows' ? policies.features : policies.browserFeatures ?? ['catalog']}
            onRename={(name) => action(async () => { await admin.rename(token(), record.id, name); await reload(); })}
            onPrefer={() => action(async () => { await admin.prefer(token(), record.id); await reload(); })}
            onLost={async (confirmation) => { await admin.reportLost(token(), record.id, confirmation); await reload(); }}
            onSave={(device, policy) => action(async () => {
              const save = () => admin.policy(token(), device.id, { ...policy, generation: device.generation });
              try { await save(); } catch (error) {
                // Only this computer's own unused prepared batch can be released here; anything else stays refused.
                if (error.reason !== 'WRITER_RECOVERY_REQUIRED' || device.id !== currentDeviceId || !releaseWriter) throw error;
                await releaseWriter(save);
              }
              await reload();
            })} />)}
        </div>
      </section>)}
    {!!revoked.length && <details className="sk-om-more">
      <summary>{text('Device history', 'ڈیوائس ہسٹری')} ({revoked.length})</summary>
      <ul>{revoked.map((record) => <li key={record.id}><bdi>#{record.number}</bdi> · <bdi>{record.name}</bdi> · {text('Access removed', 'اجازت ختم')}</li>)}</ul>
    </details>}
  </>;
}
