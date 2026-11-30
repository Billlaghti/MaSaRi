import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/ToastProvider';
import {
  completeCustomerRegistration,
  isUsernameAvailable,
  isValidUsernameFormat,
  mapFirebaseAuthError,
  normalizeUsername,
} from '../services/authService';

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
    registerCustomerWithEmail,
    signInWithGoogle,
    refreshProfile,
    signOut,
  } = useAuth();
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [usernameFeedback, setUsernameFeedback] = useState<{ text: string; ok: boolean } | null>(
    null
  );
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
      setUsernameFeedback(null);
      return;
    }
    if (!isValidUsernameFormat(clean)) {
      setUsernameFeedback({ text: t('invalidUsernameFormat'), ok: false });
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const available = await isUsernameAvailable(clean);
        if (cancelled) return;
        setUsernameFeedback({
          text: available ? `@${clean} — ${t('usernameAvailable')}` : t('usernameTaken'),
          ok: available,
        });
      } catch {
        // Ignore transient lookup error during typing
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [username, t]);

  const handleEmailRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSubmitting(true);
    try {
      await registerCustomerWithEmail({
        username,
        email,
        password,
        confirmPassword,
        fullName: fullName.trim() || normalizeUsername(username),
        phone: phone.trim(),
      });
      toast(t('accountCreated'), 'success');
      navigate('/customer-dashboard', { replace: true });
    } catch (err) {
      const errKey = mapFirebaseAuthError(err);
      const msg = t(errKey) || t('authGenericError');
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteGoogleOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setErrorMsg('');

    const cleanName = (fullName || firebaseUser.displayName || '').trim();
    if (!cleanName || !username.trim()) {
      setErrorMsg(t('missingFields'));
      return;
    }
    if (!isValidUsernameFormat(username)) {
      setErrorMsg(t('invalidUsernameFormat'));
      return;
    }

    setSubmitting(true);
    try {
      await completeCustomerRegistration(firebaseUser, {
        fullName: cleanName,
        username,
        phone: phone.trim(),
      });
      await refreshProfile();
      toast(t('accountCreated'), 'success');
      navigate('/customer-dashboard', { replace: true });
    } catch (err) {
      const errKey = mapFirebaseAuthError(err);
      setErrorMsg(t(errKey) || t('authGenericError'));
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
          {firebaseUser ? t('completeCustomerProfileSubtitle') : t('registerCustomerSubtitle')}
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

        {errorMsg && (
          <div className="auth-error-alert" role="alert">
            <span className="material-symbols-rounded" style={{ fontSize: 18 }}>
              error
            </span>
            <span>{errorMsg}</span>
          </div>
        )}

        {firebaseUser ? (
          <form onSubmit={handleCompleteGoogleOnboarding}>
            <div className="field">
              <label htmlFor="onboard-username">{t('username')}</label>
              <input
                id="onboard-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(normalizeUsername(e.target.value))}
                placeholder="customer_name"
                maxLength={30}
                disabled={isBusy}
                required
              />
              <span className="muted" style={{ fontSize: 11.5 }}>
                {t('usernameHint')}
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
              <label htmlFor="onboard-fullname">{t('fullName')}</label>
              <input
                id="onboard-fullname"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                maxLength={100}
                disabled={isBusy}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="onboard-phone">
                {t('phone')} ({t('optional')})
              </label>
              <input
                id="onboard-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                maxLength={40}
                disabled={isBusy}
              />
            </div>

            <button type="submit" className="btn btn--primary btn--block" disabled={isBusy}>
              <span className="material-symbols-rounded">check_circle</span>
              <span>{submitting ? t('creatingAccount') : t('createCustomerAccount')}</span>
            </button>
          </form>
        ) : (
          <>
            <form onSubmit={handleEmailRegister}>
              <div className="field">
                <label htmlFor="reg-username">{t('username')}</label>
                <input
                  id="reg-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(normalizeUsername(e.target.value))}
                  placeholder="john_doe"
                  autoComplete="username"
                  maxLength={30}
                  disabled={isBusy}
                  required
                />
                <span className="muted" style={{ fontSize: 11.5 }}>
                  {t('usernameHint')}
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
                <label htmlFor="reg-email">{t('email')}</label>
                <input
                  id="reg-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  autoComplete="email"
                  maxLength={200}
                  disabled={isBusy}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="reg-fullname">
                  {t('fullName')} ({t('optional')})
                </label>
                <input
                  id="reg-fullname"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  autoComplete="name"
                  maxLength={100}
                  disabled={isBusy}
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

              <button type="submit" className="btn btn--primary btn--block" disabled={isBusy}>
                <span className="material-symbols-rounded">person_add</span>
                <span>{submitting ? t('creatingAccount') : t('createCustomerAccount')}</span>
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
                onClick={handleGoogleSignUp}
              >
                <GoogleMark size={15} />
                <span>{googleSubmitting ? t('signingInWithGoogle') : t('continueWithGoogle')}</span>
              </button>
            </div>
          </>
        )}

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
