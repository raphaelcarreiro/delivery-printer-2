# 137 — A etapa de escolha da loja no login, quando a conta tem mais de uma

**Issue:** [#137](https://github.com/sgrande-delivery/delivery-printer/issues/137)
**Feature:** [Identidade de loja do PDV sob a multiloja da API](../spec.md) — issue #133
**Tipo:** feature
**Processo:** renderer
**Depende de:** 01 (#134), 03 (#136)
**Status:** executada
**Branch:** `feat/133-store-identity-active-restaurant`, cortada de `origin/docs/133-store-identity-active-restaurant` em 2026-12-16

## Objetivo

Fazer a instalação declarar de qual loja ela é, antes de o shell abrir, quando a conta tem mais de um vínculo e esta máquina ainda não escolheu — e reaplicar a escolha gravada em toda abertura e todo login, para que o PDV nunca volte sozinho à loja default.

## Contexto

- Cobre **RF-08**, **RF-09**, **RF-10**, **RF-11**, **RF-12** e as **RN-07** e **RN-09** da spec.
- **Por que antes do shell, e não um aviso dentro dele** (RN-07): o `AppShell` é o **dono único** dos hooks de socket e de impressão (`src/renderer/components/layout/AppShell.tsx:25-29`, RN-06 da spec 38). Montá-lo antes de a loja estar decidida põe o `usePrintingOrder` no ar com a sala da loja do token — e aí o PDV imprime, em papel, o pedido de outra loja. É o único jeito desta frente causar dano físico.
- **A escolha vive fora do `AppShell`, na moldura do `StateLayout`** (`src/renderer/components/layout/StateLayout.tsx`), como o carregando e o sem conexão — então **não há rota nova**: é mais um degrau da escada do `ProtectedRoute` (`src/renderer/routes/ProtectedRoute.tsx:13-33`). O nome "etapa do login" descreve o que o operador vê, não uma rota.
- **O caminho de 301 das 302 contas não muda** (RN-09). Com um vínculo só: nenhuma tela nova, nenhuma requisição a mais, nenhum degrau a mais. Regressão aqui atinge o parque inteiro para servir um caso que ainda não existe.
- **A lista vem do `whoami`** (task 01), já no `useAuth().restaurants` — **mas não depois do login, e esta task tem de resolver isso.** Medido na execução da task 01 (ver "Aprendizados" do plan): `requestSession` roda uma vez na montagem do provider, o `me()` só aplica quando o status **não** é `authenticated`, e o `login()` marca `authenticated` direto com o corpo do `POST /login`, que tem outra forma e **não** traz `restaurants`. Depois de sair e entrar, a lista fica `[]` pela sessão inteira e a etapa **nunca apareceria** — justo no caminho que a RN-07 protege.

  **O conserto é fazer o `login()` resolver a sessão pelo `whoami`**, em vez de marcar a sessão com o corpo do `POST /login` (RF-04): `POST /login` → `GET /whoami` → `applySession`. Com isso o estado da sessão passa a ter **um** produtor e **uma** forma, que é a causa raiz do buraco; não acrescente um terceiro caminho (nem afrouxe a guarda do `me()`, que existe para o `ProtectedRoute` não devolver o `Login` num laço — ver "Dívida conhecida" da regra da interface).

  **`whoami` que falha depois de um login bem-sucedido** não abre o shell: vai para o mesmo `failSession` da conferência (RF-04a), porque abrir o shell ali o montaria sem a loja decidida. E o `login()` passa a limpar `restaurants` junto de `user` e `restaurant` — hoje só o `logout()` limpa, então logar com outra conta pelo caminho em que o interceptor empurra `/login` herda a lista da anterior. **Não** chame `GET /account/restaurants`: é a mesma lista, e seria uma requisição a mais no caminho de todo PDV.
- **A troca chama `PATCH /account/active-restaurant`** com `{ restaurant_uuid }`. A rota é `is_public = 1` (conferido na tabela `routes` em produção) e responde `{ access_token, restaurant: { uuid, name }, rule, profile, permissions }`, mais os cookies `token` e `socket-admin-access-token` renovados. O `restaurant` da resposta é **recorte** (`uuid` e `name`), não o objeto inteiro que a sessão usa — então, depois de trocar, **reconfira a sessão** (`me()`/`requestSession`) para ter de volta `printer_settings` e o resto. Adotar o recorte como se fosse o `Restaurant` completo deixaria a tela de Configurações sem `printer_settings`.
- **Trocar para a loja que já está ativa responde 200** e reemite o token igual (RF-07 da #1598). Então reaplicar a escolha não precisa de guarda contra "já é essa" para não falhar — mas vale a guarda para **não fazer a requisição à toa** em toda abertura.
- **Escolha salva que saiu dos vínculos** (RF-12): a lista do `whoami` não traz vínculo inativo nem loja inativa, então "não está na lista" é o sinal. Descartar a escolha e pedir de novo — nunca tentar o `PATCH`, que responderia 404 `restaurant_not_linked`.
- **Os rótulos de passo do login são texto, e há outra frente mexendo neles.** Hoje são `"Passo 1 de 2"` (`src/renderer/components/login/UsernameStep.tsx:15`) e `"Passo 2 de 2"` (`PasswordStep.tsx:40`), e a spec [#123](https://github.com/sgrande-delivery/delivery-printer/issues/123) (task #124, `pendente`) mexe no mesmo login. **Não** presuma dois passos fixos no texto, e não transforme isto em refactor dos rótulos: a etapa desta task acontece **depois** de autenticar, fora do `Login.tsx`, então ela não é "o passo 3 de 3" do formulário — é a primeira coisa que a sessão autenticada pede. Use um rótulo próprio, do tipo `Última etapa`, e **não** renumere os outros dois.
- **Divergência de desenho a registrar:** `design/printer-v2.dc.html` não prevê esta tela. É divergência deliberada, como a tabela "Fidelidade ao desenho" da spec 38 registra outras. Reuse os primitivos (`Typography`, `Button`, `Chip`, `Icon`) e os tokens; não invente cor nem medida nova.

## Mudanças

### 1. O degrau no ProtectedRoute

`src/renderer/routes/ProtectedRoute.tsx` (alterado): depois de `authenticated` estar resolvido e **antes** de montar o `AppShell`, um degrau que pergunta se a loja está decidida. A decisão em si não mora no componente — ela é uma função pura testável, porque a regra ("precisa escolher?") é o que esta task tem de mais fácil de quebrar:

`src/renderer/components/store/storeDecision.ts` (novo):

```ts
// A decisão de qual loja esta instalação atende, separada do componente para ser testável sem render
// (regra da interface: lógica que decide destino vira função pura). Os quatro casos:
//  - uma loja só            -> 'ready', e nada é mostrado nem pedido (RN-09)
//  - nenhuma escolha salva  -> 'choose'
//  - escolha fora da lista  -> 'choose', e a escolha salva é descartada (RF-12)
//  - escolha válida         -> 'ready' se já é a visão ativa, 'switch' se é preciso trocar antes
export type StoreChoice =
  | { kind: 'ready'; uuid: string | null }
  | { kind: 'choose'; discardSaved: boolean }
  | { kind: 'switch'; uuid: string };

export function resolveStoreChoice(restaurants: AccountRestaurant[], saved: string | null): StoreChoice;
```

### 2. A tela de escolha

`src/renderer/components/store/StoreChoice.tsx` + `.module.css` (novos), dentro do `StateLayout`:

- cabeçalho com rótulo próprio, título (`De qual loja é este computador?`) e subtítulo explicando que a escolha vale **só nesta máquina** e que é dela que os pedidos virão para impressão;
- a lista das lojas do `useAuth().restaurants`, cada uma com `name` e o `alias` quando houver, como cartões selecionáveis no molde do `OptionCardGroup` (`src/renderer/components/printer-settings/OptionCardGroup.tsx`) — se ele servir sem mudança, reuse; se precisar de variante, a variante entra **no primitivo**, não como override de classe na tela;
- a imagem **não** é exibida (o app não busca imagem da internet, RN-01 da interface);
- botão de confirmar, e um caminho de **sair** para quem entrou com a conta errada.

### 3. A troca e a gravação

`src/renderer/services/activeRestaurant.ts` (novo): `switchActiveRestaurant(uuid)` chamando `api.patch('account/active-restaurant', { restaurant_uuid: uuid })`. Erro traduzido pelo `apiMessage` (`src/renderer/services/apiMessage.ts`), como o resto do app.

O fluxo, no componente que orquestra o degrau:

1. `switchActiveRestaurant(uuid)`;
2. gravar pelo `save(uuid)` da task 03;
3. **reconferir a sessão** (`me()`), para o `restaurant` completo voltar;
4. só então o shell monta.

Falha em qualquer passo: mensagem pelo `useMessaging()` e a escolha **não** é gravada — gravar uma loja que o servidor recusou deixaria a instalação apontada para onde ela não pode atender.

### 4. Reaplicar a escolha

Mesmo caminho, sem tela: quando `resolveStoreChoice` devolve `switch`, o degrau mostra o `InsideLoading` enquanto troca, e segue para o shell. É **este** o passo que faz a escolha sobreviver a sair e entrar — e o que falha silenciosamente se alguém "simplificar" o degrau para só olhar a escolha salva.

### A limpeza da escolha no `logout` (RN-05) é desta task

Acrescentado em 2026-12-16, para o item não cair no vão: a task 02 registrou que *"sair precisa limpar **também** a escolha de loja gravada"* e não tinha como cumprir, porque a preferência não existia; a task 03 entregou o `clear()` e o canal, mas deixou explícito que **a chamada no `logout` não é dela**. É aqui, porque esta task já reescreve o ciclo de sessão no mesmo arquivo.

Dois cuidados, os dois medidos nas tasks anteriores:

- **Os dois caminhos do `logout`.** A task 02 deu ao `logout()` um `catch` que engole o 401 de vínculo revogado (porque `POST /logout` também responde 401 nesse estado). A limpeza tem de acontecer **nos dois** — e o caminho do 401 engolido é justamente o mais importante, porque é exatamente a conta que perdeu o acesso àquela loja.
- **Falha ao limpar não pode trancar o `logout`.** Gravar pode rejeitar (o `save`/`clear` da task 03 propaga a rejeição de propósito). Se limpar falhar, sair tem de acontecer assim mesmo: a alternativa é o operador preso numa sessão que ele pediu para encerrar. Registre por `log`, não por exceção.

Critério próprio: sair com a escolha gravada deixa a preferência vazia, **inclusive** quando o `POST /logout` responde 401 de vínculo revogado.

## Testes

`src/renderer/components/store/__tests__/storeChoice.test.ts` (novo) — a função pura, que é onde a regra mora:

- uma loja só → `ready`, qualquer que seja a escolha salva;
- lista com duas e nada salvo → `choose`;
- salvo que não está na lista → `choose` com `discardSaved`;
- salvo que está na lista e **é** a visão ativa → `ready`;
- salvo que está na lista e **não** é a visão ativa → `switch`;
- lista vazia → `ready` (não travar o PDV por causa de um corpo truncado).

`src/renderer/components/store/__tests__/StoreChoice.test.tsx` (novo): renderiza as lojas, confirmar chama o `PATCH` e grava, falha do `PATCH` **não** grava, e o botão de sair chama `logout`.

`src/renderer/routes/__tests__/ProtectedRoute.test.tsx` (alterado):

- conta com **um** vínculo monta o `AppShell` **sem** passar pela escolha e **sem** chamar o `PATCH` — a asserção que protege as 301 contas;
- conta com dois vínculos e nada salvo mostra a escolha, e **o `AppShell` não monta** (afirmar pela ausência de algo que só o shell renderiza). É a asserção da RN-07, e a que falha se alguém mover a escolha para dentro do shell;
- com escolha salva divergente, o `PATCH` é chamado antes de o shell montar.

## Critérios de aceitação

- [ ] Depois de **sair e entrar**, `useAuth().restaurants` vem preenchida — é o critério que prova a RF-04, e o que falha se o `login()` continuar marcando a sessão com o corpo do `POST /login`
- [ ] `POST /login` que passa seguido de `whoami` que falha **não** abre o shell
- [ ] Sair apaga a escolha gravada, **nos dois** caminhos do `logout`, e falhar ao apagar não impede de sair
- [ ] Conta com um vínculo: nenhuma tela nova, nenhuma requisição a mais
- [ ] Conta com dois vínculos e nada salvo: a escolha aparece e o `AppShell` só monta depois dela
- [ ] Confirmar chama `PATCH account/active-restaurant`, grava a escolha e reconfere a sessão
- [ ] Falha do `PATCH` mostra mensagem e **não** grava a escolha
- [ ] Escolha salva fora da lista é descartada e a escolha é pedida de novo
- [ ] Sair e entrar de novo entra direto na loja escolhida, sem passar pela escolha
- [ ] `npm run typecheck`, `npm test` e `npm run lint` sem erro novo

## Implementação

Executada em 2026-12-16, na branch `feat/133-store-identity-active-restaurant`.

### Produção

- `src/renderer/components/store/storeDecision.ts` (novo) — `resolveStoreChoice` e `hasStoreToChoose`. **O nome não é `storeChoice.ts`**, e isso não é estética: ver o aprendizado do CI do Windows no plan.
- `src/renderer/components/store/StoreChoice.tsx` + `.module.css` (novos) — a tela, com rótulo próprio "Última etapa"; os `"Passo 1 de 2"`/`"Passo 2 de 2"` **não** foram renumerados (a spec #123 mexe neles).
- `src/renderer/components/store/StoreGate.tsx` (novo) — o degrau.
- `src/renderer/services/activeRestaurant.ts` (novo) — `switchActiveRestaurant(uuid)`.
- `src/renderer/routes/ProtectedRoute.tsx` — o shell só passa pelo gate quando `hasStoreToChoose(restaurants)`. **Nenhuma rota nova:** a escolha é degrau do `ProtectedRoute` dentro do `StateLayout`, como o carregando e o sem conexão. Saída nos dois sentidos (Confirmar e Sair).
- `src/renderer/providers/auth.tsx` — `login()` resolve pelo `whoami` (RF-04), `reloadSession()` novo, `logout()` limpa a preferência.
- `src/renderer/components/printer-settings/OptionCardGroup.tsx` — `value: T | null`, a variante **no primitivo**.

### `resolveStoreChoice(restaurants, saved)`

`ready {uuid|null} | choose {discardSaved} | switch {uuid}`. Zero ou uma loja → `ready`, qualquer que seja o `saved` (lista vazia também, para corpo truncado não travar o PDV); `saved` nulo → `choose`; `saved` fora da lista → `choose` com `discardSaved`; `saved` na lista → `ready` se `is_active_view`, senão `switch`.

`hasStoreToChoose` (`length > 1`) é separado **de propósito**, pela RN-09: o hook de preferência mora dentro do `StoreGate`, e o gate só monta com mais de um vínculo. Conferido em código e por mutação (`> 1` → `> 0` derruba 4 testes): as 301 contas de uma loja só não leem arquivo, não ganham tela, não fazem requisição a mais e seguem com **uma** chamada (`whoami`).

### A ordem, e o que acontece se cada passo falhar

1. `save(uuid)` — **gravar vem antes do `PATCH`**. Falhou: toast, o `PATCH` não roda, a tela continua.
2. Se a escolhida já é `is_active_view`, para aí: sem `PATCH`.
3. `PATCH` → `reloadSession()`. `PATCH` falhou: **restaura a preferência anterior** (`clear()` se não havia nada, `save(previous)` se havia; falha na restauração só vai para o `log`), toast e volta à escolha.
4. `whoami` da reconferência falhou: o `reloadSession` não rejeita e manda ao `failSession` — o gate desmonta e aparece o `NoConnection`. No retry o `whoami` já traz a loja nova ativa.

**A task se contradizia neste ponto** — o critério pedia "PATCH falho não grava" e o aprendizado do plan manda "gravar antes". O review julgou a resolução correta: o aprendizado descreve o dano **durável** (arquivo numa loja, sessão em outra, troca de volta no próximo login sem nada dito) e o critério descrevia um estado **transitório** que a restauração desfaz.

### O contrato do `PATCH`, medido em `origin/master` da `delivery-api`

A chave é **`restaurant_uuid`**, regra `['required','string','uuid']` (`SwitchActiveRestaurantRequest.php`), e a resposta é `{access_token, restaurant: {uuid,name}, rule, profile|null, permissions}` (`SwitchActiveRestaurantPresenter.php`) — o `restaurant` é **recorte**, o que confirma que reconferir a sessão é obrigatório para recuperar `printer_settings`. O código manda exatamente `restaurant_uuid`, e **está preso por teste**: mutar para `{ uuid }` derruba 2.

### Decisões, com o veredito do review

| Decisão | Veredito |
|---|---|
| `reloadSession()` novo, em vez de afrouxar a guarda do `me()` | Correta: mesmo produtor (`whoami`) e mesmo `applySession`, então o estado continua com **uma** forma — a proibição da task era a uma terceira *forma*, não a uma terceira leitora. Afrouxar o `me()` é o que a "Dívida conhecida" proíbe (o laço do `Login`) |
| A variante `value: T \| null` no `OptionCardGroup` | Correta, é o que a regra manda. Teclado preso: primeiro cartão com `tabIndex=0`, `ArrowDown` entra pelo primeiro e `ArrowUp` pelo último; mutar cada linha derruba 1 teste |
| A ref `attempted` | Correta, e **mais necessária do que ele argumentou**: o `MessagingProvider` entrega objeto literal novo a cada render, então `fail` muda de identidade e o efeito reexecutava — reaplicação falha → toast → re-render → **`PATCH` repetido**, laço real em produção e invisível no teste (que mocka o messaging com objeto estável) |
| `restaurants: []` nos mocks de rota | Acomodação legítima: posto **antes** do spread, então nada é sobrescrito, e a cobertura real da RN-07 está no `ProtectedRouteStore.test.tsx`, que usa o `AuthProvider` **de verdade** |

### O que o review consertou

1. **O rename que destrava o Windows.** `storeChoice.ts` e `StoreChoice.tsx` diferem só no caso da primeira letra, e os resolvedores tentam `.ts` antes de `.tsx`. Medido num DrvFs insensível a caso, com o TypeScript deste repo: `TS2613` + `TS1149`, `tsc exit=2`. O `ci.yml` roda `[ubuntu-latest, windows-latest]` e o release do `publish.yml:81` roda em `windows-latest` — o PR abriria vermelho e o build de release quebraria, com o typecheck local em 0.
2. **A asserção de rota do `reloadSession`**, que faltava: trocá-lo para `/users/me` deixava os **1430 testes verdes**. É literalmente o aprendizado "a rede tem de cobrir cada chamada".
3. **A asserção da chave `styles.container`** — `className={styles.container}` puro não é pego pelo `expectNoUndefinedClasses`, porque o React omite o atributo; renomear a chave passava calado.

### A RF-12, completada depois do review

O `discardSaved` era produzido e ninguém consumia: o gate voltava a pedir, mas **não apagava** a preferência obsoleta — e loja que sai da lista e depois volta faria a instalação voltar a ela **sozinha**. Agora o gate chama `clear()` uma vez, com ref `discarded`, e falha ao limpar só vai para o `log`.

**Sobre o guard, com honestidade:** mutá-lo **não** derruba teste nenhum. O efeito depende só de `discardUuid` e de `clear`, e `clear` é um `useCallback` estável — o guard não é carregado hoje. O comentário original dizia que o messaging e o `preference` causariam laço, o que é **falso** para este efeito, porque nenhum dos dois está nas suas dependências. O comentário foi corrigido para a razão verdadeira: **a task 05 converte o hook para `createSharedStore`**, e `clear` instável faria `clear()` em laço.

### Verificação

| | Antes (`bf1a8a7`) | Depois |
|---|---|---|
| `npm run typecheck` | 0 erros | 0 erros |
| `npm run lint` | 0 erros, 1 aviso | 0 erros, 1 aviso (o mesmo) |
| `npm test` | 99 arquivos / 1390 testes | **102 arquivos / 1433 testes** |

Mutações, as principais: `StoreGate` fora do `ProtectedRoute` → **12** vermelhos, inclusive `the shell does NOT mount (RN-07)` e a ordem do `PATCH` antes do `usePrintingOrder` — é a asserção que prende o dano físico; `login()` voltando ao corpo do `POST /login` (a RF-04 inteira) → **5**; ref `attempted` sem efeito → 2, com "got 2 times"; `apply` sem `reloadSession` → 3; guarda `preference.loaded` → 3. Há **um teste por valor** da união `SessionStatus`, e o catch-all do gate cai no lado seguro (a tela de escolha), não no shell.

**Não verificado:** nada em Electron real — cor nos dois temas, contraste do rótulo de 12 px em `--muted` sobre `--bg` (que a regra manda medir), e o `printer_ping`/`printer_exited` no painel.
