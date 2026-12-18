import { useState } from 'react';
import { AdminShell, adminRequest, tr } from '../components/AdminConsole';

export default function InviteUser() {
  const [email, setEmail] = useState('');
  const [result, setResult] = useState(null);
  const [notice, setNotice] = useState(null);
  const [loading, setLoading] = useState(false);

  async function generate(event) {
    event.preventDefault();
    setLoading(true);
    setResult(null);
    setNotice(null);
    try { setResult(await adminRequest('invite/generate', { method: 'POST', body: { email: email.trim().toLowerCase() } })); }
    catch (failure) { setNotice({ error: true, message: failure.message }); }
    finally { setLoading(false); }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(result.code);
      setNotice({ message: tr('Code copied.', 'کوڈ کاپی ہو گیا۔') });
    } catch {
      setNotice({ error: true, message: tr('Select the code to copy it.', 'کاپی کرنے کے لیے کوڈ منتخب کریں۔') });
    }
  }

  return <AdminShell section="invite">
    <header className="sk-admin-heading"><div><h1>{tr('Invitations', 'دعوت نامے')}</h1>
      <p>{tr('Send a registration invitation to a user’s email.', 'صارف کی ای میل پر رجسٹریشن کی دعوت بھیجیں۔')}</p></div></header>
    <section className="sk-admin-panel sk-admin-invite">
      <form className="sk-admin-stack" onSubmit={generate}>
        <label className="sk-admin-field">{tr('User email', 'صارف کی ای میل')}<input className="sk-admin-input" dir="ltr" type="email" autoComplete="off"
          required value={email} onChange={(event) => setEmail(event.target.value)} disabled={loading} /></label>
        <button type="submit" className="sk-admin-button primary" disabled={loading || !email.trim()}>{loading ? tr('Sending…', 'بھیج رہے ہیں…') : tr('Send invite code', 'دعوتی کوڈ بھیجیں')}</button>
      </form>
      {notice && <p className={'sk-admin-alert ' + (notice.error ? 'danger' : 'success')} role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
    </section>
    {result && <section className="sk-admin-panel sk-admin-invite sk-admin-stack" aria-live="polite">
      <h2>{tr('Invitation sent', 'دعوت بھیج دی گئی')}</h2><p><bdi>{result.email}</bdi></p>
      {result.code && <div className="sk-admin-actions"><bdi className="sk-admin-invite-code">{result.code}</bdi>
        <button type="button" className="sk-admin-button" onClick={copy}>{tr('Copy code', 'کوڈ کاپی کریں')}</button></div>}
    </section>}
  </AdminShell>;
}
