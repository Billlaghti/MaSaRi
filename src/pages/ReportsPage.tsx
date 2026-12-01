import React, { useEffect, useState } from 'react';
import { AdminLayout } from '../layouts/AdminLayout';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { subscribeQueues } from '../services/businessService';
import { subscribeBusinessTickets } from '../services/queueService';
import { startOfDay } from '../utils/format';
import type { Queue, Ticket } from '../types/models';

export const ReportsPage: React.FC = () => {
  const { business } = useAuth();
  const { lang, t } = useI18n();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [queues, setQueues] = useState<Queue[]>([]);
  const [range, setRange] = useState<'daily' | 'weekly' | 'monthly'>('daily');

  useEffect(() => {
    if (!business?.id) return;
    const unsubT = subscribeBusinessTickets(business.id, setTickets);
    const unsubQ = subscribeQueues(business.id, setQueues);
    return () => {
      unsubT();
      unsubQ();
    };
  }, [business?.id]);

  const todayStart = startOfDay(Date.now());
  const from =
    range === 'daily'
      ? todayStart
      : range === 'weekly'
      ? todayStart - 6 * 86400000
      : todayStart - 29 * 86400000;

  const enteredTickets = tickets.filter((tk) => tk.status !== 'issued');
  const rangeTickets = enteredTickets.filter((tk) => tk.joinedAt >= from);
  const completed = rangeTickets.filter((tk) => tk.status === 'completed');
  const cancelled = rangeTickets.filter((tk) => tk.status === 'cancelled');
  const waitTimes = completed
    .filter((tk) => typeof tk.calledAt === 'number')
    .map((tk) => Math.max(0, (tk.calledAt || tk.joinedAt) - tk.joinedAt) / 60000);
  const avgWait = waitTimes.length
    ? Math.round(waitTimes.reduce((a, b) => a + b, 0) / waitTimes.length)
    : 0;

  let bars: { count: number; label: string }[] = [];
  if (range === 'daily') {
    bars = Array.from({ length: 24 }).map((_, h) => {
      const hStart = todayStart + h * 3600000;
      const count = enteredTickets.filter(
        (tk) => tk.joinedAt >= hStart && tk.joinedAt < hStart + 3600000
      ).length;
      return { count, label: String(h).padStart(2, '0') };
    });
  } else if (range === 'weekly') {
    bars = Array.from({ length: 7 }).map((_, i) => {
      const dayStart = todayStart - (6 - i) * 86400000;
      const count = enteredTickets.filter(
        (tk) => tk.joinedAt >= dayStart && tk.joinedAt < dayStart + 86400000
      ).length;
      const label = new Date(dayStart).toLocaleDateString(
        lang === 'ar' ? 'ar-SA' : 'en-US',
        { weekday: 'short' }
      );
      return { count, label };
    });
  } else {
    bars = Array.from({ length: 5 }).map((_, i) => {
      const weekStart = todayStart - (4 - i) * 7 * 86400000;
      const count = enteredTickets.filter(
        (tk) => tk.joinedAt >= weekStart && tk.joinedAt < weekStart + 7 * 86400000
      ).length;
      return { count, label: `W${i + 1}` };
    });
  }

  const maxBar = Math.max(1, ...bars.map((b) => b.count));

  const hourCounts = Array.from<number>({ length: 24 }).fill(0);
  rangeTickets.forEach((tk) => {
    hourCounts[new Date(tk.joinedAt).getHours()] += 1;
  });
  const maxHour = Math.max(1, ...hourCounts);

  return (
    <AdminLayout activeKey="reports">
      <div className="flex-between fade-in">
        <h1 style={{ fontSize: 22 }}>{t('reports')}</h1>
        <div className="segmented">
          {(['daily', 'weekly', 'monthly'] as const).map((r) => (
            <button
              key={r}
              type="button"
              className={range === r ? 'is-active' : ''}
              onClick={() => setRange(r)}
            >
              {t(r)}
            </button>
          ))}
        </div>
      </div>

      <div className="report-grid" style={{ marginTop: 18 }}>
        <div className="card stat-card stat-card--teal">
          <div className="stat-card__icon">
            <span className="material-symbols-rounded">confirmation_number</span>
          </div>
          <div className="stat-card__value">{rangeTickets.length}</div>
          <div className="stat-card__label">{t('dailyTickets')}</div>
        </div>

        <div className="card stat-card stat-card--violet">
          <div className="stat-card__icon">
            <span className="material-symbols-rounded">task_alt</span>
          </div>
          <div className="stat-card__value">{completed.length}</div>
          <div className="stat-card__label">{t('completedTickets')}</div>
        </div>

        <div className="card stat-card stat-card--coral">
          <div className="stat-card__icon">
            <span className="material-symbols-rounded">cancel</span>
          </div>
          <div className="stat-card__value">{cancelled.length}</div>
          <div className="stat-card__label">{t('cancelledTickets')}</div>
        </div>

        <div className="card stat-card stat-card--amber">
          <div className="stat-card__icon">
            <span className="material-symbols-rounded">timer</span>
          </div>
          <div className="stat-card__value">{avgWait}</div>
          <div className="stat-card__label">{t('avgWaitTime')}</div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 8 }}>
          {range === 'daily'
            ? t('hourlyTicketsToday')
            : range === 'weekly'
            ? t('dailyTickets')
            : t('monthly')}
        </div>
        <div className="bar-chart" style={{ overflowX: 'auto' }}>
          {bars.map((b, idx) => (
            <div key={idx} className="bar-chart__col" style={{ minWidth: 20 }}>
              <div
                className="bar-chart__bar"
                style={{ height: `${(b.count / maxBar) * 100}%` }}
                title={`${b.label}: ${b.count}`}
              />
              <div className="bar-chart__label">{b.label}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 8 }}>{t('peakHours')}</div>
        <div className="bar-chart" style={{ overflowX: 'auto' }}>
          {hourCounts.map((count, h) => (
            <div key={h} className="bar-chart__col" style={{ minWidth: 22 }}>
              <div
                className="bar-chart__bar"
                style={{ height: `${(count / maxHour) * 100}%` }}
                title={`${h}:00 (${count})`}
              />
              <div className="bar-chart__label">{h}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="section-title">{t('byQueue')}</div>
      <div>
        {queues.length === 0 ? (
          <div className="empty-state">
            <span className="material-symbols-rounded empty-state__icon">view_list</span>
            <p className="empty-state__msg">{t('noData')}</p>
          </div>
        ) : (
          queues.map((q) => {
            const qTickets = rangeTickets.filter((tk) => tk.queueId === q.id);
            const qCompleted = qTickets.filter((tk) => tk.status === 'completed').length;
            return (
              <div key={q.id} className="card list-card">
                <div className="list-card__avatar">{q.prefix}</div>
                <div className="list-card__body">
                  <div className="list-card__title">
                    {lang === 'ar' && q.nameAr ? q.nameAr : q.name}
                  </div>
                  <div className="list-card__meta">
                    {qTickets.length} {t('dailyTickets').toLowerCase()} · {qCompleted}{' '}
                    {t('completedTickets').toLowerCase()}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </AdminLayout>
  );
};
