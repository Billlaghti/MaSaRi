import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/ToastProvider';
import {
  completeBusinessRegistration,
  completeCustomerRegistration,
  isUsernameAvailable,
  isValidUsernameFormat,
  mapFirebaseAuthError,
  normalizeUsername,
} from '../services/authService';
import {
  isCompanyUsernameAvailable,
  isValidCompanyUsernameFormat,
  normalizeCompanyUsername,
} from '../services/businessService';
import type { BusinessMode, UserRole } from '../types/models';

const GoogleMark: React.FC<{ size?: number }> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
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

export const RegisterPage: React.FC = () => {
  const {
    firebaseUser,
    profile,
    loading,
    registerBusinessWithEmail,
    registerCustomerWithEmail,
    signInWithGoogle,
    refreshProfile,
    signOut,
  } = useAuth();
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [roleChoice, setRoleChoice] = useState<UserRole>('admin');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [businessName, setBusinessName] = useState('');
  const [companyUsername, setCompanyUsername] = useState('');
  const [businessMode, setBusinessMode] = useState<BusinessMode>('queue');
  const [phone, setPhone] = useState('');

  const [accountUsernameFeedback, setAccountUsernameFeedback] = useState<{
    text: string;
    ok: boolean;
  } | null>(null);
  const [companyFeedback, setCompanyFeedback] = useState<{
    text: string;
    ok: boolean;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);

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
    const clean = normalizeUsername(username);
    if (!clean) {
      setAccountUsernameFeedback(null);
      return;
    }
    if (!isValidUsernameFormat(clean)) {
      setAccountUsernameFeedback({ text: t('invalidUsernameFormat'), ok: false });
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const available = await isUsernameAvailable(clean);
        if (cancelled) return;
        setAccountUsernameFeedback({
          text: available ? `@${clean} — ${t('usernameAvailable')}` : t('usernameTaken'),
          ok: available,
        });
      } catch {
        // Ignore transient lookup error while typing
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [username, t]);

  useEffect(() => {
    if (roleChoice !== 'admin') {
      setCompanyFeedback(null);
      return;
    }
    const clean = normalizeCompanyUsername(companyUsername);
    if (!clean) {
      setCompanyFeedback(null);
      return;
    }
    if (!isValidCompanyUsernameFormat(clean)) {
      setCompanyFeedback({ text: t('invalidCompanyUsername'), ok: false });
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const ok = await isCompanyUsernameAvailable(clean);
        if (cancelled) return;
        setCompanyFeedback({
          text: ok ? `@${clean}` : t('companyUsernameTaken'),
          ok,
        });
      } catch {
        // Ignore transient lookup error while typing
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [companyUsername, roleChoice, t]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanName = (fullName || firebaseUser?.displayName || '').trim();
    if (!cleanName) {
      setErrorMsg(t('missingFields'));
      return;
    }

    if (roleChoice === 'admin') {
      const code = normalizeCompanyUsername(companyUsername);
      if (!businessName.trim() || !code) {
        setErrorMsg(t('missingFields'));
        return;
      }
      if (!isValidCompanyUsernameFormat(code)) {
        setErrorMsg(t('invalidCompanyUsername'));
        return;
      }
    }

    setSubmitting(true);
    try {
      if (firebaseUser) {
        if (username.trim() && !isValidUsernameFormat(username)) {
          setErrorMsg(t('invalidUsernameFormat'));
          return;
        }

        if (roleChoice === 'admin') {
          const res = await completeBusinessRegistration(firebaseUser, {
            fullName: cleanName,
            username: username.trim() || undefined,
            businessName: businessName.trim(),
            companyUsername,
            businessMode,
          });
          if ('error' in res) {
            setErrorMsg(t(res.error) || res.error);
            return;
          }
          await refreshProfile();
          toast(t('accountCreated'), 'success');
          navigate('/dashboard', { replace: true });
        } else {
          await completeCustomerRegistration(firebaseUser, {
            fullName: cleanName,
            username: username.trim() || undefined,
            phone: phone.trim(),
          });
          await refreshProfile();
          toast(t('accountCreated'), 'success');
          navigate('/customer-dashboard', { replace: true });
        }
        return;
      }

      if (roleChoice === 'admin') {
        await registerBusinessWithEmail({
          username,
          email,
          password,
          confirmPassword,
          fullName: cleanName,
          businessName: businessName.trim(),
          companyUsername,
          businessMode,
        });
        toast(t('accountCreated'), 'success');
        navigate('/dashboard', { replace: true });
      } else {
        await registerCustomerWithEmail({
          username,
          email,
          password,
          confirmPassword,
          fullName: cleanName,
          phone: phone.trim(),
        });
        toast(t('accountCreated'), 'success');
        navigate('/customer-dashboard', { replace: true });
      }
    } catch (err) {
      const errKey = mapFirebaseAuthError(err);
      const msg = t(errKey) || t('authGenericError');
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignUp = async () => {
    setErrorMsg('');
    setGoogleSubmitting(true);
    try {
      const res = await signInWithGoogle();
      if (res.profile) {
        navigate(res.profile.role === 'admin' ? '/dashboard' : '/customer-dashboard', {
          replace: true,
        });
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

        <h1 className="login-card__title">
          {firebaseUser ? t('completeProfileTitle') : t('createAccount')}
        </h1>
        <p className="login-card__subtitle">
          {firebaseUser
            ? t('completeProfileSubtitle')
            : roleChoice === 'admin'
            ? t('registerBusinessSubtitle')
            : t('registerCustomerSubtitle')}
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
            disabled={isBusy}
            onClick={() => {
              setRoleChoice('admin');
              setErrorMsg('');
            }}
          >
            {t('businessAccount')}
          </button>
          <button
            type="button"
            className={`role-tab ${roleChoice === 'customer' ? 'is-active' : ''}`}
            disabled={isBusy}
            onClick={() => {
              setRoleChoice('customer');
              setErrorMsg('');
            }}
          >
            {t('customerAccount')}
          </button>
        </div>

        {errorMsg && (
          <div className="auth-error-alert" role="alert">
            <span className="material-symbols-rounded" style={{ fontSize: 18 }}>
              error
            </span>
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="reg-fullname">{t('fullName')}</label>
            <input
              id="reg-fullname"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder={t('fullNamePlaceholder')}
              autoComplete="name"
              required
              maxLength={100}
              disabled={isBusy}
            />
          </div>

          <div className="field">
            <label htmlFor="reg-username">
              {t('username')}
              {firebaseUser ? ` (${t('optional')})` : ''}
            </label>
            <input
              id="reg-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(normalizeUsername(e.target.value))}
              placeholder={
                roleChoice === 'admin'
                  ? t('businessUsernamePlaceholder')
                  : t('customerUsernamePlaceholder')
              }
              autoComplete="username"
              maxLength={30}
              disabled={isBusy}
              required={!firebaseUser}
            />
            <span className="muted" style={{ fontSize: 11.5 }}>
              {firebaseUser ? t('usernameOptionalHint') : t('usernameHint')}
            </span>
            {accountUsernameFeedback && (
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: accountUsernameFeedback.ok ? 'var(--accent-teal)' : 'var(--accent-coral)',
                }}
              >
                {accountUsernameFeedback.text}
              </span>
            )}
          </div>

          {!firebaseUser && (
            <>
              <div className="field">
                <label htmlFor="reg-email">{t('email')}</label>
                <input
                  id="reg-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t('emailPlaceholder')}
                  autoComplete="email"
                  maxLength={200}
                  disabled={isBusy}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="reg-password">{t('password')}</label>
                <div className="password-field">
                  <input
                    id="reg-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    disabled={isBusy}
                    required
                    minLength={6}
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? t('hidePassword') : t('showPassword')}
                  >
                    <span className="material-symbols-rounded" style={{ fontSize: 19 }}>
                      {showPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="field">
                <label htmlFor="reg-confirm-password">{t('confirmPassword')}</label>
                <div className="password-field">
                  <input
                    id="reg-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    disabled={isBusy}
                    required
                    minLength={6}
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    aria-label={showConfirmPassword ? t('hidePassword') : t('showPassword')}
                  >
                    <span className="material-symbols-rounded" style={{ fontSize: 19 }}>
                      {showConfirmPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
              </div>
            </>
          )}

          {roleChoice === 'admin' ? (
            <>
              <div className="field">
                <label htmlFor="reg-business-name">{t('businessName')}</label>
                <input
                  id="reg-business-name"
                  type="text"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  required
                  maxLength={100}
                  disabled={isBusy}
                />
              </div>
              <div className="field">
                <label htmlFor="reg-company-username">{t('companyUsername')}</label>
                <input
                  id="reg-company-username"
                  type="text"
                  value={companyUsername}
                  onChange={(e) => setCompanyUsername(normalizeCompanyUsername(e.target.value))}
                  placeholder="WL"
                  maxLength={3}
                  required
                  disabled={isBusy}
                  style={{ textTransform: 'uppercase', letterSpacing: '0.08em' }}
                />
                <span className="muted" style={{ fontSize: 11.5 }}>
                  {t('companyUsernameHint')}
                </span>
                {companyFeedback && (
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: companyFeedback.ok ? 'var(--accent-teal)' : 'var(--accent-coral)',
                    }}
                  >
                    {companyFeedback.text}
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
                    disabled={isBusy}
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
              <label htmlFor="reg-phone">
                {t('phone')} ({t('optional')})
              </label>
              <input
                id="reg-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                maxLength={40}
                disabled={isBusy}
              />
            </div>
          )}

          <button type="submit" className="btn btn--primary btn--block" disabled={isBusy}>
            <span className="material-symbols-rounded">
              {firebaseUser ? 'check_circle' : 'person_add'}
            </span>
            <span>
              {submitting
                ? t('creatingAccount')
                : roleChoice === 'admin'
                ? t('createBusinessAccount')
                : t('createCustomerAccount')}
            </span>
          </button>
        </form>

        {!firebaseUser && (
          <>
            <div className="auth-divider">
              <span>{t('or')}</span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <button
                type="button"
                className="google-btn google-btn--sm"
                disabled={isBusy}
                onClick={handleGoogleSignUp}
              >
                <GoogleMark size={15} />
                <span>
                  {googleSubmitting ? t('signingInWithGoogle') : t('continueWithGoogle')}
                </span>
              </button>
            </div>

            <div className="login-hint">
              <span>{t('alreadyHaveAccount')} </span>
              <Link to="/login" style={{ color: 'var(--accent-teal)', fontWeight: 600 }}>
                {t('signIn')}
              </Link>
            </div>
          </>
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
