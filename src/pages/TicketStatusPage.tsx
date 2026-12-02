import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/ToastProvider';
import { useDialog } from '../components/ui/DialogProvider';
import { NotificationsDrawer } from '../components/common/NotificationsDrawer';
import { TicketQrCanvas } from '../components/qr/TicketQrCanvas';
import { QrScannerModal } from '../components/qr/QrScannerModal';
import { getBusiness, listBranches, listQueues } from '../services/businessService';
import {
  activateIssuedTicket,
  cancelTicket,
  findTicketByCode,
  positionInQueue,
  sortActiveTickets,
  subscribePublicDisplay,
  subscribeQueueTickets,
  subscribeTicket,
  subscribeTicketCodeIndex,
} from '../services/queueService';
import { showBrowserNotification } from '../services/messagingService';
import {
  deriveWaitingPositionFromNotifications,
  subscribeTicketNotifications,
  wasNotificationRecentlyAlerted,
} from '../services/notificationService';
import { buildTicketQrPayload } from '../utils/qrPayload';
import { estimateWaitMinutes, formatDateTime } from '../utils/format';
import { playChime } from '../utils/sound';
import { clearTicketSession, getTicketSession, startTicketSession } from '../utils/ticketSession';
import type {
  NotificationRecord,
  PublicDisplaySnapshot,
  Queue,
  Branch,
  Business,
  Ticket,
  TicketCodeIndex,
} from '../types/models';

export const TicketStatusPage: React.FC = () => {
  const { firebaseUser, profile, privateInfo, customerNotifications } = useAuth();
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const { confirmDialog } = useDialog();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const tempSession = getTicketSession();
  const ticketIdParam = searchParams.get('ticket') || (!firebaseUser ? tempSession?.ticketId || '' : '');
  const bizIdParam = searchParams.get('biz') || (!firebaseUser ? tempSession?.businessId || '' : '');
  const codeParam = searchParams.get('code') || (!firebaseUser ? tempSession?.code || '' : '');

  const [lookupInput, setLookupInput] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);

  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [ticketCodeDoc, setTicketCodeDoc] = useState<TicketCodeIndex | null>(null);
  const [publicDisplay, setPublicDisplay] = useState<PublicDisplaySnapshot | null>(null);
  const [business, setBusiness] = useState<Business | null>(null);
  const [branch, setBranch] = useState<Branch | null>(null);
  const [queue, setQueue] = useState<Queue | null>(null);
  const [queueTickets, setQueueTickets] = useState<Ticket[]>([]);
  const [ticketNotifications, setTicketNotifications] = useState<NotificationRecord[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [loadingTicket, setLoadingTicket] = useState(Boolean(ticketIdParam && bizIdParam));
  const [cancelling, setCancelling] = useState(false);

  const prevStatusRef = useRef<string | null>(null);
  const prevQueueStatusRef = useRef<string | null>(null);

  // Persist temporary ticket session for unauthenticated guests
  useEffect(() => {
    if (ticketIdParam && bizIdParam && codeParam && !firebaseUser) {
      startTicketSession(ticketIdParam, bizIdParam, codeParam);
    }
  }, [ticketIdParam, bizIdParam, codeParam, firebaseUser]);

  // Authenticated full ticket subscription (when signed in as owner or business staff)
  const canReadFullTicket = Boolean(
    firebaseUser &&
      bizIdParam &&
      ticketIdParam &&
      (profile?.role !== 'admin' || profile.businessId === bizIdParam)
  );

  useEffect(() => {
    if (!canReadFullTicket || !bizIdParam || !ticketIdParam) {
      setTicket(null);
      setTicketNotifications([]);
      return;
    }

    setLoadingTicket(true);
    let subscribedQueueId = '';
    let unsubQueueTickets: (() => void) | undefined;
    let unsubNotifs: (() => void) | undefined;

    const unsubTicket = subscribeTicket(
      bizIdParam,
      ticketIdParam,
      async (tk) => {
        setTicket(tk);
        setLoadingTicket(false);
        if (!tk) return;

        try {
          const [biz, branches, queues] = await Promise.all([
            getBusiness(bizIdParam),
            listBranches(bizIdParam),
            listQueues(bizIdParam),
          ]);
          const qObj = queues.find((q) => q.id === tk.queueId) || null;
          const bObj = branches.find((b) => b.id === (qObj?.branchId || tk.branchId)) || null;
          setBusiness(biz);
          setQueue(qObj);
          setBranch(bObj);
        } catch (err) {
          console.warn('Unable to load ticket business/branch metadata:', err);
        }

        if (profile?.role === 'admin' && subscribedQueueId !== tk.queueId) {
          if (unsubQueueTickets) unsubQueueTickets();
          subscribedQueueId = tk.queueId;
          unsubQueueTickets = subscribeQueueTickets(bizIdParam, tk.queueId, setQueueTickets);
        }
        if (!unsubNotifs && (profile?.role === 'admin' || tk.customerId === firebaseUser?.uid)) {
          unsubNotifs = subscribeTicketNotifications(
            bizIdParam,
            tk.id,
            setTicketNotifications,
            profile?.role === 'admin' ? undefined : firebaseUser?.uid
          );
        }
      },
      () => {
        setTicket(null);
        setLoadingTicket(false);
      }
    );

    return () => {
      unsubTicket();
      if (unsubQueueTickets) unsubQueueTickets();
      if (unsubNotifs) unsubNotifs();
    };
  }, [canReadFullTicket, bizIdParam, ticketIdParam, profile?.role, firebaseUser?.uid]);

  // Public / Zero-PII ticketCodes + publicDisplay live subscription (works for all sessions, including unauthenticated guest codes)
  useEffect(() => {
    if (!codeParam) {
      setTicketCodeDoc(null);
      return;
    }
    const unsubCode = subscribeTicketCodeIndex(codeParam, (docData) => {
      setTicketCodeDoc(docData);
      setLoadingTicket(false);
    });
    return () => unsubCode();
  }, [codeParam]);

  useEffect(() => {
    const bId = ticket?.businessId || ticketCodeDoc?.businessId || bizIdParam;
    const qId = ticket?.queueId || ticketCodeDoc?.queueId;
    if (!bId || !qId) return;
    return subscribePublicDisplay(bId, qId, setPublicDisplay);
  }, [ticket?.businessId, ticket?.queueId, ticketCodeDoc?.businessId, ticketCodeDoc?.queueId, bizIdParam]);

  const effectiveStatus = ticket?.status || ticketCodeDoc?.status || null;
  const effectiveWindow = ticket?.window || ticketCodeDoc?.window || '';
  const effectiveNumber = ticket?.number || ticketCodeDoc?.code || codeParam || '';
  const effectiveQueueNumber = ticket?.queueNumber ?? ticketCodeDoc?.queueNumber ?? null;
  const effectiveCallingCode = ticket?.callingCode || ticketCodeDoc?.callingCode || '';
  const isWalkinCallingTicket = Boolean(effectiveCallingCode);
  const effectiveJoinedAt = ticket?.joinedAt || ticketCodeDoc?.joinedAt || Date.now();
  const effectiveTicketId = ticket?.id || ticketCodeDoc?.ticketId || ticketIdParam;
  const effectiveBizId = ticket?.businessId || ticketCodeDoc?.businessId || bizIdParam;

  const notifications =
    ticketNotifications.length > 0
      ? ticketNotifications
      : customerNotifications.filter((n) => n.ticketId === effectiveTicketId);

  // Real-time status transition alerts (covers guest/unauthenticated ticket-code sessions cleanly,
  // while deduplicating against AuthContext's Firestore notification alerts for signed-in customers)
  useEffect(() => {
    if (!effectiveStatus) return;
    const prev = prevStatusRef.current;
    prevStatusRef.current = effectiveStatus;
    if (!prev || prev === effectiveStatus) return;

    const soundAllowed = profile?.role === 'customer' ? privateInfo?.soundEnabled !== false : true;
    const alertsAllowed = profile?.role === 'customer' ? privateInfo?.notificationsEnabled !== false : true;
    if (!alertsAllowed) return;

    const targetUrl = `/ticket-status?ticket=${encodeURIComponent(effectiveTicketId)}&biz=${encodeURIComponent(
      effectiveBizId
    )}${effectiveNumber ? `&code=${encodeURIComponent(effectiveNumber)}` : ''}`;

    if (effectiveStatus === 'called') {
      const dedupeKey = `${effectiveBizId}_${effectiveTicketId}_called`;
      if (wasNotificationRecentlyAlerted(dedupeKey)) return;
      const msg = `${t('youAreBeingCalled')} ${effectiveWindow ? `${t('window')} ${effectiveWindow}` : ''}`.trim();
      toast(msg, 'success', 4800);
      if (soundAllowed) playChime();
      showBrowserNotification({
        title: effectiveNumber ? `${t('appName')} · ${effectiveNumber}` : t('appName'),
        body: msg,
        tag: `${dedupeKey}_${Date.now()}`,
        url: targetUrl,
      }).catch(() => undefined);
    } else if (effectiveStatus === 'waiting' && (prev === 'called' || prev === 'serving')) {
      const dedupeKey = `${effectiveBizId}_${effectiveTicketId}_skipped`;
      if (wasNotificationRecentlyAlerted(dedupeKey)) return;
      const msg = t('notif_skipped');
      toast(msg, 'warning', 4500);
      showBrowserNotification({
        title: effectiveNumber ? `${t('appName')} · ${effectiveNumber}` : t('appName'),
        body: msg,
        tag: `${dedupeKey}_${Date.now()}`,
        url: targetUrl,
      }).catch(() => undefined);
    } else if (effectiveStatus === 'completed') {
      const dedupeKey = `${effectiveBizId}_${effectiveTicketId}_completed`;
      if (wasNotificationRecentlyAlerted(dedupeKey)) return;
      const msg = t('notif_completed');
      toast(msg, 'success', 4500);
      showBrowserNotification({
        title: effectiveNumber ? `${t('appName')} · ${effectiveNumber}` : t('appName'),
        body: msg,
        tag: `${dedupeKey}`,
        url: targetUrl,
      }).catch(() => undefined);
    } else if (effectiveStatus === 'cancelled') {
      const dedupeKey = `${effectiveBizId}_${effectiveTicketId}_cancelled`;
      if (wasNotificationRecentlyAlerted(dedupeKey)) return;
      const msg = t('notif_cancelled');
      toast(msg, 'warning', 4500);
      showBrowserNotification({
        title: effectiveNumber ? `${t('appName')} · ${effectiveNumber}` : t('appName'),
        body: msg,
        tag: `${dedupeKey}`,
        url: targetUrl,
      }).catch(() => undefined);
    }
  }, [
    effectiveStatus,
    effectiveWindow,
    effectiveNumber,
    effectiveTicketId,
    effectiveBizId,
    profile?.role,
    privateInfo?.soundEnabled,
    privateInfo?.notificationsEnabled,
    t,
    toast,
  ]);

  // Queue pause/resume alert for guests watching a waiting ticket via ticket code
  useEffect(() => {
    const qStatus = publicDisplay?.status;
    if (!qStatus) return;
    const prev = prevQueueStatusRef.current;
    prevQueueStatusRef.current = qStatus;
    if (!prev || prev === qStatus || effectiveStatus !== 'waiting') return;

    const notifType = qStatus === 'paused' ? 'queuePaused' : 'queueResumed';
    const dedupeKey = `${effectiveBizId}_${effectiveTicketId}_${notifType}`;
    if (wasNotificationRecentlyAlerted(dedupeKey)) return;

    const msg = t(qStatus === 'paused' ? 'notif_queuePaused' : 'notif_queueResumed');
    toast(msg, qStatus === 'paused' ? 'warning' : 'success', 4500);
    showBrowserNotification({
      title: effectiveNumber ? `${t('appName')} · ${effectiveNumber}` : t('appName'),
      body: msg,
      tag: `${dedupeKey}_${Date.now()}`,
      url: `/ticket-status?ticket=${encodeURIComponent(effectiveTicketId)}&biz=${encodeURIComponent(
        effectiveBizId
      )}${effectiveNumber ? `&code=${encodeURIComponent(effectiveNumber)}` : ''}`,
    }).catch(() => undefined);
  }, [publicDisplay?.status, effectiveStatus, effectiveBizId, effectiveTicketId, effectiveNumber, t, toast]);

  const openFoundTicket = useCallback(
    async (found: TicketCodeIndex) => {
      let target = found;
      if (found.status === 'issued' && profile?.role !== 'admin') {
        try {
          target = await activateIssuedTicket(found.code);
        } catch (err) {
          const raw = err instanceof Error ? err.message : '';
          if (raw === 'queueFull') toast(t('queueFullError'), 'error');
          else if (raw === 'Queue is not open') toast(t('queueNotOpen'), 'error');
          else toast(t('operationFailed'), 'error');
          return;
        }
      }
      prevStatusRef.current = null;
      prevQueueStatusRef.current = null;
      if (!firebaseUser) {
        startTicketSession(target.ticketId, target.businessId, target.code);
      }
      setSearchParams({
        ticket: target.ticketId,
        biz: target.businessId,
        code: target.code,
      });
    },
    [firebaseUser, profile?.role, setSearchParams, t, toast]
  );

  const handleLookup = async () => {
    const clean = lookupInput.trim().toUpperCase();
    if (!clean) return;
    try {
      const found = await findTicketByCode(clean);
      if (!found) {
        toast(t('ticketNotFound'), 'error');
        return;
      }
      await openFoundTicket(found);
    } catch (err) {
      console.error('Ticket lookup failed:', err);
      toast(t('ticketNotFound'), 'error');
    }
  };

  const handleExitTempSession = () => {
    clearTicketSession();
    navigate('/landing', { replace: true });
  };

  const handleCancel = async () => {
    if (!ticket) {
      toast(t('signInToManageTicket'), 'info');
      return;
    }
    if (cancelling) return;
    const ok = await confirmDialog({
      message: t('areYouSure'),
      confirmLabel: t('yes'),
      danger: true,
    });
    if (!ok) return;
    setCancelling(true);
    try {
      await cancelTicket(ticket.businessId, ticket, profile?.role === 'admin');
      toast(t('ticketCancelled'), 'success');
    } catch (err) {
      console.error('Unable to cancel ticket:', err);
      toast(t('unableToCancelTicket') || 'Unable to cancel ticket', 'error');
    } finally {
      setCancelling(false);
    }
  };

  const hasRecord = Boolean(ticket || ticketCodeDoc);
  const showTempBar = Boolean(!firebaseUser && tempSession && ticketIdParam && tempSession.ticketId === ticketIdParam);

  const displayBranchName = branch
    ? lang === 'ar' && branch.nameAr
      ? branch.nameAr
      : branch.name
    : (lang === 'ar' && ticketCodeDoc?.branchNameAr
        ? ticketCodeDoc.branchNameAr
        : ticketCodeDoc?.branchName) || '';

  const displayQueueName = queue
    ? lang === 'ar' && queue.nameAr
      ? queue.nameAr
      : queue.name
    : (lang === 'ar' && ticketCodeDoc?.queueNameAr
        ? ticketCodeDoc.queueNameAr
        : ticketCodeDoc?.queueName) || '';

  const displayBusinessName =
    (lang === 'ar' && business?.businessNameAr
      ? business.businessNameAr
      : business?.businessName) ||
    ticketCodeDoc?.businessName ||
    '';

  const serving = sortActiveTickets(queueTickets)[0];
  const servingNumber = serving?.number || publicDisplay?.servingNumber || t('none');
  let pos = ticket && queueTickets.length ? positionInQueue(queueTickets, ticket.id) : 0;
  if (effectiveStatus === 'waiting' && pos === 0 && notifications.length > 0) {
    pos = deriveWaitingPositionFromNotifications(notifications);
  }
  const eta = pos > 0 ? estimateWaitMinutes(pos, queue?.avgServiceMin || 5) : null;
  const qrPayload =
    effectiveNumber && !isWalkinCallingTicket ? buildTicketQrPayload(effectiveNumber) : '';
  const unreadCount = notifications.filter((n) => !n.read).length;

  const canCancel = Boolean(
    ticket &&
      (ticket.status === 'waiting' || ticket.status === 'called') &&
      (ticket.customerId === firebaseUser?.uid || profile?.role === 'admin')
  );

  return (
    <main className="app-main" style={{ paddingTop: 24, maxWidth: 480 }}>
      <div className="flex-between fade-in">
        <Link
          to={
            profile?.role === 'admin'
              ? '/create-ticket'
              : firebaseUser
              ? '/customer-dashboard'
              : '/landing'
          }
          className="icon-btn"
          aria-label="Back"
        >
          <span className="material-symbols-rounded icon-flip-rtl">arrow_back</span>
        </Link>
        <h1 style={{ fontSize: 19 }}>{t('ticketNumber')}</h1>
        <div className="header-controls">
          {firebaseUser && (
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
          )}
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
        </div>
      </div>

      {!hasRecord && !loadingTicket && (
        <div className="card fade-in" style={{ marginTop: 20 }}>
          <div className="section-title mt-0">{t('reopenTicket')}</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <div className="search-box" style={{ flex: 1 }}>
              <span className="material-symbols-rounded">confirmation_number</span>
              <input
                type="text"
                value={lookupInput}
                onChange={(e) => setLookupInput(e.target.value.toUpperCase())}
                placeholder={t('ticketIdOrNumber')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleLookup();
                }}
              />
            </div>
            <button type="button" className="btn btn--secondary" onClick={handleLookup}>
              {t('findTicket')}
            </button>
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--block"
            style={{ marginTop: 10 }}
            onClick={() => setScannerOpen(true)}
          >
            <span className="material-symbols-rounded">qr_code_scanner</span>
            <span>{t('scanQr')}</span>
          </button>
        </div>
      )}

      {showTempBar && (
        <div style={{ marginTop: 14 }} className="flex-between">
          <span className="muted" style={{ fontSize: 12.5 }}>
            {t('yourTicketSession')}
          </span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={handleExitTempSession}>
            <span className="material-symbols-rounded" style={{ fontSize: 16 }}>
              logout
            </span>
            <span>{t('exitTicketSession')}</span>
          </button>
        </div>
      )}

      <div style={{ marginTop: 22 }}>
        {loadingTicket ? (
          <div className="card">
            <div className="skeleton-row">
              <div className="skeleton skeleton--pill" />
              <div className="skeleton skeleton--line" />
            </div>
          </div>
        ) : !hasRecord && ticketIdParam ? (
          <div className="empty-state empty-state--error">
            <span className="material-symbols-rounded empty-state__icon">error_outline</span>
            <p className="empty-state__msg">{t('ticketNotFound')}</p>
          </div>
        ) : hasRecord ? (
          <>
            {effectiveStatus === 'waiting' && pos > 0 && pos <= 2 && (
              <div
                className="card fade-in"
                style={{
                  borderColor: 'var(--accent-amber)',
                  marginBottom: 14,
                  textAlign: 'center',
                  color: 'var(--accent-amber)',
                  fontWeight: 700,
                }}
              >
                <span className="material-symbols-rounded" style={{ verticalAlign: 'middle' }}>
                  notifications_active
                </span>{' '}
                <span>{t('yourTurnSoon')}</span>
              </div>
            )}

            {(effectiveStatus === 'called' || effectiveStatus === 'serving') && (
              <div
                className="card fade-in"
                style={{
                  borderColor: 'var(--accent-teal)',
                  marginBottom: 14,
                  textAlign: 'center',
                  color: 'var(--accent-teal)',
                  fontWeight: 700,
                }}
              >
                <span className="material-symbols-rounded" style={{ verticalAlign: 'middle' }}>
                  campaign
                </span>{' '}
                {t('youAreBeingCalled')}{' '}
                {effectiveWindow ? `— ${t('window')} ${effectiveWindow}` : ''}
              </div>
            )}

            {effectiveStatus === 'cancelled' && (
              <div
                className="card fade-in"
                style={{
                  borderColor: 'var(--accent-coral)',
                  marginBottom: 14,
                  textAlign: 'center',
                  color: 'var(--accent-coral)',
                  fontWeight: 700,
                }}
              >
                {t('cancelledTickets')}
              </div>
            )}

            {effectiveStatus === 'completed' && (
              <div
                className="card fade-in"
                style={{
                  borderColor: 'var(--text-tertiary)',
                  marginBottom: 14,
                  textAlign: 'center',
                  color: 'var(--text-secondary)',
                  fontWeight: 700,
                }}
              >
                <span className="material-symbols-rounded" style={{ verticalAlign: 'middle' }}>
                  task_alt
                </span>{' '}
                {t('completed')}
              </div>
            )}

            <div className="ticket-stub fade-in">
              <div className="ticket-stub__top">
                <div className="ticket-sub">{t('yourTicket')}</div>
                <div className="ticket-number">{effectiveNumber}</div>
                <div className="ticket-sub">
                  {[
                    displayBusinessName,
                    displayBranchName,
                    displayQueueName,
                    effectiveQueueNumber ? `${t('queueNumber')} #${effectiveQueueNumber}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
                <div className="ticket-sub" style={{ marginTop: 2 }}>
                  {formatDateTime(effectiveJoinedAt, lang)}
                </div>
                {effectiveStatus && (
                  <span className={`badge badge--${effectiveStatus}`} style={{ marginTop: 10 }}>
                    <span className="badge__dot" />
                    {t(effectiveStatus)}
                  </span>
                )}
              </div>

              <div className="ticket-stub__divider" />

              <div className="ticket-stub__bottom">
                <div className="ticket-meta-grid">
                  <div className="ticket-meta-grid__item">
                    <div className="ticket-meta-grid__value">{servingNumber}</div>
                    <div className="ticket-meta-grid__label">{t('currentServing')}</div>
                  </div>
                  <div className="ticket-meta-grid__item">
                    <div className="ticket-meta-grid__value">
                      {effectiveStatus === 'waiting' && pos > 0 ? pos : '—'}
                    </div>
                    <div className="ticket-meta-grid__label">{t('customersAhead')}</div>
                  </div>
                  <div className="ticket-meta-grid__item">
                    <div className="ticket-meta-grid__value">
                      {effectiveStatus === 'waiting' && eta ? `~${eta}` : '—'}
                    </div>
                    <div className="ticket-meta-grid__label">{t('estWait')}</div>
                  </div>
                  <div className="ticket-meta-grid__item">
                    <div className="ticket-meta-grid__value">{effectiveWindow || t('none')}</div>
                    <div className="ticket-meta-grid__label">{t('window')}</div>
                  </div>
                </div>

                {isWalkinCallingTicket && (
                  <div className="walkin-calling-stub" style={{ marginTop: 18 }}>
                    <div className="walkin-calling-stub__label">{t('callingCodeUpper')}</div>
                    <div className="walkin-calling-stub__code">{effectiveCallingCode}</div>
                    <div className="walkin-calling-stub__note">{t('rememberCallingCode')}</div>
                  </div>
                )}

                {qrPayload && (
                  <div className="ticket-qr" style={{ marginTop: 18 }}>
                    <TicketQrCanvas payload={qrPayload} />
                  </div>
                )}

                <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    style={{ flex: 1 }}
                    onClick={() => window.print()}
                  >
                    <span className="material-symbols-rounded">print</span>
                    <span>{t('printTicket')}</span>
                  </button>
                  {canCancel && (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      style={{ flex: 1 }}
                      disabled={cancelling}
                      onClick={handleCancel}
                    >
                      <span className="material-symbols-rounded">close</span>
                      <span>{t('cancelTicket')}</span>
                    </button>
                  )}
                </div>

                {!firebaseUser && (
                  <div className="login-hint" style={{ marginTop: 14 }}>
                    <Link to="/login" style={{ color: 'var(--accent-teal)', fontWeight: 600 }}>
                      {t('signInToManageTicket')}
                    </Link>
                  </div>
                )}
              </div>
            </div>

            {/* Print-only thermal receipt (58mm/80mm) */}
            <div className="print-ticket">
              <div className="print-ticket__brand">{t('appName')}</div>
              <div className="print-ticket__business">
                {displayBusinessName}
                {displayBranchName ? ` · ${displayBranchName}` : ''}
              </div>
              <div className="print-ticket__divider" />
              <div className="print-ticket__row">
                <span>{displayQueueName}</span>
              </div>
              <div className="print-ticket__number">{effectiveNumber}</div>
              <div className="print-ticket__divider" />
              <div className="print-ticket__row">
                <span>{t('ticketCode')}</span>
                <span>{effectiveNumber}</span>
              </div>
              {effectiveQueueNumber != null && (
                <div className="print-ticket__row">
                  <span>{t('queueNumber')}</span>
                  <span>#{effectiveQueueNumber}</span>
                </div>
              )}
              {isWalkinCallingTicket && (
                <>
                  <div className="print-ticket__row">
                    <span>{t('currentServing')}</span>
                    <span>{servingNumber}</span>
                  </div>
                  <div className="print-ticket__row">
                    <span>{t('customersAhead')}</span>
                    <span>{effectiveStatus === 'waiting' && pos > 0 ? pos : '—'}</span>
                  </div>
                  <div className="print-ticket__row">
                    <span>{t('estWait')}</span>
                    <span>
                      {effectiveStatus === 'waiting' && eta ? `~${eta} ${t('minutes')}` : '—'}
                    </span>
                  </div>
                  <div className="print-ticket__row">
                    <span>{t('window')}</span>
                    <span>{effectiveWindow || t('none')}</span>
                  </div>
                </>
              )}
              <div className="print-ticket__row">
                <span>Date</span>
                <span>{new Date(effectiveJoinedAt).toLocaleDateString()}</span>
              </div>
              <div className="print-ticket__row">
                <span>Time</span>
                <span>{new Date(effectiveJoinedAt).toLocaleTimeString()}</span>
              </div>
              {isWalkinCallingTicket ? (
                <>
                  <div className="print-ticket__cut" />
                  <div className="print-ticket__calling">
                    <div className="print-ticket__calling-label">{t('callingCodeUpper')}</div>
                    <div className="print-ticket__calling-code">{effectiveCallingCode}</div>
                    <div className="print-ticket__calling-note">{t('rememberCallingCode')}</div>
                  </div>
                </>
              ) : (
                <>
                  {qrPayload && (
                    <div className="print-ticket__qr">
                      <TicketQrCanvas payload={qrPayload} />
                    </div>
                  )}
                  <div className="print-ticket__footer">{t('appName')}</div>
                </>
              )}
            </div>
          </>
        ) : null}
      </div>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(found) => {
          setScannerOpen(false);
          openFoundTicket(found);
        }}
        onError={(msg) => toast(msg, 'error')}
      />

      <NotificationsDrawer
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        notifications={notifications}
        userId={firebaseUser?.uid}
        canMarkRead={Boolean(firebaseUser)}
      />
    </main>
  );
};
