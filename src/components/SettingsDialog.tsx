import { useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import type { DashboardSnapshot, PublicConfig } from '../../server/types';
import { fetchConfig } from '../lib/api';
import { ConnectionForm } from './ConnectScreen';

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  onSaved: (snapshot: DashboardSnapshot) => void;
}

/**
 * Native HTML <dialog> modal with showModal(), Escape handling,
 * and header close icon button.
 */
export function SettingsDialog({ open, onClose, onSaved }: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [loading, setLoading] = useState(false);
  const [existingConfig, setExistingConfig] = useState<PublicConfig | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) dialog.showModal();
      setLoading(true);
      fetchConfig()
        .then(setExistingConfig)
        .catch(() => setExistingConfig(null))
        .finally(() => setLoading(false));
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="kit-dialog"
      aria-labelledby="settings-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="kit-dialog__body">
        <div className="panel__head" style={{ marginBottom: 0, alignItems: 'center' }}>
          <div>
            <h2 id="settings-dialog-title" className="panel__title" style={{ fontSize: 'var(--text-lg)' }}>
              Connection Settings
            </h2>
            <p className="panel__sub">
              Saved locally in <code>data/config.json</code>.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--quiet"
            onClick={onClose}
            aria-label="Close settings"
          >
            <X size={18} />
          </button>
        </div>

        {loading ? (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--ink-muted)' }}>
            <Loader2 size={20} className="spin" />
          </div>
        ) : (
          <ConnectionForm
            existingConfig={existingConfig}
            showDisconnect={Boolean(existingConfig?.configured)}
            onConnected={(next) => {
              onSaved(next);
              onClose();
            }}
            onCancel={onClose}
          />
        )}
      </div>
    </dialog>
  );
}
