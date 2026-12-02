import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AdminLayout } from '../layouts/AdminLayout';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { subscribeBranches, subscribeQueues } from '../services/businessService';
import {
  computeQueueStats,
  sortActiveTickets,
  subscribeBusinessTickets,
} from '../services/queueService';
import { startOfDay } from '../utils/format';
import type { Branch, Queue, Ticket } from '../types/models';

export const DashboardPage: React.FC = () => {
  const { business, emailVerified } = useAuth();
  const { lang, t } = useI18n();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [queues, setQueues] = useState<Queue[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);

  useEffect(() => {
    if (!business?.id) return;
    const unsubBranches = subscribeBranches(business.id, setBranches);
    const unsubQueues = subscribeQueues(business.id, setQueues);
    const unsubTickets = subscribeBusinessTickets(business.id, setTickets);
    return () => {
      unsubBranches();
      unsubQueues();
      unsubTickets();
    };
  }, [business?.id]);

  const todayLabel = new Date().toLocaleDateString(lang === 'ar' ? 'ar-SA' : 'en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  const todayStart = startOfDay(Date.now());
  const waitingCount = tickets.filter((tk) => tk.status === 'waiting').length;
  const beingServedCount = tickets.filter(
    (tk) => tk.status === 'called' || tk.status === 'serving'
  ).length;
  const activeQueuesCount = queues.filter(
    (q) => q.enabled !== false && q.status === 'open'
  ).length;
  const completedToday = tickets.filter(
    (tk) => tk.status === 'completed' && (tk.completedAt || 0) >= todayStart
  ).length;

  const completedWithWait = tickets.filter(
    (tk) => tk.status === 'completed' && typeof tk.calledAt === 'number'
  );
  const avgWait = completedWithWait.length
    ? Math.round(
        completedWithWait.reduce(
          (s, tk) => s + Math.max(0, (tk.calledAt || tk.joinedAt) - tk.joinedAt),
          0
        ) /
          completedWithWait.length /
          60000
      )
    : 0;

  const branchById = new Map(branches.map((b) => [b.id, b]));

  return (
    <AdminLayout activeKey="dashboard">
      <div className="flex-between fade-in">
        <div>
          <h1 style={{ fontSize: 22 }}>{t('dashboard')}</h1>
          <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>
            {todayLabel}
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

      <div className="stats-grid" style={{ marginTop: 18 }}>
        <div className="card stat-card stat-card--violet fade-in">
          <div className="stat-card__icon">
            <span className="material-symbols-rounded">groups</span>
          </div>
          <div className="stat-card__value">{waitingCount}</div>
          <div className="stat-card__label">{t('waitingCustomers')}</div>
        </div>

        <div className="card stat-card stat-card--amber fade-in">
          <div className="stat-card__icon">
            <span className="material-symbols-rounded">campaign</span>
          </div>
          <div className="stat-card__value">{beingServedCount}</div>
          <div className="stat-card__label">{t('beingServed')}</div>
        </div>

        <div className="card stat-card stat-card--coral fade-in">
          <div className="stat-card__icon">
            <span className="material-symbols-rounded">task_alt</span>
          </div>
          <div className="stat-card__value">{completedToday}</div>
          <div className="stat-card__label">{t('completedTickets')}</div>
        </div>

        <div className="card stat-card stat-card--teal fade-in">
          <div className="stat-card__icon">
            <span className="material-symbols-rounded">view_list</span>
          </div>
          <div className="stat-card__value">{activeQueuesCount}</div>
          <div className="stat-card__label">{t('activeQueues')}</div>
        </div>

        <div className="card stat-card stat-card--violet fade-in">
          <div className="stat-card__icon">
            <span className="material-symbols-rounded">timer</span>
          </div>
          <div className="stat-card__value">{avgWait}</div>
          <div className="stat-card__label">{t('avgWaitTime')}</div>
        </div>
      </div>

      <div className="section-title">{t('activeQueues')}</div>
      <div>
        {queues.length === 0 ? (
          <div className="empty-state">
            <span className="material-symbols-rounded empty-state__icon">view_list</span>
            <p className="empty-state__msg">{t('noData')}</p>
          </div>
        ) : (
          queues.map((q) => {
            const stats = computeQueueStats(tickets, q.id);
            const serving = sortActiveTickets(tickets.filter((tk) => tk.queueId === q.id))[0];
            const branch = branchById.get(q.branchId);
            const qName = lang === 'ar' && q.nameAr ? q.nameAr : q.name;
            const bName = branch
              ? lang === 'ar' && branch.nameAr
                ? branch.nameAr
                : branch.name
              : '';
            return (
              <div key={q.id} className="card list-card fade-in">
                <div className="list-card__avatar">{q.prefix}</div>
                <div className="list-card__body">
                  <div className="list-card__title">{qName}</div>
                  <div className="list-card__meta">
                    {bName && (
                      <>
                        <span>{bName}</span>
                        <span>·</span>
                      </>
                    )}
                    <span>
                      {stats.waiting} {t('people')} {t('waitingCustomers').toLowerCase()}
                    </span>
                    {serving && (
                      <>
                        <span>·</span>
                        <span>
                          {t('nowServing')}: <b>{serving.number}</b>
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <span className={`badge badge--${q.enabled === false ? 'disabled' : q.status}`}>
                  <span className="badge__dot" />
                  {q.enabled === false ? t('disabled') : t(q.status)}
                </span>
              </div>
            );
          })
        )}
      </div>

      <div className="section-title">{t('quickActions')}</div>
      <div className="quick-actions">
        <Link to="/branches" className="card quick-action">
          <span className="material-symbols-rounded">add_business</span>
          <span>{t('newBranch')}</span>
        </Link>
        <Link to="/queues" className="card quick-action">
          <span className="material-symbols-rounded">playlist_add</span>
          <span>{t('newQueue')}</span>
        </Link>
        <Link to="/live-queue" className="card quick-action">
          <span className="material-symbols-rounded">support_agent</span>
          <span>{t('liveQueue')}</span>
        </Link>
        <Link
          to={business ? `/display?biz=${business.id}` : '/display'}
          className="card quick-action"
        >
          <span className="material-symbols-rounded">tv</span>
          <span>{t('viewDisplay')}</span>
        </Link>
      </div>
    </AdminLayout>
  );
};
