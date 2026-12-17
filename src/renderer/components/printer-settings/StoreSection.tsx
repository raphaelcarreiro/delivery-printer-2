import React, { useMemo, useState } from 'react';
import Button from 'renderer/base/Button';
import { useStoreSwitch } from 'renderer/hooks/useStoreSwitch';
import { useAuth } from 'renderer/providers/auth';
import { AccountRestaurant } from 'renderer/types/accountRestaurant';
import OptionCardGroup, { OptionCard } from './OptionCardGroup';
import StoreSwitchDialog from './StoreSwitchDialog';
import styles from './StoreSection.module.css';

interface StoreSwitcherProps {
  currentName: string;
  others: AccountRestaurant[];
}

// Separate from the section so the preference file is only read, and the shared preference only mounted,
// for an account with more than one store (RN-09): the single-store parc pays nothing for this.
const StoreSwitcher: React.FC<StoreSwitcherProps> = ({ currentName, others }) => {
  const switchStore = useStoreSwitch();
  const [selected, setSelected] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const options = useMemo<OptionCard<string>[]>(
    () =>
      others.map(restaurant => ({
        value: restaurant.uuid,
        name: restaurant.name,
        description: restaurant.alias ?? '',
      })),
    [others]
  );
  const target = others.find(restaurant => restaurant.uuid === selected) ?? null;

  function handleConfirm(): void {
    if (!selected) {
      return;
    }

    setBusy(true);
    switchStore(selected)
      .then(switched => {
        if (switched) {
          setSelected(null);
        }
      })
      .finally(() => {
        setBusy(false);
        setConfirming(false);
      });
  }

  return (
    <>
      <div className={styles.switcher}>
        <OptionCardGroup
          label="Passar a imprimir os pedidos de"
          labelId="store-switch-label"
          value={selected}
          options={options}
          onChange={setSelected}
        />
        <div className={styles.actions}>
          <Button variant="contained" size={38} disabled={target === null} onClick={() => setConfirming(true)}>
            Trocar de loja
          </Button>
        </div>
      </div>
      {confirming && target && (
        <StoreSwitchDialog
          currentName={currentName}
          targetName={target.name}
          busy={busy}
          onCancel={() => setConfirming(false)}
          onConfirm={handleConfirm}
        />
      )}
    </>
  );
};

// A local preference on a screen whose rest is the restaurant's, like AppearanceSection, and outside the
// "unsaved changes" bar for the same reason: it never goes to the PUT /printerSettings. With one link it
// is read-only and stays on screen, because it is what support checks over the phone before blaming a printer.
const StoreSection: React.FC = () => {
  const { restaurant, restaurants } = useAuth();
  const others = useMemo(() => restaurants.filter(item => item.uuid !== restaurant?.uuid), [restaurants, restaurant]);

  return (
    <section className={styles.root} aria-labelledby="store-title">
      <h2 className={styles.title} id="store-title">
        Loja
      </h2>
      <p className={styles.local}>Vale só neste computador, não muda o painel nem outras máquinas.</p>
      <div className={styles.current}>
        <span className={styles.currentLabel}>Este computador imprime os pedidos de</span>
        <span className={styles.currentName}>{restaurant?.name ?? 'loja não identificada'}</span>
      </div>
      {restaurants.length > 1 && restaurant && others.length > 0 && (
        <StoreSwitcher currentName={restaurant.name} others={others} />
      )}
    </section>
  );
};

export default StoreSection;
