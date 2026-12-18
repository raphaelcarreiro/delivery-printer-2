import { AxiosError } from 'axios';

// The reason is the `failureReason` of webContents.print's callback. These are the
// three values Electron 43 produces — documented in electron.d.ts:18486 and present
// as literals in the shipped binary. Lowercase keys because the lookup is too.
const REASONS: Record<string, string> = {
  'print job failed': 'a impressora não respondeu (verifique se está ligada, com papel e conectada)',
  'print job canceled': 'a impressão foi cancelada',
  'invalid printer settings': 'as configurações de impressão foram recusadas (verifique a impressora)',
};

// ipcRenderer.invoke wraps the main-process rejection as
// "Error invoking remote method 'rawPrint': <reason>"; the reason is what matters.
const INVOKE_PREFIX = /^(?:Error:\s*)?Error invoking remote method '[^']*':\s*(?:Error:\s*)?/;

export const SERVER_FETCH_REASON = 'não foi possível obter o comprovante do servidor';

export const FISCAL_FORBIDDEN_REASON =
  'falta a esta conta a permissão para cupom fiscal; peça ao gestor para liberar em Configurações › Perfis de usuários';

export const FISCAL_MODEL_NOT_SUPPORTED_REASON =
  'este cupom é de série SAT, que o aplicativo não imprime; imprima pelo programa que emitiu o cupom';

export const FISCAL_XML_UNREADABLE_REASON =
  'o cupom foi autorizado, mas o arquivo dele não pôde ser lido; avise o suporte';

const FISCAL_422_REASONS: Record<string, string> = {
  fiscal_document_model_not_supported: FISCAL_MODEL_NOT_SUPPORTED_REASON,
  fiscal_document_xml_unreadable: FISCAL_XML_UNREADABLE_REASON,
};

type ApiErrorBody = { internal_code?: string };

// Only 403 and the two 422 have a reason of their own, and none of them repeats (RN-05). Every other error,
// a response-less one included (network, timeout), keeps the generic fetch notice.
// The 403 text names the manager and the panel screen on purpose: translating a missing permission into
// "no connection" sends the operator to reboot the PDV and call the ISP (RN-04).
export function fiscalFetchReason(err: unknown): string {
  if (!(err instanceof AxiosError)) {
    return SERVER_FETCH_REASON;
  }

  const status = err.response?.status;

  if (status === 403) {
    return FISCAL_FORBIDDEN_REASON;
  }

  if (status === 422) {
    const code = (err.response?.data as ApiErrorBody | undefined)?.internal_code;

    return (code && FISCAL_422_REASONS[code]) || SERVER_FETCH_REASON;
  }

  return SERVER_FETCH_REASON;
}

function rawMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }

  // The main process rejects rawPrint with the Electron reason, a plain string.
  return typeof err === 'string' ? err : '';
}

export function printFailureReason(err: unknown): string {
  const reason = rawMessage(err).replace(INVOKE_PREFIX, '').trim();

  if (!reason) {
    return 'motivo desconhecido';
  }

  // Unmapped reasons are shown as they came instead of being swallowed.
  return REASONS[reason.toLowerCase()] ?? reason;
}

export type PrintFailureNotice = { title: string; body: string };

export function buildPrintFailureNotice(subject: string, printer: string | null, reason: string): PrintFailureNotice {
  const where = printer ? ` na impressora "${printer}"` : '';

  return { title: 'Falha ao imprimir', body: `Não foi possível imprimir ${subject}${where}: ${reason}.` };
}
