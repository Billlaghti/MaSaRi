import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/ToastProvider';

const GoogleMark: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
    />
  </svg>
);

export const LoginPage: React.FC = () => {
  const { firebaseUser, profile, loading, needsOnboarding, signInWithGoogle } = useAuth();
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (firebaseUser && profile) {
      navigate(profile.role === 'admin' ? '/dashboard' : '/customer-dashboard', { replace: true });
    } else if (firebaseUser && needsOnboarding) {
      navigate('/register', { replace: true });
    }
  }, [firebaseUser, profile, loading, needsOnboarding, navigate]);

  const handleGoogleSignIn = async () => {
    setSubmitting(true);
    try {
      const res = await signInWithGoogle();
      if (res.profile) {
        navigate(res.profile.role === 'admin' ? '/dashboard' : '/customer-dashboard', { replace: true });
      } else {
        navigate('/register', { replace: true });
      }
    } catch {
      toast(t('googleAuthFailed'), 'error');
    } finally {
      setSubmitting(false);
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

        <h1 className="login-card__title">{t('signIn')}</h1>
        <p className="login-card__subtitle">{t('signInToContinue')}</p>

        <button
          type="button"
          className="google-btn"
          disabled={submitting || loading}
          onClick={handleGoogleSignIn}
        >
          <GoogleMark />
          <span>{submitting ? t('signingInWithGoogle') : t('continueWithGoogle')}</span>
        </button>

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
