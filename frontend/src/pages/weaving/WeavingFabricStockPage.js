import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { FaChevronRight, FaExchangeAlt, FaHistory, FaSpinner } from 'react-icons/fa';
import { FabricTransferModal, StockHistoryModal } from '../../components/weaving/StockControlModals';
import FabricStockHistoryDrawer, { fabricBucketKey, gradeLabel, stockUnits } from '../../components/weaving/FabricStockHistoryDrawer';
import { showWeavingError, showWeavingSuccess } from '../../components/weaving/WeavingFeedbackModal';
import { t } from '../../i18n/i18n';
import { getFabricStock, getFabricStockHistory } from '../../services/weavingFoldingService';
import { getStockControlHistory, getStockControlMeta } from '../../services/weavingStockControlService';
import PartyWiseProductionModal from '../../components/weaving/PartyWiseProductionModal';
import { hasPermission } from '../../utils/permissionHelper';
import { formatWeavingNumber as number } from '../../utils/weaving/numberDisplay';

const emptyStock = { rows: [], totals: {} };
const hasStock = (row) => ['meter', 'than', 'kg', 'pieceCount'].some((field) => Math.abs(Number(row[field])) >= 0.000001);
const recordedKg = (row) => row.hasRecordedKg ? number(row.kg) : '—';
const action = 'inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm font-bold';
const column = 'border-b border-r border-slate-200 px-3 py-3 align-middle';

export default function WeavingFabricStockPage() {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const [grade, setGrade] = useState(() => state?.stockSelection?.filterKey?.split('|')[0] || '');
  const [selection, setSelection] = useState(() => state?.stockSelection || null);
  const [detailPage, setDetailPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [detailRetry, setDetailRetry] = useState(0);
  const [summary, setSummary] = useState(null);
  const [details, setDetails] = useState(null);
  const [productionOpen, setProductionOpen] = useState(false);
  const [modal, setModal] = useState('');
  const [meta, setMeta] = useState(null);
  const [history, setHistory] = useState([]);
  const [historySource, setHistorySource] = useState(null);
  const [busyAction, setBusyAction] = useState(false);
  const summaryCache = useRef(new Map());
  const detailCache = useRef(new Map());
  const actionPending = useRef(false);
  const transferIntentHandled = useRef(false);
  const canTransfer = hasPermission('weaving.fabric_stock.transfer');
  const canReverse = hasPermission('weaving.stock_adjustment.reverse');
  const canViewProduction = hasPermission('weaving.reports.view') || hasPermission('weaving.reports.production');
  const selectedQualityId = params.get('fabricQualityId') || '';
  const filterKey = [grade, selectedQualityId].join('|');
  const summaryKey = [refresh, filterKey].join('|');
  const detailKey = selection?.filterKey === filterKey ? [summaryKey, selection.metric || fabricBucketKey(selection.bucket), detailPage, detailRetry].join('|') : null;
  const summaryState = summary?.key === summaryKey ? summary : null;
  const data = summaryState?.data || emptyStock;
  const loading = !summaryState;
  const detailState = detailKey && details?.key === detailKey ? details : null;
  const closeDrawer = useCallback(() => setSelection(null), []);

  useEffect(() => {
    const request = new AbortController();
    const cached = summaryCache.current.get(summaryKey);
    if (cached) setSummary({ key: summaryKey, data: cached });
    else getFabricStock({ grade, fabricQualityId: selectedQualityId }, request.signal).then((stock) => {
      if (request.signal.aborted) return;
      summaryCache.current.set(summaryKey, stock);
      setSummary({ key: summaryKey, data: stock });
    }).catch(() => { if (!request.signal.aborted) setSummary({ key: summaryKey, error: 'Unable to load fabric stock.' }); });
    return () => request.abort();
  }, [summaryKey, grade, selectedQualityId]);

  useEffect(() => {
    if (!detailKey) return undefined;
    const request = new AbortController();
    const cached = detailCache.current.get(detailKey);
    const bucket = selection.bucket;
    const filters = bucket ? {
      grade: bucket.grade, fabricQualityId: bucket.fabricQualityId, godownId: bucket.godownId,
      ownershipType: bucket.ownershipType, ownerPartyId: bucket.ownerPartyId,
    } : { grade, fabricQualityId: selectedQualityId, metric: selection.metric };
    if (cached) setDetails({ key: detailKey, data: cached });
    else getFabricStockHistory({ ...filters, page: detailPage }, request.signal).then((result) => {
      if (request.signal.aborted) return;
      if (detailCache.current.size >= 24) detailCache.current.delete(detailCache.current.keys().next().value);
      detailCache.current.set(detailKey, result);
      setDetails({ key: detailKey, data: result });
    }).catch(() => { if (!request.signal.aborted) setDetails({ key: detailKey, error: 'Unable to load fabric stock movements.' }); });
    return () => request.abort();
  }, [detailKey, detailPage, grade, selectedQualityId, selection]);

  const openTransfer = useCallback(async () => {
    if (actionPending.current) return;
    actionPending.current = true;
    setBusyAction(true);
    try {
      if (!meta) setMeta(await getStockControlMeta({ kind: 'fabric' }));
      setModal('transfer');
    } catch (error) {
      showWeavingError(error, 'Unable to load fabric transfer options.');
    } finally { actionPending.current = false; setBusyAction(false); }
  }, [meta]);
  const transferRequested = params.get('action') === 'transfer';
  useEffect(() => {
    if (!transferRequested) transferIntentHandled.current = false;
    else if (canTransfer && !transferIntentHandled.current) {
      transferIntentHandled.current = true;
      openTransfer();
    }
  }, [transferRequested, canTransfer, openTransfer]);

  const openHistory = async (adjustmentId) => {
    if (actionPending.current) return;
    actionPending.current = true;
    setBusyAction(true);
    try {
      const rows = await getStockControlHistory('fabric', adjustmentId);
      setHistory(rows);
      setHistorySource(adjustmentId || null);
      setModal('history');
    } catch (error) {
      showWeavingError(error, 'Unable to load transfer history.');
    } finally { actionPending.current = false; setBusyAction(false); }
  };
  const closeAction = () => {
    setModal('');
    if (params.has('action')) {
      const next = new URLSearchParams(params);
      next.delete('action');
      setParams(next, { replace: true });
    }
  };
  const invalidateStock = () => {
    summaryCache.current.clear();
    detailCache.current.clear();
    setMeta(null);
    setRefresh((current) => current + 1);
  };
  const completed = () => {
    closeAction();
    invalidateStock();
    showWeavingSuccess('Fabric transfer saved successfully.');
  };
  const historyChanged = async () => {
    invalidateStock();
    setHistory(await getStockControlHistory('fabric', historySource || undefined));
  };
  const chooseStock = (view) => {
    setDetailPage(1);
    setDetailRetry(0);
    setSelection({ ...view, filterKey });
  };
  const chooseQuality = (qualityId) => {
    closeDrawer();
    const next = new URLSearchParams(params);
    if (qualityId) next.set('fabricQualityId', qualityId);
    else next.delete('fabricQualityId');
    setParams(next, { replace: true });
  };
  const qualityChoices = [...new Map(data.rows.map((row) => [row.fabricQualityId, row.quality?.name || row.fabricQualityId])).entries()]
    .sort((left, right) => left[1].localeCompare(right[1]));
  if (selectedQualityId && !qualityChoices.some(([id]) => id === selectedQualityId)) qualityChoices.push([selectedQualityId, 'Selected quality']);
  const stockRows = data.rows.filter(hasStock);
  const drawerTotal = selection?.bucket
    ? data.rows.find((row) => fabricBucketKey(row) === fabricBucketKey(selection.bucket)) || selection.bucket
    : data.totals;

  return (
    <div className="min-h-full bg-slate-50 p-2.5 sm:px-4 sm:py-3"><div className="mx-auto max-w-[1600px] space-y-3">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-2xl font-black text-slate-900">{t('weaving.fabricStock.title')}</h1>
        {canTransfer && <button type="button" onClick={openTransfer} disabled={busyAction} className={`${action} bg-indigo-700 text-white hover:bg-indigo-800 disabled:opacity-50`}><FaExchangeAlt />{t('weaving.stock.transferFabric')}</button>}
        <button type="button" onClick={() => openHistory()} disabled={busyAction} className={`${action} border bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50`}><FaHistory />{t('weaving.stock.history')}</button>
        {canViewProduction && <button type="button" onClick={() => setProductionOpen(true)} className={`${action} border border-cyan-200 bg-cyan-50 text-cyan-800 hover:bg-cyan-100`}>{t('weaving.partyProduction.title')}</button>}
      </header>
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {['than', 'meter', 'kg'].map((field) => <button type="button" key={field} onClick={() => chooseStock({ metric: field })}
          disabled={!summaryState?.data} aria-haspopup="dialog" className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-left shadow-sm hover:border-indigo-400 hover:bg-indigo-50/50 focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50">
          <div className="flex items-center justify-between gap-1 text-xs font-bold uppercase text-slate-600"><span>Total {stockUnits[field]}</span><FaChevronRight className="shrink-0 text-indigo-600" /></div>
          <div className="mt-0.5 text-xl font-black tabular-nums sm:text-2xl">{!summaryState?.data ? '—' : field === 'kg' ? recordedKg(data.totals) : number(data.totals[field])}</div>
        </button>)}
      </div>
      <section className="overflow-hidden rounded-lg border bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b px-2.5 py-1.5">
          <select aria-label="Fabric grade" className="h-8 rounded border bg-white px-2 text-sm" value={grade} onChange={(event) => { closeDrawer(); setGrade(event.target.value); }}>
            <option value="">{t('weaving.fabricStock.allGrades')}</option>
            {['a', 'b', 'rejected', 'cut_piece', 'waste', 'other'].map((value) => <option key={value} value={value}>{gradeLabel(value)}</option>)}
          </select>
          <select aria-label="Fabric quality" className="h-8 max-w-xs rounded border bg-white px-2 text-sm" value={selectedQualityId} onChange={(event) => chooseQuality(event.target.value)}>
            <option value="">All qualities</option>
            {qualityChoices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </div>
        <div className="overflow-x-auto"><table className="w-full min-w-[900px] border-collapse text-sm">
          <thead className="bg-slate-900 text-left text-xs uppercase tracking-wide text-white"><tr>
            {['Ownership', 'Quality', 'Count', 'Width', 'Grade', 'Godown', 'Than', 'Meter', 'KG', 'Pieces'].map((label, index) => <th key={label} scope="col" className={`border-r border-slate-700 px-3 py-3.5 ${index >= 6 ? 'text-right' : ''}`}>{label}</th>)}
          </tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={10} className="p-8"><FaSpinner aria-label="Loading stock" className="mx-auto animate-spin" /></td></tr>
              : summaryState.error ? <tr><td colSpan={10} className="p-8 text-center text-rose-700" role="alert">{summaryState.error} <button type="button" className="ml-2 font-bold underline" onClick={invalidateStock}>Retry</button></td></tr>
                : !stockRows.length ? <tr><td colSpan={10} className="p-8 text-center text-slate-500">No fabric stock matches these filters.</td></tr>
                  : stockRows.map((row) => <tr key={fabricBucketKey(row)} onClick={() => chooseStock({ bucket: row })} className="cursor-pointer hover:bg-indigo-50 focus-within:bg-indigo-50">
                    <td className={column}><div className="font-bold">{row.ownerName}</div>{row.ownershipType === 'party' && <div className="text-xs text-indigo-700">{t('weaving.stock.partyOwned')}</div>}</td>
                    <td className={column}><button type="button" aria-haspopup="dialog" className="inline-flex items-center gap-2 text-left font-bold text-indigo-800 hover:underline" onClick={(event) => { event.stopPropagation(); chooseStock({ bucket: row }); }}>{row.quality?.name || 'Unknown quality'}<FaChevronRight aria-hidden="true" className="shrink-0 text-xs" /></button></td>
                    <td className={column}>{[row.quality?.warpCount, row.quality?.weftCount].filter(Boolean).join(' / ') || '—'}</td>
                    <td className={column}>{row.quality?.width || '—'}</td>
                    <td className={column}>{gradeLabel(row.grade)}</td>
                    <td className={column}>{row.godownName}</td>
                    {[number(row.than), number(row.meter), recordedKg(row), number(row.pieceCount)].map((value, index) => <td key={index} className={`${column} text-right font-bold tabular-nums`}>{value}</td>)}
                  </tr>)}
          </tbody>
        </table></div>
      </section>
    </div>
    {productionOpen && canViewProduction && <PartyWiseProductionModal onClose={() => setProductionOpen(false)} />}
    {detailKey && !modal && <FabricStockHistoryDrawer selection={selection} total={drawerTotal} page={detailPage} onPage={setDetailPage} result={detailState?.data} error={detailState?.error} loading={!detailState} onRetry={() => setDetailRetry((current) => current + 1)} onClose={closeDrawer} onChanged={invalidateStock} onOpenTransfer={openHistory} canReverse={canReverse} />}
    {modal === 'transfer' && <FabricTransferModal rows={data.rows} meta={meta} onClose={closeAction} onDone={completed} />}
    {modal === 'history' && <StockHistoryModal rows={history} initialDetail={historySource ? history[0] : null} canReverse={canReverse} onClose={closeAction} onChanged={async () => { await historyChanged(); if (historySource) closeAction(); }} />}
    </div>
  );
}
