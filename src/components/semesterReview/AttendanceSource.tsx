import React, { useState } from 'react';
import { useLanguage } from '../LanguageProvider';
import type { ReviewSettings } from '../../lib/data/semesterReview';

// Where the review's Bible study attendance comes from: the team's Attendance
// sheet, its source of truth, read with the person's own Google access; or,
// until it is read, the tracker's own gatherings.

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), text);

export type SheetState =
  | { status: 'idle' }
  | { status: 'reading' }
  | { status: 'read'; at: Date; unmatched: string[] }
  | { status: 'failed'; reason: string };

export default function AttendanceSource({
  settings,
  state,
  onRead,
  onSave,
}: {
  settings: ReviewSettings | null;
  state: SheetState;
  onRead: () => void;
  onSave: (settings: ReviewSettings) => Promise<void>;
}) {
  const { t, language } = useLanguage();
  const [editing, setEditing] = useState(false);
  const [link, setLink] = useState('');
  const [tab, setTab] = useState('');
  const [saving, setSaving] = useState(false);

  const configured = Boolean(settings?.attendanceSheet);
  const startEditing = () => {
    setLink(settings?.attendanceSheet ?? '');
    setTab(settings?.attendanceTab ?? '');
    setEditing(true);
  };

  const button =
    'h-9 px-4 rounded-[14px] border border-outline-variant text-sm font-medium text-on-surface hover:bg-surface-variant transition-colors disabled:opacity-40';

  return (
    <div className="mb-6 rounded-[14px] border border-outline-variant p-4 print:hidden" data-testid="attendance-source">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-on-surface flex-1 min-w-[220px]">
          {state.status === 'read'
            ? fill(t('semester_review.attendance_from_sheet'), {
                time: state.at.toLocaleTimeString(language, { hour: 'numeric', minute: '2-digit' }),
              })
            : configured
              ? t('semester_review.attendance_from_tracker')
              : `${t('semester_review.attendance_from_tracker')} ${t('semester_review.attendance_needed')}`}
        </p>
        {configured && (
          <button type="button" className={button} onClick={onRead} disabled={state.status === 'reading'}>
            {state.status === 'reading'
              ? t('semester_review.attendance_reading')
              : state.status === 'read'
                ? t('semester_review.attendance_reread')
                : t('semester_review.attendance_read')}
          </button>
        )}
        {!editing && (
          <button
            type="button"
            className="text-sm font-medium text-on-surface-variant underline hover:text-on-surface"
            onClick={startEditing}
          >
            {configured ? t('semester_review.attendance_change') : t('semester_review.attendance_set')}
          </button>
        )}
      </div>
      {state.status === 'failed' && (
        <p className="text-sm text-error mt-2" role="alert">
          {fill(t('semester_review.attendance_failed'), { reason: state.reason })}
        </p>
      )}
      {state.status === 'read' && state.unmatched.length > 0 && (
        <p className="text-xs text-on-surface-variant mt-2">
          {fill(t('semester_review.attendance_unmatched'), {
            n: state.unmatched.length,
            names: state.unmatched.join(', '),
          })}
        </p>
      )}
      {editing && (
        <form
          className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            try {
              await onSave({ attendanceSheet: link, attendanceTab: tab });
              setEditing(false);
            } finally {
              setSaving(false);
            }
          }}
        >
          <label className="block">
            <span className="text-xs font-medium text-on-surface-variant">{t('semester_review.attendance_link')}</span>
            <input
              value={link}
              onChange={(e) => setLink(e.target.value)}
              maxLength={512}
              className="mt-1 w-full h-10 rounded-[10px] border border-outline-variant bg-background px-3 text-sm text-on-surface"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-on-surface-variant">{t('semester_review.attendance_tab')}</span>
            <input
              value={tab}
              onChange={(e) => setTab(e.target.value)}
              maxLength={100}
              className="mt-1 w-full h-10 rounded-[10px] border border-outline-variant bg-background px-3 text-sm text-on-surface"
            />
          </label>
          <div className="flex gap-2">
            <button type="button" className={button} onClick={() => setEditing(false)}>
              {t('semester_review.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || !link.trim()}
              className="h-9 px-4 rounded-[14px] bg-primary text-on-primary text-sm font-medium hover:opacity-90 disabled:opacity-40"
            >
              {t('semester_review.attendance_save')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
