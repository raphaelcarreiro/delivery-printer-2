# 138 — A seção Loja em Configurações troca a loja ativa e reconecta os sockets

**Issue:** [#138](https://github.com/sgrande-delivery/delivery-printer/issues/138)
**Feature:** [Identidade de loja do PDV sob a multiloja da API](../spec.md) — issue #133
**Tipo:** feature
**Processo:** renderer
**Depende de:** 03 (#136); usa o serviço e a decisão da 04 (#137)
**Status:** pendente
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
//  3. PATCH account/active-restaurant -> troca a visão da sessão e renova os cookies
//  4. gravar a escolha                -> senão o próximo login volta para a loja default (RN-01)
//  5. reconferir a sessão             -> o PATCH devolve só {uuid, name}; printer_settings vem do whoami
// Os hooks de socket reconectam sozinhos quando `restaurant` muda.
```

Falha em 3: nada é gravado, nada é desconectado permanentemente (reconectar na loja antiga) e a mensagem vai pelo `useMessaging()`. Falha em 4 com 3 já feito: a sessão **está** na loja nova e o arquivo não — avisar que a troca valeu para esta sessão mas não foi lembrada, em vez de fingir sucesso.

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
