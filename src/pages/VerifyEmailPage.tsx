import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/ToastProvider';
import { mapFirebaseAuthError } from '../services/authService';

export const VerifyEmailPage: React.FC = () => {
  const {
    firebaseUser,
    privateInfo,
    profile,
    emailVerified,
    sendVerificationEmail,
    refreshVerificationStatus,
  } = useAuth();
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();

  const [sendingVerification, setSendingVerification] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'info' | 'error';
    text: string;
  } | null>(null);

  const dashboardPath = profile?.role === 'admin' ? '/dashboard' : '/customer-dashboard';
  const userEmail = firebaseUser?.email || privateInfo?.email || t('none');

  const handleSendVerification = async () => {
    setStatusMessage(null);
    setSendingVerification(true);
    try {
      await sendVerificationEmail();
      const msg = t('verificationEmailSent');
      setStatusMessage({ type: 'info', text: msg });
      toast(msg, 'success');
    } catch (err) {
      const msg = t(mapFirebaseAuthError(err)) || t('authGenericError');
      setStatusMessage({ type: 'error', text: msg });
      toast(msg, 'error');
    } finally {
      setSendingVerification(false);
    }
  };

  const handleRefreshStatus = async () => {
    setStatusMessage(null);
    setCheckingStatus(true);
    try {
      const verified = await refreshVerificationStatus();
      const msg = verified ? t('emailNowVerified') : t('emailStillUnverified');
      setStatusMessage({ type: 'info', text: msg });
      toast(msg, verified ? 'success' : 'info');
    } catch (err) {
      const msg = t(mapFirebaseAuthError(err)) || t('authGenericError');
      setStatusMessage({ type: 'error', text: msg });
      toast(msg, 'error');
    } finally {
      setCheckingStatus(false);
    }
  };

  const isBusy = sendingVerification || checkingStatus;

  return (
    <div className="login-screen">
      <div className="login-card glass-card fade-in" style={{ maxWidth: 460 }}>
        <div className="login-card__brand">
          <span className="brand-dot brand-dot--lg" />
          <span className="display-font" style={{ fontSize: 18 }}>
            {t('appName')}
          </span>
        </div>

        <h1 className="login-card__title">{t('emailVerification')}</h1>
        <p className="login-card__subtitle">{t('emailVerificationStatusLabel')}</p>

        <div
          className={`verification-banner card ${
            emailVerified ? 'verification-banner--verified' : 'verification-banner--unverified'
          }`}
          style={{ marginBottom: 16 }}
        >
          <div className="verification-banner__top">
            <div className="verification-banner__title-row" style={{ minWidth: 0 }}>
              <span className="material-symbols-rounded verification-banner__icon">
                {emailVerified ? 'verified_user' : 'mark_email_unread'}
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{t('email')}</div>
                <div
                  className="muted"
                  style={{
                    fontSize: 13,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    wordBreak: 'break-all',
                  }}
                >
                  {userEmail}
                </div>
              </div>
            </div>
            <span className={`badge ${emailVerified ? 'badge--open' : 'badge--waiting'}`}>
              <span className="badge__dot" />
              {emailVerified ? t('verified') : t('unverified')}
            </span>
          </div>

          <p className="muted verification-banner__desc">
            {emailVerified ? t('emailVerifiedDesc') : t('emailUnverifiedPolicyDesc')}
          </p>
        </div>

        {statusMessage && (
          <div
            className={statusMessage.type === 'error' ? 'auth-error-alert' : 'auth-info-alert'}
            role={statusMessage.type === 'error' ? 'alert' : 'status'}
          >
            <span className="material-symbols-rounded" style={{ fontSize: 18 }}>
              {statusMessage.type === 'error' ? 'error' : emailVerified ? 'verified' : 'info'}
            </span>
            <span>{statusMessage.text}</span>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <button
            type="button"
            className={emailVerified ? 'btn btn--secondary btn--block' : 'btn btn--primary btn--block'}
            disabled={emailVerified || isBusy}
            onClick={handleSendVerification}
          >
            <span className="material-symbols-rounded" style={{ fontSize: 18 }}>
              {sendingVerification ? 'hourglass_top' : 'send'}
            </span>
            <span>
              {sendingVerification ? t('sending') : t('sendVerificationEmail')}
            </span>
          </button>

          <button
            type="button"
            className="btn btn--secondary btn--block"
            disabled={isBusy}
            onClick={handleRefreshStatus}
          >
            <span className="material-symbols-rounded" style={{ fontSize: 18 }}>
              {checkingStatus ? 'hourglass_top' : 'refresh'}
            </span>
            <span>
              {checkingStatus ? t('checking') : t('iveVerifiedRefreshStatus')}
            </span>
          </button>

          <Link
            to={dashboardPath}
            className={emailVerified ? 'btn btn--primary btn--block' : 'btn btn--ghost btn--block'}
          >
            <span className="material-symbols-rounded icon-flip-rtl" style={{ fontSize: 18 }}>
              arrow_back
            </span>
            <span>{t('backToDashboard')}</span>
          </Link>
        </div>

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
          <Link to={dashboardPath} className="muted" style={{ fontSize: 13 }}>
            {profile?.role === 'admin' ? t('dashboard') : t('customerDashboard')}
          </Link>
        </div>
      </div>
    </div>
  );
};
