import React, { useEffect, useMemo, useState } from 'react';

import { t } from '../../i18n/i18n';

import {
  createBusinessAsset,
  updateBusinessAsset,
  getEmptyBusinessAsset,
  calculateAssetPurchaseValue,
  calculateAssetCurrentValue,
  formatAssetAmount,
  fetchBusinessAssetOptions,
} from '../../services/businessAssetService';

const BusinessAssetForm = ({
  isOpen,
  asset = null,
  categories = [],
  titles = [],
  onClose,
  onSaved,
  onManageCategories,
  moduleScope,
}) => {
  const [formData, setFormData] = useState(getEmptyBusinessAsset());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [options, setOptions] = useState({ accounts: [], counterparties: [] });

  const isEditing = Boolean(asset?._id);

  useEffect(() => {
    if (!isOpen) return;

    if (asset) {
      setFormData({
        categoryId:
          typeof asset.categoryId === 'object'
            ? asset.categoryId?._id || ''
            : asset.categoryId || '',
        name: asset.name || '',
        quantity: asset.quantity ?? 1,
        purchaseCost: asset.purchaseCost ?? 0,
        currentValue: asset.currentValue ?? 0,
        purchaseDate: asset.purchaseDate
          ? new Date(asset.purchaseDate).toISOString().slice(0, 10)
          : '',
        notes: asset.notes || '',
        status: asset.status || 'active',
        entryType: asset.entryType || 'existing',
        paymentMethod: '',
        paymentAccountId: '',
        counterpartyType: '',
        counterpartyId: '',
      });
    } else {
      setFormData(getEmptyBusinessAsset());
    }

    setError('');
    setSuccess('');
    fetchBusinessAssetOptions({ moduleScope })
      .then((result) => setOptions(result))
      .catch((err) => setError(err.message));
  }, [asset, isOpen, moduleScope]);

  const purchaseValue = useMemo(() => calculateAssetPurchaseValue(formData), [formData]);

  const currentValue = useMemo(() => calculateAssetCurrentValue(formData), [formData]);

  const handleChange = (field, value) => {
    setFormData((current) => ({
      ...current,
      [field]: value,
      ...(field === 'purchaseCost' && current.entryType === 'new_purchase'
        ? { currentValue: value }
        : {}),
    }));
  };

  const handleTitleChange = (event) => {
    handleChange('name', event.target.value);
  };

  const validateForm = () => {
    if (!String(formData.name || '').trim()) {
      return t('businessValue.assetNameRequired');
    }

    if (!formData.categoryId) {
      return t('businessValue.assetCategoryRequired');
    }

    if (Number(formData.quantity) <= 0) {
      return t('businessValue.assetQuantityInvalid');
    }

    if (Number(formData.purchaseCost) < 0) {
      return t('businessValue.assetPurchaseCostInvalid');
    }

    if (Number(formData.currentValue) < 0) {
      return t('businessValue.assetCurrentValueInvalid');
    }

    if (formData.entryType === 'new_purchase') {
      if (!['cash', 'bank', 'credit'].includes(formData.paymentMethod)) {
        return 'Purchase payment method is required.';
      }
      if (formData.paymentMethod === 'credit' && !formData.counterpartyId) {
        return 'Supplier, vendor or party is required.';
      }
      if (formData.paymentMethod !== 'credit' && !formData.paymentAccountId) {
        return 'Cash or bank account is required.';
      }
    }

    return '';
  };

  const handleSubmit = async (event) => {
    event.preventDefault();

    const validationError = validateForm();

    if (validationError) {
      setError(validationError);
      return;
    }

    try {
      setSaving(true);
      setError('');

      const result = isEditing
        ? await updateBusinessAsset(asset._id, formData, { moduleScope })
        : await createBusinessAsset(formData, { moduleScope });

      if (onSaved) {
        onSaved(result.asset);
      }
      setSuccess(result.message || (isEditing ? 'Asset updated successfully.' : 'Asset created successfully.'));
    } catch (err) {
      setError(
        err.message ||
          (isEditing ? t('businessValue.assetUpdateFailed') : t('businessValue.assetCreateFailed'))
      );
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-950/50 backdrop-blur-sm sm:items-center sm:p-4">
      <div
        className="
          flex max-h-[94vh] w-full flex-col overflow-hidden
          rounded-t-3xl border border-white/20 bg-white shadow-2xl
          sm:max-w-3xl sm:rounded-3xl
        "
      >
        <div className="relative overflow-hidden bg-gradient-to-r from-indigo-700 via-blue-700 to-cyan-600 px-4 py-4 text-white sm:px-5">
          <div className="absolute -right-8 -top-12 h-32 w-32 rounded-full bg-white/10" />
          <div className="absolute -bottom-14 left-16 h-28 w-28 rounded-full bg-cyan-200/10" />

          <div className="relative flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white/20 text-xl shadow-sm backdrop-blur">
                🏢
              </div>

              <div className="min-w-0">
                <h2 className="truncate text-lg font-black sm:text-xl">
                  {isEditing ? t('businessValue.editAsset') : t('businessValue.addAsset')}
                </h2>

                <p className="mt-0.5 truncate text-xs text-white/75">
                  {t('businessValue.assetFormDescription')}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15 text-lg hover:bg-white/25 disabled:opacity-50"
            >
              ✕
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 overflow-y-auto p-3 sm:p-5">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {!isEditing && (
                <select
                  value={formData.entryType}
                  onChange={(event) =>
                    setFormData((current) => ({
                      ...current,
                      entryType: event.target.value,
                      ...(event.target.value === 'new_purchase'
                        ? { currentValue: current.purchaseCost }
                        : {}),
                    }))
                  }
                  disabled={saving}
                  className={`${inputClass} sm:col-span-2`}
                  aria-label={t('businessValue.entryType')}
                >
                  <option value="existing">{t('businessValue.existingAsset')}</option>
                  <option value="new_purchase">{t('businessValue.newPurchase')}</option>
                </select>
              )}
              <div className="sm:col-span-2">
                <input
                  list="business-asset-titles"
                  type="text"
                  value={formData.name}
                  onChange={handleTitleChange}
                  placeholder={t('businessValue.assetNamePlaceholder')}
                  disabled={saving}
                  maxLength={120}
                  className={inputClass}
                  autoFocus
                />

                <datalist id="business-asset-titles">
                  {titles.map((title) => (
                    <option key={title} value={title} />
                  ))}
                </datalist>
              </div>

              <div className="flex gap-2">
                <select
                  value={formData.categoryId}
                  onChange={(event) => handleChange('categoryId', event.target.value)}
                  disabled={saving}
                  className={`${inputClass} min-w-0 flex-1`}
                >
                  <option value="">{t('businessValue.selectAssetCategory')}</option>

                  {categories.map((category) => (
                    <option key={category._id} value={category._id}>
                      {category.name}
                    </option>
                  ))}
                </select>

                {onManageCategories && (
                  <button
                    type="button"
                    onClick={onManageCategories}
                    disabled={saving}
                    title={t('businessValue.manageAssetCategories')}
                    className="
                      flex h-10 w-10 shrink-0 items-center justify-center
                      rounded-xl border border-indigo-200 bg-indigo-50
                      font-bold text-indigo-700 transition hover:bg-indigo-100
                      disabled:opacity-50
                    "
                  >
                    ⚙
                  </button>
                )}
              </div>

              <input
                type="number"
                min="0.01"
                step="0.01"
                value={formData.quantity}
                onChange={(event) => handleChange('quantity', event.target.value)}
                placeholder={t('businessValue.quantityPlaceholder')}
                disabled={saving}
                className={inputClass}
              />

              {!isEditing && formData.entryType === 'new_purchase' && (
                <>
                  <select
                    value={formData.paymentMethod}
                    onChange={(event) =>
                      setFormData((current) => ({
                        ...current,
                        paymentMethod: event.target.value,
                        paymentAccountId: '',
                        counterpartyId: '',
                        counterpartyType: '',
                      }))
                    }
                    disabled={saving}
                    className={inputClass}
                    aria-label={t('businessValue.paymentMethod')}
                  >
                    <option value="">{t('businessValue.paymentMethod')}</option>
                    <option value="cash">{t('businessValue.cashPurchase')}</option>
                    <option value="bank">{t('businessValue.bankPurchase')}</option>
                    <option value="credit">{t('businessValue.creditPurchase')}</option>
                  </select>

                  {formData.paymentMethod && formData.paymentMethod !== 'credit' && (
                    <select
                      value={formData.paymentAccountId}
                      onChange={(event) => handleChange('paymentAccountId', event.target.value)}
                      disabled={saving}
                      className={inputClass}
                      aria-label="Payment Account"
                    >
                      <option value="">{t('businessValue.selectAccount')}</option>
                      {options.accounts
                        .filter((account) =>
                          formData.paymentMethod === 'cash'
                            ? account.category === 'cash'
                            : ['bank', 'online', 'cheque'].includes(account.category)
                        )
                        .map((account) => (
                          <option key={account._id} value={account._id}>{account.name}</option>
                        ))}
                    </select>
                  )}

                  {formData.paymentMethod === 'credit' && (
                    <select
                      value={`${formData.counterpartyType}:${formData.counterpartyId}`}
                      onChange={(event) => {
                        const [counterpartyType, counterpartyId] = event.target.value.split(':');
                        setFormData((current) => ({ ...current, counterpartyType, counterpartyId }));
                      }}
                      disabled={saving}
                      className={inputClass}
                      aria-label="Supplier Vendor or Party"
                    >
                      <option value=":">{t('businessValue.selectCounterparty')}</option>
                      {options.counterparties
                        .filter((row) => ['supplier', 'party', 'weaving_party'].includes(row.type))
                        .map((row) => (
                          <option key={`${row.type}:${row._id}`} value={`${row.type}:${row._id}`}>
                            {row.name} ({row.type.replace('_', ' ')})
                          </option>
                        ))}
                    </select>
                  )}
                </>
              )}

              <input
                type="date"
                value={formData.purchaseDate}
                onChange={(event) => handleChange('purchaseDate', event.target.value)}
                disabled={saving}
                title={t('businessValue.purchaseDate')}
                className={inputClass}
              />

              <div className="relative">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={formData.purchaseCost}
                  onChange={(event) => handleChange('purchaseCost', event.target.value)}
                  placeholder={t('businessValue.purchaseCostPlaceholder')}
                  disabled={saving}
                  className={inputClass}
                />
              </div>

              <div className="relative">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={formData.currentValue}
                  onChange={(event) => handleChange('currentValue', event.target.value)}
                  placeholder={t('businessValue.currentValuePlaceholder')}
                  disabled={saving}
                  className={inputClass}
                />
              </div>

              <textarea
                value={formData.notes}
                onChange={(event) => handleChange('notes', event.target.value)}
                placeholder={t('businessValue.assetNotesPlaceholder')}
                disabled={saving}
                maxLength={500}
                rows={2}
                className={`${inputClass} resize-none sm:col-span-2`}
              />
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <ValuePreview
                title={t('businessValue.totalPurchaseValue')}
                value={purchaseValue}
                icon="🧾"
                className="from-slate-700 to-slate-900"
              />

              <ValuePreview
                title={t('businessValue.totalCurrentValue')}
                value={currentValue}
                icon="💎"
                className="from-emerald-600 to-teal-600"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-gray-100 bg-white px-3 py-3 sm:px-5">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="
                h-10 rounded-xl border border-gray-200 bg-white px-4
                text-sm font-bold text-gray-600 transition hover:bg-gray-50
                disabled:opacity-50
              "
            >
              {t('common.cancel')}
            </button>

            <button
              type="submit"
              disabled={saving}
              className="
                inline-flex h-10 min-w-[130px] items-center justify-center gap-2
                rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600
                px-5 text-sm font-black text-white shadow-md transition
                hover:-translate-y-0.5 hover:shadow-lg
                disabled:cursor-not-allowed disabled:opacity-50
                disabled:hover:translate-y-0
              "
            >
              {saving && (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              )}

              {saving ? t('common.saving') : isEditing ? t('common.update') : t('common.save')}
            </button>
          </div>
        </form>
      </div>
      {error && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 text-center shadow-2xl">
            <div className="text-3xl text-red-600">!</div>
            <p className="mt-3 text-sm font-semibold text-gray-700">{error}</p>
            <button type="button" onClick={() => setError('')} className="mt-4 h-10 rounded-xl bg-red-600 px-6 text-sm font-bold text-white">OK</button>
          </div>
        </div>
      )}
      {success && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 text-center shadow-2xl">
            <div className="text-3xl text-emerald-600">✓</div>
            <p className="mt-3 text-sm font-semibold text-gray-700">{success}</p>
            <button type="button" onClick={() => { setSuccess(''); onClose(); }} className="mt-4 h-10 rounded-xl bg-emerald-600 px-6 text-sm font-bold text-white">OK</button>
          </div>
        </div>
      )}
    </div>
  );
};

const ValuePreview = ({ title, value, icon, className }) => {
  return (
    <div className={`rounded-xl bg-gradient-to-br ${className} p-3 text-white shadow-sm`}>
      <div className="flex items-center gap-2 text-[11px] font-medium text-white/75">
        <span>{icon}</span>
        <span className="truncate">{title}</span>
      </div>

      <div className="mt-1 truncate text-sm font-black sm:text-base">
        {formatAssetAmount(value)}
      </div>
    </div>
  );
};

const inputClass = `
  h-10 w-full rounded-xl border border-gray-200 bg-gray-50
  px-3 text-sm font-medium text-gray-800 outline-none transition
  placeholder:text-gray-400
  hover:border-indigo-300 hover:bg-white
  focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-100
  disabled:cursor-not-allowed disabled:opacity-60
`;

export default BusinessAssetForm;
