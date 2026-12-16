import React, { useEffect, useRef } from 'react';
import Button from 'renderer/base/Button';
import Icon from 'renderer/base/Icon';
import styles from './StoreSwitchDialog.module.css';

interface StoreSwitchDialogProps {
  currentName: string;
  targetName: string;
  busy: boolean;
  onCancel(): void;
  onConfirm(): void;
}

const FOCUSABLE = 'button:not(:disabled), [tabindex]:not([tabindex="-1"])';

// Same shape as RestartDialog, which is the modal this app already has. The text names both stores on
// purpose (RN-08): a generic "are you sure?" is what lets a wrong click at the counter move the printing.
const StoreSwitchDialog: React.FC<StoreSwitchDialogProps> = ({
  currentName,
  targetName,
  busy,
  onCancel,
  onConfirm,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    panelRef.current?.focus();

    return () => {
      if (opener?.isConnected) {
        opener.focus();
      }
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        onCancel();
      }
    }

    document.addEventListener('keydown', handleKeyDown);

    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onCancel, busy]);

  function handlePanelKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'Tab' || !panelRef.current) {
      return;
    }

    const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));

    if (items.length === 0) {
      return;
    }

    const first = items[0];
    const last = items[items.length - 1];

    if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className={styles.root}>
      <div className={styles.veil} onClick={busy ? undefined : onCancel} aria-hidden />
      <div
        ref={panelRef}
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="store-switch-dialog-title"
        tabIndex={-1}
        onKeyDown={handlePanelKeyDown}
      >
        <div className={styles.head}>
          <span className={styles.badge}>
            <Icon name="print" size={22} />
          </span>
          <h2 id="store-switch-dialog-title" className={styles.title}>
            Trocar a loja deste computador?
          </h2>
        </div>
        <p className={styles.text}>
          Este computador vai parar de imprimir os pedidos de <strong>{currentName}</strong> e passar a imprimir os de{' '}
          <strong>{targetName}</strong>. No painel, a impressora vai aparecer online em {targetName}.
        </p>
        <div className={styles.queue}>
          <Icon name="stacks" size={18} />
          <span>Os comprovantes que já estão na fila continuam saindo.</span>
        </div>
        <div className={styles.actions}>
          <Button variant="outlined" size={38} disabled={busy} onClick={onCancel}>
            Cancelar
          </Button>
          <Button variant="contained" size={38} disabled={busy} onClick={onConfirm}>
            {busy ? 'Trocando...' : 'Trocar de loja'}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default StoreSwitchDialog;
