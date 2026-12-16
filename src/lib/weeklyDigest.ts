/**
 * Weekly Newsletter Digest Builder for CISA Campus Work Tracker
 * Mirrors the Firestore shapes in `src/types.ts` (`Gathering`, `Rhythm`, `PrayerRecord`, `Contact`)
 * so it can run in the Vite app, Cloud Functions, or a Node/Playwright CLI script.
 */

import type { Contact, Gathering, PrayerRecord, Rhythm } from '../types';

export type NewsletterLang = 'en' | 'es';

export interface BilingualText {
  en: string;
  es: string;
}

export interface DigestEntry {
  dateLabel: BilingualText;
  text: BilingualText;
  attendanceCount?: number;
}

export interface PrayerBurdenItem {
  id: string;
  text: BilingualText;
}

export interface CoordinationHighlight {
  id: string;
  date: string; // yyyy-MM-dd
  summary: BilingualText;
  kind: 'update' | 'upcoming';
}

export interface WeeklyDigestInput {
  semester: 'Fall' | 'Spring';
  year: number;
  weekNumber: number;
  issueDate: string; // yyyy-MM-dd
  windowStart: string; // yyyy-MM-dd (inclusive, for Updates)
  windowEnd: string; // yyyy-MM-dd (inclusive, for Updates)
  upcomingEnd: string; // yyyy-MM-dd (inclusive, for Upcoming Events)
  gatherings: Gathering[];
  rhythms?: Rhythm[];
  prayers: PrayerRecord[];
  contacts?: Contact[];
  coordinationHighlights?: CoordinationHighlight[];
  heroPhoto?: {
    url: string;
    caption: BilingualText;
  };
  footer?: {
    meetingInfo: BilingualText;
    instagramHandle: string;
    signupUrl: string;
  };
}

export interface WeeklyDigest {
  meta: {
    semester: BilingualText;
    weekNumber: number;
    issueDate: string;
    formattedDate: BilingualText;
    title: string;
  };
  heroPhoto: {
    url: string;
    caption: BilingualText;
  };
  updates: DigestEntry[];
  upcomingEvents: DigestEntry[];
  prayerBurdens: PrayerBurdenItem[];
  footer: {
    meetingInfo: BilingualText;
    instagramHandle: string;
    signupUrl: string;
  };
}

const EN_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const EN_MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const ES_MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

const ES_MONTHS_SHORT = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
];

const EN_WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ES_WEEKDAYS_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

export function formatFullDate(iso: string): BilingualText {
  const dt = parseIsoDate(iso);
  const y = dt.getUTCFullYear();
  const m = dt.getUTCMonth();
  const d = dt.getUTCDate();
  return {
    en: `${EN_MONTHS[m]} ${d}, ${y}`,
    es: `${d} de ${ES_MONTHS[m]} de ${y}`,
  };
}

export function formatCompactDateWithWeekday(iso: string): BilingualText {
  const dt = parseIsoDate(iso);
  const m = dt.getUTCMonth();
  const d = dt.getUTCDate();
  const wd = dt.getUTCDay();
  return {
    en: `${EN_MONTHS_SHORT[m]} ${d} (${EN_WEEKDAYS_SHORT[wd]})`,
    es: `${d} ${ES_MONTHS_SHORT[m]} (${ES_WEEKDAYS_SHORT[wd]})`,
  };
}

export function anonymizePrayerText(raw: string, contactName?: string): string {
  let cleaned = raw.trim();
  if (contactName) {
    const parts = contactName.trim().split(/\s+/);
    if (parts.length > 1) {
      const first = parts[0];
      const fullRegex = new RegExp(contactName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      cleaned = cleaned.replace(fullRegex, first);
    }
  }
  cleaned = cleaned.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]');
  cleaned = cleaned.replace(/\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/g, '[phone]');
  return cleaned;
}

export function buildWeeklyDigest(input: WeeklyDigestInput): WeeklyDigest {
  const rhythmById = new Map<string, Rhythm>(
    (input.rhythms ?? []).map((r) => [r.id, r])
  );
  const contactById = new Map<string, Contact>(
    (input.contacts ?? []).map((c) => [c.id, c])
  );

  const activeGatherings = input.gatherings
    .filter((g) => !g.cancelled)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);

  const updates: DigestEntry[] = [];
  for (const g of activeGatherings) {
    if (g.date >= input.windowStart && g.date <= input.windowEnd) {
      const rhythm = g.rhythmId ? rhythmById.get(g.rhythmId) : undefined;
      const displayName = rhythm?.name || g.name;
      const location = g.location || rhythm?.location;
      const presentCount = g.attendance?.present?.length;
      const countSuffixEn =
        typeof presentCount === 'number' && presentCount > 0
          ? ` (${presentCount} attended)`
          : '';
      const countSuffixEs =
        typeof presentCount === 'number' && presentCount > 0
          ? ` (${presentCount} asistieron)`
          : '';
      const locSuffix = location ? ` at ${location}` : '';
      const locSuffixEs = location ? ` en ${location}` : '';

      updates.push({
        dateLabel: formatCompactDateWithWeekday(g.date),
        attendanceCount: presentCount,
        text: {
          en: `${displayName}${locSuffix}${countSuffixEn}.`,
          es: `${displayName}${locSuffixEs}${countSuffixEs}.`,
        },
      });
    }
  }

  for (const h of input.coordinationHighlights ?? []) {
    if (h.kind === 'update') {
      updates.push({
        dateLabel: formatCompactDateWithWeekday(h.date),
        text: h.summary,
      });
    }
  }

  const upcomingEvents: DigestEntry[] = [];
  for (const g of activeGatherings) {
    if (g.date > input.windowEnd && g.date <= input.upcomingEnd) {
      const rhythm = g.rhythmId ? rhythmById.get(g.rhythmId) : undefined;
      const displayName = rhythm?.name || g.name;
      const location = g.location || rhythm?.location;
      upcomingEvents.push({
        dateLabel: formatCompactDateWithWeekday(g.date),
        text: {
          en: location ? `${displayName} (${location})` : displayName,
          es: location ? `${displayName} (${location})` : displayName,
        },
      });
    }
  }

  for (const h of input.coordinationHighlights ?? []) {
    if (h.kind === 'upcoming') {
      upcomingEvents.push({
        dateLabel: formatCompactDateWithWeekday(h.date),
        text: h.summary,
      });
    }
  }

  const prayerBurdens: PrayerBurdenItem[] = input.prayers
    .filter((p) => p.status === 'pending' || p.status === 'ongoing')
    .filter((p) => p.teamPrayer !== false)
    .filter((p) => {
      const c = contactById.get(p.contactId);
      return !c || !c.prayerListRemoved;
    })
    .slice(0, 5)
    .map((p) => {
      const contact = contactById.get(p.contactId);
      const safeEn = anonymizePrayerText(p.burden, contact?.name);
      return {
        id: p.id,
        text: {
          en: safeEn,
          es: safeEn,
        },
      };
    });

  return {
    meta: {
      semester: {
        en: `${input.semester} ${input.year}`,
        es: `${input.semester === 'Fall' ? 'Otoño' : 'Primavera'} ${input.year}`,
      },
      weekNumber: input.weekNumber,
      issueDate: input.issueDate,
      formattedDate: formatFullDate(input.issueDate),
      title: 'Christian Students at SAC',
    },
    heroPhoto: input.heroPhoto ?? {
      url: '',
      caption: {
        en: 'Campus Fellowship at Santa Ana College',
        es: 'Comunión en Santa Ana College',
      },
    },
    updates,
    upcomingEvents,
    prayerBurdens,
    footer: input.footer ?? {
      meetingInfo: {
        en: 'Bible Study: Wed & Thu 1–2 PM · Library L 112-3',
        es: 'Estudio Bíblico: Mié y Jue 1–2 PM · Biblioteca L 112-3',
      },
      instagramHandle: '@christianstudentsatsac',
      signupUrl: 'https://cisa-campus-work-tracker.pages.dev/',
    },
  };
}
