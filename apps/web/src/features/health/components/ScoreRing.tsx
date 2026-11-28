/**
 * Score ring (a circular meter for a 0–100 score): the fill carries a status color, the track is a lighter step of the
 * same color; the number sits in the middle. Light module (no charts) – used by dashboard widgets too.
 */
export function ScoreRing({
  score,
  color,
  label,
  caption,
  size = 140,
}: {
  score: number;
  /** CSS color of the fill. */
  color: string;
  /** Accessible name, e.g. "Readiness 72, ready". */
  label: string;
  /** Small text under the number on rings of 100 px and more ("of 100"). */
  caption?: string;
  size?: number;
}) {
  const stroke = Math.max(6, Math.round(size / 12));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, score / 100));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          style={{ stroke: `color-mix(in srgb, ${color} 18%, transparent)` }}
        />
        {frac > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${c * frac} ${c}`}
            style={{ stroke: color, transition: 'stroke-dasharray 500ms ease' }}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center" aria-hidden>
        <span className="font-semibold leading-none tracking-tight text-fg" style={{ fontSize: Math.round(size * 0.34) }}>
          {score}
        </span>
        {caption && size >= 100 && <span className="mt-1.5 text-[11px] font-medium text-fg-3">{caption}</span>}
      </div>
    </div>
  );
}
