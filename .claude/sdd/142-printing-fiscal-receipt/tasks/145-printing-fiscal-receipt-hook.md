# 145 — O cupom chega, é buscado e enfileirado

**Issue:** [#145](https://github.com/sgrande-delivery/delivery-printer/issues/145)
**Feature:** [Imprimir o cupom fiscal (NFC-e) no PDV](../spec.md) — issue #142
**Tipo:** feature
**Processo:** renderer
**Depende de:** 01 (#143), 02 (#144)
**Status:** pendente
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
