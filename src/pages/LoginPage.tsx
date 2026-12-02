import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/ToastProvider';
import { isValidEmailFormat, mapFirebaseAuthError } from '../services/authService';

const GoogleMark: React.FC<{ size?: number }> = ({ size = 16 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    style={{ color: 'var(--text-secondary)', flexShrink: 0 }}
    aria-hidden="true"
  >
    <path d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
    <path d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
    <path d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
    <path d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
  </svg>
);

export const LoginPage: React.FC = () => {
  const {
    firebaseUser,
    profile,
    loading,
    needsOnboarding,
    signInWithCredentials,
    signInWithGoogle,
    sendPasswordReset,
  } = useAuth();
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);

  const [resetMode, setResetMode] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetStatus, setResetStatus] = useState<{ type: 'error' | 'success'; text: string } | null>(
    null
  );
  const [resetSubmitting, setResetSubmitting] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (firebaseUser && profile) {
      navigate(profile.role === 'admin' ? '/dashboard' : '/customer-dashboard', { replace: true });
    } else if (firebaseUser && needsOnboarding) {
      navigate('/register', { replace: true });
    }
  }, [firebaseUser, profile, loading, needsOnboarding, navigate]);

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!identifier.trim() || !password) {
      setErrorMsg(t('missingFields'));
      return;
    }

    setSubmitting(true);
    try {
      const res = await signInWithCredentials(identifier, password);
      if (res.profile) {
        navigate(res.profile.role === 'admin' ? '/dashboard' : '/customer-dashboard', {
          replace: true,
        });
      } else {
        navigate('/register', { replace: true });
      }
    } catch (err) {
      const errKey = mapFirebaseAuthError(err);
      setErrorMsg(t(errKey) || t('authInvalidCredentials'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg('');
    setGoogleSubmitting(true);
    try {
      const res = await signInWithGoogle();
      if (res.profile) {
        navigate(res.profile.role === 'admin' ? '/dashboard' : '/customer-dashboard', {
          replace: true,
        });
      } else {
        navigate('/register', { replace: true });
      }
    } catch (err) {
      const errKey = mapFirebaseAuthError(err);
      const msg = t(errKey) || t('googleAuthFailed');
      setErrorMsg(msg);
      toast(msg, 'error');
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetStatus(null);

    if (!isValidEmailFormat(resetEmail)) {
      setResetStatus({ type: 'error', text: t('authInvalidEmail') });
      return;
    }

    setResetSubmitting(true);
    try {
      await sendPasswordReset(resetEmail);
      setResetStatus({ type: 'success', text: t('passwordResetSent') });
    } catch (err) {
      const errKey = mapFirebaseAuthError(err);
      // Avoid enumerating whether an email is registered on user-not-found
      if (errKey === 'authInvalidCredentials') {
        setResetStatus({ type: 'success', text: t('passwordResetSent') });
      } else {
        setResetStatus({ type: 'error', text: t(errKey) || t('authGenericError') });
      }
    } finally {
      setResetSubmitting(false);
    }
  };

  const isBusy = submitting || googleSubmitting || loading;

  return (
    <div className="login-screen">
      <div className="login-card glass-card fade-in">
        <div className="login-card__brand">
          <span className="brand-dot brand-dot--lg" />
          <span className="display-font" style={{ fontSize: 18 }}>
            {t('appName')}
          </span>
        </div>

        {!resetMode ? (
          <>
            <h1 className="login-card__title">{t('signIn')}</h1>
            <p className="login-card__subtitle">{t('signInCredentialsSubtitle')}</p>

            {errorMsg && (
              <div className="auth-error-alert" role="alert">
                <span className="material-symbols-rounded" style={{ fontSize: 18 }}>
                  error
                </span>
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleCredentialsSubmit}>
              <div className="field">
                <label htmlFor="login-identifier">{t('usernameOrEmail')}</label>
                <input
                  id="login-identifier"
                  type="text"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={t('usernameOrEmailPlaceholder')}
                  autoComplete="username"
                  disabled={isBusy}
                  required
                />
              </div>

              <div className="field">
                <div className="flex-between" style={{ marginBottom: 4 }}>
                  <label htmlFor="login-password" style={{ marginBottom: 0 }}>
                    {t('password')}
                  </label>
                  <button
                    type="button"
                    className="link-inline-btn"
                    onClick={() => {
                      setResetMode(true);
                      setResetStatus(null);
                      if (identifier.includes('@')) setResetEmail(identifier.trim());
                    }}
                  >
                    {t('forgotPassword')}
                  </button>
                </div>
                <div className="password-field">
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('passwordPlaceholder')}
                    autoComplete="current-password"
                    disabled={isBusy}
                    required
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? t('hidePassword') : t('showPassword')}
                    title={showPassword ? t('hidePassword') : t('showPassword')}
                  >
                    <span className="material-symbols-rounded" style={{ fontSize: 19 }}>
                      {showPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
              </div>

              <button type="submit" className="btn btn--primary btn--block" disabled={isBusy}>
                <span className="material-symbols-rounded">login</span>
                <span>{submitting ? t('signingIn') : t('login')}</span>
              </button>
            </form>

            <div className="auth-divider">
              <span>{t('or')}</span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <button
                type="button"
                className="google-btn google-btn--sm"
                disabled={isBusy}
                onClick={handleGoogleSignIn}
              >
                <GoogleMark size={15} />
                <span>{googleSubmitting ? t('signingInWithGoogle') : t('continueWithGoogle')}</span>
              </button>
            </div>
          </>
        ) : (
          <>
            <h1 className="login-card__title">{t('resetPasswordTitle')}</h1>
            <p className="login-card__subtitle">{t('resetPasswordSubtitle')}</p>

            <div className="auth-info-alert" style={{ marginBottom: 14 }}>
              <span className="material-symbols-rounded" style={{ fontSize: 18 }}>
                verified_user
              </span>
              <span>{t('resetPasswordVerificationPolicy')}</span>
            </div>

            {resetStatus && (
              <div
                className={
                  resetStatus.type === 'error' ? 'auth-error-alert' : 'auth-info-alert'
                }
                role="status"
              >
                <span className="material-symbols-rounded" style={{ fontSize: 18 }}>
                  {resetStatus.type === 'error' ? 'error' : 'mark_email_read'}
                </span>
                <span>{resetStatus.text}</span>
              </div>
            )}

            <form onSubmit={handlePasswordReset}>
              <div className="field">
                <label htmlFor="reset-email">{t('email')}</label>
                <input
                  id="reset-email"
                  type="email"
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder={t('emailPlaceholder')}
                  autoComplete="email"
                  disabled={resetSubmitting}
                  required
                />
              </div>

              <button
                type="submit"
                className="btn btn--primary btn--block"
                disabled={resetSubmitting}
              >
                <span className="material-symbols-rounded">mail</span>
                <span>{resetSubmitting ? t('sending') : t('sendRecoveryEmail')}</span>
              </button>

              <button
                type="button"
                className="btn btn--ghost btn--block"
                style={{ marginTop: 10 }}
                onClick={() => {
                  setResetMode(false);
                  setResetStatus(null);
                }}
              >
                <span>{t('backToLogin')}</span>
              </button>
            </form>
          </>
        )}

        <div className="login-hint">
          <span>{t('dontHaveAccount')} </span>
          <Link to="/register" style={{ color: 'var(--accent-teal)', fontWeight: 600 }}>
            {t('createAccount')}
          </Link>
        </div>

        <div className="login-hint" style={{ marginTop: 10 }}>
          <Link to="/enter-code" className="muted" style={{ fontWeight: 600 }}>
            {t('enterCode')}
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
          <Link to="/landing" className="muted" style={{ fontSize: 13 }}>
            {t('backToLanding')}
          </Link>
        </div>
      </div>
    </div>
  );
};
