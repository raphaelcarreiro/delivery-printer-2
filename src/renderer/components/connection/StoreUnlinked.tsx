import React from 'react';
import Button from 'renderer/base/Button';
import Icon from 'renderer/base/Icon';
import styles from './StoreUnlinked.module.css';

interface StoreUnlinkedProps {
  onRetry(): void;
  onLogout(): void;
}

// No automatic retry, the opposite of NoConnection: the credential is right and the login redoes the
// same claim, so repeating does not change the answer. The operator decides, by leaving or by retrying.
const StoreUnlinked: React.FC<StoreUnlinkedProps> = ({ onRetry, onLogout }) => (
  <div className={styles.container} role="alert">
    <div className={styles.badge}>
      <Icon name="warning" size={36} />
    </div>
    <div className={styles.title}>Esta conta não tem mais acesso a esta loja</div>
    <div className={styles.body}>
      O acesso desta conta à loja deste computador foi removido no painel. Entrar de novo com a mesma conta não resolve:
      é preciso entrar com uma conta que atenda esta loja, ou pedir no painel que o acesso seja devolvido.
    </div>
    <div className={styles.actions}>
      <Button variant="contained" size={42} onClick={onLogout}>
        Sair
      </Button>
      <Button variant="outlined" size={42} onClick={onRetry}>
        Tentar novamente
      </Button>
    </div>
  </div>
);

export default StoreUnlinked;
