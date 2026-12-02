import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/ToastProvider';
import { useDialog } from '../components/ui/DialogProvider';
import { NotificationsDrawer } from '../components/common/NotificationsDrawer';
import { EmailVerificationBanner } from '../components/common/EmailVerificationBanner';
import { updateCustomerContact } from '../services/authService';
import { getBusiness, listBranches, listQueues } from '../services/businessService';
import {
  getBrowserNotificationPermission,
  registerWebPushToken,
} from '../services/messagingService';
import { deriveWaitingPositionFromNotifications } from '../services/notificationService';
import {
  cancelTicket,
  getTicket,
  subscribeCustomerTicketRefs,
  subscribePublicDisplay,
  subscribeTicket,
} from '../services/queueService';
import { estimateWaitMinutes, formatDateTime } from '../utils/format';
import type { Ticket, UserTicketRef } from '../types/models';

interface DetailedTicket {
  ticket: Ticket;
  businessName: string;
  branchName: string;
  queueName: string;
  avgServiceMin: number;
}

export const CustomerDashboardPage: React.FC = () => {
  const {
    firebaseUser,
    profile,
    privateInfo,
    customerNotifications,
    emailVerified,
    refreshProfile,
    signOut,
  } = useAuth();
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const { confirmDialog, promptDialog } = useDialog();
  const navigate = useNavigate();

  const [ticketRefs, setTicketRefs] = useState<UserTicketRef[]>([]);
  const [detailed, setDetailed] = useState<DetailedTicket[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(true);
  const [activePosition, setActivePosition] = useState<number>(0);
  const [notifOpen, setNotifOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [browserPerm, setBrowserPerm] = useState(() => getBrowserNotificationPermission());
  const loadSeqRef = useRef(0);

  const loadTicketDetails = useCallback(
    async (refs: UserTicketRef[]) => {
      const seq = ++loadSeqRef.current;
      if (!refs.length) {
        setDetailed([]);
        setLoadingTickets(false);
        return;
      }

      setLoadingTickets(true);
      try {
        const byBiz = new Map<string, UserTicketRef[]>();
        refs.forEach((r) => {
          const list = byBiz.get(r.businessId) || [];
          list.push(r);
          byBiz.set(r.businessId, list);
        });

        const rows: DetailedTicket[] = [];
        for (const [bizId, bizRefs] of byBiz) {
          const [business, branches, queues, fetchedTickets] = await Promise.all([
            getBusiness(bizId).catch(() => null),
            listBranches(bizId).catch(() => []),
            listQueues(bizId).catch(() => []),
            Promise.all(bizRefs.map((r) => getTicket(bizId, r.ticketId).catch(() => null))),
          ]);

          const branchById = new Map(branches.map((b) => [b.id, b]));
          const queueById = new Map(queues.map((q) => [q.id, q]));

          for (const tk of fetchedTickets) {
            if (!tk) continue;
            const queue = queueById.get(tk.queueId);
            const branch = queue ? branchById.get(queue.branchId) : undefined;
            rows.push({
              ticket: tk,
              businessName:
                (lang === 'ar' && business?.businessNameAr
                  ? business.businessNameAr
                  : business?.businessName) || '',
              branchName: branch
                ? lang === 'ar' && branch.nameAr
                  ? branch.nameAr
                  : branch.name
                : '',
              queueName: queue
                ? lang === 'ar' && queue.nameAr
                  ? queue.nameAr
                  : queue.name
                : '',
              avgServiceMin: queue?.avgServiceMin || 5,
            });
          }
        }
        if (seq !== loadSeqRef.current) return;
        rows.sort((a, b) => b.ticket.joinedAt - a.ticket.joinedAt);
        setDetailed(rows);
      } finally {
        if (seq === loadSeqRef.current) {
          setLoadingTickets(false);
        }
      }
    },
    [lang]
  );

  useEffect(() => {
    if (!firebaseUser) {
      loadSeqRef.current += 1;
      setTicketRefs([]);
      setDetailed([]);
      setActivePosition(0);
      setLoadingTickets(false);
      return;
    }
    return subscribeCustomerTicketRefs(firebaseUser.uid, (refs) => {
      setTicketRefs(refs);
      loadTicketDetails(refs);
    });
  }, [firebaseUser, loadTicketDetails]);

  const latestNotifTimestamp = customerNotifications[0]?.timestamp || 0;
  useEffect(() => {
    if (!latestNotifTimestamp || !ticketRefs.length) return;
    loadTicketDetails(ticketRefs);
  }, [latestNotifTimestamp, ticketRefs, loadTicketDetails]);

  const currentActive = detailed.find((d) =>
    ['waiting', 'called', 'serving'].includes(d.ticket.status)
  );
  const lastTicket = detailed[0];
  const currentActiveId = currentActive?.ticket.id || '';
  const currentActiveBizId = currentActive?.ticket.businessId || '';
  const currentActiveQueueId = currentActive?.ticket.queueId || '';
  const currentActiveStatus = currentActive?.ticket.status || '';

  const activeNotifsRef = useRef(customerNotifications);
  activeNotifsRef.current = customerNotifications.filter((n) => n.ticketId === currentActiveId);

  useEffect(() => {
    if (!currentActiveId || !currentActiveBizId || !currentActiveQueueId) {
      setActivePosition(0);
      return;
    }
    if (currentActiveStatus === 'waiting') {
      const notifPos = deriveWaitingPositionFromNotifications(activeNotifsRef.current);
      if (notifPos > 0) setActivePosition(notifPos);
    } else {
      setActivePosition(0);
    }

    const unsubTicket = subscribeTicket(
      currentActiveBizId,
      currentActiveId,
      (updatedSelf) => {
        if (
          updatedSelf &&
          (updatedSelf.status !== currentActiveStatus || updatedSelf.queueId !== currentActiveQueueId)
        ) {
          loadTicketDetails(ticketRefs);
        }
      },
      () => undefined
    );
    const unsubDisplay = subscribePublicDisplay(
      currentActiveBizId,
      currentActiveQueueId,
      (snapshot) => {
        if (currentActiveStatus === 'waiting') {
          const derived = deriveWaitingPositionFromNotifications(
            activeNotifsRef.current,
            snapshot?.waitingCount
          );
          setActivePosition(Math.max(1, derived || 1));
        } else {
          setActivePosition(0);
        }
      }
    );
    return () => {
      unsubTicket();
      unsubDisplay();
    };
  }, [
    currentActiveId,
    currentActiveBizId,
    currentActiveQueueId,
    currentActiveStatus,
    latestNotifTimestamp,
    ticketRefs,
    loadTicketDetails,
  ]);

  const handleEditPhone = async () => {
    if (!firebaseUser) return;
    const nextPhone = await promptDialog({
      title: t('phone'),
      label: t('phone'),
      defaultValue: privateInfo?.phone || '',
      confirmLabel: t('save'),
    });
    if (nextPhone === null) return;
    try {
      await updateCustomerContact(firebaseUser.uid, { phone: nextPhone });
      await refreshProfile();
      toast(t('savedSuccessfully'), 'success');
    } catch (err) {
      console.error('Failed to update phone:', err);
      toast(t('operationFailed'), 'error');
    }
  };

  const handleTogglePreference = async (
    field: 'notificationsEnabled' | 'soundEnabled',
    nextValue: boolean
  ) => {
    if (!firebaseUser) return;
    try {
      await updateCustomerContact(firebaseUser.uid, { [field]: nextValue });
      await refreshProfile();
      toast(t('savedSuccessfully'), 'success');
    } catch (err) {
      console.error('Failed to update preference:', err);
      toast(t('operationFailed'), 'error');
    }
  };

  const handleEnablePush = async () => {
    if (!firebaseUser) return;
    try {
      const res = await registerWebPushToken(firebaseUser.uid);
      setBrowserPerm(getBrowserNotificationPermission());
      if (res.status === 'enabled') toast(t('pushNotificationsEnabled'), 'success');
      else if (res.status === 'browser_enabled_no_vapid' || res.status === 'browser_enabled_fcm_unavailable') {
        toast(t('browserNotificationsEnabled'), 'success', 4500);
      } else if (res.status === 'denied') toast(t('pushNotificationsBlocked'), 'warning');
      else toast(t('pushNotificationsUnsupported'), 'warning');
    } catch (err) {
      console.error('Failed to enable push:', err);
      toast(t('operationFailed'), 'error');
    }
  };

  const handleCancelCurrent = async () => {
    if (!currentActive || cancelling) return;
    const ok = await confirmDialog({
      message: t('areYouSure'),
      confirmLabel: t('yes'),
      danger: true,
    });
    if (!ok) return;
    setCancelling(true);
    try {
      await cancelTicket(currentActive.ticket.businessId, currentActive.ticket, false);
      toast(t('ticketCancelled'), 'success');
      await loadTicketDetails(ticketRefs);
    } catch (err) {
      console.error('Unable to cancel ticket:', err);
      toast(t('unableToCancelTicket') || 'Unable to cancel ticket', 'error');
    } finally {
      setCancelling(false);
    }
  };

  const handleLogout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  const unreadCount = customerNotifications.filter((n) => !n.read).length;
  const finishedStatuses = new Set(['completed', 'cancelled']);
  const finishedList = detailed.filter((d) => finishedStatuses.has(d.ticket.status));
  const notifEnabled = privateInfo?.notificationsEnabled !== false;
  const soundEnabled = privateInfo?.soundEnabled !== false;

  return (
    <main className="app-main" style={{ paddingTop: 24, maxWidth: 680 }}>
      <div className="flex-between fade-in">
        <h1 style={{ fontSize: 22 }}>{t('customerDashboard')}</h1>
        <div className="header-controls">
          <button
            type="button"
            className="icon-btn"
            style={{ position: 'relative' }}
            onClick={() => setNotifOpen(true)}
            aria-label={t('notifications')}
          >
            <span className="material-symbols-rounded">notifications</span>
            {unreadCount > 0 && <span className="notif-badge" />}
          </button>
          <button type="button" className="icon-btn" onClick={toggleTheme} aria-label={t('theme')}>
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
          <button type="button" className="icon-btn" onClick={handleLogout} aria-label={t('logout')}>
            <span className="material-symbols-rounded">logout</span>
          </button>
        </div>
      </div>

      <div style={{ marginTop: 16 }}>
        <EmailVerificationBanner />
      </div>

      <div className="section-title">{t('profile')}</div>
      <div className="card settings-group">
        {profile?.username && (
          <div className="option-row">
            <span>{t('username')}</span>
            <span>@{profile.username}</span>
          </div>
        )}
        <div className="option-row">
          <span>{t('fullName')}</span>
          <span>{profile?.fullName || firebaseUser?.displayName || ''}</span>
        </div>
        <div className="option-row">
          <span>{t('email')}</span>
          <span>{privateInfo?.email || firebaseUser?.email || t('none')}</span>
        </div>
        <div className="option-row">
          <span>{t('emailVerification')}</span>
          <Link
            to="/verify-email"
            className={`badge ${emailVerified ? 'badge--open' : 'badge--waiting'}`}
            title={t('emailVerificationStatusLabel')}
          >
            <span className="badge__dot" />
            {emailVerified ? t('verified') : t('unverified')}
          </Link>
        </div>
        <div className="option-row">
          <span>{t('phone')}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>{privateInfo?.phone || t('none')}</span>
            <button type="button" className="icon-btn" style={{ width: 32, height: 32 }} onClick={handleEditPhone}>
              <span className="material-symbols-rounded" style={{ fontSize: 16 }}>edit</span>
            </button>
          </div>
        </div>
        <div className="option-row">
          <span>{t('notificationsToggleLabel')}</span>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={notifEnabled}
              onChange={(e) => handleTogglePreference('notificationsEnabled', e.target.checked)}
            />
            <span className="toggle-switch__track" />
          </label>
        </div>
        <div className="option-row">
          <span>{t('soundAlerts')}</span>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={soundEnabled}
              onChange={(e) => handleTogglePreference('soundEnabled', e.target.checked)}
            />
            <span className="toggle-switch__track" />
          </label>
        </div>
        <div className="option-row">
          <div>
            <div>{t('enablePushNotifications')}</div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              {browserPerm === 'granted'
                ? t('notificationsPermissionGranted')
                : browserPerm === 'denied'
                ? t('notificationsPermissionDenied')
                : browserPerm === 'unsupported'
                ? t('pushNotificationsUnsupported')
                : t('notificationsPermissionDefault')}
            </div>
          </div>
          <button type="button" className="btn btn--secondary btn--sm" onClick={handleEnablePush}>
            <span className="material-symbols-rounded" style={{ fontSize: 16 }}>notifications_active</span>
            <span>
              {browserPerm === 'granted' ? t('browserNotificationsActive') : t('enablePushNotifications')}
            </span>
          </button>
        </div>
      </div>

      {currentActive && (
        <div style={{ marginTop: 16 }}>
          <div className="section-title mt-0">{t('currentTicket')}</div>
          <div className="card fade-in">
            <div className="flex-between">
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{currentActive.businessName}</div>
                <div className="muted" style={{ fontSize: 12.5 }}>
                  {currentActive.branchName} · {currentActive.queueName}
                </div>
              </div>
              <span className={`badge badge--${currentActive.ticket.status}`}>
                <span className="badge__dot" />
                {t(currentActive.ticket.status)}
              </span>
            </div>

            <div className="ticket-number" style={{ marginTop: 10 }}>
              {currentActive.ticket.number}
            </div>

            <div className="ticket-meta-grid" style={{ marginTop: 14 }}>
              <div className="ticket-meta-grid__item">
                <div className="ticket-meta-grid__value">
                  {currentActive.ticket.status === 'waiting' ? activePosition || 1 : '—'}
                </div>
                <div className="ticket-meta-grid__label">{t('currentPosition')}</div>
              </div>
              <div className="ticket-meta-grid__item">
                <div className="ticket-meta-grid__value">
                  {currentActive.ticket.status === 'waiting'
                    ? `~${estimateWaitMinutes(activePosition || 1, currentActive.avgServiceMin)}`
                    : '—'}
                </div>
                <div className="ticket-meta-grid__label">{t('estWait')}</div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
              <Link
                to={`/ticket-status?ticket=${currentActive.ticket.id}&biz=${currentActive.ticket.businessId}&code=${currentActive.ticket.number}`}
                className="btn btn--primary"
                style={{ flex: 1 }}
              >
                <span className="material-symbols-rounded">visibility</span>
                <span>{t('viewDetails')}</span>
              </Link>
              <button
                type="button"
                className="btn btn--ghost"
                style={{ flex: 1 }}
                disabled={cancelling}
                onClick={handleCancelCurrent}
              >
                <span className="material-symbols-rounded">close</span>
                <span>{t('cancelTicket')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {lastTicket && (
        <div style={{ marginTop: 16 }}>
          <div className="section-title mt-0">{t('myLastTicket')}</div>
          <Link
            to={`/ticket-status?ticket=${lastTicket.ticket.id}&biz=${lastTicket.ticket.businessId}&code=${lastTicket.ticket.number}`}
            className="card fade-in"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div className="pick-card__icon">
                <span className="material-symbols-rounded">history</span>
              </div>
              <div>
                <div style={{ fontWeight: 700 }}>{lastTicket.ticket.number}</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {lastTicket.businessName} · {lastTicket.branchName}
                </div>
              </div>
            </div>
            <span className={`badge badge--${lastTicket.ticket.status}`}>
              <span className="badge__dot" />
              {t(lastTicket.ticket.status)}
            </span>
          </Link>
        </div>
      )}

      <div className="quick-actions" style={{ marginTop: 16 }}>
        <Link to="/join" className="card quick-action" style={{ gridColumn: '1 / -1' }}>
          <span className="material-symbols-rounded">confirmation_number</span>
          <span>{t('joinBook')}</span>
        </Link>
      </div>

      <div className="section-title">{t('recentActivity')}</div>
      <div className="card settings-group">
        {loadingTickets ? (
          <div className="skeleton-row">
            <div className="skeleton skeleton--pill" />
            <div className="skeleton skeleton--line" />
          </div>
        ) : detailed.length === 0 ? (
          <div className="empty-state">
            <span className="material-symbols-rounded empty-state__icon">history</span>
            <p className="empty-state__msg">{t('noActivityYet')}</p>
          </div>
        ) : (
          detailed.slice(0, 10).map((d) => (
            <div key={d.ticket.id} className="option-row" style={{ alignItems: 'flex-start' }}>
              <div>
                <div style={{ fontWeight: 600 }}>
                  {d.businessName} · {d.branchName}
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {d.queueName} · {d.ticket.number}
                </div>
                <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                  {formatDateTime(d.ticket.joinedAt, lang)}
                </div>
              </div>
              <span className={`badge badge--${d.ticket.status}`}>
                <span className="badge__dot" />
                {t(d.ticket.status)}
              </span>
            </div>
          ))
        )}
      </div>

      <div className="section-title">{t('queueHistory')}</div>
      <div className="card settings-group">
        {finishedList.length === 0 ? (
          <div className="empty-state">
            <span className="material-symbols-rounded empty-state__icon">view_list</span>
            <p className="empty-state__msg">{t('noHistoryYet')}</p>
          </div>
        ) : (
          finishedList.slice(0, 20).map((d) => (
            <div key={d.ticket.id} className="option-row" style={{ alignItems: 'flex-start' }}>
              <div>
                <div style={{ fontWeight: 600 }}>
                  {d.businessName} · {d.branchName}
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {d.queueName} · {d.ticket.number}
                </div>
                <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                  {formatDateTime(d.ticket.joinedAt, lang)}
                </div>
              </div>
              <span className={`badge badge--${d.ticket.status}`}>
                <span className="badge__dot" />
                {t(d.ticket.status)}
              </span>
            </div>
          ))
        )}
      </div>

      <NotificationsDrawer
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        notifications={customerNotifications}
        userId={firebaseUser?.uid}
        canMarkRead
      />
    </main>
  );
};
