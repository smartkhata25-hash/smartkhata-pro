import { useEffect, useId, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FiArchive, FiArrowLeft, FiBell, FiCreditCard, FiGrid, FiMonitor, FiSend, FiUsers, FiX } from 'react-icons/fi';
import { getCurrentLanguage } from '../i18n/i18n';
import './AdminConsole.css';

export const tr = (en, ur) => getCurrentLanguage() === 'ur' ? ur : en;
export const accountName = (user) => user.businessName || user.name;
export const dateTime = (value) => value ? new Date(value).toLocaleString(tr('en-PK', 'ur-PK'), { dateStyle: 'medium', timeStyle: 'short' }) : '—';
export const money = (paisa) => (paisa / 100).toLocaleString('en-PK', { style: 'currency', currency: 'PKR' });

export async function adminRequest(path, { method = 'GET', body, signal } = {}) {
  const response = await fetch(`${process.env.REACT_APP_API_BASE_URL || ''}/api/${path}`, {
    method, signal, cache: 'no-store', headers: { Authorization: `Bearer ${localStorage.getItem('token')}`,
      ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.message || data.msg || data.error || tr('The request failed.', 'درخواست مکمل نہیں ہو سکی۔')), { status: response.status });
  return data;
}

const links = [
  ['overview', FiGrid, 'Overview', 'جائزہ'], ['accounts', FiUsers, 'Users & businesses', 'صارفین اور کاروبار'],
  ['devices', FiMonitor, 'Registered devices', 'رجسٹرڈ ڈیوائسز'], ['packages', FiCreditCard, 'Offline access', 'آف لائن سہولت'],
  ['invite', FiSend, 'Invitations', 'دعوت نامے'], ['notifications', FiBell, 'Notifications', 'اطلاعات'],
  ['history', FiArchive, 'Deletion history', 'حذف کی تاریخ'],
];

export function AdminShell({ section, onSelect, children }) {
  const navigate = useNavigate();
  function navigateTo(key) {
    if (key === 'invite') navigate('/admin/invite');
    else if (onSelect) onSelect(key);
    else navigate('/admin/devices?view=' + key);
  }
  return <div className="sk-admin" dir={tr('ltr', 'rtl')}>
    <aside className="sk-admin-rail">
      <Link to="/admin/devices" className="sk-admin-brand">
        <span className="sk-admin-logo"><img src={`${process.env.PUBLIC_URL || '.'}/logo.png`} alt="" /></span>
        <span><strong>Smart Khata</strong><small>{tr('Super Admin', 'سپر ایڈمن')}</small></span>
      </Link>
      <nav aria-label={tr('Administration', 'انتظامیہ')}>
        {links.map(([key, Icon, en, ur]) => {
          const props = { className: 'sk-admin-nav-link', 'aria-current': section === key ? 'page' : undefined };
          const label = <><Icon aria-hidden="true" /><span>{tr(en, ur)}</span></>;
          return key === 'invite' || !onSelect ? <Link key={key} {...props} to={key === 'invite' ? '/admin/invite' : `/admin/devices?view=${key}`}>{label}</Link> :
            <button key={key} {...props} type="button" onClick={() => onSelect(key)}>{label}</button>;
        })}
      </nav>
      <label className="sk-admin-mobile-nav"><span>{tr('Go to', 'صفحہ منتخب کریں')}</span>
        <select aria-label={tr('Administration', 'انتظامیہ')} value={section} onChange={(event) => navigateTo(event.target.value)}>
          {links.map(([key, , en, ur]) => <option key={key} value={key}>{tr(en, ur)}</option>)}
        </select>
      </label>
      <Link className="sk-admin-nav-link sk-admin-return" to="/dashboard"><FiArrowLeft aria-hidden="true" />{tr('Back to app', 'ایپ پر واپس')}</Link>
    </aside>
    <main className="sk-admin-content">{children}</main>
  </div>;
}

export function AdminDialog({ title, context, onClose, busy = false, wide = false, children, footer }) {
  const dialog = useRef();
  const titleId = useId();
  useEffect(() => {
    const node = dialog.current;
    const trigger = document.activeElement;
    node.showModal();
    return () => { node.close(); if (trigger?.isConnected) trigger.focus(); };
  }, []);
  return <dialog ref={dialog} aria-labelledby={titleId} className={`sk-admin-dialog${wide ? ' wide' : ''}`} dir={tr('ltr', 'rtl')}
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <header><div><h2 id={titleId}>{title}</h2>{context && <p>{context}</p>}</div>
      <button type="button" className="sk-admin-button icon" disabled={busy} onClick={onClose} aria-label={tr('Close dialog', 'ڈائیلاگ بند کریں')}><FiX aria-hidden="true" /></button>
    </header>
    <div className="sk-admin-dialog-body" aria-busy={busy}>{children}</div>
    <footer>{footer || <button type="button" className="sk-admin-button" disabled={busy} onClick={onClose}>{tr('Close', 'بند کریں')}</button>}</footer>
  </dialog>;
}

export function AdminStatus({ tone = 'neutral', children }) {
  return <span className={`sk-admin-status ${tone}`}>{children}</span>;
}
