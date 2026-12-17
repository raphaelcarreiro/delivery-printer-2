import React, { ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AxiosError } from 'axios';
import { User } from 'renderer/types/user';
import { PrinterSetting, Restaurant } from 'renderer/types/restaurant';
import { AccountRestaurant } from 'renderer/types/accountRestaurant';
import { api } from 'renderer/services/api';
import { log } from 'renderer/services/log';
import { onStoreLinkRevoked } from 'renderer/services/apiErrorInterceptor';
import { RESTAURANT_LINK_REVOKED } from 'shared/restaurantLink';

export type SessionStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'unreachable' | 'store-unlinked';

/**
 * Only a 401 is the server stating that the session itself is not valid, and a
 * 401 that gets here already went through the refresh attempt in
 * apiErrorInterceptor. A 403 is an authenticated user without permission, and a
 * 404 or a 5xx is the server failing to answer the question at all: treating any
 * of those as "logged out" would send every PDV to a login screen where the same
 * credentials fail the same way (RN-04). Not every 401 is this one: the revoked
 * link answers 401 too and is taken out by isLinkRevoked before this runs.
 */
function isSessionRefused(err: unknown): boolean {
  if (!(err instanceof AxiosError)) {
    return false;
  }

  return err.response?.status === 401;
}

/**
 * 401 de vínculo revogado é 401 e não é sessão expirada: a credencial está certa, e relogar refaz o
 * mesmo claim, porque ele nasce da loja default da conta. Mandar para o login produz o laço entre o
 * shell e o login (RN-04). A distinção é por internal_code: esse 401 não traz `code`.
 */
function isLinkRevoked(err: unknown): boolean {
  return (
    err instanceof AxiosError &&
    err.response?.status === 401 &&
    err.response.data?.internal_code === RESTAURANT_LINK_REVOKED
  );
}

interface AuthContextData {
  login(email: string, password: string): Promise<void>;
  logout(): Promise<void>;
  authenticated: boolean;
  checkEmail(email: string): Promise<User>;
  loading: boolean;
  sessionStatus: SessionStatus;
  retrySession(): void;
  me(): Promise<void>;
  // Relê o whoami e adota o resultado mesmo já autenticado; falha vai para o failSession, não rejeita.
  reloadSession(): Promise<void>;
  user: User;
  restaurant: Restaurant | null;
  restaurants: AccountRestaurant[];
  setRestaurantIsOpen(isOpen: boolean): void;
  setPrinterSettings(settings: PrinterSetting): void;
}

const AuthContext = React.createContext({} as AuthContextData);

export function useAuth(): AuthContextData {
  const context = useContext(AuthContext);
  return context;
}

interface AuthProviderProps {
  children: ReactNode;
}

const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('loading');
  const sessionStatusRef = useRef(sessionStatus);

  useEffect(() => {
    sessionStatusRef.current = sessionStatus;
  }, [sessionStatus]);

  // The session always sets these two together, so they live here instead of in
  // a separate store.
  const [user, setUser] = useState<User>({} as User);
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  // As lojas que esta conta pode atender. Vazia enquanto a sessão não resolveu, e com um item só para
  // 301 das 302 contas do parque — a escolha de loja existe para o resto.
  const [restaurants, setRestaurants] = useState<AccountRestaurant[]>([]);

  const applySession = useCallback(
    (data: User & { restaurant: Restaurant; restaurants?: AccountRestaurant[] }): void => {
      setRestaurant(data.restaurant);
      // Opcional no tipo porque a resposta não é validada (CLAUDE.md): o que chega é afirmação, não prova.
      setRestaurants(data.restaurants ?? []);
      setUser(data);
      setSessionStatus('authenticated');
    },
    []
  );

  const failSession = useCallback((err: unknown): void => {
    log.error('session check failed', err);

    if (isLinkRevoked(err)) {
      setSessionStatus('store-unlinked');
      return;
    }

    setSessionStatus(isSessionRefused(err) ? 'unauthenticated' : 'unreachable');
  }, []);

  // O whoami, e não o /users/me: aquele casa com GET api/admin/users/{id}, que é rota com permissão
  // (team.user.view / team.role.view) e responde 403 para perfil de garçom ou caixa — e 403 aqui vira
  // "sem conexão", porque isSessionRefused é 401 estrito. O whoami é público para admin autenticado e
  // devolve um superconjunto, com as lojas da conta (RN-03).
  const requestSession = useCallback((): void => {
    api
      .get('/whoami')
      .then(response => applySession(response.data))
      .catch(failSession);
  }, [applySession, failSession]);

  useEffect(() => {
    requestSession();
  }, [requestSession]);

  // 401 de vínculo revogado em qualquer requisição (socket e HTTP disparam em paralelo, então o aviso
  // chega n vezes). Só `authenticated` vai a `store-unlinked`: em `loading` o próprio whoami em voo
  // toma o mesmo 401 e resolve pelo failSession; em `unauthenticated` o operador acabou de sair e não
  // se devolve tela a ele; `unreachable` e `store-unlinked` já têm o seu estado. O updater devolve o
  // mesmo valor nos demais casos, e o React descarta a atualização: consumidor nenhum re-renderiza e
  // efeito nenhum roda de novo.
  useEffect(() => {
    return onStoreLinkRevoked(() => {
      setSessionStatus(current => (current === 'authenticated' ? 'store-unlinked' : current));
    });
  }, []);

  const retrySession = useCallback((): void => {
    setSessionStatus('loading');
    requestSession();
  }, [requestSession]);

  // Mesmo produtor e mesma forma de toda sessão: o whoami (RF-04). O corpo do POST /login não traz
  // `restaurants`, e marcar a sessão com ele deixaria a lista vazia pela sessão inteira.
  const login = useCallback(
    async (email: string, password: string): Promise<void> => {
      try {
        await api.post('/login', { email, password });
      } catch (err) {
        if (err instanceof AxiosError && err.response?.status === 401) {
          throw new Error('Usuário ou senha incorretos', { cause: err });
        }

        throw new Error('Não foi possível fazer o login', { cause: err });
      }

      // Quem entra não herda a lista da conta anterior se o whoami falhar a seguir.
      setUser({} as User);
      setRestaurant(null);
      setRestaurants([]);

      try {
        const response = await api.get('/whoami');
        applySession(response.data);
      } catch (err) {
        // O login passou e o servidor parou de responder: abrir o shell aqui o montaria sem a loja
        // decidida (RN-07, RF-04a).
        failSession(err);

        if (isSessionRefused(err) && !isLinkRevoked(err)) {
          throw new Error('Não foi possível fazer o login', { cause: err });
        }
      }
    },
    [applySession, failSession]
  );

  const checkEmail = useCallback(async (email: string): Promise<User> => {
    try {
      const response = await api.get(`/user/show/${email}`);
      return response.data.data;
    } catch (err) {
      if (err instanceof AxiosError && err.response?.status === 401) {
        throw new Error('E-mail não encontrado', { cause: err });
      }

      throw err;
    }
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    try {
      await api.post('/logout');
    } catch (err) {
      // Com o vínculo revogado o /logout também toma 401: sem isto o "Sair" da tela de loja sem acesso
      // rejeitaria e a conta não teria saída. Qualquer outra falha continua rejeitando.
      if (!isLinkRevoked(err)) {
        throw err;
      }
    }

    // Nos dois caminhos acima: no 401 engolido está justamente a conta que perdeu a loja (RN-05).
    // Falhar ao limpar não pode trancar o sair.
    try {
      await window.electron.setActiveRestaurant(null);
    } catch (err) {
      log.error('clear active restaurant failed', err);
    }

    setSessionStatus('unauthenticated');
    setRestaurant(null);
    setRestaurants([]);
    setUser({} as User);
  }, []);

  // Login calls this on mount; when the session turns out valid while the provider
  // thought otherwise, adopt it so ProtectedRoute does not bounce back to /login.
  const me = useCallback(async () => {
    const response = await api.get('/whoami');

    if (sessionStatusRef.current !== 'authenticated') {
      applySession(response.data);
    }
  }, [applySession]);

  const reloadSession = useCallback(async (): Promise<void> => {
    try {
      const response = await api.get('/whoami');
      applySession(response.data);
    } catch (err) {
      failSession(err);
    }
  }, [applySession, failSession]);

  const setRestaurantIsOpen = useCallback((isOpen: boolean) => {
    setRestaurant(state => (state ? { ...state, is_open: isOpen } : null));
  }, []);

  // The session copy is the baseline the printer settings screen reads, so a save has to
  // land here too or the next visit would merge over a stale object.
  const setPrinterSettings = useCallback((settings: PrinterSetting) => {
    setRestaurant(state => (state ? { ...state, printer_settings: settings } : null));
  }, []);

  const value = useMemo(
    () => ({
      login,
      logout,
      authenticated: sessionStatus === 'authenticated',
      checkEmail,
      loading: sessionStatus === 'loading',
      sessionStatus,
      retrySession,
      me,
      reloadSession,
      user,
      restaurant,
      restaurants,
      setRestaurantIsOpen,
      setPrinterSettings,
    }),
    [
      login,
      logout,
      sessionStatus,
      retrySession,
      checkEmail,
      me,
      reloadSession,
      user,
      restaurant,
      restaurants,
      setRestaurantIsOpen,
      setPrinterSettings,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export default AuthProvider;
