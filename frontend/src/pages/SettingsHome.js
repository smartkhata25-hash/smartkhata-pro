import { weavingSettingsAccess } from '../utils/weavingSettingsAccess';
import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { FaBox, FaCog, FaWarehouse, FaBoxes, FaFileInvoiceDollar, FaPrint, FaWhatsapp, FaChevronRight } from 'react-icons/fa';
import './SettingsHome.css';
import { getCurrentLanguage, t } from '../i18n/i18n';
import { getStoredUser, hasPermission, isOwner } from '../utils/permissionHelper';
import { isModuleEnabled, KNOWN_MODULES, MODULE_KEYS } from '../utils/moduleConfig';
import { isTravelContext } from '../utils/travelContext';
import { isWeavingContext } from '../utils/weavingContext';
import { useTradingLocal } from '../offline/tradingData';
import useBillBook, { saveBillBook } from '../hooks/useBillBook';

const icons = { packing: FaBox, production: FaCog, godown: FaWarehouse, inventory: FaBoxes, sales: FaFileInvoiceDollar, print: FaPrint, whatsapp: FaWhatsapp };

export default function SettingsHome({ sales = false }) {
  const user = getStoredUser();
  const local = useTradingLocal();
  const location = useLocation();
  const requestedWorkspace = new URLSearchParams(location.search).get('workspace');
  let workspace = MODULE_KEYS.TRADING;
  if (KNOWN_MODULES.includes(requestedWorkspace)) workspace = requestedWorkspace;
  else if (isWeavingContext(location)) workspace = MODULE_KEYS.WEAVING;
  else if (isTravelContext(location)) workspace = MODULE_KEYS.TRAVEL;
  const owner = workspace === MODULE_KEYS.TRADING && user && isOwner(user) && !local && isModuleEnabled(user, MODULE_KEYS.TRADING);
  const [attempt, setAttempt] = useState(0);
  const access = useBillBook(sales && owner, true, attempt);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const print = hasPermission('settings.print', user) && (workspace !== MODULE_KEYS.WEAVING || isModuleEnabled(user, MODULE_KEYS.WEAVING));
  const weaving = workspace === MODULE_KEYS.WEAVING;
  const weavingAccess = weaving && isModuleEnabled(user, MODULE_KEYS.WEAVING) && weavingSettingsAccess(user);
  const scope = weaving || workspace === MODULE_KEYS.TRAVEL ? `?moduleScope=${workspace}` : '';
  const links = [
    weavingAccess.packing && ['/weaving/settings/packing', 'packing'],
    weavingAccess.manage && ['/weaving/settings?section=production', 'production'],
    weavingAccess.manage && ['/weaving/settings?section=godowns', 'godown'],
    owner && ['/inventory?settings=true', 'inventory'],
    owner && ['/settings/sales', 'sales'],
    print && ['/print-settings' + scope, 'print'],
    print && ['/whatsapp-settings' + scope, 'whatsapp'],
  ].filter(Boolean);
  if (sales ? !owner : !links.length) return null;
  const toggle = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await saveBillBook(!access.value);
      setFeedback({ key: 'book.saved' });
    } catch (error) {
      setFeedback({ error });
    } finally {
      setBusy(false);
    }
  };
  const failure = access?.error || feedback?.error;
  const status = busy ? 'common.saving' : !access ? 'common.loading' : feedback?.key;
  const enabled = Boolean(access?.value);
  return (
    <main className="kh-settings" dir={getCurrentLanguage() === 'ur' ? 'rtl' : 'ltr'}>
      <h1>{t(sales ? 'book.sales' : 'book.settings')}</h1>
      {sales ? (
        <div className="kh-setting-panel">
          <label className="kh-toggle">
            <span className="kh-setting-icon"><FaFileInvoiceDollar aria-hidden="true" /></span>
            <span>{t('book.enable')}</span>
            <span className="kh-control">
              <input type="checkbox" aria-label={t('book.enable')} checked={enabled} disabled={busy || !access || Boolean(access.error)}
                onChange={toggle} />
              <span className="kh-track" aria-hidden="true" />
              <span aria-hidden="true">{access?.value === undefined ? '—' : t(enabled ? 'book.on' : 'book.off')}</span>
            </span>
          </label>
          {failure ? (
            <div className="kh-feedback" role="alert">
              <span>{t(access?.error ? 'book.loadError' : 'book.saveError')} {t(failure.message)}
                {failure.status && <bdi dir="ltr"> (HTTP {failure.status})</bdi>}
              </span>
              <button type="button" onClick={() => {
                setFeedback(null);
                if (access.error) setAttempt(value => value + 1);
                else toggle();
              }}>{t('book.retry')}</button>
            </div>
          ) : <div className="kh-feedback" role="status">{status && t(status)}</div>}
        </div>
      ) : (
        <nav className="kh-setting-grid" aria-label={t('book.settings')}>
          {links.map(([path, key]) => {
            const Icon = icons[key];
            return (
              <Link key={path} to={path} className={'kh-setting-link kh-' + key}>
                <span className="kh-setting-icon"><Icon aria-hidden="true" /></span>
                <span>{t('book.' + key)}</span>
                <FaChevronRight aria-hidden="true" className="kh-next" />
              </Link>
            );
          })}
        </nav>
      )}
    </main>
  );
}
