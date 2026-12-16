import React, { useMemo, useState } from 'react';
import { ExternalLink, Plus } from 'lucide-react';
import { db, rtdb } from '../../lib/firebase';
import { todayISO } from '../../lib/board';
import { useLanguage } from '../LanguageProvider';
import {
  deleteReviewMeeting,
  MEETING_NOTES_MAX,
  MEETING_SOURCE_MAX,
  MEETING_TITLE_MAX,
  saveReviewMeeting,
  type ReviewMeeting,
} from '../../lib/data/semesterReview';
import { liveUserFor, reviewLiveDocId, useLiveReviewDoc } from '../../lib/reviewCollab';
import { setFragmentMarkdown } from '../../lib/liveMarkdown';
import SectionNotesEditor from './SectionNotesEditor';
import NotesMarkdown from './NotesMarkdown';
import LiveBadge from './LiveBadge';

// One meeting's notes inside the review (Google Meet / Gemini, pasted or
// written), shown in its own pane of the "Meeting notes" rail group. The notes
// are the same rich-text editor the team sections use; the title, date and
// source link save when they change, each on its own. Meeting mode reads it
// as text. A meeting is not a section of the review: it is left out of the
// written count and out of the Board page a review freezes into.
//
// The notes box is co-edited live (see lib/reviewCollab): teammates typing in
// it at once see each other's words, and every one of them is kept.

type By = { uid: string; name: string | null } | null;

const FIELD =
  'h-9 w-full rounded-[10px] border border-outline-variant bg-background px-3 text-sm text-on-surface outline-none focus:border-primary';

/** The live doc's fragment the notes editor binds to. */
const NOTES_FIELD = 'notes';

/** Only a web link is opened from the page. */
const isWebLink = (url: string) => /^https?:\/\//i.test(url);

export default function MeetingNotes({
  termId,
  meeting,
  by,
  onDeleted,
  presenting = false,
  active = true,
}: {
  termId: string;
  meeting: ReviewMeeting;
  by: By;
  /** The meeting is gone; the page moves off its pane. */
  onDeleted: () => void;
  presenting?: boolean;
  /** Whether this meeting's pane is the one on screen, for presence (#2278). */
  active?: boolean;
}) {
  const { t } = useLanguage();
  const [failed, setFailed] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const live = useLiveReviewDoc({
    rtdb,
    docId: by && !presenting ? reviewLiveDocId(termId, 'meeting', meeting.id) : null,
    seed: (doc) => setFragmentMarkdown(doc, NOTES_FIELD, meeting.notes),
    reseed: (doc) => setFragmentMarkdown(doc, NOTES_FIELD, meeting.notes),
    externalEditAt: meeting.externalEditAt,
    storedEmpty: !meeting.notes.trim(),
    me: by,
    active,
  });
  const byUid = by?.uid;
  const byName = by?.name ?? null;
  const liveUser = useMemo(() => (byUid ? liveUserFor({ uid: byUid, name: byName }) : null), [byUid, byName]);

  const save = async (patch: Partial<Pick<ReviewMeeting, 'title' | 'date' | 'notes' | 'sourceUrl'>>) => {
    if (!by) throw new Error('not signed in');
    try {
      await saveReviewMeeting(db, termId, meeting.id, patch, by);
      setFailed(false);
    } catch (e) {
      setFailed(true);
      throw e;
    }
  };
  const saveField = (patch: Parameters<typeof save>[0]) => void save(patch).catch(() => undefined);

  const title = meeting.title || t('semester_review.meeting_untitled');

  if (presenting) {
    return (
      <section className="mb-8" data-testid={`semester-meeting-${meeting.id}`}>
        <h2 className="mb-1 text-xl font-semibold text-on-surface">{title}</h2>
        <p className="mb-3 text-sm text-on-surface-variant">
          {meeting.date}
          {isWebLink(meeting.sourceUrl) && (
            <>
              {' · '}
              <a href={meeting.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline font-medium text-on-surface">
                {t('semester_review.meeting_source')}
              </a>
            </>
          )}
        </p>
        <div
          className="bdoc-prose-viewer rounded-[14px] border border-outline-variant bg-background px-3 py-2"
          data-testid={`semester-meeting-notes-${meeting.id}`}
        >
          {meeting.notes.trim() ? (
            <NotesMarkdown markdown={meeting.notes} />
          ) : (
            <p className="text-on-surface-variant">{t('semester_review.meeting_notes_none')}</p>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="mb-8" data-testid={`semester-meeting-${meeting.id}`}>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-xl font-semibold text-on-surface">{title}</h2>
        <LiveBadge state={live.state} awareness={live.awareness} meUid={byUid} testId={`semester-meeting-live-${meeting.id}`} />
      </div>
      <div className="mb-3 grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] print:hidden">
        {/* Keyed by the saved value, so a teammate's change shows here and the
            box shows what was saved once its own save lands. */}
        <label className="block text-[13px] font-medium text-on-surface-variant">
          {t('semester_review.meeting_title')}
          <input
            key={`title:${meeting.title}`}
            type="text"
            defaultValue={meeting.title}
            maxLength={MEETING_TITLE_MAX}
            onBlur={(e) => {
              const next = e.target.value.trim();
              if (!next || next === meeting.title) {
                e.target.value = meeting.title;
                return;
              }
              saveField({ title: next });
            }}
            className={`${FIELD} mt-1 font-normal`}
          />
        </label>
        <label className="block text-[13px] font-medium text-on-surface-variant">
          {t('semester_review.meeting_date')}
          <input
            key={`date:${meeting.date}`}
            type="date"
            defaultValue={meeting.date}
            onChange={(e) => {
              if (e.target.value && e.target.value !== meeting.date) saveField({ date: e.target.value });
            }}
            className={`${FIELD} mt-1 font-normal`}
          />
        </label>
        <div className="sm:col-span-2">
          <label htmlFor={`semester-meeting-source-${meeting.id}`} className="block text-[13px] font-medium text-on-surface-variant">
            {t('semester_review.meeting_source')}
          </label>
          <div className="mt-1 flex items-center gap-2">
            <input
              id={`semester-meeting-source-${meeting.id}`}
              key={`source:${meeting.sourceUrl}`}
              type="url"
              defaultValue={meeting.sourceUrl}
              maxLength={MEETING_SOURCE_MAX}
              placeholder={t('semester_review.meeting_source_placeholder')}
              onBlur={(e) => {
                const next = e.target.value.trim();
                if (next !== meeting.sourceUrl) saveField({ sourceUrl: next });
              }}
              className={FIELD}
            />
            {isWebLink(meeting.sourceUrl) && (
              <a
                href={meeting.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-[10px] px-3 text-[13px] font-medium text-primary hover:bg-surface-variant"
              >
                {t('semester_review.meeting_open_source')}
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
          </div>
        </div>
      </div>
      {live.state === 'connecting' ? (
        <div
          className="bdoc-prose-viewer rounded-[14px] border border-outline-variant bg-background px-3 py-2"
          data-testid={`semester-meeting-editor-${meeting.id}`}
        >
          <NotesMarkdown markdown={meeting.notes} />
        </div>
      ) : (
        <SectionNotesEditor
          key={live.doc ? 'live' : 'single'}
          collab={live.doc ? { doc: live.doc, field: NOTES_FIELD, awareness: live.awareness, user: liveUser } : undefined}
          value={meeting.notes}
          onSave={(md) => save({ notes: md })}
          max={MEETING_NOTES_MAX}
          label={title}
          placeholder={t('semester_review.meeting_placeholder')}
          testId={`semester-meeting-editor-${meeting.id}`}
        />
      )}
      {failed && (
        <p className="mt-2 text-sm text-error" role="alert">
          {t('semester_review.meeting_save_failed')}
        </p>
      )}
      <div className="mt-4 print:hidden">
        {confirmDelete ? (
          <div
            className="flex flex-wrap items-center gap-2 rounded-[12px] bg-surface-variant px-3 py-2"
            role="alertdialog"
            aria-label={t('semester_review.meeting_delete')}
          >
            <p className="min-w-[180px] flex-1 text-[13px] text-on-surface">
              {t('semester_review.meeting_delete_confirm').split('{title}').join(title)}
            </p>
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="h-7 rounded-full px-3 text-xs font-medium text-on-surface-variant hover:bg-on-surface/[0.08]"
            >
              {t('semester_review.cancel')}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmDelete(false);
                deleteReviewMeeting(db, termId, meeting.id).then(onDeleted, () => setFailed(true));
              }}
              className="h-7 rounded-full bg-primary px-3 text-xs font-medium text-on-primary hover:opacity-90"
            >
              {t('semester_review.meeting_delete_yes')}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="h-8 rounded-full px-3 text-[13px] font-medium text-error hover:bg-error/[0.08]"
          >
            {t('semester_review.meeting_delete')}
          </button>
        )}
      </div>
    </section>
  );
}

/** The rail's last item: a button that opens a small form for a new meeting's
 *  title and date (today to start), then hands them to the page, which opens the
 *  meeting it makes. */
export function AddMeeting({ onAdd }: { onAdd: (meeting: { title: string; date: string }) => Promise<void> }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [state, setState] = useState<'idle' | 'working' | 'failed'>('idle');

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setTitle('');
          setDate(todayISO());
          setState('idle');
          setOpen(true);
        }}
        className="flex w-full shrink-0 items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-sm text-on-surface-variant transition-colors hover:bg-surface-variant hover:text-on-surface"
      >
        <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{t('semester_review.add_meeting')}</span>
      </button>
    );
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !date) return;
    setState('working');
    onAdd({ title: title.trim(), date }).then(
      () => setOpen(false),
      () => setState('failed'),
    );
  };

  return (
    <form onSubmit={submit} className="flex min-w-[220px] flex-col gap-1.5 rounded-[10px] bg-surface-variant p-2">
      <label className="text-[12px] font-medium text-on-surface-variant">
        {t('semester_review.meeting_title')}
        <input
          type="text"
          autoFocus
          value={title}
          maxLength={MEETING_TITLE_MAX}
          placeholder={t('semester_review.meeting_title_placeholder')}
          onChange={(e) => setTitle(e.target.value)}
          className={`${FIELD} mt-0.5 h-8 font-normal`}
        />
      </label>
      <label className="text-[12px] font-medium text-on-surface-variant">
        {t('semester_review.meeting_date')}
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className={`${FIELD} mt-0.5 h-8 font-normal`}
        />
      </label>
      {state === 'failed' && (
        <p className="text-[12px] text-error" role="alert">
          {t('semester_review.meeting_add_failed')}
        </p>
      )}
      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="h-7 rounded-full px-3 text-xs font-medium text-on-surface-variant hover:bg-on-surface/[0.08]"
        >
          {t('semester_review.cancel')}
        </button>
        <button
          type="submit"
          disabled={!title.trim() || !date || state === 'working'}
          className="h-7 rounded-full bg-primary px-3 text-xs font-medium text-on-primary hover:opacity-90 disabled:opacity-40"
        >
          {t('semester_review.meeting_add_yes')}
        </button>
      </div>
    </form>
  );
}
