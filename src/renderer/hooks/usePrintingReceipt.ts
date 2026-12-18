import { useCallback, useEffect, useRef } from 'react';
import { FiscalReceiptPrintRequest } from 'renderer/types/receiptPrint';
import { api } from 'renderer/services/api';
import { log } from 'renderer/services/log';
import { useMessaging } from 'renderer/providers/messaging';
import { enqueueReceipts, ReceiptResponse } from 'renderer/services/printQueue';
import { buildPrintFailureNotice, fiscalFetchReason, SERVER_FETCH_REASON } from 'renderer/helpers/printFailure';
import { useReceiptSocket } from './useReceiptSocket';

const QUEUE_REASON = 'não foi possível guardar o cupom na fila de impressão';

const FISCAL_RECEIPT_LABEL = 'o cupom fiscal';

// Sem número, o rótulo fica sem número, em vez de "cupom fiscal undefined". O String()+trim() é porque o
// payload do socket não é validado: a API promete number, e o que chega pode ser string vazia ou null.
function receiptLabel(sequence: number | undefined): string {
  const number = sequence == null ? '' : String(sequence).trim();

  return number ? `${FISCAL_RECEIPT_LABEL} ${number}` : FISCAL_RECEIPT_LABEL;
}

export function usePrintingReceipt(): void {
  // Único leitor do receiptStore: o disconnect do cleanup não tem contagem de referência.
  const { socket } = useReceiptSocket();

  const { handleOpen } = useMessaging();

  // handleOpen muda de identidade quando o snackbar abre; num ref para não refazer o listener.
  const handleOpenRef = useRef(handleOpen);

  useEffect(() => {
    handleOpenRef.current = handleOpen;
  }, [handleOpen]);

  const print = useCallback(async (request: FiscalReceiptPrintRequest) => {
    const label = receiptLabel(request.sequence);
    let reason = SERVER_FETCH_REASON;

    try {
      const response = await api.get<ReceiptResponse[]>(`receipts/${request.receipt_id}/print-content`);

      reason = QUEUE_REASON;

      // Sem orderUuid, como os documentos de mesa: não há PATCH /printed de cupom nem varredura que o recupere,
      // e dois eventos são dois cupons — o segundo é o painel reimprimindo.
      await enqueueReceipts(response.data, { kind: 'fiscal-receipt', source: 'event', label });
    } catch (err) {
      log.error('fiscal receipt print failed before reaching the queue', err, { receiptId: request.receipt_id });

      const notice = buildPrintFailureNotice(
        label,
        null,
        reason === SERVER_FETCH_REASON ? fiscalFetchReason(err) : reason
      );
      handleOpenRef.current(notice.body);
      window.electron.notification(notice).catch((err: unknown) => log.error('notification failed', err));
    }
  }, []);

  useEffect(() => {
    socket?.on('print_nfce_receipt', (request: FiscalReceiptPrintRequest) => {
      print(request);
    });

    return () => {
      socket?.off('print_nfce_receipt');
    };
  }, [print, socket]);
}
