import React, { useMemo, useState } from 'react';

import { t } from '../../i18n/i18n';

import {
  deleteBusinessAsset,
  fetchBusinessAssetHistory,
  fetchBusinessAssetOptions,
  formatAssetAmount,
  reverseBusinessAssetSale,
  sellBusinessAsset,
} from '../../services/businessAssetService';

import { hasPermission } from '../../utils/permissionHelper';

const BusinessAssetList = ({
  assets = [],
  loading = false,
  onEdit,
  onDeleted,
  onChanged,
  onAdd,
  moduleScope,
  sourceHistoryAsset = null,
  sourceHistoryTransactionId = null,
  onCloseSourceHistory,
}) => {
  const [deletingId, setDeletingId] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [pendingDelete, setPendingDelete] = useState(null);
  const [saleAsset, setSaleAsset] = useState(null);
  const [historyAsset, setHistoryAsset] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const canCreate = hasPermission('business_assets.create');
  const canEdit = hasPermission('business_assets.edit');
  const canDelete = hasPermission('business_assets.delete');

  const filteredAssets = useMemo(() => {
    const query = search.trim().toLowerCase();

    return assets.filter((asset) => {
      const categoryName = typeof asset.categoryId === 'object' ? asset.categoryId?.name || '' : '';

      const matchesSearch =
        !query ||
        String(asset.name || '')
          .toLowerCase()
          .includes(query) ||
        String(categoryName).toLowerCase().includes(query) ||
        String(asset.notes || '')
          .toLowerCase()
          .includes(query);

      const matchesStatus = statusFilter === 'all' || asset.status === statusFilter;

      return matchesSearch && matchesStatus;
    });
  }, [assets, search, statusFilter]);

  const totals = useMemo(() => {
    return filteredAssets.reduce(
      (summary, asset) => {
        summary.items += 1;
        summary.quantity += Number(asset.quantity || 0);
        summary.purchaseValue += Number(
          asset.totalPurchaseValue ?? Number(asset.quantity || 0) * Number(asset.purchaseCost || 0)
        );
        summary.currentValue += Number(
          asset.totalCurrentValue ?? Number(asset.quantity || 0) * Number(asset.currentValue || 0)
        );

        return summary;
      },
      {
        items: 0,
        quantity: 0,
        purchaseValue: 0,
        currentValue: 0,
      }
    );
  }, [filteredAssets]);

  const handleDelete = async (asset) => {
    try {
      setDeletingId(asset._id);

      await deleteBusinessAsset(asset._id, { moduleScope });

      if (onDeleted) {
        onDeleted(asset._id);
      }
      setFeedback({ type: 'success', message: 'Asset removed and accounting reversed successfully.' });
    } catch (error) {
      setFeedback({ type: 'error', message: error.message || t('businessValue.assetDeleteFailed') });
    } finally {
      setDeletingId('');
      setPendingDelete(null);
    }
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
      <div className="flex flex-col gap-2 border-b border-gray-100 p-2.5 sm:flex-row sm:items-center sm:p-3">
        <div className="relative min-w-0 flex-1">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400">
            🔍
          </span>

          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('businessValue.searchAssets')}
            className="
              h-10 w-full rounded-xl border border-gray-200 bg-gray-50
              pl-9 pr-3 text-sm text-gray-800 outline-none transition
              placeholder:text-gray-400
              hover:border-indigo-300 hover:bg-white
              focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-100
            "
          />
        </div>

        <select
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
          className="
            h-10 rounded-xl border border-gray-200 bg-gray-50
            px-3 text-sm font-semibold text-gray-700 outline-none
            hover:border-indigo-300 hover:bg-white
            focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100
            sm:w-[145px]
          "
        >
          <option value="all">{t('businessValue.allAssetStatus')}</option>

          <option value="active">{t('businessValue.assetStatusActive')}</option>

          <option value="sold">{t('businessValue.assetStatusSold')}</option>

          <option value="removed">{t('businessValue.assetStatusRemoved')}</option>
        </select>

        {canCreate && onAdd && (
          <button
            type="button"
            onClick={onAdd}
            className="
              inline-flex h-10 items-center justify-center gap-2
              rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600
              px-4 text-sm font-black text-white shadow-sm transition
              hover:-translate-y-0.5 hover:shadow-md
            "
          >
            <span>＋</span>
            <span>{t('businessValue.addAsset')}</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 border-b border-gray-100 bg-gray-50/70 p-2.5 sm:grid-cols-4 sm:p-3">
        <CompactTotal label={t('businessValue.assetItems')} value={totals.items} icon="🏢" />

        <CompactTotal label={t('businessValue.totalQuantity')} value={totals.quantity} icon="📦" />

        <CompactTotal
          label={t('businessValue.totalPurchaseValue')}
          value={totals.purchaseValue}
          icon="🧾"
          currency
        />

        <CompactTotal
          label={t('businessValue.totalCurrentValue')}
          value={totals.currentValue}
          icon="💎"
          currency
        />
      </div>

      {loading ? (
        <AssetLoading />
      ) : filteredAssets.length === 0 ? (
        <div className="px-4 py-12 text-center">
          <div className="text-4xl">🏢</div>

          <h3 className="mt-3 text-base font-black text-gray-800">
            {search || statusFilter !== 'all'
              ? t('businessValue.noFilteredAssets')
              : t('businessValue.noAssets')}
          </h3>

          <p className="mx-auto mt-1 max-w-md text-sm text-gray-500">
            {search || statusFilter !== 'all'
              ? t('businessValue.changeAssetFilters')
              : t('businessValue.noAssetsDescription')}
          </p>

          {!search && statusFilter === 'all' && canCreate && onAdd && (
            <button
              type="button"
              onClick={onAdd}
              className="
                  mt-4 inline-flex h-10 items-center gap-2 rounded-xl
                  bg-gradient-to-r from-indigo-600 to-blue-600
                  px-4 text-sm font-bold text-white shadow-sm
                "
            >
              ＋ {t('businessValue.addFirstAsset')}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[950px] text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-3 text-left">{t('businessValue.asset')}</th>

                  <th className="px-4 py-3 text-left">{t('businessValue.category')}</th>

                  <th className="px-4 py-3 text-center">{t('common.qty')}</th>

                  <th className="px-4 py-3 text-right">{t('businessValue.purchaseCost')}</th>

                  <th className="px-4 py-3 text-right">{t('businessValue.currentValue')}</th>

                  <th className="px-4 py-3 text-center">{t('businessValue.status')}</th>

                  <th className="px-4 py-3 text-center">{t('common.actions')}</th>
                </tr>
              </thead>

              <tbody>
                {filteredAssets.map((asset) => {
                  const busy = deletingId === asset._id;

                  const categoryName =
                    typeof asset.categoryId === 'object' ? asset.categoryId?.name || '-' : '-';

                  const totalPurchaseValue =
                    asset.totalPurchaseValue ??
                    Number(asset.quantity || 0) * Number(asset.purchaseCost || 0);

                  const totalCurrentValue =
                    asset.totalCurrentValue ??
                    Number(asset.quantity || 0) * Number(asset.currentValue || 0);

                  return (
                    <tr
                      key={asset._id}
                      className="border-t border-gray-100 transition hover:bg-indigo-50/30"
                    >
                      <td className="px-4 py-3">
                        <div className="font-bold text-gray-800">{asset.name}</div>

                        <div className="mt-1 max-w-[260px] truncate text-xs text-gray-400">
                          {asset.notes || t('businessValue.noAssetNotes')}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-gray-600">{categoryName}</td>

                      <td className="px-4 py-3 text-center font-bold text-gray-700">
                        {Number(asset.quantity || 0).toLocaleString()}
                      </td>

                      <td className="px-4 py-3 text-right">
                        <div className="font-semibold text-gray-700">
                          {formatAssetAmount(totalPurchaseValue)}
                        </div>

                        <div className="text-xs text-gray-400">
                          {formatAssetAmount(asset.purchaseCost)}
                          {' / '}
                          {t('businessValue.unit')}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right">
                        <div className="font-black text-emerald-700">
                          {formatAssetAmount(totalCurrentValue)}
                        </div>

                        <div className="text-xs text-gray-400">
                          {formatAssetAmount(asset.currentValue)}
                          {' / '}
                          {t('businessValue.unit')}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-center">
                        <StatusBadge status={asset.status} />
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex justify-center gap-2">
                          {canEdit && onEdit && (
                            <button
                              type="button"
                              onClick={() => onEdit(asset)}
                              disabled={busy}
                              title={t('common.edit')}
                              className="
                                flex h-8 w-8 items-center justify-center
                                rounded-lg border border-amber-200 bg-amber-50
                                text-sm text-amber-700 transition
                                hover:bg-amber-100 disabled:opacity-50
                              "
                            >
                              ✎
                            </button>
                          )}

                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setPendingDelete(asset)}
                              disabled={busy}
                              title={t('common.delete')}
                              className="
                                flex h-8 w-8 items-center justify-center
                                rounded-lg border border-red-200 bg-red-50
                                text-sm text-red-600 transition
                                hover:bg-red-100 disabled:opacity-50
                              "
                            >
                              {busy ? (
                                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-red-300 border-t-red-600" />
                              ) : (
                                '✕'
                              )}
                            </button>
                          )}

                          {canEdit && asset.status === 'active' && Number(asset.quantity) > 0 && (
                            <button type="button" onClick={() => setSaleAsset(asset)} title={t('businessValue.sellAsset')} className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-sm text-emerald-700 transition hover:bg-emerald-100">$</button>
                          )}

                          <button type="button" onClick={() => setHistoryAsset(asset)} title={t('businessValue.assetHistory')} className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-sm text-blue-700 transition hover:bg-blue-100">↺</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 gap-2.5 p-2.5 md:hidden">
            {filteredAssets.map((asset) => (
              <MobileAssetCard
                key={asset._id}
                asset={asset}
                deleting={deletingId === asset._id}
                canEdit={canEdit}
                canDelete={canDelete}
                onEdit={onEdit}
                onDelete={handleDelete}
                onSell={setSaleAsset}
                onHistory={setHistoryAsset}
                requestDelete={setPendingDelete}
              />
            ))}
          </div>
        </>
      )}
      {pendingDelete && (
        <ConfirmDialog title={t('common.delete')} message={`${t('businessValue.deleteAssetConfirm')} "${pendingDelete.name}"?`} busy={deletingId === pendingDelete._id} onCancel={() => setPendingDelete(null)} onConfirm={() => handleDelete(pendingDelete)} />
      )}
      {saleAsset && (
        <AssetSaleModal asset={saleAsset} moduleScope={moduleScope} onClose={() => setSaleAsset(null)} onSaved={async () => { setSaleAsset(null); setFeedback({ type: 'success', message: 'Asset sale recorded successfully.' }); if (onChanged) await onChanged(); }} />
      )}
      {(historyAsset || sourceHistoryAsset) && (
        <AssetHistoryModal asset={historyAsset || sourceHistoryAsset} sourceTransactionId={historyAsset ? null : sourceHistoryTransactionId} moduleScope={moduleScope} canReverse={canDelete} onClose={() => { setHistoryAsset(null); if (sourceHistoryAsset) onCloseSourceHistory?.(); }} onChanged={onChanged} />
      )}
      {feedback && <FeedbackDialog {...feedback} onClose={() => setFeedback(null)} />}
    </section>
  );
};

const MobileAssetCard = ({ asset, deleting, canEdit, canDelete, onEdit, onSell, onHistory, requestDelete }) => {
  const categoryName = typeof asset.categoryId === 'object' ? asset.categoryId?.name || '-' : '-';

  const totalPurchaseValue =
    asset.totalPurchaseValue ?? Number(asset.quantity || 0) * Number(asset.purchaseCost || 0);

  const totalCurrentValue =
    asset.totalCurrentValue ?? Number(asset.quantity || 0) * Number(asset.currentValue || 0);

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate font-black text-gray-800">{asset.name}</div>

          <div className="mt-1 truncate text-xs text-gray-500">
            {categoryName} • {Number(asset.quantity || 0).toLocaleString()}{' '}
            {t('businessValue.units')}
          </div>
        </div>

        <StatusBadge status={asset.status} />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <MobileValue
          label={t('businessValue.purchaseValue')}
          value={totalPurchaseValue}
          className="bg-slate-50 text-slate-700"
        />

        <MobileValue
          label={t('businessValue.currentValue')}
          value={totalCurrentValue}
          className="bg-emerald-50 text-emerald-700"
        />
      </div>

      {(canEdit || canDelete) && (
        <div className="mt-3 flex justify-end gap-2 border-t border-gray-100 pt-2">
          {canEdit && onEdit && (
            <button
              type="button"
              onClick={() => onEdit(asset)}
              disabled={deleting}
              className="h-8 rounded-lg bg-amber-50 px-3 text-xs font-bold text-amber-700"
            >
              ✎ {t('common.edit')}
            </button>
          )}

          {canEdit && asset.status === 'active' && Number(asset.quantity) > 0 && (
            <button type="button" onClick={() => onSell(asset)} className="h-8 rounded-lg bg-emerald-50 px-3 text-xs font-bold text-emerald-700">$ {t('businessValue.sellAsset')}</button>
          )}

          <button type="button" onClick={() => onHistory(asset)} className="h-8 rounded-lg bg-blue-50 px-3 text-xs font-bold text-blue-700">↺ {t('businessValue.history')}</button>

          {canDelete && (
            <button
              type="button"
              onClick={() => requestDelete(asset)}
              disabled={deleting}
              className="h-8 rounded-lg bg-red-50 px-3 text-xs font-bold text-red-600 disabled:opacity-50"
            >
              {deleting ? t('businessValue.deleting') : `✕ ${t('common.delete')}`}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

const AssetSaleModal = ({ asset, moduleScope, onClose, onSaved }) => {
  const [form, setForm] = useState({ quantity: 1, unitAmount: asset.currentValue || asset.purchaseCost || 0, transactionDate: new Date().toISOString().slice(0, 10), paymentMethod: '', paymentAccountId: '', counterpartyType: '', counterpartyId: '', notes: '', idempotencyKey: `asset-sale-${asset._id}-${Date.now()}-${Math.random().toString(36).slice(2)}` });
  const [options, setOptions] = useState({ accounts: [], counterparties: [] });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  React.useEffect(() => {
    fetchBusinessAssetOptions({ moduleScope }).then(setOptions).catch((err) => setError(err.message));
  }, [moduleScope]);

  const total = Number(form.quantity || 0) * Number(form.unitAmount || 0);
  const carrying = Number(form.quantity || 0) * Number(asset.purchaseCost || 0);
  const gainLoss = total - carrying;
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event) => {
    event.preventDefault();
    if (Number(form.quantity) <= 0 || Number(form.quantity) > Number(asset.quantity)) return setError('Sale quantity exceeds available quantity.');
    if (!form.paymentMethod) return setError('Sale payment method is required.');
    if (form.paymentMethod === 'credit' && !form.counterpartyId) return setError('Customer or party is required.');
    if (form.paymentMethod !== 'credit' && !form.paymentAccountId) return setError('Cash or bank account is required.');
    try { setSaving(true); await sellBusinessAsset(asset._id, form, { moduleScope }); await onSaved(); }
    catch (err) { setError(err.message); } finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/55 p-0 sm:items-center sm:p-4">
      <form onSubmit={submit} className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between bg-gradient-to-r from-emerald-700 to-teal-600 px-5 py-4 text-white"><div><h2 className="text-lg font-black">Sell Asset</h2><p className="text-xs text-white/80">{asset.name} · Available {asset.quantity}</p></div><button type="button" onClick={onClose} disabled={saving}>✕</button></div>
        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
          <label className="text-xs font-bold text-gray-600">Quantity to sell<input type="number" min="0.01" max={asset.quantity} step="0.01" value={form.quantity} onChange={(e) => set('quantity', e.target.value)} className={modalInput} /></label>
          <label className="text-xs font-bold text-gray-600">Selling price per unit<input type="number" min="0" step="0.01" value={form.unitAmount} onChange={(e) => set('unitAmount', e.target.value)} className={modalInput} /></label>
          <label className="text-xs font-bold text-gray-600">Sale date<input type="date" value={form.transactionDate} onChange={(e) => set('transactionDate', e.target.value)} className={modalInput} /></label>
          <label className="text-xs font-bold text-gray-600">Sale type<select value={form.paymentMethod} onChange={(e) => setForm((current) => ({ ...current, paymentMethod: e.target.value, paymentAccountId: '', counterpartyId: '', counterpartyType: '' }))} className={modalInput}><option value="">Select</option><option value="cash">Cash Sale</option><option value="bank">Bank Sale</option><option value="credit">Credit Sale</option></select></label>
          {form.paymentMethod && form.paymentMethod !== 'credit' && <label className="text-xs font-bold text-gray-600 sm:col-span-2">Receipt account<select value={form.paymentAccountId} onChange={(e) => set('paymentAccountId', e.target.value)} className={modalInput}><option value="">Select Account</option>{options.accounts.filter((a) => form.paymentMethod === 'cash' ? a.category === 'cash' : ['bank', 'online', 'cheque'].includes(a.category)).map((a) => <option key={a._id} value={a._id}>{a.name}</option>)}</select></label>}
          {form.paymentMethod === 'credit' && <label className="text-xs font-bold text-gray-600 sm:col-span-2">Customer / Party<select value={`${form.counterpartyType}:${form.counterpartyId}`} onChange={(e) => { const [counterpartyType, counterpartyId] = e.target.value.split(':'); setForm((current) => ({ ...current, counterpartyType, counterpartyId })); }} className={modalInput}><option value=":">Select Customer / Party</option>{options.counterparties.filter((row) => ['customer', 'party', 'weaving_party'].includes(row.type)).map((row) => <option key={`${row.type}:${row._id}`} value={`${row.type}:${row._id}`}>{row.name} ({row.type.replace('_', ' ')})</option>)}</select></label>}
          <textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Notes" maxLength={500} className={`${modalInput} h-20 resize-none sm:col-span-2`} />
          <div className="grid grid-cols-3 gap-2 sm:col-span-2"><SaleValue label="Carrying Value" value={carrying} /><SaleValue label="Sale Total" value={total} /><SaleValue label={gainLoss >= 0 ? 'Profit' : 'Loss'} value={Math.abs(gainLoss)} tone={gainLoss >= 0 ? 'green' : 'red'} /></div>
        </div>
        <div className="flex justify-end gap-2 border-t p-4"><button type="button" onClick={onClose} disabled={saving} className="h-10 rounded-xl border px-4 font-bold">Cancel</button><button type="submit" disabled={saving} className="h-10 rounded-xl bg-emerald-600 px-5 font-bold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Confirm Sale'}</button></div>
      </form>
      {error && <FeedbackDialog type="error" message={error} onClose={() => setError('')} />}
    </div>
  );
};

const AssetHistoryModal = ({ asset, sourceTransactionId, moduleScope, canReverse, onClose, onChanged }) => {
  const [rows, setRows] = useState([]); const [loading, setLoading] = useState(true); const [pending, setPending] = useState(null); const [error, setError] = useState(''); const [success, setSuccess] = useState('');
  const load = React.useCallback(() => { setLoading(true); fetchBusinessAssetHistory(asset._id, { moduleScope }).then((result) => setRows((result.transactions || []).filter(row => !sourceTransactionId || String(row._id) === String(sourceTransactionId)))).catch((err) => setError(err.message)).finally(() => setLoading(false)); }, [asset._id, moduleScope, sourceTransactionId]);
  React.useEffect(load, [load]);
  const reverse = async () => { try { await reverseBusinessAssetSale(asset._id, pending._id, { moduleScope }); setPending(null); load(); setSuccess('Asset sale reversed successfully.'); if (onChanged) await onChanged(); } catch (err) { setPending(null); setError(err.message); } };
  return <div className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/55 sm:items-center sm:p-4"><div className="max-h-[90vh] w-full max-w-3xl overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"><div className="flex items-center justify-between bg-blue-700 px-5 py-4 text-white"><div><h2 className="font-black">{t('businessValue.assetHistory')}</h2><p className="text-xs text-white/75">{asset.name}</p></div><button type="button" onClick={onClose}>✕</button></div><div className="max-h-[65vh] overflow-auto p-3">{loading ? <p className="p-6 text-center">Loading…</p> : rows.length === 0 ? <p className="p-6 text-center text-gray-500">No transaction history.</p> : rows.map((row) => <div key={row._id} className="mb-2 grid grid-cols-[1fr_auto] gap-3 rounded-xl border p-3"><div><div className="font-bold capitalize">{row.transactionType} · {row.status}</div><div className="text-xs text-gray-500">{new Date(row.transactionDate).toLocaleDateString()} · Qty {row.quantity} · Remaining {row.remainingQuantity}</div><div className="mt-1 text-sm">Amount {formatAssetAmount(row.totalAmount)} · Carrying {formatAssetAmount(row.carryingValue)} {row.transactionType === 'sale' && `· ${row.gainLoss >= 0 ? 'Profit' : 'Loss'} ${formatAssetAmount(Math.abs(row.gainLoss))}`}</div></div>{canReverse && row.transactionType === 'sale' && row.status === 'active' && <button type="button" onClick={() => setPending(row)} className="h-8 rounded-lg bg-red-50 px-3 text-xs font-bold text-red-600">{t('businessValue.reverse')}</button>}</div>)}</div></div>{pending && <ConfirmDialog title="Reverse Sale" message="Reverse this exact asset sale and its accounting entry?" onCancel={() => setPending(null)} onConfirm={reverse} />}{error && <FeedbackDialog type="error" message={error} onClose={() => setError('')} />}{success && <FeedbackDialog type="success" message={success} onClose={() => setSuccess('')} />}</div>;
};

const ConfirmDialog = ({ title, message, busy, onCancel, onConfirm }) => <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-4"><div className="w-full max-w-sm rounded-2xl bg-white p-5 text-center shadow-2xl"><h3 className="text-lg font-black text-gray-900">{title}</h3><p className="mt-2 text-sm text-gray-600">{message}</p><div className="mt-5 flex justify-center gap-2"><button type="button" onClick={onCancel} disabled={busy} className="h-10 rounded-xl border px-5 font-bold">Cancel</button><button type="button" onClick={onConfirm} disabled={busy} className="h-10 rounded-xl bg-red-600 px-5 font-bold text-white disabled:opacity-50">{busy ? 'Please wait…' : 'Confirm'}</button></div></div></div>;
const FeedbackDialog = ({ type, message, onClose }) => <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/55 p-4"><div className="w-full max-w-sm rounded-2xl bg-white p-5 text-center shadow-2xl"><div className={`mx-auto flex h-12 w-12 items-center justify-center rounded-full text-2xl font-black ${type === 'success' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>{type === 'success' ? '✓' : '!'}</div><p className="mt-3 text-sm font-semibold text-gray-700">{message}</p><button type="button" onClick={onClose} className="mt-4 h-10 rounded-xl bg-blue-700 px-6 text-sm font-bold text-white">OK</button></div></div>;
const SaleValue = ({ label, value, tone = 'blue' }) => <div className={`rounded-xl p-2 text-center ${tone === 'green' ? 'bg-emerald-50 text-emerald-700' : tone === 'red' ? 'bg-red-50 text-red-700' : 'bg-blue-50 text-blue-700'}`}><div className="text-[10px] font-bold">{label}</div><div className="truncate text-sm font-black">{formatAssetAmount(value)}</div></div>;
const modalInput = 'mt-1 h-10 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 text-sm font-medium outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100';

const MobileValue = ({ label, value, className }) => {
  return (
    <div className={`rounded-xl p-2.5 ${className}`}>
      <div className="truncate text-[10px] font-semibold opacity-70">{label}</div>

      <div className="mt-1 truncate text-sm font-black">
        {formatAssetAmount(value)}
      </div>
    </div>
  );
};

const StatusBadge = ({ status }) => {
  const styles = {
    active: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    sold: 'border-blue-200 bg-blue-50 text-blue-700',
    removed: 'border-gray-200 bg-gray-100 text-gray-600',
  };

  const labels = {
    active: t('businessValue.assetStatusActive'),
    sold: t('businessValue.assetStatusSold'),
    removed: t('businessValue.assetStatusRemoved'),
  };

  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full border px-2 py-1 text-[10px] font-black ${
        styles[status] || styles.removed
      }`}
    >
      {labels[status] || status}
    </span>
  );
};

const CompactTotal = ({ label, value, icon, currency = false }) => {
  return (
    <div className="min-w-0 rounded-xl border border-gray-100 bg-white px-3 py-2 shadow-sm">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold text-gray-500">
        <span>{icon}</span>
        <span className="truncate">{label}</span>
      </div>

      <div className="mt-1 truncate text-sm font-black text-gray-800">
        {currency ? formatAssetAmount(value) : Number(value || 0).toLocaleString()}
      </div>
    </div>
  );
};

const AssetLoading = () => {
  return (
    <div className="space-y-2 p-3">
      {new Array(5).fill(null).map((_, index) => (
        <div key={index} className="h-16 animate-pulse rounded-xl bg-gray-100" />
      ))}
    </div>
  );
};

export default BusinessAssetList;
