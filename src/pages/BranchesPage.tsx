import React, { useEffect, useState } from 'react';
import { AdminLayout } from '../layouts/AdminLayout';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useToast } from '../components/ui/ToastProvider';
import { useDialog } from '../components/ui/DialogProvider';
import {
  createBranch,
  deleteBranch,
  subscribeBranches,
  subscribeQueues,
  updateBranch,
} from '../services/businessService';
import type { Branch, Queue } from '../types/models';

export const BranchesPage: React.FC = () => {
  const { business } = useAuth();
  const { lang, t } = useI18n();
  const { toast } = useToast();
  const { confirmDialog } = useDialog();

  const [branches, setBranches] = useState<Branch[]>([]);
  const [queues, setQueues] = useState<Queue[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Branch | null>(null);

  const [name, setName] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!business?.id) return;
    const unsubB = subscribeBranches(business.id, setBranches);
    const unsubQ = subscribeQueues(business.id, setQueues);
    return () => {
      unsubB();
      unsubQ();
    };
  }, [business?.id]);

  const openAdd = () => {
    setEditing(null);
    setName('');
    setNameAr('');
    setCity('');
    setAddress('');
    setActive(true);
    setModalOpen(true);
  };

  const openEdit = (branch: Branch) => {
    setEditing(branch);
    setName(branch.name);
    setNameAr(branch.nameAr || '');
    setCity(branch.city || '');
    setAddress(branch.address || '');
    setActive(branch.active !== false);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business?.id || !name.trim() || saving) return;
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        nameAr: nameAr.trim(),
        city: city.trim(),
        address: address.trim(),
        active,
      };
      if (editing) {
        await updateBranch(business.id, editing.id, payload);
      } else {
        await createBranch(business.id, payload);
      }
      toast(t('savedSuccessfully'), 'success');
      setModalOpen(false);
    } catch (err) {
      console.error('Branch save failed:', err);
      toast(t('operationFailed'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (branch: Branch) => {
    if (!business?.id) return;
    const ok = await confirmDialog({
      title: t('deleteBranch'),
      message: t('confirmDeleteBranch'),
      confirmLabel: t('delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteBranch(business.id, branch.id);
      toast(t('deletedSuccessfully'), 'success');
    } catch (err) {
      console.error('Branch delete failed:', err);
      toast(t('operationFailed'), 'error');
    }
  };

  const filtered = branches.filter((b) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return `${b.name} ${b.nameAr || ''} ${b.city || ''}`.toLowerCase().includes(q);
  });

  return (
    <AdminLayout activeKey="branches">
      <div className="flex-between fade-in">
        <h1 style={{ fontSize: 22 }}>{t('branches')}</h1>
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

      <div>
        {filtered.length === 0 ? (
          <div className="empty-state">
            <span className="material-symbols-rounded empty-state__icon">storefront</span>
            <p className="empty-state__msg">{t('noData')}</p>
            {!searchTerm && <p className="empty-state__hint">{t('tapPlusFirstBranch')}</p>}
          </div>
        ) : (
          filtered.map((b) => {
            const qCount = queues.filter((q) => q.branchId === b.id).length;
            const bName = lang === 'ar' && b.nameAr ? b.nameAr : b.name;
            return (
              <div key={b.id} className="card list-card fade-in">
                <div className="list-card__avatar">
                  <span className="material-symbols-rounded">storefront</span>
                </div>
                <div className="list-card__body">
                  <div className="list-card__title">{bName}</div>
                  <div className="list-card__meta">
                    {b.city && (
                      <>
                        <span>{b.city}</span>
                        <span>·</span>
                      </>
                    )}
                    <span>
                      {qCount} {t('queues').toLowerCase()}
                    </span>
                  </div>
                </div>
                <div className="list-card__actions">
                  <span className={`badge badge--${b.active === false ? 'disabled' : 'open'}`}>
                    {t(b.active === false ? 'inactive' : 'active')}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => openEdit(b)}
                    aria-label={t('editBranch')}
                  >
                    <span className="material-symbols-rounded">edit</span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => handleDelete(b)}
                    aria-label={t('deleteBranch')}
                  >
                    <span className="material-symbols-rounded">delete</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      <button type="button" className="fab" onClick={openAdd} aria-label={t('newBranch')}>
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
            <h3 className="modal-title">{editing ? t('editBranch') : t('newBranch')}</h3>
            <form onSubmit={handleSave}>
              <div className="field">
                <label>{t('branchName')}</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  maxLength={100}
                />
              </div>
              <div className="field">
                <label>{t('branchNameAr')}</label>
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
                  <label>{t('city')}</label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    maxLength={80}
                  />
                </div>
                <div className="field">
                  <label>{t('address')}</label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    maxLength={200}
                  />
                </div>
              </div>

              <div className="field">
                <label>{t('branchStatus')}</label>
                <div className="segmented">
                  <button
                    type="button"
                    className={active ? 'is-active' : ''}
                    style={{ flex: 1 }}
                    onClick={() => setActive(true)}
                  >
                    {t('active')}
                  </button>
                  <button
                    type="button"
                    className={!active ? 'is-active' : ''}
                    style={{ flex: 1 }}
                    onClick={() => setActive(false)}
                  >
                    {t('inactive')}
                  </button>
                </div>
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
