import React from 'react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../LanguageProvider';
import { PopupFrame } from '../ui/PopupFrame';
import type { BibleStudyMeeting, ContactItem, ContactKind, PersonRef } from '../../lib/semesterReview';

// The detail behind a number or a bar on the semester review: who it counts,
// or which contacts and meetings it adds up.

export type ReviewDetailContent =
  | { kind: 'people'; title: string; subtitle?: string; people: PersonRef[] }
  | { kind: 'contacts'; title: string; subtitle?: string; items: ContactItem[] }
  | { kind: 'meetings'; title: string; subtitle?: string; meetings: BibleStudyMeeting[] };

export const KIND_KEY: Record<ContactKind, string> = {
  inPerson: 'semester_review.kind_in_person',
  messages: 'semester_review.kind_messages',
  calls: 'semester_review.kind_calls',
  other: 'semester_review.kind_other',
};

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), text);

const dayLabel = (day: string, language: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(language, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

function PersonName({ person }: { person: PersonRef }) {
  if (person.id.startsWith('sheet:') || !person.id) {
    return <span className="text-on-surface">{person.name}</span>;
  }
  return (
    <Link to={`/people/${person.id}`} className="text-on-surface font-medium hover:underline">
      {person.name}
    </Link>
  );
}

export default function ReviewDetail({
  detail,
  onClose,
}: {
  detail: ReviewDetailContent | null;
  onClose: () => void;
}) {
  const { t, language } = useLanguage();
  if (!detail) return null;

  let body: React.ReactNode;
  let count: string;
  if (detail.kind === 'people') {
    count = fill(t('semester_review.detail_people'), { n: detail.people.length });
    body = (
      <ul className="divide-y divide-outline-variant">
        {detail.people.map((person) => (
          <li key={person.id} className="py-2 text-sm">
            <PersonName person={person} />
          </li>
        ))}
      </ul>
    );
  } else if (detail.kind === 'contacts') {
    count = fill(t('semester_review.detail_contacts'), { n: detail.items.length });
    body = (
      <ul className="divide-y divide-outline-variant">
        {detail.items.map((item) => (
          <li key={item.id} className="py-2 text-sm grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3">
            <span className="text-on-surface-variant tabular-nums">{dayLabel(item.day, language)}</span>
            <span className="min-w-0">
              <PersonName person={{ id: item.contactId, name: item.name || item.contactId }} />
              <span className="block text-xs text-on-surface-variant">
                {t(KIND_KEY[item.kind])}
                {item.type ? ` · ${item.type}` : ''}
                {item.by ? ` · ${fill(t('semester_review.detail_by'), { name: item.by })}` : ''}
              </span>
            </span>
          </li>
        ))}
      </ul>
    );
  } else {
    count = fill(t('semester_review.detail_people'), {
      n: new Set(detail.meetings.flatMap((m) => m.present.map((p) => p.id))).size,
    });
    body = (
      <div className="space-y-4">
        {detail.meetings.map((meeting) => (
          <div key={meeting.date}>
            <h3 className="text-sm font-semibold text-on-surface">
              {fill(t('semester_review.detail_meeting'), { date: dayLabel(meeting.date, language) })}
              <span className="font-normal text-on-surface-variant">
                {' · '}
                {fill(t('semester_review.detail_present'), { n: meeting.present.length })}
              </span>
            </h3>
            <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm">
              {meeting.present.map((person) => (
                <li key={person.id}>
                  <PersonName person={person} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    );
  }

  const empty =
    (detail.kind === 'people' && detail.people.length === 0) ||
    (detail.kind === 'contacts' && detail.items.length === 0) ||
    (detail.kind === 'meetings' && detail.meetings.length === 0);

  return (
    <PopupFrame
      open
      onClose={onClose}
      placement="side"
      title={detail.title}
      subtitle={[detail.subtitle, count].filter(Boolean).join(' · ')}
    >
      <div className="px-7 py-5" data-testid="semester-detail">
        {empty ? <p className="text-sm text-on-surface-variant">{t('semester_review.detail_none')}</p> : body}
      </div>
    </PopupFrame>
  );
}
