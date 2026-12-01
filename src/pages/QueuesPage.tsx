import React, { useEffect, useState } from 'react';
import { AdminLayout } from '../layouts/AdminLayout';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../components/ui/ToastProvider';
import { useDialog } from '../components/ui/DialogProvider';
import {
  createQueue,
  deleteQueue,
  subscribeBranches,
  subscribeQueues,
  updateQueue,
} from '../services/businessService';
import {
  computeQueueStats,
  notifyQueueStatusChange,
  subscribeBusinessTickets,
  syncPublicDisplay,
} from '../services/queueService';
import type { Branch, Queue, Ticket } from '../types/models';

export const QueuesPage: React.FC = () => {
  const { business } = useAuth();
  const { lang, t } = useI18n();
  const { toast } = useToast();
  const { confirmDialog } = useDialog();

  const [queues, setQueues] = useState<Queue[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'paused'>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Queue | null>(null);
  const [branchId, setBranchId] = useState('');
  const [name, setName] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [prefix, setPrefix] = useState('A');
  const [avgServiceMin, setAvgServiceMin] = useState(5);
  const [maxSize, setMaxSize] = useState(50);
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!business?.id) return;
    const unsubB = subscribeBranches(business.id, setBranches);
    const unsubQ = subscribeQueues(business.id, setQueues);
    const unsubT = subscribeBusinessTickets(business.id, setTickets);
    return () => {
      unsubB();
      unsubQ();
      unsubT();
    };
  }, [business?.id]);

  const openAdd = () => {
    if (!branches.length) {
      toast(t('tapPlusFirstBranch'), 'warning');
      return;
    }
    setEditing(null);
    setBranchId(branches[0]?.id || '');
    setName('');
    setNameAr('');
    setPrefix('A');
    setAvgServiceMin(business?.defaultAvgServiceMin || 5);
    setMaxSize(business?.defaultMaxQueueSize || 50);
    setEnabled(true);
    setModalOpen(true);
  };

  const openEdit = (q: Queue) => {
    setEditing(q);
    setBranchId(q.branchId);
    setName(q.name);
    setNameAr(q.nameAr || '');
    setPrefix(q.prefix);
    setAvgServiceMin(q.avgServiceMin);
    setMaxSize(q.maxSize || 50);
    setEnabled(q.enabled !== false);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business?.id || !branchId || !name.trim() || saving) return;
    setSaving(true);
    try {
      if (editing) {
        await updateQueue(business.id, editing.id, {
          branchId,
          name: name.trim(),
          nameAr: nameAr.trim(),
          prefix: prefix.trim().toUpperCase() || 'A',
          avgServiceMin: Number(avgServiceMin) || 5,
          maxSize: Number(maxSize) || 50,
          enabled,
        });
        await syncPublicDisplay(business.id, editing.id);
      } else {
        const created = await createQueue(business.id, {
          branchId,
          name: name.trim(),
          nameAr: nameAr.trim(),
          prefix: prefix.trim().toUpperCase() || 'A',
          avgServiceMin: Number(avgServiceMin) || 5,
          maxSize: Number(maxSize) || 50,
          enabled,
        });
        await syncPublicDisplay(business.id, created.id);
      }
      toast(t('savedSuccessfully'), 'success');
      setModalOpen(false);
    } catch (err) {
      console.error('Queue save failed:', err);
      toast(t('operationFailed'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusToggle = async (q: Queue, nextStatus: 'open' | 'paused') => {
    if (!business?.id) return;
    try {
      await updateQueue(business.id, q.id, { status: nextStatus });
      await notifyQueueStatusChange(business.id, q, nextStatus);
      toast(nextStatus === 'open' ? t('resumeQueue') : t('pauseQueue'), 'success');
    } catch (err) {
      console.error('Queue status toggle failed:', err);
      toast(t('operationFailed'), 'error');
    }
  };

  const handleToggleEnabled = async (q: Queue) => {
    if (!business?.id) return;
    try {
      const nextEnabled = q.enabled === false;
      await updateQueue(business.id, q.id, { enabled: nextEnabled });
      await syncPublicDisplay(business.id, q.id);
    } catch (err) {
      console.error('Queue toggle enabled failed:', err);
      toast(t('operationFailed'), 'error');
    }
  };

  const handleDelete = async (q: Queue) => {
    if (!business?.id) return;
    const ok = await confirmDialog({
      message: t('areYouSure'),
      confirmLabel: t('delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteQueue(business.id, q.id);
      toast(t('deletedSuccessfully'), 'success');
    } catch (err) {
      console.error('Queue delete failed:', err);
      toast(t('operationFailed'), 'error');
    }
  };

  const branchById = new Map(branches.map((b) => [b.id, b]));
  const filtered = queues.filter((q) => {
    const term = searchTerm.trim().toLowerCase();
    const matchesSearch = !term || `${q.name} ${q.nameAr || ''}`.toLowerCase().includes(term);
    const matchesStatus = statusFilter === 'all' || q.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  return (
    <AdminLayout activeKey="queues">
      <div className="flex-between fade-in">
        <h1 style={{ fontSize: 22 }}>{t('queues')}</h1>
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
        {(['all', 'open', 'paused'] as const).map((filterVal) => (
          <button
            key={filterVal}
            type="button"
            className={`filter-chip ${statusFilter === filterVal ? 'is-active' : ''}`}
            onClick={() => setStatusFilter(filterVal)}
          >
            {filterVal === 'all' ? t('all') : t(filterVal)}
          </button>
        ))}
      </div>

      <div>
        {filtered.length === 0 ? (
          <div className="empty-state">
            <span className="material-symbols-rounded empty-state__icon">view_list</span>
            <p className="empty-state__msg">{t('noData')}</p>
          </div>
        ) : (
          filtered.map((q) => {
            const stats = computeQueueStats(tickets, q.id);
            const branch = branchById.get(q.branchId);
            const qName = lang === 'ar' && q.nameAr ? q.nameAr : q.name;
            const bName = branch
              ? lang === 'ar' && branch.nameAr
                ? branch.nameAr
                : branch.name
              : '';
            const disabled = q.enabled === false;
            return (
              <React.Fragment key={q.id}>
                <div className="card list-card fade-in" style={disabled ? { opacity: 0.6 } : undefined}>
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
                        {q.avgServiceMin} {t('minutes')}/{t('yourTicket').toLowerCase()}
                      </span>
                      <span>·</span>
                      <span>
                        {stats.waiting}/{q.maxSize || '∞'} {t('waitingCustomers').toLowerCase()}
                      </span>
                    </div>
                  </div>
                  <div className="list-card__actions">
                    {disabled ? (
                      <span className="badge badge--disabled">{t('disabled')}</span>
                    ) : (
                      <span className={`badge badge--${q.status}`}>
                        <span className="badge__dot" />
                        {t(q.status)}
                      </span>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, margin: '-4px 0 14px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn--sm btn--secondary"
                    onClick={() => openEdit(q)}
                  >
                    <span className="material-symbols-rounded" style={{ fontSize: 15 }}>edit</span>
                    <span>{t('editQueue')}</span>
                  </button>

                  {q.status === 'open' ? (
                    <button
                      type="button"
                      className="btn btn--sm btn--amber"
                      onClick={() => handleStatusToggle(q, 'paused')}
                    >
                      <span className="material-symbols-rounded" style={{ fontSize: 15 }}>pause</span>
                      <span>{t('pauseQueue')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--sm btn--primary"
                      onClick={() => handleStatusToggle(q, 'open')}
                    >
                      <span className="material-symbols-rounded" style={{ fontSize: 15 }}>play_arrow</span>
                      <span>{t('resumeQueue')}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn--sm btn--secondary"
                    onClick={() => handleToggleEnabled(q)}
                  >
                    <span className="material-symbols-rounded" style={{ fontSize: 15 }}>
                      {disabled ? 'toggle_off' : 'toggle_on'}
                    </span>
                    <span>{disabled ? t('enableQueue') : t('disableQueue')}</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn--sm btn--danger"
                    onClick={() => handleDelete(q)}
                  >
                    <span className="material-symbols-rounded" style={{ fontSize: 15 }}>delete</span>
                    <span>{t('delete')}</span>
                  </button>
                </div>
              </React.Fragment>
            );
          })
        )}
      </div>

      <button type="button" className="fab" onClick={openAdd} aria-label={t('newQueue')}>
        <span className="material-symbols-rounded">add</span>
      </button>

      {modalOpen && (
        <div
          className="modal-overlay show"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <div className="modal glass-card" role="dialog" aria-modal="true">
            <h3 className="modal-title">{editing ? t('editQueue') : t('newQueue')}</h3>
            <form onSubmit={handleSave}>
              <div className="field">
                <label>{t('branch')}</label>
                <select value={branchId} onChange={(e) => setBranchId(e.target.value)} required>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {lang === 'ar' && b.nameAr ? b.nameAr : b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>{t('queueName')}</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  maxLength={100}
                />
              </div>
              <div className="field">
                <label>{t('queueNameAr')}</label>
                <input
                  type="text"
                  value={nameAr}
                  onChange={(e) => setNameAr(e.target.value)}
                  dir="rtl"
                  maxLength={100}
                />
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>{t('prefix')}</label>
                  <input
                    type="text"
                    value={prefix}
                    onChange={(e) => setPrefix(e.target.value.toUpperCase().slice(0, 4))}
                    required
                    maxLength={4}
                  />
                </div>
                <div className="field">
                  <label>{t('avgServiceTime')}</label>
                  <input
                    type="number"
                    min={1}
                    max={240}
                    value={avgServiceMin}
                    onChange={(e) => setAvgServiceMin(Number(e.target.value))}
                    required
                  />
                </div>
              </div>

              <div className="field">
                <label>{t('maxQueueSize')}</label>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={maxSize}
                  onChange={(e) => setMaxSize(Number(e.target.value))}
                  required
                />
              </div>

              <div className="option-row" style={{ padding: '6px 0 12px', border: 'none' }}>
                <span>{t('enableQueue')}</span>
                <label className="toggle-switch">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                  />
                  <span className="toggle-switch__track" />
                </label>
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => setModalOpen(false)}
                >
                  {t('cancel')}
                </button>
                <button type="submit" className="btn btn--primary" disabled={saving}>
                  {t('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AdminLayout>
  );
};
