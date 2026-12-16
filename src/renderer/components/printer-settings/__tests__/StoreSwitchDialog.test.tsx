import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { expectNoUndefinedClasses } from 'renderer/__tests__/cssModules';
import StoreSwitchDialog from '../StoreSwitchDialog';
import styles from '../StoreSwitchDialog.module.css';

function renderDialog(busy = false, onCancel = vi.fn(), onConfirm = vi.fn()) {
  const view = render(
    <StoreSwitchDialog
      currentName="Loja Centro"
      targetName="Loja Praia"
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );

  return { ...view, onCancel, onConfirm };
}

describe('StoreSwitchDialog', () => {
  it('is a modal dialog that names both stores (RN-08)', () => {
    renderDialog();

    const dialog = screen.getByRole('dialog', { name: 'Trocar a loja deste computador?' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveFocus();
    expect(dialog).toHaveTextContent('parar de imprimir os pedidos de Loja Centro');
    expect(dialog).toHaveTextContent('passar a imprimir os de Loja Praia');
    expect(dialog).toHaveTextContent('Os comprovantes que já estão na fila continuam saindo.');
  });

  it('Esc and a click on the veil cancel', () => {
    const { onCancel, onConfirm, container } = renderDialog();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.click(container.querySelector(`.${styles.veil}`) as HTMLElement);
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  // While the switch runs there is nothing to go back to: the sockets are already down and the
  // preference is already written, so closing here would leave the operator looking at the old store.
  it('while the switch runs, nothing closes it and neither button fires', () => {
    const { onCancel, onConfirm, container } = renderDialog(true);

    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(container.querySelector(`.${styles.veil}`) as HTMLElement);

    expect(onCancel).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Trocando...' })).toBeDisabled();
  });

  it('keeps Tab inside the panel', () => {
    renderDialog();

    const confirm = screen.getByRole('button', { name: 'Trocar de loja' });
    confirm.focus();
    fireEvent.keyDown(confirm, { key: 'Tab' });
    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus();

    fireEvent.keyDown(screen.getByRole('button', { name: 'Cancelar' }), { key: 'Tab', shiftKey: true });
    expect(confirm).toHaveFocus();
  });

  it('keeps one class per element that carries layout', () => {
    const { container } = renderDialog();

    const title = screen.getByRole('heading', { name: 'Trocar a loja deste computador?' });
    expect(screen.getByRole('dialog')).toHaveClass(styles.panel);
    expect(screen.getByRole('dialog').parentElement).toHaveClass(styles.root);
    expect(container.querySelector('[aria-hidden]')).toHaveClass(styles.veil);
    expect(title).toHaveClass(styles.title);
    expect(title.parentElement).toHaveClass(styles.head);
    expect(screen.getByText('print').parentElement).toHaveClass(styles.badge);
    expect(screen.getByText(/Este computador vai parar/)).toHaveClass(styles.text);
    expect(screen.getByText(/já estão na fila/).parentElement).toHaveClass(styles.queue);
    expect(screen.getByRole('button', { name: 'Cancelar' }).parentElement).toHaveClass(styles.actions);
    expectNoUndefinedClasses(container);
  });
});
