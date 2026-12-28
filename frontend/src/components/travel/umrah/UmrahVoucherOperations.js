import React, { useState } from 'react';
import { FaArrowDown, FaArrowUp, FaCalendarAlt, FaComment, FaPlus, FaRedo, FaShuttleVan, FaTrash } from 'react-icons/fa';
import { t } from '../../../i18n/i18n';
import { TravelActionButton, TravelRowAction, useTravelModal } from '../master/TravelMasterUI';
import { formatTransportRoute } from './umrahTransportPlan';

const classes = 'mt-1 block h-9 w-full min-w-0 rounded-md border border-slate-200 bg-white px-2 text-sm dark:border-slate-700 dark:bg-slate-900';
const roomTypes = ['sharing', 'single', 'double', 'twin', 'triple', 'quad', 'quint', 'sextuple', 'queen', 'king', 'family', 'suite', 'custom'];
const commonRoutes = [
  ['Jeddah', 'Makkah'], ['Makkah', 'Jeddah'], ['Jeddah', 'Madinah'],
  ['Madinah', 'Jeddah'], ['Makkah', 'Madinah'], ['Madinah', 'Makkah'],
].map(([origin, destination]) => ({ origin, destination }));
commonRoutes.push({ origin: 'Makkah', routeType: 'ziyarat' }, { origin: 'Madinah', routeType: 'ziyarat' });
const vehicles = ['Bus', 'Car', 'Coaster', 'Hiace', 'SUV', 'Private Van', 'Other'];
const keyFor = () => window.crypto?.randomUUID?.() || Math.random().toString(36).slice(2);

export function VoucherStayRooms({ rows = [], onChange, disabled }) {
  const update = (index, changes) => onChange(rows.map((row, i) => i === index ? { ...row, ...changes } : row));
  return (
    <fieldset disabled={disabled} className="space-y-2 rounded-lg border border-slate-200 p-2 dark:border-slate-700">
      <legend className="px-1 text-xs font-bold">{t('travel.voucher.rooms')}</legend>
      {rows.map((row, index) => (
        <div key={row.uiKey || index} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <label className="min-w-0 text-xs">{t('travel.booking.fields.roomType')}
            <select className={classes} value={row.roomType} onChange={(event) => update(index, {
              roomType: event.target.value, ...(event.target.value === 'sharing' && { rooms: '' }),
            })}>
              {roomTypes.map((type) => <option key={type} value={type}>{t('travel.voucher.room.' + type)}</option>)}
            </select>
          </label>
          {row.roomType !== 'sharing' && <label className="min-w-0 text-xs">{t('travel.voucher.roomCount')}
            <input className={classes} type="number" min="1" step="1" value={row.rooms ?? ''}
              onChange={(event) => update(index, { rooms: event.target.value })} />
          </label>}
          {!disabled && <TravelRowAction icon={FaTrash} title={t('travel.common.delete')} variant="delete"
            onClick={() => onChange(rows.filter((_, i) => index !== i))} />}
          {row.roomType === 'custom' && <label className="text-xs sm:col-span-full">{t('travel.voucher.room.custom')}
            <input className={classes} value={row.customRoomType || ''} onChange={(event) => update(index, { customRoomType: event.target.value })} />
          </label>}
        </div>
      ))}
      {!disabled && <TravelActionButton icon={FaPlus} variant="secondary" onClick={() => onChange([
        ...rows, { uiKey: keyFor(), roomType: 'sharing' },
      ])}>{t('travel.ops.addRoom')}</TravelActionButton>}
    </fieldset>
  );
}

export function VoucherMovements({ rows = [], onChange, disabled }) {
  const { confirm } = useTravelModal();
  const [remarksOpen, setRemarksOpen] = useState({});
  const visible = rows.filter((row) => !row.suppressed);
  const hidden = rows.filter((row) => row.suppressed);
  const update = (row, changes, field) => onChange(rows.map((entry) => entry.movementId === row.movementId ? {
    ...entry, ...changes, ...(row.sourceKey && { overrides: [...new Set([...(row.overrides || []), field])] }),
  } : entry));
  const move = (index, offset) => {
    const position = index + offset;
    if (position < 0 || position >= visible.length) return;
    const next = [...visible];
    [next[index], next[position]] = [next[position], next[index]];
    onChange([...next, ...hidden], true);
  };
  return (
    <fieldset disabled={disabled} className="space-y-2 rounded-xl border border-teal-200 bg-teal-50/30 p-3 dark:border-teal-900 dark:bg-teal-950/30">
      <legend className="flex items-center gap-1.5 px-1 text-xs font-bold">
        <FaShuttleVan aria-hidden="true" />{t('travel.voucher.movements')}
      </legend>
      {visible.map((row, index) => {
        const route = formatTransportRoute(row);
        const commonRouteIndex = commonRoutes.findIndex((option) => formatTransportRoute(option) === route);
        const routeChoice = row.routeType === 'custom' ? 'custom' : commonRouteIndex >= 0 ? String(commonRouteIndex) : route ? 'itinerary' : '';
        const vehicle = row.vehiclePreset === 'Other' || (row.vehicle && !vehicles.includes(row.vehicle)) ? 'Other' : row.vehicle || '';
        return (
          <div key={row.movementId} className="grid items-end gap-2 rounded-lg border border-slate-200 bg-white p-2 sm:grid-cols-2 lg:grid-cols-[1fr_1.6fr_1fr_auto] dark:border-slate-700 dark:bg-slate-900">
            <label className="min-w-0 text-xs"><span className="inline-flex items-center gap-1"><FaCalendarAlt aria-hidden="true" />{t('travel.voucher.movement.date')}</span>
              <input className={classes} type="date" value={row.date || ''} onChange={(event) => update(row, { date: event.target.value }, 'date')} />
            </label>
            <label className="min-w-0 text-xs">{t('travel.voucher.transportRoute')}
              <select className={classes} value={routeChoice} onChange={(event) => {
                const value = event.target.value;
                const selected = commonRoutes[Number(value)];
                if (value === 'custom') update(row, { routeType: 'custom', kind: '' }, 'route');
                else if (value !== '' && selected) update(row, {
                  origin: selected.origin, destination: selected.destination || '', routeType: selected.routeType || '', kind: '',
                }, 'route');
              }}>
                <option value="" disabled>{t('travel.voucher.chooseTransportRoute')}</option>
                {routeChoice === 'itinerary' && <option value="itinerary">{route}</option>}
                {commonRoutes.map((option, optionIndex) => <option key={optionIndex} value={optionIndex}>{formatTransportRoute(option)}</option>)}
                <option value="custom">{t('travel.voucher.customTransportRoute')}</option>
              </select>
            </label>
            <label className="min-w-0 text-xs">{t('travel.voucher.movement.vehicle')}
              <select className={classes} value={vehicle} onChange={(event) => update(row, {
                vehiclePreset: event.target.value,
                vehicle: event.target.value === 'Other' ? '' : event.target.value,
              }, 'vehicle')}>
                <option value="" disabled>—</option>
                {vehicles.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            </label>
            {!disabled && <div className="flex items-center justify-end gap-1">
              <TravelRowAction icon={FaComment} title={t('travel.voucher.movement.remarks')} variant="secondary"
                onClick={() => setRemarksOpen((current) => ({ ...current, [row.movementId]: !current[row.movementId] }))} />
              <TravelRowAction icon={FaArrowUp} title={t('travel.voucher.moveMovementUp')} variant="secondary"
                disabled={index === 0} onClick={() => move(index, -1)} />
              <TravelRowAction icon={FaArrowDown} title={t('travel.voucher.moveMovementDown')} variant="secondary"
                disabled={index === visible.length - 1} onClick={() => move(index, 1)} />
              <TravelRowAction icon={FaTrash} title={t('travel.common.delete')} variant="delete" onClick={async () => {
                if (!(await confirm(t('travel.voucher.confirmRemoveMovement')))) return;
                onChange(rows.flatMap((entry) => entry.movementId !== row.movementId ? [entry]
                  : entry.sourceKey ? [{ ...entry, suppressed: true }] : []));
              }} />
            </div>}
            {routeChoice === 'custom' && ['origin', 'destination'].map((field) => <label key={field} className="min-w-0 text-xs">
              {t('travel.voucher.movement.' + field)}
              <input className={classes} value={row[field] || ''} onChange={(event) => update(row, { [field]: event.target.value }, 'route')} />
            </label>)}
            {vehicle === 'Other' && <label className="min-w-0 text-xs">{t('travel.voucher.customVehicle')}
              <input className={classes} value={row.vehicle || ''} onChange={(event) => update(row, { vehicle: event.target.value }, 'vehicle')} />
            </label>}
            {(row.remarks || remarksOpen[row.movementId]) && <label className="col-span-full text-xs">{t('travel.voucher.movement.remarks')}
              <input className={classes} value={row.remarks || ''} onChange={(event) => update(row, { remarks: event.target.value }, 'remarks')} />
            </label>}
          </div>
        );
      })}
      {!disabled && <div className="flex flex-wrap gap-2">
        <TravelActionButton icon={FaPlus} variant="secondary"
          onClick={() => onChange([...rows, { movementId: keyFor(), vehicle: 'Bus' }])}>{t('travel.voucher.addMovement')}</TravelActionButton>
        <TravelActionButton icon={FaRedo} variant="secondary" onClick={async () => {
          if (!(await confirm(t('travel.voucher.confirmResetTransport')))) return;
          onChange(rows.filter((row) => !row.sourceKey), false);
        }}>{t('travel.voucher.resetTransport')}</TravelActionButton>
      </div>}
    </fieldset>
  );
}
