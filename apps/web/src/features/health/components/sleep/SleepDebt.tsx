import { useMemo } from 'react';
import type { EChartsOption } from 'echarts';
import { Hourglass } from 'lucide-react';
import type { SleepDebtResponse } from '@cadence/shared';
import { ChartCard } from '@/components/charts/ChartCard';
import { EChart } from '@/components/charts/EChart';
import {
  axisTooltip,
  barSeries,
  categoryAxis,
  grid,
  legend,
  lineSeries,
  tooltipHtml,
  valueAxis,
} from '@/components/charts/options';
import { useChartTheme } from '@/components/charts/theme';
import { ErrorState, Skeleton, Stat, StatRow } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { addDays, todayKey } from '@/lib/time';
import { useChartClick } from '../../lib/chart';
import { debtBars } from '../../lib/sleepScore';

/** Sleep debt and need of the latest day with data (`GET /health/sleep/debt`). */
export function useSleepDebt() {
  return useApi<SleepDebtResponse>(['health', 'sleep', 'debt'], '/health/sleep/debt', undefined, { staleTime: 30_000 });
}

/**
 * Sleep debt of the last 14 nights – each night against the goal (bars above / below zero) and the debt after it (a
 * line below zero) – and the need of the next night. Click a night to open it.
 */
export function SleepDebtCard({ onSelect }: { onSelect?: (day: string) => void }) {
  const t = useT();
  const fmt = useFormat();
  const theme = useChartTheme();
  const q = useSleepDebt();
  const debt = q.data?.debt ?? null;
  const need = q.data?.need ?? null;
  const model = q.data?.model;
  const windowNights = model?.windowNights ?? 14;
  const bars = useMemo(() => (debt ? debtBars(debt) : []), [debt]);
  const onChartClick = useChartClick((i) => {
    const b = bars[i];
    if (b && b.asleepS !== null) onSelect?.(b.day);
  });
  const names = useMemo(
    () => ({ above: t('health.sleep.debt.above'), below: t('health.sleep.debt.below'), debt: t('health.sleep.debt.debt') }),
    [t],
  );
  const signed = (s: number) => `${s > 0 ? '+' : s < 0 ? '−' : '±'}${fmt.durationShort(Math.abs(s))}`;

  const option = useMemo<EChartsOption>(() => {
    // surplus and deficit are the two poles of the diverging pair; the debt is neutral ink
    const above = theme.diverging.neg;
    const below = theme.diverging.pos;
    const line = theme.fg2;
    const days = bars.map((b) => b.day);
    const hours = (v: number) => `${fmt.num(v, Number.isInteger(v) ? 0 : 1)} h`;
    return {
      grid: grid({ top: 34 }),
      legend: legend(theme, 'rect', {
        data: [names.above, names.below, { name: names.debt, icon: 'path://M0,4 L14,4 L14,6 L0,6 Z', itemStyle: { borderWidth: 0 } }],
      }),
      tooltip: axisTooltip(
        theme,
        (params) => {
          const b = bars[(params as { dataIndex: number }[])[0]?.dataIndex ?? -1];
          if (!b) return '';
          const rows =
            b.asleepS === null || b.balanceS === null
              ? [{ color: 'transparent', label: t('health.sleep.debt.noNight'), value: '–' }]
              : [
                  { color: b.balanceS >= 0 ? above : below, label: t('health.sleep.debt.vsGoal'), value: signed(b.balanceS) },
                  { color: 'transparent', label: t('health.sleep.table.asleep'), value: fmt.durationShort(b.asleepS) },
                ];
          rows.push({ color: line, label: t('health.sleep.debt.after'), value: fmt.hours(b.debtS) });
          return tooltipHtml(fmt.day(b.day, 'weekdayShort'), rows, theme);
        },
        { axisPointer: { type: 'shadow', shadowStyle: { color: theme.grid, opacity: 0.35 } } },
      ),
      xAxis: categoryAxis(theme, days, {
        axisLabel: { color: theme.muted, fontSize: 11, hideOverlap: true, formatter: (d: string) => fmt.day(d, 'dayShort') },
      }),
      yAxis: valueAxis(theme, { axisLabel: { color: theme.muted, fontSize: 11, formatter: hours } }),
      series: [
        barSeries(theme, names.above, bars.map((b) => b.aboveH ?? '-'), above, {
          stack: 'balance',
          markLine: debt
            ? {
                silent: true,
                symbol: 'none',
                animation: false,
                lineStyle: { color: theme.fg2, width: 1, type: 'solid', opacity: 0.7 },
                label: {
                  show: true,
                  position: 'insideEndTop',
                  color: theme.fg2,
                  fontSize: 11,
                  formatter: t('health.sleep.goal.title', { value: fmt.durationShort(debt.goalS) }),
                },
                data: [{ yAxis: 0 }],
              }
            : undefined,
        }),
        barSeries(theme, names.below, bars.map((b) => b.belowH ?? '-'), below, {
          stack: 'balance',
          itemStyle: { color: below, borderRadius: [0, 0, 4, 4], borderColor: theme.surface, borderWidth: 1 },
        }),
        lineSeries(theme, names.debt, bars.map((b) => b.debtLineH), line, { showSymbol: true, symbolSize: 5, z: 4 }),
      ],
    } as EChartsOption;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, debt, names, theme, fmt]);

  // rows only while the table view is open, newest first
  const table = useMemo(
    () => () => ({
      columns: [
        { key: 'day', label: t('health.sleep.table.date') },
        { key: 'asleep', label: t('health.sleep.table.asleep'), numeric: true },
        { key: 'balance', label: t('health.sleep.debt.vsGoal'), numeric: true },
        { key: 'debt', label: t('health.sleep.debt.after'), numeric: true },
      ],
      rows: [...bars].reverse().map((b) => ({
        day: fmt.day(b.day, 'weekdayShort'),
        asleep: b.asleepS === null ? t('health.sleep.debt.noNight') : fmt.durationShort(b.asleepS),
        balance: b.balanceS === null ? '–' : signed(b.balanceS),
        debt: fmt.hours(b.debtS),
      })),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bars, fmt, t],
  );

  const needLabel =
    need && need.day !== addDays(todayKey(), 1)
      ? t('health.sleep.debt.needFor', { date: fmt.day(need.day, 'day') })
      : t('health.sleep.debt.need');
  const needParts = need
    ? [
        t('health.sleep.debt.partGoal', { goal: fmt.durationShort(need.goalS) }),
        ...(need.debtS > 0 ? [t('health.sleep.debt.partDebt', { debt: fmt.durationShort(need.debtS) })] : []),
        ...(need.trainingS > 0 ? [t('health.sleep.debt.partTraining', { training: fmt.durationShort(need.trainingS) })] : []),
      ].join(' + ')
    : '';

  return (
    <ChartCard
      title={t('health.sleep.debt.title')}
      subtitle={t('health.sleep.debt.subtitle', { count: windowNights })}
      icon={Hourglass}
      table={debt ? table : undefined}
      footer={
        model && (
          <p className="text-xs text-fg-3">
            {t('health.sleep.debt.explain', {
              payback: fmt.pct(model.paybackShare),
              cap: fmt.durationShort(model.paybackCapS),
              share: fmt.pct(model.needShare),
              needCap: fmt.durationShort(model.needCapS),
              training: fmt.durationShort(model.trainingS),
            })}
          </p>
        )
      }
    >
      {q.error ? (
        <ErrorState error={q.error} />
      ) : !q.data ? (
        <Skeleton className="h-[300px] w-full" />
      ) : !debt || !need ? (
        <p className="grid h-[200px] place-items-center text-center text-sm text-fg-3">
          {t('health.sleep.debt.empty', { count: windowNights })}
        </p>
      ) : (
        <>
          <StatRow>
            <Stat
              label={t('health.sleep.debt.debt')}
              value={fmt.hours(debt.debtS)}
              hint={t('health.sleep.debt.tracked', { count: debt.tracked, total: debt.nights.length })}
            />
            <Stat label={needLabel} value={fmt.durationShort(need.needS)} hint={needParts} />
          </StatRow>
          <div className="mt-3">
            <EChart option={option} height={220} ariaLabel={t('health.sleep.debt.title')} onReady={onChartClick} />
          </div>
        </>
      )}
    </ChartCard>
  );
}
