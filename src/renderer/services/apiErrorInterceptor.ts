import { AxiosError } from 'axios';
import { describeError } from 'shared/describeError';
import { RESTAURANT_LINK_REVOKED } from 'shared/restaurantLink';
import { refreshTokenRequest } from './refreshTokenRequest';
import { api } from './api';
import { history } from './history';
import { log } from './log';

type ApiResponseError = {
  code: string;
  internal_code?: string;
  message: string;
  statusCode: number;
};

type Queue = {
  onSuccess: () => Promise<void>;
};

type RevokedListener = () => void;

const revokedListeners = new Set<RevokedListener>();

/**
 * Avisa quando qualquer requisição toma o 401 de vínculo revogado. Devolve a função que remove a
 * inscrição: quem se registra tem de chamá-la no cleanup. O serviço não conhece o provider; é o
 * provider que se registra aqui.
 */
export function onStoreLinkRevoked(listener: RevokedListener): () => void {
  revokedListeners.add(listener);

  return () => {
    revokedListeners.delete(listener);
  };
}

let isRefresing = false;
let queue: Queue[] = [];

export async function apiErrorInterceptor(error: AxiosError<ApiResponseError>) {
  const config = error.config;

  if (error.response?.status !== 401) {
    return Promise.reject(error);
  }

  if (error.response?.data?.code === 'login.invalid_credentials') {
    return Promise.reject(error);
  }

  // Vínculo revogado: rejeita sem navegar e avisa quem se inscreveu. Quem mostra o estado é o
  // ProtectedRoute, pelo sessionStatus — empurrar /login aqui faz o shell e o login se revezarem,
  // porque o POST /login é público e funciona (RN-04).
  if (error.response?.data?.internal_code === RESTAURANT_LINK_REVOKED) {
    log.warn('restaurant link revoked', { error: describeError(error) });
    // Cópia porque um listener que se inscrevesse durante o aviso entraria nesta mesma passada; sair
    // da lista no meio da iteração o Set já trata sozinho.
    [...revokedListeners].forEach(listener => listener());
    return Promise.reject(error);
  }

  if (error.response?.data?.code !== 'access_token.expired') {
    log.warn('session refused, sending to login', { error: describeError(error) });
    history.push('/login');
    return Promise.reject(error);
  }

  if (!config) {
    return Promise.reject(error);
  }

  if (!isRefresing) {
    isRefresing = true;

    try {
      await refreshTokenRequest();
    } catch (err) {
      log.error('token refresh failed, sending to login', err);
      history.push('/login');
      return Promise.reject(err);
    } finally {
      isRefresing = false;
    }

    const response = api({ ...config, headers: { ...config.headers } });

    Promise.all(queue.map(item => item.onSuccess())).then(() => {
      queue = [];
    });

    return response;
  }

  return new Promise(resolve => {
    queue.push({
      onSuccess: async () => resolve(await api({ ...config, headers: { ...config.headers } })), // bug, it is required destructuring
    });
  });
}
