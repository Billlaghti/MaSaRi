import React, { useEffect, useState } from 'react';
import { AdminLayout } from '../layouts/AdminLayout';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { subscribeBranches, subscribeQueues } from '../services/businessService';
import { subscribeBusinessTickets } from '../services/queueService';
import { formatDateTime } from '../utils/format';
import type { Branch, Queue, Ticket } from '../types/models';

export const TicketHistoryPage: React.FC = () => {
  const { business } = useAuth();
  const { lang, t } = useI18n();

  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [queues, setQueues] = useState<Queue[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchFilter, setBranchFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    if (!business?.id) return;
    const unsubT = subscribeBusinessTickets(business.id, setTickets);
    const unsubQ = subscribeQueues(business.id, setQueues);
    const unsubB = subscribeBranches(business.id, setBranches);
    return () => {
      unsubT();
      unsubQ();
      unsubB();
    };
  }, [business?.id]);

  const queueById = new Map(queues.map((q) => [q.id, q]));
  const branchById = new Map(branches.map((b) => [b.id, b]));

  let rows = tickets
    .filter((tk) => tk.source === 'walkin')
    .map((ticket) => {
      const queue = queueById.get(ticket.queueId) || null;
      const branch = queue ? branchById.get(queue.branchId) || null : null;
      return { ticket, queue, branch };
    });

  if (branchFilter) {
    rows = rows.filter((r) => r.branch?.id === branchFilter);
  }
  if (statusFilter) {
    rows = rows.filter((r) => r.ticket.status === statusFilter);
  }
  if (searchTerm.trim()) {
    const term = searchTerm.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.ticket.number.toLowerCase().includes(term) ||
        (r.ticket.customerName || '').toLowerCase().includes(term)
    );
  }
  rows.sort((a, b) => b.ticket.joinedAt - a.ticket.joinedAt);

  return (
    <AdminLayout activeKey="ticketHistory">
      <div className="flex-between fade-in">
        <h1 style={{ fontSize: 22 }}>{t('ticketHistory')}</h1>
      </div>

      <div className="toolbar" style={{ marginTop: 16 }}>
        <div className="search-box">
          <span className="material-symbols-rounded">search</span>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder={t('search')}
          />
        </div>
      </div>

      <div className="chip-row">
        <button
          type="button"
          className={`filter-chip ${branchFilter === '' ? 'is-active' : ''}`}
          onClick={() => setBranchFilter('')}
        >
          {t('allBranches')}
        </button>
        {branches.map((b) => (
          <button
            key={b.id}
            type="button"
            className={`filter-chip ${branchFilter === b.id ? 'is-active' : ''}`}
            onClick={() => setBranchFilter(b.id)}
          >
            {lang === 'ar' && b.nameAr ? b.nameAr : b.name}
          </button>
        ))}
      </div>

      <div className="chip-row">
        {(['', 'issued', 'waiting', 'called', 'serving', 'completed', 'cancelled'] as const).map((st) => (
          <button
            key={st || 'all'}
            type="button"
            className={`filter-chip ${statusFilter === st ? 'is-active' : ''}`}
            onClick={() => setStatusFilter(st)}
          >
            {st ? t(st) : t('allStatuses')}
          </button>
        ))}
      </div>

      <div>
        {rows.length === 0 ? (
          <div className="empty-state">
            <span className="material-symbols-rounded empty-state__icon">confirmation_number</span>
            <p className="empty-state__msg">{t('noTicketsGenerated')}</p>
          </div>
        ) : (
          <div className="card settings-group">
            {rows.map(({ ticket, queue, branch }) => {
              const bName = branch
                ? lang === 'ar' && branch.nameAr
                  ? branch.nameAr
                  : branch.name
                : t('none');
              const qName = queue
                ? lang === 'ar' && queue.nameAr
                  ? queue.nameAr
                  : queue.name
                : t('none');
              const finishedTime =
                ticket.status === 'completed'
                  ? ticket.completedAt
                  : ticket.status === 'cancelled'
                  ? ticket.cancelledAt
                  : null;
              return (
                <div
                  key={ticket.id}
                  className="option-row"
                  style={{ alignItems: 'flex-start' }}
                >
                  <div>
                    <div style={{ fontWeight: 700 }}>
                      {ticket.number}
                      {ticket.queueNumber ? ` · #${ticket.queueNumber}` : ''}
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {bName} · {qName}
                      {ticket.callingCode ? ` · ${t('callingCode')}: ${ticket.callingCode}` : ''}
                      {ticket.customerName ? ` · ${ticket.customerName}` : ''}
                    </div>
                    <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                      {t('createdTime')}: {formatDateTime(ticket.joinedAt, lang)}
                    </div>
                    <div className="muted" style={{ fontSize: 11.5 }}>
                      {t('completedCancelledTime')}:{' '}
                      {finishedTime ? formatDateTime(finishedTime, lang) : '—'}
                    </div>
                  </div>
                  <span className={`badge badge--${ticket.status}`}>
                    <span className="badge__dot" />
                    {t(ticket.status)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </AdminLayout>
  );
};
