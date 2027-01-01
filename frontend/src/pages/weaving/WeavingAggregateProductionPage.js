import { formatWeavingDate } from '../../utils/weaving/dateDisplay';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { hasPermission } from '../../utils/permissionHelper';
import { FaEdit } from 'react-icons/fa';
import { createAggregateProduction, getAggregateProductionMeta, listAggregateProduction, updateAggregateProduction, voidAggregateProduction } from '../../services/weavingFoldingService';
import { getBusinessDateInputValue } from '../../utils/localDateTime';
import { requestWeavingConfirmation, showWeavingError, showWeavingSuccess } from '../../components/weaving/WeavingFeedbackModal';
import { t } from '../../i18n/i18n';
import { formatWeavingNumber } from '../../utils/weaving/numberDisplay';

const input = 'mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100';
const empty = (keep = {}) => ({ date: keep.date || getBusinessDateInputValue(), loomId: keep.loomId || '', fabricQualityId: keep.fabricQualityId || '', meter: '', thanCount: '', weightKg: '' });
const fmt = formatWeavingNumber;
const optional = (value) => value === null || value === undefined ? '-' : fmt(value);

export default function WeavingAggregateProductionPage({ mode, sourceId, sourceDate, onSaved }) {
  const [meta, setMeta] = useState({ looms: [], qualities: [] });
  const [entries, setEntries] = useState([]);
  const [refresh, setRefresh] = useState(0);
  const [form, setForm] = useState(() => empty({ date: sourceDate }));
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const loomWise = mode === 'loom_wise';
  const sourceOpened = useRef(false);

  useEffect(() => {
    let active = true;
    getAggregateProductionMeta().then((setup) => {
      if (!active) return;
      setMeta(setup);
      setForm((current) => ({
        ...current,
        loomId: setup.looms?.length === 1 ? setup.looms[0]._id : current.loomId,
        fabricQualityId: setup.qualities?.length === 1 ? setup.qualities[0]._id : current.fabricQualityId,
      }));
    }).catch((error) => { if (active) showWeavingError(error, 'Could not load production setup.'); });
    return () => { active = false; };
  }, []);

  const productionDate = form.date;
  useEffect(() => {
    setEntries([]);
    if (!productionDate) return undefined;
    const request = new AbortController();
    listAggregateProduction({ date: productionDate, productionMode: mode, entryId: sourceId || undefined }, request.signal).then((next) => {
      if (!request.signal.aborted) setEntries(next || []);
    }).catch((error) => {
      if (!request.signal.aborted) showWeavingError(error, 'Could not load production.');
    });
    return () => request.abort();
  }, [productionDate, mode, refresh, sourceId]);
  const rows = useMemo(() => entries.filter((row) => row.date === productionDate && row.productionMode === mode), [entries, productionDate, mode]);

  const totals = useMemo(() => ({
    meter: rows.reduce((sum, row) => sum + Number(row.meter || 0), 0),
    than: rows.reduce((sum, row) => sum + Number(row.thanCount || 0), 0),
    kg: rows.reduce((sum, row) => sum + Number(row.weightKg || 0), 0),
    hasThan: rows.some((row) => row.thanCount !== null && row.thanCount !== undefined),
    hasKg: rows.some((row) => row.weightKg !== null && row.weightKg !== undefined),
  }), [rows]);

  const save = async (event) => {
    event.preventDefault();
    if (saving || (sourceId && !editing) || !hasPermission(editing ? 'weaving.folding.edit' : 'weaving.folding.create')) return;
    setSaving(true);
    try {
      const body = { productionMode: mode, ...form };
      if (editing) await updateAggregateProduction(editing._id, body);
      else await createAggregateProduction(body);
      showWeavingSuccess(editing ? 'Production total updated.' : 'Production total saved.');
      if (onSaved) { onSaved(); return; }
      const keep = { date: form.date, fabricQualityId: form.fabricQualityId, loomId: meta.looms?.length === 1 ? meta.looms[0]._id : '' };
      setEditing(null);
      setForm(empty(keep));
      setRefresh((current) => current + 1);
    } catch (error) {
      showWeavingError(error, 'Could not save production.');
    } finally {
      setSaving(false);
    }
  };

  const edit = (row) => {
    setEditing(row);
    setForm({
      date: row.date,
      loomId: row.loomId?._id || row.loomId || '',
      fabricQualityId: row.fabricQualityId?._id || row.fabricQualityId || '',
      meter: row.meter,
      thanCount: row.thanCount ?? '',
      weightKg: row.weightKg ?? '',
    });
  };

  const voidRow = async (row) => {
    const ok = await requestWeavingConfirmation({ title: 'Void Production', text: 'Void this production total and remove its remaining stock?', confirmText: 'Void' });
    if (!ok) return;
    try {
      await voidAggregateProduction(row._id, 'Voided by user');
      showWeavingSuccess('Production voided.');
      setRefresh((current) => current + 1);
    } catch (error) {
      showWeavingError(error, 'Could not void production.');
    }
  };

  useEffect(() => {
    if (!sourceId || sourceOpened.current || !hasPermission('weaving.folding.edit')) return;
    const row = rows.find((entry) => String(entry._id) === sourceId);
    if (!row) return;
    sourceOpened.current = true;
    edit(row);
  }, [rows, sourceId]);

  return <div className="min-h-full bg-slate-50 px-3 pb-3 pt-0 sm:px-5 sm:pb-5"><div className="w-full space-y-3"><header className="flex flex-wrap items-center gap-3 border-b border-slate-200 py-3"><h1 className="text-2xl font-black">Folding Production</h1><div className="inline-flex rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800">Production Mode: {loomWise ? 'Loom-wise' : 'Quality-wise'}</div></header>
    <form onSubmit={save} className="rounded-xl border bg-white p-4 shadow-sm">
      <div className={`grid items-end gap-3 sm:grid-cols-2 ${loomWise ? 'lg:grid-cols-[minmax(130px,0.8fr)_minmax(155px,1fr)_minmax(240px,1.7fr)_repeat(3,minmax(105px,0.75fr))_minmax(95px,0.65fr)]' : 'lg:grid-cols-[minmax(130px,0.8fr)_minmax(260px,2fr)_repeat(3,minmax(115px,0.85fr))_minmax(100px,0.7fr)]'}`}>
        <label className="text-sm font-bold">{t('weaving.folding.date')}<input required type="date" className={input} value={form.date} disabled={Boolean(editing)} onChange={(event) => setForm({ ...form, date: event.target.value })} /></label>
        {loomWise && <label className="text-sm font-bold">{t('weaving.folding.loom')}<select required className={input} value={form.loomId} disabled={Boolean(editing)} onChange={(event) => setForm({ ...form, loomId: event.target.value })}><option value="">{t('weaving.folding.selectLoom')}</option>{meta.looms?.map((row) => <option key={row._id} value={row._id}>{row.loomNumber}{row.name ? ` - ${row.name}` : ''}</option>)}</select></label>}
        <label className="text-sm font-bold">{t('weaving.folding.quality')}<select required className={input} value={form.fabricQualityId} disabled={Boolean(editing)} onChange={(event) => setForm({ ...form, fabricQualityId: event.target.value })}><option value="">{t('weaving.folding.selectQuality')}</option>{meta.qualities?.map((row) => <option key={row._id} value={row._id}>{row.name}{row.code ? ` - ${row.code}` : ''}</option>)}</select></label>
        <label className="text-sm font-bold">{t('weaving.folding.meter')}<input required min="0.000001" step="any" type="number" className={input} value={form.meter} onChange={(event) => setForm({ ...form, meter: event.target.value })} /></label>
        <label className="text-sm font-bold">{t('weaving.operationalReports.columns.than')}<input min="0" step="1" type="number" className={input} value={form.thanCount} onChange={(event) => setForm({ ...form, thanCount: event.target.value })} /></label>
        <label className="text-sm font-bold">{t('weaving.folding.weightKg')}<input min="0" step="any" type="number" className={input} value={form.weightKg} onChange={(event) => setForm({ ...form, weightKg: event.target.value })} /></label>
        <button type="submit" disabled={saving} className="h-10 rounded-md bg-teal-700 px-5 text-sm font-bold text-white disabled:opacity-50">{saving ? 'Saving…' : editing ? 'Update' : 'Save'}</button>
      </div>
      {editing && <button type="button" onClick={() => { setEditing(null); setForm(empty({ date: form.date, fabricQualityId: form.fabricQualityId })); }} className="mt-3 text-sm font-bold text-slate-600">Cancel edit</button>}
    </form>
    <section className="overflow-hidden rounded-xl border bg-white shadow-sm"><div className="border-b px-4 py-3 font-black">{productionDate === getBusinessDateInputValue() ? "Today's Production" : productionDate ? `Production · ${formatWeavingDate(productionDate)}` : 'Production'}</div><div className="overflow-x-auto"><table data-wv-grid="production" data-wv-actions="" className="min-w-full text-sm"><thead className="bg-slate-100 text-left text-xs uppercase"><tr><th className="px-3 py-2.5">{t('weaving.folding.date')}</th>{loomWise && <th className="px-3 py-2.5">{t('weaving.folding.loom')}</th>}<th className="px-3 py-2.5">{t('weaving.folding.quality')}</th><th className="px-3 py-2.5">{t('weaving.folding.meter')}</th><th className="px-3 py-2.5">{t('weaving.operationalReports.columns.than')}</th><th className="px-3 py-2.5">{t('weaving.folding.weightKg')}</th><th className="px-3 py-2.5">Actions</th></tr></thead><tbody className="divide-y">{rows.map((row) => <tr key={row._id}><td className="px-3 py-2.5">{formatWeavingDate(row.date)}</td>{loomWise && <td className="px-3 py-2.5 font-bold">{row.loomId?.loomNumber || '-'}</td>}<td className="px-3 py-2.5">{row.fabricQualityId?.name || '-'}</td><td className="px-3 py-2.5">{fmt(row.meter)}</td><td className="px-3 py-2.5">{optional(row.thanCount)}</td><td className="px-3 py-2.5">{optional(row.weightKg)}</td><td className="px-3 py-2.5"><button type="button" aria-label="Edit production" onClick={() => edit(row)} className="mr-3 text-teal-700"><FaEdit /></button><button type="button" onClick={() => voidRow(row)} className="text-rose-700">Void</button></td></tr>)}{!rows.length && <tr><td colSpan={loomWise ? 7 : 6} className="p-8 text-center text-slate-500">No production entered for this date.</td></tr>}</tbody>{Boolean(rows.length) && <tfoot className="border-t-2 bg-slate-50 font-black"><tr><td colSpan={loomWise ? 3 : 2} className="px-3 py-2.5 text-right">Totals</td><td className="px-3 py-2.5">{fmt(totals.meter)}</td><td className="px-3 py-2.5">{totals.hasThan ? fmt(totals.than) : '-'}</td><td className="px-3 py-2.5">{totals.hasKg ? fmt(totals.kg) : '-'}</td><td /></tr></tfoot>}</table></div></section>
  </div></div>;
}
