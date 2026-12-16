# 135 — Vínculo revogado vira estado legível, em vez de laço de login

**Issue:** [#135](https://github.com/sgrande-delivery/delivery-printer/issues/135)
**Feature:** [Identidade de loja do PDV sob a multiloja da API](../spec.md) — issue #133
**Tipo:** bug
**Processo:** renderer
**Depende de:** (nenhuma)
**Status:** executada
**Branch:** `feat/133-store-identity-active-restaurant`, cortada de `origin/docs/133-store-identity-active-restaurant` em 2026-12-16

## Objetivo

Fazer o 401 `restaurant_link_revoked` virar um estado que o operador lê e do qual consegue sair, em vez do laço mudo entre o shell e o login que ele produz hoje.

## Contexto

- Cobre **RF-05** a **RF-07** e as **RN-04** e **RN-05** da spec.
- **O laço, reproduzido em produção em 2026-12-16.** Com a loja default da conta sem vínculo ativo, os dois ramos do `ActiveRestaurantResolverService::resolve` falham (com claim, pelo `uuid`; sem claim, pelo fallback na mesma loja default) e **toda** requisição de `/api/admin` responde 401. Daí:
  1. `apiErrorInterceptor` (`src/renderer/services/apiErrorInterceptor.ts:36-40`) vê 401 cujo `data.code` não é `'access_token.expired'` e faz `history.push('/login')`;
  2. `POST /api/admin/login` é `is_public = 1` e **funciona** — a credencial está certa;
  3. `Login.tsx:21-28` chama `me()` ao montar e navega para `/`;
  4. a requisição seguinte do shell toma 401 de novo → volta ao passo 1.

  A tela pisca, **nada é dito**, e a loja não imprime. No PDV isso é indistinguível de senha errada e não deixa rastro na tela.
- **Isto não é corrupção de dado: é caminho desenhado.** A RF-19 da [delivery-api#1598](https://github.com/sgrande-delivery/delivery-api/issues/1598) diz que desativar o vínculo da conta *"derruba a sessão na requisição seguinte"* com esse 401. Então basta alguém desvincular uma conta no painel para o PDV daquela loja entrar no laço.
- **Como distinguir, medido em `bootstrap/app.php` da API.** São dois renderizadores de 401 diferentes:

  | Caso | Corpo |
  | --- | --- |
  | Token expirado (`:146-153`) | `{ error, status_code: 401, internal_code: 'access_token_expired', code: 'access_token.expired', detail: [] }` |
  | Vínculo revogado (`:161-171`) | `{ status_code: 401, internal_code: 'restaurant_link_revoked', error: 'vínculo com a loja revogado', message, detail }` |

  **O segundo não traz `code`.** É por isso que o interceptor cai no ramo de "sessão recusada": `undefined !== 'access_token.expired'`. A distinção se faz por **`internal_code`**.
- **O tipo `ApiResponseError` do interceptor (`:8-12`) não bate com o corpo real da API:** ele declara `code`, `message` e `statusCode`; a API manda `internal_code`, `error` e `status_code`. O `code` existe mesmo (só no caso do token expirado), então a declaração atual não é falsa — é **incompleta**. Acrescente `internal_code?: string` em vez de reescrever o tipo: `message` e `code` continuam sendo lidos.
- **Repetir não resolve, e é isso que separa este 401 dos outros.** A credencial está certa e o login refaz o mesmo claim ruim, porque o claim nasce da loja default (`AdminUser::getJWTCustomClaims()`). Por isso o estado precisa de **sair**, não só de "tentar de novo" — e o `NoConnection` só oferece o segundo (`src/renderer/components/connection/NoConnection.tsx:55-60`), com retry automático a cada 12 s que aqui só marteliaria.
- **A conta de suporte não escapa:** o `bindActiveRestaurant` roda dentro do `Authenticate`, **antes** do `SUPPORT_BYPASS` do `RoutePermissionDecider`. Não existe caminho de volta pela API — é o item registrado em "Dependências de outros repos" do plan, que precisa de issue na `delivery-api`. Esta task não o conserta; ela para de escondê-lo.

## Mudanças

### 1. O estado novo na união

`src/renderer/providers/auth.tsx` (alterado), na `SessionStatus` (`:8`):

```diff
-export type SessionStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'unreachable';
+export type SessionStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'unreachable' | 'store-unlinked';
```

Valor novo na união, e não um booleano ao lado, porque o `ProtectedRoute` é uma escada exaustiva sobre ela — dois booleanos permitiriam os dois verdadeiros ao mesmo tempo e o `tsc` não cobraria nada.

O `failSession` (`:71-74`) passa a ramificar em três, e o docblock de `isSessionRefused` (`:11-18`) ganha a frase que explica o caso novo:

```ts
// 401 de vínculo revogado é 401 e não é sessão expirada: a credencial está certa, e relogar refaz o
// mesmo claim, porque ele nasce da loja default da conta. Mandar para o login produz o laço que esta
// task existe para matar (RN-04).
function isLinkRevoked(err: unknown): boolean {
  return err instanceof AxiosError && err.response?.status === 401
    && err.response.data?.internal_code === 'restaurant_link_revoked';
}
```

### 2. O interceptor para de empurrar o login

`src/renderer/services/apiErrorInterceptor.ts` (alterado), antes do ramo de `:36-40`:

```diff
+  // Vínculo revogado: rejeita sem navegar. Quem mostra o estado é o ProtectedRoute, pelo sessionStatus
+  // que a conferência de sessão resolve — empurrar /login aqui faz o shell e o login se revezarem,
+  // porque o POST /login é público e funciona (RN-04).
+  if (error.response?.data?.internal_code === 'restaurant_link_revoked') {
+    log.warn('restaurant link revoked', { error: describeError(error) });
+    return Promise.reject(error);
+  }
+
   if (error.response?.data?.code !== 'access_token.expired') {
```

> Este arquivo é **dívida conhecida** (regra da interface: *"o interceptor ainda empurra `/login` por conta própria"*). A task **não** faz a limpeza inteira — ela acrescenta o ramo que falta. Tirar o `history.push` dos outros caminhos é task própria.

### 3. A tela

`src/renderer/components/connection/StoreUnlinked.tsx` + `.module.css` (novos), no molde do `NoConnection`, dentro do `StateLayout`:

- ícone `store` ou `link_off` da união `IconName` (`src/renderer/base/Icon.tsx`) — **se o nome não estiver na união, a fonte precisa ser regerada** (`src/renderer/fonts/README.md`), e o `Icon.test.tsx` fica vermelho até lá; prefira um nome que já exista;
- título: `Esta conta não tem mais acesso a esta loja`;
- corpo, dizendo o que fazer em vez de descrever o erro: que o acesso desta conta à loja deste computador foi removido no painel, que entrar de novo com a mesma conta não resolve, e que é preciso entrar com uma conta que atenda esta loja ou pedir ao painel que o acesso seja devolvido;
- **sem retry automático** — o contrário do `NoConnection`, e pelo motivo oposto: aqui repetir não muda a resposta;
- duas ações: **"Sair"** (primária) e **"Tentar novamente"** (secundária, para o caso de o acesso ter sido devolvido enquanto a tela estava aberta).

### 4. O degrau no ProtectedRoute

`src/renderer/routes/ProtectedRoute.tsx` (alterado), entre o degrau de `unreachable` (`:22-28`) e o de `unauthenticated` (`:30-32`):

```diff
+  if (sessionStatus === 'store-unlinked') {
+    return (
+      <StateLayout>
+        <StoreUnlinked onRetry={retrySession} onLogout={logout} />
+      </StateLayout>
+    );
+  }
```

`logout` sai do `useAuth()`, que o `ProtectedRoute` já consome (`:13`).

## Testes

`src/renderer/providers/__tests__/auth.test.tsx` (alterado) — o arquivo já tem o helper `httpError(status)` (`:24-32`), que precisa passar a aceitar o corpo:

- 401 com `internal_code: 'restaurant_link_revoked'` leva a `sessionStatus === 'store-unlinked'`, e **não** a `'unauthenticated'`;
- 401 com `code: 'access_token.expired'` continua no caminho de hoje;
- 403 continua em `'unreachable'` (não regredir a RN da spec 38);
- pelo `ProtectedRoute`, `store-unlinked` renderiza a tela nova e **não** navega para `/login` — é a asserção que prende o laço.

`src/renderer/services/__tests__/apiErrorInterceptor.test.ts` (novo, se não houver): o 401 de vínculo revogado **rejeita sem chamar** `history.push`. Mockar `renderer/services/history` e afirmar `expect(history.push).not.toHaveBeenCalled()`.

`src/renderer/components/connection/__tests__/StoreUnlinked.test.tsx` (novo), no molde do `NoConnection.test.tsx`: os dois botões chamam os dois callbacks, e **não há** timer disparando retry sozinho. Asserção de classe por `styles.<chave>` nos elementos que carregam layout, nunca por substring literal (regra da interface).

## Critérios de aceitação

- [ ] 401 `restaurant_link_revoked` mostra a tela nova e **nunca** navega para `/login`
- [ ] A tela tem "Sair" e "Tentar novamente", e não tenta de novo sozinha
- [ ] Token expirado continua renovando, e 403 continua em "sem conexão"
- [ ] `npm run typecheck`, `npm test` e `npm run lint` sem erro novo
- [ ] Em `npm run dev` contra a API de **dev**: com o vínculo desativado, **reabrir** o app mostra a tela, e ela não pisca. **Corrigido em 2026-12-16:** o critério dizia "com o app aberto", e isso é a **task 06** — enquanto o status é `authenticated` nada relê a sessão, então esta task sozinha não acende a tela no meio da sessão (RF-07a)

## Implementação

Executada em 2026-12-16, na branch `feat/133-store-identity-active-restaurant`.

### Produção

- `src/renderer/providers/auth.tsx` — `'store-unlinked'` na união `SessionStatus`; `isLinkRevoked` (exige `AxiosError` + 401 + `internal_code`); `failSession` em três ramos; e o `logout` tolerante (ver abaixo).
- `src/renderer/services/apiErrorInterceptor.ts` — `internal_code?: string` **acrescido** ao `ApiResponseError`, e o ramo novo antes do "sessão recusada", que loga e rejeita sem navegar. Os dois `history.push('/login')` antigos **ficaram**: são dívida registrada na regra da interface e tirá-los é task própria.
- `src/renderer/components/connection/StoreUnlinked.tsx` + `.module.css` (novos) — sem nenhum timer, ao contrário da irmã `NoConnection` (`RETRY_SECONDS = 12`) e pelo motivo oposto.
- `src/renderer/routes/ProtectedRoute.tsx` — o degrau, entre `unreachable` e `unauthenticated`.

### Testes

`providers/__tests__/auth.test.tsx` (o `httpError` passou a aceitar o corpo), `routes/__tests__/ProtectedRoute.test.tsx`, `components/connection/__tests__/StoreUnlinked.test.tsx` (novo) e `services/__tests__/apiErrorInterceptor.test.ts` (novo). O 403 **com** o `internal_code` de revogado continua em `unreachable` — esse teste prende que a distinção exige o 401, não só o código.

### Premissa errada: o "Sair" não teria saída

O `logout()` fazia `await api.post('/logout')` sem tratamento, e **medido na `delivery-api`**: `/logout` está sob `Route::middleware('admin.jwt.auth')` (`app/Modules/Auth/routes/admin-routes.php:31-34`) → `App\Http\Middleware\Authenticate` (`bootstrap/app.php:65`), onde o `bindActiveRestaurant` roda e lança. Com o vínculo revogado, **sair também responde 401**, e a tela nasceria sem saída.

Corrigido com um `catch` **estreito**, que engole só este 401; qualquer outra falha continua rejeitando, e há teste para os dois. Verificado por mutação: alargar o `catch` derruba exatamente 1 teste. O cookie revogado fica no cliente, o que é inofensivo porque o `POST /login` o sobrescreve.

### Decisões do implementador, com o veredito do review

| Decisão | Veredito |
|---|---|
| Ícone `warning` (nem `store` nem `link_off` existem na união `IconName`), badge em `--warn-soft`/`--warn` | Certo. Os dois tokens existem nos dois temas (`app.css:34-35` e `:80-81`); contraste calculado 5,28:1 no claro e 7,54:1 no escuro, acima dos 3:1 de objeto gráfico |
| "Sair" usa `useLogout()`, não o `logout` cru que a task descrevia | A troca vale e a task estava incompleta: o hook é o mesmo caminho da `Sidebar`, e dá retorno visível por toast — com o `logout` cru, falha por 500 ou rede viraria rejeição não tratada numa tela sem saída |
| `isLinkRevoked` no provider e leitura direta do `internal_code` no interceptor | Separação de camadas, não duplicação: no interceptor o 401 já está estabelecido e `data` já é `ApiResponseError`. O que se repete é o **literal**, em dois lugares; terceiro consumidor vira constante em `src/shared/` |
| Tipo do teste por `Parameters<typeof apiErrorInterceptor>[0]` | Aceitável: não alarga a superfície pública do módulo por causa de um teste |

### Verificação

| | Antes (`312670d`) | Depois |
|---|---|---|
| `npm run typecheck` | 0 erros | 0 erros |
| `npm run lint` | 0 erros, 1 aviso | 0 erros, 1 aviso (o mesmo) |
| `npm test` | 96 arquivos / 1341 testes | **98 arquivos / 1356 testes** |

Mutações refeitas pelo review, uma a uma com a suíte inteira: ramo do interceptor → 1 vermelho; degrau do `ProtectedRoute` → 4 (e `tsc` **ainda 0**, o que derrubou a afirmação do plan); literal do `isLinkRevoked` → 5; `try/catch` do `logout` removido → 2; `catch` alargado → 1; `.badge` renomeado no CSS → 1. **Cada ramo cai sozinho** — não há o buraco da task 01.

### Pendências que esta task deixou registradas

- **RF-07a → task 06.** O estado não acende no meio da sessão; é o item acima.
- **RN-05 pela metade.** "Sair limpa também a escolha de loja" só é cumprível quando a preferência existir (task 03), e a limpeza terá de cobrir **os dois** caminhos do `logout`, inclusive o do 401 engolido.
- **A moldura de tela de estado está no limiar de virar primitivo** (`StoreUnlinked` copia `NoConnection`, e o `ErrorBoundary` tem a terceira variação do badge). A task 04 acrescenta a quarta. Candidata a task própria — não se extrai de carona.

**Não verificado:** `npm run dev` contra a API de dev, e o visual nos dois temas em Electron real.
