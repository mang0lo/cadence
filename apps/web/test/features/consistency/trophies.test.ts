/**
 * The trophy page (apps/web/src/features/consistency/lib.ts): its address, the paging of what counts, the heading of
 * the list and what makes each entry count — start times in the activity's own time zone, whatever the browser's.
 */
import { describe, expect, it } from 'vitest';
import type { AchievementKind, TrophyActivity, TrophyEntry, TrophyEntryUnit, TrophyListBasis } from '@cadence/shared';
import {
  agreeingTrophyPages,
  nextTrophyOffset,
  trophyEntryTotal,
  trophyEmptyText,
  trophyEntryValue,
  trophyListTitle,
  trophyMoreCount,
  trophyPagesAgree,
  trophyPath,
} from '@/features/consistency/lib';
import { messages } from '@/features/consistency/messages';
import { createFormatter } from '@/lib/format';
import { createT, type Lang, type TFunction } from '@/lib/i18n';
import { commonMessages } from '@/lib/messages';

const makeT = (lang: Lang, locale: string): TFunction => createT(lang, locale, { common: commonMessages, consistency: messages });
const en = createFormatter('metric', 'en-US', 'en');
const de = createFormatter('metric', 'de-DE', 'de');
const enMi = createFormatter('imperial', 'en-US', 'en');
const tEn = makeT('en', 'en-US');
const tDe = makeT('de', 'de-DE');

/** An activity starting at local wall-clock `time` on `day`, `tzMin` east of UTC. */
const activity = (day: string, time: string, tzMin: number, o: Partial<TrophyActivity> = {}): TrophyActivity => ({
  id: 1,
  name: '',
  sport: 'run',
  startTs: Date.parse(`${day}T${time}:00Z`) / 1000 - tzMin * 60,
  tzMin,
  distanceM: null,
  elevationGainM: null,
  leg: null,
  ...o,
});
const entry = (o: Partial<TrophyEntry> = {}): TrophyEntry => ({
  day: '2026-03-29',
  endDay: '2026-03-29',
  value: null,
  total: null,
  earning: false,
  activities: [],
  challenge: null,
  ...o,
});

describe('trophy page address and paging', () => {
  it('links every trophy key, dots and decimals included', () => {
    expect(trophyPath('early_bird.10')).toBe('/trophies/early_bird.10');
    expect(trophyPath('longest.ride.160934.4')).toBe('/trophies/longest.ride.160934.4');
    expect(trophyPath('a/b c')).toBe('/trophies/a%2Fb%20c');
  });

  it('loads the next page until every entry is there', () => {
    expect(nextTrophyOffset({ offset: 0, items: Array(50).fill(entry()), total: 120 })).toBe(50);
    expect(nextTrophyOffset({ offset: 100, items: Array(20).fill(entry()), total: 120 })).toBeUndefined();
    expect(nextTrophyOffset({ offset: 0, items: [], total: 0 })).toBeUndefined();
    // an empty page never asks for the same page again
    expect(nextTrophyOffset({ offset: 50, items: [], total: 120 })).toBeUndefined();
  });

  it('says how many entries the next page adds, from the last page and never below zero', () => {
    expect(trophyMoreCount({ offset: 0, items: Array(50).fill(entry()), total: 120 })).toBe(50);
    expect(trophyMoreCount({ offset: 50, items: Array(50).fill(entry()), total: 120 })).toBe(20);
    expect(trophyMoreCount({ offset: 100, items: Array(20).fill(entry()), total: 120 })).toBe(0);
    // the list shrank under a later page: no "Show -40 more"
    expect(trophyMoreCount({ offset: 50, items: Array(10).fill(entry()), total: 20 })).toBe(0);
  });

  it('notices pages of different lists (the history changed between two of them)', () => {
    expect(trophyPagesAgree([])).toBe(true);
    expect(trophyPagesAgree([{ total: 120, earningIndex: 9 }])).toBe(true);
    expect(trophyPagesAgree([{ total: 120, earningIndex: 9 }, { total: 120, earningIndex: 9 }])).toBe(true);
    // an activity hidden or imported between two "Show more"
    expect(trophyPagesAgree([{ total: 120, earningIndex: 9 }, { total: 119, earningIndex: 9 }])).toBe(false);
    // the same number of entries, but another one earned the trophy
    expect(trophyPagesAgree([{ total: 120, earningIndex: 9 }, { total: 120, earningIndex: 10 }])).toBe(false);
    expect(trophyPagesAgree([{ total: 3, earningIndex: null }, { total: 3, earningIndex: 0 }])).toBe(false);
  });

  it('keeps the pages of the first list after a reload that loaded later pages from another one', () => {
    const page = (total: number, earningIndex: number | null = 9) => ({ total, earningIndex });
    const agree = { pages: [page(120), page(120), page(120)], pageParams: [0, 50, 100] };
    expect(agreeingTrophyPages(agree)).toBe(agree);
    const none = { pages: [], pageParams: [] };
    expect(agreeingTrophyPages(none)).toBe(none);
    // a batch committed after the second page: the third one belongs to the new list
    expect(agreeingTrophyPages({ pages: [page(120), page(120), page(121)], pageParams: [0, 50, 100] })).toEqual({
      pages: [page(120), page(120)],
      pageParams: [0, 50],
    });
    // right after the first page: only it is kept, also when a later page happens to agree with it again
    expect(agreeingTrophyPages({ pages: [page(120), page(119, 8), page(120)], pageParams: [0, 50, 100] })).toEqual({
      pages: [page(120)],
      pageParams: [0],
    });
  });
});

describe('trophy list heading', () => {
  const lists: [TrophyListBasis, TrophyEntryUnit[]][] = [
    ['counted', ['activity', 'weekend', 'week', 'day', 'challenge']],
    ['qualifying', ['activity', 'tri_day']],
    ['best', ['activity', 'tri_day']],
    ['earned_run', ['day', 'week']],
    ['best_run', ['day', 'week']],
  ];

  const noSport = { achievement: { sport: null } };
  const langs = [
    [tEn, 'en'],
    [tDe, 'de'],
  ] as const;
  // the activities of a distance in one go are of the trophy's sport; the other lists are of every sport
  const sportOf = (basis: TrophyListBasis, unit: TrophyEntryUnit) =>
    unit === 'activity' && (basis === 'best' || basis === 'qualifying') ? 'ride' : null;

  it('has a heading in English and German for every list the server sends', () => {
    for (const [basis, units] of lists)
      for (const unit of units)
        for (const [t, lang] of langs) {
          const run = { start: '2026-01-01', end: '2026-01-03', length: 3 };
          const text = trophyListTitle(t, lang, { basis, unit, total: 3, run, achievement: { sport: sportOf(basis, unit) } });
          expect(text, `${basis} ${unit}`).not.toMatch(/consistency\.|\{|\(\)/);
        }
  });

  it('counts the entries with the right plural', () => {
    expect(trophyListTitle(tEn, 'en', { basis: 'counted', unit: 'activity', total: 1, run: null, ...noSport })).toBe('1 activity counts');
    expect(trophyListTitle(tEn, 'en', { basis: 'counted', unit: 'activity', total: 1234, run: null, ...noSport })).toBe('1,234 activities count');
    expect(trophyListTitle(tDe, 'de', { basis: 'counted', unit: 'activity', total: 1234, run: null, ...noSport })).toBe('1.234 Aktivitäten zählen');
    expect(trophyListTitle(tDe, 'de', { basis: 'qualifying', unit: 'tri_day', total: 1, run: null, ...noSport })).toBe('1 Triathlon-Tag');
    const run = { start: '2026-01-05', end: '2026-01-12', length: 8 };
    expect(trophyListTitle(tEn, 'en', { basis: 'earned_run', unit: 'day', total: 8, run, ...noSport })).toBe('The 8-day streak that earned it');
    expect(trophyListTitle(tDe, 'de', { basis: 'best_run', unit: 'week', total: 1, run: { ...run, length: 1 }, ...noSport })).toBe(
      'Deine bisher längste Serie: 1 Woche',
    );
  });

  it('names the sport of the best attempt at a distance in one go (not the longest activity of all)', () => {
    const best = { basis: 'best', unit: 'activity', total: 1, run: null, achievement: { sport: 'run' } } as const;
    expect(trophyListTitle(tEn, 'en', best)).toBe('Your longest activity so far (Run)');
    expect(trophyListTitle(tDe, 'de', best)).toBe('Deine bisher längste Aktivität (Lauf)');
    const tri = { basis: 'best', unit: 'tri_day', total: 1, run: null, ...noSport } as const;
    expect(trophyListTitle(tEn, 'en', tri)).toBe('Your best triathlon day so far');
  });

  it('says why a list is empty, with the sport of a distance in one go', () => {
    const swim = { basis: 'best', unit: 'activity', achievement: { sport: 'swim' } } as const;
    expect(trophyEmptyText(tEn, 'en', swim)).toBe('No activity (Swim) with a distance yet.');
    expect(trophyEmptyText(tDe, 'de', swim)).toBe('Noch keine Aktivität (Schwimmen) mit Distanz.');
    const tri = { basis: 'best', unit: 'tri_day', ...noSport } as const;
    expect(trophyEmptyText(tEn, 'en', tri)).toBe('No swim, ride or run with a distance yet.');
    expect(trophyEmptyText(tDe, 'de', tri)).toBe('Noch keine Schwimm-, Rad- oder Laufeinheit mit Distanz.');
    expect(trophyEmptyText(tEn, 'en', { basis: 'counted', unit: 'activity', ...noSport })).toBe('Nothing counts for this trophy yet.');
    expect(trophyEmptyText(tDe, 'de', { basis: 'best_run', unit: 'week', ...noSport })).toBe('Noch keine Serie.');
    for (const [basis, units] of lists)
      for (const unit of units)
        for (const [t, lang] of langs) {
          const text = trophyEmptyText(t, lang, { basis, unit, achievement: { sport: sportOf(basis, unit) } });
          expect(text, `${basis} ${unit}`).not.toMatch(/consistency\.|\{|\(\)/);
        }
  });

  it('explains the rule of every kind', () => {
    const kinds: AchievementKind[] = [
      'activities',
      'sport_distance',
      'longest',
      'elevation',
      'daily_streak',
      'weekly_streak',
      'early_bird',
      'night_owl',
      'weekend_warrior',
      'variety',
      'move_streak',
      'exercise_streak',
      'stand_streak',
      'perfect_week',
      'double_move',
      'challenges',
      'triathlon',
    ];
    for (const kind of kinds)
      for (const t of [tEn, tDe]) expect(t(`consistency.trophy.rules.${kind}`), kind).not.toMatch(/consistency\./);
  });

  it('says which activities are the legs of a triathlon day and that a leg counts up to its distance', () => {
    // the best day of an Olympic triathlon with a 72 km ride is worth 40 km for the ride
    expect(tEn('consistency.trophy.rules.triathlon')).toMatch(/legs are the day’s longest swim, ride and run.*up to its distance/);
    expect(tDe('consistency.trophy.rules.triathlon')).toMatch(/längste Schwimm-, Rad- und Laufeinheit des Tages.*bis zu ihrer Distanz/);
  });
});

describe('what makes an entry count', () => {
  it('shows start times in the activity’s own time zone, before and after the change to summer time', () => {
    const winter = entry({ activities: [activity('2026-03-28', '06:45', 60)] });
    const summer = entry({ activities: [activity('2026-03-29', '06:15', 120)] });
    expect(trophyEntryValue('early_bird', winter, de, 'de')).toBe('06:45');
    expect(trophyEntryValue('early_bird', summer, de, 'de')).toBe('06:15');
    expect(trophyEntryValue('early_bird', summer, en, 'en')).toMatch(/^06:15\sAM$/);
    expect(trophyEntryValue('night_owl', entry({ activities: [activity('2026-05-01', '22:30', -420)] }), de, 'de')).toBe('22:30');
  });

  it('shows distances, climbing, the new sport and the share of a ring goal', () => {
    expect(trophyEntryValue('longest', entry({ value: 4980 }), en, 'en')).toBe('4.98 km');
    expect(trophyEntryValue('longest', entry({ value: 4980 }), de, 'de')).toBe('4,98 km');
    expect(trophyEntryValue('longest', entry({ value: 42_195 }), enMi, 'en')).toBe('26.22 mi');
    expect(trophyEntryValue('triathlon', entry({ value: 51_480 }), en, 'en')).toBe('51.48 km');
    expect(trophyEntryValue('elevation', entry({ value: 1250 }), de, 'de')).toBe('1.250 m');
    expect(trophyEntryValue('variety', entry({ activities: [activity('2026-01-01', '10:00', 60, { sport: 'swim' })] }), de, 'de')).toBe('Schwimmen');
    expect(trophyEntryValue('move_streak', entry({ value: 1.124 }), en, 'en')).toBe('112%');
    expect(trophyEntryValue('double_move', entry({ value: 2.1 }), de, 'de')).toMatch(/^210\s%$/);
    for (const kind of ['activities', 'daily_streak', 'weekly_streak', 'weekend_warrior', 'perfect_week', 'challenges'] as const)
      expect(trophyEntryValue(kind, entry({ value: null, activities: [activity('2026-01-01', '10:00', 60)] }), en, 'en'), kind).toBeNull();
  });

  it('names the leg of a multisport workout that counts', () => {
    expect(tEn('consistency.trophy.leg', { sport: 'Ride' })).toBe('Ride leg');
    // the sport labels are nouns of the activity ("Radfahrt"): "Teilstrecke Radfahrt" read awkwardly
    expect(tDe('consistency.trophy.leg', { sport: 'Radfahrt' })).toBe('Teilstrecke: Radfahrt');
  });

  it('adds up distances and climbing, rounded down so a total never shows the target before reaching it', () => {
    expect(trophyEntryTotal('sport_distance', entry({ total: 105_000 }), en)).toBe('105 km');
    expect(trophyEntryTotal('sport_distance', entry({ total: 99_960 }), en)).toBe('99.9 km');
    expect(trophyEntryTotal('elevation', entry({ total: 1050.7 }), de)).toBe('1.050 m');
    expect(trophyEntryTotal('early_bird', entry({ total: 3 }), en)).toBeNull();
    expect(trophyEntryTotal('longest', entry({ total: null }), en)).toBeNull();
  });
});
