import React from 'react';
import { FaUser } from 'react-icons/fa';
import Select, { createFilter } from 'react-select';
import { t } from '../../../i18n/i18n';
import { getBusinessDateInputValue } from '../../../utils/localDateTime';
import { travelCountryRecords } from '../cities/travelCityUtils';
import { TravelFormModal } from '../master/TravelMasterUI';
import {
  formatTravelerCnic, isPakistaniNationality, normalizePassportNumber,
  passportExpiryWarning, suggestPassportNames, travelerDateError, travelerFields,
} from './travelTravelerFormConfig';

const countryFilter = createFilter({ stringify: ({ data }) => [data.name, data.code].filter(Boolean).join(' ') });
const countryStyles = {
  control: (base, { isFocused }) => ({
    ...base, minHeight: 40, borderRadius: 8, borderColor: isFocused ? '#06b6d4' : '#e2e8f0',
    boxShadow: isFocused ? '0 0 0 2px #cffafe' : 'none',
    fontSize: 14, fontWeight: 600, '&:hover': { borderColor: '#06b6d4' },
  }),
  menuPortal: (base) => ({ ...base, zIndex: 220 }),
};
const textClass = 'h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100';

const TravelTravelerFormModal = ({ editingTraveler = null, showTicketNameSuggestion = false, ...props }) => {
  const today = getBusinessDateInputValue();
  const values = props.values || {};
  const pakistani = isPakistaniNationality(values.nationality);
  const warning = passportExpiryWarning(values.passportExpiryDate, today);
  const suggestion = showTicketNameSuggestion && suggestPassportNames(values.fullName);
  const fields = travelerFields.map((field) => {
    if (field.name === 'nationality' || field.name === 'passportCountry') {
      return {
        ...field,
        renderInput: (value, onChange) => {
          const existing = travelCountryRecords.find((country) => country.name === value);
          const legacy = value && !existing ? { _id: value, name: value } : null;
          return (
            <Select
              aria-label={t(field.labelKey)}
              value={existing || legacy || null}
              options={legacy ? [legacy, ...travelCountryRecords] : travelCountryRecords}
              getOptionLabel={(country) => country.name}
              getOptionValue={(country) => country._id}
              onChange={(country) => onChange(country?.name || '')}
              filterOption={countryFilter}
              placeholder={t(field.placeholderKey)}
              noOptionsMessage={() => t('travel.common.noMatches')}
              menuPortalTarget={document.body}
              menuPlacement="auto"
              styles={countryStyles}
              isClearable
              isDisabled={props.submitting}
            />
          );
        },
      };
    }
    if (field.name === 'dateOfBirth') return { ...field, max: today };
    if (field.name === 'passportExpiryDate' && warning) return {
      ...field, hint: <span className="mt-1 block text-xs font-semibold text-amber-800" role="status">{t(warning)}</span>,
    };
    if (field.name === 'fullName' && suggestion?.firstName) return {
      ...field, hint: <span className="mt-1 block text-xs text-slate-600" dir="auto">
        {t('travel.travelers.suggestedPassportNames')} {suggestion.firstName} / {suggestion.lastName || '—'}
      </span>,
    };
    if (field.name === 'passportNumber' || (field.name === 'cnic' && pakistani)) {
      const passport = field.name === 'passportNumber';
      return {
        ...field,
        renderInput: (value, onChange) => <input
          type="text" inputMode={passport ? 'text' : 'numeric'} autoCapitalize={passport ? 'characters' : undefined}
          aria-label={t(field.labelKey)} placeholder={t(field.placeholderKey)} value={value || ''}
          disabled={props.submitting} className={textClass}
          onChange={(event) => onChange(passport ? event.target.value.toUpperCase() : formatTravelerCnic(event.target.value))}
          onBlur={passport ? (event) => onChange(normalizePassportNumber(event.target.value)) : undefined}
        />,
      };
    }
    return field;
  });

  return <TravelFormModal
    {...props}
    titleKey="travel.travelers.formTitle"
    modeKey={editingTraveler ? 'travel.common.edit' : 'travel.common.addWithDetails'}
    fields={fields}
    validate={(draft) => {
      const error = travelerDateError(draft, today);
      return error ? t(error) : '';
    }}
    submitIcon={FaUser}
  />;
};

export default TravelTravelerFormModal;
