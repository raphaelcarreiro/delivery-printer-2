import { useCallback, useEffect, useState } from 'react';
import { log } from 'renderer/services/log';

interface ActiveRestaurantPreference {
  // O uuid gravado para esta instalação; null quando ninguém escolheu, ou até a primeira leitura chegar.
  uuid: string | null;
  // false até a primeira leitura terminar, com sucesso ou não: quem decide a loja espera por isto.
  loaded: boolean;
  // Resolve depois de gravar; rejeita se a gravação falhar, para quem chamou mostrar o erro.
  save: (uuid: string) => Promise<void>;
  clear: () => Promise<void>;
}

export function useActiveRestaurantPreference(): ActiveRestaurantPreference {
  const [uuid, setUuid] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;

    window.electron
      .activeRestaurant()
      .then(read => {
        if (alive) {
          setUuid(read);
        }
      })
      .catch((err: unknown) => {
        // Um arquivo de preferência ilegível não pode impedir o PDV de imprimir: segue como quem nunca escolheu.
        log.error('read active restaurant failed', err);
      })
      .finally(() => {
        if (alive) {
          setLoaded(true);
        }
      });

    return () => {
      alive = false;
    };
  }, []);

  const save = useCallback(async (next: string): Promise<void> => {
    await window.electron.setActiveRestaurant(next);
    setUuid(next);
  }, []);

  const clear = useCallback(async (): Promise<void> => {
    await window.electron.setActiveRestaurant(null);
    setUuid(null);
  }, []);

  return { uuid, loaded, save, clear };
}
