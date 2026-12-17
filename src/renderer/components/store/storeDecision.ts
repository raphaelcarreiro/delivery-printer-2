import { AccountRestaurant } from 'renderer/types/accountRestaurant';

// A decisão de qual loja esta instalação atende, separada do componente para ser testável sem render.
//  - zero ou uma loja        -> 'ready': nada é mostrado nem pedido (RN-09)
//  - nenhuma escolha salva   -> 'choose'
//  - escolha fora da lista   -> 'choose' com discardSaved (RF-12): a lista do whoami não traz vínculo
//                               nem loja inativos, então "não está na lista" é o sinal
//  - escolha na lista        -> 'ready' se já é a visão ativa da sessão, 'switch' se é preciso trocar antes
export type StoreChoice =
  { kind: 'ready'; uuid: string | null } | { kind: 'choose'; discardSaved: boolean } | { kind: 'switch'; uuid: string };

// Vale para quem decide se vale ler a preferência: com uma loja só não há o que escolher.
export function hasStoreToChoose(restaurants: AccountRestaurant[]): boolean {
  return restaurants.length > 1;
}

export function resolveStoreChoice(restaurants: AccountRestaurant[], saved: string | null): StoreChoice {
  // Lista vazia também é 'ready': um corpo truncado não pode travar o PDV.
  if (!hasStoreToChoose(restaurants)) {
    return { kind: 'ready', uuid: restaurants[0]?.uuid ?? null };
  }

  if (saved === null) {
    return { kind: 'choose', discardSaved: false };
  }

  const match = restaurants.find(restaurant => restaurant.uuid === saved);

  if (!match) {
    return { kind: 'choose', discardSaved: true };
  }

  return match.is_active_view ? { kind: 'ready', uuid: match.uuid } : { kind: 'switch', uuid: match.uuid };
}
