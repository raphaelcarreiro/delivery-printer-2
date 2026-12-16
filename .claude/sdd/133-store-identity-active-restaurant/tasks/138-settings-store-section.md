# 138 — A seção Loja em Configurações troca a loja ativa e reconecta os sockets

**Issue:** [#138](https://github.com/sgrande-delivery/delivery-printer/issues/138)
**Feature:** [Identidade de loja do PDV sob a multiloja da API](../spec.md) — issue #133
**Tipo:** feature
**Processo:** renderer
**Depende de:** 03 (#136); usa o serviço e a decisão da 04 (#137)
**Status:** executada
**Branch:** `feat/133-store-identity-active-restaurant`, cortada de `origin/docs/133-store-identity-active-restaurant` em 2026-12-16

## Objetivo

Dar ao operador um jeito de trocar a loja deste computador depois da primeira escolha, atrás de uma confirmação que nomeia as duas lojas — e fazer a troca realmente mudar a sala dos três sockets e o `printer_ping`, avisando a loja antiga de que esta impressora saiu.

## Contexto

- Cobre **RF-13** a **RF-16** e as **RN-06** e **RN-08** da spec.
- **Por que a confirmação e a reconexão vão na mesma task:** `master` publica (CLAUDE.md), e uma troca que muda a sessão sem reconectar deixaria o PDV **ouvindo a loja antiga** enquanto a tela diz outra — pior no ar do que não ter troca nenhuma. Quebrar em duas produziria um commit que, sozinho em produção, imprime pela loja errada.
- **Por que trocar o uuid não basta** (RN-06). O `SocketStore.connect(id)` tem guarda (`src/renderer/services/socket-store.ts:36-39`: `if (this.socket) return`) e a sala é escolhida **no aperto de mão**, pelo `auth: { 'x-restaurant-uuid': id }` (`:72-76`, usado em `:52`). Chamar `connect` com o uuid novo num store já conectado **não faz nada**: o guarda retorna cedo e o socket continua na sala antiga. É preciso `disconnect()` e conectar de novo, nos **três** namespaces (`useAdminSocket`, `useOrderSocket`, `useBoardSocket`), que são três singletons de módulo independentes.
- **A impressora fantasma** (RF-16). O `printer_ping` é o que acende "impressora online" no painel (`src/renderer/hooks/useAdminSocketEvents.ts:50-70`, a cada 30 s). Sem avisar a loja antiga, ela fica com uma impressora que nunca mais responde. O aviso é o mesmo `printer_exited` que o `before-quit` já emite (`:40-47`), e ele **compara o uuid cru com o da sala do aperto de mão** — mandar objeto faz o gateway responder `IGNORED` sem erro visível. O `ack` pode vir `{ message: 'IGNORED' }`: logue, não trave a troca por causa dele.
- **A ordem importa:** avisar a loja antiga **antes** de desconectar — depois do `disconnect()` não há socket para emitir. A sequência é `printer_exited` na loja antiga → `disconnect()` nos três → `PATCH` → gravar → reconferir a sessão → os hooks reconectam com o `restaurant.uuid` novo (os três `useEffect` já dependem de `restaurant`, `useAdminSocket.ts:10-14`).
- **A seção é preferência local numa tela cujo resto é do restaurante** — exatamente o caso do `AppearanceSection` (`src/renderer/components/printer-settings/AppearanceSection.tsx`), que é o molde literal: mesma estrutura de `<section aria-labelledby>`, mesmo texto de "vale só neste computador", mesma decisão de **ficar fora da barra de alterações não salvas** do `PrinterSettingsForm`, porque não vai no `PUT /printerSettings`.
- **Onde ela entra:** `PrinterSettings.tsx` renderiza `<AppearanceSection />` em **dois** lugares — no `fallback` de settings ilegíveis (`:43`) e como filho do formulário (`:50`). A seção Loja vai nos dois, pelo mesmo motivo: trocar de loja é justamente o que resolve "as configurações deste restaurante não vieram completas", quando a causa é o PDV estar apontado para a loja errada.
- **Com um vínculo só** (RF-14) a seção mostra a loja atual como leitura, sem controle de troca. Não escondê-la: é a informação que o suporte confere ao telefone antes de procurar defeito em impressora — a mesma razão que criou a linha do nome da loja na sidebar (spec 62).
- A fila durável **não** é esvaziada na troca: trabalho pendente é comprovante que a loja antiga pediu e ainda não saiu. Imprimir o que já estava na fila é o comportamento certo, e descartar seria perder papel que o restaurante espera. Fora do escopo mexer nisso.

## Mudanças

### 1. A seção

`src/renderer/components/printer-settings/StoreSection.tsx` + `.module.css` (novos), no molde do `AppearanceSection`:

- título `Loja`, e a linha de "vale só neste computador, não muda o painel nem outras máquinas";
- a loja atual em destaque (`restaurant.name` do `useAuth()`);
- com mais de um vínculo, a lista das outras lojas como opções e um botão de trocar;
- com um vínculo só, a loja atual como leitura e nada mais.

`src/renderer/components/printer-settings/PrinterSettings.tsx` (alterado): `<StoreSection />` ao lado de `<AppearanceSection />`, nos dois pontos (`:43` e `:50`).

### 2. O diálogo

`src/renderer/components/printer-settings/StoreSwitchDialog.tsx` + `.module.css` (novos), no molde do `RestartDialog` (`src/renderer/components/updates/RestartDialog.tsx`), que é o diálogo que esta base já tem.

O texto **nomeia as duas lojas** e diz o que muda (RN-08) — nada de "tem certeza?":

> Este computador vai parar de imprimir os pedidos de **&lt;loja atual&gt;** e passar a imprimir os de **&lt;loja nova&gt;**. No painel, a impressora vai aparecer online em &lt;loja nova&gt;.

Com o aviso de que os comprovantes que já estão na fila continuam saindo.

### 3. A troca

`src/renderer/hooks/useStoreSwitch.ts` (novo), dono da sequência inteira — numa função, não espalhado pela tela, porque a **ordem** é a regra:

```ts
// A ordem é a regra desta task, e cada passo existe por um motivo medido:
//  1. printer_exited na loja antiga   -> senão o painel fica com impressora fantasma lá (RF-16)
//  2. disconnect() nos TRÊS stores    -> connect() tem guarda, trocar o uuid sem desconectar não muda sala (RN-06)
//  3. gravar a escolha                -> ANTES do PATCH: senão sessão e arquivo discordam e o próximo
//                                        login volta para a loja default, em silêncio (RN-01)
//  4. PATCH account/active-restaurant -> troca a visão da sessão e renova os cookies
//  5. reconferir a sessão             -> o PATCH devolve só {uuid, name}; printer_settings vem do whoami
// Os hooks de socket reconectam sozinhos quando `restaurant` muda.
```

**Corrigido em 2026-12-16:** a lista acima dizia `PATCH` antes de gravar, contradizendo a seção "Gravar antes do `PATCH`" mais abaixo nesta mesma task. Vale **gravar antes**, como a task 04 resolveu o mesmo impasse: o estado ruim durável (arquivo numa loja, sessão em outra, troca de volta no próximo login **sem nada dito**) é pior que o transitório, e a restauração desfaz o transitório.

Falha ao **gravar**: nada é trocado; reconectar na loja antiga e a mensagem vai pelo `useMessaging()`. Falha no **`PATCH`** com a gravação já feita: **restaurar a preferência anterior** (como o `confirm` da task 04), reconectar na loja antiga e avisar — nunca deixar o arquivo apontando para uma loja que a sessão não adotou.

O `SocketStore` precisa expor o suficiente para o passo 2; se for preciso método novo, ele entra **no store**, não como acesso ao socket cru pela tela.

### A preferência tem de virar `createSharedStore` — medido na execução da task 04

Acrescentado em 2026-12-16. O plan supunha que o degrau da task 04 desmontaria antes de esta seção existir. **É falso:** o `StoreGate` envolve o shell (`return <>{children}</>`) e **fica montado a sessão inteira**. Logo esta task cria o **segundo** consumidor simultâneo de `useActiveRestaurantPreference`, que é `useState` local.

O rastro concreto, traçado no review da task 04, se nada mudar: esta seção grava `B` → o gate continua com `A` em memória → a lista volta do `reloadSession` com `B` ativa → o gate resolve `{switch, A}` com `attempted` ainda nulo → **dispara um `PATCH` de volta para `A`**. O PDV voltaria sozinho para a loja antiga, que é o sintoma que originou a feature inteira.

**Converter `useActiveRestaurantPreference` para `createSharedStore` faz parte desta task**, e o critério abaixo cobra. Siga o padrão do `SocketStore`/dos stores de módulo já existentes; o `usePrinterPreferences` documenta numa linha a premissa oposta ("uma tela só lê isto"), e esse comentário precisa deixar de valer aqui.

### Dois cuidados que as tasks anteriores já pagaram

- **Efeito que depende de `preference`, de `fail` ou de objeto de provider precisa de guard por ref.** O `MessagingProvider` entrega objeto literal novo a cada render (`providers/messaging.tsx:59-63`), e no `StoreGate` isso produzia `PATCH` em laço — invisível no teste, porque o teste mocka o messaging com objeto estável.
- **Gravar antes do `PATCH`**, e restaurar a preferência anterior se o `PATCH` falhar, como o `confirm` da task 04 faz. A ordem inversa deixa arquivo e sessão em lojas diferentes, e o próximo login troca de volta sem nada dito.

## Testes

`src/renderer/components/printer-settings/__tests__/StoreSection.test.tsx` (novo):

- com um vínculo: mostra a loja e **não** mostra controle de troca;
- com dois: mostra as opções, e trocar abre o diálogo **sem** chamar o `PATCH` antes de confirmar — a asserção da RN-08, e a que falha se alguém ligar o clique direto na troca;
- cancelar o diálogo não chama nada;
- asserções de classe por `styles.<chave>`, nunca por substring literal.

`src/renderer/hooks/__tests__/useStoreSwitch.test.ts` (novo) — a ordem, que é o coração:

- o caminho feliz chama, **nesta ordem**, `printer_exited` → `disconnect` → `PATCH` → gravar → reconferir. Afirmar a ordem relativa (`invocationCallOrder` do vitest, ou um array de registro), não só que foram chamados;
- `printer_exited` vai com o uuid **cru**, não objeto;
- `PATCH` que falha não grava e reconecta a loja antiga;
- `ack` com `IGNORED` registra e **não** impede a troca.

`src/renderer/components/layout/__tests__/shellSockets.test.tsx` (alterado), que já cobre os sockets do shell: depois da troca, os três stores conectam com o uuid novo. Verificar por mutação que tirar o `disconnect()` **falha** o teste — sem isso o teste passa com o bug, porque `connect()` retorna cedo em silêncio.

## Critérios de aceitação

- [ ] `useActiveRestaurantPreference` virou `createSharedStore`, e há teste provando que dois consumidores montados ao mesmo tempo veem a mesma escolha depois de um `save`

- [ ] A seção Loja aparece em Configurações, nos dois caminhos da tela
- [ ] Com um vínculo só, ela é leitura e não oferece troca
- [ ] Trocar abre diálogo que **nomeia as duas lojas**; o `PATCH` só sai depois de confirmar
- [ ] Depois da troca, os três namespaces estão na sala da loja nova e o `printer_ping` sai com ela
- [ ] A loja antiga recebe `printer_exited`, com o uuid cru, **antes** do disconnect
- [ ] Falha do `PATCH` não grava a escolha e volta para a loja antiga
- [ ] A fila durável não é esvaziada pela troca
- [ ] `npm run typecheck`, `npm test` e `npm run lint` sem erro novo
- [ ] Conferido no painel: a impressora aparece online na loja nova e **some** da antiga

## Implementação

**Concluída em:** 2026-12-16

### Processos tocados

renderer

### Arquivos criados/alterados

- `src/renderer/services/socket-store.ts` — `emitWithAck(event, payload, timeoutMs)`: resolve `undefined` sem conexão viva, rejeita no timeout
- `src/renderer/services/socketStores.ts` (novo) — os três `SocketStore` singletons, antes privados dentro de cada hook; `useAdminSocket`/`useOrderSocket`/`useBoardSocket` passam a importá-los
- `src/renderer/hooks/useActiveRestaurantPreference.ts` — `createSharedStore`; estado ganha `switching: string | null` (a loja alvo da troca em andamento) e `setSwitching`
- `src/renderer/hooks/useStoreSwitch.ts` (novo) — a sequência inteira
- `src/renderer/components/store/StoreGate.tsx` — congela a decisão enquanto `switching !== null` e solta quando a lista mostra o alvo como ativo
- `src/renderer/components/printer-settings/StoreSection.tsx`, `StoreSwitchDialog.tsx` + `.module.css` (novos); `PrinterSettings.tsx` monta a seção nos dois pontos
- Testes: `useStoreSwitch.test.ts`, `StoreSection.test.tsx` (integração com `AuthProvider` + `ProtectedRoute` reais), `socketStoreEmitWithAck.test.ts`, caso de dois leitores em `useActiveRestaurantPreference.test.ts`; `PrinterSettings.test.tsx` ajustado (mock de `restaurants`; texto "vale só neste computador" agora existe em duas seções)

### Canais IPC / sockets / env

Nenhum canal novo. `printer_exited` emitido no `/admin` com o uuid cru, ack logado se `IGNORED`. Nenhuma variável de ambiente.

### Decisões que tomei por conta própria

- **Premissa errada da task, medida:** gravar antes do `PATCH` faz o `StoreGate` (montado) ler `{switch, B}` e disparar **o próprio PATCH em paralelo** e trocar o shell por um carregando, desmontando a seção no meio da troca. Só `createSharedStore` não resolve; por isso o `switching`. Prendido por teste de integração (mutar o congelamento do gate derruba 2).
- Duplicação do `RestartDialog` em vez de extrair primitivo: não mexi em componente já testado fora do escopo.
- Ícone `print` no diálogo: não há ícone novo (a fonte é recorte).

### O que o review acrescentou

1. **A rede de CSS do diálogo e da seção, que não existia.** Medido: renomear `.panel` e `.queue` no `StoreSwitchDialog.module.css` deixava os 1450 testes **verdes** — `className={styles.x}` puro não é pego pelo `expectNoUndefinedClasses`, porque o React omite o atributo (é o mesmo achado da task 04). Idem para `.root`, `.local`, `.current`, `.currentLabel` e `.actions` da seção. Entraram o `StoreSwitchDialog.test.tsx` (no molde do `RestartDialog.test.tsx`: modal nomeado, Esc e véu, nada fecha com `busy`, Tab preso, uma classe por elemento de layout) e asserções de classe na `StoreSection.test.tsx`. Com elas, a mesma mutação derruba 5.
2. **A reconexão, que era o único passo da RF-15 sem asserção.** `socketRoomPerSession.test.ts` prende o contrato de que os três namespaces conectam com o uuid da loja que a sessão adotou — a metade da troca que nenhum teste cobria, porque a `StoreSection.test.tsx` mocka os hooks de socket. Mutação: dependência `[restaurant]` → `[]` no `useOrderSocket` derruba 1.

### Verificação

- typecheck 0; lint 0 erros, 1 aviso (o `Login.tsx`); testes **107 arquivos / 1457** (o implementador entregou 105/1450; o review acrescentou 2 arquivos e 7 testes, nenhuma mudança de produção).
- Mutações refeitas no review: `disconnect` do `orderStore` fora → 3; `printer_exited` depois do `disconnect` → 2; congelamento do gate fora → 2; o hook de preferência de volta a `useState` local (com a mesma interface) → **3**, em 3 arquivos, inclusive a integração que prova o `PATCH` de volta para a loja antiga.
- Não verificado: Electron real, painel (impressora online na loja nova e some da antiga), contraste.

## Pendências que esta task deixa registradas

Nenhuma bloqueia o merge; as três primeiras são candidatas a task própria.

- **`base/Dialog` com prop `busy`.** O `StoreSwitchDialog.module.css` é **idêntico em 81 das 83 linhas** ao do `RestartDialog`, e o focus trap (`FOCUSABLE`, foco/devolução, `handlePanelKeyDown`) foi copiado linha a linha. O próprio `RestartDialog.tsx:16-17` diz que *"a primitive is born when the pattern shows up in two places"* — **este é o segundo lugar**. Não foi extraído aqui porque mexeria num componente do caminho de autoupdate, numa task cujo merge publica.
- **`StoreSection.tsx` tem dois componentes no mesmo arquivo** (`StoreSwitcher` + `StoreSection`), e é o único arquivo do renderer assim. A separação está **certa** e é funcional — isolar o `StoreSwitcher` é o que cumpre a RN-09 de não ler a preferência com um vínculo só, e há teste provando `activeRestaurant` não chamado. O que diverge da casa é só o arquivo; mover faria importar o CSS do vizinho, o que a regra também não gosta.
- **As duas caudas do `switching`** (flag presa; dupla falha levando à tela de escolha), registradas nos "Aprendizados" do plan com o que foi medido de cada alternativa.
- **Reentrância é por instância do hook, não por store:** sair de Configurações durante o "Trocando..." e voltar leva o `running` ref junto, e uma segunda troca pode sobrepor a primeira. Janela de centésimos, e o estado converge no último `reloadSession`. O `attempted` do gate tem a mesma propriedade, já documentada na task 04.
- `handleConfirm` usa `.then().finally()` sem `.catch()` — pelo contrato o `useStoreSwitch` nunca rejeita; só um `throw` síncrono em `disconnect()` escaparia.
