import { useMemo } from 'react';
import { log } from 'renderer/services/log';
import { createSharedStore, useSharedStore } from './sharedStore';

interface PreferenceState {
  // O uuid gravado para esta instalação; null quando ninguém escolheu, ou até a primeira leitura chegar.
  uuid: string | null;
  // false até a primeira leitura terminar, com sucesso ou não: quem decide a loja espera por isto.
  loaded: boolean;
  // O uuid da loja para a qual a troca pela seção "Loja" está em andamento, ou null. Nesse intervalo a
  // preferência já aponta para a loja nova e a sessão ainda não, e o StoreGate não pode ler isso como
  // "reaplicar a escolha" (ver useStoreSwitch). É o alvo, e não um booleano, para o gate saber quando soltar.
  switching: string | null;
}

interface ActiveRestaurantPreference extends PreferenceState {
  // Resolve depois de gravar; rejeita se a gravação falhar, para quem chamou mostrar o erro.
  save: (uuid: string) => Promise<void>;
  clear: () => Promise<void>;
  setSwitching: (target: string | null) => void;
}

const INITIAL: PreferenceState = { uuid: null, loaded: false, switching: null };

// Dois leitores simultâneos: o StoreGate fica montado a sessão inteira e a seção "Loja" é o segundo. Com
// estado local, a seção gravaria B enquanto o gate seguia com A e o PATCH de volta para A sairia sozinho.
const store = createSharedStore<PreferenceState>(INITIAL, api => {
  let alive = true;

  window.electron
    .activeRestaurant()
    .then(read => {
      // Uma gravação que chegou antes da leitura vale mais do que o arquivo que a leitura viu.
      if (alive && !api.get().loaded) {
        api.set({ ...api.get(), uuid: read, loaded: true });
      }
    })
    .catch((err: unknown) => {
      // Um arquivo de preferência ilegível não pode impedir o PDV de imprimir: segue como quem nunca escolheu.
      log.error('read active restaurant failed', err);
    })
    .finally(() => {
      if (alive && !api.get().loaded) {
        api.set({ ...api.get(), loaded: true });
      }
    });

  return () => {
    alive = false;
  };
});

async function save(next: string): Promise<void> {
  await window.electron.setActiveRestaurant(next);
  store.set({ ...store.get(), uuid: next, loaded: true });
}

async function clear(): Promise<void> {
  await window.electron.setActiveRestaurant(null);
  store.set({ ...store.get(), uuid: null, loaded: true });
}

function setSwitching(switching: string | null): void {
  store.set({ ...store.get(), switching });
}

export function useActiveRestaurantPreference(): ActiveRestaurantPreference {
  const state = useSharedStore(store);

  // save, clear e setSwitching são funções de módulo: a identidade estável é o que deixa quem as usa em
  // dependência de efeito (o clear do StoreGate) sem laço.
  return useMemo(() => ({ ...state, save, clear, setSwitching }), [state]);
}
