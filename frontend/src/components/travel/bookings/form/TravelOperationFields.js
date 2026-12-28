import React from 'react';
import { t } from '../../../../i18n/i18n';

const fields = {
  flight: ['flightNumber', 'arrivalDateTime'],
  inbound: ['returnFlightNumber', 'returnArrivalDateTime'],
  visa: ['visaNumber', 'visaExpiry'],
  air_ticket: ['airline', 'origin', 'destination', 'departureDateTime', 'arrivalDateTime', 'flightNumber', 'pnr', 'baggage'],
  visit_visa: ['country', 'visaType', 'duration', 'passportNumber', 'reference', 'visaNumber', 'visaExpiry'],
  transport: ['pickup', 'dropoff', 'dateTime', 'vehicleType'],
  appointment: ['dateTime', 'reference'],
  hotel: ['confirmationNumber'],
};

const operationalKeys = [
  ...new Set(Object.values(fields).flat()),
  'makkahCheckIn', 'makkahCheckOut', 'madinahCheckIn', 'madinahCheckOut',
  'makkahConfirmation', 'madinahConfirmation',
];

const ticketFields = {
  ticketFlight: ['flightNumber', 'departureDateTime', 'arrivalDateTime'],
  ticketReturn: ['returnFlightNumber', 'returnDateTime', 'returnArrivalDateTime'],
};

export function OperationSummary({ data, fields: names = operationalKeys }) {
  const visible = names.filter(key => data?.[key]);
  if (!visible.length) return null;
  return (
    <div className="col-span-full grid grid-cols-2 gap-2 text-sm lg:grid-cols-4">
      {visible.map(key => {
        const date = /Date(?:Time)?$|^dateTime$|Expiry$|CheckIn$|CheckOut$/.test(key);
        const value = date ? String(data[key]).slice(0, key.endsWith('Time') ? 16 : 10).replace('T', ' ') : String(data[key]);
        const city = ['makkah', 'madinah'].find(prefix => key.startsWith(prefix));
        const label = key === 'passengerName' ? t('travel.ops.passenger') : city ? t('travel.ops.' + city) + ' · ' +
          t('travel.ops.' + (key.endsWith('Confirmation') ? 'confirmationNumber' : key.endsWith('In') ? 'checkIn' : 'checkOut'))
          : t('travel.ops.' + key);
        return <div key={key}><span className="block text-xs text-slate-500">{label}</span><bdi>{value}</bdi></div>;
      })}
    </div>
  );
}

export default function TravelOperationFields({ type, data = {}, onEdit, disabled }) {
  return (ticketFields[type] || fields[type] || []).map(field => (
    <label key={field} className="min-w-0">
      <span className="mb-1 block text-xs font-extrabold text-slate-500">{t('travel.ops.' + field)}</span>
      <input
        type={field === 'visaExpiry' ? 'date' : /DateTime$|^dateTime$/.test(field) ? 'datetime-local' : 'text'}
        value={data?.[field] ?? ''}
        disabled={disabled}
        onChange={event => onEdit(field, event.target.value)}
        className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-800"
      />
    </label>
  ));
}
