import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AxiosError, InternalAxiosRequestConfig } from 'axios';

import AuthProvider from 'renderer/providers/auth';
import ProtectedRoute from '../ProtectedRoute';
import { AccountRestaurant } from 'renderer/types/accountRestaurant';
import { usePrintingOrder } from 'renderer/hooks/usePrintingOrder';
import { usePrintingBoard } from 'renderer/hooks/usePrintingBoard';
import { useAdminSocketEvents } from 'renderer/hooks/useAdminSocketEvents';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
const toast = vi.hoisted(() => ({ handleOpen: vi.fn(), handleClose: vi.fn() }));

vi.mock('renderer/services/api', () => ({ api: http }));
vi.mock('renderer/providers/messaging', () => ({ useMessaging: () => toast }));
vi.mock('renderer/providers/theme', () => ({ useTheme: () => ({ resolved: 'light' }) }));
// The hooks the AppShell owns: a store the PDV is not decided about must never mount them (RN-07),
// because usePrintingOrder is what prints on paper.
vi.mock('renderer/hooks/useAdminSocketEvents', () => ({ useAdminSocketEvents: vi.fn() }));
vi.mock('renderer/hooks/useAdminSocket', () => ({ useAdminSocket: () => ({ isConnected: true }) }));
vi.mock('renderer/hooks/usePrintingOrder', () => ({ usePrintingOrder: vi.fn() }));
vi.mock('renderer/hooks/usePrintingBoard', () => ({ usePrintingBoard: vi.fn() }));
vi.mock('renderer/hooks/usePrintingReceipt', () => ({ usePrintingReceipt: vi.fn() }));
vi.mock('renderer/hooks/usePrinters', () => ({
  usePrinters: () => ({ printers: [], devicesRead: true, refresh: vi.fn() }),
}));

function httpError(status: number): AxiosError {
  return new AxiosError('Request failed', 'ERR_BAD_REQUEST', undefined, undefined, {
    status,
    data: {},
    statusText: '',
    headers: {},
    config: {} as InternalAxiosRequestConfig,
  });
}

function store(uuid: string, active: boolean): AccountRestaurant {
  return {
    uuid,
    name: `Loja ${uuid}`,
    alias: null,
    image: null,
    rule: 'admin-admin',
    profile: null,
    is_active_view: active,
    is_root: false,
  };
}

function whoami(restaurants: AccountRestaurant[]) {
  return { data: { id: 1, name: 'Ana', restaurant: { id: 7, name: 'Pizzaria', is_open: true }, restaurants } };
}

const A_ACTIVE = [store('a', true), store('b', false)];
const B_ACTIVE = [store('a', false), store('b', true)];

function shellMounted(): boolean {
  return vi.mocked(usePrintingOrder).mock.calls.length > 0 || vi.mocked(usePrintingBoard).mock.calls.length > 0;
}

function renderApp() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/login" element={<div>tela de login</div>} />
          <Route element={<ProtectedRoute />}>
            <Route path="/" element={<div>conteúdo protegido</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  );
}

function saved(uuid: string | null) {
  vi.mocked(window.electron.activeRestaurant).mockResolvedValue(uuid);
}

describe('ProtectedRoute with a store to decide', () => {
  beforeEach(() => {
    http.get.mockReset();
    http.post.mockReset();
    http.patch.mockReset().mockResolvedValue({ data: {} });
    toast.handleOpen.mockClear();
    vi.mocked(usePrintingOrder).mockClear();
    vi.mocked(usePrintingBoard).mockClear();
    vi.mocked(useAdminSocketEvents).mockClear();
    vi.mocked(window.electron.activeRestaurant).mockReset().mockResolvedValue(null);
    vi.mocked(window.electron.setActiveRestaurant).mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('an account with one store goes straight to the shell: no screen, no PATCH, no preference read, one request', async () => {
    http.get.mockResolvedValue(whoami([store('a', true)]));

    renderApp();

    expect(await screen.findByText('conteúdo protegido')).toBeInTheDocument();
    expect(screen.queryByText('De qual loja é este computador?')).not.toBeInTheDocument();
    expect(http.patch).not.toHaveBeenCalled();
    expect(http.get).toHaveBeenCalledTimes(1);
    expect(window.electron.activeRestaurant).not.toHaveBeenCalled();
    expect(window.electron.setActiveRestaurant).not.toHaveBeenCalled();
  });

  it('two stores and nothing saved: shows the choice and the shell does NOT mount (RN-07)', async () => {
    http.get.mockResolvedValue(whoami(A_ACTIVE));

    renderApp();

    expect(await screen.findByText('De qual loja é este computador?')).toBeInTheDocument();
    expect(screen.queryByText('conteúdo protegido')).not.toBeInTheDocument();
    expect(shellMounted()).toBe(false);
    expect(useAdminSocketEvents).not.toHaveBeenCalled();
    expect(http.patch).not.toHaveBeenCalled();
  });

  it('does not mount the shell while the saved choice is still being read', async () => {
    http.get.mockResolvedValue(whoami(A_ACTIVE));
    vi.mocked(window.electron.activeRestaurant).mockReturnValue(new Promise(() => undefined));

    renderApp();

    // Só o gate lê a preferência: esperar por ela garante que a sessão já resolveu e que o que se vê é a espera dele.
    await waitFor(() => expect(window.electron.activeRestaurant).toHaveBeenCalled());
    expect(screen.getByText('Conectando ao servidor…')).toBeInTheDocument();
    expect(screen.queryByText('conteúdo protegido')).not.toBeInTheDocument();
    expect(shellMounted()).toBe(false);
  });

  it('choosing saves first, then PATCHes, then rechecks the session, and only then mounts the shell', async () => {
    http.get.mockResolvedValueOnce(whoami(A_ACTIVE)).mockResolvedValueOnce(whoami(B_ACTIVE));

    renderApp();
    fireEvent.click(await screen.findByRole('radio', { name: 'Loja b' }));
    expect(shellMounted()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    expect(await screen.findByText('conteúdo protegido')).toBeInTheDocument();
    expect(window.electron.setActiveRestaurant).toHaveBeenCalledWith('b');
    expect(http.patch).toHaveBeenCalledWith('account/active-restaurant', { restaurant_uuid: 'b' });
    const [saveOrder] = vi.mocked(window.electron.setActiveRestaurant).mock.invocationCallOrder;
    expect(saveOrder).toBeLessThan(http.patch.mock.invocationCallOrder[0]);
    expect(http.get).toHaveBeenCalledTimes(2);
    expect(http.get.mock.invocationCallOrder[1]).toBeGreaterThan(http.patch.mock.invocationCallOrder[0]);
  });

  it('a failed PATCH tells the operator, restores the previous preference and keeps the shell out', async () => {
    http.get.mockResolvedValue(whoami(A_ACTIVE));
    http.patch.mockRejectedValue(httpError(500));

    renderApp();
    fireEvent.click(await screen.findByRole('radio', { name: 'Loja b' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(toast.handleOpen).toHaveBeenCalledTimes(1));
    expect(vi.mocked(window.electron.setActiveRestaurant).mock.calls).toEqual([['b'], [null]]);
    expect(screen.getByText('De qual loja é este computador?')).toBeInTheDocument();
    expect(screen.queryByText('conteúdo protegido')).not.toBeInTheDocument();
    expect(shellMounted()).toBe(false);
  });

  it('a failed save never reaches the PATCH', async () => {
    http.get.mockResolvedValue(whoami(A_ACTIVE));
    vi.mocked(window.electron.setActiveRestaurant).mockRejectedValue(new Error('disco cheio'));

    renderApp();
    fireEvent.click(await screen.findByRole('radio', { name: 'Loja b' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(toast.handleOpen).toHaveBeenCalledTimes(1));
    expect(http.patch).not.toHaveBeenCalled();
    expect(shellMounted()).toBe(false);
  });

  it('choosing the store that is already active saves it and does not PATCH', async () => {
    http.get.mockResolvedValue(whoami(A_ACTIVE));

    renderApp();
    fireEvent.click(await screen.findByRole('radio', { name: 'Loja a' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    expect(await screen.findByText('conteúdo protegido')).toBeInTheDocument();
    expect(window.electron.setActiveRestaurant).toHaveBeenCalledWith('a');
    expect(http.patch).not.toHaveBeenCalled();
  });

  it('a saved choice that differs from the active store is reapplied before the shell, with no screen', async () => {
    saved('b');
    http.get.mockResolvedValueOnce(whoami(A_ACTIVE)).mockResolvedValueOnce(whoami(B_ACTIVE));

    renderApp();

    expect(await screen.findByText('conteúdo protegido')).toBeInTheDocument();
    expect(http.patch).toHaveBeenCalledTimes(1);
    expect(http.patch).toHaveBeenCalledWith('account/active-restaurant', { restaurant_uuid: 'b' });
    expect(http.patch.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(usePrintingOrder).mock.invocationCallOrder[0]
    );
    expect(screen.queryByText('De qual loja é este computador?')).not.toBeInTheDocument();
    // Reaplicar não regrava o que já está gravado.
    expect(window.electron.setActiveRestaurant).not.toHaveBeenCalled();
  });

  it('a saved choice that is already active opens the shell with no PATCH', async () => {
    saved('a');
    http.get.mockResolvedValue(whoami(A_ACTIVE));

    renderApp();

    expect(await screen.findByText('conteúdo protegido')).toBeInTheDocument();
    expect(http.patch).not.toHaveBeenCalled();
    expect(http.get).toHaveBeenCalledTimes(1);
  });

  it('a saved choice that left the list asks again and never tries the PATCH', async () => {
    saved('gone');
    http.get.mockResolvedValue(whoami(A_ACTIVE));

    renderApp();

    expect(await screen.findByText('De qual loja é este computador?')).toBeInTheDocument();
    expect(http.patch).not.toHaveBeenCalled();
    expect(shellMounted()).toBe(false);
  });

  it('a saved choice that left the list is discarded once, and re-rendering does not discard again (RF-12)', async () => {
    saved('gone');
    http.get.mockResolvedValue(whoami(A_ACTIVE));

    const { rerender } = renderApp();

    expect(await screen.findByText('De qual loja é este computador?')).toBeInTheDocument();
    await waitFor(() => expect(window.electron.setActiveRestaurant).toHaveBeenCalledWith(null));
    rerender(
      <AuthProvider>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route element={<ProtectedRoute />}>
              <Route path="/" element={<div>conteúdo protegido</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    );
    expect(await screen.findByText('De qual loja é este computador?')).toBeInTheDocument();
    expect(window.electron.setActiveRestaurant).toHaveBeenCalledTimes(1);
  });

  it('nothing saved: there is nothing to discard, so the preference is not touched', async () => {
    http.get.mockResolvedValue(whoami(A_ACTIVE));

    renderApp();

    expect(await screen.findByText('De qual loja é este computador?')).toBeInTheDocument();
    expect(window.electron.setActiveRestaurant).not.toHaveBeenCalled();
  });

  it('a discard that fails neither loops nor blocks the choice', async () => {
    saved('gone');
    http.get.mockResolvedValue(whoami(A_ACTIVE));
    vi.mocked(window.electron.setActiveRestaurant).mockRejectedValueOnce(new Error('disk'));

    renderApp();

    fireEvent.click(await screen.findByRole('radio', { name: 'Loja b' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    await waitFor(() => expect(http.patch).toHaveBeenCalledTimes(1));
    expect(window.electron.setActiveRestaurant).toHaveBeenCalledWith('b');
    expect(window.electron.setActiveRestaurant).toHaveBeenCalledTimes(2);
  });

  it('a failed reapply falls back to the choice instead of looping the PATCH or opening the shell', async () => {
    saved('b');
    http.get.mockResolvedValue(whoami(A_ACTIVE));
    http.patch.mockRejectedValue(httpError(500));

    renderApp();

    expect(await screen.findByText('De qual loja é este computador?')).toBeInTheDocument();
    expect(toast.handleOpen).toHaveBeenCalledTimes(1);
    expect(http.patch).toHaveBeenCalledTimes(1);
    expect(shellMounted()).toBe(false);
  });

  it('a PATCH that the whoami does not confirm does not loop either', async () => {
    saved('b');
    http.get.mockResolvedValue(whoami(A_ACTIVE));

    renderApp();

    expect(await screen.findByText('De qual loja é este computador?')).toBeInTheDocument();
    expect(http.patch).toHaveBeenCalledTimes(1);
    expect(shellMounted()).toBe(false);
  });

  it('a whoami that fails after the PATCH shows no-connection and never the shell', async () => {
    http.get.mockResolvedValueOnce(whoami(A_ACTIVE)).mockRejectedValueOnce(httpError(500));

    renderApp();
    fireEvent.click(await screen.findByRole('radio', { name: 'Loja b' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    expect(await screen.findByText('Sem conexão com o servidor')).toBeInTheDocument();
    expect(shellMounted()).toBe(false);
  });

  it('Sair on the choice logs out, clears the saved choice and lands on /login', async () => {
    http.get.mockResolvedValue(whoami(A_ACTIVE));
    http.post.mockResolvedValue({});

    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Sair' }));

    expect(await screen.findByText('tela de login')).toBeInTheDocument();
    expect(http.post).toHaveBeenCalledWith('/logout');
    expect(window.electron.setActiveRestaurant).toHaveBeenCalledWith(null);
  });
});
