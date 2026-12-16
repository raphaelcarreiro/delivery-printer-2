# 136 — A loja escolhida como preferência desta instalação

**Issue:** [#136](https://github.com/sgrande-delivery/delivery-printer/issues/136)
**Feature:** [Identidade de loja do PDV sob a multiloja da API](../spec.md) — issue #133
**Tipo:** feature
**Processo:** main + renderer (par de canal IPC)
**Depende de:** (nenhuma)
**Status:** executada
**Branch:** `feat/133-store-identity-active-restaurant`, cortada de `origin/docs/133-store-identity-active-restaurant` em 2026-12-16

## Objetivo

Guardar, por instalação, o `uuid` da loja que este PDV atende, e expor leitura e escrita ao renderer. É a peça que faz a escolha das tasks 04 e 05 sobreviver a fechar o app **e a sair e entrar de novo**.

## Contexto

- Cobre **RF-10** e **RF-11** e as **RN-01**, **RN-02**, **RN-10** e **RN-11** da spec.
- **Por que gravar não é opcional.** O `PATCH /account/active-restaurant` muda a **sessão**, não a loja default no banco — é a RN-02 da [delivery-api#1598](https://github.com/sgrande-delivery/delivery-api/issues/1598), e é de propósito, porque é o que permite o dono ver uma loja no desktop e outra no celular. O cookie do token sobrevive a fechar o app, mas o `POST /login` cunha o claim da loja **default** outra vez (`AdminUser::getJWTCustomClaims()` lê `restaurant()->value('uuid')` fresco da linha). Sem gravar e reaplicar, o PDV volta sozinho à loja default no próximo login — exatamente o sintoma que originou esta feature.
- **Por que na máquina e não no servidor** (RN-02): dois PDVs da mesma rede podem estar em lojas diferentes com a **mesma** conta — é o caso que a #1598 existe para atender. Gravar no servidor tornaria a escolha da conta, e os dois balcões brigariam pela mesma chave. Mesma razão da RN-03 da spec 62 para a largura da sidebar.
- **`.env` não serve:** é build-time, vai inlinado no bundle que viaja dentro do instalador (extraível com `npx asar`) e é igual para todo restaurante. Configuração por instalação é leitura em runtime sob `app.getPath('userData')` (CLAUDE.md).
- **O arquivo já existe.** `ui-preferences.json` (`src/main/uiPreferences.ts:14`) é um **objeto** justamente para que preferência nova não precise de arquivo novo, e o `writeFields` (`:55-57`) já é read-modify-write — a RN-01 daquele módulo diz que gravar uma preferência nunca pode apagar outra, nem uma chave que uma versão futura acrescentou. A loja entra como mais uma chave.
- **Guarda o `uuid`, não o `id`:** é o `uuid` que o `x-restaurant-uuid` do socket (`services/socket-store.ts:72-76`) e o `PATCH /account/active-restaurant` usam. O `id` numérico não serve para nenhum dos dois.
- **Canal novo é par, nos quatro lugares** (RN-10 e a regra de impressão): a constante em `src/shared/ipcChannels.ts`, a linha no `src/main/preload.ts`, o `ipcMain.handle` no `src/main/main.ts` (as registrações estão em `:41-64`) e o stub em `src/__tests__/setup.ts` (`:54-61` é a vizinhança). Canal que existe num lado só **falha em silêncio**: `invoke` sem handler devolve promessa rejeitada que todo chamador engole. O `src/shared/__tests__/ipcChannels.test.ts` lê o texto do preload e do main e **falha** se a constante não for usada nos dois.

## Mudanças

### 1. A chave no arquivo de preferências

`src/main/uiPreferences.ts` (alterado), no molde exato de `readAutoDownloadUpdates`/`writeAutoDownloadUpdates` (`:76-91`):

```ts
// O uuid da loja que este computador atende. Ausente é o estado normal de quem nunca escolheu — e de
// 301 das 302 contas do parque, que têm uma loja só e nunca vão escolher. Guarda o uuid porque é o que
// o x-restaurant-uuid do socket e o PATCH /account/active-restaurant usam; o id numérico não serve.
export function readActiveRestaurantUuid(): string | null {
  const value = readStored()?.activeRestaurantUuid;

  if (typeof value === 'string' && value !== '') {
    return value;
  }

  if (value !== undefined) {
    logger.warn('preferences: activeRestaurantUuid is not a usable string, ignoring it');
  }

  return null;
}

// null apaga a escolha: é o que o logout da task 02 faz, para a próxima conta não herdar a loja da
// anterior (RN-05 da spec).
export function writeActiveRestaurantUuid(uuid: string | null): void {
  writeFields({ activeRestaurantUuid: uuid });
}
```

Não validar o formato de UUID aqui: o valor vem da lista que a própria API devolveu, e a task 04 já descarta escolha que saiu dos vínculos (RF-12). Validar duas vezes só cria um caminho em que o arquivo é legítimo e o app o ignora.

### 2. O par de canal

`src/shared/ipcChannels.ts` (alterado), em `INVOKE_CHANNELS`, junto dos outros pares de preferência (`:24-25` são `printerPreferences`/`setPrinterPreferences`):

```diff
   printerPreferences: 'printer:preferences',
   setPrinterPreferences: 'printer:set-preferences',
+  activeRestaurant: 'store:active-restaurant',
+  setActiveRestaurant: 'store:set-active-restaurant',
```

`src/main/ipc-events/onActiveRestaurant.ts` e `onSetActiveRestaurant.ts` (novos), no molde de `onUiTheme.ts`/`onSetUiTheme.ts`.

`src/main/main.ts` (alterado): os dois `ipcMain.handle`, junto dos demais (`:57-58`).

`src/main/preload.ts` (alterado), dentro de `electronHandler`:

```ts
// O uuid da loja que este computador atende, ou null quando ninguém escolheu.
activeRestaurant: (): Promise<string | null> => ipcRenderer.invoke(INVOKE_CHANNELS.activeRestaurant),

// null apaga a escolha. Resolve depois de o arquivo ter sido gravado.
setActiveRestaurant: (uuid: string | null): Promise<void> =>
  ipcRenderer.invoke(INVOKE_CHANNELS.setActiveRestaurant, uuid),
```

`src/__tests__/setup.ts` (alterado): os dois no stub, `activeRestaurant` resolvendo `null` por padrão — é o estado de quem nunca escolheu, e é o que mantém os testes existentes no caminho de hoje.

### 3. O hook

`src/renderer/hooks/useActiveRestaurantPreference.ts` (novo), no molde do `usePrinterPreferences.ts`: lê na montagem, expõe o valor, um `save(uuid)` e um `clear()`. Leitura que falha resolve `null` e registra pelo `log` — **nunca** derruba a tela: um arquivo de preferência ilegível não pode impedir o PDV de imprimir.

## Testes

`src/main/__tests__/uiPreferences.test.ts` (alterado) — o arquivo já cobre o tema, a largura e o auto-download sobre arquivo real:

- grava a loja e lê de volta;
- **grava a loja e confere que `theme` e `sidebarWidth` continuam lá** — é a asserção do read-modify-write (RN-11), e a que falha se alguém trocar `writeFields` por um `writeFileAtomic` direto;
- valor de tipo errado no arquivo (número, objeto) lê como `null` e **não** lança;
- `null` apaga a escolha;
- arquivo ausente lê `null` sem warning (primeira execução é normal).

`src/shared/__tests__/ipcChannels.test.ts` já falha sozinho se a constante não aparecer nos dois lados — não precisa de teste novo, mas **confira que ele passa**.

`src/renderer/hooks/__tests__/useActiveRestaurantPreference.test.ts` (novo): lê na montagem, `save` chama o canal, leitura que rejeita resolve `null` sem lançar.

## Critérios de aceitação

- [ ] A loja escolhida é lida e gravada em `ui-preferences.json`, sem arquivo novo
- [ ] Gravar a loja não apaga `theme`, `sidebarWidth` nem `autoDownloadUpdates`
- [ ] Valor inválido no arquivo é ignorado com warning, e a leitura nunca lança
- [ ] `null` apaga a escolha
- [ ] A constante do canal aparece no preload **e** no main, e o `ipcChannels.test.ts` passa
- [ ] O stub do preload em `src/__tests__/setup.ts` tem os dois canais
- [ ] `npm run typecheck`, `npm test` e `npm run lint` sem erro novo

## Implementação

Executada em 2026-12-16, na branch `feat/133-store-identity-active-restaurant`.

### Produção

- `src/main/uiPreferences.ts` — `readActiveRestaurantUuid` / `writeActiveRestaurantUuid`, pelo `writeFields`.
- `src/shared/ipcChannels.ts` — `activeRestaurant: 'store:active-restaurant'` e `setActiveRestaurant: 'store:set-active-restaurant'`.
- `src/main/ipc-events/onActiveRestaurant.ts` e `onSetActiveRestaurant.ts` (novos).
- `src/main/main.ts` (`:61-62`, os dois `ipcMain.handle`) e `src/main/preload.ts` (`:129-133`).
- `src/renderer/hooks/useActiveRestaurantPreference.ts` (novo) — `{ uuid, loaded, save, clear }`.

**Par de canal conferido por `grep`, nos quatro lugares:** `ipcChannels.ts:25-26`, `preload.ts:129-133`, `main.ts:61-62`, `setup.ts:61-62`. Os literais `store:active-restaurant` / `store:set-active-restaurant` só aparecem no `ipcChannels.ts` — nenhum solto. O `ipcChannels.test.ts` passa, com os 2 casos que o `it.each(Object.keys(INVOKE_CHANNELS))` gera sozinho.

### Decisões, com o veredito do review

| Decisão | Veredito |
|---|---|
| `null` no arquivo lê sem warning; string vazia avisa | Certo nas duas metades. `write(null)` **grava** `null` (o `JSON.stringify` só descarta `undefined`), então avisar faria o estado normal pós-logout gritar em todo boot — ao contrário do `readAutoDownloadUpdates` vizinho, onde `null` não é valor que o app grave. `''` é recusado na borda e não sai de caminho nenhum, então só vem de edição à mão: sem o aviso viraria "ninguém escolheu" calado |
| Validação na borda do main ("string não vazia ou `null`") | Certo, e **não** virou validação de formato: nenhum regex, nenhum comprimento |
| O hook expõe `loaded` | Necessário, e o nome tem precedente: `usePrintQueue.ts:12,55-58` tem o mesmo campo com a mesma semântica. Sem ele a 04/05 não separam "ainda lendo" de "ninguém escolheu", e o degrau da RN-07 ou monta cedo ou gira para sempre quando a leitura falha. O `finally` (em vez de `then`) é o que faz falha abrir como "ninguém escolheu" |
| `save`/`clear` adotam só depois de a gravação resolver, e propagam a rejeição | Certo: é o único arranjo em que o estado do React não mente sobre o disco. Inverter a ordem derruba 1 teste. **Gerou um aviso para a task 05** (ordem `PATCH` × gravação), registrado nos Aprendizados |
| Nenhum teste de cleanup do guard de "ainda montado" | Certo, e medido: apagar o guard inteiro deixa os 6 testes verdes e o React 18.3.1 não diz nada |

### O que o review consertou

**A borda do main nasceu sem rede nenhuma.** Medido: apagar a validação inteira de `onSetActiveRestaurant`, com o `logger.error`/rethrow junto, deixava a suíte **1383/1383 verde**. O review acrescentou 7 testes no molde do `printerPreferences.test.ts:223-249`, chamando os handlers **reais** sobre arquivo real: grava pelo canal e lê pelo canal; `null` apaga pelo canal (o caminho do logout da task 04); `it.each` de 4 valores recusados sem escrever arquivo, com `log.warn` e **sem** `log.error`; e write que falhou logando e relançando. Re-mutado depois: tirar a validação derruba 4, tirar o `logger.error`/rethrow derruba 1, `onActiveRestaurant` devolvendo `null` fixo derruba 1.

Também promoveu o bloco novo a `describe` de topo — ele tinha nascido **aninhado** dentro de `describe('auto download updates preference')`, emprestando os hooks de tmpdir do vizinho.

### Verificação

| | Antes (`f9b3039`) | Depois |
|---|---|---|
| `npm run typecheck` | 0 erros | 0 erros |
| `npm run lint` | 0 erros, 1 aviso | 0 erros, 1 aviso (o mesmo) |
| `npm test` | 98 arquivos / 1366 testes | **99 arquivos / 1390 testes** |

O review conferiu o baseline criando worktree descartável em `f9b3039` e rodando a suíte lá: 98/1366, como o briefing dizia.

Mutações: `writeFields` → escrita direta derruba **6** testes, **2 deles os novos** (um inclui uma `futureKey`, que é a RN-11 literal); guard de tipo da leitura → 4; `setActiveRestaurant` fora do `main.ts` → o `ipcChannels.test.ts`; **`activeRestaurant` fora do stub do `setup.ts`** → os 6 testes do hook caem já no `beforeEach`. Esse último é o modo de falha "canal num lado só" visto de dentro do teste; de dentro do app seria `window.electron.activeRestaurant is not a function` **lançado dentro do `useEffect`**, ou seja tela quebrada — é por isso que o stub é obrigatório.

**Não verificado:** Electron real. Que o arquivo em `app.getPath('userData')` sobrevive a fechar/reabrir **e** a sair/entrar é o passo da RN-01 na "Verificação da entrega" do plan, e que o `invoke` real casa com o `handle` em runtime — o gate do `ipcChannels.test.ts` é texto, não comportamento.
