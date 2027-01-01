import { formatWeavingDate } from '../../utils/weaving/dateDisplay';
import { ContractProgress, getOperationalProgress } from '../../components/weaving/WeavingProductionContext';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import { FaEdit, FaEye, FaFileContract, FaPlus, FaSearch, FaTimes } from 'react-icons/fa';

import { t } from '../../i18n/i18n';
import { formatDocumentReference } from '../../utils/referenceDisplay';
import { formatWeavingNumber } from '../../utils/weaving/numberDisplay';

import WeavingCounterpartySelect from '../../components/weaving/WeavingCounterpartySelect';
import SearchableCreatableSelect from '../../components/weaving/SearchableCreatableSelect';
import WeightKgLbsInput, { KG_TO_LBS } from '../../components/weaving/WeightKgLbsInput';

import WeavingFormActions from '../../components/weaving/WeavingFormActions';
import { useWeavingFeedback } from '../../components/weaving/WeavingFeedbackModal';

import {
  createWeavingContract,
  getWeavingContractMeta,
  listWeavingContracts,
  updateWeavingContract,
} from '../../services/weavingOperationsService';

import { getBusinessDateInputValue } from '../../utils/localDateTime';

const input = `
  mt-1
  h-9
  w-full
  rounded-md
  border
  border-slate-300
  bg-white
  px-3
  text-sm
  text-slate-800
  outline-none
  transition-all
  duration-150
  placeholder:text-slate-400
  hover:border-teal-400
  hover:bg-teal-50/20
  focus:border-teal-500
  focus:bg-white
  focus:ring-2
  focus:ring-teal-100
  disabled:cursor-not-allowed
  disabled:bg-slate-100
  disabled:text-slate-500
`;

const createRequestKey = () => window.crypto?.randomUUID?.() || `contract-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const fresh = (type, number = '') => ({
  type,
  contractType: 'fabric_sale',
  purchaseItemType: 'yarn',
  contractNo: type === 'purchase' ? '' : number,
  entryNo: type === 'purchase' ? number : '',
  contractDate: getBusinessDateInputValue(),
  partyId: '',
  partyName: '',
  itemId: '',
  quantity: '',
  kg: '',
  lbs: '',
  sourceEntryUnit: 'KG',
  unit: type === 'purchase' ? 'KG' : 'Meter',
  rate: '',
  deliveryDate: '',
  brokerName: '',
  commissionPercent: '',
  creditDays: '',
  paymentTerms: '',
  packingTerms: '',
  deliveryTerms: '',
  expiryDate: '',
  status: 'active',
  notes: '',
  requestKey: createRequestKey(),
});

const itemLabel = (item) => item.displayLabel || item.name;

const quantityText = (value, unit) => value == null || value === ''
  ? '-'
  : [formatWeavingNumber(value), unit === 'Meter' ? 'M' : unit].filter(Boolean).join(' ');

function ProductionContractDetails({ contract, label }) {
  const progress = contract.progress;
  const { targetMeter } = getOperationalProgress(contract);
  const produced = Number(progress?.grossProducedMeter ?? 0);
  const percent = targetMeter > 0 && progress?.grossProducedMeter != null
    ? Math.max(0, Math.round(produced / targetMeter * 1000) / 10)
    : null;
  const value = contract.quantity != null && contract.rate != null
    ? Number(contract.quantity) * Number(contract.rate)
    : null;
  const cards = [
    [label('contractQuantity'), quantityText(contract.quantity, contract.unit)],
    [t('weaving.production.produced'), quantityText(progress?.grossProducedMeter, 'M')],
    [label('gradeA'), quantityText(progress?.goodMeter, 'M')],
    [label('gradeB'), quantityText(progress?.bGradeMeter, 'M')],
    [t('weaving.production.rejected'), quantityText(progress?.rejectedMeter, 'M')],
    ...(contract.contractType === 'fabric_sale'
      ? [[t('weaving.production.externalSupply'), quantityText(progress?.externalPurchasedMeter, 'M')]]
      : []),
  ];
  const info = [
    [label('rate'), contract.rate == null ? '-' : `Rs. ${formatWeavingNumber(contract.rate)} / ${contract.unit}`],
    [label('contractValue'), value == null || !Number.isFinite(value) ? '-' : `Rs. ${formatWeavingNumber(value)}`],
    [label('deliveryDate'), formatWeavingDate(contract.deliveryDate)],
    [label('broker'), contract.brokerName],
    [label('paymentTerms'), contract.paymentTerms],
    [label('expiryDate'), contract.expiryDate && formatWeavingDate(contract.expiryDate)],
    ['Status', contract.status],
    [label('notesTerms'), contract.notes],
  ];
  return (
    <div className="space-y-4 bg-slate-50 p-4 sm:p-5">
      <dl className="grid grid-cols-2 gap-2.5">
        {cards.map(([name, amount]) => <div key={name} className="rounded-md border border-slate-200 bg-white px-3 py-2.5">
          <dt className="text-xs font-semibold text-slate-600">{name}</dt>
          <dd className="mt-0.5 text-lg font-bold tabular-nums text-slate-900">{amount}</dd>
        </div>)}
      </dl>
      <section className="rounded-md border border-slate-200 bg-white p-3">
        <div className="flex justify-between gap-3 text-sm font-bold text-slate-900">
          <span>{t('weaving.fabricStock.productionProgress')}</span>
          <span className="tabular-nums">{percent == null ? '-' : `${formatWeavingNumber(percent)}%`}</span>
        </div>
        {percent != null && <progress aria-label={t('weaving.fabricStock.productionProgress')}
          className="mt-2 block h-2 w-full accent-teal-700" value={Math.min(100, percent)} max={100} />}
        <p className="mt-2 text-xs text-slate-600">{t('weaving.fabricStock.operationalNote')}</p>
      </section>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-md border border-slate-200 bg-white p-3 text-sm">
        {info.map(([name, content]) => <div key={name} className={name === label('notesTerms') ? 'col-span-full' : 'min-w-0'}>
          <dt className="text-xs font-semibold text-slate-500">{name}</dt>
          <dd className="mt-0.5 whitespace-pre-wrap break-words font-semibold text-slate-900">{content || '-'}</dd>
        </div>)}
      </dl>
    </div>
  );
}

const Field = ({ label, children, span = '' }) => (
  <label className={`min-w-0 text-xs font-semibold text-slate-600 ${span}`}>
    <span className="block min-h-[18px] leading-[18px]">{label}</span>

    {children}
  </label>
);

const WeavingContractsPage = ({ initialTab = 'sales', embedded = false, listMode = false, onNew }) => {
  const [tab, setTab] = useState(initialTab);

  const [meta, setMeta] = useState({
    yarns: [],
    fabrics: [],
    parties: [],
    nextNumbers: {},
  });

  const [rows, setRows] = useState([]);
  const [form, setForm] = useState(fresh(initialTab));

  const [editingId, setEditingId] = useState('');

  const [search, setSearch] = useState('');

  const [saving, setSaving] = useState(false);
  const saveInFlight = useRef(false);

  const [notice, setNotice] = useState(null);
  const [detail, setDetail] = useState(null);
  useWeavingFeedback(notice, setNotice);

  const loadMeta = useCallback(async () => {
    try {
      const setup = await getWeavingContractMeta();

      setup.yarns = (setup.yarns || []).map((row) => ({
        ...row,
        displayLabel: [row.name, row.millBrand, row.quality, row.count].filter(Boolean).join(' | '),
      }));

      setup.fabrics = (setup.fabrics || []).map((row) => ({
        ...row,
        displayLabel: [row.name, row.construction, row.width].filter(Boolean).join(' | '),
      }));

      setMeta(setup);
      setForm((current) => !editingId ? { ...current, ...(tab === 'purchase' ? { entryNo: current.entryNo || setup.nextNumbers?.purchase || '' } : { contractNo: current.contractNo || setup.nextNumbers?.sales || '' }) } : current);
    } catch (error) {
      setNotice({
        error: true,

        text: error.response?.data?.message || t('weaving.operations.loadFailed'),
      });
    }
  }, [editingId, tab]);

  const loadContracts = useCallback(async () => {
    try { setRows(await listWeavingContracts({ type: tab })); }
    catch (error) { setNotice({ error: true, text: error.response?.data?.message || t('weaving.operations.loadFailed') }); }
  }, [tab]);

  useEffect(() => {
    void loadMeta();
    void loadContracts();
  }, [loadMeta, loadContracts]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setEditingId('');

    setForm(fresh(tab, meta.nextNumbers?.[tab]));
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const label = (key) => t(`weaving.operations.${key}`);
  const partySelector = (
    <WeavingCounterpartySelect
      label={tab === 'sales' ? label('customer') : label('supplier')}
      placeholder="Search Party"
      parties={meta.parties}
      context={tab === 'sales' ? 'customer' : 'supplier'}
      value={form.partyId}
      required
      onChange={(partyId, row) =>
        setForm(current => ({ ...current, partyId, partyName: row?.name || '' }))
      }
      onPartySaved={saved => setMeta(current => {
        const exists = current.parties.some(row => row._id === saved._id);
        return {
          ...current,
          parties: exists
            ? current.parties.map(row => row._id === saved._id ? { ...row, ...saved } : row)
            : [...current.parties, saved],
        };
      })}
      onError={text => setNotice({ error: true, text })}
    />
  );

  const fabricContract = tab === 'sales' || form.purchaseItemType === 'fabric';
  const items = fabricContract ? meta.fabrics : meta.yarns;

  const reset = () => {
    setEditingId('');

    setForm(fresh(tab, meta.nextNumbers?.[tab]));
  };

  const save = async () => {
    if (saveInFlight.current) return;
    saveInFlight.current = true;
    setSaving(true);
    setNotice(null);

    try {
      let saved;
      if (editingId) {
        saved = await updateWeavingContract(editingId, form);
      } else {
        saved = await createWeavingContract(form);
      }

      setRows((current) => editingId
        ? current.map((row) => row._id === saved._id ? saved : row)
        : [saved, ...current.filter((row) => row._id !== saved._id)]);
      setNotice({
        text: t('weaving.operations.saved'),
      });

      setEditingId('');
      setForm(fresh(tab, tab === 'purchase' ? Number(saved.entryNo || 0) + 1 : meta.nextNumbers?.sales));
      void loadMeta();
      void loadContracts();
    } catch (error) {
      setNotice({
        error: true,

        text: error.response?.data?.message || t('weaving.operations.saveFailed'),
      });
    } finally {
      setSaving(false);
      saveInFlight.current = false;
    }
  };

  const edit = (row) => {
    setEditingId(row._id);

    setForm({
      ...fresh(tab),
      ...row,

      partyId: row.partyId?._id || row.partyId,

      itemId: row.itemId?._id || row.itemId,

      kg: row.unit === 'KG' ? row.quantity : '',

      lbs: row.unit === 'KG' ? Math.round(row.quantity * KG_TO_LBS * 1000) / 1000 : '',
    });

    window.scrollTo({
      top: 0,
      behavior: 'smooth',
    });
  };

  const visibleRows = rows.filter((row) => {
    const term = search.trim().toLocaleLowerCase('en');
    return !term || [row.entryNo, row.contractNo, row.partyName, row.itemName, row.contractDate, row.deliveryDate, row.status].some((value) => String(value || '').toLocaleLowerCase('en').includes(term));
  });

  const patch = (key) => (event) =>
    setForm((current) => ({
      ...current,
      [key]: event.target.value,
    }));

  return (
    <div
      className={
        embedded
          ? ''
          : 'min-h-full bg-gradient-to-br from-slate-50 via-white to-blue-50/50 px-3 pb-4 pt-1'
      }
    >
      <div className="mx-auto max-w-[1600px] space-y-2">
        {!embedded && (
          <>
            <header className="rounded-md border border-slate-200 bg-gradient-to-r from-white via-teal-50/60 to-emerald-50/40 px-4 py-3 shadow-sm">
              <h1 className="text-xl font-bold text-slate-900">{label('contracts')}</h1>

              <p className="mt-0.5 text-xs text-slate-500">{label('contractsSubtitle')}</p>
            </header>

            <div className="flex rounded-md border border-slate-200 bg-white p-1 shadow-sm">
              {['sales', 'purchase'].map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`flex-1 rounded-md px-4 py-2 text-sm font-semibold transition ${
                    tab === key
                      ? 'bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-teal-50 hover:text-teal-700'
                  }`}
                >
                  {key === 'sales' ? t('weaving.production.customerContracts') : label(`${key}Contract`)}
                </button>
              ))}
            </div>
          </>
        )}

        {/* FORM */}
        {!listMode && <section className="overflow-visible rounded-md border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 bg-gradient-to-r from-slate-50 via-white to-teal-50/60 px-4 py-2.5 font-bold text-slate-900">
            {editingId ? label('editContract') : label('newContract')}
          </div>

          <div className="grid gap-x-3 gap-y-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
            {tab === 'purchase' && <Field label="Purchase No">
              <input disabled className={input} value={form.entryNo} />
            </Field>}

            {tab === 'sales' && <Field label={`${label('contractNo')} *`}><input disabled className={input} value={formatDocumentReference(form.contractNo)} /></Field>}

            <Field label={`${label('contractDate')} *`}>
              <input
                type="date"
                className={input}
                value={form.contractDate}
                onChange={patch('contractDate')}
              />
            </Field>

            {tab === 'purchase' && <Field label={t('weaving.production.purchaseSubtype')}>
              <select className={input} value={form.purchaseItemType || 'yarn'} onChange={(event) => setForm({ ...form, purchaseItemType: event.target.value, itemId: '', unit: event.target.value === 'fabric' ? 'Meter' : 'KG', quantity: '', kg: '', lbs: '' })}>
                <option value="yarn">{t('weaving.production.yarnPurchaseContract')}</option>
                <option value="fabric">{t('weaving.production.fabricPurchaseContract')}</option>
              </select>
            </Field>}
            {tab === 'purchase' && <Field label={`${label('contractNo')} *`}>
              <input className={input} placeholder="Enter Contract No" value={form.contractNo} onChange={patch('contractNo')} />
            </Field>}
            {tab === 'sales' && (
              <Field label={`${t('weaving.sales.contractType')} *`}>
                <select
                  className={input}
                  value={form.contractType}
                  onChange={patch('contractType')}
                >
                  <option value="fabric_sale">{t('weaving.sales.fabricSale')}</option>

                  <option value="conversion">{t('weaving.sales.conversion')}</option>
                </select>
              </Field>
            )}

            {tab === 'purchase' && !fabricContract && <>
              <SearchableCreatableSelect
                label={label('yarnMaster')}
                placeholder="Search Item"
                options={meta.yarns}
                value={form.itemId}
                required
                getLabel={itemLabel}
                onChange={(itemId, row) => setForm({ ...form, itemId, yarnCount: row?.count || '' })}
              />
              <Field label="Count"><input disabled className={input} value={form.yarnCount || meta.yarns.find((row) => String(row._id) === String(form.itemId))?.count || ''} /></Field>
              {partySelector}
              <Field label={`${label('rate')} *`}><input type="number" min="0" className={input} value={form.rate} onChange={patch('rate')} /></Field>
              <div className="sm:col-span-2"><WeightKgLbsInput kg={form.kg} lbs={form.lbs} required onChange={(value) => setForm({ ...form, ...value })} /></div>
              <Field label={label('deliveryDate')}><input type="date" className={input} value={form.deliveryDate} onChange={patch('deliveryDate')} /></Field>
            </>}

            {fabricContract && partySelector}

            {(tab === 'sales' || fabricContract) && <SearchableCreatableSelect
              label={fabricContract ? label('fabricQuality') : label('yarnMaster')}
              placeholder="Search Item"
              options={items}
              value={form.itemId}
              required
              getLabel={itemLabel}
              onChange={(itemId, row) =>
                setForm({
                  ...form,
                  itemId,

                  ...(fabricContract && row
                    ? {
                        unit: row.primaryUnit,
                      }
                    : {}),
                })
              }
            />}

            {(tab === 'sales' || fabricContract) && <Field label={`${label('unit')} *`}>
              <select
                className={input}
                value={form.unit}
                onChange={patch('unit')}
                disabled={!fabricContract}
              >
                {(tab === 'sales' || form.unit === 'KG') && <option>KG</option>}
                {fabricContract && <><option>Meter</option><option>Yard</option></>}
              </select>
            </Field>}

            {(tab === 'sales' || fabricContract) && <div className="sm:col-span-2">
              {form.unit === 'KG' ? (
                <WeightKgLbsInput
                  kg={form.kg}
                  lbs={form.lbs}
                  required
                  onChange={(value) =>
                    setForm({
                      ...form,
                      ...value,
                    })
                  }
                />
              ) : (
                <Field label={`${label('quantity')} (${form.unit}) *`}>
                  <input
                    type="number"
                    min="0"
                    className={input}
                    value={form.quantity}
                    onChange={patch('quantity')}
                  />
                </Field>
              )}
            </div>}

            {(tab === 'sales' || fabricContract) && <Field label={`${label('rate')} *`}>
              <input
                type="number"
                min="0"
                className={input}
                value={form.rate}
                onChange={patch('rate')}
              />
            </Field>}

            {(tab === 'sales' || fabricContract) && <Field label={label('deliveryDate')}>
              <input
                type="date"
                className={input}
                value={form.deliveryDate}
                onChange={patch('deliveryDate')}
              />
            </Field>}

            {tab === 'sales' && (
              <>
                <Field label="Broker">
                  <input className={input} value={form.brokerName} onChange={patch('brokerName')} />
                </Field>

                <Field label="Commission %">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    className={input}
                    value={form.commissionPercent}
                    onChange={patch('commissionPercent')}
                  />
                </Field>

                <Field label={t('weaving.sales.creditDays')}>
                  <input
                    type="number"
                    min="0"
                    className={input}
                    value={form.creditDays}
                    onChange={patch('creditDays')}
                  />
                </Field>

                <Field label="Expiry Date">
                  <input
                    type="date"
                    className={input}
                    value={form.expiryDate}
                    onChange={patch('expiryDate')}
                  />
                </Field>

                <Field label="Payment Terms">
                  <input
                    className={input}
                    value={form.paymentTerms}
                    onChange={patch('paymentTerms')}
                  />
                </Field>

                <Field label="Packing Terms">
                  <input
                    className={input}
                    value={form.packingTerms}
                    onChange={patch('packingTerms')}
                  />
                </Field>

                <Field label="Delivery Terms">
                  <input
                    className={input}
                    value={form.deliveryTerms}
                    onChange={patch('deliveryTerms')}
                  />
                </Field>

                <Field label="Status">
                  <select className={input} value={form.status} onChange={patch('status')}>
                    <option value="active">Active</option>

                    <option value="complete">Complete</option>

                    <option value="expired">Expired</option>
                  </select>
                </Field>
              </>
            )}

            <Field label={label('notesTerms')} span="sm:col-span-2 lg:col-span-4">
              <textarea
                rows="2"
                className={`${input} h-16 resize-none py-2`}
                value={form.notes}
                onChange={patch('notes')}
              />
            </Field>

            <div className="col-span-full border-t border-slate-100 pt-2">
              <WeavingFormActions
                editing={!!editingId}
                saving={saving}
                onSaveClose={save}
                onSaveNew={save}
                onClear={reset}
                onCancel={reset}
              />
            </div>
          </div>
        </section>}

        {/* LIST */}
        <section className="overflow-hidden rounded-md border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/60 px-4 py-2.5">
            <h2 className="font-bold text-slate-900">{tab === 'sales' ? t('weaving.production.customerContracts') : label(`${tab}Contract`)}</h2>

            <div className="flex w-full items-center gap-2 sm:w-auto">
              {listMode && <button type="button" onClick={onNew} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-teal-600 px-3 text-sm font-semibold text-white hover:bg-teal-700"><FaPlus /> {label('newContract')}</button>}
              <div className="relative min-w-0 flex-1 sm:w-72">
              <FaSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-400" />

              <input
                className={`${input} mt-0 pl-8`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={label('search')}
              />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table data-wv-grid="contracts" data-wv-actions="" className={`min-w-full text-sm ${tab === 'sales' ? '[&_td]:border-r [&_td]:border-slate-200 [&_td]:px-3 [&_td]:py-2 [&_td:last-child]:border-r-0' : ''}`}>
              <thead className={`text-left text-xs uppercase ${tab === 'sales' ? 'bg-slate-900 text-white [&_th]:border-r [&_th]:border-slate-700 [&_th:last-child]:border-r-0' : 'bg-gradient-to-r from-slate-100 to-teal-50 text-slate-600'}`}>
                <tr>
                {[
                    ...(tab === 'purchase' ? ['purchaseNo', 'contractNo'] : ['contractNo']),
                    'contractDate',
                    'party',
                    'item',
                    'quantity',
                    ...(tab === 'sales' ? ['produced'] : []),
                    'rate',
                    'actions',
                  ].map((key) => (
                    <th key={key} scope="col" className={`whitespace-nowrap px-4 py-2.5 ${tab === 'sales' && ['quantity', 'produced', 'rate'].includes(key) ? 'text-right' : ''}`}>
                      {key === 'purchaseNo' ? 'Purchase No' : label(key)}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row._id} tabIndex={0} onClick={() => setDetail(row)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); setDetail(row); } }} className="cursor-pointer border-t border-slate-200 transition hover:bg-teal-50/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-teal-500">
                    {tab === 'purchase' && <td className="px-4 py-2.5 font-semibold text-slate-900">{row.entryNo || String(row.contractNo || '').match(/^PC-(\d+)$/i)?.[1] || '-'}</td>}
                    <td className="px-4 py-2.5 font-semibold text-slate-900">
                      {formatDocumentReference(row.contractNo)}

                      {row.type === 'purchase' && <div className="text-xs font-normal text-teal-700">{t(row.purchaseItemType === 'fabric' ? 'weaving.production.fabricPurchaseContract' : 'weaving.production.yarnPurchaseContract')}</div>}
                      {row.type === 'sales' && (
                        <div className="text-xs font-normal text-teal-700">
                          {row.contractType === 'conversion'
                            ? t('weaving.sales.conversion')
                            : t('weaving.sales.fabricSale')}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-2.5">{formatWeavingDate(row.contractDate)}</td>

                    <td className="px-4 py-2.5">{row.partyName}</td>

                    <td className="px-4 py-2.5">{row.itemName}</td>

                    <td className={`px-4 py-2.5 ${tab === 'sales' ? 'whitespace-nowrap text-right tabular-nums' : ''}`}>
                      {tab === 'sales' ? quantityText(row.quantity, row.unit) : <>{formatWeavingNumber(row.quantity)} {row.unit}<ContractProgress contract={row} /></>}
                    </td>

                    {tab === 'sales' && <td className="whitespace-nowrap text-right font-semibold tabular-nums">{quantityText(row.progress?.grossProducedMeter, 'M')}</td>}
                    <td className={`px-4 py-2.5 ${tab === 'sales' ? 'whitespace-nowrap text-right tabular-nums' : ''}`}>{formatWeavingNumber(row.rate)}</td>

                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1 whitespace-nowrap">
                      {tab === 'sales' && <button type="button" title={t('weaving.sales.view')} aria-label={t('weaving.sales.view')}
                        onClick={(event) => { event.stopPropagation(); setDetail(row); }}
                        className="rounded-md p-2 text-teal-700 transition hover:bg-teal-100"><FaEye aria-hidden="true" /></button>}
                      <button
                        type="button"
                        title="Edit"
                        onClick={(event) => { event.stopPropagation(); edit(row); if (listMode) onNew(); }}
                        className="rounded-md p-2 text-teal-700 transition hover:bg-teal-100"
                      >
                        <FaEdit />
                      </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {!rows.length && (
              <div className="p-10 text-center text-slate-500">
                <FaFileContract className="mx-auto mb-2 text-2xl text-slate-300" />

                {label('noRecords')}
              </div>
            )}
          </div>
        </section>

        {detail && (
          <div className="fixed inset-0 z-[300] flex justify-end bg-slate-950/40" onClick={() => setDetail(null)}>
            <aside className="h-full w-full max-w-lg overflow-y-auto bg-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
              <header className="sticky top-0 flex items-start gap-3 border-b bg-white p-5">
                <div className="mr-auto min-w-0"><h2 className="text-xl font-bold text-slate-900">{formatDocumentReference(detail.contractNo)}</h2>
                  {detail.type === 'sales' ? <>
                    <p className="mt-1 break-words text-sm font-semibold text-slate-700">{[detail.partyName, detail.itemName].filter(Boolean).join(' · ')}</p>
                    <p className="mt-1 text-xs text-slate-600">{formatWeavingDate(detail.contractDate)} · {t(detail.contractType === 'conversion' ? 'weaving.sales.conversion' : 'weaving.sales.fabricSale')}</p>
                  </> : <p className="text-sm text-slate-500">{label('purchaseContract')}</p>}
                </div>
                <button type="button" aria-label={t('common.close')} onClick={() => setDetail(null)} className="grid h-9 w-9 shrink-0 place-items-center rounded-md border text-slate-600 hover:bg-slate-50"><FaTimes /></button>
              </header>
              {detail.type === 'sales' ? <ProductionContractDetails contract={detail} label={label} /> : <>
              <ContractProgress contract={detail} />
              <dl className="grid grid-cols-2 gap-x-4 gap-y-5 p-5 text-sm">
                {[
                  [label('contractDate'), formatWeavingDate(detail.contractDate)],
                  [label('party'), detail.partyName],
                  [label('item'), detail.itemName],
                  [label('quantity'), `${detail.quantity} ${detail.unit}`],
                  [label('rate'), detail.rate],
                  ['Status', detail.status],
                  [label('deliveryDate'), formatWeavingDate(detail.deliveryDate)],
                  ['Broker', detail.brokerName || '-'],
                  ['Payment Terms', detail.paymentTerms || '-'],
                  [label('notesTerms'), detail.notes || '-'],
                ].map(([name, value]) => <div key={name} className="min-w-0"><dt className="text-xs font-semibold uppercase text-slate-500">{name}</dt><dd className="mt-1 break-words font-semibold text-slate-900">{value || '-'}</dd></div>)}
              </dl>
              </>}
            </aside>
          </div>
        )}
      </div>
    </div>
  );
};

export default WeavingContractsPage;
