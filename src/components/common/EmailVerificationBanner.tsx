import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../context/I18nContext';
import { useToast } from '../ui/ToastProvider';
import { mapFirebaseAuthError } from '../../services/authService';

interface EmailVerificationBannerProps {
  showRecoveryAction?: boolean;
}

export const EmailVerificationBanner: React.FC<EmailVerificationBannerProps> = ({
  showRecoveryAction = false,
}) => {
  const {
    firebaseUser,
    emailVerified,
    sendVerificationEmail,
    refreshVerificationStatus,
    sendPasswordReset,
  } = useAuth();
  const { t } = useI18n();
  const { toast } = useToast();

  const [sendingVerification, setSendingVerification] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);

  if (!firebaseUser) return null;

  const handleSendVerification = async () => {
    setSendingVerification(true);
    try {
      await sendVerificationEmail();
      toast(t('verificationEmailSent'), 'success');
    } catch (err) {
      toast(t(mapFirebaseAuthError(err)) || t('authGenericError'), 'error');
    } finally {
      setSendingVerification(false);
    }
  };

  const handleRefreshStatus = async () => {
    setCheckingStatus(true);
    try {
      const verified = await refreshVerificationStatus();
      toast(
        verified ? t('emailNowVerified') : t('emailStillUnverified'),
        verified ? 'success' : 'info'
      );
    } catch (err) {
      toast(t(mapFirebaseAuthError(err)) || t('authGenericError'), 'error');
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleSendRecovery = async () => {
    if (!emailVerified || !firebaseUser.email) return;
    setSendingReset(true);
    try {
      await sendPasswordReset(firebaseUser.email);
      toast(t('passwordResetSent'), 'success');
    } catch (err) {
      toast(t(mapFirebaseAuthError(err)) || t('authGenericError'), 'error');
    } finally {
      setSendingReset(false);
    }
  };

  return (
    <div
      className={`verification-banner card fade-in ${
        emailVerified ? 'verification-banner--verified' : 'verification-banner--unverified'
      }`}
    >
      <div className="verification-banner__top">
        <div className="verification-banner__title-row">
          <span className="material-symbols-rounded verification-banner__icon">
            {emailVerified ? 'verified_user' : 'mark_email_unread'}
          </span>
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>{t('emailVerificationStatusLabel')}</div>
            <div className="muted" style={{ fontSize: 12 }}>
              {firebaseUser.email || t('none')}
            </div>
          </div>
        </div>
        <Link
          to="/verify-email"
          className={`badge ${emailVerified ? 'badge--open' : 'badge--waiting'}`}
          title={t('emailVerificationStatusLabel')}
        >
          <span className="badge__dot" />
          {emailVerified ? t('verified') : t('unverified')}
        </Link>
      </div>

      <p className="muted verification-banner__desc">
        {emailVerified ? t('emailVerifiedDesc') : t('emailUnverifiedPolicyDesc')}
      </p>

      <div className="verification-banner__actions">
        {!emailVerified && (
          <>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={sendingVerification}
              onClick={handleSendVerification}
            >
              <span className="material-symbols-rounded" style={{ fontSize: 16 }}>
                send
              </span>
              <span>
                {sendingVerification ? t('sending') : t('sendVerificationEmail')}
              </span>
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={checkingStatus}
              onClick={handleRefreshStatus}
            >
              <span className="material-symbols-rounded" style={{ fontSize: 16 }}>
                refresh
              </span>
              <span>
                {checkingStatus ? t('checking') : t('refreshVerificationStatus')}
              </span>
            </button>
          </>
        )}

        {showRecoveryAction && (
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={!emailVerified || sendingReset}
            title={!emailVerified ? t('verifyEmailToUnlockFeature') : undefined}
            onClick={handleSendRecovery}
          >
            <span className="material-symbols-rounded" style={{ fontSize: 16 }}>
              lock_reset
            </span>
            <span>{sendingReset ? t('sending') : t('sendRecoveryEmail')}</span>
          </button>
        )}
      </div>
    </div>
  );
};
