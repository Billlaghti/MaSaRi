import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { useI18n } from '../../context/I18nContext';

interface ConfirmOptions {
  title?: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface PromptOptions {
  title?: string;
  label?: string;
  placeholder?: string;
  defaultValue?: string;
  confirmLabel?: string;
}

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectOptions {
  title?: string;
  label?: string;
  options: SelectOption[];
  confirmLabel?: string;
}

type ActiveModal =
  | { kind: 'confirm'; options: ConfirmOptions; resolve: (value: boolean) => void }
  | { kind: 'prompt'; options: PromptOptions; resolve: (value: string | null) => void }
  | { kind: 'select'; options: SelectOptions; resolve: (value: string | null) => void }
  | null;

interface DialogContextValue {
  confirmDialog: (options: ConfirmOptions) => Promise<boolean>;
  promptDialog: (options: PromptOptions) => Promise<string | null>;
  selectDialog: (options: SelectOptions) => Promise<string | null>;
}

const DialogContext = createContext<DialogContextValue | null>(null);

export const DialogProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { t } = useI18n();
  const [modal, setModal] = useState<ActiveModal>(null);
  const [inputValue, setInputValue] = useState('');
  const [selectValue, setSelectValue] = useState('');

  const confirmDialog = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setModal({ kind: 'confirm', options, resolve });
    });
  }, []);

  const promptDialog = useCallback((options: PromptOptions) => {
    setInputValue(options.defaultValue || '');
    return new Promise<string | null>((resolve) => {
      setModal({ kind: 'prompt', options, resolve });
    });
  }, []);

  const selectDialog = useCallback((options: SelectOptions) => {
    setSelectValue(options.options[0]?.value || '');
    return new Promise<string | null>((resolve) => {
      setModal({ kind: 'select', options, resolve });
    });
  }, []);

  const closeCancel = useCallback(() => {
    setModal((current) => {
      if (!current) return null;
      if (current.kind === 'confirm') current.resolve(false);
      else current.resolve(null);
      return null;
    });
  }, []);

  useEffect(() => {
    if (!modal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modal, closeCancel]);

  const handleConfirm = () => {
    if (!modal) return;
    if (modal.kind === 'confirm') {
      modal.resolve(true);
    } else if (modal.kind === 'prompt') {
      modal.resolve(inputValue.trim());
    } else {
      modal.resolve(selectValue || null);
    }
    setModal(null);
  };

  return (
    <DialogContext.Provider value={{ confirmDialog, promptDialog, selectDialog }}>
      {children}
      {modal && (
        <div
          className="modal-overlay show"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeCancel();
          }}
        >
          <div className="modal glass-card" role="dialog" aria-modal="true">
            <h3 className="modal-title">
              {modal.options.title || (modal.kind === 'confirm' ? t('areYouSure') : '')}
            </h3>

            {modal.kind === 'confirm' && (
              <p className="modal-message">{modal.options.message || ''}</p>
            )}

            {modal.kind === 'prompt' && (
              <div className="field" style={{ marginTop: 12 }}>
                {modal.options.label && <label>{modal.options.label}</label>}
                <input
                  type="text"
                  autoFocus
                  value={inputValue}
                  placeholder={modal.options.placeholder || ''}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleConfirm();
                    }
                  }}
                />
              </div>
            )}

            {modal.kind === 'select' && (
              <div className="field" style={{ marginTop: 12 }}>
                {modal.options.label && <label>{modal.options.label}</label>}
                <select
                  value={selectValue}
                  onChange={(e) => setSelectValue(e.target.value)}
                >
                  {modal.options.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="modal-actions">
              <button type="button" className="btn btn--ghost" onClick={closeCancel}>
                {modal.kind === 'confirm' && modal.options.cancelLabel
                  ? modal.options.cancelLabel
                  : t('cancel')}
              </button>
              <button
                type="button"
                className={`btn ${modal.kind === 'confirm' && modal.options.danger ? 'btn--danger' : 'btn--primary'}`}
                onClick={handleConfirm}
              >
                {modal.kind === 'confirm'
                  ? modal.options.confirmLabel || t('yes')
                  : modal.options.confirmLabel || (modal.kind === 'prompt' ? t('callNext') : t('save'))}
              </button>
            </div>
          </div>
        </div>
      )}
    </DialogContext.Provider>
  );
};

export function useDialog() {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error('useDialog must be used within DialogProvider');
  return ctx;
}
