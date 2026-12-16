import React, { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import StateLayout from 'renderer/components/layout/StateLayout';
import InsideLoading from 'renderer/components/loading/InsideLoading';
import { useActiveRestaurantPreference } from 'renderer/hooks/useActiveRestaurantPreference';
import { useLogout } from 'renderer/hooks/useLogout';
import { useAuth } from 'renderer/providers/auth';
import { useMessaging } from 'renderer/providers/messaging';
import { switchActiveRestaurant } from 'renderer/services/activeRestaurant';
import { apiValidationMessage } from 'renderer/services/apiMessage';
import { log } from 'renderer/services/log';
import StoreChoice from './StoreChoice';
import { resolveStoreChoice } from './storeDecision';

interface StoreGateProps {
  children: ReactNode;
}

// idle: nada decidido pelo operador. applying: ele confirmou e a troca roda. applied: a troca terminou.
// failed: a troca falhou. Os dois últimos só importam se a lista ainda pedir troca: aí o servidor e a
// preferência discordam, e a saída é a escolha manual, nunca repetir o PATCH em laço.
type Phase = 'idle' | 'applying' | 'applied' | 'failed';

// Fica entre a sessão autenticada e o AppShell, e só é montado para conta com mais de uma loja. O shell
// é o dono dos hooks de impressão: montá-lo antes de a loja estar decidida imprime em papel o pedido da
// loja do token (RN-07). Por isso os filhos só entram no ramo `ready`.
const StoreGate: React.FC<StoreGateProps> = ({ children }) => {
  const { restaurants, reloadSession } = useAuth();
  const messaging = useMessaging();
  const logout = useLogout();
  const preference = useActiveRestaurantPreference();
  const [phase, setPhase] = useState<Phase>('idle');
  // A loja cuja troca já foi tentada nesta montagem: é o que impede o PATCH de rodar em laço e o que
  // impede a reaplicação automática de correr em paralelo com a troca que o operador acabou de pedir.
  const attempted = useRef<string | null>(null);
  // A preferência obsoleta cuja limpeza já foi tentada. Ao contrário do `attempted`, este guard NÃO é
  // carregado hoje: o efeito depende só de `discardUuid` e de `clear`, e `clear` é um useCallback estável
  // (medido: removê-lo não derruba teste nenhum). Ele fica porque a task 05 desta spec converte o
  // useActiveRestaurantPreference para createSharedStore, e `clear` instável faria clear() em laço.
  const discarded = useRef<string | null>(null);

  // Durante a troca pela seção "Loja" a preferência aponta para a loja nova e a sessão ainda não: ler isso
  // como "reaplicar a escolha" dispararia um PATCH em paralelo e trocaria o shell por um carregando,
  // desmontando a tela que está fazendo a troca. A troca é dona do momento; o gate espera ela acabar.
  const resolution = !preference.loaded
    ? null
    : preference.switching !== null
      ? ({ kind: 'ready', uuid: null } as const)
      : resolveStoreChoice(restaurants, preference.uuid);
  const switchUuid = resolution?.kind === 'switch' ? resolution.uuid : null;
  const discardUuid = resolution?.kind === 'choose' && resolution.discardSaved ? preference.uuid : null;

  const apply = useCallback(
    async (uuid: string): Promise<void> => {
      await switchActiveRestaurant(uuid);
      await reloadSession();
    },
    [reloadSession]
  );

  const fail = useCallback(
    (err: unknown): void => {
      log.error('switch active restaurant failed', err);
      messaging.handleOpen(apiValidationMessage(err) ?? 'Não foi possível trocar de loja. Tente novamente.');
      setPhase('failed');
    },
    [messaging]
  );

  // Reaplica a escolha gravada (RF-11): é o que faz ela sobreviver a sair e entrar.
  useEffect(() => {
    if (switchUuid === null || attempted.current === switchUuid) {
      return;
    }

    attempted.current = switchUuid;
    apply(switchUuid)
      .then(() => setPhase('applied'))
      .catch(fail);
  }, [switchUuid, apply, fail]);

  // Apaga a escolha que saiu da lista (RF-12): sem isso, se a loja voltar, a instalação a adotaria sozinha.
  const { clear } = preference;
  useEffect(() => {
    if (discardUuid === null || discarded.current === discardUuid) {
      return;
    }

    discarded.current = discardUuid;
    clear().catch((err: unknown) => {
      // Não trava a escolha: o operador segue podendo escolher, e o confirm sobrescreve o arquivo.
      log.error('discard stale active restaurant failed', err);
    });
  }, [discardUuid, clear]);

  // A troca bem-sucedida não se encerra sozinha: só depois que a sessão mostra a loja nova como ativa a
  // preferência e a lista concordam, e soltar antes disso mostraria um render com os dois discordando.
  const { switching, setSwitching } = preference;
  const activeUuid = restaurants.find(restaurant => restaurant.is_active_view)?.uuid ?? null;
  useEffect(() => {
    if (switching !== null && activeUuid === switching) {
      setSwitching(null);
    }
  }, [switching, activeUuid, setSwitching]);

  const confirm = useCallback(
    async (uuid: string): Promise<void> => {
      const previous = preference.uuid;
      const target = restaurants.find(restaurant => restaurant.uuid === uuid);
      attempted.current = uuid;
      setPhase('applying');

      // Gravar vem antes do PATCH: a gravação propaga a rejeição, e PATCH primeiro deixaria a sessão na
      // loja nova com o arquivo na antiga — o próximo login trocaria de volta sem dizer nada.
      try {
        await preference.save(uuid);
      } catch (err) {
        log.error('save active restaurant failed', err);
        messaging.handleOpen('Não foi possível guardar a loja escolhida. Tente novamente.');
        setPhase('failed');
        return;
      }

      // Já é a visão ativa: a sessão não tem o que trocar, e o PATCH seria requisição à toa.
      if (target?.is_active_view) {
        setPhase('applied');
        return;
      }

      try {
        await apply(uuid);
        setPhase('applied');
      } catch (err) {
        // O servidor recusou: a instalação não pode ficar apontada para onde não atende.
        try {
          await (previous === null ? preference.clear() : preference.save(previous));
        } catch (rollbackErr) {
          log.error('restore active restaurant failed', rollbackErr);
        }

        fail(err);
      }
    },
    [preference, restaurants, apply, fail, messaging]
  );

  if (resolution === null || phase === 'applying') {
    return (
      <StateLayout>
        <InsideLoading />
      </StateLayout>
    );
  }

  if (resolution.kind === 'ready') {
    return <>{children}</>;
  }

  if (resolution.kind === 'switch' && phase === 'idle') {
    return (
      <StateLayout>
        <InsideLoading />
      </StateLayout>
    );
  }

  return (
    <StateLayout>
      <StoreChoice restaurants={restaurants} onConfirm={uuid => void confirm(uuid)} onLogout={logout} />
    </StateLayout>
  );
};

export default StoreGate;
