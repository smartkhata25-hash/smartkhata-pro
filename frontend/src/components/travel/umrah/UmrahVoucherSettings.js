import React, { useEffect, useState } from 'react';
import { FaSave } from 'react-icons/fa';
import { t } from '../../../i18n/i18n';
import { fetchVoucherProfiles, saveVoucherProfile } from '../../../services/travelMasterService';
import { TravelActionButton, TravelCompactAutocomplete, TravelFormModal } from '../master/TravelMasterUI';

const fields = ['providerName', 'companyCode', 'shirkaCode', 'makkahContact', 'makkahPhones',
  'madinahContact', 'madinahPhones', 'instructions', 'remarks'].map((name) => ({
  name, labelKey: 'travel.voucher.' + name,
  ...(['makkahPhones', 'madinahPhones', 'instructions', 'remarks'].includes(name) && { type: 'textarea' }),
}));
const getName = (vendor) => vendor.name || '';
const asForm = (settings = {}) => ({
  ...settings,
  makkahPhones: Array.isArray(settings.makkahPhones) ? settings.makkahPhones.join('\n') : settings.makkahPhones || '',
  madinahPhones: Array.isArray(settings.madinahPhones) ? settings.madinahPhones.join('\n') : settings.madinahPhones || '',
});

export default function UmrahVoucherSettings({ value, vendors, canManage, onApply, onClose }) {
  const [profiles, setProfiles] = useState([]);
  const [defaultId, setDefaultId] = useState('');
  const [selectedId, setSelectedId] = useState(value?.profileId || '');
  const [editingId, setEditingId] = useState(value?.profileId || '');
  const [settings, setSettings] = useState(() => asForm(value || {}));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [makeDefault, setMakeDefault] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let current = true;
    fetchVoucherProfiles().then((data) => {
      if (!current) return;
      setProfiles(data.profiles || []);
      setDefaultId(data.defaultProfileId || '');
      if (!value?.profileId) {
        const matched = value?.vendorId && data.profiles?.find((row) => row.vendorId === value.vendorId);
        setSelectedId(matched?.profileId || (!value ? data.defaultProfileId : '') || '');
        if (matched && !Object.entries(value || {}).some(([field, content]) =>
          !['vendorId', 'providerName', 'profileId'].includes(field) &&
          (Array.isArray(content) ? content.length > 0 : Boolean(content)))) {
          setSettings(asForm(matched));
          setEditingId(matched.profileId);
          setMakeDefault(matched.profileId === data.defaultProfileId);
        }
      }
    }).catch((failure) => {
      if (current) setError(failure.response?.data?.message || t('travel.voucher.loadFailed'));
    });
    return () => { current = false; };
  }, [value]);

  const readProfile = (profile) => {
    setSettings(asForm(profile));
    setEditingId(profile?.profileId || '');
    setMakeDefault(Boolean(profile && profile.profileId === defaultId));
    setSaved(false);
  };
  const saveDefaults = async () => {
    if (!canManage || saving) return;
    setError('');
    setSaving(true);
    try {
      const profile = await saveVoucherProfile({ settings, profileId: editingId || null, makeDefault });
      setProfiles((current) => [...current.filter((row) => row.profileId !== profile.profileId), profile]);
      if (makeDefault) setDefaultId(profile.profileId);
      setSelectedId(profile.profileId);
      readProfile(profile);
      setMakeDefault(makeDefault);
      setSaved(true);
    } catch (failure) {
      setError(failure.response?.data?.message || t('travel.voucher.saveFailed'));
    } finally { setSaving(false); }
  };
  const change = (key, fieldValue) => {
    setSaved(false);
    setSettings((current) => ({ ...current, [key]: fieldValue }));
  };
  const chosen = profiles.find((profile) => profile.profileId === selectedId);
  const readOnly = !canManage && !onApply;
  return (
    <TravelFormModal open titleKey="travel.voucher.settings" modeKey={onApply ? 'travel.voucher.invoiceOnly' : 'travel.voucher.providerProfiles'}
      fields={fields} values={settings} onChange={(key, next) => { if (!readOnly && !saving) change(key, next); }}
      onClose={() => { if (!saving) onClose(); }} onSubmit={(event) => {
        event.preventDefault();
        if (saving) return;
        if (onApply) onApply({ ...settings, profileId: editingId || null });
        else void saveDefaults();
      }} submitting={saving || readOnly} error={error} submitIcon={FaSave}>
      <div className="space-y-2">
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-40 flex-1 text-xs font-bold">
            {t('travel.voucher.providerProfiles')}
            <select value={selectedId} disabled={saving} onChange={(event) => setSelectedId(event.target.value)}
              className="mt-1 block h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm">
              <option value="">{t('travel.voucher.chooseProfile')}</option>
              {profiles.map((profile) => <option key={profile.profileId} value={profile.profileId}>
                {profile.providerName}{profile.profileId === defaultId ? ' · ' + t('travel.voucher.defaultProfile') : ''}
              </option>)}
            </select>
          </label>
          <TravelActionButton variant="secondary" disabled={!chosen || saving}
            onClick={() => readProfile(chosen)}>{t('travel.voucher.loadDefaults')}</TravelActionButton>
          {canManage && <TravelActionButton variant="secondary" disabled={saving}
            onClick={() => { setSelectedId(''); readProfile(undefined); }}>{t('travel.voucher.newProfile')}</TravelActionButton>}
        </div>
        {onApply && <p className="text-xs text-slate-600">{t('travel.voucher.overrideHelp')}</p>}
        <TravelCompactAutocomplete labelKey="travel.booking.fields.vendor" records={vendors} value={settings.vendorId || ''}
          getLabel={getName} disabled={saving || readOnly}
          onChange={(vendorId, record) => {
            const match = profiles.find((profile) => profile.vendorId === vendorId);
            setSelectedId(match?.profileId || '');
            setSettings((current) => ({ ...current, vendorId, providerName: record?.name || current.providerName }));
            setEditingId(''); setMakeDefault(false); setSaved(false);
          }} />
        <div className="flex flex-wrap items-center gap-2">
          {settings.logo && <img alt={t('travel.voucher.providerLogo')} src={settings.logo} className="h-10 max-w-24 object-contain" />}
          <label className="text-xs font-bold">{t('travel.voucher.providerLogo')}
            <input type="file" accept="image/png,image/jpeg" disabled={saving || readOnly}
              className="mt-1 block max-w-full text-xs" onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                if (file.size > 120000 || !['image/png', 'image/jpeg'].includes(file.type)) {
                  setError(t('travel.voucher.logoLimit')); return;
                }
                const reader = new FileReader();
                reader.onload = () => change('logo', String(reader.result || ''));
                reader.onerror = () => setError(t('travel.voucher.logoLimit'));
                reader.readAsDataURL(file);
              }} />
          </label>
          {settings.logo && !readOnly && <TravelActionButton variant="secondary" disabled={saving}
            onClick={() => change('logo', '')}>{t('travel.common.delete')}</TravelActionButton>}
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-cyan-100 bg-cyan-50 p-2">
            <label className="flex items-center gap-2 text-xs font-bold">
              <input type="checkbox" checked={makeDefault} disabled={saving} onChange={(event) => setMakeDefault(event.target.checked)} />
              {t('travel.voucher.makeDefault')}
            </label>
            {onApply && <TravelActionButton icon={FaSave} variant="secondary" disabled={saving}
              onClick={saveDefaults}>{t('travel.voucher.saveDefaults')}</TravelActionButton>}
            {saved && <span role="status" className="text-xs text-emerald-800">{t('travel.voucher.defaultsSaved')}</span>}
          </div>
        )}
      </div>
    </TravelFormModal>
  );
}
