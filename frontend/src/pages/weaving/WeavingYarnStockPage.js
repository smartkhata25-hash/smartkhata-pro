import { formatWeavingDate } from '../../utils/weaving/dateDisplay';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  FaExchangeAlt,
  FaEye,
  FaHistory,
  FaIndustry,
  FaRecycle,
  FaSearch,
  FaSpinner,
  FaTimes,
} from 'react-icons/fa';

import {
  RewinderRecoveryModal,
  StockHistoryModal,
  YarnTransferModal,
} from '../../components/weaving/StockControlModals';
import WeftConsumptionModal from '../../components/weaving/WeftConsumptionModal';
import { showWeavingSuccess } from '../../components/weaving/WeavingFeedbackModal';
import { t } from '../../i18n/i18n';
import {
  getWeftConsumptionMeta,
  getYarnStockLedger,
  getYarnStockSummary,
} from '../../services/weavingYarnStockService';
import {
  getStockControlHistory,
  getStockControlMeta,
} from '../../services/weavingStockControlService';
import { hasPermission } from '../../utils/permissionHelper';
import { KG_TO_LBS } from '../../components/weaving/WeightKgLbsInput';
import './WeavingYarnStockPage.css';
import {
  formatWeavingCount,
} from '../../utils/weaving/numberDisplay';

const pounds = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
const yarnWeight = kg => pounds.format(Number(kg ?? 0) * KG_TO_LBS) + ' LBS';
const cardColors = {
  total: 'border-blue-200 bg-blue-50 text-blue-900 hover:border-blue-400',
  own: 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:border-emerald-400',
  party: 'border-indigo-200 bg-indigo-50 text-indigo-900 hover:border-indigo-400',
};
const control =
  'h-9 rounded-md border border-slate-300 bg-white px-3 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100';

const YarnWeight = ({ kg, primaryClassName = 'text-slate-900' }) => (
  <strong dir="ltr" className={Number(kg) < 0 ? 'text-rose-600' : primaryClassName}>
    {yarnWeight(kg)}
  </strong>
);

export default function WeavingYarnStockPage() {
  const [params, setParams] = useSearchParams();
  const [breakdown, setBreakdown] = useState('');
  const [data, setData] = useState({ items: [], totals: {}, filters: { godowns: [] } });
  const [filters, setFilters] = useState({
    search: '',
    godownId: '',
    ownershipType: '',
    availability: 'all',
  });
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState(null);
  const [ledger, setLedger] = useState(null);
  const [tab, setTab] = useState('godowns');
  const [modal, setModal] = useState('');
  const [meta, setMeta] = useState({ yarns: [], godowns: [], parties: [], suppliers: [] });
  const [history, setHistory] = useState([]);

  const canTransfer = hasPermission('weaving.yarn_stock.transfer');
  const canRecover = hasPermission('weaving.yarn_stock.rewinder_recovery');
  const canConsume = hasPermission('weaving.yarn_stock.consume');
  const canReverse = hasPermission('weaving.stock_adjustment.reverse');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await getYarnStockSummary(filters));
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    const timer = setTimeout(load, 250);
    return () => clearTimeout(timer);
  }, [load]);

  const view = useCallback(
    async (row) => {
      setDetail(row);
      setLedger(null);
      setTab('godowns');
      try {
        setLedger(
          await getYarnStockLedger(row.yarn._id, {
            godownId: filters.godownId,
            ownershipType: filters.ownershipType,
          })
        );
      } catch {
        setLedger({ rows: [] });
      }
    },
    [filters.godownId, filters.ownershipType]
  );

  useEffect(() => {
    const yarnId = params.get('yarnId');
    if (!yarnId || detail || !data.items?.length) return;
    const selected = data.items.find((row) => String(row.yarn?._id) === yarnId);
    if (selected) view(selected);
  }, [data.items, detail, params, view]);

  const openAction = useCallback(async (type) => {
    if (type === 'history') setHistory(await getStockControlHistory('yarn'));
    else if (type === 'consumption') setMeta(await getWeftConsumptionMeta());
    else setMeta(await getStockControlMeta());
    setModal(type);
  }, []);

  const closeAction = useCallback(() => {
    setModal('');
    if (params.has('action')) {
      const next = new URLSearchParams(params);
      next.delete('action');
      setParams(next, { replace: true });
    }
  }, [params, setParams]);

  useEffect(() => {
    const requestedAction = params.get('action');
    const canOpen =
      requestedAction === 'transfer'
        ? canTransfer
        : requestedAction === 'recovery'
          ? canRecover
          : requestedAction === 'consumption'
            ? canConsume
            : false;
    if (canOpen) openAction(requestedAction);
  }, [canConsume, canRecover, canTransfer, openAction, params]);

  const completed = () => {
    closeAction();
    showWeavingSuccess('Yarn stock transaction saved successfully.');
    load().catch(() => {});
  };

  const historyChanged = async () => {
    setHistory(await getStockControlHistory('yarn'));
    await load();
  };

  const stockBreakdown = useMemo(
    () =>
      (data.stockRows || []).filter(
        (row) =>
          (breakdown === 'total' || row.ownershipType === breakdown) &&
          data.items.some((item) => String(item.yarn._id) === String(row.yarnId)) &&
          [row.kg, row.packages, row.smallCones, row.largeCones].some(
            (value) => Math.abs(Number(value || 0)) > 0.000001
          )
      ),
    [breakdown, data.items, data.stockRows]
  );

  const summaryCards = [
    ['totalKg', 'total'],
    ['ownKg', 'own'],
    ['partyKg', 'party'],
  ];

  return (
    <div className="yarn-stock-page bg-slate-50">
      <div className="mx-auto flex h-full min-h-0 max-w-[1600px] flex-col gap-2">
        <header className="flex shrink-0 flex-wrap items-center gap-1.5">
          <h1 className="mr-auto text-xl font-bold text-slate-900 rtl:ml-auto rtl:mr-0">
            {t('weaving.yarnStock.title')}
          </h1>
          {canConsume && (
            <button type="button" onClick={() => openAction('consumption')} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-slate-900 px-2 text-[13px] font-semibold text-white hover:bg-slate-800"><FaIndustry />{t('weaving.yarnStock.weftConsumption')}</button>
          )}
          {canTransfer && (
            <button type="button" onClick={() => openAction('transfer')} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-teal-700 px-2 text-[13px] font-semibold text-white hover:bg-teal-800"><FaExchangeAlt />{t('weaving.stock.transferYarn')}</button>
          )}
          {canRecover && (
            <button type="button" onClick={() => openAction('recovery')} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-indigo-700 px-2 text-[13px] font-semibold text-white hover:bg-indigo-800"><FaRecycle />{t('weaving.stock.rewinderRecovery')}</button>
          )}
          <button type="button" onClick={() => openAction('history')} className="inline-flex h-9 items-center gap-1.5 rounded-md border bg-white px-2 text-[13px] font-semibold text-slate-700 hover:bg-slate-50"><FaHistory />{t('weaving.stock.history')}</button>
        </header>

        <section className="grid shrink-0 grid-cols-3 gap-2">
          {summaryCards.map(([key, label]) => (
            <button type="button" key={key} onClick={() => setBreakdown(label)} aria-pressed={breakdown === label} className={['rounded-lg border px-3 py-1.5 text-start shadow-sm transition-colors', cardColors[label], breakdown === label ? 'ring-2 ring-current' : ''].join(' ')}>
              <div className="text-xs font-semibold">{t(`weaving.yarnStock.cards.${label}`)}</div>
              <div className="text-lg tabular-nums"><YarnWeight primaryClassName="text-inherit" kg={data.totals?.[key]} /></div>
            </button>
          ))}
        </section>

        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm lg:min-h-0">
          <div className="flex shrink-0 flex-wrap gap-2 border-b p-1.5">
            <label className="relative min-w-[220px] flex-1">
              <FaSearch className="absolute start-3 top-2.5 text-slate-400" />
              <input className={`${control} w-full ps-9`} value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })} placeholder={t('weaving.yarnStock.search')} />
            </label>
            <select className={control} value={filters.godownId} onChange={(event) => setFilters({ ...filters, godownId: event.target.value })}><option value="">{t('weaving.yarnStock.allGodowns')}</option>{data.filters?.godowns?.map((row) => <option key={row._id} value={row._id}>{row.name}</option>)}</select>
            <select className={control} value={filters.ownershipType} onChange={(event) => setFilters({ ...filters, ownershipType: event.target.value })}><option value="">{t('weaving.yarnStock.allOwnership')}</option><option value="own">{t('weaving.yarnStock.own')}</option><option value="party">{t('weaving.yarnStock.party')}</option></select>
            <select className={control} value={filters.availability} onChange={(event) => setFilters({ ...filters, availability: event.target.value })}><option value="all">{t('weaving.yarnStock.allStock')}</option><option value="available">{t('weaving.yarnStock.availableStock')}</option></select>
          </div>

          <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
            <table className="yarn-stock-grid w-full text-sm tabular-nums">
              <thead className="sticky top-0 z-20 bg-slate-900 text-start text-xs uppercase text-white shadow-sm">
                <tr><th className="px-3 py-2">{t('weaving.yarnStock.yarn')}</th><th className="px-3 py-2">{t('weaving.yarnStock.countQuality')}</th><th className="px-3 py-2 text-right">{t('weaving.yarnStock.own')}</th><th className="px-3 py-2 text-right">{t('weaving.yarnStock.party')}</th><th className="px-3 py-2 text-right">{t('weaving.yarnStock.total')}</th><th className="px-3 py-2 text-center">{t('weaving.yarnStock.godowns')}</th><th className="px-3 py-2 text-center">{t('weaving.yarnStock.action')}</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr><td colSpan="7" className="p-8 text-center"><FaSpinner className="mx-auto animate-spin text-teal-600" /></td></tr>
                ) : data.items?.length ? (
                  data.items.map((row) => (
                    <tr key={row.yarn._id} tabIndex="0" className="cursor-pointer even:bg-slate-50/70 hover:bg-blue-50 focus-visible:bg-teal-50 focus-visible:outline-none" onClick={() => view(row)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); view(row); } }}>
                      <td className="px-3 py-2"><div className="font-bold text-slate-900">{row.yarn.name}</div><div className="text-xs text-slate-500">{row.yarn.millBrand || '-'}</div></td>
                      <td className="px-3 py-2">{[row.yarn.count, row.yarn.quality].filter(Boolean).join(' / ')}</td>
                      <td className="px-3 py-2 text-right"><YarnWeight kg={row.ownKg} primaryClassName="text-emerald-700" /></td>
                      <td className="px-3 py-2 text-right"><YarnWeight kg={row.partyKg} primaryClassName="text-indigo-700" /></td>
                      <td className="px-3 py-2 text-right"><YarnWeight kg={row.totalKg} /></td>
                      <td className="px-3 py-2 text-center">{formatWeavingCount(row.godownCount)}</td>
                      <td className="px-3 py-2 text-center"><button type="button" aria-label={t('weaving.yarnStock.view')} title={t('weaving.yarnStock.view')} onClick={(event) => { event.stopPropagation(); view(row); }} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-base text-teal-700 hover:bg-teal-100"><FaEye /></button></td>
                    </tr>
                  ))
                ) : (
                  <tr><td colSpan="7" className="p-8 text-center text-slate-500">{t('weaving.yarnStock.empty')}</td></tr>
                )}
              </tbody>
              <tfoot className="sticky bottom-0 z-20 bg-slate-900 text-xs font-black text-white shadow-[0_-2px_6px_rgba(15,23,42,0.2)]">
                <tr><td className="px-3 py-2" colSpan="2">{t('weaving.yarnStock.filteredTotals')} ({formatWeavingCount(data.items?.length)})</td><td className="px-3 py-2 text-right"><YarnWeight kg={data.totals?.ownKg} primaryClassName="text-emerald-300" /></td><td className="px-3 py-2 text-right"><YarnWeight kg={data.totals?.partyKg} primaryClassName="text-indigo-300" /></td><td className="px-3 py-2 text-right"><YarnWeight kg={data.totals?.totalKg} primaryClassName="text-white" /></td><td className="px-3 py-2" colSpan="2" /></tr>
              </tfoot>
            </table>
          </div>
        </section>
      </div>

      {breakdown && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40" role="dialog" aria-modal="true" aria-labelledby="yarn-breakdown-title">
          <aside className="h-full w-full max-w-5xl overflow-y-auto bg-white shadow-2xl">
            <header className="sticky top-0 z-10 flex items-center justify-between border-b bg-white p-4"><h2 id="yarn-breakdown-title" className="text-lg font-black">{t('weaving.stock.breakdown')} - {t(`weaving.yarnStock.cards.${breakdown}`)}</h2><button type="button" aria-label={t('weaving.beams.close')} onClick={() => setBreakdown('')} className="p-2"><FaTimes /></button></header>
            <div className="overflow-x-auto p-4"><table data-wv-grid="yarn-breakdown" className="min-w-full text-sm"><thead className="bg-slate-100 text-left"><tr>{['ownership', 'yarn', 'countQuality', 'godown'].map((key) => <th key={key} className="p-3">{t(`weaving.stock.breakdownColumns.${key}`)}</th>)}<th className="p-3 text-right">LBS</th>{['packages', 'smallCones', 'largeCones'].map((key) => <th key={key} className="p-3">{t(`weaving.stock.breakdownColumns.${key}`)}</th>)}</tr></thead><tbody className="divide-y">
              {stockBreakdown.map((row, index) => <tr key={`${row.yarnId}-${row.godownId}-${row.ownerPartyId || 'own'}-${index}`}><td className="p-3 font-bold">{t(row.ownershipType === 'party' ? 'weaving.stock.partyOwned' : 'weaving.stock.own')}{row.ownershipType === 'party' && <div className="text-indigo-700">{row.ownerName}</div>}</td><td className="p-3">{row.yarn?.name || '-'}</td><td className="p-3">{[row.yarn?.count, row.yarn?.quality].filter(Boolean).join(' / ') || '-'}</td><td className="p-3">{row.godownName}</td><td className="p-3 text-right"><YarnWeight kg={row.kg} /></td>{['packages', 'smallCones', 'largeCones'].map((key) => <td key={key} className={Number(row[key] || 0) < 0 ? 'p-3 text-right font-bold text-rose-700' : 'p-3 text-right'}>{formatWeavingCount(row[key])}</td>)}</tr>)}
              {!stockBreakdown.length && <tr><td colSpan="8" className="p-6 text-center text-slate-500">{t('weaving.yarnStock.empty')}</td></tr>}
            </tbody></table></div>
          </aside>
        </div>
      )}

      {detail && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40" role="dialog" aria-modal="true">
          <aside className="h-full w-full max-w-4xl overflow-y-auto bg-white shadow-2xl">
            <header className="sticky top-0 z-10 flex items-start justify-between border-b bg-white p-4"><div><h2 className="text-xl font-black">{detail.yarn.name}</h2><p className="text-sm text-slate-500">{[detail.yarn.count, detail.yarn.quality, detail.yarn.millBrand].filter(Boolean).join(' · ')}</p><div className="mt-2 text-lg"><YarnWeight kg={detail.totalKg} primaryClassName="text-teal-700" /></div></div><button type="button" aria-label={t('weaving.beams.close')} onClick={() => setDetail(null)} className="p-2"><FaTimes /></button></header>
            <div className="p-4">
              <div className="mb-3 flex border-b">{['godowns', 'ownership', 'ledger'].map((name) => <button type="button" key={name} onClick={() => setTab(name)} className={`px-4 py-2.5 text-sm font-bold ${tab === name ? 'border-b-2 border-teal-600 text-teal-700' : 'text-slate-500'}`}>{t(`weaving.yarnStock.tabs.${name}`)}</button>)}</div>
              {tab === 'godowns' && <div className="grid gap-3 sm:grid-cols-2">{detail.godownBreakdown.map((row) => <div key={row.godownId} className="rounded-lg border p-3"><div className="font-black">{row.godownName}</div><div className="mt-3 grid grid-cols-3 gap-2 text-sm"><span>{t('weaving.yarnStock.own')}<b className="mt-1 block"><YarnWeight kg={row.ownKg} primaryClassName="text-emerald-700" /></b></span><span>{t('weaving.yarnStock.party')}<b className="mt-1 block"><YarnWeight kg={row.partyKg} primaryClassName="text-indigo-700" /></b></span><span>{t('weaving.yarnStock.total')}<b className="mt-1 block"><YarnWeight kg={row.totalKg} /></b></span></div></div>)}</div>}
              {tab === 'ownership' && <div className="space-y-2">{detail.ownershipBreakdown.map((row) => <div key={`${row.ownershipType}-${row.ownerPartyId}`} className="flex items-center justify-between rounded-lg border p-3"><b>{row.ownerName}</b><YarnWeight kg={row.kg} /></div>)}</div>}
              {tab === 'ledger' && <div className="overflow-x-auto"><table data-wv-grid="yarn-ledger" className="min-w-full text-sm"><thead className="bg-slate-100 text-left text-xs uppercase text-slate-600"><tr><th className="p-3">{t('weaving.yarnStock.date')}</th><th className="p-3">{t('weaving.yarnStock.type')}</th><th className="p-3">{t('weaving.yarnStock.reference')}</th><th className="p-3">{t('weaving.yarnStock.godown')}</th><th className="p-3 text-right">{t('weaving.yarnStock.inLbs')}</th><th className="p-3 text-right">{t('weaving.yarnStock.outLbs')}</th><th className="p-3 text-right">{t('weaving.yarnStock.balance')}</th></tr></thead><tbody className="divide-y">{ledger?.rows?.map((row) => <tr key={`${row._id}-${row.type}`}><td className="p-3">{formatWeavingDate(row.date)}</td><td className="p-3 font-semibold">{row.typeLabel}<div className="text-xs font-normal text-slate-500">{row.ownerName}</div></td><td className="p-3">{row.reference}</td><td className="p-3">{row.godownName}</td><td className="p-3 text-right"><YarnWeight kg={row.inKg} primaryClassName="text-emerald-700" /></td><td className="p-3 text-right"><YarnWeight kg={row.outKg} primaryClassName="text-rose-700" /></td><td className="p-3 text-right"><YarnWeight kg={row.runningBalance} /></td></tr>)}</tbody></table></div>}
            </div>
          </aside>
        </div>
      )}

      {modal === 'transfer' && <YarnTransferModal stockRows={data.stockRows} meta={meta} onClose={closeAction} onDone={completed} />}
      {modal === 'recovery' && <RewinderRecoveryModal meta={meta} onClose={closeAction} onDone={completed} />}
      {modal === 'consumption' && <WeftConsumptionModal meta={meta} onClose={closeAction} onDone={completed} />}
      {modal === 'history' && <StockHistoryModal formatYarnWeight={yarnWeight} rows={history} canReverse={canReverse} onClose={closeAction} onChanged={historyChanged} />}
    </div>
  );
}
