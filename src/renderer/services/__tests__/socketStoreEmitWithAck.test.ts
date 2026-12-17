import { beforeEach, describe, expect, it, vi } from 'vitest';

const io = vi.hoisted(() => {
  const handlers: Record<string, () => void> = {};
  const emitWithAck = vi.fn();
  const timeout = vi.fn(() => ({ emitWithAck }));
  const socket = {
    on: (event: string, handler: () => void) => {
      handlers[event] = handler;
    },
    disconnect: vi.fn(),
    timeout,
  };

  return { handlers, emitWithAck, timeout, socket, io: vi.fn(() => socket) };
});

vi.mock('socket.io-client', () => ({ io: io.io }));
vi.mock('constants/constants', () => ({ default: { WS_BASE_URL: 'ws://test' } }));

import { SocketStore } from '../socket-store';

describe('SocketStore.emitWithAck', () => {
  beforeEach(() => {
    io.emitWithAck.mockReset().mockResolvedValue({ message: 'OK' });
    io.timeout.mockClear();
  });

  it('resolves undefined without a live connection, and never asks the socket', async () => {
    const store = new SocketStore('admin');

    await expect(store.emitWithAck('printer_exited', 'a', 1000)).resolves.toBeUndefined();

    store.connect('a');
    await expect(store.emitWithAck('printer_exited', 'a', 1000)).resolves.toBeUndefined();
    expect(io.timeout).not.toHaveBeenCalled();
  });

  it('emits with the bounded wait once connected, and returns the gateway answer', async () => {
    const store = new SocketStore('admin');
    store.connect('a');
    io.handlers.connect();

    await expect(store.emitWithAck('printer_exited', 'a', 1000)).resolves.toEqual({ message: 'OK' });

    expect(io.timeout).toHaveBeenCalledWith(1000);
    expect(io.emitWithAck).toHaveBeenCalledWith('printer_exited', 'a');
  });

  it('rejects when the ack never comes', async () => {
    io.emitWithAck.mockRejectedValue(new Error('operation has timed out'));
    const store = new SocketStore('admin');
    store.connect('a');
    io.handlers.connect();

    await expect(store.emitWithAck('printer_exited', 'a', 1000)).rejects.toThrow('timed out');
  });
});
