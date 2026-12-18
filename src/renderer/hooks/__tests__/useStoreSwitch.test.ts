import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStoreSwitch } from '../useStoreSwitch';
import { useActiveRestaurantPreference } from '../useActiveRestaurantPreference';

const mocks = vi.hoisted(() => {
  const calls: string[] = [];
  const makeStore = (namespace: string) => ({
    connect: vi.fn((uuid?: string) => calls.push(`connect:${namespace}:${uuid}`)),
    disconnect: vi.fn(() => calls.push(`disconnect:${namespace}`)),
    emitWithAck: vi.fn(),
  });

  return {
    calls,
    admin: makeStore('admin'),
    order: makeStore('order'),
    board: makeStore('board'),
    receipt: makeStore('receipt'),
    patch: vi.fn(),
    reloadSession: vi.fn(),
    handleOpen: vi.fn(),
  };
});

vi.mock('renderer/services/socketStores', () => ({
  adminStore: mocks.admin,
  orderStore: mocks.order,
  boardStore: mocks.board,
  receiptStore: mocks.receipt,
}));
vi.mock('renderer/services/activeRestaurant', () => ({ switchActiveRestaurant: mocks.patch }));
vi.mock('renderer/providers/auth', () => ({
  useAuth: () => ({ restaurant: { uuid: 'A', name: 'Loja A' }, reloadSession: mocks.reloadSession }),
}));
vi.mock('renderer/providers/messaging', () => ({ useMessaging: () => ({ handleOpen: mocks.handleOpen }) }));

describe('useStoreSwitch', () => {
  beforeEach(() => {
    mocks.calls.length = 0;
    mocks.admin.emitWithAck.mockReset().mockImplementation(async (event: string, uuid: unknown) => {
      mocks.calls.push(`${event}:${JSON.stringify(uuid)}`);
      return { event, message: 'OK' };
    });
    mocks.patch.mockReset().mockImplementation(async (uuid: string) => {
      mocks.calls.push(`patch:${uuid}`);
    });
    mocks.reloadSession.mockReset().mockImplementation(async () => {
      mocks.calls.push('reload');
    });
    mocks.handleOpen.mockClear();
    vi.mocked(window.electron.activeRestaurant).mockReset().mockResolvedValue('A');
    vi.mocked(window.electron.setActiveRestaurant)
      .mockReset()
      .mockImplementation(async (uuid: string | null) => {
        mocks.calls.push(`save:${uuid}`);
      });
  });

  async function mount() {
    const view = renderHook(() => ({ switchStore: useStoreSwitch(), preference: useActiveRestaurantPreference() }));
    await waitFor(() => expect(view.result.current.preference.loaded).toBe(true));
    return view;
  }

  it('runs the whole sequence in order: exit, four disconnects, save, patch, reload', async () => {
    const { result } = await mount();

    let switched = false;
    await act(async () => {
      switched = await result.current.switchStore('B');
    });

    expect(switched).toBe(true);
    expect(mocks.calls).toEqual([
      'printer_exited:"A"',
      'disconnect:admin',
      'disconnect:order',
      'disconnect:board',
      'disconnect:receipt',
      'save:B',
      'patch:B',
      'reload',
    ]);
  });

  it('sends the raw uuid of the old store, never an object, with a bounded wait', async () => {
    const { result } = await mount();

    await act(async () => {
      await result.current.switchStore('B');
    });

    expect(mocks.admin.emitWithAck).toHaveBeenCalledWith('printer_exited', 'A', expect.any(Number));
  });

  it('does not stop the switch when the gateway answers IGNORED', async () => {
    mocks.admin.emitWithAck.mockResolvedValue({ event: 'printer_exited', message: 'IGNORED' });
    const { result } = await mount();

    let switched = false;
    await act(async () => {
      switched = await result.current.switchStore('B');
    });

    expect(switched).toBe(true);
    expect(mocks.patch).toHaveBeenCalledWith('B');
    expect(window.electron.log).toHaveBeenCalledWith(
      'error',
      'printer_exited ignored by the gateway',
      expect.anything()
    );
  });

  it('does not stop the switch when the exit notice gets no answer', async () => {
    mocks.admin.emitWithAck.mockRejectedValue(new Error('timeout'));
    const { result } = await mount();

    let switched = false;
    await act(async () => {
      switched = await result.current.switchStore('B');
    });

    expect(switched).toBe(true);
    expect(mocks.calls).toContain('patch:B');
  });

  it('a failed PATCH restores the previous preference and reconnects the four on the old store', async () => {
    mocks.patch.mockRejectedValue(new Error('500'));
    const { result } = await mount();

    let switched = true;
    await act(async () => {
      switched = await result.current.switchStore('B');
    });

    expect(switched).toBe(false);
    expect(mocks.calls).toEqual([
      'printer_exited:"A"',
      'disconnect:admin',
      'disconnect:order',
      'disconnect:board',
      'disconnect:receipt',
      'save:B',
      'save:A',
      'connect:admin:A',
      'connect:order:A',
      'connect:board:A',
      'connect:receipt:A',
    ]);
    expect(mocks.reloadSession).not.toHaveBeenCalled();
    expect(result.current.preference.uuid).toBe('A');
    expect(result.current.preference.switching).toBeNull();
    expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
  });

  it('a failed save never reaches the PATCH, and goes back to the old store', async () => {
    vi.mocked(window.electron.setActiveRestaurant).mockRejectedValue(new Error('disk'));
    const { result } = await mount();

    let switched = true;
    await act(async () => {
      switched = await result.current.switchStore('B');
    });

    expect(switched).toBe(false);
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(mocks.calls.filter(call => call.startsWith('connect:'))).toEqual([
      'connect:admin:A',
      'connect:order:A',
      'connect:board:A',
      'connect:receipt:A',
    ]);
    expect(result.current.preference.uuid).toBe('A');
    expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
  });

  it('keeps the preference in transition until the session catches up, so the gate does not react', async () => {
    const { result } = await mount();

    await act(async () => {
      await result.current.switchStore('B');
    });

    // The gate (not mounted here) is what lowers it, once the list shows the new store as active.
    expect(result.current.preference.uuid).toBe('B');
    expect(result.current.preference.switching).toBe('B');
  });

  it('ignores a second call while one is running, and a switch to the store already in use', async () => {
    let release: () => void = () => undefined;
    mocks.patch.mockImplementation(() => new Promise<void>(resolve => (release = resolve)));
    const { result } = await mount();

    let first: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      first = result.current.switchStore('B');
      await Promise.resolve();
    });
    let second = true;
    await act(async () => {
      second = await result.current.switchStore('C');
    });
    let same = true;
    await act(async () => {
      same = await result.current.switchStore('A');
    });

    expect(second).toBe(false);
    expect(same).toBe(false);

    await act(async () => {
      release();
      await first;
    });
    expect(mocks.patch).toHaveBeenCalledTimes(1);
  });
});
