import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { listBranches, listQueues } from '../services/businessService';
import { subscribePublicDisplay, syncPublicDisplay } from '../services/queueService';
import type { Branch, PublicDisplaySnapshot, Queue } from '../types/models';

export const PublicDisplayPage: React.FC = () => {
  const { firebaseUser, profile, business } = useAuth();
  const { lang, t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();

  const bizId = searchParams.get('biz') || business?.id || '';
  const queueId = searchParams.get('queue') || '';

  const [queues, setQueues] = useState<Queue[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [snapshot, setSnapshot] = useState<PublicDisplaySnapshot | null>(null);
  const [pulseKey, setPulseKey] = useState(0);
  const lastServingRef = useRef<string>('');

  useEffect(() => {
    if (!bizId || queueId || !firebaseUser) return;
    Promise.all([listQueues(bizId), listBranches(bizId)]).then(([qs, brs]) => {
      setQueues(qs.filter((q) => q.enabled !== false));
      setBranches(brs);
    });
  }, [bizId, queueId, firebaseUser]);

  useEffect(() => {
    if (!bizId || !queueId) return;

    if (profile?.role === 'admin' && profile.businessId === bizId) {
      syncPublicDisplay(bizId, queueId).catch(() => undefined);
    }

    return subscribePublicDisplay(bizId, queueId, (data) => {
      setSnapshot(data);
      const nextServing = data?.servingNumber || '—';
      if (lastServingRef.current !== nextServing) {
        lastServingRef.current = nextServing;
        setPulseKey((k) => k + 1);
      }
    });
  }, [bizId, queueId, profile?.role, profile?.businessId]);

  if (!bizId || !queueId) {
    const branchById = new Map(branches.map((b) => [b.id, b]));
    return (
      <div className="login-screen">
        <div className="login-card glass-card" style={{ maxWidth: 440 }}>
          <h1 className="login-card__title">{t('display')}</h1>
          <p className="login-card__subtitle">{t('chooseQueueForDisplay')}</p>

          {!firebaseUser || !bizId ? (
            <div style={{ marginTop: 12 }}>
              <Link to="/login" className="btn btn--primary btn--block">
                {t('signIn')}
              </Link>
            </div>
          ) : queues.length === 0 ? (
            <div className="empty-state">
              <span className="material-symbols-rounded empty-state__icon">tv</span>
              <p className="empty-state__msg">{t('noData')}</p>
            </div>
          ) : (
            <div className="step-list">
              {queues.map((q) => {
                const branch = branchById.get(q.branchId);
                return (
                  <div
                    key={q.id}
                    className="pick-card"
                    onClick={() => setSearchParams({ biz: bizId, queue: q.id })}
                  >
                    <div className="pick-card__icon">{q.prefix}</div>
                    <div>
                      <div className="pick-card__title">
                        {lang === 'ar' && q.nameAr ? q.nameAr : q.name}
                      </div>
                      <div className="pick-card__meta">
                        {branch
                          ? lang === 'ar' && branch.nameAr
                            ? branch.nameAr
                            : branch.name
                          : ''}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  const branchTitle =
    (lang === 'ar' && snapshot?.branchNameAr
      ? snapshot.branchNameAr
      : snapshot?.branchName) || '—';
  const queueTitle =
    (lang === 'ar' && snapshot?.queueNameAr ? snapshot.queueNameAr : snapshot?.queueName) || '—';
  const disabled = snapshot ? snapshot.enabled === false : false;
  const badgeStatus = disabled ? 'disabled' : snapshot?.status || 'open';

  return (
    <div className="display-screen">
      <div className="display-screen__header">
        <div>
          <div className="display-screen__branch">{branchTitle}</div>
          <div className="display-screen__queue">{queueTitle}</div>
        </div>
        <span className={`badge badge--${badgeStatus}`} style={{ fontSize: 13 }}>
          <span className="badge__dot" />
          {t(badgeStatus)}
        </span>
      </div>

      <div className="display-screen__body">
        <div className="display-serving-label">{t('nowServing')}</div>
        <div key={pulseKey} className="display-serving-number">
          {snapshot?.servingNumber || '—'}
        </div>

        {snapshot?.servingWindow && (
          <div className="display-next">
            <span>{t('window')}</span>
            <b>{snapshot.servingWindow}</b>
          </div>
        )}

        <div className="display-next">
          <span>{t('next')}</span>
          <b>{snapshot?.nextNumber || t('none')}</b>
        </div>
      </div>

      <div className="display-screen__footer">
        <span className="muted" style={{ fontSize: 12 }}>
          {t('appName')}
        </span>
      </div>
    </div>
  );
};
