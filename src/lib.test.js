// Tests for the date maths in lib.js: when a repeating daily or reminder happens. Run with: npm test
import { describe, expect, it } from 'vitest';
import { canCompleteDailyOn, dailiesOn, occursOn, reminderOccursOn } from './lib.js';

describe('canCompleteDailyOn', () => {
  it('allows today and future dates', () => {
    const now = new Date(2026, 10, 3, 12).getTime();
    expect(canCompleteDailyOn('2026-11-03', '2026-11-03', now)).toBe(true);
    expect(canCompleteDailyOn('2026-11-04', '2026-11-03', now)).toBe(true);
  });

  it('allows yesterday until 6 a.m. the next day', () => {
    const yesterday = '2026-11-02';
    const today = '2026-11-03';
    expect(canCompleteDailyOn(yesterday, today, new Date(2026, 10, 3, 5, 59).getTime())).toBe(true);
    expect(canCompleteDailyOn(yesterday, today, new Date(2026, 10, 3, 6).getTime())).toBe(false);
  });

  it('locks dates older than yesterday', () => {
    const now = new Date(2026, 10, 3, 5).getTime();
    expect(canCompleteDailyOn('2026-11-01', '2026-11-03', now)).toBe(false);
  });
});

describe('dailiesOn', () => {
  it('keeps a deleted daily visible only on days before it was deleted', () => {
    const deletedAt = new Date(2026, 10, 3, 12).getTime();
    const state = {
      dailies: {
        reading: { id: 'reading', name: 'Read', created: '2026-11-01', trashed: deletedAt, position: 0 },
      },
    };

    expect(dailiesOn(state, '2026-11-02').map((daily) => daily.id)).toEqual(['reading']);
    expect(dailiesOn(state, '2026-11-03')).toEqual([]);
    expect(dailiesOn(state, '2026-11-04')).toEqual([]);
  });
});

describe('occursOn', () => {
  it('once: only on its date', () => {
    expect(occursOn({ type: 'once', date: '2026-11-03' }, '2026-11-03')).toBe(true);
    expect(occursOn({ type: 'once', date: '2026-11-03' }, '2026-11-04')).toBe(false);
  });

  it('weekly: on the chosen weekdays (0 = Sunday)', () => {
    const rule = { type: 'weekly', days: [1, 3] }; // Monday and Wednesday
    expect(occursOn(rule, '2026-11-02')).toBe(true); // a Monday
    expect(occursOn(rule, '2026-11-04')).toBe(true); // a Wednesday
    expect(occursOn(rule, '2026-11-03')).toBe(false); // a Tuesday
  });

  it('biweekly: on selected weekdays every other week from the start week', () => {
    const rule = { type: 'biweekly', days: [3, 4], start: '2026-11-04' }; // Wednesday and Thursday
    expect(occursOn(rule, '2026-11-04')).toBe(true);
    expect(occursOn(rule, '2026-11-05')).toBe(true);
    expect(occursOn(rule, '2026-11-11')).toBe(false); // the intervening week
    expect(occursOn(rule, '2026-11-18')).toBe(true);
    expect(occursOn(rule, '2026-11-19')).toBe(true);
    expect(occursOn(rule, '2026-11-17')).toBe(false); // not a selected weekday
    expect(occursOn(rule, '2026-11-03')).toBe(false); // before the start date

    const alternate = { ...rule, start: '2026-11-11' };
    expect(occursOn(alternate, '2026-11-11')).toBe(true);
    expect(occursOn(alternate, '2026-11-18')).toBe(false);
    expect(occursOn(alternate, '2026-11-25')).toBe(true);
  });

  it('monthly on the 31st: falls on the last day of shorter months', () => {
    const rule = { type: 'monthly', day: 31 };
    expect(occursOn(rule, '2026-10-31')).toBe(true);
    expect(occursOn(rule, '2026-11-30')).toBe(true);
    expect(occursOn(rule, '2026-11-29')).toBe(false);
    expect(occursOn(rule, '2027-02-28')).toBe(true);
    expect(occursOn(rule, '2028-02-29')).toBe(true); // leap year
    expect(occursOn(rule, '2028-02-28')).toBe(false);
  });

  it('yearly: the right day in the right month (month 0 = January)', () => {
    const rule = { type: 'yearly', day: 29, month: 1 }; // 29 February
    expect(occursOn(rule, '2028-02-29')).toBe(true);
    expect(occursOn(rule, '2027-02-28')).toBe(true); // no 29th that year: the last day instead
    expect(occursOn(rule, '2027-03-29')).toBe(false);
  });
});

describe('reminderOccursOn', () => {
  const reminder = { rule: { type: 'weekly', days: [1] }, created: '2026-11-05' };

  it('never before the day it was made', () => {
    expect(reminderOccursOn(reminder, '2026-11-02')).toBe(false); // a Monday, before it existed
    expect(reminderOccursOn(reminder, '2026-11-09')).toBe(true); // the next Monday
  });

  it('a one-off reminder ignores when it was made', () => {
    expect(reminderOccursOn({ rule: { type: 'once', date: '2026-11-01' }, created: '2026-11-05' }, '2026-11-01')).toBe(true);
  });
});
