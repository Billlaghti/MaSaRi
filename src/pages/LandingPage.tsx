import React, { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';

export const LandingPage: React.FC = () => {
  const { firebaseUser, profile, loading, needsOnboarding } = useAuth();
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  useEffect(() => {
    if (loading) return;
    if (firebaseUser && profile) {
      navigate(profile.role === 'admin' ? '/dashboard' : '/customer-dashboard', { replace: true });
    } else if (firebaseUser && needsOnboarding) {
      navigate('/register', { replace: true });
    }
  }, [firebaseUser, profile, loading, needsOnboarding, navigate]);

  return (
    <div className="login-screen">
      <div className="login-card glass-card fade-in">
        <div className="login-card__brand">
          <span className="brand-dot brand-dot--lg" />
          <span className="display-font" style={{ fontSize: 18 }}>
            {t('appName')}
          </span>
        </div>
        <h1 className="login-card__title">{t('welcomeBack')}</h1>
        <p className="login-card__subtitle">{t('signInAdminOrCustomer')}</p>

        <Link to="/login" className="btn btn--primary btn--block">
          <span className="material-symbols-rounded">login</span>
          <span>{t('signIn')}</span>
        </Link>

        <Link to="/register" className="btn btn--secondary btn--block" style={{ marginTop: 10 }}>
          <span className="material-symbols-rounded">person_add</span>
          <span>{t('createAccount')}</span>
        </Link>

        <Link to="/enter-code" className="btn btn--ghost btn--block" style={{ marginTop: 10 }}>
          <span className="material-symbols-rounded">confirmation_number</span>
          <span>{t('enterCode')}</span>
        </Link>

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
          <span />
        </div>
      </div>
    </div>
  );
};
