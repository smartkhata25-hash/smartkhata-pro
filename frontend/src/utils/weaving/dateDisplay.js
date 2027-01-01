import { formatBusinessDateForDisplay, formatTimestampForDisplay } from '../localDateTime';

export const formatWeavingDate = (value, options = {}) =>
  formatBusinessDateForDisplay(value, { ...options, month: '2-digit' }).replace(/\//g, '-');

export const formatWeavingTimestamp = (value) =>
  formatTimestampForDisplay(value, { month: '2-digit' }).replace(/\//g, '-');

export const formatWeavingDateWithTime = (value, time) => {
  const date = formatWeavingDate(value);
  return date !== '-' && time ? `${date} ${String(time).trim().slice(0, 5)}` : date;
};
