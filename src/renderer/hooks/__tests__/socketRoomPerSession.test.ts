import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAdminSocket } from '../useAdminSocket';
import { useBoardSocket } from '../useBoardSocket';
import { useOrderSocket } from '../useOrderSocket';

const sockets = vi.hoisted(() => {
  const make = () => {
    const snapshot = { socket: null, isConnected: false };

    return {
      connect: vi.fn(),
      disconnect: vi.fn(),
      subscribe: vi.fn(() => () => undefined),
      getSnapshot: vi.fn(() => snapshot),
    };
  };

  return { admin: make(), order: make(), board: make() };
});

vi.mock('renderer/services/socketStores', () => ({
  adminStore: sockets.admin,
  orderStore: sockets.order,
  boardStore: sockets.board,
}));

const auth = vi.hoisted(() => ({ restaurant: null as { uuid: string } | null }));

vi.mock('renderer/providers/auth', () => ({ useAuth: () => auth }));

// The room is picked in the handshake, so the only thing that moves the printer to another store is a
// fresh connect with the new uuid. The switch (useStoreSwitch) takes the three down; what brings them
// back up in the new room is this: the session's restaurant changed (RF-15).
describe('the three namespaces follow the session store', () => {
  beforeEach(() => {
    for (const store of Object.values(sockets)) {
      store.connect.mockClear();
      store.disconnect.mockClear();
    }
    auth.restaurant = { uuid: 'a' };
  });

  it('connects with the uuid of the store the session is on', () => {
    renderHook(() => {
      useAdminSocket();
      useOrderSocket();
      useBoardSocket();
    });

    for (const store of Object.values(sockets)) {
      expect(store.connect).toHaveBeenCalledWith('a');
    }
  });

  it('connects the three again with the new uuid once the session adopts the new store', () => {
    const { rerender } = renderHook(() => {
      useAdminSocket();
      useOrderSocket();
      useBoardSocket();
    });

    for (const store of Object.values(sockets)) {
      store.connect.mockClear();
    }
    auth.restaurant = { uuid: 'b' };
    rerender();

    for (const store of Object.values(sockets)) {
      expect(store.connect).toHaveBeenCalledTimes(1);
      expect(store.connect).toHaveBeenCalledWith('b');
    }
  });
});
