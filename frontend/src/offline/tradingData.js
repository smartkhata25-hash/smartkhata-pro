import { createContext, useContext, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getCurrentLanguage, t } from '../i18n/i18n';
import { feedbackText } from './tradingFeedback';

export const TradingMode = createContext(false);
export const useTradingLocal = () => useContext(TradingMode);
// While the Windows writer works locally, a screen without local support is replaced inside the original layout
// (header, sidebar and right panel stay); the layout renders this element instead of its page outlet.
export const OfflineFallback = createContext(null);

export async function tradingLocal(method, ...args) {
  const response = await window.smartKhataTradingProvisional?.[method]?.(...args);
  if (!response || response.error) {
    throw Object.assign(new Error(feedbackText(response?.error) || response?.error || 'Offline accounting is unavailable.'),
      { code: response?.error });
  }
  return response.value;
}

// side: 'customer' for sales, receipts and sale returns; 'supplier' for purchases, bill payments and purchase returns.
// Like the online form options, `parties` then holds the Trading Parties whose role serves that side.
export async function localInvoiceOptions(side = 'customer') {
  const data = await tradingLocal('invoiceOptions');
  return invoiceOptionsFrom(data, side);
}

function invoiceOptionsFrom(data, side = 'customer') {
  const identity = (row) => ({ ...row, _id: row.id });
  const tradingParties = data.parties.filter(({ kind }) => kind === 'party').map(identity);
  return {
    customers: data.parties.filter(({ kind }) => kind === 'customer').map(identity),
    suppliers: data.parties.filter(({ kind }) => kind === 'supplier').map(identity),
    parties: tradingParties.filter(({ role }) => role === side || role === 'both'),
    allParties: tradingParties,
    paymentAccounts: data.paymentAccounts.map(identity),
    balanceAccounts: data.balanceAccounts || [],
    categories: (data.categories || []).map(identity),
    expenseCategories: (data.expenseCategories || []).map(identity),
    products: data.products.map((product) => ({ ...identity(product), stock: product.quantity / 1000000 })),
  };
}

export function localInvoicePayload(form, purchase, businessDate) {
  if (form.get('invoiceDate') !== businessDate || form.has('attachments') || form.has('isOpening') ||
      String(form.get('by') || '').trim() ||
      JSON.parse(form.get('keepAttachmentKeys') || '[]').length) {
    throw new Error('Offline invoices require today’s business date and an existing customer, supplier or party. Attachments, opening balances and the By field require an online session.');
  }
  const discountPercent = Number(form.get('discountPercent'));
  const paidAmount = Number(form.get('paidAmount'));
  return {
    partyId: form.get('partyId') || form.get(purchase ? 'supplierId' : 'customerId'),
    items: JSON.parse(form.get('items')).map(({ productId, quantity, price, salePrice }) => ({
      productId, quantity: Number(quantity), price: Number(price),
      ...(purchase && salePrice != null && { salePrice: Number(salePrice) }),
    })),
    ...(purchase && { supplierReference: form.get('billNo') }),
    ...(discountPercent ? { discountPercent } : { discountAmount: Number(form.get('discountAmount')) }),
    paidAmount,
    ...(paidAmount > 0 && { paymentType: form.get('paymentType'), paymentAccountId: form.get('accountId') }),
  };
}

export async function saveLocalInvoice(ticket, form, purchase) {
  ticket.current ??= await tradingLocal('draft');
  const source = localInvoicePayload(form, purchase, ticket.current.businessDate);
  const issued = await tradingLocal('save', purchase ? 'purchase.create' : 'sale.create', ticket.current, source);
  ticket.current = null;
  return issued;
}

// The ordinary number the next entry of this type will receive, from the verified local counters (read-only: nothing is
// reserved or consumed, no request is made). Empty when no verified counter exists, so a number is never invented.
export async function localNextNumber(type) {
  const numbers = await tradingLocal('nextNumbers');
  return typeof numbers?.[type] === 'string' ? numbers[type] : '';
}

// PDF copy of a saved offline document (the printed copy and the preview use the shared print page, see useLocalInvoicePreview).
export async function renderSavedLocalInvoice(id, language) {
  if (!id) throw new Error('Save the offline invoice before printing.');
  const result = await tradingLocal('render', id, language, 'pdf');
  const blob = new Blob([result], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const version = await tradingLocal('open', id);
  link.href = url;
  link.download = (version?.source?.number || 'Invoice') + '.pdf';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// A conflicted offline entry opens in its own original form (?correct=<commandId>) with the verified catalogue.
export function useEntryCorrection(type) {
  const local = useTradingLocal();
  const { search } = useLocation();
  const id = local && new URLSearchParams(search).get('correct');
  const [draft, setDraft] = useState(null);
  const [problem, setProblem] = useState('');
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (!id) return undefined;
    let current = true;
    tradingLocal('reviewEntry', id).then((result) => {
      if (!current) return;
      if (result.commandId !== id || ![].concat(type).includes(result.type)) {
        throw new Error('The conflict no longer belongs to this form.');
      }
      setDraft({ ...result, options: invoiceOptionsFrom(result.catalogue,
        /^(purchase|pay-bill|purchase-return)\./.test(result.type) ? 'supplier' : 'customer') });
    }).catch((error) => { if (current) setProblem(error.message); });
    return () => { current = false; };
  }, [id, String(type)]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = draft?.commandId === id ? draft : null;
  return { id, draft: ready, reason, setReason, problem };
}

export const useInvoiceCorrection = (purchase) => useEntryCorrection(purchase ? 'purchase.create' : 'sale.create');

export function InvoiceCorrectionNotice({ correction }) {
  if (!correction.id) return null;
  const ur = getCurrentLanguage() === 'ur';
  const code = correction.draft?.conflict;
  const issue = code === 'FINANCIAL_INVARIANT' || code === 'VERSION_CONFLICT'
    ? (ur ? 'تازہ اسٹاک یا بقایا چیک کریں۔' : 'Check the latest available stock or balance.')
    : (ur ? 'تازہ کھاتوں کے مطابق اندراج دیکھیں۔' : 'Review the entry against the latest accounting data.');
  return <aside className="rounded-lg border border-amber-300 bg-amber-50 p-3">
    <p role="status">{correction.problem || (correction.draft ? issue : ur ? 'تصدیق شدہ کھاتے لوڈ ہو رہے ہیں…' : 'Loading verified accounting information…')}</p>
    {correction.draft && <label>{ur ? 'درستی کی وجہ' : 'Reason for correction'}
      <input maxLength={250} value={correction.reason} onChange={(event) => correction.setReason(event.target.value)} className="input" />
    </label>}
  </aside>;
}

export async function submitInvoiceCorrection(correction, form, purchase) {
  if (!correction.draft || !correction.reason.trim()) throw new Error('Open the correction and enter a reason first.');
  const { revision, businessDate, payload: original } = correction.draft;
  const payload = localInvoicePayload(form, purchase, businessDate);
  await tradingLocal('resolveEntry', correction.id, { action: 'amend', revision, reason: correction.reason,
    payload: { ...payload, ...(original.notes !== undefined && { notes: original.notes }) } });
}

function settlementPayload(form, purchase, advance, businessDate) {
  if (form.get('date') !== businessDate || form.has('attachments') ||
      JSON.parse(form.get('keepAttachmentKeys') || '[]').length) {
    throw new Error('Offline settlements require today’s date, an existing customer, supplier or party and no attachments.');
  }
  const entries = JSON.parse(form.get('paymentEntries')).map(({ account, amount, paymentType }) => {
    const tender = String(paymentType).toLowerCase();
    if (!['cash', 'online', 'bank'].includes(tender)) throw new Error('Select cash or bank payment for offline posting.');
    return { accountId: account, amount: Number(amount), tender };
  });
  return { partyId: form.get('partyId') || form.get(purchase ? 'supplier' : 'customer'), entries, advance,
    discountAmount: Number(form.get('discountAmount')), notes: form.get('description') || '' };
}

export async function saveLocalSettlement(ticket, form, purchase, advance = false) {
  ticket.current ??= await tradingLocal('draft');
  const payload = settlementPayload(form, purchase, advance, ticket.current.businessDate);
  const saved = await tradingLocal('save', purchase ? 'pay-bill.create' : 'receipt.create', ticket.current, payload);
  ticket.current = null;
  return saved;
}

// The corrected settlement keeps its identity and business date; the owner's reason is recorded with the amendment.
export async function submitSettlementCorrection(correction, form, purchase) {
  if (!correction.draft || !correction.reason.trim()) throw new Error('Open the correction and enter a reason first.');
  const { revision, businessDate, payload: original } = correction.draft;
  const payload = settlementPayload(form, purchase, original.advance === true, businessDate);
  await tradingLocal('resolveEntry', correction.id, { action: 'amend', revision, reason: correction.reason, payload });
}

// Any other corrected entry: the original form builds the same payload it saves, under the entry's own identity.
export async function submitEntryCorrection(correction, payload) {
  if (!correction.draft || !correction.reason.trim()) throw new Error('Open the correction and enter a reason first.');
  await tradingLocal('resolveEntry', correction.id, { action: 'amend', revision: correction.draft.revision, reason: correction.reason, payload });
}

// Form values for a saved settlement payload (the original form's own field names).
export function settlementFormValues(draft) {
  const { payload, businessDate } = draft;
  const label = { cash: 'Cash', bank: 'Bank', online: 'Online' };
  return { partyId: payload.partyId, date: businessDate, discountAmount: payload.discountAmount || '', description: payload.notes || '',
    entries: payload.entries.map(({ accountId, amount, tender }) => ({ account: accountId, amount, paymentType: label[tender] || 'Cash' })) };
}

// Offline documents use the same print page as online ones (/print/<type>/<id>): `open` shows the preview and, with
// autoPrint, opens the single system print dialog once the document is shown. Nothing is requested from the server.
export function useLocalInvoicePreview() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  async function open(id, { autoPrint = false, returnTo } = {}) {
    if (!id) throw new Error('Save the offline invoice before opening print preview.');
    navigate(`/print/local/${encodeURIComponent(id)}`, { state: { autoPrint, returnTo: returnTo || pathname + search } });
  }

  return { open, modal: null };
}
export async function saveLocalParty(ticket, kind, form, record) {
  if (Number(form.openingBalance) || (record && !record.editable)) throw new Error(t('offline.partyProfileScope'));
  // A party's role is chosen once offline; changing it later changes its account type and stays online.
  if (kind === 'party' && record && form.role !== record.role) throw new Error(t('offline.partyProfileScope'));
  ticket.current ??= await tradingLocal('draft');
  const { name, phone, email, address, type, supplierType, notes, role } = form;
  const profile = { name, phone, email, address, ...(kind === 'customer' ? { type } : kind === 'party' ?
    { notes, ...(!record && { role }) } : { supplierType, notes }) };
  await tradingLocal('save', kind + (record ? '.update' : '.create'), ticket.current, {
    ...profile, ...(record && { recordId: record._id }),
  });
  ticket.current = null;
}
