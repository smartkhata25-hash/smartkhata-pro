import { getBusinessDateInputValue } from '../../../utils/localDateTime';

const defaultCountry = 'Pakistan';
export const emptyTravelerForm = {
  fullName: '',
  fatherOrHusbandName: '',
  gender: '',
  dateOfBirth: '',
  nationality: defaultCountry,
  cnic: '',
  passportNumber: '',
  passportIssueDate: '',
  passportExpiryDate: '',
  passportCountry: defaultCountry,
  mobile: '',
  email: '',
};

export const emptyQuickTraveler = { fullName: '', passportNumber: '', mobile: '' };

export const travelerFields = [
  { name: 'fullName', labelKey: 'travel.travelers.passportName', placeholderKey: 'travel.travelers.passportNamePlaceholder', required: true },
  { name: 'fatherOrHusbandName', labelKey: 'travel.fields.fatherOrHusbandName', placeholderKey: 'travel.placeholders.fatherOrHusbandName' },
  { name: 'gender', labelKey: 'travel.fields.gender', type: 'select', placeholderKey: 'travel.placeholders.gender', options: [
    { value: 'male', labelKey: 'travel.gender.male' },
    { value: 'female', labelKey: 'travel.gender.female' },
    { value: 'other', labelKey: 'travel.gender.other' },
  ] },
  { name: 'dateOfBirth', labelKey: 'travel.fields.dateOfBirth', type: 'date' },
  { name: 'nationality', labelKey: 'travel.fields.nationality', placeholderKey: 'travel.placeholders.nationality' },
  { name: 'cnic', labelKey: 'travel.fields.cnic', placeholderKey: 'travel.placeholders.cnic' },
  { name: 'passportNumber', labelKey: 'travel.fields.passportNumber', placeholderKey: 'travel.placeholders.passportNumber' },
  { name: 'passportCountry', labelKey: 'travel.fields.passportCountry', placeholderKey: 'travel.placeholders.passportCountry' },
  { name: 'passportIssueDate', labelKey: 'travel.fields.passportIssueDate', type: 'date' },
  { name: 'passportExpiryDate', labelKey: 'travel.fields.passportExpiryDate', type: 'date' },
  { name: 'mobile', labelKey: 'travel.fields.mobile', placeholderKey: 'travel.placeholders.mobile', type: 'tel' },
  { name: 'email', labelKey: 'travel.fields.email', placeholderKey: 'travel.placeholders.email', type: 'email' },
];

export const quickTravelerFields = travelerFields.filter((field) =>
  ['fullName', 'passportNumber', 'mobile'].includes(field.name)
);

const normalizeDateForInput = (value) => (value ? String(value).slice(0, 10) : '');

export const prepareTravelerForm = (traveler = null) => ({
  ...Object.fromEntries(travelerFields.map(({ name }) => [name, traveler ? traveler[name] ?? '' : emptyTravelerForm[name]])),
  dateOfBirth: normalizeDateForInput(traveler?.dateOfBirth),
  passportIssueDate: normalizeDateForInput(traveler?.passportIssueDate),
  passportExpiryDate: normalizeDateForInput(traveler?.passportExpiryDate),
});

export const normalizePassportNumber = (value = '') => value.trim().toUpperCase();
export const isPakistaniNationality = (value = '') =>
  /^(pakistan|pakistani|pk|pak|پاکستان|پاکستانی)$/i.test(value.trim());

export const formatTravelerCnic = (value) => {
  const digits = value
    .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 15))
    .replace(/[^0-9]/g, '').slice(0, 13);
  return [digits.slice(0, 5), digits.slice(5, 12), digits.slice(12)].filter(Boolean).join('-');
};

export const suggestPassportNames = (fullName = '') => {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return parts.length > 1
    ? { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] }
    : { firstName: parts[0] || '', lastName: '' };
};

export const travelerDateError = (values, today = getBusinessDateInputValue()) => {
  if (values.dateOfBirth > today) return 'travel.travelers.birthDateFuture';
  if (values.passportIssueDate && values.passportExpiryDate &&
      values.passportExpiryDate <= values.passportIssueDate) return 'travel.travelers.passportDateOrder';
  return '';
};

export const passportExpiryWarning = (expiry, today = getBusinessDateInputValue()) => {
  if (!expiry) return '';
  if (expiry < today) return 'travel.travelers.passportExpiredWarning';
  const [year, month, day] = today.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month + 6, 0)).getUTCDate();
  const cutoff = new Date(Date.UTC(year, month + 5, Math.min(day, lastDay))).toISOString().slice(0, 10);
  return expiry < cutoff ? 'travel.travelers.passportValidityWarning' : '';
};

export const cleanTravelerPayload = (values) => Object.fromEntries(
  travelerFields.filter(({ name }) => Object.hasOwn(values, name)).map(({ name, type }) => [
    name,
    type === 'date' ? values[name] || null
      : name === 'passportNumber' ? normalizePassportNumber(values[name]) : values[name],
  ])
);
