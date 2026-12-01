import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/ToastProvider';
import { activateIssuedTicket, findTicketByCode } from '../services/queueService';
import { startTicketSession } from '../utils/ticketSession';
import { QrScannerModal } from '../components/qr/QrScannerModal';
import type { TicketCodeIndex } from '../types/models';

export const EnterCodePage: React.FC = () => {
  const { firebaseUser, profile } = useAuth();
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [code, setCode] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const openFoundTicket = async (found: TicketCodeIndex) => {
    let target = found;
    if (found.status === 'issued' && profile?.role !== 'admin') {
      try {
        target = await activateIssuedTicket(found.code);
      } catch (err) {
        const raw = err instanceof Error ? err.message : '';
        if (raw === 'queueFull') toast(t('queueFullError'), 'error');
        else if (raw === 'Queue is not open') toast(t('queueNotOpen'), 'error');
        else toast(t('operationFailed'), 'error');
        return;
      }
    }
    if (!firebaseUser) {
      startTicketSession(target.ticketId, target.businessId, target.code);
    }
    navigate(
      `/ticket-status?ticket=${encodeURIComponent(target.ticketId)}&biz=${encodeURIComponent(target.businessId)}&code=${encodeURIComponent(target.code)}`
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = code.trim().toUpperCase();
    if (!cleaned) return;
    setLookingUp(true);
    try {
      const found = await findTicketByCode(cleaned);
      if (!found) {
        toast(t('codeNotFound'), 'error');
        return;
      }
      await openFoundTicket(found);
    } catch {
      toast(t('codeNotFound'), 'error');
    } finally {
      setLookingUp(false);
    }
  };

  return (
    <div className="login-screen">
      <div className="login-card glass-card fade-in">
        <div className="login-card__brand">
          <span className="brand-dot brand-dot--lg" />
          <span className="display-font" style={{ fontSize: 18 }}>
            {t('appName')}
          </span>
        </div>

        <h1 className="login-card__title">{t('enterCodeTitle')}</h1>
        <p className="login-card__subtitle">{t('enterCodeHint')}</p>

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label>{t('ticketCode')}</label>
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder={t('enterCodePlaceholder')}
              style={{ textTransform: 'uppercase', letterSpacing: '0.06em' }}
              required
            />
          </div>
          <button type="submit" className="btn btn--primary btn--block" disabled={lookingUp}>
            <span className="material-symbols-rounded">search</span>
            <span>{t('findTicket')}</span>
          </button>
        </form>

        <button
          type="button"
          className="btn btn--secondary btn--block"
          style={{ marginTop: 10 }}
          onClick={() => setScannerOpen(true)}
        >
          <span className="material-symbols-rounded">qr_code_scanner</span>
          <span>{t('scanQr')}</span>
        </button>

        <div className="flex-between" style={{ marginTop: 22 }}>
          <div className="header-controls">
            <button
              type="button"
              className="icon-btn"
              onClick={toggleTheme}
              aria-label={t('theme')}
            >
              <span className="material-symbols-rounded">
                {theme === 'dark' ? 'dark_mode' : 'light_mode'}
              </span>
            </button>
            <button
              type="button"
              className="icon-btn lang-toggle-btn"
              onClick={toggleLang}
              aria-label={t('language')}
            >
              {lang === 'en' ? 'AR' : 'EN'}
            </button>
          </div>
          <Link to="/landing" className="muted" style={{ fontSize: 13 }}>
            {t('backToLanding')}
          </Link>
        </div>
      </div>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(found) => {
          setScannerOpen(false);
          openFoundTicket(found);
        }}
        onError={(msg) => toast(msg, 'error')}
      />
    </div>
  );
};
