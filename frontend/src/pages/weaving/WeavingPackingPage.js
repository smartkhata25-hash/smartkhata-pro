import React, { useEffect, useRef, useState } from 'react';
import { getCurrentLanguage, t } from '../../i18n/i18n';
import { listWeavingMaster } from '../../services/weavingOperationsService';
import { useWeavingFeedback } from '../../components/weaving/WeavingFeedbackModal';
import SearchableCreatableSelect from '../../components/weaving/SearchableCreatableSelect';
import YarnPackagingEditor from '../../components/weaving/YarnPackagingEditor';

const yarnLabel = row => [row.name, row.count, row.quality, row.millBrand].filter(Boolean).join(' / ');

export default function WeavingPackingPage() {
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);
  const request = useRef(null);
  useWeavingFeedback(notice, setNotice);

  useEffect(() => {
    let active = true;
    if (!request.current) request.current = listWeavingMaster('yarn');
    request.current.then(data => {
      if (active) setRows(data || []);
    }).catch(error => {
      if (active) setNotice({ type: 'error', text: error.response?.data?.message || t('weaving.operations.loadFailed') });
    });
    return () => { active = false; };
  }, []);

  return (
    <main className="mx-auto max-w-6xl space-y-4 p-3 sm:p-6" dir={getCurrentLanguage() === 'ur' ? 'rtl' : 'ltr'}>
      <h1 className="text-xl font-bold text-emerald-800">{t('book.packing')}</h1>
      <fieldset disabled={saving} className="min-w-0 space-y-4 rounded-xl border bg-white p-4 shadow-sm">
        <div className="max-w-lg">
          <SearchableCreatableSelect label={t('packing.yarn')} placeholder={t('packing.search')}
            options={rows} getLabel={yarnLabel} value={form?._id || ''}
            onChange={(id, row) => { if (!saving) setForm(row); }} />
        </div>
        {form && <YarnPackagingEditor key={form._id} form={form} setForm={setForm} editingId={form._id}
          saving={saving} setSaving={setSaving} setNotice={setNotice}
          onSaved={(id, saved) => setRows(current => current.map(row => row._id === id ? { ...row, ...saved } : row))} />}
      </fieldset>
    </main>
  );
}
