# 144 — O quarto namespace de socket (`receipt`)

**Issue:** [#144](https://github.com/sgrande-delivery/delivery-printer/issues/144)
**Feature:** [Imprimir o cupom fiscal (NFC-e) no PDV](../spec.md) — issue #142
**Tipo:** feature
**Processo:** renderer
**Depende de:** 01 (#143)
**Status:** pendente
**Branch:** `feat/142-printing-fiscal-receipt`, cortada de `origin/master` em 2026-12-18

## Objetivo

Conectar o app no namespace `receipt` do `delivery-socket-api`, na sala da loja ativa, para que a task 03 tenha
um socket onde escutar.

## Contexto

- Cobre **RF-03** e a metade de conexão da **RF-05**.
- **O molde é o `/order`, e isso foi medido, não suposto.** No `delivery-socket-api` (`origin/master`):
  - `ReceiptGateway` (`src/nestjs/modules/receipt/receipt.gateway.ts`) é `extends Gateway implements OnGatewayConnection`
    e **não declara `handleConnection`** — herda o do base.
  - `OrderGateway` é idêntico nisso.
  - `BoardGateway` **sobrescreve** `handleConnection`, porque também entra em sala de sessão de mesa.

  Então copiar do `useBoardSocket` seria herdar uma exceção que este caso não tem. O `useOrderSocket`
  (`src/renderer/hooks/useOrderSocket.ts`, 25 linhas) é o molde exato.
- **O aperto de mão já está resolvido, e não há nada a fazer.** O `Gateway` base exige token — `auth['x-access-token']`
  **ou** o cookie `socket-<app>-access-token`, escolhido pelo `query.app`. O `SocketStore` deste app manda
  `withCredentials: true` e `query: { app: 'admin' }` (`src/renderer/services/socket-store.ts:45-53`), ou seja,
  usa o caminho do cookie — que é o mesmo dos três namespaces que funcionam em produção hoje. A sala sai do
  `auth['x-restaurant-uuid']`, validado como uuid e transformado em `restaurant:<uuid>` (`rooms.ts`).
- **O store nasce fora do hook** (RN-07). Foi a spec 133 que moveu os três singletons para
  `src/renderer/services/socketStores.ts`, porque a troca de loja precisa alcançá-los para desconectar — a sala
  é escolhida no aperto de mão e `connect()` tem `if (this.socket) return` (`socket-store.ts:30-32`), então sem
  `disconnect()` a troca não muda de sala. Store nascido dentro do hook ficaria de fora da troca, e o PDV
  continuaria ouvindo cupom da loja anterior.
- **Esta task não escuta evento nenhum.** Ela só conecta. É verificável sozinha, e separá-la da 03 é o que
  permite provar "entra na sala certa" sem nada imprimir.

## Mudanças

### 1. O quarto singleton

`src/renderer/services/socketStores.ts` (alterado): `export const receiptStore = new SocketStore('receipt');`
— o nome do namespace é a string crua `'receipt'`, igual a `NAMESPACES.RECEIPT` do `delivery-socket-api`. O
comentário do arquivo já explica por que eles vivem aqui; acrescentar o quarto não muda a razão.

### 2. O hook

`src/renderer/hooks/useReceiptSocket.ts` (novo), no molde do `useOrderSocket`: conecta com
`restaurant.uuid` quando há sessão, desconecta no desmonte, e devolve o snapshot por `useSyncExternalStore`.

### 3. A troca de loja alcança o quarto

`src/renderer/hooks/useStoreSwitch.ts` (alterado): `receiptStore` entra no `STORES` (`:15`), que hoje é
`[adminStore, orderStore, boardStore]`. É o que cumpre a **RF-09** — e o comentário da sequência (`:44`) diz
"the THREE stores", então o número no texto também muda.

## Testes

- `src/renderer/hooks/__tests__/receiptSocket.test.ts` (novo), no molde do teste do `/order`: conecta na sala
  da loja, não reconecta quando a sessão não mudou, e desconecta no desmonte.
- `src/renderer/hooks/__tests__/useStoreSwitch.test.ts` (alterado): a asserção de que a troca desconecta passa
  a cobrar **quatro** stores.
- **Mutação que prova a rede:** tirar `receiptStore` do `STORES` tem de derrubar o teste da troca; trocar
  `'receipt'` por outro namespace tem de derrubar o teste do hook.

## Critérios de aceitação

- [ ] Com sessão, o app conecta em `<WS_BASE_URL>/receipt` e entra na sala `restaurant:<uuid>` da loja ativa.
- [ ] Desmontar desconecta o store.
- [ ] Trocar de loja desconecta e reconecta **os quatro** namespaces.
- [ ] Há **uma** instância do store por namespace (singleton de módulo), conferido no bundle.
- [ ] `npm run typecheck`, `npm run lint` e `npm test` verdes.
