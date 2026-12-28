import { useEffect, useState } from 'react';
import { AdminDialog, AdminStatus, dateTime, tr } from './AdminConsole';
import { deletionLabel, DeletionProgress, deletionRequest } from './AdminUserDeletion';

export default function AdminDeletionHistory({ onClose, onResume }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    deletionRequest('deletions').then(
      (data) => { if (!cancelled) setItems(data); },
      (failure) => { if (!cancelled) setError(failure.message); },
    );
    return () => { cancelled = true; };
  }, []);

  return <AdminDialog title={tr('Permanent deletion history', 'مستقل حذف کی تاریخ')} wide onClose={onClose}>
    {error ? <p role="alert" className="sk-admin-alert danger">{error}</p> : !items || !items.length ?
      <p role="status">{items ? tr('No deletion requests yet.', 'حذف کی کوئی درخواست موجود نہیں۔') : tr('Loading history…', 'تاریخ کھل رہی ہے…')}</p> : null}
    {items?.map((item) => <article key={item._id} className="sk-admin-panel sk-admin-stack">
      <h3>{item._id} <AdminStatus tone={item.state === 'deleted' ? 'success' : item.state === 'failed' ? 'danger' : 'warning'}>{deletionLabel(item.state)}</AdminStatus></h3>
      <dl className="sk-admin-details">
        <div><dt>{tr('Administrator', 'ایڈمن')}</dt><dd>{item.administratorId}</dd></div>
        <div><dt>{tr('Requested', 'درخواست دی گئی')}</dt><dd>{dateTime(item.createdAt)}</dd></div>
        <div><dt>{tr('Records removed', 'حذف شدہ ریکارڈ')}</dt><dd>{item.counts ? Object.values(item.counts).reduce((sum, count) => sum + count, 0) : '—'}</dd></div>
      </dl>
      <DeletionProgress item={item} />
      {item.retryable && <button type="button" className="sk-admin-button" onClick={() => onResume(item._id)}>
        {tr('Resume deletion', 'حذف دوبارہ شروع کریں')}
      </button>}
    </article>)}
  </AdminDialog>;
}
