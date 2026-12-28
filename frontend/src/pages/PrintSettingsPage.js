import useBillBook from '../hooks/useBillBook';
import BillNumberMode from '../components/BillNumberMode';
import { useTradingLocal } from '../offline/tradingData';
import React, { useEffect, useState, useCallback } from 'react';
import { getPrintSettings, updatePrintSettings } from '../services/printSettingService';
import { resetPrintSettings } from '../services/printSettingService';
import { removePrintLogo, uploadPrintLogo } from '../services/printSettingService';
import { t } from '../i18n/i18n';
const API = process.env.REACT_APP_API_BASE_URL;

const DOCUMENT_TYPES = [
  { label: 'Sales Invoice', value: 'sales' },
  { label: 'Sale Return', value: 'saleReturn' },
  { label: 'Purchase Invoice', value: 'purchase' },
  { label: 'Purchase Return', value: 'purchaseReturn' },
  { label: 'Travel Invoice', value: 'travelInvoice' },
];

const visibilityFields = [
  'showHeader', 'showFooter', 'showDescription', 'showUOM', 'showPaid', 'showStatus',
  'showPaymentType', 'showBalance', 'showNetTotal', 'showCustomerTotalBalance', 'showStamp', 'showBy',
];

const PrintSettingsPage = () => {
  const bookAccess = useBillBook(!useTradingLocal());
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedType, setSelectedType] = useState('sales');
  const [previewHtml, setPreviewHtml] = useState('');
  const [logoLoading, setLogoLoading] = useState(false);

  useEffect(() => {
    fetchSettings();
  }, []);

  const fetchSettings = async () => {
    try {
      const data = await getPrintSettings();
      const defaultVisibility = {
        showHeader: true,
        showFooter: true,
        showDescription: false,
        showUOM: false,
        showPaid: true,
        showStatus: true,
        showPaymentType: true,
        showBalance: true,
        showNetTotal: true,
        showCustomerTotalBalance: true,
        showStamp: true,
        showBy: true,
      };

      Object.keys(data).forEach((docType) => {
        if (data[docType]?.settings) {
          data[docType].settings = {
            ...defaultVisibility,
            ...data[docType].settings,
          };
        }
      });

      setSettings(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const generatePreview = useCallback(async () => {
    try {
      if (!settings) return;

      const token = localStorage.getItem('token');

      const res = await fetch(`${API}/api/print/preview-settings-html`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          type: selectedType,
          settings: {
            header: settings[selectedType].header,
            settings: settings[selectedType].settings,
            layout: settings[selectedType].layout,
          },
        }),
      });

      const html = await res.text();
      setPreviewHtml(html);
    } catch (err) {
      console.error(t('alerts.previewGenerateError'), err);
    }
  }, [settings, selectedType]);

  useEffect(() => {
    generatePreview();
  }, [generatePreview]);

  const currentDoc = settings?.[selectedType];

  /* ================= HEADER CHANGE ================= */
  const handleHeaderChange = (field, value) => {
    setSettings((prev) => ({
      ...prev,
      [selectedType]: {
        ...prev[selectedType],
        header: {
          ...prev[selectedType].header,
          [field]: value,
        },
      },
    }));
  };

  /* ================= CHECKBOX ================= */
  const handleCheckbox = (field) => {
    setSettings((prev) => ({
      ...prev,
      [selectedType]: {
        ...prev[selectedType],
        settings: {
          ...prev[selectedType].settings,
          [field]: !prev[selectedType].settings[field],
        },
      },
    }));
  };

  /* ================= LAYOUT CHANGE ================= */
  const handleLayoutChange = (field, value) => {
    setSettings((prev) => ({
      ...prev,
      [selectedType]: {
        ...prev[selectedType],
        layout: {
          ...prev[selectedType].layout,
          [field]: value,
        },
      },
    }));
  };

  /* ================= SAVE ================= */
  const handleSave = async () => {
    try {
      await updatePrintSettings(selectedType, {
        header: settings[selectedType].header,
        settings: settings[selectedType].settings,
        layout: settings[selectedType].layout,
      });

      alert(t('alerts.printSettingsUpdated'));
    } catch (err) {
      alert(t('alerts.printSettingsUpdateFailed'));
    }
  };

  const replaceCurrentDocument = (documentSetting) => {
    setSettings((previous) => ({
      ...previous,
      [selectedType]: documentSetting,
    }));
  };

  const handleLogoUpload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || logoLoading) return;

    try {
      setLogoLoading(true);
      replaceCurrentDocument(await uploadPrintLogo(selectedType, file));
    } catch (error) {
      alert(error?.response?.data?.msg || t('print.logoUploadFailed'));
    } finally {
      setLogoLoading(false);
    }
  };

  const handleLogoRemove = async () => {
    if (logoLoading) return;
    try {
      setLogoLoading(true);
      replaceCurrentDocument(await removePrintLogo(selectedType));
    } catch (error) {
      alert(error?.response?.data?.msg || t('print.logoRemoveFailed'));
    } finally {
      setLogoLoading(false);
    }
  };

  /* ================= RESET ================= */
  const handleReset = async () => {
    const confirmReset = window.confirm(t('alerts.printResetConfirm'));

    if (!confirmReset) return;

    try {
      const resetData = await resetPrintSettings(selectedType);

      setSettings((prev) => ({
        ...prev,
        [selectedType]: resetData,
      }));

      alert(t('alerts.printResetSuccess'));
    } catch (err) {
      alert(t('alerts.printResetFailed'));
    }
  };

  if (loading || !settings) return <div className="p-6">{t('common.loading')}</div>;

  return (
    <div className="flex gap-6 p-6">
      {/* ================= LEFT PANEL ================= */}
      <div className="w-1/2 space-y-6">
        <h2 className="text-xl font-semibold">{t('print.salesSettings')}</h2>

        {/* Document Selector */}
        <div className="card space-y-3">
          <label className="font-semibold">{t('print.selectDocument')}</label>
          <select
            value={selectedType}
            onChange={(e) => setSelectedType(e.target.value)}
            className="input w-full"
          >
            {DOCUMENT_TYPES.map((doc) => (
              <option key={doc.value} value={doc.value}>
                {doc.label}
              </option>
            ))}
          </select>
        </div>

        {/* Header Settings */}
        <div className="card space-y-3">
          <h3 className="font-semibold">{t('print.header')}</h3>

          <input
            className="input w-full"
            placeholder={t('print.companyName')}
            value={currentDoc.header.companyName}
            onChange={(e) => handleHeaderChange('companyName', e.target.value)}
          />

          <input
            className="input w-full"
            placeholder={t('print.companyAddress')}
            value={currentDoc.header.address}
            onChange={(e) => handleHeaderChange('address', e.target.value)}
          />

          <input
            className="input w-full"
            placeholder={t('print.companyPhone')}
            value={currentDoc.header.phone}
            onChange={(e) => handleHeaderChange('phone', e.target.value)}
          />

          <textarea
            className="input w-full"
            placeholder={t('print.footerMessage')}
            value={currentDoc.header.footerMessage}
            onChange={(e) => handleHeaderChange('footerMessage', e.target.value)}
          />

          {selectedType !== 'travelInvoice' ? (
          <div className="space-y-2 border-t pt-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={currentDoc.header.showLogo === true}
                onChange={(event) => handleHeaderChange('showLogo', event.target.checked)}
              />
              {t('print.showLogo')}
            </label>

            {currentDoc.header.logoUrl && (
              <img
                src={currentDoc.header.logoUrl}
                alt={t('print.currentLogo')}
                className="h-16 max-w-40 border bg-white object-contain p-1"
                onError={(event) => {
                  event.currentTarget.style.display = 'none';
                }}
              />
            )}

            <div className="flex flex-wrap gap-2">
              <label className={`btn btn-primary cursor-pointer ${logoLoading ? 'opacity-50' : ''}`}>
                {logoLoading ? t('common.loading') : t('print.uploadLogo')}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={logoLoading}
                  onChange={handleLogoUpload}
                  className="hidden"
                />
              </label>
              {currentDoc.header.logoUrl && (
                <button
                  type="button"
                  disabled={logoLoading}
                  onClick={handleLogoRemove}
                  className="btn bg-red-500 text-white disabled:opacity-50"
                >
                  {t('print.removeLogo')}
                </button>
              )}
            </div>
          </div>
          ) : (
            <p className="border-t pt-3 text-sm text-slate-500">
              {t('travel.settings.manageLogoHere')}
            </p>
          )}
        </div>

        {/* Visibility */}
        <div className="card space-y-2">
          <h3 className="font-semibold">{t('print.columnVisibility')}</h3>

          {selectedType === 'travelInvoice' && (
            <label className="flex flex-wrap items-center gap-2 text-sm">
              {t('travel.ops.print')}
              <select className="rounded border p-1" value={currentDoc.settings.packagePriceMode || 'total'}
                onChange={event => {
                  const packagePriceMode = event.target.value;
                  setSettings(prev => ({
                    ...prev, travelInvoice: { ...prev.travelInvoice,
                      settings: { ...prev.travelInvoice.settings, packagePriceMode },
                    },
                  }));
                }}>
                <option value="total">{t('travel.ops.total')}</option>
                <option value="services">{t('travel.ops.breakdown')}</option>
              </select>
            </label>
          )}
          {selectedType === 'sales' && bookAccess?.value && (
            <BillNumberMode settings={currentDoc.settings} onChange={billNumberMode =>
              setSettings(prev => ({ ...prev, sales: { ...prev.sales,
                settings: { ...prev.sales.settings, billNumberMode },
              } }))} />
          )}
          {visibilityFields.filter(key => typeof currentDoc.settings[key] === 'boolean').map((key) => (
            <label key={key} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={currentDoc.settings[key]}
                onChange={() => handleCheckbox(key)}
              />
              {t(`print.${key}`)}
            </label>
          ))}
        </div>

        {/* Layout */}
        <div className="card space-y-3">
          <h3 className="font-semibold">{t('print.layout')}</h3>

          <select
            value={currentDoc.layout.headerSize}
            onChange={(e) => handleLayoutChange('headerSize', e.target.value)}
            className="input w-full"
          >
            <option value="compact">{t('print.headerCompact')}</option>
            <option value="normal">{t('print.headerNormal')}</option>
            <option value="spacious">{t('print.headerSpacious')}</option>
          </select>

          <select
            value={currentDoc.layout.tableDensity}
            onChange={(e) => handleLayoutChange('tableDensity', e.target.value)}
            className="input w-full"
          >
            <option value="tight">{t('print.tableTight')}</option>
            <option value="standard">{t('print.tableStandard')}</option>
            <option value="relaxed">{t('print.tableRelaxed')}</option>
          </select>

          <select
            value={currentDoc.layout.rowHeight}
            onChange={(e) => handleLayoutChange('rowHeight', e.target.value)}
            className="input w-full"
          >
            <option value="small">{t('print.rowSmall')}</option>
            <option value="medium">{t('print.rowMedium')}</option>
            <option value="large">{t('print.rowLarge')}</option>
          </select>

          <select
            value={currentDoc.layout.footerSize}
            onChange={(e) => handleLayoutChange('footerSize', e.target.value)}
            className="input w-full"
          >
            <option value="compact">{t('print.footerCompact')}</option>
            <option value="normal">{t('print.footerNormal')}</option>
            <option value="spacious">{t('print.footerSpacious')}</option>
          </select>

          <select
            value={currentDoc.layout.pageWidth}
            onChange={(e) => handleLayoutChange('pageWidth', e.target.value)}
            className="input w-full"
          >
            <option value="narrow">{t('print.pageNarrow')}</option>
            <option value="standard">{t('print.pageStandard')}</option>
            <option value="wide">{t('print.pageWide')}</option>
          </select>
        </div>

        <button className="btn btn-primary" onClick={handleSave}>
          {t('print.saveSettings')}
        </button>
        <button className="btn bg-red-500 text-white" onClick={handleReset}>
          {t('reset')}
        </button>
      </div>

      {/* ================= RIGHT PANEL (LIVE PREVIEW) ================= */}
      <div className="w-1/2 bg-gray-100 p-4 overflow-auto">
        <div className="bg-white" dangerouslySetInnerHTML={{ __html: previewHtml }} />
      </div>
    </div>
  );
};

export default PrintSettingsPage;
