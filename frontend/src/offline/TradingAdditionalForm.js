import React, { useState } from 'react';
import { getCurrentLanguage } from '../i18n/i18n';

const tr = (en, ur) => getCurrentLanguage() === 'ur' ? ur : en;
const labels = {
  name: ['Name', 'نام'], phone: ['Phone', 'فون'], email: ['Email', 'ای میل'], address: ['Address', 'پتا'],
  unit: ['Base unit', 'بنیادی اکائی'], salePrice: ['Selling rate', 'فروخت کا نرخ'], unitCost: ['Unit cost', 'فی اکائی لاگت'],
  rackNo: ['Rack number', 'ریک نمبر'], description: ['Description', 'تفصیل'], notes: ['Reason or description', 'وجہ یا تفصیل'],
  lowStockThreshold: ['Low stock threshold', 'کم اسٹاک کی حد'], amount: ['Amount', 'رقم'],
  newQuantity: ['Counted quantity', 'گنی گئی مقدار'], quantity: ['Quantity', 'مقدار'],
  purchaseCost: ['Purchase cost per unit', 'فی اکائی خرید لاگت'], currentValue: ['Current value per unit', 'فی اکائی موجودہ قدر'],
  unitAmount: ['Proceeds per unit', 'فی اکائی فروخت کی رقم'],
};
const masterFields = {
  customer: ['name', 'phone', 'email', 'address'], supplier: ['name', 'phone', 'email', 'address', 'notes'],
  party: ['name', 'phone', 'email', 'address', 'notes'],
  product: ['name', 'unit', 'unitCost', 'salePrice', 'rackNo', 'description', 'lowStockThreshold'],
};
const numeric = new Set(['salePrice', 'unitCost', 'lowStockThreshold', 'amount', 'newQuantity', 'quantity', 'purchaseCost', 'currentValue', 'unitAmount']);
const emptyLine = () => ({ account: '', type: 'debit', amount: '' });
const heading = (value) => tr(...labels[value]);

function Select({ label, options, value, onChange, required = true }) {
  return <label>{label}<select className="input" value={value ?? ''} onChange={(event) => onChange(event.target.value)} required={required}>
    <option value="">{tr('Select', 'منتخب کریں')}</option>
    {options.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
  </select></label>;
}

export default function TradingAdditionalForm({ type, catalogue, busy, save, initial }) {
  const [values, setValues] = useState(initial || {});
  const [lines, setLines] = useState([emptyLine(), { ...emptyLine(), type: 'credit' }]);
  const [error, setError] = useState('');
  const [entity, action] = type.split('.');
  const fields = masterFields[entity] || [];
  const master = Object.hasOwn(masterFields, entity);
  const update = action === 'update';
  const set = (field, value) => setValues((current) => ({ ...current, [field]: value }));
  const field = (name, required = false) => <label key={name}>{heading(name)}<input className="input"
    type={numeric.has(name) ? 'number' : name === 'email' ? 'email' : 'text'} value={values[name] ?? ''} required={required}
    min={numeric.has(name) ? '0' : undefined} step={name === 'newQuantity' ? '0.000001' : numeric.has(name) ? '0.01' : undefined}
    onChange={(event) => set(name, event.target.value)} /></label>;
  const select = (name, label, options, required) => <Select label={label} options={options ?? []} value={values[name]}
    onChange={(value) => set(name, value)} required={required} />;
  const patchLine = (index, patch) => setLines((current) => current.map((line, position) => position === index ? { ...line, ...patch } : line));

  function submit(event) {
    event.preventDefault();
    const data = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '').map(([name, value]) =>
      [name, numeric.has(name) ? Number(value) : value]));
    if (master && update && Object.keys(data).length === 1) {
      setError(tr('Enter a field to update.', 'تبدیلی کے لیے کوئی خانہ پُر کریں۔'));
      return;
    }
    setError('');
    if (type === 'journal.create') data.lines = lines.map((line) => ({ ...line, amount: Number(line.amount) }));
    const date = type === 'journal.reverse' ? catalogue.reversibleJournals?.find(({ id }) => id === data.originalId)?.businessDate : undefined;
    save(data, date);
  }

  return <form className="space-y-3" onSubmit={submit}>
    {master && <div className="grid sm:grid-cols-2 gap-2">
      {update && !initial && select('recordId', tr('Record to update', 'تبدیلی کے لیے ریکارڈ'), catalogue.masterOptions?.[entity])}
      {update && initial && <p>{catalogue.masterOptions?.[entity]?.find((record) => record.id === initial.recordId)?.name}</p>}
      {fields.map((name) => field(name, !update && ['name', 'unit', 'unitCost'].includes(name)))}
      {entity === 'product' && select('categoryId', tr('Category', 'زمرہ'), catalogue.categories, false)}
      {entity === 'party' && !update && select('role', tr('Role', 'کردار'), [
        { id: 'both', name: tr('Customer + Supplier', 'گاہک + سپلائر') },
        { id: 'customer', name: tr('Customer', 'گاہک') }, { id: 'supplier', name: tr('Supplier', 'سپلائر') }])}
    </div>}
    {['stock.adjust', 'stock.opening'].includes(type) && <div className="grid sm:grid-cols-2 gap-2">
      {select('productId', tr('Zero-cost product', 'صفر لاگت والی شے'), catalogue.products.filter((product) =>
        product.unitCost === 0 && product.hasValuedStock === false && (type === 'stock.adjust' || product.hasMovement === false)))}
      {field('newQuantity', true)}
    </div>}
    {type === 'opening.post' && <div className="grid sm:grid-cols-2 gap-2">
      {select('accountId', tr('Unused cash or bank account', 'غیر استعمال شدہ نقد یا بینک کھاتا'), catalogue.openingAccounts)}
      {field('amount', true)}
    </div>}
    {type === 'opening.account' && <div className="grid sm:grid-cols-2 gap-2">
      {select('accountId', tr('Eligible unused account', 'مجاز غیر استعمال شدہ کھاتا'), catalogue.generalOpeningAccounts)}
      {field('amount', true)}
    </div>}
    {['asset.post', 'asset.sell'].includes(type) && <div className="grid sm:grid-cols-2 gap-2">
      {type === 'asset.post' ? <>
        {field('name', true)}
        {select('categoryId', tr('Asset category', 'اثاثے کا زمرہ'), catalogue.assetCategories)}
        {['quantity', 'purchaseCost', 'currentValue'].map((name) => field(name, true))}
      </> : <>
        {select('assetId', tr('Purchased asset', 'خریدا ہوا اثاثہ'), catalogue.disposableAssets)}
        {['quantity', 'unitAmount'].map((name) => field(name, true))}
      </>}
      <Select label={tr('Payment type', 'ادائیگی کی قسم')} value={values.paymentMethod}
        options={[{ id: 'cash', name: tr('Cash', 'نقد') }, { id: 'bank', name: tr('Bank', 'بینک') }]}
        onChange={(paymentMethod) => setValues((current) => ({ ...current, paymentMethod, paymentAccountId: '' }))} />
      {select('paymentAccountId', tr('Payment account', 'ادائیگی کا کھاتا'), catalogue.paymentAccounts.filter(({ tender }) => tender.includes(values.paymentMethod)))}
    </div>}
    {type === 'journal.reverse' && select('originalId', tr('Original journal', 'اصل جرنل'), catalogue.reversibleJournals)}
    {type === 'journal.create' && <>
      {lines.map((line, index) => <div className="flex gap-2 flex-wrap items-end" key={index}>
        <Select label={tr('Account', 'کھاتا')} options={catalogue.journalAccounts ?? []} value={line.account} onChange={(account) => patchLine(index, { account })} />
        <Select label={tr('Side', 'اندراج کی سمت')} options={[{ id: 'debit', name: tr('Debit', 'ڈیبٹ') }, { id: 'credit', name: tr('Credit', 'کریڈٹ') }]}
          value={line.type} onChange={(type) => patchLine(index, { type })} />
        <label>{heading('amount')}<input className="input" type="number" min="0.01" step="0.01" value={line.amount} required
          onChange={(event) => patchLine(index, { amount: event.target.value })} /></label>
        {lines.length > 2 && <button type="button" className="btn" onClick={() => setLines((current) => current.filter((_, position) => position !== index))}>
          {tr('Remove line', 'قطار ہٹائیں')}</button>}
      </div>)}
      <button type="button" className="btn" disabled={lines.length >= 20} onClick={() => setLines((current) => [...current, emptyLine()])}>
        {tr('Add line', 'قطار شامل کریں')}</button>
    </>}
    {!master && field('notes', true)}
    {error && <p role="alert">{error}</p>}
    <button className="btn" type="submit" disabled={busy}>{tr('Save', 'محفوظ کریں')}</button>
  </form>;
}
