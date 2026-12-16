# Spec — Identidade de loja do PDV sob a multiloja da API

**Status:** rascunho
**Criada em:** 2026-12-16
**Escopo:** renderer + main (preferência por instalação)
**Issue:** [#133](https://github.com/sgrande-delivery/delivery-printer/issues/133)

## Contexto

A `delivery-api` entregou a conta de painel multi-loja ([delivery-api#1598](https://github.com/sgrande-delivery/delivery-api/issues/1598)), e ela **já está em `master` e em produção** — a tabela `admin_user_restaurants` tem 304 linhas. A frente inverteu quem decide a loja: antes ela saía de `admin_users.restaurant_id`; agora sai do **claim `restaurant_uuid` do token**, validado contra os vínculos da conta a cada requisição, *fail-closed* (`Authenticate::bindActiveRestaurant` → `ActiveRestaurantResolverService::resolve`). Sem claim, cai na loja default; claim sem vínculo ativo responde **401 `restaurant_link_revoked`**.

Este app foi escrito sob a premissa contrária, e ela está escrita: a spec 62 pôs em "Fora do escopo" que *"Uma instalação atende uma loja; trocar é sair e entrar"*. As duas metades dessa frase quebraram. Sair e entrar **não** leva a uma loja escolhida — o `POST /login` cunha o claim a partir da loja default (`AdminUser::getJWTCustomClaims()` lê `restaurant()->value('uuid')` fresco da linha) —, e uma conta agora pode legitimamente ter N lojas.

Isso não é teoria: é como o defeito foi descoberto. Logado com a conta de suporte, o app mostrava no pé da sidebar uma loja que não era a do balcão — a loja em que a conta estava estacionada, porque o `change-restaurant` do suporte grava `restaurant_id` na linha e o backfill da #1598 criou o vínculo com o valor daquele instante.

Três medições de produção (2026-12-16, usuário só-leitura `claude_ro`) decidem o desenho:

- **O 401 vira um laço de login mudo, e já aconteceu.** Com a loja default sem vínculo ativo, **os dois ramos** do resolver falham: com claim, `findActiveByUserAndRestaurantUuid` não acha; sem claim, o fallback usa a mesma loja default e `findActiveByUserAndRestaurant` também não acha. Toda requisição de `/api/admin` responde 401, o `apiErrorInterceptor` (`src/renderer/services/apiErrorInterceptor.ts:36-40`) empurra `/login` para todo 401 cujo `code` não é `access_token.expired`, o `POST /login` é `is_public` e funciona, o `Login.tsx:21-28` navega para `/`, e o `ProtectedRoute` devolve ao login na requisição seguinte. A tela pisca, **nada é dito** e a loja não imprime. E a RF-19 da #1598 diz que desativar um vínculo *"derruba a sessão na requisição seguinte"* — então esse 401 é caminho legítimo, não corrupção de dado.
- **A rota que o app usa para conferir a sessão exige permissão de gestão de equipe.** `GET /users/me` casa com `admin.admin-user.show-admin-user` (`GET api/admin/users/{id}`, sem `whereNumber`; o `'me'` é tratado dentro do `ShowAdminUserUseCase`). Medido na tabela `routes`: `is_public = 0`, vinculada a `team.user.view` e `team.role.view`. **53 contas ativas com `rule = admin-admin`** estão em perfis sem nenhuma das duas (os perfis "garçom" das lojas 6, 18, 148, 186 e 188, e um perfil "caixa" na loja 18). Para elas o login funciona — o `login()` marca a sessão com a resposta do próprio `POST /login`, sem passar pelo `/users/me` — e o app quebra **ao reabrir**: 403, que o `isSessionRefused` (`providers/auth.tsx:20-26`) não trata como deslogado, vira `unreachable`, e o PDV fica em "sem conexão ao servidor" com retry a cada 12 s. O ciclo é funciona-depois-do-login / quebra-ao-reabrir / conserta-quando-o-token-expira.
- **O parque ainda é de uma loja só.** 301 das 302 contas têm exatamente **um** vínculo ativo, e as **duas** contas multi-loja de hoje estão ambas em `config('support.emails')`. Nenhum cliente pagante tem duas lojas. Então o seletor é preparação, e a robustez é o que paga na hora.

`GET /api/admin/whoami` resolve as duas primeiras de uma vez: é `is_public = 1` (passa para qualquer admin autenticado, sem chave), devolve o mesmo usuário e restaurante que o `/users/me` — com `printer_settings`, e ainda `configs` e `payment_gateway`, que o `/users/me` não anexa — e **mais `restaurants[]`**, a lista dos vínculos da conta.

## Objetivo

O PDV passa a ter identidade de loja própria: a sessão é lida do `whoami`; quando a conta tem mais de um vínculo, a instalação escolhe de qual loja aquele balcão é, e a escolha é reaplicada depois de cada login em vez de voltar à loja default; e o vínculo revogado passa a ser um estado legível na tela, com saída para o login, em vez de um laço mudo.

## Requisitos funcionais

### A sessão

- **RF-01** — A conferência de sessão passa a ser `GET /whoami`, nas duas chamadas que hoje usam `GET /users/me` (`providers/auth.tsx:76` e `:127`). Nenhuma chamada a `/users/me` sobra em `src/`.
- **RF-02** — O `restaurant` da sessão continua saindo da mesma resposta, e o `printer_settings` continua chegando por ele — a tela de Configurações de impressão não muda de fonte.
- **RF-03** — A resposta do `whoami` passa a alimentar também a **lista de lojas da conta** (`restaurants[]`), disponível no `useAuth()`.
- **RF-04** — **O caminho do login também resolve a sessão pelo `whoami`.** Corrigida em 2026-12-16, na execução da task 01: a redação anterior dizia que o `POST /login` continuava marcando a sessão com a resposta dele "e o que muda é a conferência posterior" — e **não existe conferência posterior**. Medido: `requestSession` roda uma única vez, no `useEffect` de montagem do provider (`auth.tsx:97-99`); o `me()` só aplica quando o status **não** é `authenticated` (`:147`); e o `Login.tsx:25` chama `me()` **ao montar**, antes de autenticar. Depois de sair e entrar, nada relê o `whoami`, e `restaurants` ficaria `[]` pela sessão inteira — ou seja, a etapa de escolha da RF-09 **nunca apareceria** no caminho que a RN-07 existe para proteger.
- **RF-04a** — `POST /login` bem-sucedido seguido de `whoami` que falha **não** abre o shell: cai no mesmo tratamento da conferência de sessão (`unreachable`, ou `unauthenticated` no 401). *Por quê:* o servidor respondeu o login e parou de responder; abrir o shell aí o montaria sem a loja decidida, que é o que a RN-07 proíbe.

### O vínculo revogado

- **RF-05** — 401 cujo corpo tem `internal_code`/`code` de vínculo revogado deixa de ser tratado como "sessão expirada" e **não** gera `history.push('/login')` no `apiErrorInterceptor`.
- **RF-06** — Nesse caso o app mostra um estado próprio, na moldura do `StateLayout`, dizendo que a conta não tem mais acesso à loja desta instalação, com ação de **sair** (que limpa a sessão e a escolha de loja salva) e ação de **tentar de novo**.
- **RF-07** — Esse estado é alcançado tanto pela conferência de sessão quanto por uma requisição qualquer do shell: não há caminho em que o 401 de vínculo revogado termine em tela piscando.
- **RF-07a** — O estado aparece **durante a sessão**, não só ao reabrir o app. *Medido na task 02:* nada relê a sessão enquanto o status é `authenticated` — `requestSession` só roda na montagem do provider, `me()` só é chamado pelo login e `retrySession` só pelas telas de estado. Sem isto, vínculo revogado com o app aberto no balcão produz **nada impresso e nada dito**, com registro só em `log.error`: a falha silenciosa que esta spec existe para matar. Entregue pela **task 06**.

### A escolha da loja

- **RF-08** — Conta com **um** vínculo ativo não vê escolha nenhuma, em nenhuma tela: o login e o shell ficam byte por byte o que são hoje.
- **RF-09** — Conta com mais de um vínculo e **sem** escolha salva para esta instalação vê, depois de autenticar, uma **etapa de escolha da loja** antes de o shell abrir.
- **RF-10** — Escolher a loja chama `PATCH /account/active-restaurant` com `{ restaurant_uuid }`, adota o `restaurant` que a resposta devolve e grava a escolha como preferência desta instalação.
- **RF-11** — A escolha gravada é **reaplicada depois de cada login** e a cada abertura do app: se a loja ativa que o `whoami` reporta não é a escolhida, o app troca para a escolhida antes de abrir o shell.
- **RF-12** — Escolha salva que **não está mais** na lista de vínculos da conta é descartada, e a instalação volta a pedir a escolha (RF-09).
- **RF-13** — Trocar de loja depois é uma seção **"Loja"** na tela de Configurações de impressão, no mesmo molde da seção "Aparência" (`components/printer-settings/AppearanceSection.tsx`), e a troca passa por um diálogo de confirmação que diz o que vai mudar.
- **RF-14** — A seção "Loja" aparece para conta com mais de um vínculo; com um vínculo só ela mostra a loja atual como leitura, sem controle de troca.

### Os sockets

- **RF-15** — Trocar a loja ativa reconecta os três namespaces do renderer com o `x-restaurant-uuid` novo, e o `printer_ping` seguinte sai com a loja nova.
- **RF-16** — Antes de reconectar, o app avisa a loja antiga de que saiu, pelo mesmo `printer_exited` que o `before-quit` usa, para o painel não ficar com impressora fantasma na loja anterior.

## Regras de negócio

- **RN-01** — **A escolha da loja é preferência por instalação, e por isso mora em `userData`.** *Por quê:* o `PATCH /account/active-restaurant` muda a **sessão**, não a loja default no banco — é a RN-02 da #1598, e é de propósito, porque é o que permite o dono ver uma loja no desktop e outra no celular. O cookie do token sobrevive a fechar o app, mas **não** sobrevive a um login novo: o `POST /login` cunha o claim da loja default outra vez. Sem gravar a escolha e reaplicá-la, o PDV volta sozinho à loja default no próximo login — que é exatamente o sintoma que originou esta spec. `.env` não serve: é build-time, vai inlinado no instalador e é igual para todo restaurante.
- **RN-02** — **A loja escolhida é da máquina, não da conta.** *Por quê:* dois PDVs da mesma rede podem estar em lojas diferentes com a **mesma** conta — é esse o caso que a #1598 existe para atender, e é o que elimina o e-mail e o telefone inventados. Gravar a escolha no servidor a tornaria da conta e os dois balcões brigariam pela mesma chave. É a mesma razão da RN-03 da spec 62 para a largura da sidebar.
- **RN-03** — **Sessão lida do `whoami`, não do `/users/me`.** *Por quê:* `/users/me` é `is_public = 0` e exige `team.user.view`/`team.role.view`, permissão de **gestão de equipe** que um PDV não tem motivo para ter; o `whoami` é `is_public = 1` e devolve um superconjunto. Ler a sessão por uma rota com permissão faz o app depender do perfil da conta para saber se está logado, e o 403 resultante vira "sem conexão" — diagnóstico errado, em silêncio.
- **RN-04** — **Só 401 conta como "não logado", e nem todo 401 é o mesmo 401.** A regra de 401 estrito da spec 38 continua valendo, mas o `restaurant_link_revoked` é um 401 que **não** se resolve relogando: a credencial está certa e o login refaz o mesmo claim ruim. Tratá-lo como sessão expirada produz o laço. Distinguir pelo corpo da resposta é o que separa "entre de novo" de "esta conta não é mais desta loja".
- **RN-05** — **O estado de vínculo revogado tem saída.** *Por quê:* o `NoConnection` atual oferece só "tentar de novo", e repetir não muda a resposta quando o vínculo acabou. Sem um botão de sair, o PDV fica preso até o token expirar, e quem está no balcão não tem o que fazer. Sair precisa limpar **também** a escolha de loja gravada, senão a próxima conta herda a loja da anterior.
- **RN-06** — **A troca de loja desconecta e reconecta os três namespaces, e avisa a loja antiga.** *Por quê:* a sala do socket é escolhida no aperto de mão pelo `x-restaurant-uuid` (`services/socket-store.ts:72-76`), e o `connect()` tem guarda (`if (this.socket) return`) — então trocar o uuid sem desconectar não muda sala nenhuma, e o PDV continuaria ouvindo a loja antiga enquanto o resto do app diz outra coisa. E é o `printer_ping` que acende "impressora online" no painel: sem o `printer_exited` na loja antiga, ela fica com uma impressora fantasma.
- **RN-07** — **Nenhum comprovante é impresso antes de a loja estar decidida.** *Por quê:* o `AppShell` é o dono único dos hooks de socket e de impressão (RN-06 da spec 38), e montá-lo antes da escolha faria o PDV imprimir pela loja do token — papel gasto com o pedido de outra loja, que é o único jeito desta frente causar dano físico. Por isso a escolha é **antes** do shell (RF-09), e não um aviso dentro dele.
- **RN-08** — **A troca explícita passa por confirmação; a escolha inicial não.** *Por quê:* na escolha inicial não há nada a perder — o PDV ainda não está atendendo loja nenhuma. Na troca há: ela redireciona a impressão da loja inteira e migra o `printer_ping`. O diálogo existe para que o clique errado no balcão não faça isso, e tem de **nomear as duas lojas**, não perguntar "tem certeza?".
- **RN-09** — **Conta de uma loja só não ganha nem UI nem requisição.** *Por quê:* são 301 das 302 contas, e todo o parque instalado. Uma etapa a mais no login de quem não tem escolha a fazer é regressão para todo mundo, para servir um caso que ainda não existe.
- **RN-10** — **O canal IPC da preferência é par, nos dois lados.** Ler e gravar a loja escolhida entra em `shared/ipcChannels.ts`, com a linha no `preload.ts`, o `ipcMain.handle` no `main.ts` e o stub em `src/__tests__/setup.ts`. *Por quê:* canal que existe num lado só falha **em silêncio** — `invoke` sem handler devolve promessa rejeitada que todo chamador engole, e foi assim que o `receive-order`/`notification` passou batido na saída do ERB.
- **RN-11** — **A preferência entra no arquivo que já existe, por read-modify-write.** A loja escolhida é mais uma chave do `ui-preferences.json` (`src/main/uiPreferences.ts`), não um arquivo novo, e a escrita é `{...readStored(), ...fields}` como o `writeFields` já faz. *Por quê:* é a RN-01 daquele módulo — gravar uma preferência nunca pode apagar outra, nem uma chave que uma versão futura acrescentou.
- **RN-12** — **O HTML de impressão continua vindo da `delivery-api`.** Esta frente não encosta em layout: ela muda de **qual loja** o app pede, não o que ele imprime.

## Fora do escopo

- **Consertar o fallback do resolver na `delivery-api`.** Quando a loja default perde o vínculo ativo, os dois ramos do resolver falham e a conta fica trancada fora de `/api/admin` **sem caminho de volta pela API** — inclusive conta de suporte, porque o `bindActiveRestaurant` roda no `Authenticate`, antes do `SUPPORT_BYPASS` do gate de permissão. É buraco da #1598 e se conserta lá; esta spec só deixa de transformá-lo em laço mudo (RF-05 a RF-07). **Precisa de issue na `delivery-api`.**
- **Dar permissão `fiscal.*` ou `team.*` a perfil nenhum.** Perfil é do painel.
- **Ver duas lojas ao mesmo tempo** — fila, histórico ou painel somando lojas. A instalação atende uma loja por vez; o que muda é que ela passa a poder dizer qual.
- **O cupom fiscal em HTML** ([delivery-api#2107](https://github.com/sgrande-delivery/delivery-api/issues/2107)): kind fiscal novo, namespace `receipt` e `usePrintingReceipt`. É spec própria neste repo, e não depende desta.
- **Trocar a loja de fora do app** (bandeja, atalho, linha de comando).
- **Mostrar logo da loja** na escolha. O app não busca imagem da internet (RN-01 da interface); a lista mostra nome e `alias`.
- **Fundir ou criar vínculo** a partir daqui. Vincular é do painel e do suporte (RN-08 da #1598).
- **Mexer no `change-restaurant` do suporte** (RN-15 da #1598).

## Critérios de aceitação

- [ ] Nenhuma chamada a `/users/me` sobra em `src/`, e a sessão é conferida pelo `whoami`
- [ ] Conta cujo perfil não tem `team.user.view` nem `team.role.view` abre o app, reabre o app e continua no shell — hoje ela cai em "sem conexão"
- [ ] Conta com um vínculo só entra no login e no shell sem ver nada de novo, e sem requisição a mais
- [ ] Conta com dois vínculos e sem escolha salva vê a etapa de escolha depois de autenticar, e o shell só abre depois dela
- [ ] A loja escolhida sobrevive a fechar e reabrir o app, **e a sair e entrar de novo**
- [ ] Escolha salva que saiu dos vínculos da conta é descartada e a escolha é pedida de novo
- [ ] A seção "Loja" em Configurações troca a loja ativa depois de confirmar num diálogo que nomeia as duas lojas
- [ ] Depois da troca, os três namespaces estão na sala da loja nova e o `printer_ping` sai com ela; a loja antiga recebeu `printer_exited`
- [ ] 401 de vínculo revogado mostra o estado com "sair" e "tentar de novo", e **nunca** a tela piscando entre shell e login
- [ ] Sair pelo estado de vínculo revogado limpa a escolha de loja gravada
- [ ] `npm run typecheck`, `npm test` e `npm run lint` sem erro novo (o aviso pré-existente do `Login.tsx` continua sendo o único)

## Decisões tomadas

| Data | Decisão | Por quê |
|---|---|---|
| 2026-12-16 | O printer **escolhe** a loja, em vez de seguir sempre a default | Sem isso o dono de duas lojas recebe a mesma loja default nos dois balcões e volta a precisar de uma conta por loja — o problema que a #1598 existe para matar |
| 2026-12-16 | A escolha é **preferência por instalação** em `userData`, reaplicada depois do login | Não é opção: o `PATCH` muda só a sessão, e o login refaz o claim da loja default. Sem gravar, o PDV volta sozinho para a default (RN-01) |
| 2026-12-16 | Trocar depois é **tela + confirmação**, não seletor de um clique na sidebar | No painel um clique errado troca uma visão; aqui ele migra o `printer_ping` e passa a imprimir os pedidos de outra loja em papel (RN-08) |
| 2026-12-16 | A primeira escolha é **etapa no login**, antes do shell | O `AppShell` é o dono dos hooks de impressão: montá-lo antes da escolha imprime pela loja do token (RN-07) |
| 2026-12-16 | O **login** também resolve a sessão pelo `whoami`, em vez de confiar numa "conferência posterior" que não existe | Medido na execução da task 01: `requestSession` roda uma vez na montagem e o `me()` tem guarda de `authenticated`. Sem isto, `restaurants` fica vazia depois de sair e entrar, e a etapa de escolha nunca aparece (RF-04) |
| 2026-12-16 | A sessão passa a ler o **`whoami`** | `is_public = 1`, superconjunto do `/users/me`, e já traz `restaurants[]`. De quebra mata o 403 ao reabrir das 53 contas medidas (RN-03) |
