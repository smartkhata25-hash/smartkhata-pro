import React from 'react';
import { FaEdit, FaTrash } from 'react-icons/fa';

import { t } from '../../i18n/i18n';

const TravelLedgerRowActions = ({
  entry,
  editPath = '',
  canDelete = false,
  deleting = false,
  onEdit,
  onDelete,
}) => {
  if (!editPath && !canDelete) return null;

  return (
    <span className="no-print inline-flex items-center gap-1.5">
      {editPath && (
        <button
          type="button"
          className="btn btn-primary"
          title={t('common.edit')}
          aria-label={`${t('common.edit')} ${entry?.billNo || entry?.sourceLabel || ''}`}
          onClick={(event) => {
            event.stopPropagation();
            onEdit?.(entry, editPath);
          }}
          style={{ padding: '6px 8px', minWidth: 0 }}
        >
          <FaEdit aria-hidden="true" />
        </button>
      )}

      {canDelete && (
        <button
          type="button"
          className="btn btn-danger"
          title={t('common.delete')}
          aria-label={`${t('common.delete')} ${entry?.billNo || entry?.sourceLabel || ''}`}
          disabled={deleting}
          onClick={(event) => {
            event.stopPropagation();
            onDelete?.(entry);
          }}
          style={{ padding: '6px 8px', minWidth: 0 }}
        >
          <FaTrash aria-hidden="true" />
        </button>
      )}
    </span>
  );
};

export default TravelLedgerRowActions;
