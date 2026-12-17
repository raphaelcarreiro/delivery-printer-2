/**
 * `internal_code` do 401 que a delivery-api devolve quando o vínculo da conta com a loja ativa foi
 * revogado. Esse 401 não traz `code`, e é por este valor que se distingue de sessão expirada.
 */
export const RESTAURANT_LINK_REVOKED = 'restaurant_link_revoked';
