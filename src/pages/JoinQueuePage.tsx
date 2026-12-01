import React, { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../components/ui/ToastProvider';
import { useDialog } from '../components/ui/DialogProvider';
import { NotificationsDrawer } from '../components/common/NotificationsDrawer';
import { QrScannerModal } from '../components/qr/QrScannerModal';
import {
  listBranches,
  listBusinesses,
  listQueues,
} from '../services/businessService';
import { markNotificationAlerted } from '../services/notificationService';
import {
  activateIssuedTicket,
  cancelTicket,
  createTicket,
  findTicketByCode,
  subscribeBusinessPublicDisplays,
} from '../services/queueService';
import { estimateWaitMinutes } from '../utils/format';
import { startTicketSession } from '../utils/ticketSession';
import type {
  Branch,
  Business,
  PublicDisplaySnapshot,
  Queue,
  Ticket,
  TicketCodeIndex,
} from '../types/models';

export const JoinQueuePage: React.FC = () => {
  const { firebaseUser, profile, customerNotifications, loading } = useAuth();
  const { lang, toggleLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const { confirmDialog } = useDialog();
  const navigate = useNavigate();

  const [lookupValue, setLookupValue] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [bizSearch, setBizSearch] = useState('');
  const [selectedBiz, setSelectedBiz] = useState<Business | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selectedBranch, setSelectedBranch] = useState<Branch | null>(null);
  const [queues, setQueues] = useState<Queue[]>([]);
  const [publicDisplays, setPublicDisplays] = useState<Record<string, PublicDisplaySnapshot>>({});

  const [createdTicket, setCreatedTicket] = useState<Ticket | null>(null);
  const [createdQueue, setCreatedQueue] = useState<Queue | null>(null);
  const [createdPosition, setCreatedPosition] = useState<number>(1);
  const [busyQueueId, setBusyQueueId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const joiningRef = useRef(false);

  useEffect(() => {
    if (!firebaseUser) return;
    listBusinesses().then(setBusinesses).catch(() => setBusinesses([]));
  }, [firebaseUser]);

  useEffect(() => {
    if (!selectedBiz) {
      setBranches([]);
      setQueues([]);
      setPublicDisplays({});
      return;
    }
    Promise.all([listBranches(selectedBiz.id, true), listQueues(selectedBiz.id)])
      .then(([brs, qs]) => {
        setBranches(brs);
        setQueues(qs.filter((q) => q.enabled !== false));
      })
      .catch((err) => {
        console.warn('Unable to load branches/queues:', err);
        setBranches([]);
        setQueues([]);
      });
    return subscribeBusinessPublicDisplays(selectedBiz.id, setPublicDisplays);
  }, [selectedBiz]);

  if (!loading && profile?.role === 'admin') {
    return <Navigate to="/create-ticket" replace />;
  }

  const openFoundTicket = async (found: TicketCodeIndex) => {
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
    if (!firebaseUser) {
      startTicketSession(target.ticketId, target.businessId, target.code);
    }
    navigate(
      `/ticket-status?ticket=${encodeURIComponent(target.ticketId)}&biz=${encodeURIComponent(target.businessId)}&code=${encodeURIComponent(target.code)}`
    );
  };

  const handleLookup = async () => {
    const clean = lookupValue.trim().toUpperCase();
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

  const extractReadableError = (err: unknown, fallback: string): string => {
    const raw = err instanceof Error ? err.message : String(err || '');
    if (raw === 'queueFull') return t('queueFullError');
    if (raw === 'Queue is not open') return t('queueNotOpen');
    if (raw.startsWith('{"error":')) {
      try {
        const parsed = JSON.parse(raw) as { error?: string };
        if (parsed.error && !parsed.error.startsWith('{')) {
          return parsed.error;
        }
      } catch {
        // Ignore parse failure
      }
      return fallback;
    }
    return raw || fallback;
  };

  const handleJoinQueue = async (queue: Queue) => {
    if (!selectedBiz || !firebaseUser) {
      navigate('/login');
      return;
    }
    if (joiningRef.current || busyQueueId) return;
    joiningRef.current = true;
    const waitingBefore = publicDisplays[queue.id]?.waitingCount ?? 0;
    setBusyQueueId(queue.id);
    try {
      const ticket = await createTicket({
        businessId: selectedBiz.id,
        queueId: queue.id,
        source: 'online',
        customerId: firebaseUser.uid,
        customerName: profile?.fullName || firebaseUser.displayName || 'Customer',
      });
      markNotificationAlerted(`ticket_created_${ticket.id}`);
      toast(t('ticketCreated'), 'success');
      setCreatedPosition(Math.max(1, waitingBefore + 1));
      setCreatedTicket(ticket);
      setCreatedQueue(queue);
    } catch (err) {
      console.error('Online ticket booking failed:', err);
      toast(extractReadableError(err, t('unableToJoinQueue') || 'Unable to join queue'), 'error');
    } finally {
      joiningRef.current = false;
      setBusyQueueId(null);
    }
  };

  const handleCancelCreated = async () => {
    if (!createdTicket || cancelling) return;
    const ok = await confirmDialog({
      message: t('areYouSure'),
      confirmLabel: t('yes'),
      danger: true,
    });
    if (!ok) return;
    setCancelling(true);
    try {
      await cancelTicket(createdTicket.businessId, createdTicket, false);
      toast(t('ticketCancelled'), 'success');
      setCreatedTicket(null);
      setCreatedQueue(null);
    } catch (err) {
      console.error('Unable to cancel ticket:', err);
      toast(extractReadableError(err, t('unableToCancelTicket') || 'Unable to cancel ticket'), 'error');
    } finally {
      setCancelling(false);
    }
  };

  const filteredBusinesses = businesses.filter((b) => {
    const q = bizSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (b.businessName || '').toLowerCase().includes(q) ||
      (b.businessNameAr || '').toLowerCase().includes(q) ||
      (b.companyUsername || '').toLowerCase().includes(q)
    );
  });

  const branchQueues = selectedBranch
    ? queues.filter((q) => q.branchId === selectedBranch.id)
    : [];

  const createdPos = createdTicket ? createdPosition : 1;
  const createdEta = estimateWaitMinutes(createdPos, createdQueue?.avgServiceMin || 5);

  return (
    <main className="app-main" style={{ paddingTop: 24, maxWidth: 520 }}>
      <div className="flex-between fade-in">
        <Link
          to={firebaseUser ? '/customer-dashboard' : '/landing'}
          className="icon-btn"
          aria-label={t('backToLanding')}
        >
          <span className="material-symbols-rounded icon-flip-rtl">arrow_back</span>
        </Link>
        <h1 style={{ fontSize: 19 }}>{t('joinBook')}</h1>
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
              {customerNotifications.some((n) => !n.read) && <span className="notif-badge" />}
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

      {!createdTicket ? (
        <>
          <div className="card fade-in" style={{ marginTop: 20 }}>
            <div className="section-title mt-0">{t('reopenTicket')}</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <div className="search-box" style={{ flex: 1 }}>
                <span className="material-symbols-rounded">confirmation_number</span>
                <input
                  type="text"
                  value={lookupValue}
                  onChange={(e) => setLookupValue(e.target.value.toUpperCase())}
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

          {!firebaseUser ? (
            <div className="card fade-in" style={{ marginTop: 20, textAlign: 'center' }}>
              <p className="muted" style={{ fontSize: 14, marginBottom: 14 }}>
                {t('signInToContinue')}
              </p>
              <Link to="/login" className="btn btn--primary btn--block">
                <span className="material-symbols-rounded">login</span>
                <span>{t('signIn')}</span>
              </Link>
            </div>
          ) : (
            <>
              <div style={{ marginTop: 22 }}>
                <div className="section-title">{t('searchBusinesses')}</div>
                <div className="search-box">
                  <span className="material-symbols-rounded">search</span>
                  <input
                    type="text"
                    value={bizSearch}
                    onChange={(e) => setBizSearch(e.target.value)}
                    placeholder={t('searchBusinessPlaceholder')}
                  />
                </div>
              </div>

              <div style={{ marginTop: 22 }}>
                <div className="section-title">{t('selectBusiness')}</div>
                <div className="step-list">
                  {filteredBusinesses.length === 0 ? (
                    <div className="empty-state">
                      <span className="material-symbols-rounded empty-state__icon">storefront</span>
                      <p className="empty-state__msg">{t('noBusinessesFound')}</p>
                    </div>
                  ) : (
                    filteredBusinesses.map((b) => (
                      <div
                        key={b.id}
                        className={`pick-card ${selectedBiz?.id === b.id ? 'is-selected' : ''}`}
                        onClick={() => {
                          setSelectedBiz(b);
                          setSelectedBranch(null);
                        }}
                      >
                        <div className="pick-card__icon">
                          <span className="material-symbols-rounded">storefront</span>
                        </div>
                        <div>
                          <div className="pick-card__title">
                            {lang === 'ar' && b.businessNameAr ? b.businessNameAr : b.businessName}
                          </div>
                          <div className="pick-card__meta">@{b.companyUsername}</div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {selectedBiz && (
                <div style={{ marginTop: 22 }}>
                  <div className="flex-between mt-0">
                    <div className="section-title mt-0">{t('selectBranch')}</div>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => {
                        setSelectedBiz(null);
                        setSelectedBranch(null);
                      }}
                    >
                      {t('changeBusiness')}
                    </button>
                  </div>
                  <div className="step-list">
                    {branches.length === 0 ? (
                      <div className="empty-state">
                        <span className="material-symbols-rounded empty-state__icon">storefront</span>
                        <p className="empty-state__msg">{t('noData')}</p>
                      </div>
                    ) : (
                      branches.map((br) => (
                        <div
                          key={br.id}
                          className={`pick-card ${selectedBranch?.id === br.id ? 'is-selected' : ''}`}
                          onClick={() => setSelectedBranch(br)}
                        >
                          <div className="pick-card__icon">
                            <span className="material-symbols-rounded">storefront</span>
                          </div>
                          <div>
                            <div className="pick-card__title">
                              {lang === 'ar' && br.nameAr ? br.nameAr : br.name}
                            </div>
                            <div className="pick-card__meta">{br.city || ''}</div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {selectedBranch && (
                <div style={{ marginTop: 22 }}>
                  <div className="section-title mt-0">{t('selectQueue')}</div>
                  <div className="step-list">
                    {branchQueues.length === 0 ? (
                      <div className="empty-state">
                        <span className="material-symbols-rounded empty-state__icon">view_list</span>
                        <p className="empty-state__msg">{t('noData')}</p>
                      </div>
                    ) : (
                      branchQueues.map((q) => {
                        const waitingCount = publicDisplays[q.id]?.waitingCount ?? 0;
                        const isFull = q.maxSize > 0 && waitingCount >= q.maxSize;
                        const disabled = q.status !== 'open' || isFull || busyQueueId === q.id;
                        const qName = lang === 'ar' && q.nameAr ? q.nameAr : q.name;
                        return (
                          <div
                            key={q.id}
                            className="pick-card"
                            style={
                              disabled ? { opacity: 0.5, pointerEvents: 'none' } : undefined
                            }
                            onClick={() => !disabled && handleJoinQueue(q)}
                          >
                            <div className="pick-card__icon">{q.prefix}</div>
                            <div style={{ flex: 1 }}>
                              <div className="pick-card__title">{qName}</div>
                              <div className="pick-card__meta">
                                {waitingCount}
                                {q.maxSize ? `/${q.maxSize}` : ''} {t('people')} · ~
                                {estimateWaitMinutes(waitingCount + 1, q.avgServiceMin)}{' '}
                                {t('minutes')}
                              </div>
                            </div>
                            <span className={`badge badge--${isFull ? 'cancelled' : q.status}`}>
                              {isFull ? t('queueFull') : t(q.status)}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </>
      ) : (
        <div style={{ marginTop: 22 }}>
          <div className="ticket-stub fade-in">
            <div className="ticket-stub__top">
              <div className="ticket-sub">{t('yourTicket')}</div>
              <div className="ticket-number">{createdTicket.number}</div>
              <div className="ticket-sub">
                {lang === 'ar' && createdQueue?.nameAr
                  ? createdQueue.nameAr
                  : createdQueue?.name}
              </div>
            </div>
            <div className="ticket-stub__divider" />
            <div className="ticket-stub__bottom">
              <div className="ticket-meta-grid">
                <div className="ticket-meta-grid__item">
                  <div className="ticket-meta-grid__value">{createdPos}</div>
                  <div className="ticket-meta-grid__label">{t('customersAhead')}</div>
                </div>
                <div className="ticket-meta-grid__item">
                  <div className="ticket-meta-grid__value">~{createdEta}</div>
                  <div className="ticket-meta-grid__label">{t('estWait')}</div>
                </div>
              </div>
              <Link
                to={`/ticket-status?ticket=${createdTicket.id}&biz=${createdTicket.businessId}&code=${createdTicket.number}`}
                className="btn btn--primary btn--block"
                style={{ marginTop: 16 }}
              >
                <span className="material-symbols-rounded">visibility</span>
                <span>{t('viewDetails')}</span>
              </Link>
              <button
                type="button"
                className="btn btn--ghost btn--block"
                style={{ marginTop: 10 }}
                disabled={cancelling}
                onClick={handleCancelCreated}
              >
                {t('cancelTicket')}
              </button>
            </div>
          </div>
        </div>
      )}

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
        notifications={customerNotifications}
        userId={firebaseUser?.uid}
        canMarkRead={Boolean(firebaseUser)}
      />
    </main>
  );
};
