import { api } from './api';

// A resposta traz `restaurant` como recorte ({ uuid, name }), não o Restaurant que a sessão usa:
// quem troca reconfere a sessão em vez de adotar o recorte.
export async function switchActiveRestaurant(uuid: string): Promise<void> {
  await api.patch('account/active-restaurant', { restaurant_uuid: uuid });
}
