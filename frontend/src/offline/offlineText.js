import { getCurrentLanguage } from '../i18n/i18n';

export const text = (en, ur) => (getCurrentLanguage() === 'ur' ? ur : en);
export const isUrdu = () => getCurrentLanguage() === 'ur';
export const when = (value) => value ? new Date(value).toLocaleString(isUrdu() ? 'ur-PK' : 'en-PK', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

// One clear next step for each server or device reason. Raw codes stay in the optional details.
const reasons = {
  ENROLLMENT_REQUIRED: ['Register this computer first.', 'پہلے یہ کمپیوٹر رجسٹر کریں۔'],
  DEVICE_PENDING_APPROVAL: ['Approve this computer in Device & Offline Management.', 'ڈیوائس اور آف لائن انتظام میں اس کمپیوٹر کو منظور کریں۔'],
  DEVICE_NOT_APPROVED: ['This computer’s access was removed. Register it again.', 'اس کمپیوٹر کی اجازت ختم کر دی گئی ہے۔ اسے دوبارہ رجسٹر کریں۔'],
  DEVICE_NOT_PREFERRED: ['Choose this computer as the offline writer.', 'اس کمپیوٹر کو آف لائن اندراج کے لیے منتخب کریں۔'],
  FRESH_LOGIN_REQUIRED: ['For security, sign out and sign in again, then try within 15 minutes.', 'حفاظت کے لیے لاگ آؤٹ کر کے دوبارہ لاگ اِن کریں اور 15 منٹ کے اندر کوشش کریں۔'],
  OFFLINE_NOT_ENABLED: ['Offline is turned off for this business. Contact your administrator.', 'اس کاروبار کے لیے آف لائن بند ہے۔ ایڈمن سے رابطہ کریں۔'],
  OFFLINE_NOT_AVAILABLE: ['Offline accounting is not available for this business yet.', 'اس کاروبار کے لیے آف لائن حساب ابھی دستیاب نہیں۔'],
  LOGIN_INSTALLATION_CHANGED: ['Sign in on this computer with the account that registered it.', 'اسی اکاؤنٹ سے لاگ اِن کریں جس سے یہ کمپیوٹر رجسٹر ہوا تھا۔'],
  LOGIN_REQUIRED: ['Sign in again to continue.', 'جاری رکھنے کے لیے دوبارہ لاگ اِن کریں۔'],
  OWNER_REQUIRED: ['Only the business owner can do this.', 'یہ کام صرف کاروبار کا مالک کر سکتا ہے۔'],
  WINDOWS_REQUIRED: ['Offline accounting runs in the Smart Khata Windows app.', 'آف لائن حساب Smart Khata کی Windows ایپ میں چلتا ہے۔'],
  OFFLINE_WORK_PRESERVED: ['This computer has offline entries for another account. Sign in with that account to sync them first.', 'اس کمپیوٹر پر دوسرے اکاؤنٹ کے آف لائن اندراجات ہیں۔ پہلے اسی اکاؤنٹ سے لاگ اِن کر کے انہیں ہم آہنگ کریں۔'],
  LOCAL_BACKUP_REQUIRED: ['Protected storage on this computer needs attention.', 'اس کمپیوٹر کی محفوظ اسٹوریج کی جانچ درکار ہے۔'],
  UNLOCK_FAILED: ['Incorrect passphrase.', 'پاس فریز درست نہیں۔'],
  RETRY_LATER: ['Please wait a moment and try again.', 'تھوڑا انتظار کر کے دوبارہ کوشش کریں۔'],
  ATTEMPT_LIMIT: ['Too many attempts. Remove this registration and register again online.', 'بہت زیادہ کوششیں۔ یہ رجسٹریشن ہٹا کر آن لائن دوبارہ رجسٹر کریں۔'],
  CLOCK_ROLLBACK: ['The computer clock moved backwards. Correct the time and reconnect.', 'کمپیوٹر کی گھڑی پیچھے ہو گئی ہے۔ وقت درست کر کے دوبارہ جڑیں۔'],
  EXPIRED: ['Saved offline data expired. Connect to refresh it.', 'محفوظ آف لائن ڈیٹا کی مدت ختم ہو گئی۔ ریفریش کے لیے آن لائن ہوں۔'],
  ALREADY_ENROLLED: ['This computer is already registered.', 'یہ کمپیوٹر پہلے سے رجسٹرڈ ہے۔'],
  CONFIRMATION_REQUIRED: ['The device number does not match.', 'ڈیوائس نمبر درست نہیں۔'],
  OFFLINE_RECONCILIATION_IN_PROGRESS: ['Offline entries are being reconciled. Save new entries after the owner restores online mode.', 'آف لائن اندراجات کی جانچ جاری ہے۔ مالک کے آن لائن موڈ بحال کرنے کے بعد نئے اندراجات محفوظ کریں۔'],
  LOST_DEVICE_UNSYNCED: ['Some entries on this computer were not synced. Confirm to continue.', 'اس کمپیوٹر کے کچھ اندراجات ہم آہنگ نہیں ہوئے۔ جاری رکھنے کے لیے تصدیق کریں۔'],
  PROVISIONAL_EFFECTS_CONFLICT: ['An entry no longer matches the online records. It is kept safely for review.', 'ایک اندراج آن لائن ریکارڈ سے مطابقت نہیں رکھتا۔ جائزے کے لیے محفوظ ہے۔'],
  WRITER_RECOVERY_REQUIRED: ['The current offline computer still has entries to sync. Sync and restore online on that computer before choosing another one.', 'موجودہ آف لائن کمپیوٹر میں ابھی ہم آہنگی کے اندراجات باقی ہیں۔ دوسرا کمپیوٹر چننے سے پہلے اسی کمپیوٹر پر ہم آہنگی کر کے آن لائن موڈ بحال کریں۔'],
  PROVISIONAL_RECOVERY_REQUIRED: ['Earlier offline entries must be synced and reviewed before new offline work.', 'نئے آف لائن کام سے پہلے پچھلے آف لائن اندراجات کی ہم آہنگی اور جانچ ضروری ہے۔'],
  PASSPHRASE_LENGTH: ['Use a passphrase of at least 12 characters.', 'کم از کم 12 حروف کا پاس فریز استعمال کریں۔'],
  NETWORK_UNAVAILABLE: ['There is no connection to the server. Your saved data is safe; it will sync when you are online.', 'سرور سے رابطہ نہیں ہے۔ آپ کا محفوظ ڈیٹا محفوظ ہے، آن لائن ہوتے ہی ہم آہنگ ہو جائے گا۔'],
  NETWORK_UNREACHABLE: ['The server could not be reached. Check your internet connection and try again.', 'سرور سے رابطہ نہیں ہو سکا۔ انٹرنیٹ چیک کر کے دوبارہ کوشش کریں۔'],
  NETWORK_TIMEOUT: ['The server took too long to respond. Try again in a moment.', 'سرور نے جواب دینے میں بہت دیر لگائی۔ تھوڑی دیر بعد دوبارہ کوشش کریں۔'],
  SERVER_FAILURE: ['The server had a problem. Your data and sign-in are not the cause. Try again shortly.', 'سرور میں خرابی ہے۔ آپ کے ڈیٹا یا لاگ اِن کا قصور نہیں۔ تھوڑی دیر بعد دوبارہ کوشش کریں۔'],
  RATE_LIMITED: ['Too many requests. Wait a few minutes and try again.', 'بہت زیادہ درخواستیں۔ چند منٹ انتظار کر کے دوبارہ کوشش کریں۔'],
  OFFLINE_READ_DISABLED: ['Offline is not turned on for this business. Ask your administrator to enable it.', 'اس کاروبار کے لیے آف لائن آن نہیں ہے۔ ایڈمن سے اسے فعال کروائیں۔'],
  OFFLINE_SERVICE_UNAVAILABLE: ['The offline service is not ready on the server right now. This is not a problem with your account, and online features are not affected. Contact your administrator if it continues.', 'سرور پر آف لائن سروس ابھی تیار نہیں۔ یہ آپ کے اکاؤنٹ کا مسئلہ نہیں اور آن لائن سہولیات متاثر نہیں۔ مسئلہ جاری رہے تو ایڈمن سے رابطہ کریں۔'],
  DENIED: ['Access was denied. Sign in again; if it continues, ask your administrator.', 'رسائی نہیں دی گئی۔ دوبارہ لاگ اِن کریں؛ مسئلہ رہے تو ایڈمن سے پوچھیں۔'],
  REFRESH_FAILED: ['The server could not complete the refresh. Try again shortly.', 'سرور ریفریش مکمل نہیں کر سکا۔ تھوڑی دیر بعد دوبارہ کوشش کریں۔'],
  LEDGER_INTEGRITY: ['The downloaded ledger history failed verification and was not used. It will be requested again.', 'ڈاؤن لوڈ کی گئی کھاتے کی تاریخ کی تصدیق ناکام رہی اور استعمال نہیں ہوئی۔ دوبارہ منگوائی جائے گی۔'],
  LEDGER_TOO_LARGE: ['This ledger is too large to keep offline. Its history needs an online connection.', 'یہ کھاتہ آف لائن رکھنے کے لیے بہت بڑا ہے۔ اس کی تاریخ کے لیے انٹرنیٹ درکار ہے۔'],
};

export const reasonOf = (cause) => cause?.reason || cause?.code || cause?.error || 'UNAVAILABLE';
export function explain(code) {
  // Unknown reasons are not blamed on the connection or the account: the raw code stays in the optional details.
  const pair = reasons[code] || ['The request could not be completed. Your data is safe. Try again, and contact support if it continues.', 'درخواست مکمل نہیں ہو سکی۔ آپ کا ڈیٹا محفوظ ہے۔ دوبارہ کوشش کریں، مسئلہ رہے تو سپورٹ سے رابطہ کریں۔'];
  return text(...pair);
}
