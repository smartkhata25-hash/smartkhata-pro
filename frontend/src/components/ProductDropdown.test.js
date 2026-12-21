import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import ProductDropdown from './ProductDropdown';

jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn(), useLocation: () => ({ pathname: '/sale' }) }), { virtual: true });
jest.mock('../i18n/i18n', () => ({ t: key => key }));

const coded = { _id: 'one', name: 'Rice', itemCode: '113', stock: 8 };
const named = { _id: 'two', name: '113 Bolts', stock: 4 };

test('code search prioritizes the exact match and selects the original product name', () => {
  const select = jest.fn();
  render(<ProductDropdown productList={[named, coded]} onSelect={select} />);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: '113' } });
  expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Rice');
  expect(screen.getByText('Code: 113')).toBeInTheDocument();
  fireEvent.pointerDown(screen.getByText('Rice'));
  expect(select).toHaveBeenCalledWith(coded);
  expect(input).toHaveValue('Rice');
});

test('uncoded catalogue keeps name-only suggestions', () => {
  render(<ProductDropdown productList={[named, { ...coded, itemCode: undefined }]} onSelect={jest.fn()} />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '113' } });
  expect(screen.getByText('113 Bolts')).toBeInTheDocument();
  expect(screen.queryByText('Rice')).not.toBeInTheDocument();
  expect(screen.queryByText(/Code:/)).not.toBeInTheDocument();
});
