import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import StoreChoice from '../StoreChoice';
import styles from '../StoreChoice.module.css';
import { expectNoUndefinedClasses } from 'renderer/__tests__/cssModules';
import { AccountRestaurant } from 'renderer/types/accountRestaurant';

function store(uuid: string, name: string, alias: string | null): AccountRestaurant {
  return {
    uuid,
    name,
    alias,
    image: 'https://x/y.png',
    rule: 'admin-admin',
    profile: null,
    is_active_view: false,
    is_root: false,
  };
}

const STORES = [store('a', 'Loja Centro', 'Centro'), store('b', 'Loja Norte', null)];

function setup() {
  const onConfirm = vi.fn();
  const onLogout = vi.fn();
  const utils = render(<StoreChoice restaurants={STORES} onConfirm={onConfirm} onLogout={onLogout} />);
  return { onConfirm, onLogout, ...utils };
}

describe('StoreChoice', () => {
  it('names the step, the question and each store, with the layout classes and no image', () => {
    const { container } = setup();

    // A raiz carrega a coluna e a largura: className={styles.x} some sem deixar `undefined`, então o
    // helper não pega, e só a asserção por elemento prende a chave.
    expect(screen.getByText('Última etapa').parentElement).toHaveClass(styles.container);
    expect(screen.getByText('Última etapa')).toHaveClass(styles.step);
    expect(screen.getByText('De qual loja é este computador?')).toHaveClass(styles.title);
    expect(screen.getByText(/vale só neste computador/)).toHaveClass(styles.body);
    expect(screen.getByRole('radio', { name: 'Loja Centro' })).toHaveTextContent('Centro');
    expect(screen.getByRole('radio', { name: 'Loja Norte' })).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('button', { name: 'Confirmar' }).parentElement).toHaveClass(styles.actions);
    expectNoUndefinedClasses(container);
  });

  it('starts with nothing chosen and Confirmar disabled', () => {
    setup();

    expect(screen.getByRole('button', { name: 'Confirmar' })).toBeDisabled();
    expect(screen.getAllByRole('radio').every(radio => radio.getAttribute('aria-checked') === 'false')).toBe(true);
  });

  it('confirms the chosen store', () => {
    const { onConfirm } = setup();

    fireEvent.click(screen.getByRole('radio', { name: 'Loja Norte' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith('b');
  });

  it('Sair calls onLogout and confirms nothing', () => {
    const { onConfirm, onLogout } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Sair' }));

    expect(onLogout).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
