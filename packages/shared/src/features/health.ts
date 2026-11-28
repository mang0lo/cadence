/**
 * API contract for the "health" feature. Owned by the health feature module
 * (apps/server/src/features/health, apps/web/src/features/health).
 *
 * Endpoints (all under /api/health):
 *   GET  /meta                      HealthMeta
 *   GET  /overview                  HealthOverview
 *   GET  /snapshot                  HealthSnapshot
 *   GET  /daily?metrics=&fromDay=&toDay=   Record<metric, DailyMetric[]>
 *   GET/PUT /settings               HealthSettings
 *   GET  /sleep/nights?fromDay=&toDay=&kind=   SleepNight[]
 *   GET  /sleep/night?day=|id=      SleepNightDetail
 *   GET  /sleep/debt?day=           SleepDebtResponse
 *   GET  /heart/events?fromDay=&toDay=         HeartEvent[]
 *   GET  /intraday?type=&day=&bucket=          IntradayResponse
 *   GET  /body/blood-pressure?fromDay=&toDay=  BloodPressureReading[]
 *   GET  /explorer                  ExplorerResponse
 *   GET  /metric/series?type=&fromDay=&toDay=&agg=   MetricSeries
 *   GET  /metric/sources?type=&fromDay=&toDay=       MetricSources
 *   GET  /metric/samples?type=&from=&to=&limit=&offset=&order=   Page<MetricSample>
 *   GET  /ecg                       EcgSummary[]
 *   GET  /ecg/:id                   EcgDetail
 *   GET  /context?workoutId=        HealthContext
 *   GET  /readiness?day=&days=      ReadinessResponse
 *   GET  /trends                    HealthTrendsResponse
 *   GET  /highlights                HealthHighlightsResponse
 *   GET  /bests                     HealthBestsResponse
 */
import type { RecordTypeInfo } from '../core';
import type { HeartMetric } from './health-catalogue';

export * from './health-catalogue';
export * from './health-analytics';

// ---------------------------------------------------------------------------------------------------------------
// Meta, settings
// ---------------------------------------------------------------------------------------------------------------

export interface HealthMeta {
  /** Latest local day with health data (anchor for "last 30 days" ranges); null without data. */
  asOf: string | null;
  /** Earliest local day with any data. */
  firstDay: string | null;
  sleepNights: number;
  ecgCount: number;
  sleepGoalMin: number;
  /**
   * Where the sleep goal comes from: set on the Sleep page ('custom'), the iPhone's sleep schedule in the export
   * ('export', HKDataTypeSleepDurationGoal) or the default of 8 h ('default').
   */
  sleepGoalSource: SleepGoalSource;
  /**
   * daily_metrics keys of the heart metrics to show: Apple's or COROS' (Settings → My watch), e.g.
   * 'COROSSleepHRV' instead of 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN'.
   */
  metrics: Record<HeartMetric, string>;
}

export type SleepGoalSource = 'custom' | 'export' | 'default';

export interface HealthSettings {
  /** Nightly sleep goal in minutes (default: the export's sleep schedule goal, else 480). */
  sleepGoalMin: number;
}

export const DEFAULT_HEALTH_SETTINGS: HealthSettings = { sleepGoalMin: 480 };

// ---------------------------------------------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------------------------------------------

/** Key metrics of the overview, in display order. `metric` is a daily_metrics key (or 'sleep'). */
export const OVERVIEW_METRICS: { key: string; metric: string }[] = [
  { key: 'restingHr', metric: 'HKQuantityTypeIdentifierRestingHeartRate' },
  { key: 'hrv', metric: 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN' },
  { key: 'vo2max', metric: 'HKQuantityTypeIdentifierVO2Max' },
  { key: 'walkingHr', metric: 'HKQuantityTypeIdentifierWalkingHeartRateAverage' },
  { key: 'respiratoryRate', metric: 'HKQuantityTypeIdentifierRespiratoryRate' },
  { key: 'spo2', metric: 'HKQuantityTypeIdentifierOxygenSaturation' },
  { key: 'wristTemp', metric: 'HKQuantityTypeIdentifierAppleSleepingWristTemperature' },
  { key: 'breathing', metric: 'HKQuantityTypeIdentifierAppleSleepingBreathingDisturbances' },
  { key: 'sleep', metric: 'sleep' },
  { key: 'weight', metric: 'HKQuantityTypeIdentifierBodyMass' },
  { key: 'bodyFat', metric: 'HKQuantityTypeIdentifierBodyFatPercentage' },
  { key: 'steps', metric: 'HKQuantityTypeIdentifierStepCount' },
  { key: 'activeEnergy', metric: 'HKQuantityTypeIdentifierActiveEnergyBurned' },
  { key: 'exercise', metric: 'HKQuantityTypeIdentifierAppleExerciseTime' },
  { key: 'mindful', metric: 'HKCategoryTypeIdentifierMindfulSession:NotApplicable' },
  { key: 'daylight', metric: 'HKQuantityTypeIdentifierTimeInDaylight' },
  // COROS training model (EvoLab) and daily values from the COROS app
  { key: 'corosBaseFitness', metric: 'COROSBaseFitness' },
  { key: 'corosAcuteLoad', metric: 'COROSAcuteLoad' },
  { key: 'corosLoadRatio', metric: 'COROSLoadRatio' },
  { key: 'corosFatigue', metric: 'COROSFatigue' },
  { key: 'corosStamina', metric: 'COROSStaminaLevel' },
  { key: 'corosCalories', metric: 'COROSCalories' },
  { key: 'corosActiveTime', metric: 'COROSActiveMinutes' },
];

export const OVERVIEW_SPARK_DAYS = 60;

export interface HealthMetricCard {
  key: string;
  /** daily_metrics key; 'sleep' = asleep minutes per night from the sleep nights table. */
  metric: string;
  /** Latest day with a value and that value (canonical unit; sleep: minutes). */
  latestDay: string | null;
  latest: number | null;
  /**
   * Mean over the last 30 days up to `asOf`. Cumulative metrics count days without data as 0 and end at the last
   * complete day of their source instead (the day an export was taken on, and days after its data, are left out).
   */
  avg30: number | null;
  n30: number;
  /** Mean over the 30 days before that. */
  avgPrev30: number | null;
  nPrev30: number;
  /** Daily values of the last OVERVIEW_SPARK_DAYS days ending where the 30-day window ends (null = no data). */
  spark: (number | null)[];
  firstDay: string | null;
}

export interface HealthOverview {
  asOf: string | null;
  cards: HealthMetricCard[];
}

export interface SnapshotValue {
  /**
   * daily_metrics key of the value: Apple's or the watch's own (Settings → My watch, like HealthMeta.metrics), e.g.
   * 'COROSRestingHeartRate'; 'sleep' for the sleep nights.
   */
  metric: string;
  day: string;
  value: number;
  /** Last 14 days (index 0 = oldest), null = no data. */
  spark: (number | null)[];
}

export interface HealthSnapshot {
  asOf: string | null;
  restingHr: SnapshotValue | null;
  hrv: SnapshotValue | null;
  steps: SnapshotValue | null;
  /**
   * Value = asleep minutes of the latest night, with its sleep score, the sleep debt of the 14 nights up to `asOf`
   * and the sleep need of the night after it (seconds; null when there is too little data).
   */
  sleep:
    | (SnapshotValue & {
        inBedS: number;
        efficiency: number | null;
        goalMin: number;
        score: SleepScore | null;
        debtS: number | null;
        needS: number | null;
      })
    | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Sleep
// ---------------------------------------------------------------------------------------------------------------

export type SleepStage = 'awake' | 'rem' | 'core' | 'deep' | 'asleep';

/** Numeric codes of stages in the stored segment arrays. */
export const SLEEP_STAGE_CODES: SleepStage[] = ['awake', 'rem', 'core', 'deep', 'asleep'];

export interface SleepSegment {
  startTs: number;
  endTs: number;
  stage: SleepStage;
}

export interface SleepNight {
  id: number;
  /** Local day of waking up. */
  day: string;
  kind: 'night' | 'nap';
  bedTs: number;
  wakeTs: number;
  tzBedMin: number;
  tzWakeMin: number;
  /** First / last moment asleep. */
  onsetTs: number | null;
  finalTs: number | null;
  inBedS: number;
  asleepS: number;
  coreS: number;
  deepS: number;
  remS: number;
  /** Asleep without stage information (older watchOS / third-party apps). */
  unspecS: number;
  awakeS: number;
  awakenings: number;
  /** Time from getting into bed to falling asleep. */
  latencyS: number | null;
  /** asleep / in bed (0..1). */
  efficiency: number | null;
  /** True when the night has Core/Deep/REM stage detail. */
  staged: boolean;
  source: string | null;
  /**
   * False for nights a device cloud reports as totals only (COROS): bed / wake times are unknown (placed at 07:00
   * for the day), so schedule charts and sleep timing skip them.
   */
  timed: boolean;
  /** Heart rate while asleep as reported by the device (COROS); Apple nights compute it from samples. */
  avgHr: number | null;
  minHr: number | null;
  /** Sleep score of a main night with time asleep; null for naps and nights without sleep tracking. */
  score: SleepScore | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Sleep score, sleep debt and sleep need (model: apps/server/src/features/health/sleep-score.ts)
// ---------------------------------------------------------------------------------------------------------------

/** Parts of the sleep score, in display order. */
export const SLEEP_SCORE_PARTS = ['duration', 'bedtime', 'interruptions'] as const;
export type SleepScorePartKey = (typeof SLEEP_SCORE_PARTS)[number];

/** Score bands, best first: a score belongs to the first band whose `min` it reaches. */
export type SleepScoreBand = 'excellent' | 'good' | 'fair' | 'poor';
export const SLEEP_SCORE_BANDS: { key: SleepScoreBand; min: number }[] = [
  { key: 'excellent', min: 85 },
  { key: 'good', min: 70 },
  { key: 'fair', min: 50 },
  { key: 'poor', min: 0 },
];

export interface SleepScorePart {
  /** Whole points; the points of the parts add up to the score. */
  points: number;
  /**
   * Most points the part can give: duration 50, bedtime 30, interruptions 20 – or 71 and 29 when the bedtime cannot
   * be judged (the two other parts re-weighted to 100).
   */
  max: number;
}

export interface SleepScore {
  /** 0–100, the sum of the parts' points. */
  score: number;
  band: SleepScoreBand;
  /** Time asleep against the sleep goal (seconds). */
  duration: SleepScorePart & { asleepS: number; goalS: number };
  /**
   * Bedtime against the usual one: the median bedtime of the nights before (minutes from local midnight, negative =
   * before midnight; `deviationMin` ≥ 0). Null when it cannot be judged, see `bedtimeMissing`.
   */
  bedtime: (SleepScorePart & { bedtimeMin: number; usualMin: number; deviationMin: number; nights: number }) | null;
  /** 'untimed': the night has no bed time (COROS reports totals only) · 'baseline': too few nights before it. */
  bedtimeMissing: 'untimed' | 'baseline' | null;
  /**
   * Waking up during the night: awakenings of at least a minute (null when the device reports none, COROS) and the
   * time awake between falling asleep and the final awakening (seconds; COROS: its reported awake time).
   */
  interruptions: SleepScorePart & { awakenings: number | null; awakeS: number };
}

export interface SleepDebtNight {
  /** Local day of waking up. */
  day: string;
  /** Time asleep in the main night of the day (seconds); null = no night recorded (changes nothing). */
  asleepS: number | null;
  /** asleep − goal (+ surplus, − deficit); null without a night. */
  balanceS: number | null;
  /** Debt after this night (seconds, ≥ 0). */
  debtS: number;
}

export interface SleepDebt {
  /** Last day of the window. */
  day: string;
  goalS: number;
  /** Debt after the last night of the window (seconds, ≥ 0). */
  debtS: number;
  /** Every day of the window, oldest first. */
  nights: SleepDebtNight[];
  /** Days of the window with a recorded night. */
  tracked: number;
}

export interface SleepNeed {
  /** Wake-up day of the night the need is for (the day after the debt window). */
  day: string;
  /** goal + debt share + training add-on (seconds). */
  needS: number;
  goalS: number;
  /** Share of the debt to catch up in this night (seconds). */
  debtS: number;
  /** Add-on after an unusually hard training day before the night (seconds, 0 otherwise). */
  trainingS: number;
  /** Relative effort of the training day before the night (null without training). */
  load: number | null;
}

/** Parameters of the debt and need model, so the UI can explain it without duplicating numbers. */
export interface SleepDebtModelInfo {
  /** Nights the debt is summed over. */
  windowNights: number;
  /** Share of a surplus night that pays the debt back, and at most this much per night (seconds). */
  paybackShare: number;
  paybackCapS: number;
  /** Share of the debt added to the need, at most this much (seconds). */
  needShare: number;
  needCapS: number;
  /** Add-on after an unusually hard training day (seconds). */
  trainingS: number;
}

export interface SleepDebtResponse {
  /** Latest local day with health data; null without any data. */
  asOf: string | null;
  /** Null when the window has no recorded night. */
  debt: SleepDebt | null;
  need: SleepNeed | null;
  model: SleepDebtModelInfo;
}

export interface TimedValue {
  ts: number;
  value: number;
}

export interface SleepPhysiology {
  /** Heart rate during the night (5-minute means when there are many samples). */
  hr: TimedValue[];
  hrMin: number | null;
  hrAvg: number | null;
  /** SDNN samples (ms) recorded during the night. */
  hrv: TimedValue[];
  hrvAvg: number | null;
  resp: TimedValue[];
  respAvg: number | null;
  /** Blood oxygen as fraction 0..1. */
  spo2: TimedValue[];
  spo2Avg: number | null;
  wristTemp: { value: number; baseline: number | null; delta: number | null } | null;
  /** Apple Watch's breathing disturbances of the night (HKQuantityTypeIdentifierAppleSleepingBreathingDisturbances). */
  breathing: number | null;
}

export interface SleepNightDetail extends SleepNight {
  segments: SleepSegment[];
  physiology: SleepPhysiology;
}

// ---------------------------------------------------------------------------------------------------------------
// Heart
// ---------------------------------------------------------------------------------------------------------------

export type HeartEventType = 'high' | 'low' | 'irregular' | 'lowCardio';

export interface HeartEvent {
  type: HeartEventType;
  ts: number;
  tzMin: number;
  /** bpm threshold the notification was configured with (high / low). */
  threshold: number | null;
  source: string | null;
}

export interface IntradayBucket {
  ts: number;
  avg: number;
  min: number;
  max: number;
  n: number;
  /** UTC offset of this bucket when it differs from the day's `tzMin` (after a DST change, while travelling). */
  tzMin?: number;
}

export interface IntradayResponse {
  type: string;
  day: string;
  unit: string | null;
  aggregation: RecordTypeInfo['aggregation'];
  /**
   * Local UTC offset in minutes of the day: the offset of its first sample (later buckets with another offset carry
   * their own); without samples the offset of the type's nearest sample.
   */
  tzMin: number;
  dayStartTs: number;
  dayEndTs: number;
  bucketS: number;
  sampleCount: number;
  /** For cumulative types `avg` = `min` = `max` = the bucket total. */
  buckets: IntradayBucket[];
}

// ---------------------------------------------------------------------------------------------------------------
// Body
// ---------------------------------------------------------------------------------------------------------------

export interface BloodPressureReading {
  ts: number;
  tzMin: number;
  day: string;
  systolic: number;
  diastolic: number;
  pulse: number | null;
  source: string | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Explorer & metric page
// ---------------------------------------------------------------------------------------------------------------

export const EXPLORER_SPARK_DAYS = 90;

export interface ExplorerType extends RecordTypeInfo {
  /** Last EXPLORER_SPARK_DAYS days up to `asOf` (null = no data). Category types: minutes (or event count). */
  spark: (number | null)[];
}

export interface ExplorerItem {
  /** 'activitySummaries' | 'ecg' | 'audiogram' | 'clinicalRecord' | 'visionPrescription' | 'correlations' | 'workouts' | 'routes' | 'other:<kind>' */
  key: string;
  count: number;
  firstTs: number | null;
  lastTs: number | null;
}

export interface ExplorerResponse {
  asOf: string | null;
  types: ExplorerType[];
  items: ExplorerItem[];
}

export type MetricAgg = 'day' | 'week' | 'month';

export interface MetricPoint {
  /** Period start: the day, the first day of the week (per settings.weekStart) or 'YYYY-MM-01'. */
  key: string;
  /** Daily total ('sum') / mean of daily means ('avg') / minutes ('duration') summed over the period. */
  value: number;
  /** Lowest / highest sample of the period ('avg' types only). */
  min: number | null;
  max: number | null;
  /** Number of samples (events for category types). */
  n: number;
  /** Days with data in the period. */
  days: number;
}

export interface MetricCategorySeries {
  /** Category value, e.g. 'AsleepCore'. */
  value: string;
  total: number;
  points: MetricPoint[];
}

export interface MetricStats {
  /** Days with data in the range. */
  days: number;
  samples: number;
  min: number | null;
  max: number | null;
  mean: number | null;
  median: number | null;
  /** Sum of daily totals ('sum' / 'duration' types). */
  total: number | null;
  latestDay: string | null;
  latest: number | null;
  firstDay: string | null;
}

export interface MetricSeries {
  type: RecordTypeInfo;
  agg: MetricAgg;
  fromDay: string | null;
  toDay: string | null;
  /** 'sum' and 'avg' types. */
  points: MetricPoint[];
  /** Category types: one series per category value. */
  categories: MetricCategorySeries[];
  stats: MetricStats;
}

export interface MetricSourceRow {
  sourceId: number;
  name: string;
  count: number;
  firstTs: number;
  lastTs: number;
  devices: string[];
}

export interface MetricSources {
  type: string;
  total: number;
  sources: MetricSourceRow[];
}

export interface MetricSample {
  startTs: number;
  endTs: number;
  tzMin: number;
  value: number | null;
  text: string | null;
  source: string | null;
  device: string | null;
}

// ---------------------------------------------------------------------------------------------------------------
// ECG
// ---------------------------------------------------------------------------------------------------------------

export type EcgClass = 'sinus' | 'afib' | 'highHr' | 'lowHr' | 'inconclusive' | 'poor' | 'unrecognized' | 'other';

export interface EcgSummary {
  id: number;
  recordedTs: number;
  tzMin: number;
  /** Classification as exported (language of the phone). */
  classification: string | null;
  classKey: EcgClass;
  symptoms: string | null;
  device: string | null;
  softwareVersion: string | null;
  sampleRateHz: number | null;
  durationS: number | null;
  /** Average heart rate computed from the R peaks. */
  avgHr: number | null;
  lead: string | null;
}

export interface EcgDetail extends EcgSummary {
  /** Voltage samples in µV (rounded to whole µV). */
  samples: number[];
  /** R-peak sample indices. */
  rPeaks: number[];
}

// ---------------------------------------------------------------------------------------------------------------
// Activity context – readiness, sleep and recovery around one workout (apps/server/src/features/health/context.ts)
// ---------------------------------------------------------------------------------------------------------------

/** HRV or resting heart rate of a morning against the personal normal range of the days before it. */
export interface HealthContextValue {
  /** daily_metrics key: Apple's or the watch's own metric (Settings → My watch, like HealthMeta.metrics). */
  metric: string;
  /** Local day the value belongs to. */
  day: string;
  /** HRV: daily mean SDNN in ms (COROS: its overnight HRV) · resting heart rate: bpm. */
  value: number;
  /**
   * Normal range: mean ± 1 SD of the daily values of the 60 days before (HRV on the ln scale, converted back to ms);
   * null with fewer than 14 of them.
   */
  range: ReadinessRange | null;
  /** Deviation from the baseline mean in baseline SDs (+ = higher than usual); null without a range. */
  z: number | null;
  /**
   * 'low' / 'high': `value` below `range.low` / above `range.high`, judged on the rounded numbers returned (so |z| is
   * about 1 or more) · 'within': inside the range or on its edge · null: no range yet.
   */
  status: 'low' | 'high' | 'within' | null;
}

/** The morning before a workout or the one after it. */
export interface HealthContextMorning {
  /** Local day of the morning. */
  day: string;
  /** The data does not reach this day yet (e.g. the morning after a workout of today): everything else is empty. */
  pending: boolean;
  /** Readiness of the day (the readiness page has its signals); null without a score. */
  readiness: { score: number; band: ReadinessBand } | null;
  /** The main night that ended this morning, with its sleep score; null when none was recorded. */
  night: SleepNight | null;
  hrv: HealthContextValue | null;
  restingHr: HealthContextValue | null;
}

/** Apple Watch's cardio recovery: how far the heart rate dropped in the first minute after the workout. */
export interface HealthContextRecovery {
  /** Drop in bpm (higher = faster recovery). */
  value: number;
  /** Start of the measurement (unix seconds). */
  ts: number;
  /** Mean of the recoveries measured in the 60 days before the workout; null with fewer than 3 of them. */
  usual: number | null;
  /** Recoveries in that window. */
  usualCount: number;
}

/**
 * Codes of the one-line interpretation, before first: the readiness band the workout started on (without a score: a
 * night at least an hour short of the sleep goal), then the next morning's HRV and resting heart rate against their
 * normal range (without them: a short night after the workout).
 */
export const HEALTH_CONTEXT_NOTES = [
  'before.ready',
  'before.normal',
  'before.easy',
  'before.recover',
  'before.shortNight',
  'after.strained',
  'after.hrvLow',
  'after.restingHrHigh',
  'after.baseline',
  'after.hrvBaseline',
  'after.restingHrBaseline',
  'after.shortNight',
] as const;
export type HealthContextNote = (typeof HEALTH_CONTEXT_NOTES)[number];

export interface HealthContext {
  workoutId: number;
  /**
   * The morning of the workout's local day: its readiness, the night that ended it, HRV and resting heart rate. For
   * a workout in the small hours before that day's night began, the morning of the day before.
   */
  before: HealthContextMorning;
  /** The morning after: the night after the workout and the next day's readiness, HRV and resting heart rate. */
  after: HealthContextMorning;
  /** Apple's one-minute heart rate recovery recorded right after the workout (within 15 minutes); null without one. */
  recovery: HealthContextRecovery | null;
  /** The sleep goal (seconds) the nights are compared with. */
  sleepGoalS: number;
  notes: HealthContextNote[];
  /** False without a night or a readiness score on either side: the activity page shows no card then. */
  available: boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Readiness – daily estimate of how recovered the athlete is (model: apps/server/src/features/health/readiness.ts)
// ---------------------------------------------------------------------------------------------------------------

/** Signals of the readiness model, in display order. */
export const READINESS_FACTORS = [
  'hrv',
  'restingHr',
  'sleep',
  'sleepTiming',
  'load',
  'respiratoryRate',
  'wristTemp',
  'spo2',
] as const;
export type ReadinessFactorKey = (typeof READINESS_FACTORS)[number];

export type ReadinessBand = 'ready' | 'normal' | 'easy' | 'recover';

/** Why a signal is not part of the score: not in the data at all / nothing for this day / baseline still too short. */
export type ReadinessMissing = 'never' | 'noValue' | 'baseline';

/** Personal normal range of a signal. */
export interface ReadinessRange {
  /** Baseline mean (HRV: geometric mean in ms). */
  mean: number;
  /** Normal range = mean ± 1 SD (HRV: computed on ln(SDNN), converted back to ms; load: the balanced ratio range). */
  low: number;
  high: number;
}

export interface ReadinessFactor {
  key: ReadinessFactorKey;
  /** Went into the score. */
  used: boolean;
  missing: ReadinessMissing | null;
  /** Nominal weight; the weights of all signals add up to 100 and are re-normalised over the signals used. */
  weight: number;
  /** Day the measured value belongs to (resting heart rate falls back to the day before). */
  valueDay: string | null;
  /**
   * Measured value in canonical units:
   *  hrv – geometric mean SDNN of the last 7 days (ms) · restingHr – bpm ·
   *  sleep – seconds asleep in the night that ended on the day · sleepTiming – midpoint of that night, minutes from
   *  local midnight (negative = before midnight) · load – fatigue ÷ fitness (ATL / CTL) at the end of the day before ·
   *  respiratoryRate – breaths/min during the night · wristTemp – °C during the night · spo2 – fraction 0..1 during the night.
   */
  value: number | null;
  /** Personal normal range from the baseline window (load: the balanced range of the ratio). */
  range: ReadinessRange | null;
  /** Days (nights) with data in the baseline window; load: days of training history. */
  baselineDays: number;
  /** Deviation from the baseline mean in baseline standard deviations (+ = higher than usual); null for load. */
  z: number | null;
  /** Effect on recovery, −1 … +1 (+ = better recovered); ±0.5 at the edge of the normal range. */
  effect: number | null;
  /** Score points this signal adds (+) or takes away (−); the score is 50 + the sum of all points (before the cap). */
  points: number | null;
  /** Machine-readable reason, e.g. 'hrv.low', 'restingHr.normal', 'load.high'. */
  reason: string | null;
  /**
   * Extra numbers for the explanation: hrv { today } (ms) · sleep { goalS, inBedS, efficiency } ·
   * sleepTiming { shiftMin } (minutes later (+) / earlier (−) than usual) · load { ctl, atl, tsb, yesterday, hardDay (0/1) }.
   */
  detail: Record<string, number | null>;
}

export interface ReadinessDay {
  day: string;
  /** 0–100; 50 = every signal exactly at your personal baseline. Null when there is not enough data. */
  score: number | null;
  band: ReadinessBand | null;
  /** Score before the cap. */
  rawScore: number | null;
  /** Signal whose strong warning limited the score to the top of the 'easy' band. */
  cappedBy: ReadinessFactorKey | null;
  /** Share of the full model's weight that went into the score (0..1). */
  coverage: number;
  /** Why there is no score: no HRV / resting heart rate signal ('noCore') or fewer than two signals ('tooFew'). */
  insufficient: 'noCore' | 'tooFew' | null;
  /** Notable reasons, most important first: signals outside their normal range, 'capped', 'load.hardDay'; 'allNormal'. */
  reasons: string[];
  /** All signals in display order, used or not. */
  factors: ReadinessFactor[];
}

export interface ReadinessTrendDay {
  day: string;
  score: number | null;
  band: ReadinessBand | null;
  /** Number of signals that went into the score. */
  used: number;
  /** Daily mean SDNN (ms), its 7-day geometric mean and the normal range of that 7-day mean. */
  hrv: number | null;
  hrv7: number | null;
  hrvRange: ReadinessRange | null;
  /** Resting heart rate of the day (bpm) and its normal range. */
  restingHr: number | null;
  restingHrRange: ReadinessRange | null;
}

/** Parameters of the model, so the UI can explain it without duplicating numbers. */
export interface ReadinessModelInfo {
  /** Length of the personal baseline window (days before the evaluated day). */
  baselineDays: number;
  /** Days (nights) with data a signal needs in its baseline window. */
  minBaselineDays: number;
  /** HRV is compared as the mean of ln(SDNN) over this many days. */
  hrvDays: number;
  weights: Record<ReadinessFactorKey, number>;
  /** Bands, best first: a score belongs to the first band whose `min` it reaches. */
  bands: { key: ReadinessBand; min: number }[];
  /** Highest score while one key signal shows a strong warning. */
  cap: number;
  /** Fatigue ÷ fitness inside this range counts as balanced. */
  loadRange: { low: number; high: number };
  /** Time constants (days) of fatigue (ATL) and fitness (CTL). */
  atlDays: number;
  ctlDays: number;
  /** Days of training history the load signal needs. */
  minLoadDays: number;
}

export interface ReadinessResponse {
  /** Latest local day with health data; null without any data. */
  asOf: string | null;
  /** Evaluated day: `?day=`, default `asOf`. */
  day: string | null;
  current: ReadinessDay | null;
  /** One entry per day, oldest first, ending at `day` (`?days=`, default 90; 0 = none). */
  history: ReadinessTrendDay[];
  model: ReadinessModelInfo;
}

// ---------------------------------------------------------------------------------------------------------------
// Trends, highlights and health bests (computed on read)
// ---------------------------------------------------------------------------------------------------------------

/** Measures of the Trends card, in display order. */
export const HEALTH_TREND_KEYS = [
  'restingHr',
  'hrv',
  'vo2max',
  'steps',
  'walkingSpeed',
  'sleep',
  'runPace',
  'runPaceAtHr',
] as const;
export type HealthTrendKey = (typeof HEALTH_TREND_KEYS)[number];

export interface HealthTrendMonth {
  month: string; // 'YYYY-MM'
  value: number | null;
  n: number;
}

export interface HealthTrend {
  key: HealthTrendKey;
  /**
   * Where the values come from: a daily_metrics key (Apple's or the watch's, Settings → My watch), 'sleep' (minutes
   * asleep per night) or 'runs' (visible runs: speed in m/s).
   */
  metric: string;
  /** Which direction is an improvement. */
  better: 'up' | 'down';
  /** Mean of the recent window (default 90 days) and the days (runs) behind it; canonical unit of the metric. */
  recent: number | null;
  recentN: number;
  /** Mean of the baseline window (default 365 days, the recent days included) and the days (runs) behind it. */
  baseline: number | null;
  baselineN: number;
  /** Sample standard deviation of the daily values (per run) of the baseline window. */
  sd: number | null;
  /** recent − baseline, and that difference in standard deviations. */
  diff: number | null;
  effect: number | null;
  /** 'up' / 'down' when |effect| reaches `minEffect`, 'stable' below it; null without enough data. */
  direction: 'up' | 'down' | 'stable' | null;
  /** Last day of both windows: cumulative metrics (steps) end at the last complete day of their source. */
  toDay: string;
  /** Monthly means of the baseline window, oldest first. */
  months: HealthTrendMonth[];
  /** runPaceAtHr: the band of average heart rate (bpm) whose runs are compared. */
  hrBand?: { lo: number; hi: number } | null;
}

export interface HealthTrendsResponse {
  /** Latest local day with data (null without any). */
  asOf: string | null;
  recentDays: number;
  baselineDays: number;
  /** Standard deviations a change needs to count as up or down. */
  minEffect: number;
  trends: HealthTrend[];
}

export type HealthHighlightKind = 'deviation' | 'trend' | 'volume' | 'best';

/**
 * A significant finding, worded by the web: `message` is the key under health.highlights.messages, `values` holds
 * its numbers in canonical units (bpm, ms, m/s, minutes, steps, m, s …) and strings (sport, days).
 */
export interface HealthHighlight {
  /** Stable id, e.g. 'deviation:restingHr' or 'volume:run'. */
  id: string;
  kind: HealthHighlightKind;
  /** e.g. 'deviationBelow', 'deviationAbove', 'trendUp', 'trendDown', 'volumeMore', 'volumeLess', 'best'. */
  message: string;
  /** The measure: a HealthTrendKey, a HealthBestKey, or the sport of a volume highlight. */
  key: string;
  /** daily_metrics key (or 'sleep', 'runs', 'activities') for names and formatting. */
  metric: string;
  tone: 'good' | 'bad' | 'neutral';
  /** Strength (≥ 1 for every highlight that passed its rule); highlights are sorted by it. */
  score: number;
  /** Last day the finding covers. */
  day: string;
  values: Record<string, number | string | null>;
}

export interface HealthHighlightsResponse {
  asOf: string | null;
  highlights: HealthHighlight[];
}

/** Health bests, in display order. */
export const HEALTH_BEST_KEYS = ['restingHr7d', 'hrv7d', 'vo2max', 'stepStreak', 'sleepStreak', 'weightMilestone'] as const;
export type HealthBestKey = (typeof HEALTH_BEST_KEYS)[number];

export interface HealthBest {
  key: HealthBestKey;
  /** daily_metrics key of the values ('sleep' = nights). */
  metric: string;
  /**
   * restingHr7d / hrv7d: the lowest / highest 7-day mean (bpm / ms); vo2max: the highest value; streaks: days in a row;
   * weightMilestone: the change of the 7-day mean weight from the start weight as a fraction in steps of 5 % (−0.1).
   */
  value: number;
  /** First and last day of the window or streak; the milestone: the day it was first reached. */
  fromDay: string;
  day: string;
  /** Streaks: the daily target (steps; minutes asleep = the sleep goal). */
  target?: number;
  /** weightMilestone: the start weight (kg, mean of the first week) and its first day; the change in kg then. */
  startKg?: number;
  startDay?: string;
  changeKg?: number;
}

export interface HealthBestsResponse {
  asOf: string | null;
  bests: HealthBest[];
}

/** Flat data of an import highlight ("What's new", feature 'health'): a HealthHighlight with its values as `v.<name>`. */
export type HealthHighlightData = Record<string, string | number | boolean | null>;

export function encodeHealthHighlight(h: HealthHighlight): HealthHighlightData {
  const data: HealthHighlightData = {
    id: h.id,
    kind: h.kind,
    message: h.message,
    key: h.key,
    metric: h.metric,
    tone: h.tone,
    score: h.score,
    day: h.day,
  };
  for (const [k, v] of Object.entries(h.values)) data[`v.${k}`] = v;
  return data;
}

const HIGHLIGHT_KINDS: readonly string[] = ['deviation', 'trend', 'volume', 'best'];
const TONES: readonly string[] = ['good', 'bad', 'neutral'];

/** The HealthHighlight of an import highlight's data; null when it is not one (an older or unknown shape). */
export function decodeHealthHighlight(data: HealthHighlightData): HealthHighlight | null {
  const str = (k: string) => (typeof data[k] === 'string' ? (data[k] as string) : null);
  const kind = str('kind');
  const tone = str('tone');
  const [id, message, key, metric, day] = [str('id'), str('message'), str('key'), str('metric'), str('day')];
  if (!kind || !HIGHLIGHT_KINDS.includes(kind) || !tone || !TONES.includes(tone) || !id || !message || !key || !metric || !day)
    return null;
  const values: HealthHighlight['values'] = {};
  for (const [k, v] of Object.entries(data))
    if (k.startsWith('v.') && (typeof v === 'string' || typeof v === 'number' || v === null)) values[k.slice(2)] = v;
  return {
    id,
    kind: kind as HealthHighlight['kind'],
    message,
    key,
    metric,
    tone: tone as HealthHighlight['tone'],
    score: typeof data.score === 'number' ? data.score : 0,
    day,
    values,
  };
}
