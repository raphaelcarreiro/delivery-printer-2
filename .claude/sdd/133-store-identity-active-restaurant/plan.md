# Plan — Identidade de loja do PDV sob a multiloja da API

**Spec:** [spec.md](./spec.md)
**Issue da feature:** [#133](https://github.com/sgrande-delivery/delivery-printer/issues/133)
**Branch de trabalho:** `feat/133-store-identity-active-restaurant`, cortada de `origin/docs/133-store-identity-active-restaurant` em 2026-12-16 — e **não** de `origin/master`, que ainda não tem a spec (PR [#139](https://github.com/sgrande-delivery/delivery-printer/pull/139) aberto). Uma branch por spec, todas as tasks em sequência, um commit por task e um PR no fim

## Abordagem técnica

A frente é **quase toda do renderer**, com um pedaço pequeno e obrigatório no main: a loja escolhida é preferência por instalação, e preferência por instalação mora em arquivo sob `app.getPath('userData')`, que só o main alcança.

**O que já existe e é reaproveitado, com o caminho:**

| Peça | Onde | Para quê aqui |
| --- | --- | --- |
| `AuthProvider` | `src/renderer/providers/auth.tsx:76` (`requestSession`) e `:127` (`me`) | os dois pontos que hoje chamam `/users/me` e passam a chamar `/whoami` |
| `apiErrorInterceptor` | `src/renderer/services/apiErrorInterceptor.ts:36-40` | onde o 401 de vínculo revogado deixa de virar `history.push('/login')` |
| `SessionStatus` | `providers/auth.tsx:7` | a união que ganha o estado novo de vínculo revogado |
| `ProtectedRoute` | `src/renderer/routes/ProtectedRoute.tsx:13-33` | a escada que ramifica por `sessionStatus`; o estado novo entra como mais um degrau |
| `StateLayout` | `src/renderer/components/layout/StateLayout.tsx` | a moldura das telas de estado, fora do `AppShell` — é onde o estado novo e a escolha de loja vivem |
| `NoConnection` | `src/renderer/components/connection/NoConnection.tsx` | o precedente de tela de estado com ação de retry |
| `uiPreferences` + `writeFields` | `src/main/uiPreferences.ts:55-57` | o read-modify-write onde a chave da loja entra, sem arquivo novo |
| `readJsonObject` | `src/main/jsonObjectFile.ts:50-54` | leitura que nunca lança e nunca escreve |
| `ipcChannels` | `src/shared/ipcChannels.ts:8-31` | onde o par de canal nasce, antes do preload e do main |
| `AppearanceSection` | `src/renderer/components/printer-settings/AppearanceSection.tsx` | o molde exato da seção "Loja": preferência local dentro de uma tela cujo resto é do restaurante |
| `SocketStore` | `src/renderer/services/socket-store.ts:36-77` | `connect(uuid)` com guarda e `disconnect()`; é por aqui que a troca refaz a sala |
| `useAdminSocketEvents` | `src/renderer/hooks/useAdminSocketEvents.ts:50-70` | o `printer_ping` e o `printer_exited`, que a troca precisa refazer |
| `StepHeader` / `UsernameStep` | `src/renderer/components/login/StepHeader.tsx` | a etapa do login é mais um passo no mesmo molde |

**O contrato da API, conferido em produção na tabela `routes` (2026-12-16):**

| Método | Path | `is_public` | Resposta |
| --- | --- | --- | --- |
| `GET` | `api/admin/whoami` | **1** | o usuário + `restaurant` (com `printer_settings`, `configs`, `payment_gateway`) + `restaurants[]` + `permissions[]` |
| `PATCH` | `api/admin/account/active-restaurant` | **1** | `{ access_token, restaurant: {uuid, name}, rule, profile, permissions }` + cookies `token` e `socket-admin-access-token` |
| `GET` | `api/admin/account/restaurants` | **1** | `{ data: [...] }` — **não é necessária**: o `whoami` já devolve a mesma lista |
| `GET` | `api/admin/users/{id}` | 0 | exige `team.user.view` ou `team.role.view` — é o que o app usa hoje |

Cada item de `restaurants[]` (`AccountRestaurantPresenter`): `uuid`, `name`, `alias`, `image`, `rule`, `profile` (`{id, name}` ou `null`), `is_active_view`, `is_root`. Vínculo inativo e loja inativa não aparecem.

O 401 de vínculo revogado, medido em `bootstrap/app.php:161-171`:

```json
{ "status_code": 401, "internal_code": "restaurant_link_revoked",
  "error": "vínculo com a loja revogado", "message": "...", "detail": [] }
```

**Ele não traz o campo `code`** — só o token expirado traz (`bootstrap/app.php:150-151`: `internal_code: "access_token_expired"` **e** `code: "access_token.expired"`). É por isso que o interceptor daqui cai no ramo de "sessão recusada": o tipo `ApiResponseError` (`apiErrorInterceptor.ts:8-12`) declara `code`, `message` e `statusCode`, e o corpo real da API tem `internal_code`, `error` e `status_code`. A distinção se faz por **`internal_code`**.

## Decisões arquiteturais

- **A lista de lojas vem do `whoami`, não do `GET /account/restaurants`.** Uma requisição a menos no caminho que todo PDV percorre, e um estado a menos para ficar defasado. A rota dedicada fica como recurso da API que este app não precisa.
- **O estado de vínculo revogado é um valor novo do `SessionStatus`**, não um booleano ao lado. *Por quê:* dois booleanos paralelos permitiriam os dois verdadeiros ao mesmo tempo, e um estado de sessão é por definição um só. **Correção de 2026-12-16:** a redação anterior justificava isto também dizendo que *"o `tsconfig.web.json` cobra o caso novo na escada"* — e isso foi **medido como falso** na task 02 (ver o aprendizado homônimo). A escada ganha um degrau por estado porque o teste cobra, não porque o compilador cobre.
- **A escolha da loja é uma chave do `ui-preferences.json`, não um arquivo novo.** O módulo já faz read-modify-write e já tem teste; arquivo novo duplicaria o padrão de leitura tolerante por nada. Guarda o `uuid`, não o `id`: é o `uuid` que o socket e o `PATCH` usam.
- **A etapa de escolha vive fora do `AppShell`, na moldura do `StateLayout`.** É a consequência direta da RN-07: o shell é o dono dos hooks de impressão, e ele não pode montar antes de a loja estar decidida. Isso também dispensa rota nova — a escolha é um degrau do `ProtectedRoute`, como o carregando e o sem conexão.
- **A seção "Loja" não entra na barra de alterações não salvas** do `PrinterSettingsForm`, igual à "Aparência": ela não vai para o `PUT /printerSettings` e aplica na hora, depois da confirmação.
- **A reconexão dos sockets mora na mesma task da troca** (05). *Por quê:* `master` publica (CLAUDE.md), e uma troca que não reconecta deixaria o PDV ouvindo a loja antiga enquanto a tela diz outra — pior no ar do que não ter troca.

## Tasks

| # | Task | Issue | Arquivo | Depende de | Status |
|---|------|-------|---------|------------|--------|
| 01 | A sessão passa a ler o `whoami`, e as lojas da conta entram no provider | [#134](https://github.com/sgrande-delivery/delivery-printer/issues/134) | [134-session-reads-whoami.md](./tasks/134-session-reads-whoami.md) | — | executada |
| 02 | Vínculo revogado vira estado legível, em vez de laço de login | [#135](https://github.com/sgrande-delivery/delivery-printer/issues/135) | [135-revoked-link-state.md](./tasks/135-revoked-link-state.md) | — | executada |
| 03 | A loja escolhida como preferência desta instalação | [#136](https://github.com/sgrande-delivery/delivery-printer/issues/136) | [136-store-preference-userdata.md](./tasks/136-store-preference-userdata.md) | — | executada |
| 04 | A etapa de escolha da loja no login, quando a conta tem mais de uma | [#137](https://github.com/sgrande-delivery/delivery-printer/issues/137) | [137-login-store-step.md](./tasks/137-login-store-step.md) | 01, 03 | executada |
| 06 | O vínculo revogado acende a tela durante a sessão, não só ao reabrir o app | [#140](https://github.com/sgrande-delivery/delivery-printer/issues/140) | [140-revoked-link-midsession.md](./tasks/140-revoked-link-midsession.md) | 02 | executada |
| 05 | A seção "Loja" em Configurações troca a loja ativa e reconecta os sockets | [#138](https://github.com/sgrande-delivery/delivery-printer/issues/138) | [138-settings-store-section.md](./tasks/138-settings-store-section.md) | 03 | executada |

Status: `a especificar` → `pendente` → `executada` → `shipped`.

## Ordem de execução

`01 → 02 → 03 → 04 → 05`, e a ordem é escolhida para que **cada commit valha sozinho no ar**, já que `master` publica:

1. **01 primeiro** porque é a única task que **conserta um defeito já vivo** sem depender de nada: a troca para o `whoami` tira o PDV da dependência de uma permissão de gestão de equipe, e as 53 contas medidas param de cair em "sem conexão" ao reabrir. Se a frente parasse aqui, o parque já teria saído no lucro.
2. **02 em seguida**, também autônoma, porque mata o laço mudo. As duas primeiras tasks são robustez e não têm UI nova de escolha — é o que a spec chama de camada 1.
3. **03 antes de 04 e 05** porque as duas gravam e leem a preferência; sem ela, a escolha feita em qualquer das duas evaporaria no próximo login, que é o defeito que a frente existe para matar.
4. **04 antes de 05** porque a primeira escolha é o caminho que garante que o shell não monta na loja errada (RN-07); a troca posterior é conforto em cima disso. Invertido, a 05 entregaria troca para uma instalação que ainda não sabe decidir a primeira loja.
5. **05 por último** porque é a única que mexe em socket já conectado, e é a que mais depende de olho humano (ver "Verificação da entrega").

## Dependências de outros repos

**Nada a esperar.** As três rotas que esta frente consome já existem, são `is_public` e estão **em produção** — conferido na tabela `routes` do banco de produção em 2026-12-16. A [delivery-api#1598](https://github.com/sgrande-delivery/delivery-api/issues/1598) está em `origin/master` de lá. Não há etapa de aprovação e não há mock: implementa-se contra o contrato acima.

**Uma issue precisa nascer na `delivery-api`, e ela não bloqueia esta frente:** quando `admin_users.restaurant_id` perde o vínculo ativo, **os dois ramos** do `ActiveRestaurantResolverService::resolve` falham (com claim, pelo `uuid`; sem claim, pelo fallback na mesma loja default), e a conta fica trancada fora de todo `/api/admin` **sem caminho de volta pela API** — inclusive conta de suporte, porque o `bindActiveRestaurant` roda no `Authenticate`, **antes** do `SUPPORT_BYPASS` do `RoutePermissionDecider`. Foi medido em produção em 2026-12-16, com a conta `admin_users.id = 1` (default na loja 2 sem vínculo, único vínculo na loja 1), e só se resolveu escrevendo no banco. A RN-21 da #1598 garantiu que nenhuma conta **nasce** sem vínculo; não garantiu que a loja default **continue** tendo um. Esta frente não conserta isso — ela só para de transformá-lo em laço mudo (tasks 02).

**Ordem de deploy:** esta frente sobe sozinha e a qualquer momento. Vale lembrar o que o CLAUDE.md diz: **a atualização chega quando o operador fecha o app pela bandeja**, e ele vive lá — pode levar dias, e fechar pela janela (X) não produz `quit` nenhum. Então o conserto do 403 das 53 contas só chega a cada PDV quando aquele PDV for efetivamente fechado.

## Verificação da entrega

Além de `npm run typecheck`, `npm test` e `npm run lint` (baseline: 0 erros e **1** aviso, o `react-hooks/set-state-in-effect` do `Login.tsx:23`):

- **Em `npm run dev`, contra a API de dev** — nunca contra a de produção, porque o `printer_ping` registraria esta máquina como impressora do restaurante (CLAUDE.md):
  - logar com conta de **um** vínculo: o login e o shell não mudam em nada, e nenhuma etapa nova aparece;
  - logar com conta de **dois** vínculos sem escolha salva: a etapa aparece, o shell só abre depois, e o pé da sidebar mostra a loja escolhida;
  - fechar e reabrir: entra direto na loja escolhida;
  - **sair e entrar de novo**: entra direto na loja escolhida — é este o passo que prova a RN-01, e é o único que falha se a preferência não for reaplicada;
  - trocar pela seção "Loja": o diálogo nomeia as duas lojas, e depois de confirmar o `printer_ping` sai com a loja nova.
- **No painel**, conferir que a impressora aparece online na loja nova e **some** da antiga — é o que prova o `printer_exited` da RF-16, e nenhum teste de jsdom o alcança.
- **Vínculo revogado:** desativar o vínculo no banco de dev com o app aberto e conferir que aparece o estado com "sair" e "tentar de novo", e **nunca** a tela piscando. Depois de sair, conferir que a escolha de loja gravada em `ui-preferences.json` foi embora.
- Não encosta em empacotamento nem em autoupdate: **não** precisa empacotar nem abrir o asar.

## Aprendizados que valem para as próximas tasks

### Não existe "conferência de sessão depois do login" — medido na task 01

A task 01 foi escrita afirmando que, depois do login, *"quem traz a lista é a conferência"*. **É falso, e o review apanhou por medição.** Os três fatos, todos em `src/renderer/providers/auth.tsx`:

- `requestSession` roda **uma vez**, no `useEffect` de montagem do provider (`:97-99`);
- `me()` lê o `whoami` mas só chama `applySession` quando o status **não** é `authenticated` (`:147`);
- o `Login.tsx:25` chama `me()` **ao montar**, antes de autenticar — e o `login()` (`:105`) marca `authenticated` direto, com o corpo do `POST /login`, que tem outra forma (`response.data.data`) e **não** traz `restaurants`.

Logo: depois de sair e entrar, `restaurants` fica `[]` pela sessão inteira, e **a task 04 tem de disparar a leitura ela mesma** — a etapa de escolha nunca apareceria no caminho da RF-09, que é justamente o que a RN-07 protege. Virou a RF-04/RF-04a da spec.

O mesmo buraco tem um segundo efeito, menor e já endereçado pela mesma correção: o `logout()` limpa `restaurants`, mas o `login()` não. No caminho em que o `apiErrorInterceptor` empurra `/login` sem o provider sair de `authenticated`, logar com **outra** conta herdaria a lista da anterior.

**Duas formas de sessão alimentando o mesmo estado é a causa raiz.** A correção da task 04 é fazer o login resolver pelo `whoami` como todo o resto, e não acrescentar um terceiro caminho.

### Teste de módulo não cobre a camada de handler IPC — medido na task 03

O `uiPreferences.ts` tinha 10 testes novos sobre arquivo real, e mesmo assim **apagar a validação inteira de `onSetActiveRestaurant` deixava os 1383 testes verdes**. Handler é camada própria: o módulo pode estar coberto e a borda, não.

**Para quem criar handler novo:** teste no molde do `printerPreferences.test.ts:223-249` — grava pelo canal e lê pelo canal, recusa sem escrever arquivo, e write que falhou loga e relança. Chamando os **handlers reais** sobre arquivo real, não mock.

### O guard de "ainda montado" num hook de promessa única não tem consequência observável

Medido na task 03: apagar o guard inteiro (`alive`, os dois `if` e o retorno do efeito) deixa os 6 testes do hook **verdes**, e o React 18.3.1 não diz nada. É o mesmo fundo do aprendizado da task 06. O guard fica por ser o padrão do `usePrinterPreferences` e por custar nada — **mas não escreva teste para ele**, porque seria rede vazia.

### A troca em serviço precisa de um terceiro estado, e as duas caudas são conhecidas — medido na task 05

O `StoreGate` fica montado a sessão inteira, então a seção "Loja" é o segundo escritor da preferência **e** do `PATCH`. **`createSharedStore` sozinho não basta:** sem o `switching` (que guarda o **alvo** da troca, não um booleano — a versão booleana soltava cedo demais, porque preferência A e ativa A coincidem no início) o gate lê `{switch, B}`, dispara o próprio `PATCH` em paralelo e troca o shell por um carregando, **desmontando a seção no meio da sequência**. Medido: mutar o congelamento derruba 2 testes, e o DOM da falha mostra o `StateLayout` no lugar do shell.

Em troca, a soltura depende de a lista do `whoami` marcar o alvo como `is_active_view`, e isso tem **duas caudas medidas**:

- **(a) se nunca marcar, a flag fica presa pela sessão.** A troca vira no-op **silencioso** e a RF-11/RF-12 ficam suspensas — mas o PDV segue imprimindo pela loja da sessão, tela, sockets e sessão concordam, e o operador **consegue tentar de novo** (o `running` não bloqueia). O "para sempre" é só da sessão: o store zera no desmonte do último leitor.
- **(b) na dupla falha** (`PATCH` falha **e** a restauração do arquivo também), o gate reaplica B, o `PATCH` falha de novo e o shell é **substituído pela tela de escolha**, com os três sockets caindo no desmonte.

**Soltar o `switching` mais cedo (num `finally`) elimina (a) e agrava (b)** — foi medido e descartado. Não soltar quando a restauração falha troca (b) por "o arquivo fica em B sem o operador saber e a troca acontece sozinha num reinício": pior, porque é silenciosa.

### A invariante que nenhuma task documentou: quem pode escrever a loja ativa

Vista só na junção das seis tasks. Hoje há **dois escritores do `PATCH /account/active-restaurant`** (o `StoreGate` reaplicando, e a seção trocando) e **dois escritores do arquivo** (o store compartilhado e o `logout()`, que chama `window.electron.setActiveRestaurant(null)` direto). Os quatro caminhos convergem **porque o `switching` serializa os dois `PATCH`**.

**Escritor novo do `PATCH` entra pelo `useStoreSwitch`, nunca ao lado dele** — trocar pela bandeja, hoje fora do escopo da spec, é o candidato óbvio a violar isso. E se uma task futura mantiver um leitor montado através do logout, o uuid antigo sobrevive em memória, porque esse caminho não passa pelo store.

### Mock de hook de socket esconde a metade "reconecta" — medido na task 05

O teste de integração da seção mocka `useAdminSocket`/`usePrintingOrder`/`usePrintingBoard`, então ele prova a troca e **não** prova a reconexão. A metade "reconecta" da RF-15 ficou **sem asserção nenhuma** até o review escrever o `socketRoomPerSession.test.ts`: sem ela, trocar a dependência do efeito por `[]` deixa **os três sockets no chão depois da troca, em silêncio** — o pior desfecho desta task. Mutação `[restaurant]` → `[]` no `useOrderSocket` derruba 1 teste.

### Nome de módulo que difere de um componente vizinho só no caso da primeira letra quebra o CI do Windows

Medido no review da task 04, e **não é teoria**: `storeChoice.ts` e `StoreChoice.tsx` no mesmo diretório diferem só na primeira letra, e os resolvedores tentam `.ts` **antes** de `.tsx`. Num filesystem insensível a caso, `import StoreChoice from './StoreChoice'` resolve para o **módulo errado**. O review montou o par num DrvFs (`/mnt/c`, insensível por padrão) e rodou o TypeScript deste repo: `TS2613` + `TS1149`, `tsc exit=2`.

**O `ci.yml` roda a matriz `[ubuntu-latest, windows-latest]` e o job de release do `publish.yml:81` roda em `windows-latest`** — conferido. Então o PR abriria vermelho no Windows e o **build de release quebraria**, com o `npm run typecheck` local saindo 0 o tempo todo. Renomeado para `storeDecision.ts`, que é o precedente da base para módulo puro dentro de pasta de feature (`historyView.ts`, `queueView.ts`, `printerView.ts`).

**Regra para as próximas:** módulo e componente no mesmo diretório não compartilham *stem*. O typecheck desta máquina **não** protege disso.

### Efeito que depende de `preference`, de `fail` ou de qualquer objeto de provider PRECISA de guard por ref

Medido no review da task 04, e é mais grave do que parecia: o `MessagingProvider` entrega um **objeto literal novo a cada render** (`providers/messaging.tsx:59-63`), e o `handleOpen` muda de identidade quando `open` muda. Logo `fail` muda de identidade, o efeito reexecuta, e no `StoreGate` isso significava: reaplicação falha → toast → re-render do provider → efeito de novo → **`PATCH` repetido**. Laço de verdade, em produção, **invisível no teste**, porque o teste mocka o messaging com objeto estável.

A ref `attempted` é o padrão desta base para isso. Mutá-la derruba 2 testes, um com `expected called 1 times, but got 2 times`.

### O `StoreGate` fica montado a sessão inteira — a task 05 PRECISA de `createSharedStore`

O plan dizia que *"o degrau da task 04 vive fora do `AppShell` e desmonta antes de a seção da task 05 existir"*. **Falso:** o `StoreGate` envolve o shell (`return <>{children}</>`), então fica montado.

Consequência concreta, traçada pelo review: a seção "Loja" grava `B`, o gate continua com `A` em memória (porque `useActiveRestaurantPreference` é `useState` local), a lista volta do `reloadSession` com `B` ativa, o gate resolve `{switch, A}` com `attempted` ainda nulo e **dispara um `PATCH` de volta para A**. O PDV voltaria sozinho para a loja antiga.

**Então o "se a 05 precisar, é `createSharedStore`" virou "precisa".** Dois consumidores simultâneos da mesma chave não podem ser `useState` local.

### Gravar a preferência vem ANTES do `PATCH`, não depois — para a task 05

O `save()`/`clear()` da task 03 só adota o valor depois que a gravação resolve, e **propaga** a rejeição de propósito (só a leitura é tolerante). Consequência que a task 05 precisa resolver: se ela fizer `PATCH /account/active-restaurant` **antes** do `save()` e a gravação falhar, a sessão fica na loja nova com o arquivo na antiga — e o próximo login troca de volta **sem nada dito**, que é exatamente o sintoma que originou esta feature.

Ordem segura: **gravar primeiro**. Se por algum motivo o `PATCH` vier antes, falha de gravação é erro visível pelo `useMessaging()` e a sessão tem de ser revertida.

### O hook de preferência é estado local, e já nasce com dois consumidores previstos

`useActiveRestaurantPreference` é `useState`, não `createSharedStore`: dois consumidores montados ao mesmo tempo divergem, porque um `save()` num não atualiza o outro. Hoje não acontece — o degrau da task 04 vive fora do `AppShell` e desmonta antes de a seção da task 05 existir. **Se a 05 precisar que a sidebar, ou outra tela montada junto, leia a mesma chave, é `createSharedStore`.** O `usePrinterPreferences` documenta essa premissa numa linha; este hook ainda não.

### Teste de cleanup que espera o aviso do React é rede vazia — medido na task 06

**O React 18 não acusa mais `setState` em componente desmontado.** A task 06 prescrevia o teste "avisar depois do unmount não chama `setState`, sem o cleanup o React acusa", e o review **mediu as duas metades**: com o cleanup mutado, exatamente esse teste **passa** (React 18.3.1), e o substituto — contar inscrições ativas por mock parcial do módulo que expõe o `on*` — cai em 1 teste.

**Para as tasks 03, 04 e 05, que todas trazem hook novo:** o que se observa é a **inscrição ativa**, não o protesto do React. Teste de cleanup que se apoia em `console.error` não prende nada.

### A idempotência por updater que devolve o mesmo valor não é render zero

`setSessionStatus(s => s === 'authenticated' ? 'store-unlinked' : s)` é a forma certa, mas o número exato, sondado no review: consumidor nenhum re-renderiza e **efeito nenhum roda de novo** — e o componente **dono do estado** ainda pode renderizar **uma** vez a mais antes de desistir (é a ressalva documentada do React). Comentário que prometer "sem render nem efeito" está errado.

### O vínculo revogado tranca até o `/logout` — medido na `delivery-api`

`POST /logout` está dentro de `Route::middleware('admin.jwt.auth')` (`app/Modules/Auth/routes/admin-routes.php:31-34`), e o alias é o `App\Http\Middleware\Authenticate` (`bootstrap/app.php:65`) — onde o `bindActiveRestaurant` roda e lança. Com o vínculo revogado, **sair também responde 401**, e o `logout()` do provider rejeitava sem tratamento: a tela da task 02 nasceria sem saída.

A task 02 resolveu com um `catch` **estreito**, que engole só este 401 e rejeita qualquer outra falha (preso por teste). O cookie revogado fica no cliente, o que é inofensivo porque o `POST /login` o sobrescreve.

**Para a task 03 em diante:** quando a preferência de loja existir, a RN-05 manda o `logout` limpá-la — e a limpeza tem de cobrir **os dois** caminhos do `logout`, inclusive o do 401 engolido.

### A escada do `ProtectedRoute` não é exaustiva para o compilador — medido na task 02

O plan afirmava que o typecheck cobraria degrau faltante. **É falso.** Medido removendo o degrau `store-unlinked`: `npm run typecheck` sai **0**, e o que cai são 4 testes. O último `return` da escada é um **catch-all** para o `AppShell`, então valor novo na união `SessionStatus` sem degrau próprio **monta o shell em silêncio** — que é exatamente o caso de dano físico da RN-07: o PDV imprimindo pela loja errada sem nada na tela.

**Consequência para as próximas tasks:** valor novo na união exige **um teste por valor**, e a união é a única coisa que lembra o próximo a olhar. Não confie no `tsc` aqui — a mesma lição do CLAUDE.md sobre o guard de fronteira só existir numa direção.

### A rede de teste tem de cobrir cada chamada, não a rota "em geral"

Ainda na task 01: `requestSession` e `fetchPrinterSettings` tinham asserção, e o `me()` **não**. Trocar só o `me()` de volta para `/users/me` passava a **suíte inteira** — 96 arquivos, 1341 testes, zero falha. Asserção por chamada, com `toHaveBeenNthCalledWith` quando há mais de uma no mesmo teste; "a rota certa é chamada em algum lugar" não é rede.

### A adjacência com a spec 123, que ainda está `pendente`

A [#123](https://github.com/sgrande-delivery/delivery-printer/issues/123) (*"O login deixa de sondar o e-mail na API"*) tem a task [#124](https://github.com/sgrande-delivery/delivery-printer/issues/124) em `pendente` e **mexe nos mesmos arquivos**: ela tira o `checkEmail` do `providers/auth.tsx` (interface, implementação, valor e dependências do `useMemo`) e mexe no `Login.tsx`. Esta frente mexe no mesmo provider (`requestSession`/`me`) e acrescenta uma etapa ao login.

Não há conflito de intenção, mas há conflito **textual** garantido no `auth.tsx` e nos rótulos de passo do login — hoje `"Passo 1 de 2"` e `"Passo 2 de 2"` (`UsernameStep.tsx:15`, `PasswordStep.tsx:40`). Quem executar a segunda das duas frentes rebaseia; quem escrever a task 04 **não** deve presumir dois passos fixos no texto.
