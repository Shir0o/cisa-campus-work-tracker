import { describe, it, expect } from 'vitest';
import {
  andList,
  bucketVisits,
  formatVisitDay,
  groupVisits,
  initialsOf,
  visitContent,
  visitCountLabel,
  visitDayNum,
  visitMonth,
  visitStats,
  visitWhen,
} from '../lib/visitLog';
import type { Interaction } from '../types';

const visit = (over: Partial<Interaction> & { id: string }): Interaction => ({
  content: 'Dinner',
  dateTime: '2026-11-02',
  createdAt: '2026-11-02T18:00:00.000Z',
  type: 'visit',
  ...over,
});

describe('groupVisits', () => {
  it('keeps only visits', () => {
    const rows = groupVisits([
      visit({ id: 'a', contactId: 'c1', contactName: 'Ama' }),
      visit({ id: 'b', contactId: 'c2', contactName: 'Kofi', type: 'call' }),
    ]);
    expect(rows.map((row) => row.id)).toEqual(['a']);
  });

  it('folds the entries of one visit to several people into a single row', () => {
    const rows = groupVisits([
      visit({ id: 'a', groupId: 'g1', contactId: 'c1', contactName: 'Ama' }),
      visit({ id: 'b', groupId: 'g1', contactId: 'c2', contactName: 'Kofi' }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].people.map((p) => p.name)).toEqual(['Ama', 'Kofi']);
    expect(rows[0].groupId).toBe('g1');
  });

  it('leaves a visit to one person as its own row', () => {
    const rows = groupVisits([
      visit({ id: 'a', contactId: 'c1', contactName: 'Ama' }),
      visit({ id: 'b', contactId: 'c2', contactName: 'Kofi' }),
    ]);
    expect(rows).toHaveLength(2);
  });

  it('reads newest first, and never reorders inside a visit', () => {
    const rows = groupVisits([
      visit({ id: 'old', dateTime: '2026-09-01', contactId: 'c1', contactName: 'Ama' }),
      visit({ id: 'g-b', groupId: 'g1', dateTime: '2026-11-02', contactId: 'c3', contactName: 'Esi' }),
      visit({ id: 'g-a', groupId: 'g1', dateTime: '2026-11-02', contactId: 'c2', contactName: 'Kofi' }),
      visit({ id: 'mid', dateTime: '2026-10-12', contactId: 'c4', contactName: 'Yaa' }),
    ]);
    expect(rows.map((row) => row.id)).toEqual(['g1', 'mid', 'old']);
    expect(rows[0].people.map((p) => p.name)).toEqual(['Esi', 'Kofi']);
  });

  it('names the teammate who reached them over whoever logged it', () => {
    const rows = groupVisits([
      visit({ id: 'a', userId: 'tony', userName: 'Tony', reachedById: 'ama', reachedByName: 'Ama' }),
      visit({ id: 'b', userId: 'tony', userName: 'Tony' }),
    ]);
    expect(rows[0].byName).toBe('Ama');
    expect(rows[1].byName).toBe('Tony');
  });

  it('names an unnamed person from the entry rather than dropping the row', () => {
    const rows = groupVisits([visit({ id: 'a', contactId: 'c9', contactName: '' })]);
    expect(rows).toHaveLength(1);
    expect(rows[0].people).toEqual([{ id: 'c9', name: 'Unknown' }]);
  });

  it('prefers the roster name, so a person renamed since reads by their name', () => {
    const rows = groupVisits(
      [
        visit({ id: 'a', contactId: 'c1', contactName: 'Old Name' }),
        visit({ id: 'b', contactId: 'c2', contactName: '' }),
      ],
      { c1: 'Ama Osei', c2: 'Kofi Mensah' },
    );
    expect(rows.flatMap((row) => row.people.map((p) => p.name)).sort()).toEqual(['Ama Osei', 'Kofi Mensah']);
  });

  it('reads what was written once when everyone was told the same thing', () => {
    const [same] = groupVisits([
      visit({ id: 'a', groupId: 'g1', contactId: 'c1', content: 'Dinner with the family' }),
      visit({ id: 'b', groupId: 'g1', contactId: 'c2', content: 'Dinner with the family' }),
      visit({ id: 'c', groupId: 'g1', contactId: 'c3', content: '  ' }),
    ]);
    expect(visitContent(same)).toBe('Dinner with the family');
  });

  it('keeps each distinct note a connector wrote per person', () => {
    const [row] = groupVisits([
      visit({ id: 'a', groupId: 'g1', contactId: 'c1', content: 'Dinner' }),
      visit({ id: 'b', groupId: 'g1', contactId: 'c2', content: 'Left early' }),
    ]);
    expect(visitContent(row)).toBe('Dinner\nLeft early');
  });

  it('formats the day it happened, with the year only when it is not this one', () => {
    const now = new Date('2026-12-08T12:00:00Z');
    expect(formatVisitDay('2026-11-02', now)).toBe('Nov 2');
    expect(formatVisitDay('2025-11-02', now)).toBe('Nov 2, 2025');
    expect(formatVisitDay('2026-11-02T18:30:00.000Z', now)).toBe('Nov 2');
  });

  it('counts rows, not entries', () => {
    const rows = groupVisits([
      visit({ id: 'a', groupId: 'g1', contactId: 'c1', contactName: 'Ama' }),
      visit({ id: 'b', groupId: 'g1', contactId: 'c2', contactName: 'Kofi' }),
      visit({ id: 'c', contactId: 'c3', contactName: 'Esi' }),
    ]);
    expect(visitCountLabel(rows.length)).toBe('2 visits');
    expect(visitCountLabel(1)).toBe('1 visit');
    expect(visitCountLabel(0)).toBe('No visits');
  });
});

describe('visitLog Bento helpers', () => {
  it('reads day number and short month from yyyy-MM-dd or ISO datetime', () => {
    expect(visitDayNum('2026-11-02')).toBe(2);
    expect(visitMonth('2026-11-02')).toBe('Nov');
    expect(visitDayNum('2026-03-04T18:30:00.000Z')).toBe(4);
    expect(visitMonth('2026-03-04T18:30:00.000Z')).toBe('Mar');
  });

  it('describes when a visit happened naturally', () => {
    const now = new Date('2026-12-09T12:00:00'); // Wednesday
    expect(visitWhen('2026-12-09', now)).toBe('today');
    expect(visitWhen('2026-12-08', now)).toBe('yesterday');
    expect(visitWhen('2026-12-06', now)).toBe('Sunday');
    expect(visitWhen('2026-11-02', now)).toBe('Nov 2');
    expect(visitWhen('2025-11-02', now)).toBe('Nov 2, 2025');
  });

  it('buckets visits into thisWeek, lastWeek, and earlier (Monday-start)', () => {
    const now = new Date('2026-12-09T12:00:00'); // Wednesday; week starts Mon Dec 7
    const rows = groupVisits([
      visit({ id: 'a', dateTime: '2026-12-09', contactId: 'c1', contactName: 'Ama' }),
      visit({ id: 'b', dateTime: '2026-12-07', contactId: 'c2', contactName: 'Kofi' }),
      visit({ id: 'c', dateTime: '2026-12-01', contactId: 'c3', contactName: 'Esi' }),
      visit({ id: 'd', dateTime: '2026-11-15', contactId: 'c4', contactName: 'Yaa' }),
    ]);
    const grouped = bucketVisits(rows, now);
    expect(grouped.thisWeek.map((r) => r.id)).toEqual(['a', 'b']);
    expect(grouped.lastWeek.map((r) => r.id)).toEqual(['c']);
    expect(grouped.earlier.map((r) => r.id)).toEqual(['d']);
  });

  it('counts visits, distinct people seen, and distinct teammates who went out', () => {
    const rows = groupVisits([
      visit({ id: 'a', groupId: 'g1', contactId: 'c1', contactName: 'Ama', reachedByName: 'Tony' }),
      visit({ id: 'b', groupId: 'g1', contactId: 'c2', contactName: 'Kofi', reachedByName: 'Tony' }),
      visit({ id: 'c', contactId: 'c1', contactName: 'Ama', userName: 'Sarah' }),
      visit({ id: 'd', contactId: 'c3', contactName: 'Esi', userName: 'Tony' }),
    ]);
    expect(visitStats(rows)).toEqual({ visits: 3, peopleSeen: 3, wentOut: 2 });
  });

  it('formats natural name lists and initials', () => {
    expect(andList([])).toBe('');
    expect(andList(['Ama'])).toBe('Ama');
    expect(andList(['Ama', 'Kofi'])).toBe('Ama and Kofi');
    expect(andList(['Ama', 'Kofi', 'Esi'])).toBe('Ama, Kofi and Esi');
    expect(initialsOf('Ama Osei')).toBe('AO');
    expect(initialsOf('Ama')).toBe('AM');
    expect(initialsOf('')).toBe('?');
  });
});
