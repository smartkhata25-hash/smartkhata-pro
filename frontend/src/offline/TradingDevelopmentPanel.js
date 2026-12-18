import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { correctionPath } from './tradingExecution';
import { getCurrentLanguage } from '../i18n/i18n';
import TradingOperationForm, { tradingOperationLabel } from './TradingOperationForm';
import TradingAdditionalForm from './TradingAdditionalForm';
import { feedback } from './tradingFeedback';

const tr = (en, ur) => getCurrentLanguage() === 'ur' ? ur : en;
const emptyLine = () => ({ productId: '', quantity: '', price: '' });
const phaseSevenAForms = new Set(['receipt.create', 'pay-bill.create', 'expense.post', 'transfer.create', 'sale-return.create', 'purchase-return.create']);
const states = {
  rejected: ['Rejected · no posting', 'مسترد · کھاتے میں درج نہیں ہوا'],
  queued: ['Saved provisionally', 'عبوری طور پر محفوظ'], acknowledged: ['Final number assigned', 'حتمی نمبر جاری ہو گیا'],
  pending: ['Saved locally', 'مقامی طور پر محفوظ'], sending: ['Uploading', 'اپ لوڈ جاری ہے'],
  'awaiting-acknowledgement': ['Waiting for receipt', 'رسید کا انتظار'], accepted: ['Accepted', 'قبول شدہ'],
  resolved: ['Reconciled', 'مطابقت کی تصدیق'], quarantined: ['Review required', 'جائزہ درکار'],
  'dependency-blocked': ['Waiting for a prior invoice', 'پچھلے بل کا انتظار'], 'retry-scheduled': ['Retry scheduled', 'دوبارہ کوشش مقرر ہے'],
};
const date = (value) => value ? new Date(value).toLocaleString(tr('en-PK', 'ur-PK')) : '—';

async function invoke(api, method, ...args) {
  const response = await api[method](...args);
  if (response.error) throw Object.assign(new Error(response.error), { code: response.error });
  return response.value;
}

// Simplified local forms for routes without a shared original page, and correction of a flagged entry.
// Mode controls (start, sync, restore, review) live on the Offline page.
export default function TradingDevelopmentPanel({ api, routeOperations }) {
  const language = tr('en', 'ur');
  const [status, setStatus] = useState(null);
  const [type, setType] = useState(routeOperations?.[0] ?? 'sale.create');
  const [catalogue, setCatalogue] = useState({ products: [], parties: [], paymentAccounts: [] });
  const [query, setQuery] = useState('');
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [invoices, setInvoices] = useState([]);
  const [ticket, setTicket] = useState(null);
  const [partyId, setPartyId] = useState('');
  const [reference, setReference] = useState('');
  const [lines, setLines] = useState([emptyLine()]);
  const [discount, setDiscount] = useState('');
  const [percent, setPercent] = useState(false);
  const [payment, setPayment] = useState('');
  const [accountId, setAccountId] = useState('');
  const [tender, setTender] = useState('cash');
  const [current, setCurrent] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [review, setReview] = useState(null);
  const [replacement, setReplacement] = useState(null);
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState('');
  const { search } = useLocation();
  const correctionId = new URLSearchParams(search).get('correct');
  const diagnostics = new URLSearchParams(search).get('diagnostics') === '1';
  const conflict = status?.conflict;
  const reviewing = Boolean(review && conflict?.commandId === review.commandId && correctionId === review.commandId);
  useEffect(() => {
    if (!correctionId || correctionId !== conflict?.commandId || !routeOperations?.includes(conflict.type)) return undefined;
    let active = true;
    invoke(api, 'reviewEntry', correctionId).then((result) => {
      if (!active || result.resolved) return;
      const payload = result.payload;
      setType(result.type);
      setPartyId(payload.partyId || '');
      setReference(payload.supplierReference || '');
      setLines(payload.items || [emptyLine()]);
      setDiscount(payload.discountPercent ?? payload.discountAmount ?? '');
      setPercent(payload.discountPercent != null);
      setPayment(payload.paidAmount ?? '');
      setAccountId(payload.paymentAccountId || '');
      setTender(payload.paymentType || 'cash');
      setCatalogue(result.catalogue);
      setReview(result);
    }).catch((cause) => { if (active) setError(cause.code); });
    return () => { active = false; };
  }, [api, correctionId, conflict?.commandId, conflict?.type, routeOperations]);

  useEffect(() => {
    let active = true;
    const update = () => invoke(api, 'status', language).then((next) => {
      if (!active) return;
      setStatus(next);
      const approved = (routeOperations ?? Object.keys(next.operations)).filter((operation) => next.operations[operation]);
      setType((value) => approved.includes(value) ? value : approved[0]);
    }).catch(() => { if (active) setStatus(null); });
    const timer = setInterval(update, 3000);
    const reconnect = () => { void invoke(api, 'reconnect').catch(() => {}); };
    window.addEventListener('online', reconnect);
    update();
    return () => { active = false; clearInterval(timer); window.removeEventListener('online', reconnect); };
  }, [api, language, routeOperations]);

  useEffect(() => {
    if (correctionId) return undefined;
    let active = true;
    invoke(api, 'catalogue', query).then((value) => { if (active) setCatalogue(value); }).catch(() => {});
    return () => { active = false; };
  }, [api, query, current, correctionId]);

  useEffect(() => {
    let active = true;
    invoke(api, 'invoices', invoiceSearch).then((value) => { if (active) setInvoices(value); }).catch(() => {});
    return () => { active = false; };
  }, [api, invoiceSearch, current, status?.lastSuccessful]);

  if (!status?.available) return routeOperations ? <p role="status">{tr('The local financial writer is unavailable.', 'مقامی مالی اختیار دستیاب نہیں۔')}</p> : null;
  if (status.locked) return <p role="status">{tr('Unlock offline access to continue.', 'جاری رکھنے کے لیے آف لائن رسائی کھولیں۔')}</p>;
  const purchase = type === 'purchase.create';
  const invoiceForm = purchase || type === 'sale.create';
  const controls = status.operations[type];
  const ready = reviewing || Boolean(!correctionId && controls && status.writable && status.numberRanges?.[type] > 0 && !current);
  const approved = (routeOperations ?? Object.keys(status.operations)).filter((operation) => status.operations[operation]);
  const paymentAccounts = catalogue.paymentAccounts.filter(({ tender: modes }) => modes.includes(tender));
  const updateLine = (index, values) => setLines((old) => old.map((line, i) => i === index ? { ...line, ...values } : line));

  async function run(work) {
    setBusy(true);
    setError('');
    try { await work(); } catch (cause) { setError(cause.code || 'UNAVAILABLE'); }
    finally { setBusy(false); }
  }

  function reset(newType = type) {
    setReplacement(null);
    setType(newType); setPartyId(''); setReference(''); setLines([emptyLine()]); setDiscount(''); setPercent(false);
    setPayment(''); setAccountId(''); setTender('cash'); setCurrent(null); setTicket(null); setError('');
  }

  function decide(action, payload) {
    if (!reason.trim()) { setError('DECISION_REASON_REQUIRED'); return; }
    void run(async () => {
      await invoke(api, 'resolveEntry', review.commandId, { action, payload, revision: review.revision, reason, confirm });
      setReview(null);
      setStatus(await invoke(api, 'status', language));
      window.dispatchEvent(new Event('smartkhata-financial-mode'));
    });
  }

  function post(payload, businessDate) {
    if (reviewing) return decide('amend', payload);
    void run(async () => {
      const active = ticket || { ...await invoke(api, 'draft'), ...(replacement && { reentryOf: replacement.reentryOf }) };
      setTicket(active);
      setCurrent(await invoke(api, 'save', type, businessDate ? { ...active, businessDate } : active, payload));
    });
  }

  function startReentry() {
    void run(async () => {
      const next = await invoke(api, 'reentry', current.source.id);
      const payload = next.payload;
      setReplacement(next);
      setType(next.type);
      setPartyId(payload.partyId || '');
      setReference(payload.supplierReference || '');
      setLines(payload.items || [emptyLine()]);
      setDiscount(payload.discountPercent ?? payload.discountAmount ?? '');
      setPercent(payload.discountPercent != null);
      setPayment(payload.paidAmount ?? '');
      setAccountId(payload.paymentAccountId || '');
      setTender(payload.paymentType || 'cash');
      setCurrent(null);
      setTicket(null);
    });
  }

  function save(event) {
      event.preventDefault();
      post({ partyId, items: lines.map(({ productId, quantity, price, salePrice }) => ({ productId, quantity: Number(quantity), price: Number(price), ...(salePrice != null && { salePrice }) })),
        ...(purchase ? { supplierReference: reference } : {}), ...(percent ? { discountPercent: Number(discount) } : { discountAmount: Number(discount) }),
        ...(Number(payment) > 0 ? { paidAmount: Number(payment), paymentType: tender, paymentAccountId: accountId } : {}) });
  }

  function print(format) {
    void run(async () => {
      const bytes = await invoke(api, 'render', current.source.id, language, format);
      if (format === 'print') return;
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      const download = document.createElement('a');
      download.href = url;
      download.download = `${current.source.number}.pdf`;
      download.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  return <section data-trading-writer className="card p-4 space-y-3" aria-busy={busy}>
    <h2 className="text-lg font-semibold">{routeOperations && type ? tradingOperationLabel(type) : tr('Trading development writer', 'ٹریڈنگ کا آزمائشی اندراج')}</h2>
    {status.provisional && status.stale && <p role="alert">{tr('Updating the protected accounting copy…', 'محفوظ کھاتے تازہ ہو رہے ہیں…')}</p>}
    {status.queued >= status.queueLimit * 0.9 && <p role="alert" className="text-amber-800">
      {tr('Many entries are waiting. Reconnect and sync before adding more.', 'بہت سے اندراجات منتظر ہیں۔ مزید اندراج سے پہلے انٹرنیٹ سے جڑ کر ہم آہنگ کریں۔')}
    </p>}
    {conflict && <section className="rounded-xl border border-amber-400 bg-amber-50 p-4 space-y-3">
      <h3 className="font-bold text-amber-900">{tr('Correction Required', 'درستی ضروری ہے')}</h3>
      <p><bdi>{conflict.number}</bdi> · {tradingOperationLabel(conflict.type)} · {conflict.party}</p>
      <p>{feedback[conflict.code]?.[language === 'ur' ? 1 : 0] || tr('Review the original entry.', 'اصل اندراج دیکھیں۔')}</p>
      {!reviewing && correctionId === conflict.commandId ? <Link className="btn" to="/offline">{tr('Back to review', 'جائزے پر واپس جائیں')}</Link> : !reviewing ? <Link className="btn" to={correctionPath(conflict.type) + '?correct=' + conflict.commandId}>
        {tr('Correct & Save', 'درست کر کے محفوظ کریں')}</Link> : <>
        <label className="block">{tr('Reason for correction or rejection', 'درستی یا مسترد کرنے کی وجہ')}
          <input className="input" value={reason} maxLength={250} onChange={(event) => setReason(event.target.value)} /></label>
        <details><summary>{tr('Unable to correct this entry?', 'اندراج درست نہیں ہو سکتا؟')}</summary>
          <label>{tr('To reject without posting, type the provisional reference.', 'اندراج مسترد کرنے کے لیے عبوری حوالہ لکھیں۔')}
            <input className="input" value={confirm} onChange={(event) => setConfirm(event.target.value)} /></label>
          <button className="btn bg-red-700" type="button" disabled={busy || confirm !== conflict.number || !reason.trim()}
            onClick={() => decide('reject')}>{tr('Confirm rejection', 'مسترد کرنے کی تصدیق')}</button>
        </details>
      </>}
    </section>}
    {diagnostics && <details open><summary>{tr('Diagnostics', 'تکنیکی معلومات')}</summary>
    <p>{status.message} · {status.authorityHolder} · {date(status.expiresAt)} · {status.queued}/{status.queueLimit} · {status.numberRanges?.[type] ?? 0}</p></details>}
    {status.synchronization?.lastError && <p role="alert">{feedback[status.synchronization.lastError]?.[language === 'ur' ? 1 : 0] ||
      tr('Synchronization is waiting. Saved records are preserved.', 'ہم آہنگی رکی ہوئی ہے۔ ریکارڈ محفوظ ہیں۔')} <Link className="underline" to="/offline">{tr('Open Offline', 'آف لائن کھولیں')}</Link></p>}
    {error && <p role="alert">{feedback[error]?.[language === 'ur' ? 1 : 0] || tr('The request could not finish. Check the saved invoice before retrying.', 'درخواست مکمل نہ ہو سکی۔ دوبارہ کوشش سے پہلے محفوظ بل چیک کریں۔')}</p>}
    <div className="flex flex-wrap gap-2">
      {!reviewing && approved.map((operation) => <button key={operation} disabled={busy} className="btn" type="button" onClick={() => reset(operation)}>{tradingOperationLabel(operation)}</button>)}
      {!status.manualMode && <button className="btn" type="button" disabled={busy} onClick={() => run(async () => {
        await invoke(api, 'sync');
        if (current) setCurrent(await invoke(api, 'open', current.source.id));
      })}>{tr('Sync now', 'اب ہم آہنگ کریں')}</button>}
    </div>
    {!approved.length && <p>{tr('This route has no approved local operation.', 'اس صفحے پر کوئی مقامی کارروائی منظور شدہ نہیں۔')}</p>}
    {current && !reviewing && <div className="space-y-2">
      <p>{current.source.number} · {current.source.partyName} · {current.source.net} · {states[current.state]?.[language === 'ur' ? 1 : 0]}</p>
      {current.state === 'rejected' && <p role="status">{current.reason} · {tr('Keep this reference for the audit history.', 'جائزے کے لیے یہ حوالہ محفوظ رکھیں۔')}</p>}
      {current.state === 'rejected' && status.writable && approved.includes(current.type) && api.reentry &&
        <button type="button" className="btn btn-primary" disabled={busy} onClick={startReentry}>{tr('Re-enter transaction', 'دوبارہ اندراج کریں')}</button>}
      {current.originalReference && <p>{tr('Replaces', 'اس اندراج کا متبادل')} <bdi>{current.originalReference}</bdi></p>}
      {current.source.supplierReference && <p>{tr('Supplier reference', 'سپلائر حوالہ')} {current.source.supplierReference}</p>}
      {current.warnings.map((code) => <p key={code}>{feedback[code]?.[language === 'ur' ? 1 : 0]}</p>)}
      {current.state !== 'rejected' && status.operations[current.source.type]?.print && <div className="flex gap-2">
        <button type="button" className="btn" disabled={busy} onClick={() => print('print')}>{tr('Print invoice', 'بل پرنٹ کریں')}</button>
        <button type="button" className="btn" disabled={busy} onClick={() => print('pdf')}>{tr('Save PDF', 'پی ڈی ایف محفوظ کریں')}</button>
      </div>}
    </div>}
    {ready && replacement && <p role="status">{tr('Replacement for', 'اس اندراج کا متبادل')} <bdi>{replacement.number}</bdi></p>}
    {ready && !invoiceForm && (phaseSevenAForms.has(type) ?
      <TradingOperationForm initial={reviewing ? review.payload : replacement?.payload} key={reviewing ? review.commandId : replacement?.reentryOf ?? type} type={type} catalogue={catalogue} canRefund={controls.payment} busy={busy} save={post} /> :
      <TradingAdditionalForm initial={reviewing ? review.payload : replacement?.payload} key={reviewing ? review.commandId : replacement?.reentryOf ?? type} type={type} catalogue={catalogue} busy={busy} save={post} />)}
    {ready && invoiceForm && <form className="space-y-2" onSubmit={save}>
      <label className="block">{purchase ? tr('Supplier', 'سپلائر') : tr('Customer', 'گاہک')}
        <select className="input" value={partyId} onChange={(event) => setPartyId(event.target.value)} required>
          <option value="">{tr('Select existing', 'موجودہ ریکارڈ منتخب کریں')}</option>
          {catalogue.parties.filter(({ kind }) => kind === (purchase ? 'supplier' : 'customer')).map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}
        </select>
      </label>
      {purchase && <label className="block">{tr('Supplier reference', 'سپلائر حوالہ')} <input className="input" maxLength={128} value={reference} onChange={(event) => setReference(event.target.value)} /></label>}
      <label className="block">{tr('Search products', 'اشیا تلاش کریں')} <input className="input" maxLength={128} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      {lines.map((line, index) => <div key={index} className="flex flex-wrap gap-2 items-end">
        <label>{tr('Product', 'شے')} <select className="input" value={line.productId} required onChange={(event) => {
          const id = event.target.value;
          const product = catalogue.products.find((row) => row.id === id);
          const rate = purchase ? product?.unitCost : product?.salePrice;
          updateLine(index, { productId: id, productName: product?.name || '', price: rate == null ? '' : String(rate) });
        }}>
          <option value="">{tr('Select product', 'شے منتخب کریں')}</option>
          {line.productId && !catalogue.products.some(({ id }) => id === line.productId) && <option value={line.productId}>{line.productName}</option>}
          {catalogue.products.filter((product) => !reviewing || product.name.toLowerCase().includes(query.toLowerCase())).map((product) => <option key={product.id} value={product.id}>{product.name} · {product.quantity / 1000000} {product.unit}</option>)}
        </select></label>
        <label>{tr('Quantity', 'مقدار')} <input className={reviewing ? 'input border-amber-500' : 'input'} type="number" min="0.000001" step="0.000001" value={line.quantity} required onChange={(event) => updateLine(index, { quantity: event.target.value })} /></label>
        <label>{tr('Rate', 'نرخ')} <input className="input" type="number" min={purchase ? 0 : 0.01} step="any" value={line.price} required onChange={(event) => updateLine(index, { price: event.target.value })} /></label>
        {lines.length > 1 && <button type="button" className="btn" onClick={() => setLines((items) => items.filter((_, i) => i !== index))}>{tr('Remove line', 'قطار ہٹائیں')}</button>}
      </div>)}
      <button type="button" className="btn" disabled={lines.length >= 100} onClick={() => setLines((old) => [...old, emptyLine()])}>{tr('Add line', 'قطار شامل کریں')}</button>
      <label className="block">{tr('Discount', 'رعایت')} <input className="input" type="number" min="0" step="0.01" value={discount} onChange={(event) => setDiscount(event.target.value)} /></label>
      <label><input type="checkbox" checked={percent} onChange={(event) => setPercent(event.target.checked)} /> {tr('Percentage', 'فیصد')}</label>
      {controls?.payment && <div className="flex flex-wrap gap-2">
        <label>{tr('Initial payment', 'ابتدائی ادائیگی')} <input className="input" type="number" min="0" step="0.01" value={payment} onChange={(event) => setPayment(event.target.value)} /></label>
        {Number(payment) > 0 && <>
          <label>{tr('Payment type', 'ادائیگی کی قسم')} <select className="input" value={tender} onChange={(event) => { setTender(event.target.value); setAccountId(''); }}>
            <option value="cash">{tr('Cash', 'نقد')}</option><option value="bank">{tr('Bank', 'بینک')}</option>
            <option value="online">{tr('Online transfer', 'آن لائن منتقلی')}</option><option value="cheque">{tr('Cheque', 'چیک')}</option>
          </select></label>
          <label>{tr('Payment account', 'ادائیگی کا کھاتا')} <select className="input" value={accountId} required onChange={(event) => setAccountId(event.target.value)}>
            <option value="">{tr('Select account', 'کھاتا منتخب کریں')}</option>{paymentAccounts.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select></label>
        </>}
      </div>}
      <button className="btn" type="submit" disabled={busy}>{reviewing ? tr('Correct & Save', 'درست کر کے محفوظ کریں') : tr('Save invoice', 'بل محفوظ کریں')}</button>
    </form>}
    <label className="block">{tr('Search locally issued documents', 'مقامی دستاویزات تلاش کریں')} <input className="input" maxLength={128} value={invoiceSearch} onChange={(event) => setInvoiceSearch(event.target.value)} /></label>
    <div className="flex flex-wrap gap-2">{!reviewing && invoices.map(({ source }) => <button key={source.id} className="btn" type="button" disabled={busy}
      onClick={() => run(async () => setCurrent(await invoke(api, 'open', source.id)))}>{source.number}</button>)}</div>
    <p>{tr('The available buttons reflect your approved offline operations. Unsupported returns require review.', 'دستیاب بٹن آپ کی منظور شدہ آف لائن کارروائیاں دکھاتے ہیں۔ غیر منظور شدہ واپسی کے لیے جائزہ درکار ہے۔')}</p>
  </section>;
}
