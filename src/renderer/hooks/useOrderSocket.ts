import { useEffect, useSyncExternalStore } from 'react';
import { useAuth } from 'renderer/providers/auth';
import { orderStore as store } from 'renderer/services/socketStores';

export function useOrderSocket() {
  const { restaurant } = useAuth();

  useEffect(() => {
    if (restaurant) {
      store.connect(restaurant.uuid);
    }
  }, [restaurant]);

  useEffect(() => {
    return () => {
      store.disconnect();
    };
  }, []);

  return useSyncExternalStore(
    store.subscribe.bind(store),
    store.getSnapshot.bind(store),
    store.getSnapshot.bind(store)
  );
}
