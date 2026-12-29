import { navigationService } from './navigationService';

beforeEach(() => navigationService.reset());

test.each(['weaving', 'travel', 'trading'])('application Back restores %s Settings in full', (workspace) => {
  const settings = `/settings?workspace=${workspace}&moduleScope=${workspace}#preferences`;
  navigationService.push('/dashboard');
  navigationService.push(settings);
  navigationService.push('/print-settings');
  const navigate = jest.fn();
  navigationService.goBack(navigate);
  expect(navigate).toHaveBeenCalledWith(settings);
});

test('browser Back returning to Settings keeps application Back from reopening the subpage', () => {
  navigationService.push('/dashboard');
  navigationService.push('/settings');
  navigationService.push('/settings/sales');
  navigationService.push('/settings', true);
  const navigate = jest.fn();
  navigationService.goBack(navigate);
  expect(navigate).toHaveBeenCalledWith('/dashboard');
});
