import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AdminLayout } from '../layouts/AdminLayout';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../components/ui/ToastProvider';
import { subscribeBranches, subscribeQueues } from '../services/businessService';
import {
  computeQueueStats,
  createTicket,
  subscribeBusinessTickets,
} from '../services/queueService';
import { estimateWaitMinutes } from '../utils/format';
import type { Branch, Queue, Ticket } from '../types/models';

export const CreateTicketPage: React.FC = () => {
  const { business } = useAuth();
  const { lang, t } = useI18n();
  const { toast } = useToast();

  const [branches, setBranches] = useState<Branch[]>([]);
  const [queues, setQueues] = useState<Queue[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);

  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const [createdTicket, setCreatedTicket] = useState<Ticket | null>(null);
  const [createdQueue, setCreatedQueue] = useState<Queue | null>(null);
  const [generating, setGenerating] = useState(false);
  const generatingRef = useRef(false);

  useEffect(() => {
    if (!business?.id) return;
    const unsubB = subscribeBranches(business.id, (list) =>
      setBranches(list.filter((b) => b.active !== false))
    );
    const unsubQ = subscribeQueues(business.id, (list) =>
      setQueues(list.filter((q) => q.enabled !== false))
    );
    const unsubT = subscribeBusinessTickets(business.id, setTickets);
    return () => {
      unsubB();
      unsubQ();
      unsubT();
    };
  }, [business?.id]);

  const handleGenerate = async (queue: Queue) => {
    if (!business?.id || generatingRef.current || generating) return;
    generatingRef.current = true;
    setGenerating(true);
    try {
      const ticket = await createTicket({
        businessId: business.id,
        queueId: queue.id,
        source: 'walkin',
      });
      toast(t('ticketCreated'), 'success');
      setCreatedTicket(ticket);
      setCreatedQueue(queue);
    } catch (err) {
      const raw = err instanceof Error ? err.message : '';
      if (raw === 'queueFull') toast(t('queueFullError'), 'error');
      else if (raw === 'Queue is not open') toast(t('queueNotOpen'), 'error');
      else toast(t('operationFailed'), 'error');
    } finally {
      generatingRef.current = false;
      setGenerating(false);
    }
  };

  const branchQueues = selectedBranchId
    ? queues.filter((q) => q.branchId === selectedBranchId)
    : [];

  return (
    <AdminLayout activeKey="createTicket">
      <div className="fade-in">
        <h1 style={{ fontSize: 22 }}>{t('createTicket')}</h1>
        <p className="muted" style={{ fontSize: 13.5, marginTop: 4 }}>
          {t('createTicketForCustomer')}
        </p>
      </div>

      {!createdTicket ? (
        <>
          <div style={{ marginTop: 18 }}>
            <div className="section-title mt-0">{t('selectBranch')}</div>
            <div className="step-list">
              {branches.length === 0 ? (
                <div className="empty-state">
                  <span className="material-symbols-rounded empty-state__icon">storefront</span>
                  <p className="empty-state__msg">{t('noData')}</p>
                </div>
              ) : (
                branches.map((b) => (
                  <div
                    key={b.id}
                    className={`pick-card ${selectedBranchId === b.id ? 'is-selected' : ''}`}
                    onClick={() => {
                      setSelectedBranchId(b.id);
                      setCreatedTicket(null);
                    }}
                  >
                    <div className="pick-card__icon">
                      <span className="material-symbols-rounded">storefront</span>
                    </div>
                    <div>
                      <div className="pick-card__title">
                        {lang === 'ar' && b.nameAr ? b.nameAr : b.name}
                      </div>
                      <div className="pick-card__meta">{b.city || ''}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {selectedBranchId && (
            <div style={{ marginTop: 22 }}>
              <div className="flex-between mt-0">
                <div className="section-title mt-0">{t('selectQueue')}</div>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setSelectedBranchId(null)}
                >
                  {t('selectBranch')}
                </button>
              </div>
              <div className="step-list">
                {branchQueues.length === 0 ? (
                  <div className="empty-state">
                    <span className="material-symbols-rounded empty-state__icon">view_list</span>
                    <p className="empty-state__msg">{t('noData')}</p>
                  </div>
                ) : (
                  branchQueues.map((q) => {
                    const stats = computeQueueStats(tickets, q.id);
                    const isFull = q.maxSize > 0 && stats.waiting >= q.maxSize;
                    const disabled = q.status !== 'open' || isFull || generating;
                    const qName = lang === 'ar' && q.nameAr ? q.nameAr : q.name;
                    return (
                      <div
                        key={q.id}
                        className="pick-card"
                        style={disabled ? { opacity: 0.5, pointerEvents: 'none' } : undefined}
                        onClick={() => !disabled && handleGenerate(q)}
                      >
                        <div className="pick-card__icon">{q.prefix}</div>
                        <div style={{ flex: 1 }}>
                          <div className="pick-card__title">{qName}</div>
                          <div className="pick-card__meta">
                            {stats.waiting}
                            {q.maxSize ? `/${q.maxSize}` : ''} {t('people')} · ~
                            {estimateWaitMinutes(stats.waiting + 1, q.avgServiceMin)} {t('minutes')}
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
      ) : (
        <div style={{ marginTop: 22, maxWidth: 460 }}>
          <div className="ticket-stub fade-in">
            <div className="ticket-stub__top">
              <div className="ticket-sub">{t('walkInTicket')}</div>
              <div className="ticket-number">{createdTicket.number}</div>
              <div className="ticket-sub">
                {lang === 'ar' && createdQueue?.nameAr
                  ? createdQueue.nameAr
                  : createdQueue?.name}
              </div>
            </div>
            <div className="ticket-stub__divider" />
            <div className="ticket-stub__bottom">
              <div className="flex-between">
                <span className="muted">{t('status')}</span>
                <span className={`badge badge--${createdTicket.status}`}>
                  <span className="badge__dot" />
                  {t(createdTicket.status)}
                </span>
              </div>
              <button
                type="button"
                className="btn btn--primary btn--block"
                style={{ marginTop: 16 }}
                onClick={() => setCreatedTicket(null)}
              >
                {t('generateAnother')}
              </button>
              <Link
                to={`/ticket-status?ticket=${createdTicket.id}&biz=${createdTicket.businessId}&code=${createdTicket.number}`}
                className="btn btn--secondary btn--block"
                style={{ marginTop: 10 }}
              >
                <span className="material-symbols-rounded">print</span>
                <span>{t('printTicket')}</span>
              </Link>
              <Link
                to="/ticket-history"
                className="btn btn--ghost btn--block"
                style={{ marginTop: 10 }}
              >
                {t('viewTicketHistory')}
              </Link>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
};
