import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useReceiptSocket } from '../useReceiptSocket';

const store = vi.hoisted(() => {
  const snapshot = { socket: null, isConnected: false };

  return {
    connect: vi.fn(),
    disconnect: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
    getSnapshot: vi.fn(() => snapshot),
  };
});

vi.mock('renderer/services/socketStores', () => ({ receiptStore: store }));

const auth = vi.hoisted(() => ({ restaurant: null as { uuid: string } | null }));

vi.mock('renderer/providers/auth', () => ({ useAuth: () => auth }));

describe('useReceiptSocket', () => {
  beforeEach(() => {
    store.connect.mockClear();
    store.disconnect.mockClear();
    auth.restaurant = { uuid: 'a' };
  });

  it('connects with the uuid of the store the session is on', () => {
    renderHook(() => useReceiptSocket());

    expect(store.connect).toHaveBeenCalledTimes(1);
    expect(store.connect).toHaveBeenCalledWith('a');
  });

  it('does not connect without a session', () => {
    auth.restaurant = null;
    renderHook(() => useReceiptSocket());

    expect(store.connect).not.toHaveBeenCalled();
  });

  it('does not connect again when the session did not change', () => {
    const { rerender } = renderHook(() => useReceiptSocket());
    rerender();

    expect(store.connect).toHaveBeenCalledTimes(1);
  });

  it('connects again with the new uuid when the session moves to another store', () => {
    const { rerender } = renderHook(() => useReceiptSocket());
    auth.restaurant = { uuid: 'b' };
    rerender();

    expect(store.connect).toHaveBeenLastCalledWith('b');
  });

  it('disconnects on unmount', () => {
    const { unmount } = renderHook(() => useReceiptSocket());
    expect(store.disconnect).not.toHaveBeenCalled();
    unmount();

    expect(store.disconnect).toHaveBeenCalledTimes(1);
  });
});
