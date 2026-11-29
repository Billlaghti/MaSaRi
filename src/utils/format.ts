import type { Lang } from '../i18n/translations';

export function uid(prefix = 'id'): string {
  const randomPart = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now().toString(36)}${randomPart}`;
}

export function formatMinutesAgo(ts: number, lang: Lang, minutesLabel: string): string {
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (mins <= 1) return lang === 'ar' ? 'الآن' : 'just now';
  return `${mins} ${minutesLabel}`;
}

export function estimateWaitMinutes(position: number, avgServiceMin: number): number {
  return Math.max(1, position * (avgServiceMin || 5));
}

export function formatDateTime(ts: number, lang: Lang): string {
  return new Date(ts).toLocaleString(lang === 'ar' ? 'ar-SA' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
