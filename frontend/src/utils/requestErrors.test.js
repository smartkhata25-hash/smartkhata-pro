import { classifyRequestError, describeRequestError } from './requestErrors';

jest.mock('../i18n/i18n', () => ({ t: (key) => key }));

const failure = (status, data) => ({ response: { status, data } });

test('login failures are told apart: credentials, blocked account, rate limit, server fault, internet', () => {
  const login = { login: true };
  expect(classifyRequestError(failure(401, { msg: 'Invalid password' }), login)).toBe('credentials');
  expect(classifyRequestError(failure(404, { msg: 'User not found' }), login)).toBe('credentials');
  expect(classifyRequestError(failure(403, { msg: 'Your account has been blocked by admin' }), login)).toBe('blocked');
  expect(classifyRequestError(failure(429, {}), login)).toBe('rateLimited');
  // A server fault is never reported as a password problem, even when the server sends its own sentence.
  for (const status of [500, 502, 503, 504]) expect(classifyRequestError(failure(status, { msg: 'Invalid password' }), login)).toBe('server');
  expect(describeRequestError(failure(500, { msg: 'Account setup failed. Please try logging in again.' }), login).message).toBe('errors.server');
  expect(describeRequestError(failure(401, {}), login).message).toBe('errors.credentials');
});

test('missing replies are an internet, timeout or unreachable-server problem, and non-JSON replies are server faults', () => {
  const online = jest.spyOn(window.navigator, 'onLine', 'get');
  online.mockReturnValue(false);
  expect(classifyRequestError(new Error('Network Error'))).toBe('offline');
  online.mockReturnValue(true);
  expect(classifyRequestError(new Error('Network Error'))).toBe('unreachable');
  expect(classifyRequestError(Object.assign(new Error('timeout of 0ms exceeded'), { code: 'ECONNABORTED' }))).toBe('timeout');
  expect(classifyRequestError(new SyntaxError('Unexpected token < in JSON'))).toBe('server');
  online.mockRestore();
});

test('an expired session is reported only for authenticated requests and secrets are never shown', () => {
  expect(classifyRequestError(failure(401, { msg: 'jwt expired' }))).toBe('sessionExpired');
  expect(describeRequestError(failure(401, { msg: 'jwt expired: secret=abc' })).message).toBe('errors.sessionExpired');
  expect(describeRequestError(failure(403, { msg: 'Business owner account not found' })).message).toBe('errors.accountBlocked');
  expect(describeRequestError(failure(400, { msg: 'Email and password are required' })).message).toBe('Email and password are required');
  expect(describeRequestError(failure(400, { msg: 'x'.repeat(400) })).message).toBe('errors.rejected');
});
