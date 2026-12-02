// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PrivacidadePage from './PrivacidadePage';

const mocks = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), prepostos: vi.fn() }));
vi.mock('@/services/privacy.service', () => ({
  fetchPrivacyRequests: () => mocks.list(),
  createPrivacyRequest: (...args: unknown[]) => mocks.create(...args),
  advancePrivacyRequest: vi.fn(),
}));
vi.mock('@/services/clients.service', () => ({
  fetchClients: vi.fn(async () => ({ data: [], meta: { page: 1, totalPages: 0 } })),
}));
vi.mock('@/services/prepostos.service', () => ({
  fetchPrepostos: (...args: unknown[]) => mocks.prepostos(...args),
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('registra solicitação para vendedor externo sem enviar documento ao serviço', async () => {
  mocks.list.mockResolvedValue([]);
  mocks.prepostos.mockResolvedValue({ data: [{ uuid: 'prep-1', nome: 'Paula Externa' }], meta: { page: 1, totalPages: 1 } });
  mocks.create.mockResolvedValue({});
  render(<PrivacidadePage />);
  fireEvent.change(screen.getByLabelText('Titular'), { target: { value: 'PREPOSTO' } });
  fireEvent.focus(screen.getByRole('combobox', { name: 'Vendedor externo' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Paula Externa' }));
  fireEvent.click(screen.getByRole('button', { name: 'Registrar' }));
  await waitFor(() => expect(mocks.create).toHaveBeenCalledWith({
    subjectType: 'PREPOSTO', subjectUuid: 'prep-1', requestType: 'ERASURE', reason: undefined,
  }));
});
