import React, { useMemo, useState } from 'react';
import Button from 'renderer/base/Button';
import OptionCardGroup, { OptionCard } from 'renderer/components/printer-settings/OptionCardGroup';
import { AccountRestaurant } from 'renderer/types/accountRestaurant';
import styles from './StoreChoice.module.css';

interface StoreChoiceProps {
  restaurants: AccountRestaurant[];
  onConfirm(uuid: string): void;
  onLogout(): void;
}

// A imagem da loja não é exibida: o app não busca imagem da internet (RN-01 da interface).
const StoreChoice: React.FC<StoreChoiceProps> = ({ restaurants, onConfirm, onLogout }) => {
  // Nada vem marcado: preselecionar uma loja faria o operador confirmar sem ter olhado.
  const [selected, setSelected] = useState<string | null>(null);

  const options = useMemo<OptionCard<string>[]>(
    () =>
      restaurants.map(restaurant => ({
        value: restaurant.uuid,
        name: restaurant.name,
        description: restaurant.alias ?? '',
      })),
    [restaurants]
  );

  return (
    <div className={styles.container}>
      <div className={styles.step}>Última etapa</div>
      <div className={styles.title}>De qual loja é este computador?</div>
      <div className={styles.body}>
        Esta conta atende mais de uma loja. A escolha vale só neste computador: é dela que virão os pedidos para
        impressão aqui. Dá para mudar depois, em Configurações.
      </div>
      <OptionCardGroup
        label="Loja deste computador"
        labelId="store-choice-label"
        value={selected}
        options={options}
        onChange={setSelected}
      />
      <div className={styles.actions}>
        <Button
          variant="contained"
          size={42}
          disabled={selected === null}
          onClick={() => selected !== null && onConfirm(selected)}
        >
          Confirmar
        </Button>
        <Button variant="outlined" size={42} onClick={onLogout}>
          Sair
        </Button>
      </div>
    </div>
  );
};

export default StoreChoice;
