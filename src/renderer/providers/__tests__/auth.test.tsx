import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AxiosError, InternalAxiosRequestConfig } from 'axios';

import AuthProvider, { SessionStatus, useAuth } from '../auth';
import { AccountRestaurant } from 'renderer/types/accountRestaurant';
import ProtectedRoute from 'renderer/routes/ProtectedRoute';
import { apiErrorInterceptor } from 'renderer/services/apiErrorInterceptor';

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock('renderer/services/api', () => ({ api: http }));
// React 18 não acusa setState depois do unmount, então o cleanup da inscrição só se observa contando
// as inscrições ativas.
const subscriptions = vi.hoisted(() => ({ active: 0 }));
vi.mock('renderer/services/apiErrorInterceptor', async importOriginal => {
  const actual = await importOriginal<typeof import('renderer/services/apiErrorInterceptor')>();

  return {
    ...actual,
    onStoreLinkRevoked: (listener: () => void) => {
      subscriptions.active += 1;
      const off = actual.onStoreLinkRevoked(listener);

      return () => {
        subscriptions.active -= 1;
        off();
      };
    },
  };
});
// The authenticated shell mounts the socket and printing hooks and the sidebar's printers badge;
// none of them is under test here and they would reach for a server.
vi.mock('renderer/hooks/useAdminSocketEvents', () => ({ useAdminSocketEvents: vi.fn() }));
vi.mock('renderer/hooks/useAdminSocket', () => ({ useAdminSocket: () => ({ isConnected: true }) }));
vi.mock('renderer/hooks/usePrintingOrder', () => ({ usePrintingOrder: vi.fn() }));
vi.mock('renderer/hooks/usePrintingBoard', () => ({ usePrintingBoard: vi.fn() }));
vi.mock('renderer/hooks/usePrintingReceipt', () => ({ usePrintingReceipt: vi.fn() }));
vi.mock('renderer/hooks/usePrinters', () => ({
  usePrinters: () => ({ printers: [], devicesRead: true, refresh: vi.fn() }),
}));
vi.mock('renderer/providers/messaging', () => ({ useMessaging: () => ({ handleOpen: vi.fn() }) }));

function httpError(status: number, data: Record<string, unknown> = {}): AxiosError {
  return new AxiosError('Request failed', 'ERR_BAD_REQUEST', undefined, undefined, {
    status,
    data,
    statusText: '',
    headers: {},
    config: {} as InternalAxiosRequestConfig,
  });
}

const REVOKED = { internal_code: 'restaurant_link_revoked', error: 'vínculo com a loja revogado' };
const EXPIRED = { internal_code: 'access_token_expired', code: 'access_token.expired' };

function sessionBody(name = 'Ana') {
  return { id: 1, name, restaurant: { id: 7, name: 'Pizzaria', is_open: true } };
}

function accountRestaurant(uuid: string, isActiveView: boolean): AccountRestaurant {
  return {
    uuid,
    name: `Loja ${uuid}`,
    alias: null,
    image: null,
    rule: 'admin-admin',
    profile: null,
    is_active_view: isActiveView,
    is_root: false,
  };
}

// O caminho real: uma requisição qualquer toma o 401 e passa pelo interceptor. O cast existe porque o
// ApiResponseError declarado no interceptor descreve `code`/`statusCode`, que este 401 não traz.
async function revokedOnAnyRequest(): Promise<void> {
  const err = httpError(401, REVOKED) as Parameters<typeof apiErrorInterceptor>[0];

  await act(async () => {
    await apiErrorInterceptor(err).catch(() => undefined);
  });
}

function renderProvider() {
  const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });
  return result;
}

async function settle(auth: ReturnType<typeof renderProvider>, expected: SessionStatus) {
  await waitFor(() => expect(auth.current.sessionStatus).toBe(expected));
}

describe('AuthProvider session status', () => {
  beforeEach(() => {
    http.get.mockReset();
    http.post.mockReset();
    vi.mocked(window.electron.setActiveRestaurant).mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('becomes authenticated with user and restaurant when /whoami answers 200', async () => {
    http.get.mockResolvedValue({ data: sessionBody() });

    const auth = renderProvider();
    expect(auth.current.sessionStatus).toBe('loading');
    await settle(auth, 'authenticated');

    expect(auth.current.authenticated).toBe(true);
    expect(auth.current.loading).toBe(false);
    expect(auth.current.user.name).toBe('Ana');
    expect(auth.current.restaurant).toEqual(sessionBody().restaurant);
    expect(http.get).toHaveBeenCalledWith('/whoami');
  });

  it('exposes the account restaurants from the whoami body', async () => {
    const restaurants = [accountRestaurant('a', true), accountRestaurant('b', false)];
    http.get.mockResolvedValue({ data: { ...sessionBody(), restaurants } });

    const auth = renderProvider();
    await settle(auth, 'authenticated');

    expect(auth.current.restaurants).toEqual(restaurants);
  });

  it('resolves the session with an empty list when the body has no restaurants', async () => {
    http.get.mockResolvedValue({ data: sessionBody() });

    const auth = renderProvider();
    await settle(auth, 'authenticated');

    expect(auth.current.restaurants).toEqual([]);
  });

  it('becomes unauthenticated and not unreachable on 401', async () => {
    http.get.mockRejectedValue(httpError(401));

    const auth = renderProvider();
    await settle(auth, 'unauthenticated');

    expect(auth.current.authenticated).toBe(false);
  });

  it('becomes store-unlinked, and not unauthenticated, on a 401 restaurant_link_revoked', async () => {
    http.get.mockRejectedValue(httpError(401, REVOKED));

    const auth = renderProvider();
    await settle(auth, 'store-unlinked');

    expect(auth.current.authenticated).toBe(false);
  });

  it('keeps the 401 access_token.expired on the unauthenticated path', async () => {
    http.get.mockRejectedValue(httpError(401, EXPIRED));

    const auth = renderProvider();
    await settle(auth, 'unauthenticated');
  });

  it('does not read a 403 with the revoked internal_code as store-unlinked', async () => {
    http.get.mockRejectedValue(httpError(403, REVOKED));

    const auth = renderProvider();
    await settle(auth, 'unreachable');
  });

  it.each([500, 502, 403, 404])('becomes unreachable on a %i answer', async code => {
    http.get.mockRejectedValue(httpError(code));

    const auth = renderProvider();
    await settle(auth, 'unreachable');
  });

  it('becomes unreachable when the AxiosError has no response', async () => {
    http.get.mockRejectedValue(new AxiosError('Network Error', AxiosError.ERR_NETWORK));

    const auth = renderProvider();
    await settle(auth, 'unreachable');
  });

  it('becomes unreachable and never unauthenticated when the error is not an AxiosError', async () => {
    http.get.mockRejectedValue(new TypeError('boom'));

    const auth = renderProvider();
    await settle(auth, 'unreachable');
  });

  it('retrySession goes through loading and reaches authenticated when the second call succeeds', async () => {
    http.get.mockRejectedValueOnce(httpError(500)).mockResolvedValueOnce({ data: sessionBody() });

    const auth = renderProvider();
    await settle(auth, 'unreachable');

    act(() => auth.current.retrySession());
    expect(auth.current.sessionStatus).toBe('loading');
    await settle(auth, 'authenticated');

    expect(auth.current.restaurant).toEqual(sessionBody().restaurant);
    expect(http.get).toHaveBeenCalledTimes(2);
  });

  it('retrySession returns to unreachable when it fails again instead of staying in loading', async () => {
    http.get.mockRejectedValue(httpError(500));

    const auth = renderProvider();
    await settle(auth, 'unreachable');

    act(() => auth.current.retrySession());
    expect(auth.current.sessionStatus).toBe('loading');
    await settle(auth, 'unreachable');
    expect(http.get).toHaveBeenCalledTimes(2);
  });

  it('me adopts a valid session when the provider was unauthenticated', async () => {
    http.get.mockRejectedValueOnce(httpError(401)).mockResolvedValueOnce({ data: sessionBody() });

    const auth = renderProvider();
    await settle(auth, 'unauthenticated');

    await act(async () => {
      await auth.current.me();
    });

    expect(auth.current.sessionStatus).toBe('authenticated');
    expect(auth.current.restaurant).toEqual(sessionBody().restaurant);
    // O me() é o segundo ponto da RF-01: sem esta asserção ele volta ao /users/me sem nenhum teste cair.
    expect(http.get).toHaveBeenNthCalledWith(2, '/whoami');
  });

  it('me does not reapply the session when the provider is already authenticated', async () => {
    http.get.mockResolvedValueOnce({ data: sessionBody('Ana') }).mockResolvedValueOnce({ data: sessionBody('Bia') });

    const auth = renderProvider();
    await settle(auth, 'authenticated');
    const before = auth.current.user;

    await act(async () => {
      await auth.current.me();
    });

    expect(http.get).toHaveBeenCalledTimes(2);
    expect(auth.current.sessionStatus).toBe('authenticated');
    expect(auth.current.user).toBe(before);
    expect(auth.current.user.name).toBe('Ana');
  });

  it('logout moves to unauthenticated and clears the session', async () => {
    http.get.mockResolvedValue({ data: { ...sessionBody(), restaurants: [accountRestaurant('a', true)] } });
    http.post.mockResolvedValue({});

    const auth = renderProvider();
    await settle(auth, 'authenticated');
    expect(auth.current.restaurants).toHaveLength(1);

    await act(async () => {
      await auth.current.logout();
    });

    expect(http.post).toHaveBeenCalledWith('/logout');
    expect(auth.current.sessionStatus).toBe('unauthenticated');
    expect(auth.current.restaurant).toBeNull();
    expect(auth.current.restaurants).toEqual([]);
    expect(auth.current.user).toEqual({});
  });

  it('logout still clears the session when /logout answers the revoked-link 401', async () => {
    http.get.mockResolvedValue({ data: sessionBody() });
    http.post.mockRejectedValue(httpError(401, REVOKED));

    const auth = renderProvider();
    await settle(auth, 'authenticated');

    await act(async () => {
      await auth.current.logout();
    });

    expect(auth.current.sessionStatus).toBe('unauthenticated');
  });

  it('logout rejects and keeps the session on any other failure', async () => {
    http.get.mockResolvedValue({ data: sessionBody() });
    http.post.mockRejectedValue(httpError(500));

    const auth = renderProvider();
    await settle(auth, 'authenticated');

    await act(async () => {
      await expect(auth.current.logout()).rejects.toBeInstanceOf(AxiosError);
    });

    expect(auth.current.sessionStatus).toBe('authenticated');
  });

  it('login resolves the session by /whoami, not by the body of POST /login', async () => {
    const restaurants = [accountRestaurant('a', true), accountRestaurant('b', false)];
    http.get.mockRejectedValueOnce(httpError(401)).mockResolvedValueOnce({ data: { ...sessionBody(), restaurants } });
    // O corpo do POST tem outra forma e nunca traz `restaurants`: é ele que a RF-04 deixou de usar.
    http.post.mockResolvedValue({
      data: { data: { user: { id: 99, name: 'Corpo do POST' }, restaurant: { id: 99 } } },
    });

    const auth = renderProvider();
    await settle(auth, 'unauthenticated');

    await act(async () => {
      await auth.current.login('a@b.c', 'senha-falsa');
    });

    expect(http.post).toHaveBeenCalledWith('/login', { email: 'a@b.c', password: 'senha-falsa' });
    expect(http.get).toHaveBeenNthCalledWith(2, '/whoami');
    expect(auth.current.sessionStatus).toBe('authenticated');
    expect(auth.current.restaurants).toEqual(restaurants);
    expect(auth.current.restaurant).toEqual(sessionBody().restaurant);
    expect(auth.current.user.name).toBe('Ana');
  });

  it.each([
    ['a 500', httpError(500), 'unreachable'],
    ['a network error', new AxiosError('Network Error', AxiosError.ERR_NETWORK), 'unreachable'],
    ['the revoked-link 401', httpError(401, REVOKED), 'store-unlinked'],
  ] as const)('login followed by a whoami that fails with %s does not open the shell', async (_name, err, status) => {
    http.get.mockRejectedValueOnce(httpError(401)).mockRejectedValueOnce(err);
    http.post.mockResolvedValue({ data: { data: { user: sessionBody(), restaurant: sessionBody().restaurant } } });

    const auth = renderProvider();
    await settle(auth, 'unauthenticated');

    await act(async () => {
      await auth.current.login('a@b.c', 'senha');
    });

    expect(auth.current.sessionStatus).toBe(status);
    expect(auth.current.authenticated).toBe(false);
    expect(auth.current.restaurant).toBeNull();
  });

  it('login followed by a whoami 401 rejects, so the operator is told', async () => {
    http.get.mockRejectedValue(httpError(401));
    http.post.mockResolvedValue({ data: {} });

    const auth = renderProvider();
    await settle(auth, 'unauthenticated');

    await act(async () => {
      await expect(auth.current.login('a@b.c', 'senha')).rejects.toThrow('Não foi possível fazer o login');
    });

    expect(auth.current.sessionStatus).toBe('unauthenticated');
  });

  it('login drops the list of the previous account when the whoami fails', async () => {
    http.get
      .mockResolvedValueOnce({ data: { ...sessionBody(), restaurants: [accountRestaurant('a', true)] } })
      .mockRejectedValueOnce(httpError(500));
    http.post.mockResolvedValue({ data: {} });

    const auth = renderProvider();
    await settle(auth, 'authenticated');
    expect(auth.current.restaurants).toHaveLength(1);

    await act(async () => {
      await auth.current.login('outra@b.c', 'senha');
    });

    expect(auth.current.restaurants).toEqual([]);
    expect(auth.current.user).toEqual({});
  });

  it('reloadSession adopts the whoami even when already authenticated', async () => {
    http.get
      .mockResolvedValueOnce({ data: { ...sessionBody('Ana'), restaurants: [accountRestaurant('a', true)] } })
      .mockResolvedValueOnce({ data: { ...sessionBody('Ana'), restaurants: [accountRestaurant('a', false)] } });

    const auth = renderProvider();
    await settle(auth, 'authenticated');

    await act(async () => {
      await auth.current.reloadSession();
    });

    // Asserção por chamada: a terceira leitora da sessão também tem de ser o whoami, senão ela volta
    // sozinha para a rota com permissão sem nenhum teste cair (RF-01).
    expect(http.get).toHaveBeenNthCalledWith(2, '/whoami');
    expect(auth.current.restaurants[0].is_active_view).toBe(false);
    expect(auth.current.sessionStatus).toBe('authenticated');
  });

  it('reloadSession sends a failure to the session state instead of rejecting', async () => {
    http.get.mockResolvedValueOnce({ data: sessionBody() }).mockRejectedValueOnce(httpError(500));

    const auth = renderProvider();
    await settle(auth, 'authenticated');

    await act(async () => {
      await auth.current.reloadSession();
    });

    expect(auth.current.sessionStatus).toBe('unreachable');
  });

  it('logout clears the saved store choice', async () => {
    http.get.mockResolvedValue({ data: sessionBody() });
    http.post.mockResolvedValue({});
    const auth = renderProvider();
    await settle(auth, 'authenticated');

    await act(async () => {
      await auth.current.logout();
    });

    expect(window.electron.setActiveRestaurant).toHaveBeenCalledWith(null);
  });

  it('logout clears the saved store choice on the swallowed revoked-link 401 too', async () => {
    http.get.mockResolvedValue({ data: sessionBody() });
    http.post.mockRejectedValue(httpError(401, REVOKED));
    const auth = renderProvider();
    await settle(auth, 'authenticated');

    await act(async () => {
      await auth.current.logout();
    });

    expect(window.electron.setActiveRestaurant).toHaveBeenCalledWith(null);
    expect(auth.current.sessionStatus).toBe('unauthenticated');
  });

  it('logout still signs out when clearing the saved choice fails', async () => {
    http.get.mockResolvedValue({ data: sessionBody() });
    http.post.mockResolvedValue({});
    vi.mocked(window.electron.setActiveRestaurant).mockRejectedValueOnce(new Error('disco cheio'));
    const auth = renderProvider();
    await settle(auth, 'authenticated');

    await act(async () => {
      await auth.current.logout();
    });

    expect(auth.current.sessionStatus).toBe('unauthenticated');
  });

  it('logout that fails for another reason keeps the saved choice', async () => {
    http.get.mockResolvedValue({ data: sessionBody() });
    http.post.mockRejectedValue(httpError(500));
    const auth = renderProvider();
    await settle(auth, 'authenticated');

    await act(async () => {
      await expect(auth.current.logout()).rejects.toBeInstanceOf(AxiosError);
    });

    expect(window.electron.setActiveRestaurant).not.toHaveBeenCalled();
  });

  it('login with 401 throws the wrong credentials message and does not turn unreachable', async () => {
    http.get.mockRejectedValue(httpError(401));
    http.post.mockRejectedValue(httpError(401));

    const auth = renderProvider();
    await settle(auth, 'unauthenticated');

    await act(async () => {
      await expect(auth.current.login('a@b.c', 'errada')).rejects.toThrow('Usuário ou senha incorretos');
    });

    expect(auth.current.sessionStatus).toBe('unauthenticated');
  });

  it('goes to store-unlinked when a request takes the revoked-link 401 while authenticated', async () => {
    http.get.mockResolvedValue({ data: sessionBody() });
    const auth = renderProvider();
    await settle(auth, 'authenticated');

    await revokedOnAnyRequest();

    expect(auth.current.sessionStatus).toBe('store-unlinked');
  });

  it('is idempotent: the notice arriving again neither re-renders nor changes the state', async () => {
    http.get.mockResolvedValue({ data: sessionBody() });
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;
        return useAuth();
      },
      { wrapper: AuthProvider }
    );
    await waitFor(() => expect(result.current.sessionStatus).toBe('authenticated'));

    await revokedOnAnyRequest();
    expect(result.current.sessionStatus).toBe('store-unlinked');
    const rendersAfterFirst = renders;

    await revokedOnAnyRequest();
    await revokedOnAnyRequest();

    expect(result.current.sessionStatus).toBe('store-unlinked');
    expect(renders).toBe(rendersAfterFirst);
  });

  it('does not bring a screen back to an operator who already signed out', async () => {
    http.get.mockResolvedValue({ data: sessionBody() });
    http.post.mockResolvedValue({});
    const auth = renderProvider();
    await settle(auth, 'authenticated');
    await act(async () => {
      await auth.current.logout();
    });

    await revokedOnAnyRequest();

    expect(auth.current.sessionStatus).toBe('unauthenticated');
  });

  it('does not override loading, which resolves by its own whoami', async () => {
    http.get.mockReturnValue(new Promise(() => undefined));
    const auth = renderProvider();

    await revokedOnAnyRequest();

    expect(auth.current.sessionStatus).toBe('loading');
  });

  it('does not override unreachable', async () => {
    http.get.mockRejectedValue(httpError(500));
    const auth = renderProvider();
    await settle(auth, 'unreachable');

    await revokedOnAnyRequest();

    expect(auth.current.sessionStatus).toBe('unreachable');
  });

  it('removes the subscription on unmount', async () => {
    http.get.mockResolvedValue({ data: sessionBody() });
    subscriptions.active = 0;
    const { unmount } = renderHook(() => useAuth(), { wrapper: AuthProvider });
    expect(subscriptions.active).toBe(1);

    unmount();

    expect(subscriptions.active).toBe(0);
  });

  it('asks /whoami exactly once on boot', async () => {
    http.get.mockResolvedValue({ data: sessionBody() });

    const auth = renderProvider();
    await settle(auth, 'authenticated');

    expect(http.get).toHaveBeenCalledTimes(1);
    expect(http.get).toHaveBeenCalledWith('/whoami');
  });
});

describe('AuthProvider inside ProtectedRoute', () => {
  beforeEach(() => {
    http.get.mockReset();
    http.post.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function renderApp() {
    return render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/login" element={<div>tela de login</div>} />
            <Route element={<ProtectedRoute />}>
              <Route path="/" element={<div>conteúdo protegido</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    );
  }

  it('shows the no-connection screen and never navigates to /login on a 500', async () => {
    http.get.mockRejectedValue(httpError(500));

    renderApp();

    expect(await screen.findByText('Sem conexão com o servidor')).toBeInTheDocument();
    expect(screen.queryByText('tela de login')).not.toBeInTheDocument();
  });

  it('recovers to the content when Tentar novamente finds the server back', async () => {
    http.get.mockRejectedValueOnce(httpError(500)).mockResolvedValueOnce({ data: sessionBody() });

    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Tentar novamente' }));

    expect(await screen.findByText('conteúdo protegido')).toBeInTheDocument();
  });

  it('redirects to /login on a 401', async () => {
    http.get.mockRejectedValue(httpError(401));

    renderApp();

    expect(await screen.findByText('tela de login')).toBeInTheDocument();
    expect(screen.queryByText('Sem conexão com o servidor')).not.toBeInTheDocument();
  });

  it('shows the store-unlinked screen and never navigates to /login on a revoked-link 401', async () => {
    http.get.mockRejectedValue(httpError(401, REVOKED));

    renderApp();

    expect(await screen.findByText('Esta conta não tem mais acesso a esta loja')).toBeInTheDocument();
    expect(screen.queryByText('tela de login')).not.toBeInTheDocument();
    expect(screen.queryByText('conteúdo protegido')).not.toBeInTheDocument();
  });

  it('Sair on the store-unlinked screen logs out and lands on /login', async () => {
    http.get.mockRejectedValue(httpError(401, REVOKED));
    http.post.mockRejectedValue(httpError(401, REVOKED));

    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Sair' }));

    expect(await screen.findByText('tela de login')).toBeInTheDocument();
    expect(http.post).toHaveBeenCalledWith('/logout');
  });

  it('Tentar novamente on the store-unlinked screen asks /whoami again', async () => {
    http.get.mockRejectedValueOnce(httpError(401, REVOKED)).mockResolvedValueOnce({ data: sessionBody() });

    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Tentar novamente' }));

    expect(await screen.findByText('conteúdo protegido')).toBeInTheDocument();
    expect(http.get).toHaveBeenCalledTimes(2);
  });

  it('switches the mounted shell to the store-unlinked screen when any request takes the revoked-link 401', async () => {
    http.get.mockResolvedValue({ data: sessionBody() });

    renderApp();
    expect(await screen.findByText('conteúdo protegido')).toBeInTheDocument();

    await revokedOnAnyRequest();

    expect(await screen.findByText('Esta conta não tem mais acesso a esta loja')).toBeInTheDocument();
    expect(screen.queryByText('conteúdo protegido')).not.toBeInTheDocument();
    expect(screen.queryByText('tela de login')).not.toBeInTheDocument();
  });
});
