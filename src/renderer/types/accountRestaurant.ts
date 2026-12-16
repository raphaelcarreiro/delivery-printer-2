// Uma loja da conta, como o GET /whoami a devolve em `restaurants[]` (AccountRestaurantPresenter da
// delivery-api). Vínculo inativo e loja inativa não entram na lista, então o que chega aqui é sempre
// uma loja que a conta pode atender.
export interface AccountRestaurant {
  uuid: string;
  name: string;
  // Pode vir nulo: nem toda loja tem apelido cadastrado.
  alias: string | null;
  // A API devolve a URL da imagem, ou null. O app não busca imagem da internet (RN-01 da interface),
  // então o campo é carregado e não exibido.
  image: string | null;
  rule: string;
  // Nulo é o caso previsto do vínculo de suporte, que a delivery-api cria sem perfil (RN-23 da #1598).
  profile: { id: string; name: string } | null;
  // Qual das lojas é a visão ativa da sessão que respondeu.
  is_active_view: boolean;
  is_root: boolean;
}
