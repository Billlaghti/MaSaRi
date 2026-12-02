import React, { useEffect, useRef, useState } from 'react';
import { AdminLayout } from '../layouts/AdminLayout';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../components/ui/ToastProvider';
import { useDialog } from '../components/ui/DialogProvider';
import { subscribeQueues, updateQueue } from '../services/businessService';
import {
  callNextTicket,
  cancelTicket,
  completeTicket,
  moveTicketToQueue,
  notifyQueueStatusChange,
  recallTicket,
  setTicketPriority,
  skipTicket,
  sortActiveTickets,
  sortWaitingTickets,
  startServingTicket,
  subscribeBusinessTickets,
} from '../services/queueService';
import { formatMinutesAgo } from '../utils/format';
import type { Queue, Ticket } from '../types/models';

export const LiveQueuePage: React.FC = () => {
  const { business } = useAuth();
  const { lang, t } = useI18n();
  const { toast } = useToast();
  const { confirmDialog, promptDialog, selectDialog } = useDialog();

  const [queues, setQueues] = useState<Queue[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [selectedQueueId, setSelectedQueueId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'active' | 'waiting' | 'all'>('active');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortMode, setSortMode] = useState<'priority' | 'oldest' | 'newest'>('priority');
  const [queueBusy, setQueueBusy] = useState(false);
  const [busyTicketIds, setBusyTicketIds] = useState<string[]>([]);
  const queueBusyRef = useRef(false);
  const busyTicketsRef = useRef<Set<string>>(new Set());
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!business?.id) return;
    const unsubQ = subscribeQueues(business.id, setQueues);
    const unsubT = subscribeBusinessTickets(business.id, setTickets);
    const timer = window.setInterval(() => setTick((n) => n + 1), 15000);
    return () => {
      unsubQ();
      unsubT();
      window.clearInterval(timer);
    };
  }, [business?.id]);

  const selectedQueue = selectedQueueId
    ? queues.find((q) => q.id === selectedQueueId) || null
    : null;
  const heroActive = selectedQueue
    ? sortActiveTickets(tickets.filter((tk) => tk.queueId === selectedQueue.id))
    : [];
  const heroWaiting = selectedQueue
    ? sortWaitingTickets(tickets.filter((tk) => tk.queueId === selectedQueue.id))
    : [];

  const runTicketAction = async (ticketId: string, fn: () => Promise<void>) => {
    if (busyTicketsRef.current.has(ticketId)) return;
    busyTicketsRef.current.add(ticketId);
    setBusyTicketIds(Array.from(busyTicketsRef.current));
    try {
      await fn();
    } catch (err) {
      console.error('Ticket action failed:', err);
      toast(t('operationFailed'), 'error');
    } finally {
      busyTicketsRef.current.delete(ticketId);
      setBusyTicketIds(Array.from(busyTicketsRef.current));
    }
  };

  const executeCallNext = async (windowNumber: string) => {
    if (!business?.id || !selectedQueue || queueBusyRef.current) return;
    queueBusyRef.current = true;
    setQueueBusy(true);
    try {
      const called = await callNextTicket(business.id, selectedQueue.id, windowNumber);
      if (called) {
        const label = called.callingCode
          ? `${called.number} (${t('callingCode')}: ${called.callingCode})`
          : called.number;
        toast(`${t('callNext')}: ${label}`, 'success');
      } else {
        toast(t('noWaitingTicket'), 'warning');
      }
    } catch (err) {
      console.error('Call next failed:', err);
      toast(t('operationFailed'), 'error');
    } finally {
      queueBusyRef.current = false;
      setQueueBusy(false);
    }
  };

  const handleCallNext = async () => {
    if (!business?.id || !selectedQueue || queueBusyRef.current) return;
    const windowNumber = await promptDialog({
      title: t('callNextTitle'),
      label: t('windowNumber'),
      placeholder: t('enterWindowNumber'),
      defaultValue: selectedQueue.defaultWindow || '',
    });
    if (windowNumber === null) return;
    await executeCallNext(windowNumber);
  };

  const handleDirectCall = async () => {
    await executeCallNext('');
  };

  const handleToggleQueueStatus = async () => {
    if (!business?.id || !selectedQueue || queueBusyRef.current) return;
    queueBusyRef.current = true;
    setQueueBusy(true);
    try {
      const nextStatus = selectedQueue.status === 'open' ? 'paused' : 'open';
      await updateQueue(business.id, selectedQueue.id, { status: nextStatus });
      await notifyQueueStatusChange(business.id, selectedQueue, nextStatus);
      toast(nextStatus === 'open' ? t('resumeQueue') : t('pauseQueue'), 'success');
    } catch (err) {
      console.error('Queue status toggle failed:', err);
      toast(t('operationFailed'), 'error');
    } finally {
      queueBusyRef.current = false;
      setQueueBusy(false);
    }
  };

  const handleMove = async (tk: Ticket) => {
    if (!business?.id || busyTicketsRef.current.has(tk.id)) return;
    const options = queues
      .filter((q) => q.id !== tk.queueId)
      .map((q) => ({ value: q.id, label: lang === 'ar' && q.nameAr ? q.nameAr : q.name }));
    if (!options.length) {
      toast(t('noData'), 'warning');
      return;
    }
    const targetId = await selectDialog({
      title: t('moveTicket'),
      label: t('moveTicketTo'),
      options,
    });
    if (!targetId) return;
    const targetQueue = queues.find((q) => q.id === targetId);
    if (!targetQueue) return;
    await runTicketAction(tk.id, async () => {
      await moveTicketToQueue(business.id, tk, targetQueue);
      toast(t('moveTicket'), 'success');
    });
  };

  const handleCancel = async (tk: Ticket) => {
    if (!business?.id || busyTicketsRef.current.has(tk.id)) return;
    const ok = await confirmDialog({
      message: t('areYouSure'),
      confirmLabel: t('cancel'),
      danger: true,
    });
    if (!ok) return;
    await runTicketAction(tk.id, async () => {
      await cancelTicket(business.id, tk, true);
      toast(t('cancel'), 'warning');
    });
  };

  const queueById = new Map(queues.map((q) => [q.id, q]));

  let rows = selectedQueueId
    ? tickets.filter((tk) => tk.queueId === selectedQueueId)
    : tickets;

  if (statusFilter === 'active') {
    rows = rows.filter((tk) => tk.status === 'called' || tk.status === 'serving');
  } else if (statusFilter === 'waiting') {
    rows = rows.filter((tk) => tk.status === 'waiting');
  }

  if (searchTerm.trim()) {
    const term = searchTerm.trim().toLowerCase();
    rows = rows.filter(
      (tk) =>
        tk.number.toLowerCase().includes(term) ||
        (tk.customerName || '').toLowerCase().includes(term)
    );
  }

  rows = rows.slice().sort((a, b) => {
    if (sortMode === 'priority') {
      if (Boolean(b.priority) !== Boolean(a.priority)) return b.priority ? 1 : -1;
      return a.joinedAt - b.joinedAt;
    }
    if (sortMode === 'newest') return b.joinedAt - a.joinedAt;
    return a.joinedAt - b.joinedAt;
  });

  return (
    <AdminLayout activeKey="liveQueue">
      <div className="flex-between fade-in">
        <h1 style={{ fontSize: 22 }}>{t('liveQueue')}</h1>
      </div>

      <div className="chip-row" style={{ marginTop: 14 }}>
        <button
          type="button"
          className={`filter-chip ${selectedQueueId === null ? 'is-active' : ''}`}
          onClick={() => setSelectedQueueId(null)}
        >
          {t('allQueues')}
        </button>
        {queues.map((q) => (
          <button
            key={q.id}
            type="button"
            className={`filter-chip ${selectedQueueId === q.id ? 'is-active' : ''}`}
            onClick={() => setSelectedQueueId(q.id)}
          >
            {lang === 'ar' && q.nameAr ? q.nameAr : q.name}
          </button>
        ))}
      </div>

      {selectedQueue && (
        <div className="card live-hero fade-in" style={{ marginBottom: 16 }}>
          <div className="flex-between">
            <div>
              <div style={{ fontWeight: 800, fontSize: 16 }}>
                {lang === 'ar' && selectedQueue.nameAr
                  ? selectedQueue.nameAr
                  : selectedQueue.name}
              </div>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                {selectedQueue.avgServiceMin} {t('minutes')} · {heroWaiting.length}/
                {selectedQueue.maxSize || '∞'} {t('waitingCustomers').toLowerCase()}
              </div>
            </div>
            <span
              className={`badge badge--${
                selectedQueue.enabled === false ? 'disabled' : selectedQueue.status
              }`}
            >
              {selectedQueue.enabled === false ? t('disabled') : t(selectedQueue.status)}
            </span>
          </div>

          <div className="live-hero__windows">
            {heroActive.length === 0 ? (
              <span className="muted" style={{ fontSize: 13 }}>
                {t('noActiveTicket')}
              </span>
            ) : (
              heroActive.map((tk) => (
                <div key={tk.id} className="live-hero__window-chip">
                  <span
                    className="material-symbols-rounded"
                    style={{ fontSize: 15, color: 'var(--accent-teal)' }}
                  >
                    campaign
                  </span>
                  <span>
                    {tk.number}
                    {tk.callingCode ? ` · ${t('callingCode')}: ${tk.callingCode}` : ''}
                    {tk.window ? ` · ${t('window')} ${tk.window}` : ''}
                  </span>
                  <span className={`badge badge--${tk.status}`} style={{ fontSize: '9.5px' }}>
                    {t(tk.status)}
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="live-hero__actions">
            <button
              type="button"
              className="btn btn--primary"
              disabled={
                queueBusy ||
                selectedQueue.enabled === false ||
                selectedQueue.status !== 'open' ||
                heroWaiting.length === 0
              }
              onClick={handleCallNext}
            >
              <span className="material-symbols-rounded">campaign</span>
              <span>{t('callNext')}</span>
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              disabled={
                queueBusy ||
                selectedQueue.enabled === false ||
                selectedQueue.status !== 'open' ||
                heroWaiting.length === 0
              }
              onClick={handleDirectCall}
            >
              <span className="material-symbols-rounded">bolt</span>
              <span>{t('directCall')}</span>
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              disabled={queueBusy || selectedQueue.enabled === false}
              onClick={handleToggleQueueStatus}
            >
              <span className="material-symbols-rounded">
                {selectedQueue.status === 'open' ? 'pause' : 'play_arrow'}
              </span>
              <span>
                {selectedQueue.status === 'open' ? t('pauseQueue') : t('resumeQueue')}
              </span>
            </button>
          </div>
        </div>
      )}

      <div className="toolbar" style={{ flexWrap: 'wrap' }}>
        <div className="search-box" style={{ minWidth: 180 }}>
          <span className="material-symbols-rounded">search</span>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder={t('search')}
          />
        </div>
        <select
          className="filter-chip"
          value={sortMode}
          onChange={(e) => setSortMode(e.target.value as 'priority' | 'oldest' | 'newest')}
          style={{ minWidth: 130 }}
        >
          <option value="priority">{t('sortPriority')}</option>
          <option value="oldest">{t('sortOldest')}</option>
          <option value="newest">{t('sortNewest')}</option>
        </select>
      </div>

      <div className="chip-row">
        <button
          type="button"
          className={`filter-chip ${statusFilter === 'active' ? 'is-active' : ''}`}
          onClick={() => setStatusFilter('active')}
        >
          {t('active')}
        </button>
        <button
          type="button"
          className={`filter-chip ${statusFilter === 'waiting' ? 'is-active' : ''}`}
          onClick={() => setStatusFilter('waiting')}
        >
          {t('waiting')}
        </button>
        <button
          type="button"
          className={`filter-chip ${statusFilter === 'all' ? 'is-active' : ''}`}
          onClick={() => setStatusFilter('all')}
        >
          {t('showCompleted')}
        </button>
      </div>

      <div>
        {rows.length === 0 ? (
          <div className="empty-state">
            <span className="material-symbols-rounded empty-state__icon">groups</span>
            <p className="empty-state__msg">{t('noData')}</p>
          </div>
        ) : (
          rows.map((tk) => {
            const q = queueById.get(tk.queueId);
            const qLabel =
              !selectedQueueId && q ? (lang === 'ar' && q.nameAr ? q.nameAr : q.name) : '';
            return (
              <div key={tk.id} className="card ticket-row fade-in">
                <div className="list-card__avatar">{tk.number.replace(/[0-9]/g, '') || '#'}</div>
                <div className="ticket-row__main">
                  <div className="list-card__title">
                    {tk.number}
                    {tk.queueNumber ? ` (#${tk.queueNumber})` : ''}{' '}
                    {tk.priority && (
                      <span
                        className="material-symbols-rounded"
                        style={{
                          fontSize: 14,
                          verticalAlign: 'middle',
                          color: 'var(--accent-amber)',
                        }}
                      >
                        bolt
                      </span>
                    )}
                  </div>
                  <div className="list-card__meta">
                    {tk.customerName && (
                      <>
                        <span>{tk.customerName}</span>
                        <span>·</span>
                      </>
                    )}
                    {tk.callingCode && (
                      <>
                        <span>{t('walkInBadge')}</span>
                        <span>·</span>
                        <span>
                          {t('callingCode')}: <b>{tk.callingCode}</b>
                        </span>
                        <span>·</span>
                      </>
                    )}
                    {qLabel && (
                      <>
                        <span>{qLabel}</span>
                        <span>·</span>
                      </>
                    )}
                    <span>{formatMinutesAgo(tk.joinedAt, lang, t('minutes'))}</span>
                    {tk.window && (
                      <span>
                        · {t('window')} {tk.window}
                      </span>
                    )}
                  </div>
                </div>

                <span className={`badge badge--${tk.status}`}>{t(tk.status)}</span>

                <div className="ticket-row__actions">
                  {(() => {
                    const rowBusy = busyTicketIds.includes(tk.id);
                    return (
                      <>
                        {tk.status === 'issued' && business?.id && (
                          <button
                            type="button"
                            className="icon-btn"
                            title={t('cancel')}
                            disabled={rowBusy}
                            onClick={() => handleCancel(tk)}
                          >
                            <span className="material-symbols-rounded">close</span>
                          </button>
                        )}
                        {tk.status === 'waiting' && business?.id && (
                          <>
                            <button
                              type="button"
                              className={`icon-btn icon-btn--priority ${tk.priority ? 'is-active' : ''}`}
                              title={t('priority')}
                              disabled={rowBusy}
                              onClick={() =>
                                runTicketAction(tk.id, () =>
                                  setTicketPriority(business.id, tk.id, !tk.priority, tk.queueId)
                                )
                              }
                            >
                              <span className="material-symbols-rounded">bolt</span>
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title={t('moveTicket')}
                              disabled={rowBusy}
                              onClick={() => handleMove(tk)}
                            >
                              <span className="material-symbols-rounded">move_up</span>
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title={t('cancel')}
                              disabled={rowBusy}
                              onClick={() => handleCancel(tk)}
                            >
                              <span className="material-symbols-rounded">close</span>
                            </button>
                          </>
                        )}

                        {tk.status === 'called' && business?.id && (
                          <>
                            <button
                              type="button"
                              className="icon-btn"
                              title={t('startServing')}
                              disabled={rowBusy}
                              onClick={() =>
                                runTicketAction(tk.id, () => startServingTicket(business.id, tk))
                              }
                            >
                              <span className="material-symbols-rounded">play_circle</span>
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title={t('recall')}
                              disabled={rowBusy}
                              onClick={() =>
                                runTicketAction(tk.id, async () => {
                                  await recallTicket(business.id, tk);
                                  toast(t('recall'), 'info');
                                })
                              }
                            >
                              <span className="material-symbols-rounded">replay</span>
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title={t('skip')}
                              disabled={rowBusy}
                              onClick={() =>
                                runTicketAction(tk.id, async () => {
                                  await skipTicket(business.id, tk);
                                  toast(t('skip'), 'warning');
                                })
                              }
                            >
                              <span className="material-symbols-rounded">skip_next</span>
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title={t('cancel')}
                              disabled={rowBusy}
                              onClick={() => handleCancel(tk)}
                            >
                              <span className="material-symbols-rounded">close</span>
                            </button>
                          </>
                        )}

                        {tk.status === 'serving' && business?.id && (
                          <>
                            <button
                              type="button"
                              className="icon-btn"
                              title={t('finish')}
                              disabled={rowBusy}
                              onClick={() =>
                                runTicketAction(tk.id, async () => {
                                  await completeTicket(business.id, tk);
                                  toast(t('finish'), 'success');
                                })
                              }
                            >
                              <span className="material-symbols-rounded">task_alt</span>
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title={t('recall')}
                              disabled={rowBusy}
                              onClick={() =>
                                runTicketAction(tk.id, async () => {
                                  await recallTicket(business.id, tk);
                                  toast(t('recall'), 'info');
                                })
                              }
                            >
                              <span className="material-symbols-rounded">replay</span>
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title={t('cancel')}
                              disabled={rowBusy}
                              onClick={() => handleCancel(tk)}
                            >
                              <span className="material-symbols-rounded">close</span>
                            </button>
                          </>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            );
          })
        )}
      </div>
    </AdminLayout>
  );
};
