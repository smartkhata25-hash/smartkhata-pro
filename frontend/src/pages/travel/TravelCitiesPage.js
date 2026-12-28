import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FaCheck, FaEdit, FaEyeSlash, FaMapMarkerAlt, FaSyncAlt, FaTrash } from 'react-icons/fa';

import {
  createTravelCity,
  deleteTravelCity,
  fetchTravelCities,
  updateTravelCity,
  updateTravelCityStatus,
} from '../../services/travelMasterService';
import { getCachedTravelRecords, TRAVEL_CACHE_DOMAINS } from '../../utils/travelMasterCache';
import { hasPermission } from '../../utils/permissionHelper';
import { t } from '../../i18n/i18n';
import {
  TravelActionButton,
  TravelErrorModal,
  TravelFilterSelect,
  TravelFormModal,
  TravelMasterList,
  TravelMasterPageFrame,
  TravelMasterToolbar,
  TravelSearchInput,
  TravelRowAction,
  TravelStatusBadge,
  getAddAction,
  normalizeSearch,
  useTravelModal,
} from '../../components/travel/master/TravelMasterUI';

const emptyCity = { name: '', country: '', isActive: true };
const statusOptions = [
  { value: 'active', labelKey: 'travel.common.active' },
  { value: 'inactive', labelKey: 'travel.common.inactive' },
  { value: 'all', labelKey: 'travel.common.all' },
];

const TravelCitiesPage = () => {
  const { confirm: confirmTravel } = useTravelModal();
  const [cities, setCities] = useState(() => getCachedTravelRecords(TRAVEL_CACHE_DOMAINS.CITIES));
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [values, setValues] = useState(emptyCity);
  const [submitting, setSubmitting] = useState(false);
  const canView = hasPermission('travel.hotels.view');
  const canManage = hasPermission('travel.hotels.manage');

  const loadCities = useCallback(async (options = {}) => {
    if (!canView) return;
    try {
      setLoading(true);
      setError('');
      const data = await fetchTravelCities({}, options);
      setCities(Array.isArray(data) ? data : []);
    } catch (loadError) {
      setError(loadError?.response?.data?.message || t('travel.cities.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [canView]);

  useEffect(() => { void loadCities(); }, [loadCities]);

  const visibleCities = useMemo(() => {
    const query = normalizeSearch(search);
    return cities
      .filter((city) => city?.isDeleted !== true)
      .filter((city) => status === 'all' || (status === 'active' ? city.isActive !== false : city.isActive === false))
      .filter((city) => !query || [city.name, city.country].filter(Boolean).some((value) => String(value).toLowerCase().includes(query)));
  }, [cities, search, status]);

  const upsert = (record) => setCities((current) => {
    const index = current.findIndex((city) => String(city._id) === String(record._id));
    if (index < 0) return [record, ...current];
    const next = [...current];
    next[index] = { ...next[index], ...record };
    return next;
  });

  const openModal = (city = null) => {
    setEditing(city);
    setValues(city ? { ...emptyCity, ...city } : emptyCity);
    setFormError('');
    setModalOpen(true);
  };

  const submit = async (event) => {
    event.preventDefault();
    try {
      setSubmitting(true);
      setFormError('');
      const saved = editing
        ? await updateTravelCity(editing._id, values)
        : await createTravelCity(values);
      upsert(saved);
      setModalOpen(false);
      setEditing(null);
      setValues(emptyCity);
    } catch (submitError) {
      setFormError(submitError?.response?.data?.message || t('travel.cities.saveFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const toggleStatus = async (city) => {
    try {
      upsert(await updateTravelCityStatus(city._id, city.isActive === false));
    } catch (statusError) {
      setError(statusError?.response?.data?.message || t('travel.alerts.statusUpdateFailed'));
    }
  };

  const archive = async (city) => {
    if (!(await confirmTravel(t('travel.cities.archiveConfirm')))) return;
    try {
      await deleteTravelCity(city._id, { reason: 'Travel city archived by user' });
      setCities((current) => current.filter((record) => String(record._id) !== String(city._id)));
    } catch (deleteError) {
      setError(deleteError?.response?.data?.message || t('travel.cities.archiveFailed'));
    }
  };

  const renderCityActions = (city) => {
    if (!canManage) return null;
    const inactive = city.isActive === false;
    return (
      <div className="flex flex-nowrap items-center justify-end gap-1">
        <TravelRowAction icon={FaEdit} title={t('travel.common.edit')} onClick={() => openModal(city)} />
        <TravelRowAction icon={inactive ? FaCheck : FaEyeSlash} variant={inactive ? 'activate' : 'deactivate'}
          title={t(inactive ? 'travel.common.activate' : 'travel.common.deactivate')} onClick={() => toggleStatus(city)} />
        <TravelRowAction icon={FaTrash} variant="delete" title={t('travel.common.archive')} onClick={() => archive(city)} />
      </div>
    );
  };

  const columns = [
    { key: 'name', labelKey: 'travel.fields.city', render: (city) => (
      <div className="space-y-1">
        <div className="font-bold text-slate-900 dark:text-slate-100">{city.name}</div>
        {status === 'all' && <TravelStatusBadge active={city.isActive !== false} />}
      </div>
    ) },
    { key: 'country', labelKey: 'travel.fields.country', render: (city) => city.country || '-' },
    { key: 'actions', labelKey: 'travel.common.actions', className: 'w-32 text-right', render: renderCityActions },
  ];

  return (
    <TravelMasterPageFrame
      titleKey="travel.cities.title"
      subtitleKey="travel.cities.subtitle"
      actions={canManage ? getAddAction(() => openModal(), 'travel.cities.add') : null}
      filters={<TravelMasterToolbar><TravelSearchInput value={search} onChange={setSearch} placeholderKey="travel.cities.search" /><TravelFilterSelect value={status} onChange={setStatus} options={statusOptions} /><TravelActionButton icon={FaSyncAlt} onClick={() => loadCities({ forceRefresh: true })} disabled={loading}>{t('travel.common.refresh')}</TravelActionButton></TravelMasterToolbar>}
    >
      <TravelErrorModal open={Boolean(error)} message={error} onClose={() => setError('')} />
      <TravelMasterList
        compact
        tableWidthClass="min-w-[440px]"
        columns={columns}
        records={visibleCities}
        emptyKey="travel.cities.empty"
        renderMobileCard={(city) => (
          <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            <div className="flex items-center gap-2">
              <FaMapMarkerAlt aria-hidden="true" className="text-cyan-600" />
              <span className="font-bold">{city.name}</span>
              {status === 'all' && <TravelStatusBadge active={city.isActive !== false} />}
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{city.country || '-'}</p>
            {canManage && <div className="mt-3">{renderCityActions(city)}</div>}
          </div>
        )}
      />
      <TravelFormModal
        open={modalOpen}
        titleKey="travel.cities.formTitle"
        modeKey={editing ? 'travel.common.edit' : 'travel.common.addWithDetails'}
        fields={[
          { name: 'name', labelKey: 'travel.fields.city', placeholderKey: 'travel.placeholders.city', required: true },
          { name: 'country', labelKey: 'travel.fields.country', placeholderKey: 'travel.placeholders.country' },
          { name: 'isActive', labelKey: 'travel.fields.isActive', type: 'checkbox', fullWidth: true },
        ]}
        values={values}
        onChange={(name, value) => setValues((current) => ({ ...current, [name]: value }))}
        onClose={() => { setModalOpen(false); setEditing(null); setValues(emptyCity); setFormError(''); }}
        onSubmit={submit}
        submitting={submitting}
        error={formError}
        submitIcon={FaMapMarkerAlt}
      />
    </TravelMasterPageFrame>
  );
};

export default TravelCitiesPage;
