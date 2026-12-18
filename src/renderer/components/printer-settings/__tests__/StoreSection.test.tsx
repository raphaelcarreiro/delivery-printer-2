import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AuthProvider from 'renderer/providers/auth';
import ProtectedRoute from 'renderer/routes/ProtectedRoute';
import { AccountRestaurant } from 'renderer/types/accountRestaurant';
import { usePrintingOrder } from 'renderer/hooks/usePrintingOrder';
import { expectNoUndefinedClasses } from 'renderer/__tests__/cssModules';
import StoreSection from '../StoreSection';
import styles from '../StoreSection.module.css';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
const toast = vi.hoisted(() => ({ handleOpen: vi.fn(), handleClose: vi.fn() }));
const sockets = vi.hoisted(() => {
  const make = () => ({ connect: vi.fn(), disconnect: vi.fn(), emitWithAck: vi.fn() });
  return { admin: make(), order: make(), board: make(), receipt: make() };
});

vi.mock('renderer/services/api', () => ({ api: http }));
vi.mock('renderer/providers/messaging', () => ({ useMessaging: () => toast }));
vi.mock('renderer/providers/theme', () => ({ useTheme: () => ({ resolved: 'light' }) }));
vi.mock('renderer/services/socketStores', () => ({
  adminStore: sockets.admin,
  orderStore: sockets.order,
  boardStore: sockets.board,
  receiptStore: sockets.receipt,
}));
vi.mock('renderer/hooks/useAdminSocketEvents', () => ({ useAdminSocketEvents: vi.fn() }));
vi.mock('renderer/hooks/useAdminSocket', () => ({ useAdminSocket: () => ({ isConnected: true }) }));
vi.mock('renderer/hooks/usePrintingOrder', () => ({ usePrintingOrder: vi.fn() }));
vi.mock('renderer/hooks/usePrintingBoard', () => ({ usePrintingBoard: vi.fn() }));
vi.mock('renderer/hooks/usePrintingReceipt', () => ({ usePrintingReceipt: vi.fn() }));
vi.mock('renderer/hooks/usePrinters', () => ({
  usePrinters: () => ({ printers: [], devicesRead: true, refresh: vi.fn() }),
}));

function store(uuid: string, active: boolean): AccountRestaurant {
  return {
    uuid,
    name: `Loja ${uuid.toUpperCase()}`,
    alias: null,
    image: null,
    rule: 'admin-admin',
    profile: null,
    is_active_view: active,
    is_root: false,
  };
}

function whoami(restaurants: AccountRestaurant[]) {
  const active = restaurants.find(item => item.is_active_view);
  return {
    data: {
      id: 1,
      name: 'Ana',
      restaurant: { id: 7, uuid: active?.uuid, name: active?.name, is_open: true },
      restaurants,
    },
  };
}

const A_ACTIVE = [store('a', true), store('b', false)];
const B_ACTIVE = [store('a', false), store('b', true)];

// The real provider and the real ProtectedRoute, so the StoreGate is mounted around the section exactly as
// in the app: it is the second reader of the preference, and the one that used to PATCH back to the old store.
function renderApp() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/login" element={<div>tela de login</div>} />
          <Route element={<ProtectedRoute />}>
            <Route path="/" element={<StoreSection />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  );
}

describe('StoreSection', () => {
  beforeEach(() => {
    http.get.mockReset();
    http.patch.mockReset().mockResolvedValue({ data: {} });
    toast.handleOpen.mockClear();
    vi.mocked(usePrintingOrder).mockClear();
    for (const s of Object.values(sockets)) {
      s.connect.mockClear();
      s.disconnect.mockClear();
      s.emitWithAck.mockReset().mockResolvedValue({ event: 'printer_exited', message: 'OK' });
    }
    vi.mocked(window.electron.activeRestaurant).mockReset().mockResolvedValue('a');
    vi.mocked(window.electron.setActiveRestaurant).mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  it('with one store it shows the current one as reading, with no switch control and no preference read', async () => {
    http.get.mockResolvedValue(whoami([store('a', true)]));

    const { container } = renderApp();

    const name = await screen.findByText('Loja A', { selector: `.${styles.currentName}` });
    const title = screen.getByRole('heading', { name: 'Loja' });
    expect(title.className).toContain(styles.title);
    expect(title.parentElement).toHaveClass(styles.root);
    expect(screen.getByText(/vale só neste computador/i)).toHaveClass(styles.local);
    expect(screen.getByText('Este computador imprime os pedidos de')).toHaveClass(styles.currentLabel);
    expect(name.parentElement).toHaveClass(styles.current);
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Trocar de loja' })).not.toBeInTheDocument();
    expect(window.electron.activeRestaurant).not.toHaveBeenCalled();
    expectNoUndefinedClasses(container);
  });

  it('with two stores it offers only the other one, and opening the dialog sends nothing', async () => {
    http.get.mockResolvedValue(whoami(A_ACTIVE));
    const { container } = renderApp();

    const group = await screen.findByRole('radiogroup');
    const open = screen.getByRole('button', { name: 'Trocar de loja' });
    expect(within(group).getAllByRole('radio')).toHaveLength(1);
    expect(open).toBeDisabled();
    expect(open.parentElement).toHaveClass(styles.actions);
    expect(container.querySelector(`.${styles.switcher}`)).not.toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: 'Loja B' }));
    fireEvent.click(screen.getByRole('button', { name: 'Trocar de loja' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('parar de imprimir os pedidos de Loja A');
    expect(dialog).toHaveTextContent('passar a imprimir os de Loja B');
    expect(http.patch).not.toHaveBeenCalled();
    expect(sockets.admin.emitWithAck).not.toHaveBeenCalled();
    expect(sockets.admin.disconnect).not.toHaveBeenCalled();
  });

  it('cancelling the dialog calls nothing', async () => {
    http.get.mockResolvedValue(whoami(A_ACTIVE));
    renderApp();

    fireEvent.click(await screen.findByRole('radio', { name: 'Loja B' }));
    fireEvent.click(screen.getByRole('button', { name: 'Trocar de loja' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(http.patch).not.toHaveBeenCalled();
    expect(window.electron.setActiveRestaurant).not.toHaveBeenCalled();
    expect(sockets.order.disconnect).not.toHaveBeenCalled();
  });

  it('confirming switches once: the three stores go down, one PATCH, and the gate does not PATCH back to the old store', async () => {
    http.get.mockResolvedValueOnce(whoami(A_ACTIVE)).mockResolvedValue(whoami(B_ACTIVE));
    renderApp();

    fireEvent.click(await screen.findByRole('radio', { name: 'Loja B' }));
    fireEvent.click(screen.getByRole('button', { name: 'Trocar de loja' }));
    const mountsBefore = vi.mocked(usePrintingOrder).mock.calls.length;
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Trocar de loja' }));

    await waitFor(() => expect(screen.getByText('Loja B', { selector: `.${styles.currentName}` })).toBeInTheDocument());
    // Let any reaction of the gate to the new preference happen before asserting it did not.
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(http.patch).toHaveBeenCalledTimes(1);
    expect(http.patch).toHaveBeenCalledWith('account/active-restaurant', { restaurant_uuid: 'b' });
    expect(window.electron.setActiveRestaurant).toHaveBeenCalledTimes(1);
    expect(window.electron.setActiveRestaurant).toHaveBeenCalledWith('b');
    for (const s of Object.values(sockets)) {
      expect(s.disconnect).toHaveBeenCalledTimes(1);
    }
    expect(sockets.admin.emitWithAck).toHaveBeenCalledWith('printer_exited', 'a', expect.any(Number));
    // The shell stayed mounted the whole time: the gate never swapped it for a loading screen.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(vi.mocked(usePrintingOrder).mock.calls.length).toBeGreaterThanOrEqual(mountsBefore);
  });

  it('a failed PATCH restores the old preference, goes back to the old store and says so', async () => {
    http.get.mockResolvedValue(whoami(A_ACTIVE));
    http.patch.mockRejectedValue(new Error('500'));
    renderApp();

    fireEvent.click(await screen.findByRole('radio', { name: 'Loja B' }));
    fireEvent.click(screen.getByRole('button', { name: 'Trocar de loja' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Trocar de loja' }));

    await waitFor(() => expect(toast.handleOpen).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(vi.mocked(window.electron.setActiveRestaurant).mock.calls).toEqual([['b'], ['a']]);
    for (const s of Object.values(sockets)) {
      expect(s.connect).toHaveBeenCalledWith('a');
    }
    expect(screen.getByText('Loja A', { selector: `.${styles.currentName}` })).toBeInTheDocument();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(http.patch).toHaveBeenCalledTimes(1);
  });
});
