import React, { useState } from 'react';
import { useI18n } from '../../context/I18nContext';
import {
  describeNotification,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../services/notificationService';
import {
  getBrowserNotificationPermission,
  registerWebPushToken,
} from '../../services/messagingService';
import { useToast } from '../ui/ToastProvider';
import type { NotificationRecord } from '../../types/models';

interface NotificationsDrawerProps {
  open: boolean;
  onClose: () => void;
  notifications: NotificationRecord[];
  userId?: string;
  canMarkRead?: boolean;
  onChanged?: () => void;
}

export const NotificationsDrawer: React.FC<NotificationsDrawerProps> = ({
  open,
  onClose,
  notifications,
  userId,
  canMarkRead = true,
  onChanged,
}) => {
  const { lang, t } = useI18n();
  const { toast } = useToast();
  const [enablingPush, setEnablingPush] = useState(false);
  const [permState, setPermState] = useState(() => getBrowserNotificationPermission());

  if (!open) return null;

  const handleMarkAll = async () => {
    if (!canMarkRead) return;
    await markAllNotificationsRead(notifications);
    onChanged?.();
  };

  const handleMarkOne = async (n: NotificationRecord) => {
    if (!canMarkRead || n.read) return;
    await markNotificationRead(n.businessId, n.id);
    onChanged?.();
  };

  const handleEnablePush = async () => {
    if (!userId) return;
    setEnablingPush(true);
    try {
      const res = await registerWebPushToken(userId);
      setPermState(getBrowserNotificationPermission());
      if (res.status === 'enabled') {
        toast(t('pushNotificationsEnabled'), 'success');
      } else if (res.status === 'browser_enabled_no_vapid' || res.status === 'browser_enabled_fcm_unavailable') {
        toast(t('browserNotificationsEnabled'), 'success', 4500);
      } else if (res.status === 'denied') {
        toast(t('pushNotificationsBlocked'), 'warning');
      } else {
        toast(t('pushNotificationsUnsupported'), 'warning');
      }
    } finally {
      setEnablingPush(false);
    }
  };

  const isGranted = permState === 'granted';

  return (
    <div
      className="notif-panel-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="notif-panel" role="dialog" aria-label={t('notifications')}>
        <div className="notif-panel__header">
          <b>{t('notifications')}</b>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {canMarkRead && notifications.some((n) => !n.read) && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={handleMarkAll}>
                {t('markAllRead')}
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <span className="material-symbols-rounded">close</span>
            </button>
          </div>
        </div>

        {userId && (
          <div style={{ marginBottom: 12 }}>
            <button
              type="button"
              className="btn btn--secondary btn--sm btn--block"
              disabled={enablingPush}
              onClick={handleEnablePush}
            >
              <span className="material-symbols-rounded" style={{ fontSize: 16 }}>
                notifications_active
              </span>
              <span>
                {isGranted ? t('browserNotificationsActive') : t('enablePushNotifications')}
              </span>
            </button>
          </div>
        )}

        <div>
          {notifications.length === 0 ? (
            <div className="empty-state">
              <span className="material-symbols-rounded empty-state__icon">notifications</span>
              <p className="empty-state__msg">{t('noNotifications')}</p>
            </div>
          ) : (
            notifications.map((n) => {
              const described = describeNotification(n, lang);
              return (
                <div
                  key={`${n.businessId}_${n.id}`}
                  className={`notif-item ${n.read ? '' : 'is-unread'}`}
                  style={{ cursor: canMarkRead && !n.read ? 'pointer' : 'default' }}
                  onClick={() => handleMarkOne(n)}
                >
                  <span className={`notif-item__dot ${n.read ? 'is-read' : ''}`} />
                  <div className="notif-item__text">
                    <div className="notif-item__msg">{described.message}</div>
                    <div className="notif-item__time">
                      {n.ticketNumber ? `${n.ticketNumber} · ` : ''}
                      {new Date(n.timestamp).toLocaleString(lang === 'ar' ? 'ar-SA' : 'en-US')}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
