import { SocketStore } from './socket-store';

// One instance per namespace, shared by the hook that keeps it connected and by the store switch, which
// has to take the four of them down and bring them back in a fixed order.
export const adminStore = new SocketStore('admin');
export const orderStore = new SocketStore('order');
export const boardStore = new SocketStore('board');
export const receiptStore = new SocketStore('receipt');
