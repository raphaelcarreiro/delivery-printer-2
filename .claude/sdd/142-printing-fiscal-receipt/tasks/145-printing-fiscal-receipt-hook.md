# 145 — O cupom chega, é buscado e enfileirado

**Issue:** [#145](https://github.com/sgrande-delivery/delivery-printer/issues/145)
**Feature:** [Imprimir o cupom fiscal (NFC-e) no PDV](../spec.md) — issue #142
**Tipo:** feature
**Processo:** renderer
**Depende de:** 01 (#143), 02 (#144)
**Status:** executada
**Branch:** `feat/142-printing-fiscal-receipt`, cortada de `origin/master` em 2026-12-18

## Objetivo

Fazer o cupom fiscal sair no papel: escutar `print_nfce_receipt`, buscar o HTML na `delivery-api` e entregar à
fila durável. **É esta a task que fecha a frente ponta a ponta.**

## Contexto

- Cobre **RF-04**, **RF-05**, **RF-06** e **RF-09**.
- **O molde é o `usePrintingBoard`** (`src/renderer/hooks/usePrintingBoard.ts`), e a semelhança é quase total:
  busca por `api.get<ReceiptResponse[]>`, `enqueueReceipts` com `source: 'event'`, aviso por
  `buildPrintFailureNotice` + `useMessaging` + `window.electron.notification`, `handleOpen` guardado num `ref`
  porque muda de identidade quando o snackbar abre, e `off` de cada evento no cleanup.
- **O payload do evento, medido no `delivery-socket-api`:**

  ```json
  { "receipt_id": "<uuid char(36)>", "type": "nfce", "sequence": 1234, "restaurant_id": 148, "restaurant_uuid": "<uuid>" }
  ```

  O app usa **só o `receipt_id`**, na URL. O `sequence` serve ao rótulo do aviso (ver abaixo); `type` não é lido
  (decisão no plan: a API só publica `nfce` por este caminho, porque série SAT lança antes de publicar).
- **A resposta é a mesma forma dos outros documentos:** `[{content, copies, device_name}]`. Na prática a API
  devolve sempre **um** item, com `copies: 1` e `device_name: null` fixos, mas o app trata como lista — é o que
  o `enqueueReceipts` já faz, e é o que mantém este hook igual aos irmãos.
- **Sem `orderUuid`**, como os documentos de mesa (`usePrintingBoard:57-59`): não há `PATCH /printed` de cupom
  nem varredura que o recupere, então não há o que deduplicar. **Dois eventos são dois cupons** — o segundo é
  alguém apertando "Imprimir" de novo no painel, e engolir o segundo esconderia a reimpressão que o operador
  pediu.
- **O rótulo do aviso.** Os irmãos de mesa montam rótulo com o número da mesa quando ele vem, porque "mesa
  undefined" é pior que "o comprovante da mesa". Aqui o `sequence` é o número do cupom e **sempre** vem no
  payload (a API o monta de `$receipt->sequence`), mas nada o valida — então use o mesmo cuidado:
  `o cupom fiscal 1234` quando houver número, `o cupom fiscal` quando não.
- **O aviso é de falha de busca, não de permissão** — esta task entrega o caminho feliz e o aviso genérico; é a
  task 04 que separa 403 e 422. Fazer as duas juntas esconderia qual mudança produziu qual texto.
- **Montagem no `AppShell`** (RN-08), ao lado de `usePrintingOrder()` e `usePrintingBoard()`
  (`src/renderer/components/layout/AppShell.tsx:25-29`): o comentário de lá diz que eles vivem acima das rotas
  "so that navigating never unmounts them". Montar na tela erraria por navegação.

## Mudanças

### 1. O tipo do payload

`src/renderer/types/receiptPrint.ts` (novo): `FiscalReceiptPrintRequest` com `receipt_id: string` e
`sequence?: number`. Opcional o que a API promete mas nada valida — é a regra de tipagem desta base para
resposta de terceiro (`CLAUDE.md`, "Tipagem": `api.get<T>` é afirmação, não prova).

### 2. O hook

`src/renderer/hooks/usePrintingReceipt.ts` (novo), no molde do `usePrintingBoard`:

- `useReceiptSocket()` para o socket;
- `print(request)` em `useCallback`: `api.get<ReceiptResponse[]>(\`receipts/${request.receipt_id}/print-content\`)`,
  depois `enqueueReceipts(response.data, { kind: 'fiscal-receipt', source: 'event', label })`;
- a variável `reason` começa em `SERVER_FETCH_REASON` e vira o motivo de fila **depois** da busca, como nos
  irmãos — é o que faz o aviso dizer em qual das duas etapas falhou;
- `useEffect` com `socket?.on('print_nfce_receipt', …)` e `socket?.off('print_nfce_receipt')` no cleanup.

### 3. A montagem

`src/renderer/components/layout/AppShell.tsx` (alterado): `usePrintingReceipt();` junto dos outros dois.

## Testes

`src/renderer/hooks/__tests__/usePrintingReceipt.test.ts` (novo):

- evento chega → busca `receipts/<id>/print-content` **uma vez** e enfileira com `kind: 'fiscal-receipt'`,
  `source: 'event'` e **sem** `orderUuid`;
- a resposta é repassada **inteira** à fila (lista com mais de um item vira mais de um trabalho), para o
  contrato não depender de a API devolver sempre um;
- dois eventos do mesmo cupom → **dois** enfileiramentos (RN-02);
- falha na busca → um aviso na tela, uma notificação do sistema, um `log.error` com o id, e **nada** enfileirado;
- falha ao enfileirar → o aviso diz que falhou a fila, não a busca;
- desmontar → `off` do evento (contagem de listeners do socket, não ausência de warning do React: o React
  18.3.1 não avisa mais sobre `setState` após desmontar, e um teste que dependa disso passa sem a proteção —
  aprendizado da spec 133).

`src/renderer/components/layout/__tests__/shellSockets.test.tsx` (alterado): o shell monta **quatro** hooks de
socket.

**Mutação que prova a rede:** remover `usePrintingReceipt()` do `AppShell`; trocar o nome do evento; remover o
`off` do cleanup. Cada um tem de derrubar pelo menos um teste.

## Critérios de aceitação

- [ ] `print_nfce_receipt` na sala da loja faz o cupom ser buscado e enfileirado uma vez, e o papel sai.
- [ ] A resposta inteira vai à fila numa chamada, um trabalho por entrada.
- [ ] Dois eventos do mesmo cupom produzem dois cupons.
- [ ] Falha de busca e falha de fila produzem avisos diferentes, e nenhuma enfileira pela metade.
- [ ] Navegar entre telas não desmonta o listener; sair do shell desmonta.
- [ ] `npm run typecheck`, `npm run lint` e `npm test` verdes.

## Implementação

**Caminho até a funcionalidade:** não há tela nova. O `AppShell` monta o `usePrintingReceipt` (RN-08), e um
`print_nfce_receipt` na sala da loja busca `receipts/{receipt_id}/print-content` e enfileira o cupom, que aparece
como **"Cupom fiscal"** na Fila, no Histórico e na linha "Último comprovante" do Painel. Na falha, o aviso sai pelo
toast e pela notificação do sistema. **É esta task que faz o papel sair.**

**Arquivos (implementação):**

- `src/renderer/types/receiptPrint.ts` (novo): `FiscalReceiptPrintRequest` com `receipt_id: string` e
  `sequence?: number`. O comentário do topo registra o payload inteiro do `ReceiptGateway` e diz por que só dois
  campos são declarados: o `sequence` é prometido e nada o valida (por isso opcional), e o `type` não é lido porque
  a API só publica `nfce` por este caminho.
- `src/renderer/hooks/usePrintingReceipt.ts` (novo), no molde do `usePrintingBoard`: chama `useReceiptSocket()`
  **por dentro** (único leitor do `receiptStore`, porque o `disconnect()` do cleanup não tem contagem de
  referência), busca, chama `enqueueReceipts(response.data, { kind: 'fiscal-receipt', source: 'event', label })`
  **sem `orderUuid`**, e tem `socket?.off('print_nfce_receipt')` no cleanup com o efeito dependendo de `socket`.
  A variável `reason` começa em `SERVER_FETCH_REASON` e vira o motivo de fila depois da busca — é o que faz o aviso
  dizer em qual das duas etapas falhou.
- `src/renderer/components/layout/AppShell.tsx`: `usePrintingReceipt();` junto dos outros dois. O `AppShell`
  **não** chama `useReceiptSocket()` — dois leitores e o desmonte de um derrubaria o socket do outro.

**Testes** (`src/renderer/hooks/__tests__/usePrintingReceipt.test.ts`, novo, 10 casos — 7 da implementação e 3 do
test-writer, derivados das RN):

- busca uma vez e enfileira com `kind`, `source` e **sem** `orderUuid`; rótulo sem número quando não vem
  `sequence`; a resposta inteira vira um trabalho por entrada; dois eventos do mesmo cupom dão dois
  enfileiramentos; falha de busca avisa uma vez e não enfileira; falha de fila diz fila; o `off` no desmonte,
  **contado por listeners do socket** (nunca por ausência de warning do React — ele não avisa mais, e um teste
  assim passa sem a proteção);
- **RN-02, eventos concorrentes:** dois eventos com a primeira busca ainda pendente dão **duas** buscas e **dois**
  enfileiramentos. É o que prende a diferença deliberada para o `usePrintingOrder`, que junta buscas em voo por um
  `Map` de `uuid:layout` (spec 126) — este hook **não** junta, de propósito;
- **RN-06:** `content`, `copies` e `device_name` chegam à fila **como vieram**, inclusive `null`. O caso antigo só
  usava `copies: 1`, então um `copies` fixo em 1 passava por ele — buraco real, fechado;
- **RN-09:** montar e re-renderizar não produz busca nenhuma. Limite honesto: que o hook não ouça `connect` é
  garantido por leitura do código, porque o `useReceiptSocket` está mockado.
- `components/layout/__tests__/shellSockets.test.tsx`: as três listas de namespace (`:88`, `:105`, `:113`) ganharam
  `'receipt'`, senão a posse pelo shell ficava não provada para o quarto namespace.
- **Sete arquivos de teste ganharam `vi.mock('renderer/hooks/usePrintingReceipt')`** — são exatamente os mesmos que
  já mockavam o `usePrintingBoard` e o `usePrintingOrder`, uma linha cada. O review recusou a alternativa de um
  helper global: `vi.mock` é içado e exige caminho literal no próprio arquivo, e mockar hook de impressão no
  `setup.ts` esconderia o hook real de quem o exercita.

**Mutação (verificada):** tirar o `usePrintingReceipt()` do `AppShell` derruba 2 testes do `shellSockets.test.tsx`;
trocar o nome do evento derruba 7 casos; tirar o `off` do cleanup derruba exatamente o caso da remontagem; juntar
buscas em voo por um `Set` de `receipt_id` derruba o caso dos eventos concorrentes; `copies` fixo em 1 e
`device_name ?? 'Padrao'` derrubam o caso da RN-06.

**Contrato conferido nos dois repos vizinhos** (não só na spec), pelo review: o evento
(`PRINT_NFCE_RECEIPT: 'print_nfce_receipt'`) e o namespace na `origin/master` do `delivery-socket-api`; o payload
(`PrintReceiptUseCase.php:41-51`), a rota (`admin-routes.php:58`) e a forma da resposta
(`GetFiscalReceiptPrintContentUseCase.php:50`, com `copies => 1` e `device_name => null` fixos) na `origin/master`
da `delivery-api`.

**Verificação:** `npm run typecheck` 0 · lint 0 erros e 1 aviso (o de base) · `npm test` 110 arquivos e 1473 testes
verdes (eram 107/1457 antes da spec). **Papel saindo de verdade não foi verificado** — é `npm run dev` contra a API
de dev com um cupom autorizado, e só o dev pode fazer.
