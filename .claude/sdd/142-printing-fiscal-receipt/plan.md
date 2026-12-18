# Plan — Imprimir o cupom fiscal (NFC-e) no PDV

**Spec:** [spec.md](./spec.md)
**Issue da feature:** [#142](https://github.com/sgrande-delivery/delivery-printer/issues/142)
**Branch de trabalho:** `feat/142-printing-fiscal-receipt`, cortada de `origin/master` em 2026-12-18: uma por spec, com todas as tasks em sequência, um commit por task e um PR no fim

## Abordagem técnica

Tudo acontece no **renderer**. Não há canal IPC novo, não há mudança no main além do tipo que a fila valida, e
não há nada de empacotamento — exceto pela task do ícone, que troca um binário de fonte.

A frente é a **quarta cópia de um molde que já existe três vezes**. O par mais próximo é o do pedido, e não o
da mesa: medido no `delivery-socket-api`, o `ReceiptGateway` estende o `Gateway` base e **não sobrescreve
`handleConnection`** — exatamente como o `OrderGateway`; o `BoardGateway` sobrescreve, porque também entra em
sala de sessão de mesa. Então o aperto de mão e a sala do namespace `receipt` são idênticos aos do `/order`.

| Peça | Onde | O que faz pelo cupom |
|---|---|---|
| `PRINT_JOB_KINDS` | `src/shared/printQueue.ts:8-19` | o tipo novo; o main valida contra **esta** lista, não contra uma cópia |
| `RECEIPT_KINDS` | `src/renderer/helpers/receiptKind.ts:6-16` | `Record<PrintJobKind, …>`, então o `tsc` **cobra** o rótulo do tipo novo |
| `SocketStore` | `src/renderer/services/socket-store.ts:30` | `connect(uuid)` manda o uuid no `auth` do aperto de mão; `if (this.socket) return` é por que trocar de loja exige `disconnect()` |
| `socketStores.ts` | `src/renderer/services/socketStores.ts` | onde o quarto singleton nasce, ao lado de `adminStore`, `orderStore`, `boardStore` |
| `useOrderSocket` | `src/renderer/hooks/useOrderSocket.ts` | **o molde do hook de socket**, por causa do `handleConnection` idêntico |
| `usePrintingBoard` | `src/renderer/hooks/usePrintingBoard.ts` | **o molde do hook de impressão**: busca, `enqueueReceipts`, aviso e `off` no cleanup |
| `enqueueReceipts` | `src/renderer/services/printQueue.ts:18` | entrega a resposta inteira numa chamada; sem `orderUuid`, como os documentos de mesa |
| `buildPrintFailureNotice` | `src/renderer/helpers/printFailure.ts:38` | o aviso; o motivo é o parâmetro, e é aí que entram os textos da RF-07 e RF-08 |
| `AppShell` | `src/renderer/components/layout/AppShell.tsx:25-29` | o dono único dos hooks de impressão (RN-08) |
| `useStoreSwitch` | `src/renderer/hooks/useStoreSwitch.ts` | desconecta os stores na troca de loja; o quarto entra na lista (RF-09) |

### O contrato, medido nos dois repos vizinhos

**Socket** — `delivery-socket-api`, `origin/master`. `ReceiptGateway::print` roteia por `payload.type`: `nfce`
emite `print_nfce_receipt`, o resto emite `print_sat_receipt`. Namespace `receipt`
(`NAMESPACES.RECEIPT`), sala `restaurant:<uuid>` (`restaurantRoom`). O payload **não carrega o documento**:

```json
{
  "receipt_id": "<uuid do cupom, char(36)>",
  "type": "nfce",
  "sequence": 1234,
  "restaurant_id": 148,
  "restaurant_uuid": "<uuid da loja>"
}
```

**HTTP** — `delivery-api`, `origin/master`, `app/Modules/Receipt/routes/admin-routes.php:58`:

| Método | Path | Response |
|---|---|---|
| `GET` | `/api/admin/receipts/{id}/print-content` | `200` `[{content: string, copies: int, device_name: string\|null}]` |

Na prática a API devolve **sempre um item**, com `copies: 1` e `device_name: null` fixos
(`GetFiscalReceiptPrintContentUseCase::execute`). O app não depende disso: trata a resposta como lista, como
faz com o pedido, que pode trazer uma via por impressora.

Erros que esta spec traduz:

| Status | `internal_code` | Quando |
|---|---|---|
| `403` | — | a conta não tem nenhuma das 7 chaves `fiscal.*` (51 contas ativas) |
| `404` | — | id inexistente, cupom de outra loja, ou XML autorizado ausente no bucket |
| `400` | — | histórico corrente não é `authorized` |
| `422` | `fiscal_document_model_not_supported` | série SAT |
| `422` | `fiscal_document_xml_unreadable` | XML presente e ilegível |

O `internal_code` já é lido pelo `ApiResponseError` (`src/renderer/services/apiErrorInterceptor.ts`, campo
acrescentado pela spec 133) — então distinguir os dois 422 não exige tipo novo.

## Decisões arquiteturais

- **O molde é o `/order`, não o `/board`.** Vem da medição do `handleConnection`: o `ReceiptGateway` herda o do
  `Gateway` base, igual ao `OrderGateway`. Copiar do `useBoardSocket` funcionaria, mas o `BoardGateway`
  sobrescreve o handshake, e copiar do caso que tem exceção é como se herda exceção que não se precisa.
- **O tipo e o ícone são tasks separadas** (decisão pendente 1 da spec). A união de `IconName` é a **mesma
  lista** do recorte da fonte embarcada, e ícone que não está no recorte não renderiza — o `fonts/README.md`
  chama isso de "a armadilha". Então o cupom nasce com um ícone que já existe e ganha o próprio depois: erro de
  recorte de fonte atrasaria o papel, que é o que a frente existe para entregar.
- **Sem `orderUuid` no enfileiramento**, como os documentos de mesa. Não há `PATCH /printed` de cupom nem
  varredura que o recupere, então não há o que deduplicar — e a dedupe por pedido + tipo pediria um pedido que
  o cupom pode não ter (cupom nasce de pedido **ou** de sessão de mesa).
- **Os textos de falha moram no `printFailure.ts`**, junto de `SERVER_FETCH_REASON`, e não soltos no hook. É lá
  que o vocabulário de falha desta base está centralizado, e é o arquivo que o review olha quando pergunta "o
  operador consegue agir com isso?".
- **O hook não lê `type` do payload para decidir.** A API só publica `nfce` por este caminho (SAT lança antes), e
  o namespace já separou o evento. Ramificar por `type` dentro do hook criaria um ramo que nenhum teste de
  produção exercita.

## Tasks

| # | Task | Issue | Arquivo | Depende de | Status |
|---|------|-------|---------|------------|--------|
| 01 | O tipo do cupom fiscal na fila e nos rótulos | [#143](https://github.com/sgrande-delivery/delivery-printer/issues/143) | [143-fiscal-receipt-kind.md](./tasks/143-fiscal-receipt-kind.md) | — | executada |
| 02 | O quarto namespace de socket (`receipt`) | [#144](https://github.com/sgrande-delivery/delivery-printer/issues/144) | [144-receipt-socket-namespace.md](./tasks/144-receipt-socket-namespace.md) | 01 | executada |
| 03 | O cupom chega, é buscado e enfileirado | [#145](https://github.com/sgrande-delivery/delivery-printer/issues/145) | [145-printing-fiscal-receipt-hook.md](./tasks/145-printing-fiscal-receipt-hook.md) | 01, 02 | executada |
| 04 | Falta de permissão e documento recusado viram motivo legível | [#146](https://github.com/sgrande-delivery/delivery-printer/issues/146) | [146-fiscal-failure-reasons.md](./tasks/146-fiscal-failure-reasons.md) | 03 | executada |
| 05 | Ícone próprio do cupom fiscal, com o recorte da fonte regerado | [#147](https://github.com/sgrande-delivery/delivery-printer/issues/147) | [147-fiscal-receipt-icon.md](./tasks/147-fiscal-receipt-icon.md) | 01 | executada |

Status: `a especificar` → `pendente` → `executada` → `shipped`.

## Ordem de execução

`01 → 02 → 03 → 04 → 05`.

A 01 vem primeiro porque o `RECEIPT_KINDS` é `Record<PrintJobKind, …>`: acrescentar o tipo **sem** o rótulo não
compila, então as duas metades são uma task só, e todas as outras dependem do tipo existir. A 02 é só conexão,
e pode ser verificada sozinha (o store conecta, entra na sala, desconecta no desmonte) sem nada imprimir. A 03
liga as duas pontas e é a que faz papel sair. A 04 vem **depois** da 03 de propósito: o aviso honesto só é
testável quando existe um caminho que falha. A 05 fica por último porque troca um binário de fonte e não
bloqueia nada — se der errado, o cupom já está saindo com o ícone emprestado.

## Dependências de outros repos

- **`delivery-api` — nada a esperar.** A spec [#2107](https://github.com/sgrande-delivery/delivery-api/issues/2107)
  está concluída na `master` de lá, e a rota foi conferida **viva em produção**, com as 7 chaves vinculadas. O
  contrato acima é o de lá, copiado da seção "Contrato HTTP" do plan deles.
- **`delivery-api` — issue nova a abrir:** `device_name` volta `null` fixo, enquanto 8 das 11 lojas fiscais têm
  `nfce_settings.printer_name` preenchido. Nessas lojas o cupom sai na impressora **padrão** do Windows, que
  pode não ser a fiscal. A API tem a chave em mãos ao montar a resposta; o conserto é de uma linha lá e não tem
  nada que fazer aqui, porque a fila já respeita o `device_name` que vier.
- **`delivery-socket-api` — nada a fazer.** `ReceiptGateway::print` já emite, e o handshake é o mesmo dos
  outros três namespaces.
- **`delivery-admin` — nada a fazer.** O painel já chama `POST /receipts/{id}/print`. O botão passa a funcionar
  sem uma linha de front.

**Ordem de deploy:** esta frente pode subir sozinha e é a última peça — as outras três pontas já estão no ar.
Até ela chegar aos PDVs o comportamento é o de hoje, sem regressão: a rota existe, responde, e o cupom não sai.
E a atualização chega em cada PDV **quando o operador fechar o app pela bandeja**, o que pode levar dias.

## Verificação da entrega

Além de `npm run typecheck`, `npm run lint` e `npm test`:

- **`npm run dev` contra a API de dev** — nunca a real: o `printer_ping` registraria a máquina como impressora
  do restaurante em produção. Com um cupom autorizado, apertar "Imprimir" no painel e ver o papel sair.
- **O 403 precisa ser visto**, e é o achado que motivou a RF-07: logar com conta de perfil sem nenhuma chave
  `fiscal.*` e conferir que a tela diz permissão, não conexão.
- **A troca de loja** (spec 133) com o namespace novo no ar: trocar e confirmar que o cupom da loja anterior
  não chega mais.
- **A task 05 troca um binário de fonte:** conferir com `file` que o arquivo é _Web Open Font Format (Version 2)_
  e que o tamanho ficou na ordem de 20–25 kB, e ver o ícone **renderizado**, não o nome em texto.

## Aprendizados que valem para as próximas tasks

- **A Fila não sai coberta "de graça", e a task 01 previu errado.** O `queueView.test.ts:155` tem o mapa
  `RECEIPT_KINDS` **inteiro escrito à mão** num `toEqual`, e ele quebra a cada tipo novo. Isso é o desenho certo,
  não teste ruim: é o único ponto da suíte que prende o texto pt-BR do rótulo e o nome do ícone de cada tipo, e
  derivá-lo do mapa viraria `expect(X).toEqual(X)`. **Consequência direta para a task 05:** trocar o ícone no
  `receiptKind.ts` sem atualizar esse `toEqual` derruba a suíte — é barulho desejado, não regressão.
- **O `npm run lint` está quebrado neste clone, e não é código.** Há worktrees sobrando em `.claude/worktrees/`
  (123, 133, 142, restos do `/create-spec`) e o typescript-eslint aborta com
  `No tsconfigRootDir was set, and multiple candidate TSConfigRootDirs are present` em **todo** arquivo: 957
  erros, inclusive nos que nenhum diff toca. O baseline do `CLAUDE.md` (0 erros, 1 aviso) se reproduz com
  `npx eslint . --ignore-pattern '.claude/**'`, e é esse o comando usado nesta spec. O conserto durável
  (`git worktree remove` nos concluídos, ou fixar `tsconfigRootDir` no `eslint.config.mjs`) é **chore próprio**.
- **O baseline de teste do `CLAUDE.md` está defasado.** Ele diz "2 arquivos, 3 testes", medido em 2026-10-15; o
  real em 2026-12-18, antes desta spec, é **107 arquivos e 1457 testes**. É contra esse número que as tasks desta
  spec comparam.
- **O comentário de cabeçalho do `historyView.ts` enumera os chips fora do mock** e precisa ser relido a cada
  tipo novo. A task 01 o atualizou; a lista de chips chegou a 10 e o `.filters` tem `flex-wrap: wrap`, então não
  há risco de overflow — mas continua sendo olho humano nos dois temas.
- **O `shellSockets.test.tsx` tem a lista de namespaces escrita à mão** (`:88`, `:105`, `:113`:
  `['admin', 'order', 'board']`). Ele passou na task 02 sem mudança porque mocka a **classe** `SocketStore` e usa os
  singletons reais — mas na **task 03**, quando o `AppShell` montar o hook do cupom, essa lista precisa ganhar
  `'receipt'`, senão a posse pelo shell (conecta ao montar, não desconecta ao navegar, desconecta ao desmontar)
  fica não provada para o quarto namespace.
- **O `receiptStore` tem de continuar com UM leitor.** O `disconnect()` do cleanup não tem contagem de referência,
  então o `usePrintingReceipt` deve chamar `useReceiptSocket()` **por dentro** e ser montado uma vez no `AppShell`;
  o `AppShell` **não** deve chamar `useReceiptSocket()` também. O precedente do `/admin` (dois leitores) só é
  tolerado porque os dois desmontam juntos, e está dito no comentário do `shellSockets.test.tsx:111`.
- **Entre a task 02 e a 03 o `receiptStore` fica sem hook que o desmonte:** no caminho de rollback da troca de loja
  (`useStoreSwitch` `:87`/`:106` → `reconnect`) ele abriria um socket `/receipt` que ninguém fecha até a próxima
  troca. É inofensivo (sem listener, sem papel) e some na task 03 — registrado porque a unidade de entrega é o PR
  da spec, não o commit.
- **O aviso mistura "cupom" e "comprovante", e é a task 04 que resolve.** Com o `SERVER_FETCH_REASON`, o operador
  lê *"Não foi possível imprimir o cupom fiscal 1234: não foi possível obter o comprovante do servidor"*. Correto por
  contrato, mas o atrito é do vocabulário que a 04 vai mexer.
- **O motivo de fila já tem três cópias quase iguais** — `usePrintingBoard.ts:18`, `usePrintingOrder.ts:29`
  ("comprovante") e `usePrintingReceipt.ts:10` ("cupom"). Se a task 04 levar os motivos de 403/422 para o
  `printFailure.ts`, levar esse junto é o momento barato; depois são quatro.
- **Este hook de propósito NÃO junta buscas em voo**, ao contrário do `usePrintingOrder` (que junta por um `Map` de
  `uuid:layout`, spec 126). Dois eventos concorrentes do mesmo cupom são duas buscas e dois cupons, e agora há
  teste prendendo isso. Quem "otimizar" com um `Set` de id em voo derruba esse teste — é a RN-02 funcionando.
- **A lição da RN-04 vale para os outros três fetches, e eles ficaram fora por escopo.** 403 na busca de
  comprovante de **pedido** (`usePrintingOrder.ts:147`) e de **mesa** (`usePrintingBoard.ts:47`/`:68`) continua
  dizendo "não foi possível obter o comprovante do servidor" — a mesma tradução que a spec 133 pagou caro para
  aprender, nas mesmas rotas `/api/admin/*` com permissão por perfil. Um `fetchReason(err)` genérico com o ramo de
  403 serviria aos quatro. **Candidato a spec própria**, porque mudaria texto visível de três fluxos.
- **O corpo de erro da API está descrito em três lugares** (`apiErrorInterceptor.ts:9-14`, `apiMessage.ts:17-21` e
  agora `printFailure.ts:32`), cada um com o pedaço de que precisa. O lugar durável é `src/shared/`, ao lado do
  `shared/restaurantLink.ts` — chore futuro, não desta spec.
- **A decisão de etapa no `catch` tem forma mais simples que a usada:** `let fetching = true`, apagado logo após a
  busca, em vez de comparar com a constante do motivo genérico. O comportamento atual está certo e preso por 6
  testes, mas o `usePrintingBoard.ts:47`/`:68` carrega o mesmo molde `let reason` e herdará a mesma dúvida quando
  ganhar motivos próprios.
- **O `QUEUE_REASON` continua em três cópias, e o recado da task 03 partiu de uma premissa que não se realizou:** a
  04 não criou a quarta. Quando virar chore, a saída que centraliza **sem** mudar um caractere do que o operador lê
  é exportar duas constantes do `printFailure.ts` (uma de comprovante, uma de cupom), não parametrizar uma.
- **Dá para medir o recorte da fonte sem instalar nada:** o `fontTools` não está nesta máquina, mas
  `src/renderer/__tests__/iconFont.ts` é um decodificador WOFF2 do próprio repo e serve para remedir o README
  (tabelas, glifos, `cmap`, `GSUB`, ligaduras). O método se valida sozinho — medir o recorte **antigo** com ele tem
  de reproduzir os números antigos do README. Teste temporário para isso se apaga no fim: a trava permanente é o
  `Icon.test.tsx`, e teste que fixe contagem de glifo quebraria à toa, porque a receita não fixa versão upstream.
- **O "518 kB do bundle do renderer" está defasado em todo o repo** (`CLAUDE.md`, `.claude/rules/renderer-ui.md` e
  `fonts/README.md`). O build desta sessão mede `index-*.js` em **737,35 kB** mais 67,61 kB de CSS, então o "4,5× o
  bundle" da fonte completa é na verdade ~3,1×. Drift pré-existente e repo-wide — **chore próprio**, não de carona.
- **O eixo `GRAD` não está no recorte** (nem no novo nem no antigo: o `fvar` traz só `FILL`, `opsz` e `wght`), então
  o `'GRAD' 0` do `Icon.module.css` é no-op. Igual ao de antes, sem regressão — registrado para não virar caça ao
  fantasma depois.
