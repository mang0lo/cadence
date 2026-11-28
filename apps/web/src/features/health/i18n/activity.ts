import type { Dictionary } from '@/lib/i18n';

/**
 * The Body card on the activity page: readiness, sleep, HRV and resting heart rate the morning before and after an
 * activity, the heart rate recovery right after it. `notes` are the interpretation codes of the API (HealthContextNote).
 */
export const activity: Dictionary = {
  en: {
    title: 'Body',
    subtitle: 'Readiness, sleep and recovery around this activity',
    before: 'Before',
    after: 'After',
    rows: {
      readiness: 'Readiness',
      night: 'Night',
      hrv: 'HRV',
      restingHr: 'Resting HR',
      recovery: 'Heart rate recovery',
    },
    nightScore: 'Sleep score {score}',
    range: {
      within: 'normal {range}',
      low: 'below {range}',
      high: 'above {range}',
      building: 'baseline still building',
    },
    recovery: 'drop in the first minute',
    recoveryUsual: 'drop in the first minute · usual {value}',
    pending: 'The night after this activity and the next morning are not in your data yet – they show up after your next import.',
    notes: {
      before: {
        ready: 'Started well recovered',
        normal: 'Started with your usual readiness',
        easy: 'Started on an easy-day readiness',
        recover: 'Started on a rest-day readiness',
        shortNight: 'Started after a short night',
      },
      after: {
        strained: 'HRV down and resting heart rate up the next morning',
        hrvLow: 'HRV below its normal range the next morning',
        restingHrHigh: 'Resting heart rate above its normal range the next morning',
        baseline: 'HRV and resting heart rate back to baseline or better the next morning',
        hrvBaseline: 'HRV back to baseline or better the next morning',
        restingHrBaseline: 'Resting heart rate back to baseline or better the next morning',
        shortNight: 'A short night afterwards',
      },
    },
  },
  de: {
    title: 'Körper',
    subtitle: 'Erholung, Schlaf und Herzfrequenz rund um diese Aktivität',
    before: 'Vorher',
    after: 'Nachher',
    rows: {
      readiness: 'Erholung',
      night: 'Nacht',
      hrv: 'HRV',
      restingHr: 'Ruhepuls',
      recovery: 'Herzfrequenz­erholung',
    },
    nightScore: 'Schlafwert {score}',
    range: {
      within: 'normal {range}',
      low: 'unter {range}',
      high: 'über {range}',
      building: 'Basis noch im Aufbau',
    },
    recovery: 'Abfall in der ersten Minute',
    recoveryUsual: 'Abfall in der ersten Minute · üblich {value}',
    pending: 'Die Nacht nach dieser Aktivität und der Morgen danach sind noch nicht in deinen Daten – sie erscheinen nach deinem nächsten Import.',
    notes: {
      before: {
        ready: 'Gut erholt gestartet',
        normal: 'Mit üblicher Erholung gestartet',
        easy: 'Gestartet, als lockeres Training angesagt war',
        recover: 'Gestartet, obwohl ein Ruhetag angesagt war',
        shortNight: 'Nach einer kurzen Nacht gestartet',
      },
      after: {
        strained: 'Am nächsten Morgen HRV niedriger und Ruhepuls höher als üblich',
        hrvLow: 'Am nächsten Morgen HRV unter dem Normalbereich',
        restingHrHigh: 'Am nächsten Morgen Ruhepuls über dem Normalbereich',
        baseline: 'Am nächsten Morgen HRV und Ruhepuls wieder normal oder besser',
        hrvBaseline: 'Am nächsten Morgen HRV wieder normal oder besser',
        restingHrBaseline: 'Am nächsten Morgen Ruhepuls wieder normal oder besser',
        shortNight: 'Danach eine kurze Nacht',
      },
    },
  },
};
