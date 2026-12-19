import { describe, expect, it } from 'vitest';
import {
  anonymizePrayerText,
  buildWeeklyDigest,
  formatCompactDateWithWeekday,
  formatFullDate,
} from '../lib/weeklyDigest';
import { renderNewsletterHtml } from '../lib/newsletterTemplate';

describe('weeklyDigest', () => {
  it('formats EN and ES dates without ordinal or weekday typos', () => {
    const full = formatFullDate('2025-11-30');
    expect(full.en).toBe('November 30, 2025');
    expect(full.es).toBe('30 de noviembre de 2025');

    const tue = formatCompactDateWithWeekday('2025-12-02');
    expect(tue.en).toBe('Dec 2 (Tue)');
    expect(tue.es).toBe('2 dic (Mar)');
  });

  it('anonymizes contact last names, emails, and phone numbers in prayers', () => {
    const safe = anonymizePrayerText(
      'Pray for Maria Rodriguez (maria@sac.edu, 714-555-0192) during finals.',
      'Maria Rodriguez'
    );
    expect(safe).toBe('Pray for Maria ([email], [phone]) during finals.');
  });

  it('excludes cancelled gatherings and removed prayer contacts', () => {
    const digest = buildWeeklyDigest({
      semester: 'Fall',
      year: 2026,
      weekNumber: 16,
      issueDate: '2026-12-16',
      windowStart: '2026-12-07',
      windowEnd: '2026-12-16',
      upcomingEnd: '2026-12-31',
      rhythms: [
        {
          id: 'r1',
          name: 'Bible Study',
          cadence: { type: 'weekly', days: [3, 4] },
          location: 'Library L 112-3',
          roster: [],
          termStart: '2026-08-24',
          termEnd: '2026-12-16',
          createdAt: '2026-08-20T00:00:00Z',
          createdById: 'u1',
        },
      ],
      gatherings: [
        {
          id: 'g1',
          name: 'Bible Study',
          rhythmId: 'r1',
          date: '2026-12-09',
          order: 1,
          createdAt: '2026-12-01T00:00:00Z',
          attendance: { present: ['c1', 'c2', 'c3'], absent: [] },
        },
        {
          id: 'g2',
          name: 'Cancelled Event',
          date: '2026-12-18',
          order: 2,
          cancelled: true,
          createdAt: '2026-12-01T00:00:00Z',
        },
        {
          id: 'g3',
          name: 'December Training',
          date: '2026-12-21',
          order: 3,
          location: 'Anaheim',
          createdAt: '2026-12-01T00:00:00Z',
        },
      ],
      contacts: [
        {
          id: 'c1',
          name: 'Mateo Lopez',
          location: 'SAC',
          email: 'm@example.com',
          phone: '',
          stage: 'Connected',
          lastSeen: '2026-12-09',
          initials: 'ML',
        },
        {
          id: 'c2',
          name: 'Hidden Contact',
          location: 'SAC',
          email: 'h@example.com',
          phone: '',
          stage: 'Connected',
          lastSeen: '2026-12-09',
          initials: 'HC',
          prayerListRemoved: { at: '2026-12-10T00:00:00Z', by: 'u1' },
        },
      ],
      prayers: [
        {
          id: 'p1',
          contactId: 'c1',
          date: '2026-12-09',
          burden: 'Mateo Lopez would finish finals in peace.',
          status: 'ongoing',
          updatedAt: '2026-12-09T00:00:00Z',
        },
        {
          id: 'p2',
          contactId: 'c2',
          date: '2026-12-09',
          burden: 'Should be excluded because contact was removed.',
          status: 'pending',
          updatedAt: '2026-12-09T00:00:00Z',
        },
      ],
    });

    expect(digest.updates).toHaveLength(1);
    expect(digest.updates[0].text.en).toContain('3 attended');
    expect(digest.upcomingEvents).toHaveLength(1);
    expect(digest.upcomingEvents[0].text.en).toContain('December Training');
    expect(digest.prayerBurdens).toHaveLength(1);
    expect(digest.prayerBurdens[0].text.en).toBe('Mateo would finish finals in peace.');

    const htmlEn = renderNewsletterHtml(digest, 'en');
    const htmlEs = renderNewsletterHtml(digest, 'es');
    expect(htmlEn).toContain('Christian Students at SAC');
    expect(htmlEs).toContain('Cargas de Oración');
  });

  it('labels the rendered newsletter as print-only', () => {
    const digest = buildWeeklyDigest({
      semester: 'Fall',
      year: 2026,
      weekNumber: 1,
      issueDate: '2026-08-24',
      windowStart: '2026-08-17',
      windowEnd: '2026-08-24',
      upcomingEnd: '2026-09-07',
      gatherings: [],
      prayers: [],
    });

    for (const lang of ['en', 'es'] as const) {
      const html = renderNewsletterHtml(digest, lang);
      expect(html).toContain('Print-only template');
      expect(html).not.toMatch(/\bemail\b/i);
    }
  });
});
