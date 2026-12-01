import React, { useEffect, useState } from 'react';
import { AdminLayout } from '../layouts/AdminLayout';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/ToastProvider';
import {
  changeCompanyUsername,
  isValidCompanyUsernameFormat,
  normalizeCompanyUsername,
  subscribeBranches,
  subscribeQueues,
  updateBusinessProfile,
} from '../services/businessService';
import { registerWebPushToken } from '../services/messagingService';
import { EmailVerificationBanner } from '../components/common/EmailVerificationBanner';
import type { Branch, Queue } from '../types/models';

export const SettingsPage: React.FC = () => {
  const { firebaseUser, business, emailVerified, refreshProfile } = useAuth();
  const { lang, setLang, t } = useI18n();
  const { theme, setTheme } = useTheme();
  const { toast } = useToast();

  const [branches, setBranches] = useState<Branch[]>([]);
  const [queues, setQueues] = useState<Queue[]>([]);

  const [businessName, setBusinessName] = useState('');
  const [businessNameAr, setBusinessNameAr] = useState('');
  const [defaultAvgTime, setDefaultAvgTime] = useState(5);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);

  const [editingUsername, setEditingUsername] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [usernameStatus, setUsernameStatus] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!business) return;
    setBusinessName(business.businessName || '');
    setBusinessNameAr(business.businessNameAr || '');
    setDefaultAvgTime(business.defaultAvgServiceMin || 5);
    setSoundEnabled(business.soundEnabled !== false);
    setNotificationsEnabled(business.notificationsEnabled !== false);
  }, [business]);

  useEffect(() => {
    if (!business?.id) return;
    const unsubB = subscribeBranches(business.id, setBranches);
    const unsubQ = subscribeQueues(business.id, setQueues);
    return () => {
      unsubB();
      unsubQ();
    };
  }, [business?.id]);

  const handleSaveUsername = async () => {
    if (!business || saving) return;
    if (!emailVerified) {
      setUsernameStatus(t('verifyEmailToUnlockFeature'));
      return;
    }
    const cleaned = normalizeCompanyUsername(newUsername);
    if (!isValidCompanyUsernameFormat(cleaned)) {
      setUsernameStatus(t('invalidCompanyUsername'));
      return;
    }
    if (cleaned === business.companyUsername) {
      setEditingUsername(false);
      return;
    }
    setSaving(true);
    try {
      const res = await changeCompanyUsername(business.id, business.companyUsername, cleaned);
      if ('error' in res) {
        setUsernameStatus(t(res.error) || res.error);
        return;
      }
      await refreshProfile();
      setEditingUsername(false);
      setUsernameStatus('');
      toast(t('savedSuccessfully'), 'success');
    } catch (err) {
      console.error('Failed to change company username:', err);
      toast(t('operationFailed'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSettings = async () => {
    if (!business || saving) return;
    setSaving(true);
    try {
      await updateBusinessProfile(business.id, {
        businessName: businessName.trim() || business.businessName,
        businessNameAr: businessNameAr.trim(),
        defaultAvgServiceMin: Number(defaultAvgTime) || 5,
        soundEnabled,
        notificationsEnabled,
      });
      await refreshProfile();
      toast(t('savedSuccessfully'), 'success');
    } catch (err) {
      console.error('Settings save failed:', err);
      toast(t('operationFailed'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEnablePush = async () => {
    if (!firebaseUser) return;
    try {
      const res = await registerWebPushToken(firebaseUser.uid);
      if (res.status === 'enabled') toast(t('pushNotificationsEnabled'), 'success');
      else if (res.status === 'browser_enabled_no_vapid' || res.status === 'browser_enabled_fcm_unavailable') {
        toast(t('browserNotificationsEnabled'), 'success', 4500);
      } else if (res.status === 'denied') toast(t('pushNotificationsBlocked'), 'warning');
      else toast(t('pushNotificationsUnsupported'), 'warning');
    } catch (err) {
      console.error('Enable push failed:', err);
      toast(t('operationFailed'), 'error');
    }
  };

  return (
    <AdminLayout activeKey="settings">
      <div className="fade-in">
        <h1 style={{ fontSize: 22 }}>{t('settings')}</h1>
      </div>

      <div style={{ marginTop: 14 }}>
        <EmailVerificationBanner showRecoveryAction />
      </div>

      <div className="section-title">{t('businessIdentity')}</div>
      <div className="card settings-group">
        <div className="option-row">
          <span>{t('businessMode')}</span>
          <span className="badge badge--open">
            {business?.businessMode === 'orders' ? t('ordersModeOption') : t('queueModeOption')}
          </span>
        </div>

        <div className="option-row">
          <div>
            <div>{t('companyUsername')}</div>
            <div className="muted" style={{ fontSize: 12 }}>
              @{business?.companyUsername || '—'}
            </div>
            {!emailVerified && (
              <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                {t('verifyEmailToUnlockFeature')}
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={!emailVerified}
            title={!emailVerified ? t('verifyEmailToUnlockFeature') : undefined}
            onClick={() => {
              setNewUsername(business?.companyUsername || '');
              setUsernameStatus('');
              setEditingUsername((v) => !v);
            }}
          >
            {t('changeCompanyUsername')}
          </button>
        </div>

        {editingUsername && (
          <div style={{ padding: '8px 4px 12px' }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                value={newUsername}
                onChange={(e) => setNewUsername(normalizeCompanyUsername(e.target.value))}
                maxLength={3}
                style={{
                  flex: 1,
                  background: 'var(--surface-strong)',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '10px 12px',
                  color: 'var(--text-primary)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.08em',
                }}
              />
              <button type="button" className="btn btn--primary btn--sm" onClick={handleSaveUsername}>
                {t('save')}
              </button>
            </div>
            {usernameStatus && (
              <div style={{ fontSize: 12, color: 'var(--accent-coral)', marginTop: 6 }}>
                {usernameStatus}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="section-title">{t('businessName')}</div>
      <div className="card settings-group">
        <div className="field">
          <label>{t('businessName')}</label>
          <input
            type="text"
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            maxLength={100}
          />
        </div>
        <div className="field">
          <label>{t('businessName')} (AR)</label>
          <input
            type="text"
            value={businessNameAr}
            onChange={(e) => setBusinessNameAr(e.target.value)}
            dir="rtl"
            maxLength={100}
          />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label>{t('avgServiceTime')}</label>
          <input
            type="number"
            min={1}
            max={240}
            value={defaultAvgTime}
            onChange={(e) => setDefaultAvgTime(Number(e.target.value))}
          />
        </div>
      </div>

      <div className="section-title">{t('emailVerification')}</div>
      <div className="card settings-group">
        <div className="option-row">
          <span>{t('email')}</span>
          <span>{firebaseUser?.email || t('none')}</span>
        </div>
        <div className="option-row">
          <span>{t('emailVerification')}</span>
          <span className={`badge ${emailVerified ? 'badge--open' : 'badge--waiting'}`}>
            <span className="badge__dot" />
            {emailVerified ? t('verified') : t('unverified')}
          </span>
        </div>
      </div>

      <div className="section-title">{t('notificationSettings')}</div>
      <div className="card settings-group">
        <div className="option-row">
          <span>{t('soundAlerts')}</span>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={soundEnabled}
              onChange={(e) => setSoundEnabled(e.target.checked)}
            />
            <span className="toggle-switch__track" />
          </label>
        </div>
        <div className="option-row">
          <span>{t('notifyOnCall')}</span>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={notificationsEnabled}
              onChange={(e) => setNotificationsEnabled(e.target.checked)}
            />
            <span className="toggle-switch__track" />
          </label>
        </div>
        <div className="option-row">
          <span>{t('enablePushNotifications')}</span>
          <button type="button" className="btn btn--secondary btn--sm" onClick={handleEnablePush}>
            <span className="material-symbols-rounded" style={{ fontSize: 16 }}>
              notifications_active
            </span>
            <span>{t('enablePushNotifications')}</span>
          </button>
        </div>
      </div>

      <div className="section-title">{t('theme')} & {t('language')}</div>
      <div className="card settings-group">
        <div className="option-row">
          <span>{t('theme')}</span>
          <div className="segmented">
            <button
              type="button"
              className={theme === 'light' ? 'is-active' : ''}
              onClick={() => setTheme('light')}
            >
              {t('light')}
            </button>
            <button
              type="button"
              className={theme === 'dark' ? 'is-active' : ''}
              onClick={() => setTheme('dark')}
            >
              {t('dark')}
            </button>
          </div>
        </div>

        <div className="option-row">
          <span>{t('language')}</span>
          <div className="segmented">
            <button
              type="button"
              className={lang === 'en' ? 'is-active' : ''}
              onClick={() => setLang('en')}
            >
              EN
            </button>
            <button
              type="button"
              className={lang === 'ar' ? 'is-active' : ''}
              onClick={() => setLang('ar')}
            >
              AR
            </button>
          </div>
        </div>
      </div>

      <div className="section-title">{t('branches')}</div>
      <div className="card settings-group">
        {branches.length === 0 ? (
          <div className="empty-state">
            <span className="material-symbols-rounded empty-state__icon">storefront</span>
            <p className="empty-state__msg">{t('noData')}</p>
          </div>
        ) : (
          branches.map((b) => {
            const count = queues.filter((q) => q.branchId === b.id).length;
            return (
              <div key={b.id} className="option-row">
                <span>{lang === 'ar' && b.nameAr ? b.nameAr : b.name}</span>
                <span className="muted" style={{ fontSize: 13 }}>
                  {b.city || ''} · {count} {t('queues').toLowerCase()}
                </span>
              </div>
            );
          })
        )}
      </div>

      <button
        type="button"
        className="btn btn--primary btn--block"
        style={{ marginTop: 18 }}
        disabled={saving}
        onClick={handleSaveSettings}
      >
        <span className="material-symbols-rounded">save</span>
        <span>{t('save')}</span>
      </button>
    </AdminLayout>
  );
};
