import { formatWeavingDate, formatWeavingTimestamp } from '../../utils/weaving/dateDisplay';
import React, { useMemo, useState } from 'react';
import { FaExchangeAlt, FaHistory, FaRecycle, FaTimes, FaUndo } from 'react-icons/fa';
import SearchableCreatableSelect from './SearchableCreatableSelect';
import { requestWeavingConfirmation, useWeavingFeedback } from './WeavingFeedbackModal';
import { t } from '../../i18n/i18n';
import { getBusinessDateInputValue } from '../../utils/localDateTime';
import { formatDocumentReference, formatReferenceText } from '../../utils/referenceDisplay';
import {
  createFabricTransfer,
  createRewinderRecovery,
  createYarnTransfer,
  reverseStockAdjustment,
} from '../../services/weavingStockControlService';
import { formatWeavingNumber } from '../../utils/weaving/numberDisplay';

const input = 'mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100 disabled:bg-slate-100';
const key = () => window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
const number = formatWeavingNumber;
const Field = ({ label, children }) => <label className="block text-sm font-semibold text-slate-700"><span>{label}</span>{children}</label>;
const Button = ({ children, tone = 'primary', ...props }) => <button type="button" {...props} className={`inline-flex h-10 items-center justify-center gap-2 rounded-md px-4 text-sm font-bold disabled:opacity-50 ${tone === 'danger' ? 'bg-rose-600 text-white hover:bg-rose-700' : tone === 'light' ? 'border bg-white text-slate-700 hover:bg-slate-50' : 'bg-teal-700 text-white hover:bg-teal-800'}`}>{children}</button>;
const Modal = ({ title, icon, onClose, children, wide = false }) => <div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/45 p-3"><section className={`max-h-[94vh] w-full overflow-y-auto rounded-lg bg-white shadow-2xl ${wide ? 'max-w-5xl' : 'max-w-3xl'}`}><header className="sticky top-0 z-10 flex items-center gap-3 border-b bg-white px-5 py-4"><span className="text-teal-700">{icon}</span><h2 className="mr-auto text-lg font-black text-slate-900">{title}</h2><button type="button" title={t('weaving.stock.close')} onClick={onClose} className="p-2 text-slate-500 hover:text-slate-900"><FaTimes /></button></header>{children}</section></div>;
const ownerText = (row) => row?.ownershipType === 'party' ? row.ownerName || t('weaving.stock.partyOwned') : t('weaving.stock.own');
const labelQuality = (row) => [row.name, row.code].filter(Boolean).join(' / ');
const labelYarn = (row) => [row.name, row.count, row.quality].filter(Boolean).join(' / ');

export const FabricTransferModal = ({ rows, meta, onClose, onDone }) => {
  const sources = useMemo(() => rows.filter((row) => ['own', 'party'].includes(row.ownershipType) && ['meter', 'kg', 'than', 'pieceCount'].some((field) => Number(row[field]) > 0)).map((row) => ({ ...row, _id: [row.fabricQualityId, row.godownId, row.category, row.ownershipType, row.ownerPartyId || 'own'].join('|'), label: `${row.quality?.name} / ${row.godownName} / ${String(row.grade).toUpperCase()} / ${ownerText(row)}` })), [rows]);
  const [source, setSource] = useState(null);
  const [form, setForm] = useState({ requestKey: key(), stockIdentity: '', date: getBusinessDateInputValue(), targetFabricQualityId: '', targetGodownId: '', meter: '', weightKg: '', thanCount: '', foldingEntryIds: [], pieceCount: '', reason: '' });
  const [saving, setSaving] = useState(false); const [error, setError] = useState('');
  useWeavingFeedback(error, setError, { type: 'error' });
  const chooseSource = (_, row) => { setSource(row); setForm((current) => ({ ...current, targetFabricQualityId: row?.fabricQualityId || '', targetGodownId: row ? row.godownId || '__folding__' : '', foldingEntryIds: [], thanCount: '', meter: '', weightKg: '', pieceCount: '' })); };
  const bucketMatches = (row) => source && String(row.fabricQualityId || '') === String(source.fabricQualityId || '') &&
    String(row.godownId || '') === String(source.godownId || '') && row.category === source.category &&
    row.ownershipType === source.ownershipType && String(row.ownerPartyId || '') === String(source.ownerPartyId || '');
  const availableThans = (meta.availableThans || []).filter(bucketMatches);
  const unknownThans = (meta.unknownThans || []).filter(bucketMatches);
  const aggregate = form.stockIdentity === 'untracked';
  const wholeTransfer = Number(form.thanCount) > 0;
  const selectPhysicalThans = wholeTransfer && !aggregate;
  const hasQuantity = aggregate ? ['meter', 'weightKg', 'thanCount', 'pieceCount'].some((field) => Number(form[field]) > 0) : Number(form.meter) > 0;
  const toggleThan = (thanId) => setForm((current) => {
    const foldingEntryIds = current.foldingEntryIds.includes(thanId) ? current.foldingEntryIds.filter((value) => value !== thanId) : [...current.foldingEntryIds, thanId];
    const selected = availableThans.filter((row) => foldingEntryIds.includes(String(row._id)));
    const sum = (field) => Math.round(selected.reduce((total, row) => total + Number(row[field] || 0), 0) * 1000000) / 1000000;
    return { ...current, foldingEntryIds, meter: sum('meter'), weightKg: selected.some((row) => row.weightKg != null) ? sum('weightKg') : '', pieceCount: '' };
  });
  const submit = async () => {
    if (!source || saving) return;
    if (selectPhysicalThans && form.foldingEntryIds.length !== Number(form.thanCount)) { setError('Select exactly the number of whole Thans being transferred.'); return; }
    setSaving(true); setError('');
    try {
      await createFabricTransfer({ ...form, targetGodownId: form.targetGodownId === '__folding__' ? null : form.targetGodownId,
        sourceFabricQualityId: source.fabricQualityId, sourceGodownId: source.godownId || null,
        category: source.category, ownershipType: source.ownershipType, ownerPartyId: source.ownerPartyId });
      await onDone();
    } catch (requestError) { setError(requestError.response?.data?.message || requestError.message); }
    finally { setSaving(false); }
  };
  return <Modal title={t('weaving.stock.transferFabric')} icon={<FaExchangeAlt />} onClose={onClose} wide><div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
    <Field label={t('weaving.stock.transferDate')}><input type="date" className={input} value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} /></Field>
    <div className="sm:col-span-2 lg:col-span-3"><SearchableCreatableSelect label={t('weaving.stock.fromQuality')} placeholder={t('weaving.stock.selectSource')} options={sources} value={source?._id || ''} onChange={chooseSource} getLabel={(row) => row.label} required /></div>
    {source && <><div className="rounded-md bg-slate-50 p-3 text-sm"><span className="text-slate-500">{t('weaving.stock.availableMeter')}</span><b className="block text-lg">{number(source.meter)} M</b></div><div className="rounded-md bg-slate-50 p-3 text-sm"><span className="text-slate-500">{t('weaving.stock.availableKg')}</span><b className="block text-lg">{source.hasRecordedKg ? `${number(source.kg)} KG` : '-'}</b></div><div className="rounded-md bg-slate-50 p-3 text-sm"><span className="text-slate-500">{t('weaving.stock.availableThan')}</span><b className="block text-lg">{number(source.than)}</b></div><div className="rounded-md bg-slate-50 p-3 text-sm"><span className="text-slate-500">{t('weaving.stock.ownership')}</span><b className="block">{ownerText(source)}</b></div></>}
    <SearchableCreatableSelect label={t('weaving.stock.toQuality')} placeholder={t('weaving.stock.selectQuality')} options={meta.qualities || []} value={form.targetFabricQualityId} onChange={(value) => setForm({ ...form, targetFabricQualityId: value })} getLabel={labelQuality} required />
    <Field label={t('weaving.stock.targetGodown')}><select className={input} value={form.targetGodownId} onChange={(event) => setForm({ ...form, targetGodownId: event.target.value })}><option value="">{t('weaving.stock.selectGodown')}</option><option value="__folding__">Folding / Unassigned</option>{meta.godowns?.map((row) => <option key={row._id} value={row._id}>{row.name}</option>)}</select></Field>
    <Field label="Stock source"><select className={input} value={form.stockIdentity} onChange={(event) => setForm({ ...form, stockIdentity: event.target.value, foldingEntryIds: [], thanCount: '', meter: '', weightKg: '', pieceCount: '' })}><option value="">Physical Thans / partial stock</option><option value="untracked">Aggregate stock</option></select></Field>
    <Field label={t('weaving.stock.transferMeter')}><input type="number" min="0" step="0.001" className={input} readOnly={selectPhysicalThans} value={form.meter} onChange={(event) => setForm({ ...form, meter: event.target.value })} /></Field>
    <Field label={t('weaving.stock.transferKg')}><input type="number" min="0" step="0.001" className={input} readOnly={selectPhysicalThans} value={form.weightKg} onChange={(event) => setForm({ ...form, weightKg: event.target.value })} /></Field>
    <Field label={t('weaving.stock.wholeThans')}><input type="number" min="0" step="1" className={input} value={form.thanCount} onChange={(event) => setForm({ ...form, thanCount: event.target.value, foldingEntryIds: [], ...(!aggregate ? { meter: '', weightKg: '' } : {}), pieceCount: '' })} /></Field>
    {selectPhysicalThans && <div className="col-span-full overflow-hidden rounded-md border">
      <div className="bg-slate-50 p-3 text-sm font-bold">Select complete Thans ({form.foldingEntryIds.length} / {form.thanCount})</div>
      <div className="max-h-60 overflow-auto"><table className="min-w-full text-sm"><thead className="bg-slate-100 text-left"><tr><th className="p-2">Select</th><th className="p-2">Than No.</th><th className="p-2">Contract</th><th className="p-2 text-right">Meter</th><th className="p-2 text-right">KG</th></tr></thead><tbody className="divide-y">
        {availableThans.map((row) => <tr key={row._id}><td className="p-2"><input type="checkbox" aria-label={row.thanNo} disabled={saving} checked={form.foldingEntryIds.includes(String(row._id))} onChange={() => toggleThan(String(row._id))} /></td><td className="p-2 font-bold">{row.thanNo}</td><td className="p-2">{row.contractNoSnapshot || '-'}</td><td className="p-2 text-right">{number(row.meter)}</td><td className="p-2 text-right">{row.weightKg == null ? '-' : number(row.weightKg)}</td></tr>)}
        {!availableThans.length && <tr><td colSpan="5" className="p-4 text-center text-slate-500">No identifiable whole Thans available in this source bucket.</td></tr>}
      </tbody></table></div>
      {!!unknownThans.length && <p className="p-3 text-xs text-amber-800">Legacy / partial movements require location reconciliation for: {unknownThans.map((row) => row.thanNo).join(', ')}. These Thans cannot be selected as complete stock.</p>}
    </div>}
    <Field label={t('weaving.stock.pieces')}><input type="number" min="0" step="1" className={input} disabled={wholeTransfer} value={form.pieceCount} onChange={(event) => setForm({ ...form, pieceCount: event.target.value })} /></Field>
    <Field label={t('weaving.stock.reason')}><input className={input} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} /></Field>
    <div className="rounded-md bg-teal-50 p-3 text-sm sm:col-span-2 lg:col-span-3"><b>{source?.quality?.name || '-'}: -{number(form.meter)} M</b><FaExchangeAlt className="mx-3 inline" /><b>{meta.qualities?.find((row) => row._id === form.targetFabricQualityId)?.name || '-'}: +{number(form.meter)} M</b><div className="mt-1 font-black text-teal-800">{t('weaving.stock.totalChange')}: 0</div></div>

    <div className="col-span-full flex justify-end gap-2"><Button tone="light" onClick={onClose}>{t('weaving.stock.cancel')}</Button><Button disabled={saving || !source || !form.targetFabricQualityId || !form.targetGodownId || !hasQuantity} onClick={submit}>{saving ? t('weaving.stock.saving') : t('weaving.stock.transferFabric')}</Button></div>
  </div></Modal>;
};

export const YarnTransferModal = ({ stockRows, meta, onClose, onDone }) => {
  const sources = useMemo(() => (stockRows || []).filter((row) => Number(row.kg) > 0).map((row) => ({ ...row, _id: [row.yarnId, row.godownId, row.ownershipType, row.ownerPartyId || 'own'].join('|'), label: `${row.yarn?.name} / ${row.godownName} / ${ownerText(row)}` })), [stockRows]);
  const [source, setSource] = useState(null); const [saving, setSaving] = useState(false); const [error, setError] = useState('');
  useWeavingFeedback(error, setError, { type: 'error' });
  const [form, setForm] = useState({ requestKey: key(), date: getBusinessDateInputValue(), targetYarnId: '', targetGodownId: '', quantityKg: '', packageQty: '', smallCones: '', largeCones: '', reason: '' });
  const chooseSource = (_, row) => { setSource(row); setForm((current) => ({ ...current, targetYarnId: row?.yarnId || '', targetGodownId: row?.godownId || '' })); };
  const submit = async () => { setSaving(true); setError(''); try { await createYarnTransfer({ ...form, sourceYarnId: source.yarnId, sourceGodownId: source.godownId, ownershipType: source.ownershipType, ownerPartyId: source.ownerPartyId }); await onDone(); } catch (requestError) { setError(requestError.response?.data?.message || requestError.message); } finally { setSaving(false); } };
  return <Modal title={t('weaving.stock.transferYarn')} icon={<FaExchangeAlt />} onClose={onClose} wide><div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
    <Field label={t('weaving.stock.transferDate')}><input type="date" className={input} value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} /></Field><div className="sm:col-span-2 lg:col-span-3"><SearchableCreatableSelect label={t('weaving.stock.fromYarn')} placeholder={t('weaving.stock.selectSource')} options={sources} value={source?._id || ''} onChange={chooseSource} getLabel={(row) => row.label} required /></div>
    {source && <><div className="rounded-md bg-slate-50 p-3"><small>{t('weaving.stock.availableKg')}</small><b className="block text-lg">{number(source.kg)} KG</b></div><div className="rounded-md bg-slate-50 p-3"><small>{t('weaving.stock.packages')}</small><b className="block text-lg">{number(source.packages)}</b></div><div className="rounded-md bg-slate-50 p-3"><small>{t('weaving.stock.smallCones')}</small><b className="block text-lg">{number(source.smallCones)}</b></div><div className="rounded-md bg-slate-50 p-3"><small>{t('weaving.stock.largeCones')}</small><b className="block text-lg">{number(source.largeCones)}</b></div></>}
    <SearchableCreatableSelect label={t('weaving.stock.toYarn')} placeholder={t('weaving.stock.selectYarn')} options={meta.yarns || []} value={form.targetYarnId} onChange={(value) => setForm({ ...form, targetYarnId: value })} getLabel={labelYarn} required />
    <Field label={t('weaving.stock.targetGodown')}><select className={input} value={form.targetGodownId} onChange={(event) => setForm({ ...form, targetGodownId: event.target.value })}><option value="">{t('weaving.stock.selectGodown')}</option>{meta.godowns?.map((row) => <option key={row._id} value={row._id}>{row.name}</option>)}</select></Field>
    {[['quantityKg','transferKg'],['packageQty','packages'],['smallCones','smallCones'],['largeCones','largeCones']].map(([field,label]) => <Field key={field} label={t(`weaving.stock.${label}`)}><input type="number" min="0" step={field === 'quantityKg' ? '0.001' : '1'} className={input} value={form[field]} onChange={(event) => setForm({ ...form, [field]: event.target.value })} /></Field>)}
    <Field label={t('weaving.stock.reason')}><input className={input} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} /></Field>
    <div className="rounded-md bg-teal-50 p-3 text-sm sm:col-span-2 lg:col-span-3"><b>{source?.yarn?.name || '-'}: -{number(form.quantityKg)} KG</b><FaExchangeAlt className="mx-3 inline" /><b>{meta.yarns?.find((row) => row._id === form.targetYarnId)?.name || '-'}: +{number(form.quantityKg)} KG</b><div className="mt-1 font-black text-teal-800">{t('weaving.stock.totalKgChange')}: 0</div></div>
    <div className="col-span-full flex justify-end gap-2"><Button tone="light" onClick={onClose}>{t('weaving.stock.cancel')}</Button><Button disabled={saving || !source || !form.targetYarnId || !form.targetGodownId || Number(form.quantityKg) <= 0} onClick={submit}>{saving ? t('weaving.stock.saving') : t('weaving.stock.transferYarn')}</Button></div>
  </div></Modal>;
};

export const RewinderRecoveryModal = ({ meta, onClose, onDone }) => {
  const [saving, setSaving] = useState(false); const [error, setError] = useState('');
  useWeavingFeedback(error, setError, { type: 'error' });
  const [form, setForm] = useState({ requestKey: key(), date: getBusinessDateInputValue(), yarnId: '', godownId: '', ownershipType: 'own', ownerPartyId: '', vendorPartyId: '', recoverySource: 'partial_loose', sourceReference: '', quantityKg: '', recoveredCones: '', coneType: '', packageQty: '', referenceRate: '', reason: '' });
  const set = (field, value) => setForm((current) => ({ ...current, [field]: value }));
  const submit = async () => { setSaving(true); setError(''); try { await createRewinderRecovery(form); await onDone(); } catch (requestError) { setError(requestError.response?.data?.message || requestError.message); } finally { setSaving(false); } };
  return <Modal title={t('weaving.stock.rewinderRecovery')} icon={<FaRecycle />} onClose={onClose} wide><div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
    <Field label={t('weaving.stock.recoveryDate')}><input type="date" className={input} value={form.date} onChange={(event) => set('date', event.target.value)} /></Field><SearchableCreatableSelect label={t('weaving.stock.recoveredYarn')} placeholder={t('weaving.stock.selectYarn')} options={meta.yarns || []} value={form.yarnId} onChange={(value) => set('yarnId', value)} getLabel={labelYarn} required />
    <Field label={t('weaving.stock.godown')}><select className={input} value={form.godownId} onChange={(event) => set('godownId', event.target.value)}><option value="">{t('weaving.stock.selectGodown')}</option>{meta.godowns?.map((row) => <option key={row._id} value={row._id}>{row.name}</option>)}</select></Field>
    <Field label={t('weaving.stock.ownership')}><select className={input} value={form.ownershipType} onChange={(event) => setForm({ ...form, ownershipType: event.target.value, ownerPartyId: '' })}><option value="own">{t('weaving.stock.own')}</option><option value="party">{t('weaving.stock.partyOwned')}</option></select></Field>
    {form.ownershipType === 'party' && <SearchableCreatableSelect label={t('weaving.stock.ownerParty')} placeholder={t('weaving.stock.selectParty')} options={meta.parties || []} value={form.ownerPartyId} onChange={(value) => set('ownerPartyId', value)} required />}
    <SearchableCreatableSelect label={t('weaving.stock.rewinderVendor')} placeholder={t('weaving.stock.optional')} options={meta.suppliers || []} value={form.vendorPartyId} onChange={(value) => set('vendorPartyId', value)} />
    <Field label={t('weaving.stock.recoverySource')}><select className={input} value={form.recoverySource} onChange={(event) => set('recoverySource', event.target.value)}><option value="sizing_leftover">{t('weaving.stock.sizingLeftover')}</option><option value="partial_loose">{t('weaving.stock.partialLoose')}</option><option value="other">{t('weaving.stock.otherRecovery')}</option></select></Field>
    <Field label={t('weaving.stock.sourceReference')}><input className={input} value={form.sourceReference} onChange={(event) => set('sourceReference', event.target.value)} /></Field>
    <Field label={t('weaving.stock.recoveredKg')}><input type="number" min="0" step="0.001" className={input} value={form.quantityKg} onChange={(event) => set('quantityKg', event.target.value)} /></Field>
    <Field label={t('weaving.stock.recoveredCones')}><input type="number" min="0" step="1" className={input} value={form.recoveredCones} onChange={(event) => set('recoveredCones', event.target.value)} /></Field>
    <Field label={t('weaving.stock.coneType')}><select className={input} value={form.coneType} onChange={(event) => set('coneType', event.target.value)}><option value="">{t('weaving.stock.notSpecified')}</option><option value="small">{t('weaving.stock.small')}</option><option value="large">{t('weaving.stock.large')}</option><option value="mixed">{t('weaving.stock.mixed')}</option></select></Field>
    <Field label={t('weaving.stock.packages')}><input type="number" min="0" step="1" className={input} value={form.packageQty} onChange={(event) => set('packageQty', event.target.value)} /></Field>
    <Field label={t('weaving.stock.referenceRate')}><input type="number" min="0" step="0.01" className={input} value={form.referenceRate} onChange={(event) => set('referenceRate', event.target.value)} /></Field>
    <div className="rounded-md bg-slate-50 p-3"><small>{t('weaving.stock.referenceValue')}</small><b className="block text-lg">Rs. {number(Number(form.quantityKg || 0) * Number(form.referenceRate || 0))}</b><span className="text-xs text-slate-500">{t('weaving.stock.managementOnly')}</span></div>
    <Field label={t('weaving.stock.notes')}><input className={input} value={form.reason} onChange={(event) => set('reason', event.target.value)} /></Field>
    <div className="col-span-full flex justify-end gap-2"><Button tone="light" onClick={onClose}>{t('weaving.stock.cancel')}</Button><Button disabled={saving || !form.yarnId || !form.godownId || Number(form.quantityKg) <= 0 || (form.ownershipType === 'party' && !form.ownerPartyId)} onClick={submit}>{saving ? t('weaving.stock.saving') : t('weaving.stock.saveRecovery')}</Button></div>
  </div></Modal>;
};

export const StockHistoryModal = ({ formatYarnWeight = kg => `${number(kg)} KG`, rows, initialDetail = null, canReverse, onClose, onChanged }) => {
  rows = rows.map((row) => ({
    ...row,
    adjustmentNo: formatDocumentReference(row.adjustmentNo),
    sourceReference: formatDocumentReference(row.sourceReference),
    reason: formatReferenceText(row.reason),
    thanDetails: row.thanDetails?.map((than) => ({ ...than, thanNo: formatDocumentReference(than.thanNo) })),
  }));
  const [busy, setBusy] = useState(''); const [error, setError] = useState(''); const [detail, setDetail] = useState(initialDetail);
  useWeavingFeedback(error, setError, { type: 'error' });
  const reverse = async (row) => { const reason = await requestWeavingConfirmation({ message: t('weaving.stock.reversalReason'), inputLabel: t('weaving.stock.reversalReason'), inputRequired: true }); if (!reason) return; setBusy(row._id); setError(''); try { await reverseStockAdjustment(row._id, reason); await onChanged(); } catch (requestError) { setError(requestError.response?.data?.message || requestError.message); } finally { setBusy(''); } };
  const name = (bucket) => bucket?.itemName || bucket?.fabricQualityId?.name || bucket?.yarnId?.name || '-';
  const location = (bucket) => bucket ? bucket.godownName || bucket.godownId?.name || (bucket.godownId ? 'Unknown location' : 'Folding / Unassigned') : '-';
  return <Modal title={t('weaving.stock.history')} icon={<FaHistory />} onClose={onClose} wide><div className="p-5">{detail && <section className="mb-4 border-y bg-slate-50 p-4"><div className="mb-3 flex items-center"><div><b className="text-lg">{detail.adjustmentNo}</b><div className="text-sm text-slate-500">{t(`weaving.stock.kind.${detail.kind}`)}</div></div><button type="button" title={t('weaving.stock.close')} onClick={() => setDetail(null)} className="ml-auto p-2 text-slate-500"><FaTimes /></button></div><div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4"><div><small>{t('weaving.stock.from')}</small><b className="block">{detail.source ? name(detail.source) : '-'}</b><span>{location(detail.source)}</span></div><div><small>{t('weaving.stock.to')}</small><b className="block">{name(detail.destination)}</b><span>{location(detail.destination)}</span></div><div><small>{t('weaving.stock.ownership')}</small><b className="block">{ownerText({ ...detail.destination, ownerName: detail.destination?.ownerPartyId?.name })}</b></div><div><small>{t('weaving.stock.quantity')}</small><b className="block">{detail.kind === 'fabric_transfer' ? `${number(detail.meter)} M / ${number(detail.weightKg)} KG / ${number(detail.thanCount)} Than / ${number(detail.pieceCount)} Pieces` : `${formatYarnWeight(detail.quantityKg)} / ${number(detail.packageQty)} Packages / ${number(detail.smallCones)} Small / ${number(detail.largeCones)} Large`}</b></div><div><small>{t('weaving.stock.rewinderVendor')}</small><b className="block">{detail.vendorPartyId?.name || '-'}</b></div><div><small>{t('weaving.stock.recoverySource')}</small><b className="block">{detail.recoverySource ? t(`weaving.stock.source.${detail.recoverySource}`) : '-'}</b><span>{detail.sourceReference || '-'}</span></div><div><small>{t('weaving.stock.referenceValue')}</small><b className="block">Rs. {number(detail.referenceValue)}</b></div><div><small>{t('weaving.stock.createdBy')}</small><b className="block">{detail.createdBy?.name || detail.createdBy?.email || '-'}</b><span>{detail.createdAt ? formatWeavingTimestamp(detail.createdAt) : '-'}</span></div><div className="sm:col-span-2"><small>{t('weaving.stock.reason')}</small><b className="block">{detail.reason || '-'}</b></div>{!!detail.thanDetails?.length && <div className="sm:col-span-2 lg:col-span-4"><small>Whole Than history</small><div className="mt-1 space-y-1">{detail.thanDetails.map((than) => <div key={than.foldingEntryId} className="font-semibold">{than.thanNo} / {number(than.meter)} M / {number(than.weightKg)} KG / {number(than.weightLbs)} LBS</div>)}</div></div>}
      <div><small>Recorded</small><b className="block">{detail.createdAt ? formatWeavingTimestamp(detail.createdAt) : formatWeavingDate(detail.date)}</b><span>{detail.createdBy?.name || '-'}</span></div>
      {detail.status === 'reversed' && <div className="sm:col-span-2"><small>{t('weaving.stock.reversalReason')}</small><b className="block">{detail.reversalReason || '-'}</b></div>}</div></section>}<div className="overflow-x-auto"><table data-wv-actions="" className="min-w-full text-sm"><thead className="bg-slate-900 text-left text-xs uppercase text-white"><tr><th className="p-3">{t('weaving.stock.date')}</th><th className="p-3">{t('weaving.stock.type')}</th><th className="p-3">{t('weaving.stock.reference')}</th><th className="p-3">{t('weaving.stock.from')}</th><th className="p-3">{t('weaving.stock.to')}</th><th className="p-3 text-right">{t('weaving.stock.quantity')}</th><th className="p-3">{t('weaving.stock.actions')}</th></tr></thead><tbody className="divide-y">{rows.map((row) => <tr key={row._id}><td className="p-3">{formatWeavingDate(row.date)}</td><td className="p-3 font-semibold">{t(`weaving.stock.kind.${row.kind}`)}</td><td className="p-3"><b>{row.adjustmentNo}</b>{row.status && row.status !== 'posted' && <span className="ml-2 text-xs font-bold capitalize">{row.status}</span>}<div className="text-xs text-slate-500">{row.sourceReference || row.reason || '-'}</div></td><td className="p-3">{row.source ? <>{name(row.source)}<div className="text-xs text-slate-500">{location(row.source)} / {ownerText({ ...row.source, ownerName: row.source.ownerPartyId?.name })}</div></> : '-'}</td><td className="p-3">{name(row.destination)}<div className="text-xs text-slate-500">{location(row.destination)} / {ownerText({ ...row.destination, ownerName: row.destination.ownerPartyId?.name })}</div></td><td className="p-3 text-right font-bold">{row.kind === 'fabric_transfer' ? `${number(row.meter)} M` : formatYarnWeight(row.quantityKg)}</td><td className="p-3"><button type="button" onClick={() => setDetail(row)} className="rounded-md p-2 font-bold text-teal-700 hover:bg-teal-50">{t('weaving.stock.view')}</button>{canReverse && row.status === 'posted' && <button type="button" title={t('weaving.stock.reverse')} disabled={busy === row._id} onClick={() => reverse(row)} className="inline-flex items-center gap-2 rounded-md p-2 text-rose-700 hover:bg-rose-50"><FaUndo />{t('weaving.stock.reverse')}</button>}</td></tr>)}</tbody></table>{!rows.length && <div className="p-8 text-center text-slate-500">{t('weaving.stock.noHistory')}</div>}</div></div></Modal>;
};
