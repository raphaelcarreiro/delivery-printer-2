import { act, renderHook } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FiscalReceiptPrintRequest } from 'renderer/types/receiptPrint';
import { usePrintingReceipt } from '../usePrintingReceipt';

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();

  return {
    get: vi.fn(),
    handleOpen: vi.fn(),
    logError: vi.fn(),
    listeners,
    socket: {
      on: vi.fn((event: string, handler: (payload: unknown) => void) => {
        listeners.set(event, (listeners.get(event) ?? new Set()).add(handler));
      }),
      // Sem handler, como o socket.io-client: remove todos os listeners daquele evento.
      off: vi.fn((event: string) => listeners.delete(event)),
    },
  };
});

vi.mock('renderer/services/api', () => ({ api: { get: mocks.get } }));
vi.mock('renderer/services/log', () => ({ log: { error: mocks.logError, warn: vi.fn(), info: vi.fn() } }));
vi.mock('renderer/providers/messaging', () => ({ useMessaging: () => ({ handleOpen: mocks.handleOpen }) }));
vi.mock('../useReceiptSocket', () => ({ useReceiptSocket: () => ({ socket: mocks.socket }) }));

function httpError(status: number, data: unknown = {}): AxiosError {
  const config = { headers: new AxiosHeaders() };

  return new AxiosError('failed', 'ERR_BAD_REQUEST', config, {}, { status, statusText: '', headers: {}, config, data });
}

const EVENT = 'print_nfce_receipt';

const request: FiscalReceiptPrintRequest = { receipt_id: 'c-1', sequence: 1234 };

async function emit(payload: unknown = request): Promise<void> {
  await act(async () => {
    mocks.listeners.get(EVENT)?.forEach(handler => handler(payload));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

describe('usePrintingReceipt', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listeners.clear();
    mocks.get.mockResolvedValue({ data: [{ content: '<p>cupom</p>', copies: 1, device_name: null }] });
    vi.mocked(window.electron.enqueue).mockResolvedValue('enqueued');
  });

  it('fetches the receipt once and enqueues it as fiscal-receipt, with no orderUuid', async () => {
    renderHook(() => usePrintingReceipt());
    await emit();

    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(mocks.get).toHaveBeenCalledWith('receipts/c-1/print-content');
    expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
    const queued = vi.mocked(window.electron.enqueue).mock.calls[0][0];
    expect(queued).toMatchObject({
      kind: 'fiscal-receipt',
      source: 'event',
      label: 'o cupom fiscal 1234',
    });
    expect(queued.orderUuid).toBeUndefined();
    expect(queued.items[0].payload).toMatchObject({ content: '<p>cupom</p>', copies: 1, deviceName: null });
    expect(mocks.handleOpen).not.toHaveBeenCalled();
  });

  it('labels the receipt without a number when the event does not bring one', async () => {
    renderHook(() => usePrintingReceipt());
    await emit({ receipt_id: 'c-1' });

    const queued = vi.mocked(window.electron.enqueue).mock.calls[0][0];
    expect(queued.label).toBe('o cupom fiscal');
  });

  it('hands the whole response to the queue, one job per entry', async () => {
    mocks.get.mockResolvedValue({
      data: [
        { content: '<p>a</p>', copies: 1, device_name: 'A' },
        { content: '<p>b</p>', copies: 2, device_name: 'B' },
      ],
    });

    renderHook(() => usePrintingReceipt());
    await emit();

    expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
    expect(vi.mocked(window.electron.enqueue).mock.calls[0][0].items).toHaveLength(2);
  });

  it('enqueues twice when the same receipt arrives twice (RN-02)', async () => {
    renderHook(() => usePrintingReceipt());
    await emit();
    await emit();

    expect(mocks.get).toHaveBeenCalledTimes(2);
    expect(window.electron.enqueue).toHaveBeenCalledTimes(2);
  });

  it('warns once and enqueues nothing when the fetch fails', async () => {
    mocks.get.mockRejectedValue(new Error('503'));

    renderHook(() => usePrintingReceipt());
    await emit();

    expect(window.electron.enqueue).not.toHaveBeenCalled();
    expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
    expect(mocks.handleOpen.mock.calls[0][0]).toContain('servidor');
    expect(mocks.handleOpen.mock.calls[0][0]).toContain('cupom fiscal 1234');
    expect(window.electron.notification).toHaveBeenCalledTimes(1);
    expect(mocks.logError).toHaveBeenCalledWith(expect.any(String), expect.anything(), { receiptId: 'c-1' });
  });

  describe('when the fetch is refused', () => {
    async function failWith(err: unknown): Promise<string> {
      mocks.get.mockRejectedValue(err);

      renderHook(() => usePrintingReceipt());
      await emit();

      expect(mocks.get).toHaveBeenCalledTimes(1);
      expect(window.electron.enqueue).not.toHaveBeenCalled();
      expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
      expect(window.electron.notification).toHaveBeenCalledTimes(1);

      return mocks.handleOpen.mock.calls[0][0];
    }

    it('403 tells the operator it is a permission matter, not the server', async () => {
      const body = await failWith(httpError(403));

      expect(body).toContain('permissão');
      expect(body).toContain('gestor');
      expect(body).not.toMatch(/servidor|conex/i);
      expect(body).toContain('cupom fiscal 1234');
    });

    it('422 model_not_supported says the series is SAT', async () => {
      const body = await failWith(httpError(422, { internal_code: 'fiscal_document_model_not_supported' }));

      expect(body).toContain('SAT');
      expect(body).not.toMatch(/servidor/i);
    });

    it('422 xml_unreadable says the file could not be read', async () => {
      const body = await failWith(httpError(422, { internal_code: 'fiscal_document_xml_unreadable' }));

      expect(body).toContain('lido');
      expect(body).not.toMatch(/servidor/i);
    });

    it('500 keeps the generic notice', async () => {
      expect(await failWith(httpError(500))).toContain('servidor');
    });

    it('an error with no response keeps the generic notice', async () => {
      expect(await failWith(new AxiosError('Network Error', 'ERR_NETWORK'))).toContain('servidor');
    });
  });

  it('says the queue failed, not the fetch, when enqueueing fails', async () => {
    vi.mocked(window.electron.enqueue).mockRejectedValue(new Error('disk full'));

    renderHook(() => usePrintingReceipt());
    await emit();

    expect(mocks.handleOpen).toHaveBeenCalledTimes(1);
    expect(mocks.handleOpen.mock.calls[0][0]).toContain('fila de impressão');
    expect(window.electron.notification).toHaveBeenCalledTimes(1);
  });

  it('removes the listener on unmount and does not stack one on remount', async () => {
    const first = renderHook(() => usePrintingReceipt());
    expect(mocks.listeners.get(EVENT)?.size).toBe(1);

    first.unmount();
    expect(mocks.socket.off).toHaveBeenCalledWith(EVENT);
    expect(mocks.listeners.get(EVENT)?.size ?? 0).toBe(0);

    renderHook(() => usePrintingReceipt());
    expect(mocks.listeners.get(EVENT)?.size).toBe(1);

    await emit();
    expect(window.electron.enqueue).toHaveBeenCalledTimes(1);
  });

  it('runs two concurrent events for the same receipt as two fetches and two jobs (RN-02)', async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    mocks.get.mockImplementation(() => new Promise(resolve => resolvers.push(resolve)));

    renderHook(() => usePrintingReceipt());

    await act(async () => {
      mocks.listeners.get(EVENT)?.forEach(handler => handler(request));
      mocks.listeners.get(EVENT)?.forEach(handler => handler(request));
    });

    expect(mocks.get).toHaveBeenCalledTimes(2);
    expect(window.electron.enqueue).not.toHaveBeenCalled();

    await act(async () => {
      resolvers.forEach(resolve => resolve({ data: [{ content: '<p>cupom</p>', copies: 1, device_name: null }] }));
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    expect(window.electron.enqueue).toHaveBeenCalledTimes(2);
    expect(mocks.handleOpen).not.toHaveBeenCalled();
  });

  it('passes content, copies and a null device_name to the queue exactly as they came (RN-06)', async () => {
    mocks.get.mockResolvedValue({ data: [{ content: '<p>via 2</p>', copies: 3, device_name: null }] });

    renderHook(() => usePrintingReceipt());
    await emit();

    const queued = vi.mocked(window.electron.enqueue).mock.calls[0][0];
    expect(queued.items).toHaveLength(1);
    expect(queued.items[0].payload.content).toBe('<p>via 2</p>');
    expect(queued.items[0].payload.copies).toBe(3);
    expect(queued.items[0].payload.deviceName).toBeNull();
    expect(mocks.handleOpen).not.toHaveBeenCalled();
  });

  it('fetches nothing without an event, however many times it renders (RN-09)', () => {
    const view = renderHook(() => usePrintingReceipt());
    view.rerender();
    view.rerender();

    expect(mocks.get).not.toHaveBeenCalled();
    expect(window.electron.enqueue).not.toHaveBeenCalled();
  });
});
