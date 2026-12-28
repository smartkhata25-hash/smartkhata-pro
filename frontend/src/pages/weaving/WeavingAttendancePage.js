import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  FaBan,
  FaCalendarCheck,
  FaCalendarDay,
  FaChevronLeft,
  FaCheck,
  FaChevronDown,
  FaChevronRight,
  FaList,
  FaLock,
  FaLockOpen,
  FaSave,
  FaSearch,
  FaSync,
  FaTimes,
} from 'react-icons/fa';

import { t } from '../../i18n/i18n';
import {
  getWeavingAttendanceMeta,
  getWeavingAttendanceHistory,
  getWeavingAttendanceSession,
  getWeavingWorkPeriodState,
  saveWeavingAttendanceSession,
  startWeavingWorkPeriod,
  swapWeavingAttendanceOrder,
} from '../../services/weavingAttendanceService';
import { getBusinessDateInputValue } from '../../utils/localDateTime';
import { hasPermission } from '../../utils/permissionHelper';
import {
  requestWeavingConfirmation,
  useWeavingFeedback,
} from '../../components/weaving/WeavingFeedbackModal';

const EMPTY_LOCK = {
  locked: false,
  canEdit: false,
  canManage: false,
  canOverride: false,
  reason: 'open',
  affectsFinalizedPayroll: false,
};

const STATUS_CONFIG = {
  present: {
    labelKey: 'weaving.attendance.presentShort',
    titleKey: 'weaving.attendance.present',
    active:
      'border-emerald-500 bg-gradient-to-br from-emerald-500 to-emerald-600 text-white shadow-sm',
    idle: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100',
  },
  absent: {
    labelKey: 'weaving.attendance.absentShort',
    titleKey: 'weaving.attendance.absent',
    active: 'border-rose-500 bg-gradient-to-br from-rose-500 to-rose-600 text-white shadow-sm',
    idle: 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100',
  },
  leave: {
    labelKey: 'weaving.attendance.leaveShort',
    titleKey: 'weaving.attendance.leave',
    active:
      'border-amber-400 bg-gradient-to-br from-amber-400 to-amber-500 text-amber-950 shadow-sm',
    idle: 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100',
  },
};

const getUnitLabel = (unit = {}) =>
  unit.label || (unit.name ? `Unit ${unit.unitNo} - ${unit.name}` : `Unit ${unit.unitNo || ''}`);

const normalizeRows = (rows = []) =>
  rows.map((row) => ({
    ...row,
    status: row.status || '',
    otHours: row.otHours === 0 || row.otHours === '0' ? '' : row.otHours || '',
    replacementEmployeeId: row.replacementEmployeeId || '',
  }));

const getErrorMessage = (error, fallbackKey) =>
  error?.response?.data?.message || error?.message || t(fallbackKey);

const rowMatches = ({ row, departmentId, search }) => {
  if (departmentId && row.departmentId !== departmentId) {
    return false;
  }

  const query = search.trim().toLowerCase();

  if (!query) return true;

  return [row.employeeName, row.employeeNo, row.departmentName, row.designationName]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(query));
};

const buildSummary = (rows = []) =>
  rows.reduce(
    (summary, row) => {
      summary.total += 1;

      if (row.status === 'present') summary.present += 1;
      if (row.status === 'absent') summary.absent += 1;
      if (row.status === 'leave') summary.leave += 1;

      if (Number(row.otHours || 0) > 0) {
        summary.ot += 1;
      }

      if (row.isDoubleDuty || String(row.dutyType || '').includes('double')) {
        summary.double += 1;
      }

      return summary;
    },
    {
      total: 0,
      present: 0,
      absent: 0,
      leave: 0,
      ot: 0,
      double: 0,
    }
  );

const shiftDate = (date, days) => {
  const value = new Date(`${date}T12:00:00`);
  value.setDate(value.getDate() + days);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const formatMobileDate = (date) => {
  const [, month = '', day = ''] = String(date || '').split('-');
  return day && month ? `${day}/${month}` : '—';
};

const StatChip = ({ labelKey, value, tone = 'slate' }) => {
  const tones = {
    slate: 'border-slate-200 bg-white text-slate-700',
    green: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    red: 'border-rose-200 bg-rose-50 text-rose-700',
    amber: 'border-amber-200 bg-amber-50 text-amber-800',
    cyan: 'border-cyan-200 bg-cyan-50 text-cyan-700',
    indigo: 'border-indigo-200 bg-indigo-50 text-indigo-700',
  };

  return (
    <span
      className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-extrabold shadow-sm md:h-10 md:px-3 ${
        tones[tone] || tones.slate
      }`}
    >
      <span className="whitespace-nowrap">{t(labelKey)}</span>
      <span className="text-sm font-black">{value}</span>
    </span>
  );
};

const StatusButton = ({ status, selected, disabled, onClick }) => {
  const config = STATUS_CONFIG[status];

  return (
    <button
      type="button"
      title={t(config.titleKey)}
      aria-label={t(config.titleKey)}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border text-xs font-black transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-cyan-500 disabled:cursor-not-allowed disabled:opacity-40 md:h-9 md:w-9 md:text-sm ${
        selected ? config.active : config.idle
      }`}
    >
      {t(config.labelKey)}
    </button>
  );
};

const DutyBadge = ({ row }) => {
  const dutyType = String(row.dutyType || '').toLowerCase();

  if (
    dutyType === 'double_replacement' ||
    dutyType === 'double-replacement' ||
    dutyType === 'double replacement'
  ) {
    return (
      <span className="inline-flex whitespace-nowrap rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[10px] font-extrabold text-indigo-700 md:text-xs">
        Double + Replacement
      </span>
    );
  }

  if (dutyType === 'replacement') {
    return (
      <span className="inline-flex whitespace-nowrap rounded-md border border-cyan-200 bg-cyan-50 px-2 py-1 text-[10px] font-extrabold text-cyan-700 md:text-xs">
        Replacement
      </span>
    );
  }

  if (dutyType === 'double' || row.isDoubleDuty) {
    return (
      <span className="inline-flex whitespace-nowrap rounded-md border border-violet-200 bg-violet-50 px-2 py-1 text-[10px] font-extrabold text-violet-700 md:text-xs">
        Double
      </span>
    );
  }

  return <span className="text-slate-300">—</span>;
};

export const ReplacementSelect = ({ row, options, assignedIds, selectedShiftId, disabled, onChange }) => {
  const inputId = useId();
  const listboxId = `${inputId}-replacement-listbox`;
  const wrapperRef = useRef(null);
  const dropdownRef = useRef(null);
  const optionRefs = useRef([]);

  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [dropdownStyle, setDropdownStyle] = useState(null);
  const [activeIndex, setActiveIndex] = useState(-1);

  const selected = options.find((option) => option._id === row.replacementEmployeeId);

  const updateDropdownPosition = useCallback(() => {
    if (!wrapperRef.current || !open) return;

    const rect = wrapperRef.current.getBoundingClientRect();

    const viewportWidth = document.documentElement.clientWidth;

    const desktop = viewportWidth >= 768;

    const desiredWidth = desktop ? 350 : 280;

    const availableWidth = Math.max(220, viewportWidth - 16);

    const width = Math.min(desiredWidth, availableWidth);

    let left = rect.left;

    if (left + width > viewportWidth - 8) {
      left = viewportWidth - width - 8;
    }

    if (left < 8) {
      left = 8;
    }

    setDropdownStyle({
      position: 'fixed',
      top: rect.bottom + 5,
      left,
      width,
      zIndex: 99999,
    });
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return undefined;

    updateDropdownPosition();

    const handlePositionChange = () => {
      updateDropdownPosition();
    };

    window.addEventListener('resize', handlePositionChange);

    /*
     * Capture scroll from page AND nested scroll containers.
     * This keeps the floating menu attached to its input.
     */
    window.addEventListener('scroll', handlePositionChange, true);

    return () => {
      window.removeEventListener('resize', handlePositionChange);

      window.removeEventListener('scroll', handlePositionChange, true);
    };
  }, [open, updateDropdownPosition]);

  useEffect(() => {
    const handleOutside = (event) => {
      const clickedInput = wrapperRef.current?.contains(event.target);

      const clickedDropdown = dropdownRef.current?.contains(event.target);

      if (!clickedInput && !clickedDropdown) {
        setOpen(false);
        setSearch('');
        setActiveIndex(-1);
      }
    };

    document.addEventListener('mousedown', handleOutside);

    return () => {
      document.removeEventListener('mousedown', handleOutside);
    };
  }, []);

  const filteredOptions = useMemo(() => {
    const query = search.trim().toLowerCase();

    return options.filter((option) => {
      if (option._id === row.employeeId) {
        return false;
      }

      if (option.shiftId === selectedShiftId) {
        return false;
      }

      if (assignedIds.has(option._id) && option._id !== row.replacementEmployeeId) {
        return false;
      }

      if (!query) return true;

      return [
        option.name,
        option.employeeNo,
        option.shiftName,
        option.designationName,
        option.departmentName,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query));
    });
  }, [options, row.employeeId, row.replacementEmployeeId, assignedIds, selectedShiftId, search]);

  const navigationKey = filteredOptions.map((option) => option._id).join('|');

  useEffect(() => {
    setActiveIndex(-1);
  }, [navigationKey]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;

    optionRefs.current[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, open]);

  if (row.generatedByReplacement) {
    return (
      <span className="block max-w-[130px] truncate text-[10px] font-bold text-slate-500 md:max-w-[210px] md:text-xs">
        {row.replacementForEmployeeName ? `For ${row.replacementForEmployeeName}` : '—'}
      </span>
    );
  }

  const selectedLabel = selected
    ? `${selected.name}${selected.employeeNo ? ` — ${selected.employeeNo}` : ''}`
    : '';

  const openDropdown = () => {
    if (disabled) return;

    setSearch('');
    setActiveIndex(-1);
    setOpen(true);
  };

  const closeDropdown = () => {
    setOpen(false);
    setSearch('');
    setActiveIndex(-1);
  };

  const selectReplacement = (replacementId) => {
    onChange(replacementId);
    closeDropdown();
  };

  const handleKeyDown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();

      if (!open) {
        setSearch('');
        setOpen(true);
      }

      const itemCount = filteredOptions.length + 1;

      setActiveIndex((current) => {
        if (current < 0) return event.key === 'ArrowDown' ? 0 : itemCount - 1;

        const direction = event.key === 'ArrowDown' ? 1 : -1;
        return (current + direction + itemCount) % itemCount;
      });
      return;
    }

    if (event.key === 'Enter' && open) {
      event.preventDefault();
      event.stopPropagation();

      if (activeIndex === 0) selectReplacement('');
      else if (activeIndex > 0) {
        const option = filteredOptions[activeIndex - 1];

        if (option) selectReplacement(option._id);
      }
      return;
    }

    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      closeDropdown();
    }
  };

  return (
    <>
      <div ref={wrapperRef} className="relative min-w-[125px] md:min-w-[210px]">
        <div
          className={`flex h-8 items-center rounded-lg border bg-white shadow-sm transition md:h-9 ${
            open
              ? 'border-cyan-500 ring-2 ring-cyan-100'
              : 'border-slate-200 hover:border-slate-300'
          } ${disabled ? 'cursor-not-allowed bg-slate-100 opacity-60' : ''}`}
        >
          <FaSearch aria-hidden="true" className="ml-2 h-3 w-3 flex-shrink-0 text-slate-400" />

          <input
            id={inputId}
            type="text"
            disabled={disabled}
            value={open ? search : selectedLabel}
            placeholder={selectedLabel || t('weaving.attendance.searchReplacement')}
            onFocus={openDropdown}
            onClick={openDropdown}
            onKeyDown={handleKeyDown}
            onChange={(event) => {
              if (disabled) return;

              setSearch(event.target.value);
              setActiveIndex(-1);
              setOpen(true);
            }}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listboxId : undefined}
            aria-activedescendant={
              open && activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined
            }
            className="h-full min-w-0 flex-1 border-0 bg-transparent px-1.5 text-[10px] font-bold text-slate-700 outline-none placeholder:text-slate-400 md:text-xs"
          />

          {selected && !disabled ? (
            <button
              type="button"
              title={t('weaving.attendance.noReplacement')}
              onClick={(event) => {
                event.stopPropagation();
                onChange('');
                closeDropdown();
              }}
              className="mr-1 inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
            >
              <FaTimes aria-hidden="true" className="h-2.5 w-2.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={disabled}
              onClick={(event) => {
                event.stopPropagation();

                if (disabled) return;

                if (open) {
                  closeDropdown();
                } else {
                  openDropdown();
                }
              }}
              className="mr-1 inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-50"
            >
              <FaChevronDown
                aria-hidden="true"
                className={`h-2.5 w-2.5 transition-transform ${open ? 'rotate-180' : ''}`}
              />
            </button>
          )}
        </div>
      </div>

      {open &&
        !disabled &&
        dropdownStyle &&
        createPortal(
          <div
            ref={dropdownRef}
            style={dropdownStyle}
            className="rounded-xl border border-slate-200 bg-white shadow-2xl"
          >
            <div
              id={listboxId}
              role="listbox"
              className="max-h-[260px] overflow-y-auto rounded-xl bg-white p-1.5"
            >
              <button
                type="button"
                id={`${listboxId}-option-0`}
                role="option"
                aria-selected={!row.replacementEmployeeId}
                ref={(node) => { optionRefs.current[0] = node; }}
                onMouseEnter={() => setActiveIndex(0)}
                onClick={() => selectReplacement('')}
                className={`flex w-full items-center rounded-lg px-2.5 py-2 text-left text-xs font-bold text-slate-500 transition hover:bg-slate-50 ${activeIndex === 0 ? 'bg-slate-100 ring-1 ring-inset ring-cyan-300' : ''}`}
              >
                {t('weaving.attendance.noReplacement')}
              </button>

              {filteredOptions.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs font-semibold text-slate-400">
                  {t('weaving.attendance.noReplacementFound')}
                </div>
              ) : (
                filteredOptions.map((option, optionIndex) => {
                  const index = optionIndex + 1;

                  return (
                  <button
                    type="button"
                    key={option._id}
                    id={`${listboxId}-option-${index}`}
                    role="option"
                    aria-selected={option._id === row.replacementEmployeeId}
                    ref={(node) => { optionRefs.current[index] = node; }}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => selectReplacement(option._id)}
                    className={`block w-full rounded-lg px-2.5 py-2 text-left transition hover:bg-cyan-50 ${
                      activeIndex === index
                        ? 'bg-cyan-100 ring-1 ring-inset ring-cyan-400'
                        : option._id === row.replacementEmployeeId ? 'bg-cyan-50' : ''
                    }`}
                  >
                    <span className="block truncate text-xs font-extrabold text-slate-900 md:text-sm">
                      {option.name}
                      {option.employeeNo ? ` — ${option.employeeNo}` : ''}
                    </span>

                    <span className="mt-0.5 block truncate text-[10px] font-semibold text-slate-500 md:text-[11px]">
                      {[option.shiftName, option.designationName, option.departmentName]
                        .filter(Boolean)
                        .join(' • ')}
                    </span>
                  </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

const AttendanceHistory = ({ meta, filterClass }) => {
  const today = getBusinessDateInputValue();
  const [filters, setFilters] = useState({
    dateFrom: shiftDate(today, -30),
    dateTo: today,
    employeeId: '',
    departmentId: '',
    shiftId: '',
    status: '',
  });
  const [result, setResult] = useState({ rows: [], pagination: { page: 1, pages: 1, total: 0 } });
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  const loadHistory = useCallback(
    async (page = 1) => {
      try {
        setLoading(true);
        setLoadError('');
        setResult(await getWeavingAttendanceHistory({ ...filters, page, limit: 25 }));
      } catch (error) {
        setLoadError(getErrorMessage(error, 'weaving.attendance.messages.historyFailed'));
      } finally {
        setLoading(false);
      }
    },
    [filters]
  );

  useEffect(() => {
    loadHistory(1);
  }, [loadHistory]);
  const patch = (field, value) => setFilters((current) => ({ ...current, [field]: value }));
  const duty = (row) =>
    row.dutyType === 'replacement' || row.dutyType === 'double_replacement'
      ? t('weaving.attendance.replacement')
      : row.isDoubleDuty
        ? t('weaving.attendance.doubleDuty')
        : '—';

  return (
    <div className="space-y-3 border-t border-slate-100 pt-3">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-6">
        <input
          aria-label={t('weaving.attendance.fromDate')}
          type="date"
          className={filterClass}
          value={filters.dateFrom}
          onChange={(event) => patch('dateFrom', event.target.value)}
        />
        <input
          aria-label={t('weaving.attendance.toDate')}
          type="date"
          className={filterClass}
          value={filters.dateTo}
          onChange={(event) => patch('dateTo', event.target.value)}
        />
        <select
          aria-label={t('weaving.attendance.employee')}
          className={filterClass}
          value={filters.employeeId}
          onChange={(event) => patch('employeeId', event.target.value)}
        >
          <option value="">{t('weaving.attendance.allEmployees')}</option>
          {meta.employees.map((row) => (
            <option key={row._id} value={row._id}>
              {row.name}
              {row.employeeNo ? ` - ${row.employeeNo}` : ''}
            </option>
          ))}
        </select>
        <select
          aria-label={t('weaving.attendance.department')}
          className={filterClass}
          value={filters.departmentId}
          onChange={(event) => patch('departmentId', event.target.value)}
        >
          <option value="">{t('weaving.attendance.allDepartments')}</option>
          {meta.departments.map((row) => (
            <option key={row._id} value={row._id}>
              {row.name}
            </option>
          ))}
        </select>
        <select
          aria-label={t('weaving.attendance.shift')}
          className={filterClass}
          value={filters.shiftId}
          onChange={(event) => patch('shiftId', event.target.value)}
        >
          <option value="">{t('weaving.attendance.allShifts')}</option>
          {meta.shifts.map((row) => (
            <option key={row._id} value={row._id}>
              {row.name}
            </option>
          ))}
        </select>
        <select
          aria-label={t('weaving.attendance.status')}
          className={filterClass}
          value={filters.status}
          onChange={(event) => patch('status', event.target.value)}
        >
          <option value="">{t('weaving.attendance.allStatuses')}</option>
          {['present', 'absent', 'leave'].map((status) => (
            <option key={status} value={status}>
              {t(`weaving.attendance.${status}`)}
            </option>
          ))}
        </select>
      </div>
      {loadError && (
        <p className="rounded-lg bg-rose-50 p-3 text-sm font-bold text-rose-700">{loadError}</p>
      )}
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table data-wv-grid="attendance" className="min-w-[900px] w-full text-xs">
          <thead className="bg-slate-900 text-white">
            <tr>
              {[
                'date',
                'employee',
                'employeeNo',
                'department',
                'shift',
                'status',
                'otHoursShort',
                'duty',
                'note',
              ].map((key) => (
                <th key={key} className="px-3 py-2.5 text-left">
                  {t(`weaving.attendance.${key}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y font-bold text-slate-700">
            {!loading &&
              result.rows.map((row) => (
                <tr key={row._id} className="even:bg-slate-50">
                  <td className="px-3 py-2">{row.attendanceDate}</td>
                  <td className="px-3 py-2 font-bold">{row.employeeName}</td>
                  <td className="px-3 py-2">{row.employeeNo || '—'}</td>
                  <td className="px-3 py-2">{row.departmentName || '—'}</td>
                  <td className="px-3 py-2">{row.shiftName || '—'}</td>
                  <td className="px-3 py-2 font-bold capitalize">
                    {t(`weaving.attendance.${row.status}`)}
                  </td>
                  <td className="px-3 py-2">{row.otHours || '—'}</td>
                  <td className="px-3 py-2">{duty(row)}</td>
                  <td className="px-3 py-2">{row.note || '—'}</td>
                </tr>
              ))}
          </tbody>
        </table>
        {loading && (
          <div className="p-8 text-center text-sm font-bold text-slate-500">
            {t('common.loading')}
          </div>
        )}
        {!loading && !result.rows.length && (
          <div className="p-8 text-center text-sm font-bold text-slate-500">
            {t('weaving.attendance.messages.emptyHistory')}
          </div>
        )}
      </div>
      <div className="flex items-center justify-between text-xs font-bold text-slate-600">
        <span>
          {result.pagination.total} {t('weaving.attendance.records')}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading || result.pagination.page <= 1}
            onClick={() => loadHistory(result.pagination.page - 1)}
            className="h-8 rounded-lg border bg-white px-3 disabled:opacity-40"
          >
            {t('weaving.attendance.previous')}
          </button>
          <span>
            {result.pagination.page} / {result.pagination.pages}
          </span>
          <button
            type="button"
            disabled={loading || result.pagination.page >= result.pagination.pages}
            onClick={() => loadHistory(result.pagination.page + 1)}
            className="h-8 rounded-lg border bg-white px-3 disabled:opacity-40"
          >
            {t('weaving.attendance.next')}
          </button>
        </div>
      </div>
    </div>
  );
};

const WeavingAttendancePage = () => {
  const mobileDateInputRef = useRef(null);
  const [view, setView] = useState('mark');
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);
  const [date, setDate] = useState(getBusinessDateInputValue());

  const [unitId, setUnitId] = useState('');
  const [shiftId, setShiftId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [search, setSearch] = useState('');

  const [meta, setMeta] = useState({
    units: [],
    departments: [],
    shifts: [],
    employees: [],
  });

  const [rows, setRows] = useState([]);
  const savedRowsRef = useRef([]);

  const [replacementOptions, setReplacementOptions] = useState([]);

  const [lock, setLock] = useState(EMPTY_LOCK);

  const [loadingMeta, setLoadingMeta] = useState(true);

  const [loadingRows, setLoadingRows] = useState(false);

  const [saving, setSaving] = useState(false);
  const [reorderSaving, setReorderSaving] = useState(false);
  const [dragEmployeeId, setDragEmployeeId] = useState('');
  const [dragOverEmployeeId, setDragOverEmployeeId] = useState('');
  const [workPeriod, setWorkPeriod] = useState(null);

  const [error, setError] = useState('');
  useWeavingFeedback(error, setError, { type: 'error' });

  const localCanManage =
    hasPermission('weaving.attendance.manage') || hasPermission('weaving.attendance.override');

  const canEdit = lock.canEdit && localCanManage && !saving && !loadingRows;

  const hasSelection = Boolean(date && unitId && shiftId);
  const reorderFiltered = Boolean(departmentId || search.trim());
  const canReorder =
    localCanManage && hasSelection && !loadingRows && !saving && !reorderSaving && !reorderFiltered;

  useEffect(() => {
    let cancelled = false;
    getWeavingWorkPeriodState(date)
      .then((result) => { if (!cancelled) setWorkPeriod(result); })
      .catch(() => { if (!cancelled) setWorkPeriod(null); });
    return () => { cancelled = true; };
  }, [date]);

  const startAttendancePeriod = async () => {
    setSaving(true);
    try {
      const state = await startWeavingWorkPeriod({ startDate: date });
      setWorkPeriod(state);
    } catch (startError) {
      setError(getErrorMessage(startError, 'weaving.attendance.messages.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const openMobileDatePicker = () => {
    const input = mobileDateInputRef.current;
    if (!input) return;

    try {
      if (typeof input.showPicker === 'function') {
        input.showPicker();
        return;
      }
    } catch {
      // Fall through to the native click fallback.
    }

    input.focus();
    input.click();
  };

  useEffect(() => {
    let cancelled = false;

    const loadMeta = async () => {
      try {
        setLoadingMeta(true);
        setError('');

        const result = await getWeavingAttendanceMeta();

        if (cancelled) return;

        setMeta({
          units: Array.isArray(result?.units) ? result.units : [],
          departments: Array.isArray(result?.departments) ? result.departments : [],
          shifts: Array.isArray(result?.shifts) ? result.shifts : [],
          employees: Array.isArray(result?.employees) ? result.employees : [],
        });

        if (result?.date) {
          setDate(result.date);
        }

        if (Array.isArray(result?.units) && result.units.length === 1) {
          setUnitId((current) => current || result.units[0]._id);
        }

        if (Array.isArray(result?.shifts) && result.shifts.length === 1) {
          setShiftId((current) => current || result.shifts[0]._id);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(getErrorMessage(loadError, 'weaving.attendance.messages.metaFailed'));
        }
      } finally {
        if (!cancelled) {
          setLoadingMeta(false);
        }
      }
    };

    loadMeta();

    return () => {
      cancelled = true;
    };
  }, []);

  const loadSession = useCallback(async () => {
    if (!date || !unitId || !shiftId) {
      setRows([]);
      setReplacementOptions([]);
      setLock(EMPTY_LOCK);
      return;
    }

    setLoadingRows(true);
    setError('');

    try {
      const result = await getWeavingAttendanceSession({
        date,
        unitId,
        shiftId,
      });

      const loadedRows = normalizeRows(result?.rows || []);
      setRows(loadedRows);
      savedRowsRef.current = loadedRows;

      setReplacementOptions(
        Array.isArray(result?.replacementOptions) ? result.replacementOptions : []
      );

      setLock(result?.lock || EMPTY_LOCK);
    } catch (loadError) {
      setRows([]);
      setReplacementOptions([]);
      setLock(EMPTY_LOCK);

      setError(getErrorMessage(loadError, 'weaving.attendance.messages.loadFailed'));
    } finally {
      setLoadingRows(false);
    }
  }, [date, unitId, shiftId]);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  const selectedShift = useMemo(
    () => meta.shifts.find((shift) => shift._id === shiftId) || null,
    [meta.shifts, shiftId]
  );

  const visibleRows = useMemo(
    () =>
      rows.filter((row) =>
        rowMatches({
          row,
          departmentId,
          search,
        })
      ),
    [rows, departmentId, search]
  );

  const summary = useMemo(() => buildSummary(visibleRows), [visibleRows]);
  const pending = useMemo(
    () => rows.filter((row) => !row.generatedByReplacement && !row.status).length,
    [rows]
  );

  const assignedReplacementIds = useMemo(
    () => new Set(rows.map((row) => row.replacementEmployeeId).filter(Boolean)),
    [rows]
  );

  const updateRow = (employeeId, updater) => {
    setRows((current) =>
      current.map((row) => {
        if (row.employeeId !== employeeId || row.generatedByReplacement) {
          return row;
        }

        return updater(row);
      })
    );
  };

  const setRowStatus = (row, status) => {
    updateRow(row.employeeId, (current) => ({
      ...current,
      status,
      note: '',
      isFactoryHoliday: false,
      otHours: status === 'present' ? current.otHours : '',
      replacementEmployeeId: status === 'absent' ? current.replacementEmployeeId : '',
    }));
  };

  const setRowOt = (row, value) => {
    if (value && !/^\d{0,2}(\.\d{0,2})?$/.test(value)) {
      return;
    }

    if (Number(value) > 24) return;

    updateRow(row.employeeId, (current) => ({
      ...current,
      status: value ? 'present' : current.status,
      otHours: value,
      replacementEmployeeId: '',
    }));
  };

  const setRowReplacement = (row, replacementEmployeeId) => {
    updateRow(row.employeeId, (current) => ({
      ...current,
      replacementEmployeeId,
      status: replacementEmployeeId ? 'absent' : current.status,
      isFactoryHoliday: false,
      otHours: replacementEmployeeId ? '' : current.otHours,
    }));
  };

  const swapDisplayedRows = (currentRows, employeeAId, employeeBId) => {
    const next = [...currentRows];
    const employeeAIndex = next.findIndex(
      (row) => !row.generatedByReplacement && row.employeeId === employeeAId
    );
    const employeeBIndex = next.findIndex(
      (row) => !row.generatedByReplacement && row.employeeId === employeeBId
    );

    if (employeeAIndex < 0 || employeeBIndex < 0) return currentRows;

    [next[employeeAIndex], next[employeeBIndex]] = [next[employeeBIndex], next[employeeAIndex]];
    return next;
  };

  const swapAttendanceRows = async (employeeAId, employeeBId) => {
    if (!canReorder || !employeeAId || !employeeBId || employeeAId === employeeBId) return;

    setRows((current) => swapDisplayedRows(current, employeeAId, employeeBId));
    setReorderSaving(true);

    try {
      await swapWeavingAttendanceOrder({ employeeAId, employeeBId });
    } catch (swapError) {
      setRows((current) => swapDisplayedRows(current, employeeAId, employeeBId));
      setError(getErrorMessage(swapError, 'weaving.attendance.messages.loadFailed'));
    } finally {
      setReorderSaving(false);
      setDragEmployeeId('');
      setDragOverEmployeeId('');
    }
  };

  const beginRowReorder = (event, row) => {
    if (!canReorder || row.generatedByReplacement) return;

    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDragEmployeeId(row.employeeId);
    setDragOverEmployeeId(row.employeeId);
  };

  const moveRowReorder = (event) => {
    if (!dragEmployeeId) return;

    const targetRow = document.elementFromPoint(event.clientX, event.clientY)?.closest(
      'tr[data-reorder-employee-id]'
    );
    const targetEmployeeId = targetRow?.dataset?.reorderEmployeeId || '';
    if (targetEmployeeId) setDragOverEmployeeId(targetEmployeeId);
  };

  const finishRowReorder = (event) => {
    if (!dragEmployeeId) return;

    event.currentTarget.releasePointerCapture?.(event.pointerId);
    const sourceEmployeeId = dragEmployeeId;
    const targetRow = document.elementFromPoint(event.clientX, event.clientY)?.closest(
      'tr[data-reorder-employee-id]'
    );
    const targetEmployeeId = targetRow?.dataset?.reorderEmployeeId || dragOverEmployeeId;
    setDragEmployeeId('');
    setDragOverEmployeeId('');
    swapAttendanceRows(sourceEmployeeId, targetEmployeeId);
  };

  const isVisible = useCallback(
    (row) =>
      rowMatches({
        row,
        departmentId,
        search,
      }),
    [departmentId, search]
  );

  const markBlankVisiblePresent = () => {
    setRows((current) =>
      current.map((row) => {
        if (!isVisible(row) || row.generatedByReplacement || row.status) {
          return row;
        }

        return {
          ...row,
          status: 'present',
        };
      })
    );
  };

  const overwriteVisible = async (status) => {
    const messageKey =
      status === 'absent'
        ? 'weaving.attendance.messages.confirmAllAbsent'
        : 'weaving.attendance.messages.confirmAllLeave';

    if (!(await requestWeavingConfirmation({ message: t(messageKey) }))) {
      return;
    }

    const visibleOriginalIds = new Set(
      rows
        .filter((row) => isVisible(row) && !row.generatedByReplacement)
        .map((row) => row.employeeId)
    );

    setRows((current) =>
      current
        .filter(
          (row) =>
            !(row.generatedByReplacement && visibleOriginalIds.has(row.replacementForEmployeeId))
        )
        .map((row) => {
          if (!isVisible(row) || row.generatedByReplacement) {
            return row;
          }

          return {
            ...row,
            status,
            note: '',
            otHours: '',
            replacementEmployeeId: '',
          };
        })
    );
  };

  const markHoliday = async () => {
    const hasExisting = rows.some(
      (row) =>
        row.status || Number(row.otHours || 0) > 0 || row.replacementEmployeeId || row.isDoubleDuty
    );
    const message = hasExisting
      ? t('weaving.attendance.messages.confirmHolidayReplace')
      : t('weaving.attendance.messages.confirmHoliday');
    if (!(await requestWeavingConfirmation({ message }))) return;

    setRows((current) =>
      current
        .filter((row) => !row.generatedByReplacement)
        .map((row) => ({
          ...row,
          status: 'leave',
          note: t('weaving.attendance.holidayNote'),
          isFactoryHoliday: true,
          otHours: '',
          replacementEmployeeId: '',
        }))
    );
  };

  const buildPayloadRows = () =>
    rows.map((row) => ({
      employeeId: row.employeeId,
      status: row.status,
      otHours: row.otHours || 0,
      replacementEmployeeId: row.replacementEmployeeId || '',
      note: row.note || '',
      isFactoryHoliday: row.isFactoryHoliday === true,
      generatedByReplacement: row.generatedByReplacement,
      replacementForEmployeeId: row.replacementForEmployeeId || '',
    }));

  const saveAttendance = async () => {
    if (!hasSelection) {
      setError(t('weaving.attendance.messages.selectRequired'));
      return;
    }

    if (!localCanManage) {
      setError(t('weaving.attendance.messages.noManagePermission'));
      return;
    }

    if (!lock.canEdit) {
      setError(t('weaving.attendance.messages.locked'));
      return;
    }

    const comparable = (items) => JSON.stringify(items.map((row) => ({
      employeeId: row.employeeId,
      status: row.status || '',
      otHours: Number(row.otHours || 0),
      replacementEmployeeId: row.replacementEmployeeId || '',
      note: row.note || '',
      isFactoryHoliday: row.isFactoryHoliday === true,
    })));
    if (
      lock.affectsFinalizedPayroll &&
      comparable(rows) !== comparable(savedRowsRef.current) &&
      !(await requestWeavingConfirmation({
        message: "This attendance is part of a finalized payroll. Saving this correction will automatically revise the employee's payroll and accounts.",
      }))
    ) return;

    try {
      setSaving(true);
      setError('');

      const result = await saveWeavingAttendanceSession({
        date,
        unitId,
        shiftId,
        rows: buildPayloadRows(),
      });

      const savedRows = normalizeRows(result?.rows || []);
      setRows(savedRows);
      savedRowsRef.current = savedRows;

      setReplacementOptions(
        Array.isArray(result?.replacementOptions) ? result.replacementOptions : []
      );

      setLock(result?.lock || EMPTY_LOCK);
    } catch (saveError) {
      setError(getErrorMessage(saveError, 'weaving.attendance.messages.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const filterClass =
    'h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 shadow-sm outline-none transition hover:border-slate-300 focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 md:h-10 md:text-sm';

  return (
    <div
      className={`${
        view === 'mark'
          ? 'flex h-full min-h-0 flex-col gap-3 overflow-hidden'
          : 'min-h-full space-y-3 overflow-x-hidden'
      } min-w-0 bg-gradient-to-br from-slate-50 via-white to-cyan-50/60 p-2.5 sm:p-3 md:block md:h-auto md:min-h-full md:space-y-3 md:overflow-x-hidden md:overflow-y-visible md:p-4 lg:p-5`}
    >
      <header className="flex-shrink-0 overflow-visible rounded-xl border border-cyan-100 bg-white shadow-sm">
        <div className="h-1 w-full bg-gradient-to-r from-slate-800 via-cyan-500 to-emerald-500" />

        <div className="space-y-3 px-3 py-3 md:px-4 md:py-3.5">
          <div className="flex min-w-0 items-center gap-1 overflow-hidden md:hidden">
            <div className="flex flex-shrink-0 items-center gap-0.5 border-r border-slate-200 pr-1">
              <button
                type="button"
                title={t('weaving.attendance.markAttendance')}
                aria-label={t('weaving.attendance.markAttendance')}
                onClick={() => setView('mark')}
                className={`inline-flex h-7 w-7 items-center justify-center rounded-md text-xs transition ${
                  view === 'mark'
                    ? 'bg-cyan-700 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                <FaCalendarCheck />
              </button>
              <button
                type="button"
                title={t('weaving.attendance.attendanceList')}
                aria-label={t('weaving.attendance.attendanceList')}
                onClick={() => setView('list')}
                className={`inline-flex h-7 w-7 items-center justify-center rounded-md text-xs transition ${
                  view === 'list'
                    ? 'bg-cyan-700 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                <FaList />
              </button>
            </div>

            <div className="flex min-w-0 flex-1 items-center justify-between gap-0.5 text-[9px] font-black">
              <span className="whitespace-nowrap rounded border border-slate-200 bg-white px-1 py-1 text-slate-700">T {summary.total}</span>
              <span className="whitespace-nowrap rounded border border-emerald-200 bg-emerald-50 px-1 py-1 text-emerald-700">P {summary.present}</span>
              <span className="whitespace-nowrap rounded border border-rose-200 bg-rose-50 px-1 py-1 text-rose-700">A {summary.absent}</span>
              <span className="whitespace-nowrap rounded border border-amber-200 bg-amber-50 px-1 py-1 text-amber-800">L {summary.leave}</span>
              <span className="whitespace-nowrap rounded border border-cyan-200 bg-cyan-50 px-1 py-1 text-cyan-700">OT {summary.ot}</span>
              <span className="whitespace-nowrap rounded border border-indigo-200 bg-indigo-50 px-1 py-1 text-indigo-700">D {summary.double}</span>
              <span
                title={t(
                  pending === 0 && rows.length
                    ? 'weaving.attendance.complete'
                    : 'weaving.attendance.pending'
                )}
                className={`inline-flex min-w-6 items-center justify-center whitespace-nowrap rounded border px-1 py-1 ${
                  pending === 0 && rows.length
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                {pending === 0 && rows.length ? <FaCheck /> : `!${pending}`}
              </span>
            </div>
          </div>

          <div className="hidden flex-wrap items-center justify-between gap-2.5 md:flex">
            <div className="flex min-w-0 items-center gap-3">
              <span className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-slate-800 via-slate-700 to-cyan-700 text-base text-white shadow-sm ring-1 ring-cyan-200 md:h-11 md:w-11 md:text-lg">
                <FaCalendarCheck />
              </span>

              <div className="min-w-0">
                <h1 className="truncate text-xl font-black leading-none text-slate-950 md:text-2xl">
                  {t('weaving.attendance.title')}
                </h1>
              </div>
              <div className="flex rounded-lg bg-slate-100 p-1 text-xs font-black">
                <button
                  type="button"
                  onClick={() => setView('mark')}
                  className={`rounded-md px-2.5 py-1.5 ${view === 'mark' ? 'bg-white text-cyan-800 shadow-sm' : 'text-slate-500'}`}
                >
                  {t('weaving.attendance.markAttendance')}
                </button>
                <button
                  type="button"
                  onClick={() => setView('list')}
                  className={`rounded-md px-2.5 py-1.5 ${view === 'list' ? 'bg-white text-cyan-800 shadow-sm' : 'text-slate-500'}`}
                >
                  <FaList className="mr-1 inline" />
                  {t('weaving.attendance.attendanceList')}
                </button>
              </div>
            </div>

            <div className="flex max-w-full flex-wrap items-center gap-1.5">
              <StatChip labelKey="weaving.attendance.totalShort" value={summary.total} />

              <StatChip
                labelKey="weaving.attendance.presentShort"
                value={summary.present}
                tone="green"
              />

              <StatChip
                labelKey="weaving.attendance.absentShort"
                value={summary.absent}
                tone="red"
              />

              <StatChip
                labelKey="weaving.attendance.leaveShort"
                value={summary.leave}
                tone="amber"
              />

              <StatChip labelKey="weaving.attendance.otShort" value={summary.ot} tone="cyan" />

              <StatChip
                labelKey="weaving.attendance.doubleShort"
                value={summary.double}
                tone="indigo"
              />
              <StatChip
                labelKey={
                  pending === 0 && rows.length
                    ? 'weaving.attendance.complete'
                    : 'weaving.attendance.pending'
                }
                value={pending === 0 && rows.length ? '' : pending}
                tone={pending === 0 && rows.length ? 'green' : 'amber'}
              />
            </div>
          </div>

          {view === 'list' ? (
            <AttendanceHistory meta={meta} filterClass={filterClass} />
          ) : (
            <>
              <div className="flex min-w-0 items-center gap-1 md:hidden">
                <div className="relative flex-shrink-0">
                  <button
                    type="button"
                    onClick={openMobileDatePicker}
                    className="h-8 w-[52px] rounded-md border border-slate-200 bg-white px-1.5 text-[10px] font-black text-slate-700 shadow-sm"
                  >
                    {formatMobileDate(date)}
                  </button>
                  <input
                    ref={mobileDateInputRef}
                    type="date"
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                    tabIndex={-1}
                    aria-hidden="true"
                    className="pointer-events-none absolute h-px w-px opacity-0"
                  />
                </div>

                <select
                  aria-label={t('weaving.attendance.selectUnit')}
                  value={unitId}
                  onChange={(event) => setUnitId(event.target.value)}
                  disabled={loadingMeta}
                  className="h-8 w-[52px] min-w-0 rounded-md border border-slate-200 bg-white px-1 text-[10px] font-bold text-slate-700"
                >
                  <option value="">U</option>
                  {meta.units.map((unit) => (
                    <option key={unit._id} value={unit._id}>
                      {unit.unitNo ? `U${unit.unitNo}` : unit.name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label={t('weaving.attendance.selectShift')}
                  value={shiftId}
                  onChange={(event) => setShiftId(event.target.value)}
                  disabled={loadingMeta}
                  className="h-8 w-[64px] min-w-0 rounded-md border border-slate-200 bg-white px-1 text-[10px] font-bold text-slate-700"
                >
                  <option value="">Shift</option>
                  {meta.shifts.map((shift) => (
                    <option key={shift._id} value={shift._id}>
                      {shift.name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label={t('weaving.attendance.department')}
                  value={departmentId}
                  onChange={(event) => setDepartmentId(event.target.value)}
                  disabled={loadingMeta}
                  className="h-8 w-[52px] min-w-0 rounded-md border border-slate-200 bg-white px-1 text-[10px] font-bold text-slate-700"
                >
                  <option value="">All</option>
                  {meta.departments.map((department) => (
                    <option key={department._id} value={department._id}>
                      {department.name}
                    </option>
                  ))}
                </select>

                <div className="flex h-8 min-w-0 flex-1 items-center rounded-md border border-slate-200 bg-white px-1.5 shadow-sm focus-within:border-cyan-500">
                  <FaSearch className="h-2.5 w-2.5 flex-shrink-0 text-slate-400" />
                  <input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={t('weaving.attendance.search')}
                    className="h-full min-w-0 flex-1 border-0 bg-transparent px-1 text-[10px] font-bold text-slate-700 outline-none placeholder:text-slate-400"
                  />
                </div>

                {workPeriod?.canStart && workPeriod?.needsStart && localCanManage ? (
                  <button
                    type="button"
                    title="Start Attendance"
                    aria-label="Start Attendance"
                    disabled={!date || saving}
                    onClick={startAttendancePeriod}
                    className="inline-flex h-8 w-7 flex-shrink-0 items-center justify-center rounded-md bg-cyan-700 text-xs text-white shadow-sm disabled:opacity-50"
                  >
                    <FaCalendarCheck />
                  </button>
                ) : null}
              </div>

              <div className="hidden grid-cols-[220px_165px_165px_190px_300px] gap-2 md:grid md:justify-start">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title={t('weaving.attendance.previousDay')}
                    onClick={() => setDate(shiftDate(date, -1))}
                    className="h-9 rounded-lg border bg-white px-2 text-slate-600"
                  >
                    <FaChevronLeft />
                  </button>
                  <input
                    type="date"
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                    className={`${filterClass} min-w-0 flex-1`}
                  />
                  <button
                    type="button"
                    title={t('weaving.attendance.nextDay')}
                    onClick={() => setDate(shiftDate(date, 1))}
                    className="h-9 rounded-lg border bg-white px-2 text-slate-600"
                  >
                    <FaChevronRight />
                  </button>
                </div>

                {workPeriod?.canStart && workPeriod?.needsStart && localCanManage ? (
                  <button
                    type="button"
                    disabled={!date || saving}
                    onClick={startAttendancePeriod}
                    className="h-10 rounded-lg bg-cyan-700 px-3 text-xs font-black text-white disabled:opacity-50"
                  >
                    Start Attendance
                  </button>
                ) : null}

                <select
                  value={unitId}
                  onChange={(event) => setUnitId(event.target.value)}
                  className={filterClass}
                  disabled={loadingMeta}
                >
                  <option value="">{t('weaving.attendance.selectUnit')}</option>

                  {meta.units.map((unit) => (
                    <option key={unit._id} value={unit._id}>
                      {getUnitLabel(unit)}
                    </option>
                  ))}
                </select>

                <select
                  value={shiftId}
                  onChange={(event) => setShiftId(event.target.value)}
                  className={filterClass}
                  disabled={loadingMeta}
                >
                  <option value="">{t('weaving.attendance.selectShift')}</option>

                  {meta.shifts.map((shift) => (
                    <option key={shift._id} value={shift._id}>
                      {shift.name}
                    </option>
                  ))}
                </select>

                <select
                  value={departmentId}
                  onChange={(event) => setDepartmentId(event.target.value)}
                  className={filterClass}
                  disabled={loadingMeta}
                >
                  <option value="">{t('weaving.attendance.allDepartments')}</option>

                  {meta.departments.map((department) => (
                    <option key={department._id} value={department._id}>
                      {department.name}
                    </option>
                  ))}
                </select>

                <div className="col-span-2 flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 shadow-sm transition focus-within:border-cyan-500 focus-within:ring-2 focus-within:ring-cyan-100 md:col-span-1 md:h-10">
                  <FaSearch className="h-3.5 w-3.5 flex-shrink-0 text-slate-400" />

                  <input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={t('weaving.attendance.search')}
                    className="min-w-0 flex-1 border-0 bg-transparent text-xs font-bold text-slate-700 outline-none placeholder:text-slate-400 md:text-sm"
                  />
                </div>
              </div>

              <div className="flex min-w-0 flex-nowrap items-center justify-between gap-0.5 border-t border-slate-100 pt-2 md:hidden">
                <button
                  type="button"
                  onClick={markBlankVisiblePresent}
                  disabled={!canEdit || visibleRows.length === 0}
                  className="inline-flex h-8 min-w-0 items-center justify-center gap-0.5 whitespace-nowrap rounded-md border border-emerald-200 bg-emerald-50 px-1.5 text-[9px] font-black text-emerald-700 shadow-sm disabled:opacity-40"
                >
                  <FaCheck className="h-2.5 w-2.5 flex-shrink-0" />
                  All P
                </button>

                <button
                  type="button"
                  onClick={() => overwriteVisible('absent')}
                  disabled={!canEdit || visibleRows.length === 0}
                  className="inline-flex h-8 min-w-0 items-center justify-center gap-0.5 whitespace-nowrap rounded-md border border-rose-200 bg-rose-50 px-1.5 text-[9px] font-black text-rose-700 shadow-sm disabled:opacity-40"
                >
                  <FaTimes className="h-2.5 w-2.5 flex-shrink-0" />
                  All A
                </button>

                <button
                  type="button"
                  onClick={() => overwriteVisible('leave')}
                  disabled={!canEdit || visibleRows.length === 0}
                  className="inline-flex h-8 min-w-0 items-center justify-center gap-0.5 whitespace-nowrap rounded-md border border-amber-200 bg-amber-50 px-1.5 text-[9px] font-black text-amber-800 shadow-sm disabled:opacity-40"
                >
                  <FaBan className="h-2.5 w-2.5 flex-shrink-0" />
                  All L
                </button>

                <button
                  type="button"
                  onClick={markHoliday}
                  disabled={!canEdit || rows.length === 0}
                  className="inline-flex h-8 min-w-0 items-center justify-center gap-0.5 whitespace-nowrap rounded-md border border-orange-200 bg-orange-50 px-1.5 text-[9px] font-black text-orange-800 shadow-sm disabled:opacity-40"
                >
                  <FaCalendarDay className="h-2.5 w-2.5 flex-shrink-0" />
                  H-Day
                </button>

                <button
                  type="button"
                  onClick={() => setDate(getBusinessDateInputValue())}
                  className="inline-flex h-8 min-w-0 items-center justify-center whitespace-nowrap rounded-md border bg-white px-1.5 text-[9px] font-black text-slate-600 shadow-sm"
                >
                  Today
                </button>

                <button
                  type="button"
                  onClick={saveAttendance}
                  disabled={!canEdit || !hasSelection || rows.length === 0}
                  className="inline-flex h-8 min-w-0 items-center justify-center gap-0.5 whitespace-nowrap rounded-md bg-gradient-to-r from-slate-900 to-cyan-800 px-1.5 text-[9px] font-black text-white shadow-md disabled:opacity-40"
                >
                  <FaSave className="h-2.5 w-2.5 flex-shrink-0" />
                  {saving ? '...' : 'Save'}
                </button>
              </div>

              <div className="hidden flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 md:flex">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={markBlankVisiblePresent}
                    disabled={!canEdit || visibleRows.length === 0}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-black text-emerald-700 shadow-sm transition hover:bg-emerald-100 disabled:opacity-40 md:text-sm"
                  >
                    <FaCheck />
                    {t('weaving.attendance.allPresent')}
                  </button>

                  <button
                    type="button"
                    onClick={() => overwriteVisible('absent')}
                    disabled={!canEdit || visibleRows.length === 0}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-black text-rose-700 shadow-sm transition hover:bg-rose-100 disabled:opacity-40 md:text-sm"
                  >
                    <FaTimes />
                    {t('weaving.attendance.allAbsent')}
                  </button>

                  <button
                    type="button"
                    onClick={() => overwriteVisible('leave')}
                    disabled={!canEdit || visibleRows.length === 0}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 text-xs font-black text-amber-800 shadow-sm transition hover:bg-amber-100 disabled:opacity-40 md:text-sm"
                  >
                    <FaBan />
                    {t('weaving.attendance.allLeave')}
                  </button>
                  <button
                    type="button"
                    onClick={markHoliday}
                    disabled={!canEdit || rows.length === 0}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-orange-200 bg-orange-50 px-3 text-xs font-black text-orange-800 shadow-sm transition hover:bg-orange-100 disabled:opacity-40 md:text-sm"
                  >
                    <FaCalendarDay />
                    {t('weaving.attendance.hDay')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDate(getBusinessDateInputValue())}
                    className="inline-flex h-9 items-center rounded-lg border bg-white px-3 text-xs font-black text-slate-600"
                  >
                    {t('weaving.attendance.today')}
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-black shadow-sm md:text-sm ${
                      lock.canEdit
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : lock.locked
                          ? 'border-rose-200 bg-rose-50 text-rose-700'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {lock.canEdit ? <FaLockOpen /> : lock.locked ? <FaLock /> : <FaLockOpen />}

                    {lock.canEdit
                      ? t('weaving.attendance.editable')
                      : lock.locked
                        ? t('weaving.attendance.locked')
                        : t('weaving.attendance.open')}
                  </span>

                  <button
                    type="button"
                    onClick={loadSession}
                    disabled={!hasSelection || loadingRows || saving}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 shadow-sm hover:bg-slate-50 disabled:opacity-40"
                  >
                    <FaSync className={loadingRows ? 'animate-spin' : ''} />
                  </button>

                  <button
                    type="button"
                    onClick={saveAttendance}
                    disabled={!canEdit || !hasSelection || rows.length === 0}
                    className="inline-flex h-9 items-center gap-2 rounded-lg bg-gradient-to-r from-slate-900 to-cyan-800 px-3.5 text-xs font-black text-white shadow-md transition hover:from-slate-800 hover:to-cyan-700 disabled:opacity-40 md:text-sm"
                  >
                    <FaSave />

                    {saving ? t('common.saving') : t('weaving.attendance.save')}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </header>

      {/*
        TABLE:
        Mobile keeps the real header sticky while employee rows scroll.
        Expanded mobile mode also allows horizontal table scrolling.
      */}
      {view === 'mark' && (
        <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-md md:block md:overflow-visible">
          <div
            className={`min-h-0 w-full flex-1 overflow-y-auto ${
              mobileDetailsOpen ? 'overflow-x-auto' : 'overflow-x-hidden'
            } md:overflow-x-auto md:overflow-y-hidden`}
          >
            <table data-wv-grid="mark"
              className={`w-full border-collapse text-[10px] sm:text-[11px] md:min-w-[1000px] md:table-auto md:text-sm ${
                mobileDetailsOpen ? 'min-w-[760px]' : 'min-w-0 table-fixed'
              }`}
            >
              <thead className="sticky top-0 z-10 bg-gradient-to-r from-slate-900 via-slate-800 to-cyan-900 text-white md:static">
                <tr>
                  <th className={`${mobileDetailsOpen ? 'w-10' : 'w-[7%]'} border-r border-white/10 px-1 py-3 text-center text-xs font-black md:w-10 md:px-2 md:text-sm`}>
                    #
                  </th>

                  <th className={`${mobileDetailsOpen ? 'min-w-[155px]' : 'w-[43%]'} border-r border-white/10 px-2 py-3 text-left text-xs font-black md:min-w-[215px] md:w-auto md:px-3 md:text-sm`}>
                    {t('weaving.attendance.employee')}
                  </th>

                  <th className="hidden min-w-[140px] border-r border-white/10 px-3 py-3 text-left text-sm font-black md:table-cell">
                    {t('weaving.attendance.department')}
                  </th>

                  <th className={`${mobileDetailsOpen ? 'w-20' : 'w-[15%]'} border-r border-white/10 px-1 py-3 text-center text-xs font-black md:w-28 md:px-2 md:text-sm`}>
                    <span className="md:hidden">OT</span>

                    <span className="hidden md:inline">Overtime</span>
                  </th>

                  <th className={`${mobileDetailsOpen ? 'table-cell' : 'hidden'} w-20 border-r border-white/10 px-2 py-3 text-center text-xs font-black md:table-cell md:w-32 md:text-sm`}>
                    {t('weaving.attendance.duty')}
                  </th>

                  <th className={`${mobileDetailsOpen ? 'table-cell' : 'hidden'} min-w-[150px] border-r border-white/10 px-2 py-3 text-left text-xs font-black md:table-cell md:min-w-[235px] md:px-3 md:text-sm`}>
                    {t('weaving.attendance.replacement')}
                  </th>

                  <th className={`${mobileDetailsOpen ? 'min-w-[120px]' : 'w-[35%]'} relative px-1 py-3 text-center text-xs font-black md:min-w-[150px] md:w-auto md:px-2 md:text-sm`}>
                    {t('weaving.attendance.attendance')}
                    <button
                      type="button"
                      title={mobileDetailsOpen ? 'Hide Duty and Replacement' : 'Show Duty and Replacement'}
                      aria-label={mobileDetailsOpen ? 'Hide Duty and Replacement' : 'Show Duty and Replacement'}
                      aria-expanded={mobileDetailsOpen}
                      onClick={() => setMobileDetailsOpen((current) => !current)}
                      className="absolute right-1 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded border border-white/30 bg-white/10 text-[9px] text-white md:hidden"
                    >
                      <FaChevronDown
                        className={`transition-transform ${mobileDetailsOpen ? 'rotate-180' : ''}`}
                      />
                    </button>
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {!hasSelection && (
                  <tr>
                    <td
                      colSpan={mobileDetailsOpen ? 6 : 4}
                      className="px-4 py-10 text-center text-sm font-bold text-slate-500 md:hidden"
                    >
                      {t('weaving.attendance.messages.selectRequired')}
                    </td>
                    <td colSpan={7} className="hidden px-4 py-10 text-center text-sm font-bold text-slate-500 md:table-cell">
                      {t('weaving.attendance.messages.selectRequired')}
                    </td>
                  </tr>
                )}

                {hasSelection && loadingRows && (
                  <tr>
                    <td
                      colSpan={mobileDetailsOpen ? 6 : 4}
                      className="px-4 py-10 text-center text-sm font-bold text-slate-500 md:hidden"
                    >
                      {t('common.loading')}
                    </td>
                    <td colSpan={7} className="hidden px-4 py-10 text-center text-sm font-bold text-slate-500 md:table-cell">
                      {t('common.loading')}
                    </td>
                  </tr>
                )}

                {hasSelection && !loadingRows && visibleRows.length === 0 && (
                  <tr>
                    <td
                      colSpan={mobileDetailsOpen ? 6 : 4}
                      className="px-4 py-10 text-center text-sm font-bold text-slate-500 md:hidden"
                    >
                      {t('weaving.attendance.messages.empty')}
                    </td>
                    <td colSpan={7} className="hidden px-4 py-10 text-center text-sm font-bold text-slate-500 md:table-cell">
                      {t('weaving.attendance.messages.empty')}
                    </td>
                  </tr>
                )}

                {hasSelection &&
                  !loadingRows &&
                  visibleRows.map((row, index) => {
                    const rowLocked = !canEdit;

                    const otDisabled =
                      rowLocked ||
                      row.generatedByReplacement ||
                      row.status === 'absent' ||
                      row.status === 'leave';

                    return (
                      <tr
                        key={`${row.employeeId}-${row.attendanceId || 'draft'}`}
                        data-reorder-employee-id={row.generatedByReplacement ? undefined : row.employeeId}
                        className={`bg-white transition-colors even:bg-slate-50/50 hover:bg-cyan-50/60 ${
                          dragOverEmployeeId === row.employeeId && dragEmployeeId !== row.employeeId
                            ? 'ring-2 ring-inset ring-cyan-400'
                            : ''
                        }`}
                      >
                        <td className="border-r border-slate-100 px-1 py-2.5 text-center align-middle text-xs font-black text-slate-500 md:px-2 md:text-sm">
                          <button
                            type="button"
                            title={
                              reorderFiltered
                                ? 'Clear Department and Search filters to reorder'
                                : 'Drag to swap attendance position'
                            }
                            aria-label={`Attendance position ${index + 1}. Drag to swap.`}
                            disabled={!canReorder || row.generatedByReplacement}
                            onPointerDown={(event) => beginRowReorder(event, row)}
                            onPointerMove={moveRowReorder}
                            onPointerUp={finishRowReorder}
                            onPointerCancel={() => {
                              setDragEmployeeId('');
                              setDragOverEmployeeId('');
                            }}
                            className="inline-flex h-8 w-full touch-none select-none flex-col items-center justify-center rounded text-slate-500 enabled:cursor-grab enabled:active:cursor-grabbing disabled:cursor-default disabled:opacity-60"
                          >
                            <span className="leading-none">{index + 1}</span>
                            {!row.generatedByReplacement && (
                              <span aria-hidden="true" className="mt-0.5 text-[8px] leading-none text-slate-400">
                                ⋮⋮
                              </span>
                            )}
                          </button>
                        </td>

                        <td className="border-r border-slate-100 px-2 py-2.5 align-middle md:px-3">
                          <div className={`${mobileDetailsOpen ? 'max-w-[155px]' : 'max-w-full'} md:max-w-none`}>
                            <div className="truncate text-xs font-black leading-tight text-slate-950 md:text-base">
                              {row.employeeName || '—'}
                            </div>

                            <div className="mt-0.5 truncate text-[9px] font-bold text-slate-500 sm:text-[10px] md:text-xs">
                              {[row.employeeNo, row.departmentName].filter(Boolean).join(' • ')}
                            </div>
                          </div>
                        </td>

                        <td className="hidden border-r border-slate-100 px-3 py-2.5 align-middle text-sm font-bold text-slate-700 md:table-cell">
                          {row.departmentName || '—'}
                        </td>

                        <td className="border-r border-slate-100 px-1 py-2.5 text-center align-middle md:px-1.5">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={row.otHours}
                            onChange={(event) => setRowOt(row, event.target.value)}
                            disabled={otDisabled}
                            placeholder="0"
                            title="Overtime Hours"
                            className="h-8 w-10 rounded-lg border border-slate-200 bg-white px-1 text-center text-xs font-black text-slate-900 shadow-sm outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:bg-slate-100 disabled:text-slate-400 md:h-9 md:w-16 md:text-sm"
                          />
                        </td>

                        <td className={`${mobileDetailsOpen ? 'table-cell' : 'hidden'} border-r border-slate-100 px-1.5 py-2.5 text-center align-middle md:table-cell`}>
                          <DutyBadge row={row} />
                        </td>

                        <td className={`${mobileDetailsOpen ? 'table-cell' : 'hidden'} border-r border-slate-100 px-1.5 py-2.5 align-middle md:table-cell md:px-3`}>
                          <ReplacementSelect
                            row={row}
                            options={replacementOptions}
                            assignedIds={assignedReplacementIds}
                            selectedShiftId={selectedShift?._id || shiftId}
                            disabled={rowLocked}
                            onChange={(value) => setRowReplacement(row, value)}
                          />
                        </td>

                        <td className="px-1 py-2.5 text-center align-middle md:px-2">
                          <div className="inline-flex items-center gap-0.5 md:gap-1.5">
                            {['present', 'absent', 'leave'].map((status) => (
                              <StatusButton
                                key={status}
                                status={status}
                                selected={row.status === status}
                                disabled={rowLocked || row.generatedByReplacement}
                                onClick={() => setRowStatus(row, status)}
                              />
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};

export default WeavingAttendancePage;
