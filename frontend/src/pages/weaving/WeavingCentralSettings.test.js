import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SettingsHome from '../SettingsHome';
import WeavingPackingPage from './WeavingPackingPage';
import { listWeavingMaster, updateWeavingYarnPackaging } from '../../services/weavingOperationsService';

jest.mock('axios', () => ({}));
jest.mock('react-router-dom', () => ({
  useLocation: () => ({ search: '?workspace=weaving' }),
  Link: ({ to, children }) => <a href={to}>{children}</a>,
}), { virtual: true });
jest.mock('../../offline/tradingData', () => ({ useTradingLocal: () => false }));
jest.mock('../../services/weavingOperationsService', () => ({
  listWeavingMaster: jest.fn(), updateWeavingYarnPackaging: jest.fn(),
}));
jest.mock('../../components/weaving/WeavingFeedbackModal', () => ({ useWeavingFeedback: () => {} }));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('lang','en');
  localStorage.setItem('user', JSON.stringify({ accountRole:'owner', enabledModules:{ weaving:true, trading:true } }));
});

test('Weaving cards use existing sections and defer yarn loading', () => {
  const { container } = render(<SettingsHome />);
  expect(Array.from(container.querySelectorAll('a'), a => a.getAttribute('href'))).toEqual([
    '/weaving/settings/packing', '/weaving/settings?section=production', '/weaving/settings?section=godowns',
    '/print-settings?moduleScope=weaving', '/whatsapp-settings?moduleScope=weaving',
  ]);
  expect(listWeavingMaster).not.toHaveBeenCalled();
});

test('packing saves only the selected yarn and keeps other profiles intact', async () => {
  const bag = { packageType:'bag', packageWeight:100 };
  const rows = ['Alpha','Beta'].map(name => ({ _id:name, name, defaultPackageType:'bag', packagingProfiles:[bag] }));
  listWeavingMaster.mockResolvedValue(rows);
  updateWeavingYarnPackaging.mockImplementation(async (id, data) => ({ _id:id, ...data }));
  render(<WeavingPackingPage />);
  const search = screen.getByPlaceholderText(/Search yarn/);
  fireEvent.change(search, { target:{ value:'Beta' } });
  fireEvent.pointerDown(await screen.findByText('Beta'));
  fireEvent.change(screen.getByDisplayValue('Bag'), { target:{ value:'carton' } });
  fireEvent.change(screen.getByDisplayValue('100'), { target:{ value:'85' } });
  fireEvent.click(screen.getByLabelText('Save packaging'));
  await waitFor(() => expect(updateWeavingYarnPackaging).toHaveBeenCalledWith('Beta', {
    defaultPackageType:'carton', packagingProfiles:[bag, expect.objectContaining({packageType:'carton', packageWeight:'85'})],
  }));
  expect(listWeavingMaster).toHaveBeenCalledTimes(1);
  expect(rows[0].packagingProfiles).toEqual([bag]);
});
