import { useCallback, useEffect, useRef } from 'react';
import { useAuth } from 'renderer/providers/auth';
import { useMessaging } from 'renderer/providers/messaging';
import { switchActiveRestaurant } from 'renderer/services/activeRestaurant';
import { apiValidationMessage } from 'renderer/services/apiMessage';
import { log } from 'renderer/services/log';
import { adminStore, boardStore, orderStore, receiptStore } from 'renderer/services/socketStores';
import { useActiveRestaurantPreference } from './useActiveRestaurantPreference';

type PrinterExitedAck = { event: string; message: 'OK' | 'IGNORED' };

// The gateway answers right away; this only bounds a socket that looks connected and is dead.
const EXIT_ACK_TIMEOUT_MS = 3000;

const STORES = [adminStore, orderStore, boardStore, receiptStore];

/**
 * Tells the old store this printer left. The raw uuid goes out, not an object: the gateway compares it with
 * the one from the handshake and answers IGNORED, with no visible error, to anything else. Never rejects:
 * a refused or unanswered notice must not hold the switch.
 */
async function announceExit(uuid: string): Promise<void> {
  try {
    const ack = await adminStore.emitWithAck<PrinterExitedAck>('printer_exited', uuid, EXIT_ACK_TIMEOUT_MS);

    if (ack?.message === 'IGNORED') {
      log.error('printer_exited ignored by the gateway', ack);
    }
  } catch (err) {
    log.error('printer_exited got no answer', err);
  }
}

function reconnect(uuid: string): void {
  for (const store of STORES) {
    store.connect(uuid);
  }
}

/**
 * Switches the store this computer prints for. The order is the rule, and each step exists for a measured reason:
 *  1. printer_exited on the OLD store -> afterwards there is no socket to emit on, and the old store would keep a
 *     ghost printer online (RF-16).
 *  2. disconnect() on the FOUR stores -> connect() has a guard and the room is picked in the handshake, so
 *     connecting with the new uuid on a live store does nothing (RN-06).
 *  3. save the choice -> BEFORE the PATCH: otherwise the session is on the new store with the file on the old one,
 *     and the next login swaps back with nothing said (RN-01).
 *  4. PATCH -> changes the session's view and renews the cookies.
 *  5. reload the session -> the PATCH answers a cut-down {uuid, name}; printer_settings comes from the whoami.
 * The socket hooks reconnect on their own when `restaurant` changes, which is what puts them in the new room.
 * Failing at 3 or 4 puts the sockets back on the old store, because that is where the session still is.
 */
export function useStoreSwitch(): (uuid: string) => Promise<boolean> {
  const { restaurant, reloadSession } = useAuth();
  const messaging = useMessaging();
  const preference = useActiveRestaurantPreference();
  const running = useRef(false);
  // messaging is a fresh object on every render of its provider: reading it by ref keeps the callback stable.
  const messagingRef = useRef(messaging);

  useEffect(() => {
    messagingRef.current = messaging;
  }, [messaging]);

  const { uuid: previous, save, clear, setSwitching } = preference;
  const currentUuid = restaurant?.uuid ?? null;

  return useCallback(
    async (uuid: string): Promise<boolean> => {
      if (running.current || currentUuid === null || uuid === currentUuid) {
        return false;
      }

      running.current = true;
      // Before the first await: from the save on, the preference points at a store the session is not on yet.
      setSwitching(uuid);

      try {
        await announceExit(currentUuid);
        STORES.forEach(store => store.disconnect());

        try {
          await save(uuid);
        } catch (err) {
          log.error('save active restaurant failed', err);
          messagingRef.current.handleOpen('Não foi possível guardar a loja escolhida. A loja não foi trocada.');
          reconnect(currentUuid);
          setSwitching(null);
          return false;
        }

        try {
          await switchActiveRestaurant(uuid);
        } catch (err) {
          log.error('switch active restaurant failed', err);

          try {
            await (previous === null ? clear() : save(previous));
          } catch (rollbackErr) {
            log.error('restore active restaurant failed', rollbackErr);
          }

          messagingRef.current.handleOpen(
            apiValidationMessage(err) ?? 'Não foi possível trocar de loja. Este computador continua na loja anterior.'
          );
          reconnect(currentUuid);
          setSwitching(null);
          return false;
        }

        // Does not reject: a failed whoami goes to the session's failure state, which unmounts the shell.
        await reloadSession();
        return true;
      } finally {
        running.current = false;
      }
    },
    [currentUuid, previous, save, clear, setSwitching, reloadSession]
  );
}
