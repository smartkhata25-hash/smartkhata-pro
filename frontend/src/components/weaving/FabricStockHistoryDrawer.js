import { formatWeavingDate } from '../../utils/weaving/dateDisplay';
import React, { useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { FaEdit, FaEye, FaPlus, FaSpinner, FaTimes, FaTrash } from 'react-icons/fa';
import { formatWeavingNumber as number } from '../../utils/weaving/numberDisplay';
import { formatDocumentReference } from '../../utils/referenceDisplay';
import { hasPermission } from '../../utils/permissionHelper';
import { requestWeavingConfirmation, showWeavingError } from './WeavingFeedbackModal';
import { voidAggregateProduction, voidFoldingEntry } from '../../services/weavingFoldingService';
import { reverseStockAdjustment } from '../../services/weavingStockControlService';
import { voidPurchase } from '../../services/weavingCommercialService';
import { voidKacchiParchi, voidSalesInvoice, reverseRejectionReceipt } from '../../services/weavingSalesService';

export const stockUnits = { than: 'Than', meter: 'Meter', kg: 'KG', pieceCount: 'Pieces' };
export const fabricBucketKey = (row) => [row.fabricQualityId, row.godownId, row.grade, row.ownershipType, row.ownerPartyId].join('|');
export const gradeLabel = (grade) => ({ a: 'A Grade / Normal', b: 'B Grade', rejected: 'Rejected', cut_piece: 'Cut Piece', waste: 'Waste', other: 'Other' })[grade] || grade;
const movementLabels = {
  folding: 'Production', production_in: 'Production', purchase_in: 'Purchase',
  kacchi_out: 'Kacchi Dispatch', kacchi_return: 'Kacchi Return', rejection_recovery: 'Rejection Recovery',
  rejection_reversal: 'Rejection Reversal', sale_out: 'Sale', sale_return: 'Return',
  quality_transfer_out: 'Transfer', quality_transfer_in: 'Transfer',
};
const productionPath = '/weaving/folding-quality';
const displayReference = (value) => String(value ?? '').replace(/\b[a-f\d]{24}\b/gi, '').trim();
const sourceActions = (row) => {
  if (!row.sourceId) return {};
  const { sourceId: id, sourceType, sourceStatus, inactive } = row;
  const posted = !inactive && sourceStatus === 'posted';
  if (['folding', 'aggregate'].includes(sourceType) && hasPermission('weaving.folding.view')) {
    return {
      edit: !inactive && hasPermission('weaving.folding.edit') && `${productionPath}?entryId=${id}&date=${row.date}&mode=${row.productionMode || 'detailed'}`,
      remove: !inactive && hasPermission('weaving.folding.void') && (sourceType === 'folding' ? voidFoldingEntry : voidAggregateProduction),
    };
  }
  if (sourceType === 'purchase' && hasPermission('weaving.purchases.view')) {
    const view = `/weaving/purchase?tab=fabric&view=list&type=fabric&purchaseId=${id}`;
    return { view, edit: posted && hasPermission('weaving.purchases.edit') && view + '&editSource=1',
      remove: posted && hasPermission('weaving.purchases.void') && voidPurchase };
  }
  if (sourceType === 'sale' && hasPermission('weaving.sales.view')) {
    const view = `/weaving/sales-settlement?invoiceId=${id}`;
    return { view, edit: posted && hasPermission('weaving.sales.edit') && view + '&editSource=1',
      remove: posted && Number(row.sourcePaidAmount) <= 0 && hasPermission('weaving.sales.void') && voidSalesInvoice };
  }
  if (['kacchi', 'recovery'].includes(sourceType) && hasPermission('weaving.sales.view')) {
    const view = `/weaving/sales-settlement?stockSource=${sourceType}&sourceId=${id}`;
    const confirmed = sourceType === 'kacchi' && !inactive && sourceStatus === 'confirmed';
    return { view, edit: confirmed && hasPermission('weaving.sales.edit') && view + '&editSource=1',
      remove: confirmed && hasPermission('weaving.sales.void') ? voidKacchiParchi
        : sourceType === 'recovery' && posted && hasPermission('weaving.rejection_return.reverse') && reverseRejectionReceipt };
  }
  return {};
};
const titleCell = 'border-b border-r border-slate-700 px-2.5 py-3 text-center align-middle';
const cell = 'border-b border-r border-slate-200 px-2.5 py-2.5 text-center align-middle';

function Quantities({ fields, values, weightRecorded, withUnits }) {
  return fields.map((field) => <div key={field} className="whitespace-nowrap tabular-nums">
    {field === 'kg' && !weightRecorded ? '—' : number(values[field])}{withUnits && <span className="ml-1 text-xs font-normal text-slate-500">{stockUnits[field]}</span>}
  </div>);
}

export default function FabricStockHistoryDrawer({ selection, total, page, onPage, result, loading, error, onRetry, onClose, onChanged, onOpenTransfer, canReverse }) {
  const navigate = useNavigate();
  const location = useLocation();
  const sourceState = {
    fromFabricStock: true,
    returnTo: location.pathname + location.search,
    stockSelection: selection,
  };
  const deleting = useRef(false);
  const removeSource = async (event, row, remove) => {
    event.stopPropagation();
    if (deleting.current) return;
    deleting.current = true;
    try {
      const reason = await requestWeavingConfirmation({ title: 'Delete source record', message: 'Delete this record and reverse its stock effects where allowed?', confirmText: 'Delete', inputLabel: 'Reason', inputRequired: true });
      if (!reason) return;
      await remove(row.sourceId, reason);
      onChanged();
    } catch (error) { showWeavingError(error, 'Could not delete the source record.'); }
    finally { deleting.current = false; }
  };
  const dialog = useRef(null);
  const closeButton = useRef(null);
  useEffect(() => {
    const trigger = document.activeElement;
    closeButton.current?.focus();
    const onKey = (event) => {
      if (deleting.current) return;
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
            <h2 id="fabric-stock-history-title" className="text-lg font-black">Fabric Stock <span className="font-semibold text-indigo-900">— {fields.filter((field) => field !== 'pieceCount').map((field) => `${field === 'kg' && !total.hasRecordedKg ? '—' : number(total[field])} ${stockUnits[field]}`).join(' · ')}</span></h2>
            {bucket && <p className="text-sm text-slate-600">{[bucket.quality?.name, bucket.ownerName, bucket.godownId && bucket.godownName, gradeLabel(bucket.grade)].filter(Boolean).join(' · ')}</p>}
          </div>
          <div className="ml-auto flex items-center gap-2">
            {hasPermission('weaving.folding.view') && hasPermission('weaving.folding.create') && <Link to={productionPath} state={sourceState} className="inline-flex items-center gap-1.5 rounded-md bg-indigo-700 px-3 py-2 text-sm font-bold text-white hover:bg-indigo-800"><FaPlus aria-hidden="true" /> Add</Link>}
          <button ref={closeButton} type="button" aria-label="Close stock history" onClick={onClose} className="rounded-md border border-indigo-200 bg-white p-2 text-indigo-800 hover:bg-indigo-100"><FaTimes /></button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-auto">
          {loading ? <div role="status" className="flex items-center justify-center gap-2 p-10 text-slate-600"><FaSpinner className="animate-spin" /> Loading movements…</div>
            : error ? <div role="alert" className="p-8 text-center text-rose-700">{error} <button type="button" onClick={onRetry} className="ml-2 font-bold underline">Retry</button></div>
              : !result?.rows.length ? <p className="p-10 text-center text-slate-500">No fabric movements match these filters.</p>
                : <table className="w-full min-w-[1120px] border-collapse text-center text-sm">
                  <thead className="sticky top-0 bg-slate-900 text-xs uppercase text-white"><tr>
                    {['Date', 'Type', 'Fabric Quality', 'Grade', 'Ownership', 'Godown', 'Loom', 'Beam', 'Than', 'Contract', 'Stock In', 'Stock Out', 'Balance', 'Actions'].map((label) => <th key={label} scope="col" className={titleCell}>{label}</th>)}
                  </tr></thead>
                  <tbody>{result.rows.map((row) => {
                    const { edit, view, remove } = sourceActions(row);
                    const transfer = row.sourceType === 'transfer' && row.sourceId;
                    const deleteRecord = remove || (transfer && !row.inactive && canReverse ? reverseStockAdjustment : null);
                    const destination = edit || view;
                    const open = destination ? () => navigate(destination, { state: sourceState }) : transfer ? () => onOpenTransfer(row.sourceId) : null;
                    const reference = displayReference(row.reference);
                    const movement = movementLabels[row.movementType] || 'Stock Movement';
                    return <tr key={`${row.movementType}-${row._id}-${row.grade}`} onClick={open || undefined}
                      className={`${row.inactive ? 'bg-slate-50 text-slate-500' : 'hover:bg-indigo-50/60'} ${open ? 'cursor-pointer' : ''}`}>
                      <td className={`${cell} whitespace-nowrap`}>{formatWeavingDate(row.date)}</td>
                      <td className={cell}><div className="font-semibold">{movement}</div>
                        {reference && <div className="text-xs text-slate-600">{formatDocumentReference(reference)}</div>}
                        {row.inactive && <div className="text-xs font-semibold text-slate-500">Inactive · no stock effect</div>}
                        {row.issues?.map((issue) => <div key={issue} className="text-xs font-semibold text-amber-800">{issue}</div>)}
                      </td>
                      <td className={cell}>{displayReference(row.quality?.name) || '—'}</td>
                      <td className={cell}>{gradeLabel(row.grade)}</td>
                      <td className={cell}>{displayReference(row.ownerName) || '—'}</td>
                      <td className={cell}>{row.godownId ? displayReference(row.godownName) || '—' : '—'}</td>
                      {[row.loom, row.beam, row.than, row.contract].map((value, index) => <td key={index} className={cell}>{displayReference(value) || '—'}</td>)}
                      <td className={`${cell} text-emerald-800`}>{row.direction === 'in' ? <Quantities fields={fields} values={row.amount} weightRecorded={row.weightRecorded} withUnits={!metric} /> : '—'}</td>
                      <td className={`${cell} text-rose-800`}>{row.direction === 'out' ? <Quantities fields={fields} values={row.amount} weightRecorded={row.weightRecorded} withUnits={!metric} /> : '—'}</td>
                      <td className={`${cell} bg-indigo-50/50 font-bold text-indigo-900`}><Quantities fields={fields} values={row.running} weightRecorded={row.runningKgRecorded} withUnits={!metric} /></td>
                      <td className={cell}><div className="inline-flex items-center gap-1">
                        {open && <button type="button" title={edit ? 'Edit source record' : 'View source record'} aria-label={edit ? 'Edit source record' : 'View source record'} onClick={(event) => { event.stopPropagation(); open(); }} className="rounded p-2 text-indigo-700 hover:bg-indigo-100">{edit ? <FaEdit /> : <FaEye />}</button>}
                        {deleteRecord && <button type="button" title="Delete source record" aria-label="Delete source record" onClick={(event) => removeSource(event, row, deleteRecord)} className="rounded p-2 text-rose-700 hover:bg-rose-100"><FaTrash /></button>}
                      </div></td>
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
