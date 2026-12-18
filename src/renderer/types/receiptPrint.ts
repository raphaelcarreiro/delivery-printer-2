// O que o delivery-socket-api repassa em print_nfce_receipt (ReceiptGateway): receipt_id, type, sequence,
// restaurant_id e restaurant_uuid. O app usa só o receipt_id (URL) e o sequence (rótulo do aviso). O sequence
// é prometido mas nada o valida, então fica opcional; o type não é lido, porque a API só publica nfce aqui.
export interface FiscalReceiptPrintRequest {
  receipt_id: string;
  sequence?: number;
}
