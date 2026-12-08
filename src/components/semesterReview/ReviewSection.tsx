import React from 'react';
import { db } from '../../lib/firebase';
import { useLanguage } from '../LanguageProvider';
import { saveReviewSection } from '../../lib/data/semesterReview';
import { termId, termLabel, type Term } from '../../lib/semesterReview';
import type { MeetingArea, SectionFacts, SectionKey } from '../../lib/semesterReviewSections';
import type { ReviewDetailContent } from './ReviewDetail';
import SectionNotesEditor from './SectionNotesEditor';

// One section of the review doc after the students: the numbers the app already
// knows for it, the term before's notes to read against, and one rich-text box
// the team writes in together. The Board page a review freezes into is written
// from the same numbers and notes.

type By = { uid: string; name: string | null } | null;

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), text);

export default function ReviewSection({
  sectionKey,
  term,
  lastTerm,
  facts,
  notes,
  lastNotes,
  by,
  onShow,
}: {
  sectionKey: SectionKey;
  term: Term;
  lastTerm: Term;
  facts: SectionFacts;
  notes: string | undefined;
  lastNotes: string | undefined;
  by: By;
  onShow: (detail: ReviewDetailContent) => void;
}) {
  const { t, language } = useLanguage();
  const title = t(`semester_review.section_${sectionKey}`);

  const weekday = (day: number) =>
    new Date(Date.UTC(2026, 0, 4 + day)).toLocaleDateString(language, { weekday: 'short', timeZone: 'UTC' });
  const rowButton =
    'w-full text-left rounded-[12px] px-3 py-2 text-sm text-on-surface hover:bg-on-surface/[0.06] transition-colors';

  const meetingRows = (area: MeetingArea) => {
    const list = facts.meetings.filter((m) => m.area === area);
    if (!list.length) return <p className="text-sm text-on-surface-variant px-3">{t('semester_review.no_meetings')}</p>;
    return list.map((m) => (
      <button
        key={m.name}
        type="button"
        className={rowButton}
        onClick={() => onShow({ kind: 'meetings', title: m.name, subtitle: termLabel(term), meetings: m.meetings })}
      >
        {fill(t('semester_review.meeting_line'), {
          name: m.name,
          n: m.meetings.length,
          people: m.attendees,
          avg: m.averagePerMeeting ?? 0,
        })}
      </button>
    ));
  };

  let known: React.ReactNode = null;
  if (sectionKey === 'coordination') {
    known = facts.schedule.length ? (
      <ul className="text-sm text-on-surface px-3 space-y-1">
        {facts.schedule.map((item) => (
          <li key={item.id}>
            <span className="font-medium">{item.name}</span>
            <span className="text-on-surface-variant">
              {' · '}
              {item.monthly ? t('semester_review.monthly') : item.days.map(weekday).join(', ')}
              {item.location ? ` · ${item.location}` : ''}
            </span>
          </li>
        ))}
      </ul>
    ) : (
      <p className="text-sm text-on-surface-variant px-3">{t('semester_review.no_rhythms')}</p>
    );
  } else if (sectionKey === 'campus') {
    known = meetingRows('campus');
  } else if (sectionKey === 'churchLife') {
    known = (
      <>
        {meetingRows('churchLife')}
        <button
          type="button"
          className={rowButton}
          onClick={() =>
            onShow({ kind: 'people', title: t('semester_review.church_students'), subtitle: termLabel(term), people: facts.churchStudents })
          }
        >
          {fill(t('semester_review.church_students_row'), { n: facts.churchStudents.length })}
        </button>
      </>
    );
  } else if (sectionKey === 'trainees') {
    known = facts.trainees.some((r) => r.contacts) ? (
      facts.trainees.map((r) => (
        <button
          key={r.uid}
          type="button"
          className={rowButton}
          onClick={() => onShow({ kind: 'contacts', title: r.name, subtitle: termLabel(term), items: r.items })}
        >
          {fill(t('semester_review.trainee_line'), { name: r.name, n: r.contacts, people: r.people, students: r.students })}
        </button>
      ))
    ) : (
      <p className="text-sm text-on-surface-variant px-3">{t('semester_review.no_trainee_contacts')}</p>
    );
  } else if (sectionKey === 'community') {
    known = facts.community.length ? (
      <button
        type="button"
        className={rowButton}
        onClick={() => onShow({ kind: 'contacts', title, subtitle: termLabel(term), items: facts.communityItems })}
      >
        {fill(t('semester_review.community_row'), { n: facts.community.length })}
        <span className="block text-xs text-on-surface-variant">
          {facts.community
            .slice(0, 8)
            .map((r) => `${r.name} (${r.contacts})`)
            .join(', ')}
        </span>
      </button>
    ) : (
      <p className="text-sm text-on-surface-variant px-3">{t('semester_review.no_community')}</p>
    );
  }

  const last = lastNotes?.trim();
  const save = (markdown: string) =>
    by ? saveReviewSection(db, termId(term), sectionKey, markdown, by) : Promise.resolve();
  const [seedState, setSeedState] = React.useState<'idle' | 'failed'>('idle');
  const startFromLast = async () => {
    if (!last) return;
    setSeedState('idle');
    try {
      await save(last);
    } catch {
      setSeedState('failed');
    }
  };

  return (
    <section
      className="rounded-3xl bg-surface-variant p-4 sm:p-5 break-inside-avoid"
      data-testid={`semester-section-${sectionKey}`}
      aria-labelledby={`semester-section-${sectionKey}`}
    >
      <h2 id={`semester-section-${sectionKey}`} className="text-xl font-semibold text-on-surface mb-2">
        {title}
      </h2>
      {known && <div className="-mx-1 mb-3 space-y-0.5">{known}</div>}

      {last && (
        <details className="mb-3 rounded-[14px] bg-background px-3 py-2 text-[13px] print:hidden" data-testid={`semester-last-${sectionKey}`}>
          <summary className="cursor-pointer text-on-surface-variant">
            {fill(t('semester_review.section_last'), { term: termLabel(lastTerm) })}
          </summary>
          <p className="whitespace-pre-line text-on-surface mt-1">{last}</p>
        </details>
      )}

      <span className="block text-xs font-medium text-on-surface-variant mb-1">{t('semester_review.section_notes')}</span>
      <SectionNotesEditor
        value={notes ?? ''}
        onSave={save}
        label={title}
        placeholder={t('semester_review.section_placeholder')}
        testId={`semester-editor-${sectionKey}`}
      />
      {!notes?.trim() && last && (
        <div className="mt-2 flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={startFromLast}
            className="h-8 px-3 rounded-[12px] border border-outline-variant text-[13px] font-medium text-on-surface hover:bg-surface-variant"
          >
            {fill(t('semester_review.section_start_from_last'), { term: termLabel(lastTerm) })}
          </button>
          {seedState === 'failed' && (
            <p className="text-[11px] text-error" role="alert">
              {t('semester_review.save_failed')}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
