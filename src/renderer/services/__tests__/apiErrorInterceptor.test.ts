import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AxiosError, InternalAxiosRequestConfig } from 'axios';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('../history', () => ({ history: { push: mocks.push } }));
vi.mock('../refreshTokenRequest', () => ({ refreshTokenRequest: mocks.refresh }));
vi.mock('../api', () => ({ api: vi.fn() }));
vi.mock('../log', () => ({ log: { warn: vi.fn(), error: vi.fn() } }));

import { apiErrorInterceptor } from '../apiErrorInterceptor';

type InterceptorError = Parameters<typeof apiErrorInterceptor>[0];
type ApiBody = NonNullable<InterceptorError['response']>['data'];

function error401(data: Record<string, unknown>): InterceptorError {
  return new AxiosError('Request failed', 'ERR_BAD_REQUEST', { headers: {} } as InternalAxiosRequestConfig, undefined, {
    status: 401,
    data: data as ApiBody,
    statusText: '',
    headers: {},
    config: {} as InternalAxiosRequestConfig,
  });
}

describe('apiErrorInterceptor', () => {
  beforeEach(() => {
    mocks.push.mockReset();
    mocks.refresh.mockReset();
  });

  it('rejects the revoked-link 401 without navigating and without refreshing', async () => {
    const err = error401({ status_code: 401, internal_code: 'restaurant_link_revoked' });

    await expect(apiErrorInterceptor(err)).rejects.toBe(err);

    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('still sends a refused session (401 with no known code) to /login', async () => {
    const err = error401({ status_code: 401 });

    await expect(apiErrorInterceptor(err)).rejects.toBe(err);

    expect(mocks.push).toHaveBeenCalledWith('/login');
  });

  it('still tries the refresh on access_token.expired', async () => {
    mocks.refresh.mockRejectedValue(new Error('refresh failed'));
    const err = error401({ internal_code: 'access_token_expired', code: 'access_token.expired' });

    await expect(apiErrorInterceptor(err)).rejects.toThrow('refresh failed');

    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });
});
