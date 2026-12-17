import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import StoreUnlinked from '../StoreUnlinked';
import styles from '../StoreUnlinked.module.css';
import iconStyles from 'renderer/base/Icon.module.css';
import { expectNoUndefinedClasses } from 'renderer/__tests__/cssModules';

describe('StoreUnlinked', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('says what happened and what to do, with the layout classes', () => {
    const { container } = render(<StoreUnlinked onRetry={vi.fn()} onLogout={vi.fn()} />);

    expect(screen.getByRole('alert')).toHaveClass(styles.container);
    expect(screen.getByText('Esta conta não tem mais acesso a esta loja')).toHaveClass(styles.title);
    expect(screen.getByText(/foi removido no painel/)).toHaveClass(styles.body);
    expect(screen.getByText('warning').parentElement).toHaveClass(styles.badge);
    expect(screen.getByText('warning')).toHaveClass(iconStyles.root);
    expect(screen.getByRole('button', { name: 'Sair' }).parentElement).toHaveClass(styles.actions);
    expectNoUndefinedClasses(container);
  });

  it('calls onLogout on Sair and onRetry on Tentar novamente, each once', () => {
    const onRetry = vi.fn();
    const onLogout = vi.fn();
    render(<StoreUnlinked onRetry={onRetry} onLogout={onLogout} />);

    fireEvent.click(screen.getByRole('button', { name: 'Sair' }));
    expect(onLogout).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it('never retries by itself: no timer, and time passing calls nothing', () => {
    const onRetry = vi.fn();
    render(<StoreUnlinked onRetry={onRetry} onLogout={vi.fn()} />);

    expect(vi.getTimerCount()).toBe(0);
    act(() => {
      vi.advanceTimersByTime(120_000);
    });
    expect(onRetry).not.toHaveBeenCalled();
  });
});
