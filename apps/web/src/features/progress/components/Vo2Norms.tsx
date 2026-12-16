import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { vo2Bands, type ProgressPhysiology, type ProgressVo2Norm } from '@cadence/shared';
import { SegmentedControl, cn } from '@/components/ui';
import { useFormat } from '@/lib/format';
import { useT, type TFunction } from '@/lib/i18n';
import { VO2_SEXES, levelAtCut, vo2NormView, type Vo2Marker, type Vo2Sex } from '../vo2';

function bandLabel(t: TFunction, n: ProgressVo2Norm): string {
  return n.maxAge === null
    ? t('progress.fitness.norms.ageFrom', { from: n.minAge })
    : t('progress.fitness.norms.ageBand', { from: n.minAge, to: n.maxAge });
}

/**
 * Reference values beside the VO2max chart: the five levels of the athlete's age band as a scale with the latest
 * reading, and where every level starts in each age band. The norms are the ones the fitness level comes from.
 */
export function Vo2Norms({ v }: { v: ProgressPhysiology['vo2max'] }) {
  const t = useT();
  const fmt = useFormat();
  // the athlete's own table unless another one is picked (unknown sex: the mean of both, like the level)
  const [picked, setPicked] = useState<Vo2Sex | null>(null);
  const sex = picked ?? v.sex ?? 'other';
  const view = useMemo(() => vo2NormView({ age: v.age, latest: v.latest }, sex), [v.age, v.latest, sex]);
  const sexName = t(`progress.fitness.norms.sexes.${sex}`);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-fg">{t('progress.fitness.norms.title')}</div>
          <div>
            {view.own
              ? t('progress.fitness.norms.group', { sex: sexName, band: bandLabel(t, view.own) })
              : t('progress.fitness.norms.allAges', { sex: sexName })}
          </div>
        </div>
        <SegmentedControl
          size="sm"
          value={sex}
          onChange={setPicked}
          label={t('progress.fitness.norms.sex')}
          items={VO2_SEXES.map((s) => ({ value: s, label: t(`progress.fitness.norms.sexes.${s}`) }))}
        />
      </div>
      {view.own && <Vo2Scale norm={view.own} marker={view.marker} sex={sex} />}
      <div className="overflow-x-auto scrollbar-thin">
        <table className="w-full border-collapse tabular">
          <thead>
            <tr>
              <th className="border-b border-border px-2 py-1 text-left font-medium">{t('progress.fitness.norms.age')}</th>
              {[0, 1, 2, 3].map((i) => (
                <th key={i} className="whitespace-nowrap border-b border-border px-2 py-1 text-right font-medium">
                  {t(`progress.fitness.levels.${levelAtCut(i)}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.rows.map(({ norm, own }) => (
              <tr key={norm.minAge} className={own ? 'bg-accent-soft font-semibold text-fg' : 'text-fg-2'}>
                <th scope="row" className={cn('whitespace-nowrap px-2 py-1 text-left', own ? 'font-semibold' : 'font-normal')}>
                  {bandLabel(t, norm)}
                  {own && <span className="sr-only"> {t('progress.fitness.norms.yourGroup')}</span>}
                </th>
                {norm.cut.map((c, i) => (
                  <td
                    key={i}
                    className={cn('px-2 py-1 text-right', own && view.marker?.level === levelAtCut(i) && 'text-accent-fg')}
                  >
                    {fmt.num(c, 1)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-1">
        <p>{t('progress.fitness.norms.tableNote')}</p>
        {sex === 'other' && <p>{t('progress.fitness.norms.mean')}</p>}
        {(v.age === null || v.sex === null) && (
          <p className="text-fg-2">
            {v.age === null ? t('progress.fitness.noAge') : t('progress.fitness.noSex')}{' '}
            <Link to="/settings" className="text-accent-fg underline-offset-2 hover:underline">
              {t('progress.fitness.toSettings')}
            </Link>
          </p>
        )}
        <p>{t('progress.fitness.norms.source')}</p>
      </div>
    </div>
  );
}

/** The five levels drawn equally wide (20 percentiles each), the boundaries in ml/kg/min and the latest reading. */
function Vo2Scale({ norm, marker, sex }: { norm: ProgressVo2Norm; marker: Vo2Marker | null; sex: Vo2Sex }) {
  const t = useT();
  const fmt = useFormat();
  const bands = vo2Bands(norm);
  const at = marker ? `${marker.pos * 100}%` : '0%';
  const vars = { sex: t(`progress.fitness.sexes.${sex}`), band: bandLabel(t, norm) };
  const label = marker
    ? t('progress.fitness.norms.scaleValue', {
        ...vars,
        value: fmt.num(marker.value, 1),
        date: fmt.day(marker.day, 'day'),
        level: t(`progress.fitness.levels.${marker.level}`),
      })
    : t('progress.fitness.norms.scale', vars);
  return (
    <div role="img" aria-label={label} title={label}>
      <div className="relative h-5">
        {marker && (
          // the label slides along with the marker but stays inside the scale at both ends
          <span
            className="absolute bottom-1 whitespace-nowrap text-xs font-semibold text-fg tabular"
            style={{ left: at, transform: `translateX(-${marker.pos * 100}%)` }}
          >
            {fmt.num(marker.value, 1)}
          </span>
        )}
      </div>
      <div className="relative">
        <div className="flex h-2 gap-0.5">
          {bands.map((b, i) => (
            <div
              key={b.key}
              className="flex-1 first:rounded-l-full last:rounded-r-full"
              style={{ background: `var(--seqb-${i + 1})` }}
            />
          ))}
        </div>
        {marker && (
          <div
            className="absolute -top-1 -bottom-1 w-1 -translate-x-1/2 rounded-full bg-fg ring-2 ring-surface"
            style={{ left: at }}
          />
        )}
      </div>
      <div className="relative mt-1 h-4 text-fg-3 tabular">
        {norm.cut.map((c, i) => (
          <span key={i} className="absolute -translate-x-1/2" style={{ left: `${(i + 1) * 20}%` }}>
            {fmt.num(c, 1)}
          </span>
        ))}
      </div>
      <div className="mt-0.5 grid grid-cols-5 gap-0.5 text-center leading-tight">
        {bands.map((b) => (
          <span
            key={b.key}
            className={cn('hyphens-auto break-words', b.key === marker?.level ? 'font-semibold text-fg' : 'text-fg-2')}
          >
            {t(`progress.fitness.levels.${b.key}`)}
          </span>
        ))}
      </div>
    </div>
  );
}
