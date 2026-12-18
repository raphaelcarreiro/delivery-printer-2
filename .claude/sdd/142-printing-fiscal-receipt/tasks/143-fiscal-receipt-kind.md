# 143 — O tipo do cupom fiscal na fila e nos rótulos

**Issue:** [#143](https://github.com/sgrande-delivery/delivery-printer/issues/143)
**Feature:** [Imprimir o cupom fiscal (NFC-e) no PDV](../spec.md) — issue #142
**Tipo:** feature
**Processo:** renderer (+ a lista compartilhada que o main lê)
**Depende de:** (nenhuma)
**Status:** executada
**Branch:** `feat/142-printing-fiscal-receipt`, cortada de `origin/master` em 2026-12-18

## Objetivo

Fazer a fila durável, o Histórico e a Fila conhecerem o cupom fiscal como um tipo de trabalho de impressão,
para que as tasks seguintes tenham onde enfileirar.

## Contexto

- Cobre **RF-01** e **RF-02** da spec.
- **São três pontos pareados com a lista, não dois** — e o terceiro não é óbvio:

  | Ponto | Onde | Quem cobra |
  | --- | --- | --- |
  | A lista de tipos | `src/shared/printQueue.ts:8-19` | — (é a fonte) |
  | O rótulo e o ícone | `src/renderer/helpers/receiptKind.ts:6-16` | **o `tsc`**: é `Record<PrintJobKind, …>`, então falta de entrada não compila |
  | O chip do Histórico | `src/renderer/components/history/historyView.ts:15-22` | **o teste**: `historyView.test.ts:101-106` assere que nenhum kind fica sem chip |

  O `HISTORY_FILTERS` é lista escrita à mão, e o teste existe exatamente porque *"kind sem chip fica invisível
  fora de 'Todos': o filtro casa o kind exato"* (comentário dele). Então acrescentar o tipo sem o chip deixa o
  cupom fiscal **invisível no Histórico**, e o teste cai — é a rede funcionando.
- **A Fila sai coberta de graça.** `queueView.ts:85-92` lê `RECEIPT_KINDS[job.kind]` em vez de ter lista
  própria, e `queueView.test.ts:144` itera `Object.keys(RECEIPT_KINDS)` cobrando ícone e rótulo para cada
  tipo. Como o `tsc` já cobra a entrada, a Fila passa a mostrar o cupom sem mudança e sem teste novo. **Só o
  Histórico tem lista à mão**, e é por isso que ele é o terceiro ponto.
- **O main não tem segunda cópia.** `print-queue-store.ts:37` valida `PRINT_JOB_KINDS.includes(value.kind)`
  importando de `shared/`, e `print-queue-worker.test.ts:527-531` itera a lista inteira e assere que a fila
  guarda um trabalho de cada tipo. Ou seja: o tipo novo passa a ser exercitado na fila **sem teste novo**, e o
  main não precisa de mudança nenhuma.
- **O ícone nasce emprestado, de propósito** (decisão pendente 1 da spec, resolvida no plan). A união
  `IconName` (`src/renderer/base/Icon.tsx:6-44`) tem 38 nomes e é **a mesma lista** do `icon_names` do recorte
  da fonte embarcada; ícone fora do recorte não renderiza — `src/renderer/fonts/README.md` chama isso de "A
  armadilha". Todos os ícones de comprovante já estão tomados (`receipt` → Conta da mesa, `receipt_long` →
  Teste, `print` → Comprovante de teste, `payments` → Pagamento), então o cupom usa `receipt_long` até a
  task 05 regerar o recorte.
- **O rótulo precisa ser distinto**, pelo mesmo motivo registrado na spec 109 (RN-10): o suporte guia o
  operador ao telefone, e dois trabalhos com o mesmo nome na Fila tornam a frase "veja o que está pendente"
  inútil. "Cupom fiscal" não colide com nenhum dos sete rótulos atuais.

## Mudanças

### 1. O tipo

`src/shared/printQueue.ts` (alterado), em `PRINT_JOB_KINDS`: acrescentar `'fiscal-receipt'` com comentário
dizendo que é o DANFE NFC-e renderizado pela `delivery-api` (spec 142), no padrão das entradas vizinhas, que
citam a spec de origem.

Nomear `'fiscal-receipt'`, e não `'nfce'`: a lista nomeia **documento**, não modelo fiscal, e o dia em que o
SAT entrar não deve exigir renomear o que já está gravado em disco na fila dos PDVs.

### 2. O rótulo

`src/renderer/helpers/receiptKind.ts` (alterado): `'fiscal-receipt': { label: 'Cupom fiscal', icon: 'receipt_long' }`,
com comentário de uma linha dizendo que o ícone é emprestado e que a task 05 o troca junto com o recorte da
fonte — senão o próximo leitor "conserta" a duplicata sem saber do recorte.

### 3. O chip do Histórico

`src/renderer/components/history/historyView.ts` (alterado): entrada nova em `HISTORY_FILTERS`, com o `label`
vindo de `RECEIPT_KINDS['fiscal-receipt'].label`, como as sete existentes — o comentário do arquivo (`:13`) diz
que os rótulos vêm de lá "para a Fila e o Histórico nunca nomearem o mesmo trabalho diferente".

## Testes

- `src/renderer/components/history/__tests__/historyView.test.ts` (alterado): a lista de rótulos esperados
  (`:88-99`) ganha "Cupom fiscal", e o `each kind shows only its own` ganha a asserção do tipo novo.
- **Nenhum teste novo é necessário para a fila**: `print-queue-worker.test.ts:527` já itera
  `PRINT_JOB_KINDS`, então o tipo entra na cobertura existente sozinho.
- **Mutação que prova a rede:** remover a entrada de `HISTORY_FILTERS` tem de derrubar
  `leaves no job kind without a chip`; remover a de `RECEIPT_KINDS` tem de **não compilar**.

## Critérios de aceitação

- [ ] `npm run typecheck` sai 0 — e, removendo a entrada de `RECEIPT_KINDS`, **não** sai.
- [ ] O Histórico mostra o chip "Cupom fiscal", e filtrar por ele não mostra trabalho de outro tipo.
- [ ] A fila em disco aceita e devolve um trabalho desse tipo (cobertura existente).
- [ ] `npm test` verde, sem aviso novo de lint.

## Implementação

**Caminho até a funcionalidade:** um trabalho `fiscal-receipt` aparece na **Fila** (subtítulo `Cupom fiscal · HH:MM`,
ícone `receipt_long` emprestado) e no **Histórico** (coluna Tipo e chip "Cupom fiscal", depois de "Comprovante de
teste" e antes de "Falhas"). Nesta task o tipo ainda **não tem produtor**: ele passa a ter na task 03 (#145).

**Arquivos (implementação):**

- `src/shared/printQueue.ts`: `'fiscal-receipt'` no fim do `PRINT_JOB_KINDS`, com o comentário dizendo que é o
  DANFE NFC-e renderizado pela `delivery-api` (spec 142) e que o nome é do **documento**, não do modelo fiscal —
  é o que impede renomear, no dia do SAT, um valor já gravado em disco na fila dos PDVs. O validador do main
  (`print-queue-store.ts:37`) lê esta lista e não precisou de mudança.
- `src/renderer/helpers/receiptKind.ts`: `'fiscal-receipt': { label: 'Cupom fiscal', icon: 'receipt_long' }`, com
  o comentário de uma linha dizendo que o ícone é emprestado do `test` e que a task 05 (#147) o troca junto com o
  recorte da fonte — sem ele o próximo leitor desduplica o `receipt_long` e o ícone vira texto.
- `src/renderer/components/history/historyView.ts`: o chip em `HISTORY_FILTERS`, com o `label` vindo de
  `RECEIPT_KINDS['fiscal-receipt'].label`. O comentário de cabeçalho (`:10`), que enumera os chips fora do mock,
  passou a citar o cupom fiscal — a enumeração desatualizada envelhece pior que nenhuma.

**Testes:**

- `components/history/__tests__/historyView.test.ts`: "Cupom fiscal" na lista exata de chips (e o título do teste
  passa a dizê-lo), um job `fiscal` na fixture, `ids('fiscal-receipt')` prendendo o filtro exato, e o "Todos" de 7
  para 8.
- `components/print-queue/__tests__/queueView.test.ts`: a entrada nova no `toEqual` do `RECEIPT_KINDS`.
  **A task previa que a Fila sairia coberta de graça, e isso estava errado:** aquele `toEqual` tem o mapa inteiro
  escrito à mão e quebra a cada tipo novo. O review julgou que é o desenho certo — é o **único** ponto da suíte
  que prende o texto pt-BR do rótulo e o nome do ícone de cada tipo, e derivá-lo do mapa viraria `toEqual(X, X)`.
- Nenhum teste novo na fila: `print-queue-worker.test.ts:524` itera `PRINT_JOB_KINDS` e passou a exercitar o tipo
  novo sozinho, na fila durável real.

**Mutação (verificada):** tirar a entrada de `HISTORY_FILTERS` derruba dois testes do `historyView.test.ts`
(`has a chip per kind` e `leaves no job kind without a chip`); tirar a de `RECEIPT_KINDS` **não compila**
(`TS2741` em `receiptKind.ts:6`).

**Verificação:** `npm run typecheck` 0 · lint 0 erros e 1 aviso (o `Login.tsx` de base) · `npm test` 107 arquivos
e 1457 testes verdes. Empacotamento não foi tocado.
