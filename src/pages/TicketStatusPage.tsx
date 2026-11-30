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
  cancelTicket,
  findTicketByCode,
  positionInQueue,
  sortActiveTickets,
  subscribePublicDisplay,
  subscribeQueueTickets,
  subscribeTicket,
  subscribeTicketCodeIndex,
} from '../services/queueService';
import { subscribeTicketNotifications } from '../services/notificationService';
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
  const { firebaseUser, profile } = useAuth();
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const { confirmDialog } = useDialog();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const tempSession = getTicketSession();
  const ticketIdParam = searchParams.get('ticket') || tempSession?.ticketId || '';
  const bizIdParam = searchParams.get('biz') || tempSession?.businessId || '';
  const codeParam = searchParams.get('code') || tempSession?.code || '';

  const [lookupInput, setLookupInput] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);

  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [ticketCodeDoc, setTicketCodeDoc] = useState<TicketCodeIndex | null>(null);
  const [publicDisplay, setPublicDisplay] = useState<PublicDisplaySnapshot | null>(null);
  const [business, setBusiness] = useState<Business | null>(null);
  const [branch, setBranch] = useState<Branch | null>(null);
  const [queue, setQueue] = useState<Queue | null>(null);
  const [queueTickets, setQueueTickets] = useState<Ticket[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [loadingTicket, setLoadingTicket] = useState(Boolean(ticketIdParam && bizIdParam));

  const prevStatusRef = useRef<string | null>(null);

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
      return;
    }

    setLoadingTicket(true);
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

        if (!unsubQueueTickets && profile?.role === 'admin') {
          unsubQueueTickets = subscribeQueueTickets(bizIdParam, tk.queueId, setQueueTickets);
        }
        if (!unsubNotifs && (profile?.role === 'admin' || tk.customerId === firebaseUser?.uid)) {
          unsubNotifs = subscribeTicketNotifications(
            bizIdParam,
            tk.id,
            setNotifications,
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
  const effectiveJoinedAt = ticket?.joinedAt || ticketCodeDoc?.joinedAt || Date.now();

  useEffect(() => {
    if (!effectiveStatus) return;
    if (prevStatusRef.current && prevStatusRef.current !== 'called' && effectiveStatus === 'called') {
      toast(`${t('youAreBeingCalled')} ${effectiveWindow ? `${t('window')} ${effectiveWindow}` : ''}`, 'success');
      playChime();
    }
    prevStatusRef.current = effectiveStatus;
  }, [effectiveStatus, effectiveWindow, t, toast]);

  const openFoundTicket = useCallback(
    (found: TicketCodeIndex) => {
      prevStatusRef.current = null;
      if (!firebaseUser) {
        startTicketSession(found.ticketId, found.businessId, found.code);
      }
      setSearchParams({
        ticket: found.ticketId,
        biz: found.businessId,
        code: found.code,
      });
    },
    [firebaseUser, setSearchParams]
  );

  const handleLookup = async () => {
    const clean = lookupInput.trim().toUpperCase();
    if (!clean) return;
    const found = await findTicketByCode(clean);
    if (!found) {
      toast(t('ticketNotFound'), 'error');
      return;
    }
    openFoundTicket(found);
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
    const ok = await confirmDialog({
      message: t('areYouSure'),
      confirmLabel: t('yes'),
      danger: true,
    });
    if (!ok) return;
    try {
      await cancelTicket(ticket.businessId, ticket, profile?.role === 'admin');
      toast(t('ticketCancelled'), 'success');
    } catch (err) {
      console.error('Unable to cancel ticket:', err);
      toast(t('unableToCancelTicket') || 'Unable to cancel ticket', 'error');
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
  const pos = ticket && queueTickets.length ? positionInQueue(queueTickets, ticket.id) : 0;
  const eta = pos > 0 ? estimateWaitMinutes(pos, queue?.avgServiceMin || 5) : null;
  const qrPayload = effectiveNumber ? buildTicketQrPayload(effectiveNumber) : '';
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
                  {[displayBusinessName, displayBranchName, displayQueueName]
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
              <div className="print-ticket__row">
                <span>Date</span>
                <span>{new Date(effectiveJoinedAt).toLocaleDateString()}</span>
              </div>
              <div className="print-ticket__row">
                <span>Time</span>
                <span>{new Date(effectiveJoinedAt).toLocaleTimeString()}</span>
              </div>
              {qrPayload && (
                <div className="print-ticket__qr">
                  <TicketQrCanvas payload={qrPayload} />
                </div>
              )}
              <div className="print-ticket__footer">{t('appName')}</div>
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
