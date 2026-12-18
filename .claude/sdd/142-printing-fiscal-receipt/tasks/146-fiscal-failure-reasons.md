# 146 — Falta de permissão e documento recusado viram motivo legível

**Issue:** [#146](https://github.com/sgrande-delivery/delivery-printer/issues/146)
**Feature:** [Imprimir o cupom fiscal (NFC-e) no PDV](../spec.md) — issue #142
**Tipo:** bug
**Processo:** renderer
**Depende de:** 03 (#145)
**Status:** executada
**Branch:** `feat/142-printing-fiscal-receipt`, cortada de `origin/master` em 2026-12-18

## Objetivo

Fazer o operador ler **o que de fato aconteceu** quando o cupom não sai, em vez de "não foi possível obter o
comprovante do servidor" — que, nos três casos abaixo, é falso.

## Contexto

- Cobre **RF-07** e **RF-08**, e a **RN-04**.
- **O 403 é o caso que paga esta task, e ele é grande.** Medido na produção em 2026-12-17 (`claude_ro`): dos
  perfis das 11 lojas com série fiscal, **8 não têm nenhuma** das 7 chaves `fiscal.*` que a rota aceita, e
  **51 contas ativas** estão nesses perfis. Para todas elas a busca responde 403, e hoje o texto manda o
  operador desconfiar da internet — ele reinicia o PDV, liga para o provedor, e o problema está no cadastro de
  perfis do painel, onde só o gestor mexe. **É a mesma classe de falha que a spec 133 acabou de tirar da tela
  de login**, e que lá custou 53 contas presas num laço.
- **A API distingue os casos, e o app já lê o campo que os distingue.** O `ApiResponseError`
  (`src/renderer/services/apiErrorInterceptor.ts:8-13`) ganhou `internal_code?: string` na spec 133, então não
  é preciso tipo novo:

  | Status | `internal_code` | O que aconteceu |
  | --- | --- | --- |
  | `403` | — | a conta não tem nenhuma das 7 chaves `fiscal.*` |
  | `422` | `fiscal_document_model_not_supported` | a série do cupom é SAT, que a API não renderiza |
  | `422` | `fiscal_document_xml_unreadable` | o XML autorizado existe mas não parseia |
  | `400` | — | o cupom não está autorizado (não deveria chegar: o painel só oferece Imprimir em autorizado) |
  | `404` | — | cupom inexistente, de outra loja, ou XML ausente no bucket |

  Os dois 422 chegam com o motivo em `detail`, nunca em `errors` — contrato registrado no plan da
  [delivery-api#2107](https://github.com/sgrande-delivery/delivery-api/issues/2107).
- **Nenhum deles se repete** (RN-05). A spec 126 (RF-02) já fixou que erro não transitório vai direto ao aviso;
  cupom de série SAT responde igual na décima tentativa, e 403 idem. Esta task **não** acrescenta retry.
- **Onde o texto mora.** `src/renderer/helpers/printFailure.ts` é o vocabulário de falha desta base — é lá que
  `SERVER_FETCH_REASON` vive e é de lá que `buildPrintFailureNotice` monta a frase. Texto solto no hook sairia
  do alcance do review que pergunta "o operador consegue agir com isso?".
- **O texto tem de dizer o que fazer, não só o que houve.** "Sem permissão" deixa o operador parado; "esta
  conta não tem permissão para imprimir cupom fiscal — peça ao gestor" diz a quem recorrer. O aviso é lido no
  balcão, por quem não administra perfil.

## Mudanças

### 1. Os motivos

`src/renderer/helpers/printFailure.ts` (alterado): exportar os motivos novos ao lado do `SERVER_FETCH_REASON`,
em pt-BR e na mesma pessoa gramatical dos existentes, e uma função que escolhe o motivo a partir do erro —
`fiscalFetchReason(err: unknown): string` —, que:

- devolve o motivo de permissão para `403`;
- devolve o motivo de cada um dos dois `internal_code` de `422`;
- cai no `SERVER_FETCH_REASON` para qualquer outro erro, inclusive erro sem resposta (rede, timeout).

O narrowing é por `instanceof AxiosError`, como em `providers/auth.tsx:57` — e `catch (err: unknown)`, porque
`noImplicitAny` estar off não torna `any` aceitável aqui (`CLAUDE.md`, "Tipagem").

### 2. O hook usa o motivo

`src/renderer/hooks/usePrintingReceipt.ts` (alterado): no `catch`, quando a falha foi **na busca**, o motivo sai
de `fiscalFetchReason(err)` em vez da constante. A falha de **fila** continua com o motivo de fila — ela não
vem da API e não tem `internal_code`.

## Testes

`src/renderer/helpers/__tests__/printFailure.test.ts` (**novo**, e a pasta `helpers/__tests__/` também não
existe ainda — medido: hoje `printFailure.ts` não tem teste nenhum, e `SERVER_FETCH_REASON` só é exercitado de
raspão pelos testes dos hooks de impressão). Um caso por linha da tabela, mais o fallback. As asserções são **pelo papel** (o motivo escolhido), não pelo texto literal inteiro, para o teste não
quebrar quando a redação for ajustada — mas o caso do 403 assere que o texto **não** fala em servidor nem em
conexão, que é a regressão que importa.

`src/renderer/hooks/__tests__/usePrintingReceipt.test.ts` (alterado):

- 403 → o aviso ao operador fala em permissão, e **não** em servidor;
- 422 de cada `internal_code` → o aviso correspondente;
- 500 e erro sem resposta → o aviso genérico de hoje;
- em todos: **uma** chamada de busca, sem repetição.

**Mutação que prova a rede:** fazer `fiscalFetchReason` devolver sempre `SERVER_FETCH_REASON` tem de derrubar
os casos de 403 e dos dois 422.

## Critérios de aceitação

- [ ] 403 mostra permissão e indica falar com o gestor; o texto não menciona servidor nem conexão.
- [ ] Cada um dos dois 422 mostra o seu motivo.
- [ ] Erro de rede e 5xx continuam com o aviso de hoje.
- [ ] Nenhum dos casos é repetido automaticamente.
- [ ] `npm run typecheck`, `npm run lint` e `npm test` verdes.

## Implementação

**Caminho até a funcionalidade:** não há tela nova. Quando a busca do conteúdo falha, o aviso que já saía pelo
toast e pela notificação do sistema passa a dizer **o que de fato aconteceu** em três casos que antes viravam
"não foi possível obter o comprovante do servidor".

**Os textos, como o operador os lê** (o aviso completo é *"Não foi possível imprimir o cupom fiscal 1234:
&lt;motivo&gt;."*):

| Caso | Motivo |
|---|---|
| `403` | falta a esta conta a permissão para cupom fiscal; peça ao gestor para liberar em Configurações › Perfis de usuários |
| `422` `fiscal_document_model_not_supported` | este cupom é de série SAT, que o aplicativo não imprime; imprima pelo programa que emitiu o cupom |
| `422` `fiscal_document_xml_unreadable` | o cupom foi autorizado, mas o arquivo dele não pôde ser lido; avise o suporte |
| todo o resto (400, 404, 5xx, rede, 422 desconhecido) | o genérico de hoje, inalterado |

O nome da tela foi **medido no `delivery-admin`**: é "Perfis de usuários", sob *Configurações*
(`UserProfilesContent.tsx:103`, `SettingsSidebar.tsx:155`) — o painel a chama de "Perfis de Acesso" num segundo
lugar (`routeMap.ts:112`), e a redação escolhida é a do menu que o gestor de fato percorre. "use o sistema emissor"
foi trocado por "imprima pelo programa que emitiu o cupom": nomeia a ação, não a categoria.

**Arquivos (implementação):**

- `src/renderer/helpers/printFailure.ts`: `FISCAL_FORBIDDEN_REASON`, `FISCAL_MODEL_NOT_SUPPORTED_REASON` e
  `FISCAL_XML_UNREADABLE_REASON` exportados ao lado do `SERVER_FETCH_REASON`, e `fiscalFetchReason(err: unknown)`
  com narrowing por `instanceof AxiosError` (o padrão dominante da base, 15 ocorrências). O `internal_code` é lido
  por um `type ApiErrorBody` **local** — o `ApiResponseError` do interceptor não é exportado, e exportá-lo puxaria
  este helper puro, importado por 8 módulos de UI, para dentro de um módulo que importa `api`, `history` e `log`.
  Há precedente literal: `services/apiMessage.ts:17-21` declara o mesmo corpo local pelo mesmo motivo.
- `src/renderer/hooks/usePrintingReceipt.ts`: no `catch`, o motivo da falha **de busca** sai de
  `fiscalFetchReason(err)`; a falha de **fila** continua com o `QUEUE_REASON`, porque não vem da API e não tem
  `internal_code`. Nenhum retry (RN-05).

**Testes:**

- `src/renderer/helpers/__tests__/printFailure.test.ts` (**novo, e a pasta também**: o `printFailure.ts` não tinha
  teste nenhum). Cobre a tabela inteira da task — 403, os dois 422, 400, 404 — mais 500, erro sem resposta, 422 sem
  corpo, 422 com `internal_code` desconhecido, `Error` simples e valor que não é erro. As asserções são **pelas
  constantes exportadas**, então reescrever a redação não derruba nada; e um caso prende que os quatro motivos são
  **distintos entre si**.
- `src/renderer/hooks/__tests__/usePrintingReceipt.test.ts`: +5 casos (403, os dois 422, 500 e erro sem resposta),
  com os 10 anteriores intactos. Todos asseguram **uma** chamada de busca, nenhum enfileiramento e **um** aviso.
- **A asserção que importa**, nos dois arquivos: `expect(reason).not.toMatch(/servidor|conex/i)` no caso do 403 —
  é literalmente a regressão que a RN-04 proíbe.

**Mutação (verificada):** fazer o `fiscalFetchReason` devolver sempre `SERVER_FETCH_REASON` derruba **6** testes
(403 e os dois 422, nos dois arquivos); tirar a chamada do hook e voltar à constante derruba **3**.

**Uma premissa minha que o review derrubou:** eu li o `reason === SERVER_FETCH_REASON ? … : reason` do hook como
frágil a mudança de texto. Não é — os dois lados referenciam a **mesma constante**, então trocar o valor da string
mantém o ramo. O que mataria o ramo é trocar o **inicializador** por outra constante, e isso derruba três testes em
alto e bom som. A forma com uma variável de etapa (`let fetching = true`) continua sendo a mais legível, e está
registrada nos "Aprendizados" para o próximo toque neste hook.

**Verificação:** `npm run typecheck` 0 · lint 0 erros e 1 aviso (o de base) · `npm test` 111 arquivos e 1490 testes
verdes. **O 403 não foi visto em Electron real** — é o item que o plan lista em "Verificação da entrega" (*"O 403
precisa ser visto"*), e precisa de conta de perfil sem nenhuma chave `fiscal.*`.
