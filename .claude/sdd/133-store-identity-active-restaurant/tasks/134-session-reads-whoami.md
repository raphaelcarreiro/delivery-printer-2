# 134 — A sessão passa a ler o whoami, e as lojas da conta entram no provider

**Issue:** [#134](https://github.com/sgrande-delivery/delivery-printer/issues/134)
**Feature:** [Identidade de loja do PDV sob a multiloja da API](../spec.md) — issue #133
**Tipo:** feature
**Processo:** renderer
**Depende de:** (nenhuma)
**Status:** executada
**Branch:** `feat/133-store-identity-active-restaurant`, cortada de `origin/docs/133-store-identity-active-restaurant` em 2026-12-16

## Objetivo

Trocar a rota de conferência de sessão de `GET /users/me` para `GET /whoami`, e guardar no provider a lista de lojas da conta que o `whoami` já devolve. É a task que **conserta um defeito vivo**: hoje a sessão depende de uma permissão de gestão de equipe que um PDV não tem motivo para ter, e a conta que não a tem fica em "sem conexão ao servidor" ao reabrir o app.

## Contexto

- Cobre **RF-01** a **RF-04** e a **RN-03** da spec.
- **O defeito, medido em produção em 2026-12-16** (tabela `routes` do banco): `GET /users/me` casa com `admin.admin-user.show-admin-user` (`GET api/admin/users/{id}`, sem `whereNumber`; o `'me'` vira `$id` e o `ShowAdminUserUseCase` o trata). Essa rota é `is_public = 0` e está vinculada a `team.user.view` e `team.role.view`. O gate (`EnforceRoutePermission`) é anexado a **toda** rota nomeada de `api/admin`, *fail-closed*. **53 contas ativas** com `rule = admin-admin` estão em perfis sem nenhuma das duas chaves.
- **Por que o sintoma é "sem conexão" e não "sem permissão":** o `isSessionRefused` (`src/renderer/providers/auth.tsx:20-26`) é 401 estrito de propósito (RN da spec 38), então o 403 cai em `unreachable`, que é a tela do `NoConnection`. O login não quebra porque o `login()` (`:92-105`) marca a sessão com a resposta do próprio `POST /login`, **sem** passar pela conferência. O ciclo é: funciona depois do login → quebra ao reabrir → "conserta" quando o token expira.
- **O `whoami` é `is_public = 1`** e devolve um superconjunto: o mesmo usuário e `restaurant` — com `printer_settings`, e ainda `configs` e `payment_gateway`, que o `/users/me` **não** anexa (`WhoamiUseCase::loadRestaurantRelations` contra `ShowAdminUserUseCase::withRelations`) — mais `permissions[]` e `restaurants[]`.
- **A forma do corpo**, do `WhoamiController::index`: `{ ...usuário, restaurant: {...}, restaurants: [...], permissions: [...] }`. Cada item de `restaurants` vem do `AccountRestaurantPresenter`: `uuid`, `name`, `alias`, `image`, `rule`, `profile` (`{id, name}` ou `null`), `is_active_view`, `is_root`.
- **Esta task não usa a lista para nada ainda** — ela só a traz e a expõe. Quem a consome são as tasks 04 e 05. Isso é de propósito: a task que conserta o 403 não deve esperar a UI de escolha, porque é ela que paga o parque inteiro.
- **`restaurant.configs` já é declarado no tipo e nunca chegava.** `Restaurant` (`src/renderer/types/restaurant.ts:26-45`) declara `configs: RestaurantConfigs`, mas o `/users/me` não anexa `configs` — o campo é `undefined` em runtime desde sempre. Com o `whoami` ele passa a chegar de verdade. **Nenhum consumidor existe** (`grep -rn "\.configs" src/` só acha a declaração), então não há o que ajustar; não transforme isso em limpeza (CLAUDE.md).

## Mudanças

### 1. O tipo do item da lista

`src/renderer/types/accountRestaurant.ts` (novo):

```ts
// Uma loja da conta, como o GET /whoami a devolve em `restaurants[]` (AccountRestaurantPresenter da
// delivery-api). Vínculo inativo e loja inativa não entram na lista, então o que chega aqui é sempre
// uma loja que a conta pode atender.
export interface AccountRestaurant {
  uuid: string;
  name: string;
  // Pode vir nulo: nem toda loja tem apelido cadastrado.
  alias: string | null;
  // A API devolve a URL da imagem, ou null. O app não busca imagem da internet (RN-01 da interface),
  // então o campo é carregado e não exibido.
  image: string | null;
  rule: string;
  // Nulo é o caso previsto do vínculo de suporte, que a delivery-api cria sem perfil (RN-23 da #1598).
  profile: { id: string; name: string } | null;
  // Qual das lojas é a visão ativa da sessão que respondeu.
  is_active_view: boolean;
  is_root: boolean;
}
```

### 2. A rota, nos dois pontos

`src/renderer/providers/auth.tsx` (alterado), em `requestSession` (`:76-81`) e em `me` (`:129-135`):

```diff
   const requestSession = useCallback((): void => {
     api
-      .get('/users/me')
+      .get('/whoami')
       .then(response => applySession(response.data))
       .catch(failSession);
   }, [applySession, failSession]);
```

```diff
   const me = useCallback(async () => {
-    const response = await api.get('/users/me');
+    const response = await api.get('/whoami');
```

Acrescentar, sobre a declaração de `requestSession`, o comentário que carrega o porquê — é o tipo de coisa que o código não diz e que um "simplifica para `/users/me`" desfaria:

```ts
// O whoami, e não o /users/me: aquele casa com GET api/admin/users/{id}, que é rota com permissão
// (team.user.view / team.role.view) e responde 403 para perfil de garçom ou caixa — e 403 aqui vira
// "sem conexão", porque isSessionRefused é 401 estrito. O whoami é público para admin autenticado e
// devolve um superconjunto, com as lojas da conta (RN-03).
```

### 3. A lista no provider

Ainda em `auth.tsx`:

- o estado, ao lado de `restaurant` (`:63`), no mesmo `applySession` que já junta os dois:

```diff
   const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
+  // As lojas que esta conta pode atender. Vazia enquanto a sessão não resolveu, e com um item só para
+  // 301 das 302 contas do parque — a escolha de loja existe para o resto.
+  const [restaurants, setRestaurants] = useState<AccountRestaurant[]>([]);
```

- `applySession` (`:65-69`) passa a receber e guardar a lista:

```diff
-  const applySession = useCallback((data: User & { restaurant: Restaurant }): void => {
+  const applySession = useCallback((data: User & { restaurant: Restaurant; restaurants?: AccountRestaurant[] }): void => {
     setRestaurant(data.restaurant);
+    // Opcional no tipo porque a resposta não é validada (CLAUDE.md): o que chega é afirmação, não prova.
+    setRestaurants(data.restaurants ?? []);
     setUser(data);
     setSessionStatus('authenticated');
   }, []);
```

- o `logout` (`:120-125`) limpa a lista junto do resto;
- a interface `AuthContextData` (`:26-39`) ganha `restaurants: AccountRestaurant[]`, e o `value` do `useMemo` (`:147-174`) ganha o campo **e** a dependência. O `useMemo` é obrigatório aqui (regra da interface): sem a dependência, a lista chega desatualizada ao consumidor.

> O `login` (`:92-105`) **não** muda: ele continua marcando a sessão com `response.data.data`, que é o corpo do `POST /login` e não tem `restaurants`. Quem traz a lista depois do login é a conferência — e é por isso que a task 04 depende desta.

### 4. O terceiro ponto, achado na execução

`src/renderer/services/printerSettings.ts` (alterado). **A task foi escrita dizendo "os dois pontos" e estava errada:** `fetchPrinterSettings` (`:65`) também chamava `GET /users/me`, e é ela que a tela de Configurações de impressão chama ao montar (`PrinterSettings.tsx:30`, o `revalidate`). Tinha exatamente o mesmo defeito de 403, no caminho em que ele é mais caro — a tela cai no cartão "Não foi possível ler as configurações de impressão", que culpa o cadastro do restaurante por um erro de permissão.

Ela lê `response.data.restaurant.printer_settings`, e o `whoami` anexa `printer_settings` (`WhoamiUseCase::loadRestaurantRelations`), então a troca é segura — conferido no código da `delivery-api`, não deduzido da spec.

O critério `grep -rn "users/me" src/` vazio é o que apanhou isto, e é por isso que ele vale mais que a contagem de pontos no corpo da task. Ele continua achando **uma** ocorrência, no comentário de `auth.tsx:86`, que é o texto que esta task mandou escrever: nenhuma chamada sobrou.

`src/renderer/components/printers/Printers.tsx`: um comentário que citava a rota antiga.

## Testes

`src/renderer/providers/__tests__/auth.test.tsx` (alterado). O arquivo já mocka `renderer/services/api` com `{ get, post }` (`:10-12`) e tem o helper `sessionBody()` (`:34-36`):

- **a rota chamada é o `whoami`**: depois que a sessão resolve, `expect(http.get).toHaveBeenCalledWith('/whoami')`. Verificar por mutação que o teste falha se a rota voltar a `/users/me` — é a asserção que prende esta task inteira;
- **a lista chega ao contexto**: `sessionBody()` com `restaurants: [...]` de dois itens, e `auth.current.restaurants` com os dois;
- **resposta sem `restaurants`** (a API antiga, ou um corpo truncado) resolve a sessão com lista vazia e **não** derruba para `unreachable`;
- **o `logout` esvazia a lista**;
- os testes que hoje afirmam `'/users/me'` são atualizados — não duplicados.

## Critérios de aceitação

- [ ] `grep -rn "users/me" src/` não devolve nada
- [ ] A sessão resolve pelo `whoami`, e `useAuth().restaurants` traz as lojas da conta
- [ ] Corpo sem `restaurants` resolve a sessão com lista vazia, sem cair em `unreachable`
- [ ] `npm run typecheck` e `npm test` passam; `npm run lint` continua com 0 erros e 1 aviso
- [ ] Em `npm run dev` contra a API de **dev**, logar e reabrir o app mantém o shell aberto

## Implementação

Executada em 2026-12-16, na branch `feat/133-store-identity-active-restaurant`.

### Produção

- `src/renderer/types/accountRestaurant.ts` (novo) — o tipo `AccountRestaurant`. Conferido campo a campo contra `AccountRestaurantPresenter` + `AccountRestaurantOutput` da `delivery-api`; o `profile.id` é `string` porque `admin_user_profile_id` é coluna uuid (`foreignUuid`, migration `2026_11_17_100000_create_table_admin_user_restaurants.php:14`).
- `src/renderer/providers/auth.tsx` — `requestSession` e `me` passaram a `GET /whoami`, com o comentário do porquê; estado `restaurants`, preenchido no `applySession` com `data.restaurants ?? []`; `logout` limpa a lista; `AuthContextData` e o `value` do `useMemo` ganharam o campo **e** a dependência. O `login()` não mudou — e é essa a parte que a RF-04 corrigiu depois (ver abaixo).
- `src/renderer/services/printerSettings.ts` — o terceiro ponto (seção 4).
- `src/renderer/components/printers/Printers.tsx` — um comentário.

### Testes

- `src/renderer/providers/__tests__/auth.test.tsx` — os dois testes que afirmavam `/users/me` atualizados; dois novos (a lista de dois itens chega ao contexto; corpo sem `restaurants` resolve `authenticated` com `[]`); o de logout confere que a lista esvazia; helper `accountRestaurant(...)` **tipado** como `AccountRestaurant`, para o `tsc` provar que o mock honra o contrato.
- `src/renderer/components/printer-settings/__tests__/PrinterSettings.test.tsx` — asserção de rota atualizada.
- **Acrescentado no review:** `toHaveBeenNthCalledWith(2, '/whoami')` no teste do `me()`. Sem ele, mutar **só** o `me()` de volta para `/users/me` passava a suíte inteira. Virou aprendizado no plan.

### Verificação

| | Antes | Depois |
|---|---|---|
| `npm run typecheck` | 0 erros | 0 erros |
| `npm run lint` | 0 erros, 1 aviso | 0 erros, 1 aviso (o mesmo, `Login.tsx:22`) |
| `npm test` | 96 arquivos / 1339 testes | 96 arquivos / **1341** testes |

Mutações conferidas por mim: `requestSession` → `/users/me` derruba 2 testes; `fetchPrinterSettings` → 1; `me()` → 1 (depois da correção do review). O arquivo mutado foi restaurado e o md5 confere.

`grep -rn "users/me" src/` devolve **uma** ocorrência: o comentário de `auth.tsx:86`, que esta task mandou escrever. Nenhuma chamada sobrou.

**Não verificado:** `npm run dev` contra a API de dev — logar e reabrir com conta cujo perfil não tem `team.user.view`/`team.role.view`, que é o defeito que esta task conserta. jsdom não alcança.

### O que esta task mudou na spec

O review mediu que **não existe conferência de sessão depois do login**, que era a premissa desta task e do desenho da task 04. Virou a **RF-04/RF-04a** da spec e dois aprendizados no plan, e o conserto ficou na task 04, onde a lista é consumida. Esta task continua coerente sozinha: no caminho de abertura do app a lista chega, e nada a consome ainda.
