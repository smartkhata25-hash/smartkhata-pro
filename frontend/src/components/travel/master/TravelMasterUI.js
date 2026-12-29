import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  FaBolt,
  FaCheck,
  FaEdit,
  FaExclamationTriangle,
  FaExternalLinkAlt,
  FaPlus,
  FaSave,
  FaSearch,
  FaTimes,
} from 'react-icons/fa';

import { t } from '../../../i18n/i18n';
import { formatTravelCurrencyAmount } from '../../../utils/travelDisplay';
export { formatTravelPaymentAccount } from '../../../utils/travelDisplay';

export const useIsCompactTravelView = () => {
  const [isCompact, setIsCompact] = useState(() => window.innerWidth < 768);

  useEffect(() => {
    const handleResize = () => setIsCompact(window.innerWidth < 768);

    window.addEventListener('resize', handleResize);

    return () => window.removeEventListener('resize', handleResize);
  }, []);

  return isCompact;
};

export const normalizeSearch = (value = '') =>
  String(value || '')
    .trim()
    .toLowerCase();

export const formatTravelMoney = (value, currency = '') =>
  formatTravelCurrencyAmount(value, currency || 'PKR');

export const TravelRowAction = ({ icon: Icon, title, variant = 'edit', disabled = false, onClick, onMouseDown }) => {
  const tones = {
    edit: 'bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-950 dark:text-blue-300',
    ledger: 'bg-teal-50 text-teal-700 hover:bg-teal-100 dark:bg-teal-950 dark:text-teal-300',
    soft: 'bg-cyan-50 text-cyan-800 hover:bg-cyan-100 dark:bg-cyan-950 dark:text-cyan-300',
    secondary: 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200',
    activate: 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-300',
    deactivate: 'bg-amber-50 text-amber-800 hover:bg-amber-100 dark:bg-amber-950 dark:text-amber-300',
    delete: 'bg-rose-50 text-rose-700 hover:bg-rose-100 dark:bg-rose-950 dark:text-rose-300',
  };
  const tone = variant === 'success' ? 'activate' : variant === 'danger' ? 'delete' : variant;
  return (
    <button type="button" title={title} aria-label={title} disabled={disabled} onClick={onClick} onMouseDown={onMouseDown}
      className={`inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-md border border-transparent transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 disabled:cursor-not-allowed disabled:opacity-50 ${tones[tone] || tones.secondary}`}>
      <Icon aria-hidden="true" className="text-xs" />
    </button>
  );
};

export const TravelActionButton = ({
  children,
  icon: Icon = null,
  onClick,
  type = 'button',
  variant = 'primary',
  disabled = false,
  title,
  onMouseDown,
  iconOnly = false,
  iconVariant,
}) => {
  if (iconOnly && Icon) return (
    <TravelRowAction icon={Icon} title={title || children} variant={iconVariant || variant}
      disabled={disabled} onClick={onClick} onMouseDown={onMouseDown} />
  );
  const variantClasses = {
    primary: 'border-cyan-600 bg-cyan-600 text-white hover:bg-cyan-700',
    secondary: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
    soft: 'border-cyan-100 bg-cyan-50 text-cyan-800 hover:bg-cyan-100',
    danger: 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100',
  };

  return (
    <button
      type={type}
      onMouseDown={onMouseDown}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-extrabold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-9 sm:gap-2 sm:px-3 sm:py-2 ${
        variantClasses[variant] || variantClasses.secondary
      }`}
    >
      {Icon && <Icon aria-hidden="true" className="text-[11px]" />}
      <span>{children}</span>
    </button>
  );
};

export const TravelStatusBadge = ({ active }) => (
  <span
    className={`inline-flex w-fit items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-extrabold ${
      active
        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
        : 'border-slate-200 bg-slate-100 text-slate-600'
    }`}
  >
    {active ? <FaCheck aria-hidden="true" /> : <FaTimes aria-hidden="true" />}
    {active ? t('travel.common.active') : t('travel.common.inactive')}
  </span>
);

export const buildTravelConfirmMessage = (actionKey, recordLabel = '') => {
  const label = String(recordLabel || t('travel.common.thisRecord')).trim();

  return `${t(actionKey)}: ${label}?`;
};

export const getTravelErrorMessage = (error, fallback = '') => {
  const data = error?.response?.data;
  const candidates = [
    data?.message,
    data?.error,
    Array.isArray(data?.errors) ? data.errors.map((item) => item?.message || item).join(' ') : '',
    error?.message,
    fallback,
  ];

  const message = candidates.find(
    (candidate) => typeof candidate === 'string' && candidate.trim()
  );

  return String(message || t('travel.feedback.defaultError')).trim();
};

export const TravelErrorModal = ({ open, message, title, onClose }) => {
  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="travel-error-title"
      dir={document.documentElement.dir || 'ltr'}
    >
      <div className="w-full max-w-md overflow-hidden rounded-xl border border-rose-200 bg-white shadow-2xl">
        <div className="flex items-center gap-3 bg-gradient-to-r from-rose-700 to-red-600 px-4 py-3 text-white">
          <span className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-white/15">
            <FaExclamationTriangle aria-hidden="true" />
          </span>
          <h2 id="travel-error-title" className="text-lg font-extrabold">
            {title || t('travel.feedback.errorTitle')}
          </h2>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs font-extrabold uppercase tracking-wide text-rose-700">
            {t('travel.feedback.reason')}
          </p>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm font-semibold leading-6 text-slate-700">
            {message || t('travel.feedback.defaultError')}
          </p>
          <div className="mt-5 flex justify-end">
            <TravelActionButton onClick={onClose} variant="danger">
              {t('travel.common.close')}
            </TravelActionButton>
          </div>
        </div>
      </div>
    </div>
  );
};

const TRAVEL_FEEDBACK_STYLES = {
  error: {
    border: 'border-rose-200',
    header: 'from-rose-700 to-red-600',
    label: 'text-rose-700',
    icon: FaExclamationTriangle,
    titleKey: 'travel.feedback.errorTitle',
    actionVariant: 'danger',
  },
  success: {
    border: 'border-emerald-200',
    header: 'from-emerald-700 to-green-600',
    label: 'text-emerald-700',
    icon: FaCheck,
    titleKey: 'travel.feedback.successTitle',
    actionVariant: 'success',
  },
  warning: {
    border: 'border-amber-200',
    header: 'from-amber-600 to-orange-600',
    label: 'text-amber-700',
    icon: FaExclamationTriangle,
    titleKey: 'travel.feedback.warningTitle',
    actionVariant: 'primary',
  },
  confirmation: {
    border: 'border-cyan-200',
    header: 'from-slate-950 to-cyan-800',
    label: 'text-cyan-700',
    icon: FaExclamationTriangle,
    titleKey: 'travel.feedback.confirmTitle',
    actionVariant: 'primary',
  },
};

export const TravelFeedbackModal = ({
  open,
  variant = 'error',
  message,
  title,
  onClose,
  onConfirm,
  confirmLabel,
  cancelLabel,
}) => {
  const style = TRAVEL_FEEDBACK_STYLES[variant] || TRAVEL_FEEDBACK_STYLES.error;
  const Icon = style.icon;
  const isConfirmation = variant === 'confirmation';

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="travel-feedback-title"
      dir={document.documentElement.dir || 'ltr'}
    >
      <div className={`w-full max-w-md overflow-hidden rounded-xl border bg-white shadow-2xl ${style.border}`}>
        <div className={`flex items-center gap-3 bg-gradient-to-r px-4 py-3 text-white ${style.header}`}>
          <span className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-white/15">
            <Icon aria-hidden="true" />
          </span>
          <h2 id="travel-feedback-title" className="text-lg font-extrabold">
            {title || t(style.titleKey)}
          </h2>
        </div>
        <div className="p-4 sm:p-5">
          <p className={`text-xs font-extrabold uppercase tracking-wide ${style.label}`}>
            {isConfirmation ? t('travel.feedback.confirmPrompt') : t('travel.feedback.reason')}
          </p>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm font-semibold leading-6 text-slate-700">
            {message || t('travel.feedback.defaultError')}
          </p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            {isConfirmation && (
              <TravelActionButton onClick={onClose} variant="secondary">
                {cancelLabel || t('travel.common.cancel')}
              </TravelActionButton>
            )}
            <TravelActionButton
              onClick={isConfirmation ? onConfirm : onClose}
              variant={style.actionVariant}
            >
              {isConfirmation
                ? confirmLabel || t('travel.common.confirm')
                : t('travel.common.close')}
            </TravelActionButton>
          </div>
        </div>
      </div>
    </div>
  );
};

const TravelModalContext = createContext(null);

export const TravelModalProvider = ({ children }) => {
  const [modal, setModal] = useState(null);
  const resolverRef = useRef(null);

  const closeModal = useCallback((confirmed = false) => {
    const resolver = resolverRef.current;
    resolverRef.current = null;
    setModal(null);
    resolver?.(confirmed);
  }, []);

  const notify = useCallback((message, options = {}) => {
    if (resolverRef.current) return;
    const next = {
      variant: options.variant || 'error',
      message: String(message || ''),
      title: options.title || '',
    };
    setModal((current) => {
      if (
        current &&
        current.variant === next.variant &&
        current.message === next.message &&
        current.title === next.title
      ) {
        return current;
      }
      return next;
    });
  }, []);

  const confirm = useCallback((message, options = {}) => {
    if (resolverRef.current) return Promise.resolve(false);
    return new Promise((resolve) => {
      resolverRef.current = resolve;
      setModal({
        variant: 'confirmation',
        message: String(message || ''),
        title: options.title || '',
        confirmLabel: options.confirmLabel || '',
        cancelLabel: options.cancelLabel || '',
      });
    });
  }, []);

  const value = useMemo(
    () => ({
      confirm,
      showError: (message, options) => notify(message, { ...options, variant: 'error' }),
      showSuccess: (message, options) => notify(message, { ...options, variant: 'success' }),
      showWarning: (message, options) => notify(message, { ...options, variant: 'warning' }),
    }),
    [confirm, notify]
  );

  return (
    <TravelModalContext.Provider value={value}>
      {children}
      <TravelFeedbackModal
        open={Boolean(modal)}
        {...modal}
        onClose={() => closeModal(false)}
        onConfirm={() => closeModal(true)}
      />
    </TravelModalContext.Provider>
  );
};

export const useTravelModal = () => {
  const context = useContext(TravelModalContext);
  if (!context) throw new Error('useTravelModal must be used inside TravelModalProvider');
  return context;
};

export const TravelMasterPageFrame = ({
  titleKey,
  subtitleKey,
  children,
  actions = null,
  filters = null,
  className = '',
  embedded = false,
  hideTitle = false,
}) => (
  <div className={`${embedded ? 'min-w-0' : 'min-h-full min-w-0 overflow-x-hidden bg-gradient-to-br from-slate-50 via-white to-cyan-50/60 p-3 sm:p-4 md:p-5 lg:p-6'} ${className}`}>
    {!embedded && (
      <section className="mb-3 overflow-hidden rounded-lg border border-cyan-100 bg-white shadow-sm">
        <div className="h-0.5 w-full bg-gradient-to-r from-cyan-500 via-blue-500 to-emerald-500" />
        <div className={`flex flex-col gap-2 px-3 py-3 md:px-4 lg:flex-row lg:items-center ${hideTitle ? 'lg:justify-end' : 'lg:justify-between'}`}>
          {!hideTitle && (
            <div className="min-w-0">
              <h1 className="text-lg font-extrabold leading-tight text-slate-950 md:text-xl">
                {t(titleKey)}
              </h1>
              {subtitleKey && (
                <p className="mt-0.5 text-xs font-semibold text-slate-500 md:text-sm">
                  {t(subtitleKey)}
                </p>
              )}
            </div>
          )}

          {actions && (
            <div className={`flex flex-wrap items-center gap-1.5 sm:gap-2 ${hideTitle ? 'w-full justify-center sm:justify-end' : ''}`}>
              {actions}
            </div>
          )}
        </div>

        {filters && (
          <div className="border-t border-slate-100 bg-slate-50/70 px-3 py-2 md:px-4">{filters}</div>
        )}
      </section>
    )}

    {children}
  </div>
);

export const TravelSearchInput = ({ value, onChange, placeholderKey }) => (
  <label className="relative block min-w-0 flex-1">
    <span className="sr-only">{t(placeholderKey)}</span>
    <FaSearch
      aria-hidden="true"
      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-400"
    />
    <input
      type="search"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={t(placeholderKey)}
      className="h-10 w-full rounded-lg border border-slate-200 bg-white px-9 text-sm font-semibold text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
    />
  </label>
);

export const TravelSegmentedControl = ({ options, value, onChange }) => (
  <div className="inline-flex min-h-10 max-w-full overflow-auto rounded-lg border border-slate-200 bg-white p-1">
    {options.map((option) => {
      const active = option.value === value;

      return (
        <button
          type="button"
          key={option.value}
          onClick={() => onChange(option.value)}
          className={`rounded-md px-3 py-1.5 text-xs font-extrabold transition ${
            active ? 'bg-cyan-600 text-white' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          {t(option.labelKey)}
        </button>
      );
    })}
  </div>
);

export const TravelMasterToolbar = ({ children, className = '' }) => (
  <div className={`flex flex-col gap-2 lg:flex-row lg:items-center ${className}`}>{children}</div>
);

export const TravelFilterSelect = ({
  value,
  onChange,
  options = [],
  placeholderKey,
  className = '',
}) => (
  <select
    value={value || ''}
    onChange={(event) => onChange(event.target.value)}
    className={`h-10 min-w-0 rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 ${className}`}
  >
    {placeholderKey && <option value="">{t(placeholderKey)}</option>}
    {options.map((option) => (
      <option key={option.value} value={option.value}>
        {option.labelKey ? t(option.labelKey) : option.label}
      </option>
    ))}
  </select>
);

export const TravelMasterList = ({
  columns,
  records,
  rowKey = '_id',
  renderMobileCard,
  emptyKey,
  selectedId = '',
  onRowClick = null,
  compact = false,
  tableWidthClass = 'min-w-[640px]',
}) => {
  const shouldIgnoreRowNavigation = (target) =>
    Boolean(target?.closest?.('button, a, input, select, textarea, [role="button"]'));

  const openRecord = (event, record) => {
    if (!onRowClick || shouldIgnoreRowNavigation(event.target)) return;
    onRowClick(record);
  };

  const openRecordFromKeyboard = (event, record) => {
    if (!onRowClick || shouldIgnoreRowNavigation(event.target)) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onRowClick(record);
  };

  return (
  <section className={`overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm ${compact ? 'dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200' : ''}`}>
    <div className="hidden overflow-auto md:block">
      <table className={`w-full table-fixed border-collapse text-sm ${compact ? tableWidthClass + ' text-start' : 'min-w-[980px] text-left'}`}>
        <thead className={compact ? 'bg-slate-100 text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200' : 'bg-slate-100 text-xs font-extrabold uppercase tracking-normal text-slate-600'}>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={`${compact ? 'border border-slate-200 px-3 py-2.5 dark:border-slate-700' : 'border border-slate-300 px-3 py-3'} ${column.align === 'right' ? 'text-right' : ''} ${column.className || ''}`}
              >
                {t(column.labelKey)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {records.map((record) => {
            const key = record[rowKey];
            const selected = String(selectedId) === String(key);

            return (
              <tr
                key={key}
                onClick={(event) => openRecord(event, record)}
                onKeyDown={(event) => openRecordFromKeyboard(event, record)}
                tabIndex={onRowClick ? 0 : undefined}
                role={onRowClick ? 'link' : undefined}
                className={`border-b border-slate-200 transition ${
                  selected ? 'bg-cyan-50' : 'odd:bg-white even:bg-slate-50/40 hover:bg-cyan-50/60'
                } ${compact ? `dark:border-slate-700 ${selected ? 'dark:bg-cyan-950' : 'dark:odd:bg-slate-900 dark:even:bg-slate-800/50 dark:hover:bg-slate-800'}` : ''} ${onRowClick ? 'cursor-pointer' : ''}`}
              >
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={`border-x border-slate-200 ${compact ? 'break-words px-3 py-2 align-middle dark:border-slate-700' : 'px-3 py-2.5 align-top'} ${column.align === 'right' ? 'text-right tabular-nums' : ''} ${column.cellClassName || ''}`}
                  >
                    {column.render ? column.render(record) : record[column.key] || '-'}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>

    <div className="space-y-2 p-3 md:hidden">
      {records.map((record) => (
        <div
          key={record[rowKey]}
          onClick={(event) => openRecord(event, record)}
          onKeyDown={(event) => openRecordFromKeyboard(event, record)}
          tabIndex={onRowClick ? 0 : undefined}
          role={onRowClick ? 'link' : undefined}
          className={onRowClick ? 'cursor-pointer transition hover:brightness-[0.98]' : ''}
        >
          {renderMobileCard(record)}
        </div>
      ))}
    </div>

    {records.length === 0 && (
      <div className="border-t border-slate-100 px-4 py-10 text-center text-sm font-semibold text-slate-500">
        {t(emptyKey)}
      </div>
    )}
  </section>
  );
};

export const TravelCardLine = ({ labelKey, value }) => (
  <div className="min-w-0">
    <p className="text-[11px] font-bold uppercase tracking-normal text-slate-400">{t(labelKey)}</p>
    <p className="mt-0.5 truncate text-sm font-bold text-slate-700">{value || '-'}</p>
  </div>
);

const renderField = (field, value, onChange) => {
  if (field.renderInput) return field.renderInput(value, (next) => onChange(field.name, next));
  if (field.type === 'select') {
    return (
      <select
        value={value || ''}
        onChange={(event) => onChange(field.name, event.target.value)}
        required={field.required}
        className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
      >
        {field.placeholderKey && <option value="">{t(field.placeholderKey)}</option>}
        {(field.options || []).map((option) => (
          <option key={option.value} value={option.value}>
            {option.labelKey ? t(option.labelKey) : option.label}
          </option>
        ))}
      </select>
    );
  }

  if (field.type === 'textarea') {
    return (
      <textarea
        value={value || ''}
        onChange={(event) => onChange(field.name, event.target.value)}
        rows={3}
        placeholder={field.placeholderKey ? t(field.placeholderKey) : ''}
        className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
      />
    );
  }

  if (field.type === 'checkbox') {
    return (
      <label className="flex min-h-10 items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700">
        <input
          type="checkbox"
          checked={Boolean(value)}
          onChange={(event) => onChange(field.name, event.target.checked)}
          className="h-4 w-4 rounded border-slate-300 text-cyan-600"
        />
        {t(field.labelKey)}
      </label>
    );
  }

  const isNumberField = field.type === 'number';

  return (
    <input
      type={field.type || 'text'}
      inputMode={field.inputMode}
      min={field.min}
      max={field.max}
      step={field.step}
      value={value ?? ''}
      onWheel={
        isNumberField
          ? (event) => {
              event.currentTarget.blur();
            }
          : undefined
      }
      onChange={(event) => onChange(field.name, event.target.value)}
      required={field.required}
      placeholder={field.placeholderKey ? t(field.placeholderKey) : ''}
      className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100"
    />
  );
};

export const TravelFormModal = ({
  open,
  titleKey,
  modeKey,
  fields = [],
  values,
  onChange,
  onClose,
  onSubmit,
  validate,
  submitting = false,
  error = '',
  children = null,
  submitIcon: SubmitIcon = FaSave,
}) => {
  const [errorOpen, setErrorOpen] = useState(false);
  const [validationError, setValidationError] = useState('');

  useEffect(() => {
    setErrorOpen(Boolean(error));
  }, [error]);

  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        if (error || validationError) return;
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [error, open, onClose, validationError]);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-slate-950/50 p-3 backdrop-blur-sm md:items-center md:p-6">
      <div className="w-full max-w-3xl overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-slate-950 via-slate-900 to-cyan-950 px-4 py-3 text-white">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-normal text-cyan-200">
              {modeKey ? t(modeKey) : t('travel.common.addWithDetails')}
            </p>
            <h2 className="mt-1 text-lg font-extrabold leading-tight">{t(titleKey)}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            title={t('travel.common.close')}
            className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/10 text-white hover:bg-white/20"
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={(event) => {
            const message = validate?.(values);
            if (message) {
              event.preventDefault();
              setValidationError(message);
              setErrorOpen(true);
              return;
            }
            onSubmit?.(event);
          }}
          onInvalid={(event) => {
            event.preventDefault();
            setValidationError(event.target.validationMessage || t('travel.feedback.validationFailed'));
            setErrorOpen(true);
          }}
          onChangeCapture={() => {
            if (validationError) setValidationError('');
          }}
        >
          <div className="max-h-[70vh] space-y-4 overflow-y-auto p-4 md:max-h-[68vh]">
            {fields.length > 0 && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {fields.map((field) => {
                  if (field.hidden) return null;
                  const fullWidth =
                    field.fullWidth || field.type === 'textarea' || field.type === 'checkbox';
                  const FieldWrapper = field.type === 'checkbox' || field.renderInput ? 'div' : 'label';

                  return (
                    <FieldWrapper
                      key={field.name}
                      className={`min-w-0 ${fullWidth ? 'sm:col-span-2' : ''}`}
                    >
                      {field.type !== 'checkbox' && field.labelKey && (
                        <span className="mb-1 block text-xs font-extrabold text-slate-500">
                          {t(field.labelKey)}
                        </span>
                      )}
                      {renderField(field, values[field.name], onChange)}
                      {field.hint}
                    </FieldWrapper>
                  );
                })}
              </div>
            )}

            {children}
          </div>

          <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-slate-100 bg-white p-3">
            <TravelActionButton onClick={onClose} variant="secondary" disabled={submitting}>
              {t('travel.common.cancel')}
            </TravelActionButton>
            <TravelActionButton
              type="submit"
              icon={SubmitIcon}
              variant="primary"
              disabled={submitting}
            >
              {submitting ? t('travel.common.saving') : t('travel.common.save')}
            </TravelActionButton>
          </div>
        </form>
      </div>
      <TravelErrorModal
        open={errorOpen}
        message={validationError || error}
        onClose={() => {
          setErrorOpen(false);
          setValidationError('');
        }}
      />
    </div>
  );
};

export const TravelRelationPicker = ({
  labelKey,
  value,
  onChange,
  records = [],
  getLabel,
  getMeta = null,
  searchPlaceholderKey,
  emptyKey,
  onQuickAdd,
  onAddDetails,
}) => {
  const [query, setQuery] = useState('');

  const selectedRecord = useMemo(
    () => records.find((record) => String(record?._id) === String(value)) || null,
    [records, value]
  );

  const filteredRecords = useMemo(() => {
    const cleanQuery = normalizeSearch(query);

    if (!cleanQuery) {
      return records.slice(0, 8);
    }

    return records
      .filter((record) => {
        const label = getLabel(record).toLowerCase();
        const meta = getMeta ? String(getMeta(record) || '').toLowerCase() : '';

        return label.includes(cleanQuery) || meta.includes(cleanQuery);
      })
      .slice(0, 8);
  }, [getLabel, getMeta, query, records]);

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-extrabold text-slate-600">{t(labelKey)}</p>
          <p className="truncate text-sm font-bold text-slate-900">
            {selectedRecord ? getLabel(selectedRecord) : t('travel.common.noneSelected')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {onQuickAdd && (
            <TravelActionButton icon={FaBolt} variant="soft" onClick={() => onQuickAdd(query)}>
              {t('travel.common.quickAdd')}
            </TravelActionButton>
          )}
          {onAddDetails && (
            <TravelActionButton
              icon={FaExternalLinkAlt}
              variant="secondary"
              onClick={() => onAddDetails(query)}
            >
              {t('travel.common.addWithDetails')}
            </TravelActionButton>
          )}
        </div>
      </div>

      <TravelSearchInput value={query} onChange={setQuery} placeholderKey={searchPlaceholderKey} />

      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {filteredRecords.map((record) => {
          const selected = String(record._id) === String(value);

          return (
            <button
              type="button"
              key={record._id}
              onClick={() => onChange(record._id, record)}
              className={`min-w-0 rounded-lg border px-3 py-2 text-left transition ${
                selected
                  ? 'border-cyan-300 bg-cyan-50 text-cyan-900'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span className="block truncate text-sm font-extrabold">{getLabel(record)}</span>
              {getMeta && (
                <span className="mt-0.5 block truncate text-xs font-semibold text-slate-500">
                  {getMeta(record) || '-'}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {filteredRecords.length === 0 && (
        <div className="mt-2 rounded-lg border border-dashed border-slate-200 bg-white px-3 py-4 text-center text-sm font-semibold text-slate-500">
          {t(emptyKey)}
        </div>
      )}
    </div>
  );
};

const noSearchResults = [];

export function useTravelMasterSearch(search, query, open, scope) {
  const searchRef = useRef(search);
  searchRef.current = search;
  const [result, setResult] = useState(null);
  const enabled = Boolean(search && query && open);
  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const records = await searchRef.current(query);
        if (!cancelled) setResult({ query, scope, records, failed: false });
      } catch {
        if (!cancelled) setResult({ query, scope, records: [], failed: true });
      }
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [enabled, query, scope]);
  const current = enabled && result?.query === query && result.scope === scope ? result : null;
  return { records: current?.records || noSearchResults, pending: enabled && !current, failed: Boolean(current?.failed) };
}

export const TravelCompactAutocomplete = ({
  labelKey,
  labelIcon: LabelIcon,
  value,
  onChange,
  records = [],
  getLabel,
  getMeta = null,
  placeholderKey,
  emptyKey = 'travel.common.noMatches',
  onQuickAdd = null,
  onAddDetails = null,
  addDetailsLabelKey = 'travel.common.addWithDetails',
  savedLabel = '',
  getSearchTerms = null,
  onSearch = null,
  searchScope,
  disabled = false,
  className = '',
}) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [quickAddPending, setQuickAddPending] = useState(false);
  const quickAddPendingRef = useRef(false);
  const cleanQuery = normalizeSearch(query);
  const remote = useTravelMasterSearch(onSearch, cleanQuery, open && !disabled, searchScope);

  const selectedRecord = useMemo(
    () => records.find((record) => String(record?._id) === String(value)) || null,
    [records, value]
  );

  useEffect(() => {
    if (!open) {
      setQuery(selectedRecord ? getLabel(selectedRecord) : savedLabel);
    }
  }, [getLabel, open, savedLabel, selectedRecord]);

  const filteredRecords = useMemo(() => {
    const cleanQuery = normalizeSearch(query);

    if (!cleanQuery) {
      return selectedRecord ? [selectedRecord] : [];
    }

    return [...new Map([...records, ...remote.records].map((record) => [String(record._id), record])).values()]
      .filter((record) => {
        const label = getLabel(record).toLowerCase();
        const meta = getMeta ? String(getMeta(record) || '').toLowerCase() : '';

        return label.includes(cleanQuery) || meta.includes(cleanQuery) ||
          getSearchTerms?.(record).some((term) => normalizeSearch(term).includes(cleanQuery));
      })
      .sort((left, right) => {
        if (!onSearch || !getSearchTerms) return 0;
        const exact = (record) => getSearchTerms(record).some((term) => normalizeSearch(term) === cleanQuery);
        return Number(exact(right)) - Number(exact(left));
      })
      .slice(0, 8);
  }, [getLabel, getMeta, getSearchTerms, onSearch, query, records, remote.records, selectedRecord]);

  const hasExactMatch = (getSearchTerms ? records : filteredRecords).some(
    (record) => normalizeSearch(getLabel(record)) === cleanQuery ||
      getSearchTerms?.(record).some((term) => normalizeSearch(term) === cleanQuery)
  );
  const showCreationActions = !disabled && cleanQuery && (onSearch
    ? !remote.pending && !remote.failed && filteredRecords.length === 0
    : !hasExactMatch) && (onQuickAdd || onAddDetails);

  const selectRecord = (record) => {
    onChange(record._id, record);
    setQuery(getLabel(record));
    setOpen(false);
  };

  const runQuickAdd = async () => {
    if (!onQuickAdd || quickAddPendingRef.current) {
      return;
    }

    quickAddPendingRef.current = true;
    setQuickAddPending(true);

    try {
      await onQuickAdd(query);
      setOpen(false);
    } catch (error) {
      setOpen(true);
    } finally {
      quickAddPendingRef.current = false;
      setQuickAddPending(false);
    }
  };

  return (
    <div className={`relative block min-w-0 ${className}`}>
      {labelKey && (
        <span className={`mb-1 text-xs font-extrabold text-slate-500 ${LabelIcon ? 'flex items-center gap-1.5' : 'block'}`}>
          {LabelIcon && <LabelIcon aria-hidden="true" className="shrink-0 text-current" />}
          {t(labelKey)}
        </span>
      )}
      <span className="relative block">
        <FaSearch
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-400"
        />
        <input
          type="search"
          value={query}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);

            if (!event.target.value && !savedLabel) {
              onChange('', null);
            }
          }}
          placeholder={placeholderKey ? t(placeholderKey) : ''}
          className="h-10 w-full rounded-lg border border-slate-200 bg-white px-9 text-sm font-semibold text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500"
        />
        {(value || savedLabel) && !disabled && (
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onChange('', null);
              setQuery('');
              setOpen(false);
            }}
            title={t('common.clear')}
            className="absolute right-2 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <FaTimes aria-hidden="true" className="text-xs" />
          </button>
        )}
      </span>

      {open && (
        <div className="absolute left-0 z-[200] mt-1 max-h-72 w-full min-w-[360px] max-w-[min(440px,calc(100vw-2rem))] overflow-auto rounded-lg border border-slate-200 bg-white p-1 shadow-2xl">
          {filteredRecords.map((record) => (
            <button
              type="button"
              key={record._id}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => selectRecord(record)}
              className={`block w-full rounded-md px-3 py-2 text-left transition ${
                String(record._id) === String(value)
                  ? 'bg-cyan-50 text-cyan-900'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span className="block truncate text-sm font-extrabold">{getLabel(record)}</span>
              {getMeta && (
                <span className="mt-0.5 block truncate text-xs font-semibold text-slate-500">
                  {getMeta(record) || '-'}
                </span>
              )}
            </button>
          ))}

          {cleanQuery && filteredRecords.length === 0 && (
            <div className="px-3 py-3 text-center text-sm font-semibold text-slate-500">
              {t(remote.pending ? 'travel.common.loading' : remote.failed ? 'travel.ops.masterSearchUnavailable' : emptyKey)}
            </div>
          )}

          {showCreationActions && (
            <div className="mt-1 flex flex-wrap gap-2 border-t border-slate-100 p-2">
              {onQuickAdd && (
                <TravelActionButton
                  icon={FaBolt}
                  variant="soft"
                  disabled={quickAddPending}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={runQuickAdd}
                >
                  {quickAddPending ? 'Saving...' : t('travel.common.quickAdd')}
                </TravelActionButton>
              )}
              {onAddDetails && (
                <TravelActionButton
                  icon={FaExternalLinkAlt}
                  variant="secondary"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onAddDetails(query);
                    setOpen(false);
                  }}
                >
                  {t(addDetailsLabelKey)}
                </TravelActionButton>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const getEditAction = (onClick) => (
  <TravelActionButton
    icon={FaEdit}
    variant="secondary"
    onClick={onClick}
    title={t('travel.common.edit')}
  >
    {t('travel.common.edit')}
  </TravelActionButton>
);

export const getAddAction = (onClick, labelKey = 'travel.common.add') => (
  <TravelActionButton icon={FaPlus} variant="primary" onClick={onClick}>
    {t(labelKey)}
  </TravelActionButton>
);

export const getQuickAddAction = (onClick) => (
  <TravelActionButton icon={FaBolt} variant="soft" onClick={onClick}>
    {t('travel.common.quickAdd')}
  </TravelActionButton>
);
