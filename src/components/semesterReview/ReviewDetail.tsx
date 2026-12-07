import React from 'react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../LanguageProvider';
import { PopupFrame } from '../ui/PopupFrame';
import type { BibleStudyMeeting, ContactItem, ContactKind, PersonRef } from '../../lib/semesterReview';

// The detail behind a number or a bar on the semester review: who it counts,
// or which contacts and meetings it adds up.

/** A person in a stat's list: their step and a line on their contact, under
 *  who serves them, when the page knows. */
export interface DetailPerson extends PersonRef {
  stage?: string;
  line?: string;
  group?: string;
}

/** The number a stat's list opens with, and how it compares with last term. */
export interface DetailSummary {
  value: number | string;
  note: string;
  delta?: string;
}

export type ReviewDetailContent =
  | { kind: 'people'; title: string; subtitle?: string; people: DetailPerson[]; summary?: DetailSummary }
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

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');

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
    // Grouped under who serves them when the page says; one list otherwise.
    const groups: { name: string; people: DetailPerson[] }[] = [];
    for (const person of detail.people) {
      const name = person.group ?? '';
      let group = groups.find((g) => g.name === name);
      if (!group) {
        group = { name, people: [] };
        groups.push(group);
      }
      group.people.push(person);
    }
    body = (
      <div className="space-y-5">
        {detail.summary && (
          <div className="rounded-[20px] bg-surface-variant p-4" data-testid="semester-detail-summary">
            <div className="flex items-baseline gap-2">
              <span className="font-serif text-3xl font-semibold text-on-surface tabular-nums">{detail.summary.value}</span>
              <span className="text-sm text-on-surface-variant">{detail.summary.note}</span>
            </div>
            {detail.summary.delta && <div className="text-xs text-on-surface-variant mt-1">{detail.summary.delta}</div>}
          </div>
        )}
        {detail.people.length === 0 && <p className="text-sm text-on-surface-variant">{t('semester_review.detail_none')}</p>}
        {groups.map((group) => (
          <div key={group.name || 'all'}>
            {group.name && (
              <h3 className="flex items-baseline justify-between text-xs font-semibold text-on-surface-variant mb-1">
                <span>{group.name}</span>
                <span className="font-normal">{fill(t('semester_review.detail_people'), { n: group.people.length })}</span>
              </h3>
            )}
            <ul className="space-y-1">
              {group.people.map((person) => (
                <li key={person.id} className="flex items-center gap-3 rounded-[14px] px-2 py-2 hover:bg-surface-variant transition-colors">
                  <span
                    className="w-8 h-8 shrink-0 rounded-full bg-surface-variant text-on-surface text-[11px] font-semibold flex items-center justify-center"
                    aria-hidden
                  >
                    {initials(person.name)}
                  </span>
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="flex flex-wrap items-center gap-x-2">
                      <PersonName person={person} />
                      {person.stage && (
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full border border-outline-variant text-on-surface-variant">
                          {person.stage}
                        </span>
                      )}
                    </span>
                    {person.line && <span className="block text-xs text-on-surface-variant">{person.line}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    );
  } else if (detail.kind === 'contacts') {
    count = fill(t('semester_review.detail_contacts'), { n: detail.items.length });
    body = (
      <ul className="space-y-1">
        {detail.items.map((item) => (
          <li key={item.id} className="rounded-[14px] px-2 py-2 text-sm grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 hover:bg-surface-variant transition-colors">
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
          <div key={meeting.date} className="rounded-[20px] bg-surface-variant p-4">
            <h3 className="text-sm font-semibold text-on-surface">
              {fill(t('semester_review.detail_meeting'), { date: dayLabel(meeting.date, language) })}
              <span className="font-normal text-on-surface-variant">
                {' · '}
                {fill(t('semester_review.detail_present'), { n: meeting.present.length })}
              </span>
            </h3>
            <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm">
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
    (detail.kind === 'people' && detail.people.length === 0 && !detail.summary) ||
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
