import React from 'react';
import { Pin, PinOff } from 'lucide-react';
import { useLanguage } from '../LanguageProvider';
import {
  insightCompareLabel,
  insightDetailKind,
  insightKindLabel,
  insightSentence,
} from '../../lib/semesterReviewInsights';
import type { Insight } from '../../lib/semesterReviewSections';

// One insight as a card: the kind, what the numbers say, what it sets against
// what, and the two things the team does with it — read the rows behind it, or
// pin it into the section's notes, where it stays live until the review is
// frozen.

const SEE_KEYS = {
  meetings: 'semester_review.insight_see_meetings',
  people: 'semester_review.insight_see_people',
  contacts: 'semester_review.insight_see_contacts',
} as const;

const action =
  'h-8 px-3 rounded-[12px] border border-outline-variant text-[13px] font-medium text-on-surface hover:bg-surface-variant inline-flex items-center gap-1.5';

export default function InsightCard({
  insight,
  pinned,
  canPin = true,
  onShow,
  onPin,
  onUnpin,
}: {
  insight: Insight;
  /** Whether it is already pinned to its section's notes. */
  pinned: boolean;
  /** The students and YP sections have no notes of their own yet (#2146). */
  canPin?: boolean;
  onShow: () => void;
  onPin: () => void;
  onUnpin: () => void;
}) {
  const { t } = useLanguage();
  const sentence = insightSentence(insight, t);
  return (
    <article
      className="rounded-[16px] border border-outline-variant bg-background p-3 break-inside-avoid"
      data-testid={`semester-insight-${insight.id}`}
    >
      <p className="text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
        {insightKindLabel(insight, t)}
      </p>
      <p className="mt-1 text-sm text-on-surface">{sentence}</p>
      <p className="mt-0.5 text-xs text-on-surface-variant">{insightCompareLabel(insight, t)}</p>
      <div className="mt-2 flex flex-wrap gap-2 print:hidden">
        <button type="button" onClick={onShow} className={action}>
          {t(SEE_KEYS[insightDetailKind(insight)])}
        </button>
        {canPin &&
          (pinned ? (
            <button type="button" onClick={onUnpin} aria-pressed aria-label={`${t('semester_review.insight_unpin')}: ${sentence}`} className={action}>
              <PinOff className="w-3.5 h-3.5" aria-hidden="true" />
              {t('semester_review.insight_unpin')}
            </button>
          ) : (
            <button type="button" onClick={onPin} aria-label={`${t('semester_review.insight_pin')}: ${sentence}`} className={action}>
              <Pin className="w-3.5 h-3.5" aria-hidden="true" />
              {t('semester_review.insight_pin')}
            </button>
          ))}
      </div>
    </article>
  );
}
