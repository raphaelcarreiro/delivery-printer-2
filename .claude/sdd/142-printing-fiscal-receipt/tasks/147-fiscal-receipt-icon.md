# 147 — Ícone próprio do cupom fiscal, com o recorte da fonte regerado

**Issue:** [#147](https://github.com/sgrande-delivery/delivery-printer/issues/147)
**Feature:** [Imprimir o cupom fiscal (NFC-e) no PDV](../spec.md) — issue #142
**Tipo:** chore
**Processo:** renderer (+ binário de fonte embarcado)
**Depende de:** 01 (#143)
**Status:** pendente
**Branch:** `feat/142-printing-fiscal-receipt`, cortada de `origin/master` em 2026-12-18

## Objetivo

Dar ao cupom fiscal um ícone próprio na Fila e no Histórico, trocando o `receipt_long` emprestado pela task 01
— e regerando o recorte da fonte, sem o qual o ícone simplesmente não aparece.

## Contexto

- Resolve a **decisão pendente 1** da spec.
- **A armadilha, que o repo já documenta.** A união `IconName` (`src/renderer/base/Icon.tsx:6-44`) e o
  `icon_names` do recorte são **a mesma lista** — o comentário do arquivo diz isso na primeira linha, e
  `src/renderer/fonts/README.md` registra: *"ícone novo no `Icon.tsx` **não aparece** se o recorte não for
  gerado de novo — ele simplesmente não está na fonte, e a tela mostra o nome em texto ou nada"*. Então esta
  task é **uma unidade**: a união e o `.woff2` mudam no mesmo commit.
- **Por que a fonte é embarcada**, e por que não dá para "só apontar para o Google": a RN-01 da spec 38 — nada
  visual deste app vem da internet, porque o PDV pode estar sem rede exatamente quando precisa imprimir. O
  desenho declara um `<link>` para `fonts.googleapis.com` e essa linha **não atravessa** para o app.
- **A receita tem duas pegadinhas**, ambas no `fonts/README.md`: os dois `curl` precisam de **User-Agent de
  navegador** (sem ele o Google devolve três `@font-face` em `format('truetype')`, e o arquivo salvo sai **TTF
  com nome `.woff2`**), e o trabalho é **fora do repo** (o `ms.css` não é commitado). Conferir com `file` — tem
  de dizer _Web Open Font Format (Version 2)_ — e pelo tamanho, na ordem de 20–25 kB; centenas de kB significa
  que o `icon_names` não pegou e veio a fonte inteira.
- **Esta é a última task de propósito.** Ela troca um binário e não bloqueia nada: se o recorte sair errado, o
  cupom já está saindo no papel desde a task 03, com o ícone emprestado. Inverter a ordem poria um erro de
  fonte entre o operador e o cupom.
- **Qual ícone** é decisão de desenho, não desta spec. Os quatro candidatos de comprovante já estão tomados
  (`receipt` → Conta da mesa, `receipt_long` → Teste, `print` → Comprovante de teste, `payments` → Pagamento),
  então o nome novo sai da Material Symbols Outlined e precisa **existir** lá com esse nome exato — nome
  inventado volta do Google como recorte sem o glifo, em silêncio.

## Mudanças

### 1. A união

`src/renderer/base/Icon.tsx` (alterado): o nome novo entra na união, **em ordem alfabética**, como os 38 atuais.

### 2. O recorte

`src/renderer/fonts/material-symbols-outlined-subset.woff2` (substituído) pela receita do
`fonts/README.md`, com o `icon_names` igual à união nova — os 39 nomes, não só o novo.

### 3. O README da fonte

`src/renderer/fonts/README.md` (alterado): a contagem ("recortada aos 38 símbolos") e a seção "O que foi medido
nesta fonte" passam a refletir o recorte novo, com a data.

### 4. O rótulo aponta para o ícone novo

`src/renderer/helpers/receiptKind.ts` (alterado): `'fiscal-receipt'` troca `receipt_long` pelo ícone próprio, e
o comentário que a task 01 deixou ("ícone emprestado até a task 05") **sai**.

## Testes

**A rede já existe, e é boa — não há teste novo a escrever.** `src/renderer/base/__tests__/Icon.test.tsx` tem
dois testes que são exatamente a trava desta task:

- `:37` — *has the same names as the icon_names of the font subset*: lê o texto-fonte da união e compara com a
  lista do recorte;
- `:56` — *has a ligature in the font subset for every name of the union*: **abre o `.woff2`** e procura a
  ligadura de cada nome. Ele aceita `ICON_FONT_PATH` por ambiente de propósito, *"it is how the test is proven
  to fail against an older subset"*.

Ou seja: acrescentar o nome **sem** regerar o recorte já derruba a suíte hoje, e é essa a verificação por
mutação desta task — rodar o `:56` contra o `.woff2` antigo via `ICON_FONT_PATH` e vê-lo falhar.

Não há teste de `RECEIPT_KINDS` a alterar: `queueView.test.ts:144` já cobra ícone e rótulo de todo tipo, e
passa a cobrir o ícone novo sozinho.

**Verificação que nenhum teste substitui:** abrir o app (`npm run dev`) e **ver o ícone desenhado** na Fila e no
Histórico. Teste de unidade não distingue glifo ausente de glifo presente — o `.woff2` é opaco para ele.

## Critérios de aceitação

- [ ] `file` diz _Web Open Font Format (Version 2)_, e o arquivo tem 20–25 kB.
- [ ] O ícone aparece **desenhado** na Fila e no Histórico, não como texto.
- [ ] Nenhum dos 38 ícones anteriores sumiu da tela.
- [ ] Nenhum ícone é compartilhado por dois tipos de trabalho.
- [ ] `npm run typecheck`, `npm run lint` e `npm test` verdes.
