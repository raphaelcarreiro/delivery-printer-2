import { AxiosError, AxiosHeaders } from 'axios';
import { describe, expect, it } from 'vitest';
import {
  FISCAL_FORBIDDEN_REASON,
  FISCAL_MODEL_NOT_SUPPORTED_REASON,
  FISCAL_XML_UNREADABLE_REASON,
  fiscalFetchReason,
  SERVER_FETCH_REASON,
} from '../printFailure';

function httpError(status: number, data: unknown = {}): AxiosError {
  const config = { headers: new AxiosHeaders() };

  return new AxiosError('failed', 'ERR_BAD_REQUEST', config, {}, { status, statusText: '', headers: {}, config, data });
}

describe('fiscalFetchReason', () => {
  it('chooses the permission reason for 403, and it points to the manager without blaming the server', () => {
    const reason = fiscalFetchReason(httpError(403));

    expect(reason).toBe(FISCAL_FORBIDDEN_REASON);
    expect(reason).toContain('permissão');
    expect(reason).toContain('gestor');
    expect(reason).not.toMatch(/servidor|conex/i);
  });

  it('chooses the SAT reason for 422 fiscal_document_model_not_supported', () => {
    expect(fiscalFetchReason(httpError(422, { internal_code: 'fiscal_document_model_not_supported' }))).toBe(
      FISCAL_MODEL_NOT_SUPPORTED_REASON
    );
  });

  it('chooses the unreadable-XML reason for 422 fiscal_document_xml_unreadable', () => {
    expect(fiscalFetchReason(httpError(422, { internal_code: 'fiscal_document_xml_unreadable' }))).toBe(
      FISCAL_XML_UNREADABLE_REASON
    );
  });

  it('keeps the two 422 reasons and the permission reason distinct from each other and from the fallback', () => {
    const reasons = new Set([
      FISCAL_FORBIDDEN_REASON,
      FISCAL_MODEL_NOT_SUPPORTED_REASON,
      FISCAL_XML_UNREADABLE_REASON,
      SERVER_FETCH_REASON,
    ]);

    expect(reasons.size).toBe(4);
  });

  it.each([
    ['422 with an unknown internal_code', httpError(422, { internal_code: 'other' })],
    ['422 without a body', httpError(422, undefined)],
    ['400', httpError(400)],
    ['404', httpError(404)],
    ['500', httpError(500)],
    ['a network error with no response', new AxiosError('Network Error', 'ERR_NETWORK')],
    ['a plain Error', new Error('boom')],
    ['a non-error value', 'boom'],
  ])('falls back to the generic fetch reason for %s', (_name, err) => {
    expect(fiscalFetchReason(err)).toBe(SERVER_FETCH_REASON);
  });
});
