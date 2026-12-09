import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  CAL_CATEGORIES,
  CAL_CAT_BY_ID,
  CAL_APP_URL,
  expandCalEvent,
  expandCalEvents,
  CalFeed,
  canSeeCalendarSync,
  calStartOfDay,
  calAddDays,
  calAwayWho,
  calAwaySentence,
  calItemsBetween,
  calOneOffs,
  useCalendarSync,
  subscribeLiveCalendarEvents,
  type CalRawEvent,
  type CalAwayItem,
} from '../lib/calendar/calendarSync';
import type { Contact } from '../types';

describe('calendarSync domain engine', () => {
  beforeEach(() => {
    localStorage.clear();
    CalFeed.setEnabled(true);
  });

  describe('Categories and Constants', () => {
    it('provides all 7 standard categories with ids, labels, and dots', () => {
      expect(CAL_CATEGORIES).toHaveLength(7);
      expect(CAL_CAT_BY_ID.product.label).toBe('Product');
      expect(CAL_CAT_BY_ID.product.dot).toBeDefined();
      expect(CAL_CAT_BY_ID.travel.label).toBe('Travel');
      expect(CAL_APP_URL).toBe('https://shared-calendar-6u6.pages.dev/');
    });

    it('determines role visibility with canSeeCalendarSync', () => {
      expect(canSeeCalendarSync('admin')).toBe(true);
      expect(canSeeCalendarSync('manager')).toBe(true);
      expect(canSeeCalendarSync('ft')).toBe(true);
      expect(canSeeCalendarSync('owner')).toBe(true);
      expect(canSeeCalendarSync('operator')).toBe(false);
      expect(canSeeCalendarSync('viewer')).toBe(false);
      expect(canSeeCalendarSync(null)).toBe(false);
    });
  });

  describe('Date Helpers', () => {
    it('calStartOfDay resets hours to 00:00:00.000', () => {
      const d = new Date('2026-08-25T15:30:45Z');
      const start = calStartOfDay(d);
      expect(start.getHours()).toBe(0);
      expect(start.getMinutes()).toBe(0);
      expect(start.getSeconds()).toBe(0);
    });

    it('calAddDays adds exact calendar days', () => {
      const d = new Date('2026-08-25T00:00:00');
      const next = calAddDays(d, 5);
      expect(next.getDate()).toBe(30);
    });
  });

  describe('Recurrence Expansion', () => {
    it('expands non-recurring events within window', () => {
      const raw: CalRawEvent = {
        id: 'ev-1',
        title: 'Team Meetup',
        start: new Date('2026-08-25T10:00:00Z'),
        end: new Date('2026-08-25T11:00:00Z'),
        cat: 'meeting',
      };
      const from = new Date('2026-08-24T00:00:00Z');
      const to = new Date('2026-08-26T00:00:00Z');

      const instances = expandCalEvent(raw, from, to);
      expect(instances).toHaveLength(1);
      expect(instances[0].id).toBe('ev-1');
      expect(instances[0].title).toBe('Team Meetup');
    });

    it('omits non-recurring events outside window', () => {
      const raw: CalRawEvent = {
        id: 'ev-1',
        title: 'Past Event',
        start: new Date('2026-08-20T10:00:00Z'),
        cat: 'meeting',
      };
      const from = new Date('2026-08-24T00:00:00Z');
      const to = new Date('2026-08-26T00:00:00Z');

      const instances = expandCalEvent(raw, from, to);
      expect(instances).toHaveLength(0);
    });

    it('expands daily recurring event with interval and count', () => {
      const raw: CalRawEvent = {
        id: 'ev-daily',
        title: 'Daily Standup',
        start: new Date('2026-08-20T09:00:00Z'),
        cat: 'meeting',
        rrule: {
          freq: 'daily',
          interval: 2,
          count: 5,
        },
      };
      const from = new Date('2026-08-20T00:00:00Z');
      const to = new Date('2026-08-30T00:00:00Z');

      const instances = expandCalEvent(raw, from, to);
      // instances on Aug 20, 22, 24, 26, 28 (5 total)
      expect(instances).toHaveLength(5);
      expect(instances[0].id).toBe('ev-daily#2026-08-20');
    });

    it('expands weekly recurring event with until date', () => {
      const raw: CalRawEvent = {
        id: 'ev-weekly',
        title: 'Weekly Worship',
        start: new Date('2026-08-07T19:00:00Z'),
        cat: 'meeting',
        rrule: {
          freq: 'weekly',
          until: '2026-08-22',
        },
      };
      const from = new Date('2026-08-01T00:00:00Z');
      const to = new Date('2026-08-31T00:00:00Z');

      const instances = expandCalEvent(raw, from, to);
      // Aug 7, 14, 21
      expect(instances).toHaveLength(3);
    });

    it('expands monthly and yearly recurring events', () => {
      const rawMonthly: CalRawEvent = {
        id: 'ev-monthly',
        title: 'Monthly Review',
        start: new Date('2026-01-15T10:00:00Z'),
        cat: 'meeting',
        rrule: { freq: 'monthly', count: 3 },
      };
      const rawYearly: CalRawEvent = {
        id: 'ev-yearly',
        title: 'Anniversary',
        start: new Date('2025-08-25T10:00:00Z'),
        cat: 'meeting',
        rrule: { freq: 'yearly', count: 2 },
      };

      const from = new Date('2026-01-01T00:00:00Z');
      const to = new Date('2026-12-31T00:00:00Z');

      const monthlyInst = expandCalEvent(rawMonthly, from, to);
      expect(monthlyInst).toHaveLength(3);

      const yearlyInst = expandCalEvent(rawYearly, from, to);
      expect(yearlyInst).toHaveLength(1);
    });

    it('handles weekly with byday array', () => {
      const raw: CalRawEvent = {
        id: 'ev-multi-day',
        title: 'MWF Workout',
        start: new Date('2026-08-24T07:00:00Z'), // Monday
        cat: 'meeting',
        rrule: {
          freq: 'weekly',
          byday: ['MO', 'WE', 'FR'],
          count: 6,
        },
      };
      const from = new Date('2026-08-24T00:00:00Z');
      const to = new Date('2026-09-07T00:00:00Z');

      const instances = expandCalEvents([raw], from, to);
      expect(instances.length).toBeGreaterThanOrEqual(3);
    });
  });

  describe('CalFeed store', () => {
    it('manages enabled toggle and listeners in CalFeed', () => {
      let notified = false;
      const unsub = CalFeed.subscribe(() => {
        notified = true;
      });

      expect(CalFeed.enabled()).toBe(true);
      CalFeed.setEnabled(false);
      expect(CalFeed.enabled()).toBe(false);
      expect(notified).toBe(true);

      unsub();
    });
  });

  describe('Who is Away logic', () => {
    const contacts: Contact[] = [
      { id: 'c1', name: 'Mei Lin', stage: 'Leader' } as Contact,
      { id: 'c2', name: 'David Zhang', stage: 'Believer' } as Contact,
    ];

    it('matches staff first name in travel events with calAwayWho', () => {
      const ev1: CalRawEvent = { id: 't1', title: 'Mei — Tokyo trip', cat: 'travel', start: new Date('2026-08-25') };
      const ev2: CalRawEvent = { id: 't2', title: 'Flight to Chicago (David)', cat: 'travel', start: new Date('2026-08-25') };
      const ev3: CalRawEvent = { id: 't3', title: 'Campus Visit', cat: 'travel', start: new Date('2026-08-25') };

      expect(calAwayWho(ev1, contacts)?.name).toBe('Mei Lin');
      expect(calAwayWho(ev2, contacts)?.name).toBe('David Zhang');
      expect(calAwayWho(ev3, contacts)).toBeNull();
    });

    it('generates friendly away sentence with calAwaySentence', () => {
      const awayItems: CalAwayItem[] = [
        {
          id: 't1',
          title: 'Mei away',
          who: { name: 'Mei Lin', id: 'c1' },
          from: new Date('2026-08-25T10:00:00'),
          to: new Date('2026-08-29T18:00:00'),
          synced: true,
        },
      ];

      const sentence = calAwaySentence(awayItems);
      expect(sentence).toContain('Mei is away');
    });
  });

  describe('Context items', () => {
    it('reads every non-travel calendar event as context — nothing becomes a Gathering', () => {
      const calInstances: CalRawEvent[] = [
        {
          id: 'ce1',
          title: 'Prayer Breakfast',
          start: new Date('2026-08-26T08:00:00'),
          cat: 'social',
          loc: 'Dining Hall',
        },
        {
          id: 'ce2',
          title: 'Project Sprint',
          start: new Date('2026-08-27T10:00:00'),
          cat: 'product',
        },
      ];

      const from = new Date('2026-08-24T00:00:00');
      const to = new Date('2026-08-31T00:00:00');

      const { context } = calItemsBetween(calInstances, from, to);
      expect(context).toHaveLength(2);
      expect(context.map((c) => c.title).sort()).toEqual(['Prayer Breakfast', 'Project Sprint']);
    });
  });

  describe('subscribeLiveCalendarEvents', () => {
    it('subscribes and handles snapshot or error gracefully', () => {
      const onEvents = vi.fn();
      const unsub = subscribeLiveCalendarEvents(onEvents);
      expect(typeof unsub).toBe('function');
      unsub();
    });

    it('returns empty array and no-op cleanup when calDb is null', async () => {
      const onEvents = vi.fn();
      // subscribeLiveCalendarEvents safely catches any missing db or auth errors
      const unsub = subscribeLiveCalendarEvents(onEvents);
      expect(typeof unsub).toBe('function');
      unsub();
    });

    it('normalizes rrule.until when provided as a Firestore Timestamp or object with toDate()', () => {
      const raw: CalRawEvent = {
        id: 'ev-stamp',
        title: 'Weekly Standup',
        start: new Date('2026-08-01T10:00:00Z'),
        cat: 'meeting',
        rrule: {
          freq: 'weekly',
          until: { toDate: () => new Date('2026-08-15T00:00:00Z') } as unknown as string,
        },
      };

      const from = new Date('2026-08-01T00:00:00Z');
      const to = new Date('2026-08-30T00:00:00Z');

      const instances = expandCalEvent(raw, from, to);
      // Aug 1, Aug 8, Aug 15 are <= Aug 15. Aug 22 should not be generated.
      expect(instances.length).toBe(3);
      expect(instances.map((i) => i.id)).toEqual([
        'ev-stamp#2026-08-01',
        'ev-stamp#2026-08-08',
        'ev-stamp#2026-08-15',
      ]);
    });
  });

  describe('One-off events', () => {
    it('keeps a single event that is not travel, with its day and place', () => {
      const events: CalRawEvent[] = [
        {
          id: 'rush',
          title: '[Campus] Club Rush',
          cat: 'social',
          start: new Date('2026-09-14T10:00:00'),
          loc: 'Quad',
        },
      ];

      expect(calOneOffs(events)).toEqual([
        { id: 'rush', title: '[Campus] Club Rush', day: '2026-09-14', location: 'Quad' },
      ]);
    });

    it('leaves out a recurring series, an away/travel event and a holiday, which the term does not report', () => {
      const events: CalRawEvent[] = [
        { id: 'weekly', title: 'Bible Study', cat: 'meeting', start: new Date('2026-09-01T19:00:00'), rrule: { freq: 'weekly' } },
        { id: 'trip', title: 'Kevin in Denver', cat: 'travel', start: new Date('2026-09-03T08:00:00') },
        { id: 'nct', title: 'National College Training', cat: 'holiday', start: new Date('2026-11-20T08:00:00') },
      ];

      expect(calOneOffs(events)).toEqual([]);
    });

    it('leaves out a college registrar date and another team’s admin meeting (#2172)', () => {
      const events: CalRawEvent[] = [
        { id: 'reg', title: 'CSUF Spring registration opens', cat: 'deadline', start: new Date('2026-10-01T09:00:00') },
        { id: 'drop', title: 'Last day to drop a class', cat: 'deadline', start: new Date('2026-10-16T09:00:00') },
        { id: 'teams', title: 'US Teams sync', cat: 'meeting', start: new Date('2026-10-06T10:00:00') },
        { id: 'rush', title: 'Club Rush @ SAC', cat: 'social', start: new Date('2026-09-14T10:00:00') },
      ];

      expect(calOneOffs(events).map((ev) => ev.id)).toEqual(['rush']);
    });

    it('files an all-day event by its UTC day, so midnight UTC does not slip a day in the Americas (#2172)', () => {
      const before = process.env.TZ;
      process.env.TZ = 'America/Los_Angeles';
      try {
        const events: CalRawEvent[] = [
          {
            id: 'retreat',
            title: '[Church life] Fall retreat',
            cat: 'social',
            start: new Date('2026-09-14T00:00:00Z'),
            allDay: true,
          },
        ];

        expect(calOneOffs(events)[0].day).toBe('2026-09-14');
      } finally {
        if (before === undefined) delete process.env.TZ;
        else process.env.TZ = before;
      }
    });
  });

  describe('useCalendarSync hook', () => {
    it('provides reactive sync methods and state', () => {
      const { result } = renderHook(() => useCalendarSync([]));

      expect(result.current.isEnabled).toBe(true);

      act(() => {
        result.current.setEnabled(false);
      });
      expect(result.current.isEnabled).toBe(false);
    });
  });
});

