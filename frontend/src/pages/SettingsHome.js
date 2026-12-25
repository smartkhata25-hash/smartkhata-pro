import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { t } from '../i18n/i18n';
import { getStoredUser, hasPermission, isOwner } from '../utils/permissionHelper';
import { isModuleEnabled, MODULE_KEYS } from '../utils/moduleConfig';
import { useTradingLocal } from '../offline/tradingData';
import useBillBook, { saveBillBook } from '../hooks/useBillBook';

export default function SettingsHome({ sales = false }) {
  const user = getStoredUser();
  const local = useTradingLocal();
  const workspace = new URLSearchParams(useLocation().search).get('workspace') || MODULE_KEYS.TRADING;
  const owner = workspace === MODULE_KEYS.TRADING && user && isOwner(user) && !local && isModuleEnabled(user, MODULE_KEYS.TRADING);
  const access = useBillBook(sales && owner, true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const print = hasPermission('settings.print', user);
  const links = [
    owner && ['/inventory?settings=true', 'inventory'],
    owner && ['/settings/sales', 'sales'],
    print && ['/print-settings', 'print'],
    print && ['/whatsapp-settings', 'whatsapp'],
  ].filter(Boolean);
  if (sales ? !owner : !links.length) return null;
  const toggle = async () => {
    setBusy(true);
    setError(false);
    try {
      await saveBillBook(!access.value);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="max-w-3xl mx-auto p-4">
      <h1 className="font-semibold text-lg mb-3">{t(sales ? 'book.sales' : 'book.settings')}</h1>
      {sales ? (
        <div className="border rounded p-3 bg-white">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={Boolean(access?.value)} disabled={busy || !access || access.error} onChange={toggle} />
            {t('book.enable')}
          </label>
          {(error || access?.error) && <p role="alert">{t('book.failed')}</p>}
        </div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {links.map(([path, key]) => <Link key={path} to={path} className="rounded border bg-white p-3 hover:bg-gray-50">{t('book.' + key)}</Link>)}
        </div>
      )}
    </main>
  );
}
