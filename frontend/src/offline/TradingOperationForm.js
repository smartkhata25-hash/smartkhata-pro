import React, { useState } from 'react';
import { getCurrentLanguage } from '../i18n/i18n';

const tr = (en, ur) => getCurrentLanguage() === 'ur' ? ur : en;
const names = {
  'sale.create': ['Sale invoice', 'فروخت کا بل'], 'purchase.create': ['Purchase invoice', 'خرید کا بل'],
  'receipt.create': ['Receive payment', 'رقم وصول کریں'], 'pay-bill.create': ['Pay bill', 'سپلائر کو ادائیگی'],
  'expense.post': ['Expense', 'خرچ'], 'transfer.create': ['Account transfer', 'کھاتوں میں منتقلی'],
  'sale-return.create': ['Sale return', 'فروخت واپسی'], 'purchase-return.create': ['Purchase return', 'خرید واپسی'],
  'customer.create': ['New customer', 'نیا گاہک'], 'customer.update': ['Update customer', 'گاہک کی تفصیل میں تبدیلی'],
  'supplier.create': ['New supplier', 'نیا سپلائر'], 'supplier.update': ['Update supplier', 'سپلائر کی تفصیل میں تبدیلی'],
  'party.create': ['New party', 'نئی پارٹی'], 'party.update': ['Update party', 'پارٹی کی تفصیل میں تبدیلی'],
  'product.create': ['New product', 'نئی شے'], 'product.update': ['Update product', 'شے کی تفصیل میں تبدیلی'],
  'stock.adjust': ['Inventory adjustment', 'اسٹاک کی درستی'], 'opening.post': ['Opening balance', 'ابتدائی بیلنس'],
  'stock.opening': ['Opening stock', 'ابتدائی اسٹاک'],
  'journal.create': ['Manual journal', 'دستی جرنل'], 'journal.reverse': ['Reverse journal', 'جرنل واپس کریں'],
  'asset.post': ['Buy business asset', 'کاروباری اثاثے کی خرید'],
  'asset.sell': ['Sell business asset', 'کاروباری اثاثے کی فروخت'],
  'opening.account': ['General account opening', 'عام کھاتے کا ابتدائی بیلنس'],
};
export const tradingOperationLabel = (type) => names[type] ? tr(...names[type]) : type;
const entry = () => ({ accountId: '', amount: '', tender: 'cash' });
const money = (value) => value == null ? tr('Unavailable', 'دستیاب نہیں') : Number(value).toLocaleString(tr('en-PK', 'ur-PK'), { maximumFractionDigits: 2 });

function AccountSelect({ label, value, accounts, set, required = true }) {
  return <label>{label}<select className="input" value={value} onChange={(event) => set(event.target.value)} required={required}>
    <option value="">{tr('Select account', 'کھاتا منتخب کریں')}</option>
    {accounts.map((row) => <option key={row.id} value={row.id}>{row.name} · {money(row.balance)}</option>)}
  </select></label>;
}

function TenderEntries({ rows, setRows, accounts, max = 12, cheque = false }) {
  const change = (index, patch) => setRows((current) => current.map((row, i) => i === index ? { ...row, ...patch } : row));
  return <div className="space-y-2">
    {rows.map((row, index) => <div className="flex flex-wrap gap-2 items-end" key={index}>
      <label>{tr('Tender', 'ادائیگی کی قسم')}<select className="input" value={row.tender}
        onChange={(event) => change(index, { tender: event.target.value, accountId: '' })}>
        <option value="cash">{tr('Cash', 'نقد')}</option><option value="bank">{tr('Bank', 'بینک')}</option>
        <option value="online">{tr('Online transfer', 'آن لائن منتقلی')}</option>
        {cheque && <option value="cheque">{tr('Cheque', 'چیک')}</option>}
      </select></label>
      <AccountSelect label={tr('Payment account', 'ادائیگی کا کھاتا')} value={row.accountId}
        accounts={accounts.filter(({ tender }) => tender.includes(row.tender))} set={(accountId) => change(index, { accountId })} />
      <label>{tr('Amount', 'رقم')}<input type="number" min="0.01" step="0.01" className="input" value={row.amount}
        onChange={(event) => change(index, { amount: event.target.value })} required /></label>
      {rows.length > 1 && <button type="button" className="btn" onClick={() => setRows((items) => items.filter((_, i) => i !== index))}>
        {tr('Remove payment', 'ادائیگی ہٹائیں')}</button>}
    </div>)}
    {rows.length < max && <button type="button" className="btn" onClick={() => setRows((items) => [...items, entry()])}>
      {tr('Add payment account', 'ادائیگی کا کھاتا شامل کریں')}</button>}
  </div>;
}

export default function TradingOperationForm({ type, catalogue, canRefund, busy, save, initial = {} }) {
  const [partyId, setPartyId] = useState(initial.partyId ?? '');
  const [originalId, setOriginalId] = useState(initial.originalId ?? '');
  const [quantities, setQuantities] = useState(() => Object.fromEntries((initial.items || []).map((line) => [line.productId, line.quantity])));
  const [rows, setRows] = useState(initial.entries || (initial.refundAmount ? [
    { accountId: initial.paymentAccountId, amount: initial.refundAmount, tender: initial.tender }] : [entry()]));
  const [discount, setDiscount] = useState(initial.discountAmount ?? '');
  const [advance, setAdvance] = useState(Boolean(initial.advance));
  const [refund, setRefund] = useState(Boolean(initial.refundAmount));
  const [fromAccountId, setFrom] = useState(initial.fromAccountId ?? '');
  const [toAccountId, setTo] = useState(initial.toAccountId ?? '');
  const [categoryId, setCategory] = useState(initial.categoryId ?? '');
  const [amount, setAmount] = useState(initial.amount ?? '');
  const [notes, setNotes] = useState(initial.notes ?? '');
  const returning = type === 'sale-return.create' || type === 'purchase-return.create';
  const settlement = type === 'receipt.create' || type === 'pay-bill.create';
  const transfer = type === 'transfer.create';
  const purchase = type === 'pay-bill.create' || type === 'purchase-return.create';
  const accounts = catalogue.paymentAccounts.filter((row) => (row.currency ?? 'PKR') === 'PKR');
  const originals = (catalogue.originals || []).filter((row) => row.type === (purchase ? 'purchase.create' : 'sale.create'));
  const original = originals.find(({ id }) => id === originalId);
  const party = catalogue.parties.find(({ id }) => id === (original?.partyId ?? partyId));

  function submit(event) {
    event.preventDefault();
    const entries = rows.map((row) => ({ ...row, amount: Number(row.amount) }));
    if (transfer) return save({ fromAccountId, toAccountId, amount: Number(amount), notes });
    if (returning) return save({ originalId, notes, items: Object.entries(quantities).filter(([, qty]) => Number(qty) > 0)
      .map(([productId, qty]) => ({ productId, quantity: Number(qty) })),
    ...(refund ? { refundAmount: entries[0].amount, paymentAccountId: entries[0].accountId, tender: entries[0].tender } : {}) });
    if (settlement) return save({ partyId, entries, discountAmount: Number(discount), advance, notes });
    return save({ categoryId, entries, notes });
  }

  return <form className="space-y-2" onSubmit={submit}>
    {returning && <>
      <label>{tr('Original invoice', 'اصل بل')}<select className="input" value={originalId} required onChange={(event) => {
        setOriginalId(event.target.value); setQuantities({});
      }}>
        <option value="">{tr('Select invoice', 'بل منتخب کریں')}</option>
        {originals.map((row) => <option key={row.id} value={row.id}>{row.number}</option>)}
      </select></label>
      {original?.remaining.map(({ productId, name, quantity }) =>
        <label className="block" key={productId}>{name} · {tr('Remaining', 'باقی')} {quantity}
          <input type="number" className="input" value={quantities[productId] ?? ''} min="0" max={quantity} step={purchase ? '0.01' : '0.000001'}
            onChange={(event) => setQuantities({ ...quantities, [productId]: event.target.value })} />
        </label>)}
      {original && canRefund && <label><input type="checkbox" checked={refund} onChange={(event) => setRefund(event.target.checked)} />
        {tr('Refund money now', 'رقم ابھی واپس کریں')}</label>}
    </>}
    {settlement && <>
      <label>{purchase ? tr('Supplier', 'سپلائر') : tr('Customer', 'گاہک')}<select className="input" value={partyId} required
        onChange={(event) => setPartyId(event.target.value)}>
        <option value="">{tr('Select existing', 'موجودہ ریکارڈ منتخب کریں')}</option>
        {catalogue.parties.filter(({ kind }) => kind === (purchase ? 'supplier' : 'customer')).map((row) =>
          <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>
      <label>{tr('Settlement discount', 'ادائیگی کی رعایت')}<input className="input" type="number" min="0" step="0.01" value={discount}
        disabled={advance} onChange={(event) => setDiscount(event.target.value)} /></label>
      <label><input type="checkbox" checked={advance} onChange={(event) => { setAdvance(event.target.checked); if (event.target.checked) setDiscount(''); }} />
        {tr('Advance without a discount', 'رعایت کے بغیر پیشگی رقم')}</label>
    </>}
    {party && <p>{party.name} · {tr('Current balance', 'موجودہ بقایا')} {money(party.balance)}</p>}
    {transfer && <div className="flex flex-wrap gap-2">
      <AccountSelect label={tr('From account', 'رقم دینے والا کھاتا')} value={fromAccountId} accounts={accounts} set={setFrom} />
      <AccountSelect label={tr('To account', 'رقم وصول کرنے والا کھاتا')} value={toAccountId} accounts={accounts.filter(({ id }) => id !== fromAccountId)} set={setTo} />
      <label>{tr('Amount', 'رقم')}<input type="number" className="input" min="0.01" step="0.01" value={amount} required
        onChange={(event) => setAmount(event.target.value)} /></label>
    </div>}
    {type === 'expense.post' && <AccountSelect label={tr('Expense category', 'خرچ کی مد')} value={categoryId} accounts={catalogue.expenseCategories || []} set={setCategory} />}
    {(!transfer && (!returning || refund)) && <TenderEntries rows={rows} setRows={setRows} accounts={accounts} max={returning ? 1 : 12} cheque={!settlement} />}
    <label className="block">{tr('Notes or reference', 'تفصیل یا حوالہ')}<input className="input" maxLength={1000} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
    <button type="submit" className="btn" disabled={busy || (returning && !Object.values(quantities).some((value) => Number(value) > 0))}>
      {tr('Save transaction', 'اندراج محفوظ کریں')}</button>
  </form>;
}
