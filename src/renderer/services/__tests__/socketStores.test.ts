import { describe, expect, it, vi } from 'vitest';

const io = vi.hoisted(() => {
  const socket = { on: vi.fn(), disconnect: vi.fn() };

  return { socket, io: vi.fn(() => socket) };
});

vi.mock('socket.io-client', () => ({ io: io.io }));
vi.mock('constants/constants', () => ({ default: { WS_BASE_URL: 'ws://test' } }));

import { receiptStore } from '../socketStores';

// The string is the delivery-socket-api NAMESPACES.RECEIPT: another name connects to a namespace that
// answers the handshake and never carries the receipt event.
describe('receiptStore', () => {
  it('connects to the receipt namespace, in the room of the store', () => {
    receiptStore.connect('store-uuid');

    expect(io.io).toHaveBeenCalledWith(
      'ws://test/receipt',
      expect.objectContaining({ auth: { 'x-restaurant-uuid': 'store-uuid' } })
    );
  });
});
