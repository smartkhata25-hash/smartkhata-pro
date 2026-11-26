import React from 'react';
import { FaCalendarAlt } from 'react-icons/fa';

const colorClasses = {
  from: {
    empty: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100',
    selected: 'border-emerald-500 bg-emerald-600 text-white shadow-emerald-200',
  },
  to: {
    empty: 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100',
    selected: 'border-amber-500 bg-amber-500 text-white shadow-amber-200',
  },
};

const CompactDateInput = ({ value = '', onChange, label, variant = 'from', min, max }) => {
  const colors = colorClasses[variant] || colorClasses.from;
  const title = value ? `${label}: ${value}` : label;

  return (
    <label
      title={title}
      className={`relative inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border shadow-sm transition focus-within:ring-2 focus-within:ring-blue-200 ${
        value ? colors.selected : colors.empty
      }`}
    >
      <FaCalendarAlt aria-hidden="true" className="pointer-events-none text-sm" />
      <input
        type="date"
        value={value}
        min={min}
        max={max}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </label>
  );
};

export default CompactDateInput;
