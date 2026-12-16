import { useId, useState } from 'react';
import { Input, SegmentedControl, Select } from '@/components/ui';
import { useFormat } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { RangeControl } from '../lib/hooks';
import {
  RANGE_KEYS,
  checkCustomRange,
  lastAllowedDay,
  seedCustom,
  validDay,
  type CustomDays,
  type RangeChoice,
  type RangeKey,
  type RangeSelection,
} from '../lib/range';

/**
 * Time range presets (30 days … all) and a custom range of days, shown as one row above the charts it scopes (a select
 * on phones, where seven buttons do not fit). A custom range applies as soon as its two days make a range that can be
 * shown; until then the charts keep the last one, and once a field was left the picker says what is wrong (typing a
 * year digit by digit raises no alarm).
 */
export function RangeSelect({
  range,
  keys = RANGE_KEYS,
  onChange,
}: {
  range: RangeControl;
  keys?: RangeKey[];
  /** Called after a new range was applied. */
  onChange?: (sel: RangeSelection) => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const errorId = useId();
  // custom days that cannot be shown yet, and whether a field was left since
  const [draft, setDraft] = useState<CustomDays | null>(null);
  const [left, setLeft] = useState(false);

  const apply = (sel: RangeSelection) => {
    setDraft(null);
    setLeft(false);
    range.setRange(sel);
    onChange?.(sel);
  };
  // "custom" starts from the days shown now
  const pick = (choice: RangeChoice) =>
    apply(choice === 'custom' ? { key: 'custom', ...seedCustom(range, range.today) } : { key: choice });

  const shown: CustomDays =
    draft ?? range.invalid ?? (range.selection.key === 'custom' ? range.selection : seedCustom(range, range.today));
  const error = draft ? (left ? checkCustomRange(draft, range.today, range.data) : null) : (range.invalid?.error ?? null);
  const edit = (field: keyof CustomDays, value: string) => {
    const next: CustomDays = { fromDay: shown.fromDay, toDay: shown.toDay, [field]: value };
    if (checkCustomRange(next, range.today, range.data)) setDraft(next);
    else apply({ key: 'custom', ...next });
  };

  const max = lastAllowedDay(range.today, range.data);
  const firstDay = range.data?.firstDay ?? undefined;
  const from = validDay(shown.fromDay);
  const to = validDay(shown.toDay);
  const items = [...keys, 'custom' as const].map((k) => ({ value: k, label: t(`health.range.${k}`) }));
  const covers =
    range.data?.firstDay && range.data.lastDay
      ? ` ${t('health.range.errors.dataCovers', { range: fmt.dayRange(range.data.firstDay, range.data.lastDay) })}`
      : '';
  const message =
    error === 'future'
      ? t('health.range.errors.future', { date: fmt.day(max) })
      : error === 'noData'
        ? t('health.range.errors.noData') + covers
        : error
          ? t(`health.range.errors.${error}`)
          : null;

  return (
    <>
      <div className="sm:hidden">
        <Select size="sm" value={range.choice} onChange={pick} options={items} aria-label={t('health.range.label')} />
      </div>
      <div className="hidden sm:block">
        <SegmentedControl label={t('health.range.label')} value={range.choice} onChange={pick} items={items} />
      </div>
      {range.choice === 'custom' && (
        <div className="flex flex-col gap-1">
          <div role="group" aria-label={t('health.range.custom')} className="flex items-center gap-1.5">
            <Input
              size="sm"
              type="date"
              aria-label={t('health.range.from')}
              aria-invalid={error ? true : undefined}
              aria-describedby={message ? errorId : undefined}
              value={from ?? ''}
              min={firstDay}
              max={to && to < max ? to : max}
              onChange={(e) => edit('fromDay', e.target.value)}
              onBlur={() => setLeft(true)}
              className="w-[9.5rem]"
            />
            <span className="text-fg-3" aria-hidden>
              –
            </span>
            <Input
              size="sm"
              type="date"
              aria-label={t('health.range.to')}
              aria-invalid={error ? true : undefined}
              aria-describedby={message ? errorId : undefined}
              value={to ?? ''}
              min={from ?? firstDay}
              max={max}
              onChange={(e) => edit('toDay', e.target.value)}
              onBlur={() => setLeft(true)}
              className="w-[9.5rem]"
            />
          </div>
          {message && (
            <p id={errorId} aria-live="polite" className="max-w-[19.5rem] text-xs text-critical-fg">
              {message}
            </p>
          )}
        </div>
      )}
    </>
  );
}
