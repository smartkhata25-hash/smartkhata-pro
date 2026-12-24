import React, { useEffect, useRef, useState } from 'react';
import { FaRegAddressBook } from 'react-icons/fa';
import { t } from '../i18n/i18n';
import './ContactPhoneInput.css';

const clean = value => typeof value === 'string' ? value.trim() : '';

export default function ContactPhoneInput({
  enabled, isEditMode, formData, setFormData, onChange, ...inputProps
}) {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [choices, setChoices] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const supported = enabled && window.isSecureContext && window.top === window &&
    typeof navigator.contacts?.select === 'function';

  const input = (
    <input
      {...inputProps}
      type="text"
      name="phone"
      value={formData.phone}
      onChange={event => {
        setChoices(null);
        setMessage('');
        onChange(event);
      }}
    />
  );
  if (!supported) return input;

  const apply = (phone, name) => {
    setFormData(previous => ({
      ...previous,
      phone,
      ...(!isEditMode && name && !clean(previous.name) ? { name } : {}),
    }));
    setChoices(null);
  };

  const pick = async () => {
    if (busy) return;
    setChoices(null);
    setMessage('');
    setBusy(true);
    try {
      const includeName = !isEditMode && !clean(formData.name);
      const [contact] = await navigator.contacts.select(
        includeName ? ['name', 'tel'] : ['tel'], { multiple: false }
      );
      if (!mounted.current || !contact) return;
      const numbers = [...new Set((contact.tel || []).map(clean).filter(Boolean))];
      const name = includeName ? clean(contact.name?.[0]) : '';
      if (!numbers.length) setMessage('contactPicker.noPhone');
      else if (numbers.length === 1) apply(numbers[0], name);
      else setChoices({ numbers, name });
    } catch (error) {
      if (mounted.current && error?.name !== 'AbortError') setMessage('contactPicker.unavailable');
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const label = t('contactPicker.select');
  return (
    <div className="contact-phone">
      <div className="contact-phone-field">
        {input}
        <button type="button" title={label} aria-label={label} disabled={busy} onClick={pick}>
          <FaRegAddressBook size={17} aria-hidden="true" />
        </button>
      </div>
      {message && <small role="status">{t(message)}</small>}
      {choices && (
        <div
          className="contact-phone-choices"
          role="group"
          aria-label={t('contactPicker.chooseNumber')}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              setChoices(null);
            }
          }}
        >
          <small>{t('contactPicker.chooseNumber')}</small>
          {choices.numbers.map(number => (
            <button key={number} type="button" dir="ltr" onClick={() => apply(number, choices.name)}>
              {number}
            </button>
          ))}
          <button type="button" onClick={() => setChoices(null)}>{t('common.cancel')}</button>
        </div>
      )}
    </div>
  );
}
