# Spec — Imprimir o cupom fiscal (NFC-e) no PDV

**Status:** entregue
**Criada em:** 2026-12-17
**Escopo:** renderer
**Issue:** [#142](https://github.com/sgrande-delivery/delivery-printer/issues/142)

## Contexto

O botão "Imprimir" do cupom fiscal **não imprime para nenhuma loja da frota, e não dá erro.** O
`delivery-admin` chama `POST /receipts/{id}/print`, a `delivery-api` valida e publica no socket, o
`delivery-socket-api` emite `print_nfce_receipt` no namespace `receipt`
(`src/nestjs/modules/receipt/receipt.gateway.ts`) — e **ninguém escuta**. A rota responde `200 "OK"`, o painel
mostra sucesso e o papel não sai. Este app, na 3.7.0, não conecta nesse namespace e não tem tipo fiscal no
`PRINT_JOB_KINDS` (`src/shared/printQueue.ts:8-19`).

A outra ponta **já está inteira**. A spec [delivery-api#2107](https://github.com/sgrande-delivery/delivery-api/issues/2107)
foi concluída e está na `master` de lá: o DANFE NFC-e deixou de ser PDF e virou blade renderizada pela API,
servida por `GET /api/admin/receipts/{id}/print-content` no mesmo formato de todos os outros documentos desta
plataforma — `[{content, copies, device_name}]`. A spec de lá fecha dizendo, em "Dependências de outros
repos", que falta **exatamente a spec deste repo**, e deixa o contrato inline para que ela seja escrita sem
negociação nova. Esta é essa spec.

Medido na produção em 2026-12-17 (usuário só-leitura, `claude_ro`):

| O quê | Quanto |
|---|---|
| Rota `admin.receipt.get-print-content` em `routes`, com as 7 chaves `fiscal.*` vinculadas | **existe e está vinculada** |
| Lojas com série fiscal | **11** (7 com a NFC-e ativa) |
| Cupons autorizados nos últimos 30 dias | **2.258** |
| Lojas com `print_on_authorization` gravada | 9 — **0 ligadas** |
| Perfis dessas lojas **sem nenhuma** das 7 chaves `fiscal.*` | **8** (contra 11 com ao menos uma) |
| Contas **ativas** nesses 8 perfis | **51** |

Duas leituras importam. A primeira: 2.258 cupons em 30 dias é o papel que hoje não sai, e sai por clique no
painel — não há enxurrada represada, porque `print_on_authorization` está desligada em todas as lojas e esta
spec não a liga. A segunda: 51 contas ativas tomam **403** ao buscar o conteúdo, e hoje este app traduz 403
de busca de comprovante para "não foi possível obter o comprovante do servidor" (`printFailure.ts:15`) — a
mesma classe de falha que a spec 133 acabou de tirar da tela de login. Permissão que falta é o operador
precisando falar com o gestor, não o servidor estando fora.

## Objetivo

O cupom fiscal autorizado sai na impressora do PDV pela mesma fila em disco que já imprime a conta de mesa:
este app escuta o namespace `receipt`, busca o HTML na rota nova e enfileira, com rótulo próprio no Histórico
e na Fila. Quando a conta não tem permissão fiscal, o operador lê o motivo verdadeiro.

## Requisitos funcionais

- **RF-01** — `PRINT_JOB_KINDS` ganha o tipo do cupom fiscal, e a fila em disco passa a aceitá-lo como aceita
  os outros: o validador do main, o Histórico e a Fila o reconhecem sem caso especial.
- **RF-02** — O Histórico e a Fila mostram o cupom fiscal com rótulo **"Cupom fiscal"**, distinto de todos os
  outros tipos.
- **RF-03** — O app conecta no namespace `receipt` do `delivery-socket-api`, na sala da loja ativa, pelo mesmo
  `x-restaurant-uuid` do aperto de mão que os outros três usam.
- **RF-04** — O evento `print_nfce_receipt` dispara a busca de `GET receipts/{receipt_id}/print-content` e o
  enfileiramento do que voltar, um item por entrada da resposta.
- **RF-05** — O listener do evento tem `off` no cleanup, e a conexão é desfeita ao desmontar, como nos outros
  três namespaces.
- **RF-06** — Falha na busca avisa o operador uma vez, pela tela e pela notificação do sistema, e vai para o
  log com o id do cupom.
- **RF-07** — **403 na busca do conteúdo diz que a conta não tem permissão para o cupom fiscal**, e não que o
  servidor está indisponível.
- **RF-08** — **422 `fiscal_document_model_not_supported` e 422 `fiscal_document_xml_unreadable`** dizem,
  cada um, o que de fato aconteceu com o documento — não "falha ao obter do servidor".
- **RF-09** — A troca de loja (spec 133) desconecta e reconecta este namespace junto com os outros três: o
  PDV não continua ouvindo cupom da loja anterior.

## Regras de negócio

- **RN-01** — **O HTML vem da `delivery-api`, e este app não renderiza cupom.** Vale aqui com força extra:
  cupom fiscal é documento legal, cuja verdade é o XML autorizado pela SEFAZ. A API monta a blade a partir do
  `nfeProc`; qualquer montagem local produziria papel que diverge do que foi autorizado. É também o que paga a
  frente: defeito de cupom se conserta lá e vale na hora para as 11 lojas, sem release deste app em cada PDV.
- **RN-02** — **Repetir a busca do conteúdo é seguro; repetir a impressão não.** O `GET` não tem efeito
  colateral na API. Quem impede papel duplicado continua sendo a deduplicação da fila por pedido + tipo
  (spec 15, RN-03) — e o cupom fiscal **não tem `orderUuid`**, pelo mesmo motivo dos documentos de mesa: não
  há `PATCH /printed` nem varredura que o traga de volta. **Dois eventos são dois cupons**, e o segundo é
  alguém apertando "Imprimir" de novo no painel.
- **RN-03** — **O app não decide se o cupom pode ser impresso.** Quem recusa cupom não autorizado, de outra
  loja ou de série SAT é a `delivery-api`, antes de publicar o evento e de novo na rota de conteúdo
  (`FiscalReceiptPrintableValidator`). Replicar a regra aqui criaria uma segunda verdade fiscal que envelhece
  sozinha — o app busca e imprime o que a API autorizar a buscar.
- **RN-04** — **403 não é indisponibilidade, e esta é a regra que a spec 133 pagou caro para aprender.**
  Traduzir falta de permissão para "sem conexão ao servidor" manda o operador reiniciar o PDV e chamar o
  provedor de internet por um problema que só o gestor resolve, no cadastro de perfis. Com 51 contas ativas
  sem nenhuma chave `fiscal.*`, este não é um caso de borda.
- **RN-05** — **Tentativa repetida não cabe no 403 nem no 422.** Pela RF-02 da spec 126, erro não transitório
  vai direto ao aviso. Cupom cuja série é SAT ou cujo XML não parseia responde igual na décima tentativa.
- **RN-06** — **`device_name` nulo não é defeito deste app.** A API devolve `device_name: null` fixo e
  `copies: 1` fixo, com justificativa registrada lá (não existe chave de cópias fiscal em `printer_settings`,
  e usar a de expedição faria a loja imprimir dois cupons fiscais). A fila já trata `deviceName: null` como
  "impressora padrão". Que 8 lojas tenham `nfce_settings.printer_name` preenchido é um buraco **da API** —
  ver "Fora do escopo".
- **RN-07** — **O quarto `SocketStore` é singleton de módulo, como os outros três**, e mora em
  `src/renderer/services/socketStores.ts` — não dentro do hook. Foi a spec 133 que os moveu para lá, porque a
  troca de loja precisa alcançá-los para desconectar; nascer dentro do hook deixaria este namespace de fora da
  troca e o PDV ouvindo cupom da loja anterior (RF-09).
- **RN-08** — **O `AppShell` é o dono único dos hooks de impressão** (spec 38, RN-06). O hook do cupom monta
  lá, acima das rotas, senão navegar desmonta o listener e o cupom some no meio do caminho.
- **RN-09** — **O cupom fiscal não participa da varredura de reconexão.** `GET /orders/print/list` é de pedido,
  e não existe rota equivalente para cupom. Cupom perdido durante uma queda de socket é reimpresso pelo painel;
  inventar recuperação aqui exigiria um "já imprimi" local, que a spec 1 (RN-02) recusa.

## Fora do escopo

- **Fazer o `device_name` apontar para a impressora fiscal da loja.** A rota devolve `null` fixo, mas 8 das 11
  lojas fiscais têm `nfce_settings.printer_name` preenchido — nelas o cupom vai sair na impressora **padrão**
  do Windows, que pode não ser a fiscal. O conserto é na `delivery-api`, que já tem a chave em mãos ao montar a
  resposta. **Precisa de issue lá**, e está registrada em "Dependências de outros repos" no plan.
- **O cupom de cancelamento** (`cancel_receipt`, mesmo namespace): o payload carrega o HTML **inline**, sem
  rota para buscar. É outro contrato, e aceitar conteúdo que não veio de rota é decisão sobre a fila durável
  que merece spec própria.
- **SAT** (`print_sat_receipt`): inalcançável por este caminho — o `FiscalReceiptPrintableValidator` lança
  `FiscalDocumentModelNotSupportedException` para série SAT **antes** de a API publicar o evento.
- **Ligar `print_on_authorization`**: é chave da API, lida lá (task 2115 de lá, concluída). Este app imprime o
  que chegar pelo evento, venha de clique ou da autorização.
- **Nova tentativa com espera crescente** para a busca do conteúdo: a spec 126 a desenhou para pedido, onde o
  custo de falhar é pedido preso em "aguardando aprovação". Cupom não prende nada; estender para cá é decisão à
  parte.
- **Os outros três eventos do namespace** (`receipt_created`, `history_created`): são de painel, não de papel.

## Critérios de aceitação

- [ ] Com o app aberto e logado, `print_nfce_receipt` na sala da loja faz o cupom ser buscado e enfileirado uma
      vez, e o papel sai.
- [ ] O Histórico e a Fila mostram "Cupom fiscal", distinto dos outros seis tipos.
- [ ] 403 na busca mostra ao operador que falta permissão fiscal, e **não** "sem conexão ao servidor".
- [ ] 422 de série não suportada e de XML ilegível mostram, cada um, o que aconteceu.
- [ ] Nenhum dos erros acima é repetido automaticamente.
- [ ] Trocar de loja em Configurações desconecta e reconecta também este namespace.
- [ ] Desmontar o shell remove o listener e desconecta o store.
- [ ] `npm run typecheck`, `npm run lint` e `npm test` verdes, sem aviso novo.

## Decisões pendentes

| # | Tema | Recomendação default |
|---|------|----------------------|
| 1 | Ícone do cupom fiscal na Fila e no Histórico. Os 38 nomes de `IconName` são **a mesma lista** do recorte da fonte embarcada, e ícone novo que não esteja no recorte **não aparece** (`fonts/README.md`) | Nascer reusando `receipt_long` e ganhar ícone próprio numa task separada, que regera o recorte. Rótulo errado o suporte contorna ao telefone; fonte quebrada não |
| 2 | O `copies: 1` fixo da API | Aceitar. Cupom fiscal é uma via por venda, e a chave de cópias que existe é de documento de pedido |
