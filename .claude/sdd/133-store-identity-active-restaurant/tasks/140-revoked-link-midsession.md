# 140 — O vínculo revogado acende a tela durante a sessão, não só ao reabrir o app

**Issue:** [#140](https://github.com/sgrande-delivery/delivery-printer/issues/140)
**Feature:** [Identidade de loja do PDV sob a multiloja da API](../spec.md) — issue #133
**Tipo:** bug
**Processo:** renderer
**Depende de:** [#135](https://github.com/sgrande-delivery/delivery-printer/issues/135) (executada)
**Status:** executada
**Branch:** `feat/133-store-identity-active-restaurant`, cortada de `origin/docs/133-store-identity-active-restaurant` em 2026-12-16

## Objetivo

Fazer um 401 `restaurant_link_revoked`, vindo de **qualquer** requisição, levar o provider ao `store-unlinked` na hora — em vez de o estado só aparecer quando o app for reaberto.

## Contexto

- Cobre a **RF-07a**, acrescentada à spec em 2026-12-16. Esta task **nasceu de um achado do review da task 02**, não do desenho original.
- **A lacuna, medida.** Nada relê a sessão enquanto o `sessionStatus` é `authenticated`:
  - `requestSession` só roda no `useEffect` de montagem do provider (`src/renderer/providers/auth.tsx:116-118`);
  - `me()` só é chamado pelo `Login.tsx:25`, ao montar;
  - `retrySession` só pelas telas de estado (`ProtectedRoute`).
- **O que acontece hoje, com o app aberto no balcão e o vínculo revogado no painel:** o pedido chega pelo socket, o fetch do HTML de impressão toma 401, o interceptor (corretamente, desde a task 02) rejeita sem navegar, e o `usePrintingOrder` registra em `log.error`. **Nada imprime e nada é dito.** O shell segue montado e o `printer_ping` segue indo, então o painel continua vendo a impressora como online — pior ainda: ele mostra a loja como atendida enquanto nada sai.
- **Por que não dá para esperar o reabrir.** O app vive na bandeja, e fechar pela janela (X) só esconde: é a mesma razão por que atualização demora dias a chegar ao PDV. "Aparece ao reabrir" pode ser semana que vem.
- A task 02 **não errou**: ela prescreveu o comentário *"Quem mostra o estado é o ProtectedRoute, pelo `sessionStatus` que a conferência de sessão resolve"*, que já assumia este desenho. A lacuna era entre a RF-07 da spec e as "Mudanças" daquela task.

## Mudanças

### 1. O literal vira constante compartilhada

`src/shared/` (arquivo novo, ou a casa que já existir lá). Hoje `'restaurant_link_revoked'` aparece em **dois** lugares — `providers/auth.tsx` (no `isLinkRevoked`) e `services/apiErrorInterceptor.ts` (no ramo novo). Esta task traz o terceiro consumidor, e o review da task 02 registrou exatamente esse gatilho: *"se nascer um terceiro consumidor, o literal vira constante em `src/shared/`"*.

`src/shared/` é o lugar certo porque está no `include` dos **dois** tsconfigs (CLAUDE.md), e porque não arrasta nada de Node.

### 2. O interceptor sinaliza, sem conhecer o provider

`src/renderer/services/apiErrorInterceptor.ts` (alterado). O ramo que a task 02 criou passa a avisar quem se registrou, antes de rejeitar.

**O serviço não pode importar o provider** — seria ciclo, e colocaria React dentro de um módulo de borda. Uma assinatura: o módulo exporta algo como `onStoreLinkRevoked(listener)` que devolve a função de remoção, e o ramo o dispara.

A forma exata é sua; o que a task exige é: **o `apiErrorInterceptor` não importa nada de `providers/`**, e quem se registra tem como se desregistrar.

### 3. O provider ouve

`src/renderer/providers/auth.tsx` (alterado). Um `useEffect` que se inscreve na montagem e **remove no cleanup** — a armadilha clássica desta base é o listener sem `off`, e aqui ela vale igual, mesmo não sendo socket.

Ao receber o aviso, o provider vai a `store-unlinked`. Dois cuidados:

- **Idempotência.** Várias requisições em voo tomam 401 ao mesmo tempo (o PDV dispara socket + HTTP em paralelo), então o aviso chega **n vezes**. Ir ao mesmo estado n vezes não pode produzir n renders nem n efeitos.
- **Não sobrescrever um estado mais específico.** Avaliar o que acontece se o aviso chegar enquanto o status é `loading` ou já é `unauthenticated` — ir a `store-unlinked` a partir de `unauthenticated` devolveria uma tela ao operador que acabou de sair.

## Testes

`src/renderer/providers/__tests__/auth.test.tsx` (alterado):

- com a sessão `authenticated`, o aviso de vínculo revogado leva a `store-unlinked`;
- o aviso chegando **duas vezes** não muda o resultado nem dispara efeito duplicado (idempotência);
- desmontar o provider **remove** a inscrição. **Corrigido em 2026-12-16:** a redação original mandava afirmar que "avisar depois do unmount não chama `setState`, sem o cleanup o React acusa" — e isso foi **medido como falso**: o React 18.3.1 não acusa mais, e esse teste passa com o cleanup removido. O que se observa é a **contagem de inscrições ativas**.

`src/renderer/services/__tests__/apiErrorInterceptor.test.ts` (alterado): o 401 revogado **chama o listener registrado** e continua rejeitando sem `history.push`. Listener registrado e depois removido **não** é chamado.

Um teste de ponta a ponta, no molde dos que a task 02 deixou: com o shell montado, um 401 revogado numa requisição qualquer troca a tela para o `StoreUnlinked`.

## Critérios de aceitação

- [ ] Com o app autenticado e o shell montado, 401 `restaurant_link_revoked` em **qualquer** requisição acende o `StoreUnlinked` sem recarregar o app
- [ ] O `apiErrorInterceptor` **não** importa nada de `providers/` (conferir por `grep`)
- [ ] A inscrição é removida no cleanup, e há teste que cai sem isso
- [ ] Aviso repetido é idempotente
- [ ] O literal `'restaurant_link_revoked'` existe em **um** lugar
- [ ] `npm run typecheck`, `npm test` e `npm run lint` sem erro novo

## Implementação

Executada em 2026-12-16, na branch `feat/133-store-identity-active-restaurant`.

### Produção

- `src/shared/restaurantLink.ts` (novo) — `RESTAURANT_LINK_REVOKED`. Conferido: o literal não aparece mais em código de produção, só aqui. Conferido também que o arquivo entra nos **dois** programas de typecheck (`tsc --listFiles` nos dois tsconfigs).
- `src/renderer/services/apiErrorInterceptor.ts` — exporta `onStoreLinkRevoked(listener): () => void`; o ramo da task 02 avisa os inscritos e segue rejeitando sem navegar. **Não importa nada de `providers/`** (conferido: `axios`, `shared/describeError`, `shared/restaurantLink`, `./refreshTokenRequest`, `./api`, `./history`, `./log`).
- `src/renderer/providers/auth.tsx` — `isLinkRevoked` passa a usar a constante, e um `useEffect` se inscreve devolvendo o remover como cleanup.

### A assinatura

`onStoreLinkRevoked(listener)` devolve a função de remoção; os listeners vivem num `Set` de módulo, e o disparo itera uma cópia.

É o padrão já estabelecido nesta base — `preload.ts:50` (`onJobPrinted`), `onQueueChanged`, `onUiThemeChanged` têm todos essa forma, e o `setup.ts` já os stuba assim. As alternativas foram descartadas com motivo: emitter com `off(nome, fn)` reabre o modo de falha nº 1 daqui (exige o chamador guardar a mesma referência); `EventTarget` traria nome de evento stringly-typed; callback único seria sobrescrito em silêncio pelo segundo inscrito.

**Vazamento entre testes: medido, não existe.** O Vitest isola o registro de módulos por arquivo, e dentro do `auth.test.tsx` o `cleanup()` do `afterEach` zera o `Set` sozinho — conferido removendo o reset manual, com os 36 testes ainda passando. Sem dependência de ordem: os dois arquivos rodaram 3× com `--sequence.shuffle`, 42/42 nas três.

### O aviso em cada estado

`setSessionStatus(s => s === 'authenticated' ? 'store-unlinked' : s)`. Só `authenticated` muda:

| Estado ao receber o aviso | O que acontece | Por quê |
|---|---|---|
| `authenticated` | vai a `store-unlinked` | é o caso que a task existe para cobrir |
| `unauthenticated` | não muda | o operador acabou de sair; devolver a tela a ele seria pior que não mostrar |
| `loading` | não muda | o próprio `whoami` em voo toma o mesmo 401 e resolve pelo `failSession`; mudar aqui criaria corrida |
| `unreachable` / `store-unlinked` | não muda | já têm estado próprio, e o retry resolve |

### Testes

`providers/__tests__/auth.test.tsx` (+7, com o aviso entrando pelo `apiErrorInterceptor` **real** e um 401 de verdade) e `services/__tests__/apiErrorInterceptor.test.ts` (+3).

### Verificação

| | Antes (`6c21787`) | Depois |
|---|---|---|
| `npm run typecheck` | 0 erros | 0 erros |
| `npm run lint` | 0 erros, 1 aviso | 0 erros, 1 aviso (o mesmo) |
| `npm test` | 98 arquivos / 1356 testes | 98 arquivos / **1366 testes** |

Mutações, refeitas pelo review uma a uma: disparo do interceptor desligado → 4 vermelhos; cleanup removido → 1; guarda de estado removida → 3. **A cópia do `Set` removida → 0** — e o review mediu a semântica em Node 24: `Set.forEach` já visita todos os remanescentes quando um listener se remove, mas **inclui** o que se inscreve durante a passada. A cópia protege do segundo caso, não do primeiro; o comentário dizia o contrário e foi corrigido. A linha ficou (é barata), sem teste próprio: hoje só o provider se inscreve, de dentro de um efeito, e cobrir isso seria testar o `Set`.

### Correções do review

- O comentário da cópia do `Set`, acima.
- O comentário da idempotência, que prometia "sem render nem efeito": medido, o **dono do estado** ainda renderiza uma vez a mais antes de desistir (ressalva documentada do React); consumidor e efeito é que não.
- A fixture do teste ponta a ponta montava uma `AxiosError` à mão em 14 linhas e fechava com `as unknown as`: trocada pelo helper `httpError(401, REVOKED)` do próprio arquivo, com **um** cast e o porquê escrito em cima. Conferido que a rede não enfraqueceu — com o disparo mutado, caem os mesmos 4.

### Consequência que só olho humano fecha

Ir a `store-unlinked` desmonta o `AppShell`, e com ele os três namespaces e o `printer_ping`: o painel passa a ver a impressora **offline**, em vez de "online sem imprimir". É o que a RF-06 pede, e nenhum teste de jsdom prova — fica para a verificação manual com o vínculo revogado no banco de dev.
