import { t } from '../i18n/i18n';

// One honest explanation for a failed request. The kind says what really failed (internet, server, credentials, blocked
// account, expired session, rate limit) so a server fault is never reported as a password or connection problem.
// Only fixed, localized texts are shown: server internals, tokens and configuration never reach the screen.
const blockedPattern = /blocked|deactivat|disabled|suspend|not linked|owner account not found|unavailable/i;
const timeoutPattern = /timeout|timed out/i;

export function classifyRequestError(error, { login = false } = {}) {
  const status = error?.response?.status ?? error?.status;
  const serverMessage = typeof error?.response?.data?.msg === 'string' ? error.response.data.msg
    : typeof error?.response?.data?.message === 'string' ? error.response.data.message : '';
  if (status === undefined) {
    // A reply that is not JSON (for example a gateway page while the service restarts) is a server fault.
    if (error instanceof SyntaxError) return 'server';
    if (error?.code === 'ECONNABORTED' || error?.name === 'TimeoutError' || timeoutPattern.test(String(error?.message))) return 'timeout';
    return typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'unreachable';
  }
  if (status >= 500) return 'server';
  if (status === 429 || status === 423) return 'rateLimited';
  if (status === 401) return login ? 'credentials' : 'sessionExpired';
  if (status === 403) return blockedPattern.test(serverMessage) || login ? 'blocked' : 'forbidden';
  if (login && status === 404) return 'credentials';
  return 'rejected';
}

const keys = {
  offline: 'errors.noInternet', unreachable: 'errors.unreachable', timeout: 'errors.timeout', server: 'errors.server',
  credentials: 'errors.credentials', blocked: 'errors.accountBlocked', sessionExpired: 'errors.sessionExpired',
  rateLimited: 'errors.rateLimited', forbidden: 'errors.forbidden', rejected: 'errors.rejected',
};

export function describeRequestError(error, options) {
  const kind = classifyRequestError(error, options);
  const serverMessage = error?.response?.data?.msg;
  // A rejected request (400-level validation) may carry the server's own short, user-facing sentence.
  const message = kind === 'rejected' && typeof serverMessage === 'string' && serverMessage.length > 0 && serverMessage.length <= 160
    ? serverMessage : t(keys[kind]);
  return { kind, message };
}
