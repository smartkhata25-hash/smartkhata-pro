import { useEffect, useRef, useState } from 'react';
import { adminRequest, AdminDialog, dateTime, tr } from './AdminConsole';

export function deletionLabel(state) {
  switch (state) {
    case 'deleting': return tr('Deletion in progress', 'حذف جاری ہے');
    case 'interrupted': return tr('Deletion interrupted', 'حذف کا عمل رک گیا');
    case 'failed': return tr('Deletion failed', 'حذف ناکام ہو گیا');
    case 'deleted': return tr('Deletion completed', 'حذف مکمل ہو گیا');
    default: return tr('Deletion pending', 'حذف زیر التوا');
  }
}

export function DeletionProgress({ item }) {
  const storage = item.storage?.status === 'cleaned' ? tr('Cleaned', 'صفائی مکمل') :
    item.storage?.status === 'incomplete' ? tr('Incomplete', 'نامکمل') : '—';
  return <>
    <dl className="sk-admin-details">
      <div><dt>{tr('Collections completed', 'مکمل شدہ کلیکشنز')}</dt><dd>{item.completedCollections ?? '—'} / {item.totalCollections ?? '—'}</dd></div>
      <div><dt>{tr('Storage cleanup', 'اسٹوریج کی صفائی')}</dt><dd>{storage}</dd></div>
      <div><dt>{tr('Last progress', 'آخری پیش رفت')}</dt><dd>{dateTime(item.lastProgressAt)}</dd></div>
      {item.completedAt && <div><dt>{tr('Completed', 'مکمل')}</dt><dd>{dateTime(item.completedAt)}</dd></div>}
    </dl>
    {item.failure && <p role="alert" className="sk-admin-alert danger">{item.failure}</p>}
  </>;
}

export async function deletionRequest(path, method = 'GET', body) {
  return adminRequest('auth/admin/' + path, { method, body });
}

export default function AdminUserDeletion({ userId, onClose, onStatusChange }) {
  const [preview, setPreview] = useState(null);
  const [email, setEmail] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [password, setPassword] = useState('');
  const [verification, setVerification] = useState(null);
  const [verificationError, setVerificationError] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState('');
  const [completed, setCompleted] = useState(null);
  const [job, setJob] = useState(null);
  const endpoint = `users/${userId}/deletion`;

  useEffect(() => {
    let cancelled = false;
    deletionRequest(endpoint).then(
      (data) => {
        if (cancelled) return;
        setPreview(data);
        if (data.state === 'deleting') setJob(userId);
      },
      (failure) => { if (!cancelled) setError(failure.message); },
    );
    return () => { cancelled = true; };
  }, [endpoint, userId]);

  useEffect(() => {
    if (!verification) return undefined;
    const delay = Math.max(0, new Date(verification.expires).getTime() - Date.now());
    const timer = window.setTimeout(() => {
      setVerification(null);
      setVerificationError(tr('Verification expired. Verify the administrator password again.', 'تصدیق کی مدت ختم ہو گئی۔ ایڈمن پاس ورڈ دوبارہ تصدیق کریں۔'));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [verification]);

  useEffect(() => {
    if (!job) return undefined;
    let cancelled = false;
    let timer;
    const refresh = async () => {
      try {
        const result = await deletionRequest(`deletions/${job}`);
        if (cancelled) return;
        setError('');
        setPreview((value) => ({ ...value, ...result }));
        if (result.status === 'deleted' || result.status === 'failed' || result.retryable) {
          setJob(null);
          if (result.status === 'deleted') setCompleted(result);
          onStatusChange();
        } else timer = window.setTimeout(refresh, 1800);
      } catch (failure) {
        if (cancelled) return;
        setError(tr('Deletion status could not be refreshed. Retrying shortly.', 'حذف کی تازہ حالت دستیاب نہیں۔ کچھ دیر میں دوبارہ کوشش ہوگی۔'));
        timer = window.setTimeout(refresh, 10000);
      }
    };
    timer = window.setTimeout(refresh, 1000);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [job, onStatusChange]);

  const hasConfirmation = Boolean(preview && email === preview.email && confirmed);

  async function verify() {
    if (!hasConfirmation || !password || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    setVerificationError('');
    try {
      setVerification(await deletionRequest(`${endpoint}/reauthenticate`, 'POST', { password }));
    } catch (failure) {
      setVerificationError(failure.message);
    } finally {
      setPassword('');
      submitting.current = false;
      setBusy(false);
    }
  }

  async function remove() {
    if (!hasConfirmation || !verification || submitting.current || preview.state === 'deleting') return;
    submitting.current = true;
    setBusy(true);
    setError('');
    setVerification(null);
    try {
      const accepted = await deletionRequest(endpoint, 'DELETE', {
        email, tenantId: preview.tenantId, confirmed, proof: verification.proof,
      });
      setJob(accepted._id);
    } catch (failure) {
      setError(failure.message);
    } finally {
      submitting.current = false;
      onStatusChange();
      setBusy(false);
    }
  }

  if (job) {
    return <AdminDialog title={deletionLabel('deleting')} onClose={onClose}>
      <p role="status">{tr('The account is blocked while cleanup runs. Follow the request in Deletion history.',
        'صفائی مکمل ہونے تک اکاؤنٹ بند ہے۔ حذف کی تاریخ میں درخواست دیکھیں۔')}</p>
      {preview && <DeletionProgress item={preview} />}
      {error && <p role="alert" className="sk-admin-alert danger">{error}</p>}
    </AdminDialog>;
  }

  if (completed) {
    const total = Object.values(completed.counts || {}).reduce((sum, count) => sum + count, 0);
    return <AdminDialog title={tr('Permanent deletion completed', 'مستقل حذف مکمل ہو گیا')} onClose={onClose}>
      <p role="status">{completed.storage?.retentionNotice}</p>
      <DeletionProgress item={completed} />
      <dl className="sk-admin-details"><div><dt>{tr('Database records removed', 'حذف شدہ ڈیٹابیس ریکارڈ')}</dt><dd>{total}</dd></div>
      </dl>
    </AdminDialog>;
  }

  const details = preview ? [
    { label: tr('Name', 'نام'), value: preview.name },
    { label: tr('Email', 'ای میل'), value: preview.email },
    { label: tr('Account', 'اکاؤنٹ'), value: preview.accountType },
    { label: tr('Business modules', 'کاروباری ماڈیولز'), value: preview.modules.join(', ') || '—' },
    { label: tr('Subordinate staff', 'ماتحت عملہ'), value: preview.staffCount },
    { label: tr('Business records', 'کاروباری ریکارڈ'), value: preview.recordCount },
    { label: tr('Backup copies', 'بیک اپ کی نقول'), value: preview.backupCount ?? '—' },
    { label: tr('Backup and storage size', 'بیک اپ اور اسٹوریج کا سائز'), value: preview.storageBytes == null ? '—' : `${(preview.storageBytes / 1048576).toFixed(2)} MB` },
  ] : [];

  const action = preview?.state ? tr('Resume deletion', 'حذف دوبارہ شروع کریں') : tr('Permanently delete', 'مستقل حذف کریں');
  return <AdminDialog wide title={preview?.state ? deletionLabel(preview.state) : tr('Permanently delete user', 'صارف کو مستقل حذف کریں')}
    context={preview && `${preview.name} · ${preview.email}`} busy={busy} onClose={onClose}
    footer={<><button type="button" className="sk-admin-button" disabled={busy} onClick={onClose}>{tr('Cancel', 'منسوخ کریں')}</button>
      <button type="button" className="sk-admin-button danger" disabled={busy || !hasConfirmation || !verification || preview?.state === 'deleting'} onClick={remove}>{action}</button></>}>
    {!preview && !error && <p role="status">{tr('Loading deletion preview…', 'حذف کی تفصیل کھل رہی ہے…')}</p>}
    {preview && <>
      <p className="sk-admin-alert danger">{tr('This operation is irreversible. Review the account and its data before continuing.',
        'مستقل حذف واپس نہیں ہو سکتا۔ آگے بڑھنے سے پہلے اکاؤنٹ اور ریکارڈ دیکھیں۔')}</p>
      <dl className="sk-admin-details">{details.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <p className="sk-admin-secondary">{preview.retentionNotice}</p>
      {preview.state && <DeletionProgress item={preview} />}
      <fieldset disabled={busy} className="sk-admin-stack">
        <label className="sk-admin-field">{tr('Re-enter the exact user email', 'صارف کی درست ای میل دوبارہ درج کریں')}
          <input type="text" name="deletion-target-confirmation" dir="ltr" inputMode="email" autoComplete="off" spellCheck={false} className="sk-admin-input" value={email}
            aria-invalid={Boolean(email && email !== preview.email)}
            onChange={(event) => { setEmail(event.target.value); setVerification(null); }} />
          {email && email !== preview.email && <span className="sk-admin-errors">{tr('Email does not match the target account.', 'ای میل متعلقہ اکاؤنٹ سے نہیں ملتی۔')}</span>}
        </label>
        <label className="sk-admin-check">
          <input type="checkbox" checked={confirmed}
            onChange={(event) => { setConfirmed(event.target.checked); setVerification(null); }} />
          {tr('I confirm permanent deletion.', 'میں مستقل حذف کی تصدیق کرتا ہوں۔')}
        </label>
        {email === preview.email && !confirmed && <p className="sk-admin-errors">{tr('Confirm permanent deletion to continue.', 'آگے بڑھنے کے لیے مستقل حذف کی تصدیق کریں۔')}</p>}
        {verification ? <p role="status" className="sk-admin-alert success">{tr('Administrator verified for this request.', 'اس درخواست کے لیے ایڈمن کی تصدیق ہو گئی۔')}</p> :
          <label className="sk-admin-field">{tr('Administrator password', 'ایڈمن پاس ورڈ')}
            <input type="password" autoComplete="current-password" className="sk-admin-input"
              value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>}
        {verificationError && <p role="alert" className="sk-admin-errors">{verificationError}</p>}
        {!verification && <button type="button" disabled={!hasConfirmation || !password || busy}
          onClick={verify} className="sk-admin-button">
          {tr('Verify administrator', 'ایڈمن کی تصدیق کریں')}
        </button>}
      </fieldset>
    </>}
    {error && <p role="alert" className="sk-admin-alert danger">{error}</p>}
  </AdminDialog>;
}
