import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/ToastProvider';
import {
  completeBusinessRegistration,
  completeCustomerRegistration,
} from '../services/authService';
import {
  isCompanyUsernameAvailable,
  isValidCompanyUsernameFormat,
  normalizeCompanyUsername,
} from '../services/businessService';
import type { BusinessMode } from '../types/models';

export const RegisterPage: React.FC = () => {
  const { firebaseUser, profile, loading, signInWithGoogle, refreshProfile, signOut } = useAuth();
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [roleChoice, setRoleChoice] = useState<'admin' | 'customer'>('admin');
  const [fullName, setFullName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [companyUsername, setCompanyUsername] = useState('');
  const [businessMode, setBusinessMode] = useState<BusinessMode>('queue');
  const [phone, setPhone] = useState('');
  const [usernameFeedback, setUsernameFeedback] = useState<{ text: string; ok: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (firebaseUser && profile) {
      navigate(profile.role === 'admin' ? '/dashboard' : '/customer-dashboard', { replace: true });
    }
  }, [firebaseUser, profile, loading, navigate]);

  useEffect(() => {
    if (firebaseUser?.displayName && !fullName) {
      setFullName(firebaseUser.displayName);
    }
  }, [firebaseUser, fullName]);

  useEffect(() => {
    const code = normalizeCompanyUsername(companyUsername);
    if (!code) {
      setUsernameFeedback(null);
      return;
    }
    if (!isValidCompanyUsernameFormat(code)) {
      setUsernameFeedback({ text: t('invalidCompanyUsername'), ok: false });
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const available = await isCompanyUsernameAvailable(code);
        if (cancelled) return;
        setUsernameFeedback({
          text: available ? `${code} — available` : t('companyUsernameTaken'),
          ok: available,
        });
      } catch {
        // ignore check failure
      }
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [companyUsername, t]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const cleanName = (fullName || firebaseUser?.displayName || '').trim();
    if (!cleanName) {
      toast(t('missingFields'), 'error');
      return;
    }

    if (roleChoice === 'admin') {
      const code = normalizeCompanyUsername(companyUsername);
      if (!businessName.trim() || !code) {
        toast(t('missingFields'), 'error');
        return;
      }
      if (!isValidCompanyUsernameFormat(code)) {
        toast(t('invalidCompanyUsername'), 'error');
        return;
      }
    }

    setSubmitting(true);
    try {
      let activeUser = firebaseUser;
      if (!activeUser) {
        const signed = await signInWithGoogle();
        if (signed.profile) {
          navigate(signed.profile.role === 'admin' ? '/dashboard' : '/customer-dashboard', {
            replace: true,
          });
          return;
        }
        activeUser = signed.user;
      }

      if (roleChoice === 'admin') {
        const res = await completeBusinessRegistration(activeUser, {
          fullName: cleanName,
          businessName: businessName.trim(),
          companyUsername: companyUsername,
          businessMode,
        });
        if ('error' in res) {
          toast(t(res.error) || res.error, 'error');
          return;
        }
        await refreshProfile();
        toast(t('accountCreated'), 'success');
        navigate('/dashboard', { replace: true });
      } else {
        await completeCustomerRegistration(activeUser, {
          fullName: cleanName,
          phone: phone.trim(),
        });
        await refreshProfile();
        toast(t('accountCreated'), 'success');
        navigate('/customer-dashboard', { replace: true });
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

        <h1 className="login-card__title">
          {firebaseUser ? t('completeProfileTitle') : t('createAccount')}
        </h1>
        <p className="login-card__subtitle">
          {firebaseUser ? t('completeProfileSubtitle') : t('signInToContinue')}
        </p>

        {firebaseUser && (
          <div
            className="card"
            style={{
              padding: '10px 12px',
              marginBottom: 16,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div className="muted" style={{ fontSize: 11 }}>
                {t('signedInAs')}
              </div>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {firebaseUser.email}
              </div>
            </div>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => signOut()}>
              {t('logout')}
            </button>
          </div>
        )}

        <div className="role-tabs" role="tablist">
          <button
            type="button"
            className={`role-tab ${roleChoice === 'admin' ? 'is-active' : ''}`}
            onClick={() => setRoleChoice('admin')}
          >
            {t('businessAccount')}
          </button>
          <button
            type="button"
            className={`role-tab ${roleChoice === 'customer' ? 'is-active' : ''}`}
            onClick={() => setRoleChoice('customer')}
          >
            {t('customerAccount')}
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label>{t('fullName')}</label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              maxLength={100}
            />
          </div>

          {roleChoice === 'admin' ? (
            <>
              <div className="field">
                <label>{t('businessName')}</label>
                <input
                  type="text"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  required
                  maxLength={100}
                />
              </div>

              <div className="field">
                <label>{t('companyUsername')}</label>
                <input
                  type="text"
                  value={companyUsername}
                  onChange={(e) => setCompanyUsername(normalizeCompanyUsername(e.target.value))}
                  placeholder="WL"
                  maxLength={3}
                  required
                  style={{ textTransform: 'uppercase', letterSpacing: '0.08em' }}
                />
                <span className="muted" style={{ fontSize: 11.5 }}>
                  {t('companyUsernameHint')}
                </span>
                {usernameFeedback && (
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: usernameFeedback.ok ? 'var(--accent-teal)' : 'var(--accent-coral)',
                    }}
                  >
                    {usernameFeedback.text}
                  </span>
                )}
              </div>

              <div className="field">
                <label>{t('businessMode')}</label>
                <div className="segmented">
                  <button
                    type="button"
                    className={businessMode === 'queue' ? 'is-active' : ''}
                    style={{ flex: 1 }}
                    onClick={() => setBusinessMode('queue')}
                  >
                    {t('queueModeOption')}
                  </button>
                  <button
                    type="button"
                    className={businessMode === 'orders' ? 'is-active' : ''}
                    style={{ flex: 1 }}
                    disabled
                    title={t('ordersModeOption')}
                  >
                    {t('ordersModeOption')}
                  </button>
                </div>
                <span className="muted" style={{ fontSize: 11.5 }}>
                  {t('businessModePermanentHint')}
                </span>
              </div>
            </>
          ) : (
            <div className="field">
              <label>
                {t('phone')} ({t('optional')})
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                maxLength={40}
              />
            </div>
          )}

          <button type="submit" className="btn btn--primary btn--block" disabled={submitting}>
            <span className="material-symbols-rounded">
              {firebaseUser ? 'check_circle' : 'person_add'}
            </span>
            <span>
              {firebaseUser
                ? roleChoice === 'admin'
                  ? t('createBusinessAccount')
                  : t('createCustomerAccount')
                : t('continueWithGoogle')}
            </span>
          </button>
        </form>

        {!firebaseUser && (
          <div className="login-hint">
            <span>{t('alreadyHaveAccount')} </span>
            <Link to="/login" style={{ color: 'var(--accent-teal)', fontWeight: 600 }}>
              {t('signIn')}
            </Link>
          </div>
        )}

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
