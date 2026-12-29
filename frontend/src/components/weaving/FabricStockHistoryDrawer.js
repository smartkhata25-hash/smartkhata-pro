import React, { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { FaExternalLinkAlt, FaSpinner, FaTimes } from 'react-icons/fa';
import { formatWeavingNumber as number } from '../../utils/weaving/numberDisplay';
import { formatDocumentReference } from '../../utils/referenceDisplay';
import { hasPermission } from '../../utils/permissionHelper';

export const stockUnits = { than: 'Than', meter: 'Meter', kg: 'KG', pieceCount: 'Pieces' };
export const fabricBucketKey = (row) => [row.fabricQualityId, row.godownId, row.grade, row.ownershipType, row.ownerPartyId].join('|');
export const gradeLabel = (grade) => ({ a: 'A Grade / Normal', b: 'B Grade', rejected: 'Rejected', cut_piece: 'Cut Piece', waste: 'Waste', other: 'Other' })[grade] || grade;
const movementLabels = {
  folding: 'Detailed Folding', production_in: 'Aggregate Production', purchase_in: 'Fabric Purchase',
  kacchi_out: 'Kacchi Dispatch', kacchi_return: 'Kacchi Return', rejection_recovery: 'Rejection Recovery',
  rejection_reversal: 'Rejection Reversal', sale_out: 'Fabric Sale', sale_return: 'Sale Return',
  quality_transfer_out: 'Fabric Transfer Out', quality_transfer_in: 'Fabric Transfer In',
};
const sourceLink = (row) => {
  if (row.sourceType === 'purchase' && hasPermission('weaving.purchases.view')) return `/weaving/purchase?view=list&type=fabric&purchaseId=${row.sourceId}`;
  if (row.sourceType === 'sale' && hasPermission('weaving.sales.view')) return `/weaving/sales-settlement?invoiceId=${row.sourceId}`;
  return null;
};
const titleCell = 'border-b border-r border-slate-700 px-3 py-3';
const cell = 'border-b border-r border-slate-200 px-3 py-2.5 align-middle';

function Quantities({ fields, values, weightRecorded, withUnits }) {
  return fields.map((field) => <div key={field} className="whitespace-nowrap tabular-nums">
    {field === 'kg' && !weightRecorded ? '—' : number(values[field])}{withUnits && <span className="ml-1 text-xs font-normal text-slate-500">{stockUnits[field]}</span>}
  </div>);
}

export default function FabricStockHistoryDrawer({ selection, total, page, onPage, result, loading, error, onRetry, onClose }) {
  const dialog = useRef(null);
  const closeButton = useRef(null);
  useEffect(() => {
    const trigger = document.activeElement;
    closeButton.current?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
      if (event.key !== 'Tab') return;
      const items = dialog.current?.querySelectorAll('a[href], button:not(:disabled)');
      if (!items?.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); trigger?.focus(); };
  }, [onClose]);

  const { metric, bucket } = selection;
  const fields = metric ? [metric] : ['meter', 'than', 'kg', 'pieceCount'];
  return (
    <div className="fixed inset-0 z-[100] flex justify-end bg-slate-950/45" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <aside ref={dialog} role="dialog" aria-modal="true" aria-labelledby="fabric-stock-history-title" className="flex h-full w-full max-w-7xl flex-col bg-white text-slate-900 shadow-2xl">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-indigo-100 bg-indigo-50 px-4 py-3">
          <div>
            <h2 id="fabric-stock-history-title" className="text-lg font-black">{metric ? `${stockUnits[metric]} Stock Movements` : 'Fabric Stock Movement History'}</h2>
            {bucket && <p className="text-sm text-slate-600">{[bucket.quality?.name, bucket.ownerName, bucket.godownName, gradeLabel(bucket.grade)].filter(Boolean).join(' · ')}</p>}
          </div>
          <button ref={closeButton} type="button" aria-label="Close stock history" onClick={onClose} className="rounded-md border border-indigo-200 bg-white p-2 text-indigo-800 hover:bg-indigo-100"><FaTimes /></button>
        </header>
        <div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 border-b px-4 py-2.5 text-sm">
          <span className="font-semibold text-slate-600">Current balance</span>
          {fields.map((field) => <span key={field} className="font-bold text-indigo-900">{field === 'kg' && !total.hasRecordedKg ? '—' : number(total[field])} {stockUnits[field]}</span>)}
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          {loading ? <div role="status" className="flex items-center justify-center gap-2 p-10 text-slate-600"><FaSpinner className="animate-spin" /> Loading movements…</div>
            : error ? <div role="alert" className="p-8 text-center text-rose-700">{error} <button type="button" onClick={onRetry} className="ml-2 font-bold underline">Retry</button></div>
              : !result?.rows.length ? <p className="p-10 text-center text-slate-500">No fabric movements match these filters.</p>
                : <table className="w-full min-w-[950px] border-collapse text-left text-sm">
                  <thead className="sticky top-0 bg-slate-900 text-xs uppercase text-white"><tr>
                    {['Date', 'Transaction / Reference', 'Fabric Quality / Grade', 'Ownership / Godown', 'Loom / Beam / Than / Contract', `In${metric ? ` · ${stockUnits[metric]}` : ''}`, `Out${metric ? ` · ${stockUnits[metric]}` : ''}`, 'Running Balance'].map((label, index) => <th key={label} scope="col" className={`${titleCell} ${index >= 5 ? 'text-right' : ''}`}>{label}</th>)}
                  </tr></thead>
                  <tbody>{result.rows.map((row) => {
                    const link = sourceLink(row);
                    const reference = formatDocumentReference(String(row.reference));
                    const physicalRefs = [['Loom', row.loom], ['Beam', row.beam], ['Than', row.than], ['Contract', row.contract]].filter(([, value]) => value);
                    const movement = row.productionMode === 'loom_wise' ? 'Loom-wise Production' : row.productionMode === 'quality_total' ? 'Quality-wise Production' : movementLabels[row.movementType] || row.movementType;
                    return <tr key={`${row.movementType}-${row._id}-${row.grade}`} className={row.inactive ? 'bg-slate-50 text-slate-500' : 'hover:bg-indigo-50/60'}>
                      <td className={`${cell} whitespace-nowrap`}>{row.date}</td>
                      <td className={cell}><div className="font-semibold">{movement}</div>
                        {link ? <Link to={link} className="inline-flex items-center gap-1 text-xs font-bold text-indigo-700 hover:underline">{reference}<FaExternalLinkAlt aria-hidden="true" /></Link> : <div className="break-all text-xs text-slate-600">{reference}</div>}
                        {row.inactive && <div className="text-xs font-semibold text-slate-500">Voided or superseded · no stock effect</div>}
                        {row.issues.map((issue) => <div key={issue} className="text-xs font-semibold text-amber-800">{issue}</div>)}
                      </td>
                      <td className={cell}><div className="font-semibold">{row.quality?.name || 'Unknown quality'}</div><div className="text-xs text-slate-500">{gradeLabel(row.grade)}</div></td>
                      <td className={cell}>{row.ownerName}<div className="text-xs text-slate-500">{row.godownName}</div></td>
                      <td className={`${cell} max-w-60 break-words text-xs`}>{physicalRefs.length ? physicalRefs.map(([label, value]) => <div key={label}>{label} {value}</div>) : '—'}</td>
                      <td className={`${cell} text-right text-emerald-800`}>{row.direction === 'in' ? <Quantities fields={fields} values={row.amount} weightRecorded={row.weightRecorded} withUnits={!metric} /> : '—'}</td>
                      <td className={`${cell} text-right text-rose-800`}>{row.direction === 'out' ? <Quantities fields={fields} values={row.amount} weightRecorded={row.weightRecorded} withUnits={!metric} /> : '—'}</td>
                      <td className={`${cell} bg-indigo-50/50 text-right font-bold text-indigo-900`}><Quantities fields={fields} values={row.running} weightRecorded={row.runningKgRecorded} withUnits={!metric} /></td>
                    </tr>;
                  })}</tbody>
                </table>}
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t bg-slate-50 px-4 py-3 text-sm">
          <span className="text-slate-600">Newest first · Page {page}</span>
          <div className="flex gap-2"><button type="button" className="rounded border bg-white px-3 py-1.5 font-semibold disabled:opacity-40" disabled={page === 1 || loading} onClick={() => onPage(page - 1)}>Previous</button>
            <button type="button" className="rounded border bg-white px-3 py-1.5 font-semibold disabled:opacity-40" disabled={!result?.hasMore || loading} onClick={() => onPage(page + 1)}>Next</button></div>
        </footer>
      </aside>
    </div>
  );
}
