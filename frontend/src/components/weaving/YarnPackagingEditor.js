import React, { forwardRef } from 'react';
import { hasPermission } from '../../utils/permissionHelper';
import { FaSave } from 'react-icons/fa';
import { t } from '../../i18n/i18n';
import { updateWeavingYarnPackaging } from '../../services/weavingOperationsService';

const inputClass = `
  mt-1
  h-9
  w-full
  rounded-md
  border
  border-slate-300
  bg-white
  px-3
  text-sm
  text-slate-800
  outline-none
  transition-all
  duration-150
  placeholder:text-slate-400
  hover:border-teal-400
  hover:bg-teal-50/20
  focus:border-teal-500
  focus:bg-white
  focus:ring-2
  focus:ring-teal-100
  disabled:cursor-not-allowed
  disabled:bg-slate-100
  disabled:text-slate-500
`;

const Field = ({ label, children, required, className = '' }) => (
  <label className={`block min-w-0 text-xs font-semibold text-slate-600 ${className}`}>
    <span className="block min-h-[18px] leading-[18px]">
      {label}

      {required && <span className="ml-0.5 text-rose-500">*</span>}
    </span>

    {children}
  </label>
);

const TextInput = forwardRef(({ label, required, className = '', ...props }, ref) => (
  <Field label={label} required={required} className={className}>
    <input ref={ref} className={inputClass} required={required} {...props} />
  </Field>
));

TextInput.displayName = 'TextInput';

const packageDisplayName = (value) => ['bag', 'carton'].includes(value) ? t('packing.' + value) : String(value || '').trim().replace(/\b\w/g, (letter) => letter.toUpperCase());
const packageProfilesFor = (form) => {
  const profiles = Array.isArray(form.packagingProfiles) && form.packagingProfiles.length ? form.packagingProfiles : [];
  return profiles.length ? profiles : [{ packageType: form.defaultPackageType || 'bag', packageWeight: form.packageWeight ?? 100, smallConesPerPackage: form.smallConesPerPackage ?? 40, largeConesPerPackage: form.largeConesPerPackage ?? 24 }];
};

export { inputClass, Field, TextInput, packageProfilesFor };

export default function YarnPackagingEditor({ form, setForm, editingId, saving, setSaving, setNotice, onSaved }) {
  const activePackagingProfile = packageProfilesFor(form).find((profile) => profile.packageType === (form.defaultPackageType || 'bag').toLowerCase()) || packageProfilesFor(form)[0];
  const updateActivePackaging = (patch) => setForm((current) => {
    const packageType = (current.defaultPackageType || 'bag').toLowerCase();
    const packagingProfiles = packageProfilesFor(current).map((profile) => profile.packageType === packageType ? { ...profile, ...patch } : profile);
    const active = packagingProfiles.find((profile) => profile.packageType === packageType) || packagingProfiles[0];
    return { ...current, defaultPackageType: active.packageType, packagingProfiles, packageWeight: active.packageWeight, smallConesPerPackage: active.smallConesPerPackage, largeConesPerPackage: active.largeConesPerPackage, packageWeightUnit: 'LBS' };
  });
  const selectPackaging = (value) => {
    if (value === '__add__') {
      const name = window.prompt(t('packing.name'));
      const packageType = String(name || '').trim().toLowerCase();
      if (!packageType) return;
      setForm((current) => {
        const packagingProfiles = packageProfilesFor(current);
        const existing = packagingProfiles.find((profile) => profile.packageType === packageType);
        const active = existing || { packageType, packageWeight: 100, smallConesPerPackage: 40, largeConesPerPackage: 24 };
        return { ...current, defaultPackageType: active.packageType, packagingProfiles: existing ? packagingProfiles : [...packagingProfiles, active], packageWeight: active.packageWeight, smallConesPerPackage: active.smallConesPerPackage, largeConesPerPackage: active.largeConesPerPackage, packageWeightUnit: 'LBS' };
      });
      return;
    }
    setForm((current) => {
      const packagingProfiles = packageProfilesFor(current);
      const existing = packagingProfiles.find((profile) => profile.packageType === value);
      const active = existing || { packageType: value, packageWeight: 100, smallConesPerPackage: 40, largeConesPerPackage: 24 };
      return { ...current, defaultPackageType: active.packageType, packagingProfiles: existing ? packagingProfiles : [...packagingProfiles, active], packageWeight: active.packageWeight, smallConesPerPackage: active.smallConesPerPackage, largeConesPerPackage: active.largeConesPerPackage, packageWeightUnit: 'LBS' };
    });
  };
  const savePackaging = async () => {
    if (!editingId) {
      setNotice({ type: 'success', text: t('packing.withYarn') });
      return;
    }
    setSaving(true);
    try {
      const saved = await updateWeavingYarnPackaging(editingId, { defaultPackageType: form.defaultPackageType, packagingProfiles: packageProfilesFor(form) });
      setForm((current) => ({ ...current, ...saved }));
      onSaved(editingId, saved);
      setNotice({ type: 'success', text: t('weaving.operations.saved') });
    } catch (error) {
      setNotice({ type: 'error', text: error.response?.data?.message || t('weaving.operations.saveFailed') });
    } finally { setSaving(false); }
  };
  return (
    <div className="col-span-full grid gap-3 rounded-lg border border-teal-100 bg-gradient-to-r from-teal-50/60 via-white to-emerald-50/50 p-3 shadow-sm sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1fr_1fr_auto]">
      <Field label={t('packing.type')}>
        <select className={inputClass} value={activePackagingProfile.packageType} onChange={(event) => selectPackaging(event.target.value)}>
          {packageProfilesFor(form).map((profile) => <option key={profile.packageType} value={profile.packageType}>{packageDisplayName(profile.packageType)}</option>)}
          {!packageProfilesFor(form).some((profile) => profile.packageType === 'bag') && <option value="bag">{t('packing.bag')}</option>}
          {!packageProfilesFor(form).some((profile) => profile.packageType === 'carton') && <option value="carton">{t('packing.carton')}</option>}
          <option value="__add__">{t('packing.add')}</option>
        </select>
      </Field>
      <Field label={t('packing.weight')}><div className="mt-1 flex h-9 overflow-hidden rounded-md border border-slate-300 bg-white focus-within:border-teal-500 focus-within:ring-2 focus-within:ring-teal-100"><input className="min-w-0 flex-1 px-3 text-sm outline-none" type="number" min="0" value={activePackagingProfile.packageWeight ?? 100} onChange={(event) => updateActivePackaging({ packageWeight: event.target.value })} /><span className="flex items-center border-l border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-600">LBS</span></div></Field>
      <TextInput label={t('packing.small')} type="number" min="0" value={activePackagingProfile.smallConesPerPackage ?? 40} onChange={(event) => updateActivePackaging({ smallConesPerPackage: event.target.value })} />
      <TextInput label={t('packing.large')} type="number" min="0" value={activePackagingProfile.largeConesPerPackage ?? 24} onChange={(event) => updateActivePackaging({ largeConesPerPackage: event.target.value })} />
      <button type="button" title={t('packing.save')} aria-label={t('packing.save')} disabled={saving || (Boolean(editingId) && !hasPermission('weaving.masters.edit'))} onClick={savePackaging} className="mt-6 inline-flex h-9 w-9 items-center justify-center rounded-md bg-teal-600 text-white shadow-sm transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"><FaSave /></button>
    </div>
  );
}
